import * as THREE from 'three';
import { Portal } from '../entities/Portal';

const PORTAL_RENDER_VISIBILITY_MARGIN = 0.35;
const PORTAL_PARTICLE_VISIBILITY_MARGIN = 4;
const PORTAL_BOUNDS_PADDING_PX = 24;

interface ScreenBounds {
  minNdcX: number;
  maxNdcX: number;
  minNdcY: number;
  maxNdcY: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

interface MaterialStencilState {
  material: THREE.Material;
  stencilWrite: boolean;
  stencilWriteMask: number;
  stencilFunc: THREE.StencilFunc;
  stencilRef: number;
  stencilFuncMask: number;
  stencilFail: THREE.StencilOp;
  stencilZFail: THREE.StencilOp;
  stencilZPass: THREE.StencilOp;
}

/** Renders portal destinations directly into the active framebuffer via stencil. */
export class PortalRenderer {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly mainCamera: THREE.PerspectiveCamera;
  private readonly frustum = new THREE.Frustum();
  private readonly projScreenMatrix = new THREE.Matrix4();
  private readonly mainVisibilitySphere = new THREE.Sphere();
  private readonly portalViewFrustum = new THREE.Frustum();
  private readonly portalViewProjMatrix = new THREE.Matrix4();
  private readonly portalVisibilitySphere = new THREE.Sphere();
  private readonly visiblePortalsScratch: Portal[] = [];
  private readonly portalsNeedingParticleUpdates = new Set<Portal>();
  private readonly previousScissor = new THREE.Vector4();
  private readonly renderViewport = new THREE.Vector4();
  private readonly scratchWorldCenter = new THREE.Vector3();
  private readonly scratchViewCenter = new THREE.Vector3();
  private readonly scratchProjectedCenter = new THREE.Vector3();
  private readonly scratchWorldScale = new THREE.Vector3();
  private readonly scratchBoundingSphere = new THREE.Sphere();
  private readonly apertureCulledObjects: THREE.Object3D[] = [];

  private readonly portalFlipQuat = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 1, 0),
    Math.PI
  );
  private readonly scratchSrcQuat = new THREE.Quaternion();
  private readonly scratchSrcQuatInv = new THREE.Quaternion();
  private readonly scratchRelQuat = new THREE.Quaternion();
  private readonly scratchDstQuat = new THREE.Quaternion();
  private readonly scratchExitRelQuat = new THREE.Quaternion();
  private readonly scratchExitQuat = new THREE.Quaternion();
  private readonly scratchRelPos = new THREE.Vector3();
  private readonly scratchExitPos = new THREE.Vector3();
  private readonly scratchSrcNormal = new THREE.Vector3();
  private readonly scratchCamToSrcPortal = new THREE.Vector3();
  private readonly scratchClipPortalNormal = new THREE.Vector3();
  private readonly scratchClipPlane = new THREE.Plane();
  private readonly scratchClipPlaneView = new THREE.Plane();
  private readonly scratchClipVec = new THREE.Vector4();
  private readonly scratchProjectionElements = new Float32Array(16);

  private readonly stencilMaterialStates: MaterialStencilState[] = [];
  private readonly stencilMaterialsSeen = new Set<THREE.Material>();
  private readonly stencilMaskScene = new THREE.Scene();
  private readonly stencilMaskMesh: THREE.Mesh;
  private readonly stencilMaskMaterial: THREE.MeshBasicMaterial;
  private readonly stencilDepthScene = new THREE.Scene();
  private readonly stencilDepthCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly stencilDepthMaterial: THREE.ShaderMaterial;

  constructor(
    renderer: THREE.WebGLRenderer,
    mainCamera: THREE.PerspectiveCamera
  ) {
    this.renderer = renderer;
    this.mainCamera = mainCamera;
    this.stencilMaskMaterial = new THREE.MeshBasicMaterial({
      colorWrite: false,
      depthTest: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      stencilWrite: true,
      stencilWriteMask: 0xff,
      stencilFunc: THREE.AlwaysStencilFunc,
      stencilRef: 1,
      stencilFuncMask: 0xff,
      stencilFail: THREE.KeepStencilOp,
      stencilZFail: THREE.KeepStencilOp,
      stencilZPass: THREE.ReplaceStencilOp,
    });
    this.stencilMaskMesh = new THREE.Mesh(new THREE.BufferGeometry(), this.stencilMaskMaterial);
    this.stencilMaskMesh.matrixAutoUpdate = false;
    this.stencilMaskScene.add(this.stencilMaskMesh);

    this.stencilDepthMaterial = new THREE.ShaderMaterial({
      uniforms: { clearColor: { value: new THREE.Color(0x111111) } },
      vertexShader: `
        void main() {
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 clearColor;
        void main() {
          gl_FragColor = vec4(clearColor, 1.0);
          #include <colorspace_fragment>
          gl_FragDepth = 1.0;
        }
      `,
      depthTest: true,
      depthFunc: THREE.AlwaysDepth,
      depthWrite: true,
      stencilWrite: true,
      stencilWriteMask: 0x00,
      stencilFunc: THREE.EqualStencilFunc,
      stencilRef: 1,
      stencilFuncMask: 0xff,
      stencilFail: THREE.KeepStencilOp,
      stencilZFail: THREE.KeepStencilOp,
      stencilZPass: THREE.KeepStencilOp,
    });
    this.stencilDepthScene.add(new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      this.stencilDepthMaterial
    ));
  }

  renderDirectAll(
    portals: Portal[],
    scene: THREE.Scene,
    currentLevelId: number,
    onBeforePortalRender?: (sourcePortal: Portal, destLevelId: number) => void,
    onAfterAllPortals?: () => void
  ): void {
    const visiblePortals = this.collectVisiblePortals(portals, currentLevelId);
    this.setPortalGeometryVisible(portals, false);

    const previousAutoClear = this.renderer.autoClear;
    const previousBackground = scene.background;
    this.renderer.autoClear = true;
    this.renderer.render(scene, this.mainCamera);
    this.renderer.autoClear = false;

    if (previousBackground instanceof THREE.Color) {
      this.stencilDepthMaterial.uniforms.clearColor.value.copy(previousBackground);
    }
    scene.background = null;
    const previousScissorTest = this.renderer.getScissorTest();
    this.renderer.getScissor(this.previousScissor);
    // Render targets can have a different viewport from the canvas. Use the
    // active framebuffer viewport, then convert its physical pixels back to
    // logical pixels because WebGLRenderer.setScissor() applies DPR itself.
    this.renderer.getCurrentViewport(this.renderViewport);
    this.renderViewport.multiplyScalar(1 / this.renderer.getPixelRatio());

    for (let portalIndex = 0; portalIndex < visiblePortals.length; portalIndex++) {
      const portal = visiblePortals[portalIndex];
      const destination = portal.destination!;
      const bounds = this.getPortalScreenBounds(portal);
      if (!bounds) continue;

      // The base render starts with stencil zero. Give each aperture its own
      // reference so portals do not require full-buffer clears between passes.
      if (portalIndex >= 255) {
        this.renderer.clear(false, false, true);
      }
      const stencilRef = (portalIndex % 255) + 1;
      this.renderer.setScissor(bounds.x, bounds.y, bounds.width, bounds.height);
      this.renderer.setScissorTest(true);
      this.renderStencilMask(portal, stencilRef);
      this.stencilDepthMaterial.stencilRef = stencilRef;
      this.renderer.render(this.stencilDepthScene, this.stencilDepthCamera);

      if (onBeforePortalRender) onBeforePortalRender(portal, destination.levelId);
      const portalCamera = this.updatePortalCamera(portal);
      this.updatePortalViewParticleVisibility(destination, portals, portalCamera);
      destination.hideExcludedObjects();
      this.cullOutsidePortalAperture(scene, portalCamera, bounds);
      this.enableStencilTestForVisibleMaterials(scene, stencilRef);
      this.renderer.render(scene, portalCamera);
      this.restoreStencilMaterials();
      this.restoreApertureCulledObjects();
      destination.showExcludedObjects();
    }
    this.renderer.setScissor(this.previousScissor);
    this.renderer.setScissorTest(previousScissorTest);
    scene.background = previousBackground;
    this.renderer.autoClear = previousAutoClear;
    this.setPortalGeometryVisible(portals, true);
    if (onAfterAllPortals) onAfterAllPortals();
  }

  getVisiblePortalCount(portals: Portal[], currentLevelId: number): number {
    return this.collectVisiblePortals(portals, currentLevelId).length;
  }

  updateParticleVisibility(
    portals: Portal[],
    currentLevelId: number,
    includeDestinationFanOut = true
  ): void {
    const portalsNeedingUpdates = this.portalsNeedingParticleUpdates;
    portalsNeedingUpdates.clear();
    this.prepareMainFrustum();

    for (const portal of portals) {
      if (portal.levelId !== currentLevelId || !portal.areParticlesVisible()) continue;
      if (!this.isPortalVisible(portal, PORTAL_PARTICLE_VISIBILITY_MARGIN)) continue;
      portalsNeedingUpdates.add(portal);

      if (includeDestinationFanOut && portal.shouldRenderView() && portal.destination) {
        const destinationLevelId = portal.destination.levelId;
        for (const candidate of portals) {
          if (candidate.levelId === destinationLevelId && candidate.areParticlesVisible()) {
            portalsNeedingUpdates.add(candidate);
          }
        }
      }
    }

    for (const portal of portals) {
      portal.setParticleUpdatesEnabled(portalsNeedingUpdates.has(portal));
    }
  }

  private collectVisiblePortals(portals: Portal[], currentLevelId: number): Portal[] {
    const visible = this.visiblePortalsScratch;
    visible.length = 0;
    this.prepareMainFrustum();
    for (const portal of portals) {
      if (!portal.destination || !portal.shouldRenderView()) continue;
      if (portal.levelId !== currentLevelId) continue;
      if (!this.isPortalVisible(portal, PORTAL_RENDER_VISIBILITY_MARGIN)) continue;
      visible.push(portal);
    }
    return visible;
  }

  private prepareMainFrustum(): void {
    this.mainCamera.updateMatrixWorld();
    this.projScreenMatrix.multiplyMatrices(
      this.mainCamera.projectionMatrix,
      this.mainCamera.matrixWorldInverse
    );
    this.frustum.setFromProjectionMatrix(this.projScreenMatrix);
  }

  private isPortalVisible(portal: Portal, margin: number): boolean {
    this.mainVisibilitySphere.center.copy(portal.mesh.position);
    this.mainVisibilitySphere.radius = portal.radius + margin;
    return this.frustum.intersectsSphere(this.mainVisibilitySphere);
  }

  private renderStencilMask(portal: Portal, stencilRef: number): void {
    portal.mesh.updateMatrixWorld(true);
    this.stencilMaskMaterial.stencilRef = stencilRef;
    this.stencilMaskMesh.geometry = portal.mesh.geometry;
    this.stencilMaskMesh.matrix.copy(portal.mesh.matrixWorld);
    this.stencilMaskMesh.matrixWorld.copy(portal.mesh.matrixWorld);
    this.stencilMaskMesh.matrixWorldNeedsUpdate = true;
    this.renderer.render(this.stencilMaskScene, this.mainCamera);
  }

  private getPortalScreenBounds(portal: Portal): ScreenBounds | null {
    portal.mesh.updateMatrixWorld(true);
    this.mainCamera.updateMatrixWorld(true);
    portal.mesh.getWorldPosition(this.scratchWorldCenter);
    portal.mesh.getWorldScale(this.scratchWorldScale);
    const radius = portal.radius * Math.max(
      Math.abs(this.scratchWorldScale.x),
      Math.abs(this.scratchWorldScale.y),
      Math.abs(this.scratchWorldScale.z)
    );
    const ndc = this.projectSphereToNdc(
      this.scratchWorldCenter,
      radius,
      this.mainCamera,
      true
    );
    if (!ndc) return null;

    const viewportWidth = this.renderViewport.z;
    const viewportHeight = this.renderViewport.w;
    const padX = (PORTAL_BOUNDS_PADDING_PX * 2) / viewportWidth;
    const padY = (PORTAL_BOUNDS_PADDING_PX * 2) / viewportHeight;
    const minNdcX = Math.max(-1, ndc.minX - padX);
    const maxNdcX = Math.min(1, ndc.maxX + padX);
    const minNdcY = Math.max(-1, ndc.minY - padY);
    const maxNdcY = Math.min(1, ndc.maxY + padY);
    if (maxNdcX <= minNdcX || maxNdcY <= minNdcY) return null;

    const x = this.renderViewport.x
      + Math.floor((minNdcX * 0.5 + 0.5) * viewportWidth);
    const y = this.renderViewport.y
      + Math.floor((minNdcY * 0.5 + 0.5) * viewportHeight);
    const maxPixelX = this.renderViewport.x
      + Math.ceil((maxNdcX * 0.5 + 0.5) * viewportWidth);
    const maxPixelY = this.renderViewport.y
      + Math.ceil((maxNdcY * 0.5 + 0.5) * viewportHeight);
    return {
      minNdcX,
      maxNdcX,
      minNdcY,
      maxNdcY,
      x,
      y,
      width: Math.max(1, maxPixelX - x),
      height: Math.max(1, maxPixelY - y),
    };
  }

  private projectSphereToNdc(
    worldCenter: THREE.Vector3,
    radius: number,
    camera: THREE.PerspectiveCamera,
    rejectOutsideViewport: boolean
  ): { minX: number; maxX: number; minY: number; maxY: number } | null {
    this.scratchViewCenter.copy(worldCenter).applyMatrix4(camera.matrixWorldInverse);
    const depth = -this.scratchViewCenter.z;
    if (depth + radius <= camera.near) return null;

    // A sphere crossing the camera/near plane can cover an arbitrarily large
    // portion of the viewport. Full-screen bounds are the safe fallback.
    if (depth <= radius + camera.near) {
      return { minX: -1, maxX: 1, minY: -1, maxY: 1 };
    }

    this.scratchProjectedCenter.copy(worldCenter).project(camera);
    const nearestDepth = Math.max(camera.near, depth - radius);
    const projection = camera.projectionMatrix.elements;
    const extentX = Math.abs(projection[0]) * radius / nearestDepth;
    const extentY = Math.abs(projection[5]) * radius / nearestDepth;
    const minX = this.scratchProjectedCenter.x - extentX;
    const maxX = this.scratchProjectedCenter.x + extentX;
    const minY = this.scratchProjectedCenter.y - extentY;
    const maxY = this.scratchProjectedCenter.y + extentY;
    if (
      rejectOutsideViewport
      && (maxX < -1 || minX > 1 || maxY < -1 || minY > 1)
    ) return null;
    return { minX, maxX, minY, maxY };
  }

  private cullOutsidePortalAperture(
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    aperture: ScreenBounds
  ): void {
    this.apertureCulledObjects.length = 0;
    scene.traverseVisible((object) => {
      const renderable = object as THREE.Object3D & {
        geometry?: THREE.BufferGeometry;
        material?: THREE.Material | THREE.Material[];
        boundingSphere?: THREE.Sphere | null;
        computeBoundingSphere?: () => void;
      };
      if (!renderable.geometry || !object.frustumCulled || object.children.length > 0) return;
      const materials = Array.isArray(renderable.material)
        ? renderable.material
        : renderable.material ? [renderable.material] : [];
      if (materials.some(material => material.type === 'LineMaterial')) return;

      if (renderable.boundingSphere === null && renderable.computeBoundingSphere) {
        renderable.computeBoundingSphere();
      }
      let sourceSphere = renderable.boundingSphere;
      if (!sourceSphere) {
        if (!renderable.geometry.boundingSphere) renderable.geometry.computeBoundingSphere();
        sourceSphere = renderable.geometry.boundingSphere;
      }
      if (!sourceSphere) return;

      this.scratchBoundingSphere.copy(sourceSphere).applyMatrix4(object.matrixWorld);
      const bounds = this.projectSphereToNdc(
        this.scratchBoundingSphere.center,
        this.scratchBoundingSphere.radius,
        camera,
        false
      );
      // Null can mean fully outside or behind the near plane. Leave ambiguous
      // cases to Three's normal frustum culling rather than risking a false cut.
      if (!bounds) return;
      if (
        bounds.maxX < aperture.minNdcX
        || bounds.minX > aperture.maxNdcX
        || bounds.maxY < aperture.minNdcY
        || bounds.minY > aperture.maxNdcY
      ) {
        object.visible = false;
        this.apertureCulledObjects.push(object);
      }
    });
  }

  private restoreApertureCulledObjects(): void {
    for (const object of this.apertureCulledObjects) object.visible = true;
    this.apertureCulledObjects.length = 0;
  }

  private updatePortalCamera(portal: Portal): THREE.PerspectiveCamera {
    const destination = portal.destination!;
    const camera = portal.camera;
    portal.mesh.updateMatrixWorld(true);
    destination.mesh.updateMatrixWorld(true);
    this.mainCamera.updateMatrixWorld(true);

    const sourcePosition = portal.mesh.position;
    portal.mesh.getWorldQuaternion(this.scratchSrcQuat);
    this.scratchSrcQuatInv.copy(this.scratchSrcQuat).invert();
    this.scratchRelPos
      .copy(this.mainCamera.position)
      .sub(sourcePosition)
      .applyQuaternion(this.scratchSrcQuatInv);
    this.scratchRelQuat.copy(this.scratchSrcQuatInv).multiply(this.mainCamera.quaternion);

    const destinationPosition = destination.mesh.position;
    destination.mesh.getWorldQuaternion(this.scratchDstQuat);
    this.scratchRelPos.x = -this.scratchRelPos.x;
    this.scratchRelPos.z = -this.scratchRelPos.z;
    this.scratchExitRelQuat.copy(this.portalFlipQuat).multiply(this.scratchRelQuat);
    this.scratchExitPos
      .copy(this.scratchRelPos)
      .applyQuaternion(this.scratchDstQuat)
      .add(destinationPosition);
    this.scratchExitQuat.copy(this.scratchDstQuat).multiply(this.scratchExitRelQuat);

    camera.position.copy(this.scratchExitPos);
    camera.quaternion.copy(this.scratchExitQuat);
    camera.fov = this.mainCamera.fov;
    camera.aspect = this.mainCamera.aspect;
    camera.near = this.mainCamera.near;
    camera.far = this.mainCamera.far;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);

    this.scratchSrcNormal.set(0, 0, 1).applyQuaternion(this.scratchSrcQuat);
    this.scratchCamToSrcPortal.copy(sourcePosition).sub(this.mainCamera.position);
    const distance = Math.abs(this.scratchCamToSrcPortal.dot(this.scratchSrcNormal));
    if (distance > 3) {
      this.applyObliqueClipping(camera, destinationPosition, this.scratchDstQuat);
    }
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    return camera;
  }

  private applyObliqueClipping(
    camera: THREE.PerspectiveCamera,
    portalPosition: THREE.Vector3,
    portalQuaternion: THREE.Quaternion
  ): void {
    const portalNormal = this.scratchClipPortalNormal
      .set(0, 0, 1)
      .applyQuaternion(portalQuaternion);
    this.scratchClipPlane.setFromNormalAndCoplanarPoint(portalNormal, portalPosition);
    this.scratchClipPlaneView
      .copy(this.scratchClipPlane)
      .applyMatrix4(camera.matrixWorldInverse);
    const clip = this.scratchClipVec.set(
      this.scratchClipPlaneView.normal.x,
      this.scratchClipPlaneView.normal.y,
      this.scratchClipPlaneView.normal.z,
      this.scratchClipPlaneView.constant
    );

    const projection = this.scratchProjectionElements;
    projection.set(camera.projectionMatrix.elements);
    const qx = (Math.sign(clip.x) + projection[8]) / projection[0];
    const qy = (Math.sign(clip.y) + projection[9]) / projection[5];
    const qz = -1;
    const qw = (1 + projection[10]) / projection[14];
    const dot = clip.x * qx + clip.y * qy + clip.z * qz + clip.w * qw;
    if (Math.abs(dot) <= 0.0001) return;

    const scale = 2 / dot;
    projection[2] = clip.x * scale;
    projection[6] = clip.y * scale;
    projection[10] = clip.z * scale + 1;
    projection[14] = clip.w * scale;
    camera.projectionMatrix.fromArray(projection);
  }

  private updatePortalViewParticleVisibility(
    destination: Portal,
    portals: Portal[],
    camera: THREE.PerspectiveCamera
  ): void {
    this.portalViewProjMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.portalViewFrustum.setFromProjectionMatrix(this.portalViewProjMatrix);
    for (const portal of portals) {
      let visible = portal !== destination && portal.areParticlesVisible();
      if (visible) {
        this.portalVisibilitySphere.center.copy(portal.mesh.position);
        this.portalVisibilitySphere.radius = portal.radius + PORTAL_PARTICLE_VISIBILITY_MARGIN;
        visible = this.portalViewFrustum.intersectsSphere(this.portalVisibilitySphere);
      }
      const sparks = portal.getSparkSystem();
      if (sparks && sparks.visible !== visible) sparks.visible = visible;
    }
  }

  private enableStencilTestForVisibleMaterials(scene: THREE.Scene, stencilRef: number): void {
    this.stencilMaterialStates.length = 0;
    this.stencilMaterialsSeen.clear();
    scene.traverseVisible((object) => {
      const materialValue = (object as THREE.Object3D & {
        material?: THREE.Material | THREE.Material[];
      }).material;
      if (!materialValue) return;
      const materials = Array.isArray(materialValue) ? materialValue : [materialValue];
      for (const material of materials) {
        if (this.stencilMaterialsSeen.has(material)) continue;
        this.stencilMaterialsSeen.add(material);
        this.stencilMaterialStates.push({
          material,
          stencilWrite: material.stencilWrite,
          stencilWriteMask: material.stencilWriteMask,
          stencilFunc: material.stencilFunc,
          stencilRef: material.stencilRef,
          stencilFuncMask: material.stencilFuncMask,
          stencilFail: material.stencilFail,
          stencilZFail: material.stencilZFail,
          stencilZPass: material.stencilZPass,
        });
        material.stencilWrite = true;
        material.stencilWriteMask = 0;
        material.stencilFunc = THREE.EqualStencilFunc;
        material.stencilRef = stencilRef;
        material.stencilFuncMask = 0xff;
        material.stencilFail = THREE.KeepStencilOp;
        material.stencilZFail = THREE.KeepStencilOp;
        material.stencilZPass = THREE.KeepStencilOp;
      }
    });
  }

  private restoreStencilMaterials(): void {
    for (const state of this.stencilMaterialStates) {
      const material = state.material;
      material.stencilWrite = state.stencilWrite;
      material.stencilWriteMask = state.stencilWriteMask;
      material.stencilFunc = state.stencilFunc;
      material.stencilRef = state.stencilRef;
      material.stencilFuncMask = state.stencilFuncMask;
      material.stencilFail = state.stencilFail;
      material.stencilZFail = state.stencilZFail;
      material.stencilZPass = state.stencilZPass;
    }
    this.stencilMaterialStates.length = 0;
    this.stencilMaterialsSeen.clear();
  }

  private setPortalGeometryVisible(portals: Portal[], visible: boolean): void {
    for (const portal of portals) {
      portal.mesh.visible = visible;
      portal.border.visible = false;
      if (visible) {
        const sparks = portal.getSparkSystem();
        if (sparks) sparks.visible = portal.areParticlesVisible();
      }
    }
  }
}
