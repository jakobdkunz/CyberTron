import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { LevelChunk } from './LevelChunk';

/**
 * Level 1 - Testing Ground A
 * Flat area for portal mechanics testing
 * Player spawns here, exit portal leads to Level 2
 */
export class Level1 extends LevelChunk {
  constructor() {
    super(0); // Level ID 0, origin at (0, 0, 0)
  }

  protected build(scene: THREE.Scene, world: RAPIER.World): void {
    // Ground - dark gray
    this.createGround(scene, world, 100, 0x333333);

    // === Portal Test Area (left side) ===
    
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
      0xff00ff
    );

    // Portal A: Near spawn (cyan) - within-level portal pair with B
    const portalA = this.addPortal(
      scene, world,
      new THREE.Vector3(-5, 2, 0),
      new THREE.Euler(0, Math.PI / 4, 0),
      0x00ffff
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
    this.createCylinder(scene, world, new THREE.Vector3(5, 2, -5), 0.5, 4, 0x666666);
    this.createCylinder(scene, world, new THREE.Vector3(-5, 2, -5), 0.5, 4, 0x666666);

    // === Exit Portal to Level 2 (forward direction) ===
    
    // Gateway structure
    this.createBox(
      scene, world,
      new THREE.Vector3(0, 2.5, -20),
      new THREE.Vector3(0.5, 5, 0.5),
      0x555555
    );
    this.createBox(
      scene, world,
      new THREE.Vector3(5, 2.5, -20),
      new THREE.Vector3(0.5, 5, 0.5),
      0x555555
    );
    this.createBox(
      scene, world,
      new THREE.Vector3(2.5, 5.5, -20),
      new THREE.Vector3(6, 0.5, 0.5),
      0x555555
    );

    // Exit portal (green) - leads to Level 2
    this.addPortal(
      scene, world,
      new THREE.Vector3(2.5, 2, -20),
      new THREE.Euler(0, 0, 0), // Facing player (toward +Z)
      0x00ff00,
      { enableLightning: true, enableExpansion: true }
    );

    // Sign post
    this.createBox(
      scene, world,
      new THREE.Vector3(7, 1.5, -20),
      new THREE.Vector3(0.2, 3, 0.2),
      0x8B4513
    );
    this.createBox(
      scene, world,
      new THREE.Vector3(7, 2.5, -20),
      new THREE.Vector3(2, 1, 0.1),
      0x228B22
    );
  }
}
