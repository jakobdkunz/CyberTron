/**
 * Portal shaders - Screen-space UV mapping with proper color space conversion
 */

export const portalVertexShader = `
varying vec4 vScreenPos;
void main() {
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  vScreenPos = gl_Position;
}
`;

export const portalFragmentShader = `
uniform sampler2D portalTexture;
varying vec4 vScreenPos;

// Linear to sRGB conversion (gamma 2.2 approximation)
vec3 linearToSRGB(vec3 linear) {
  return pow(linear, vec3(1.0 / 2.2));
}

void main() {
  vec2 screenUV = vScreenPos.xy / vScreenPos.w;
  screenUV = screenUV * 0.5 + 0.5;
  vec4 texColor = texture2D(portalTexture, screenUV);
  
  // The RT contains linear values. Three.js's outputColorSpace conversion
  // doesn't apply to custom ShaderMaterial output. So we need to manually
  // convert linear to sRGB ourselves.
  vec3 srgbColor = linearToSRGB(texColor.rgb);
  
  gl_FragColor = vec4(srgbColor, texColor.a);
}
`;
