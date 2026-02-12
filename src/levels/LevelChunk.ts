import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { Portal } from '../entities/Portal';
import type { PortalOptions } from '../entities/Portal';
import { Signpost } from '../entities/Signpost';
import { LEVEL_SPACING } from '../types';
import type { DeathPlaneConfig } from '../types';

/**
 * LevelChunk - Base class for level sections that can be loaded/unloaded
 */
export abstract class LevelChunk {
  readonly levelId: number;
  readonly origin: THREE.Vector3;

  protected objects: THREE.Object3D[] = [];
  protected bodies: RAPIER.RigidBody[] = [];
  protected portals: Portal[] = [];
  protected signposts: Signpost[] = [];
  protected isLoaded = false;
  protected isStreamingLoad = false;
  protected objectsRoot: THREE.Group | null = null;
  protected portalsRoot: THREE.Group | null = null;
  private buildSteps: Array<() => void> = [];
  private objectsVisibilityState: boolean | null = null;
  private portalsVisibilityState: boolean | null = null;
  private contentVersion = 0;
  
  // Death plane configuration - if set, player respawns when falling below threshold
  protected deathPlane: DeathPlaneConfig | null = null;

  constructor(levelId: number) {
    this.levelId = levelId;
    // Each level is offset along X axis
    this.origin = new THREE.Vector3(levelId * LEVEL_SPACING, 0, 0);
  }

  /**
   * Build level content - implemented by subclasses
   */
  protected abstract build(scene: THREE.Scene, world: RAPIER.World): void;

  /**
   * Load this level chunk into the scene
   */
  load(scene: THREE.Scene, world: RAPIER.World): void {
    this.loadWithOptions(scene, world, false);
  }

  /**
   * Load this level chunk into the scene, optionally streaming work across frames.
   */
  loadWithOptions(scene: THREE.Scene, world: RAPIER.World, streaming: boolean): void {
    if (this.isLoaded) return;

    this.buildSteps = [];
    this.objectsVisibilityState = null;
    this.portalsVisibilityState = null;
    this.ensureRootGroups(scene);
    this.build(scene, world);

    if (!streaming || this.buildSteps.length === 0) {
      this.flushBuildSteps();
      this.isStreamingLoad = false;
    } else {
      this.isStreamingLoad = true;
    }

    this.isLoaded = true;
  }

  /**
   * Execute queued build work for at most `budgetMs`.
   * Returns true when level load is fully complete.
   */
  processStreamingLoad(budgetMs: number): boolean {
    if (!this.isLoaded) return true;
    if (!this.isStreamingLoad) return true;

    const start = performance.now();
    while (this.buildSteps.length > 0) {
      const step = this.buildSteps.shift()!;
      step();

      if (performance.now() - start >= budgetMs) {
        break;
      }
    }

    if (this.buildSteps.length === 0) {
      this.isStreamingLoad = false;
      return true;
    }
    return false;
  }

  /**
   * Check whether this level is still streaming its build steps.
   */
  get loading(): boolean {
    return this.isStreamingLoad;
  }

  /**
   * Unload this level chunk from the scene
   */
  unload(scene: THREE.Scene, world: RAPIER.World): void {
    if (!this.isLoaded) return;

    // Remove Three.js objects
    for (const obj of this.objects) {
      obj.parent?.remove(obj);
      this.disposeObjectResources(obj);
    }

    // Remove physics bodies
    for (const body of this.bodies) {
      world.removeRigidBody(body);
    }

    // Remove portals (with physics cleanup)
    for (const portal of this.portals) {
      portal.dispose(scene, world);
    }

    // Remove signposts
    for (const signpost of this.signposts) {
      signpost.mesh.parent?.remove(signpost.mesh);
      signpost.dispose();
    }

    if (this.objectsRoot) {
      scene.remove(this.objectsRoot);
      this.objectsRoot.clear();
      this.objectsRoot = null;
    }
    if (this.portalsRoot) {
      scene.remove(this.portalsRoot);
      this.portalsRoot.clear();
      this.portalsRoot = null;
    }

    this.objects = [];
    this.bodies = [];
    this.portals = [];
    this.signposts = [];
    this.isLoaded = false;
    this.isStreamingLoad = false;
    this.buildSteps = [];
    this.objectsVisibilityState = null;
    this.portalsVisibilityState = null;
    this.contentVersion++;
  }

  /**
   * Get all portals in this level
   */
  getPortals(): Portal[] {
    return this.portals;
  }

  /**
   * Set visibility of all objects in this level (for GPU culling optimization)
   * This hides/shows geometry but not portals (portals handled separately)
   */
  setObjectsVisible(visible: boolean): void {
    if (!this.beginObjectsVisibilityUpdate(visible)) return;
    if (this.objectsRoot) this.objectsRoot.visible = visible;
  }

  /**
   * Set visibility of all portals in this level
   * Note: border.visible is NOT changed here - it's managed by PortalRenderer
   * (borders are only shown when viewing through other portals)
   */
  setPortalsVisible(visible: boolean): void {
    if (!this.beginPortalsVisibilityUpdate(visible)) return;
    if (this.portalsRoot) this.portalsRoot.visible = visible;
    for (const portal of this.portals) {
      // Don't touch mesh/border visibility here - managed by PortalRenderer.
      // Respect the portal's particle visibility flag (debug toggle).
      const sparkSystem = portal.getSparkSystem();
      if (sparkSystem) sparkSystem.visible = visible && portal.areParticlesVisible();
    }
  }

  /**
   * Check if level is currently loaded
   */
  get loaded(): boolean {
    return this.isLoaded;
  }

  /**
   * Queue a build step for streaming load. If level is loaded synchronously,
   * queued steps are flushed immediately at end of load.
   */
  protected enqueueBuildStep(step: () => void): void {
    this.buildSteps.push(step);
  }

  /**
   * Execute all queued build steps immediately.
   */
  private flushBuildSteps(): void {
    while (this.buildSteps.length > 0) {
      const step = this.buildSteps.shift()!;
      step();
    }
  }

  /**
   * Helper to add a mesh and track it
   */
  protected addMesh(scene: THREE.Scene, mesh: THREE.Mesh): void {
    this.addObject(scene, mesh);
  }

  /**
   * Helper to add and track a scene object under this level's object root.
   */
  protected addObject(scene: THREE.Scene, object: THREE.Object3D): void {
    if (this.objectsVisibilityState !== null) {
      object.visible = this.objectsVisibilityState;
    }
    this.getObjectsRoot(scene).add(object);
    this.objects.push(object);
    this.contentVersion++;
  }

  /**
   * Attach an object to this level's root without tracking/disposal bookkeeping.
   * Useful for level-local temporary visuals with custom lifecycle handling.
   */
  protected attachToObjectsRoot(scene: THREE.Scene, object: THREE.Object3D): void {
    if (this.objectsVisibilityState !== null) {
      object.visible = this.objectsVisibilityState;
    }
    this.getObjectsRoot(scene).add(object);
    this.contentVersion++;
  }

  /**
   * Helper to track a physics body
   */
  protected addBody(body: RAPIER.RigidBody): void {
    this.bodies.push(body);
  }

  /**
   * Helper to create and track a portal with physics collider
   * @param destinationLevelId - For cross-level portals, specify the target level ID
   */
  protected addPortal(
    scene: THREE.Scene,
    world: RAPIER.World,
    localPosition: THREE.Vector3,
    rotation: THREE.Euler,
    color: number,
    options?: PortalOptions
  ): Portal {
    const worldPosition = localPosition.clone().add(this.origin);
    const portal = new Portal(
      scene,
      worldPosition,
      rotation,
      color,
      this.levelId,
      options,
      this.getPortalsRoot(scene)
    );
    if (this.portalsVisibilityState !== null) {
      const sparkSystem = portal.getSparkSystem();
      if (sparkSystem) sparkSystem.visible = this.portalsVisibilityState && portal.areParticlesVisible();
    }
    portal.createCollider(world); // Create physics collision for border
    this.portals.push(portal);
    this.contentVersion++;
    return portal;
  }

  /**
   * Get all destination level IDs that this level's portals connect to
   */
  getLinkedLevelIds(): number[] {
    const linkedIds = new Set<number>();
    for (const portal of this.portals) {
      if (portal.destinationLevelId !== null) {
        linkedIds.add(portal.destinationLevelId);
      }
    }
    return Array.from(linkedIds);
  }

  /**
   * Get death plane configuration for this level (null if no death plane)
   */
  getDeathPlane(): DeathPlaneConfig | null {
    return this.deathPlane;
  }

  /**
   * Get all signposts in this level
   */
  getSignposts(): Signpost[] {
    return this.signposts;
  }

  /**
   * Handle resolution change - override in subclasses that use LineMaterial
   * LineMaterial requires screen resolution for proper line width calculation
   * Base implementation handles signposts; subclasses should call super.onResize()
   */
  onResize(width: number, height: number): void {
    // Update signpost line materials
    for (const signpost of this.signposts) {
      signpost.onResize(width, height);
    }
  }

  /**
   * Set minPixelWidthScale for all PerspectiveLineMaterials
   * Used during portal rendering to scale line thickness appropriately
   * Base implementation handles signposts; subclasses should call super.setMinPixelWidthScale()
   */
  setMinPixelWidthScale(scale: number): void {
    // Update signpost line materials
    for (const signpost of this.signposts) {
      signpost.setMinPixelWidthScale(scale);
    }
  }

  /**
   * Get count of LineMaterials in this level (for debugging)
   * Override in subclasses that use LineMaterial
   */
  getLineMaterialCount(): number {
    return 0; // Default: no line materials
  }

  /**
   * Returns true only when object visibility state changed.
   * Subclasses overriding setObjectsVisible should use this guard first.
   */
  protected beginObjectsVisibilityUpdate(visible: boolean): boolean {
    if (this.objectsVisibilityState === visible) return false;
    this.objectsVisibilityState = visible;
    return true;
  }

  /**
   * Returns true only when portal visibility state changed.
   */
  protected beginPortalsVisibilityUpdate(visible: boolean): boolean {
    if (this.portalsVisibilityState === visible) return false;
    this.portalsVisibilityState = visible;
    return true;
  }

  /**
   * Helper to add a signpost
   */
  protected addSignpost(
    scene: THREE.Scene,
    localPosition: THREE.Vector3,
    message: string,
    options?: { accentColor?: number; triggerRadius?: number }
  ): Signpost {
    const worldPosition = localPosition.clone().add(this.origin);
    const signpost = new Signpost(worldPosition, message, options);
    if (this.objectsVisibilityState !== null) {
      signpost.mesh.visible = this.objectsVisibilityState;
    }
    this.getObjectsRoot(scene).add(signpost.mesh);
    this.signposts.push(signpost);
    this.contentVersion++;
    return signpost;
  }

  private ensureRootGroups(scene: THREE.Scene): void {
    const objectsRoot = this.getObjectsRoot(scene);
    objectsRoot.visible = this.objectsVisibilityState ?? true;

    const portalsRoot = this.getPortalsRoot(scene);
    portalsRoot.visible = this.portalsVisibilityState ?? true;
  }

  private getObjectsRoot(scene: THREE.Scene): THREE.Group {
    if (this.objectsRoot) return this.objectsRoot;
    const root = new THREE.Group();
    root.name = `Level${this.levelId}_Objects`;
    scene.add(root);
    this.objectsRoot = root;
    return root;
  }

  private getPortalsRoot(scene: THREE.Scene): THREE.Group {
    if (this.portalsRoot) return this.portalsRoot;
    const root = new THREE.Group();
    root.name = `Level${this.levelId}_Portals`;
    scene.add(root);
    this.portalsRoot = root;
    return root;
  }

  private disposeObjectResources(root: THREE.Object3D): void {
    root.traverse((obj) => {
      const meshLike = obj as THREE.Object3D & {
        geometry?: { dispose: () => void };
        material?: THREE.Material | THREE.Material[];
      };
      meshLike.geometry?.dispose();
      if (Array.isArray(meshLike.material)) {
        for (const mat of meshLike.material) mat.dispose();
      } else {
        meshLike.material?.dispose();
      }
    });
  }

  /**
   * Get root scene objects tracked by this level.
   * Callers may traverse these to build filtered runtime indices.
   */
  getObjects(): THREE.Object3D[] {
    return this.objects;
  }

  /**
   * Monotonic content version for cache invalidation when objects are added/removed.
   */
  getContentVersion(): number {
    return this.contentVersion;
  }

  /**
   * Shift this level chunk and all loaded runtime state by a world offset.
   * Keeps local-level relationships intact while re-centering world coordinates.
   */
  applyWorldOffset(offset: THREE.Vector3): void {
    this.origin.add(offset);

    if (!this.isLoaded) return;

    // Shift all level-owned scene roots (includes tracked and untracked attachments).
    if (this.objectsRoot) {
      for (const child of this.objectsRoot.children) {
        child.position.add(offset);
      }
    }

    // Keep signpost trigger positions aligned with their shifted meshes.
    for (const signpost of this.signposts) {
      signpost.position.add(offset);
    }

    // Shift all level-owned physics bodies.
    for (const body of this.bodies) {
      const t = body.translation();
      body.setTranslation({
        x: t.x + offset.x,
        y: t.y + offset.y,
        z: t.z + offset.z,
      }, true);
    }

    // Portals own additional runtime state (camera, particles, border body).
    for (const portal of this.portals) {
      portal.applyWorldOffset(offset);
    }
  }

  /**
   * Helper to create ground plane with physics
   */
  protected createGround(
    scene: THREE.Scene,
    world: RAPIER.World,
    size: number = 100,
    color: number = 0x040404
  ): void {
    // Visual ground
    const groundGeo = new THREE.PlaneGeometry(size, size);
    const groundMat = new THREE.MeshBasicMaterial({ color });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.copy(this.origin);
    this.addMesh(scene, ground);

    // Physics ground
    const bodyDesc = RAPIER.RigidBodyDesc.fixed()
      .setTranslation(this.origin.x, this.origin.y, this.origin.z);
    const body = world.createRigidBody(bodyDesc);
    const colliderDesc = RAPIER.ColliderDesc.cuboid(size / 2, 0.1, size / 2);
    world.createCollider(colliderDesc, body);
    this.addBody(body);
  }

  /**
   * Helper to create a box with physics collision
   */
  protected createBox(
    scene: THREE.Scene,
    world: RAPIER.World,
    localPosition: THREE.Vector3,
    size: THREE.Vector3,
    color: number,
    rotation?: THREE.Euler
  ): THREE.Mesh {
    const worldPos = localPosition.clone().add(this.origin);

    // Visual box
    const geo = new THREE.BoxGeometry(size.x, size.y, size.z);
    const mat = new THREE.MeshBasicMaterial({ color });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(worldPos);
    if (rotation) mesh.rotation.copy(rotation);
    this.addMesh(scene, mesh);

    // Physics body
    const bodyDesc = RAPIER.RigidBodyDesc.fixed()
      .setTranslation(worldPos.x, worldPos.y, worldPos.z);
    if (rotation) {
      const quat = new THREE.Quaternion().setFromEuler(rotation);
      bodyDesc.setRotation({ x: quat.x, y: quat.y, z: quat.z, w: quat.w });
    }
    const body = world.createRigidBody(bodyDesc);
    const colliderDesc = RAPIER.ColliderDesc.cuboid(size.x / 2, size.y / 2, size.z / 2);
    world.createCollider(colliderDesc, body);
    this.addBody(body);

    return mesh;
  }

  /**
   * Helper to create a cylinder with physics collision
   */
  protected createCylinder(
    scene: THREE.Scene,
    world: RAPIER.World,
    localPosition: THREE.Vector3,
    radius: number,
    height: number,
    color: number
  ): THREE.Mesh {
    const worldPos = localPosition.clone().add(this.origin);

    // Visual cylinder
    const geo = new THREE.CylinderGeometry(radius, radius, height, 16);
    const mat = new THREE.MeshBasicMaterial({ color });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(worldPos);
    this.addMesh(scene, mesh);

    // Physics body (cylinder collider)
    const bodyDesc = RAPIER.RigidBodyDesc.fixed()
      .setTranslation(worldPos.x, worldPos.y, worldPos.z);
    const body = world.createRigidBody(bodyDesc);
    const colliderDesc = RAPIER.ColliderDesc.cylinder(height / 2, radius);
    world.createCollider(colliderDesc, body);
    this.addBody(body);

    return mesh;
  }
}
