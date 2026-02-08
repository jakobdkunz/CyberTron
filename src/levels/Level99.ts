import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { LevelChunk } from './LevelChunk';

/**
 * Level 99 - "Gateway" (Main Campaign Start)
 * First level of the main campaign
 * Entry from Hub, introduces the campaign's visual style
 */
export class Level99 extends LevelChunk {
  constructor() {
    super(99); // Level ID 99 (Campaign - moved out of the way)
  }

  protected build(scene: THREE.Scene, world: RAPIER.World): void {
    this.enqueueBuildStep(() => {
      // Ground - near-black with blue tint
      this.createGround(scene, world, 150, 0x030306);
    });

    this.enqueueBuildStep(() => {
      // === Entry Portal from Hub (Level 1) ===
      this.createBox(scene, world, new THREE.Vector3(-2.5, 2.5, 15), new THREE.Vector3(0.5, 5, 0.5), 0x030508);
      this.createBox(scene, world, new THREE.Vector3(2.5, 2.5, 15), new THREE.Vector3(0.5, 5, 0.5), 0x030508);
      this.createBox(scene, world, new THREE.Vector3(0, 5.5, 15), new THREE.Vector3(6, 0.5, 0.5), 0x030508);
      this.addPortal(
        scene, world,
        new THREE.Vector3(0, 2, 15),
        new THREE.Euler(0, Math.PI, 0),
        0x4488ff,
        { destinationLevelId: 1 }
      );
      this.createBox(scene, world, new THREE.Vector3(0, 0.25, 12), new THREE.Vector3(10, 0.5, 6), 0x030506);
    });

    this.enqueueBuildStep(() => {
      // === Welcome Area ===
      this.createCylinder(scene, world, new THREE.Vector3(0, 3, 0), 1.5, 6, 0x030406);
      const monumentTop = new THREE.Mesh(
        new THREE.SphereGeometry(1.2, 32, 32),
        new THREE.MeshBasicMaterial({ color: 0x88aaff })
      );
      monumentTop.position.set(this.origin.x, this.origin.y + 7, this.origin.z);
      this.addMesh(scene, monumentTop);

      for (let i = 0; i < 6; i++) {
        const angle = (i / 6) * Math.PI * 2;
        const radius = 12;
        const x = Math.cos(angle) * radius;
        const z = Math.sin(angle) * radius;
        this.createCylinder(scene, world, new THREE.Vector3(x, 2, z), 0.6, 4, 0x030406);
      }
    });

    this.enqueueBuildStep(() => {
      // === Path to First Challenge ===
      this.createBox(scene, world, new THREE.Vector3(0, 0.1, -15), new THREE.Vector3(8, 0.2, 20), 0x030405);

      for (let i = 0; i < 4; i++) {
        const z = -8 - i * 6;
        const leftLight = new THREE.Mesh(
          new THREE.BoxGeometry(0.3, 1.5, 0.3),
          new THREE.MeshBasicMaterial({ color: 0x66aaff })
        );
        leftLight.position.set(this.origin.x - 5, this.origin.y + 0.75, this.origin.z + z);
        this.addMesh(scene, leftLight);

        const rightLight = new THREE.Mesh(
          new THREE.BoxGeometry(0.3, 1.5, 0.3),
          new THREE.MeshBasicMaterial({ color: 0x66aaff })
        );
        rightLight.position.set(this.origin.x + 5, this.origin.y + 0.75, this.origin.z + z);
        this.addMesh(scene, rightLight);
      }
    });

    this.enqueueBuildStep(() => {
      // === First Challenge Area ===
      this.createBox(scene, world, new THREE.Vector3(0, 1, -35), new THREE.Vector3(16, 2, 12), 0x030406);
      for (let i = 0; i < 4; i++) {
        this.createBox(
          scene, world,
          new THREE.Vector3(0, 0.25 + i * 0.5, -27 + i * 0.8),
          new THREE.Vector3(6, 0.5, 1),
          0x030405
        );
      }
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
    });

    this.enqueueBuildStep(() => {
      // === Exit to Next Campaign Level (placeholder for Level 11) ===
      this.createBox(scene, world, new THREE.Vector3(-2.5, 4.5, -50), new THREE.Vector3(0.5, 5, 0.5), 0x040608);
      this.createBox(scene, world, new THREE.Vector3(2.5, 4.5, -50), new THREE.Vector3(0.5, 5, 0.5), 0x040608);
      this.createBox(scene, world, new THREE.Vector3(0, 7.5, -50), new THREE.Vector3(6, 0.5, 0.5), 0x040608);
      this.addPortal(
        scene, world,
        new THREE.Vector3(0, 4, -50),
        new THREE.Euler(0, 0, 0),
        0x00ff00,
        { destinationLevelId: 1 }
      );
      const signGeo = new THREE.BoxGeometry(4, 1.5, 0.2);
      const signMat = new THREE.MeshBasicMaterial({ color: 0x080500 });
      const sign = new THREE.Mesh(signGeo, signMat);
      sign.position.set(this.origin.x + 5, this.origin.y + 5, this.origin.z - 50);
      this.addMesh(scene, sign);
    });
  }
}
