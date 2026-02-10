import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { LevelChunk } from './LevelChunk';
import { Portal } from '../entities/Portal';

// Grid configuration
const GRID_SPACING = 8;
const PORTAL_COLORS = [
  0xff0000, 0x00ff00, 0x0000ff, 0xffff00, 
  0xff00ff, 0x00ffff, 0xff8800, 0x88ff00,
  0x0088ff, 0xff0088, 0x8800ff, 0x00ff88,
];
const LEVEL0_COLORS = {
  ground: 0x070b14,
  portalFrame: 0x1a2238,
  entryPlatform: 0x0d1422,
  instructionSign: 0x1a2030,
};
const PLATFORM_ROW_COLORS = [
  0x102236,
  0x12312e,
  0x2f1f3d,
  0x3d271a,
  0x1f2f44,
  0x2b3b1f,
];

interface PortalPair {
  portalA: Portal;
  portalB: Portal;
}

/**
 * Level 0 - Portal Stress Test
 * Dynamic grid of portal pairs for performance testing
 * Use - and = keys to remove/add portal pairs
 */
export class Level0 extends LevelChunk {
  private portalPairs: PortalPair[] = [];
  private gridSize = 2; // Start with 2x2 grid (4 pairs)
  private sceneRef: THREE.Scene | null = null;
  private worldRef: RAPIER.World | null = null;
  private proximityShrinkingEnabled = false; // Toggle for proximity shrinking on grid portals

  constructor() {
    super(0); // Level ID 0 (Portal Stress Test)
  }

  /**
   * Override unload to clean up Level5-specific state
   */
  unload(scene: THREE.Scene, world: RAPIER.World): void {
    // Clear Level5-specific state before base unload disposes portals
    this.portalPairs = [];
    this.sceneRef = null;
    this.worldRef = null;
    this.gridSize = 2; // Reset to default
    
    // Call base unload which disposes all portals
    super.unload(scene, world);
  }

  protected build(scene: THREE.Scene, world: RAPIER.World): void {
    this.sceneRef = scene;
    this.worldRef = world;

    // Ground - cool near-black for portal contrast
    this.createGround(scene, world, 150, LEVEL0_COLORS.ground);

    // === Entry Portal from Hub (Level 1) ===
    this.createBox(
      scene, world,
      new THREE.Vector3(-2.5, 2.5, 20),
      new THREE.Vector3(0.5, 5, 0.5),
      LEVEL0_COLORS.portalFrame
    );
    this.createBox(
      scene, world,
      new THREE.Vector3(2.5, 2.5, 20),
      new THREE.Vector3(0.5, 5, 0.5),
      LEVEL0_COLORS.portalFrame
    );
    this.createBox(
      scene, world,
      new THREE.Vector3(0, 5.5, 20),
      new THREE.Vector3(6, 0.5, 0.5),
      LEVEL0_COLORS.portalFrame
    );

    this.addPortal(
      scene, world,
      new THREE.Vector3(0, 2, 20),
      new THREE.Euler(0, Math.PI, 0),
      0xff8800,
      { destinationLevelId: 1 }
    );

    // Entry platform
    this.createBox(
      scene, world,
      new THREE.Vector3(0, 0.25, 15),
      new THREE.Vector3(10, 0.5, 10),
      LEVEL0_COLORS.entryPlatform
    );

    // Instructions sign
    const instructionGeo = new THREE.PlaneGeometry(12, 3);
    const instructionMat = new THREE.MeshBasicMaterial({ 
      color: LEVEL0_COLORS.instructionSign,
      side: THREE.DoubleSide 
    });
    const instructionSign = new THREE.Mesh(instructionGeo, instructionMat);
    instructionSign.position.set(this.origin.x, this.origin.y + 4, this.origin.z + 8);
    instructionSign.rotation.x = -0.3;
    this.addMesh(scene, instructionSign);

    // Build initial portal grid
    this.rebuildPortalGrid();
  }

  /**
   * Update animated blocks (call from game loop if needed)
   */
  updateBlocks(_dt: number): void {
    // Style demo blocks removed from Level 0.
  }

  /**
   * Rebuild the portal grid with current gridSize
   */
  private rebuildPortalGrid(): void {
    if (!this.sceneRef || !this.worldRef) return;

    // Remove existing portal pairs (only if they're still in the portals array - not already disposed)
    for (const pair of this.portalPairs) {
      // Only dispose if still tracked (not already disposed during unload)
      const idxA = this.portals.indexOf(pair.portalA);
      const idxB = this.portals.indexOf(pair.portalB);
      
      if (idxA >= 0) {
        // Remove from scene and physics
        pair.portalA.dispose(this.sceneRef, this.worldRef);
        this.portals.splice(idxA, 1);
      }
      if (idxB >= 0) {
        pair.portalB.dispose(this.sceneRef, this.worldRef);
        // Re-find index as it may have shifted
        const newIdxB = this.portals.indexOf(pair.portalB);
        if (newIdxB >= 0) this.portals.splice(newIdxB, 1);
      }
    }
    this.portalPairs = [];

    // Create new grid
    const halfGrid = (this.gridSize - 1) / 2;

    for (let i = 0; i < this.gridSize; i++) {
      for (let j = 0; j < this.gridSize; j++) {
        const pairIndex = i * this.gridSize + j;
        const color = PORTAL_COLORS[pairIndex % PORTAL_COLORS.length];

        // Portal A position (left side of arena)
        const xA = -25;
        const zA = (j - halfGrid) * GRID_SPACING - 20;
        const yA = 2 + i * 5;

        // Portal B position (right side of arena)
        const xB = 25;
        const zB = (j - halfGrid) * GRID_SPACING - 20;
        const yB = 2 + i * 5;

        const portalA = this.addPortal(
          this.sceneRef, this.worldRef,
          new THREE.Vector3(xA, yA, zA),
          new THREE.Euler(0, Math.PI / 2, 0), // Facing +X
          color,
          { enableExpansion: false }
        );

        const portalB = this.addPortal(
          this.sceneRef, this.worldRef,
          new THREE.Vector3(xB, yB, zB),
          new THREE.Euler(0, -Math.PI / 2, 0), // Facing -X
          color,
          { enableExpansion: false }
        );

        portalA.linkTo(portalB);
        portalB.linkTo(portalA);

        this.portalPairs.push({ portalA, portalB });
      }
    }

    // Create platforms at each portal height
    for (let i = 0; i < this.gridSize; i++) {
      const y = 0.5 + i * 5;
      const rowColor = PLATFORM_ROW_COLORS[i % PLATFORM_ROW_COLORS.length];
      
      // Left platform
      this.createBox(
        this.sceneRef, this.worldRef,
        new THREE.Vector3(-25, y, -20),
        new THREE.Vector3(6, 1, this.gridSize * GRID_SPACING + 4),
        rowColor
      );
      
      // Right platform
      this.createBox(
        this.sceneRef, this.worldRef,
        new THREE.Vector3(25, y, -20),
        new THREE.Vector3(6, 1, this.gridSize * GRID_SPACING + 4),
        rowColor
      );
    }
  }

  /**
   * Add a portal pair (increase grid size)
   */
  addPortalPair(): number {
    if (this.gridSize < 6) { // Max 6x6 = 36 pairs
      this.gridSize++;
      this.rebuildPortalGrid();
    }
    return this.getPortalPairCount();
  }

  /**
   * Remove a portal pair (decrease grid size)
   */
  removePortalPair(): number {
    if (this.gridSize > 1) { // Min 1x1 = 1 pair
      this.gridSize--;
      this.rebuildPortalGrid();
    }
    return this.getPortalPairCount();
  }

  /**
   * Get current number of portal pairs
   */
  getPortalPairCount(): number {
    return this.portalPairs.length;
  }

  /**
   * Get current grid size
   */
  getGridSize(): number {
    return this.gridSize;
  }

  /**
   * Toggle proximity shrinking on all grid portals
   * When enabled, portals shrink when distant and expand when player approaches
   */
  toggleProximityShrinking(): boolean {
    this.proximityShrinkingEnabled = !this.proximityShrinkingEnabled;
    
    for (const pair of this.portalPairs) {
      if (this.proximityShrinkingEnabled) {
        pair.portalA.enableExpansion();
        pair.portalB.enableExpansion();
      } else {
        pair.portalA.disableExpansion();
        pair.portalB.disableExpansion();
      }
    }
    
    return this.proximityShrinkingEnabled;
  }

  /**
   * Check if proximity shrinking is enabled
   */
  isProximityShrinkingEnabled(): boolean {
    return this.proximityShrinkingEnabled;
  }
}
