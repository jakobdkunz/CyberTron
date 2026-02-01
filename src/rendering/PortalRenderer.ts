import * as THREE from 'three';
import { Portal } from '../entities/Portal';

// Adaptive resolution thresholds (defaults)
const RES_HIGH = 2048;    // 2 or fewer portals
const RES_MEDIUM = 1024;  // 3-5 portals
const RES_LOW = 256;      // 6+ portals

// Callback type for updating line material resolutions
type ResolutionUpdateCallback = (width: number, height: number) => void;

/**
 * PortalRenderer - Handles rendering portal views to render targets
 * Features frustum culling and adaptive resolution
 */
export class PortalRenderer {
  private renderer: THREE.WebGLRenderer;
  private mainCamera: THREE.PerspectiveCamera;
  private frustum = new THREE.Frustum();
  private projScreenMatrix = new THREE.Matrix4();
  
  // Callback to update LineMaterial resolutions for portal renders
  private onResolutionChange: ResolutionUpdateCallback | null = null;
  private screenResolution = { width: window.innerWidth, height: window.innerHeight };
  
  // Max resolution cap (for quality settings)
  private maxResolution = RES_HIGH;
  
  // Reusable clip plane for portal rendering
  private portalClipPlane = new THREE.Plane();

  constructor(renderer: THREE.WebGLRenderer, mainCamera: THREE.PerspectiveCamera) {
    this.renderer = renderer;
    this.mainCamera = mainCamera;
    
    // Enable clipping planes for portal rendering
    this.renderer.localClippingEnabled = true;
  }

  /**
   * Set maximum portal render resolution (quality cap)
   */
  setMaxResolution(maxRes: number): void {
    this.maxResolution = maxRes;
  }

  /**
   * Set callback for updating line material resolutions during portal renders
   * This ensures PerspectiveLineMaterial calculates correct widths for render targets
   */
  setResolutionUpdateCallback(callback: ResolutionUpdateCallback): void {
    this.onResolutionChange = callback;
  }

  /**
   * Update the stored screen resolution (call on window resize)
   */
  setScreenResolution(width: number, height: number): void {
    this.screenResolution.width = width;
    this.screenResolution.height = height;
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

    // Check if portal center is in frustum (with padding for portal radius + particle extent)
    // Particles emanate outward from the ring for ~1.6s at ~1.5 units/sec = max ~2.4 units
    // Use portal's actual radius + 4 units margin to match particle bounding sphere
    const portalPos = portal.mesh.position;
    const portalRadius = portal.radius + 4;
    
    // Create a sphere around the portal for frustum test
    const sphere = new THREE.Sphere(portalPos, portalRadius);
    return this.frustum.intersectsSphere(sphere);
  }

  /**
   * Get appropriate resolution based on number of visible portals
   * Respects the max resolution cap from quality settings
   */
  private getAdaptiveResolution(visibleCount: number): number {
    let res: number;
    if (visibleCount <= 2) res = RES_HIGH;
    else if (visibleCount <= 5) res = RES_MEDIUM;
    else res = RES_LOW;
    
    // Apply max resolution cap
    return Math.min(res, this.maxResolution);
  }

  /**
   * Render a portal's view into its render target
   * @param portal The portal to render
   * @param scene The scene to render
   * @param resolution Optional resolution override (for adaptive quality)
   * @param allPortals All portals for visibility management
   * @param depth Render depth: 0 = full detail with particles, 1 = rings only
   */
  renderPortal(portal: Portal, scene: THREE.Scene, resolution?: number, allPortals?: Portal[], depth = 0): void {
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

    // Calculate distance from main camera to source portal plane
    const srcNormal = new THREE.Vector3(0, 0, 1).applyQuaternion(srcQuat);
    const camToSrcPortal = srcPos.clone().sub(this.mainCamera.position);
    const distToSrcPortal = Math.abs(camToSrcPortal.dot(srcNormal));
    
    // Get destination portal normal (pointing toward camera)
    const dstNormal = new THREE.Vector3(0, 0, 1).applyQuaternion(dstQuat);
    
    // Use oblique clipping when far enough (good depth precision at distance)
    // Use fragment-level clipping when close (avoids depth precision issues)
    const useObliqueClipping = distToSrcPortal > 3.0;
    
    if (useObliqueClipping) {
      this.applyObliqueClipping(portalCam, dstPos, dstQuat);
    } else {
      // Set up a clipping plane at the destination portal surface
      // The portal normal points "outward" (the direction you exit/look)
      // We want to clip objects behind the portal, which is the negative side
      this.portalClipPlane.setFromNormalAndCoplanarPoint(dstNormal, dstPos);
      this.renderer.clippingPlanes = [this.portalClipPlane];
    }

    const allPortalsList: Portal[] = allPortals || [portal, dest];
    
    // Set up portal visibility for this render
    for (const p of allPortalsList) {
      if (p === portal) {
        // Source portal: hidden, but sparks visible for self-viewing
        p.mesh.visible = false;
        p.border.visible = false;
        const sparks = p.getSparkSystem();
        if (sparks) sparks.visible = true;
      } else if (p === dest) {
        // Destination portal: completely hidden (camera is at this position)
        p.mesh.visible = false;
        p.border.visible = false;
        const sparks = p.getSparkSystem();
        if (sparks) sparks.visible = false;
      } else {
        // Other portals: show particles only (no mesh, no ring)
        // NOTE: Nested portal textures disabled due to screen-space UV glitches
        // To re-enable rings: set p.border.visible = true
        // To re-enable textures: set p.mesh.visible = (depth === 0)
        p.mesh.visible = false;
        p.border.visible = false;
        const sparks = p.getSparkSystem();
        if (sparks) sparks.visible = (depth === 0);
      }
    }

    // Render to portal's render target
    this.renderer.setRenderTarget(portal.renderTarget);
    this.renderer.clear(true, true, true);
    this.renderer.render(scene, portalCam);
    
    // Clear clipping planes after render
    if (this.renderer.clippingPlanes.length > 0) {
      this.renderer.clippingPlanes = [];
    }

    // Restore visibility for all portals (border hidden by default - particles create the visual)
    for (const p of allPortalsList) {
      p.mesh.visible = true;
      p.border.visible = false;
      const sparks = p.getSparkSystem();
      if (sparks) sparks.visible = true;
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
   * Uses two-pass rendering for 1-deep recursive portal views:
   * - Pass 1: Render all portals at depth 1 (geometry + rings, no particles/textures)
   * - Pass 2: Re-render visible portals at depth 0 (shows nested portal textures + particles)
   * 
   * @param portals All portals to consider
   * @param scene The scene to render
   * @param currentLevelId The player's current level (for filtering visible portal count)
   * @param onBeforePortalRender Optional callback before each portal render (for level culling)
   *        Called with destination level ID so caller can show only that level
   * @param onAfterAllPortals Optional callback after all portal renders complete
   */
  renderAll(
    portals: Portal[], 
    scene: THREE.Scene,
    currentLevelId: number,
    onBeforePortalRender?: (destLevelId: number) => void,
    onAfterAllPortals?: () => void
  ): void {
    // Determine which portals are visible to main camera
    const visiblePortals: Portal[] = [];
    
    for (const portal of portals) {
      // Skip if no destination or expansion not ready
      if (!portal.destination || !portal.shouldRenderView()) continue;
      
      // Only render portals from the current level
      // (portals from other levels would be visible through other portals, 
      // but those are handled by the destination level rendering)
      if (portal.levelId !== currentLevelId) continue;
      
      // Frustum culling - skip portals not visible to camera
      if (!this.isPortalVisible(portal)) continue;
      
      visiblePortals.push(portal);
    }

    // Determine adaptive resolution based on visible count
    const resolution = this.getAdaptiveResolution(visiblePortals.length);

    // PASS 1: Render ALL portals at depth 1 (geometry + rings, no particles/textures)
    // This creates textures for nested portal views
    // NOTE: Disabled - nested portal textures cause glitches due to screen-space UVs
    // To re-enable: uncomment this block and set p.mesh.visible = (depth === 0) in renderPortal
    /*
    for (const portal of portals) {
      if (!portal.destination || !portal.shouldRenderView()) continue;
      
      if (onBeforePortalRender && portal.destination) {
        onBeforePortalRender(portal.destination.levelId);
      }
      
      this.renderPortal(portal, scene, resolution, portals, 1);
    }
    */

    // Update line material resolutions to match portal render target
    if (this.onResolutionChange && visiblePortals.length > 0) {
      this.onResolutionChange(resolution, resolution);
    }

    // PASS 2: Re-render portals visible to main camera at depth 0
    // Shows nested portal textures (from pass 1) and particles
    for (const portal of visiblePortals) {
      if (onBeforePortalRender && portal.destination) {
        onBeforePortalRender(portal.destination.levelId);
      }
      
      this.renderPortal(portal, scene, resolution, portals, 0);
    }
    
    // Restore resolution for main scene render
    if (this.onResolutionChange && visiblePortals.length > 0) {
      this.onResolutionChange(this.screenResolution.width, this.screenResolution.height);
    }
    
    // Call completion hook
    if (onAfterAllPortals) {
      onAfterAllPortals();
    }
  }

  /**
   * Get the number of portals that would be rendered (for stats)
   * @param portals All portals
   * @param currentLevelId The player's current level (only count portals from this level)
   */
  getVisiblePortalCount(portals: Portal[], currentLevelId: number): number {
    let count = 0;
    for (const portal of portals) {
      if (!portal.destination || !portal.shouldRenderView()) continue;
      if (portal.levelId !== currentLevelId) continue;
      if (!this.isPortalVisible(portal)) continue;
      count++;
    }
    return count;
  }

  /**
   * Update particle visibility for all portals based on main camera frustum
   * Enables particle updates for:
   * - Portals visible to main camera
   * - Portals in levels that visible portals lead to (so they animate when seen through portals)
   * This saves CPU time by skipping particle simulation for truly invisible portals
   */
  updateParticleVisibility(portals: Portal[]): void {
    // First pass: find which levels need particle updates
    // (current view + any level visible through a portal)
    const levelsNeedingUpdates = new Set<number>();
    
    for (const portal of portals) {
      if (this.isPortalVisible(portal)) {
        // This portal is visible - its level needs updates
        levelsNeedingUpdates.add(portal.levelId);
        
        // If this portal leads somewhere, that destination level also needs updates
        // (we'll see those portals' particles through this portal)
        if (portal.destination) {
          levelsNeedingUpdates.add(portal.destination.levelId);
        }
      }
    }
    
    // Second pass: enable/disable updates based on level membership
    for (const portal of portals) {
      const needsUpdate = levelsNeedingUpdates.has(portal.levelId);
      portal.setParticleUpdatesEnabled(needsUpdate);
    }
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
