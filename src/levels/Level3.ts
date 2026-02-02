import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { LevelChunk } from './LevelChunk';
import { createTronBlock } from './StyleBlocks';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { PerspectiveLineMaterial } from '../rendering/PerspectiveLineMaterial';
import { PLAYER_HEIGHT, LEVEL_SPACING } from '../types';

/**
 * Level 3 - Grapple Tutorial
 * A large pit that requires grappling to cross.
 * Features suspended platforms and grapple points above the void.
 * Green and magenta color scheme for visual balance.
 */
export class Level3 extends LevelChunk {
  private lineMaterials: LineMaterial[] = [];
  
  // Tutorial trigger - Z position (in local coords) where slowdown tutorial shows
  private readonly SLOWDOWN_TUTORIAL_Z = 0; // Halfway point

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

  /**
   * Check if player has reached the slowdown tutorial trigger zone
   * @param playerWorldZ Player's world Z position
   * @returns true if player is past the halfway point
   */
  isAtSlowdownTutorialTrigger(playerWorldZ: number): boolean {
    const localZ = playerWorldZ - this.origin.z;
    return localZ <= this.SLOWDOWN_TUTORIAL_Z;
  }

  protected build(scene: THREE.Scene, world: RAPIER.World): void {
    const levelWidth = 60;
    const levelLength = 200; // DOUBLED from 100
    const pitDepth = 50;
    const platformHeight = 0;

    // Fixed bevel size for consistent, symmetrical beveling
    const standardBevel = 0.5;
    const largeBevel = 0.7;

    // Configure death plane - player respawns at end of Level 2 (in front of exit portal to L3)
    // Level 2's exit portal is at local Z = -45 (facing +Z), so respawn at Z = -30 looking at it
    // Level 2's origin is at (2 * LEVEL_SPACING, 0, 0) = (2000, 0, 0)
    const level2OriginX = 2 * LEVEL_SPACING;
    this.deathPlane = {
      fadeStartY: -10,  // Start fading when player falls 10 units below floor
      fadeEndY: -45,    // Teleport at 45 units down (just above pit bottom at -50)
      respawnLevelId: 2,  // Respawn in Level 2
      respawnPosition: {
        x: level2OriginX,          // Level 2's X origin
        y: PLAYER_HEIGHT,          // Standing height
        z: -30,                    // In front of L2's exit portal (at local Z = -45), 15 units away
      },
      respawnYaw: 0,  // Facing -Z (looking at the exit portal)
    };

    const startPlatformZ = levelLength / 2 - 12; // Z = 88 in local coords (moved away from wall)

    // === ENTRY PORTAL ===
    // Created first so we can link the platform's back-face edges to it
    const entryPortalRadius = 3.75;
    const entryPortal = this.addPortal(
      scene, world,
      new THREE.Vector3(0, entryPortalRadius + 1, startPlatformZ + 5),
      new THREE.Euler(0, Math.PI, 0),
      this.colors.greenPrimary,
      { destinationLevelId: 2, radius: entryPortalRadius }
    );

    // === STARTING PLATFORM (green) ===
    // The +Z face edges are excluded from portal view since they're behind the entry portal
    const startPlatform = createTronBlock(
      new THREE.Vector3(0, platformHeight - 1, startPlatformZ).add(this.origin),
      new THREE.Vector3(16, 2, 16),
      {
        edgeColor: this.colors.greenBright,
        baseColor: this.colors.darkGreen,
        bevelSize: standardBevel,
        world,
        // Entry portal faces -Z, so +Z face edges should be hidden during portal render
        portalBackFaceNormal: new THREE.Vector3(0, 0, 1),
      }
    );
    scene.add(startPlatform.mesh);
    this.objects.push(startPlatform.mesh);
    if (startPlatform.body) this.bodies.push(startPlatform.body);
    if (startPlatform.lineMaterials) this.lineMaterials.push(...startPlatform.lineMaterials);

    // Link the platform's back-face edge lines to the entry portal
    // Only the +Z face edges will be hidden when viewing through the portal
    if (startPlatform.edgeLines) {
      entryPortal.addExcludedFromView(startPlatform.edgeLines);
    }

    // === PIT WALLS ===
    this.createPitWalls(scene, world, levelWidth, levelLength, pitDepth);

    // === GRAPPLE POINTS (first half) ===
    this.createGrapplePoints(scene, world, standardBevel, largeBevel);

    // === GRAPPLE POINTS (second half - extended) ===
    this.createGrapplePointsExtended(scene, world, standardBevel, largeBevel);

    // === FLOATING ACCENT BLOCKS ===
    this.createFloatingAccents(scene, world, standardBevel);

    // === FLOATING ACCENT BLOCKS (extended) ===
    this.createFloatingAccentsExtended(scene, world, standardBevel);

    // === END PLATFORM (lime/green) ===
    const endPlatformZ = -levelLength / 2 + 12; // Z = -88 in local coords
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

    // === SIGNPOST (tip about slowdown + grapple range) ===
    const signpost = this.addSignpost(
      scene,
      new THREE.Vector3(6, 0, endPlatformZ),
      'SHIFT also extends your grapple reach a bit.',
      { accentColor: this.colors.greenCyan }
    );
    this.lineMaterials.push(...signpost.lineMaterials);

    // === CEILING ===
    this.createCeiling(scene, world, levelWidth, levelLength, 30);

    // === LIGHTING ===
    this.createLighting(scene, levelLength);

    // === BROKEN RED CUBES (floor debris) ===
    this.createBrokenFloorDebris(scene, world, pitDepth);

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
    const ceilingHeight = 30;
    const wallThickness = 0.5;
    
    const wallMat = new THREE.MeshStandardMaterial({
      color: this.colors.darkGreen,
      metalness: 0.3,
      roughness: 0.7,
    });

    // Left wall (tagged as non-grappable) - extends from pit bottom to ceiling
    const leftWallGeo = new THREE.BoxGeometry(wallThickness, depth + ceilingHeight, length);
    const leftWall = new THREE.Mesh(leftWallGeo, wallMat);
    leftWall.position.set(this.origin.x - width / 2, this.origin.y + (ceilingHeight - depth) / 2, this.origin.z);
    leftWall.userData.noGrapple = true;
    scene.add(leftWall);
    this.objects.push(leftWall);

    const leftWallBody = RAPIER.RigidBodyDesc.fixed()
      .setTranslation(this.origin.x - width / 2, this.origin.y + (ceilingHeight - depth) / 2, this.origin.z);
    const leftBody = world.createRigidBody(leftWallBody);
    world.createCollider(RAPIER.ColliderDesc.cuboid(wallThickness / 2, (depth + ceilingHeight) / 2, length / 2), leftBody);
    this.addBody(leftBody);

    // Right wall (tagged as non-grappable)
    const rightWallGeo = new THREE.BoxGeometry(wallThickness, depth + ceilingHeight, length);
    const rightWall = new THREE.Mesh(rightWallGeo, wallMat);
    rightWall.position.set(this.origin.x + width / 2, this.origin.y + (ceilingHeight - depth) / 2, this.origin.z);
    rightWall.userData.noGrapple = true;
    scene.add(rightWall);
    this.objects.push(rightWall);

    const rightWallBody = RAPIER.RigidBodyDesc.fixed()
      .setTranslation(this.origin.x + width / 2, this.origin.y + (ceilingHeight - depth) / 2, this.origin.z);
    const rightBody = world.createRigidBody(rightWallBody);
    world.createCollider(RAPIER.ColliderDesc.cuboid(wallThickness / 2, (depth + ceilingHeight) / 2, length / 2), rightBody);
    this.addBody(rightBody);

    // Front wall (behind player spawn)
    const frontWallGeo = new THREE.BoxGeometry(width, depth + ceilingHeight, wallThickness);
    const frontWall = new THREE.Mesh(frontWallGeo, wallMat);
    frontWall.position.set(this.origin.x, this.origin.y + (ceilingHeight - depth) / 2, this.origin.z + length / 2);
    frontWall.userData.noGrapple = true;
    scene.add(frontWall);
    this.objects.push(frontWall);

    const frontWallBody = RAPIER.RigidBodyDesc.fixed()
      .setTranslation(this.origin.x, this.origin.y + (ceilingHeight - depth) / 2, this.origin.z + length / 2);
    const frontBody = world.createRigidBody(frontWallBody);
    world.createCollider(RAPIER.ColliderDesc.cuboid(width / 2, (depth + ceilingHeight) / 2, wallThickness / 2), frontBody);
    this.addBody(frontBody);

    // Back wall (at far end)
    const backWallGeo = new THREE.BoxGeometry(width, depth + ceilingHeight, wallThickness);
    const backWall = new THREE.Mesh(backWallGeo, wallMat);
    backWall.position.set(this.origin.x, this.origin.y + (ceilingHeight - depth) / 2, this.origin.z - length / 2);
    backWall.userData.noGrapple = true;
    scene.add(backWall);
    this.objects.push(backWall);

    const backWallBody = RAPIER.RigidBodyDesc.fixed()
      .setTranslation(this.origin.x, this.origin.y + (ceilingHeight - depth) / 2, this.origin.z - length / 2);
    const backBody = world.createRigidBody(backWallBody);
    world.createCollider(RAPIER.ColliderDesc.cuboid(width / 2, (depth + ceilingHeight) / 2, wallThickness / 2), backBody);
    this.addBody(backBody);

    // === EDGE LINES AT WALL INTERSECTIONS ===
    // Lines fade from green (ceiling) to red (pit bottom)
    const inset = wallThickness / 2 + 0.1;
    
    const left = -width / 2 + inset;
    const right = width / 2 - inset;
    const front = length / 2 - inset;
    const back = -length / 2 + inset;
    const ceiling = ceilingHeight - 0.05;
    const pitBottom = -depth + 0.05;

    const greenColor = new THREE.Color(this.colors.greenPrimary);
    const redColor = new THREE.Color(0xff2222);
    const totalHeight = ceiling - pitBottom;

    // === CEILING EDGES (green) ===
    const ceilingPositions: number[] = [];
    ceilingPositions.push(left, ceiling, back, left, ceiling, front);
    ceilingPositions.push(right, ceiling, back, right, ceiling, front);
    ceilingPositions.push(left, ceiling, front, right, ceiling, front);
    ceilingPositions.push(left, ceiling, back, right, ceiling, back);

    const ceilingGeo = new LineSegmentsGeometry();
    ceilingGeo.setPositions(ceilingPositions);
    const ceilingMat = new PerspectiveLineMaterial({
      color: this.colors.greenPrimary,
      worldLinewidth: 0.05,
      minPixelWidth: 1.0,
      linewidth: 2, // Fallback if shader patch doesn't apply
      transparent: true,
      opacity: 0.8,
      resolution: new THREE.Vector2(window.innerWidth, window.innerHeight),
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    const ceilingEdges = new LineSegments2(ceilingGeo, ceilingMat);
    ceilingEdges.position.copy(this.origin);
    ceilingEdges.computeLineDistances();
    scene.add(ceilingEdges);
    this.objects.push(ceilingEdges);
    this.lineMaterials.push(ceilingMat);

    // === PIT BOTTOM EDGES (red) ===
    const pitPositions: number[] = [];
    pitPositions.push(left, pitBottom, back, left, pitBottom, front);
    pitPositions.push(right, pitBottom, back, right, pitBottom, front);
    pitPositions.push(left, pitBottom, front, right, pitBottom, front);
    pitPositions.push(left, pitBottom, back, right, pitBottom, back);

    const pitGeo = new LineSegmentsGeometry();
    pitGeo.setPositions(pitPositions);
    const pitMat = new PerspectiveLineMaterial({
      color: 0xff2222,
      worldLinewidth: 0.05,
      minPixelWidth: 1.0,
      linewidth: 2, // Fallback if shader patch doesn't apply
      transparent: true,
      opacity: 0.8,
      resolution: new THREE.Vector2(window.innerWidth, window.innerHeight),
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    const pitEdges = new LineSegments2(pitGeo, pitMat);
    pitEdges.position.copy(this.origin);
    pitEdges.computeLineDistances();
    scene.add(pitEdges);
    this.objects.push(pitEdges);
    this.lineMaterials.push(pitMat);

    // === CORNER VERTICALS - Split into segments that fade from green to red ===
    const corners = [
      { x: left, z: front },
      { x: right, z: front },
      { x: left, z: back },
      { x: right, z: back },
    ];
    
    const numSegments = 12; // Number of segments per corner vertical
    const segmentHeight = totalHeight / numSegments;

    for (let i = 0; i < numSegments; i++) {
      const t = i / (numSegments - 1); // 0 at top, 1 at bottom
      const y1 = ceiling - i * segmentHeight;
      const y2 = ceiling - (i + 1) * segmentHeight;
      
      // Interpolate color from green to red
      const segmentColor = greenColor.clone().lerp(redColor, t);
      
      const segmentPositions: number[] = [];
      for (const corner of corners) {
        segmentPositions.push(corner.x, y1, corner.z, corner.x, y2, corner.z);
      }
      
      const segmentGeo = new LineSegmentsGeometry();
      segmentGeo.setPositions(segmentPositions);
      const segmentMat = new PerspectiveLineMaterial({
        color: segmentColor.getHex(),
        worldLinewidth: 0.05,
        minPixelWidth: 1.0,
        linewidth: 2, // Fallback if shader patch doesn't apply
        transparent: true,
        opacity: 0.8,
        resolution: new THREE.Vector2(window.innerWidth, window.innerHeight),
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      });
      
      const segmentLines = new LineSegments2(segmentGeo, segmentMat);
      segmentLines.position.copy(this.origin);
      segmentLines.computeLineDistances();
      scene.add(segmentLines);
      this.objects.push(segmentLines);
      this.lineMaterials.push(segmentMat);
    }
  }

  private createGrapplePoints(
    scene: THREE.Scene,
    world: RAPIER.World,
    standardBevel: number,
    largeBevel: number
  ): void {
    // Main grapple pillars - alternating green and magenta (first half: Z 75 to -32)
    // Reduced density, spread evenly across width
    const mainPoints = [
      { x: 0, y: 12, z: 75, size: 5, green: true },
      { x: 12, y: 14, z: 45, size: 5, green: true },
      { x: -8, y: 11, z: 30, size: 4, green: false },  // Magenta
      { x: 5, y: 12, z: 0, size: 4, green: false },   // Magenta - at halfway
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

    // Smaller stepping stones - alternating colors (first half)
    // Reduced density, spread evenly across width
    const smallPoints = [
      { x: -15, y: 8, z: 68, size: 3, green: true },
      { x: -4, y: 9, z: 52, size: 2.5, green: false },
      { x: 18, y: 11, z: 8, size: 3, green: true },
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

  /**
   * Extended grapple points for the second half of the level (Z 0 to -80)
   */
  private createGrapplePointsExtended(
    scene: THREE.Scene,
    world: RAPIER.World,
    standardBevel: number,
    largeBevel: number
  ): void {
    // Main grapple pillars - alternating green and magenta (second half)
    // Reduced density, spread evenly across width
    const mainPoints = [
      { x: -12, y: 14, z: -15, size: 5, green: true },
      { x: 8, y: 11, z: -30, size: 4, green: false },  // Magenta
      { x: -5, y: 13, z: -45, size: 5, green: true },
      { x: 0, y: 12, z: -75, size: 5, green: true },
    ];

    for (const point of mainPoints) {
      const edgeColor = point.green ? this.colors.greenBright : this.colors.magentaBright;
      const baseColor = point.green ? this.colors.darkGreen : this.colors.darkMagenta;
      
      const pillar = createTronBlock(
        new THREE.Vector3(point.x, point.y, point.z).add(this.origin),
        new THREE.Vector3(point.size, point.size, point.size),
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

    // Smaller stepping stones (second half)
    // Reduced density, spread evenly across width
    const smallPoints = [
      { x: 15, y: 9, z: -8, size: 2.5, green: false },
      { x: -16, y: 10, z: -22, size: 3, green: true },
      { x: 10, y: 12, z: -68, size: 2.5, green: false },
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
    // Floating decorative blocks - magenta accents scattered around (first half)
    // Reduced density - removed about 1/3 of blocks
    const accents = [
      { x: 15, y: 8, z: 70, size: 2 },
      { x: 18, y: 12, z: 42, size: 2 },
      { x: 16, y: 7, z: 12, size: 2 },
      { x: -16, y: 9, z: 2, size: 1.5 },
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

    // Green floating accents on opposite sides (first half)
    // Reduced density - removed about 1/3 of blocks
    const greenAccents = [
      { x: -20, y: 10, z: 65, size: 1.5 },
      { x: 20, y: 8, z: 50, size: 2 },
      { x: 20, y: 9, z: 20, size: 2 },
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

  /**
   * Extended floating accents for the second half of the level
   */
  private createFloatingAccentsExtended(scene: THREE.Scene, world: RAPIER.World, bevel: number): void {
    // Floating decorative blocks - magenta accents (second half)
    // Reduced density - removed about 1/3 of blocks
    const accents = [
      { x: 15, y: 8, z: -12, size: 2 },
      { x: 18, y: 12, z: -40, size: 2 },
      { x: 16, y: 7, z: -70, size: 2 },
      { x: -16, y: 9, z: -82, size: 1.5 },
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

    // Green floating accents on opposite sides (second half)
    // Reduced density - removed about 1/3 of blocks
    const greenAccents = [
      { x: -20, y: 10, z: -18, size: 1.5 },
      { x: 20, y: 8, z: -32, size: 2 },
      { x: 20, y: 9, z: -62, size: 2 },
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
      color: this.colors.darkGreen, // Match wall color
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
    // Green lights on one side (extended for longer level)
    for (let z = -80; z <= 90; z += 20) {
      const light = new THREE.PointLight(this.colors.greenPrimary, 0.3, 35);
      light.position.set(this.origin.x - 15, this.origin.y + 12, this.origin.z + z);
      scene.add(light);
      this.objects.push(light);
    }

    // Magenta lights on the other side (extended for longer level)
    for (let z = -70; z <= 80; z += 20) {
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

    // Dim pit lights (extended for longer level)
    const pitLight1 = new THREE.PointLight(0x110811, 0.15, 60);
    pitLight1.position.set(this.origin.x, this.origin.y - 20, this.origin.z + 40);
    scene.add(pitLight1);
    this.objects.push(pitLight1);

    const pitLight2 = new THREE.PointLight(0x110811, 0.15, 60);
    pitLight2.position.set(this.origin.x, this.origin.y - 20, this.origin.z - 40);
    scene.add(pitLight2);
    this.objects.push(pitLight2);
  }

  /**
   * Create a sharp shard geometry - elongated tetrahedron with jagged edges
   */
  private createShardGeometry(size: number, sharpness: number = 1.5): THREE.BufferGeometry {
    // Create an irregular sharp shard shape
    const h = size * sharpness; // Height (sharp point)
    const w = size * 0.4;       // Width at base
    const d = size * 0.3;       // Depth at base
    
    // Vertices for a sharp, irregular shard
    const vertices = new Float32Array([
      // Sharp tip at top
      0, h, 0,
      // Irregular base vertices
      -w, 0, -d * 0.7,
      w * 0.8, 0, -d,
      w * 0.6, 0, d * 0.9,
      -w * 0.7, 0, d * 0.6,
    ]);
    
    // Faces (triangles)
    const indices = [
      // Faces from tip to base
      0, 1, 2,  // Front-right face
      0, 2, 3,  // Right face
      0, 3, 4,  // Back face
      0, 4, 1,  // Left face
      // Base (two triangles)
      1, 4, 3,
      1, 3, 2,
    ];
    
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    
    return geometry;
  }

  /**
   * Create a wedge/spike geometry - flat on one side, sharp point
   */
  private createSpikeGeometry(size: number): THREE.BufferGeometry {
    const h = size * 2.0;   // Height to sharp point
    const w = size * 0.5;   // Width
    const d = size * 0.4;   // Depth
    
    const vertices = new Float32Array([
      // Sharp tip
      0, h, 0,
      // Base - irregular quadrilateral
      -w, 0, -d,
      w, 0, -d * 0.6,
      w * 0.7, 0, d,
      -w * 0.8, 0, d * 0.8,
      // Secondary point (smaller)
      w * 0.3, h * 0.4, d * 0.3,
    ]);
    
    const indices = [
      // Main spike faces
      0, 1, 2,
      0, 2, 5,
      0, 5, 3,
      0, 3, 4,
      0, 4, 1,
      // Connect secondary point
      5, 2, 3,
      // Base
      1, 4, 3,
      1, 3, 2,
    ];
    
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    
    return geometry;
  }

  /**
   * Create a jagged fragment geometry - broken chunk with multiple sharp points
   */
  private createFragmentGeometry(size: number): THREE.BufferGeometry {
    const s = size;
    
    // Irregular fragment with multiple sharp protrusions
    const vertices = new Float32Array([
      // Main body vertices
      0, s * 0.8, 0,           // 0: Top point
      -s * 0.5, 0, -s * 0.4,   // 1: Base corner
      s * 0.6, 0, -s * 0.3,    // 2: Base corner
      s * 0.4, 0, s * 0.5,     // 3: Base corner
      -s * 0.4, 0, s * 0.3,    // 4: Base corner
      // Sharp protrusions
      s * 0.3, s * 1.2, -s * 0.2,  // 5: Sharp spike
      -s * 0.4, s * 0.6, s * 0.2,  // 6: Secondary point
      s * 0.5, s * 0.3, s * 0.4,   // 7: Side spike
    ]);
    
    const indices = [
      // Main body
      0, 1, 2,
      0, 2, 3,
      0, 3, 4,
      0, 4, 1,
      // Sharp spike connections
      5, 0, 2,
      5, 2, 7,
      5, 7, 0,
      // Secondary point
      6, 0, 4,
      6, 4, 3,
      6, 3, 7,
      6, 7, 0,
      // Side spike
      7, 2, 3,
      // Base
      1, 4, 3,
      1, 3, 2,
    ];
    
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    
    return geometry;
  }

  /**
   * Create a shattered shard with tron-style edges
   */
  private createShatteredShard(
    position: THREE.Vector3,
    size: number,
    edgeColor: number,
    baseColor: number,
    geometryType: 'shard' | 'spike' | 'fragment'
  ): { mesh: THREE.Group; lineMaterials: LineMaterial[] } {
    const group = new THREE.Group();
    group.position.copy(position);
    group.userData.noGrapple = true; // Debris is not grappleable
    
    // Create geometry based on type
    let geometry: THREE.BufferGeometry;
    switch (geometryType) {
      case 'spike':
        geometry = this.createSpikeGeometry(size);
        break;
      case 'fragment':
        geometry = this.createFragmentGeometry(size);
        break;
      case 'shard':
      default:
        geometry = this.createShardGeometry(size, 1.2 + Math.random() * 0.6);
        break;
    }
    
    // Base mesh
    const material = new THREE.MeshStandardMaterial({
      color: baseColor,
      metalness: 0.2,
      roughness: 0.7,
      flatShading: true,
    });
    const mesh = new THREE.Mesh(geometry, material);
    group.add(mesh);
    
    // Edge lines for tron style
    const edges = new THREE.EdgesGeometry(geometry, 15);
    const edgePositions = edges.attributes.position.array as Float32Array;
    
    const lineGeo = new LineSegmentsGeometry();
    lineGeo.setPositions(edgePositions);
    
    const edgeMat = new PerspectiveLineMaterial({
      color: edgeColor,
      worldLinewidth: 0.025,
      minPixelWidth: 1.0,
      linewidth: 2,
      transparent: true,
      opacity: 1.0,
      resolution: new THREE.Vector2(window.innerWidth, window.innerHeight),
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    
    const edgeLines = new LineSegments2(lineGeo, edgeMat);
    edgeLines.computeLineDistances();
    group.add(edgeLines);
    
    return { mesh: group, lineMaterials: [edgeMat] };
  }

  /**
   * Create dense field of shattered red debris on the pit floor
   * Sharp, jagged pieces with tron-style glowing edges
   */
  private createBrokenFloorDebris(
    scene: THREE.Scene,
    _world: RAPIER.World,
    pitDepth: number
  ): void {
    const floorY = -pitDepth + 0.3;
    
    // Red color palette
    const redColors = [
      { edge: 0xff2222, base: 0x1a0505 },  // Primary red
      { edge: 0xff4444, base: 0x1f0808 },  // Bright red
      { edge: 0xcc1111, base: 0x150404 },  // Deep red
      { edge: 0xff3333, base: 0x180606 },  // Medium red
      { edge: 0xee2020, base: 0x120303 },  // Dark red
    ];
    
    // Seeded random for consistent placement
    const seededRandom = (seed: number) => {
      const x = Math.sin(seed * 12.9898) * 43758.5453;
      return x - Math.floor(x);
    };
    
    // Generate dense debris field
    const levelWidth = 50;  // Slightly inside walls
    const levelLength = 180; // Full pit length
    let seed = 42;
    
    // Large shattered chunks - about 40
    for (let i = 0; i < 40; i++) {
      const x = (seededRandom(seed++) - 0.5) * levelWidth;
      const z = (seededRandom(seed++) - 0.5) * levelLength;
      const size = 1.5 + seededRandom(seed++) * 2.0;
      const colorIdx = Math.floor(seededRandom(seed++) * redColors.length);
      const color = redColors[colorIdx];
      const geoType = ['shard', 'spike', 'fragment'][Math.floor(seededRandom(seed++) * 3)] as 'shard' | 'spike' | 'fragment';
      
      const shard = this.createShatteredShard(
        new THREE.Vector3(x, floorY + size * 0.3, z).add(this.origin),
        size,
        color.edge,
        color.base,
        geoType
      );
      
      shard.mesh.rotation.x = (seededRandom(seed++) - 0.5) * 1.0;
      shard.mesh.rotation.y = seededRandom(seed++) * Math.PI * 2;
      shard.mesh.rotation.z = (seededRandom(seed++) - 0.5) * 0.8;
      
      scene.add(shard.mesh);
      this.objects.push(shard.mesh);
      this.lineMaterials.push(...shard.lineMaterials);
    }
    
    // Medium shards - about 80
    for (let i = 0; i < 80; i++) {
      const x = (seededRandom(seed++) - 0.5) * levelWidth;
      const z = (seededRandom(seed++) - 0.5) * levelLength;
      const size = 0.8 + seededRandom(seed++) * 1.0;
      const colorIdx = Math.floor(seededRandom(seed++) * redColors.length);
      const color = redColors[colorIdx];
      const geoType = ['shard', 'spike', 'fragment'][Math.floor(seededRandom(seed++) * 3)] as 'shard' | 'spike' | 'fragment';
      
      const shard = this.createShatteredShard(
        new THREE.Vector3(x, floorY + size * 0.2, z).add(this.origin),
        size,
        color.edge,
        color.base,
        geoType
      );
      
      shard.mesh.rotation.x = (seededRandom(seed++) - 0.5) * 1.2;
      shard.mesh.rotation.y = seededRandom(seed++) * Math.PI * 2;
      shard.mesh.rotation.z = (seededRandom(seed++) - 0.5) * 1.0;
      
      scene.add(shard.mesh);
      this.objects.push(shard.mesh);
      this.lineMaterials.push(...shard.lineMaterials);
    }
    
    // Small sharp fragments - about 120
    for (let i = 0; i < 120; i++) {
      const x = (seededRandom(seed++) - 0.5) * levelWidth;
      const z = (seededRandom(seed++) - 0.5) * levelLength;
      const size = 0.3 + seededRandom(seed++) * 0.5;
      const colorIdx = Math.floor(seededRandom(seed++) * redColors.length);
      const color = redColors[colorIdx];
      const geoType = ['shard', 'spike'][Math.floor(seededRandom(seed++) * 2)] as 'shard' | 'spike';
      
      const shard = this.createShatteredShard(
        new THREE.Vector3(x, floorY + size * 0.15, z).add(this.origin),
        size,
        color.edge,
        color.base,
        geoType
      );
      
      shard.mesh.rotation.x = (seededRandom(seed++) - 0.5) * 1.5;
      shard.mesh.rotation.y = seededRandom(seed++) * Math.PI * 2;
      shard.mesh.rotation.z = (seededRandom(seed++) - 0.5) * 1.2;
      
      scene.add(shard.mesh);
      this.objects.push(shard.mesh);
      this.lineMaterials.push(...shard.lineMaterials);
    }
    
    // Tiny needle-like spikes - about 150
    for (let i = 0; i < 150; i++) {
      const x = (seededRandom(seed++) - 0.5) * levelWidth;
      const z = (seededRandom(seed++) - 0.5) * levelLength;
      const size = 0.15 + seededRandom(seed++) * 0.25;
      const colorIdx = Math.floor(seededRandom(seed++) * redColors.length);
      const color = redColors[colorIdx];
      
      const shard = this.createShatteredShard(
        new THREE.Vector3(x, floorY + size * 0.1, z).add(this.origin),
        size,
        color.edge,
        color.base,
        'spike'
      );
      
      shard.mesh.rotation.x = (seededRandom(seed++) - 0.5) * 0.6;
      shard.mesh.rotation.y = seededRandom(seed++) * Math.PI * 2;
      shard.mesh.rotation.z = (seededRandom(seed++) - 0.5) * 0.6;
      
      scene.add(shard.mesh);
      this.objects.push(shard.mesh);
      this.lineMaterials.push(...shard.lineMaterials);
    }
    
    // Add some larger "impact" clusters - denser debris in specific spots
    const impactPoints = [
      { x: -8, z: 40 },
      { x: 12, z: 10 },
      { x: -5, z: -20 },
      { x: 15, z: -50 },
      { x: -10, z: -70 },
      { x: 5, z: 60 },
      { x: -15, z: -10 },
      { x: 8, z: -40 },
    ];
    
    for (const impact of impactPoints) {
      // Create a cluster of debris around each impact point
      for (let i = 0; i < 25; i++) {
        const angle = seededRandom(seed++) * Math.PI * 2;
        const dist = seededRandom(seed++) * 6;
        const x = impact.x + Math.cos(angle) * dist;
        const z = impact.z + Math.sin(angle) * dist;
        const size = 0.2 + seededRandom(seed++) * 0.8;
        const colorIdx = Math.floor(seededRandom(seed++) * redColors.length);
        const color = redColors[colorIdx];
        const geoType = ['shard', 'spike', 'fragment'][Math.floor(seededRandom(seed++) * 3)] as 'shard' | 'spike' | 'fragment';
        
        const shard = this.createShatteredShard(
          new THREE.Vector3(x, floorY + size * 0.2, z).add(this.origin),
          size,
          color.edge,
          color.base,
          geoType
        );
        
        // Tilt away from center of impact
        const tiltAngle = Math.atan2(z - impact.z, x - impact.x);
        shard.mesh.rotation.x = (seededRandom(seed++) - 0.3) * 0.8;
        shard.mesh.rotation.y = tiltAngle + (seededRandom(seed++) - 0.5) * 1.0;
        shard.mesh.rotation.z = (seededRandom(seed++) - 0.5) * 0.6;
        
        scene.add(shard.mesh);
        this.objects.push(shard.mesh);
        this.lineMaterials.push(...shard.lineMaterials);
      }
    }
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
