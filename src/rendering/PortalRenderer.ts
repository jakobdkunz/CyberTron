import * as THREE from 'three';
import { Portal } from '../entities/Portal';

// Adaptive resolution thresholds
const RES_HIGH = 1024;    // 2 or fewer portals
const RES_MEDIUM = 512;   // 3-5 portals
const RES_LOW = 256;      // 6+ portals

/**
 * PortalRenderer - Handles rendering portal views to render targets
 * Features frustum culling and adaptive resolution
 */
export class PortalRenderer {
  private renderer: THREE.WebGLRenderer;
  private mainCamera: THREE.PerspectiveCamera;
  private frustum = new THREE.Frustum();
  private projScreenMatrix = new THREE.Matrix4();

  constructor(renderer: THREE.WebGLRenderer, mainCamera: THREE.PerspectiveCamera) {
    this.renderer = renderer;
    this.mainCamera = mainCamera;
  }

  /**
   * Check if a portal is visible in the camera's frustum
   */
  private isPortalVisible(portal: Portal): boolean {
    // Update frustum from camera
    this.mainCamera.updateMatrixWorld();
    this.projScreenMatrix.multiplyMatrices(
      this.mainCamera.projectionMatrix,
      this.mainCamera.matrixWorldInverse
    );
    this.frustum.setFromProjectionMatrix(this.projScreenMatrix);

    // Check if portal center is in frustum (with some padding for portal radius)
    const portalPos = portal.mesh.position;
    const portalRadius = 2.5; // Slightly larger than actual radius for safety
    
    // Create a sphere around the portal for frustum test
    const sphere = new THREE.Sphere(portalPos, portalRadius);
    return this.frustum.intersectsSphere(sphere);
  }

  /**
   * Get appropriate resolution based on number of visible portals
   */
  private getAdaptiveResolution(visibleCount: number): number {
    if (visibleCount <= 2) return RES_HIGH;
    if (visibleCount <= 5) return RES_MEDIUM;
    return RES_LOW;
  }

  /**
   * Render a portal's view into its render target
   * @param portal The portal to render
   * @param scene The scene to render
   * @param resolution Optional resolution override (for adaptive quality)
   * @param allPortals All portals to hide during render (prevents seeing portals through portals)
   */
  renderPortal(portal: Portal, scene: THREE.Scene, resolution?: number, allPortals?: Portal[]): void {
    if (!portal.destination) return;
    
    // Skip rendering for shrunk/distant portals (performance optimization)
    if (!portal.shouldRenderView()) return;

    // Apply resolution if specified
    if (resolution !== undefined) {
      portal.setRenderResolution(resolution);
    }

    const dest = portal.destination;
    const portalCam = portal.camera;

    // Update matrices
    portal.mesh.updateMatrixWorld(true);
    dest.mesh.updateMatrixWorld(true);
    this.mainCamera.updateMatrixWorld(true);

    // Get source portal transform
    const srcPos = portal.mesh.position.clone();
    const srcQuat = new THREE.Quaternion();
    portal.mesh.getWorldQuaternion(srcQuat);
    const srcQuatInv = srcQuat.clone().invert();

    // Get camera transform relative to source portal
    const camPos = this.mainCamera.position.clone();
    const camQuat = this.mainCamera.quaternion.clone();
    const relPos = camPos.clone().sub(srcPos).applyQuaternion(srcQuatInv);
    const relQuat = srcQuatInv.clone().multiply(camQuat);

    // Get destination portal transform
    const dstPos = dest.mesh.position.clone();
    const dstQuat = new THREE.Quaternion();
    dest.mesh.getWorldQuaternion(dstQuat);

    // Mirror through portal (180° rotation)
    relPos.x = -relPos.x;
    relPos.z = -relPos.z;

    const flipQuat = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      Math.PI
    );
    const exitRelQuat = flipQuat.clone().multiply(relQuat);

    // Compute exit camera position/rotation
    const exitPos = relPos.clone().applyQuaternion(dstQuat).add(dstPos);
    const exitQuat = dstQuat.clone().multiply(exitRelQuat);

    portalCam.position.copy(exitPos);
    portalCam.quaternion.copy(exitQuat);

    // Match main camera properties
    portalCam.fov = this.mainCamera.fov;
    portalCam.aspect = this.mainCamera.aspect;
    portalCam.near = this.mainCamera.near;
    portalCam.far = this.mainCamera.far;
    portalCam.updateProjectionMatrix();
    portalCam.updateMatrixWorld(true);

    // Oblique near-plane clipping
    this.applyObliqueClipping(portalCam, dstPos, dstQuat);

    // Hide ALL portal surfaces during render (no recursive portal views)
    const hiddenPortals: Portal[] = allPortals || [portal, dest];
    
    for (const p of hiddenPortals) {
      p.mesh.visible = false;
      p.border.visible = false;
    }

    // Render to portal's render target
    this.renderer.setRenderTarget(portal.renderTarget);
    this.renderer.clear(true, true, true);
    this.renderer.render(scene, portalCam);

    // Restore visibility for all portals
    for (const p of hiddenPortals) {
      p.mesh.visible = true;
      p.border.visible = true;
    }

    // Update texture reference
    portal.material.uniforms.portalTexture.value = portal.renderTarget.texture;
  }

  /**
   * Apply oblique near-plane clipping to prevent seeing behind the portal
   */
  private applyObliqueClipping(
    cam: THREE.PerspectiveCamera,
    portalPos: THREE.Vector3,
    portalQuat: THREE.Quaternion
  ): void {
    const portalNormal = new THREE.Vector3(0, 0, 1).applyQuaternion(portalQuat);
    const clipPlane = new THREE.Plane().setFromNormalAndCoplanarPoint(portalNormal, portalPos);
    const clipPlaneView = clipPlane.clone().applyMatrix4(cam.matrixWorldInverse);

    const clipVec = new THREE.Vector4(
      clipPlaneView.normal.x,
      clipPlaneView.normal.y,
      clipPlaneView.normal.z,
      clipPlaneView.constant
    );

    const proj = cam.projectionMatrix.elements.slice();
    const qx = (Math.sign(clipVec.x) + proj[8]) / proj[0];
    const qy = (Math.sign(clipVec.y) + proj[9]) / proj[5];
    const qz = -1.0;
    const qw = (1.0 + proj[10]) / proj[14];

    const dot = clipVec.x * qx + clipVec.y * qy + clipVec.z * qz + clipVec.w * qw;
    if (Math.abs(dot) > 0.0001) {
      const scale = 2.0 / dot;
      proj[2] = clipVec.x * scale;
      proj[6] = clipVec.y * scale;
      proj[10] = clipVec.z * scale + 1.0;
      proj[14] = clipVec.w * scale;
      cam.projectionMatrix.fromArray(proj);
    }
  }

  /**
   * Render all portals in a list with frustum culling and adaptive resolution
   */
  renderAll(portals: Portal[], scene: THREE.Scene): void {
    // First pass: determine which portals are visible and should render
    const visiblePortals: Portal[] = [];
    
    for (const portal of portals) {
      // Skip if no destination or expansion not ready
      if (!portal.destination || !portal.shouldRenderView()) continue;
      
      // Frustum culling - skip portals not visible to camera
      if (!this.isPortalVisible(portal)) continue;
      
      visiblePortals.push(portal);
    }

    // Determine adaptive resolution based on visible count
    const resolution = this.getAdaptiveResolution(visiblePortals.length);

    // Second pass: render visible portals at appropriate resolution
    // Pass all portals so they can be hidden during render (no portal-through-portal)
    for (const portal of visiblePortals) {
      this.renderPortal(portal, scene, resolution, portals);
    }
  }

  /**
   * Get the number of portals that would be rendered (for stats)
   */
  getVisiblePortalCount(portals: Portal[]): number {
    let count = 0;
    for (const portal of portals) {
      if (!portal.destination || !portal.shouldRenderView()) continue;
      if (!this.isPortalVisible(portal)) continue;
      count++;
    }
    return count;
  }

  /**
   * Get current adaptive resolution that would be used
   */
  getCurrentResolution(visibleCount: number): number {
    return this.getAdaptiveResolution(visibleCount);
  }

  /**
   * Reset render target to screen
   */
  resetRenderTarget(): void {
    this.renderer.setRenderTarget(null);
  }
}
