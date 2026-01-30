import * as THREE from 'three';
import { Portal } from '../entities/Portal';

/**
 * PortalRenderer - Handles rendering portal views to render targets
 */
export class PortalRenderer {
  private renderer: THREE.WebGLRenderer;
  private mainCamera: THREE.PerspectiveCamera;

  constructor(renderer: THREE.WebGLRenderer, mainCamera: THREE.PerspectiveCamera) {
    this.renderer = renderer;
    this.mainCamera = mainCamera;
  }

  /**
   * Render a portal's view into its render target
   */
  renderPortal(portal: Portal, scene: THREE.Scene): void {
    if (!portal.destination) return;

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

    // Hide both portals and their spark systems during render
    portal.mesh.visible = false;
    portal.border.visible = false;
    dest.mesh.visible = false;
    dest.border.visible = false;
    const srcSparks = portal.getSparkSystem();
    const dstSparks = dest.getSparkSystem();
    if (srcSparks) srcSparks.visible = false;
    if (dstSparks) dstSparks.visible = false;

    // Render to portal's render target
    this.renderer.setRenderTarget(portal.renderTarget);
    this.renderer.clear(true, true, true);
    this.renderer.render(scene, portalCam);

    // Restore visibility
    portal.mesh.visible = true;
    portal.border.visible = true;
    dest.mesh.visible = true;
    dest.border.visible = true;
    if (srcSparks) srcSparks.visible = true;
    if (dstSparks) dstSparks.visible = true;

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
   * Render all portals in a list
   */
  renderAll(portals: Portal[], scene: THREE.Scene): void {
    for (const portal of portals) {
      this.renderPortal(portal, scene);
    }
  }

  /**
   * Reset render target to screen
   */
  resetRenderTarget(): void {
    this.renderer.setRenderTarget(null);
  }
}
