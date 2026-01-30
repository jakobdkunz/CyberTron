import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { LevelChunk } from './LevelChunk';

/**
 * Level2 - Second level to demonstrate cross-level portal transitions
 * Located at x = 1000 (LEVEL_SPACING from Level1)
 */
export class Level2 extends LevelChunk {
  constructor() {
    super(1); // Level ID 1, origin at (1000, 0, 0)
  }

  protected build(scene: THREE.Scene, world: RAPIER.World): void {
    // Ground with different color
    this.createGround(scene, world, 100, 0x553333);

    // Red cube as a landmark
    this.createBox(
      scene,
      world,
      new THREE.Vector3(0, 1, -5),
      new THREE.Vector3(2, 2, 2),
      0xff0000
    );

    // Portal back to Level 1 (green - connects to green portal in Level1) with effects
    this.addPortal(
      scene,
      world,
      new THREE.Vector3(-5, 2, 0),
      new THREE.Euler(0, Math.PI / 2, 0), // Facing left (toward Level1)
      0x00ff00,
      { enableLightning: true, enableExpansion: true }
    );

    // Within-level portal pair (cyan/magenta)
    const portalA = this.addPortal(
      scene,
      world,
      new THREE.Vector3(0, 2, 5),
      new THREE.Euler(0, Math.PI, 0),
      0x00ffff
    );

    const portalB = this.addPortal(
      scene,
      world,
      new THREE.Vector3(0, 6, -5),
      new THREE.Euler(Math.PI / 2, 0, 0), // Looking down
      0xff00ff
    );

    // Link within-level portals
    portalA.linkTo(portalB);
    portalB.linkTo(portalA);

    // Add level-specific decorations
    this.addDecorations(scene, world);
  }

  private addDecorations(scene: THREE.Scene, world: RAPIER.World): void {
    // Ramp structure (with collision)
    this.createBox(
      scene,
      world,
      new THREE.Vector3(6, 1, 0),
      new THREE.Vector3(4, 0.2, 6),
      0x886644,
      new THREE.Euler(0, 0, -Math.PI / 8)
    );

    // Some boxes scattered around (with collision)
    const boxPositions = [
      new THREE.Vector3(-4, 0.5, -3),
      new THREE.Vector3(-3, 0.5, 2),
      new THREE.Vector3(4, 0.5, 4),
      new THREE.Vector3(-4, 1.5, -3), // Stacked
    ];

    for (const pos of boxPositions) {
      this.createBox(scene, world, pos, new THREE.Vector3(1, 1, 1), 0x44aa44);
    }

    // Walls to contain the level (match skybox color)
    this.addContainmentWalls(scene, world);
  }

  private addContainmentWalls(scene: THREE.Scene, world: RAPIER.World): void {
    // North wall
    this.createBox(
      scene, world,
      new THREE.Vector3(0, 10, -50),
      new THREE.Vector3(100, 20, 1),
      0x111111
    );

    // South wall
    this.createBox(
      scene, world,
      new THREE.Vector3(0, 10, 50),
      new THREE.Vector3(100, 20, 1),
      0x111111
    );

    // East wall
    this.createBox(
      scene, world,
      new THREE.Vector3(50, 10, 0),
      new THREE.Vector3(1, 20, 100),
      0x111111
    );

    // West wall
    this.createBox(
      scene, world,
      new THREE.Vector3(-50, 10, 0),
      new THREE.Vector3(1, 20, 100),
      0x111111
    );
  }
}
