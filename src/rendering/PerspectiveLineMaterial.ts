import * as THREE from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import {
  bindLineMaterialToRenderContext,
  patchLineNearPlaneShader,
  sharedLineCameraNearUniform,
  sharedMinPixelWidthScaleUniform,
} from './LineRenderContext';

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
    
    // Enable clipping for portal rendering support
    // Must be set after super() and before shader compilation
    this.clipping = true;
    
    this._worldLinewidth = worldLinewidth;
    this._minPixelWidth = minPixelWidth;
    bindLineMaterialToRenderContext(this);
    
    // Add custom uniforms
    this.uniforms.worldLinewidth = { value: worldLinewidth };
    this.uniforms.minPixelWidth = { value: minPixelWidth };
    this.uniforms.minPixelWidthScale = sharedMinPixelWidthScaleUniform;
    this.uniforms.lineCameraNear = sharedLineCameraNearUniform;
    
    // Custom cache key ensures our shader modifications are included in cache lookup
    // Include clipping state since it affects shader compilation
    this.customProgramCacheKey = () => `PerspectiveLineMaterial_clip${this.clipping ? '1' : '0'}`;
    
    // Patch the shader to use hybrid perspective/minimum-width logic and add clipping support
    this.onBeforeCompile = (shader) => {
      // Add our custom uniforms to the shader
      shader.uniforms.worldLinewidth = this.uniforms.worldLinewidth;
      shader.uniforms.minPixelWidth = this.uniforms.minPixelWidth;
      shader.uniforms.minPixelWidthScale = this.uniforms.minPixelWidthScale;
      shader.uniforms.lineCameraNear = this.uniforms.lineCameraNear;
      
      // Add uniform declarations to vertex shader
      shader.vertexShader = shader.vertexShader.replace(
        'uniform float linewidth;',
        `uniform float linewidth;
uniform float worldLinewidth;
uniform float minPixelWidth;
uniform float minPixelWidthScale;
uniform float lineCameraNear;`
      );

      // Oblique portal clipping rewrites the projection entries that Three's
      // stock wide-line near estimate relies on.
      patchLineNearPlaneShader(shader, 'PerspectiveLineMaterial');
      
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
				
				// Minimum pixel width prevents lines from disappearing at distance.
				// Set to 1.0px (not higher) - MSAA on the main framebuffer and
				// FXAA on portal textures handle anti-aliasing of thin lines.
				// Scale minPixelWidth for portal renders: when rendering to lower-res targets,
				// we want smaller minimum so lines stay same thickness when texture is stretched
				float scaledMinPixel = minPixelWidth * minPixelWidthScale;
				float finalPixelWidth = max(perspectivePixelWidth, scaledMinPixel);
				
				// Apply the calculated width
				offset *= finalPixelWidth;
				offset /= resolution.y;`
      );
      
      // === ADD CLIPPING PLANE SUPPORT ===
      // LineMaterial doesn't include Three.js clipping chunks by default
      // We need to add them manually for portal rendering to work
      
      // Add clipping pars to vertex shader (uniforms and varyings)
      if (!shader.vertexShader.includes('clipping_planes_pars_vertex')) {
        shader.vertexShader = shader.vertexShader.replace(
          'void main() {',
          `#include <clipping_planes_pars_vertex>
void main() {`
        );
      }
      
      // Add clipping calculation at end of vertex shader main
      // We need to pass clip position to fragment shader
      if (!shader.vertexShader.includes('clipping_planes_vertex')) {
        shader.vertexShader = shader.vertexShader.replace(
          /}\s*$/,
          `	#include <clipping_planes_vertex>
}`
        );
      }
      
      // Add clipping pars to fragment shader (uniforms)
      if (!shader.fragmentShader.includes('clipping_planes_pars_fragment')) {
        shader.fragmentShader = shader.fragmentShader.replace(
          'void main() {',
          `#include <clipping_planes_pars_fragment>
void main() {`
        );
      }
      
      // Add clipping test at start of fragment shader main
      if (!shader.fragmentShader.includes('clipping_planes_fragment')) {
        shader.fragmentShader = shader.fragmentShader.replace(
          'void main() {',
          `void main() {
	#include <clipping_planes_fragment>`
        );
      }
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

  get minPixelWidthScale(): number {
    return sharedMinPixelWidthScaleUniform.value;
  }

  set minPixelWidthScale(value: number) {
    sharedMinPixelWidthScaleUniform.value = value;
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
    // Note: clipping is enabled automatically by PerspectiveLineMaterial constructor
  });
}
