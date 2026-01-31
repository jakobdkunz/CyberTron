import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { InputManager } from './InputManager';
import { LevelManager } from './LevelManager';
import { Player } from '../entities/Player';
import { Portal } from '../entities/Portal';
import { PortalRenderer } from '../rendering/PortalRenderer';
import { GrappleSystem } from '../systems/GrappleSystem';
import { Level5 } from '../levels/Level5';
import { GRAVITY, PLAYER_HEIGHT } from '../types';
import { ditherVertexShader, ditherFragmentShader } from '../rendering/shaders';

/**
 * Game - Main game class owning single scene and physics world
 */
export class Game {
  scene: THREE.Scene;
  world: RAPIER.World;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  
  input: InputManager;
  player: Player;
  levelManager: LevelManager;
  portalRenderer: PortalRenderer;
  grappleSystem: GrappleSystem;
  
  private hud: HTMLElement;
  private doubleJumpIndicator: HTMLElement;
  private grappleIndicator: HTMLElement;
  private slowdownOverlay: HTMLElement;
  private running = false;
  private wasLeftMouseDown = false; // Track previous frame state for grapple
  
  // Slowdown mechanic
  private isSlowdown = false;
  private readonly SLOWDOWN_FACTOR = 0.3; // Game runs at 30% speed
  private readonly SLOWDOWN_RANGE_MULTIPLIER = 1.5; // 50% extended grapple range

  // FPS tracking
  private lastFrameTime = performance.now();
  private frameCount = 0;
  private fps = 0;
  private fpsUpdateAccum = 0;

  // Performance profiling
  private perfStats = {
    physics: 0,
    portalRender: 0,
    mainRender: 0,
    particles: 0,
    total: 0,
  };
  private showPerfStats = false;

  // Anti-aliasing toggle
  private aaEnabled = true;

  // Resolution scaling options
  private readonly RESOLUTION_OPTIONS = [
    { label: '0.5x', scale: 0.5 },
    { label: '0.75x', scale: 0.75 },
    { label: '1x', scale: 1.0 },
    { label: '1.5x', scale: 1.5 },
    { label: 'Native', scale: -1 }, // -1 means use devicePixelRatio
  ];
  private resolutionIndex = 2; // Default to 1x

  // Post-processing for dithering (reduces color banding)
  private mainRenderTarget: THREE.WebGLRenderTarget = null!;
  private ditherScene: THREE.Scene = null!;
  private ditherCamera: THREE.OrthographicCamera = null!;
  private ditherMaterial: THREE.ShaderMaterial = null!;

  constructor() {
    // These will be initialized in init()
    this.scene = null!;
    this.world = null!;
    this.camera = null!;
    this.renderer = null!;
    this.input = null!;
    this.player = null!;
    this.levelManager = null!;
    this.portalRenderer = null!;
    this.grappleSystem = null!;
    this.hud = null!;
    this.doubleJumpIndicator = null!;
    this.grappleIndicator = null!;
    this.slowdownOverlay = null!;
  }

  async init(): Promise<void> {
    // Initialize Rapier physics
    await RAPIER.init();
    this.world = new RAPIER.World({ x: 0, y: -GRAVITY, z: 0 });

    // Create Three.js scene
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x111111);

    // Create camera
    this.camera = new THREE.PerspectiveCamera(
      75,
      window.innerWidth / window.innerHeight,
      0.1,
      1000
    );

    // Create renderer
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setPixelRatio(1);
    this.renderer.shadowMap.enabled = true;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    document.getElementById('app')?.appendChild(this.renderer.domElement);

    // Setup post-processing for dithering (reduces color banding on gradients)
    this.setupDitherPass();

    // Get HUD elements
    this.hud = document.getElementById('hud')!;
    this.doubleJumpIndicator = document.getElementById('double-jump-indicator')!;
    this.grappleIndicator = document.getElementById('grapple-indicator')!;
    this.slowdownOverlay = document.getElementById('slowdown-overlay')!;

    // Setup input
    this.input = new InputManager();
    this.input.setup(this.renderer.domElement);

    // Setup global lights
    this.setupLights();

    // Create player
    const startPos = new THREE.Vector3(0, PLAYER_HEIGHT, 5);
    this.player = new Player(this.world, this.camera, this.input, startPos);

    // Create portal renderer
    this.portalRenderer = new PortalRenderer(this.renderer, this.camera);

    // Create grapple system
    this.grappleSystem = new GrappleSystem(this.scene);

    // Create level manager and load initial level + adjacent
    this.levelManager = new LevelManager(this.scene, this.world);
    await this.levelManager.loadLevel(0);
    await this.levelManager.ensureAdjacentLevelsLoaded(0);
    this.levelManager.processPendingLevelChanges(); // Process immediately at init
    this.player.currentLevelId = 0;

    // Handle window resize
    window.addEventListener('resize', () => this.onResize());

    this.running = true;
    this.animate();
  }

  private setupLights(): void {
    const ambient = new THREE.AmbientLight(0xffffff, 0.5);
    this.scene.add(ambient);

    const sun = new THREE.DirectionalLight(0xffffff, 1.0);
    sun.position.set(10, 20, 10);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    this.scene.add(sun);
  }

  /**
   * Setup post-processing pass for dithering
   * Renders main scene to a texture, then draws it with dithering to screen
   */
  private setupDitherPass(): void {
    // Create render target for main scene with 16-bit float precision
    // This preserves gradient detail until dithering is applied at final output
    this.mainRenderTarget = new THREE.WebGLRenderTarget(
      window.innerWidth,
      window.innerHeight,
      {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        type: THREE.HalfFloatType, // 16-bit float - no banding in intermediate storage
      }
    );

    // Create fullscreen quad scene for dither pass
    this.ditherScene = new THREE.Scene();
    this.ditherCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    this.ditherMaterial = new THREE.ShaderMaterial({
      vertexShader: ditherVertexShader,
      fragmentShader: ditherFragmentShader,
      uniforms: {
        tDiffuse: { value: this.mainRenderTarget.texture },
        resolution: { value: new THREE.Vector2(window.innerWidth, window.innerHeight) },
        aaEnabled: { value: this.aaEnabled },
      },
    });

    const quad = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      this.ditherMaterial
    );
    this.ditherScene.add(quad);
  }

  private onResize(): void {
    const width = window.innerWidth;
    const height = window.innerHeight;
    
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    
    // Apply current resolution scale
    this.applyResolutionScale();
  }

  /**
   * Get the current pixel ratio based on resolution setting
   */
  private getCurrentPixelRatio(): number {
    const option = this.RESOLUTION_OPTIONS[this.resolutionIndex];
    return option.scale === -1 ? window.devicePixelRatio : option.scale;
  }

  /**
   * Apply the current resolution scale to renderer and render targets
   */
  private applyResolutionScale(): void {
    const pixelRatio = this.getCurrentPixelRatio();
    const width = window.innerWidth;
    const height = window.innerHeight;
    
    // Update renderer pixel ratio
    this.renderer.setPixelRatio(pixelRatio);
    
    // Calculate actual render resolution
    const renderWidth = Math.floor(width * pixelRatio);
    const renderHeight = Math.floor(height * pixelRatio);
    
    // Update render target size
    this.mainRenderTarget.setSize(renderWidth, renderHeight);
    this.ditherMaterial.uniforms.resolution.value.set(renderWidth, renderHeight);
    
    // Update Level5's LineMaterial resolution (for Tron block edges)
    const level5 = this.levelManager.getLevel<Level5>(5);
    if (level5) {
      level5.onResize(renderWidth, renderHeight);
    }
  }

  /**
   * Cycle to the next resolution option
   */
  private cycleResolution(): void {
    this.resolutionIndex = (this.resolutionIndex + 1) % this.RESOLUTION_OPTIONS.length;
    this.applyResolutionScale();
  }

  private animate = (): void => {
    if (!this.running) return;
    requestAnimationFrame(this.animate);

    // FPS calculation
    const now = performance.now();
    const frameDelta = now - this.lastFrameTime;
    this.lastFrameTime = now;
    this.frameCount++;
    this.fpsUpdateAccum += frameDelta;
    
    // Update FPS display every 500ms for stability
    if (this.fpsUpdateAccum >= 500) {
      this.fps = Math.round((this.frameCount * 1000) / this.fpsUpdateAccum);
      this.frameCount = 0;
      this.fpsUpdateAccum = 0;
    }

    // Toggle perf stats with P key
    if (this.input.wasKeyJustPressed('KeyP')) {
      this.showPerfStats = !this.showPerfStats;
    }

    // Toggle anti-aliasing with L key
    if (this.input.wasKeyJustPressed('KeyL')) {
      this.aaEnabled = !this.aaEnabled;
      this.ditherMaterial.uniforms.aaEnabled.value = this.aaEnabled;
    }

    // Cycle resolution with R key
    if (this.input.wasKeyJustPressed('KeyR')) {
      this.cycleResolution();
    }

    // Track Level 5 key presses (processed after physics)
    const level5AddPressed = this.input.wasKeyJustPressed('Equal');
    const level5RemovePressed = this.input.wasKeyJustPressed('Minus');
    const level5ToggleShrinkPressed = this.input.wasKeyJustPressed('KeyK');

    const frameStart = performance.now();
    let t0: number;

    // Handle slowdown (Shift key)
    this.isSlowdown = this.input.isKeyDown('ShiftLeft') || this.input.isKeyDown('ShiftRight');
    if (this.isSlowdown) {
      this.slowdownOverlay.classList.add('active');
      this.input.setSensitivityMultiplier(0.4); // Lower mouse sensitivity during slowdown
    } else {
      this.slowdownOverlay.classList.remove('active');
      this.input.setSensitivityMultiplier(1.0);
    }

    // Apply slowdown factor to delta time
    const baseDt = 1 / 60;
    const dt = this.isSlowdown ? baseDt * this.SLOWDOWN_FACTOR : baseDt;
    
    // Physics timing
    t0 = performance.now();
    this.world.step();
    this.perfStats.physics = performance.now() - t0;

    // Process any pending level changes AFTER physics step
    // This prevents modifying physics world during step
    this.levelManager.processPendingLevelChanges();

    // Level 5 portal stress test controls (must be after physics step)
    if (this.player.currentLevelId === 5) {
      const level5 = this.levelManager.getLevel<Level5>(5);
      if (level5) {
        if (level5RemovePressed) {
          level5.removePortalPair();
        }
        if (level5AddPressed) {
          level5.addPortalPair();
        }
        if (level5ToggleShrinkPressed) {
          level5.toggleProximityShrinking();
        }
      }
    }

    // Handle grapple input
    this.handleGrapple();

    // Check if grappling for physics mode
    const isGrappling = this.grappleSystem.isActive();
    const timeScale = this.isSlowdown ? this.SLOWDOWN_FACTOR : 1.0;

    if (isGrappling) {
      // GRAPPLING: Use pendulum physics
      const anchorPoint = this.grappleSystem.getAnchorPoint();
      const ropeLength = this.grappleSystem.getRopeLength();
      
      // Reel in the rope at a constant rate (also slowed), but stop when near target
      if (!this.grappleSystem.hasReachedTarget()) {
        if (!this.isSlowdown || Math.random() < this.SLOWDOWN_FACTOR) {
          this.grappleSystem.reelIn();
        }
      }
      
      // Update swing physics (handles gravity, input, movement)
      this.player.updateSwinging(dt, anchorPoint, ropeLength);
      
      // Apply rope constraint if rope is taut
      if (anchorPoint) {
        this.player.applyRopeConstraint(anchorPoint, ropeLength);
      }
    } else {
      // NORMAL: Use character controller physics
      this.player.update(dt, timeScale);
    }

    // Update grapple visuals
    this.grappleSystem.update(this.player.position, this.camera);

    // Update portal effects (lightning, expansion)
    t0 = performance.now();
    const allPortals = this.levelManager.getAllPortals();
    const playerPos = this.player.position;
    
    // Disable particle updates for off-screen portals (CPU optimization)
    // Bounding spheres are still updated for GPU frustum culling during portal renders
    this.portalRenderer.updateParticleVisibility(allPortals);
    
    for (const portal of allPortals) {
      portal.update(dt, playerPos);
    }
    this.perfStats.particles = performance.now() - t0;

    // Update Level 5 animated blocks (if player is in Level 5)
    if (this.player.currentLevelId === 5) {
      const level5 = this.levelManager.getLevel<Level5>(5);
      if (level5) {
        level5.updateBlocks(dt);
      }
    }

    // Check portal crossings
    this.checkPortalCrossings();

    // Render portal views with level culling
    // Each portal only renders its destination level for GPU efficiency
    t0 = performance.now();
    this.portalRenderer.renderAll(
      allPortals, 
      this.scene,
      // Before each portal render: show only the destination level
      (destLevelId: number) => {
        this.levelManager.showOnlyLevel(destLevelId, false); // Don't touch portal visibility (handled by renderPortal)
      }
    );
    this.perfStats.portalRender = performance.now() - t0;

    // Render main view - show only current level
    t0 = performance.now();
    this.levelManager.showOnlyLevel(this.player.currentLevelId);
    
    // Render scene to offscreen target
    this.renderer.setRenderTarget(this.mainRenderTarget);
    this.renderer.render(this.scene, this.camera);
    
    // Apply dithering post-process to final output (reduces color banding)
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.ditherScene, this.ditherCamera);
    this.perfStats.mainRender = performance.now() - t0;
    
    // Restore all visibility after rendering (for physics raycasts, etc.)
    this.levelManager.showAllLevels();
    
    this.perfStats.total = performance.now() - frameStart;

    // Update HUD
    this.updateHUD();
  };

  private handleGrapple(): void {
    const isLeftMouseDown = this.input.isLeftMouseDown();
    const rangeMultiplier = this.isSlowdown ? this.SLOWDOWN_RANGE_MULTIPLIER : 1.0;
    
    // Fire grapple on left mouse press (not hold)
    if (isLeftMouseDown && !this.wasLeftMouseDown && this.input.isLocked) {
      if (!this.grappleSystem.isActive()) {
        // Try to fire grapple (extended range during slowdown)
        const portals = this.levelManager.getAllPortals();
        const didFire = this.grappleSystem.fire(this.camera, portals, rangeMultiplier);
        
        if (didFire) {
          // Start swing physics - transfers current velocity to swing system
          this.player.startSwinging();
          // Reset double jump when grapple connects
          this.player.resetDoubleJump();
        }
      }
    }
    
    // Release grapple when left mouse released
    if (!isLeftMouseDown && this.wasLeftMouseDown) {
      if (this.grappleSystem.isActive()) {
        // Stop swing physics - transfers swing velocity back to normal movement
        this.player.stopSwinging();
      }
      this.grappleSystem.release();
    }
    
    this.wasLeftMouseDown = isLeftMouseDown;
  }

  private checkPortalCrossings(): void {
    // Check all loaded portals, not just current level (player might be near cross-level portal)
    const portals = this.levelManager.getAllPortals();
    const prevPos = this.player.previousPosition;
    const currPos = this.player.position;
    const velocity = this.player.getVelocity();

    for (const portal of portals) {
      // Skip portals that haven't fully expanded yet
      if (!portal.isFullyExpanded()) continue;
      
      // Pass camera's near clip distance to teleport before visually crossing
      const crossing = portal.checkCrossing(prevPos, currPos, this.camera.near);
      if (crossing) {
        // Compute exit transform with velocity preservation
        const { position, quaternion, velocity: newVelocity } = portal.computeExitTransform(
          crossing.crossPoint,
          this.camera.quaternion,
          velocity
        );

        // Push exit position forward from exit portal so reverse crossing detection works
        // Without this, player exits at distance ~0 from exit portal, and walking backwards
        // fails the "prevDist > nearClipOffset" check since prevDist would be ~0
        const exitNormal = portal.destination!.getNormal();
        const exitPortalPos = portal.destination!.mesh.position;
        const exitDistance = position.clone().sub(exitPortalPos).dot(exitNormal);
        const minExitDistance = this.camera.near + 0.02; // Slightly past threshold
        if (exitDistance < minExitDistance) {
          position.add(exitNormal.clone().multiplyScalar(minExitDistance - exitDistance));
        }

        // Teleport player with momentum
        this.player.teleportThroughPortal(position, quaternion, newVelocity);

        // Update grapple if active
        if (this.grappleSystem.isActive()) {
          this.grappleSystem.onPlayerTeleport(portal);
        }

        // Update current level if portal leads to different level
        if (portal.destination && portal.destination.levelId !== this.player.currentLevelId) {
          const newLevelId = portal.destination.levelId;
          this.player.currentLevelId = newLevelId;

          // Load adjacent levels - process immediately since we're after world.step()
          this.levelManager.ensureAdjacentLevelsLoaded(newLevelId);
          this.levelManager.processPendingLevelChanges();
        }

        // Trigger fade-in effect for portal meshes (except the exit portal)
        // portal = entrance (what we walked into)
        // portal.destination = exit (where we came out, now behind us)
        // The exit should NOT fade since we just came through it
        for (const p of portals) {
          if (p !== portal.destination) {
            p.startFadeIn();
          }
        }

        break;
      }
    }
  }

  private updateHUD(): void {
    const pos = this.camera.position;
    const vel = this.player.getVelocity();
    const speed = vel.length().toFixed(2);
    const loadedLevels = this.levelManager.getLoadedLevelIds().join(', ');
    
    // Helper to avoid -0.00 display
    const fmt = (n: number, decimals: number) => {
      const val = Math.abs(n) < 0.005 ? 0 : n;
      return val.toFixed(decimals);
    };

    const grappleStatus = this.grappleSystem.isActive() 
      ? `GRAPPLING (${this.grappleSystem.getDistanceToTarget(this.player.position).toFixed(1)}m)`
      : 'Ready';

    // Build perf stats section if enabled
    let perfSection = '';
    if (this.showPerfStats) {
      const info = this.renderer.info;
      const allPortals = this.levelManager.getAllPortals();
      const visiblePortals = this.portalRenderer.getVisiblePortalCount(allPortals);
      const resolution = this.portalRenderer.getCurrentResolution(visiblePortals);
      
      perfSection = `
      <br>
      <span style="color: #ff8800">== PERF STATS (P to toggle) ==</span><br>
      Frame: ${this.perfStats.total.toFixed(2)}ms | Physics: ${this.perfStats.physics.toFixed(2)}ms<br>
      Particles: ${this.perfStats.particles.toFixed(2)}ms | Portal Render: ${this.perfStats.portalRender.toFixed(2)}ms | Main: ${this.perfStats.mainRender.toFixed(2)}ms<br>
      Draw Calls: ${info.render.calls} | Triangles: ${(info.render.triangles / 1000).toFixed(1)}k | Textures: ${info.memory.textures}<br>
      Portals: ${allPortals.length} total, ${visiblePortals} visible | Resolution: ${resolution}x${resolution}
      `;
    }

    // Level 5 portal stress test info
    let level5Section = '';
    if (this.player.currentLevelId === 5) {
      const level5 = this.levelManager.getLevel<Level5>(5);
      if (level5) {
        const pairCount = level5.getPortalPairCount();
        const gridSize = level5.getGridSize();
        const shrinkStatus = level5.isProximityShrinkingEnabled() ? 'ON' : 'OFF';
        level5Section = `<br><span style="color: #ff8800">Portal Stress Test: ${pairCount} pairs (${gridSize}x${gridSize}) | - to remove | = to add | K: Shrink (${shrinkStatus})</span>`;
      }
    }

    const aaStatus = this.aaEnabled ? 'ON' : 'OFF';
    const resScale = this.RESOLUTION_OPTIONS[this.resolutionIndex].label;
    
    this.hud.innerHTML = `
      WASD: Move | Mouse: Look | Space: Jump | LMB: Grapple | Shift: Slowdown | P: Perf | L: AA | R: Res | Click to lock<br>
      <br>
      FPS: ${this.fps} | Position: (${fmt(pos.x, 1)}, ${fmt(pos.y, 1)}, ${fmt(pos.z, 1)}) | AA: ${aaStatus} | Res: ${resScale}<br>
      Velocity: (${fmt(vel.x, 2)}, ${fmt(vel.y, 2)}, ${fmt(vel.z, 2)}) | Speed: ${speed}<br>
      Current Level: ${this.player.currentLevelId} | Grapple: ${grappleStatus}<br>
      Loaded Levels: [${loadedLevels}]${level5Section}${perfSection}
    `;
    
    // Update double jump indicator
    if (this.player.canDoubleJump) {
      this.doubleJumpIndicator.classList.remove('empty');
    } else {
      this.doubleJumpIndicator.classList.add('empty');
    }
    
    // Update grapple range indicator (uses extended range during slowdown)
    const rangeMultiplier = this.isSlowdown ? this.SLOWDOWN_RANGE_MULTIPLIER : 1.0;
    const allPortals = this.levelManager.getAllPortals();
    if (this.grappleSystem.hasTargetInRange(this.camera, allPortals, rangeMultiplier)) {
      this.grappleIndicator.classList.add('in-range');
    } else {
      this.grappleIndicator.classList.remove('in-range');
    }
  }

  /**
   * Get all active portals
   */
  getAllPortals(): Portal[] {
    return this.levelManager.getAllPortals();
  }
}
