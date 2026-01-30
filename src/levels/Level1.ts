import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { LevelChunk } from './LevelChunk';

/**
 * Level1 - Starting level (converted from POC)
 * Contains the blue cube and within-level portal pair
 */
export class Level1 extends LevelChunk {
  constructor() {
    super(0); // Level ID 0, origin at (0, 0, 0)
  }

  protected build(scene: THREE.Scene, world: RAPIER.World): void {
    // Ground
    this.createGround(scene, world, 100, 0x333333);

    // Blue cube under Portal B - demonstrates portal rendering
    this.createBox(
      scene,
      world,
      new THREE.Vector3(0, 1.5, -8),
      new THREE.Vector3(3, 3, 3),
      0x0000ff
    );

    // Portal B: Above cube, looking DOWN (magenta) - within-level portal
    const portalB = this.addPortal(
      scene,
      world,
      new THREE.Vector3(0, 6, -8),
      new THREE.Euler(Math.PI / 2, 0, 0),
      0xff00ff
    );

    // Portal A: Left side of view (cyan) - within-level portal pair with B
    const portalA = this.addPortal(
      scene,
      world,
      new THREE.Vector3(-2, 2, 0),
      new THREE.Euler(0, 0, 0),
      0x00ffff
    );

    // Link A and B as a within-level pair
    portalA.linkTo(portalB);
    portalB.linkTo(portalA);

    // Portal to Level 2 (green) - cross-level portal with effects
    this.addPortal(
      scene,
      world,
      new THREE.Vector3(5, 2, 0),
      new THREE.Euler(0, -Math.PI / 2, 0), // Facing right
      0x00ff00,
      { enableLightning: true, enableExpansion: true }
    );

    // Add some decorative elements
    this.addDecorations(scene, world);
  }

  private addDecorations(scene: THREE.Scene, world: RAPIER.World): void {
    // Some pillars to make the level more interesting
    const pillarPositions = [
      new THREE.Vector3(5, 2, -5),
      new THREE.Vector3(-5, 2, -5),
      new THREE.Vector3(5, 2, 5),
      new THREE.Vector3(-5, 2, 5),
    ];

    for (const pos of pillarPositions) {
      this.createCylinder(scene, world, pos, 0.5, 4, 0x666666);
    }
  }
}
