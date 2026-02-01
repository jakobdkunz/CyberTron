import * as THREE from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';

/**
 * PerspectiveLineMaterial - LineMaterial with perspective attenuation and minimum width
 * 
 * Lines get thinner with distance (like normal geometry), but are clamped to a
 * minimum screen-space width to prevent aliasing/breakup at far distances.
 * 
 * Key properties:
 * - worldLinewidth: Line width in world units (gets thinner with distance)
 * - minPixelWidth: Minimum screen-space width in pixels (prevents breakup)
 */
export class PerspectiveLineMaterial extends LineMaterial {
  private _worldLinewidth: number;
  private _minPixelWidth: number;

  constructor(parameters?: ConstructorParameters<typeof LineMaterial>[0] & {
    worldLinewidth?: number;
    minPixelWidth?: number;
  }) {
    // Extract custom parameters before passing to parent
    const worldLinewidth = parameters?.worldLinewidth ?? 0.02;
    const minPixelWidth = parameters?.minPixelWidth ?? 1.0;
    
    // Remove custom params before passing to LineMaterial
    const baseParams = { ...parameters };
    delete (baseParams as Record<string, unknown>).worldLinewidth;
    delete (baseParams as Record<string, unknown>).minPixelWidth;
    
    super(baseParams);
    
    this._worldLinewidth = worldLinewidth;
    this._minPixelWidth = minPixelWidth;
    
    // Add custom uniforms
    this.uniforms.worldLinewidth = { value: worldLinewidth };
    this.uniforms.minPixelWidth = { value: minPixelWidth };
    
    // Custom cache key ensures our shader modifications are included in cache lookup
    this.customProgramCacheKey = () => 'PerspectiveLineMaterial';
    
    // Patch the shader to use hybrid perspective/minimum-width logic
    this.onBeforeCompile = (shader) => {
      // Add our custom uniforms to the shader
      shader.uniforms.worldLinewidth = this.uniforms.worldLinewidth;
      shader.uniforms.minPixelWidth = this.uniforms.minPixelWidth;
      
      // Add uniform declarations to vertex shader
      shader.vertexShader = shader.vertexShader.replace(
        'uniform float linewidth;',
        `uniform float linewidth;
uniform float worldLinewidth;
uniform float minPixelWidth;`
      );
      
      // Replace the offset calculation in the non-WORLD_UNITS branch
      // Original: offset *= linewidth; offset /= resolution.y;
      // New: calculate perspective width, clamp to minimum, apply
      const originalPattern = `// adjust for linewidth
				offset *= linewidth;

				// adjust for clip-space to screen-space conversion // maybe resolution should be based on viewport ...
				offset /= resolution.y;`;
      
      const patternFound = shader.vertexShader.includes(originalPattern);
      if (!patternFound) {
        console.warn('PerspectiveLineMaterial: Shader pattern not found! Falling back to default linewidth.');
        // Fall back to using the fixed linewidth
        return;
      }
      console.log('PerspectiveLineMaterial: Shader patched successfully, worldLinewidth=', this._worldLinewidth);
      
      shader.vertexShader = shader.vertexShader.replace(
        originalPattern,
        `// === PERSPECTIVE LINE WITH MINIMUM WIDTH ===
				// Use average Z of both endpoints for consistent thickness
				float cameraZ = abs(start.z + end.z) * 0.5;
				
				// Calculate perspective width
				float perspectivePixelWidth = worldLinewidth * resolution.y * projectionMatrix[1][1] / (2.0 * max(cameraZ, 0.1));
				
				// Use higher minimum (1.5px) to reduce aliasing on axis-aligned lines
				// 1px lines have severe stair-stepping artifacts, especially on horizontal/vertical lines
				float finalPixelWidth = max(perspectivePixelWidth, minPixelWidth * 1.5);
				
				// Apply the calculated width
				offset *= finalPixelWidth;
				offset /= resolution.y;`
      );
    };
    
    // Force shader recompilation
    this.needsUpdate = true;
  }

  get worldLinewidth(): number {
    return this._worldLinewidth;
  }

  set worldLinewidth(value: number) {
    this._worldLinewidth = value;
    this.uniforms.worldLinewidth.value = value;
  }

  get minPixelWidth(): number {
    return this._minPixelWidth;
  }

  set minPixelWidth(value: number) {
    this._minPixelWidth = value;
    this.uniforms.minPixelWidth.value = value;
  }
}

/**
 * Create a PerspectiveLineMaterial configured for edge/decoration lines.
 * Uses polygonOffset to prevent z-fighting with nearby surfaces.
 * 
 * @param color - Line color (hex)
 * @param worldLinewidth - Line width in world units (default: 0.03)
 * @param minPixelWidth - Minimum width in pixels (default: 1.0)
 * @param opacity - Line opacity 0-1 (default: 1.0)
 */
export function createPerspectiveEdgeMaterial(
  color: number,
  worldLinewidth: number = 0.03,
  minPixelWidth: number = 1.0,
  opacity: number = 1.0
): PerspectiveLineMaterial {
  return new PerspectiveLineMaterial({
    color,
    worldLinewidth,
    minPixelWidth,
    linewidth: 2, // Fallback, will be overridden by perspective calculation
    transparent: opacity < 1.0,
    opacity,
    resolution: new THREE.Vector2(window.innerWidth, window.innerHeight),
    // Polygon offset prevents z-fighting with coplanar surfaces
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
}
