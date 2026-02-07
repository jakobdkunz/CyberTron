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
  constructor() {
    super(1); // Level ID 1 (Hub/Spawn Hallway)
  }

  protected build(scene: THREE.Scene, world: RAPIER.World): void {
    // Hallway dimensions
    const hallwayWidth = 12;
    const hallwayLength = 120;
    const hallwayHeight = 8;
    
    // Color palette - gradient from bright to dark
    const brightFloor = new THREE.Color(0xc8c8c0);
    const darkFloor = new THREE.Color(0x1a1a18);
    const brightWall = new THREE.Color(0xf0f0e8);
    const darkWall = new THREE.Color(0x0a0a08);
    const brightCeiling = new THREE.Color(0xf8f8f0);
    const darkCeiling = new THREE.Color(0x080808);
    const trimColor = 0x505048;

    // === FLOOR with gradient ===
    this.createGradientFloor(scene, world, hallwayWidth, hallwayLength, brightFloor, darkFloor);

    // === CEILING with gradient and lights ===
    this.createGradientCeiling(scene, hallwayWidth, hallwayLength, hallwayHeight, brightCeiling, darkCeiling);

    // === WALLS with gradient ===
    this.createGradientWalls(scene, world, hallwayWidth, hallwayLength, hallwayHeight, brightWall, darkWall, trimColor);

    // === END WALLS ===
    this.createEndWalls(scene, world, hallwayWidth, hallwayLength, hallwayHeight, brightWall, darkWall, trimColor);

    // === LEVEL 2 PORTAL (at the far end, in front of player) ===
    const frontZ = -hallwayLength / 2 + 3;
    const mainPortalRadius = 3.5;

    // Level 2 portal (cyan - Tron Grid Arena) - large and prominent, slow dramatic expansion
    this.addPortal(
      scene, world,
      new THREE.Vector3(0, mainPortalRadius, frontZ),
      new THREE.Euler(0, 0, 0),
      0x00d4ff,
      { destinationLevelId: 2, radius: mainPortalRadius, expansionSpeed: 2 }
    );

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

    // === GRADIENT LIGHTING ===
    this.createGradientLighting(scene, hallwayLength, hallwayHeight);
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
    // Main floor surface with vertex-color gradient
    // Local Y → world -Z after rotation, so invert the gradient
    const segs = Level1.GRAD_SEGS;
    const floorGeo = new THREE.PlaneGeometry(width, length, 1, segs);
    this.applyVertexGradient(floorGeo, 1, length, brightColor, darkColor, true);
    const floorMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.copy(this.origin);
    this.addMesh(scene, floor);

    // Tile grid lines (visible in bright area, fade to invisible in dark)
    const tileSize = 2;

    // Z-direction lines (one per Z position, full width)
    for (let z = -length / 2; z <= length / 2; z += tileSize) {
      const t = (z + length / 2) / length;
      const opacity = Math.max(0.05, t * 0.4);
      
      const lineMat = new THREE.MeshBasicMaterial({ 
        color: 0x606058, 
        transparent: true, 
        opacity: opacity 
      });
      
      const lineGeo = new THREE.PlaneGeometry(width, 0.05);
      const line = new THREE.Mesh(lineGeo, lineMat);
      line.rotation.x = -Math.PI / 2;
      line.position.set(this.origin.x, this.origin.y + 0.002, this.origin.z + z);
      scene.add(line);
      this.objects.push(line);
    }
    
    // X-direction lines (segmented for gradient opacity without custom shaders)
    const xSegments = 6;
    const segLength = length / xSegments;
    for (let x = -width / 2; x <= width / 2; x += tileSize) {
      for (let s = 0; s < xSegments; s++) {
        const segZ = -length / 2 + segLength * (s + 0.5);
        const t = (segZ + length / 2) / length;
        const opacity = Math.max(0.05, t * 0.4);

        const lineMat = new THREE.MeshBasicMaterial({
          color: 0x606058,
          transparent: true,
          opacity,
        });
        const lineGeo = new THREE.PlaneGeometry(0.05, segLength);
        const line = new THREE.Mesh(lineGeo, lineMat);
        line.rotation.x = -Math.PI / 2;
        line.position.set(this.origin.x + x, this.origin.y + 0.002, this.origin.z + segZ);
        scene.add(line);
        this.objects.push(line);
      }
    }

    // Physics floor
    const bodyDesc = RAPIER.RigidBodyDesc.fixed()
      .setTranslation(this.origin.x, this.origin.y - 0.1, this.origin.z);
    const body = world.createRigidBody(bodyDesc);
    world.createCollider(RAPIER.ColliderDesc.cuboid(width / 2, 0.1, length / 2), body);
    this.addBody(body);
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

    // Light panels - brighter at spawn, dimmer/off toward portal
    for (let z = -20; z <= 25; z += 10) {
      // Calculate brightness based on position
      const t = (z + length / 2) / length;
      const brightness = Math.max(0, t);
      
      if (brightness > 0.1) {
        // Light panel (only visible in brighter areas)
        const panelBrightness = Math.floor(brightness * 255);
        const panelColor = new THREE.Color(`rgb(${panelBrightness}, ${panelBrightness}, ${Math.floor(panelBrightness * 0.95)})`);
        const lightPanelMat = new THREE.MeshBasicMaterial({ color: panelColor });
        
        const panelGeo = new THREE.PlaneGeometry(1.5, 3);
        const panel = new THREE.Mesh(panelGeo, lightPanelMat);
        panel.rotation.x = Math.PI / 2;
        panel.position.set(this.origin.x, this.origin.y + height - 0.01, this.origin.z + z);
        scene.add(panel);
        this.objects.push(panel);

        // Dark frame around light panel
        const frameColor = 0x404038;
        const frameMat = new THREE.MeshStandardMaterial({ color: frameColor });
        
        const hFrameGeo = new THREE.BoxGeometry(1.7, 0.05, 0.1);
        const topFrame = new THREE.Mesh(hFrameGeo, frameMat);
        topFrame.position.set(this.origin.x, this.origin.y + height - 0.02, this.origin.z + z + 1.55);
        scene.add(topFrame);
        this.objects.push(topFrame);
        
        const bottomFrame = new THREE.Mesh(hFrameGeo, frameMat);
        bottomFrame.position.set(this.origin.x, this.origin.y + height - 0.02, this.origin.z + z - 1.55);
        scene.add(bottomFrame);
        this.objects.push(bottomFrame);

        const vFrameGeo = new THREE.BoxGeometry(0.1, 0.05, 3.2);
        const leftFrame = new THREE.Mesh(vFrameGeo, frameMat);
        leftFrame.position.set(this.origin.x - 0.8, this.origin.y + height - 0.02, this.origin.z + z);
        scene.add(leftFrame);
        this.objects.push(leftFrame);
        
        const rightFrame = new THREE.Mesh(vFrameGeo, frameMat);
        rightFrame.position.set(this.origin.x + 0.8, this.origin.y + height - 0.02, this.origin.z + z);
        scene.add(rightFrame);
        this.objects.push(rightFrame);
      }
    }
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
    hallwayLength: number,
    hallwayHeight: number
  ): void {
    // Point lights that decrease in intensity toward the dark end
    for (let z = -15; z <= 25; z += 10) {
      const t = (z + hallwayLength / 2) / hallwayLength;
      const intensity = Math.max(0, t * 0.8);
      
      if (intensity > 0.05) {
        const light = new THREE.PointLight(0xfff8f0, intensity, 20);
        light.position.set(this.origin.x, this.origin.y + hallwayHeight - 0.5, this.origin.z + z);
        scene.add(light);
        this.objects.push(light);
      }
    }

    // Subtle ambient at dark end so it's not pitch black (portal provides some glow)
    const darkAmbient = new THREE.PointLight(0x00d4ff, 0.15, 25);
    darkAmbient.position.set(this.origin.x, this.origin.y + 3, this.origin.z - hallwayLength / 2 + 5);
    scene.add(darkAmbient);
    this.objects.push(darkAmbient);
  }
}
