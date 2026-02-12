import * as THREE from 'three';
import { Portal } from '../entities/Portal';

const GRAPPLE_BASE_DISTANCE = 25;   // Shorter default range
const GRAPPLE_REEL_SPEED = 18.0;    // How fast rope shortens per second
const GRAPPLE_STOP_DISTANCE = 3.0;  // Stop reeling when this close (prevents pulling into walls)
const GRAPPLE_MAX_PORTALS = 3; // Max portals to traverse in one grapple

// Hand offset from camera (right hand holding grapple gun)
const HAND_OFFSET = new THREE.Vector3(0.3, -0.4, -0.5); // Right, down, forward

// Visual constants
const CABLE_RADIUS = 0.015;         // Thin cable for sleek look
const CABLE_SEGMENTS = 8;           // Radial segments for tube
const LAUNCH_DURATION = 0.10;       // 100ms launch animation (2x faster)
const RETRACT_DURATION = 0.075;     // 75ms retract animation (2x faster)
const PORTAL_BEND_SMOOTHNESS = 6;   // Number of points in portal bend curve
const CABLE_SPARK_COUNT = 60;       // Sparks that emanate from cable
const BURST_SPARK_COUNT = 20;       // Sparks on launch/hit bursts
const MAX_CABLE_SEGMENTS = 48;      // Max dynamic cable segments per mesh

// Magic cable shader - creates flowing icy energy effect
const cableVertexShader = `
varying vec2 vUv;
varying vec3 vPosition;
varying vec3 vNormal;

void main() {
  vUv = uv;
  vec3 transformed = position;
  vec3 transformedNormal = normal;
  #ifdef USE_INSTANCING
    transformed = (instanceMatrix * vec4(transformed, 1.0)).xyz;
    transformedNormal = normalize(mat3(instanceMatrix) * transformedNormal);
  #endif
  vPosition = transformed;
  vNormal = normalize(normalMatrix * transformedNormal);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(transformed, 1.0);
}
`;

const cableFragmentShader = `
uniform float time;
uniform float cableLength;
uniform vec3 coreColor;
uniform vec3 glowColor;
uniform float pulseSpeed;
uniform float flowSpeed;

varying vec2 vUv;
varying vec3 vPosition;
varying vec3 vNormal;

// Simplex noise for organic flow
vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec2 mod289(vec2 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec3 permute(vec3 x) { return mod289(((x*34.0)+1.0)*x); }

float snoise(vec2 v) {
  const vec4 C = vec4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
  vec2 i = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod289(i);
  vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0,x0), dot(x12.xy,x12.xy), dot(x12.zw,x12.zw)), 0.0);
  m = m*m; m = m*m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0*a0 + h*h);
  vec3 g;
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}

void main() {
  // Flow along the cable (v coordinate is along length)
  float flowOffset = time * flowSpeed;
  float alongCable = vUv.y * cableLength;
  
  // Multiple layers of flowing noise for organic energy (2x speed)
  float noise1 = snoise(vec2(alongCable * 0.5 - flowOffset, time * 0.6)) * 0.5 + 0.5;
  float noise2 = snoise(vec2(alongCable * 1.2 - flowOffset * 1.5, vUv.x * 3.0 + time * 1.0)) * 0.5 + 0.5;
  float noise3 = snoise(vec2(alongCable * 2.5 - flowOffset * 2.0, time * 1.6)) * 0.5 + 0.5;
  
  // Pulsing energy waves traveling along cable
  float wave1 = sin(alongCable * 3.0 - time * pulseSpeed) * 0.5 + 0.5;
  float wave2 = sin(alongCable * 5.0 - time * pulseSpeed * 1.3 + 1.0) * 0.5 + 0.5;
  float wave3 = sin(alongCable * 8.0 - time * pulseSpeed * 0.7 + 2.0) * 0.5 + 0.5;
  
  // Combine for flowing energy effect
  float energy = (noise1 * 0.3 + noise2 * 0.3 + noise3 * 0.2) * (wave1 * 0.4 + wave2 * 0.3 + wave3 * 0.3);
  
  // Core brightness based on angle to view (fresnel-like edge glow)
  float edgeFactor = 1.0 - abs(dot(vNormal, vec3(0.0, 0.0, 1.0)));
  edgeFactor = pow(edgeFactor, 0.8);
  
  // Core is bright, edges glow more
  float coreBrightness = 0.7 + energy * 0.5;
  float glowBrightness = edgeFactor * (0.8 + energy * 0.6);
  
  // Mix core and glow colors
  vec3 color = mix(coreColor, glowColor, glowBrightness) * coreBrightness;
  
  // Add bright energy streaks
  float streak = pow(wave1 * noise2, 2.0) * 1.5;
  color += glowColor * streak;
  
  // Overall pulsing (2x speed)
  float pulse = 0.85 + 0.15 * sin(time * 6.0);
  color *= pulse;
  
  // Additive output for glow
  gl_FragColor = vec4(color, 0.95);
}
`;

// Outer glow shader - softer, more transparent glow layer
const glowFragmentShader = `
uniform float time;
uniform float cableLength;
uniform vec3 glowColor;
uniform float pulseSpeed;
uniform float flowSpeed;

varying vec2 vUv;
varying vec3 vNormal;

void main() {
  float flowOffset = time * flowSpeed;
  float alongCable = vUv.y * cableLength;
  
  // Simpler noise for outer glow
  float wave = sin(alongCable * 2.0 - time * pulseSpeed) * 0.5 + 0.5;
  float wave2 = sin(alongCable * 4.0 - time * pulseSpeed * 1.5 + 1.5) * 0.5 + 0.5;
  
  // Strong fresnel for edge glow
  float fresnel = 1.0 - abs(dot(vNormal, vec3(0.0, 0.0, 1.0)));
  fresnel = pow(fresnel, 1.5);
  
  // Outer glow intensity
  float glow = fresnel * (0.5 + wave * 0.3 + wave2 * 0.2);
  
  // Pulse (2x speed)
  glow *= 0.8 + 0.2 * sin(time * 5.0 + 0.5);
  
  vec3 color = glowColor * glow * 1.2;
  float alpha = glow * 0.6;
  
  gl_FragColor = vec4(color, alpha);
}
`;

interface GrappleSegment {
  start: THREE.Vector3;
  end: THREE.Vector3;
  portal?: Portal; // Portal traversed to reach next segment (if any)
}

interface GrappleTarget {
  segments: GrappleSegment[];
  hitPoint: THREE.Vector3; // Final hit point in world space
  hitNormal: THREE.Vector3;
  totalDistance: number;
}

// Animation states for visuals only (physics is immediate)
type GrappleVisualState = 'idle' | 'launching' | 'attached' | 'retracting';

/**
 * GrappleSystem - Handles grappling hook mechanics that work through portals
 */
export class GrappleSystem {
  private scene: THREE.Scene;
  private isGrappling = false;
  private target: GrappleTarget | null = null;
  private ropeLength = 0;  // Current rope length (shortens as you reel)
  
  // Visual state (separate from physics state)
  private visualState: GrappleVisualState = 'idle';
  private visualProgress = 0;        // 0-1 for launch/retract animations
  private visualHandPos = new THREE.Vector3();
  private visualTargetPos = new THREE.Vector3();
  private lastVisualHandPos = new THREE.Vector3();  // For smooth teleport transitions
  private teleportSmoothing = 0;     // 0-1, fades out smoothing after teleport
  
  // Retract animation state (stores path info since target is nulled on release)
  private retractPortalEntry: THREE.Vector3 | null = null;  // Entry point on portal
  private retractPortalExit: THREE.Vector3 | null = null;   // Exit point on portal
  private retractTotalDistance = 0;
  
  // Cable meshes - persistent instanced cylinders (avoid per-frame geometry rebuild/dispose)
  private cableMeshMain: THREE.InstancedMesh | null = null;      // First segment (before any portal)
  private cableMeshPortal: THREE.InstancedMesh | null = null;    // Remaining segments (through portals)
  private cableGlowMain: THREE.InstancedMesh | null = null;      // Outer glow for main cable
  private cableGlowPortal: THREE.InstancedMesh | null = null;    // Outer glow for portal cable
  private cableSegmentGeometry: THREE.CylinderGeometry | null = null;
  private readonly cableUpAxis = new THREE.Vector3(0, 1, 0);
  private readonly scratchCableDir = new THREE.Vector3();
  private readonly scratchCableMid = new THREE.Vector3();
  private readonly scratchCableScale = new THREE.Vector3();
  private readonly scratchCableQuat = new THREE.Quaternion();
  private readonly scratchCableMatrix = new THREE.Matrix4();
  
  // Cable sparks - emanate outward from cable like portal sparks
  private energyParticles: THREE.Points | null = null;
  private energyPositions: Float32Array | null = null;
  private cableSparkVelocities: THREE.Vector3[] = [];  // Outward velocity for each spark
  private cableSparkAges: number[] = [];      // Age of each spark
  private cableSparkLifetimes: number[] = []; // Lifetime of each spark
  private cableSparkSpawnPos: THREE.Vector3[] = [];  // World position where spark spawned
  
  // Burst sparks - on launch and hit
  private burstParticles: THREE.Points | null = null;
  private burstPositions: Float32Array | null = null;
  private burstVelocities: THREE.Vector3[] = [];
  private burstAges: number[] = [];
  private burstLifetimes: number[] = [];
  
  // Shader materials for magic cable effect
  private cableMaterial: THREE.ShaderMaterial;
  private glowMaterial: THREE.ShaderMaterial;
  
  // Animation time
  private animationTime = 0;
  
  // Current cable length for shader
  private currentCableLength = 1;
  
  // Player velocity tracking for particle compensation
  private lastCameraPos = new THREE.Vector3();
  private playerVelocity = new THREE.Vector3();
  private suppressCenteringTicks = 0;
  
  // Raycaster for finding targets
  private raycaster = new THREE.Raycaster();
  private raycastIntersections: THREE.Intersection[] = [];
  private scratchRayDirection = new THREE.Vector3();
  
  constructor(scene: THREE.Scene) {
    this.scene = scene;
    
    // Icy blue color palette for magic cable
    const coreColor = new THREE.Color(0.4, 0.85, 1.0);   // Light icy cyan core
    const glowColor = new THREE.Color(0.6, 0.95, 1.0);   // Brighter icy white-blue glow
    
    // Create magic cable shader material (doubled animation speeds)
    this.cableMaterial = new THREE.ShaderMaterial({
      uniforms: {
        time: { value: 0 },
        cableLength: { value: 1 },
        coreColor: { value: coreColor },
        glowColor: { value: glowColor },
        pulseSpeed: { value: 16.0 },  // 2x speed
        flowSpeed: { value: 8.0 },    // 2x speed
      },
      vertexShader: cableVertexShader,
      fragmentShader: cableFragmentShader,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    
    // Create outer glow material (slightly larger, more transparent)
    this.glowMaterial = new THREE.ShaderMaterial({
      uniforms: {
        time: { value: 0 },
        cableLength: { value: 1 },
        glowColor: { value: glowColor },
        pulseSpeed: { value: 16.0 },  // 2x speed
        flowSpeed: { value: 8.0 },    // 2x speed
      },
      vertexShader: cableVertexShader,
      fragmentShader: glowFragmentShader,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    
    this.createVisuals();
  }
  
  private createVisuals(): void {
    // Shared unit cylinder: scaled/rotated per instance each frame.
    this.cableSegmentGeometry = new THREE.CylinderGeometry(1, 1, 1, CABLE_SEGMENTS, 1, true);

    this.cableMeshMain = new THREE.InstancedMesh(
      this.cableSegmentGeometry,
      this.cableMaterial,
      MAX_CABLE_SEGMENTS
    );
    this.cableMeshMain.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.cableMeshMain.count = 0;
    this.cableMeshMain.visible = false;
    this.cableMeshMain.frustumCulled = false;
    this.cableMeshMain.userData.isGrappleVisual = true;
    this.cableMeshMain.renderOrder = 100; // Render after most things for proper blending
    this.scene.add(this.cableMeshMain);
    
    // Portal cable mesh
    this.cableMeshPortal = new THREE.InstancedMesh(
      this.cableSegmentGeometry,
      this.cableMaterial.clone(),
      MAX_CABLE_SEGMENTS
    );
    this.cableMeshPortal.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.cableMeshPortal.count = 0;
    this.cableMeshPortal.visible = false;
    this.cableMeshPortal.frustumCulled = false;
    this.cableMeshPortal.userData.isGrappleVisual = true;
    this.cableMeshPortal.renderOrder = 100;
    this.scene.add(this.cableMeshPortal);
    
    // Outer glow meshes - slightly larger radius for glow effect
    this.cableGlowMain = new THREE.InstancedMesh(
      this.cableSegmentGeometry,
      this.glowMaterial,
      MAX_CABLE_SEGMENTS
    );
    this.cableGlowMain.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.cableGlowMain.count = 0;
    this.cableGlowMain.visible = false;
    this.cableGlowMain.frustumCulled = false;
    this.cableGlowMain.userData.isGrappleVisual = true;
    this.cableGlowMain.renderOrder = 99;
    this.scene.add(this.cableGlowMain);
    
    this.cableGlowPortal = new THREE.InstancedMesh(
      this.cableSegmentGeometry,
      this.glowMaterial.clone(),
      MAX_CABLE_SEGMENTS
    );
    this.cableGlowPortal.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.cableGlowPortal.count = 0;
    this.cableGlowPortal.visible = false;
    this.cableGlowPortal.frustumCulled = false;
    this.cableGlowPortal.userData.isGrappleVisual = true;
    this.cableGlowPortal.renderOrder = 99;
    this.scene.add(this.cableGlowPortal);
    
    // Cable sparks that emanate from the cable
    this.createEnergyParticles();
    
    // Burst sparks for launch and hit effects
    this.createBurstSparks();
  }
  
  private createEnergyParticles(): void {
    const positions = new Float32Array(CABLE_SPARK_COUNT * 3);
    const sizes = new Float32Array(CABLE_SPARK_COUNT);
    
    this.cableSparkVelocities = [];
    this.cableSparkAges = [];
    this.cableSparkLifetimes = [];
    this.cableSparkSpawnPos = [];
    
    for (let i = 0; i < CABLE_SPARK_COUNT; i++) {
      // Initialize all sparks as "dead"
      this.cableSparkVelocities.push(new THREE.Vector3());
      this.cableSparkAges.push(999);
      this.cableSparkLifetimes.push(1);
      this.cableSparkSpawnPos.push(new THREE.Vector3());
      
      positions[i * 3] = 0;
      positions[i * 3 + 1] = 0;
      positions[i * 3 + 2] = 0;
      sizes[i] = 0;
    }
    
    this.energyPositions = positions;
    
    const energyGeo = new THREE.BufferGeometry();
    const energyPosAttr = new THREE.BufferAttribute(positions, 3);
    energyPosAttr.setUsage(THREE.DynamicDrawUsage);
    energyGeo.setAttribute('position', energyPosAttr);
    const energySizeAttr = new THREE.BufferAttribute(sizes, 1);
    energySizeAttr.setUsage(THREE.DynamicDrawUsage);
    energyGeo.setAttribute('size', energySizeAttr);
    
    // Shader material for bright glowing sparks (similar to portal sparks)
    const sparkMat = new THREE.ShaderMaterial({
      uniforms: {
        color: { value: new THREE.Color(0.5, 0.95, 1.0) }, // Icy cyan
      },
      vertexShader: `
        attribute float size;
        varying float vAlpha;
        void main() {
          vAlpha = size / 0.15;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = size * (300.0 / -mvPosition.z);
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: `
        uniform vec3 color;
        varying float vAlpha;
        void main() {
          // Circular falloff for soft glow
          vec2 center = gl_PointCoord - vec2(0.5);
          float dist = length(center);
          if (dist > 0.5) discard;
          
          // Bright center, soft falloff
          float intensity = 1.0 - dist * 2.0;
          intensity = pow(intensity, 1.5);
          
          // Glow color with intensity
          vec3 glow = color * intensity * 2.0;
          float alpha = intensity * vAlpha;
          
          gl_FragColor = vec4(glow, alpha);
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    
    this.energyParticles = new THREE.Points(energyGeo, sparkMat);
    this.energyParticles.visible = false;
    this.energyParticles.frustumCulled = false;
    this.energyParticles.userData.isGrappleVisual = true;
    this.energyParticles.renderOrder = 101;
    this.scene.add(this.energyParticles);
  }
  
  private createBurstSparks(): void {
    const positions = new Float32Array(BURST_SPARK_COUNT * 3);
    const sizes = new Float32Array(BURST_SPARK_COUNT);
    
    this.burstVelocities = [];
    this.burstAges = [];
    this.burstLifetimes = [];
    
    for (let i = 0; i < BURST_SPARK_COUNT; i++) {
      this.burstVelocities.push(new THREE.Vector3());
      this.burstAges.push(999);
      this.burstLifetimes.push(1);
      
      positions[i * 3] = 0;
      positions[i * 3 + 1] = 0;
      positions[i * 3 + 2] = 0;
      sizes[i] = 0;
    }
    
    this.burstPositions = positions;
    
    const burstGeo = new THREE.BufferGeometry();
    const burstPosAttr = new THREE.BufferAttribute(positions, 3);
    burstPosAttr.setUsage(THREE.DynamicDrawUsage);
    burstGeo.setAttribute('position', burstPosAttr);
    const burstSizeAttr = new THREE.BufferAttribute(sizes, 1);
    burstSizeAttr.setUsage(THREE.DynamicDrawUsage);
    burstGeo.setAttribute('size', burstSizeAttr);
    
    // Shader material for burst sparks - slightly less icy (more blue), bigger
    const burstMat = new THREE.ShaderMaterial({
      uniforms: {
        color: { value: new THREE.Color(0.3, 0.7, 1.0) }, // Less icy, more blue
      },
      vertexShader: `
        attribute float size;
        varying float vAlpha;
        void main() {
          vAlpha = size / 0.12;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = size * (400.0 / -mvPosition.z);
          gl_Position = projectionMatrix * mvPosition;
        }
      `,
      fragmentShader: `
        uniform vec3 color;
        varying float vAlpha;
        void main() {
          vec2 center = gl_PointCoord - vec2(0.5);
          float dist = length(center);
          if (dist > 0.5) discard;
          
          float intensity = 1.0 - dist * 2.0;
          intensity = pow(intensity, 1.5);
          
          vec3 glow = color * intensity * 2.5;
          float alpha = intensity * vAlpha;
          
          gl_FragColor = vec4(glow, alpha);
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    
    this.burstParticles = new THREE.Points(burstGeo, burstMat);
    this.burstParticles.visible = false;
    this.burstParticles.frustumCulled = false;
    this.burstParticles.userData.isGrappleVisual = true;
    this.burstParticles.renderOrder = 102;
    this.scene.add(this.burstParticles);
  }
  
  private emitBurstSparks(position: THREE.Vector3, direction: THREE.Vector3): void {
    if (!this.burstParticles || !this.burstPositions) return;
    // Don't emit sparks when particles are disabled
    if (!this.particlesEnabled) return;
    
    const positions = this.burstPositions;
    
    for (let i = 0; i < BURST_SPARK_COUNT; i++) {
      // Position at emission point
      positions[i * 3] = position.x;
      positions[i * 3 + 1] = position.y;
      positions[i * 3 + 2] = position.z;
      
      // Velocity: small burst outward, mostly perpendicular to direction
      const speed = 1.5 + Math.random() * 2.5; // Much slower - stay near source
      const spreadAngle = Math.random() * Math.PI * 0.8; // Wide spread
      const rotAngle = Math.random() * Math.PI * 2;
      
      // Create spread around direction
      const perpX = new THREE.Vector3(1, 0, 0);
      if (Math.abs(direction.dot(perpX)) > 0.9) {
        perpX.set(0, 1, 0);
      }
      const perpY = new THREE.Vector3().crossVectors(direction, perpX).normalize();
      perpX.crossVectors(perpY, direction).normalize();
      
      const spreadX = Math.sin(spreadAngle) * Math.cos(rotAngle);
      const spreadY = Math.sin(spreadAngle) * Math.sin(rotAngle);
      const spreadZ = Math.cos(spreadAngle);
      
      this.burstVelocities[i].set(
        direction.x * spreadZ * speed + perpX.x * spreadX * speed + perpY.x * spreadY * speed,
        direction.y * spreadZ * speed + perpX.y * spreadX * speed + perpY.y * spreadY * speed + 0.5,
        direction.z * spreadZ * speed + perpX.z * spreadX * speed + perpY.z * spreadY * speed
      );
      
      this.burstAges[i] = 0;
      this.burstLifetimes[i] = 0.1 + Math.random() * 0.15; // 100-250ms lifetime - quick evaporation
    }
    
    this.burstParticles.geometry.attributes.position.needsUpdate = true;
    this.burstParticles.visible = this.particlesEnabled;
  }
  
  private updateBurstSparks(dt: number): void {
    if (!this.burstParticles || !this.burstPositions) return;
    // Skip simulation entirely when particles are disabled (saves CPU)
    if (!this.particlesEnabled) return;
    
    const positions = this.burstPositions;
    const sizes = this.burstParticles.geometry.attributes.size.array as Float32Array;
    let anyAlive = false;
    
    const BURST_SIZE_START = 0.12; // Smaller for close-to-camera fire sparks
    
    for (let i = 0; i < BURST_SPARK_COUNT; i++) {
      if (this.burstAges[i] < this.burstLifetimes[i]) {
        anyAlive = true;
        this.burstAges[i] += dt;
        
        const vel = this.burstVelocities[i];
        
        // Update position
        positions[i * 3] += vel.x * dt;
        positions[i * 3 + 1] += vel.y * dt;
        positions[i * 3 + 2] += vel.z * dt;
        
        // Strong drag to keep sparks localized
        vel.multiplyScalar(0.90);
        
        // Fade out size
        const lifeRatio = this.burstAges[i] / this.burstLifetimes[i];
        const fadeOut = 1 - lifeRatio;
        sizes[i] = BURST_SIZE_START * fadeOut * fadeOut;
      } else {
        sizes[i] = 0;
      }
    }
    
    this.burstParticles.geometry.attributes.position.needsUpdate = true;
    this.burstParticles.geometry.attributes.size.needsUpdate = true;
    
    if (!anyAlive) {
      this.burstParticles.visible = false;
    }
  }
  
  /**
   * Build a curved path for the cable, with smooth bends at portal edges
   */
  private buildCablePath(
    start: THREE.Vector3, 
    end: THREE.Vector3, 
    portal?: Portal,
    _isEntrySegment = true
  ): THREE.Vector3[] {
    const points: THREE.Vector3[] = [];
    
    if (!portal || !portal.destination) {
      // Simple straight line
      points.push(start.clone(), end.clone());
      return points;
    }
    
    // Cable goes through a portal - calculate where it ACTUALLY crosses the portal edge
    // (for visuals only, not the physics-adjusted center point)
    const portalCenter = portal.mesh.position;
    const portalNormal = portal.getNormal();
    const portalRadius = portal.radius;
    
    // Find where the straight line from start to end intersects the portal plane
    const dir = end.clone().sub(start).normalize();
    const denom = dir.dot(portalNormal);
    
    if (Math.abs(denom) < 0.0001) {
      // Parallel to portal - just draw straight
      points.push(start.clone(), end.clone());
      return points;
    }
    
    const t = portalCenter.clone().sub(start).dot(portalNormal) / denom;
    const planeIntersect = start.clone().add(dir.clone().multiplyScalar(t));
    
    // Calculate lateral offset from portal center
    const toIntersect = planeIntersect.clone().sub(portalCenter);
    const lateralOffset = toIntersect.clone().sub(portalNormal.clone().multiplyScalar(toIntersect.dot(portalNormal)));
    const lateralDist = lateralOffset.length();
    
    // If intersection is within portal, use it directly (no bend needed)
    if (lateralDist < portalRadius * 0.9) {
      // Line goes cleanly through portal center area - no bend
      points.push(start.clone());
      points.push(planeIntersect.clone());
      return points;
    }
    
    // Line would cross near/outside the portal edge - create a smooth bend
    // Clamp the crossing point to the portal edge
    const edgePoint = portalCenter.clone().add(
      lateralOffset.clone().normalize().multiplyScalar(portalRadius * 0.95)
    );
    
    // Create a smooth curve from start -> edge point
    // Add control points for a bezier-like smooth bend
    const distToPortal = start.distanceTo(edgePoint);
    const bendStartDist = Math.min(distToPortal * 0.3, 1.5); // Start bending 1.5 units before portal
    
    // Direction from start toward edge
    const toEdge = edgePoint.clone().sub(start).normalize();
    
    // Point where we start curving
    const curveStart = edgePoint.clone().sub(toEdge.clone().multiplyScalar(bendStartDist));
    
    points.push(start.clone());
    
    // If far enough, add the curve start point
    if (distToPortal > bendStartDist * 1.5) {
      points.push(curveStart.clone());
    }
    
    // Add smooth curve points approaching the edge
    for (let i = 1; i <= PORTAL_BEND_SMOOTHNESS; i++) {
      const frac = i / (PORTAL_BEND_SMOOTHNESS + 1);
      // Ease-in-out interpolation
      const smoothFrac = frac * frac * (3 - 2 * frac);
      
      const curvePoint = curveStart.clone().lerp(edgePoint.clone(), smoothFrac);
      points.push(curvePoint);
    }
    
    points.push(edgePoint.clone());
    
    return points;
  }
  
  /**
   * Try to fire grapple from camera position/direction
   * Returns true if grapple attached to something
   */
  fire(
    camera: THREE.PerspectiveCamera,
    portals: Portal[],
    raycastTargets: THREE.Object3D[],
    rangeMultiplier: number = 1.0
  ): boolean {
    // Cast ray from camera center
    this.raycaster.setFromCamera(new THREE.Vector2(0, 0), camera);
    
    const maxDistance = GRAPPLE_BASE_DISTANCE * rangeMultiplier;
    
    // Find target with portal-aware raycast
    this.target = this.portalAwareRaycast(
      camera.position.clone(),
      this.raycaster.ray.direction.clone(),
      raycastTargets,
      portals,
      maxDistance,
      camera
    );
    
    if (this.target) {
      this.isGrappling = true;
      this.ropeLength = this.target.totalDistance; // Initial rope length
      
      // Start launch animation (visuals only - physics is immediate)
      this.visualState = 'launching';
      this.visualProgress = 0;
      
      // Store hand and target positions for animation
      const handPos = HAND_OFFSET.clone().applyQuaternion(camera.quaternion).add(camera.position);
      this.visualHandPos.copy(handPos);
      this.lastVisualHandPos.copy(handPos);
      this.visualTargetPos.copy(this.target.hitPoint);
      
      // Emit burst sparks from hand in direction of grapple
      const grappleDir = this.target.hitPoint.clone().sub(handPos).normalize();
      this.emitBurstSparks(handPos, grappleDir);
      
      // IMMEDIATELY initialize geometry with small initial length
      // This prevents showing stale geometry for one frame and ensures valid cable segment transforms
      const goesThruPortal = this.target.segments[0]?.portal !== undefined;
      // Use small initial distance (not 0) to ensure valid geometry pointing in correct direction
      const initialDistance = 0.1; // Small but visible initial cable
      const launchVisuals = this.calculateLaunchVisuals(handPos, initialDistance, goesThruPortal);
      this.updateMainCableMesh(launchVisuals.mainPath);
      
      // Make visuals visible
      this.cableMeshMain!.visible = true;
      this.cableGlowMain!.visible = true;
      this.cableMeshPortal!.visible = false;
      this.cableGlowPortal!.visible = false;
      this.energyParticles!.visible = this.particlesEnabled;
      
      return true;
    }
    
    return false;
  }
  
  /**
   * Release the grapple
   */
  release(): void {
    if (this.isGrappling && this.target) {
      // Start retract animation
      this.visualState = 'retracting';
      this.visualProgress = 0;
      
      // Store current target position for retract animation
      this.visualTargetPos.copy(this.target.hitPoint);
      this.retractTotalDistance = this.target.totalDistance;
      
      // Store portal path info if grapple went through a portal
      const firstSegment = this.target.segments[0];
      if (firstSegment && firstSegment.portal && firstSegment.portal.destination) {
        // Calculate visual portal crossing points
        const entryPortal = firstSegment.portal;
        const exitPortal = entryPortal.destination!; // Non-null: checked above
        const virtualTarget = exitPortal.transformPosition(this.target.hitPoint);
        
        const portalPos = entryPortal.mesh.position;
        const portalNormal = entryPortal.getNormal();
        const portalRadius = entryPortal.radius;
        
        const handPos = this.visualHandPos;
        const toVirtualTarget = virtualTarget.clone().sub(handPos).normalize();
        const denom = toVirtualTarget.dot(portalNormal);
        
        if (Math.abs(denom) > 0.0001) {
          const t = portalPos.clone().sub(handPos).dot(portalNormal) / denom;
          if (t > 0) {
            const naturalCrossing = handPos.clone().add(toVirtualTarget.clone().multiplyScalar(t));
            const toNatural = naturalCrossing.clone().sub(portalPos);
            const lateralOffset = toNatural.clone().sub(portalNormal.clone().multiplyScalar(toNatural.dot(portalNormal)));
            const lateralDist = lateralOffset.length();
            
            if (lateralDist > portalRadius * 0.95) {
              this.retractPortalEntry = portalPos.clone().add(
                lateralOffset.clone().normalize().multiplyScalar(portalRadius * 0.95)
              );
            } else {
              this.retractPortalEntry = naturalCrossing.clone();
            }
            this.retractPortalExit = entryPortal.transformPosition(this.retractPortalEntry);
          }
        }
      } else {
        this.retractPortalEntry = null;
        this.retractPortalExit = null;
      }
    }
    
    this.isGrappling = false;
    this.target = null;
    this.ropeLength = 0;
    
    // Don't hide visuals immediately - let retract animation play
    // They'll be hidden when retract completes
  }
  
  /**
   * Force immediate visual hide (used when animation isn't appropriate)
   */
  private hideVisualsImmediate(): void {
    this.visualState = 'idle';
    this.cableMeshMain!.visible = false;
    this.cableMeshPortal!.visible = false;
    this.cableGlowMain!.visible = false;
    this.cableGlowPortal!.visible = false;
    // Don't hide energyParticles - let existing sparks fade out naturally
  }
  
  /**
   * Get current rope length
   */
  getRopeLength(): number {
    return this.ropeLength;
  }

  /**
   * Transform the grapple through a portal when the player teleports
   * Called when player crosses a portal while grappling
   * @param entryPortal The portal the player entered
   * @param newPlayerPos The player's new position after teleporting (optional, for immediate segment correction)
   * @param camera The camera (optional, for calculating hand position)
   * @param preTeleportPlayerPos The player's position before teleport (for rope-length continuity)
   */
  onPlayerTeleport(
    entryPortal: Portal,
    newPlayerPos?: THREE.Vector3,
    camera?: THREE.PerspectiveCamera,
    preTeleportPlayerPos?: THREE.Vector3
  ): void {
    if (!this.isGrappling || !this.target || !entryPortal.destination) {
      return;
    }

    // Check if the first segment goes through this portal
    const firstSegment = this.target.segments[0];
    
    if (firstSegment.portal === entryPortal) {
      // Player went through the same portal as the grapple line
      // Pop the first segment since player is now on the other side
      const removedSegment = this.target.segments.shift();
      if (removedSegment) {
        // Keep physical rope continuity across the crossing:
        // the removed segment no longer exists once the player is through the portal.
        // Use pre-teleport player position (physics point), not hand visual start.
        const removedLength = preTeleportPlayerPos
          ? preTeleportPlayerPos.distanceTo(removedSegment.end)
          : removedSegment.start.distanceTo(removedSegment.end);
        this.ropeLength = Math.max(GRAPPLE_STOP_DISTANCE, this.ropeLength - removedLength);
      }
      
      if (this.target.segments.length === 0) {
        // No more segments - player reached the grapple point
        this.release();
        return;
      }

      // Let momentum settle after crossing before applying edge-centering forces again.
      this.suppressCenteringTicks = 3;
      
      // IMPORTANT: After shifting, the new segments[0].start is stale (it was the old exit point)
      // Update physics segment start immediately to current player point.
      if (newPlayerPos && camera) {
        const handPos = HAND_OFFSET.clone().applyQuaternion(camera.quaternion).add(newPlayerPos);
        this.target.segments[0].start = newPlayerPos.clone();
        
        // Update visual state for smooth transition
        this.lastVisualHandPos.copy(handPos);
        this.visualHandPos.copy(handPos);
        this.teleportSmoothing = 0; // No smoothing needed - we went through the grapple's portal
        
        // Immediately update geometry to prevent stale frame
        this.updateGeometryImmediate(handPos);
      }
    } else {
      // Player went through a different portal
      // Transform all grapple points through this portal
      for (const segment of this.target.segments) {
        segment.start = entryPortal.transformPosition(segment.start);
        segment.end = entryPortal.transformPosition(segment.end);
      }
      this.target.hitPoint = entryPortal.transformPosition(this.target.hitPoint);
      this.target.hitNormal = entryPortal.transformDirection(this.target.hitNormal);
      this.suppressCenteringTicks = 3;

      // Ensure first segment starts at current player physics point after transform.
      if (newPlayerPos && this.target.segments.length > 0) {
        this.target.segments[0].start = newPlayerPos.clone();
      }
      
      // Update visual state - trigger teleport smoothing
      if (newPlayerPos && camera) {
        const handPos = HAND_OFFSET.clone().applyQuaternion(camera.quaternion).add(newPlayerPos);
        // Don't update lastVisualHandPos - let teleport smoothing interpolate
        this.teleportSmoothing = 1.0;
        
        // Immediately update geometry to prevent stale frame
        this.updateGeometryImmediate(handPos);
      }
    }

    // Keep rope length coherent after teleport. If rope is shorter than the
    // new path distance, the next constraint tick can cause a huge pull spike.
    if (newPlayerPos && this.target) {
      // Rope physics are computed from player/camera position, not hand offset.
      const minRopeLength = this.getDistanceFromPointToTarget(newPlayerPos);
      if (Number.isFinite(minRopeLength)) {
        this.ropeLength = Math.max(this.ropeLength, minRopeLength);
      }
    }
  }
  
  /**
   * Immediately rebuild visual geometry (prevents stale frame after fire/teleport)
   */
  private updateGeometryImmediate(handPos: THREE.Vector3): void {
    if (!this.target || !this.cableMeshMain || !this.cableMeshPortal) return;
    
    const goesThruPortal = this.target.segments[0]?.portal !== undefined;
    
    if (this.visualState === 'launching') {
      // During launch, use launch visuals (ensure minimum distance for valid geometry)
      const targetDistance = Math.max(0.1, this.visualProgress * this.target.totalDistance);
      const launchVisuals = this.calculateLaunchVisuals(handPos, targetDistance, goesThruPortal);
      this.updateMainCableMesh(launchVisuals.mainPath);
      if (launchVisuals.portalPath.length >= 2) {
        this.updatePortalCableMesh(launchVisuals.portalPath);
        this.cableMeshPortal.visible = true;
        this.cableGlowPortal!.visible = true;
      } else {
        this.cableMeshPortal.visible = false;
        this.cableGlowPortal!.visible = false;
      }
    } else {
      // Attached state - full cable to target
      if (goesThruPortal) {
        const portal = this.target.segments[0].portal!;
        const exitPortal = portal.destination!;
        const virtualTarget = exitPortal.transformPosition(this.target.hitPoint);
        
        const portalPos = portal.mesh.position;
        const portalNormal = portal.getNormal();
        const portalRadius = portal.radius;
        
        const toVirtualTarget = virtualTarget.clone().sub(handPos).normalize();
        const denom = toVirtualTarget.dot(portalNormal);
        
        if (Math.abs(denom) > 0.0001) {
          const t = portalPos.clone().sub(handPos).dot(portalNormal) / denom;
          if (t > 0) {
            const naturalCrossing = handPos.clone().add(toVirtualTarget.clone().multiplyScalar(t));
            const toNatural = naturalCrossing.clone().sub(portalPos);
            const lateralOffset = toNatural.clone().sub(portalNormal.clone().multiplyScalar(toNatural.dot(portalNormal)));
            const lateralDist = lateralOffset.length();
            
            let visualCrossing: THREE.Vector3;
            if (lateralDist > portalRadius * 0.95) {
              visualCrossing = portalPos.clone().add(lateralOffset.clone().normalize().multiplyScalar(portalRadius * 0.95));
            } else {
              visualCrossing = naturalCrossing;
            }
            
            const visualExitPoint = portal.transformPosition(visualCrossing);
            
            this.updateMainCableMesh([handPos.clone(), visualCrossing.clone()]);
            this.updatePortalCableMesh([visualExitPoint.clone(), this.target.hitPoint.clone()]);
            this.cableMeshPortal.visible = true;
            this.cableGlowPortal!.visible = true;
            return;
          }
        }
      }
      
      // No portal or calculation failed - simple straight cable
      this.updateMainCableMesh([handPos.clone(), this.target.hitPoint.clone()]);
      this.cableMeshPortal.visible = false;
      this.cableGlowPortal!.visible = false;
    }
  }
  
  /**
   * Check if currently grappling
   */
  isActive(): boolean {
    return this.isGrappling && this.target !== null;
  }

  /**
   * Check whether grapple visuals are currently animating (launch/retract/attached).
   * Used for render-pose sync when simulation and render are decoupled.
   */
  hasActiveVisualAnimation(): boolean {
    return this.visualState !== 'idle';
  }
  
  /**
   * Check if there's a valid grapple target in range (without firing)
   */
  hasTargetInRange(
    camera: THREE.PerspectiveCamera,
    portals: Portal[],
    raycastTargets: THREE.Object3D[],
    rangeMultiplier: number = 1.0
  ): boolean {
    // Don't show indicator while already grappling
    if (this.isGrappling) return false;
    
    // Cast ray from camera center
    this.raycaster.setFromCamera(new THREE.Vector2(0, 0), camera);
    
    const maxDistance = GRAPPLE_BASE_DISTANCE * rangeMultiplier;
    
    // Check if we'd hit something
    const potentialTarget = this.portalAwareRaycast(
      camera.position.clone(),
      this.raycaster.ray.direction.clone(),
      raycastTargets,
      portals,
      maxDistance,
      camera
    );
    
    return potentialTarget !== null;
  }
  
  /**
   * Shorten the rope (reel in)
   * @param dt Delta time in seconds
   */
  reelIn(dt: number = 1 / 60): void {
    if (!this.isGrappling) return;
    this.ropeLength = Math.max(GRAPPLE_STOP_DISTANCE, this.ropeLength - GRAPPLE_REEL_SPEED * dt);
  }
  
  /**
   * Get the anchor point for rope constraint.
   * Anchor follows grapple path geometry directly; portal-edge steering is
   * handled by centering forces in getPortalCenteringAssist().
   */
  getAnchorPoint(_playerPos?: THREE.Vector3): THREE.Vector3 | null {
    if (!this.target || this.target.segments.length === 0) {
      return null;
    }
    
    const firstSegment = this.target.segments[0];

    // Keep rope anchor tied to grapple path endpoint.
    // Portal-edge steering is handled as a force in getPortalCenteringAssist.
    return firstSegment.end.clone();
  }
  
  /**
   * Get portal centering assist info.
   * Creates a "magnetic" force that pushes the player toward the center of the portal
   * when they're near it - like magnets on the portal ring pushing toward middle.
   * Gravity still applies so it feels like rope physics.
   */
  getPortalCenteringAssist(playerPos: THREE.Vector3, playerVelocity?: THREE.Vector3): { 
    force: THREE.Vector3; 
    disableGravity: boolean;
    centeringForce: THREE.Vector3;
    portalNormal: THREE.Vector3;
    distanceToPortal: number;
  } | null {
    if (this.suppressCenteringTicks > 0) {
      this.suppressCenteringTicks--;
      return null;
    }

    if (!this.target || this.target.segments.length === 0) {
      return null;
    }
    
    const firstSegment = this.target.segments[0];
    
    // Only when grappling through a portal
    if (!firstSegment.portal) {
      return null;
    }
    
    const entryPortal = firstSegment.portal;
    const portalCenter = entryPortal.mesh.position;
    const portalNormal = entryPortal.getNormal();
    const portalRadius = entryPortal.radius;
    
    // Calculate player's position relative to portal
    const toPlayer = playerPos.clone().sub(portalCenter);
    const distAlongNormal = toPlayer.dot(portalNormal);
    const lateralOffset = toPlayer.clone().sub(portalNormal.clone().multiplyScalar(distAlongNormal));
    const lateralDist = lateralOffset.length();
    const towardPortalDir = distAlongNormal >= 0
      ? portalNormal.clone().negate()
      : portalNormal.clone();
    
    // Distance to the portal plane (how far in front of it)
    const distanceToPortal = Math.abs(distAlongNormal);
    
    // Calculate centering force - pushes toward portal center AND forward through portal
    // Like magnets on the portal ring that guide you through the middle
    const centeringForce = new THREE.Vector3();
    
    if (lateralDist > 0.01) {
      // Direction toward portal center (lateral, in the portal plane)
      const toCenter = lateralOffset.clone().normalize().negate();
      
      // Proximity factor - stronger when closer to portal (within ~5 units)
      const proximityFactor = Math.max(0, 1.0 - distanceToPortal / 5.0);
      
      // Edge factor - how close to the edge (0 at center, 1 at edge)
      const edgeRatio = lateralDist / portalRadius;
      const edgeFactor = Math.max(0, (edgeRatio - 0.2) / 0.8);
      
      // LATERAL CENTERING: Push toward center of portal
      const magneticForce = proximityFactor * edgeFactor * 60.0;
      const gentleForce = proximityFactor * edgeRatio * 25.0;
      const lateralForce = magneticForce + gentleForce;
      
      // FORWARD PUSH: Push through the portal (along portal normal)
      // This prevents getting caught on the portal ring when approaching at an angle
      // Stronger when near edges and close to portal
      const forwardForce = proximityFactor * edgeFactor * 35.0;
      
      // Combine lateral centering and forward push
      // Forward direction is always toward the portal plane from current side.
      const forwardDir = towardPortalDir.clone();
      
      centeringForce.copy(toCenter.clone().multiplyScalar(lateralForce));
      centeringForce.add(forwardDir.multiplyScalar(forwardForce));
    }
    
    // ANTICIPATORY CORRECTION: Look at where player's trajectory would hit the portal
    // If they'd hit near/outside the edge, push them away from that edge EARLY
    // This prevents getting caught on the portal ring when approaching at steep angles
    if (playerVelocity && playerVelocity.length() > 0.5 && distanceToPortal > 0.5) {
      // Calculate where current velocity would intersect the portal plane
      const velTowardPortal = playerVelocity.dot(towardPortalDir);
      
      // Only apply if moving toward the portal
      if (velTowardPortal > 0.1) {
        // Time to reach portal plane at current velocity
        const timeToPortal = distanceToPortal / velTowardPortal;
        
        // Only care about near-future intersections (within ~2 seconds)
        if (timeToPortal < 2.0) {
          // Project where player would be when they reach the portal plane
          const projectedPos = playerPos.clone().add(playerVelocity.clone().multiplyScalar(timeToPortal));
          const projectedToPortal = projectedPos.clone().sub(portalCenter);
          const projectedLateral = projectedToPortal.clone().sub(
            portalNormal.clone().multiplyScalar(projectedToPortal.dot(portalNormal))
          );
          const projectedLateralDist = projectedLateral.length();
          
          // Safe radius - where we want the player to pass through
          const safeRadius = portalRadius * 0.6;
          
          // If projected intersection is outside safe radius, push away from that edge
          if (projectedLateralDist > safeRadius) {
            // How much outside the safe zone
            const overshoot = projectedLateralDist - safeRadius;
            const overshootRatio = Math.min(1.0, overshoot / (portalRadius - safeRadius));
            
            // Direction away from where we'd hit (toward center from projected point)
            const correctionDir = projectedLateral.clone().normalize().negate();
            
            // Urgency factor - stronger when closer to portal
            const urgencyFactor = Math.max(0, 1.0 - timeToPortal / 1.5);
            
            // Extended proximity - start correction from further away (8 units)
            const extendedProximity = Math.max(0, 1.0 - distanceToPortal / 8.0);
            
            // ANTICIPATORY LATERAL FORCE: Push away from the edge we'd hit
            // Stronger when: closer to portal, more off-center, higher urgency
            const anticipatoryForce = overshootRatio * extendedProximity * (1.0 + urgencyFactor * 2.0) * 50.0;
            
            centeringForce.add(correctionDir.multiplyScalar(anticipatoryForce));
            
            // Also add extra forward push when anticipatory correction kicks in
            // This helps clear the edge faster
            const anticipatoryForward = overshootRatio * extendedProximity * urgencyFactor * 25.0;
            const forwardDir = towardPortalDir.clone();
            centeringForce.add(forwardDir.multiplyScalar(anticipatoryForward));
          }
        }
      }
    }
    
    // Cap centering force to avoid sudden directional flips near edge cases.
    const MAX_CENTERING_FORCE = 85.0;
    if (centeringForce.lengthSq() > MAX_CENTERING_FORCE * MAX_CENTERING_FORCE) {
      centeringForce.setLength(MAX_CENTERING_FORCE);
    }

    // DON'T disable gravity - keep rope physics feel
    const disableGravity = false;
    
    return { 
      force: new THREE.Vector3(), 
      disableGravity, 
      centeringForce,
      portalNormal,
      distanceToPortal
    };
  }
  
  /**
   * Get the direction toward the grapple point (for constraint calculations)
   */
  getDirectionToTarget(playerPos: THREE.Vector3): THREE.Vector3 | null {
    if (!this.target || this.target.segments.length === 0) {
      return null;
    }
    const anchor = this.getAnchorPoint(playerPos);
    if (!anchor) return null;
    return anchor.sub(playerPos).normalize();
  }
  
  /**
   * Get the effective rope length for the current segment.
   * When going through portals, this accounts for rope used in subsequent segments.
   */
  getEffectiveRopeLength(): number {
    if (!this.target || this.target.segments.length === 0) {
      return this.ropeLength;
    }
    
    // Calculate total length of segments AFTER the first one
    let remainingSegmentsLength = 0;
    for (let i = 1; i < this.target.segments.length; i++) {
      const seg = this.target.segments[i];
      remainingSegmentsLength += seg.start.distanceTo(seg.end);
    }
    
    // Effective rope for first segment = total rope - rope used in remaining segments
    return Math.max(0, this.ropeLength - remainingSegmentsLength);
  }
  
  /**
   * Get rope constraint correction
   * If player is beyond rope length, returns vector to pull them back
   * Returns null if within rope length (no constraint needed)
   */
  getRopeConstraint(playerPos: THREE.Vector3): THREE.Vector3 | null {
    if (!this.isGrappling || !this.target || this.target.segments.length === 0) {
      return null;
    }
    
    const anchorPoint = this.getAnchorPoint(playerPos);
    if (!anchorPoint) return null;
    
    const toAnchor = anchorPoint.clone().sub(playerPos);
    const currentDistance = toAnchor.length();
    
    // Use effective rope length (accounts for rope used in through-portal segments)
    const effectiveLength = this.getEffectiveRopeLength();
    
    // If within effective rope length, no constraint needed
    if (currentDistance <= effectiveLength) {
      return null;
    }
    
    // Beyond rope length - return correction to bring back to rope surface
    const excess = currentDistance - effectiveLength;
    return toAnchor.normalize().multiplyScalar(excess);
  }
  
  /**
   * Check if grapple has reached the target (rope fully reeled)
   */
  hasReachedTarget(): boolean {
    return this.ropeLength <= GRAPPLE_STOP_DISTANCE;
  }
  
  /**
   * Get distance to grapple point
   */
  getDistanceToTarget(playerPos: THREE.Vector3): number {
    return this.getDistanceFromPointToTarget(playerPos);
  }

  /**
   * Get rope-path distance from an arbitrary world-space point to current grapple target.
   */
  private getDistanceFromPointToTarget(point: THREE.Vector3): number {
    if (!this.target) return Infinity;
    
    // Calculate actual rope distance through all segments
    let totalDist = 0;
    const segments = this.target.segments;
    
    if (segments.length > 0) {
      // First segment: from player to first endpoint
      totalDist += point.distanceTo(segments[0].end);
      
      // Additional segments
      for (let i = 1; i < segments.length; i++) {
        totalDist += segments[i].start.distanceTo(segments[i].end);
      }
    }
    
    return totalDist;
  }
  
  /**
   * Update visuals (call each frame)
   * Handles launch/retract animations, teleport smoothing, and portal bend visuals
   * @param dt Delta time in seconds (already scaled by timeScale for game physics)
   * @param _timeScale Time scale factor (1.0 = normal, 0.5 = slowdown) - reserved for future use
   */
  update(_playerPos: THREE.Vector3, camera: THREE.PerspectiveCamera, dt: number = 1/60, _timeScale: number = 1.0): void {
    // Update animation time for shaders
    this.animationTime += dt;
    
    // Track player velocity for particle compensation
    if (dt > 0) {
      this.playerVelocity.copy(camera.position).sub(this.lastCameraPos).divideScalar(dt);
      this.lastCameraPos.copy(camera.position);
    }
    
    // Update burst sparks (always, even when not grappling)
    this.updateBurstSparks(dt);
    
    // Update shader uniforms
    this.cableMaterial.uniforms.time.value = this.animationTime;
    this.cableMaterial.uniforms.cableLength.value = this.currentCableLength;
    this.glowMaterial.uniforms.time.value = this.animationTime;
    this.glowMaterial.uniforms.cableLength.value = this.currentCableLength;
    
    // Update portal cable materials too (they're clones)
    if (this.cableMeshPortal?.material instanceof THREE.ShaderMaterial) {
      this.cableMeshPortal.material.uniforms.time.value = this.animationTime;
      this.cableMeshPortal.material.uniforms.cableLength.value = this.currentCableLength;
    }
    if (this.cableGlowPortal?.material instanceof THREE.ShaderMaterial) {
      this.cableGlowPortal.material.uniforms.time.value = this.animationTime;
      this.cableGlowPortal.material.uniforms.cableLength.value = this.currentCableLength;
    }
    
    // Handle retract animation even when not grappling
    if (this.visualState === 'retracting') {
      this.visualProgress += dt / RETRACT_DURATION;
      
      const handPos = HAND_OFFSET.clone().applyQuaternion(camera.quaternion).add(camera.position);
      this.visualHandPos.copy(handPos);
      
      if (this.visualProgress >= 1.0) {
        // Retract complete - hide everything
        this.hideVisualsImmediate();
        this.retractPortalEntry = null;
        this.retractPortalExit = null;
        return;
      }
      
      // Calculate retract visuals (reverse of launch - animate from target toward hand)
      const retractT = this.easeInQuad(this.visualProgress);
      const retractedDistance = retractT * this.retractTotalDistance;
      
      // If there's a portal in the path
      if (this.retractPortalEntry && this.retractPortalExit) {
        const secondSegmentLength = this.retractPortalExit.distanceTo(this.visualTargetPos);
        const firstSegmentLength = handPos.distanceTo(this.retractPortalEntry);
        
        if (retractedDistance < secondSegmentLength) {
          // Energy is still on the far side of the portal
          const t = retractedDistance / secondSegmentLength;
          const endPos = this.visualTargetPos.clone().lerp(this.retractPortalExit, t);
          
          // Show full main cable and partial portal cable
          this.updateMainCableMesh([handPos.clone(), this.retractPortalEntry.clone()]);
          this.updatePortalCableMesh([this.retractPortalExit.clone(), endPos.clone()]);
          this.cableMeshMain!.visible = true;
          this.cableMeshPortal!.visible = true;
          this.cableGlowMain!.visible = true;
          this.cableGlowPortal!.visible = true;
        } else {
          // Energy has come back through the portal
          const remainingDistance = retractedDistance - secondSegmentLength;
          const t = Math.min(1, remainingDistance / firstSegmentLength);
          const endPos = this.retractPortalEntry.clone().lerp(handPos, t);
          
          // Show only main cable (shrinking toward hand)
          this.updateMainCableMesh([handPos.clone(), endPos.clone()]);
          this.cableMeshMain!.visible = true;
          this.cableMeshPortal!.visible = false;
          this.cableGlowMain!.visible = true;
          this.cableGlowPortal!.visible = false;
        }
      } else {
        // No portal - simple retract
        const endPos = this.visualTargetPos.clone().lerp(handPos, retractT);
        this.updateCableGeometry(handPos, endPos, false);
        this.cableMeshMain!.visible = true;
        this.cableMeshPortal!.visible = false;
        this.cableGlowMain!.visible = true;
        this.cableGlowPortal!.visible = false;
      }
      
      // Keep updating existing sparks (they'll fade naturally), but don't spawn new ones
      this.updateEnergyParticles([], [], dt);
      return;
    }
    
    // If not grappling and not retracting, still update existing sparks
    if (!this.isGrappling || !this.target || !this.cableMeshMain || !this.cableMeshPortal) {
      // Update existing sparks so they fade out naturally
      this.updateEnergyParticles([], [], dt);
      return;
    }
    
    // Physics origin for rope/anchor math is camera/player position (not hand offset).
    const physicsPos = camera.position.clone();
    
    // Calculate hand position (offset from camera in camera's local space) for visuals only
    const handPos = HAND_OFFSET.clone().applyQuaternion(camera.quaternion).add(camera.position);
    
    // Teleport smoothing: when hand position jumps suddenly, smooth it out
    const handDelta = handPos.distanceTo(this.lastVisualHandPos);
    if (handDelta > 3.0 && this.visualState === 'attached') {
      // Large jump detected (teleport) - start smoothing
      this.teleportSmoothing = 1.0;
    }
    
    // Apply teleport smoothing
    let smoothedHandPos = handPos.clone();
    if (this.teleportSmoothing > 0) {
      this.teleportSmoothing = Math.max(0, this.teleportSmoothing - dt * 8); // Fade over ~125ms
      const smoothT = this.easeOutQuad(1 - this.teleportSmoothing);
      smoothedHandPos = this.lastVisualHandPos.clone().lerp(handPos, smoothT);
    }
    this.lastVisualHandPos.copy(handPos);
    this.visualHandPos.copy(smoothedHandPos);
    
    // Update segments - first segment starts from player physics position
    if (this.target.segments.length > 0) {
      this.target.segments[0].start = physicsPos;
    }
    
    // Split rope geometry between main line (first segment) and portal line (remaining segments)
    const firstSegment = this.target.segments[0];
    const goesThruPortal = firstSegment && firstSegment.portal !== undefined;
    
    // If going through a portal, recalculate entry/exit points based on current player position
    // This is the PHYSICS calculation - entry point clamped to safe radius
    if (goesThruPortal && firstSegment.portal && firstSegment.portal.destination) {
      const entryPortal = firstSegment.portal;
      const exitPortal = entryPortal.destination!;
      
      const targetPoint = this.target.hitPoint;
      const virtualTarget = exitPortal.transformPosition(targetPoint);
      
      const portalPos = entryPortal.mesh.position;
      const portalNormal = entryPortal.getNormal();
      
      const toVirtualTarget = virtualTarget.clone().sub(physicsPos).normalize();
      
      const denom = toVirtualTarget.dot(portalNormal);
      if (Math.abs(denom) > 0.0001) {
        const t = portalPos.clone().sub(physicsPos).dot(portalNormal) / denom;
        if (t > 0) {
          const wantEntryPoint = physicsPos.clone().add(toVirtualTarget.clone().multiplyScalar(t));
          
          const toEntry = wantEntryPoint.clone().sub(portalPos);
          const lateralOffset = toEntry.clone().sub(portalNormal.clone().multiplyScalar(toEntry.dot(portalNormal)));
          const lateralDist = lateralOffset.length();
          const safeRadius = entryPortal.radius * 0.5;
          
          let newEntryPoint: THREE.Vector3;
          if (lateralDist > safeRadius) {
            const clampedLateral = lateralOffset.clone().normalize().multiplyScalar(safeRadius);
            newEntryPoint = portalPos.clone().add(clampedLateral);
          } else {
            newEntryPoint = wantEntryPoint;
          }
          
          // Update physics entry point
          firstSegment.end = newEntryPoint;
          
          const newExitPoint = entryPortal.transformPosition(newEntryPoint);
          if (this.target.segments.length > 1) {
            this.target.segments[1].start = newExitPoint;
          }
        }
      }
    }
    
    // Handle launch animation - animate through portal path if needed
    if (this.visualState === 'launching') {
      this.visualProgress += dt / LAUNCH_DURATION;
      
      if (this.visualProgress >= 1.0) {
        this.visualProgress = 1.0;
        this.visualState = 'attached';
        
        // Emit impact burst sparks when energy hits target
        const impactDir = smoothedHandPos.clone().sub(this.target.hitPoint).normalize();
        this.emitBurstSparks(this.target.hitPoint, impactDir);
      }
      
      // Calculate how far along the path the energy should be
      const launchT = this.easeOutQuad(this.visualProgress);
      const targetDistance = launchT * this.target.totalDistance;
      
      // Trace through segments to find visual endpoint
      const launchVisuals = this.calculateLaunchVisuals(smoothedHandPos, targetDistance, goesThruPortal);
      
      // Update cable length for shaders
      this.currentCableLength = targetDistance;
      
      // Update main cable
      this.updateMainCableMesh(launchVisuals.mainPath);
      this.cableMeshMain!.visible = true;
      this.cableGlowMain!.visible = true;
      
      // Update portal cable if energy has passed through
      if (launchVisuals.portalPath.length >= 2) {
        this.updatePortalCableMesh(launchVisuals.portalPath);
        this.cableMeshPortal!.visible = true;
        this.cableGlowPortal!.visible = true;
      } else {
        this.cableMeshPortal!.visible = false;
        this.cableGlowPortal!.visible = false;
      }
      
      // Update energy particles along cable during launch
      this.updateEnergyParticles(launchVisuals.mainPath, launchVisuals.portalPath, dt);
      this.energyParticles!.visible = this.particlesEnabled;
      return;
    }
    
    // ATTACHED STATE: Full visual with portal bending
    // ================================================
    
    // Calculate VISUAL portal crossing point (different from physics!)
    // For visuals, we bend at the actual portal edge, not the safe radius
    let mainPath: THREE.Vector3[] = [];
    let portalPath: THREE.Vector3[] = [];
    
    if (goesThruPortal && firstSegment.portal && firstSegment.portal.destination) {
      const entryPortal = firstSegment.portal;
      const exitPortal = entryPortal.destination!;
      
      // For visual, calculate where line naturally intersects portal
      const targetPoint = this.target.hitPoint;
      const virtualTarget = exitPortal.transformPosition(targetPoint);
      
      const portalPos = entryPortal.mesh.position;
      const portalNormal = entryPortal.getNormal();
      const portalRadius = entryPortal.radius;
      
      const toVirtualTarget = virtualTarget.clone().sub(smoothedHandPos).normalize();
      const denom = toVirtualTarget.dot(portalNormal);
      
      if (Math.abs(denom) > 0.0001) {
        const t = portalPos.clone().sub(smoothedHandPos).dot(portalNormal) / denom;
        
        if (t > 0) {
          // Where the straight line would cross the portal plane
          const naturalCrossing = smoothedHandPos.clone().add(toVirtualTarget.clone().multiplyScalar(t));
          
          // Calculate offset from portal center
          const toNatural = naturalCrossing.clone().sub(portalPos);
          const lateralOffset = toNatural.clone().sub(portalNormal.clone().multiplyScalar(toNatural.dot(portalNormal)));
          const lateralDist = lateralOffset.length();
          
          // Clamp visual crossing to portal edge (not safe radius!)
          let visualCrossing: THREE.Vector3;
          let needsBend = false;
          
          if (lateralDist > portalRadius * 0.95) {
            // Outside portal - clamp to edge and create bend
            visualCrossing = portalPos.clone().add(
              lateralOffset.clone().normalize().multiplyScalar(portalRadius * 0.95)
            );
            needsBend = true;
          } else {
            // Inside portal - use natural crossing
            visualCrossing = naturalCrossing;
            needsBend = false;
          }
          
          // Build main cable path (hand -> portal crossing, with smooth bend if needed)
          mainPath = this.buildCablePath(smoothedHandPos, visualCrossing, needsBend ? entryPortal : undefined, true);
          this.updateMainCableMesh(mainPath);
          
          // Build portal cable path (exit -> hit point)
          const visualExitPoint = entryPortal.transformPosition(visualCrossing);
          portalPath = this.buildCablePath(visualExitPoint, this.target.hitPoint, undefined, false);
          this.updatePortalCableMesh(portalPath);
          
          this.cableMeshPortal!.visible = true;
          this.cableGlowPortal!.visible = true;
        }
      }
    } else {
      // No portal - simple straight cable
      mainPath = [smoothedHandPos.clone(), this.target.hitPoint.clone()];
      this.updateCableGeometry(smoothedHandPos, this.target.hitPoint, false);
      this.cableMeshPortal!.visible = false;
      this.cableGlowPortal!.visible = false;
    }
    
    // Update cable length for shaders
    this.currentCableLength = this.target.totalDistance;
    
    // Update energy particles along the cable
    this.updateEnergyParticles(mainPath, portalPath, dt);
    this.energyParticles!.visible = this.particlesEnabled;
    
    this.cableMeshMain!.visible = true;
    this.cableGlowMain!.visible = true;
  }
  
  /**
   * Update cable sparks - they emanate outward from the cable like portal sparks
   */
  private updateEnergyParticles(mainPath: THREE.Vector3[], portalPath: THREE.Vector3[], dt: number): void {
    if (!this.energyParticles || !this.energyPositions) return;
    // Skip simulation entirely when particles are disabled (saves CPU)
    if (!this.particlesEnabled) return;
    
    const positions = this.energyPositions;
    const sizes = this.energyParticles.geometry.attributes.size.array as Float32Array;
    
    // Spark parameters
    const SPARK_LIFETIME_MIN = 0.3;
    const SPARK_LIFETIME_MAX = 0.8;
    const SPARK_SPEED_MIN = 0.8;
    const SPARK_SPEED_MAX = 2.0;
    const SPARK_SIZE_START = 0.15;
    const SPAWN_RATE = 120; // Sparks per second
    
    // Calculate total cable length (only spawn if cable exists)
    let mainLength = 0;
    for (let i = 1; i < mainPath.length; i++) {
      mainLength += mainPath[i].distanceTo(mainPath[i - 1]);
    }
    let portalLength = 0;
    for (let i = 1; i < portalPath.length; i++) {
      portalLength += portalPath[i].distanceTo(portalPath[i - 1]);
    }
    const totalLength = mainLength + portalLength;
    const hasCable = totalLength >= 0.1;
    
    // Only spawn new sparks if there's a valid cable
    if (hasCable) {
      const sparksToSpawn = Math.floor(SPAWN_RATE * dt + Math.random());
      let spawnCount = 0;
      
      for (let i = 0; i < CABLE_SPARK_COUNT && spawnCount < sparksToSpawn; i++) {
        if (this.cableSparkAges[i] >= this.cableSparkLifetimes[i]) {
          // Respawn this spark
          this.cableSparkAges[i] = 0;
          this.cableSparkLifetimes[i] = SPARK_LIFETIME_MIN + Math.random() * (SPARK_LIFETIME_MAX - SPARK_LIFETIME_MIN);
          
          // Calculate spawn position in world space (random point along cable)
          const progress = Math.random();
          const distanceAlongCable = progress * totalLength;
          
          let spawnPos: THREE.Vector3;
          if (distanceAlongCable <= mainLength && mainPath.length >= 2) {
            spawnPos = this.getPointAlongPath(mainPath, distanceAlongCable);
          } else if (portalPath.length >= 2) {
            const portalDistance = distanceAlongCable - mainLength;
            spawnPos = this.getPointAlongPath(portalPath, portalDistance);
          } else if (mainPath.length >= 2) {
            spawnPos = this.getPointAlongPath(mainPath, mainLength);
          } else {
            continue;
          }
          
          // Store the world spawn position
          this.cableSparkSpawnPos[i].copy(spawnPos);
          
          // Random outward velocity perpendicular to cable
          const speed = SPARK_SPEED_MIN + Math.random() * (SPARK_SPEED_MAX - SPARK_SPEED_MIN);
          const angle = Math.random() * Math.PI * 2;
          
          // Cable velocity compensation: hand end moves with player, target end is fixed
          // Interpolate velocity based on position along cable (progress 0=hand, 1=target)
          // Use partial compensation (0.3) to avoid over-correction
          const cableVelocityFactor = (1.0 - progress) * 0.7;
          
          this.cableSparkVelocities[i].set(
            Math.cos(angle) * speed + this.playerVelocity.x * cableVelocityFactor,
            Math.sin(angle) * speed * 0.5 + speed * 0.3 + this.playerVelocity.y * cableVelocityFactor,
            Math.sin(angle * 1.3) * speed * 0.5 + this.playerVelocity.z * cableVelocityFactor
          );
          
          spawnCount++;
        }
      }
    }
    
    // Always update existing sparks (even without cable)
    let anyAlive = false;
    for (let i = 0; i < CABLE_SPARK_COUNT; i++) {
      if (this.cableSparkAges[i] < this.cableSparkLifetimes[i]) {
        anyAlive = true;
        this.cableSparkAges[i] += dt;
        const lifeRatio = this.cableSparkAges[i] / this.cableSparkLifetimes[i];
        
        // Use stored world spawn position (doesn't follow cable movement)
        const spawnPos = this.cableSparkSpawnPos[i];
        const vel = this.cableSparkVelocities[i];
        const age = this.cableSparkAges[i];
        
        // Position = spawn position + velocity * time + gravity
        positions[i * 3] = spawnPos.x + vel.x * age;
        positions[i * 3 + 1] = spawnPos.y + vel.y * age - 0.5 * age * age; // Slight gravity
        positions[i * 3 + 2] = spawnPos.z + vel.z * age;
        
        // Size fades out quadratically
        const fadeOut = 1 - lifeRatio;
        sizes[i] = SPARK_SIZE_START * fadeOut * fadeOut;
      } else {
        // Dead spark
        sizes[i] = 0;
      }
    }
    
    this.energyParticles.geometry.attributes.position.needsUpdate = true;
    this.energyParticles.geometry.attributes.size.needsUpdate = true;
    
    // Show particles if any are alive AND particles are enabled, hide otherwise
    this.energyParticles.visible = anyAlive && this.particlesEnabled;
  }
  
  /**
   * Get a point at a specific distance along a path
   */
  private getPointAlongPath(path: THREE.Vector3[], distance: number): THREE.Vector3 {
    if (path.length < 2) return path[0]?.clone() || new THREE.Vector3();
    
    let traveled = 0;
    for (let i = 1; i < path.length; i++) {
      const segmentLength = path[i].distanceTo(path[i - 1]);
      if (traveled + segmentLength >= distance) {
        const t = (distance - traveled) / segmentLength;
        return path[i - 1].clone().lerp(path[i], t);
      }
      traveled += segmentLength;
    }
    
    return path[path.length - 1].clone();
  }
  
  /**
   * Update main cable mesh with a path
   */
  private updateMainCableMesh(path: THREE.Vector3[]): void {
    if (!this.cableMeshMain || !this.cableGlowMain) return;
    this.updateCableInstances(this.cableMeshMain, path, CABLE_RADIUS);
    this.updateCableInstances(this.cableGlowMain, path, CABLE_RADIUS * 1.5);
  }
  
  /**
   * Update portal cable mesh with a path
   */
  private updatePortalCableMesh(path: THREE.Vector3[]): void {
    if (!this.cableMeshPortal || !this.cableGlowPortal) return;
    this.updateCableInstances(this.cableMeshPortal, path, CABLE_RADIUS);
    this.updateCableInstances(this.cableGlowPortal, path, CABLE_RADIUS * 1.5);
  }

  /**
   * Update instanced cable transforms from a polyline path.
   * Each segment is rendered as one scaled+rotated unit cylinder instance.
   */
  private updateCableInstances(mesh: THREE.InstancedMesh, path: THREE.Vector3[], radius: number): void {
    if (path.length < 2) {
      mesh.count = 0;
      return;
    }

    let segmentCount = 0;
    for (let i = 1; i < path.length; i++) {
      this.scratchCableDir.subVectors(path[i], path[i - 1]);
      const segmentLength = this.scratchCableDir.length();
      if (segmentLength <= 0.0001) continue;
      if (segmentCount >= MAX_CABLE_SEGMENTS) break;

      this.scratchCableDir.multiplyScalar(1 / segmentLength);
      this.scratchCableMid.addVectors(path[i], path[i - 1]).multiplyScalar(0.5);
      this.scratchCableQuat.setFromUnitVectors(this.cableUpAxis, this.scratchCableDir);
      this.scratchCableScale.set(radius, segmentLength, radius);
      this.scratchCableMatrix.compose(
        this.scratchCableMid,
        this.scratchCableQuat,
        this.scratchCableScale
      );

      mesh.setMatrixAt(segmentCount, this.scratchCableMatrix);
      segmentCount++;
    }

    mesh.count = segmentCount;
    mesh.instanceMatrix.needsUpdate = true;
  }
  
  /**
   * Simple cable geometry update (no portal bending)
   */
  private updateCableGeometry(start: THREE.Vector3, end: THREE.Vector3, _goesThruPortal: boolean): void {
    const path = [start.clone(), end.clone()];
    this.updateMainCableMesh(path);
  }
  
  /**
   * Calculate visual paths for launch animation, properly handling portal traversal
   * IMPORTANT: Always returns valid paths with minimum length to prevent geometry issues
   */
  private calculateLaunchVisuals(
    handPos: THREE.Vector3,
    targetDistance: number,
    goesThruPortal: boolean
  ): { mainPath: THREE.Vector3[]; portalPath: THREE.Vector3[] } {
    // Minimum cable length to prevent zero-length geometry issues
    const MIN_CABLE_LENGTH = 0.05;
    
    if (!this.target || this.target.segments.length === 0) {
      return { mainPath: [handPos.clone()], portalPath: [] };
    }
    
    const firstSegment = this.target.segments[0];
    
    if (!goesThruPortal || !firstSegment.portal) {
      // Simple case: no portal, just lerp along the first segment
      const segmentEnd = this.target.hitPoint;
      const segmentLength = handPos.distanceTo(segmentEnd);
      const t = Math.min(1, targetDistance / Math.max(segmentLength, 0.001));
      let endPos = handPos.clone().lerp(segmentEnd, t);
      
      // Ensure minimum cable length
      if (handPos.distanceTo(endPos) < MIN_CABLE_LENGTH && segmentLength > MIN_CABLE_LENGTH) {
        const dir = segmentEnd.clone().sub(handPos).normalize();
        endPos = handPos.clone().add(dir.multiplyScalar(MIN_CABLE_LENGTH));
      }
      
      return {
        mainPath: [handPos.clone(), endPos.clone()],
        portalPath: []
      };
    }
    
    // Portal case: need to animate through the portal
    const entryPortal = firstSegment.portal;
    const exitPortal = entryPortal.destination!;
    
    // Calculate VISUAL portal crossing point (NOT the physics safe-radius point!)
    // This uses 95% of portal radius to stay within the visual portal edge
    const virtualTarget = exitPortal.transformPosition(this.target.hitPoint);
    const portalPos = entryPortal.mesh.position;
    const portalNormal = entryPortal.getNormal();
    const portalRadius = entryPortal.radius;
    
    const toVirtualTarget = virtualTarget.clone().sub(handPos).normalize();
    const denom = toVirtualTarget.dot(portalNormal);
    
    let visualCrossing = portalPos.clone(); // fallback
    if (Math.abs(denom) > 0.0001) {
      const t = portalPos.clone().sub(handPos).dot(portalNormal) / denom;
      if (t > 0) {
        const naturalCrossing = handPos.clone().add(toVirtualTarget.clone().multiplyScalar(t));
        const toNatural = naturalCrossing.clone().sub(portalPos);
        const lateralOffset = toNatural.clone().sub(portalNormal.clone().multiplyScalar(toNatural.dot(portalNormal)));
        const lateralDist = lateralOffset.length();
        
        // Clamp to VISUAL edge (95%), NOT physics safe radius (50%)
        if (lateralDist > portalRadius * 0.95) {
          visualCrossing = portalPos.clone().add(
            lateralOffset.clone().normalize().multiplyScalar(portalRadius * 0.95)
          );
        } else {
          visualCrossing = naturalCrossing;
        }
      }
    }
    
    // Calculate segment lengths
    const firstSegmentLength = handPos.distanceTo(visualCrossing);
    const exitPoint = entryPortal.transformPosition(visualCrossing);
    const secondSegmentLength = exitPoint.distanceTo(this.target.hitPoint);
    
    // Determine where the energy front is based on targetDistance
    if (targetDistance <= firstSegmentLength) {
      // Energy is still before the portal
      const t = targetDistance / Math.max(firstSegmentLength, 0.001);
      let endPos = handPos.clone().lerp(visualCrossing, t);
      
      // Ensure minimum cable length
      if (handPos.distanceTo(endPos) < MIN_CABLE_LENGTH && firstSegmentLength > MIN_CABLE_LENGTH) {
        const dir = visualCrossing.clone().sub(handPos).normalize();
        endPos = handPos.clone().add(dir.multiplyScalar(MIN_CABLE_LENGTH));
      }
      
      return {
        mainPath: [handPos.clone(), endPos.clone()],
        portalPath: []
      };
    } else {
      // Energy has passed through the portal
      const remainingDistance = targetDistance - firstSegmentLength;
      const t = Math.min(1, remainingDistance / Math.max(secondSegmentLength, 0.001));
      const endPos = exitPoint.clone().lerp(this.target.hitPoint, t);
      
      return {
        mainPath: [handPos.clone(), visualCrossing.clone()],
        portalPath: [exitPoint.clone(), endPos.clone()]
      };
    }
  }
  
  // Easing functions for smooth animations
  private easeOutQuad(t: number): number {
    return 1 - (1 - t) * (1 - t);
  }
  
  private easeInQuad(t: number): number {
    return t * t;
  }
  
  /**
   * Prepare for portal rendering - show through-portal segments, hide main segment
   * Called before rendering a portal view
   */
  setPortalRenderMode(sourcePortal: Portal): void {
    if (!this.isGrappling || !this.target) return;
    
    // Check if the grapple goes through this portal
    const firstSegment = this.target.segments[0];
    if (firstSegment && firstSegment.portal === sourcePortal) {
      // Grapple goes through this portal - show the through-portal cable
      this.cableMeshMain!.visible = false;
      this.cableGlowMain!.visible = false;
      this.cableMeshPortal!.visible = true;
      this.cableGlowPortal!.visible = true;
      this.energyParticles!.visible = this.particlesEnabled;
    } else {
      // Grapple doesn't go through this portal - hide everything for this render
      this.cableMeshMain!.visible = false;
      this.cableGlowMain!.visible = false;
      this.cableMeshPortal!.visible = false;
      this.cableGlowPortal!.visible = false;
      this.energyParticles!.visible = false;
    }
  }
  
  /**
   * Restore main scene rendering mode - show main segment, hide through-portal segments
   * Called after portal rendering is complete
   */
  setMainRenderMode(): void {
    if (!this.isGrappling || !this.target) return;
    
    // Show main cable always
    this.cableMeshMain!.visible = true;
    this.cableGlowMain!.visible = true;
    // Hide portal cable in main view
    this.cableMeshPortal!.visible = false;
    this.cableGlowPortal!.visible = false;
    // Show energy particles (if not debug-disabled)
    this.energyParticles!.visible = this.particlesEnabled;
  }
  
  /**
   * Get the portal that the grapple goes through (if any)
   * Returns null if grapple doesn't traverse any portals
   */
  getFirstPortal(): Portal | null {
    if (!this.target || this.target.segments.length === 0) return null;
    return this.target.segments[0].portal || null;
  }
  
  /**
   * Portal-aware raycast
   * Casts a ray and follows it through portals if encountered
   */
  private portalAwareRaycast(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    raycastTargets: THREE.Object3D[],
    portals: Portal[],
    maxDistance: number,
    camera: THREE.PerspectiveCamera,
    depth: number = 0
  ): GrappleTarget | null {
    if (depth > GRAPPLE_MAX_PORTALS) {
      return null;
    }
    
    const ray = this.raycaster;
    this.scratchRayDirection.copy(direction).normalize();
    ray.set(origin, this.scratchRayDirection);
    ray.near = 0.1;
    ray.far = maxDistance;
    // Set camera for LineSegments2 raycasting (required when worldUnits is false)
    ray.camera = camera;
    
    // Intersect only prefiltered grapple candidates (no recursive scene traversal).
    this.raycastIntersections.length = 0;
    ray.intersectObjects(raycastTargets, false, this.raycastIntersections);
    const intersections = this.raycastIntersections;
    
    // Find portals in path
    let closestPortal: { portal: Portal; distance: number; point: THREE.Vector3 } | null = null;
    
    for (const portal of portals) {
      if (!portal.destination) continue;
      
      // Check ray intersection with portal plane
      const portalIntersect = this.rayPortalIntersection(origin, direction, portal, maxDistance);
      if (portalIntersect) {
        if (!closestPortal || portalIntersect.distance < closestPortal.distance) {
          closestPortal = { portal, ...portalIntersect };
        }
      }
    }
    
    // Find closest non-portal intersection
    // NOTE: Three's LineSegments2 raycast path does not clamp by raycaster.far,
    // so we must enforce range here to prevent far-away edge lines from being grappable.
    let closestHit: THREE.Intersection | null = null;
    for (const hit of intersections) {
      if (!Number.isFinite(hit.distance) || hit.distance > maxDistance) continue;
      // Skip portal meshes, particles, and grapple visuals
      if (hit.object.userData.isPortal) continue;
      if (hit.object.userData.isGrappleVisual) continue;
      if (hit.object instanceof THREE.Points) continue;
      // Ignore line helpers/accents - grapple should attach to solid geometry.
      if (hit.object instanceof THREE.Line) continue;
      if ((hit.object as { isLineSegments2?: boolean }).isLineSegments2) continue;
      if (hit.object.type === 'Line2' || hit.object.type === 'LineSegments2') continue;
      
      closestHit = hit;
      break;
    }
    
    // Determine what to do based on what's closer
    const hitDistance = closestHit?.distance ?? Infinity;
    const portalDistance = closestPortal?.distance ?? Infinity;
    
    // If portal is closer (with small margin to handle edge cases), go through it
    // This prevents grappling objects that are behind the portal plane in current space
    const PORTAL_PRIORITY_MARGIN = 0.2; // Favor portal if within this distance of hit
    if (closestPortal && portalDistance < hitDistance + PORTAL_PRIORITY_MARGIN) {
      const portal = closestPortal.portal;
      const entryPoint = closestPortal.point;
      
      // Transform ray through portal
      const exitPoint = portal.transformPosition(entryPoint);
      const exitDirection = portal.transformDirection(direction);
      const remainingDistance = maxDistance - portalDistance;
      
      // Continue raycast on the other side
      const continuedResult = this.portalAwareRaycast(
        exitPoint,
        exitDirection,
        raycastTargets,
        portals,
        remainingDistance,
        camera,
        depth + 1
      );
      
      if (continuedResult) {
        // Build segment list: our segment + continued segments
        const segment: GrappleSegment = {
          start: origin.clone(),
          end: entryPoint.clone(),
          portal: portal,
        };
        
        // Update continued result's first segment start to exit point
        if (continuedResult.segments.length > 0) {
          continuedResult.segments[0].start = exitPoint.clone();
        }
        
        return {
          segments: [segment, ...continuedResult.segments],
          hitPoint: continuedResult.hitPoint,
          hitNormal: continuedResult.hitNormal,
          totalDistance: portalDistance + continuedResult.totalDistance,
        };
      }
      
      // Ray went through portal but found nothing grappable on the other side
      // Don't fall through to hit objects behind the portal - return null instead
      return null;
    }
    
    // Hit a surface (or nothing)
    if (closestHit) {
      // Check if object is tagged as non-grappable (walls, ceilings, etc.)
      // Check the hit object and its ancestors
      let obj: THREE.Object3D | null = closestHit.object;
      while (obj) {
        if (obj.userData.noGrapple) {
          return null;
        }
        obj = obj.parent;
      }
      
      const worldNormal = closestHit.face?.normal.clone() ?? new THREE.Vector3(0, 1, 0);
      
      const segment: GrappleSegment = {
        start: origin.clone(),
        end: closestHit.point.clone(),
      };
      
      return {
        segments: [segment],
        hitPoint: closestHit.point.clone(),
        hitNormal: worldNormal,
        totalDistance: closestHit.distance,
      };
    }
    
    return null;
  }
  
  /**
   * Check if ray intersects a portal's surface
   */
  private rayPortalIntersection(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    portal: Portal,
    maxDistance: number
  ): { distance: number; point: THREE.Vector3 } | null {
    const portalPos = portal.mesh.position;
    const portalNormal = portal.getNormal();
    
    // Ray-plane intersection
    const denom = direction.dot(portalNormal);
    if (Math.abs(denom) < 0.0001) {
      return null; // Ray parallel to portal
    }
    
    const t = portalPos.clone().sub(origin).dot(portalNormal) / denom;
    
    if (t < 0.1 || t > maxDistance) {
      return null; // Behind ray or too far
    }
    
    // Calculate intersection point
    const point = origin.clone().add(direction.clone().multiplyScalar(t));
    
    // Check if point is within portal radius (use actual portal radius, not hardcoded)
    const toPoint = point.clone().sub(portalPos);
    const lateralDist = toPoint.sub(portalNormal.clone().multiplyScalar(toPoint.dot(portalNormal))).length();
    
    if (lateralDist > portal.radius - 0.1) {
      return null; // Outside portal circle
    }
    
    // Only hit portal from the front
    if (denom > 0) {
      return null; // Hitting from behind
    }
    
    return { distance: t, point };
  }
  
  /**
   * Cleanup
   */
  dispose(): void {
    if (this.cableMeshMain) {
      this.scene.remove(this.cableMeshMain);
    }
    if (this.cableMeshPortal) {
      this.scene.remove(this.cableMeshPortal);
      (this.cableMeshPortal.material as THREE.Material).dispose();
    }
    if (this.cableGlowMain) {
      this.scene.remove(this.cableGlowMain);
    }
    if (this.cableGlowPortal) {
      this.scene.remove(this.cableGlowPortal);
      (this.cableGlowPortal.material as THREE.Material).dispose();
    }
    if (this.cableSegmentGeometry) {
      this.cableSegmentGeometry.dispose();
      this.cableSegmentGeometry = null;
    }
    if (this.energyParticles) {
      this.scene.remove(this.energyParticles);
      this.energyParticles.geometry.dispose();
      (this.energyParticles.material as THREE.Material).dispose();
    }
    if (this.burstParticles) {
      this.scene.remove(this.burstParticles);
      this.burstParticles.geometry.dispose();
      (this.burstParticles.material as THREE.Material).dispose();
    }
    // Dispose shared materials
    this.cableMaterial.dispose();
    this.glowMaterial.dispose();
  }

  // Debug toggle for particles
  private particlesEnabled = true;

  /**
   * Enable/disable grapple particle effects (for debug performance testing)
   */
  setParticlesEnabled(enabled: boolean): void {
    this.particlesEnabled = enabled;
    if (!enabled) {
      if (this.energyParticles) this.energyParticles.visible = false;
      if (this.burstParticles) this.burstParticles.visible = false;
    }
  }

  /**
   * Check if particles are enabled
   */
  areParticlesEnabled(): boolean {
    return this.particlesEnabled;
  }

  /**
   * Shift grapple runtime state by a world offset for floating-origin rebasing.
   */
  applyWorldOffset(offset: THREE.Vector3): void {
    if (this.target) {
      for (const segment of this.target.segments) {
        segment.start.add(offset);
        segment.end.add(offset);
      }
      this.target.hitPoint.add(offset);
    }

    this.visualHandPos.add(offset);
    this.visualTargetPos.add(offset);
    this.lastVisualHandPos.add(offset);
    this.lastCameraPos.add(offset);

    if (this.retractPortalEntry) this.retractPortalEntry.add(offset);
    if (this.retractPortalExit) this.retractPortalExit.add(offset);

    if (this.energyPositions && this.energyParticles) {
      for (let i = 0; i < this.energyPositions.length; i += 3) {
        this.energyPositions[i] += offset.x;
        this.energyPositions[i + 1] += offset.y;
        this.energyPositions[i + 2] += offset.z;
      }
      this.energyParticles.geometry.attributes.position.needsUpdate = true;
    }
    for (const spawnPos of this.cableSparkSpawnPos) {
      spawnPos.add(offset);
    }

    if (this.burstPositions && this.burstParticles) {
      for (let i = 0; i < this.burstPositions.length; i += 3) {
        this.burstPositions[i] += offset.x;
        this.burstPositions[i + 1] += offset.y;
        this.burstPositions[i + 2] += offset.z;
      }
      this.burstParticles.geometry.attributes.position.needsUpdate = true;
    }
  }
}
