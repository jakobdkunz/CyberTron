import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { LevelChunk } from '../levels/LevelChunk';
import { Level1 } from '../levels/Level1';
import { Level2 } from '../levels/Level2';
import { Level3 } from '../levels/Level3';
import { Level4 } from '../levels/Level4';
import { Portal } from '../entities/Portal';

const TOTAL_LEVELS = 4;

/**
 * LevelManager - Manages loading/unloading of level chunks
 */
export class LevelManager {
  private scene: THREE.Scene;
  private world: RAPIER.World;
  private levels: Map<number, LevelChunk> = new Map();
  private loadedLevels: Set<number> = new Set();

  constructor(scene: THREE.Scene, world: RAPIER.World) {
    this.scene = scene;
    this.world = world;

    // Register all levels
    this.registerLevel(new Level1());
    this.registerLevel(new Level2());
    this.registerLevel(new Level3());
    this.registerLevel(new Level4());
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

    level.load(this.scene, this.world);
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
    
    return true;
  }

  /**
   * Ensure a level and its adjacent levels are loaded (adjacency-based loading)
   * Handles wrapping: Level 4 is adjacent to Level 1
   */
  async ensureAdjacentLevelsLoaded(currentLevelId: number): Promise<void> {
    const shouldBeLoaded = new Set<number>();
    
    // Current level
    shouldBeLoaded.add(currentLevelId);
    
    // Previous level (with wrapping)
    const prevLevel = currentLevelId === 0 ? TOTAL_LEVELS - 1 : currentLevelId - 1;
    shouldBeLoaded.add(prevLevel);
    
    // Next level (with wrapping)
    const nextLevel = (currentLevelId + 1) % TOTAL_LEVELS;
    shouldBeLoaded.add(nextLevel);

    // Load new neighbors
    for (const id of shouldBeLoaded) {
      if (!this.loadedLevels.has(id) && this.levels.has(id)) {
        await this.loadLevel(id);
      }
    }

    // Unload distant levels
    for (const id of Array.from(this.loadedLevels)) {
      if (!shouldBeLoaded.has(id)) {
        this.unloadLevel(id);
      }
    }
  }

  /**
   * Link cross-level portals (green portals connect between adjacent levels)
   * Links Level N to Level N+1, and Level 4 back to Level 1 (loop)
   */
  private linkPortals(): void {
    // Get all green (cross-level) portals from loaded levels
    const greenPortals: Portal[] = [];
    for (const levelId of this.loadedLevels) {
      const level = this.levels.get(levelId);
      if (level) {
        const levelPortals = level.getPortals().filter(p => p.color === 0x00ff00);
        greenPortals.push(...levelPortals);
      }
    }

    // Link green portals between adjacent levels
    // Level N's exit connects to Level N+1's entry (with wrapping)
    for (const portal of greenPortals) {
      // Calculate destination level (with wrapping for loop)
      const destLevelId = (portal.levelId + 1) % TOTAL_LEVELS;
      
      const destPortal = greenPortals.find(
        p => p.levelId === destLevelId && p !== portal
      );
      
      if (destPortal) {
        portal.linkTo(destPortal);
        destPortal.linkTo(portal);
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
   * Get total number of levels
   */
  getTotalLevels(): number {
    return TOTAL_LEVELS;
  }
}
