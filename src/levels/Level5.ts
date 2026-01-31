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

interface PortalPair {
  portalA: Portal;
  portalB: Portal;
}

/**
 * Level 5 - Portal Stress Test
 * Dynamic grid of portal pairs for performance testing
 * Use - and = keys to remove/add portal pairs
 */
export class Level5 extends LevelChunk {
  private portalPairs: PortalPair[] = [];
  private gridSize = 2; // Start with 2x2 grid (4 pairs)
  private sceneRef: THREE.Scene | null = null;
  private worldRef: RAPIER.World | null = null;

  constructor() {
    super(5); // Level ID 5
  }

  protected build(scene: THREE.Scene, world: RAPIER.World): void {
    this.sceneRef = scene;
    this.worldRef = world;

    // Ground - orange tint
    this.createGround(scene, world, 150, 0x443322);

    // === Entry Portal from Hub (Level 0) ===
    this.createBox(
      scene, world,
      new THREE.Vector3(-2.5, 2.5, 20),
      new THREE.Vector3(0.5, 5, 0.5),
      0x664422
    );
    this.createBox(
      scene, world,
      new THREE.Vector3(2.5, 2.5, 20),
      new THREE.Vector3(0.5, 5, 0.5),
      0x664422
    );
    this.createBox(
      scene, world,
      new THREE.Vector3(0, 5.5, 20),
      new THREE.Vector3(6, 0.5, 0.5),
      0x664422
    );

    this.addPortal(
      scene, world,
      new THREE.Vector3(0, 2, 20),
      new THREE.Euler(0, Math.PI, 0),
      0xff8800,
      { destinationLevelId: 0 }
    );

    // Entry platform
    this.createBox(
      scene, world,
      new THREE.Vector3(0, 0.25, 15),
      new THREE.Vector3(10, 0.5, 10),
      0x554433
    );

    // Instructions sign
    const instructionGeo = new THREE.PlaneGeometry(12, 3);
    const instructionMat = new THREE.MeshBasicMaterial({ 
      color: 0x222222,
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
   * Rebuild the portal grid with current gridSize
   */
  private rebuildPortalGrid(): void {
    if (!this.sceneRef || !this.worldRef) return;

    // Remove existing portal pairs
    for (const pair of this.portalPairs) {
      // Remove from scene and physics
      pair.portalA.dispose(this.sceneRef, this.worldRef);
      pair.portalB.dispose(this.sceneRef, this.worldRef);
      
      // Remove from tracked portals array
      const idxA = this.portals.indexOf(pair.portalA);
      if (idxA >= 0) this.portals.splice(idxA, 1);
      const idxB = this.portals.indexOf(pair.portalB);
      if (idxB >= 0) this.portals.splice(idxB, 1);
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
      
      // Left platform
      this.createBox(
        this.sceneRef, this.worldRef,
        new THREE.Vector3(-25, y, -20),
        new THREE.Vector3(6, 1, this.gridSize * GRID_SPACING + 4),
        0x445566
      );
      
      // Right platform
      this.createBox(
        this.sceneRef, this.worldRef,
        new THREE.Vector3(25, y, -20),
        new THREE.Vector3(6, 1, this.gridSize * GRID_SPACING + 4),
        0x445566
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
}
