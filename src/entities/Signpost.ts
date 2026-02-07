import * as THREE from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';

/**
 * Signpost - Tron-styled sign with message that appears when player approaches
 */
export class Signpost {
  readonly message: string;
  readonly position: THREE.Vector3;
  readonly triggerRadius: number;
  readonly triggerHeight: number;
  readonly accentColor: number;
  
  mesh: THREE.Group;
  lineMaterials: LineMaterial[] = [];
  
  private static readonly DEFAULT_TRIGGER_RADIUS = 5;
  private static readonly DEFAULT_TRIGGER_HEIGHT = 6; // Max Y distance from sign base
  
  constructor(
    position: THREE.Vector3,
    message: string,
    options: {
      accentColor?: number;
      triggerRadius?: number;
      triggerHeight?: number;
    } = {}
  ) {
    this.position = position.clone();
    this.message = message;
    this.triggerRadius = options.triggerRadius ?? Signpost.DEFAULT_TRIGGER_RADIUS;
    this.triggerHeight = options.triggerHeight ?? Signpost.DEFAULT_TRIGGER_HEIGHT;
    this.accentColor = options.accentColor ?? 0x00ffcc;
    
    this.mesh = this.createMesh(this.accentColor);
    this.mesh.position.copy(position);
  }
  
  private createMesh(accentColor: number): THREE.Group {
    const group = new THREE.Group();
    
    // Sign dimensions
    const signWidth = 2.0;
    const signHeight = 1.2;
    const signDepth = 0.15;
    const postHeight = 2.5;
    const postWidth = 0.12;
    
    // Dark base material
    const baseMat = new THREE.MeshBasicMaterial({ color: 0x0a0a12 });
    
    // Post
    const postGeo = new THREE.BoxGeometry(postWidth, postHeight, postWidth);
    const post = new THREE.Mesh(postGeo, baseMat);
    post.position.y = postHeight / 2;
    group.add(post);
    
    // Sign board
    const signGeo = new THREE.BoxGeometry(signWidth, signHeight, signDepth);
    const sign = new THREE.Mesh(signGeo, baseMat);
    sign.position.y = postHeight + signHeight / 2 + 0.1;
    group.add(sign);
    
    // Accent edge lines on sign
    const signY = postHeight + signHeight / 2 + 0.1;
    const hw = signWidth / 2 + 0.01;
    const hh = signHeight / 2 + 0.01;
    const hd = signDepth / 2 + 0.01;
    
    // Front face edges
    const edgePositions: number[] = [
      // Front rectangle
      -hw, signY - hh, hd,  hw, signY - hh, hd,
      hw, signY - hh, hd,   hw, signY + hh, hd,
      hw, signY + hh, hd,  -hw, signY + hh, hd,
      -hw, signY + hh, hd, -hw, signY - hh, hd,
      // Back rectangle
      -hw, signY - hh, -hd,  hw, signY - hh, -hd,
      hw, signY - hh, -hd,   hw, signY + hh, -hd,
      hw, signY + hh, -hd,  -hw, signY + hh, -hd,
      -hw, signY + hh, -hd, -hw, signY - hh, -hd,
      // Connecting edges (corners)
      -hw, signY - hh, -hd, -hw, signY - hh, hd,
      hw, signY - hh, -hd,   hw, signY - hh, hd,
      hw, signY + hh, -hd,   hw, signY + hh, hd,
      -hw, signY + hh, -hd, -hw, signY + hh, hd,
    ];
    
    const edgeGeo = new LineSegmentsGeometry();
    edgeGeo.setPositions(edgePositions);
    
    const edgeMat = new LineMaterial({
      color: accentColor,
      linewidth: 2.5,
      transparent: true,
      opacity: 0.9,
      resolution: new THREE.Vector2(window.innerWidth, window.innerHeight),
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    this.lineMaterials.push(edgeMat);
    
    const edges = new LineSegments2(edgeGeo, edgeMat);
    edges.computeLineDistances();
    group.add(edges);
    
    // Post accent lines (vertical edges)
    const postTop = postHeight;
    const pw = postWidth / 2 + 0.01;
    
    const postEdgePositions: number[] = [
      -pw, 0, -pw, -pw, postTop, -pw,
      pw, 0, -pw,   pw, postTop, -pw,
      pw, 0, pw,    pw, postTop, pw,
      -pw, 0, pw,  -pw, postTop, pw,
    ];
    
    const postEdgeGeo = new LineSegmentsGeometry();
    postEdgeGeo.setPositions(postEdgePositions);
    
    const postEdgeMat = new LineMaterial({
      color: accentColor,
      linewidth: 2,
      transparent: true,
      opacity: 0.7,
      resolution: new THREE.Vector2(window.innerWidth, window.innerHeight),
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    this.lineMaterials.push(postEdgeMat);
    
    const postEdges = new LineSegments2(postEdgeGeo, postEdgeMat);
    postEdges.computeLineDistances();
    group.add(postEdges);
    
    // "Scribbles" on sign face - abstract lines suggesting writing
    const scribbleY = signY;
    const scribbleZ = hd + 0.01;
    const scribblePositions: number[] = [];
    
    // Generate wavy horizontal lines to suggest text
    const lineCount = 4;
    const lineSpacing = signHeight / (lineCount + 1);
    
    for (let i = 0; i < lineCount; i++) {
      const y = scribbleY + signHeight / 2 - lineSpacing * (i + 1);
      const lineWidth = signWidth * (0.6 + Math.random() * 0.25);
      const startX = -lineWidth / 2 + (Math.random() - 0.5) * 0.2;
      
      // Create slightly wavy line with segments
      const segments = 6;
      for (let j = 0; j < segments; j++) {
        const x1 = startX + (lineWidth / segments) * j;
        const x2 = startX + (lineWidth / segments) * (j + 1);
        const y1 = y + (Math.random() - 0.5) * 0.08;
        const y2 = y + (Math.random() - 0.5) * 0.08;
        
        scribblePositions.push(x1, y1, scribbleZ, x2, y2, scribbleZ);
      }
    }
    
    const scribbleGeo = new LineSegmentsGeometry();
    scribbleGeo.setPositions(scribblePositions);
    
    const scribbleMat = new LineMaterial({
      color: accentColor,
      linewidth: 1.5,
      transparent: true,
      opacity: 0.5,
      resolution: new THREE.Vector2(window.innerWidth, window.innerHeight),
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    this.lineMaterials.push(scribbleMat);
    
    const scribbles = new LineSegments2(scribbleGeo, scribbleMat);
    scribbles.computeLineDistances();
    group.add(scribbles);
    
    return group;
  }
  
  /**
   * Check if player is within trigger volume (cylinder shape) and facing the signpost
   */
  isPlayerNear(playerPos: THREE.Vector3, lookDirection?: THREE.Vector3): boolean {
    // Check horizontal distance (X/Z)
    const dx = playerPos.x - this.position.x;
    const dz = playerPos.z - this.position.z;
    const distSq = dx * dx + dz * dz;
    if (distSq > this.triggerRadius * this.triggerRadius) {
      return false;
    }
    
    // Check vertical distance (Y) - player must be within triggerHeight of sign base
    const dy = playerPos.y - this.position.y;
    if (dy < -1 || dy > this.triggerHeight) {
      return false;
    }
    
    // Check if player is facing the signpost (if look direction provided)
    if (lookDirection) {
      // Direction from player to signpost (horizontal only)
      const dist = Math.sqrt(distSq);
      if (dist > 0.01) {
        const toSignpostX = -dx / dist;
        const toSignpostZ = -dz / dist;
        
        // Dot product with look direction (horizontal components only)
        const lookHorizLen = Math.sqrt(lookDirection.x * lookDirection.x + lookDirection.z * lookDirection.z);
        if (lookHorizLen > 0.01) {
          const lookNormX = lookDirection.x / lookHorizLen;
          const lookNormZ = lookDirection.z / lookHorizLen;
          
          const dot = toSignpostX * lookNormX + toSignpostZ * lookNormZ;
          // Must be facing within ~70 degrees of the signpost
          if (dot < 0.35) {
            return false;
          }
        }
      }
    }
    
    return true;
  }
  
  /**
   * Update line material resolution on window resize
   */
  onResize(width: number, height: number): void {
    for (const mat of this.lineMaterials) {
      mat.resolution.set(width, height);
    }
  }
  
  /**
   * Set minPixelWidthScale for all PerspectiveLineMaterials
   * Used during portal rendering to scale line thickness appropriately
   */
  setMinPixelWidthScale(scale: number): void {
    for (const mat of this.lineMaterials) {
      // Check if this is a PerspectiveLineMaterial with the scale uniform
      if ('minPixelWidthScale' in mat) {
        (mat as { minPixelWidthScale: number }).minPixelWidthScale = scale;
      }
    }
  }
  
  /**
   * Dispose of resources
   */
  dispose(): void {
    this.mesh.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach(m => m.dispose());
        } else {
          obj.material.dispose();
        }
      }
    });
    
    for (const mat of this.lineMaterials) {
      mat.dispose();
    }
  }
}
