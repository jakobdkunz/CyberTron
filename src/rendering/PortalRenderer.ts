import * as THREE from 'three';
import { Portal } from '../entities/Portal';

// Adaptive resolution thresholds (defaults)
const RES_HIGH = 2048;    // 2 or fewer portals
const RES_MEDIUM = 1024;  // 3-5 portals
const RES_LOW = 256;      // 6+ portals
const RES_DOWNGRADE_HOLD_FRAMES = 4;  // Drop quality quickly when load increases
const RES_UPGRADE_HOLD_FRAMES = 20;   // Raise quality slowly to avoid oscillation
// A coarse polygon can underestimate the projected portal ellipse at oblique
// angles, clipping line work near the rim. Keep this dense enough that the
// remaining geometric error stays inside the explicit texel padding below.
const PORTAL_SCISSOR_SAMPLE_COUNT = 64;
const PORTAL_SCISSOR_PAD_PX = 2; // Extra padding for FXAA neighborhood taps
const PORTAL_SCISSOR_PAD_TEXELS = 4; // Minimum target-space guard for FXAA and projection error
const PORTAL_RENDER_VISIBILITY_MARGIN = 0.35; // Small hysteresis to avoid edge pop-in
const PORTAL_PARTICLE_VISIBILITY_MARGIN = 4;  // Includes outward spark extent
const PORTAL_ATLAS_SHRINK_HOLD_FRAMES = 120;

// Callback type for updating line material resolutions
type ResolutionUpdateCallback = (width: number, height: number) => void;
// Callback type for updating minPixelWidthScale on PerspectiveLineMaterials
type ScaleUpdateCallback = (scale: number) => void;

interface PortalAtlasTile {
  portal: Portal;
  virtualWidth: number;
  virtualHeight: number;
  cropX: number;
  cropY: number;
  width: number;
  height: number;
  atlasX: number;
  atlasY: number;
}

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
  private portalAtlas: THREE.WebGLRenderTarget | null = null;
  private portalAtlasType: THREE.TextureDataType | null = null;
  private pendingAtlasShrinkWidth = 0;
  private pendingAtlasShrinkHeight = 0;
  private pendingAtlasShrinkFrames = 0;
  private readonly visiblePortalsScratch: Portal[] = [];
  private readonly atlasTilePool: PortalAtlasTile[] = [];
  private readonly atlasTileMap = new Map<Portal, PortalAtlasTile>();
  private readonly portalsNeedingParticleUpdates = new Set<Portal>();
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
  private computePortalScissorRect(portal: Portal, virtualWidth: number, virtualHeight: number): boolean {
    const screenW = Math.max(1, this.screenResolution.width);
    const screenH = Math.max(1, this.screenResolution.height);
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

    const scaleX = virtualWidth / screenW;
    const scaleY = virtualHeight / screenH;
    const scissorX = Math.max(0, Math.floor(screenX * scaleX) - PORTAL_SCISSOR_PAD_TEXELS);
    const scissorY = Math.max(0, Math.floor(screenY * scaleY) - PORTAL_SCISSOR_PAD_TEXELS);
    const scissorMaxX = Math.min(
      virtualWidth,
      Math.ceil(screenMaxX * scaleX) + PORTAL_SCISSOR_PAD_TEXELS
    );
    const scissorMaxY = Math.min(
      virtualHeight,
      Math.ceil(screenMaxY * scaleY) + PORTAL_SCISSOR_PAD_TEXELS
    );
    const scissorW = scissorMaxX - scissorX;
    const scissorH = scissorMaxY - scissorY;

    if (scissorW <= 0 || scissorH <= 0) return false;

    this.scratchPortalScissor.set(scissorX, scissorY, scissorW, scissorH);
    return true;
  }

  private preparePortalAtlas(portals: Portal[], resolution: number): Map<Portal, PortalAtlasTile> {
    const virtualWidth = resolution === -1 ? this.screenResolution.width : resolution;
    const virtualHeight = resolution === -1 ? this.screenResolution.height : resolution;
    const tiles = this.atlasTilePool;
    tiles.length = portals.length;
    let totalArea = 0;
    let widestTile = 0;

    for (let i = 0; i < portals.length; i++) {
      const portal = portals[i];
      portal.mesh.updateMatrixWorld(true);
      if (!this.computePortalScissorRect(portal, virtualWidth, virtualHeight)) {
        this.scratchPortalScissor.set(0, 0, virtualWidth, virtualHeight);
      }
      const tile = tiles[i] ?? {} as PortalAtlasTile;
      tile.portal = portal;
      tile.virtualWidth = virtualWidth;
      tile.virtualHeight = virtualHeight;
      tile.cropX = this.scratchPortalScissor.x;
      tile.cropY = this.scratchPortalScissor.y;
      tile.width = this.scratchPortalScissor.z;
      tile.height = this.scratchPortalScissor.w;
      tile.atlasX = 0;
      tile.atlasY = 0;
      tiles[i] = tile;
      totalArea += tile.width * tile.height;
      widestTile = Math.max(widestTile, tile.width);
    }

    const maxTextureSize = this.renderer.capabilities.maxTextureSize;
    const rowLimit = Math.min(
      maxTextureSize,
      Math.max(widestTile, Math.ceil(Math.sqrt(Math.max(1, totalArea))))
    );
    let x = 0;
    let y = 0;
    let rowHeight = 0;
    let usedWidth = 0;

    for (const tile of tiles) {
      if (x > 0 && x + tile.width > rowLimit) {
        x = 0;
        y += rowHeight;
        rowHeight = 0;
      }
      tile.atlasX = x;
      tile.atlasY = y;
      x += tile.width;
      rowHeight = Math.max(rowHeight, tile.height);
      usedWidth = Math.max(usedWidth, x);
    }

    const usedHeight = y + rowHeight;
    const type = portals[0]?.getRenderTargetType() ?? THREE.HalfFloatType;
    const filter = resolution === -1 ? THREE.NearestFilter : THREE.LinearFilter;
    const atlas = this.ensurePortalAtlas(usedWidth, usedHeight, type, filter);
    const tileMap = this.atlasTileMap;
    tileMap.clear();
    for (const tile of tiles) {
      tile.portal.useSharedRenderTarget(atlas);
      tileMap.set(tile.portal, tile);
    }
    return tileMap;
  }

  private ensurePortalAtlas(
    requiredWidth: number,
    requiredHeight: number,
    type: THREE.TextureDataType,
    filter: THREE.MagnificationTextureFilter
  ): THREE.WebGLRenderTarget {
    const bucketSize = 64;
    const width = Math.max(64, Math.ceil(requiredWidth / bucketSize) * bucketSize);
    const height = Math.max(64, Math.ceil(requiredHeight / bucketSize) * bucketSize);
    let atlas = this.portalAtlas;
    let nextWidth = width;
    let nextHeight = height;
    let needsCreate = !atlas || this.portalAtlasType !== type;

    if (atlas && !needsCreate) {
      const needsGrowth = width > atlas.width || height > atlas.height;
      if (needsGrowth) {
        // Protect performance immediately when more atlas space is required,
        // but do not shrink the other dimension during the same allocation.
        nextWidth = Math.max(atlas.width, width);
        nextHeight = Math.max(atlas.height, height);
        needsCreate = true;
        this.resetPendingAtlasShrink();
      } else if (width < atlas.width || height < atlas.height) {
        if (this.pendingAtlasShrinkWidth === width && this.pendingAtlasShrinkHeight === height) {
          this.pendingAtlasShrinkFrames++;
        } else {
          this.pendingAtlasShrinkWidth = width;
          this.pendingAtlasShrinkHeight = height;
          this.pendingAtlasShrinkFrames = 1;
        }

        if (this.pendingAtlasShrinkFrames >= PORTAL_ATLAS_SHRINK_HOLD_FRAMES) {
          needsCreate = true;
          this.resetPendingAtlasShrink();
        } else {
          nextWidth = atlas.width;
          nextHeight = atlas.height;
        }
      } else {
        nextWidth = atlas.width;
        nextHeight = atlas.height;
        this.resetPendingAtlasShrink();
      }
    } else if (needsCreate) {
      this.resetPendingAtlasShrink();
    }

    if (needsCreate) {
      this.portalAtlas?.dispose();
      atlas = new THREE.WebGLRenderTarget(nextWidth, nextHeight, {
        minFilter: filter,
        magFilter: filter,
        type,
        samples: 0,
      });
      this.portalAtlas = atlas;
      this.portalAtlasType = type;
    } else if (atlas && (atlas.texture.minFilter !== filter || atlas.texture.magFilter !== filter)) {
      atlas.texture.minFilter = filter;
      atlas.texture.magFilter = filter;
      atlas.texture.needsUpdate = true;
    }

    return atlas!;
  }

  private resetPendingAtlasShrink(): void {
    this.pendingAtlasShrinkWidth = 0;
    this.pendingAtlasShrinkHeight = 0;
    this.pendingAtlasShrinkFrames = 0;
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
  private renderPortal(
    portal: Portal,
    scene: THREE.Scene,
    resolution?: number,
    allPortals?: Portal[],
    depth = 0,
    atlasTile?: PortalAtlasTile
  ): void {
    if (!portal.destination) return;
    
    // Skip rendering for shrunk/distant portals (performance optimization)
    if (!portal.shouldRenderView()) return;

    // Keep the original full-frame projection dimensions as a virtual viewport.
    // Only the portal's visible rectangle will receive physical render-target storage.
    const virtualWidth = atlasTile?.virtualWidth ??
      (resolution === -1 ? this.screenResolution.width : (resolution ?? portal.renderTarget.width));
    const virtualHeight = atlasTile?.virtualHeight ??
      (resolution === -1 ? this.screenResolution.height : (resolution ?? portal.renderTarget.height));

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
    
    // Portal surfaces are hidden once for the whole batch. Only particle
    // visibility varies between individual portal cameras.
    for (const p of allPortalsList) {
      let sparksVisible: boolean;
      if (p === portal) {
        sparksVisible = this.shouldRenderPortalParticlesInView(p, depth);
      } else if (p === dest) {
        sparksVisible = false;
      } else {
        sparksVisible = this.shouldRenderPortalParticlesInView(p, depth);
      }
      const sparks = p.getSparkSystem();
      if (sparks && sparks.visible !== sparksVisible) sparks.visible = sparksVisible;
    }

    // Hide objects excluded from the destination portal's view
    // (e.g., back-face edges of tron blocks near the portal entrance)
    dest.hideExcludedObjects();

    if (!atlasTile && !this.computePortalScissorRect(portal, virtualWidth, virtualHeight)) {
      this.scratchPortalScissor.set(0, 0, virtualWidth, virtualHeight);
    }
    const cropX = atlasTile?.cropX ?? this.scratchPortalScissor.x;
    const cropY = atlasTile?.cropY ?? this.scratchPortalScissor.y;
    const cropWidth = atlasTile?.width ?? this.scratchPortalScissor.z;
    const cropHeight = atlasTile?.height ?? this.scratchPortalScissor.w;
    const targetX = atlasTile?.atlasX ?? 0;
    const targetY = atlasTile?.atlasY ?? 0;

    if (!atlasTile) portal.ensureRenderTargetCapacity(cropWidth, cropHeight, resolution === -1);
    portal.setRenderCrop(
      virtualWidth,
      virtualHeight,
      cropX,
      cropY,
      cropWidth,
      cropHeight,
      targetX,
      targetY
    );

    const target = portal.renderTarget;
    this.scratchPrevScissor.copy(target.scissor);
    this.scratchPrevViewport.copy(target.viewport);
    const hadTargetScissorTest = target.scissorTest;

    // Render to portal's render target
    // Offset the unchanged full-frame viewport into the crop. Integer offsets
    // preserve the original pixel centers and therefore the rendered image.
    target.viewport.set(targetX - cropX, targetY - cropY, virtualWidth, virtualHeight);
    target.scissor.set(targetX, targetY, cropWidth, cropHeight);
    target.scissorTest = true;
    this.renderer.setRenderTarget(target);
    this.renderer.clear(true, true, true);
    this.renderer.render(scene, portalCam);
    target.scissor.copy(this.scratchPrevScissor);
    target.viewport.copy(this.scratchPrevViewport);
    target.scissorTest = hadTargetScissorTest;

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
    const visiblePortals = this.visiblePortalsScratch;
    visiblePortals.length = 0;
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
    const atlasTiles = visiblePortals.length > 0
      ? this.preparePortalAtlas(visiblePortals, resolution)
      : this.atlasTileMap;
    if (visiblePortals.length === 0) atlasTiles.clear();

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

    // Hide portal surfaces once for the entire batch instead of restoring and
    // re-hiding every portal around each individual render.
    if (visiblePortals.length > 0) this.setPortalBatchGeometryVisible(portals, false);

    // PASS 2: Re-render portals visible to main camera at depth 0
    // Shows nested portal textures (from pass 1) and particles
    for (const portal of visiblePortals) {
      if (onBeforePortalRender && portal.destination) {
        onBeforePortalRender(portal, portal.destination.levelId);
      }
      
      this.renderPortal(portal, scene, resolution, portals, 0, atlasTiles.get(portal));
    }

    if (visiblePortals.length > 0) this.setPortalBatchGeometryVisible(portals, true);
    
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
   * Update particle visibility for all portals based on main camera frustum.
   * Enables particle updates only for portals that are relevant to the current view:
   * - Source portals visible to the main camera in the current level
   * - Optionally, portals in destination levels when the source portal is actively rendering
   *
   * Destination fan-out can be disabled for lower quality/perf modes where through-portal
   * particle animation is not required.
   */
  updateParticleVisibility(
    portals: Portal[],
    currentLevelId: number,
    includeDestinationFanOut = true
  ): void {
    const portalsNeedingUpdates = this.portalsNeedingParticleUpdates;
    portalsNeedingUpdates.clear();
    this.prepareMainFrustum();
    
    for (const portal of portals) {
      // Main camera can only directly see portals from the current shown level.
      if (portal.levelId !== currentLevelId) continue;
      if (!portal.areParticlesVisible()) continue;
      if (!this.isPortalVisible(portal, PORTAL_PARTICLE_VISIBILITY_MARGIN)) continue;

      portalsNeedingUpdates.add(portal);

      // Through-portal particle animation only matters when the source portal actually renders a view.
      // When shrunk/dormant, skip destination fan-out entirely.
      if (includeDestinationFanOut && portal.shouldRenderView() && portal.destination) {
        const destLevelId = portal.destination.levelId;
        for (const candidate of portals) {
          if (candidate.levelId !== destLevelId) continue;
          if (!candidate.areParticlesVisible()) continue;
          portalsNeedingUpdates.add(candidate);
        }
      }
    }
    
    // Enable only relevant portals; freeze everything else.
    for (const portal of portals) {
      portal.setParticleUpdatesEnabled(portalsNeedingUpdates.has(portal));
    }
  }

  private setPortalBatchGeometryVisible(portals: Portal[], visible: boolean): void {
    for (const portal of portals) {
      if (portal.mesh.visible !== visible) portal.mesh.visible = visible;
      if (portal.border.visible) portal.border.visible = false;

      if (visible) {
        const sparks = portal.getSparkSystem();
        const sparksVisible = portal.areParticlesVisible();
        if (sparks && sparks.visible !== sparksVisible) sparks.visible = sparksVisible;
      }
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
