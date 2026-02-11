import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { LevelChunk } from './LevelChunk';

/**
 * Level 1 - Spawn Hallway
 * A sterile, institutional hallway that serves as the starting area.
 * Gradient lighting: bright at spawn, dark near the Level 7 portal.
 * - Player spawns facing the Level 7 portal at the far end
 * - Dev portals (Level 10, Level 5) are behind the player
 */
export class Level1 extends LevelChunk {
  private readonly FIRST_PIT_CENTER_Z = 0;
  private readonly FIRST_PIT_LENGTH = 8;
  private readonly FIRST_PIT_DEPTH = 1.2;
  private readonly SECOND_PIT_LENGTH = 26;
  private readonly SECOND_PIT_DEPTH = 2.6;
  // Keep spacing roughly consistent with spawn->first pit distance (spawn Z ~= 78).
  private readonly SECOND_PIT_NEAR_EDGE_Z = -78;
  private readonly SECOND_PIT_CENTER_Z =
    this.SECOND_PIT_NEAR_EDGE_Z - this.SECOND_PIT_LENGTH / 2;
  private readonly PIT_INTERIOR_DARKEN = 0.72;
  private readonly JUMP_TUTORIAL_TRIGGER_OFFSET = 30;
  private readonly DOUBLE_JUMP_TUTORIAL_TRIGGER_OFFSET = 30;
  private readonly PIT_CLEAR_MARGIN = 1;

  constructor() {
    super(1); // Level ID 1 (Hub/Spawn Hallway)
  }

  /**
   * Check if player has reached the jump tutorial trigger before the pit.
   * @param playerWorldZ Player's world Z position
   */
  isAtJumpTutorialTrigger(playerWorldZ: number): boolean {
    const localZ = playerWorldZ - this.origin.z;
    const pitNearEdge = this.FIRST_PIT_CENTER_Z + this.FIRST_PIT_LENGTH / 2;
    const pitFarEdge = this.FIRST_PIT_CENTER_Z - this.FIRST_PIT_LENGTH / 2;
    return localZ <= pitNearEdge + this.JUMP_TUTORIAL_TRIGGER_OFFSET && localZ > pitFarEdge;
  }

  /**
   * Check if player has fully crossed past the pit.
   * @param playerWorldZ Player's world Z position
   */
  hasClearedJumpPit(playerWorldZ: number): boolean {
    const localZ = playerWorldZ - this.origin.z;
    const pitFarEdge = this.FIRST_PIT_CENTER_Z - this.FIRST_PIT_LENGTH / 2;
    return localZ <= pitFarEdge - this.PIT_CLEAR_MARGIN;
  }

  /**
   * Check if player has reached the second pit's tutorial trigger.
   * @param playerWorldZ Player's world Z position
   */
  isAtDoubleJumpTutorialTrigger(playerWorldZ: number): boolean {
    const localZ = playerWorldZ - this.origin.z;
    const pitNearEdge = this.SECOND_PIT_CENTER_Z + this.SECOND_PIT_LENGTH / 2;
    const pitFarEdge = this.SECOND_PIT_CENTER_Z - this.SECOND_PIT_LENGTH / 2;
    return localZ <= pitNearEdge + this.DOUBLE_JUMP_TUTORIAL_TRIGGER_OFFSET && localZ > pitFarEdge;
  }

  /**
   * Check if player has fully crossed the second pit.
   * @param playerWorldZ Player's world Z position
   */
  hasClearedDoubleJumpPit(playerWorldZ: number): boolean {
    const localZ = playerWorldZ - this.origin.z;
    const pitFarEdge = this.SECOND_PIT_CENTER_Z - this.SECOND_PIT_LENGTH / 2;
    return localZ <= pitFarEdge;
  }

  protected build(scene: THREE.Scene, world: RAPIER.World): void {
    // Hallway dimensions
    const hallwayWidth = 12;
    const hallwayLength = 320;
    const hallwayHeight = 8;
    
    // Color palette - gradient from bright to dark
    const brightFloor = new THREE.Color(0xc8c8c0);
    const darkFloor = new THREE.Color(0x000000);
    const brightWall = new THREE.Color(0xf0f0e8);
    const darkWall = new THREE.Color(0x000000);
    const brightCeiling = new THREE.Color(0xf8f8f0);
    const darkCeiling = new THREE.Color(0x000000);
    const trimColor = 0x505048;

    this.enqueueBuildStep(() => {
      // === FLOOR with gradient ===
      this.createGradientFloor(
        scene,
        world,
        hallwayWidth,
        hallwayLength,
        brightFloor,
        darkFloor
      );
    });

    this.enqueueBuildStep(() => {
      // === CEILING with gradient ===
      this.createGradientCeiling(scene, hallwayWidth, hallwayLength, hallwayHeight, brightCeiling, darkCeiling);
    });

    this.enqueueBuildStep(() => {
      // === WALLS with gradient ===
      this.createGradientWalls(scene, world, hallwayWidth, hallwayLength, hallwayHeight, brightWall, darkWall, trimColor);
    });

    this.enqueueBuildStep(() => {
      // === END WALLS ===
      this.createEndWalls(scene, world, hallwayWidth, hallwayLength, hallwayHeight, brightWall, darkWall, trimColor);
    });

    this.enqueueBuildStep(() => {
      // === LEVEL 2 PORTAL (at the far end, in front of player) ===
    const frontZ = -hallwayLength / 2 + 3;
    const mainPortalRadius = 7.5;
    const mainPortalY = hallwayHeight / 2;

    // Level 2 portal (cyan - Tron Grid Arena) - large and prominent, slow dramatic expansion
    this.addPortal(
      scene, world,
      new THREE.Vector3(0, mainPortalY, frontZ),
      new THREE.Euler(0, 0, 0),
      0x00d4ff,
      { destinationLevelId: 2, radius: mainPortalRadius, expansionSpeed: 2 }
    );
    });

    this.enqueueBuildStep(() => {
      // === DEV PORTALS (behind player, in bright area) ===
      const backZ = hallwayLength / 2 - 5;

      // Level 99 portal (blue - Campaign) - left side
      this.createBox(scene, world, new THREE.Vector3(-4, 2.5, backZ), new THREE.Vector3(0.15, 5, 0.15), trimColor);
      this.createBox(scene, world, new THREE.Vector3(-1, 2.5, backZ), new THREE.Vector3(0.15, 5, 0.15), trimColor);
      this.createBox(scene, world, new THREE.Vector3(-2.5, 5.4, backZ), new THREE.Vector3(3.3, 0.15, 0.15), trimColor);

      this.addPortal(
        scene, world,
        new THREE.Vector3(-2.5, 2, backZ),
        new THREE.Euler(0, Math.PI, 0),
        0x4488ff,
        { destinationLevelId: 99 }
      );

      // Level 0 portal (orange - Stress Test) - right side
      this.createBox(scene, world, new THREE.Vector3(1, 2.5, backZ), new THREE.Vector3(0.15, 5, 0.15), trimColor);
      this.createBox(scene, world, new THREE.Vector3(4, 2.5, backZ), new THREE.Vector3(0.15, 5, 0.15), trimColor);
      this.createBox(scene, world, new THREE.Vector3(2.5, 5.4, backZ), new THREE.Vector3(3.3, 0.15, 0.15), trimColor);

      this.addPortal(
        scene, world,
        new THREE.Vector3(2.5, 2, backZ),
        new THREE.Euler(0, Math.PI, 0),
        0xff8800,
        { destinationLevelId: 0 }
      );
    });

    this.enqueueBuildStep(() => {
      // === GRADIENT LIGHTING ===
      this.createGradientLighting(scene, hallwayLength);
    });
  }

  /** Subdivisions along the gradient axis for vertex-colored surfaces */
  private static readonly GRAD_SEGS = 30;

  /**
   * Apply a smoothstep vertex-color gradient along a local geometry axis.
   * Uses MeshBasicMaterial-compatible vertex colors, which participate in
   * Three.js color management (correct sRGB output for both screen and portals).
   */
  private applyVertexGradient(
    geo: THREE.BufferGeometry,
    localAxis: number,
    axisLen: number,
    bright: THREE.Color,
    dark: THREE.Color,
    invert = false,
    smoothMin = 0,
    smoothMax = 1
  ): void {
    const pos = geo.attributes.position;
    const n = pos.count;
    const colors = new Float32Array(n * 3);
    const tmp = new THREE.Color();

    for (let i = 0; i < n; i++) {
      const c = localAxis === 0 ? pos.getX(i) : localAxis === 1 ? pos.getY(i) : pos.getZ(i);
      let t = (c + axisLen / 2) / axisLen;
      t = Math.max(0, Math.min(1, t));
      let s = Math.max(0, Math.min(1, (t - smoothMin) / (smoothMax - smoothMin)));
      s = s * s * (3 - 2 * s); // smoothstep
      if (invert) s = 1 - s;

      tmp.copy(dark).lerp(bright, s);
      colors[i * 3] = tmp.r;
      colors[i * 3 + 1] = tmp.g;
      colors[i * 3 + 2] = tmp.b;
    }

    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  }

  /**
   * Create floor with gradient (bright at spawn, dark at portal)
   */
  private createGradientFloor(
    scene: THREE.Scene,
    world: RAPIER.World,
    width: number,
    length: number,
    brightColor: THREE.Color,
    darkColor: THREE.Color
  ): void {
    const pits = [
      { centerZ: this.FIRST_PIT_CENTER_Z, length: this.FIRST_PIT_LENGTH, depth: this.FIRST_PIT_DEPTH },
      { centerZ: this.SECOND_PIT_CENTER_Z, length: this.SECOND_PIT_LENGTH, depth: this.SECOND_PIT_DEPTH },
    ].map((pit) => ({
      ...pit,
      nearEdge: pit.centerZ + pit.length / 2,
      farEdge: pit.centerZ - pit.length / 2,
    })).sort((a, b) => b.nearEdge - a.nearEdge);

    const floorSegments: Array<{ centerZ: number; length: number }> = [];
    let cursorZ = length / 2;
    for (const pit of pits) {
      const segmentLength = cursorZ - pit.nearEdge;
      if (segmentLength > 0) {
        floorSegments.push({
          centerZ: (cursorZ + pit.nearEdge) / 2,
          length: segmentLength,
        });
      }
      cursorZ = pit.farEdge;
    }
    const finalSegmentLength = cursorZ + length / 2;
    if (finalSegmentLength > 0) {
      floorSegments.push({
        centerZ: (cursorZ + (-length / 2)) / 2,
        length: finalSegmentLength,
      });
    }

    const applyFloorSegmentGradient = (geo: THREE.BufferGeometry, segmentCenterZ: number) => {
      const pos = geo.attributes.position;
      const n = pos.count;
      const colors = new Float32Array(n * 3);
      const tmp = new THREE.Color();
      for (let i = 0; i < n; i++) {
        const localY = pos.getY(i);
        // PlaneGeometry local +Y maps to world -Z after floor rotation (-PI/2 on X)
        const worldZ = segmentCenterZ - localY;
        let t = (worldZ + length / 2) / length;
        t = Math.max(0, Math.min(1, t));
        const s = t * t * (3 - 2 * t); // smoothstep(0, 1, t)
        tmp.copy(darkColor).lerp(brightColor, s);
        colors[i * 3] = tmp.r;
        colors[i * 3 + 1] = tmp.g;
        colors[i * 3 + 2] = tmp.b;
      }
      geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    };

    const segs = Level1.GRAD_SEGS;
    for (const segment of floorSegments) {
      const floorGeo = new THREE.PlaneGeometry(width, segment.length, 1, segs);
      applyFloorSegmentGradient(floorGeo, segment.centerZ);
      const floorMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
      const floorMesh = new THREE.Mesh(floorGeo, floorMat);
      floorMesh.rotation.x = -Math.PI / 2;
      floorMesh.position.set(this.origin.x, this.origin.y, this.origin.z + segment.centerZ);
      this.addMesh(scene, floorMesh);
    }

    const gradientColorAtZ = (worldZ: number): THREE.Color => {
      let t = (worldZ + length / 2) / length;
      t = Math.max(0, Math.min(1, t));
      const s = t * t * (3 - 2 * t); // smoothstep(0, 1, t)
      return darkColor.clone().lerp(brightColor, s);
    };

    const createPitWall = (zPos: number, pitDepth: number, wallColor: THREE.Color, flip = false): THREE.Mesh => {
      const wallGeo = new THREE.PlaneGeometry(width, pitDepth);
      const count = wallGeo.attributes.position.count;
      const colors = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        colors[i * 3] = wallColor.r;
        colors[i * 3 + 1] = wallColor.g;
        colors[i * 3 + 2] = wallColor.b;
      }
      wallGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));

      const wallMat = new THREE.MeshBasicMaterial({
        vertexColors: true,
        side: THREE.DoubleSide,
      });

      const wall = new THREE.Mesh(wallGeo, wallMat);
      if (flip) wall.rotation.y = Math.PI;
      wall.position.set(this.origin.x, this.origin.y - pitDepth / 2, this.origin.z + zPos);
      return wall;
    };

    const createPitSideWall = (
      pitCenterZ: number,
      pitLength: number,
      pitDepth: number,
      pitSideColor: THREE.Color,
      xPos: number,
      flip = false
    ): THREE.Mesh => {
      const wallGeo = new THREE.PlaneGeometry(pitLength, pitDepth);
      const count = wallGeo.attributes.position.count;
      const colors = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        colors[i * 3] = pitSideColor.r;
        colors[i * 3 + 1] = pitSideColor.g;
        colors[i * 3 + 2] = pitSideColor.b;
      }
      wallGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));

      const wallMat = new THREE.MeshBasicMaterial({
        vertexColors: true,
        side: THREE.DoubleSide,
      });

      const wall = new THREE.Mesh(wallGeo, wallMat);
      wall.rotation.y = flip ? -Math.PI / 2 : Math.PI / 2;
      wall.position.set(this.origin.x + xPos, this.origin.y - pitDepth / 2, this.origin.z + pitCenterZ);
      return wall;
    };

    const pitEdgeMat = new THREE.MeshBasicMaterial({
      color: 0x8a8a80,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
    });
    const edgeThickness = 0.08;
    const edgeY = this.origin.y + 0.004;

    const addPit = (pit: { centerZ: number; length: number; depth: number; nearEdge: number; farEdge: number }) => {
      const pitBottomGeo = new THREE.PlaneGeometry(width, pit.length);
      applyFloorSegmentGradient(pitBottomGeo, pit.centerZ);
      const pitBottomColors = pitBottomGeo.getAttribute('color') as THREE.BufferAttribute;
      for (let i = 0; i < pitBottomColors.count; i++) {
        pitBottomColors.setXYZ(
          i,
          pitBottomColors.getX(i) * this.PIT_INTERIOR_DARKEN,
          pitBottomColors.getY(i) * this.PIT_INTERIOR_DARKEN,
          pitBottomColors.getZ(i) * this.PIT_INTERIOR_DARKEN
        );
      }
      pitBottomColors.needsUpdate = true;
      const pitBottomMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
      const pitBottom = new THREE.Mesh(pitBottomGeo, pitBottomMat);
      pitBottom.rotation.x = -Math.PI / 2;
      pitBottom.position.set(this.origin.x, this.origin.y - pit.depth, this.origin.z + pit.centerZ);
      this.addMesh(scene, pitBottom);

      const pitFrontWallColor = gradientColorAtZ(pit.nearEdge).multiplyScalar(this.PIT_INTERIOR_DARKEN);
      const pitBackWallColor = gradientColorAtZ(pit.farEdge).multiplyScalar(this.PIT_INTERIOR_DARKEN);
      this.addMesh(scene, createPitWall(pit.nearEdge, pit.depth, pitFrontWallColor));
      this.addMesh(scene, createPitWall(pit.farEdge, pit.depth, pitBackWallColor, true));

      const pitSideColor = gradientColorAtZ(pit.centerZ).multiplyScalar(this.PIT_INTERIOR_DARKEN);
      this.addMesh(scene, createPitSideWall(pit.centerZ, pit.length, pit.depth, pitSideColor, -width / 2));
      this.addMesh(scene, createPitSideWall(pit.centerZ, pit.length, pit.depth, pitSideColor, width / 2, true));

      const frontEdge = new THREE.Mesh(new THREE.PlaneGeometry(width, edgeThickness), pitEdgeMat);
      frontEdge.rotation.x = -Math.PI / 2;
      frontEdge.position.set(this.origin.x, edgeY, this.origin.z + pit.nearEdge);
      this.addMesh(scene, frontEdge);

      const backEdge = new THREE.Mesh(new THREE.PlaneGeometry(width, edgeThickness), pitEdgeMat);
      backEdge.rotation.x = -Math.PI / 2;
      backEdge.position.set(this.origin.x, edgeY, this.origin.z + pit.farEdge);
      this.addMesh(scene, backEdge);

      const leftEdge = new THREE.Mesh(new THREE.PlaneGeometry(edgeThickness, pit.length), pitEdgeMat);
      leftEdge.rotation.x = -Math.PI / 2;
      leftEdge.position.set(this.origin.x - width / 2, edgeY, this.origin.z + pit.centerZ);
      this.addMesh(scene, leftEdge);

      const rightEdge = new THREE.Mesh(new THREE.PlaneGeometry(edgeThickness, pit.length), pitEdgeMat);
      rightEdge.rotation.x = -Math.PI / 2;
      rightEdge.position.set(this.origin.x + width / 2, edgeY, this.origin.z + pit.centerZ);
      this.addMesh(scene, rightEdge);

      const pitBottomBodyDesc = RAPIER.RigidBodyDesc.fixed()
        .setTranslation(this.origin.x, this.origin.y - pit.depth - 0.1, this.origin.z + pit.centerZ);
      const pitBottomBody = world.createRigidBody(pitBottomBodyDesc);
      world.createCollider(RAPIER.ColliderDesc.cuboid(width / 2, 0.1, pit.length / 2), pitBottomBody);
      this.addBody(pitBottomBody);

      const pitLeftWallBodyDesc = RAPIER.RigidBodyDesc.fixed()
        .setTranslation(this.origin.x - width / 2, this.origin.y - pit.depth / 2, this.origin.z + pit.centerZ);
      const pitLeftWallBody = world.createRigidBody(pitLeftWallBodyDesc);
      world.createCollider(RAPIER.ColliderDesc.cuboid(0.2, pit.depth / 2, pit.length / 2), pitLeftWallBody);
      this.addBody(pitLeftWallBody);

      const pitRightWallBodyDesc = RAPIER.RigidBodyDesc.fixed()
        .setTranslation(this.origin.x + width / 2, this.origin.y - pit.depth / 2, this.origin.z + pit.centerZ);
      const pitRightWallBody = world.createRigidBody(pitRightWallBodyDesc);
      world.createCollider(RAPIER.ColliderDesc.cuboid(0.2, pit.depth / 2, pit.length / 2), pitRightWallBody);
      this.addBody(pitRightWallBody);

      // Near edge wall collider (prevents player capsule from clipping into floor underside when jumping)
      const pitNearWallBodyDesc = RAPIER.RigidBodyDesc.fixed()
        .setTranslation(this.origin.x, this.origin.y - pit.depth / 2, this.origin.z + pit.nearEdge);
      const pitNearWallBody = world.createRigidBody(pitNearWallBodyDesc);
      world.createCollider(RAPIER.ColliderDesc.cuboid(width / 2, pit.depth / 2, 0.2), pitNearWallBody);
      this.addBody(pitNearWallBody);

      // Far edge wall collider
      const pitFarWallBodyDesc = RAPIER.RigidBodyDesc.fixed()
        .setTranslation(this.origin.x, this.origin.y - pit.depth / 2, this.origin.z + pit.farEdge);
      const pitFarWallBody = world.createRigidBody(pitFarWallBodyDesc);
      world.createCollider(RAPIER.ColliderDesc.cuboid(width / 2, pit.depth / 2, 0.2), pitFarWallBody);
      this.addBody(pitFarWallBody);
    };

    for (const pit of pits) {
      addPit(pit);
    }

    // Tile grid lines (visible in bright area, fade to invisible in dark).
    // Batch into one instanced mesh so draw calls do not scale with hallway visibility.
    const tileSize = 2;
    const lineThickness = 0.05;
    const lineYOffset = 0.002;
    const gridBaseColor = new THREE.Color(0x606058);
    const isInsideAnyPit = (z: number): boolean => pits.some((pit) => z >= pit.farEdge && z <= pit.nearEdge);
    const gridInstances: Array<{
      x: number;
      y: number;
      z: number;
      sx: number;
      sz: number;
      r: number;
      g: number;
      b: number;
    }> = [];

    const gridOpacityAtZ = (z: number): number => {
      const t = (z + length / 2) / length;
      return Math.max(0.05, t * 0.4);
    };

    const pushGridInstance = (
      x: number,
      y: number,
      z: number,
      sx: number,
      sz: number,
      opacity: number
    ) => {
      gridInstances.push({
        x,
        y,
        z,
        sx,
        sz,
        r: gridBaseColor.r * opacity,
        g: gridBaseColor.g * opacity,
        b: gridBaseColor.b * opacity,
      });
    };

    // Z-direction lines (one per Z position, full width)
    for (let z = -length / 2; z <= length / 2; z += tileSize) {
      if (isInsideAnyPit(z)) continue;
      const opacity = gridOpacityAtZ(z);
      pushGridInstance(this.origin.x, this.origin.y + lineYOffset, this.origin.z + z, width, lineThickness, opacity);
    }

    // Z-direction lines on pit bottoms
    for (const pit of pits) {
      for (let z = pit.farEdge; z <= pit.nearEdge; z += tileSize) {
        const opacity = gridOpacityAtZ(z);
        pushGridInstance(this.origin.x, this.origin.y - pit.depth + lineYOffset, this.origin.z + z, width, lineThickness, opacity);
      }
    }

    // X-direction lines on floor segments
    for (let x = -width / 2; x <= width / 2; x += tileSize) {
      for (const segment of floorSegments) {
        if (segment.length <= 0) continue;
        const opacity = gridOpacityAtZ(segment.centerZ);
        pushGridInstance(this.origin.x + x, this.origin.y + lineYOffset, this.origin.z + segment.centerZ, lineThickness, segment.length, opacity);
      }
    }

    // X-direction lines on pit bottoms
    for (const pit of pits) {
      const opacity = gridOpacityAtZ(pit.centerZ);
      for (let x = -width / 2; x <= width / 2; x += tileSize) {
        pushGridInstance(this.origin.x + x, this.origin.y - pit.depth + lineYOffset, this.origin.z + pit.centerZ, lineThickness, pit.length, opacity);
      }
    }

    if (gridInstances.length > 0) {
      const lineGeo = new THREE.PlaneGeometry(1, 1);
      const lineMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
      const instancedLines = new THREE.InstancedMesh(lineGeo, lineMat, gridInstances.length);
      instancedLines.instanceMatrix.setUsage(THREE.StaticDrawUsage);

      const rot = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
      const pos = new THREE.Vector3();
      const scale = new THREE.Vector3();
      const matrix = new THREE.Matrix4();
      const color = new THREE.Color();

      for (let i = 0; i < gridInstances.length; i++) {
        const inst = gridInstances[i];
        pos.set(inst.x, inst.y, inst.z);
        scale.set(inst.sx, inst.sz, 1);
        matrix.compose(pos, rot, scale);
        instancedLines.setMatrixAt(i, matrix);

        color.setRGB(inst.r, inst.g, inst.b);
        instancedLines.setColorAt(i, color);
      }

      instancedLines.instanceMatrix.needsUpdate = true;
      if (instancedLines.instanceColor) {
        instancedLines.instanceColor.needsUpdate = true;
      }
      this.addMesh(scene, instancedLines);
    }

    for (const segment of floorSegments) {
      const floorBodyDesc = RAPIER.RigidBodyDesc.fixed()
        .setTranslation(this.origin.x, this.origin.y - 0.025, this.origin.z + segment.centerZ);
      const floorBody = world.createRigidBody(floorBodyDesc);
      world.createCollider(RAPIER.ColliderDesc.cuboid(width / 2, 0.025, segment.length / 2), floorBody);
      this.addBody(floorBody);
    }
  }

  /**
   * Create ceiling with gradient and light panels that fade out
   */
  private createGradientCeiling(
    scene: THREE.Scene,
    width: number,
    length: number,
    height: number,
    brightColor: THREE.Color,
    darkColor: THREE.Color
  ): void {
    // Main ceiling surface with vertex-color gradient
    // Local Y → world Z after rotation (no inversion needed)
    const segs = Level1.GRAD_SEGS;
    const ceilingGeo = new THREE.PlaneGeometry(width, length, 1, segs);
    this.applyVertexGradient(ceilingGeo, 1, length, brightColor, darkColor);
    const ceilingMat = new THREE.MeshBasicMaterial({ vertexColors: true });
    const ceiling = new THREE.Mesh(ceilingGeo, ceilingMat);
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.set(this.origin.x, this.origin.y + height, this.origin.z);
    scene.add(ceiling);
    this.objects.push(ceiling);
  }

  /**
   * Create walls with gradient (bright to dark)
   */
  private createGradientWalls(
    scene: THREE.Scene,
    world: RAPIER.World,
    width: number,
    length: number,
    height: number,
    brightColor: THREE.Color,
    darkColor: THREE.Color,
    trimColor: number
  ): void {
    const segs = Level1.GRAD_SEGS;
    const baseboardHeight = 0.3;
    const trimDepth = 0.08;

    // === LEFT WALL ===
    // Local X → world -Z after +PI/2 Y rotation, so invert
    const leftWallGeo = new THREE.PlaneGeometry(length, height, segs, 1);
    this.applyVertexGradient(leftWallGeo, 0, length, brightColor, darkColor, true);
    const leftWallMat = new THREE.MeshBasicMaterial({ vertexColors: true });
    const leftWall = new THREE.Mesh(leftWallGeo, leftWallMat);
    leftWall.rotation.y = Math.PI / 2;
    leftWall.position.set(this.origin.x - width / 2, this.origin.y + height / 2, this.origin.z);
    scene.add(leftWall);
    this.objects.push(leftWall);

    // Left baseboard with gradient
    this.createGradientBaseboard(scene, -width / 2 + trimDepth / 2, length, baseboardHeight, trimDepth, trimColor);

    // Left wall physics
    const leftWallBody = RAPIER.RigidBodyDesc.fixed()
      .setTranslation(this.origin.x - width / 2, this.origin.y + height / 2, this.origin.z);
    const leftBody = world.createRigidBody(leftWallBody);
    world.createCollider(RAPIER.ColliderDesc.cuboid(0.2, height / 2, length / 2), leftBody);
    this.addBody(leftBody);

    // === RIGHT WALL ===
    // Local X → world Z after -PI/2 Y rotation (no inversion)
    const rightWallGeo = new THREE.PlaneGeometry(length, height, segs, 1);
    this.applyVertexGradient(rightWallGeo, 0, length, brightColor, darkColor);
    const rightWallMat = new THREE.MeshBasicMaterial({ vertexColors: true });
    const rightWall = new THREE.Mesh(rightWallGeo, rightWallMat);
    rightWall.rotation.y = -Math.PI / 2;
    rightWall.position.set(this.origin.x + width / 2, this.origin.y + height / 2, this.origin.z);
    scene.add(rightWall);
    this.objects.push(rightWall);

    // Right baseboard with gradient
    this.createGradientBaseboard(scene, width / 2 - trimDepth / 2, length, baseboardHeight, trimDepth, trimColor);

    // Right wall physics
    const rightWallBody = RAPIER.RigidBodyDesc.fixed()
      .setTranslation(this.origin.x + width / 2, this.origin.y + height / 2, this.origin.z);
    const rightBody = world.createRigidBody(rightWallBody);
    world.createCollider(RAPIER.ColliderDesc.cuboid(0.2, height / 2, length / 2), rightBody);
    this.addBody(rightBody);
  }

  /**
   * Create baseboard with gradient opacity
   */
  private createGradientBaseboard(
    scene: THREE.Scene,
    xPos: number,
    length: number,
    height: number,
    depth: number,
    color: number
  ): void {
    // Box local Z maps directly to world Z (no rotation, no inversion)
    // Original used smoothstep(0.0, 0.6, t) - transition completes at 60% of hallway
    const segs = Level1.GRAD_SEGS;
    const baseGeo = new THREE.BoxGeometry(depth, height, length, 1, 1, segs);
    const baseBright = new THREE.Color(color);
    const baseDark = new THREE.Color(color).multiplyScalar(0.1);
    this.applyVertexGradient(baseGeo, 2, length, baseBright, baseDark, false, 0, 0.6);
    const baseMat = new THREE.MeshBasicMaterial({ vertexColors: true });
    
    const base = new THREE.Mesh(baseGeo, baseMat);
    base.position.set(this.origin.x + xPos, this.origin.y + height / 2, this.origin.z);
    scene.add(base);
    this.objects.push(base);
  }

  /**
   * Create end walls with appropriate colors
   */
  private createEndWalls(
    scene: THREE.Scene,
    world: RAPIER.World,
    width: number,
    length: number,
    height: number,
    brightColor: THREE.Color,
    darkColor: THREE.Color,
    trimColor: number
  ): void {
    const baseboardHeight = 0.3;
    const trimDepth = 0.08;

    // === BACK WALL (bright end - at spawn) ===
    const backWallZ = length / 2;
    const backWallGeo = new THREE.PlaneGeometry(width, height);
    const backWallMat = new THREE.MeshStandardMaterial({ color: brightColor });
    const backWall = new THREE.Mesh(backWallGeo, backWallMat);
    backWall.rotation.y = Math.PI;
    backWall.position.set(this.origin.x, this.origin.y + height / 2, this.origin.z + backWallZ);
    this.addMesh(scene, backWall);

    // Back baseboard (visible - bright area)
    const backBaseMat = new THREE.MeshStandardMaterial({ color: trimColor });
    const backBaseGeo = new THREE.BoxGeometry(width, baseboardHeight, trimDepth);
    const backBase = new THREE.Mesh(backBaseGeo, backBaseMat);
    backBase.position.set(this.origin.x, this.origin.y + baseboardHeight / 2, this.origin.z + backWallZ - trimDepth / 2);
    scene.add(backBase);
    this.objects.push(backBase);

    // Back wall physics
    const backWallBody = RAPIER.RigidBodyDesc.fixed()
      .setTranslation(this.origin.x, this.origin.y + height / 2, this.origin.z + backWallZ);
    const backBody = world.createRigidBody(backWallBody);
    world.createCollider(RAPIER.ColliderDesc.cuboid(width / 2, height / 2, 0.2), backBody);
    this.addBody(backBody);

    // === FRONT WALL (dark end - at portal) ===
    const frontWallZ = -length / 2;
    const frontWallGeo = new THREE.PlaneGeometry(width, height);
    const frontWallMat = new THREE.MeshStandardMaterial({ color: darkColor });
    const frontWall = new THREE.Mesh(frontWallGeo, frontWallMat);
    frontWall.position.set(this.origin.x, this.origin.y + height / 2, this.origin.z + frontWallZ);
    this.addMesh(scene, frontWall);

    // Front wall physics
    const frontWallBody = RAPIER.RigidBodyDesc.fixed()
      .setTranslation(this.origin.x, this.origin.y + height / 2, this.origin.z + frontWallZ);
    const frontBody = world.createRigidBody(frontWallBody);
    world.createCollider(RAPIER.ColliderDesc.cuboid(width / 2, height / 2, 0.2), frontBody);
    this.addBody(frontBody);
  }

  /**
   * Create gradient lighting (bright at spawn, dark at portal end)
   */
  private createGradientLighting(
    scene: THREE.Scene,
    hallwayLength: number
  ): void {
    // Subtle ambient at dark end so it's not pitch black (portal provides some glow)
    const darkAmbient = new THREE.PointLight(0x00d4ff, 0.15, 25);
    darkAmbient.position.set(this.origin.x, this.origin.y + 3, this.origin.z - hallwayLength / 2 + 5);
    scene.add(darkAmbient);
    this.objects.push(darkAmbient);
  }
}
