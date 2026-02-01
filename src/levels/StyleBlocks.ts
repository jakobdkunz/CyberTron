import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { PerspectiveLineMaterial } from '../rendering/PerspectiveLineMaterial';

/**
 * Style demo blocks for visual exploration
 * Each function creates a visually distinct block style
 */

/**
 * Create a PerspectiveLineMaterial configured for edge/decoration lines.
 * Lines get thinner with distance (perspective correct) but have a minimum pixel width.
 * Uses polygonOffset to prevent z-fighting with nearby surfaces.
 * 
 * @param color - Line color (hex)
 * @param worldLinewidth - Line width in world units (default: 0.03)
 * @param minPixelWidth - Minimum width in pixels (default: 1.0)
 * @param opacity - Line opacity 0-1 (default: 1.0)
 */
export function createEdgeLineMaterial(
  color: number,
  worldLinewidth: number = 0.03,
  minPixelWidth: number = 1.0,
  opacity: number = 1.0
): PerspectiveLineMaterial {
  return new PerspectiveLineMaterial({
    color,
    worldLinewidth,
    minPixelWidth,
    transparent: opacity < 1.0,
    opacity,
    resolution: new THREE.Vector2(window.innerWidth, window.innerHeight),
    // Polygon offset prevents z-fighting with coplanar surfaces at distance
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
}

export interface StyleBlockResult {
  mesh: THREE.Group | THREE.Mesh;
  body?: RAPIER.RigidBody;
  update?: (dt: number, time: number) => void;
  lineMaterials?: LineMaterial[];
  /**
   * Edge lines that can be hidden during portal renders.
   * Use portal.addExcludedFromView(edgeLines) to prevent seeing
   * back-face edges through a portal's view.
   */
  edgeLines?: THREE.Object3D;
}

/**
 * Glowing Neon Block - Emissive material with bright color
 */
export function createGlowBlock(
  position: THREE.Vector3,
  size: THREE.Vector3,
  color: number = 0x00ffff
): { mesh: THREE.Mesh; update?: (dt: number, time: number) => void } {
  const geo = new THREE.BoxGeometry(size.x, size.y, size.z);
  const mat = new THREE.MeshStandardMaterial({
    color: color,
    emissive: color,
    emissiveIntensity: 0.5,
    metalness: 0.8,
    roughness: 0.2,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.copy(position);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  
  return { mesh };
}

export interface TronBlockOptions {
  edgeColor?: number;
  bevelSize?: number;
  baseColor?: number;        // Tint color for the base (default: 0x0a0a12 near-black)
  emissiveColor?: number;    // Optional emissive glow on the base
  emissiveIntensity?: number;
  worldLineWidth?: number;   // Edge line width in world units (default: 0.03) - controls perspective scaling
  minPixelWidth?: number;    // Minimum line width in pixels (default: 1.0) - prevents aliasing at distance
  world?: RAPIER.World;      // If provided, creates physics collision
  /**
   * If specified, edges on the face in this direction will be split into a separate
   * object that can be hidden during portal renders. Use this for tron blocks near
   * portal entrances to prevent seeing back-face edges through the portal.
   * Example: new THREE.Vector3(0, 0, 1) for the +Z face
   */
  portalBackFaceNormal?: THREE.Vector3;
}

/**
 * Tron-style Block - Dark base with glowing beveled edges
 * Features chamfered corners and prominent edge lighting
 * Uses PerspectiveLineMaterial for lines that scale with distance but don't break up
 * 
 * @param position - World position for the block
 * @param size - Dimensions (width, height, depth)
 * @param options - Customization options including colors, physics, etc.
 */
export function createTronBlock(
  position: THREE.Vector3,
  size: THREE.Vector3,
  options: TronBlockOptions = {}
): StyleBlockResult {
  const {
    edgeColor = 0x00ffff,
    bevelSize = 0.15,
    baseColor = 0x0a0a12,
    emissiveColor,
    emissiveIntensity = 0.3,
    worldLineWidth = 0.03,
    minPixelWidth = 1.0,
    world,
    portalBackFaceNormal,
  } = options;

  const group = new THREE.Group();
  group.position.copy(position);
  
  // Create beveled box using ExtrudeGeometry
  const bevel = bevelSize;
  const hw = size.x / 2 - bevel;
  const hd = size.z / 2 - bevel;
  
  // 2D shape for extrusion (rectangle with beveled corners)
  const shape = new THREE.Shape();
  shape.moveTo(-hw, -hd - bevel);
  shape.lineTo(hw, -hd - bevel);
  shape.lineTo(hw + bevel, -hd);
  shape.lineTo(hw + bevel, hd);
  shape.lineTo(hw, hd + bevel);
  shape.lineTo(-hw, hd + bevel);
  shape.lineTo(-hw - bevel, hd);
  shape.lineTo(-hw - bevel, -hd);
  shape.closePath();
  
  const extrudeSettings = {
    steps: 1,
    depth: size.y - bevel * 2,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 1,
  };
  
  const baseGeo = new THREE.ExtrudeGeometry(shape, extrudeSettings);
  baseGeo.rotateX(-Math.PI / 2);
  baseGeo.translate(0, -size.y / 2 + bevel, 0);
  
  // Base material - can be tinted with optional emissive glow
  const baseMat = new THREE.MeshStandardMaterial({
    color: baseColor,
    metalness: 0.1,
    roughness: 0.8,
    ...(emissiveColor !== undefined && {
      emissive: emissiveColor,
      emissiveIntensity: emissiveIntensity,
    }),
  });
  const baseMesh = new THREE.Mesh(baseGeo, baseMat);
  baseMesh.castShadow = true;
  baseMesh.receiveShadow = true;
  group.add(baseMesh);
  
  // Edge lines using PerspectiveLineMaterial for perspective-correct width with minimum threshold
  const edges = new THREE.EdgesGeometry(baseGeo, 30);
  const edgePositions = edges.attributes.position.array as Float32Array;
  
  const lineMaterials: LineMaterial[] = [];
  let portalExcludedEdges: LineSegments2 | undefined;

  // Helper to create edge material
  const createEdgeMaterial = () => new PerspectiveLineMaterial({
    color: edgeColor,
    worldLinewidth: worldLineWidth,
    minPixelWidth: minPixelWidth,
    linewidth: 2, // Fallback if shader patch doesn't apply
    transparent: true,
    opacity: 1.0,
    resolution: new THREE.Vector2(window.innerWidth, window.innerHeight),
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });

  if (portalBackFaceNormal) {
    // Split edges into front (always visible) and back (hidden during portal renders)
    const frontPositions: number[] = [];
    const backPositions: number[] = [];
    
    // Normalize the back face normal
    const normal = portalBackFaceNormal.clone().normalize();
    
    // Calculate the threshold: edges are "back" if both endpoints are beyond this
    // Use 30% of the half-size in the normal direction as the threshold
    const halfSize = new THREE.Vector3(size.x / 2, size.y / 2, size.z / 2);
    const threshold = Math.abs(normal.dot(halfSize)) * 0.3;
    
    // Process each edge segment (2 vertices = 6 floats per segment)
    for (let i = 0; i < edgePositions.length; i += 6) {
      const p1 = new THREE.Vector3(edgePositions[i], edgePositions[i + 1], edgePositions[i + 2]);
      const p2 = new THREE.Vector3(edgePositions[i + 3], edgePositions[i + 4], edgePositions[i + 5]);
      
      // Project both endpoints onto the normal direction
      const proj1 = p1.dot(normal);
      const proj2 = p2.dot(normal);
      
      // Edge is on the back face if BOTH endpoints are beyond the threshold
      const isBackEdge = proj1 > threshold && proj2 > threshold;
      
      if (isBackEdge) {
        backPositions.push(
          edgePositions[i], edgePositions[i + 1], edgePositions[i + 2],
          edgePositions[i + 3], edgePositions[i + 4], edgePositions[i + 5]
        );
      } else {
        frontPositions.push(
          edgePositions[i], edgePositions[i + 1], edgePositions[i + 2],
          edgePositions[i + 3], edgePositions[i + 4], edgePositions[i + 5]
        );
      }
    }
    
    // Create front edges (always visible)
    if (frontPositions.length > 0) {
      const frontGeo = new LineSegmentsGeometry();
      frontGeo.setPositions(frontPositions);
      const frontMat = createEdgeMaterial();
      const frontLines = new LineSegments2(frontGeo, frontMat);
      frontLines.computeLineDistances();
      group.add(frontLines);
      lineMaterials.push(frontMat);
    }
    
    // Create back edges (hidden during portal renders)
    if (backPositions.length > 0) {
      const backGeo = new LineSegmentsGeometry();
      backGeo.setPositions(backPositions);
      const backMat = createEdgeMaterial();
      const backLines = new LineSegments2(backGeo, backMat);
      backLines.computeLineDistances();
      group.add(backLines);
      lineMaterials.push(backMat);
      portalExcludedEdges = backLines;
    }
  } else {
    // No portal back face specified - create single edge lines object as before
    const lineGeo = new LineSegmentsGeometry();
    lineGeo.setPositions(edgePositions);
    const edgeMat = createEdgeMaterial();
    const edgeLines = new LineSegments2(lineGeo, edgeMat);
    edgeLines.computeLineDistances();
    group.add(edgeLines);
    lineMaterials.push(edgeMat);
  }

  // Create physics collision if world is provided
  let body: RAPIER.RigidBody | undefined;
  if (world) {
    const bodyDesc = RAPIER.RigidBodyDesc.fixed()
      .setTranslation(position.x, position.y, position.z);
    body = world.createRigidBody(bodyDesc);
    // Use full box collider - slightly larger than visual at beveled corners
    // but this prevents camera clipping through the flat faces
    const colliderDesc = RAPIER.ColliderDesc.cuboid(size.x / 2, size.y / 2, size.z / 2);
    world.createCollider(colliderDesc, body);
  }
  
  return { 
    mesh: group,
    body,
    lineMaterials,
    edgeLines: portalExcludedEdges, // Only back-face edges for portal exclusion
  };
}

// Legacy signature support - converts old (edgeColor, bevelSize) calls to new options format
export function createTronBlockLegacy(
  position: THREE.Vector3,
  size: THREE.Vector3,
  edgeColor: number = 0x00ffff,
  bevelSize: number = 0.15
): StyleBlockResult {
  return createTronBlock(position, size, { edgeColor, bevelSize });
}

/**
 * Holographic Block - Semi-transparent with shimmer effect
 */
export function createHoloBlock(
  position: THREE.Vector3,
  size: THREE.Vector3,
  color: number = 0x8888ff
): { mesh: THREE.Mesh; update?: (dt: number, time: number) => void } {
  const geo = new THREE.BoxGeometry(size.x, size.y, size.z);
  
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      time: { value: 0 },
      color: { value: new THREE.Color(color) },
    },
    vertexShader: `
      varying vec3 vPosition;
      varying vec3 vNormal;
      void main() {
        vPosition = position;
        vNormal = normal;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float time;
      uniform vec3 color;
      varying vec3 vPosition;
      varying vec3 vNormal;
      void main() {
        float scanline = sin(vPosition.y * 20.0 + time * 3.0) * 0.1 + 0.9;
        float edge = pow(1.0 - abs(dot(vNormal, vec3(0.0, 0.0, 1.0))), 2.0);
        float alpha = 0.4 + edge * 0.4 + scanline * 0.1;
        vec3 finalColor = color * (0.8 + scanline * 0.2);
        gl_FragColor = vec4(finalColor, alpha);
      }
    `,
    transparent: true,
    side: THREE.DoubleSide,
  });
  
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.copy(position);
  
  return {
    mesh,
    update: (_dt: number, time: number) => {
      mat.uniforms.time.value = time;
    }
  };
}

/**
 * Pulsing Block - Emissive intensity pulses over time
 */
export function createPulseBlock(
  position: THREE.Vector3,
  size: THREE.Vector3,
  color: number = 0xff00ff
): { mesh: THREE.Mesh; update?: (dt: number, time: number) => void } {
  const geo = new THREE.BoxGeometry(size.x, size.y, size.z);
  const mat = new THREE.MeshStandardMaterial({
    color: 0x222222,
    emissive: color,
    emissiveIntensity: 0.5,
    metalness: 0.7,
    roughness: 0.3,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.copy(position);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  
  return {
    mesh,
    update: (_dt: number, time: number) => {
      mat.emissiveIntensity = 0.3 + Math.sin(time * 2) * 0.4;
    }
  };
}

/**
 * Gradient Block - Vertical color gradient with metallic finish
 */
export function createGradientBlock(
  position: THREE.Vector3,
  size: THREE.Vector3,
  colorTop: number = 0xff8800,
  colorBottom: number = 0xff0044
): { mesh: THREE.Mesh; update?: (dt: number, time: number) => void } {
  const geo = new THREE.BoxGeometry(size.x, size.y, size.z);
  
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      colorTop: { value: new THREE.Color(colorTop) },
      colorBottom: { value: new THREE.Color(colorBottom) },
      height: { value: size.y },
    },
    vertexShader: `
      varying vec3 vPosition;
      varying vec3 vWorldNormal;
      void main() {
        vPosition = position;
        vWorldNormal = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 colorTop;
      uniform vec3 colorBottom;
      uniform float height;
      varying vec3 vPosition;
      varying vec3 vWorldNormal;
      void main() {
        float t = (vPosition.y + height * 0.5) / height;
        vec3 baseColor = mix(colorBottom, colorTop, t);
        
        // Add some metallic shading
        float lighting = 0.5 + 0.5 * dot(vWorldNormal, normalize(vec3(1.0, 1.0, 1.0)));
        vec3 finalColor = baseColor * lighting;
        
        gl_FragColor = vec4(finalColor, 1.0);
      }
    `,
  });
  
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.copy(position);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  
  return { mesh };
}

/**
 * Outline Block - Solid color with thick black outline
 */
export function createOutlineBlock(
  position: THREE.Vector3,
  size: THREE.Vector3,
  color: number = 0x44ff44
): { mesh: THREE.Group; update?: (dt: number, time: number) => void } {
  const group = new THREE.Group();
  group.position.copy(position);
  
  // Main block
  const mainGeo = new THREE.BoxGeometry(size.x, size.y, size.z);
  const mainMat = new THREE.MeshStandardMaterial({
    color: color,
    metalness: 0.3,
    roughness: 0.7,
  });
  const mainMesh = new THREE.Mesh(mainGeo, mainMat);
  mainMesh.castShadow = true;
  mainMesh.receiveShadow = true;
  group.add(mainMesh);
  
  // Black outline (inverted normals, slightly larger)
  const outlineGeo = new THREE.BoxGeometry(size.x * 1.05, size.y * 1.05, size.z * 1.05);
  const outlineMat = new THREE.MeshBasicMaterial({
    color: 0x000000,
    side: THREE.BackSide,
  });
  const outlineMesh = new THREE.Mesh(outlineGeo, outlineMat);
  group.add(outlineMesh);
  
  return { mesh: group };
}

/**
 * Glass Block - Transparent with refraction-like effect
 */
export function createGlassBlock(
  position: THREE.Vector3,
  size: THREE.Vector3,
  tint: number = 0x88ccff
): { mesh: THREE.Mesh; update?: (dt: number, time: number) => void } {
  const geo = new THREE.BoxGeometry(size.x, size.y, size.z);
  const mat = new THREE.MeshPhysicalMaterial({
    color: tint,
    metalness: 0,
    roughness: 0,
    transmission: 0.9,
    thickness: 0.5,
    transparent: true,
    opacity: 0.3,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.copy(position);
  
  return { mesh };
}

/**
 * Energy Block - Animated energy field effect
 */
export function createEnergyBlock(
  position: THREE.Vector3,
  size: THREE.Vector3,
  color: number = 0x00ff88
): { mesh: THREE.Mesh; update?: (dt: number, time: number) => void } {
  const geo = new THREE.BoxGeometry(size.x, size.y, size.z);
  
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      time: { value: 0 },
      color: { value: new THREE.Color(color) },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vPosition;
      void main() {
        vUv = uv;
        vPosition = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float time;
      uniform vec3 color;
      varying vec2 vUv;
      varying vec3 vPosition;
      void main() {
        // Flowing energy pattern
        float pattern = sin(vPosition.x * 5.0 + time * 2.0) * 
                       sin(vPosition.y * 5.0 + time * 1.5) * 
                       sin(vPosition.z * 5.0 + time * 1.8);
        pattern = pattern * 0.5 + 0.5;
        
        // Edge glow
        float edge = 1.0 - smoothstep(0.3, 0.5, min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y)));
        
        vec3 finalColor = color * (0.5 + pattern * 0.5 + edge * 0.3);
        float alpha = 0.7 + pattern * 0.2 + edge * 0.1;
        
        gl_FragColor = vec4(finalColor, alpha);
      }
    `,
    transparent: true,
    side: THREE.DoubleSide,
  });
  
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.copy(position);
  
  return {
    mesh,
    update: (_dt: number, time: number) => {
      mat.uniforms.time.value = time;
    }
  };
}
