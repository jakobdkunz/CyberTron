import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { portalVertexShader, portalFragmentShader } from '../rendering/shaders';
import { PORTAL_RES } from '../types';

// Default portal dimensions
const DEFAULT_PORTAL_RADIUS = 2;
const BORDER_THICKNESS = 0.08;  // Thinner border - particles create the visual
const BORDER_COLLIDER_RADIUS = 0.05; // Collision sphere radius for border ring
const BORDER_COLLIDER_OUTSET = 0.10; // Push collider ring slightly outside portal surface radius

// Spark particle effect settings
const SPARK_COUNT = 4000;          // Total particles in pool
const SPARK_SPAWN_RATE = 1500;     // Particles spawned per second

// Ring particles (emanate outward from ring, creating fiery border)
const RING_LIFETIME_MIN = 0.6;     // Lifetime before fade
const RING_LIFETIME_MAX = 1.6;
const RING_SPEED_MIN = 0.5;        // Slower outward emission
const RING_SPEED_MAX = 1.5;
const RING_SPIN_SPEED = 1.2;       // Slower spinning

const SPARK_SIZE_START = 0.25;  // Bigger, more visible particles
const SPARK_RING_MIN = 0.4;     // Minimum ring radius for sparks (visible from far away)

// Expansion effect settings
const EXPANSION_DISTANCE = 30; // Start expanding at this distance
const EXPANSION_MIN_SCALE = 0.001; // Minimum portal scale when far away (nearly invisible)

// Performance thresholds
const RENDER_SKIP_SCALE = 0.15; // Don't render portal view below this scale
const PARTICLE_SCALE_MIN = 0.2; // Minimum scale multiplier for particle spawn rate

/**
 * Portal configuration options
 */
export interface PortalOptions {
  enableLightning?: boolean;
  enableExpansion?: boolean;
  /** Target level ID for cross-level portals */
  destinationLevelId?: number;
  /** Portal radius (default: 2). Linked portals may use different radii. */
  radius?: number;
  /** Custom expansion distance threshold (default: 30). Higher = expands from further away */
  expansionDistance?: number;
  /** Expansion animation speed (default: 8). Lower = slower expand/contract animation */
  expansionSpeed?: number;
}

/**
 * Portal - Renders view through to destination portal with screen-space UVs
 * Supports seamless traversal with momentum preservation
 */
export class Portal {
  mesh: THREE.Mesh;
  border: THREE.Mesh;
  material: THREE.ShaderMaterial;
  camera: THREE.PerspectiveCamera;
  renderTarget: THREE.WebGLRenderTarget;
  private ownsRenderTarget = true;
  destination: Portal | null = null;
  color: number;
  levelId: number;
  /** Target level ID for cross-level portals (null = within-level portal) */
  destinationLevelId: number | null = null;
  /** Portal radius */
  readonly radius: number;
  /** Custom expansion distance threshold */
  private expansionDistance: number = EXPANSION_DISTANCE;
  /** Expansion animation speed (lerp rate) */
  private expansionSpeed: number = 8;
  /** Current render target dimensions */
  private currentWidth: number = PORTAL_RES;
  private currentHeight: number = PORTAL_RES;
  /** Portal render target format (F16 by default, can be switched for perf testing) */
  private renderTargetType: THREE.TextureDataType = THREE.HalfFloatType;

  // Physics
  private borderBody: RAPIER.RigidBody | null = null;

  // Effects
  private sparksEnabled = false;
  private expansionEnabled = false;
  private sparkSystem: THREE.Points | null = null;
  private sparkData: {
    positions: Float32Array;
    renderPositions: Float32Array;
    velocities: Float32Array;
    lifetimes: Float32Array;
    ages: Float32Array;
    sizes: Float32Array;
    renderSizes: Float32Array;
    // For ring particles: track angle and radius for spinning
    angles: Float32Array;
    radii: Float32Array;
    isRingParticle: Uint8Array;
    spinSpeeds: Float32Array;
  } | null = null;
  // Spark pool bookkeeping (no dead-slot scans, active-only updates)
  private sparkActiveIndices: Uint16Array | null = null;
  private sparkActiveSlotByIndex: Int32Array | null = null;
  private sparkFreeIndices: Int32Array | null = null;
  private sparkActiveCount = 0;
  private sparkFreeCount = 0;
  private sparkSpawnAccum = 0;
  private currentScale = 1;
  private targetScale = 1;
  private parent: THREE.Object3D;
  private basePosition: THREE.Vector3;
  private sparkDensity = 1.0; // 1.0 = full simulation load, 0.5 = ~50% spawn rate/load
  private particleUpdatesEnabled = true; // Skip CPU particle updates when portal not visible
  private particlesVisible = true; // Debug toggle for particles
  
  // Fade-in effect when entering through a portal
  private fadeOpacity = 1.0;
  private fadeTarget = 1.0;
  private isFading = false;
  private static readonly FADE_SPEED = 3.0; // Fade duration ~0.33 seconds

  /**
   * Objects that should be hidden when rendering through this portal's view.
   * Used to prevent seeing back-face edges of nearby tron blocks through portals.
   * These objects are hidden when THIS portal is the destination of a portal render.
   */
  excludedFromView: THREE.Object3D[] = [];

  constructor(
    scene: THREE.Scene,
    position: THREE.Vector3,
    rotation: THREE.Euler,
    color: number,
    levelId: number,
    options?: PortalOptions,
    parent?: THREE.Object3D
  ) {
    this.color = color;
    this.levelId = levelId;
    this.parent = parent ?? scene;
    this.basePosition = position.clone();
    this.radius = options?.radius ?? DEFAULT_PORTAL_RADIUS;

    // Create render target with 16-bit float precision to avoid banding.
    // Keep portal RTs single-sample for performance; edge AA is handled by portal FXAA.
    this.renderTarget = this.createRenderTarget(PORTAL_RES, PORTAL_RES);

    // Screen-space shader material with opacity support for fade-in
    // applyGamma: controls whether shader applies gamma correction
    // - true: converts linear portal texture to sRGB (for direct-to-screen rendering)
    // - false: outputs linear values (for post-processing pipeline where dither pass handles gamma)
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        portalTexture: { value: this.renderTarget.texture },
        opacity: { value: 1.0 },
        applyGamma: { value: true }, // Default matches postProcessing=false default
        applyFXAA: { value: true },  // FXAA replaces MSAA for anti-aliasing
        portalResolution: { value: new THREE.Vector2(PORTAL_RES, PORTAL_RES) },
        portalUvTransform: { value: new THREE.Vector4(1, 1, 0, 0) },
        portalUvClamp: { value: new THREE.Vector4(0, 0, 1, 1) },
      },
      vertexShader: portalVertexShader,
      fragmentShader: portalFragmentShader,
      side: THREE.DoubleSide,
      // Fully opaque during normal play so a close portal can reject main-scene
      // fragments behind it. Fade-in temporarily enables transparency.
      transparent: false,
    });

    // Portal surface (passable - no collision)
    const geo = new THREE.CircleGeometry(this.radius, 64);
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.position.copy(position);
    this.mesh.rotation.copy(rotation);
    // Draw early in the opaque pass; nearer geometry still wins the depth test,
    // while geometry behind the portal avoids unnecessary shading.
    this.mesh.renderOrder = -1;
    this.mesh.userData.isPortal = true; // Mark for grapple raycast to skip
    this.parent.add(this.mesh);

    // Portal border (visual) - gradient transparency, fades at outer edge
    const borderGeo = new THREE.TorusGeometry(this.radius, BORDER_THICKNESS, 16, 100);
    const borderMat = new THREE.ShaderMaterial({
      uniforms: {
        color: { value: new THREE.Color(color) },
        portalRadius: { value: this.radius },
        thickness: { value: BORDER_THICKNESS },
      },
      vertexShader: `
        varying vec3 vLocalPos;
        void main() {
          vLocalPos = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 color;
        uniform float portalRadius;
        uniform float thickness;
        varying vec3 vLocalPos;
        void main() {
          // Distance from center in local XY plane
          float dist = length(vLocalPos.xy);
          
          // Normalize: 0 at inner edge, 1 at outer edge
          float innerEdge = portalRadius - thickness;
          float outerEdge = portalRadius + thickness;
          float t = (dist - innerEdge) / (outerEdge - innerEdge);
          t = clamp(t, 0.0, 1.0);
          
          // Fade out toward outer edge
          float alpha = 0.8 * (1.0 - t * t);
          
          gl_FragColor = vec4(color, alpha);
        }
      `,
      transparent: true,
      side: THREE.DoubleSide,
    });
    this.border = new THREE.Mesh(borderGeo, borderMat);
    this.border.position.copy(position);
    this.border.rotation.copy(rotation);
    this.border.userData.isPortal = true; // Mark for grapple raycast to skip
    this.border.visible = false; // Hidden by default - particles create the visual, but shown in portal views
    this.parent.add(this.border);

    // Camera for rendering portal view
    this.camera = new THREE.PerspectiveCamera(75, 1, 0.1, 1000);

    // Always enable spark particle effects for visual border
    this.enableSparks();
    
    // Enable expansion by default for performance (can be disabled with enableExpansion: false)
    if (options?.enableExpansion !== false) {
      this.enableExpansion();
    }
    
    // Set destination level for cross-level portals
    if (options?.destinationLevelId !== undefined) {
      this.destinationLevelId = options.destinationLevelId;
    }
    
    // Set custom expansion distance
    if (options?.expansionDistance !== undefined) {
      this.expansionDistance = options.expansionDistance;
    }
    
    // Set custom expansion animation speed
    if (options?.expansionSpeed !== undefined) {
      this.expansionSpeed = options.expansionSpeed;
    }
  }

  /**
   * Enable spark particle effect around portal ring
   */
  enableSparks(): void {
    if (this.sparksEnabled) return;
    this.sparksEnabled = true;

    // Initialize particle data arrays
    this.sparkData = {
      positions: new Float32Array(SPARK_COUNT * 3),
      renderPositions: new Float32Array(SPARK_COUNT * 3),
      velocities: new Float32Array(SPARK_COUNT * 3),
      lifetimes: new Float32Array(SPARK_COUNT),
      ages: new Float32Array(SPARK_COUNT),
      sizes: new Float32Array(SPARK_COUNT),
      renderSizes: new Float32Array(SPARK_COUNT),
      angles: new Float32Array(SPARK_COUNT),
      radii: new Float32Array(SPARK_COUNT),
      isRingParticle: new Uint8Array(SPARK_COUNT),
      spinSpeeds: new Float32Array(SPARK_COUNT),
    };

    // Initialize spark pool bookkeeping.
    // Uint16 is sufficient for this pool and keeps active simulation slots compact.
    this.sparkActiveIndices = new Uint16Array(SPARK_COUNT);
    this.sparkActiveSlotByIndex = new Int32Array(SPARK_COUNT);
    this.sparkFreeIndices = new Int32Array(SPARK_COUNT);
    this.sparkActiveCount = 0;
    this.sparkFreeCount = SPARK_COUNT;

    // Initialize all particles as "dead" and all indices as free.
    for (let i = 0; i < SPARK_COUNT; i++) {
      this.sparkData.ages[i] = 999;
      this.sparkData.lifetimes[i] = 1;
      this.sparkActiveSlotByIndex[i] = -1;
      this.sparkFreeIndices[i] = i;
    }

    // Create geometry
    const geometry = new THREE.BufferGeometry();
    const positionAttr = new THREE.BufferAttribute(this.sparkData.renderPositions, 3);
    positionAttr.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('position', positionAttr);
    const sizeAttr = new THREE.BufferAttribute(this.sparkData.renderSizes, 1);
    sizeAttr.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('size', sizeAttr);
    geometry.setDrawRange(0, 0);

    // Create shader material for point sprites with intense glow
    const material = new THREE.ShaderMaterial({
      uniforms: {
        color: { value: new THREE.Color(this.color) },
      },
      vertexShader: `
        attribute float size;
        varying float vAlpha;
        void main() {
          vAlpha = size / ${SPARK_SIZE_START.toFixed(2)};
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = size * (400.0 / -mvPosition.z);
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: `
        uniform vec3 color;
        varying float vAlpha;
        void main() {
          float dist = length(gl_PointCoord - vec2(0.5));
          if (dist > 0.5) discard;
          
          // Intense glow with hot core
          float glow = 1.0 - dist * 2.0;
          glow = max(0.0, glow);
          glow = pow(glow, 0.8);  // Less steep falloff = bigger glow
          
          // Bright hot core (white/yellow) that fades to the portal color
          vec3 coreColor = vec3(1.0, 1.0, 0.9);
          float coreMix = pow(glow, 2.0);
          vec3 finalColor = mix(color, coreColor, coreMix);
          
          // Boost overall brightness
          float alpha = glow * vAlpha * 1.5;
          
          gl_FragColor = vec4(finalColor * (0.8 + glow * 0.5), alpha);
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.sparkSystem = new THREE.Points(geometry, material);
    
    // Enable frustum culling with a bounding sphere that encompasses all particles
    // Particles emanate from ring outward for ~1.6s at ~1.5 units/sec = max ~2.4 from ring
    // Use radius + 4 for safety margin
    this.sparkSystem.frustumCulled = true;
    geometry.boundingSphere = new THREE.Sphere(this.mesh.position.clone(), this.radius + 4);
    
    this.parent.add(this.sparkSystem);
  }

  /**
   * Disable spark effect
   */
  disableSparks(): void {
    if (!this.sparksEnabled) return;
    this.sparksEnabled = false;

    if (this.sparkSystem) {
      this.sparkSystem.parent?.remove(this.sparkSystem);
      this.sparkSystem.geometry.dispose();
      (this.sparkSystem.material as THREE.Material).dispose();
      this.sparkSystem = null;
    }
    this.sparkData = null;
    this.sparkActiveIndices = null;
    this.sparkActiveSlotByIndex = null;
    this.sparkFreeIndices = null;
    this.sparkActiveCount = 0;
    this.sparkFreeCount = 0;
  }
  
  // Legacy method names for compatibility
  enableLightning(): void { this.enableSparks(); }
  disableLightning(): void { this.disableSparks(); }

  /**
   * Enable expansion on approach effect
   */
  enableExpansion(): void {
    if (this.expansionEnabled) return;
    this.expansionEnabled = true;
    this.currentScale = EXPANSION_MIN_SCALE;
    this.targetScale = EXPANSION_MIN_SCALE;
    this.applyScale(this.currentScale);
  }

  /**
   * Disable expansion effect
   */
  disableExpansion(): void {
    if (!this.expansionEnabled) return;
    this.expansionEnabled = false;
    this.currentScale = 1;
    this.targetScale = 1;
    this.applyScale(1);
  }

  // Animation state for position movement
  private moveAnimation: {
    startPos: THREE.Vector3;
    endPos: THREE.Vector3;
    progress: number;
    duration: number;
  } | null = null;

  /**
   * Animate the portal moving to a new position
   * @param newPosition Target position to move to
   * @param duration Animation duration in seconds (default: 0.5)
   */
  animateToPosition(newPosition: THREE.Vector3, duration: number = 0.5): void {
    this.moveAnimation = {
      startPos: this.mesh.position.clone(),
      endPos: newPosition.clone(),
      progress: 0,
      duration,
    };
  }

  /**
   * Update position animation (called from update method)
   */
  private updateMoveAnimation(dt: number): void {
    if (!this.moveAnimation) return;
    
    this.moveAnimation.progress += dt / this.moveAnimation.duration;
    
    if (this.moveAnimation.progress >= 1) {
      // Animation complete
      this.mesh.position.copy(this.moveAnimation.endPos);
      this.border.position.copy(this.moveAnimation.endPos);
      this.basePosition.copy(this.moveAnimation.endPos);
      // Note: sparkSystem stays at origin - particles use mesh.position directly in their calculations
      this.moveAnimation = null;
    } else {
      // Ease out cubic for smooth deceleration
      const t = 1 - Math.pow(1 - this.moveAnimation.progress, 3);
      const pos = new THREE.Vector3().lerpVectors(
        this.moveAnimation.startPos,
        this.moveAnimation.endPos,
        t
      );
      this.mesh.position.copy(pos);
      this.border.position.copy(pos);
      this.basePosition.copy(pos);
      // Note: sparkSystem stays at origin - particles use mesh.position directly in their calculations
    }
  }

  private spawnSpark(index: number): void {
    if (!this.sparkData) return;

    // All particles are ring particles now
    this.sparkData.isRingParticle[index] = 1;

    // Random starting angle on the ring
    const angle = Math.random() * Math.PI * 2;
    this.sparkData.angles[index] = angle;

    // Ring particle - emanates outward from ring while spinning clockwise
    // Start at scaled ring radius, but with a minimum so sparks are visible from far away
    const effectiveRingRadius = Math.max(this.radius * this.currentScale, SPARK_RING_MIN);
    this.sparkData.radii[index] = effectiveRingRadius;
    this.sparkData.spinSpeeds[index] = -RING_SPIN_SPEED * (0.7 + Math.random() * 0.6); // Negative = clockwise
    this.sparkData.lifetimes[index] = RING_LIFETIME_MIN + Math.random() * (RING_LIFETIME_MAX - RING_LIFETIME_MIN);
    
    // Outward radial speed (constant, not scaled with portal)
    const outwardSpeed = RING_SPEED_MIN + Math.random() * (RING_SPEED_MAX - RING_SPEED_MIN);
    const i3 = index * 3;
    this.sparkData.velocities[i3] = outwardSpeed;  // Radial outward speed
    this.sparkData.velocities[i3 + 1] = 0;
    this.sparkData.velocities[i3 + 2] = (Math.random() - 0.5) * 0.5; // Small Z wobble (constant)

    // Set initial position (will be updated in updateSparks)
    this.sparkData.ages[index] = 0;
    this.sparkData.sizes[index] = SPARK_SIZE_START; // Full size always
  }

  private activateSpark(index: number): void {
    if (!this.sparkActiveIndices || !this.sparkActiveSlotByIndex) return;
    const slot = this.sparkActiveCount;
    this.sparkActiveIndices[slot] = index;
    this.sparkActiveSlotByIndex[index] = slot;
    this.sparkActiveCount++;
  }

  private deactivateSpark(index: number): void {
    if (!this.sparkActiveIndices || !this.sparkActiveSlotByIndex || !this.sparkFreeIndices || !this.sparkData) return;
    const slot = this.sparkActiveSlotByIndex[index];
    if (slot < 0) return;

    const lastSlot = this.sparkActiveCount - 1;
    const lastIndex = this.sparkActiveIndices[lastSlot];
    this.sparkActiveIndices[slot] = lastIndex;
    this.sparkActiveSlotByIndex[lastIndex] = slot;
    this.sparkActiveCount = lastSlot;
    this.sparkActiveSlotByIndex[index] = -1;

    this.sparkData.ages[index] = this.sparkData.lifetimes[index];
    this.sparkData.sizes[index] = 0;
    this.sparkFreeIndices[this.sparkFreeCount] = index;
    this.sparkFreeCount++;
  }

  private updateSparks(dt: number): void {
    if (!this.sparkData || !this.sparkSystem || !this.sparkActiveIndices || !this.sparkFreeIndices) return;

    // Skip all work when particles are globally hidden via debug toggle.
    if (!this.particlesVisible) return;

    // Update bounding sphere center to follow portal position (for frustum culling).
    // Keep this update cheap and only when particles are potentially renderable.
    const geometry = this.sparkSystem.geometry;
    if (geometry.boundingSphere) {
      geometry.boundingSphere.center.copy(this.mesh.position);
    }

    // Skip CPU-intensive particle simulation if portal is not in a visible level/frustum path.
    if (!this.particleUpdatesEnabled) return;

    const positions = this.sparkData.positions;
    const renderPositions = this.sparkData.renderPositions;
    const velocities = this.sparkData.velocities;
    const lifetimes = this.sparkData.lifetimes;
    const ages = this.sparkData.ages;
    const sizes = this.sparkData.sizes;
    const renderSizes = this.sparkData.renderSizes;
    const angles = this.sparkData.angles;
    const radii = this.sparkData.radii;
    const spinSpeeds = this.sparkData.spinSpeeds;
    // Scale spawn rate based on portal size (performance optimization)
    // Shrunk portals spawn fewer particles
    const scaleMultiplier = this.expansionEnabled 
      ? Math.max(PARTICLE_SCALE_MIN, this.currentScale) 
      : 1;
    const effectiveSpawnRate = SPARK_SPAWN_RATE * scaleMultiplier * this.sparkDensity;

    // Spawn new particles using free-list (O(1), no dead-slot scan).
    this.sparkSpawnAccum += effectiveSpawnRate * dt;
    while (this.sparkSpawnAccum >= 1) {
      if (this.sparkFreeCount > 0) {
        const idx = this.sparkFreeIndices[this.sparkFreeCount - 1];
        this.sparkFreeCount--;
        this.spawnSpark(idx);
        this.activateSpark(idx);
      }
      this.sparkSpawnAccum -= 1;
    }

    // Portal transform
    const portalPos = this.mesh.position;
    const portalQuat = this.mesh.quaternion;
    const qx = portalQuat.x;
    const qy = portalQuat.y;
    const qz = portalQuat.z;
    const qw = portalQuat.w;
    
    // Effective spark ring radius (has minimum so sparks visible from far away)
    const effectiveSparkRadius = Math.max(this.radius * this.currentScale, SPARK_RING_MIN);
    
    // Track if portal is growing (to push particles outward)
    const minAllowedRadius = effectiveSparkRadius * 0.95;

    // Update only live particles (all are ring particles).
    let activeCursor = 0;
    while (activeCursor < this.sparkActiveCount) {
      const i: number = this.sparkActiveIndices[activeCursor];
      ages[i] += dt;

      // Lifetime ended: deactivate and continue without advancing cursor.
      if (ages[i] >= lifetimes[i]) {
        this.deactivateSpark(i);
        continue;
      }

      const i3 = i * 3;
      const lifeRatio = ages[i] / lifetimes[i];

      // Ring particle - emanate outward while spinning
      angles[i] += spinSpeeds[i] * dt;
      // Move outward from ring (velocities[i3] stores radial speed)
      radii[i] += velocities[i3] * dt;

      // FIRST: Push particles outward if portal has expanded
      // This keeps particles visible during growth animation
      if (radii[i] < minAllowedRadius) {
        // Spread particles out from ring edge with varying distances
        radii[i] = minAllowedRadius + Math.random() * 0.4 * this.currentScale;
        // Re-randomize angle so pushed particles distribute around the ring
        angles[i] = Math.random() * Math.PI * 2;
        // Re-randomize spin speed so they don't all move in lockstep
        spinSpeeds[i] = -RING_SPIN_SPEED * (0.7 + Math.random() * 0.6);
        // Randomize age so they don't all fade together (0-40% of lifetime)
        ages[i] = Math.random() * 0.4 * lifetimes[i];
        // Update velocity to match new scale
        velocities[i * 3] = RING_SPEED_MIN + Math.random() * (RING_SPEED_MAX - RING_SPEED_MIN);
      }

      // THEN: Kill particles that somehow ended up inside the portal center
      // Use dynamic threshold based on current scale (60% of ring radius)
      const killThreshold = effectiveSparkRadius * 0.6;
      if (radii[i] < killThreshold) {
        this.deactivateSpark(i);
        continue;
      }

      // Calculate position in local space
      const localX = Math.cos(angles[i]) * radii[i];
      const localY = Math.sin(angles[i]) * radii[i];
      const localZ = 0.03 + velocities[i3 + 2] * ages[i]; // Small offset to prevent z-fighting + Z drift

      // Transform to world space with inlined quaternion rotation.
      // Avoids allocating a temporary Vector3 for every live particle.
      const tx = 2 * (qy * localZ - qz * localY);
      const ty = 2 * (qz * localX - qx * localZ);
      const tz = 2 * (qx * localY - qy * localX);

      positions[i3] = localX + qw * tx + (qy * tz - qz * ty) + portalPos.x;
      positions[i3 + 1] = localY + qw * ty + (qz * tx - qx * tz) + portalPos.y;
      positions[i3 + 2] = localZ + qw * tz + (qx * ty - qy * tx) + portalPos.z;

      // Size: fade out as they move away (scale with portal)
      const fadeOut = 1 - lifeRatio;
      sizes[i] = SPARK_SIZE_START * fadeOut * fadeOut;

      // Pack live particles contiguously in their existing active draw order.
      // The simulation remains sparse, while GPU uploads cover only live data.
      const renderI3 = activeCursor * 3;
      renderPositions[renderI3] = positions[i3];
      renderPositions[renderI3 + 1] = positions[i3 + 1];
      renderPositions[renderI3 + 2] = positions[i3 + 2];
      renderSizes[activeCursor] = sizes[i];

      activeCursor++;
    }

    // Upload only the packed live ranges.
    const positionAttribute = this.sparkSystem.geometry.attributes.position as THREE.BufferAttribute;
    const sizeAttribute = this.sparkSystem.geometry.attributes.size as THREE.BufferAttribute;
    positionAttribute.clearUpdateRanges();
    sizeAttribute.clearUpdateRanges();
    if (this.sparkActiveCount > 0) {
      positionAttribute.addUpdateRange(0, this.sparkActiveCount * 3);
      sizeAttribute.addUpdateRange(0, this.sparkActiveCount);
      positionAttribute.needsUpdate = true;
      sizeAttribute.needsUpdate = true;
    }
    this.sparkSystem.geometry.setDrawRange(0, this.sparkActiveCount);
  }

  private applyScale(scale: number): void {
    this.mesh.scale.setScalar(scale);
    this.border.scale.setScalar(scale);
  }

  /**
   * Update portal effects (call each frame)
   */
  update(dt: number, playerPosition?: THREE.Vector3): void {
    // Update position animation
    this.updateMoveAnimation(dt);

    // Update expansion based on player distance
    // Linked portals share expansion state - if player is near either portal, both expand
    if (this.expansionEnabled && playerPosition) {
      const expansionDistanceSq = this.expansionDistance * this.expansionDistance;
      const distanceToSelfSq = playerPosition.distanceToSquared(this.basePosition);
      const distanceToDestSq = this.destination?.expansionEnabled
        ? playerPosition.distanceToSquared(this.destination.basePosition)
        : Infinity;

      // Use minimum distance to either portal in the pair.
      const minDistanceSq = Math.min(distanceToSelfSq, distanceToDestSq);

      // Calculate target scale based on distance (use custom expansion distance)
      if (minDistanceSq < expansionDistanceSq) {
        const distance = Math.sqrt(minDistanceSq);
        // Smooth curve from min to 1 as player approaches
        const t = 1 - (distance / this.expansionDistance);
        this.targetScale = EXPANSION_MIN_SCALE + (1 - EXPANSION_MIN_SCALE) * this.easeOutElastic(t);
      } else {
        this.targetScale = EXPANSION_MIN_SCALE;
      }

      // Smoothly interpolate current scale toward target and avoid redundant transform writes.
      const delta = this.targetScale - this.currentScale;
      if (Math.abs(delta) > 0.0001) {
        this.currentScale += delta * Math.min(1, this.expansionSpeed * dt);
        if (Math.abs(this.targetScale - this.currentScale) < 0.0001) {
          this.currentScale = this.targetScale;
        }
        this.applyScale(this.currentScale);
      }
    }

    // Update spark particles after expansion so scale-dependent emission stays in sync.
    if (this.sparksEnabled) {
      this.updateSparks(dt);
    }
    
    // Update fade-in effect
    if (this.isFading) {
      this.fadeOpacity += (this.fadeTarget - this.fadeOpacity) * Math.min(1, Portal.FADE_SPEED * dt);
      
      // Check if fade is complete
      if (Math.abs(this.fadeOpacity - this.fadeTarget) < 0.01) {
        this.fadeOpacity = this.fadeTarget;
        this.isFading = false;
        if (this.fadeOpacity >= 1) {
          this.material.transparent = false;
          this.mesh.renderOrder = -1;
        }
      }
      
      // Apply opacity to material
      this.material.uniforms.opacity.value = this.fadeOpacity;
    }
  }

  private easeOutElastic(x: number): number {
    const c4 = (2 * Math.PI) / 3;
    return x === 0
      ? 0
      : x === 1
        ? 1
        : Math.pow(2, -10 * x) * Math.sin((x * 10 - 0.75) * c4) + 1;
  }

  /**
   * Create physics collision for portal border ring
   * Uses spheres around the ring perimeter to approximate a torus
   */
  createCollider(world: RAPIER.World): void {
    // Create a fixed rigid body for the portal border
    const quat = new THREE.Quaternion();
    this.mesh.getWorldQuaternion(quat);

    const bodyDesc = RAPIER.RigidBodyDesc.fixed()
      .setTranslation(this.mesh.position.x, this.mesh.position.y, this.mesh.position.z)
      .setRotation({ x: quat.x, y: quat.y, z: quat.z, w: quat.w });

    this.borderBody = world.createRigidBody(bodyDesc);

    // Create spheres around the ring to approximate a torus
    const numSpheres = 24;
    for (let i = 0; i < numSpheres; i++) {
      const angle = (i / numSpheres) * Math.PI * 2;

      // Position on an outward-offset ring so edge collisions happen later near portal rim.
      const colliderRingRadius = this.radius + BORDER_COLLIDER_OUTSET;
      const x = Math.cos(angle) * colliderRingRadius;
      const y = Math.sin(angle) * colliderRingRadius;

      const colliderDesc = RAPIER.ColliderDesc.ball(BORDER_COLLIDER_RADIUS)
        .setTranslation(x, y, 0);

      world.createCollider(colliderDesc, this.borderBody);
    }
  }

  /**
   * Link this portal to its destination.
   * Mismatched portal sizes are supported: traversal preserves the same local
   * offset from portal center in portal space (no scaling to destination size).
   */
  linkTo(destination: Portal): void {
    this.destination = destination;
  }

  /**
   * Get the portal's forward normal vector
   */
  getNormal(): THREE.Vector3 {
    return new THREE.Vector3(0, 0, 1).applyQuaternion(this.mesh.quaternion);
  }

  /**
   * Get the spark system (for hiding during portal renders)
   */
  getSparkSystem(): THREE.Points | null {
    return this.sparkSystem;
  }

  /**
   * Check if a position crossed from front to back of portal plane
   * Returns crossing info if crossed, null otherwise
   * 
   * Uses a threshold slightly in front of the portal (matching the camera's
   * near clip plane) to teleport before the camera visually crosses the portal.
   * This prevents the brief frame where you see "through" the portal.
   */
  checkCrossing(
    prevPos: THREE.Vector3,
    currPos: THREE.Vector3,
    nearClipOffset: number = 0.1
  ): { crossPoint: THREE.Vector3; t: number } | null {
    if (!this.destination) return null;

    const normal = this.getNormal();
    const portalPos = this.mesh.position;

    const prevDist = prevPos.clone().sub(portalPos).dot(normal);
    const currDist = currPos.clone().sub(portalPos).dot(normal);

    // Teleport when camera approaches within near clip distance of portal
    // This ensures we teleport BEFORE the camera's near plane crosses the portal
    if (!(prevDist > nearClipOffset && currDist <= nearClipOffset)) return null;

    // Compute crossing point at the actual portal plane (not the threshold)
    // This ensures proper position transformation
    const t = prevDist / (prevDist - currDist);
    const crossPoint = prevPos.clone().lerp(currPos, t);

    // Project crossing point onto the portal plane for accurate lateral check
    const toPortal = crossPoint.clone().sub(portalPos);
    const lateralOffset = toPortal.clone().sub(normal.clone().multiplyScalar(toPortal.dot(normal)));
    const lateralDist = lateralOffset.length();

    // Use scaled radius so hitbox matches visual size during expansion
    const effectiveRadius = this.radius * this.currentScale;
    if (lateralDist > effectiveRadius - 0.1) return null; // Small margin for border

    return { crossPoint, t };
  }

  /**
   * Transform a position from entry portal space to exit portal space
   */
  transformPosition(pos: THREE.Vector3): THREE.Vector3 {
    if (!this.destination) return pos.clone();

    const srcPos = this.mesh.position;
    const srcQuat = new THREE.Quaternion();
    this.mesh.getWorldQuaternion(srcQuat);
    const srcQuatInv = srcQuat.clone().invert();

    const dstPos = this.destination.mesh.position;
    const dstQuat = new THREE.Quaternion();
    this.destination.mesh.getWorldQuaternion(dstQuat);

    // Transform to local space
    const relPos = pos.clone().sub(srcPos).applyQuaternion(srcQuatInv);

    // Mirror through portal (180° flip around Y axis in portal space)
    relPos.x = -relPos.x;
    relPos.z = -relPos.z;

    // Transform to destination space
    return relPos.applyQuaternion(dstQuat).add(dstPos);
  }

  /**
   * Transform a direction/velocity vector through the portal
   */
  transformDirection(dir: THREE.Vector3): THREE.Vector3 {
    if (!this.destination) return dir.clone();

    const srcQuat = new THREE.Quaternion();
    this.mesh.getWorldQuaternion(srcQuat);
    const srcQuatInv = srcQuat.clone().invert();

    const dstQuat = new THREE.Quaternion();
    this.destination.mesh.getWorldQuaternion(dstQuat);

    // Transform to local space
    const relDir = dir.clone().applyQuaternion(srcQuatInv);

    // Mirror through portal
    relDir.x = -relDir.x;
    relDir.z = -relDir.z;

    // Transform to destination space
    return relDir.applyQuaternion(dstQuat);
  }

  /**
   * Transform a quaternion rotation through the portal
   * Uses same math as PortalRenderer - preserves orientation relative to portals
   */
  transformRotation(quat: THREE.Quaternion): THREE.Quaternion {
    if (!this.destination) return quat.clone();

    const srcQuat = new THREE.Quaternion();
    this.mesh.getWorldQuaternion(srcQuat);
    const srcQuatInv = srcQuat.clone().invert();

    const dstQuat = new THREE.Quaternion();
    this.destination.mesh.getWorldQuaternion(dstQuat);

    // Get rotation relative to source portal
    const relQuat = srcQuatInv.clone().multiply(quat);

    // Apply 180° flip around local Y axis (portal's up)
    // This is because you enter one side and exit the other
    const flipQuat = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      Math.PI
    );
    const exitRelQuat = flipQuat.clone().multiply(relQuat);

    // Transform to destination portal's space
    return dstQuat.clone().multiply(exitRelQuat);
  }

  /**
   * Compute full exit transform (position, rotation, velocity)
   */
  computeExitTransform(
    entryPos: THREE.Vector3,
    entryQuat: THREE.Quaternion,
    entryVelocity?: THREE.Vector3
  ): {
    position: THREE.Vector3;
    quaternion: THREE.Quaternion;
    velocity: THREE.Vector3;
  } {
    const position = this.transformPosition(entryPos);
    const quaternion = this.transformRotation(entryQuat);
    const velocity = entryVelocity
      ? this.transformDirection(entryVelocity)
      : new THREE.Vector3();

    return { position, quaternion, velocity };
  }

  /**
   * Start a fade-in effect (mesh fades from transparent to opaque)
   * Used when entering through a portal to smooth the transition
   */
  startFadeIn(): void {
    this.fadeOpacity = 0;
    this.fadeTarget = 1;
    this.isFading = true;
    this.material.uniforms.opacity.value = 0;
    this.material.transparent = true;
    this.mesh.renderOrder = 0;
  }

  /**
   * Check if the portal is currently fading
   */
  isFadingIn(): boolean {
    return this.isFading;
  }

  /**
   * Remove portal from scene and physics world
   */
  dispose(_scene: THREE.Scene, world?: RAPIER.World): void {
    this.mesh.parent?.remove(this.mesh);
    this.border.parent?.remove(this.border);

    // Clean up lightning
    this.disableLightning();

    if (this.borderBody && world) {
      world.removeRigidBody(this.borderBody);
    }

    if (this.ownsRenderTarget) this.renderTarget.dispose();
    this.material.dispose();
    this.mesh.geometry.dispose();
    this.border.geometry.dispose();
    (this.border.material as THREE.Material).dispose();
  }

  /**
   * Check if expansion effect is active (for crossing detection)
   */
  isFullyExpanded(): boolean {
    return !this.expansionEnabled || this.currentScale > 0.9;
  }

  /**
   * Check if portal should render its view (performance optimization)
   * Skip rendering for very small/distant portals
   */
  shouldRenderView(): boolean {
    // Always render if expansion is disabled
    if (!this.expansionEnabled) return true;
    // Skip rendering if portal is too small to see detail
    return this.currentScale >= RENDER_SKIP_SCALE;
  }

  /**
   * Get current scale (for debugging/HUD)
   */
  getCurrentScale(): number {
    return this.currentScale;
  }

  /**
   * Set render target dimensions (for adaptive quality)
   * Supports rectangular targets for native-res rendering (pixel-perfect, no resampling)
   * Only resizes if the dimensions actually changed
   */
  setRenderResolution(width: number, height?: number): void {
    const h = height ?? width; // Square if only one arg
    if (this.currentWidth === width && this.currentHeight === h) return;
    
    this.currentWidth = width;
    this.currentHeight = h;
    
    // Dispose old render target
    if (this.ownsRenderTarget) this.renderTarget.dispose();
    this.renderTarget = this.createRenderTarget(width, h);
    this.ownsRenderTarget = true;
    
    // Update material references
    this.material.uniforms.portalTexture.value = this.renderTarget.texture;
    this.material.uniforms.portalResolution.value.set(width, h);
  }

  /**
   * Ensure a cropped portal view fits without resizing for every pixel of motion.
   * Targets grow in small buckets and are reused until a larger crop is required.
   */
  ensureRenderTargetCapacity(requiredWidth: number, requiredHeight: number, pixelPerfect: boolean): void {
    const bucketSize = 64;
    const width = Math.max(64, Math.ceil(requiredWidth / bucketSize) * bucketSize);
    const height = Math.max(64, Math.ceil(requiredHeight / bucketSize) * bucketSize);
    const nextWidth = Math.max(this.currentWidth, width);
    const nextHeight = Math.max(this.currentHeight, height);

    if (nextWidth !== this.currentWidth || nextHeight !== this.currentHeight) {
      this.setRenderResolution(nextWidth, nextHeight);
    }

    const filter = pixelPerfect ? THREE.NearestFilter : THREE.LinearFilter;
    if (this.renderTarget.texture.minFilter !== filter || this.renderTarget.texture.magFilter !== filter) {
      this.renderTarget.texture.minFilter = filter;
      this.renderTarget.texture.magFilter = filter;
      this.renderTarget.texture.needsUpdate = true;
    }
  }

  /** Map full-screen portal UVs into the active crop within the allocated target. */
  setRenderCrop(
    virtualWidth: number,
    virtualHeight: number,
    cropX: number,
    cropY: number,
    cropWidth: number,
    cropHeight: number,
    targetX = 0,
    targetY = 0
  ): void {
    const targetWidth = this.renderTarget.width;
    const targetHeight = this.renderTarget.height;
    this.material.uniforms.portalResolution.value.set(targetWidth, targetHeight);
    this.material.uniforms.portalUvTransform.value.set(
      virtualWidth / targetWidth,
      virtualHeight / targetHeight,
      (targetX - cropX) / targetWidth,
      (targetY - cropY) / targetHeight
    );
    this.material.uniforms.portalUvClamp.value.set(
      (targetX + 0.5) / targetWidth,
      (targetY + 0.5) / targetHeight,
      (targetX + cropWidth - 0.5) / targetWidth,
      (targetY + cropHeight - 0.5) / targetHeight
    );
  }

  /** Use a renderer-owned atlas instead of retaining a per-portal target. */
  useSharedRenderTarget(target: THREE.WebGLRenderTarget): void {
    if (this.renderTarget === target) return;
    if (this.ownsRenderTarget) this.renderTarget.dispose();
    this.renderTarget = target;
    this.ownsRenderTarget = false;
    this.currentWidth = target.width;
    this.currentHeight = target.height;
    this.material.uniforms.portalTexture.value = target.texture;
    this.material.uniforms.portalResolution.value.set(target.width, target.height);
  }

  /**
   * Get current render target height (for resolution display)
   */
  getRenderResolution(): number {
    return this.currentHeight;
  }

  /**
   * Enable/disable FXAA on this portal's display shader
   */
  setFXAA(enabled: boolean): void {
    this.material.uniforms.applyFXAA.value = enabled;
  }

  /**
   * Set portal render target format (F16 or U8) for quality/perf tradeoff testing.
   * Recreates the current RT dimensions only when the format changes.
   */
  setRenderTargetType(type: THREE.TextureDataType): void {
    if (this.renderTargetType === type) return;
    this.renderTargetType = type;

    // The PortalRenderer owns and recreates shared atlas targets.
    if (!this.ownsRenderTarget) return;

    this.renderTarget.dispose();
    this.renderTarget = this.createRenderTarget(this.currentWidth, this.currentHeight);
    this.material.uniforms.portalTexture.value = this.renderTarget.texture;
    this.material.uniforms.portalResolution.value.set(this.currentWidth, this.currentHeight);
  }

  /**
   * Get current portal render target format.
   */
  getRenderTargetType(): THREE.TextureDataType {
    return this.renderTargetType;
  }

  /**
   * Enable/disable CPU particle updates (for frustum culling optimization)
   * When disabled, particles freeze but bounding sphere is still updated for GPU culling
   * @param enabled Whether to run particle simulation
   */
  setParticleUpdatesEnabled(enabled: boolean): void {
    this.particleUpdatesEnabled = enabled;
  }

  /**
   * Check if particle updates are enabled
   */
  isParticleUpdatesEnabled(): boolean {
    return this.particleUpdatesEnabled;
  }

  /**
   * Set particle system visibility (for debug toggle)
   * @param visible Whether particles should be rendered
   */
  setParticlesVisible(visible: boolean): void {
    this.particlesVisible = visible;
    if (!visible) {
      this.particleUpdatesEnabled = false;
    }
    if (this.sparkSystem) {
      this.sparkSystem.visible = visible;
    }
  }

  /**
   * Check if particles should be visible (respects debug toggle)
   */
  areParticlesVisible(): boolean {
    return this.particlesVisible;
  }

  /**
   * Create a portal render target with the currently selected format.
   */
  private createRenderTarget(width: number, height: number): THREE.WebGLRenderTarget {
    // Native mode (rectangular): use NearestFilter for pixel-perfect 1:1 texel mapping.
    // Non-native (square): use LinearFilter for smooth upscaling from lower resolution.
    const isNative = width !== height;
    const filter = isNative ? THREE.NearestFilter : THREE.LinearFilter;

    // Keep single-sample for performance; portal shader FXAA handles edge smoothing.
    return new THREE.WebGLRenderTarget(width, height, {
      minFilter: filter,
      magFilter: filter,
      type: this.renderTargetType,
      samples: 0,
    });
  }

  /**
   * Set whether the portal shader should apply gamma correction.
   * - true: converts linear portal texture to sRGB (for direct-to-screen rendering)
   * - false: outputs linear values (for post-processing pipeline)
   */
  setApplyGamma(apply: boolean): void {
    this.material.uniforms.applyGamma.value = apply;
  }

  /**
   * Set spark simulation density.
   * Scales spawn rate to reduce CPU/GPU load.
   * @param density 1.0 = full particles, 0.25 = 25% of particles
   */
  setSparkDensity(density: number): void {
    const newDensity = Math.max(0, Math.min(1, density));
    if (Math.abs(this.sparkDensity - newDensity) < 0.0001) return;
    this.sparkDensity = newDensity;
  }

  /**
   * Get current spark density
   */
  getSparkDensity(): number {
    return this.sparkDensity;
  }

  /**
   * Add an object to be hidden when rendering through this portal's view.
   * Useful for hiding back-face edges of tron blocks near portal entrances.
   * @param object The object to hide during portal renders
   */
  addExcludedFromView(object: THREE.Object3D): void {
    if (!this.excludedFromView.includes(object)) {
      this.excludedFromView.push(object);
    }
  }

  /**
   * Remove an object from the exclusion list
   * @param object The object to remove
   */
  removeExcludedFromView(object: THREE.Object3D): void {
    const index = this.excludedFromView.indexOf(object);
    if (index !== -1) {
      this.excludedFromView.splice(index, 1);
    }
  }

  /**
   * Hide all objects excluded from this portal's view
   * Called before rendering through this portal
   */
  hideExcludedObjects(): void {
    for (const obj of this.excludedFromView) {
      obj.visible = false;
    }
  }

  /**
   * Show all objects excluded from this portal's view
   * Called after rendering through this portal
   */
  showExcludedObjects(): void {
    for (const obj of this.excludedFromView) {
      obj.visible = true;
    }
  }

  /**
   * Shift portal runtime state by a world offset for floating-origin rebasing.
   */
  applyWorldOffset(offset: THREE.Vector3): void {
    this.mesh.position.add(offset);
    this.border.position.add(offset);
    this.basePosition.add(offset);
    this.camera.position.add(offset);

    if (this.moveAnimation) {
      this.moveAnimation.startPos.add(offset);
      this.moveAnimation.endPos.add(offset);
    }

    if (this.borderBody) {
      const t = this.borderBody.translation();
      this.borderBody.setTranslation({
        x: t.x + offset.x,
        y: t.y + offset.y,
        z: t.z + offset.z,
      }, true);
    }

    if (this.sparkData && this.sparkSystem) {
      const positions = this.sparkData.positions;
      for (let i = 0; i < positions.length; i += 3) {
        positions[i] += offset.x;
        positions[i + 1] += offset.y;
        positions[i + 2] += offset.z;
      }
      const renderPositions = this.sparkData.renderPositions;
      for (let i = 0; i < this.sparkActiveCount * 3; i += 3) {
        renderPositions[i] += offset.x;
        renderPositions[i + 1] += offset.y;
        renderPositions[i + 2] += offset.z;
      }
      const positionAttribute = this.sparkSystem.geometry.attributes.position as THREE.BufferAttribute;
      positionAttribute.clearUpdateRanges();
      if (this.sparkActiveCount > 0) {
        positionAttribute.addUpdateRange(0, this.sparkActiveCount * 3);
        positionAttribute.needsUpdate = true;
      }
      if (this.sparkSystem.geometry.boundingSphere) {
        this.sparkSystem.geometry.boundingSphere.center.add(offset);
      }
    }
  }
}
