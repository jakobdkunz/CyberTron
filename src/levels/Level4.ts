import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { LevelChunk } from './LevelChunk';

/**
 * Level 4 - "Vertical Challenge"
 * Advanced speedrun level with vertical elements and portal flings
 * Final level - loops back to Level 1 on completion
 */
export class Level4 extends LevelChunk {
  constructor() {
    super(3); // Level ID 3
  }

  protected build(scene: THREE.Scene, world: RAPIER.World): void {
    // Void below
    const voidPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(200, 200),
      new THREE.MeshBasicMaterial({ color: 0x220011, side: THREE.DoubleSide })
    );
    voidPlane.rotation.x = -Math.PI / 2;
    voidPlane.position.set(this.origin.x, this.origin.y - 100, this.origin.z - 30);
    this.addMesh(scene, voidPlane);

    // === Entry Portal from Level 3 ===
    this.addPortal(
      scene, world,
      new THREE.Vector3(0, 2, 5),
      new THREE.Euler(0, Math.PI, 0),
      0x00ff00,
      { destinationLevelId: 2 }
    );

    // Start platform
    this.createBox(
      scene, world,
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(8, 1, 8),
      0xaa3366
    );

    // === Section 1: Tower Ascent ===
    
    // Central tower structure
    this.createBox(scene, world, new THREE.Vector3(0, 5, -15), new THREE.Vector3(2, 10, 2), 0x555555);
    
    // Spiral platforms around tower
    const spiralPlatforms = [
      { x: 4, y: 2, z: -12 },
      { x: 5, y: 4, z: -16 },
      { x: 3, y: 6, z: -20 },
      { x: -2, y: 8, z: -20 },
      { x: -5, y: 10, z: -16 },
      { x: -4, y: 12, z: -12 },
      { x: 0, y: 14, z: -10 },
    ];

    for (const p of spiralPlatforms) {
      this.createBox(scene, world, new THREE.Vector3(p.x, p.y, p.z), new THREE.Vector3(2.5, 0.5, 2.5), 0x6633aa);
    }

    // Top of tower landing
    this.createBox(scene, world, new THREE.Vector3(0, 16, -15), new THREE.Vector3(5, 0.5, 5), 0x8844cc);

    // === Section 2: Portal Fling ===
    
    // Floor portal - jump in to gain momentum
    const flingEntry = this.addPortal(
      scene, world,
      new THREE.Vector3(0, 16.1, -25),
      new THREE.Euler(-Math.PI / 2, 0, 0), // Facing up
      0xff00ff,
      { enableExpansion: false }
    );

    // Wall portal - fling out horizontally with speed
    const flingExit = this.addPortal(
      scene, world,
      new THREE.Vector3(-15, 20, -40),
      new THREE.Euler(0, Math.PI / 2, 0), // Facing +X
      0xff00ff,
      { enableExpansion: false }
    );

    flingEntry.linkTo(flingExit);
    flingExit.linkTo(flingEntry);

    // Platform to drop from into fling
    this.createBox(scene, world, new THREE.Vector3(0, 22, -25), new THREE.Vector3(4, 0.5, 4), 0xaa4488);
    
    // Ramp up to drop platform
    this.createBox(
      scene, world,
      new THREE.Vector3(0, 19, -20),
      new THREE.Vector3(3, 0.3, 8),
      0x884466,
      new THREE.Euler(-0.2, 0, 0)
    );

    // Landing after fling (far away - need momentum!)
    this.createBox(scene, world, new THREE.Vector3(10, 18, -40), new THREE.Vector3(8, 1, 8), 0x44aa88);

    // === Section 3: Descent Challenge ===
    
    // Series of descending platforms
    for (let i = 0; i < 8; i++) {
      const angle = i * 0.8;
      const radius = 8;
      this.createBox(
        scene, world,
        new THREE.Vector3(
          10 + Math.cos(angle) * radius,
          16 - i * 2,
          -45 - i * 5 + Math.sin(angle) * radius
        ),
        new THREE.Vector3(2.5, 0.5, 2.5),
        i % 2 === 0 ? 0x44aaaa : 0xaa8844
      );
    }

    // === Section 4: Speed Corridor ===
    
    // Long platform for building speed
    this.createBox(scene, world, new THREE.Vector3(10, 0, -90), new THREE.Vector3(6, 1, 30), 0x448866);
    
    // Walls to keep you on track
    this.createBox(scene, world, new THREE.Vector3(6.5, 1.5, -90), new THREE.Vector3(0.5, 3, 30), 0x336655);
    this.createBox(scene, world, new THREE.Vector3(13.5, 1.5, -90), new THREE.Vector3(0.5, 3, 30), 0x336655);

    // === Section 5: Final Gauntlet ===
    
    // Narrow pillars to navigate
    const pillarPositions = [
      { x: 8, z: -115 },
      { x: 12, z: -120 },
      { x: 6, z: -125 },
      { x: 14, z: -130 },
      { x: 10, z: -135 },
    ];

    for (const p of pillarPositions) {
      this.createBox(scene, world, new THREE.Vector3(p.x, 1, p.z), new THREE.Vector3(2, 2, 2), 0xcc6644);
    }

    // Final approach
    this.createBox(scene, world, new THREE.Vector3(10, 0, -145), new THREE.Vector3(8, 1, 10), 0x66ccaa);

    // === Victory Platform & Exit ===
    
    // Grand finale platform
    this.createBox(
      scene, world,
      new THREE.Vector3(10, 2, -165),
      new THREE.Vector3(16, 1, 16),
      0xffcc00
    );

    // Victory structure
    this.createCylinder(scene, world, new THREE.Vector3(5, 6, -170), 0.5, 7, 0xffffff);
    this.createCylinder(scene, world, new THREE.Vector3(15, 6, -170), 0.5, 7, 0xffffff);
    this.createBox(scene, world, new THREE.Vector3(10, 10, -170), new THREE.Vector3(12, 1, 2), 0xffffff);

    // "FINISH" markers (small cubes)
    const finishColors = [0xff0000, 0xff8800, 0xffff00, 0x00ff00, 0x0088ff, 0x8800ff];
    for (let i = 0; i < 6; i++) {
      const geo = new THREE.BoxGeometry(1, 1, 1);
      const mat = new THREE.MeshBasicMaterial({ color: finishColors[i] });
      const cube = new THREE.Mesh(geo, mat);
      cube.position.set(this.origin.x + 5 + i * 2, this.origin.y + 11.5, this.origin.z - 170);
      this.addMesh(scene, cube);
    }

    // Exit portal - returns to Hub (Level 0)!
    // Testing area cycle complete: Hub -> 1 -> 2 -> 3 -> Hub
    this.addPortal(
      scene, world,
      new THREE.Vector3(10, 4, -175),
      new THREE.Euler(0, 0, 0),
      0x00ff00,
      { destinationLevelId: 0 }
    );

    // === Bonus: Speedrun Shortcut Portal ===
    
    // Hidden shortcut for advanced players
    // Requires precise jump from tower top
    const secretEntry = this.addPortal(
      scene, world,
      new THREE.Vector3(-10, 18, -15),
      new THREE.Euler(0, Math.PI / 2, 0),
      0xff4400,
      { enableExpansion: false }
    );

    const secretExit = this.addPortal(
      scene, world,
      new THREE.Vector3(10, 3, -150),
      new THREE.Euler(0, 0, 0),
      0xff4400,
      { enableExpansion: false }
    );

    secretEntry.linkTo(secretExit);
    secretExit.linkTo(secretEntry);

    // Small platform to reach secret
    this.createBox(scene, world, new THREE.Vector3(-8, 16, -15), new THREE.Vector3(1.5, 0.3, 1.5), 0x883300);
  }
}
