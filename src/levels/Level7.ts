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
    super(7); // Level ID 7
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
    const wallThickness = 2;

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

    // === ENTRY PORTAL from Hub (Level 0) ===
    // Gateway structure
    const entryZ = roomDepth / 2 - 5;
    this.createBox(
      scene, world,
      new THREE.Vector3(-3, 2.5, entryZ),
      new THREE.Vector3(0.5, 5, 0.5),
      yellowOrange
    );
    this.createBox(
      scene, world,
      new THREE.Vector3(3, 2.5, entryZ),
      new THREE.Vector3(0.5, 5, 0.5),
      yellowOrange
    );
    this.createBox(
      scene, world,
      new THREE.Vector3(0, 5.5, entryZ),
      new THREE.Vector3(7, 0.5, 0.5),
      yellowOrange
    );

    // Entry portal (cyan) - links back to Hub
    this.addPortal(
      scene, world,
      new THREE.Vector3(0, 2, entryZ),
      new THREE.Euler(0, Math.PI, 0), // Facing into level (-Z)
      cyanGlow,
      { destinationLevelId: 0 }
    );

    // Entry platform with glow effect
    const entryPlatform = createTronBlock(
      new THREE.Vector3(0, 0.25, entryZ - 3).add(this.origin),
      new THREE.Vector3(10, 0.5, 6),
      {
        edgeColor: cyanGlow,
        baseColor: darkTeal,
        world,
      }
    );
    scene.add(entryPlatform.mesh);
    this.objects.push(entryPlatform.mesh);
    if (entryPlatform.body) this.bodies.push(entryPlatform.body);
    if (entryPlatform.lineMaterials) this.lineMaterials.push(...entryPlatform.lineMaterials);

    // === SIDE DECORATIVE BLOCKS (Tron style) ===
    this.createSideDecorations(scene, world, roomWidth, roomDepth, cyanGlow, yellowOrange, darkTeal);

    // === AMBIENT LIGHTING ===
    this.createAmbientLighting(scene, cyanGlow, yellowOrange);

    // === WITHIN-LEVEL PORTAL PAIR for navigation ===
    // Portal pair on raised platforms
    const portalA = this.addPortal(
      scene, world,
      new THREE.Vector3(-25, 4, -20),
      new THREE.Euler(0, Math.PI / 2, 0), // Facing +X
      yellowOrange,
      { enableExpansion: false }
    );

    const portalB = this.addPortal(
      scene, world,
      new THREE.Vector3(25, 4, -20),
      new THREE.Euler(0, -Math.PI / 2, 0), // Facing -X
      yellowOrange,
      { enableExpansion: false }
    );

    portalA.linkTo(portalB);
    portalB.linkTo(portalA);

    // Platforms for side portals
    const leftPlatform = createTronBlock(
      new THREE.Vector3(-25, 2, -20).add(this.origin),
      new THREE.Vector3(6, 4, 6),
      {
        edgeColor: yellowOrange,
        baseColor: darkTeal,
        world,
      }
    );
    scene.add(leftPlatform.mesh);
    this.objects.push(leftPlatform.mesh);
    if (leftPlatform.body) this.bodies.push(leftPlatform.body);
    if (leftPlatform.lineMaterials) this.lineMaterials.push(...leftPlatform.lineMaterials);

    const rightPlatform = createTronBlock(
      new THREE.Vector3(25, 2, -20).add(this.origin),
      new THREE.Vector3(6, 4, 6),
      {
        edgeColor: yellowOrange,
        baseColor: darkTeal,
        world,
      }
    );
    scene.add(rightPlatform.mesh);
    this.objects.push(rightPlatform.mesh);
    if (rightPlatform.body) this.bodies.push(rightPlatform.body);
    if (rightPlatform.lineMaterials) this.lineMaterials.push(...rightPlatform.lineMaterials);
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
    // Left side angular structures (ramps/chevrons)
    for (let i = 0; i < 4; i++) {
      const z = 30 - i * 25;
      
      // Large angular block (slanted wall piece)
      const leftBlock = createTronBlock(
        new THREE.Vector3(-roomWidth / 2 + 8, roomHeight / 3, z).add(this.origin),
        new THREE.Vector3(15, roomHeight / 1.5, 12),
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

      // Chevron accent on top
      this.createChevronAccent(scene, -roomWidth / 2 + 12, roomHeight / 1.8, z, edgeColor, true);
    }

    // Right side angular structures (mirror of left)
    for (let i = 0; i < 4; i++) {
      const z = 30 - i * 25;
      
      const rightBlock = createTronBlock(
        new THREE.Vector3(roomWidth / 2 - 8, roomHeight / 3, z).add(this.origin),
        new THREE.Vector3(15, roomHeight / 1.5, 12),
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

      // Chevron accent on top
      this.createChevronAccent(scene, roomWidth / 2 - 12, roomHeight / 1.8, z, edgeColor, false);
    }

    // Wall collision boundaries
    // Left wall
    const leftWallBody = RAPIER.RigidBodyDesc.fixed()
      .setTranslation(this.origin.x - roomWidth / 2, this.origin.y + roomHeight / 2, this.origin.z);
    const leftBody = world.createRigidBody(leftWallBody);
    world.createCollider(RAPIER.ColliderDesc.cuboid(1, roomHeight / 2, roomDepth / 2), leftBody);
    this.addBody(leftBody);

    // Right wall
    const rightWallBody = RAPIER.RigidBodyDesc.fixed()
      .setTranslation(this.origin.x + roomWidth / 2, this.origin.y + roomHeight / 2, this.origin.z);
    const rightBody = world.createRigidBody(rightWallBody);
    world.createCollider(RAPIER.ColliderDesc.cuboid(1, roomHeight / 2, roomDepth / 2), rightBody);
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
    const chevronWidth = 4;
    const direction = facingRight ? 1 : -1;

    // Create V-shape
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
    });
    
    const chevron = new LineSegments2(chevronGeo, chevronMat);
    chevron.position.copy(this.origin);
    chevron.computeLineDistances();
    scene.add(chevron);
    this.objects.push(chevron);
    this.lineMaterials.push(chevronMat);

    // Glow effect (emissive box behind chevron)
    const glowGeo = new THREE.BoxGeometry(0.3, chevronHeight * 0.8, 0.2);
    const glowMat = new THREE.MeshBasicMaterial({
      color: color,
      transparent: true,
      opacity: 0.3,
    });
    const glow = new THREE.Mesh(glowGeo, glowMat);
    glow.position.set(
      this.origin.x + x + chevronWidth * direction * 0.5,
      this.origin.y + y,
      this.origin.z + z - 0.5
    );
    scene.add(glow);
    this.objects.push(glow);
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
    world.createCollider(RAPIER.ColliderDesc.cuboid(roomWidth / 2, roomHeight / 2, 1), body);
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
    // Large central block in the distance
    const centerBlock = createTronBlock(
      new THREE.Vector3(0, 4, -roomDepth / 2 + 15).add(this.origin),
      new THREE.Vector3(20, 8, 10),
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

    // Smaller blocks on sides
    const leftSmall = createTronBlock(
      new THREE.Vector3(-15, 2, -roomDepth / 2 + 20).add(this.origin),
      new THREE.Vector3(6, 4, 6),
      {
        edgeColor: accentColor,
        baseColor: baseColor,
        world,
      }
    );
    scene.add(leftSmall.mesh);
    this.objects.push(leftSmall.mesh);
    if (leftSmall.body) this.bodies.push(leftSmall.body);
    if (leftSmall.lineMaterials) this.lineMaterials.push(...leftSmall.lineMaterials);

    const rightSmall = createTronBlock(
      new THREE.Vector3(15, 2, -roomDepth / 2 + 20).add(this.origin),
      new THREE.Vector3(6, 4, 6),
      {
        edgeColor: accentColor,
        baseColor: baseColor,
        world,
      }
    );
    scene.add(rightSmall.mesh);
    this.objects.push(rightSmall.mesh);
    if (rightSmall.body) this.bodies.push(rightSmall.body);
    if (rightSmall.lineMaterials) this.lineMaterials.push(...rightSmall.lineMaterials);
  }

  /**
   * Create side decorative elements
   */
  private createSideDecorations(
    scene: THREE.Scene,
    world: RAPIER.World,
    roomWidth: number,
    roomDepth: number,
    cyanColor: number,
    orangeColor: number,
    baseColor: number
  ): void {
    // Alternating cyan and orange blocks along the walls
    for (let i = 0; i < 6; i++) {
      const z = 40 - i * 18;
      const color = i % 2 === 0 ? cyanColor : orangeColor;

      // Left side small blocks
      const leftDeco = createTronBlock(
        new THREE.Vector3(-roomWidth / 2 + 3, 1.5, z).add(this.origin),
        new THREE.Vector3(4, 3, 4),
        {
          edgeColor: color,
          baseColor: baseColor,
          world,
        }
      );
      scene.add(leftDeco.mesh);
      this.objects.push(leftDeco.mesh);
      if (leftDeco.body) this.bodies.push(leftDeco.body);
      if (leftDeco.lineMaterials) this.lineMaterials.push(...leftDeco.lineMaterials);

      // Right side small blocks
      const rightDeco = createTronBlock(
        new THREE.Vector3(roomWidth / 2 - 3, 1.5, z).add(this.origin),
        new THREE.Vector3(4, 3, 4),
        {
          edgeColor: color,
          baseColor: baseColor,
          world,
        }
      );
      scene.add(rightDeco.mesh);
      this.objects.push(rightDeco.mesh);
      if (rightDeco.body) this.bodies.push(rightDeco.body);
      if (rightDeco.lineMaterials) this.lineMaterials.push(...rightDeco.lineMaterials);
    }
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
