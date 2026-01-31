import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { LevelChunk } from './LevelChunk';

/**
 * Level 2 - Testing Ground B
 * Different portal configurations for testing
 * Entry from Level 1, exit to Level 3
 */
export class Level2 extends LevelChunk {
  constructor() {
    super(1); // Level ID 1
  }

  protected build(scene: THREE.Scene, world: RAPIER.World): void {
    // Ground - reddish tint to distinguish from Level 1
    this.createGround(scene, world, 100, 0x443333);

    // === Entry Portal from Hub (Level 0) ===
    this.addPortal(
      scene, world,
      new THREE.Vector3(0, 2, 20),
      new THREE.Euler(0, Math.PI, 0), // Facing -Z (into level)
      0x00ff00,
      { destinationLevelId: 0 }
    );

    // Entry platform
    this.createBox(
      scene, world,
      new THREE.Vector3(0, 0.25, 18),
      new THREE.Vector3(8, 0.5, 8),
      0x554444
    );

    // === Horizontal Portal Pair (side-to-side test) ===
    
    // Left portal (orange)
    const portalLeft = this.addPortal(
      scene, world,
      new THREE.Vector3(-15, 2, 0),
      new THREE.Euler(0, Math.PI / 2, 0), // Facing +X
      0xff8800,
      { enableExpansion: false }
    );

    // Right portal (orange)
    const portalRight = this.addPortal(
      scene, world,
      new THREE.Vector3(15, 2, 0),
      new THREE.Euler(0, -Math.PI / 2, 0), // Facing -X
      0xff8800,
      { enableExpansion: false }
    );

    portalLeft.linkTo(portalRight);
    portalRight.linkTo(portalLeft);

    // Platforms at each side portal
    this.createBox(scene, world, new THREE.Vector3(-15, 0.5, 0), new THREE.Vector3(4, 1, 4), 0x664422);
    this.createBox(scene, world, new THREE.Vector3(15, 0.5, 0), new THREE.Vector3(4, 1, 4), 0x664422);

    // === Floor-to-Wall Portal Test ===
    
    // Floor portal (purple) - you fall in
    const portalFloor = this.addPortal(
      scene, world,
      new THREE.Vector3(8, 0.05, -10),
      new THREE.Euler(-Math.PI / 2, 0, 0), // Facing up
      0x8800ff,
      { enableExpansion: false }
    );

    // Wall portal (purple) - you fly out
    const portalWall = this.addPortal(
      scene, world,
      new THREE.Vector3(-8, 3, -15),
      new THREE.Euler(0, Math.PI / 4, 0),
      0x8800ff,
      { enableExpansion: false }
    );

    portalFloor.linkTo(portalWall);
    portalWall.linkTo(portalFloor);

    // Raised platform to jump from (into floor portal)
    this.createBox(
      scene, world,
      new THREE.Vector3(8, 2, -5),
      new THREE.Vector3(4, 4, 4),
      0x446644
    );

    // Landing area near wall portal
    this.createBox(
      scene, world,
      new THREE.Vector3(-12, 0.25, -12),
      new THREE.Vector3(8, 0.5, 8),
      0x446644
    );

    // === Center Area ===
    
    // Red landmark cube
    this.createBox(
      scene, world,
      new THREE.Vector3(0, 1, 0),
      new THREE.Vector3(2, 2, 2),
      0xff0000
    );

    // === Exit Portal to Level 3 ===
    
    // Gateway arch
    this.createBox(scene, world, new THREE.Vector3(-2.5, 2.5, -25), new THREE.Vector3(0.5, 5, 0.5), 0x555555);
    this.createBox(scene, world, new THREE.Vector3(2.5, 2.5, -25), new THREE.Vector3(0.5, 5, 0.5), 0x555555);
    this.createBox(scene, world, new THREE.Vector3(0, 5.5, -25), new THREE.Vector3(6, 0.5, 0.5), 0x555555);

    // Exit portal (green) - to Level 3
    this.addPortal(
      scene, world,
      new THREE.Vector3(0, 2, -25),
      new THREE.Euler(0, 0, 0),
      0x00ff00,
      { destinationLevelId: 2 }
    );
  }
}
