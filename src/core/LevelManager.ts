import * as THREE from 'three';
import {
  setSharedLineResolution,
  setSharedMinPixelWidthScale,
} from '../rendering/LineRenderContext';
import RAPIER from '@dimforge/rapier3d-compat';
import { LevelChunk } from '../levels/LevelChunk';
import { Level0 } from '../levels/Level0';
import { Level1 } from '../levels/Level1';
import { Level2 } from '../levels/Level2';
import { Level3 } from '../levels/Level3';
import { Level4 } from '../levels/Level4';
import { Level99 } from '../levels/Level99';
import { Portal } from '../entities/Portal';
import { Signpost } from '../entities/Signpost';

/**
 * LevelManager - Manages loading/unloading of level chunks
 */
export class LevelManager {
  private static readonly SCALE_EPSILON = 1e-6;
  private scene: THREE.Scene;
  private world: RAPIER.World;
  private levels: Map<number, LevelChunk> = new Map();
  private loadedLevels: Set<number> = new Set();
  
  // Deferred level changes to avoid modifying physics during step
  private pendingLevelChange: number | null = null;
  private streamingLevelLoads: Set<number> = new Set();
  private streamLoadsEnabled = true;
  
  // Current render resolution for LineMaterial (updated on resize)
  private currentResolution = { width: window.innerWidth, height: window.innerHeight };
  // Last applied line min-pixel-width scale
  private currentMinPixelWidthScale = 1.0;
  // Cached, prefiltered objects for grapple raycasts.
  private grappleRaycastCandidates: THREE.Object3D[] = [];
  private grappleRaycastVersions: Map<number, number> = new Map();
  private grappleRaycastLoadedLevelCount = 0;

  constructor(scene: THREE.Scene, world: RAPIER.World) {
    this.scene = scene;
    this.world = world;

    // Register all levels
    // Level 0 - Portal Stress Test
    this.registerLevel(new Level0());
    // Level 1 - Hub/Spawn Hallway - game starts here
    this.registerLevel(new Level1());
    // Level 2 - Tron Grid Arena
    this.registerLevel(new Level2());
    // Level 3 - Grapple Tutorial
    this.registerLevel(new Level3());
    // Level 4 - local Karma rhythm prototype
    this.registerLevel(new Level4());
    // Level 99 - Campaign
    this.registerLevel(new Level99());
  }

  private registerLevel(level: LevelChunk): void {
    this.levels.set(level.levelId, level);
  }

  /**
   * Load a level by ID
   */
  async loadLevel(levelId: number): Promise<boolean> {
    const level = this.levels.get(levelId);
    if (!level) {
      console.warn(`Level ${levelId} not found`);
      return false;
    }

    if (this.loadedLevels.has(levelId)) {
      return true; // Already loaded
    }

    level.loadWithOptions(this.scene, this.world, false);
    this.loadedLevels.add(levelId);
    
    // Link portals after loading
    this.linkPortals();
    
    return true;
  }

  /**
   * Unload a level by ID
   */
  unloadLevel(levelId: number): boolean {
    const level = this.levels.get(levelId);
    if (!level) return false;

    if (!this.loadedLevels.has(levelId)) {
      return true; // Not loaded
    }

    level.unload(this.scene, this.world);
    this.loadedLevels.delete(levelId);
    this.streamingLevelLoads.delete(levelId);
    
    return true;
  }

  /**
   * Queue a level change to be processed after physics step
   * This prevents modifying the physics world during iteration
   */
  queueLevelChange(newLevelId: number): void {
    this.pendingLevelChange = newLevelId;
  }

  /**
   * Process any pending level changes (call AFTER world.step())
   * @returns true if any levels were loaded/unloaded
   */
  processPendingLevelChanges(forceImmediate: boolean = false): boolean {
    if (this.pendingLevelChange !== null) {
      const levelId = this.pendingLevelChange;
      this.pendingLevelChange = null;
      this.ensureLinkedLevelsLoadedImmediate(levelId, forceImmediate);
      return true;
    }
    return false;
  }

  /**
   * Ensure a level and all levels it links to are loaded (graph-based loading)
   * Only loads levels that are directly connected via portals from the current level
   */
  async ensureLinkedLevelsLoaded(currentLevelId: number): Promise<void> {
    // Queue for deferred processing to avoid physics conflicts
    this.queueLevelChange(currentLevelId);
  }

  /**
   * Immediate version - actually performs the level loading/unloading
   * Should only be called when physics is not being stepped
   */
  private ensureLinkedLevelsLoadedImmediate(currentLevelId: number, forceImmediate: boolean = false): void {
    const shouldBeLoaded = new Set<number>();
    
    // Current level must be loaded
    shouldBeLoaded.add(currentLevelId);
    
    // Get the current level to find its portal connections
    const currentLevel = this.levels.get(currentLevelId);
    if (currentLevel && currentLevel.loaded) {
      // Add all levels that this level's portals connect to
      for (const linkedId of currentLevel.getLinkedLevelIds()) {
        if (this.levels.has(linkedId)) {
          shouldBeLoaded.add(linkedId);
        }
      }
    }
    
    // Also check: if we're IN a level that was reached via portal,
    // keep the source level loaded so the return portal works
    for (const [levelId, level] of this.levels) {
      if (level.loaded) {
        const linkedIds = level.getLinkedLevelIds();
        if (linkedIds.includes(currentLevelId)) {
          // This level has a portal TO us, keep it loaded for return journey
          shouldBeLoaded.add(levelId);
        }
      }
    }

    // Load new linked levels
    for (const id of shouldBeLoaded) {
      if (!this.loadedLevels.has(id) && this.levels.has(id)) {
        this.loadLevelImmediate(id, !forceImmediate && this.streamLoadsEnabled);
      }
    }

    // Unload distant levels (not connected to current)
    for (const id of Array.from(this.loadedLevels)) {
      if (!shouldBeLoaded.has(id)) {
        this.unloadLevel(id);
      }
    }
  }

  /**
   * Immediate level load (synchronous) or streamed load (time-bounded)
   */
  private loadLevelImmediate(levelId: number, streaming: boolean = false): boolean {
    const level = this.levels.get(levelId);
    if (!level) {
      console.warn(`Level ${levelId} not found`);
      return false;
    }

    if (this.loadedLevels.has(levelId)) {
      return true; // Already loaded
    }

    level.loadWithOptions(this.scene, this.world, streaming);
    this.loadedLevels.add(levelId);
    if (streaming && level.loading) {
      this.streamingLevelLoads.add(levelId);
    } else {
      this.streamingLevelLoads.delete(levelId);
    }
    
    // Apply current render resolution to the newly loaded level
    // This ensures LineMaterial uses correct resolution for line width calculation
    level.onResize(this.currentResolution.width, this.currentResolution.height);
    level.setMinPixelWidthScale(this.currentMinPixelWidthScale);
    
    // Link portals after loading begins. New links from streamed steps are resolved in updateStreamingLoads.
    this.linkPortals();
    
    return true;
  }

  /**
   * Stream queued level loads with a frame-time budget.
   * Returns true if any streamed level finished this tick.
   */
  updateStreamingLoads(totalBudgetMs: number): boolean {
    if (this.streamingLevelLoads.size === 0 || totalBudgetMs <= 0) return false;

    const start = performance.now();
    let completedAny = false;

    for (const levelId of Array.from(this.streamingLevelLoads)) {
      const elapsed = performance.now() - start;
      const remaining = totalBudgetMs - elapsed;
      if (remaining <= 0) break;

      const level = this.levels.get(levelId);
      if (!level) {
        this.streamingLevelLoads.delete(levelId);
        continue;
      }

      const done = level.processStreamingLoad(remaining);
      if (done) {
        this.streamingLevelLoads.delete(levelId);
        completedAny = true;
        level.onResize(this.currentResolution.width, this.currentResolution.height);
        level.setMinPixelWidthScale(this.currentMinPixelWidthScale);
        this.linkPortals();
      }
    }

    return completedAny;
  }

  /**
   * @deprecated Use ensureLinkedLevelsLoaded instead
   */
  async ensureAdjacentLevelsLoaded(currentLevelId: number): Promise<void> {
    return this.ensureLinkedLevelsLoaded(currentLevelId);
  }

  /**
   * Link cross-level portals based on their destinationLevelId property
   * Each portal with a destinationLevelId is linked to an entry portal in the target level
   */
  private linkPortals(): void {
    // Get all cross-level portals (those with destinationLevelId set)
    const crossLevelPortals: Portal[] = [];
    for (const levelId of this.loadedLevels) {
      const level = this.levels.get(levelId);
      if (level) {
        const levelPortals = level.getPortals().filter(p => p.destinationLevelId !== null);
        crossLevelPortals.push(...levelPortals);
      }
    }

    // Link portals to their destinations
    for (const sourcePortal of crossLevelPortals) {
      const destLevelId = sourcePortal.destinationLevelId!;
      
      // Find entry portal in destination level (portal that links back to source level)
      const destPortal = crossLevelPortals.find(
        p => p.levelId === destLevelId && 
             p.destinationLevelId === sourcePortal.levelId &&
             p !== sourcePortal
      );
      
      if (destPortal) {
        sourcePortal.linkTo(destPortal);
        // Note: bidirectional linking happens naturally as both portals are processed
      }
    }
  }

  /**
   * Get all portals from loaded levels
   */
  getAllPortals(): Portal[] {
    const portals: Portal[] = [];
    for (const levelId of this.loadedLevels) {
      const level = this.levels.get(levelId);
      if (level) {
        portals.push(...level.getPortals());
      }
    }
    return portals;
  }

  /**
   * Get all signposts from loaded levels
   */
  getAllSignposts(): Signpost[] {
    const signposts: Signpost[] = [];
    for (const levelId of this.loadedLevels) {
      const level = this.levels.get(levelId);
      if (level) {
        signposts.push(...level.getSignposts());
      }
    }
    return signposts;
  }

  /**
   * Get cached list of objects eligible for grapple raycasts.
   * Rebuilds only when loaded levels or their content versions change.
   */
  getGrappleRaycastCandidates(): THREE.Object3D[] {
    if (!this.isGrappleRaycastCacheValid()) {
      this.rebuildGrappleRaycastCandidates();
    }
    return this.grappleRaycastCandidates;
  }

  /**
   * Get portals from a specific level
   */
  getPortalsInLevel(levelId: number): Portal[] {
    const level = this.levels.get(levelId);
    return level?.getPortals() ?? [];
  }

  /**
   * Get list of loaded level IDs
   */
  getLoadedLevelIds(): number[] {
    return Array.from(this.loadedLevels).sort((a, b) => a - b);
  }

  /**
   * Check if a level exists
   */
  hasLevel(levelId: number): boolean {
    return this.levels.has(levelId);
  }

  /**
   * Get total number of registered levels
   */
  getTotalLevels(): number {
    return this.levels.size;
  }

  /**
   * Get all registered level IDs
   */
  getRegisteredLevelIds(): number[] {
    return Array.from(this.levels.keys()).sort((a, b) => a - b);
  }

  /**
   * Shift all registered levels by a world offset.
   * Includes unloaded levels (origin only) and loaded levels (runtime scene/physics state).
   */
  rebaseWorld(offset: THREE.Vector3): void {
    if (offset.lengthSq() <= LevelManager.SCALE_EPSILON) return;

    for (const level of this.levels.values()) {
      level.applyWorldOffset(offset);
    }
  }

  /**
   * Get a level by ID (for special level interactions)
   */
  getLevel<T extends LevelChunk>(levelId: number): T | undefined {
    return this.levels.get(levelId) as T | undefined;
  }

  /**
   * Show only the specified level, hide all others (for GPU culling)
   * @param levelId The level to show
   * @param includePortals Whether to also show/hide portal visuals
   */
  showOnlyLevel(levelId: number, includePortals = true): void {
    for (const [id, level] of this.levels) {
      if (!level.loaded) continue;
      
      const visible = id === levelId;
      level.setObjectsVisible(visible);
      if (includePortals) {
        level.setPortalsVisible(visible);
      }
    }
  }

  /**
   * Show all loaded levels (restore visibility after culling)
   */
  showAllLevels(): void {
    for (const level of this.levels.values()) {
      if (!level.loaded) continue;
      level.setObjectsVisible(true);
      level.setPortalsVisible(true);
    }
  }

  /**
   * Set visibility for a specific level
   */
  setLevelVisibility(levelId: number, visible: boolean, includePortals = true): void {
    const level = this.levels.get(levelId);
    if (!level || !level.loaded) return;
    
    level.setObjectsVisible(visible);
    if (includePortals) {
      level.setPortalsVisible(visible);
    }
  }

  /**
   * Notify all loaded levels of resolution change
   * This updates LineMaterial resolution for proper line width rendering
   */
  onResize(width: number, height: number): void {
    if (this.currentResolution.width === width && this.currentResolution.height === height) {
      return;
    }

    // Store for newly loaded levels
    this.currentResolution.width = width;
    this.currentResolution.height = height;
    setSharedLineResolution(width, height);
  }

  /**
   * Set minPixelWidthScale on all loaded levels' PerspectiveLineMaterials
   * Used during portal rendering to scale line thickness appropriately
   */
  setMinPixelWidthScale(scale: number): void {
    if (Math.abs(scale - this.currentMinPixelWidthScale) <= LevelManager.SCALE_EPSILON) {
      return;
    }
    this.currentMinPixelWidthScale = scale;
    setSharedMinPixelWidthScale(scale);
  }

  /**
   * Get total count of LineMaterials across all loaded levels (for debugging)
   */
  getLineMaterialCount(): number {
    let count = 0;
    for (const level of this.levels.values()) {
      if (level.loaded) {
        count += level.getLineMaterialCount();
      }
    }
    return count;
  }

  private isGrappleRaycastCacheValid(): boolean {
    if (this.grappleRaycastLoadedLevelCount !== this.loadedLevels.size) return false;
    if (this.grappleRaycastVersions.size !== this.loadedLevels.size) return false;

    for (const levelId of this.loadedLevels) {
      const level = this.levels.get(levelId);
      if (!level || !level.loaded) return false;
      if (level.loading) return false;
      if (this.grappleRaycastVersions.get(levelId) !== level.getContentVersion()) {
        return false;
      }
    }

    return true;
  }

  private rebuildGrappleRaycastCandidates(): void {
    const candidates: THREE.Object3D[] = [];
    const seen = new Set<THREE.Object3D>();
    this.grappleRaycastVersions.clear();

    for (const levelId of this.loadedLevels) {
      const level = this.levels.get(levelId);
      if (!level || !level.loaded) continue;

      this.grappleRaycastVersions.set(levelId, level.getContentVersion());

      for (const root of level.getObjects()) {
        root.traverse((obj) => {
          if (!this.isGrappleRaycastCandidate(obj)) return;
          if (seen.has(obj)) return;
          seen.add(obj);
          candidates.push(obj);
        });
      }

      for (const signpost of level.getSignposts()) {
        signpost.mesh.traverse((obj) => {
          if (!this.isGrappleRaycastCandidate(obj)) return;
          if (seen.has(obj)) return;
          seen.add(obj);
          candidates.push(obj);
        });
      }
    }

    this.grappleRaycastCandidates = candidates;
    this.grappleRaycastLoadedLevelCount = this.loadedLevels.size;
  }

  private isGrappleRaycastCandidate(obj: THREE.Object3D): boolean {
    if (!this.isMeshLikeRaycastTarget(obj)) return false;
    if (this.isLineLikeObject(obj)) return false;
    if (this.hasGrappleExclusionInAncestry(obj)) return false;
    return true;
  }

  private isMeshLikeRaycastTarget(obj: THREE.Object3D): boolean {
    const meshLike = obj as THREE.Object3D & { isMesh?: boolean; isInstancedMesh?: boolean };
    return meshLike.isMesh === true || meshLike.isInstancedMesh === true;
  }

  private isLineLikeObject(obj: THREE.Object3D): boolean {
    if (obj instanceof THREE.Line) return true;
    if ((obj as { isLineSegments2?: boolean }).isLineSegments2) return true;
    return obj.type === 'Line2' || obj.type === 'LineSegments2';
  }

  private hasGrappleExclusionInAncestry(obj: THREE.Object3D): boolean {
    let current: THREE.Object3D | null = obj;
    while (current) {
      if (current.userData.noGrapple) return true;
      if (current.userData.isPortal) return true;
      if (current.userData.isGrappleVisual) return true;
      if (current instanceof THREE.Points) return true;
      current = current.parent;
    }
    return false;
  }
}
