import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LevelChunk } from './LevelChunk';
import { createTronBlock } from './StyleBlocks';

/**
 * Level 7 - "The Grid Arena" (Classic Tron Room)
 * Recreation of the iconic Tron (1982) visual style:
 * - Cyan/teal environment with yellow/orange glowing edges
 * - Grid ceiling
 * - Racing lines on floor
 * - Angular geometric walls with chevron patterns
 */
export class Level7 extends LevelChunk {
  private lineMaterials: LineMaterial[] = [];

  constructor() {
    super(2); // Level ID 2 (Tron Grid Arena)
  }

  /**
   * Override unload to clean up Level7-specific state
   */
  unload(scene: THREE.Scene, world: RAPIER.World): void {
    this.lineMaterials = [];
    super.unload(scene, world);
  }

  /**
   * Update line material resolution (call on window resize)
   */
  onResize(width: number, height: number): void {
    for (const mat of this.lineMaterials) {
      mat.resolution.set(width, height);
    }
  }

  protected build(scene: THREE.Scene, world: RAPIER.World): void {
    // Room dimensions
    const roomWidth = 80;
    const roomDepth = 120;
    const roomHeight = 25;

    // Colors from the Tron image
    const cyanGlow = 0x00d4ff;
    const yellowOrange = 0xffaa00;
    const darkTeal = 0x0a1a2a;
    const deepNavy = 0x051525;

    // === FLOOR ===
    this.createTronFloor(scene, world, roomWidth, roomDepth, cyanGlow, deepNavy);

    // === CEILING with grid ===
    this.createGridCeiling(scene, roomWidth, roomDepth, roomHeight, cyanGlow, darkTeal);

    // === ANGULAR WALLS with chevron lighting ===
    this.createAngularWalls(scene, world, roomWidth, roomDepth, roomHeight, yellowOrange, darkTeal);

    // === BACK WALL (far end of corridor) ===
    this.createBackWall(scene, world, roomWidth, roomDepth, roomHeight, cyanGlow, darkTeal);

    // === CENTER STRUCTURE (the dark shape in the distance) ===
    this.createCenterStructure(scene, world, roomDepth, darkTeal, cyanGlow);

    // === ENTRY PORTAL from Hub (Level 1) ===
    const entryZ = roomDepth / 2 - 5;
    
    // Large portal radius to match Level 1's portal
    const mainPortalRadius = 3.5;

    // Entry portal (cyan) - links back to Hub - large and prominent
    this.addPortal(
      scene, world,
      new THREE.Vector3(0, mainPortalRadius, entryZ),
      new THREE.Euler(0, Math.PI, 0), // Facing into level (-Z)
      cyanGlow,
      { destinationLevelId: 1, radius: mainPortalRadius }
    );

    // === AMBIENT LIGHTING ===
    this.createAmbientLighting(scene, cyanGlow, yellowOrange);

    // === EXIT PORTAL to Level 3 (Grapple Tutorial) ===
    // Positioned at the far end of the arena
    const exitZ = -roomDepth / 2 + 15;
    const exitPortalRadius = 3.75; // 50% larger than standard
    this.addPortal(
      scene, world,
      new THREE.Vector3(0, exitPortalRadius, exitZ),
      new THREE.Euler(0, 0, 0), // Facing player (+Z)
      0x00ff88, // Green for progression
      { destinationLevelId: 3, radius: exitPortalRadius }
    );
  }

  /**
   * Create the Tron-style floor with racing lines
   */
  private createTronFloor(
    scene: THREE.Scene,
    world: RAPIER.World,
    width: number,
    depth: number,
    lineColor: number,
    baseColor: number
  ): void {
    // Base floor with physics
    const floorGeo = new THREE.PlaneGeometry(width, depth);
    const floorMat = new THREE.MeshStandardMaterial({
      color: baseColor,
      metalness: 0.3,
      roughness: 0.8,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.copy(this.origin);
    floor.receiveShadow = true;
    this.addMesh(scene, floor);

    // Physics floor
    const bodyDesc = RAPIER.RigidBodyDesc.fixed()
      .setTranslation(this.origin.x, this.origin.y - 0.1, this.origin.z);
    const body = world.createRigidBody(bodyDesc);
    const colliderDesc = RAPIER.ColliderDesc.cuboid(width / 2, 0.1, depth / 2);
    world.createCollider(colliderDesc, body);
    this.addBody(body);

    // Racing lines (perspective effect like in the image)
    const linePositions: number[] = [];
    
    // Central racing lines converging toward the back
    const numLines = 12;
    const startZ = depth / 2 - 5;
    const endZ = -depth / 2 + 10;
    
    for (let i = 0; i < numLines; i++) {
      const t = i / (numLines - 1);
      const startX = (t - 0.5) * (width * 0.6);
      const endX = (t - 0.5) * (width * 0.15); // Converge toward center
      
      linePositions.push(
        startX, 0.02, startZ,
        endX, 0.02, endZ
      );
    }

    // Cross lines for grid effect
    for (let z = startZ; z > endZ; z -= 8) {
      const widthAtZ = THREE.MathUtils.lerp(width * 0.6, width * 0.15, (startZ - z) / (startZ - endZ));
      linePositions.push(
        -widthAtZ / 2, 0.02, z,
        widthAtZ / 2, 0.02, z
      );
    }

    const lineGeo = new LineSegmentsGeometry();
    lineGeo.setPositions(linePositions);
    
    const lineMat = new LineMaterial({
      color: lineColor,
      linewidth: 2,
      transparent: true,
      opacity: 0.9,
      resolution: new THREE.Vector2(window.innerWidth, window.innerHeight),
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    
    const lines = new LineSegments2(lineGeo, lineMat);
    lines.position.copy(this.origin);
    lines.computeLineDistances();
    scene.add(lines);
    this.objects.push(lines);
    this.lineMaterials.push(lineMat);
  }

  /**
   * Create the grid ceiling
   */
  private createGridCeiling(
    scene: THREE.Scene,
    width: number,
    depth: number,
    height: number,
    lineColor: number,
    baseColor: number
  ): void {
    // Ceiling plane
    const ceilingGeo = new THREE.PlaneGeometry(width, depth);
    const ceilingMat = new THREE.MeshStandardMaterial({
      color: baseColor,
      metalness: 0.1,
      roughness: 0.9,
      side: THREE.DoubleSide,
    });
    const ceiling = new THREE.Mesh(ceilingGeo, ceilingMat);
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.set(this.origin.x, this.origin.y + height, this.origin.z);
    scene.add(ceiling);
    this.objects.push(ceiling);

    // Grid lines
    const gridPositions: number[] = [];
    const gridSpacing = 4;

    // Lines along X
    for (let x = -width / 2; x <= width / 2; x += gridSpacing) {
      gridPositions.push(
        x, height - 0.02, -depth / 2,
        x, height - 0.02, depth / 2
      );
    }

    // Lines along Z
    for (let z = -depth / 2; z <= depth / 2; z += gridSpacing) {
      gridPositions.push(
        -width / 2, height - 0.02, z,
        width / 2, height - 0.02, z
      );
    }

    const gridGeo = new LineSegmentsGeometry();
    gridGeo.setPositions(gridPositions);
    
    const gridMat = new LineMaterial({
      color: lineColor,
      linewidth: 1.5,
      transparent: true,
      opacity: 0.7,
      resolution: new THREE.Vector2(window.innerWidth, window.innerHeight),
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    
    const grid = new LineSegments2(gridGeo, gridMat);
    grid.position.copy(this.origin);
    grid.computeLineDistances();
    scene.add(grid);
    this.objects.push(grid);
    this.lineMaterials.push(gridMat);
  }

  /**
   * Create angular walls with chevron lighting like in the image
   * Walls are positioned at the edges, leaving a clear corridor in the center
   */
  private createAngularWalls(
    scene: THREE.Scene,
    world: RAPIER.World,
    roomWidth: number,
    roomDepth: number,
    roomHeight: number,
    edgeColor: number,
    baseColor: number
  ): void {
    // Wall block width - placed at the very edge of the room
    const wallBlockWidth = 12;
    const wallBlockHeight = roomHeight * 0.7;
    const wallBlockDepth = 10;
    
    // Position walls at the outer edges (against the room boundary)
    const wallX = roomWidth / 2 - wallBlockWidth / 2;

    // Left side angular structures - 3 blocks spaced along the corridor
    const zPositions = [35, 5, -25];
    for (let i = 0; i < zPositions.length; i++) {
      const z = zPositions[i];
      
      // Left wall block
      const leftBlock = createTronBlock(
        new THREE.Vector3(-wallX, wallBlockHeight / 2, z).add(this.origin),
        new THREE.Vector3(wallBlockWidth, wallBlockHeight, wallBlockDepth),
        {
          edgeColor: edgeColor,
          baseColor: baseColor,
          bevelSize: 0.3,
          world,
        }
      );
      scene.add(leftBlock.mesh);
      this.objects.push(leftBlock.mesh);
      if (leftBlock.body) this.bodies.push(leftBlock.body);
      if (leftBlock.lineMaterials) this.lineMaterials.push(...leftBlock.lineMaterials);

      // Chevron accent on the inner face of left wall
      this.createChevronAccent(scene, -wallX + wallBlockWidth / 2 + 1, wallBlockHeight * 0.6, z, edgeColor, true);

      // Right wall block (mirror)
      const rightBlock = createTronBlock(
        new THREE.Vector3(wallX, wallBlockHeight / 2, z).add(this.origin),
        new THREE.Vector3(wallBlockWidth, wallBlockHeight, wallBlockDepth),
        {
          edgeColor: edgeColor,
          baseColor: baseColor,
          bevelSize: 0.3,
          world,
        }
      );
      scene.add(rightBlock.mesh);
      this.objects.push(rightBlock.mesh);
      if (rightBlock.body) this.bodies.push(rightBlock.body);
      if (rightBlock.lineMaterials) this.lineMaterials.push(...rightBlock.lineMaterials);

      // Chevron accent on the inner face of right wall
      this.createChevronAccent(scene, wallX - wallBlockWidth / 2 - 1, wallBlockHeight * 0.6, z, edgeColor, false);
    }

    // Invisible wall collision boundaries at room edges
    // Left wall
    const leftWallBody = RAPIER.RigidBodyDesc.fixed()
      .setTranslation(this.origin.x - roomWidth / 2, this.origin.y + roomHeight / 2, this.origin.z);
    const leftBody = world.createRigidBody(leftWallBody);
    world.createCollider(RAPIER.ColliderDesc.cuboid(0.5, roomHeight / 2, roomDepth / 2), leftBody);
    this.addBody(leftBody);

    // Right wall
    const rightWallBody = RAPIER.RigidBodyDesc.fixed()
      .setTranslation(this.origin.x + roomWidth / 2, this.origin.y + roomHeight / 2, this.origin.z);
    const rightBody = world.createRigidBody(rightWallBody);
    world.createCollider(RAPIER.ColliderDesc.cuboid(0.5, roomHeight / 2, roomDepth / 2), rightBody);
    this.addBody(rightBody);
  }

  /**
   * Create chevron accent lighting (the yellow V-shapes on walls)
   */
  private createChevronAccent(
    scene: THREE.Scene,
    x: number,
    y: number,
    z: number,
    color: number,
    facingRight: boolean
  ): void {
    const chevronPositions: number[] = [];
    const chevronHeight = 6;
    const chevronWidth = 3;
    const direction = facingRight ? 1 : -1;

    // Create V-shape pointing inward
    chevronPositions.push(
      x, y - chevronHeight / 2, z,
      x + chevronWidth * direction, y, z,
      x + chevronWidth * direction, y, z,
      x, y + chevronHeight / 2, z
    );

    const chevronGeo = new LineSegmentsGeometry();
    chevronGeo.setPositions(chevronPositions);
    
    const chevronMat = new LineMaterial({
      color: color,
      linewidth: 4,
      transparent: true,
      opacity: 1.0,
      resolution: new THREE.Vector2(window.innerWidth, window.innerHeight),
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    
    const chevron = new LineSegments2(chevronGeo, chevronMat);
    chevron.position.copy(this.origin);
    chevron.computeLineDistances();
    scene.add(chevron);
    this.objects.push(chevron);
    this.lineMaterials.push(chevronMat);
  }

  /**
   * Create the back wall (far end of corridor)
   */
  private createBackWall(
    scene: THREE.Scene,
    world: RAPIER.World,
    roomWidth: number,
    roomDepth: number,
    roomHeight: number,
    lineColor: number,
    baseColor: number
  ): void {
    const backZ = -roomDepth / 2;

    // Back wall plane
    const backGeo = new THREE.PlaneGeometry(roomWidth, roomHeight);
    const backMat = new THREE.MeshStandardMaterial({
      color: baseColor,
      metalness: 0.2,
      roughness: 0.8,
    });
    const backWall = new THREE.Mesh(backGeo, backMat);
    backWall.position.set(this.origin.x, this.origin.y + roomHeight / 2, this.origin.z + backZ);
    scene.add(backWall);
    this.objects.push(backWall);

    // Physics
    const bodyDesc = RAPIER.RigidBodyDesc.fixed()
      .setTranslation(this.origin.x, this.origin.y + roomHeight / 2, this.origin.z + backZ);
    const body = world.createRigidBody(bodyDesc);
    world.createCollider(RAPIER.ColliderDesc.cuboid(roomWidth / 2, roomHeight / 2, 0.5), body);
    this.addBody(body);

    // Horizontal accent lines on back wall
    const accentPositions: number[] = [];
    for (let y = 3; y < roomHeight; y += 5) {
      accentPositions.push(
        -roomWidth / 3, y, backZ + 0.1,
        roomWidth / 3, y, backZ + 0.1
      );
    }

    const accentGeo = new LineSegmentsGeometry();
    accentGeo.setPositions(accentPositions);
    
    const accentMat = new LineMaterial({
      color: lineColor,
      linewidth: 2,
      transparent: true,
      opacity: 0.6,
      resolution: new THREE.Vector2(window.innerWidth, window.innerHeight),
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    
    const accents = new LineSegments2(accentGeo, accentMat);
    accents.position.copy(this.origin);
    accents.computeLineDistances();
    scene.add(accents);
    this.objects.push(accents);
    this.lineMaterials.push(accentMat);
  }

  /**
   * Create the central dark structure (like the shape in the distance)
   */
  private createCenterStructure(
    scene: THREE.Scene,
    world: RAPIER.World,
    roomDepth: number,
    baseColor: number,
    accentColor: number
  ): void {
    // Large central block - positioned right behind the exit portal
    const centerBlock = createTronBlock(
      new THREE.Vector3(0, 4, -roomDepth / 2 + 10).add(this.origin),
      new THREE.Vector3(16, 8, 6),
      {
        edgeColor: accentColor,
        baseColor: baseColor,
        bevelSize: 0.4,
        world,
      }
    );
    scene.add(centerBlock.mesh);
    this.objects.push(centerBlock.mesh);
    if (centerBlock.body) this.bodies.push(centerBlock.body);
    if (centerBlock.lineMaterials) this.lineMaterials.push(...centerBlock.lineMaterials);
  }

  /**
   * Create ambient lighting for the Tron atmosphere
   */
  private createAmbientLighting(
    scene: THREE.Scene,
    cyanColor: number,
    orangeColor: number
  ): void {
    // Cyan point lights along ceiling
    for (let z = -40; z <= 40; z += 20) {
      const cyanLight = new THREE.PointLight(cyanColor, 0.5, 30);
      cyanLight.position.set(this.origin.x, this.origin.y + 20, this.origin.z + z);
      scene.add(cyanLight);
      this.objects.push(cyanLight);
    }

    // Orange point lights on walls
    const orangeLight1 = new THREE.PointLight(orangeColor, 0.3, 25);
    orangeLight1.position.set(this.origin.x - 30, this.origin.y + 10, this.origin.z);
    scene.add(orangeLight1);
    this.objects.push(orangeLight1);

    const orangeLight2 = new THREE.PointLight(orangeColor, 0.3, 25);
    orangeLight2.position.set(this.origin.x + 30, this.origin.y + 10, this.origin.z);
    scene.add(orangeLight2);
    this.objects.push(orangeLight2);
  }
}
