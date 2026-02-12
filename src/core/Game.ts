import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { InputManager } from './InputManager';
import { LevelManager } from './LevelManager';
import { Player } from '../entities/Player';
import { Portal } from '../entities/Portal';
import { PortalRenderer } from '../rendering/PortalRenderer';
import { GrappleSystem } from '../systems/GrappleSystem';
import { Level0 } from '../levels/Level0';
import { Level1 } from '../levels/Level1';
import { Level2 } from '../levels/Level2';
import { Level3 } from '../levels/Level3';
import { GRAVITY, PLAYER_HEIGHT, LEVEL_SPACING } from '../types';
import { ditherVertexShader, ditherFragmentShader } from '../rendering/shaders';

type FrameAuditPhase =
  | 'frameBookkeeping'
  | 'gameplay'
  | 'fixedSimulation'
  | 'renderSetup'
  | 'portalRender'
  | 'mainRender'
  | 'postProcess'
  | 'restoreState'
  | 'perfHud'
  | 'gameHud';

type SimBreakdownPhase =
  | 'physics'
  | 'levelStreaming'
  | 'player'
  | 'portals'
  | 'interactions'
  | 'other';

type GPUTimingPhase =
  | 'portalRender'
  | 'mainRender'
  | 'postProcess';

const FRAME_AUDIT_PHASE_ORDER: FrameAuditPhase[] = [
  'frameBookkeeping',
  'gameplay',
  'fixedSimulation',
  'renderSetup',
  'portalRender',
  'mainRender',
  'postProcess',
  'restoreState',
  'perfHud',
  'gameHud',
];

const FRAME_AUDIT_PHASE_META: Array<{
  key: FrameAuditPhase;
  label: string;
  shortLabel: string;
  color: string;
}> = [
  { key: 'frameBookkeeping', label: 'Bookkeeping', shortLabel: 'Book', color: '#5ad8ff' },
  { key: 'gameplay', label: 'Gameplay', shortLabel: 'Game', color: '#58f7a2' },
  { key: 'fixedSimulation', label: 'Fixed Simulation', shortLabel: 'Sim', color: '#ffc857' },
  { key: 'renderSetup', label: 'Render Setup', shortLabel: 'Setup', color: '#c9a3ff' },
  { key: 'portalRender', label: 'Portal Render', shortLabel: 'Portal', color: '#ff7f50' },
  { key: 'mainRender', label: 'Main Render', shortLabel: 'Main', color: '#5ee3ff' },
  { key: 'postProcess', label: 'Post Process', shortLabel: 'Post', color: '#ffde59' },
  { key: 'restoreState', label: 'Restore State', shortLabel: 'Restore', color: '#f4a3ff' },
  { key: 'perfHud', label: 'Perf HUD', shortLabel: 'PerfHUD', color: '#b7ff5e' },
  { key: 'gameHud', label: 'Game HUD', shortLabel: 'GameHUD', color: '#79ffa8' },
];

const SIM_BREAKDOWN_META: Array<{
  key: SimBreakdownPhase;
  label: string;
  shortLabel: string;
  color: string;
}> = [
  { key: 'physics', label: 'Physics', shortLabel: 'Phys', color: '#5ad8ff' },
  { key: 'levelStreaming', label: 'Level/Stream', shortLabel: 'Level', color: '#c9a3ff' },
  { key: 'player', label: 'Player', shortLabel: 'Player', color: '#58f7a2' },
  { key: 'portals', label: 'Portals/Particles', shortLabel: 'Portal', color: '#ff7f50' },
  { key: 'interactions', label: 'Cross/Grip/Pickup', shortLabel: 'Interact', color: '#ffde59' },
  { key: 'other', label: 'Other', shortLabel: 'Other', color: '#9aa0a6' },
];

const GPU_TIMING_PHASE_ORDER: GPUTimingPhase[] = [
  'portalRender',
  'mainRender',
  'postProcess',
];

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
  private reticleIndicators: HTMLElement;
  private slowdownBar: HTMLElement;
  private slowdownBarFill: HTMLElement;
  private grappleIndicator: HTMLElement;
  private slowdownOverlay: HTMLElement;
  private tutorialText: HTMLElement;
  private deathFadeOverlay: HTMLElement;
  private signpostMessage: HTMLElement;
  private loadLogo: HTMLElement | null = null;
  private pauseHint: HTMLElement;
  private pauseOverlay: HTMLElement;
  private qualityBtns: NodeListOf<HTMLElement>;
  private frameRateBtns: NodeListOf<HTMLElement>;
  private currentSignpostMessage: string | null = null; // Currently displayed signpost message
  private isPaused = false; // Game pause state
  private resumeTime = 0; // Timestamp of last resume, used to prevent immediate re-pause
  private hasPlayerMoved = false; // Track if player has ever moved (for tutorial)
  private isGrappleUnlocked = false; // Grapple starts locked until Grapple Gun pickup is collected
  private hasPlayerGrappled = false; // Track if player has ever grappled (for L11 tutorial)
  private shownGrappleTutorial = false; // Track if we've shown the grapple tutorial
  private grappleTutorialActive = false; // Track if click-to-grapple tutorial is currently visible
  private grappleTutorialConnectedTime = 0; // Continuous connected-grapple time in seconds
  private shownSlowdownTutorial = false; // Track if we've shown the slowdown tutorial (L3 halfway)
  private slowdownTutorialActive = false; // Track if slowdown tutorial is currently visible
  private shownJumpTutorial = false; // Track if we've completed the jump tutorial (Level 1 pit)
  private jumpTutorialActive = false; // Track if jump tutorial is currently visible
  private shownLevel1DoubleJumpTutorial = false; // Track if we've completed the second pit tutorial in Level 1
  private level1DoubleJumpTutorialActive = false; // Track if second pit tutorial is currently visible
  private hasShownLevel1DoubleJumpTutorialText = false; // Track if Level 1 "Double jump!" prompt has ever appeared
  private tutorialDismissTimeout: ReturnType<typeof setTimeout> | null = null; // Track pending dismiss timeout
  private tutorialDismissCallback: (() => void) | null = null; // Callback after tutorial toast fully dismisses
  private startupLogoDismissTimeout: ReturnType<typeof setTimeout> | null = null;
  private readonly STARTUP_LOGO_UNDRAW_MS = 360;
  private readonly STARTUP_LOGO_UNDRAW_DELAY_SCALE = 0.42;
  private readonly STARTUP_LOGO_FADE_MS = 480;
  private hasDismissedStartupLogo = false;
  private running = false;
  private wasLeftMouseDown = false; // Track previous frame state for grapple
  private readonly LEVEL_STREAM_BUDGET_MS = 2.0; // Per-simulation-tick level streaming budget
  
  // Death plane fade-in state
  private deathFadeInProgress = false;
  private deathFadeInAlpha = 1.0; // Current fade alpha during fade-in (1 = black, 0 = clear)
  private readonly DEATH_FADE_IN_SPEED = 2.0; // Fade in over ~0.5 seconds
  
  // Slowdown mechanic
  private isSlowdown = false;
  private readonly SLOWDOWN_FACTOR = 0.5; // Game runs at 50% speed
  private readonly SLOWDOWN_RANGE_MULTIPLIER = 1.5; // 50% extended grapple range
  private readonly SLOWDOWN_MAX_CAPACITY = 1.7; // Maximum slowdown duration in seconds
  private readonly SLOWDOWN_RECHARGE_RATE = 0.9; // Recharge rate when not using slowdown (faster than burn rate of 1.0)
  private readonly SLOWDOWN_RECHARGE_THRESHOLD = 0.35; // Must recharge to 25% before using again after depletion
  private slowdownCapacity = 2.5; // Current slowdown capacity (starts full)
  private slowdownExhausted = false; // True when capacity hit 0, must recharge to threshold before use
  private freeFlyEnabled = false; // Debug no-clip flight mode

  // Fixed simulation timing (decoupled from render frame rate)
  private readonly FIXED_STEP = 1 / 60;
  private readonly MAX_FRAME_DELTA_SEC = 0.25;
  private readonly MAX_SIM_STEPS = 8;
  private simulationAccumulator = 0;

  // FPS tracking
  private lastFrameTime = performance.now();
  private frameCount = 0;
  private fps = 0;
  private fpsUpdateAccum = 0;
  private frameRateCap: number | null = 120;
  private frameRateIntervalMs = 1000 / 120;
  private lastRAFCallbackTime = performance.now();
  private frameCapAccumulatorMs = 0;
  // rAF timestamps jitter slightly around the ideal interval; allow a small early tolerance
  // to avoid accidental extra frame skips (e.g. falling from 60 cap to ~30-40 effective).
  private readonly FRAME_CAP_EPSILON_MS = 0.75;

  // Performance profiling
  private perfStats = {
    physics: 0,
    portalRender: 0,
    mainRender: 0,
    particles: 0,
    postProcess: 0,
    total: 0,
    gpuTime: -1, // -1 means not available
    gpuPortalRender: -1,
    gpuMainRender: -1,
    gpuPostProcess: -1,
  };
  private simBreakdown: Record<SimBreakdownPhase, number> = {
    physics: 0,
    levelStreaming: 0,
    player: 0,
    portals: 0,
    interactions: 0,
    other: 0,
  };
  private simBreakdownDisplay: Record<SimBreakdownPhase, number> = {
    physics: 0,
    levelStreaming: 0,
    player: 0,
    portals: 0,
    interactions: 0,
    other: 0,
  };
  private perfDisplay = {
    physics: 0,
    portalRender: 0,
    mainRender: 0,
    particles: 0,
    postProcess: 0,
    total: 0,
    gpuTime: -1,
    gpuPortalRender: -1,
    gpuMainRender: -1,
    gpuPostProcess: -1,
    drawCalls: 0,
    triangles: 0,
    textures: 0,
    lineMaterialCount: 0,
    portalTotal: 0,
    portalVisible: 0,
  };
  
  // Detailed render target stats for debugging
  private renderTargetStats = {
    width: 0,
    height: 0,
    megapixels: 0,
    bytesPerPixel: 8, // HalfFloat = 8, UnsignedByte = 4
    memoryMB: 0,
  };
  private showPerfStats = false;
  private isStatsFrozen = false;
  private readonly hudLineBuffer: string[] = [];

  // Full requestAnimationFrame callback audit (end-to-end CPU breakdown)
  private frameAudit = {
    frameIntervalMs: 0,      // Time between rAF callback starts
    preCallbackWaitMs: 0,    // Time between previous callback end and current callback start
    callbackStartMs: 0,      // Current callback start timestamp
    callbackCpuMs: 0,        // Total CPU time spent inside the callback
    simSteps: 0,             // Fixed simulation steps executed this frame
    accountedMs: 0,          // Sum of all tracked phases below
    unaccountedMs: 0,        // callbackCpuMs - accountedMs
    phases: {
      frameBookkeeping: 0,
      gameplay: 0,
      fixedSimulation: 0,
      renderSetup: 0,
      portalRender: 0,
      mainRender: 0,
      postProcess: 0,
      restoreState: 0,
      perfHud: 0,
      gameHud: 0,
    } as Record<FrameAuditPhase, number>,
  };
  private frameAuditDisplay = {
    frameIntervalMs: 0,
    preCallbackWaitMs: 0,
    callbackStartMs: 0,
    callbackCpuMs: 0,
    simSteps: 0,
    accountedMs: 0,
    unaccountedMs: 0,
    phases: {
      frameBookkeeping: 0,
      gameplay: 0,
      fixedSimulation: 0,
      renderSetup: 0,
      portalRender: 0,
      mainRender: 0,
      postProcess: 0,
      restoreState: 0,
      perfHud: 0,
      gameHud: 0,
    } as Record<FrameAuditPhase, number>,
  };
  private frameAuditCursor = 0;
  private lastCallbackEnd = performance.now();
  private frameAuditEnabled = false;

  // GPU timing (EXT_disjoint_timer_query_webgl2)
  private gpuTimerExt: any = null;
  private currentGPUFrameQueries: Partial<Record<GPUTimingPhase, WebGLQuery>> | null = null;
  private pendingGPUFrameQueries: Array<Partial<Record<GPUTimingPhase, WebGLQuery>>> = [];
  private activeGPUPhaseQuery: WebGLQuery | null = null;
  private activeGPUPhase: GPUTimingPhase | null = null;
  private gpuTimingAvailable = false;

  // Debug toggles for isolating performance issues
  private debugToggles = {
    postProcessing: false,  // Full post-process pipeline (render-to-texture + dither) - OFF by default for performance
    particles: true,       // Portal particle systems
    portalRenders: true,   // Portal view rendering
    halfFloat: true,       // Main render target HalfFloat (vs RGBA8)
    portalHalfFloat: true, // Portal render targets HalfFloat (vs RGBA8)
    fxaa: true,            // FXAA anti-aliasing
    dither: true,          // Dithering pass
    debris: true,          // Level 3 floor debris (590+ objects!)
    portalResUpdate: true, // Update LineMaterial resolutions during portal renders
    level3InPortal: true,  // Render Level 3 content when looking through portals
    level2InPortal: true,  // Render Level 2 content when looking through portals
    ditherPass: true,      // Render the dither pass (when false, skips it to isolate scene-to-texture cost)
    rawPassthrough: false, // Raw texture copy with no shader processing (isolates texture read cost)
    nearestFilter: false,  // Use Nearest filtering instead of Linear (1 texel vs 4 per sample)
    portalGamma: true,     // Apply gamma correction in portal shader (debug: try false if portals look too bright)
  };

  // Anti-aliasing toggle (legacy, now use debugToggles.fxaa)
  private aaEnabled = true;

  // Resolution scaling options (for debug R key)
  // More granular options to find the threshold
  private readonly RESOLUTION_OPTIONS = [
    { label: '0.5x', scale: 0.5 },
    { label: '0.75x', scale: 0.75 },
    { label: '1x', scale: 1.0 },
    { label: '1.25x', scale: 1.25 },
    { label: '1.5x', scale: 1.5 },
    { label: '1.75x', scale: 1.75 },
    { label: '2x', scale: 2.0 },
    { label: 'Native', scale: -1 }, // -1 means use devicePixelRatio
  ];
  private resolutionIndex = 6; // Default to 2x (will be set by quality)

  // Portal resolution options (for debug 5 key). -1 = native screen resolution.
  private readonly PORTAL_RES_OPTIONS = [256, 512, 1024, 2048, 4096, -1];
  private portalResIndex = 5; // Default to Native (will be set by quality)
  private portalResManualOverride = false; // True when user manually cycles

  // Quality presets
  private readonly QUALITY_PRESETS: Record<'low' | 'med' | 'high' | 'ultra', {
    resolutionScale: number;
    maxPortalRes: number;
    throughPortalParticleUpdates: boolean;
    particleLoadScale: number;
  }> = {
    low: {
      resolutionScale: 1.0,
      maxPortalRes: 1024,
      throughPortalParticleUpdates: false,
      particleLoadScale: 0.5,
    },
    med: {
      resolutionScale: 1.5,
      maxPortalRes: 2048,
      throughPortalParticleUpdates: true,
      particleLoadScale: 0.75,
    },
    high: {
      resolutionScale: -1,
      maxPortalRes: -1, // Native portal resolution
      throughPortalParticleUpdates: true,
      particleLoadScale: 0.8,
    },
    ultra: {
      resolutionScale: -1,
      maxPortalRes: -1, // Native portal resolution
      throughPortalParticleUpdates: true,
      particleLoadScale: 1.0,
    },
  };
  private currentQuality: 'low' | 'med' | 'high' | 'ultra' = 'high';
  private throughPortalParticleUpdates = true;
  private portalParticleLoadScale = 1.0;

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
    this.reticleIndicators = null!;
    this.slowdownBar = null!;
    this.slowdownBarFill = null!;
    this.grappleIndicator = null!;
    this.slowdownOverlay = null!;
    this.tutorialText = null!;
    this.deathFadeOverlay = null!;
    this.signpostMessage = null!;
    this.loadLogo = null;
    this.pauseHint = null!;
    this.pauseOverlay = null!;
    this.qualityBtns = null!;
    this.frameRateBtns = null!;
  }

  async init(): Promise<void> {
    // Initialize Rapier physics
    await RAPIER.init();
    this.world = new RAPIER.World({ x: 0, y: -GRAVITY, z: 0 });

    // Create Three.js scene
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x111111);

    // Create camera
    // Near clip plane must be <= character controller skin width (0.01)
    // to prevent seeing through geometry when close to surfaces
    this.camera = new THREE.PerspectiveCamera(
      75,
      window.innerWidth / window.innerHeight,
      0.01,
      1000
    );

    // Create renderer
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setPixelRatio(1);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // Disable auto-reset so we can accumulate stats across all render calls per frame
    this.renderer.info.autoReset = false;
    document.getElementById('app')?.appendChild(this.renderer.domElement);

    // Setup post-processing for dithering (reduces color banding on gradients)
    this.setupDitherPass();

    // Get HUD elements
    this.hud = document.getElementById('hud')!;
    // Use a single text node for cheaper per-frame updates than rebuilding HTML.
    this.hud.style.whiteSpace = 'pre';
    this.reticleIndicators = document.getElementById('reticle-indicators')!;
    this.slowdownBar = document.getElementById('slowdown-bar')!;
    this.slowdownBarFill = document.getElementById('slowdown-bar-fill')!;
    this.grappleIndicator = document.getElementById('grapple-indicator')!;
    this.slowdownOverlay = document.getElementById('slowdown-overlay')!;
    this.tutorialText = document.getElementById('tutorial-text')!;
    this.deathFadeOverlay = document.getElementById('death-fade-overlay')!;
    this.signpostMessage = document.getElementById('signpost-message')!;
    this.loadLogo = document.getElementById('load-logo');
    if (this.loadLogo) {
      window.requestAnimationFrame(() => {
        if (this.loadLogo) {
          this.loadLogo.style.setProperty('--logo-backdrop-scale-y', '1');
        }
      });
    }
    this.pauseHint = document.getElementById('pause-hint')!;
    this.pauseOverlay = document.getElementById('pause-overlay')!;
    this.qualityBtns = document.querySelectorAll('.quality-btn') as NodeListOf<HTMLElement>;
    this.frameRateBtns = document.querySelectorAll('.framerate-btn') as NodeListOf<HTMLElement>;

    // Setup input
    this.input = new InputManager();
    this.input.setup(this.renderer.domElement);

    // Create player - spawn in hallway facing the Level 2 portal
    // Level 1's origin is at (1 * LEVEL_SPACING, 0, 0)
    // Body Y = PLAYER_HEIGHT / 2 puts feet on floor (Y = 0), camera at PLAYER_HEIGHT
    const level1OriginX = 1 * LEVEL_SPACING;
    // Keep spawn offset from the back wall consistent after doubling Level 1 length.
    const startPos = new THREE.Vector3(level1OriginX, PLAYER_HEIGHT / 2, 78);
    this.player = new Player(this.world, this.camera, this.input, startPos);

    // Create portal renderer
    this.portalRenderer = new PortalRenderer(this.renderer, this.camera);

    // Create grapple system
    this.grappleSystem = new GrappleSystem(this.scene);

    // Create level manager and load initial level + adjacent
    this.levelManager = new LevelManager(this.scene, this.world);
    await this.levelManager.loadLevel(1);
    await this.levelManager.ensureAdjacentLevelsLoaded(1);
    this.levelManager.processPendingLevelChanges(true); // Process immediately at init
    this.player.currentLevelId = 1;

    // Connect portal renderer to level manager for line material resolution updates
    // This ensures PerspectiveLineMaterial works correctly when rendering portal views
    this.portalRenderer.setResolutionUpdateCallback((w, h) => this.levelManager.onResize(w, h));
    // Also set minPixelWidthScale callback to ensure consistent line thickness
    this.portalRenderer.setMinPixelWidthScaleCallback((scale) => this.levelManager.setMinPixelWidthScale(scale));

    // Sync portal gamma mode with initial post-processing state
    this.updatePortalGammaMode();
    // Sync portal render target format (HalfFloat/U8) with debug toggle
    this.updatePortalRenderTargetType();

    // Setup pause menu event listeners (after portalRenderer and levelManager are created)
    // This calls applyQuality which needs both to be initialized
    this.setupPauseMenu();

    // Initialize GPU timing extension (if available)
    this.initGPUTiming();

    // Handle window resize
    window.addEventListener('resize', () => this.onResize());

    // Start with black screen that fades in (same effect as respawn)
    this.deathFadeOverlay.style.opacity = '1';
    this.deathFadeInProgress = true;
    this.deathFadeInAlpha = 1.0;
    this.showTutorial('Move with WASD');

    this.lastFrameTime = performance.now();
    this.simulationAccumulator = 0;
    this.running = true;
    this.animate();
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
        ditherEnabled: { value: true },
        rawPassthrough: { value: false },
      },
    });

    const quad = new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      this.ditherMaterial
    );
    this.ditherScene.add(quad);
  }

  /**
   * Recreate render target with current settings (for toggling HalfFloat)
   */
  private recreateRenderTarget(): void {
    const pixelRatio = this.getCurrentPixelRatio();
    const width = Math.floor(window.innerWidth * pixelRatio);
    const height = Math.floor(window.innerHeight * pixelRatio);
    
    // Dispose old render target
    this.mainRenderTarget.dispose();
    
    // Create new render target with selected type
    this.mainRenderTarget = new THREE.WebGLRenderTarget(width, height, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      type: this.debugToggles.halfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType,
    });
    
    // Update material reference
    this.ditherMaterial.uniforms.tDiffuse.value = this.mainRenderTarget.texture;
    
    // Update stats
    this.renderTargetStats.bytesPerPixel = this.debugToggles.halfFloat ? 8 : 4;
    this.renderTargetStats.memoryMB = (width * height * this.renderTargetStats.bytesPerPixel) / (1024 * 1024);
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
    
    // Update render target stats for debugging
    this.renderTargetStats.width = renderWidth;
    this.renderTargetStats.height = renderHeight;
    this.renderTargetStats.megapixels = (renderWidth * renderHeight) / 1_000_000;
    this.renderTargetStats.bytesPerPixel = this.debugToggles.halfFloat ? 8 : 4;
    this.renderTargetStats.memoryMB = (renderWidth * renderHeight * this.renderTargetStats.bytesPerPixel) / (1024 * 1024);
    
    // Update LineMaterial resolution for all loaded levels
    // LineMaterial requires screen resolution for proper line width calculation
    this.levelManager.onResize(renderWidth, renderHeight);
    
    // Update portal renderer's screen resolution for restoring after portal renders
    this.portalRenderer.setScreenResolution(renderWidth, renderHeight);
  }

  /**
   * Cycle to the next resolution option
   */
  private cycleResolution(): void {
    this.resolutionIndex = (this.resolutionIndex + 1) % this.RESOLUTION_OPTIONS.length;
    this.applyResolutionScale();
  }

  /**
   * Apply quality preset
   */
  private applyQuality(quality: 'low' | 'med' | 'high' | 'ultra'): void {
    this.currentQuality = quality;
    const preset = this.QUALITY_PRESETS[quality];
    
    // Find the resolution index that matches the preset scale
    const targetScale = preset.resolutionScale;
    let foundIndex = this.RESOLUTION_OPTIONS.findIndex(opt => opt.scale === targetScale);
    if (foundIndex === -1) {
      // Fallback: find closest match
      foundIndex = this.RESOLUTION_OPTIONS.findIndex(opt => opt.scale >= targetScale);
      if (foundIndex === -1) foundIndex = this.RESOLUTION_OPTIONS.length - 1;
    }
    this.resolutionIndex = foundIndex;
    
    // Apply resolution scale
    this.applyResolutionScale();
    
    // Apply max portal resolution (unless manually overridden)
    if (!this.portalResManualOverride) {
      this.portalRenderer.clearManualResolution();
      // Find the index matching the preset's max portal res
      const presetResIndex = this.PORTAL_RES_OPTIONS.indexOf(preset.maxPortalRes);
      if (presetResIndex !== -1) {
        this.portalResIndex = presetResIndex;
      }
      this.portalRenderer.setMaxResolution(preset.maxPortalRes);
    }

    // Apply quality-driven particle behavior.
    this.throughPortalParticleUpdates = preset.throughPortalParticleUpdates;
    this.portalParticleLoadScale = preset.particleLoadScale;
    this.applyPortalParticleQuality();
    
    // Update quality button states
    this.qualityBtns.forEach(btn => {
      if (btn.dataset.quality === quality) {
        btn.classList.add('active');
      } else {
        btn.classList.remove('active');
      }
    });
    
    // Render one frame so quality change is visible while paused
    if (this.isPaused) {
      this.renderOneFrame();
    }
  }

  /**
   * Apply frame rate cap for requestAnimationFrame processing.
   * Pass null for unlocked.
   */
  private applyFrameRateCap(cap: number | null): void {
    this.frameRateCap = cap;
    this.frameRateIntervalMs = cap ? (1000 / cap) : 0;

    // Reset FPS smoothing window so reported FPS settles quickly after cap change.
    this.frameCount = 0;
    this.fpsUpdateAccum = 0;

    // Reset delta baseline to avoid a large one-frame dt jump when changing cap.
    const now = performance.now();
    this.lastFrameTime = now;
    this.lastRAFCallbackTime = now;
    this.frameCapAccumulatorMs = 0;

    this.frameRateBtns.forEach(btn => {
      const value = btn.dataset.framerate;
      const isActive = (cap === null && value === 'unlocked')
        || (cap !== null && value === String(cap));
      if (isActive) {
        btn.classList.add('active');
      } else {
        btn.classList.remove('active');
      }
    });

    // Render one frame so selection changes are visible while paused.
    if (this.isPaused) {
      this.renderOneFrame();
    }
  }

  /**
   * Render a single frame (used when paused to show quality changes)
   */
  private renderOneFrame(): void {
    // Show only current level for rendering
    this.levelManager.showOnlyLevel(this.player.currentLevelId);
    
    // Render scene to offscreen target
    this.renderer.setRenderTarget(this.mainRenderTarget);
    this.renderer.render(this.scene, this.camera);
    
    // Apply dithering post-process to final output
    this.renderer.setRenderTarget(null);
    this.renderer.render(this.ditherScene, this.ditherCamera);
    
    // Restore all visibility
    this.levelManager.showAllLevels();
  }

  /**
   * Initialize GPU timing extension for measuring actual GPU render time
   */
  private initGPUTiming(): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    
    // Try to get the disjoint timer query extension
    this.gpuTimerExt = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    
    if (this.gpuTimerExt) {
      this.gpuTimingAvailable = true;
      console.log('GPU timing available (EXT_disjoint_timer_query_webgl2)');
    } else {
      console.log('GPU timing not available - browser may have disabled it for security');
    }
  }

  private deleteGPUFrameQueries(
    gl: WebGL2RenderingContext,
    frameQueries: Partial<Record<GPUTimingPhase, WebGLQuery>>,
  ): void {
    for (const phase of GPU_TIMING_PHASE_ORDER) {
      const query = frameQueries[phase];
      if (query) {
        gl.deleteQuery(query);
      }
    }
  }

  private clearAllGPUTimerQueries(): void {
    if (!this.gpuTimingAvailable) return;
    const gl = this.renderer.getContext() as WebGL2RenderingContext;

    if (this.activeGPUPhaseQuery) {
      gl.deleteQuery(this.activeGPUPhaseQuery);
      this.activeGPUPhaseQuery = null;
      this.activeGPUPhase = null;
    }

    if (this.currentGPUFrameQueries) {
      this.deleteGPUFrameQueries(gl, this.currentGPUFrameQueries);
      this.currentGPUFrameQueries = null;
    }

    for (const frameQueries of this.pendingGPUFrameQueries) {
      this.deleteGPUFrameQueries(gl, frameQueries);
    }
    this.pendingGPUFrameQueries.length = 0;
  }

  /**
   * Start collecting GPU phase timings for the current frame.
   */
  private beginGPUFrameTiming(): void {
    if (!this.gpuTimingAvailable) return;

    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const disjoint = gl.getParameter(this.gpuTimerExt.GPU_DISJOINT_EXT);
    if (disjoint) {
      this.clearAllGPUTimerQueries();
      return;
    }

    this.currentGPUFrameQueries = {};
  }

  /**
   * Start a GPU timing query for a specific render phase.
   */
  private startGPUTimerPhase(phase: GPUTimingPhase): void {
    if (!this.gpuTimingAvailable || !this.currentGPUFrameQueries || this.activeGPUPhaseQuery) return;

    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const query = gl.createQuery();
    if (!query) return;

    this.activeGPUPhase = phase;
    this.activeGPUPhaseQuery = query;
    gl.beginQuery(this.gpuTimerExt.TIME_ELAPSED_EXT, query);
  }

  /**
   * End the active GPU timing phase query.
   */
  private endGPUTimerPhase(): void {
    if (!this.gpuTimingAvailable || !this.currentGPUFrameQueries || !this.activeGPUPhaseQuery || !this.activeGPUPhase) return;

    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    gl.endQuery(this.gpuTimerExt.TIME_ELAPSED_EXT);
    this.currentGPUFrameQueries[this.activeGPUPhase] = this.activeGPUPhaseQuery;
    this.activeGPUPhaseQuery = null;
    this.activeGPUPhase = null;
  }

  /**
   * Finalize GPU query submission for this frame.
   */
  private finalizeGPUFrameTiming(): void {
    if (!this.gpuTimingAvailable || !this.currentGPUFrameQueries) return;

    if (this.activeGPUPhaseQuery) {
      this.endGPUTimerPhase();
    }

    this.pendingGPUFrameQueries.push(this.currentGPUFrameQueries);
    this.currentGPUFrameQueries = null;

    // Keep the pending queue bounded so query objects can't grow without limit.
    const maxPending = 12;
    if (this.pendingGPUFrameQueries.length > maxPending) {
      const gl = this.renderer.getContext() as WebGL2RenderingContext;
      const dropped = this.pendingGPUFrameQueries.shift();
      if (dropped) {
        this.deleteGPUFrameQueries(gl, dropped);
      }
    }
  }

  /**
   * Poll for GPU timing result (non-blocking).
   * Resolves only complete phase bundles so all displayed values are from one sampled frame.
   */
  private pollGPUTimer(): void {
    if (!this.gpuTimingAvailable || this.pendingGPUFrameQueries.length === 0) return;

    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const disjoint = gl.getParameter(this.gpuTimerExt.GPU_DISJOINT_EXT);
    if (disjoint) {
      this.clearAllGPUTimerQueries();
      this.perfStats.gpuTime = -1;
      this.perfStats.gpuPortalRender = -1;
      this.perfStats.gpuMainRender = -1;
      this.perfStats.gpuPostProcess = -1;
      return;
    }

    while (this.pendingGPUFrameQueries.length > 0) {
      const frameQueries = this.pendingGPUFrameQueries[0];
      let allAvailable = true;

      for (const phase of GPU_TIMING_PHASE_ORDER) {
        const query = frameQueries[phase];
        if (query && !gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) {
          allAvailable = false;
          break;
        }
      }

      if (!allAvailable) break;

      let portalMs = 0;
      let mainMs = 0;
      let postMs = 0;

      for (const phase of GPU_TIMING_PHASE_ORDER) {
        const query = frameQueries[phase];
        if (!query) continue;

        const timeNs = gl.getQueryParameter(query, gl.QUERY_RESULT) as number;
        const timeMs = timeNs / 1_000_000;
        if (phase === 'portalRender') portalMs = timeMs;
        else if (phase === 'mainRender') mainMs = timeMs;
        else if (phase === 'postProcess') postMs = timeMs;
        gl.deleteQuery(query);
      }

      this.perfStats.gpuPortalRender = portalMs;
      this.perfStats.gpuMainRender = mainMs;
      this.perfStats.gpuPostProcess = postMs;
      this.perfStats.gpuTime = portalMs + mainMs + postMs;

      this.pendingGPUFrameQueries.shift();
    }
  }

  private beginFrameAudit(callbackStartMs: number, frameIntervalMs: number): void {
    this.frameAuditEnabled = this.showPerfStats;
    if (!this.frameAuditEnabled) return;

    this.frameAudit.frameIntervalMs = frameIntervalMs;
    this.frameAudit.preCallbackWaitMs = Math.max(0, callbackStartMs - this.lastCallbackEnd);
    this.frameAudit.callbackStartMs = callbackStartMs;
    this.frameAudit.callbackCpuMs = 0;
    this.frameAudit.simSteps = 0;
    this.frameAudit.accountedMs = 0;
    this.frameAudit.unaccountedMs = 0;

    for (const phase of FRAME_AUDIT_PHASE_ORDER) {
      this.frameAudit.phases[phase] = 0;
    }

    this.frameAuditCursor = callbackStartMs;
  }

  private closeFramePhase(phase: FrameAuditPhase): void {
    if (!this.frameAuditEnabled) return;

    const now = performance.now();
    this.frameAudit.phases[phase] += now - this.frameAuditCursor;
    this.frameAuditCursor = now;
  }

  private finalizeFrameAudit(): void {
    const callbackEnd = performance.now();
    if (!this.frameAuditEnabled) {
      this.lastCallbackEnd = callbackEnd;
      return;
    }

    this.frameAudit.callbackCpuMs = callbackEnd - this.frameAudit.callbackStartMs;
    // Keep legacy CPU frame stat aligned with full callback timing.
    this.perfStats.total = this.frameAudit.callbackCpuMs;
    this.lastCallbackEnd = callbackEnd;

    let accounted = 0;
    for (const phase of FRAME_AUDIT_PHASE_ORDER) {
      accounted += this.frameAudit.phases[phase];
    }
    this.frameAudit.accountedMs = accounted;
    this.frameAudit.unaccountedMs = Math.max(0, this.frameAudit.callbackCpuMs - accounted);

    this.frameAuditDisplay.frameIntervalMs = this.frameAudit.frameIntervalMs;
    this.frameAuditDisplay.preCallbackWaitMs = this.frameAudit.preCallbackWaitMs;
    this.frameAuditDisplay.callbackStartMs = this.frameAudit.callbackStartMs;
    this.frameAuditDisplay.callbackCpuMs = this.frameAudit.callbackCpuMs;
    this.frameAuditDisplay.simSteps = this.frameAudit.simSteps;
    this.frameAuditDisplay.accountedMs = this.frameAudit.accountedMs;
    this.frameAuditDisplay.unaccountedMs = this.frameAudit.unaccountedMs;
    for (const phase of FRAME_AUDIT_PHASE_ORDER) {
      this.frameAuditDisplay.phases[phase] = this.frameAudit.phases[phase];
    }
    for (const phase of SIM_BREAKDOWN_META) {
      this.simBreakdownDisplay[phase.key] = this.simBreakdown[phase.key];
    }
    // Keep "Sim" in Frame Composition and Sim Breakdown in lockstep.
    // On some platforms (notably Windows), nested performance.now() samples can quantize differently.
    const simBreakdownTotal = SIM_BREAKDOWN_META.reduce((sum, phase) => sum + this.simBreakdownDisplay[phase.key], 0);
    this.frameAuditDisplay.phases.fixedSimulation = simBreakdownTotal;
    let displayAccounted = 0;
    for (const phase of FRAME_AUDIT_PHASE_ORDER) {
      displayAccounted += this.frameAuditDisplay.phases[phase];
    }
    this.frameAuditDisplay.accountedMs = displayAccounted;
    this.frameAuditDisplay.unaccountedMs = Math.max(0, this.frameAuditDisplay.callbackCpuMs - displayAccounted);

    const info = this.renderer.info;
    const allPortals = this.levelManager.getAllPortals();
    this.perfDisplay.physics = this.perfStats.physics;
    this.perfDisplay.portalRender = this.perfStats.portalRender;
    this.perfDisplay.mainRender = this.perfStats.mainRender;
    this.perfDisplay.particles = this.perfStats.particles;
    this.perfDisplay.postProcess = this.perfStats.postProcess;
    this.perfDisplay.total = this.perfStats.total;
    this.perfDisplay.gpuTime = this.perfStats.gpuTime;
    this.perfDisplay.gpuPortalRender = this.perfStats.gpuPortalRender;
    this.perfDisplay.gpuMainRender = this.perfStats.gpuMainRender;
    this.perfDisplay.gpuPostProcess = this.perfStats.gpuPostProcess;
    this.perfDisplay.drawCalls = info.render.calls;
    this.perfDisplay.triangles = info.render.triangles;
    this.perfDisplay.textures = info.memory.textures;
    this.perfDisplay.lineMaterialCount = this.levelManager.getLineMaterialCount();
    this.perfDisplay.portalTotal = allPortals.length;
    this.perfDisplay.portalVisible = this.portalRenderer.getVisiblePortalCount(allPortals, this.player.currentLevelId);
  }

  private resetSimBreakdown(): void {
    for (const phase of SIM_BREAKDOWN_META) {
      this.simBreakdown[phase.key] = 0;
    }
  }

  /**
   * Setup pause menu event listeners
   */
  private setupPauseMenu(): void {
    const resumeBtn = document.getElementById('resume-btn');
    resumeBtn?.addEventListener('click', () => {
      if (!this.isPaused) return;
      this.input.requestPointerLock();
      this.resumeGame();
    });

    // Resume on canvas click (click passes through overlay to canvas)
    // This works even if pointer lock fails due to browser's ESC cooldown
    this.renderer.domElement.addEventListener('click', () => {
      if (this.isPaused) {
        this.resumeGame();
      }
    });
    
    // Quality buttons
    this.qualityBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        const quality = btn.dataset.quality as 'low' | 'med' | 'high' | 'ultra';
        if (quality) {
          this.applyQuality(quality);
        }
      });
    });

    // Frame rate buttons
    this.frameRateBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        const value = btn.dataset.framerate;
        if (!value) return;
        if (value === 'unlocked') {
          this.applyFrameRateCap(null);
          return;
        }
        const parsed = Number(value);
        if (Number.isFinite(parsed) && parsed > 0) {
          this.applyFrameRateCap(parsed);
        }
      });
    });
    
    // Apply default quality on startup
    this.applyQuality(this.currentQuality);
    // Default frame rate cap on startup
    this.applyFrameRateCap(120);
  }

  private setStatsFrozen(frozen: boolean): void {
    this.isStatsFrozen = frozen;
  }

  /**
   * Pause the game
   */
  private pauseGame(): void {
    if (this.isPaused) return;
    this.isPaused = true;
    
    // Release pointer lock but keep autoLockOnClick enabled
    // This allows click-through resume button to work
    this.input.exitPointerLock();
    
    // Show pause menu, hide pause hint
    this.pauseOverlay.classList.add('visible');
    this.pauseHint.classList.add('hidden');
  }

  /**
   * Resume the game
   */
  private resumeGame(): void {
    if (!this.isPaused) return;
    this.isPaused = false;
    this.resumeTime = performance.now(); // Track resume time to prevent immediate re-pause
    
    // Hide pause menu, show pause hint
    this.pauseOverlay.classList.remove('visible');
    this.pauseHint.classList.remove('hidden');
  }

  private animate = (): void => {
    if (!this.running) return;
    requestAnimationFrame(this.animate);

    const now = performance.now();
    const rafDelta = now - this.lastRAFCallbackTime;
    this.lastRAFCallbackTime = now;
    if (this.frameRateCap !== null) {
      this.frameCapAccumulatorMs += rafDelta;
      const minElapsed = Math.max(0, this.frameRateIntervalMs - this.FRAME_CAP_EPSILON_MS);
      if (this.frameCapAccumulatorMs < minElapsed) {
        return;
      }
      // Consume one target interval but keep remainder to avoid long-term cadence drift.
      this.frameCapAccumulatorMs = Math.max(0, this.frameCapAccumulatorMs - this.frameRateIntervalMs);
      // After large stalls, drop excess carry so limiter recovers quickly.
      const maxCarry = this.frameRateIntervalMs * 2;
      if (this.frameCapAccumulatorMs > maxCarry) {
        this.frameCapAccumulatorMs = this.frameRateIntervalMs;
      }
    } else {
      this.frameCapAccumulatorMs = 0;
    }

    // Reset render stats for this frame (accumulates across all render calls)
    this.renderer.info.reset();

    // FPS calculation
    const frameDelta = now - this.lastFrameTime;
    const frameDeltaSec = Math.min(frameDelta / 1000, this.MAX_FRAME_DELTA_SEC);
    this.beginFrameAudit(now, frameDelta);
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
      if (!this.showPerfStats) {
        this.setStatsFrozen(false);
      }
    }
    if (this.showPerfStats && this.input.wasKeyJustPressed('KeyF')) {
      this.setStatsFrozen(!this.isStatsFrozen);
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

    // Toggle no-clip free-fly mode with V
    if (this.input.wasKeyJustPressed('KeyV')) {
      this.toggleFreeFlyMode();
    }

    // Debug toggles (only when perf stats visible)
    if (this.showPerfStats) {
      if (this.input.wasKeyJustPressed('Digit1')) {
        this.debugToggles.postProcessing = !this.debugToggles.postProcessing;
        // Sync portal gamma mode - when post-processing is OFF, portals convert to sRGB themselves
        this.updatePortalGammaMode();
      }
      if (this.input.wasKeyJustPressed('Digit2')) {
        this.debugToggles.particles = !this.debugToggles.particles;
        // Update all portal particle visibility
        const allPortals = this.levelManager.getAllPortals();
        for (const portal of allPortals) {
          portal.setParticlesVisible(this.debugToggles.particles);
          // When particles are disabled, force CPU particle simulation off too.
          if (!this.debugToggles.particles) {
            portal.setParticleUpdatesEnabled(false);
          }
        }
        // Update grapple system particle visibility
        this.grappleSystem.setParticlesEnabled(this.debugToggles.particles);
      }
      if (this.input.wasKeyJustPressed('Digit4')) {
        this.debugToggles.portalRenders = !this.debugToggles.portalRenders;
      }
      // 5: Cycle portal render resolution
      if (this.input.wasKeyJustPressed('Digit5')) {
        this.portalResManualOverride = true;
        this.portalResIndex = (this.portalResIndex + 1) % this.PORTAL_RES_OPTIONS.length;
        this.portalRenderer.setManualResolution(this.PORTAL_RES_OPTIONS[this.portalResIndex]);
      }
      // 6: Toggle HalfFloat render target
      if (this.input.wasKeyJustPressed('Digit6')) {
        this.debugToggles.halfFloat = !this.debugToggles.halfFloat;
        this.recreateRenderTarget();
      }
      // H: Toggle portal render target format (F16/U8)
      if (this.input.wasKeyJustPressed('KeyH')) {
        this.debugToggles.portalHalfFloat = !this.debugToggles.portalHalfFloat;
        this.updatePortalRenderTargetType();
      }
      // 7: Toggle FXAA (both dither pass and portal shader)
      if (this.input.wasKeyJustPressed('Digit7')) {
        this.debugToggles.fxaa = !this.debugToggles.fxaa;
        this.aaEnabled = this.debugToggles.fxaa;
        this.ditherMaterial.uniforms.aaEnabled.value = this.aaEnabled;
        // Also toggle portal FXAA (replaces MSAA for anti-aliasing in portals)
        for (const portal of this.levelManager.getAllPortals()) {
          portal.setFXAA(this.debugToggles.fxaa);
        }
      }
      // 8: Toggle dithering
      if (this.input.wasKeyJustPressed('Digit8')) {
        this.debugToggles.dither = !this.debugToggles.dither;
        this.ditherMaterial.uniforms.ditherEnabled.value = this.debugToggles.dither;
      }
      // 9: Toggle Level 3 debris
      if (this.input.wasKeyJustPressed('Digit9')) {
        this.debugToggles.debris = !this.debugToggles.debris;
        const level3 = this.levelManager.getLevel<Level3>(3);
        if (level3) {
          level3.setDebrisVisible(this.debugToggles.debris);
        }
      }
      // 0: Toggle LineMaterial resolution updates during portal renders
      if (this.input.wasKeyJustPressed('Digit0')) {
        this.debugToggles.portalResUpdate = !this.debugToggles.portalResUpdate;
      }
      // T: Toggle Level 3 in portal renders
      if (this.input.wasKeyJustPressed('KeyT')) {
        this.debugToggles.level3InPortal = !this.debugToggles.level3InPortal;
      }
      // Y: Toggle Level 2 in portal renders
      if (this.input.wasKeyJustPressed('KeyY')) {
        this.debugToggles.level2InPortal = !this.debugToggles.level2InPortal;
      }
      // U: Toggle dither pass (isolates scene-to-texture vs dither pass cost)
      if (this.input.wasKeyJustPressed('KeyU')) {
        this.debugToggles.ditherPass = !this.debugToggles.ditherPass;
      }
      // I: Toggle raw passthrough (bypasses all shader processing, just copies texture)
      if (this.input.wasKeyJustPressed('KeyI')) {
        this.debugToggles.rawPassthrough = !this.debugToggles.rawPassthrough;
        this.ditherMaterial.uniforms.rawPassthrough.value = this.debugToggles.rawPassthrough;
      }
      // O: Toggle Nearest vs Linear filtering (1 texel vs 4 per sample)
      if (this.input.wasKeyJustPressed('KeyO')) {
        this.debugToggles.nearestFilter = !this.debugToggles.nearestFilter;
        const filter = this.debugToggles.nearestFilter ? THREE.NearestFilter : THREE.LinearFilter;
        this.mainRenderTarget.texture.minFilter = filter;
        this.mainRenderTarget.texture.magFilter = filter;
        this.mainRenderTarget.texture.needsUpdate = true;
      }
      // G: Toggle portal gamma correction (debug for color consistency issues)
      if (this.input.wasKeyJustPressed('KeyG')) {
        this.debugToggles.portalGamma = !this.debugToggles.portalGamma;
        this.updatePortalGammaMode();
      }
    }

    // Poll for GPU timer result from previous frame
    this.pollGPUTimer();

    // Handle pause/resume
    const escPressed = this.input.wasKeyJustPressed('Escape');
    const justUnlocked = this.input.wasJustUnlocked();
    const justLocked = this.input.wasJustLocked();
    // Ignore unlock events within 500ms of resuming to prevent immediate re-pause
    const recentlyResumed = performance.now() - this.resumeTime < 500;
    
    // Resume when pointer lock is acquired while paused (click-through resume button)
    if (justLocked && this.isPaused) {
      this.resumeGame();
    }
    // Pause when pointer lock is lost (ESC or click away)
    else if ((escPressed || justUnlocked) && !recentlyResumed && !this.isPaused) {
      this.pauseGame();
    }

    // Show/hide pause hint based on pointer lock state
    if (this.input.isLocked && !this.isPaused) {
      this.pauseHint.classList.remove('hidden');
    } else {
      this.pauseHint.classList.add('hidden');
    }
    this.closeFramePhase('frameBookkeeping');

    // Skip game updates when paused
    if (this.isPaused) {
      this.simulationAccumulator = 0;
      this.resetSimBreakdown();
      this.frameAudit.simSteps = 0;
      this.closeFramePhase('gameplay');
      this.finalizeFrameAudit();
      return;
    }

    // Track Level 5 key presses (processed after physics)
    const level5AddPressed = this.input.wasKeyJustPressed('Equal');
    const level5RemovePressed = this.input.wasKeyJustPressed('Minus');
    const level5ToggleShrinkPressed = this.input.wasKeyJustPressed('KeyK');

    // Check for first player movement (tutorial)
    if (!this.hasPlayerMoved) {
      const isMoving = this.input.isKeyDown('KeyW') || 
                       this.input.isKeyDown('KeyA') || 
                       this.input.isKeyDown('KeyS') || 
                       this.input.isKeyDown('KeyD');
      if (isMoving) {
        this.hasPlayerMoved = true;
        this.dismissStartupLogo();
        // Turn green, then fade out
        this.completeTutorial();
      }
    }

    // Handle slowdown (Shift key) with capacity system
    const wantsSlowdown = !this.freeFlyEnabled &&
      (this.input.isKeyDown('ShiftLeft') || this.input.isKeyDown('ShiftRight'));
    
    // Can only use slowdown if we have capacity AND not exhausted (or recharged past threshold)
    const canUseSlowdown = this.slowdownCapacity > 0 && !this.slowdownExhausted;
    this.isSlowdown = wantsSlowdown && canUseSlowdown;
    
    if (this.isSlowdown) {
      // Consume capacity (1 second of capacity per real second of slowdown)
      this.slowdownCapacity -= frameDeltaSec;
      if (this.slowdownCapacity <= 0) {
        this.slowdownCapacity = 0;
        this.slowdownExhausted = true; // Must recharge to threshold before using again
      }
      
      this.slowdownOverlay.classList.add('active');
      this.input.setSensitivityMultiplier(0.55); // Lower mouse sensitivity during slowdown
      
      // Complete slowdown tutorial if it's currently active
      if (this.slowdownTutorialActive) {
        this.slowdownTutorialActive = false;
        this.shownSlowdownTutorial = true; // Only mark as completed when player actually uses SHIFT
        this.completeTutorial();
      }
    } else {
      // Recharge capacity when not using slowdown
      this.slowdownCapacity += frameDeltaSec * this.SLOWDOWN_RECHARGE_RATE;
      if (this.slowdownCapacity > this.SLOWDOWN_MAX_CAPACITY) {
        this.slowdownCapacity = this.SLOWDOWN_MAX_CAPACITY;
      }
      
      // Reset exhausted state once we've recharged past the threshold
      if (this.slowdownExhausted && this.slowdownCapacity >= this.SLOWDOWN_MAX_CAPACITY * this.SLOWDOWN_RECHARGE_THRESHOLD) {
        this.slowdownExhausted = false;
      }
      
      this.slowdownOverlay.classList.remove('active');
      this.input.setSensitivityMultiplier(1.0);
    }

    let t0: number;
    const timeScale = this.isSlowdown ? this.SLOWDOWN_FACTOR : 1.0;

    // Handle grapple input once per render frame (edge-triggered input state)
    this.handleGrapple();
    this.closeFramePhase('gameplay');

    // Run fixed simulation steps independent of render FPS.
    this.simulationAccumulator += frameDeltaSec;
    this.perfStats.physics = 0;
    this.perfStats.particles = 0;
    const fixedSimPhaseStart = performance.now();
    this.resetSimBreakdown();

    let simSteps = 0;
    while (this.simulationAccumulator >= this.FIXED_STEP && simSteps < this.MAX_SIM_STEPS) {
      this.simulateFixedStep(this.FIXED_STEP, timeScale);
      this.simulationAccumulator -= this.FIXED_STEP;
      simSteps++;
    }
    if (simSteps === this.MAX_SIM_STEPS) {
      // Drop excess lag to prevent a spiral-of-death after large frame hitches.
      this.simulationAccumulator = Math.min(this.simulationAccumulator, this.FIXED_STEP);
    }
    const fixedSimPhaseElapsedMs = performance.now() - fixedSimPhaseStart;
    const fixedSimCategorizedMs = SIM_BREAKDOWN_META.reduce((sum, phase) => sum + this.simBreakdown[phase.key], 0);
    const fixedSimUnattributedMs = Math.max(0, fixedSimPhaseElapsedMs - fixedSimCategorizedMs);
    this.simBreakdown.other += fixedSimUnattributedMs;
    this.frameAudit.simSteps = simSteps;
    this.closeFramePhase('fixedSimulation');

    // Level 0 portal stress test controls (after simulation updates)
    if (this.player.currentLevelId === 0) {
      const level0 = this.levelManager.getLevel<Level0>(0);
      if (level0) {
        if (level5RemovePressed) {
          level0.removePortalPair();
        }
        if (level5AddPressed) {
          level0.addPortalPair();
        }
        if (level5ToggleShrinkPressed) {
          level0.toggleProximityShrinking();
        }
      }
    }

    // Check for jump tutorial trigger in Level 1
    this.checkJumpTutorial();

    // Level 2 portal-jump trigger (no tutorial text)
    this.checkLevel2PortalJumpTrigger();

    // Complete grapple tutorial only after maintaining a connected grapple for a short duration
    this.checkGrappleTutorialProgress(frameDeltaSec);

    // Check for slowdown tutorial trigger in Level 3
    this.checkSlowdownTutorial();

    // Check for nearby signposts
    this.checkSignposts();

    // Keep camera look responsive when render FPS exceeds simulation tick rate.
    this.player.refreshCameraTransform();

    const allPortals = this.levelManager.getAllPortals();
    const physicsCameraPos = this.camera.position.clone();
    const physicsCameraQuat = this.camera.quaternion.clone();
    const renderAlpha = Math.min(1, this.simulationAccumulator / this.FIXED_STEP);
    const prevCameraPos = this.player.previousPosition;

    // Interpolate only position between previous/current physics states for smooth motion.
    // Keep rotation immediate to avoid mouse-look hitching from fixed-step interpolation.
    this.camera.position.lerpVectors(prevCameraPos, physicsCameraPos, renderAlpha);
    // Rebuild grapple visuals against the interpolated render camera so cable/hand alignment stays correct.
    // dt=0 keeps this as a pure pose sync (no simulation advancement).
    if (this.grappleSystem.isActive() || this.grappleSystem.hasActiveVisualAnimation()) {
      this.grappleSystem.update(this.player.position, this.camera, 0, timeScale);
    }

    // Start GPU timing for render phase breakdown.
    this.beginGPUFrameTiming();
    this.closeFramePhase('renderSetup');

    // Render portal views with level culling
    // Each portal only renders its destination level for GPU efficiency
    t0 = performance.now();
    this.startGPUTimerPhase('portalRender');
    if (this.debugToggles.portalRenders) {
      // Filter portals based on debug toggles - skip rendering certain destinations
      const filteredPortals = allPortals.filter(p => {
        if (!p.destination) return true;
        const destLevel = p.destination.levelId;
        if (destLevel === 3 && !this.debugToggles.level3InPortal) return false;
        if (destLevel === 2 && !this.debugToggles.level2InPortal) return false;
        return true;
      });
      
      // Temporarily disable resolution/scale callbacks if toggle is off
      const resCallback = this.debugToggles.portalResUpdate 
        ? (w: number, h: number) => this.levelManager.onResize(w, h)
        : null;
      const scaleCallback = this.debugToggles.portalResUpdate
        ? (scale: number) => this.levelManager.setMinPixelWidthScale(scale)
        : null;
      this.portalRenderer.setResolutionUpdateCallback(resCallback!);
      this.portalRenderer.setMinPixelWidthScaleCallback(scaleCallback!);
      
      this.portalRenderer.renderAll(
        filteredPortals, 
        this.scene,
        this.player.currentLevelId,
        // Before each portal render: show only the destination level and set grapple visibility
        (sourcePortal: Portal, destLevelId: number) => {
          this.levelManager.showOnlyLevel(destLevelId, false); // Don't touch portal visibility (handled by renderPortal)
          // Show grapple segments that go through this portal
          this.grappleSystem.setPortalRenderMode(sourcePortal);
        },
        // After all portal renders: restore grapple to main render mode
        () => {
          this.grappleSystem.setMainRenderMode();
        }
      );
      
      // Restore callbacks
      this.portalRenderer.setResolutionUpdateCallback((w, h) => this.levelManager.onResize(w, h));
      this.portalRenderer.setMinPixelWidthScaleCallback((scale) => this.levelManager.setMinPixelWidthScale(scale));
    }
    this.endGPUTimerPhase();
    this.perfStats.portalRender = performance.now() - t0;
    this.closeFramePhase('portalRender');

    // Render main view - show only current level
    t0 = performance.now();
    this.startGPUTimerPhase('mainRender');
    this.levelManager.showOnlyLevel(this.player.currentLevelId);
    
    // Render scene to offscreen target (or directly to screen if post-processing disabled)
    if (this.debugToggles.postProcessing) {
      this.renderer.setRenderTarget(this.mainRenderTarget);
    } else {
      this.renderer.setRenderTarget(null);
    }
    this.renderer.render(this.scene, this.camera);
    this.endGPUTimerPhase();
    this.perfStats.mainRender = performance.now() - t0;
    this.closeFramePhase('mainRender');
    
    // Apply dithering post-process to final output (reduces color banding)
    t0 = performance.now();
    this.startGPUTimerPhase('postProcess');
    if (this.debugToggles.postProcessing) {
      this.renderer.setRenderTarget(null);
      // Only render dither pass if enabled (allows isolating scene-to-texture cost)
      if (this.debugToggles.ditherPass) {
        this.renderer.render(this.ditherScene, this.ditherCamera);
      }
    }
    this.endGPUTimerPhase();
    this.perfStats.postProcess = performance.now() - t0;
    this.closeFramePhase('postProcess');
    this.finalizeGPUFrameTiming();
    
    // Restore all visibility after rendering (for physics raycasts, etc.)
    this.levelManager.showAllLevels();
    // Restore exact physics camera state for gameplay logic.
    this.camera.position.copy(physicsCameraPos);
    this.camera.quaternion.copy(physicsCameraQuat);
    // Restore grapple visuals/segment state to the exact physics pose for next simulation tick.
    if (this.grappleSystem.isActive() || this.grappleSystem.hasActiveVisualAnimation()) {
      this.grappleSystem.update(this.player.position, this.camera, 0, timeScale);
    }
    
    this.closeFramePhase('restoreState');

    // Update HUD
    this.updateHUD();
    this.finalizeFrameAudit();
  };

  private simulateFixedStep(baseDt: number, timeScale: number): void {
    const dt = baseDt * timeScale;
    const stepStart = performance.now();
    let stepCategorizedMs = 0;

    // Physics timing
    let t0 = performance.now();
    this.world.step();
    const physicsMs = performance.now() - t0;
    this.perfStats.physics += physicsMs;
    this.simBreakdown.physics += physicsMs;
    stepCategorizedMs += physicsMs;

    // Process any pending level changes AFTER physics step
    // This prevents modifying physics world during step
    t0 = performance.now();
    if (this.levelManager.processPendingLevelChanges()) {
      // Sync gamma mode for any new portals from loaded levels
      this.updatePortalGammaMode();
      this.updatePortalRenderTargetType();
    }

    // Stream pending level build steps with a fixed frame budget.
    // Running this on the simulation clock keeps work stable across render FPS.
    if (this.levelManager.updateStreamingLoads(this.LEVEL_STREAM_BUDGET_MS)) {
      // Re-sync gamma for portals that finished streaming this tick
      this.updatePortalGammaMode();
      this.updatePortalRenderTargetType();
    }
    const levelStreamingMs = performance.now() - t0;
    this.simBreakdown.levelStreaming += levelStreamingMs;
    stepCategorizedMs += levelStreamingMs;

    // Check if grappling for physics mode
    t0 = performance.now();
    const isGrappling = this.grappleSystem.isActive();

    if (this.freeFlyEnabled) {
      // Free-fly mode bypasses collision/gravity and character controller.
      this.player.updateFreeFly(dt, timeScale);
    } else if (isGrappling) {
      // GRAPPLING: Use pendulum physics
      const playerPos = this.player.position;
      const playerSwingVelocity = this.player.getSwingVelocity();
      const anchorPoint = this.grappleSystem.getAnchorPoint(playerPos);
      // Use effective rope length - accounts for rope used in through-portal segments
      const effectiveRopeLength = this.grappleSystem.getEffectiveRopeLength();
      
      // Get portal centering assist (helps player glide through portal center)
      // Pass velocity for anticipatory correction when approaching at an angle
      const centeringAssist = this.grappleSystem.getPortalCenteringAssist(playerPos, playerSwingVelocity);
      
      // Reel in the rope at a constant rate (also slowed), but stop when near target
      if (!this.grappleSystem.hasReachedTarget()) {
        this.grappleSystem.reelIn(dt);
      }
      
      // Update swing physics (handles gravity, input, movement, and centering assist)
      this.player.updateSwinging(dt, anchorPoint, effectiveRopeLength, centeringAssist);
      
      // Apply rope constraint if rope is taut
      if (anchorPoint) {
        this.player.applyRopeConstraint(anchorPoint, effectiveRopeLength, dt);
      }
    } else {
      // NORMAL: Use character controller physics
      this.player.update(dt, timeScale);
    }

    // Check death plane (fade out / respawn) unless free-fly is active.
    if (this.freeFlyEnabled) {
      this.deathFadeOverlay.style.opacity = '0';
    } else {
      this.checkDeathPlane(dt);
    }
    const playerMs = performance.now() - t0;
    this.simBreakdown.player += playerMs;
    stepCategorizedMs += playerMs;

    // Update portal effects (lightning, expansion)
    t0 = performance.now();
    const allPortals = this.levelManager.getAllPortals();
    const playerPos = this.player.position;
    
    // Disable particle updates for off-screen portals (CPU optimization)
    // Bounding spheres are still updated for GPU frustum culling during portal renders
    if (this.debugToggles.particles) {
      this.applyPortalParticleQuality(allPortals);
      this.portalRenderer.updateParticleVisibility(
        allPortals,
        this.player.currentLevelId,
        this.throughPortalParticleUpdates
      );
    }
    
    for (const portal of allPortals) {
      portal.update(dt, playerPos);
    }
    const portalsMs = performance.now() - t0;
    this.perfStats.particles += portalsMs;
    this.simBreakdown.portals += portalsMs;
    stepCategorizedMs += portalsMs;

    // Update Level 0 animated blocks (if player is in Level 0)
    if (this.player.currentLevelId === 0) {
      const level0 = this.levelManager.getLevel<Level0>(0);
      if (level0) {
        level0.updateBlocks(dt);
      }
    }

    t0 = performance.now();
    // Check portal crossings (after physics so crossing detection works correctly)
    this.checkPortalCrossings(dt);

    // Update Level 2 Grapple Gun pickup (spin + touch unlock)
    this.checkGrappleGunPickup(dt);

    // Update grapple visuals AFTER portal crossings so line is correct after teleport
    // Pass dt and timeScale for launch/retract animations to respect slowdown
    this.grappleSystem.update(this.player.position, this.camera, dt, timeScale);
    const interactionsMs = performance.now() - t0;
    this.simBreakdown.interactions += interactionsMs;
    stepCategorizedMs += interactionsMs;

    const stepTotalMs = performance.now() - stepStart;
    const uncategorizedMs = Math.max(0, stepTotalMs - stepCategorizedMs);
    this.simBreakdown.other += uncategorizedMs;
  }

  private handleGrapple(): void {
    const isLeftMouseDown = this.input.isLeftMouseDown();
    const rangeMultiplier = this.isSlowdown ? this.SLOWDOWN_RANGE_MULTIPLIER : 1.0;

    if (this.freeFlyEnabled) {
      if (this.grappleSystem.isActive()) {
        this.player.stopSwinging();
        this.grappleSystem.release();
      }
      this.wasLeftMouseDown = isLeftMouseDown;
      return;
    }

    if (!this.isGrappleUnlocked) {
      this.wasLeftMouseDown = isLeftMouseDown;
      return;
    }
    
    // Fire grapple on left mouse press (not hold)
    if (isLeftMouseDown && !this.wasLeftMouseDown && this.input.isLocked) {
      if (!this.grappleSystem.isActive()) {
        // Try to fire grapple (extended range during slowdown)
        const portals = this.levelManager.getAllPortals();
        const grappleTargets = this.levelManager.getGrappleRaycastCandidates();
        const didFire = this.grappleSystem.fire(this.camera, portals, grappleTargets, rangeMultiplier);
        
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

  private toggleFreeFlyMode(): void {
    this.freeFlyEnabled = !this.freeFlyEnabled;

    // Ensure grapple state cannot fight free-fly movement.
    if (this.freeFlyEnabled && this.grappleSystem.isActive()) {
      this.player.stopSwinging();
      this.grappleSystem.release();
    }

    if (this.freeFlyEnabled) {
      this.deathFadeInProgress = false;
      this.deathFadeInAlpha = 0;
      this.deathFadeOverlay.style.opacity = '0';
    }

    // Keep input/UI state coherent when toggling.
    this.wasLeftMouseDown = false;
    this.isSlowdown = false;
    this.slowdownOverlay.classList.remove('active');
    this.input.setSensitivityMultiplier(1.0);
  }

  private checkGrappleGunPickup(dt: number): void {
    const level2 = this.levelManager.getLevel<Level2>(2);
    if (!level2) return;

    // Keep Level 2 pickup state consistent with global grapple unlock state.
    level2.setGrappleGunCollected(this.isGrappleUnlocked);
    level2.updatePortalPracticeReveal(dt);

    if (this.isGrappleUnlocked) return;

    const pickedUp = level2.updateGrappleGun(this.player.position, dt);
    if (!pickedUp) return;

    this.isGrappleUnlocked = true;
    level2.setGrappleGunCollected(true);

    this.showTutorial('Grapple Gun acquired!', { variant: 'item-unlock' });
    this.dismissSignpost();
    this.completeTutorial({
      delayMs: 1300,
      applySuccessStyle: false,
      onHidden: () => this.showGrappleTutorialInLevel2(),
    });
  }

  private showGrappleTutorialInLevel2(): void {
    if (!this.isGrappleUnlocked || this.player.currentLevelId !== 2 || this.shownGrappleTutorial) return;
    this.shownGrappleTutorial = true;
    this.grappleTutorialActive = true;
    this.grappleTutorialConnectedTime = 0;
    this.showTutorial('Click to grapple!');
    this.dismissSignpost();
  }

  private checkGrappleTutorialProgress(dtSec: number): void {
    if (!this.grappleTutorialActive) return;

    if (this.grappleSystem.isActive()) {
      this.grappleTutorialConnectedTime += dtSec;
      if (!this.hasPlayerGrappled && this.grappleTutorialConnectedTime >= 0.5) {
        this.hasPlayerGrappled = true;
        this.grappleTutorialActive = false;
        this.completeTutorial();
      }
      return;
    }

    this.grappleTutorialConnectedTime = 0;
  }

  /**
   * Check death plane and handle fade/respawn
   * Returns true if player was respawned (to skip other updates)
   */
  private checkDeathPlane(dt: number): boolean {
    // If we're fading in after respawn, continue the fade
    if (this.deathFadeInProgress) {
      this.deathFadeInAlpha -= this.DEATH_FADE_IN_SPEED * dt;
      if (this.deathFadeInAlpha <= 0) {
        this.deathFadeInAlpha = 0;
        this.deathFadeInProgress = false;
      }
      this.deathFadeOverlay.style.opacity = this.deathFadeInAlpha.toString();
      return false; // Don't respawn again, just fading in
    }

    // Get current level's death plane config
    const currentLevel = this.levelManager.getLevel(this.player.currentLevelId);
    if (!currentLevel) return false;
    
    const deathPlane = currentLevel.getDeathPlane();
    if (!deathPlane) {
      // No death plane for this level - ensure overlay is clear
      this.deathFadeOverlay.style.opacity = '0';
      return false;
    }

    const playerY = this.player.position.y;
    const { fadeStartY, fadeEndY, respawnLevelId, respawnLocalPosition, respawnYaw } = deathPlane;

    // Check if player has hit the death threshold
    if (playerY <= fadeEndY) {
      const respawnLevel = this.levelManager.getLevel(respawnLevelId);
      if (!respawnLevel) {
        console.warn(`Respawn level ${respawnLevelId} not found`);
        this.deathFadeOverlay.style.opacity = '0';
        return false;
      }

      const respawnPosition = {
        x: respawnLevel.origin.x + respawnLocalPosition.x,
        y: respawnLevel.origin.y + respawnLocalPosition.y,
        z: respawnLevel.origin.z + respawnLocalPosition.z,
      };

      // Respawn player
      this.player.respawnAt(respawnPosition, respawnYaw);
      
      // Update current level if respawning to a different level
      if (respawnLevelId !== this.player.currentLevelId) {
        this.player.currentLevelId = respawnLevelId;
        // Ensure the respawn level and its neighbors are loaded
        this.levelManager.ensureAdjacentLevelsLoaded(respawnLevelId);
        this.levelManager.processPendingLevelChanges();
        this.rebaseWorldToLevel(respawnLevelId);
      }
      
      // Release grapple if active
      if (this.grappleSystem.isActive()) {
        this.player.stopSwinging();
        this.grappleSystem.release();
      }
      
      // Start fade-in effect (screen is 100% black, fade to clear)
      this.deathFadeInProgress = true;
      this.deathFadeInAlpha = 1.0;
      this.deathFadeOverlay.style.opacity = '1';
      
      return true;
    }

    // Calculate fade amount based on Y position
    if (playerY < fadeStartY) {
      // Linear interpolation: fadeStartY = 0% opacity, fadeEndY = 100% opacity
      const fadeRange = fadeStartY - fadeEndY;
      const fadeAmount = (fadeStartY - playerY) / fadeRange;
      const opacity = Math.min(1, Math.max(0, fadeAmount));
      this.deathFadeOverlay.style.opacity = opacity.toString();
    } else {
      // Above fade start - no fade
      this.deathFadeOverlay.style.opacity = '0';
    }

    return false;
  }

  private checkPortalCrossings(dt: number): void {
    // Check all loaded portals, not just current level (player might be near cross-level portal)
    const portals = this.levelManager.getAllPortals();
    const prevPos = this.player.previousPosition;
    const currPos = this.player.position;
    // Use measured movement velocity from this simulation tick.
    // This avoids over/under-shoot from internal velocity state divergence (especially while grappling).
    const safeDt = Math.max(dt, 0.0001);
    const measuredVelocity = currPos.clone().sub(prevPos).multiplyScalar(1 / safeDt);
    const velocity = Number.isFinite(measuredVelocity.x) &&
      Number.isFinite(measuredVelocity.y) &&
      Number.isFinite(measuredVelocity.z)
      ? measuredVelocity
      : this.player.getVelocity();

    for (const portal of portals) {
      // Pass camera's near clip distance to teleport before visually crossing
      const crossing = portal.checkCrossing(prevPos, currPos, this.camera.near);
      if (crossing) {
        const preTeleportPlayerPos = currPos.clone();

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

        // Update grapple if active - pass new position and camera for immediate segment correction
        if (this.grappleSystem.isActive()) {
          this.grappleSystem.onPlayerTeleport(
            portal,
            this.player.position,
            this.camera,
            preTeleportPlayerPos
          );
        }

        // Update current level if portal leads to different level
        if (portal.destination && portal.destination.levelId !== this.player.currentLevelId) {
          const newLevelId = portal.destination.levelId;
          this.player.currentLevelId = newLevelId;

          // Load adjacent levels - process immediately since we're after world.step()
          this.levelManager.ensureAdjacentLevelsLoaded(newLevelId);
          this.levelManager.processPendingLevelChanges();
          this.rebaseWorldToLevel(newLevelId);

        }

        // Check for slowdown tutorial trigger in Level 3 (halfway point)
        this.checkSlowdownTutorial();

        // Trigger fade-in effect for portal meshes (except the portal pair we just used)
        // portal = entrance (what we walked into)
        // portal.destination = exit (where we came out, now behind us)
        // Neither the exit NOR the entrance should fade - they're a linked pair
        // Without this, walking backwards after teleport shows entrance fading through exit
        for (const p of portals) {
          if (p !== portal && p !== portal.destination) {
            p.startFadeIn();
          }
        }

        break;
      }
    }
  }

  /**
   * Check if player has reached the jump tutorial trigger in Level 1
   */
  private checkJumpTutorial(): void {
    // Dismiss tutorial if player leaves Level 1 while it's active
    if ((this.jumpTutorialActive || this.level1DoubleJumpTutorialActive) && this.player.currentLevelId !== 1) {
      this.jumpTutorialActive = false;
      this.level1DoubleJumpTutorialActive = false;
      this.clearTutorialDismissTimeout();
      this.tutorialText.classList.remove('visible');
      this.tutorialText.classList.remove('item-unlock-visible');
      return;
    }

    if (this.player.currentLevelId !== 1) return;

    const level1 = this.levelManager.getLevel<Level1>(1);
    if (!level1) return;

    if (!this.shownJumpTutorial) {
      // Complete tutorial only when player has crossed fully past the pit
      if (this.jumpTutorialActive && level1.hasClearedJumpPit(this.player.position.z)) {
        this.jumpTutorialActive = false;
        this.shownJumpTutorial = true;
        this.completeTutorial();
        return;
      }

      // Show while approaching the pit; do not dismiss on key press
      if (!this.jumpTutorialActive && level1.isAtJumpTutorialTrigger(this.player.position.z)) {
        this.jumpTutorialActive = true;
        this.showTutorial('Jump with SPACE');
        this.dismissSignpost(); // Only one message at a time
      }
      return;
    }

    if (this.shownLevel1DoubleJumpTutorial) return;

    if (this.level1DoubleJumpTutorialActive && level1.hasClearedDoubleJumpPit(this.player.position.z)) {
      this.level1DoubleJumpTutorialActive = false;
      this.shownLevel1DoubleJumpTutorial = true;
      this.completeTutorial();
      return;
    }

    if (!this.level1DoubleJumpTutorialActive && level1.isAtDoubleJumpTutorialTrigger(this.player.position.z)) {
      this.level1DoubleJumpTutorialActive = true;
      this.hasShownLevel1DoubleJumpTutorialText = true;
      this.showTutorial('Double jump!');
      this.dismissSignpost(); // Only one message at a time
    }
  }

  /**
   * Rebase world coordinates so the target level origin is centered near (0,0,0).
   * Called on cross-level transitions to keep float precision stable.
   */
  private rebaseWorldToLevel(levelId: number): void {
    const level = this.levelManager.getLevel(levelId);
    if (!level) return;

    const offset = level.origin.clone().multiplyScalar(-1);
    if (offset.lengthSq() < 0.000001) return;

    this.levelManager.rebaseWorld(offset);
    this.player.applyWorldOffset(offset);
    this.grappleSystem.applyWorldOffset(offset);
  }

  /**
   * Trigger Level 2's exit portal jump when player reaches the trigger zone.
   * No tutorial prompt is shown.
   */
  private checkLevel2PortalJumpTrigger(): void {
    if (this.player.currentLevelId !== 2) return;

    const level2 = this.levelManager.getLevel<Level2>(2);
    if (!level2) return;

    if (level2.isAtDoubleJumpTutorialTrigger(this.player.position.z) && !level2.hasExitPortalJumped()) {
      level2.triggerExitPortalJump();
    }
  }

  /**
   * Check if player has reached the slowdown tutorial trigger in Level 3
   */
  private checkSlowdownTutorial(): void {
    // Dismiss tutorial if player leaves Level 3 while it's active
    if (this.slowdownTutorialActive && this.player.currentLevelId !== 3) {
      this.slowdownTutorialActive = false;
      this.clearTutorialDismissTimeout();
      this.tutorialText.classList.remove('visible');
      this.tutorialText.classList.remove('item-unlock-visible');
      return;
    }
    
    // Only check in Level 3, and only if tutorial hasn't been shown yet
    if (this.player.currentLevelId !== 3 || this.shownSlowdownTutorial) return;
    
    // Only show after grapple tutorial has been completed
    if (!this.hasPlayerGrappled) return;
    
    const level3 = this.levelManager.getLevel<Level3>(3);
    if (!level3) return;
    
    // Check if player has reached the halfway point (and tutorial isn't already showing)
    if (level3.isAtSlowdownTutorialTrigger(this.player.position.z) && !this.slowdownTutorialActive) {
      this.slowdownTutorialActive = true;
      this.showTutorial('Press SHIFT to slow time!');
      this.dismissSignpost(); // Only one message at a time
      // No auto-dismiss - stays until player uses SHIFT or leaves Level 3
    }
  }

  /**
   * Check if player is near any signposts and show/hide messages
   */
  private checkSignposts(): void {
    const signposts = this.levelManager.getAllSignposts();
    const playerPos = this.player.position;
    
    // Get camera look direction
    const lookDirection = new THREE.Vector3();
    this.camera.getWorldDirection(lookDirection);
    
    // Find the nearest signpost the player is close to and facing
    let nearestMessage: string | null = null;
    let nearestSignpostColor: number | null = null;
    
    for (const signpost of signposts) {
      if (signpost.isPlayerNear(playerPos, lookDirection)) {
        nearestMessage = signpost.message;
        nearestSignpostColor = signpost.accentColor;
        break;
      }
    }
    
    // Show or hide the signpost message
    if (nearestMessage !== this.currentSignpostMessage) {
      this.currentSignpostMessage = nearestMessage;
      
      if (nearestMessage) {
        this.signpostMessage.textContent = nearestMessage;
        this.signpostMessage.classList.add('visible');
        this.signpostMessage.classList.add('signpost-style');
        // Apply the signpost's accent color as a CSS variable
        if (nearestSignpostColor !== null) {
          const colorHex = '#' + nearestSignpostColor.toString(16).padStart(6, '0');
        this.signpostMessage.style.setProperty('--signpost-color', colorHex);
        }
        // Dismiss tutorial when showing signpost (only one message at a time)
        this.clearTutorialDismissTimeout();
        this.tutorialText.classList.remove('visible');
        this.tutorialText.classList.remove('item-unlock-visible');
      } else {
        this.signpostMessage.classList.remove('visible');
        this.signpostMessage.classList.remove('signpost-style');
      }
    }
  }

  /**
   * Dismiss any currently showing signpost message
   */
  private dismissSignpost(): void {
    if (this.currentSignpostMessage) {
      this.currentSignpostMessage = null;
      this.signpostMessage.classList.remove('visible');
    }
  }

  private clearTutorialDismissTimeout(): void {
    if (this.tutorialDismissTimeout) {
      clearTimeout(this.tutorialDismissTimeout);
      this.tutorialDismissTimeout = null;
    }
    this.tutorialDismissCallback = null;
  }

  /**
   * Show a tutorial message, clearing any pending dismiss timeout
   */
  private showTutorial(message: string, options?: { variant?: 'default' | 'item-unlock' }): void {
    this.clearTutorialDismissTimeout();
    const variant = options?.variant ?? 'default';
    const showClass = variant === 'item-unlock' ? 'item-unlock-visible' : 'visible';
    const wasVisible = this.tutorialText.classList.contains('visible') || this.tutorialText.classList.contains('item-unlock-visible');
    this.tutorialText.classList.remove('visible');
    this.tutorialText.classList.remove('item-unlock-visible');
    this.tutorialText.classList.remove('success');
    this.tutorialText.classList.remove('item-unlock');
    if (variant === 'item-unlock') {
      this.tutorialText.classList.add('item-unlock');
    }
    this.tutorialText.textContent = message;
    if (wasVisible) {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => this.tutorialText.classList.add(showClass));
      });
    } else {
      requestAnimationFrame(() => this.tutorialText.classList.add(showClass));
    }
  }

  /**
   * Complete a tutorial with success animation, then dismiss after delay
   */
  private completeTutorial(options?: {
    delayMs?: number;
    applySuccessStyle?: boolean;
    onHidden?: () => void;
  }): void {
    this.clearTutorialDismissTimeout();
    if (options?.applySuccessStyle ?? true) {
      this.tutorialText.classList.add('success');
    }
    this.tutorialDismissCallback = options?.onHidden ?? null;
    this.tutorialDismissTimeout = setTimeout(() => {
      this.tutorialText.classList.remove('visible');
      this.tutorialText.classList.remove('item-unlock-visible');
      const callback = this.tutorialDismissCallback;
      this.tutorialDismissCallback = null;
      // Let exit animation finish before cleanup and follow-up toast.
      this.tutorialDismissTimeout = setTimeout(() => {
        this.tutorialText.classList.remove('success');
        this.tutorialText.classList.remove('item-unlock');
        this.tutorialDismissTimeout = null;
        if (callback) callback();
      }, 520);
    }, options?.delayMs ?? 1200);
  }

  /**
   * Fade out and remove startup logo so it no longer animates/renders.
   */
  private dismissStartupLogo(): void {
    if (this.hasDismissedStartupLogo) {
      return;
    }
    this.hasDismissedStartupLogo = true;
    if (!this.loadLogo) {
      return;
    }
    const computed = window.getComputedStyle(this.loadLogo);
    const currentOpacity = computed.opacity;
    const currentFilter = computed.filter === 'none' ? 'blur(0px)' : computed.filter;
    const parseCssTimeMs = (value: string): number => {
      const trimmed = value.trim();
      if (!trimmed) return 0;
      if (trimmed.endsWith('ms')) return Number.parseFloat(trimmed) || 0;
      if (trimmed.endsWith('s')) return (Number.parseFloat(trimmed) || 0) * 1000;
      return Number.parseFloat(trimmed) || 0;
    };
    const logoSegments = Array.from(this.loadLogo.querySelectorAll<SVGPathElement>('.tron-seg'));
    const undrawSegments: Array<{ segment: SVGPathElement; undrawDelayMs: number }> = [];
    let maxUndrawDelayMs = 0;

    // Freeze current visual state, then transition to hidden on next frame.
    this.loadLogo.style.animation = 'none';
    this.loadLogo.style.opacity = currentOpacity;
    this.loadLogo.style.filter = currentFilter;

    for (const segment of logoSegments) {
      const segmentComputed = window.getComputedStyle(segment);
      const rawLetterDelay = (segment.parentElement as HTMLElement | null)?.style.getPropertyValue('--d') ?? '';
      const letterDelayMs = parseCssTimeMs(rawLetterDelay);
      const undrawDelayMs = letterDelayMs * this.STARTUP_LOGO_UNDRAW_DELAY_SCALE;
      maxUndrawDelayMs = Math.max(maxUndrawDelayMs, undrawDelayMs);
      const currentDashOffset = Number.parseFloat(segmentComputed.strokeDashoffset);
      const safeDashOffset = Number.isFinite(currentDashOffset) ? currentDashOffset : 0;

      segment.style.animation = 'none';
      segment.style.transition = 'none';
      segment.style.strokeDashoffset = safeDashOffset.toString();
      undrawSegments.push({ segment, undrawDelayMs });
    }

    const pulseGroup = this.loadLogo.querySelector<HTMLElement>('.logo-pulse');
    if (pulseGroup) {
      pulseGroup.style.animation = 'none';
    }

    // Force style flush so the following frame animates instead of snapping.
    void this.loadLogo.offsetWidth;

    this.loadLogo.classList.add('dismissed');
    window.requestAnimationFrame(() => {
      if (!this.loadLogo) {
        return;
      }
      this.loadLogo.style.setProperty('--logo-backdrop-scale-y', '0');
      for (const { segment, undrawDelayMs } of undrawSegments) {
        segment.style.animation =
          `logo-undraw ${this.STARTUP_LOGO_UNDRAW_MS}ms cubic-bezier(0.33, 1, 0.68, 1) ${undrawDelayMs.toFixed(0)}ms forwards`;
      }
    });

    if (this.startupLogoDismissTimeout) {
      clearTimeout(this.startupLogoDismissTimeout);
    }
    const fadeDelayMs = this.STARTUP_LOGO_UNDRAW_MS + maxUndrawDelayMs + 40;
    this.startupLogoDismissTimeout = setTimeout(() => {
      if (!this.loadLogo) {
        this.startupLogoDismissTimeout = null;
        return;
      }
      this.loadLogo.style.opacity = '0';
      this.loadLogo.style.filter = 'blur(3px)';
      this.startupLogoDismissTimeout = setTimeout(() => {
        if (this.loadLogo) {
          this.loadLogo.remove();
          this.loadLogo = null;
        }
        this.startupLogoDismissTimeout = null;
      }, this.STARTUP_LOGO_FADE_MS + 120);
    }, fadeDelayMs);
  }

  private updateHUD(): void {
    // Debug overlay - hidden by default, toggle with P
    if (this.showPerfStats) {
      if (!this.isStatsFrozen) {
        const pos = this.camera.position;
        const vel = this.player.getVelocity();
        const speed = vel.length().toFixed(2);
        const loadedLevels = this.levelManager.getLoadedLevelIds().join(', ');
        const lines = this.hudLineBuffer;
        lines.length = 0;

        // Helper to avoid -0.00 display
        const fmt = (n: number, decimals: number) => {
          const val = Math.abs(n) < 0.005 ? 0 : n;
          return val.toFixed(decimals);
        };

        const grappleStatus = !this.isGrappleUnlocked
          ? 'LOCKED'
          : this.grappleSystem.isActive()
            ? `GRAPPLING (${this.grappleSystem.getDistanceToTarget(this.player.position).toFixed(1)}m)`
            : 'Ready';

        let level0Line = '';
        if (this.player.currentLevelId === 0) {
          const level0 = this.levelManager.getLevel<Level0>(0);
          if (level0) {
            const pairCount = level0.getPortalPairCount();
            const gridSize = level0.getGridSize();
            const shrinkStatus = level0.isProximityShrinkingEnabled() ? 'ON' : 'OFF';
            level0Line = `Portal Stress Test: ${pairCount} pairs (${gridSize}x${gridSize}) | - to remove | = to add | K: Shrink (${shrinkStatus})`;
          }
        }

        const resScale = this.RESOLUTION_OPTIONS[this.resolutionIndex].label;
        const qualityLabel = this.currentQuality.charAt(0).toUpperCase() + this.currentQuality.slice(1);
        const perf = this.perfDisplay;
        const gpuTimeStr = perf.gpuTime >= 0 ? `${perf.gpuTime.toFixed(2)}ms` : 'N/A';
        const gpuPortalStr = perf.gpuPortalRender >= 0 ? `${perf.gpuPortalRender.toFixed(2)}ms` : 'N/A';
        const gpuMainStr = perf.gpuMainRender >= 0 ? `${perf.gpuMainRender.toFixed(2)}ms` : 'N/A';
        const gpuPostStr = perf.gpuPostProcess >= 0 ? `${perf.gpuPostProcess.toFixed(2)}ms` : 'N/A';
        const actualFrameTime = this.fps > 0 ? (1000 / this.fps).toFixed(2) : '?';
        const portalResValue = this.PORTAL_RES_OPTIONS[this.portalResIndex];
        const portalRes = portalResValue === -1 ? 'Native' : String(portalResValue);
        const portalResOverride = this.portalResManualOverride ? ' (manual)' : '';
        const portalRTFormat = this.debugToggles.portalHalfFloat ? 'F16' : 'U8';
        const toggleStatus = (on: boolean) => (on ? 'ON' : 'OFF');
        const portalParticleLoad = `${Math.round(this.portalParticleLoadScale * 100)}%`;
        const throughPortalParticleStatus = toggleStatus(this.throughPortalParticleUpdates);
        const rt = this.renderTargetStats;
        const canvasW = window.innerWidth;
        const canvasH = window.innerHeight;
        const dpr = window.devicePixelRatio;
        const currentDpr = this.getCurrentPixelRatio();
        const msPerMpx = rt.megapixels > 0 && perf.gpuTime >= 0 ? (perf.gpuTime / rt.megapixels).toFixed(2) : 'N/A';
        const audit = this.frameAuditDisplay;
        const statsFreezeHint = this.isStatsFrozen ? 'F: Resume Stats' : 'F: Pause Stats';
        const frameRateLabel = this.frameRateCap !== null ? `${this.frameRateCap}` : 'Unlocked';
        const frameBudgetMs = this.frameRateCap !== null ? (1000 / this.frameRateCap) : null;
        const cpuBudgetDelta = frameBudgetMs !== null ? (audit.callbackCpuMs - frameBudgetMs) : 0;
        const cpuBudgetLabel = frameBudgetMs !== null
          ? (cpuBudgetDelta <= 0
              ? `${Math.abs(cpuBudgetDelta).toFixed(2)}ms headroom`
              : `${cpuBudgetDelta.toFixed(2)}ms over`)
          : 'No CPU frame cap';
        const budgetPctRaw = frameBudgetMs !== null && frameBudgetMs > 0
          ? (audit.callbackCpuMs / frameBudgetMs) * 100
          : 0;
        const budgetPct = Math.max(0, Math.min(100, budgetPctRaw));
        const unaccountedPct = audit.callbackCpuMs > 0 ? (audit.unaccountedMs / audit.callbackCpuMs) * 100 : 0;

        let simTotalMs = 0;
        for (const meta of SIM_BREAKDOWN_META) {
          simTotalMs += this.simBreakdownDisplay[meta.key];
        }

        lines.push(`P to hide debug | ${statsFreezeHint} | L: AA | R: Res | V: Fly ${toggleStatus(this.freeFlyEnabled)}`);
        lines.push('');
        lines.push(`FPS: ${this.fps} | Cap: ${frameRateLabel} | Position: (${fmt(pos.x, 1)}, ${fmt(pos.y, 1)}, ${fmt(pos.z, 1)}) | Quality: ${qualityLabel} | Res: ${resScale}`);
        lines.push(`Velocity: (${fmt(vel.x, 2)}, ${fmt(vel.y, 2)}, ${fmt(vel.z, 2)}) | Speed: ${speed}`);
        lines.push(`Current Level: ${this.player.currentLevelId} | Grapple: ${grappleStatus} | Fly: ${this.freeFlyEnabled ? 'ON' : 'OFF'}`);
        lines.push(`Loaded Levels: [${loadedLevels}]`);
        if (level0Line) {
          lines.push(level0Line);
        }
        lines.push('');
        lines.push('== PERFORMANCE ==');
        lines.push(`CPU Frame: ${audit.callbackCpuMs.toFixed(2)}ms | GPU: ${gpuTimeStr} | Actual: ${actualFrameTime}ms`);
        lines.push(`Physics: ${perf.physics.toFixed(2)}ms | Particles: ${perf.particles.toFixed(2)}ms`);
        lines.push(`Portal Render: ${perf.portalRender.toFixed(2)}ms | Main: ${perf.mainRender.toFixed(2)}ms | Post: ${perf.postProcess.toFixed(2)}ms`);
        lines.push(`GPU Render: Portal ${gpuPortalStr} | Main ${gpuMainStr} | Post ${gpuPostStr}`);
        if (frameBudgetMs !== null) {
          lines.push(`Frame Budget (${this.frameRateCap} FPS): ${audit.callbackCpuMs.toFixed(2)}ms / ${frameBudgetMs.toFixed(2)}ms (${budgetPct.toFixed(1)}%)`);
        } else {
          lines.push('Frame Budget (Unlocked): N/A');
        }
        lines.push(`${cpuBudgetLabel} | Accounted ${audit.accountedMs.toFixed(2)}ms | Unaccounted ${audit.unaccountedMs.toFixed(3)}ms (${unaccountedPct.toFixed(1)}%)`);
        lines.push(`Frame Composition: Sim Steps ${audit.simSteps} | rAF ${audit.frameIntervalMs.toFixed(2)}ms | Wait ${audit.preCallbackWaitMs.toFixed(2)}ms`);
        for (const meta of FRAME_AUDIT_PHASE_META) {
          const ms = audit.phases[meta.key];
          const pct = audit.callbackCpuMs > 0 ? (ms / audit.callbackCpuMs) * 100 : 0;
          lines.push(`  ${meta.shortLabel}: ${ms.toFixed(2)}ms (${pct.toFixed(0)}%)`);
        }
        lines.push(`  Unacct: ${audit.unaccountedMs.toFixed(3)}ms (${unaccountedPct.toFixed(0)}%)`);
        lines.push(`Sim Breakdown: ${simTotalMs.toFixed(2)}ms total`);
        for (const meta of SIM_BREAKDOWN_META) {
          const ms = this.simBreakdownDisplay[meta.key];
          const pct = simTotalMs > 0 ? (ms / simTotalMs) * 100 : 0;
          lines.push(`  ${meta.shortLabel}: ${ms.toFixed(2)}ms (${pct.toFixed(0)}%)`);
        }
        lines.push(`Draw Calls: ${perf.drawCalls} | Triangles: ${(perf.triangles / 1000).toFixed(1)}k | Textures: ${perf.textures} | LineMats: ${perf.lineMaterialCount}`);
        lines.push(`Portals: ${perf.portalTotal} total, ${perf.portalVisible} visible | Max Res: ${portalRes}${portalResOverride} | Portal RT: ${portalRTFormat}`);
        lines.push(`Portal Particles: ${portalParticleLoad} load | Through-Portal Sim: ${throughPortalParticleStatus}`);
        lines.push('');
        lines.push('== RENDER TARGET ==');
        lines.push(`Canvas: ${canvasW}x${canvasH} | DPR: ${dpr.toFixed(2)} (using ${currentDpr.toFixed(2)})`);
        lines.push(`RT Size: ${rt.width}x${rt.height} = ${rt.megapixels.toFixed(2)}MP | Format: ${this.debugToggles.halfFloat ? 'F16' : 'U8'} (${rt.memoryMB.toFixed(1)}MB)`);
        lines.push(`ms/MP: ${msPerMpx} (should be constant if scaling linearly)`);
        lines.push('');
        lines.push('== DEBUG TOGGLES ==');
        lines.push(`1: Post-Process ${toggleStatus(this.debugToggles.postProcessing)} | 2: Particles ${toggleStatus(this.debugToggles.particles)}`);
        lines.push(`4: Portal Renders ${toggleStatus(this.debugToggles.portalRenders)}`);
        lines.push(`5: Portal Res (${portalRes}) | 6: MainRT F16 ${toggleStatus(this.debugToggles.halfFloat)} | H: PortalRT F16 ${toggleStatus(this.debugToggles.portalHalfFloat)}`);
        lines.push(`7: FXAA ${toggleStatus(this.debugToggles.fxaa)} | 8: Dither ${toggleStatus(this.debugToggles.dither)}`);
        lines.push(`9: L3 Debris ${toggleStatus(this.debugToggles.debris)} | 0: Portal ResUpd ${toggleStatus(this.debugToggles.portalResUpdate)}`);
        lines.push(`T: L3 in Portal ${toggleStatus(this.debugToggles.level3InPortal)} | Y: L2 in Portal ${toggleStatus(this.debugToggles.level2InPortal)}`);
        lines.push(`U: DitherPass ${toggleStatus(this.debugToggles.ditherPass)} (OFF = scene-to-texture only)`);
        lines.push(`I: RawPass ${toggleStatus(this.debugToggles.rawPassthrough)} | O: NearestFilter ${toggleStatus(this.debugToggles.nearestFilter)} (1 vs 4 texel fetches)`);
        lines.push(`G: PortalGamma ${toggleStatus(this.debugToggles.portalGamma)} (try OFF if portals look too bright)`);

        const hudText = lines.join('\n');
        if (hudText !== this.hud.textContent) {
          this.hud.textContent = hudText;
        }
      }
    } else {
      if (this.hud.textContent !== '') {
        this.hud.textContent = '';
      }
    }
    this.closeFramePhase('perfHud');
    
    // Update double jump indicator
    const shouldShowDoubleJumpIndicator = this.hasShownLevel1DoubleJumpTutorialText;
    this.reticleIndicators.style.opacity = shouldShowDoubleJumpIndicator ? '1' : '0';

    if (this.player.canDoubleJump) {
      this.reticleIndicators.classList.remove('double-jump-empty');
    } else {
      this.reticleIndicators.classList.add('double-jump-empty');
    }
    
    // Update slowdown capacity bar (only visible when not at 100%)
    const slowdownFraction = this.slowdownCapacity / this.SLOWDOWN_MAX_CAPACITY;
    
    // Show bar only when not at full capacity
    if (slowdownFraction < 0.99) {
      this.slowdownBar.classList.add('visible');
    } else {
      this.slowdownBar.classList.remove('visible');
    }
    
    // Update fill width (scales from left)
    this.slowdownBarFill.style.transform = `scaleX(${slowdownFraction})`;
    
    // Update grapple range indicator (uses extended range during slowdown)
    const rangeMultiplier = this.isSlowdown ? this.SLOWDOWN_RANGE_MULTIPLIER : 1.0;
    const allPortals = this.levelManager.getAllPortals();
    const grappleTargets = this.levelManager.getGrappleRaycastCandidates();
    if (this.isGrappleUnlocked && this.grappleSystem.hasTargetInRange(this.camera, allPortals, grappleTargets, rangeMultiplier)) {
      this.grappleIndicator.classList.add('in-range');
    } else {
      this.grappleIndicator.classList.remove('in-range');
    }
    this.closeFramePhase('gameHud');
  }

  /**
   * Get all active portals
   */
  getAllPortals(): Portal[] {
    return this.levelManager.getAllPortals();
  }

  /**
   * Sync portal gamma mode with post-processing state.
   * Portal textures are always LINEAR (render targets don't apply outputColorSpace).
   * - When post-processing is OFF: portals convert to sRGB (built-in materials do this via Three.js)
   * - When post-processing is ON: portals output linear (dither pass handles conversion)
   * The portalGamma debug toggle can override this for testing.
   */
  private updatePortalGammaMode(): void {
    // When post-processing is OFF, portals need gamma unless debug toggle disables it
    // When post-processing is ON, portals output linear (dither handles gamma)
    const applyGamma = !this.debugToggles.postProcessing && this.debugToggles.portalGamma;
    for (const portal of this.levelManager.getAllPortals()) {
      portal.setApplyGamma(applyGamma);
    }
  }

  /**
   * Sync portal render target format across all active portals.
   * Useful for A/B testing portal quality/perf (F16 vs U8) across all portal resolutions.
   */
  private updatePortalRenderTargetType(): void {
    const type = this.debugToggles.portalHalfFloat ? THREE.HalfFloatType : THREE.UnsignedByteType;
    for (const portal of this.levelManager.getAllPortals()) {
      portal.setRenderTargetType(type);
    }
  }

  /**
   * Apply the configured global portal particle load scale.
   * This is a quality-level control (for example Low = 50%).
   */
  private applyPortalParticleQuality(portals?: Portal[]): void {
    const targetDensity = Math.max(0, Math.min(1, this.portalParticleLoadScale));
    const all = portals ?? this.levelManager.getAllPortals();
    for (const portal of all) {
      if (Math.abs(portal.getSparkDensity() - targetDensity) > 0.0001) {
        portal.setSparkDensity(targetDensity);
      }
    }
  }
}
