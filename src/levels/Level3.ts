import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { LevelChunk } from './LevelChunk';

/**
 * Level 3 - "Block Run"
 * First designed speedrun level
 * Linear platforming course with jumps and obstacles
 */
export class Level3 extends LevelChunk {
  constructor() {
    super(2); // Level ID 2
  }

  protected build(scene: THREE.Scene, world: RAPIER.World): void {
    // No ground - void below! Fall and you're in trouble
    // Add a kill plane way below (visual only, for now)
    const voidPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(200, 200),
      new THREE.MeshBasicMaterial({ color: 0x110022, side: THREE.DoubleSide })
    );
    voidPlane.rotation.x = -Math.PI / 2;
    voidPlane.position.set(this.origin.x, this.origin.y - 50, this.origin.z - 50);
    this.addMesh(scene, voidPlane);

    // === Entry Portal from Level 2 ===
    this.addPortal(
      scene, world,
      new THREE.Vector3(0, 2, 5),
      new THREE.Euler(0, Math.PI, 0),
      0x00ff00,
      { destinationLevelId: 1 }
    );

    // Start platform (large, safe)
    this.createBox(
      scene, world,
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(10, 1, 10),
      0x3366aa
    );

    // === Section 1: Basic Jumps ===
    
    // Platform 1
    this.createBox(scene, world, new THREE.Vector3(0, 0, -12), new THREE.Vector3(4, 1, 4), 0x44aa66);
    
    // Platform 2 (slightly higher)
    this.createBox(scene, world, new THREE.Vector3(0, 1, -20), new THREE.Vector3(4, 1, 4), 0x44aa66);
    
    // Platform 3 (offset left)
    this.createBox(scene, world, new THREE.Vector3(-5, 1, -28), new THREE.Vector3(3, 1, 3), 0x44aa66);
    
    // Platform 4 (offset right, higher)
    this.createBox(scene, world, new THREE.Vector3(3, 2, -35), new THREE.Vector3(3, 1, 3), 0x44aa66);

    // === Section 2: Narrow Path ===
    
    // Long narrow beam
    this.createBox(scene, world, new THREE.Vector3(0, 2, -47), new THREE.Vector3(1.5, 1, 16), 0xaa6644);
    
    // === Section 3: Staircase Jumps ===
    
    for (let i = 0; i < 6; i++) {
      this.createBox(
        scene, world,
        new THREE.Vector3(-3 + i * 1.5, 3 + i * 1.2, -60 - i * 4),
        new THREE.Vector3(2.5, 0.5, 2.5),
        0x66aa44
      );
    }

    // === Section 4: Wide Gap Challenge ===
    
    // Landing after stairs
    this.createBox(scene, world, new THREE.Vector3(6, 9, -85), new THREE.Vector3(6, 1, 6), 0x4488aa);
    
    // Far platform (big jump!)
    this.createBox(scene, world, new THREE.Vector3(6, 8, -98), new THREE.Vector3(5, 1, 5), 0xaa4444);

    // === Section 5: Zigzag Platforms ===
    
    const zigzagPositions = [
      { x: 0, z: -108 },
      { x: -6, z: -116 },
      { x: 2, z: -124 },
      { x: -4, z: -132 },
      { x: 4, z: -140 },
    ];

    for (let i = 0; i < zigzagPositions.length; i++) {
      this.createBox(
        scene, world,
        new THREE.Vector3(zigzagPositions[i].x, 7 - i * 0.5, zigzagPositions[i].z),
        new THREE.Vector3(3, 1, 3),
        0x8844aa
      );
    }

    // === Portal Shortcut (optional) ===
    
    // Shortcut portal near start (if you're skilled enough to reach it)
    const shortcutA = this.addPortal(
      scene, world,
      new THREE.Vector3(8, 3, -8),
      new THREE.Euler(0, -Math.PI / 2, 0),
      0xffff00, // Yellow for shortcuts
      { enableExpansion: false }
    );

    // Comes out partway through the level
    const shortcutB = this.addPortal(
      scene, world,
      new THREE.Vector3(10, 10, -75),
      new THREE.Euler(0, -Math.PI / 2, 0),
      0xffff00,
      { enableExpansion: false }
    );

    shortcutA.linkTo(shortcutB);
    shortcutB.linkTo(shortcutA);

    // Platform to reach shortcut A
    this.createBox(scene, world, new THREE.Vector3(6, 1.5, -8), new THREE.Vector3(2, 3, 2), 0xaaaa44);

    // === Final Section: Victory Run ===
    
    // Final platform before exit
    this.createBox(
      scene, world,
      new THREE.Vector3(0, 4, -150),
      new THREE.Vector3(12, 1, 12),
      0x44aaaa
    );

    // Victory pillars
    this.createCylinder(scene, world, new THREE.Vector3(-4, 7, -155), 0.4, 5, 0xffcc00);
    this.createCylinder(scene, world, new THREE.Vector3(4, 7, -155), 0.4, 5, 0xffcc00);

    // Exit portal to Level 4
    this.addPortal(
      scene, world,
      new THREE.Vector3(0, 6, -158),
      new THREE.Euler(0, 0, 0),
      0x00ff00,
      { destinationLevelId: 3 }
    );

    // Add some ambient lighting cues (glowing blocks)
    this.addGlowingMarkers(scene, world);
  }

  private addGlowingMarkers(scene: THREE.Scene, _world: RAPIER.World): void {
    // Small glowing cubes to guide the path
    const markerPositions = [
      new THREE.Vector3(0, 1.5, -6),
      new THREE.Vector3(0, 2.5, -16),
      new THREE.Vector3(-5, 2.5, -24),
      new THREE.Vector3(3, 3.5, -31),
      new THREE.Vector3(0, 3.5, -40),
    ];

    for (const pos of markerPositions) {
      const geo = new THREE.BoxGeometry(0.3, 0.3, 0.3);
      const mat = new THREE.MeshBasicMaterial({ color: 0x00ff88 });
      const marker = new THREE.Mesh(geo, mat);
      marker.position.copy(pos.clone().add(this.origin));
      this.addMesh(scene, marker);
      // No collision - just visual guides
    }
  }
}
