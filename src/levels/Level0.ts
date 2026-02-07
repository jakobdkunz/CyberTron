import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LevelChunk } from './LevelChunk';
import { Portal } from '../entities/Portal';
import { createGlowBlock, createTronBlock, createHoloBlock, createPulseBlock, createGradientBlock, createEnergyBlock } from './StyleBlocks';
import type { StyleBlockResult } from './StyleBlocks';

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

interface AnimatedBlock {
  update: (dt: number, time: number) => void;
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
  private animatedBlocks: AnimatedBlock[] = [];
  private elapsedTime = 0;
  private lineMaterials: LineMaterial[] = []; // For updating resolution on resize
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
    this.animatedBlocks = [];
    this.lineMaterials = [];
    this.sceneRef = null;
    this.worldRef = null;
    this.elapsedTime = 0;
    this.gridSize = 2; // Reset to default
    
    // Call base unload which disposes all portals
    super.unload(scene, world);
  }

  protected build(scene: THREE.Scene, world: RAPIER.World): void {
    this.sceneRef = scene;
    this.worldRef = world;

    // Ground - near-black with warm tint
    this.createGround(scene, world, 150, 0x060402);

    // === Entry Portal from Hub (Level 1) ===
    this.createBox(
      scene, world,
      new THREE.Vector3(-2.5, 2.5, 20),
      new THREE.Vector3(0.5, 5, 0.5),
      0x080502
    );
    this.createBox(
      scene, world,
      new THREE.Vector3(2.5, 2.5, 20),
      new THREE.Vector3(0.5, 5, 0.5),
      0x080502
    );
    this.createBox(
      scene, world,
      new THREE.Vector3(0, 5.5, 20),
      new THREE.Vector3(6, 0.5, 0.5),
      0x080502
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
      0x060403
    );

    // Instructions sign
    const instructionGeo = new THREE.PlaneGeometry(12, 3);
    const instructionMat = new THREE.MeshBasicMaterial({ 
      color: 0x030303,
      side: THREE.DoubleSide 
    });
    const instructionSign = new THREE.Mesh(instructionGeo, instructionMat);
    instructionSign.position.set(this.origin.x, this.origin.y + 4, this.origin.z + 8);
    instructionSign.rotation.x = -0.3;
    this.addMesh(scene, instructionSign);

    // Build initial portal grid
    this.rebuildPortalGrid();

    // === STYLE DEMO BLOCKS ===
    // Arranged in a row near the center for easy viewing
    const blockSize = new THREE.Vector3(2, 3, 2);
    const startX = -15;
    const spacing = 5;
    const z = 5;
    const y = 1.5;

    // 1. Glow Block (Cyan)
    const glow = createGlowBlock(
      new THREE.Vector3(startX + spacing * 0, y, z).add(this.origin),
      blockSize,
      0x00ffff
    );
    scene.add(glow.mesh);
    this.objects.push(glow.mesh);

    // 2. Tron Block (Blue edges with bevel)
    const tron = createTronBlock(
      new THREE.Vector3(startX + spacing * 1, y, z).add(this.origin),
      blockSize,
      {
        edgeColor: 0x0088ff,
        bevelSize: 0.2,
        world, // Add collision!
      }
    );
    scene.add(tron.mesh);
    this.objects.push(tron.mesh);
    if (tron.body) this.bodies.push(tron.body);
    if (tron.lineMaterials) this.lineMaterials.push(...tron.lineMaterials);

    // 3. Holographic Block (Purple shimmer)
    const holo = createHoloBlock(
      new THREE.Vector3(startX + spacing * 2, y, z).add(this.origin),
      blockSize,
      0xaa44ff
    );
    scene.add(holo.mesh);
    this.objects.push(holo.mesh);
    if (holo.update) this.animatedBlocks.push({ update: holo.update });

    // 4. Pulse Block (Magenta pulse)
    const pulse = createPulseBlock(
      new THREE.Vector3(startX + spacing * 3, y, z).add(this.origin),
      blockSize,
      0xff00ff
    );
    scene.add(pulse.mesh);
    this.objects.push(pulse.mesh);
    if (pulse.update) this.animatedBlocks.push({ update: pulse.update });

    // 5. Gradient Block (Orange to Red)
    const gradient = createGradientBlock(
      new THREE.Vector3(startX + spacing * 4, y, z).add(this.origin),
      blockSize,
      0xff8800,
      0xff0044
    );
    scene.add(gradient.mesh);
    this.objects.push(gradient.mesh);

    // 6. Energy Block (Green energy field)
    const energy = createEnergyBlock(
      new THREE.Vector3(startX + spacing * 5, y, z).add(this.origin),
      blockSize,
      0x00ff88
    );
    scene.add(energy.mesh);
    this.objects.push(energy.mesh);
    if (energy.update) this.animatedBlocks.push({ update: energy.update });

    // Labels for first row
    const labels = ['GLOW', 'TRON', 'HOLO', 'PULSE', 'GRADIENT', 'ENERGY'];
    for (let i = 0; i < labels.length; i++) {
      const labelGeo = new THREE.PlaneGeometry(3, 0.8);
      const labelMat = new THREE.MeshBasicMaterial({
      color: 0x030303,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.8,
      });
      const label = new THREE.Mesh(labelGeo, labelMat);
      label.position.set(
        this.origin.x + startX + spacing * i,
        this.origin.y + y + 2.5,
        this.origin.z + z
      );
      scene.add(label);
      this.objects.push(label);
    }

    // === TRON BLOCK VARIATIONS - Aesthetic exploration ===
    // Second row showcasing different tints and edge colors
    const tronZ = z + 6; // Behind first row
    const tronY = 1.5;
    const tronSpacing = 4;
    const tronStartX = -16;

    // Helper to add a Tron block with collision
    const addTronBlock = (
      x: number,
      options: Parameters<typeof createTronBlock>[2]
    ): StyleBlockResult => {
      const block = createTronBlock(
        new THREE.Vector3(tronStartX + x, tronY, tronZ).add(this.origin),
        blockSize,
        { ...options, world }
      );
      scene.add(block.mesh);
      this.objects.push(block.mesh);
      if (block.body) this.bodies.push(block.body);
      if (block.lineMaterials) this.lineMaterials.push(...block.lineMaterials);
      return block;
    };

    // VARIATION 1: Classic Black + Cyan (original Tron aesthetic)
    addTronBlock(tronSpacing * 0, {
      edgeColor: 0x00ffff,
      baseColor: 0x030308,
    });

    // VARIATION 2: Black + Orange (Tron Legacy Clu style)
    addTronBlock(tronSpacing * 1, {
      edgeColor: 0xff6600,
      baseColor: 0x040404,
    });

    // VARIATION 3: Black + Magenta/Pink
    addTronBlock(tronSpacing * 2, {
      edgeColor: 0xff00aa,
      baseColor: 0x040306,
    });

    // VARIATION 4: Black + Green (Matrix style)
    addTronBlock(tronSpacing * 3, {
      edgeColor: 0x00ff44,
      baseColor: 0x020502,
    });

    // VARIATION 5: Deep Blue tint + Light Blue edges
    addTronBlock(tronSpacing * 4, {
      edgeColor: 0x44aaff,
      baseColor: 0x030508, // Dark blue tint
    });

    // VARIATION 6: Deep Purple tint + Violet edges
    addTronBlock(tronSpacing * 5, {
      edgeColor: 0xaa66ff,
      baseColor: 0x05030a, // Dark purple tint
    });

    // VARIATION 7: Deep Red tint + Red edges (danger/warning)
    addTronBlock(tronSpacing * 6, {
      edgeColor: 0xff3333,
      baseColor: 0x080303, // Dark red tint
    });

    // VARIATION 8: Charcoal + White edges (high contrast)
    addTronBlock(tronSpacing * 7, {
      edgeColor: 0xffffff,
      baseColor: 0x080808, // Dark gray
    });

    // Third row - Tinted bases with matching emissive glow
    const tronZ2 = tronZ + 5;

    const addTronBlock2 = (
      x: number,
      options: Parameters<typeof createTronBlock>[2]
    ): StyleBlockResult => {
      const block = createTronBlock(
        new THREE.Vector3(tronStartX + x, tronY, tronZ2).add(this.origin),
        blockSize,
        { ...options, world }
      );
      scene.add(block.mesh);
      this.objects.push(block.mesh);
      if (block.body) this.bodies.push(block.body);
      if (block.lineMaterials) this.lineMaterials.push(...block.lineMaterials);
      return block;
    };

    // VARIATION 9: Navy blue with cyan glow
    addTronBlock2(tronSpacing * 0, {
      edgeColor: 0x00ffff,
      baseColor: 0x030608,
    });

    // VARIATION 10: Dark teal with bright teal edges
    addTronBlock2(tronSpacing * 1, {
      edgeColor: 0x00ffcc,
      baseColor: 0x030806,
    });

    // VARIATION 11: Burgundy with pink glow
    addTronBlock2(tronSpacing * 2, {
      edgeColor: 0xff4488,
      baseColor: 0x080305,
    });

    // VARIATION 12: Deep forest with lime edges
    addTronBlock2(tronSpacing * 3, {
      edgeColor: 0xaaff00,
      baseColor: 0x030603,
    });

    // VARIATION 13: Warm charcoal with gold edges
    addTronBlock2(tronSpacing * 4, {
      edgeColor: 0xffcc00,
      baseColor: 0x060604,
    });

    // VARIATION 14: Cool gray with ice blue
    addTronBlock2(tronSpacing * 5, {
      edgeColor: 0x88ddff,
      baseColor: 0x040608,
    });

    // VARIATION 15: Midnight with electric purple
    addTronBlock2(tronSpacing * 6, {
      edgeColor: 0xcc44ff,
      baseColor: 0x05030a,
    });

    // VARIATION 16: Slate with silver/white (subtle, elegant)
    addTronBlock2(tronSpacing * 7, {
      edgeColor: 0xcccccc,
      baseColor: 0x080808,
    });

    // Row labels
    const rowLabelGeo = new THREE.PlaneGeometry(8, 0.8);
    const rowLabelMat = new THREE.MeshBasicMaterial({
      color: 0x040404,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.7,
    });

    const row2Label = new THREE.Mesh(rowLabelGeo, rowLabelMat.clone());
    row2Label.position.set(
      this.origin.x + tronStartX - 4,
      this.origin.y + tronY + 2,
      this.origin.z + tronZ
    );
    row2Label.rotation.y = Math.PI / 2;
    scene.add(row2Label);
    this.objects.push(row2Label);

    const row3Label = new THREE.Mesh(rowLabelGeo, rowLabelMat.clone());
    row3Label.position.set(
      this.origin.x + tronStartX - 4,
      this.origin.y + tronY + 2,
      this.origin.z + tronZ2
    );
    row3Label.rotation.y = Math.PI / 2;
    scene.add(row3Label);
    this.objects.push(row3Label);
  }

  /**
   * Update animated blocks (call from game loop if needed)
   */
  updateBlocks(dt: number): void {
    this.elapsedTime += dt;
    for (const block of this.animatedBlocks) {
      block.update(dt, this.elapsedTime);
    }
  }

  /**
   * Update line material resolution (call on window resize)
   * LineMaterial requires screen resolution for proper line width calculation
   */
  onResize(width: number, height: number): void {
    super.onResize(width, height); // Handle signposts
    for (const mat of this.lineMaterials) {
      mat.resolution.set(width, height);
    }
  }

  /**
   * Set minPixelWidthScale for all PerspectiveLineMaterials
   * Used during portal rendering to scale line thickness appropriately
   */
  setMinPixelWidthScale(scale: number): void {
    super.setMinPixelWidthScale(scale); // Handle signposts
    for (const mat of this.lineMaterials) {
      // Check if this is a PerspectiveLineMaterial with the scale uniform
      if ('minPixelWidthScale' in mat) {
        (mat as { minPixelWidthScale: number }).minPixelWidthScale = scale;
      }
    }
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
      
      // Left platform
      this.createBox(
        this.sceneRef, this.worldRef,
        new THREE.Vector3(-25, y, -20),
        new THREE.Vector3(6, 1, this.gridSize * GRID_SPACING + 4),
        0x030406
      );
      
      // Right platform
      this.createBox(
        this.sceneRef, this.worldRef,
        new THREE.Vector3(25, y, -20),
        new THREE.Vector3(6, 1, this.gridSize * GRID_SPACING + 4),
        0x030406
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
