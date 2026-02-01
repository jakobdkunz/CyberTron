import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { LevelChunk } from './LevelChunk';

/**
 * Level 10 - "Gateway" (Main Campaign Start)
 * First level of the main campaign
 * Entry from Hub, introduces the campaign's visual style
 */
export class Level10 extends LevelChunk {
  constructor() {
    super(99); // Level ID 99 (Campaign - moved out of the way)
  }

  protected build(scene: THREE.Scene, world: RAPIER.World): void {
    // Ground - bluish tint for campaign aesthetic
    this.createGround(scene, world, 150, 0x222244);

    // === Entry Portal from Hub (Level 1) ===
    
    // Entry gateway structure
    this.createBox(
      scene, world,
      new THREE.Vector3(-2.5, 2.5, 15),
      new THREE.Vector3(0.5, 5, 0.5),
      0x4466aa
    );
    this.createBox(
      scene, world,
      new THREE.Vector3(2.5, 2.5, 15),
      new THREE.Vector3(0.5, 5, 0.5),
      0x4466aa
    );
    this.createBox(
      scene, world,
      new THREE.Vector3(0, 5.5, 15),
      new THREE.Vector3(6, 0.5, 0.5),
      0x4466aa
    );

    // Entry portal (blue) - links back to Hub
    this.addPortal(
      scene, world,
      new THREE.Vector3(0, 2, 15),
      new THREE.Euler(0, Math.PI, 0), // Facing into level (-Z)
      0x4488ff,
      { destinationLevelId: 1 }
    );

    // Entry platform
    this.createBox(
      scene, world,
      new THREE.Vector3(0, 0.25, 12),
      new THREE.Vector3(10, 0.5, 6),
      0x334466
    );

    // === Welcome Area ===
    
    // Central monument
    this.createCylinder(scene, world, new THREE.Vector3(0, 3, 0), 1.5, 6, 0x556688);
    
    // Glowing top
    const monumentTop = new THREE.Mesh(
      new THREE.SphereGeometry(1.2, 32, 32),
      new THREE.MeshBasicMaterial({ color: 0x88aaff })
    );
    monumentTop.position.set(this.origin.x, this.origin.y + 7, this.origin.z);
    this.addMesh(scene, monumentTop);

    // Surrounding pillars
    for (let i = 0; i < 6; i++) {
      const angle = (i / 6) * Math.PI * 2;
      const radius = 12;
      const x = Math.cos(angle) * radius;
      const z = Math.sin(angle) * radius;
      this.createCylinder(scene, world, new THREE.Vector3(x, 2, z), 0.6, 4, 0x445577);
    }

    // === Path to First Challenge ===
    
    // Wide path forward
    this.createBox(
      scene, world,
      new THREE.Vector3(0, 0.1, -15),
      new THREE.Vector3(8, 0.2, 20),
      0x334455
    );

    // Decorative side lights
    for (let i = 0; i < 4; i++) {
      const z = -8 - i * 6;
      
      // Left light
      const leftLight = new THREE.Mesh(
        new THREE.BoxGeometry(0.3, 1.5, 0.3),
        new THREE.MeshBasicMaterial({ color: 0x66aaff })
      );
      leftLight.position.set(this.origin.x - 5, this.origin.y + 0.75, this.origin.z + z);
      this.addMesh(scene, leftLight);
      
      // Right light
      const rightLight = new THREE.Mesh(
        new THREE.BoxGeometry(0.3, 1.5, 0.3),
        new THREE.MeshBasicMaterial({ color: 0x66aaff })
      );
      rightLight.position.set(this.origin.x + 5, this.origin.y + 0.75, this.origin.z + z);
      this.addMesh(scene, rightLight);
    }

    // === First Challenge Area ===
    
    // Raised platform with stairs
    this.createBox(
      scene, world,
      new THREE.Vector3(0, 1, -35),
      new THREE.Vector3(16, 2, 12),
      0x445566
    );

    // Stairs leading up
    for (let i = 0; i < 4; i++) {
      this.createBox(
        scene, world,
        new THREE.Vector3(0, 0.25 + i * 0.5, -27 + i * 0.8),
        new THREE.Vector3(6, 0.5, 1),
        0x3a4a5a
      );
    }

    // Portal test area - within-level pair to practice
    const practiceA = this.addPortal(
      scene, world,
      new THREE.Vector3(-5, 4, -38),
      new THREE.Euler(0, Math.PI / 4, 0),
      0x88ffaa,
      { enableExpansion: false }
    );

    const practiceB = this.addPortal(
      scene, world,
      new THREE.Vector3(5, 4, -38),
      new THREE.Euler(0, -Math.PI / 4, 0),
      0x88ffaa,
      { enableExpansion: false }
    );

    practiceA.linkTo(practiceB);
    practiceB.linkTo(practiceA);

    // === Exit to Next Campaign Level (placeholder for Level 11) ===
    
    // For now, exit leads back to hub (until Level 11 is created)
    // TODO: Update destinationLevelId to 11 when that level exists
    
    // Exit gateway
    this.createBox(
      scene, world,
      new THREE.Vector3(-2.5, 4.5, -50),
      new THREE.Vector3(0.5, 5, 0.5),
      0x6688aa
    );
    this.createBox(
      scene, world,
      new THREE.Vector3(2.5, 4.5, -50),
      new THREE.Vector3(0.5, 5, 0.5),
      0x6688aa
    );
    this.createBox(
      scene, world,
      new THREE.Vector3(0, 7.5, -50),
      new THREE.Vector3(6, 0.5, 0.5),
      0x6688aa
    );

    // Exit portal (green for now - returns to hub until more campaign levels exist)
    this.addPortal(
      scene, world,
      new THREE.Vector3(0, 4, -50),
      new THREE.Euler(0, 0, 0),
      0x00ff00,
      { destinationLevelId: 1 }
    );

    // "Coming Soon" sign (visual only)
    const signGeo = new THREE.BoxGeometry(4, 1.5, 0.2);
    const signMat = new THREE.MeshBasicMaterial({ color: 0xffaa00 });
    const sign = new THREE.Mesh(signGeo, signMat);
    sign.position.set(this.origin.x + 5, this.origin.y + 5, this.origin.z - 50);
    this.addMesh(scene, sign);
  }
}
