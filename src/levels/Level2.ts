import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LevelChunk } from './LevelChunk';
import { createTronBlock } from './StyleBlocks';
import { Portal } from '../entities/Portal';

/**
 * Level 2 - "The Grid Arena" (Classic Tron Room)
 * Recreation of the iconic Tron (1982) visual style:
 * - Cyan/teal environment with yellow/orange glowing edges
 * - Grid ceiling
 * - Racing lines on floor
 * - Angular geometric walls with chevron patterns
 */
export class Level2 extends LevelChunk {
  private lineMaterials: LineMaterial[] = [];
  private exitPortal: Portal | null = null;
  private exitPortalJumped = false;
  
  // Tutorial trigger - Z position (in local coords) where double jump tutorial shows
  private readonly DOUBLE_JUMP_TUTORIAL_Z = 0; // Halfway point
  private readonly EXIT_PORTAL_JUMP_HEIGHT = 3; // How high the portal jumps (requires double jump)

  constructor() {
    super(2); // Level ID 2 (Tron Grid Arena)
  }

  /**
   * Override unload to clean up Level2-specific state
   */
  unload(scene: THREE.Scene, world: RAPIER.World): void {
    this.lineMaterials = [];
    this.exitPortal = null;
    this.exitPortalJumped = false; // Reset so portal can jump again when level reloads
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

  /**
   * Check if player has reached the double jump tutorial trigger zone
   * @param playerWorldZ Player's world Z position
   * @returns true if player is past the halfway point
   */
  isAtDoubleJumpTutorialTrigger(playerWorldZ: number): boolean {
    const localZ = playerWorldZ - this.origin.z;
    return localZ <= this.DOUBLE_JUMP_TUTORIAL_Z;
  }

  /**
   * Make the exit portal jump upward to force player to learn double jump
   */
  triggerExitPortalJump(): void {
    if (this.exitPortalJumped || !this.exitPortal) return;
    this.exitPortalJumped = true;
    
    const currentPos = this.exitPortal.mesh.position.clone();
    const newPos = currentPos.clone();
    newPos.y += this.EXIT_PORTAL_JUMP_HEIGHT;
    
    this.exitPortal.animateToPosition(newPos, 0.4); // Quick jump animation
  }

  /**
   * Check if the exit portal has already jumped
   */
  hasExitPortalJumped(): boolean {
    return this.exitPortalJumped;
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

    // === ANGULAR WALLS ===
    this.createAngularWalls(scene, world, roomWidth, roomDepth, roomHeight, yellowOrange, darkTeal);

    // === BACK WALL (far end of corridor) ===
    this.createBackWall(scene, world, roomWidth, roomDepth, roomHeight, yellowOrange, darkTeal);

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
    this.exitPortal = this.addPortal(
      scene, world,
      new THREE.Vector3(0, exitPortalRadius, exitZ),
      new THREE.Euler(0, 0, 0), // Facing player (+Z)
      0x00ff88, // Green for progression
      { 
        destinationLevelId: 3, 
        radius: exitPortalRadius,
        expansionDistance: 90, // Triple the default (30 * 3) - visible from far away
      }
    );

    // === CENTER STRUCTURE (the dark shape in the distance) ===
    // Created after exit portal so we can link its edge lines
    this.createCenterStructure(scene, world, roomDepth, darkTeal, cyanGlow, this.exitPortal);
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
   * Create angular wall blocks positioned at the edges, leaving a clear corridor in the center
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
    // Wall block dimensions
    const wallBlockWidth = 12;
    const wallBlockHeight = roomHeight * 0.7;
    const wallBlockDepth = 10;
    const wallThickness = 0.5;
    
    // Position blocks against the walls but not intersecting them
    // Offset inward by wall thickness so blocks are flush against the inner wall surface
    const wallX = roomWidth / 2 - wallThickness - wallBlockWidth / 2;

    // Create a slightly yelloworange-tinted version of the base color for the blocks
    // Mix darkTeal (0x0a1a2a) with a hint of yelloworange (0xffaa00)
    const tintedBlockColor = 0x1a2420; // Darker teal with warm undertone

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
          baseColor: tintedBlockColor,
          bevelSize: 0.3,
          world,
        }
      );
      scene.add(leftBlock.mesh);
      this.objects.push(leftBlock.mesh);
      if (leftBlock.body) this.bodies.push(leftBlock.body);
      if (leftBlock.lineMaterials) this.lineMaterials.push(...leftBlock.lineMaterials);

      // Right wall block (mirror)
      const rightBlock = createTronBlock(
        new THREE.Vector3(wallX, wallBlockHeight / 2, z).add(this.origin),
        new THREE.Vector3(wallBlockWidth, wallBlockHeight, wallBlockDepth),
        {
          edgeColor: edgeColor,
          baseColor: tintedBlockColor,
          bevelSize: 0.3,
          world,
        }
      );
      scene.add(rightBlock.mesh);
      this.objects.push(rightBlock.mesh);
      if (rightBlock.body) this.bodies.push(rightBlock.body);
      if (rightBlock.lineMaterials) this.lineMaterials.push(...rightBlock.lineMaterials);
    }

    // Side wall visuals and collision boundaries
    // Use thin BoxGeometry instead of PlaneGeometry for proper normals
    const wallMat = new THREE.MeshStandardMaterial({
      color: baseColor,
      metalness: 0.2,
      roughness: 0.8,
    });

    // Left wall
    const leftWallGeo = new THREE.BoxGeometry(wallThickness, roomHeight, roomDepth);
    const leftWallMesh = new THREE.Mesh(leftWallGeo, wallMat);
    leftWallMesh.position.set(this.origin.x - roomWidth / 2, this.origin.y + roomHeight / 2, this.origin.z);
    scene.add(leftWallMesh);
    this.objects.push(leftWallMesh);

    // Left wall - collision
    const leftWallBody = RAPIER.RigidBodyDesc.fixed()
      .setTranslation(this.origin.x - roomWidth / 2, this.origin.y + roomHeight / 2, this.origin.z);
    const leftBody = world.createRigidBody(leftWallBody);
    world.createCollider(RAPIER.ColliderDesc.cuboid(wallThickness / 2, roomHeight / 2, roomDepth / 2), leftBody);
    this.addBody(leftBody);

    // Right wall
    const rightWallGeo = new THREE.BoxGeometry(wallThickness, roomHeight, roomDepth);
    const rightWallMesh = new THREE.Mesh(rightWallGeo, wallMat);
    rightWallMesh.position.set(this.origin.x + roomWidth / 2, this.origin.y + roomHeight / 2, this.origin.z);
    scene.add(rightWallMesh);
    this.objects.push(rightWallMesh);

    // Right wall - collision
    const rightWallBody = RAPIER.RigidBodyDesc.fixed()
      .setTranslation(this.origin.x + roomWidth / 2, this.origin.y + roomHeight / 2, this.origin.z);
    const rightBody = world.createRigidBody(rightWallBody);
    world.createCollider(RAPIER.ColliderDesc.cuboid(wallThickness / 2, roomHeight / 2, roomDepth / 2), rightBody);
    this.addBody(rightBody);

    // Front wall (behind player spawn)
    const frontWallGeo = new THREE.BoxGeometry(roomWidth, roomHeight, wallThickness);
    const frontWallMesh = new THREE.Mesh(frontWallGeo, wallMat);
    frontWallMesh.position.set(this.origin.x, this.origin.y + roomHeight / 2, this.origin.z + roomDepth / 2);
    scene.add(frontWallMesh);
    this.objects.push(frontWallMesh);

    // Front wall - collision
    const frontWallBody = RAPIER.RigidBodyDesc.fixed()
      .setTranslation(this.origin.x, this.origin.y + roomHeight / 2, this.origin.z + roomDepth / 2);
    const frontBody = world.createRigidBody(frontWallBody);
    world.createCollider(RAPIER.ColliderDesc.cuboid(roomWidth / 2, roomHeight / 2, wallThickness / 2), frontBody);
    this.addBody(frontBody);

    // === WALL EDGE/INTERSECTION LINES ===
    // Lines where walls meet walls, floor, and ceiling to clearly define room boundaries
    // Offset inward from wall boundaries so lines appear on visible inner surface
    const edgePositions: number[] = [];
    
    const inset = wallThickness / 2 + 0.1; // Offset to place lines on inner wall surface
    const left = -roomWidth / 2 + inset;
    const right = roomWidth / 2 - inset;
    const front = roomDepth / 2 - inset;
    const back = -roomDepth / 2 + inset;
    const floor = 0.05; // Slight offset above floor
    const ceiling = roomHeight - 0.05; // Slight offset below ceiling

    // === FLOOR EDGES (rectangle at floor level) ===
    // Left edge (floor meets left wall)
    edgePositions.push(left, floor, back, left, floor, front);
    // Right edge (floor meets right wall)
    edgePositions.push(right, floor, back, right, floor, front);
    // Front edge (floor meets front wall)
    edgePositions.push(left, floor, front, right, floor, front);
    // Back edge (floor meets back wall)
    edgePositions.push(left, floor, back, right, floor, back);

    // === CEILING EDGES (rectangle at ceiling level) ===
    // Left edge (ceiling meets left wall)
    edgePositions.push(left, ceiling, back, left, ceiling, front);
    // Right edge (ceiling meets right wall)
    edgePositions.push(right, ceiling, back, right, ceiling, front);
    // Front edge (ceiling meets front wall)
    edgePositions.push(left, ceiling, front, right, ceiling, front);
    // Back edge (ceiling meets back wall)
    edgePositions.push(left, ceiling, back, right, ceiling, back);

    // === CORNER VERTICALS (where walls meet walls) ===
    // Front-left corner
    edgePositions.push(left, floor, front, left, ceiling, front);
    // Front-right corner
    edgePositions.push(right, floor, front, right, ceiling, front);
    // Back-left corner
    edgePositions.push(left, floor, back, left, ceiling, back);
    // Back-right corner
    edgePositions.push(right, floor, back, right, ceiling, back);

    const edgeGeo = new LineSegmentsGeometry();
    edgeGeo.setPositions(edgePositions);
    
    const edgeMat = new LineMaterial({
      color: edgeColor,
      linewidth: 3,
      transparent: true,
      opacity: 0.8,
      resolution: new THREE.Vector2(window.innerWidth, window.innerHeight),
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    
    const edges = new LineSegments2(edgeGeo, edgeMat);
    edges.position.copy(this.origin);
    edges.computeLineDistances();
    scene.add(edges);
    this.objects.push(edges);
    this.lineMaterials.push(edgeMat);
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
   * @param exitPortal - The exit portal to link edge lines to (prevents seeing back-face edges through portal)
   */
  private createCenterStructure(
    scene: THREE.Scene,
    world: RAPIER.World,
    roomDepth: number,
    baseColor: number,
    accentColor: number,
    exitPortal: Portal
  ): void {
    // Large central block - positioned right behind the exit portal
    // Exit portal faces +Z, so the -Z face edges (behind the portal) should be excluded
    const centerBlock = createTronBlock(
      new THREE.Vector3(0, 4, -roomDepth / 2 + 11).add(this.origin),
      new THREE.Vector3(16, 8, 6),
      {
        edgeColor: accentColor,
        baseColor: baseColor,
        bevelSize: 0.4,
        world,
        // Exit portal faces +Z, so -Z face edges should be hidden during portal render
        portalBackFaceNormal: new THREE.Vector3(0, 0, -1),
      }
    );
    scene.add(centerBlock.mesh);
    this.objects.push(centerBlock.mesh);
    if (centerBlock.body) this.bodies.push(centerBlock.body);
    if (centerBlock.lineMaterials) this.lineMaterials.push(...centerBlock.lineMaterials);

    // Link the center block's back-face edge lines to the exit portal
    // Only the -Z face edges will be hidden when viewing through the portal from Level 3
    if (centerBlock.edgeLines) {
      exitPortal.addExcludedFromView(centerBlock.edgeLines);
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
    // Cyan point lights along ceiling (extended to cover full room depth)
    for (let z = -50; z <= 50; z += 20) {
      const cyanLight = new THREE.PointLight(cyanColor, 0.5, 40);
      cyanLight.position.set(this.origin.x, this.origin.y + 20, this.origin.z + z);
      scene.add(cyanLight);
      this.objects.push(cyanLight);
    }

    // Orange point lights on left wall (extended along Z)
    for (let z = -40; z <= 40; z += 40) {
      const orangeLight = new THREE.PointLight(orangeColor, 0.3, 35);
      orangeLight.position.set(this.origin.x - 30, this.origin.y + 10, this.origin.z + z);
      scene.add(orangeLight);
      this.objects.push(orangeLight);
    }

    // Orange point lights on right wall (extended along Z)
    for (let z = -40; z <= 40; z += 40) {
      const orangeLight = new THREE.PointLight(orangeColor, 0.3, 35);
      orangeLight.position.set(this.origin.x + 30, this.origin.y + 10, this.origin.z + z);
      scene.add(orangeLight);
      this.objects.push(orangeLight);
    }

    // Additional light near back wall (illuminates back wall from front)
    const backLight = new THREE.PointLight(cyanColor, 0.6, 50);
    backLight.position.set(this.origin.x, this.origin.y + 12, this.origin.z - 30);
    scene.add(backLight);
    this.objects.push(backLight);

    // Fill light for right wall (global sun comes from +X, so right wall is dark)
    const rightFillLight = new THREE.PointLight(cyanColor, 0.5, 50);
    rightFillLight.position.set(this.origin.x + 20, this.origin.y + 12, this.origin.z);
    scene.add(rightFillLight);
    this.objects.push(rightFillLight);
  }
}
