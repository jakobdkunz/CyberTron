import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { InputManager } from './InputManager';
import { LevelManager } from './LevelManager';
import { Player } from '../entities/Player';
import { Portal } from '../entities/Portal';
import { PortalRenderer } from '../rendering/PortalRenderer';
import { GRAVITY, PLAYER_HEIGHT } from '../types';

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
  
  private hud: HTMLElement;
  private running = false;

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
    this.hud = null!;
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

    // Get HUD element
    this.hud = document.getElementById('hud')!;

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

    // Create level manager and load initial level + adjacent
    this.levelManager = new LevelManager(this.scene, this.world);
    await this.levelManager.loadLevel(0);
    await this.levelManager.ensureAdjacentLevelsLoaded(0);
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

  private onResize(): void {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  }

  private animate = (): void => {
    if (!this.running) return;
    requestAnimationFrame(this.animate);

    const dt = 1 / 60;
    this.world.step();
    this.player.update(dt);

    // Update portal effects (lightning, expansion)
    const allPortals = this.levelManager.getAllPortals();
    const playerPos = this.player.position;
    for (const portal of allPortals) {
      portal.update(dt, playerPos);
    }

    // Check portal crossings
    this.checkPortalCrossings();

    // Render portal views
    this.portalRenderer.renderAll(allPortals, this.scene);

    // Render main view
    this.portalRenderer.resetRenderTarget();
    this.renderer.render(this.scene, this.camera);

    // Update HUD
    this.updateHUD();
  };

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

        // Teleport player with momentum
        this.player.teleportThroughPortal(position, quaternion, newVelocity);

        // Update current level if portal leads to different level
        if (portal.destination && portal.destination.levelId !== this.player.currentLevelId) {
          const newLevelId = portal.destination.levelId;
          this.player.currentLevelId = newLevelId;

          // Load adjacent levels
          this.levelManager.ensureAdjacentLevelsLoaded(newLevelId);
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

    this.hud.innerHTML = `
      WASD: Move | Mouse: Look | Space: Jump | Click to lock<br>
      <br>
      Position: (${fmt(pos.x, 1)}, ${fmt(pos.y, 1)}, ${fmt(pos.z, 1)})<br>
      Velocity: (${fmt(vel.x, 2)}, ${fmt(vel.y, 2)}, ${fmt(vel.z, 2)}) | Speed: ${speed}<br>
      Current Level: ${this.player.currentLevelId}<br>
      Loaded Levels: [${loadedLevels}]
    `;
  }

  /**
   * Get all active portals
   */
  getAllPortals(): Portal[] {
    return this.levelManager.getAllPortals();
  }
}
