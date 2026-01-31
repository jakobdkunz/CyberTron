import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { LevelChunk } from './LevelChunk';

/**
 * Level 1 - Hub / Spawn Area
 * Central hub with portals to different game areas:
 * - Testing Area (Level 1) - Green portal on the right
 * - Main Campaign (Level 10) - Blue portal on the left
 * - Portal Stress Test (Level 5) - Orange portal in the center back
 */
export class Level1 extends LevelChunk {
  constructor() {
    super(0); // Level ID 0, origin at (0, 0, 0)
  }

  protected build(scene: THREE.Scene, world: RAPIER.World): void {
    // Ground - dark gray
    this.createGround(scene, world, 100, 0x333333);

    // === Portal Test Area (left side of spawn) ===
    
    // Blue cube under Portal B - demonstrates portal rendering
    this.createBox(
      scene, world,
      new THREE.Vector3(-10, 1.5, -8),
      new THREE.Vector3(3, 3, 3),
      0x0000ff
    );

    // Portal B: Above cube, looking DOWN (magenta) - within-level portal
    const portalB = this.addPortal(
      scene, world,
      new THREE.Vector3(-10, 6, -8),
      new THREE.Euler(Math.PI / 2, 0, 0),
      0xff00ff,
      { enableExpansion: false } // Always visible for testing
    );

    // Portal A: Near spawn (cyan) - within-level portal pair with B
    const portalA = this.addPortal(
      scene, world,
      new THREE.Vector3(-5, 2, 0),
      new THREE.Euler(0, Math.PI / 4, 0),
      0x00ffff,
      { enableExpansion: false } // Always visible for testing
    );

    // Link A and B as a within-level pair
    portalA.linkTo(portalB);
    portalB.linkTo(portalA);

    // === Spawn Area Decorations ===
    
    // Platform near spawn
    this.createBox(
      scene, world,
      new THREE.Vector3(0, 0.25, 0),
      new THREE.Vector3(6, 0.5, 6),
      0x444444
    );

    // Some pillars around spawn
    this.createCylinder(scene, world, new THREE.Vector3(8, 2, -5), 0.5, 4, 0x666666);
    this.createCylinder(scene, world, new THREE.Vector3(-8, 2, -5), 0.5, 4, 0x666666);

    // === Testing Area Portal (right gateway) - Green ===
    
    // Right gateway structure
    this.createBox(
      scene, world,
      new THREE.Vector3(3, 2.5, -20),
      new THREE.Vector3(0.5, 5, 0.5),
      0x555555
    );
    this.createBox(
      scene, world,
      new THREE.Vector3(8, 2.5, -20),
      new THREE.Vector3(0.5, 5, 0.5),
      0x555555
    );
    this.createBox(
      scene, world,
      new THREE.Vector3(5.5, 5.5, -20),
      new THREE.Vector3(6, 0.5, 0.5),
      0x555555
    );

    // Testing area portal (green) - leads to Level 1
    this.addPortal(
      scene, world,
      new THREE.Vector3(5.5, 2, -20),
      new THREE.Euler(0, 0, 0), // Facing player (toward +Z)
      0x00ff00,
      { destinationLevelId: 1 }
    );

    // Sign: "TESTING"
    this.createBox(
      scene, world,
      new THREE.Vector3(10, 1.5, -20),
      new THREE.Vector3(0.2, 3, 0.2),
      0x8B4513
    );
    this.createBox(
      scene, world,
      new THREE.Vector3(10, 2.5, -20),
      new THREE.Vector3(2.5, 1, 0.1),
      0x228B22
    );

    // === Main Campaign Portal (left gateway) - Blue ===
    
    // Left gateway structure
    this.createBox(
      scene, world,
      new THREE.Vector3(-8, 2.5, -20),
      new THREE.Vector3(0.5, 5, 0.5),
      0x555555
    );
    this.createBox(
      scene, world,
      new THREE.Vector3(-3, 2.5, -20),
      new THREE.Vector3(0.5, 5, 0.5),
      0x555555
    );
    this.createBox(
      scene, world,
      new THREE.Vector3(-5.5, 5.5, -20),
      new THREE.Vector3(6, 0.5, 0.5),
      0x555555
    );

    // Main campaign portal (blue) - leads to Level 10
    this.addPortal(
      scene, world,
      new THREE.Vector3(-5.5, 2, -20),
      new THREE.Euler(0, 0, 0), // Facing player (toward +Z)
      0x4488ff,
      { destinationLevelId: 10 }
    );

    // Sign: "CAMPAIGN"
    this.createBox(
      scene, world,
      new THREE.Vector3(-10.5, 1.5, -20),
      new THREE.Vector3(0.2, 3, 0.2),
      0x8B4513
    );
    this.createBox(
      scene, world,
      new THREE.Vector3(-10.5, 2.5, -20),
      new THREE.Vector3(2.5, 1, 0.1),
      0x4488ff
    );

    // === Portal Stress Test (center back gateway) - Orange ===
    
    // Center gateway structure (further back)
    this.createBox(
      scene, world,
      new THREE.Vector3(-2.5, 2.5, -35),
      new THREE.Vector3(0.5, 5, 0.5),
      0x664422
    );
    this.createBox(
      scene, world,
      new THREE.Vector3(2.5, 2.5, -35),
      new THREE.Vector3(0.5, 5, 0.5),
      0x664422
    );
    this.createBox(
      scene, world,
      new THREE.Vector3(0, 5.5, -35),
      new THREE.Vector3(6, 0.5, 0.5),
      0x664422
    );

    // Stress test portal (orange) - leads to Level 5
    this.addPortal(
      scene, world,
      new THREE.Vector3(0, 2, -35),
      new THREE.Euler(0, 0, 0),
      0xff8800,
      { destinationLevelId: 5 }
    );

    // Sign: "STRESS TEST"
    this.createBox(
      scene, world,
      new THREE.Vector3(5, 1.5, -35),
      new THREE.Vector3(0.2, 3, 0.2),
      0x8B4513
    );
    this.createBox(
      scene, world,
      new THREE.Vector3(5, 2.5, -35),
      new THREE.Vector3(3, 1, 0.1),
      0xff8800
    );

    // === Tron Grid Arena Portal (right back gateway) - Cyan ===
    
    // Right back gateway structure (Tron style)
    this.createBox(
      scene, world,
      new THREE.Vector3(12, 2.5, -35),
      new THREE.Vector3(0.5, 5, 0.5),
      0x00d4ff
    );
    this.createBox(
      scene, world,
      new THREE.Vector3(17, 2.5, -35),
      new THREE.Vector3(0.5, 5, 0.5),
      0x00d4ff
    );
    this.createBox(
      scene, world,
      new THREE.Vector3(14.5, 5.5, -35),
      new THREE.Vector3(6, 0.5, 0.5),
      0x00d4ff
    );

    // Tron Grid Arena portal (cyan) - leads to Level 7
    this.addPortal(
      scene, world,
      new THREE.Vector3(14.5, 2, -35),
      new THREE.Euler(0, 0, 0),
      0x00d4ff,
      { destinationLevelId: 7 }
    );

    // Sign: "GRID ARENA"
    this.createBox(
      scene, world,
      new THREE.Vector3(20, 1.5, -35),
      new THREE.Vector3(0.2, 3, 0.2),
      0x0a1a2a
    );
    this.createBox(
      scene, world,
      new THREE.Vector3(20, 2.5, -35),
      new THREE.Vector3(3, 1, 0.1),
      0x00d4ff
    );
  }
}
