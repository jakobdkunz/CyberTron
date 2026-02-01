import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { LevelChunk } from './LevelChunk';
import { createTronBlock } from './StyleBlocks';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { PLAYER_HEIGHT, LEVEL_SPACING } from '../types';

/**
 * Level 11 - Grapple Tutorial
 * A large pit that requires grappling to cross.
 * Features suspended platforms and grapple points above the void.
 * Green and magenta color scheme for visual balance.
 */
export class Level11 extends LevelChunk {
  private lineMaterials: LineMaterial[] = [];

  // Color palette - green primary with magenta accent
  private colors = {
    // Greens
    greenPrimary: 0x00ff88,
    greenBright: 0x44ffaa,
    greenCyan: 0x00ffcc,
    greenLime: 0x88ff44,
    // Magenta/Pink accents
    magentaPrimary: 0xff44aa,
    magentaBright: 0xff66cc,
    magentaDeep: 0xcc2288,
    // Bases
    darkGreen: 0x0a2a1a,
    darkMagenta: 0x2a0a1a,
    darkNeutral: 0x121218,
  };

  constructor() {
    super(3); // Level ID 3 (Grapple Tutorial)
  }

  unload(scene: THREE.Scene, world: RAPIER.World): void {
    this.lineMaterials = [];
    super.unload(scene, world);
  }

  onResize(width: number, height: number): void {
    for (const mat of this.lineMaterials) {
      mat.resolution.set(width, height);
    }
  }

  protected build(scene: THREE.Scene, world: RAPIER.World): void {
    const levelWidth = 60;
    const levelLength = 100;
    const pitDepth = 50;
    const platformHeight = 0;

    // Fixed bevel size for consistent, symmetrical beveling
    const standardBevel = 0.5;
    const largeBevel = 0.7;

    // Configure death plane - player respawns at end of Level 2 (in front of exit portal to L3)
    // Level 2's exit portal is at local Z = -45 (facing +Z), so respawn at Z = -40 looking at it
    // Level 2's origin is at (2 * LEVEL_SPACING, 0, 0) = (2000, 0, 0)
    const level2OriginX = 2 * LEVEL_SPACING;
    this.deathPlane = {
      fadeStartY: -10,  // Start fading when player falls 10 units below floor
      fadeEndY: -45,    // Teleport at 45 units down (just above pit bottom at -50)
      respawnLevelId: 2,  // Respawn in Level 2
      respawnPosition: {
        x: level2OriginX,          // Level 2's X origin
        y: PLAYER_HEIGHT,          // Standing height
        z: -40,                    // In front of L2's exit portal (at local Z = -45)
      },
      respawnYaw: Math.PI,  // Facing -Z (looking at the exit portal)
    };

    const startPlatformZ = levelLength / 2 - 8; // Z = 42 in local coords

    // === STARTING PLATFORM (green) ===
    const startPlatform = createTronBlock(
      new THREE.Vector3(0, platformHeight - 1, startPlatformZ).add(this.origin),
      new THREE.Vector3(16, 2, 16),
      {
        edgeColor: this.colors.greenBright,
        baseColor: this.colors.darkGreen,
        bevelSize: standardBevel,
        world,
      }
    );
    scene.add(startPlatform.mesh);
    this.objects.push(startPlatform.mesh);
    if (startPlatform.body) this.bodies.push(startPlatform.body);
    if (startPlatform.lineMaterials) this.lineMaterials.push(...startPlatform.lineMaterials);

    // === ENTRY PORTAL ===
    const entryPortalRadius = 3.75;
    this.addPortal(
      scene, world,
      new THREE.Vector3(0, entryPortalRadius, startPlatformZ + 5),
      new THREE.Euler(0, Math.PI, 0),
      this.colors.greenPrimary,
      { destinationLevelId: 2, radius: entryPortalRadius }
    );

    // === PIT WALLS ===
    this.createPitWalls(scene, world, levelWidth, levelLength, pitDepth);

    // === GRAPPLE POINTS ===
    this.createGrapplePoints(scene, world, standardBevel, largeBevel);

    // === FLOATING ACCENT BLOCKS ===
    this.createFloatingAccents(scene, world, standardBevel);

    // === END PLATFORM (lime/green) ===
    const endPlatformZ = -levelLength / 2 + 12;
    const endPlatform = createTronBlock(
      new THREE.Vector3(0, platformHeight - 1, endPlatformZ).add(this.origin),
      new THREE.Vector3(20, 2, 20),
      {
        edgeColor: this.colors.greenLime,
        baseColor: this.colors.darkGreen,
        bevelSize: standardBevel,
        world,
      }
    );
    scene.add(endPlatform.mesh);
    this.objects.push(endPlatform.mesh);
    if (endPlatform.body) this.bodies.push(endPlatform.body);
    if (endPlatform.lineMaterials) this.lineMaterials.push(...endPlatform.lineMaterials);

    // Victory marker (magenta accent)
    const victoryPillar = createTronBlock(
      new THREE.Vector3(0, 5, endPlatformZ).add(this.origin),
      new THREE.Vector3(3, 8, 3),
      {
        edgeColor: this.colors.magentaBright,
        baseColor: this.colors.darkMagenta,
        bevelSize: largeBevel,
        world,
      }
    );
    scene.add(victoryPillar.mesh);
    this.objects.push(victoryPillar.mesh);
    if (victoryPillar.body) this.bodies.push(victoryPillar.body);
    if (victoryPillar.lineMaterials) this.lineMaterials.push(...victoryPillar.lineMaterials);

    // === CEILING ===
    this.createCeiling(scene, world, levelWidth, levelLength, 30);

    // === LIGHTING ===
    this.createLighting(scene, levelLength);

    // === DEATH PLANE ===
    this.createDeathPlane(scene, levelWidth, levelLength, pitDepth);
  }

  private createPitWalls(
    scene: THREE.Scene,
    world: RAPIER.World,
    width: number,
    length: number,
    depth: number
  ): void {
    const wallMat = new THREE.MeshStandardMaterial({
      color: this.colors.darkGreen,
      metalness: 0.3,
      roughness: 0.7,
    });

    // Left wall (tagged as non-grappable)
    const leftWallGeo = new THREE.PlaneGeometry(length, depth);
    const leftWall = new THREE.Mesh(leftWallGeo, wallMat);
    leftWall.rotation.y = Math.PI / 2;
    leftWall.position.set(this.origin.x - width / 2, this.origin.y - depth / 2, this.origin.z);
    leftWall.userData.noGrapple = true;
    scene.add(leftWall);
    this.objects.push(leftWall);

    const leftWallBody = RAPIER.RigidBodyDesc.fixed()
      .setTranslation(this.origin.x - width / 2, this.origin.y - depth / 2, this.origin.z);
    const leftBody = world.createRigidBody(leftWallBody);
    world.createCollider(RAPIER.ColliderDesc.cuboid(0.5, depth / 2, length / 2), leftBody);
    this.addBody(leftBody);

    // Right wall (tagged as non-grappable)
    const rightWallGeo = new THREE.PlaneGeometry(length, depth);
    const rightWall = new THREE.Mesh(rightWallGeo, wallMat);
    rightWall.rotation.y = -Math.PI / 2;
    rightWall.position.set(this.origin.x + width / 2, this.origin.y - depth / 2, this.origin.z);
    rightWall.userData.noGrapple = true;
    scene.add(rightWall);
    this.objects.push(rightWall);

    const rightWallBody = RAPIER.RigidBodyDesc.fixed()
      .setTranslation(this.origin.x + width / 2, this.origin.y - depth / 2, this.origin.z);
    const rightBody = world.createRigidBody(rightWallBody);
    world.createCollider(RAPIER.ColliderDesc.cuboid(0.5, depth / 2, length / 2), rightBody);
    this.addBody(rightBody);

    // Green edge lines (tagged as non-grappable)
    const edgeMat = new THREE.MeshBasicMaterial({ color: this.colors.greenPrimary });
    
    const leftEdgeGeo = new THREE.BoxGeometry(0.2, 0.2, length);
    const leftEdge = new THREE.Mesh(leftEdgeGeo, edgeMat);
    leftEdge.position.set(this.origin.x - width / 2 + 0.1, this.origin.y, this.origin.z);
    leftEdge.userData.noGrapple = true;
    scene.add(leftEdge);
    this.objects.push(leftEdge);

    const rightEdgeGeo = new THREE.BoxGeometry(0.2, 0.2, length);
    const rightEdge = new THREE.Mesh(rightEdgeGeo, edgeMat);
    rightEdge.position.set(this.origin.x + width / 2 - 0.1, this.origin.y, this.origin.z);
    rightEdge.userData.noGrapple = true;
    scene.add(rightEdge);
    this.objects.push(rightEdge);

    // Magenta accent lines on walls (tagged as non-grappable)
    const accentMat = new THREE.MeshBasicMaterial({ color: this.colors.magentaPrimary });
    for (let y = -10; y >= -40; y -= 15) {
      const leftAccent = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.15, length * 0.8), accentMat);
      leftAccent.position.set(this.origin.x - width / 2 + 0.2, this.origin.y + y, this.origin.z);
      leftAccent.userData.noGrapple = true;
      scene.add(leftAccent);
      this.objects.push(leftAccent);

      const rightAccent = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.15, length * 0.8), accentMat);
      rightAccent.position.set(this.origin.x + width / 2 - 0.2, this.origin.y + y, this.origin.z);
      rightAccent.userData.noGrapple = true;
      scene.add(rightAccent);
      this.objects.push(rightAccent);
    }
  }

  private createGrapplePoints(
    scene: THREE.Scene,
    world: RAPIER.World,
    standardBevel: number,
    largeBevel: number
  ): void {
    // Main grapple pillars - alternating green and magenta
    const mainPoints = [
      { x: 0, y: 12, z: 25, size: 5, green: true },
      { x: -10, y: 10, z: 12, size: 4, green: false },  // Magenta
      { x: 10, y: 14, z: -2, size: 5, green: true },
      { x: -6, y: 11, z: -18, size: 4, green: false },  // Magenta
      { x: 6, y: 13, z: -32, size: 4.5, green: true },
    ];

    for (const point of mainPoints) {
      const edgeColor = point.green ? this.colors.greenBright : this.colors.magentaBright;
      const baseColor = point.green ? this.colors.darkGreen : this.colors.darkMagenta;
      
      const pillar = createTronBlock(
        new THREE.Vector3(point.x, point.y, point.z).add(this.origin),
        new THREE.Vector3(point.size, point.size, point.size), // Cubic for symmetry
        {
          edgeColor,
          baseColor,
          bevelSize: largeBevel,
          world,
        }
      );
      scene.add(pillar.mesh);
      this.objects.push(pillar.mesh);
      if (pillar.body) this.bodies.push(pillar.body);
      if (pillar.lineMaterials) this.lineMaterials.push(...pillar.lineMaterials);
    }

    // Smaller stepping stones - alternating colors
    const smallPoints = [
      { x: -5, y: 8, z: 18, size: 3, green: true },
      { x: 5, y: 9, z: 5, size: 2.5, green: false },
      { x: 0, y: 12, z: -10, size: 3, green: true },
      { x: -4, y: 10, z: -25, size: 2.5, green: false },
    ];

    for (const point of smallPoints) {
      const edgeColor = point.green ? this.colors.greenCyan : this.colors.magentaDeep;
      const baseColor = point.green ? this.colors.darkGreen : this.colors.darkMagenta;
      
      const smallPillar = createTronBlock(
        new THREE.Vector3(point.x, point.y, point.z).add(this.origin),
        new THREE.Vector3(point.size, point.size, point.size),
        {
          edgeColor,
          baseColor,
          bevelSize: standardBevel,
          world,
        }
      );
      scene.add(smallPillar.mesh);
      this.objects.push(smallPillar.mesh);
      if (smallPillar.body) this.bodies.push(smallPillar.body);
      if (smallPillar.lineMaterials) this.lineMaterials.push(...smallPillar.lineMaterials);
    }
  }

  private createFloatingAccents(scene: THREE.Scene, world: RAPIER.World, bevel: number): void {
    // Floating decorative blocks - magenta accents scattered around
    const accents = [
      { x: 15, y: 8, z: 20, size: 2 },
      { x: -15, y: 6, z: 15, size: 1.5 },
      { x: 18, y: 12, z: 0, size: 2 },
      { x: -18, y: 10, z: -10, size: 1.5 },
      { x: 16, y: 7, z: -25, size: 2 },
      { x: -16, y: 9, z: -35, size: 1.5 },
    ];

    for (const accent of accents) {
      const block = createTronBlock(
        new THREE.Vector3(accent.x, accent.y, accent.z).add(this.origin),
        new THREE.Vector3(accent.size, accent.size, accent.size),
        {
          edgeColor: this.colors.magentaPrimary,
          baseColor: this.colors.darkMagenta,
          bevelSize: bevel,
          world,
        }
      );
      scene.add(block.mesh);
      this.objects.push(block.mesh);
      if (block.body) this.bodies.push(block.body);
      if (block.lineMaterials) this.lineMaterials.push(...block.lineMaterials);
    }

    // Green floating accents on opposite sides
    const greenAccents = [
      { x: -20, y: 10, z: 22, size: 1.5 },
      { x: 20, y: 8, z: 8, size: 2 },
      { x: -20, y: 11, z: -5, size: 1.5 },
      { x: 20, y: 9, z: -20, size: 2 },
      { x: -20, y: 7, z: -40, size: 1.5 },
    ];

    for (const accent of greenAccents) {
      const block = createTronBlock(
        new THREE.Vector3(accent.x, accent.y, accent.z).add(this.origin),
        new THREE.Vector3(accent.size, accent.size, accent.size),
        {
          edgeColor: this.colors.greenPrimary,
          baseColor: this.colors.darkGreen,
          bevelSize: bevel,
          world,
        }
      );
      scene.add(block.mesh);
      this.objects.push(block.mesh);
      if (block.body) this.bodies.push(block.body);
      if (block.lineMaterials) this.lineMaterials.push(...block.lineMaterials);
    }
  }

  private createCeiling(
    scene: THREE.Scene,
    world: RAPIER.World,
    width: number,
    length: number,
    height: number
  ): void {
    const ceilingGeo = new THREE.PlaneGeometry(width, length);
    const ceilingMat = new THREE.MeshStandardMaterial({
      color: this.colors.darkNeutral,
      metalness: 0.1,
      roughness: 0.9,
      side: THREE.DoubleSide,
    });
    const ceiling = new THREE.Mesh(ceilingGeo, ceilingMat);
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.set(this.origin.x, this.origin.y + height, this.origin.z);
    ceiling.userData.noGrapple = true; // Tag as non-grappable
    scene.add(ceiling);
    this.objects.push(ceiling);

    // Add ceiling collision
    const ceilingBody = RAPIER.RigidBodyDesc.fixed()
      .setTranslation(this.origin.x, this.origin.y + height, this.origin.z);
    const body = world.createRigidBody(ceilingBody);
    world.createCollider(RAPIER.ColliderDesc.cuboid(width / 2, 0.5, length / 2), body);
    this.addBody(body);
  }

  private createLighting(scene: THREE.Scene, levelLength: number): void {
    // Green lights on one side
    for (let z = -30; z <= 40; z += 20) {
      const light = new THREE.PointLight(this.colors.greenPrimary, 0.3, 35);
      light.position.set(this.origin.x - 15, this.origin.y + 12, this.origin.z + z);
      scene.add(light);
      this.objects.push(light);
    }

    // Magenta lights on the other side
    for (let z = -20; z <= 30; z += 20) {
      const light = new THREE.PointLight(this.colors.magentaPrimary, 0.25, 35);
      light.position.set(this.origin.x + 15, this.origin.y + 12, this.origin.z + z);
      scene.add(light);
      this.objects.push(light);
    }

    // Goal light (lime green)
    const goalLight = new THREE.PointLight(this.colors.greenLime, 0.5, 30);
    goalLight.position.set(this.origin.x, this.origin.y + 8, this.origin.z - levelLength / 2 + 12);
    scene.add(goalLight);
    this.objects.push(goalLight);

    // Dim pit light
    const pitLight = new THREE.PointLight(0x110811, 0.15, 60);
    pitLight.position.set(this.origin.x, this.origin.y - 20, this.origin.z);
    scene.add(pitLight);
    this.objects.push(pitLight);
  }

  private createDeathPlane(
    scene: THREE.Scene,
    width: number,
    length: number,
    depth: number
  ): void {
    const deathGeo = new THREE.PlaneGeometry(width, length);
    const deathMat = new THREE.MeshBasicMaterial({
      color: 0x030808,
      transparent: true,
      opacity: 0.9,
    });
    const deathPlane = new THREE.Mesh(deathGeo, deathMat);
    deathPlane.rotation.x = -Math.PI / 2;
    deathPlane.position.set(this.origin.x, this.origin.y - depth, this.origin.z);
    deathPlane.userData.noGrapple = true; // Tag as non-grappable
    scene.add(deathPlane);
    this.objects.push(deathPlane);
  }
}
