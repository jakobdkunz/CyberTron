import * as THREE from 'three';
import { Portal } from '../entities/Portal';

// Adaptive resolution thresholds (defaults)
const RES_HIGH = 2048;    // 2 or fewer portals
const RES_MEDIUM = 1024;  // 3-5 portals
const RES_LOW = 256;      // 6+ portals
const RES_DOWNGRADE_HOLD_FRAMES = 4;  // Drop quality quickly when load increases
const RES_UPGRADE_HOLD_FRAMES = 20;   // Raise quality slowly to avoid oscillation
const PORTAL_SCISSOR_SAMPLE_COUNT = 12;
const PORTAL_SCISSOR_PAD_PX = 2; // Extra padding for FXAA neighborhood taps
const PORTAL_RENDER_VISIBILITY_MARGIN = 0.35; // Small hysteresis to avoid edge pop-in
const PORTAL_PARTICLE_VISIBILITY_MARGIN = 4;  // Includes outward spark extent
const PORTAL_SIDE_CLIP_PLANE_COUNT = 12;
const PORTAL_SIDE_CLIP_BIAS = 0.01; // Slightly expand aperture to avoid edge over-clipping
// Side planes form a polygonal approximation; inflate radius so it circumscribes
// the true circle instead of inscribing it (prevents visible flat-edge clipping).
const PORTAL_SIDE_CLIP_RADIUS_SCALE = 1 / Math.cos(Math.PI / PORTAL_SIDE_CLIP_PLANE_COUNT);

// Callback type for updating line material resolutions
type ResolutionUpdateCallback = (width: number, height: number) => void;
// Callback type for updating minPixelWidthScale on PerspectiveLineMaterials
type ScaleUpdateCallback = (scale: number) => void;

/**
 * PortalRenderer - Handles rendering portal views to render targets
 * Features frustum culling and adaptive resolution
 */
export class PortalRenderer {
  private renderer: THREE.WebGLRenderer;
  private mainCamera: THREE.PerspectiveCamera;
  private frustum = new THREE.Frustum();
  private projScreenMatrix = new THREE.Matrix4();
  private mainVisibilitySphere = new THREE.Sphere();
  private portalViewFrustum = new THREE.Frustum();
  private portalViewProjMatrix = new THREE.Matrix4();
  private portalVisibilitySphere = new THREE.Sphere();
  
  // Callback to update LineMaterial resolutions for portal renders
  private onResolutionChange: ResolutionUpdateCallback | null = null;
  // Callback to update minPixelWidthScale for PerspectiveLineMaterials during portal renders
  private onMinPixelWidthScaleChange: ScaleUpdateCallback | null = null;
  private screenResolution = { width: window.innerWidth, height: window.innerHeight };
  
  // Max resolution cap (for quality settings)
  private maxResolution = RES_HIGH;
  // Explicit manual override from debug controls (bypasses adaptive selection).
  private manualResolutionOverride: number | null = null;
  // Stabilized adaptive resolution state to avoid per-frame RT resize thrash
  private activeAdaptiveResolution: number | null = null;
  private pendingAdaptiveResolution: number | null = null;
  private pendingAdaptiveFrames = 0;
  // Scratch objects reused every portal render to avoid per-frame allocations.
  private portalFlipQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
  private scratchSrcQuat = new THREE.Quaternion();
  private scratchSrcQuatInv = new THREE.Quaternion();
  private scratchRelQuat = new THREE.Quaternion();
  private scratchDstQuat = new THREE.Quaternion();
  private scratchExitRelQuat = new THREE.Quaternion();
  private scratchExitQuat = new THREE.Quaternion();
  private scratchRelPos = new THREE.Vector3();
  private scratchExitPos = new THREE.Vector3();
  private scratchSrcNormal = new THREE.Vector3();
  private scratchSrcScale = new THREE.Vector3(1, 1, 1);
  private scratchCamToSrcPortal = new THREE.Vector3();
  private scratchClipPortalNormal = new THREE.Vector3();
  private scratchClipPlane = new THREE.Plane();
  private scratchClipPlaneView = new THREE.Plane();
  private scratchClipVec = new THREE.Vector4();
  private scratchProjectionElements = new Float32Array(16);
  private scratchPortalClip = new THREE.Vector4();
  private scratchPrevScissor = new THREE.Vector4();
  private scratchPrevViewport = new THREE.Vector4();
  private scratchPortalScissor = new THREE.Vector4();
  private readonly portalScissorViewSamples = Array.from(
    { length: PORTAL_SCISSOR_SAMPLE_COUNT },
    () => new THREE.Vector3()
  );
  private readonly portalScissorClippedSamples = Array.from(
    { length: PORTAL_SCISSOR_SAMPLE_COUNT * 2 },
    () => new THREE.Vector3()
  );
  private scratchPortalClipCenter = new THREE.Vector3();
  private scratchPortalClipFallbackNormal = new THREE.Vector3(0, 0, 1);
  private scratchPortalClipFallbackPoint = new THREE.Vector3();
  private readonly portalSideClipPoints = Array.from(
    { length: PORTAL_SIDE_CLIP_PLANE_COUNT },
    () => new THREE.Vector3()
  );
  private readonly portalSideClipPlanes = Array.from(
    { length: PORTAL_SIDE_CLIP_PLANE_COUNT },
    () => new THREE.Plane()
  );
  private readonly portalCombinedClipPlanes: THREE.Plane[] = [];
  private readonly portalScissorSamples = this.createPortalScissorSamples();

  constructor(renderer: THREE.WebGLRenderer, mainCamera: THREE.PerspectiveCamera) {
    this.renderer = renderer;
    this.mainCamera = mainCamera;
  }

  private createPortalScissorSamples(): THREE.Vector2[] {
    const samples: THREE.Vector2[] = [];
    for (let i = 0; i < PORTAL_SCISSOR_SAMPLE_COUNT; i++) {
      const t = (i / PORTAL_SCISSOR_SAMPLE_COUNT) * Math.PI * 2;
      samples.push(new THREE.Vector2(Math.cos(t), Math.sin(t)));
    }
    return samples;
  }

  /**
   * Compute the source portal's screen bounds and convert them to render-target pixels.
   * Returns false when the portal footprint cannot be derived reliably.
   */
  private computePortalScissorRect(portal: Portal): boolean {
    const screenW = Math.max(1, this.screenResolution.width);
    const screenH = Math.max(1, this.screenResolution.height);
    const rtW = Math.max(1, portal.renderTarget.width);
    const rtH = Math.max(1, portal.renderTarget.height);
    const nearZ = -Math.max(0.0001, this.mainCamera.near);

    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    let clippedCount = 0;

    for (let i = 0; i < this.portalScissorSamples.length; i++) {
      const sample = this.portalScissorSamples[i];
      this.portalScissorViewSamples[i].set(
        sample.x * portal.radius,
        sample.y * portal.radius,
        0
      )
        .applyMatrix4(portal.mesh.matrixWorld)
        .applyMatrix4(this.mainCamera.matrixWorldInverse);
    }

    for (let i = 0; i < this.portalScissorViewSamples.length; i++) {
      const a = this.portalScissorViewSamples[i];
      const b = this.portalScissorViewSamples[(i + 1) % this.portalScissorViewSamples.length];
      const aInside = a.z <= nearZ;
      const bInside = b.z <= nearZ;

      if (aInside) {
        this.portalScissorClippedSamples[clippedCount++].copy(a);
      }

      if (aInside !== bInside) {
        const dz = b.z - a.z;
        if (Math.abs(dz) > 0.000001) {
          const t = (nearZ - a.z) / dz;
          this.portalScissorClippedSamples[clippedCount++].copy(a).lerp(b, t);
        }
      }
    }

    if (clippedCount <= 0) return false;

    let hasValidPoint = false;
    for (let i = 0; i < clippedCount; i++) {
      const viewPoint = this.portalScissorClippedSamples[i];
      this.scratchPortalClip.set(
        viewPoint.x,
        viewPoint.y,
        viewPoint.z,
        1
      ).applyMatrix4(this.mainCamera.projectionMatrix);

      if (this.scratchPortalClip.w <= 0.0001) continue;

      const invW = 1 / this.scratchPortalClip.w;
      const ndcX = this.scratchPortalClip.x * invW;
      const ndcY = this.scratchPortalClip.y * invW;
      minX = Math.min(minX, ndcX);
      minY = Math.min(minY, ndcY);
      maxX = Math.max(maxX, ndcX);
      maxY = Math.max(maxY, ndcY);
      hasValidPoint = true;
    }

    if (!hasValidPoint) return false;
    if (maxX <= -1 || minX >= 1 || maxY <= -1 || minY >= 1) return false;

    minX = Math.max(-1, Math.min(1, minX));
    minY = Math.max(-1, Math.min(1, minY));
    maxX = Math.max(-1, Math.min(1, maxX));
    maxY = Math.max(-1, Math.min(1, maxY));

    let screenX = (minX * 0.5 + 0.5) * screenW - PORTAL_SCISSOR_PAD_PX;
    let screenY = (minY * 0.5 + 0.5) * screenH - PORTAL_SCISSOR_PAD_PX;
    let screenMaxX = (maxX * 0.5 + 0.5) * screenW + PORTAL_SCISSOR_PAD_PX;
    let screenMaxY = (maxY * 0.5 + 0.5) * screenH + PORTAL_SCISSOR_PAD_PX;

    screenX = Math.max(0, Math.min(screenW, screenX));
    screenY = Math.max(0, Math.min(screenH, screenY));
    screenMaxX = Math.max(0, Math.min(screenW, screenMaxX));
    screenMaxY = Math.max(0, Math.min(screenH, screenMaxY));

    if (screenMaxX <= screenX || screenMaxY <= screenY) return false;

    const scaleX = rtW / screenW;
    const scaleY = rtH / screenH;
    const scissorX = Math.floor(screenX * scaleX);
    const scissorY = Math.floor(screenY * scaleY);
    const scissorMaxX = Math.ceil(screenMaxX * scaleX);
    const scissorMaxY = Math.ceil(screenMaxY * scaleY);
    const scissorW = scissorMaxX - scissorX;
    const scissorH = scissorMaxY - scissorY;

    if (scissorW <= 0 || scissorH <= 0) return false;

    this.scratchPortalScissor.set(scissorX, scissorY, scissorW, scissorH);
    return true;
  }

  /**
   * Build side clipping planes for the portal aperture cone.
   * Planes are oriented so the destination portal center remains inside (distance >= 0).
   */
  private computePortalSideClipPlanes(
    dest: Portal,
    destQuat: THREE.Quaternion,
    camPos: THREE.Vector3,
    apertureRadius: number
  ): THREE.Plane[] {
    const center = dest.mesh.getWorldPosition(this.scratchPortalClipCenter);
    const sampleCount = PORTAL_SIDE_CLIP_PLANE_COUNT;
    const sideClipRadius = apertureRadius * PORTAL_SIDE_CLIP_RADIUS_SCALE;

    for (let i = 0; i < sampleCount; i++) {
      const t = (i / sampleCount) * Math.PI * 2;
      this.portalSideClipPoints[i]
        .set(Math.cos(t) * sideClipRadius, Math.sin(t) * sideClipRadius, 0)
        .applyQuaternion(destQuat)
        .add(center);
    }

    for (let i = 0; i < sampleCount; i++) {
      const a = this.portalSideClipPoints[i];
      const b = this.portalSideClipPoints[(i + 1) % sampleCount];
      const plane = this.portalSideClipPlanes[i];
      plane.setFromCoplanarPoints(camPos, a, b);

      // Degenerate edge/camera configuration fallback: use destination portal normal.
      if (!Number.isFinite(plane.constant) || plane.normal.lengthSq() < 0.000001) {
        dest.mesh.getWorldDirection(this.scratchPortalClipFallbackNormal);
        this.scratchPortalClipFallbackPoint.copy(a);
        plane.setFromNormalAndCoplanarPoint(
          this.scratchPortalClipFallbackNormal,
          this.scratchPortalClipFallbackPoint
        );
      }

      // Three clipping keeps distance >= 0. Ensure center is inside, then relax slightly.
      if (plane.distanceToPoint(center) < 0) plane.negate();
      plane.constant += PORTAL_SIDE_CLIP_BIAS;
    }

    return this.portalSideClipPlanes;
  }

  /**
   * Set maximum portal render resolution (quality cap)
   */
  setMaxResolution(maxRes: number): void {
    this.maxResolution = maxRes;
    // Force immediate re-lock at new cap on the next portal render.
    this.resetAdaptiveResolutionState();
  }

  /**
   * Set fixed portal render resolution (manual override).
   * This bypasses adaptive portal-count scaling entirely.
   */
  setManualResolution(resolution: number): void {
    this.manualResolutionOverride = resolution;
    this.resetAdaptiveResolutionState();
  }

  /**
   * Clear manual portal render resolution override.
   * Adaptive portal-count scaling will be used again.
   */
  clearManualResolution(): void {
    this.manualResolutionOverride = null;
    this.resetAdaptiveResolutionState();
  }

  /**
   * Reset adaptive resolution stabilization state.
   */
  private resetAdaptiveResolutionState(): void {
    this.activeAdaptiveResolution = null;
    this.pendingAdaptiveResolution = null;
    this.pendingAdaptiveFrames = 0;
  }

  /**
   * Set callback for updating line material resolutions during portal renders
   * This ensures PerspectiveLineMaterial calculates correct widths for render targets
   */
  setResolutionUpdateCallback(callback: ResolutionUpdateCallback): void {
    this.onResolutionChange = callback;
  }

  /**
   * Set callback for updating minPixelWidthScale during portal renders
   * This ensures minimum line width scales properly when portal textures are stretched
   */
  setMinPixelWidthScaleCallback(callback: ScaleUpdateCallback): void {
    this.onMinPixelWidthScaleChange = callback;
  }

  /**
   * Update the stored screen resolution (call on window resize)
   */
  setScreenResolution(width: number, height: number): void {
    this.screenResolution.width = width;
    this.screenResolution.height = height;
  }

  /**
   * Prepare main-camera frustum once for batch visibility tests.
   */
  private prepareMainFrustum(): void {
    this.mainCamera.updateMatrixWorld();
    this.projScreenMatrix.multiplyMatrices(
      this.mainCamera.projectionMatrix,
      this.mainCamera.matrixWorldInverse
    );
    this.frustum.setFromProjectionMatrix(this.projScreenMatrix);
  }

  /**
   * Check if a portal is visible in the camera's frustum
   */
  private isPortalVisible(portal: Portal, margin: number): boolean {
    // Sphere test around portal center. Margin lets callers choose between:
    // - tight portal-texture culling (small margin)
    // - conservative particle/system culling (large margin)
    this.mainVisibilitySphere.center.copy(portal.mesh.position);
    this.mainVisibilitySphere.radius = portal.radius + margin;
    return this.frustum.intersectsSphere(this.mainVisibilitySphere);
  }

  /**
   * Check if native resolution mode is active (-1 = native)
   */
  isNativeResolution(): boolean {
    const activeResolution = this.manualResolutionOverride ?? this.maxResolution;
    return activeResolution === -1;
  }

  /**
   * Get appropriate resolution based on number of visible portals
   * Respects the max resolution cap from quality settings
   * Returns -1 for native resolution mode
   */
  private getAdaptiveResolution(visibleCount: number): number {
    // Manual override always wins over adaptive logic.
    if (this.manualResolutionOverride !== null) return this.manualResolutionOverride;

    // Native mode: use screen dimensions directly
    if (this.maxResolution === -1) return -1;
    
    let res: number;
    if (visibleCount <= 2) res = RES_HIGH;
    else if (visibleCount <= 5) res = RES_MEDIUM;
    else res = RES_LOW;
    
    // Apply max resolution cap
    return Math.min(res, this.maxResolution);
  }

  /**
   * Stabilize adaptive resolution changes to avoid frequent RT reallocations.
   * Downgrades happen quickly for performance protection; upgrades require longer stability.
   */
  private getStableAdaptiveResolution(visibleCount: number): number {
    const target = this.getAdaptiveResolution(visibleCount);

    // Manual resolution should apply immediately with no stabilization delay.
    if (this.manualResolutionOverride !== null) {
      this.activeAdaptiveResolution = target;
      this.pendingAdaptiveResolution = null;
      this.pendingAdaptiveFrames = 0;
      return target;
    }

    // No portal renders this frame: keep current state to avoid unnecessary churn.
    if (visibleCount <= 0) {
      return this.activeAdaptiveResolution ?? target;
    }

    if (this.activeAdaptiveResolution === null) {
      this.activeAdaptiveResolution = target;
      this.pendingAdaptiveResolution = null;
      this.pendingAdaptiveFrames = 0;
      return target;
    }

    if (target === this.activeAdaptiveResolution) {
      this.pendingAdaptiveResolution = null;
      this.pendingAdaptiveFrames = 0;
      return this.activeAdaptiveResolution;
    }

    if (this.pendingAdaptiveResolution !== target) {
      this.pendingAdaptiveResolution = target;
      this.pendingAdaptiveFrames = 1;
      return this.activeAdaptiveResolution;
    }

    this.pendingAdaptiveFrames++;
    const currentRank = this.activeAdaptiveResolution === -1 ? Number.MAX_SAFE_INTEGER : this.activeAdaptiveResolution;
    const targetRank = target === -1 ? Number.MAX_SAFE_INTEGER : target;
    const isUpgrade = targetRank > currentRank;
    const framesNeeded = isUpgrade ? RES_UPGRADE_HOLD_FRAMES : RES_DOWNGRADE_HOLD_FRAMES;

    if (this.pendingAdaptiveFrames >= framesNeeded) {
      this.activeAdaptiveResolution = target;
      this.pendingAdaptiveResolution = null;
      this.pendingAdaptiveFrames = 0;
    }

    return this.activeAdaptiveResolution;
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
      if (resolution === -1) {
        // Native mode: rectangular render target matching screen dimensions
        portal.setRenderResolution(this.screenResolution.width, this.screenResolution.height);
      } else {
        portal.setRenderResolution(resolution);
      }
    }

    const dest = portal.destination;
    const portalCam = portal.camera;

    // Update matrices
    portal.mesh.updateMatrixWorld(true);
    dest.mesh.updateMatrixWorld(true);
    this.mainCamera.updateMatrixWorld(true);

    // Get source portal transform
    const srcPos = portal.mesh.position;
    portal.mesh.getWorldQuaternion(this.scratchSrcQuat);
    this.scratchSrcQuatInv.copy(this.scratchSrcQuat).invert();

    // Get camera transform relative to source portal
    this.scratchRelPos
      .copy(this.mainCamera.position)
      .sub(srcPos)
      .applyQuaternion(this.scratchSrcQuatInv);
    this.scratchRelQuat.copy(this.scratchSrcQuatInv).multiply(this.mainCamera.quaternion);

    // Get destination portal transform
    const dstPos = dest.mesh.position;
    dest.mesh.getWorldQuaternion(this.scratchDstQuat);

    // Mirror through portal (180° rotation)
    this.scratchRelPos.x = -this.scratchRelPos.x;
    this.scratchRelPos.z = -this.scratchRelPos.z;
    this.scratchExitRelQuat.copy(this.portalFlipQuat).multiply(this.scratchRelQuat);

    // Compute exit camera position/rotation
    this.scratchExitPos.copy(this.scratchRelPos).applyQuaternion(this.scratchDstQuat).add(dstPos);
    this.scratchExitQuat.copy(this.scratchDstQuat).multiply(this.scratchExitRelQuat);

    portalCam.position.copy(this.scratchExitPos);
    portalCam.quaternion.copy(this.scratchExitQuat);

    // Match main camera properties
    portalCam.fov = this.mainCamera.fov;
    portalCam.aspect = this.mainCamera.aspect;
    portalCam.near = this.mainCamera.near;
    portalCam.far = this.mainCamera.far;
    portalCam.updateProjectionMatrix();
    portalCam.updateMatrixWorld(true);

    // Calculate distance from main camera to source portal plane
    this.scratchSrcNormal.set(0, 0, 1).applyQuaternion(this.scratchSrcQuat);
    this.scratchCamToSrcPortal.copy(srcPos).sub(this.mainCamera.position);
    const distToSrcPortal = Math.abs(this.scratchCamToSrcPortal.dot(this.scratchSrcNormal));
    
    // Use oblique clipping when far enough (good depth precision at distance)
    // When close, skip oblique clipping to avoid depth precision issues (wireframe artifacts)
    // Objects behind the portal may show through when close, but this is the trade-off
    if (distToSrcPortal > 3) {
      this.applyObliqueClipping(portalCam, dstPos, this.scratchDstQuat);
    }

    // Build frustum from portal camera so we only draw portal particles that
    // are actually visible in this portal render.
    this.portalViewProjMatrix.multiplyMatrices(
      portalCam.projectionMatrix,
      portalCam.matrixWorldInverse
    );
    this.portalViewFrustum.setFromProjectionMatrix(this.portalViewProjMatrix);

    const allPortalsList: Portal[] = allPortals || [portal, dest];
    
    // Set up portal visibility for this render
    for (const p of allPortalsList) {
      if (p === portal) {
        // Source portal: hidden, but sparks visible for self-viewing (if not debug-disabled)
        p.mesh.visible = false;
        p.border.visible = false;
        const sparks = p.getSparkSystem();
        if (sparks) sparks.visible = this.shouldRenderPortalParticlesInView(p, depth);
      } else if (p === dest) {
        // Destination portal: completely hidden (camera is at this position)
        p.mesh.visible = false;
        p.border.visible = false;
        const sparks = p.getSparkSystem();
        if (sparks) sparks.visible = false;
      } else {
        // Other portals: show particles only if depth 0 AND not debug-disabled
        // NOTE: Nested portal textures disabled due to screen-space UV glitches
        // To re-enable rings: set p.border.visible = true
        // To re-enable textures: set p.mesh.visible = (depth === 0)
        p.mesh.visible = false;
        p.border.visible = false;
        const sparks = p.getSparkSystem();
        if (sparks) sparks.visible = this.shouldRenderPortalParticlesInView(p, depth);
      }
    }

    // Hide objects excluded from the destination portal's view
    // (e.g., back-face edges of tron blocks near the portal entrance)
    dest.hideExcludedObjects();

    const target = portal.renderTarget;
    const rtW = target.width;
    const rtH = target.height;
    this.scratchPrevScissor.copy(target.scissor);
    this.scratchPrevViewport.copy(target.viewport);
    const hadTargetScissorTest = target.scissorTest;

    // Render to portal's render target
    target.viewport.set(0, 0, rtW, rtH);
    if (this.computePortalScissorRect(portal)) {
      target.scissor.set(
        this.scratchPortalScissor.x,
        this.scratchPortalScissor.y,
        this.scratchPortalScissor.z,
        this.scratchPortalScissor.w
      );
      target.scissorTest = true;
    } else {
      target.scissor.set(0, 0, rtW, rtH);
      target.scissorTest = false;
    }
    const prevGlobalClipPlanes = this.renderer.clippingPlanes;
    // Aperture is defined by the SOURCE portal size (including expansion scale),
    // then mapped into destination space by the portal transform.
    portal.mesh.getWorldScale(this.scratchSrcScale);
    const sourceApertureRadius = portal.radius * this.scratchSrcScale.x;
      const sideClipPlanes = this.computePortalSideClipPlanes(
        dest,
        this.scratchDstQuat,
        portalCam.position,
        sourceApertureRadius
      );
    this.portalCombinedClipPlanes.length = 0;
    for (const p of prevGlobalClipPlanes) this.portalCombinedClipPlanes.push(p);
    for (const p of sideClipPlanes) this.portalCombinedClipPlanes.push(p);
    this.renderer.clippingPlanes = this.portalCombinedClipPlanes;
    this.renderer.setRenderTarget(target);
    this.renderer.clear(true, true, true);
    this.renderer.render(scene, portalCam);
    this.renderer.clippingPlanes = prevGlobalClipPlanes;
    target.scissor.copy(this.scratchPrevScissor);
    target.viewport.copy(this.scratchPrevViewport);
    target.scissorTest = hadTargetScissorTest;

    // Restore visibility for all portals (border hidden by default - particles create the visual)
    for (const p of allPortalsList) {
      p.mesh.visible = true;
      p.border.visible = false;
      const sparks = p.getSparkSystem();
      // Respect the debug toggle - only restore visibility if particles are enabled
      if (sparks) sparks.visible = p.areParticlesVisible();
    }

    // Restore objects excluded from the destination portal's view
    dest.showExcludedObjects();

    // Update texture reference
    portal.material.uniforms.portalTexture.value = portal.renderTarget.texture;
  }

  private shouldRenderPortalParticlesInView(portal: Portal, depth: number): boolean {
    if (depth !== 0 || !portal.areParticlesVisible()) return false;
    this.portalVisibilitySphere.center.copy(portal.mesh.position);
    this.portalVisibilitySphere.radius = portal.radius + 4;
    return this.portalViewFrustum.intersectsSphere(this.portalVisibilitySphere);
  }

  /**
   * Apply oblique near-plane clipping to prevent seeing behind the portal
   */
  private applyObliqueClipping(
    cam: THREE.PerspectiveCamera,
    portalPos: THREE.Vector3,
    portalQuat: THREE.Quaternion
  ): void {
    const portalNormal = this.scratchClipPortalNormal.set(0, 0, 1).applyQuaternion(portalQuat);
    this.scratchClipPlane.setFromNormalAndCoplanarPoint(portalNormal, portalPos);
    this.scratchClipPlaneView.copy(this.scratchClipPlane).applyMatrix4(cam.matrixWorldInverse);

    const clipVec = this.scratchClipVec.set(
      this.scratchClipPlaneView.normal.x,
      this.scratchClipPlaneView.normal.y,
      this.scratchClipPlaneView.normal.z,
      this.scratchClipPlaneView.constant
    );

    const proj = this.scratchProjectionElements;
    proj.set(cam.projectionMatrix.elements);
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
   * @param onBeforePortalRender Optional callback before each portal render (for level culling and grapple visibility)
   *        Called with source portal and destination level ID so caller can show only that level
   * @param onAfterAllPortals Optional callback after all portal renders complete
   */
  renderAll(
    portals: Portal[], 
    scene: THREE.Scene,
    currentLevelId: number,
    onBeforePortalRender?: (sourcePortal: Portal, destLevelId: number) => void,
    onAfterAllPortals?: () => void
  ): void {
    // Determine which portals are visible to main camera
    const visiblePortals: Portal[] = [];
    this.prepareMainFrustum();
    
    for (const portal of portals) {
      // Skip if no destination or expansion not ready
      if (!portal.destination || !portal.shouldRenderView()) continue;
      
      // Only render portals from the current level
      // (portals from other levels would be visible through other portals, 
      // but those are handled by the destination level rendering)
      if (portal.levelId !== currentLevelId) continue;
      
      // Frustum culling - skip portals not visible to camera
      if (!this.isPortalVisible(portal, PORTAL_RENDER_VISIBILITY_MARGIN)) continue;
      
      visiblePortals.push(portal);
    }

    // Determine adaptive resolution based on visible count
    const resolution = this.getStableAdaptiveResolution(visiblePortals.length);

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

    // Update line material resolutions and scale to match portal render target
    if (visiblePortals.length > 0) {
      if (resolution === -1) {
        // Native mode: render target matches screen exactly.
        // No resolution or scale adjustments needed - everything is 1:1.
        // (onResolutionChange / onMinPixelWidthScaleChange left at main-camera values)
      } else {
        if (this.onResolutionChange) {
          // The portal render target is square, but the camera uses the main camera's
          // aspect ratio. LineMaterial computes perpendicular directions using
          // resolution.x/resolution.y as the aspect ratio. We must pass an aspect-correct
          // resolution so the perpendicular calculation matches the camera's projection.
          // Otherwise lines appear thicker because the aspect correction is wrong.
          const resX = resolution * this.mainCamera.aspect;
          this.onResolutionChange(resX, resolution);
        }
        // Scale minPixelWidth so lines have consistent screen-space thickness
        // when the portal texture is stretched to display size
        if (this.onMinPixelWidthScaleChange) {
          const scale = resolution / this.screenResolution.height;
          this.onMinPixelWidthScaleChange(scale);
        }
      }
    }

    // PASS 2: Re-render portals visible to main camera at depth 0
    // Shows nested portal textures (from pass 1) and particles
    for (const portal of visiblePortals) {
      if (onBeforePortalRender && portal.destination) {
        onBeforePortalRender(portal, portal.destination.levelId);
      }
      
      this.renderPortal(portal, scene, resolution, portals, 0);
    }
    
    // Restore resolution and scale for main scene render
    if (visiblePortals.length > 0) {
      if (this.onResolutionChange) {
        this.onResolutionChange(this.screenResolution.width, this.screenResolution.height);
      }
      if (this.onMinPixelWidthScaleChange) {
        this.onMinPixelWidthScaleChange(1.0);
      }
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
    this.prepareMainFrustum();
    for (const portal of portals) {
      if (!portal.destination || !portal.shouldRenderView()) continue;
      if (portal.levelId !== currentLevelId) continue;
      if (!this.isPortalVisible(portal, PORTAL_RENDER_VISIBILITY_MARGIN)) continue;
      count++;
    }
    return count;
  }

  /**
   * Update particle visibility for all portals based on main camera frustum
   * Enables particle updates only for portals that are actually relevant to the current view:
   * - Source portals visible to the main camera in the current level
   * - Portals in the destination level, but only when the source portal is renderable
   *   (prevents waking destination-level effects for shrunk non-rendering sources)
   *
   * This avoids waking all portals in a destination level when only one source portal is visible.
   */
  updateParticleVisibility(portals: Portal[], currentLevelId: number): void {
    const portalsNeedingUpdates = new Set<Portal>();
    this.prepareMainFrustum();
    
    for (const portal of portals) {
      // Main camera can only directly see portals from the current shown level.
      if (portal.levelId !== currentLevelId) continue;
      if (!portal.areParticlesVisible()) continue;
      if (!this.isPortalVisible(portal, PORTAL_PARTICLE_VISIBILITY_MARGIN)) continue;

      portalsNeedingUpdates.add(portal);

      // Through-portal particle animation only matters when the source portal actually renders a view.
      // When shrunk/dormant, skip destination fan-out entirely.
      if (portal.shouldRenderView() && portal.destination) {
        const destLevelId = portal.destination.levelId;
        for (const candidate of portals) {
          if (candidate.levelId !== destLevelId) continue;
          if (!candidate.areParticlesVisible()) continue;
          if (!candidate.shouldRenderView()) continue;
          portalsNeedingUpdates.add(candidate);
        }
      }
    }
    
    // Enable only relevant portals; freeze everything else.
    for (const portal of portals) {
      portal.setParticleUpdatesEnabled(portalsNeedingUpdates.has(portal));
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
