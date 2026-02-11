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
  private grappleGun: THREE.Group | null = null;
  private grappleGunSpinPivot: THREE.Group | null = null;
  private grappleGunVolumeShells: THREE.Mesh[] = [];
  private grappleGunPulseRings: THREE.Mesh[] = [];
  private portalPracticeBlocks: THREE.Object3D[] = [];
  private portalPracticeBodies: RAPIER.RigidBody[] = [];
  private portalPracticeBaseY: number[] = [];
  private portalPracticeRevealDelays: number[] = [];
  private portalPracticeRevealActive = false;
  private portalPracticeRevealTime = 0;
  private portalPracticeHiddenY: number[] = [];
  private grappleGunCollected = false;
  private grappleGunAnimTime = 0;
  
  // Tutorial trigger - Z position (in local coords) where double jump tutorial shows
  private readonly DOUBLE_JUMP_TUTORIAL_Z = 0; // Halfway point
  private readonly EXIT_PORTAL_JUMP_HEIGHT = 3; // How high the portal jumps (requires double jump)
  private readonly GRAPPLE_GUN_PICKUP_RADIUS = 1.8;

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
    this.disposeGrappleGun(scene);
    this.portalPracticeBlocks = [];
    this.portalPracticeBodies = [];
    this.portalPracticeBaseY = [];
    this.portalPracticeRevealDelays = [];
    this.portalPracticeHiddenY = [];
    this.portalPracticeRevealActive = false;
    this.portalPracticeRevealTime = 0;
    this.grappleGunCollected = false;
    this.grappleGunAnimTime = 0;
    super.unload(scene, world);
  }

  /**
   * Keep hidden practice blocks hidden during level culling/visibility toggles.
   */
  setObjectsVisible(visible: boolean): void {
    if (!this.beginObjectsVisibilityUpdate(visible)) return;
    for (const obj of this.objects) {
      if (this.portalPracticeBlocks.includes(obj)) {
        obj.visible = visible && (this.grappleGunCollected || this.portalPracticeRevealActive);
      } else {
        obj.visible = visible;
      }
    }
  }

  /**
   * Update line material resolution (call on window resize)
   */
  onResize(width: number, height: number): void {
    super.onResize(width, height); // Handle signposts
    for (const mat of this.lineMaterials) {
      mat.resolution.set(width, height);
    }
  }

  /**
   * Set minPixelWidthScale for all PerspectiveLineMaterials
   * Used during portal rendering to scale line thickness appropriately
   */
  setMinPixelWidthScale(scale: number): void {
    super.setMinPixelWidthScale(scale); // Handle signposts
    for (const mat of this.lineMaterials) {
      // Check if this is a PerspectiveLineMaterial with the scale uniform
      if ('minPixelWidthScale' in mat) {
        (mat as { minPixelWidthScale: number }).minPixelWidthScale = scale;
      }
    }
  }

  /**
   * Get count of LineMaterials (for debugging)
   */
  getLineMaterialCount(): number {
    return this.lineMaterials.length;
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

  /**
   * Persist grapple unlock state to this level's pickup object.
   * If already unlocked, the pickup stays hidden.
   */
  setGrappleGunCollected(collected: boolean): void {
    const wasCollected = this.grappleGunCollected;
    this.grappleGunCollected = collected;
    if (this.grappleGun) {
      this.grappleGun.visible = !collected;
    }
    if (!collected) {
      this.portalPracticeRevealActive = false;
      this.portalPracticeRevealTime = 0;
      this.setPortalPracticeBlocksVisible(false);
      this.resetPortalPracticeTransforms();
      return;
    }

    if (!wasCollected && collected) {
      this.startPortalPracticeReveal();
      return;
    }

    // Preserve in-progress reveal animation; don't snap to final transform each frame.
    if (this.portalPracticeRevealActive) return;

    this.setPortalPracticeBlocksVisible(true);
    this.resetPortalPracticeTransforms();
  }

  /**
   * Update collectible animation and check touch pickup.
   * Returns true only on the frame the player collects it.
   */
  updateGrappleGun(playerPos: THREE.Vector3, dt: number): boolean {
    if (!this.grappleGun || this.grappleGunCollected) return false;

    this.grappleGunAnimTime += dt;
    if (this.grappleGunSpinPivot) {
      const spinPivot = this.grappleGunSpinPivot;
      const baseGunY = spinPivot.userData.baseY as number;
      spinPivot.rotation.y += dt * 0.85;
      spinPivot.position.y = baseGunY + Math.sin(this.grappleGunAnimTime * 2.0) * 0.08;
    }

    for (let i = 0; i < this.grappleGunVolumeShells.length; i++) {
      const shell = this.grappleGunVolumeShells[i];
      const phase = this.grappleGunAnimTime * (1.0 + i * 0.18) + i * 0.7;
      const pulse = 0.95 + Math.sin(phase) * 0.2;
      shell.scale.set(pulse, pulse, pulse);
      shell.rotation.y += dt * (0.2 + i * 0.08);
      const shellMat = shell.material as THREE.MeshBasicMaterial;
      shellMat.opacity = 0.12 + Math.sin(phase + 0.8) * 0.05;
    }

    for (let i = 0; i < this.grappleGunPulseRings.length; i++) {
      const ring = this.grappleGunPulseRings[i];
      const phase = (this.grappleGunAnimTime * 0.7 + i * 0.5) % 1;
      const scale = 0.9 + phase * 2.0;
      ring.scale.set(scale, scale, scale);
      const ringMat = ring.material as THREE.MeshBasicMaterial;
      ringMat.opacity = (1 - phase) * 0.3;
      ring.position.y = 0.35 + phase * 2.2;
    }

    const pickupCenter = new THREE.Vector3();
    if (this.grappleGunSpinPivot) {
      this.grappleGunSpinPivot.getWorldPosition(pickupCenter);
    } else {
      this.grappleGun.getWorldPosition(pickupCenter);
    }

    if (playerPos.distanceTo(pickupCenter) <= this.GRAPPLE_GUN_PICKUP_RADIUS) {
      this.grappleGunCollected = true;
      this.grappleGun.visible = false;
      this.startPortalPracticeReveal();
      return true;
    }

    return false;
  }

  /**
   * Play the staged reveal animation for portal practice blocks.
   */
  updatePortalPracticeReveal(dt: number): void {
    if (!this.portalPracticeRevealActive) return;

    this.portalPracticeRevealTime += dt;
    const revealDuration = 0.9;
    let finishedCount = 0;

    for (let i = 0; i < this.portalPracticeBlocks.length; i++) {
      const block = this.portalPracticeBlocks[i];
      const delay = this.portalPracticeRevealDelays[i] ?? 0;
      const tRaw = (this.portalPracticeRevealTime - delay) / revealDuration;
      const t = Math.max(0, Math.min(1, tRaw));

      if (tRaw <= 0) continue;

      // Ease-out-back for a playful pop-in overshoot.
      const c1 = 1.70158;
      const c3 = c1 + 1;
      const pop = 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
      const scale = Math.max(0.001, pop);
      block.scale.setScalar(scale);

      const baseY = this.portalPracticeBaseY[i] ?? block.position.y;
      const hiddenY = this.portalPracticeHiddenY[i] ?? (baseY - 2.2);
      const rise = hiddenY + (baseY - hiddenY) * t;
      const bounce = Math.sin(t * Math.PI) * 0.7 * (1 - t * 0.25);
      block.position.y = rise + bounce;
      block.rotation.y += dt * (0.7 + i * 0.09);

      const body = this.portalPracticeBodies[i];
      if (body && !body.isEnabled() && t >= 0.72) {
        body.setEnabled(true);
      }

      if (t >= 1) finishedCount++;
    }

    if (finishedCount >= this.portalPracticeBlocks.length) {
      this.portalPracticeRevealActive = false;
      this.setPortalPracticeBlocksVisible(true);
      this.resetPortalPracticeTransforms();
    }
  }

  protected build(scene: THREE.Scene, world: RAPIER.World): void {
    // Room dimensions
    const roomWidth = 80;
    const roomDepth = 220;
    const roomHeight = 25;

    // Colors from the Tron image
    const cyanGlow = 0x00d4ff;
    const yellowOrange = 0xffaa00;
    const darkTeal = 0x020608;
    const deepNavy = 0x010406;

    this.enqueueBuildStep(() => {
      // === FLOOR ===
      this.createTronFloor(scene, world, roomWidth, roomDepth, cyanGlow, deepNavy);
    });

    this.enqueueBuildStep(() => {
      // === CEILING with grid ===
      this.createGridCeiling(scene, world, roomWidth, roomDepth, roomHeight, cyanGlow, darkTeal);
    });

    this.enqueueBuildStep(() => {
      // === ANGULAR WALLS ===
      this.createAngularWalls(scene, world, roomWidth, roomDepth, roomHeight, yellowOrange, darkTeal);
    });

    this.enqueueBuildStep(() => {
      // === BACK WALL (far end of corridor) ===
      this.createBackWall(scene, world, roomWidth, roomDepth, roomHeight, yellowOrange, darkTeal);
    });

    this.enqueueBuildStep(() => {
      // === ENTRY PORTAL from Hub (Level 1) ===
      const entryZ = roomDepth / 2 - 5;

      // Large portal radius to match Level 1's portal
      const mainPortalRadius = 3.5;

      // Entry portal (cyan) - links back to Hub - large and prominent
      this.addPortal(
        scene, world,
        new THREE.Vector3(0, mainPortalRadius + 1.1, entryZ),
        new THREE.Euler(0, Math.PI, 0), // Facing into level (-Z)
        cyanGlow,
        { destinationLevelId: 1, radius: mainPortalRadius }
      );
    });

    this.enqueueBuildStep(() => {
      // === EXIT PORTAL to Level 3 (Grapple Tutorial) ===
      // Positioned at the far end of the arena
      const exitZ = -roomDepth / 2 + 15;
      const exitPortalRadius = 3.75; // 50% larger than standard
      this.exitPortal = this.addPortal(
        scene, world,
        new THREE.Vector3(0, exitPortalRadius - 1, exitZ),
        new THREE.Euler(0, 0, 0), // Facing player (+Z)
        0x00ff88, // Green for progression
        {
          destinationLevelId: 3,
          radius: exitPortalRadius,
          expansionDistance: 90, // Triple the default (30 * 3) - visible from far away
        }
      );
    });

    this.enqueueBuildStep(() => {
      // === CENTER STRUCTURE (the dark shape in the distance) ===
      // Created after exit portal so we can link its edge lines
      if (this.exitPortal) {
        this.createCenterStructure(scene, world, roomDepth, darkTeal, cyanGlow, this.exitPortal);
      }
    });

    this.enqueueBuildStep(() => {
      // === GRAPPLE GUN PICKUP ===
      this.createGrappleGunPickup(scene);
    });

    this.enqueueBuildStep(() => {
      // === FLOATING PORTAL PRACTICE BLOCKS (after grapple pickup) ===
      this.createPortalPracticeBlocks(scene, world);
    });
  }

  private createGrappleGunPickup(scene: THREE.Scene): void {
    if (this.grappleGun) return;

    const pickup = new THREE.Group();
    pickup.userData.noGrapple = true;

    const pedestalBaseMat = new THREE.MeshBasicMaterial({ color: 0x111822 });
    const pedestalTrimMat = new THREE.MeshBasicMaterial({ color: 0x273849 });
    const gunDarkMat = new THREE.MeshBasicMaterial({ color: 0x1a2029 });
    const gunBodyMat = new THREE.MeshBasicMaterial({ color: 0x303947 });
    const gunFillMat = new THREE.MeshBasicMaterial({ color: 0x425266 });
    const gunSteelMat = new THREE.MeshBasicMaterial({ color: 0x657588 });
    const pulseMat = new THREE.MeshBasicMaterial({
      color: 0xffaa33,
      transparent: true,
      opacity: 0.25,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    // Short pedestal
    const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(1.04, 1.16, 0.38, 18), pedestalBaseMat);
    pedestal.position.y = 0.19;
    pickup.add(pedestal);

    const pedestalTop = new THREE.Mesh(new THREE.CylinderGeometry(0.88, 0.94, 0.08, 18), pedestalTrimMat);
    pedestalTop.position.y = 0.42;
    pickup.add(pedestalTop);

    const pedestalBand = new THREE.Mesh(new THREE.TorusGeometry(0.96, 0.016, 8, 28), pulseMat.clone());
    pedestalBand.position.y = 0.38;
    pedestalBand.rotation.x = Math.PI / 2;
    pickup.add(pedestalBand);

    this.grappleGunPulseRings = [];
    for (let i = 0; i < 2; i++) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.84, 1.04, 28), pulseMat.clone());
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.45 + i * 0.8;
      pickup.add(ring);
      this.grappleGunPulseRings.push(ring);
    }

    // Localized volumetric aura around the gun
    this.grappleGunVolumeShells = [];
    for (let i = 0; i < 3; i++) {
      const shellMat = new THREE.MeshBasicMaterial({
        color: i === 0 ? 0xffcc66 : i === 1 ? 0xffaa33 : 0xff7a1a,
        transparent: true,
        opacity: 0.13 - i * 0.02,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const shell = new THREE.Mesh(new THREE.IcosahedronGeometry(0.72 + i * 0.24, 1), shellMat);
      shell.position.set(0.02, 2.4, 0);
      shell.scale.set(1 + i * 0.08, 1 + i * 0.05, 1 + i * 0.14);
      pickup.add(shell);
      this.grappleGunVolumeShells.push(shell);
    }

    // Gun spin pivot (tilted presentation)
    const gunSpinPivot = new THREE.Group();
    gunSpinPivot.position.y = 2.4;
    gunSpinPivot.rotation.x = -0.2;
    gunSpinPivot.rotation.z = 0.28;
    gunSpinPivot.userData.baseY = gunSpinPivot.position.y;
    pickup.add(gunSpinPivot);
    this.grappleGunSpinPivot = gunSpinPivot;

    // Gun body (more serious silhouette)
    const receiver = new THREE.Mesh(new THREE.BoxGeometry(1.04, 0.22, 0.25), gunBodyMat);
    receiver.position.set(0.0, 0.03, 0);
    gunSpinPivot.add(receiver);

    const topRail = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.06, 0.18), gunFillMat);
    topRail.position.set(0.02, 0.18, 0);
    gunSpinPivot.add(topRail);

    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.053, 0.058, 0.92, 14), gunDarkMat);
    barrel.rotation.z = Math.PI / 2;
    barrel.position.set(0.87, 0.01, 0);
    gunSpinPivot.add(barrel);

    const muzzle = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.068, 0.1, 12), gunSteelMat);
    muzzle.rotation.z = Math.PI / 2;
    muzzle.position.set(1.36, 0.01, 0);
    gunSpinPivot.add(muzzle);

    const frontShroud = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.2, 0.24), gunBodyMat);
    frontShroud.position.set(0.65, 0.0, 0);
    gunSpinPivot.add(frontShroud);

    const rearBlock = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.23), gunDarkMat);
    rearBlock.position.set(-0.52, 0.02, 0);
    gunSpinPivot.add(rearBlock);

    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.48, 0.18), gunDarkMat);
    grip.position.set(-0.18, -0.28, 0);
    grip.rotation.z = 0.36;
    gunSpinPivot.add(grip);

    const triggerGuard = new THREE.Mesh(new THREE.TorusGeometry(0.085, 0.013, 8, 18), gunSteelMat);
    triggerGuard.position.set(0.0, -0.14, 0);
    triggerGuard.rotation.y = Math.PI / 2;
    gunSpinPivot.add(triggerGuard);

    const hookProngTop = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.04, 0.03), gunSteelMat);
    hookProngTop.position.set(1.23, 0.1, 0);
    gunSpinPivot.add(hookProngTop);

    const hookProngBottom = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.04, 0.03), gunSteelMat);
    hookProngBottom.position.set(1.23, -0.08, 0);
    gunSpinPivot.add(hookProngBottom);

    const sidePanelLeft = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.1, 0.02), gunFillMat);
    sidePanelLeft.position.set(0.1, 0.01, 0.135);
    gunSpinPivot.add(sidePanelLeft);

    const sidePanelRight = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.1, 0.02), gunFillMat);
    sidePanelRight.position.set(0.1, 0.01, -0.135);
    gunSpinPivot.add(sidePanelRight);

    // Entry portal is at local Z ~= +105. Move pickup to about half the prior distance from entrance.
    const localPosition = new THREE.Vector3(0, 0, 48);
    const worldPosition = localPosition.clone().add(this.origin);
    pickup.position.copy(worldPosition);
    pickup.visible = !this.grappleGunCollected;
    // Ensure gun, pedestal, and pickup effects can never be grapple targets.
    pickup.traverse(obj => {
      obj.userData.noGrapple = true;
    });

    scene.add(pickup);
    this.grappleGun = pickup;
  }

  private disposeGrappleGun(scene: THREE.Scene): void {
    if (!this.grappleGun) return;

    this.grappleGun.traverse(obj => {
      if (!(obj instanceof THREE.Mesh)) return;
      obj.geometry.dispose();
      if (Array.isArray(obj.material)) {
        for (const mat of obj.material) mat.dispose();
      } else {
        obj.material.dispose();
      }
    });

    scene.remove(this.grappleGun);
    this.grappleGun = null;
    this.grappleGunSpinPivot = null;
    this.grappleGunVolumeShells = [];
    this.grappleGunPulseRings = [];
  }

  /**
   * Floating practice targets beyond the grapple pickup so players can test portal placement.
   */
  private createPortalPracticeBlocks(scene: THREE.Scene, world: RAPIER.World): void {
    const magentaEdge = 0xff44aa;
    const magentaBase = 0x080204;
    const greenEdge = 0x00ff88;
    const greenBase = 0x020803;
    const blocks = [
      { position: new THREE.Vector3(-16, 3.2, 20), size: 2.2, green: false },
      { position: new THREE.Vector3(17, 10.8, 8), size: 1.7, green: true },
      { position: new THREE.Vector3(-19, 6.0, -6), size: 2.4, green: true },
      { position: new THREE.Vector3(14, 13.2, -20), size: 1.8, green: false },
      { position: new THREE.Vector3(-12, 8.4, -36), size: 2.1, green: false },
      { position: new THREE.Vector3(20, 4.6, -52), size: 2.0, green: true },
      { position: new THREE.Vector3(-18, 12.6, -70), size: 1.6, green: false },
      { position: new THREE.Vector3(12, 7.1, -86), size: 2.3, green: true },
    ];

    this.portalPracticeBlocks = [];
    this.portalPracticeBodies = [];
    this.portalPracticeBaseY = [];
    this.portalPracticeRevealDelays = [];
    this.portalPracticeHiddenY = [];
    for (let i = 0; i < blocks.length; i++) {
      const block = blocks[i];
      const edgeColor = block.green ? greenEdge : magentaEdge;
      const baseColor = block.green ? greenBase : magentaBase;
      const tronBlock = createTronBlock(
        block.position.clone().add(this.origin),
        new THREE.Vector3(block.size, block.size, block.size),
        {
          edgeColor,
          baseColor,
          bevelSize: 0.5,
          world,
        }
      );
      tronBlock.mesh.visible = this.grappleGunCollected;
      tronBlock.mesh.scale.setScalar(this.grappleGunCollected ? 1 : 0.001);
      scene.add(tronBlock.mesh);
      this.objects.push(tronBlock.mesh);
      this.portalPracticeBlocks.push(tronBlock.mesh);
      this.portalPracticeBaseY.push(tronBlock.mesh.position.y);
      this.portalPracticeHiddenY.push(tronBlock.mesh.position.y - 2.2);
      this.portalPracticeRevealDelays.push(i * 0.18);
      if (tronBlock.body) {
        this.bodies.push(tronBlock.body);
        this.portalPracticeBodies.push(tronBlock.body);
        tronBlock.body.setEnabled(this.grappleGunCollected);
      }
      if (tronBlock.lineMaterials) this.lineMaterials.push(...tronBlock.lineMaterials);
    }
  }

  private setPortalPracticeBlocksVisible(visible: boolean): void {
    for (const block of this.portalPracticeBlocks) {
      block.visible = visible;
    }
    for (const body of this.portalPracticeBodies) {
      body.setEnabled(visible);
    }
  }

  private startPortalPracticeReveal(): void {
    this.portalPracticeRevealActive = true;
    this.portalPracticeRevealTime = 0;
    this.setPortalPracticeBlocksVisible(true);
    for (let i = 0; i < this.portalPracticeBlocks.length; i++) {
      const block = this.portalPracticeBlocks[i];
      block.scale.setScalar(0.001);
      block.position.y = this.portalPracticeHiddenY[i] ?? (this.portalPracticeBaseY[i] ?? block.position.y);
      block.rotation.y = 0;
      const body = this.portalPracticeBodies[i];
      if (body) body.setEnabled(false);
    }
  }

  private resetPortalPracticeTransforms(): void {
    for (let i = 0; i < this.portalPracticeBlocks.length; i++) {
      const block = this.portalPracticeBlocks[i];
      block.scale.setScalar(1);
      block.position.y = this.portalPracticeBaseY[i] ?? block.position.y;
    }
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
    const floorMat = new THREE.MeshBasicMaterial({ color: baseColor });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.copy(this.origin);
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
    world: RAPIER.World,
    width: number,
    depth: number,
    height: number,
    lineColor: number,
    baseColor: number
  ): void {
    // Ceiling plane
    const ceilingGeo = new THREE.PlaneGeometry(width, depth);
    const ceilingMat = new THREE.MeshBasicMaterial({
      color: baseColor,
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

    const ceilingBodyDesc = RAPIER.RigidBodyDesc.fixed()
      .setTranslation(this.origin.x, this.origin.y + height + 0.05, this.origin.z);
    const ceilingBody = world.createRigidBody(ceilingBodyDesc);
    world.createCollider(RAPIER.ColliderDesc.cuboid(width / 2, 0.05, depth / 2), ceilingBody);
    this.addBody(ceilingBody);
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
    const tintedBlockColor = 0x030605; // Near-black with warm teal tint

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
    const wallMat = new THREE.MeshBasicMaterial({ color: baseColor });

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
    const backMat = new THREE.MeshBasicMaterial({ color: baseColor });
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
    // The +Z face is closest to the portal, so those edges should be excluded
    const centerBlock = createTronBlock(
      new THREE.Vector3(0, 4, -roomDepth / 2 + 9).add(this.origin),
      new THREE.Vector3(16, 8, 6),
      {
        edgeColor: accentColor,
        baseColor: baseColor,
        bevelSize: 0.4,
        world,
        // +Z face is closest to the exit portal, hide those edges during portal render
        portalBackFaceNormal: new THREE.Vector3(0, 0, 1),
      }
    );
    scene.add(centerBlock.mesh);
    this.objects.push(centerBlock.mesh);
    if (centerBlock.body) this.bodies.push(centerBlock.body);
    if (centerBlock.lineMaterials) this.lineMaterials.push(...centerBlock.lineMaterials);

    // Link the center block's edge lines to the exit portal
    // Only the +Z face edges (closest to portal) will be hidden when viewing through the portal
    if (centerBlock.edgeLines) {
      exitPortal.addExcludedFromView(centerBlock.edgeLines);
    }
  }

}
