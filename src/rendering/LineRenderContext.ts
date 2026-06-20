import * as THREE from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';

// Every fat-line material is rendered against the same viewport at a given
// point in the frame. Sharing these uniform objects lets portal renders update
// that viewport once instead of walking every loaded level and material.
export const sharedLineResolutionUniform = {
  value: new THREE.Vector2(window.innerWidth, window.innerHeight),
};

export const sharedMinPixelWidthScaleUniform = { value: 1.0 };
export const sharedLineCameraNearUniform = { value: 0.01 };
const boundLineMaterials = new WeakSet<LineMaterial>();
const nearEstimatePattern = `float a = projectionMatrix[ 2 ][ 2 ]; // 3nd entry in 3th column
			float b = projectionMatrix[ 3 ][ 2 ]; // 3nd entry in 4th column
			float nearEstimate = - 0.5 * b / a;`;

interface LineShaderSource {
  uniforms: Record<string, THREE.IUniform>;
  vertexShader: string;
}

export function patchLineNearPlaneShader(shader: LineShaderSource, label = 'LineMaterial'): void {
  shader.uniforms.lineCameraNear = sharedLineCameraNearUniform;
  if (!shader.vertexShader.includes('uniform float lineCameraNear;')) {
    shader.vertexShader = shader.vertexShader.replace(
      'uniform float linewidth;',
      `uniform float linewidth;
uniform float lineCameraNear;`
    );
  }
  if (!shader.vertexShader.includes(nearEstimatePattern)) {
    console.warn(`${label}: near-plane trim pattern not found.`);
    return;
  }
  shader.vertexShader = shader.vertexShader.replace(
    nearEstimatePattern,
    'float nearEstimate = -lineCameraNear;'
  );
}

export function bindLineMaterialToRenderContext(material: LineMaterial): void {
  material.uniforms.resolution = sharedLineResolutionUniform;
  material.uniforms.lineCameraNear = sharedLineCameraNearUniform;
  if (boundLineMaterials.has(material)) return;
  boundLineMaterials.add(material);

  const previousOnBeforeCompile = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    previousOnBeforeCompile.call(material, shader, renderer);
    patchLineNearPlaneShader(shader);
  };
  material.needsUpdate = true;
}

export function setSharedLineResolution(width: number, height: number): void {
  sharedLineResolutionUniform.value.set(width, height);
}

export function setSharedMinPixelWidthScale(scale: number): void {
  sharedMinPixelWidthScaleUniform.value = scale;
}
