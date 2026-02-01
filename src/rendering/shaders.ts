/**
 * Portal shaders - Screen-space UV mapping with proper color space conversion
 * Includes dithering to reduce color banding on gradients
 */

// Shared dithering function - triangular noise dither
// This breaks up banding by adding sub-LSB noise before quantization
const ditheringCode = `
// Interleaved gradient noise - good spatial distribution, cheap to compute
float interleavedGradientNoise(vec2 coord) {
  return fract(52.9829189 * fract(0.06711056 * coord.x + 0.00583715 * coord.y));
}

// Triangular-distributed dither - better perceptual quality than uniform noise
// Converts uniform [0,1] noise to triangular [-0.5, 0.5] distribution
float triangularDither(vec2 coord) {
  float noise = interleavedGradientNoise(coord);
  // Remap uniform to triangular: two uniform samples averaged
  // Approximation using single sample with triangle remap
  return noise < 0.5 ? sqrt(2.0 * noise) - 1.0 : 1.0 - sqrt(2.0 - 2.0 * noise);
}

// Apply dithering to break up color banding
// Amount is typically 1.0/255.0 for 8-bit output
vec3 applyDither(vec3 color, vec2 coord, float amount) {
  float dither = triangularDither(coord);
  return color + vec3(dither * amount);
}
`;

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
uniform float opacity;
varying vec4 vScreenPos;

void main() {
  // Discard fragments behind the camera (w <= 0 causes projection artifacts)
  if (vScreenPos.w <= 0.0) {
    discard;
  }
  
  vec2 screenUV = vScreenPos.xy / vScreenPos.w;
  screenUV = screenUV * 0.5 + 0.5;
  
  // Discard fragments with UVs outside valid texture range
  // This prevents sampling garbage at extreme angles when close to portal
  if (screenUV.x < 0.0 || screenUV.x > 1.0 || screenUV.y < 0.0 || screenUV.y > 1.0) {
    discard;
  }
  
  vec4 texColor = texture2D(portalTexture, screenUV);
  
  // Pass through linear values - gamma correction and dithering
  // are handled by the final post-process dither pass
  gl_FragColor = vec4(texColor.rgb, texColor.a * opacity);
}
`;

/**
 * Post-processing shader - applies optional FXAA and dithering to final render
 * Use with a fullscreen quad after main render
 */
export const ditherVertexShader = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

// FXAA implementation (FXAA 3.11 - Quality preset)
const fxaaCode = `
// FXAA 3.11 implementation
// Based on NVIDIA FXAA by Timothy Lottes

#define FXAA_REDUCE_MIN (1.0 / 128.0)
#define FXAA_REDUCE_MUL (1.0 / 8.0)
#define FXAA_SPAN_MAX 8.0

vec4 applyFXAA(sampler2D tex, vec2 uv, vec2 resolution) {
  vec2 inverseRes = 1.0 / resolution;
  
  // Sample center and 4 corners
  vec3 rgbNW = texture2D(tex, uv + vec2(-1.0, -1.0) * inverseRes).rgb;
  vec3 rgbNE = texture2D(tex, uv + vec2(1.0, -1.0) * inverseRes).rgb;
  vec3 rgbSW = texture2D(tex, uv + vec2(-1.0, 1.0) * inverseRes).rgb;
  vec3 rgbSE = texture2D(tex, uv + vec2(1.0, 1.0) * inverseRes).rgb;
  vec4 rgbaM = texture2D(tex, uv);
  vec3 rgbM = rgbaM.rgb;
  
  // Luma conversion (perceptual luminance)
  vec3 luma = vec3(0.299, 0.587, 0.114);
  float lumaNW = dot(rgbNW, luma);
  float lumaNE = dot(rgbNE, luma);
  float lumaSW = dot(rgbSW, luma);
  float lumaSE = dot(rgbSE, luma);
  float lumaM = dot(rgbM, luma);
  
  // Find min/max luma
  float lumaMin = min(lumaM, min(min(lumaNW, lumaNE), min(lumaSW, lumaSE)));
  float lumaMax = max(lumaM, max(max(lumaNW, lumaNE), max(lumaSW, lumaSE)));
  
  // Compute edge direction
  vec2 dir;
  dir.x = -((lumaNW + lumaNE) - (lumaSW + lumaSE));
  dir.y = ((lumaNW + lumaSW) - (lumaNE + lumaSE));
  
  float dirReduce = max((lumaNW + lumaNE + lumaSW + lumaSE) * (0.25 * FXAA_REDUCE_MUL), FXAA_REDUCE_MIN);
  float rcpDirMin = 1.0 / (min(abs(dir.x), abs(dir.y)) + dirReduce);
  dir = min(vec2(FXAA_SPAN_MAX), max(vec2(-FXAA_SPAN_MAX), dir * rcpDirMin)) * inverseRes;
  
  // Sample along edge direction
  vec3 rgbA = 0.5 * (
    texture2D(tex, uv + dir * (1.0 / 3.0 - 0.5)).rgb +
    texture2D(tex, uv + dir * (2.0 / 3.0 - 0.5)).rgb
  );
  vec3 rgbB = rgbA * 0.5 + 0.25 * (
    texture2D(tex, uv + dir * -0.5).rgb +
    texture2D(tex, uv + dir * 0.5).rgb
  );
  
  float lumaB = dot(rgbB, luma);
  
  // Choose result based on contrast
  if (lumaB < lumaMin || lumaB > lumaMax) {
    return vec4(rgbA, rgbaM.a);
  } else {
    return vec4(rgbB, rgbaM.a);
  }
}
`;

export const ditherFragmentShader = `
uniform sampler2D tDiffuse;
uniform vec2 resolution;
uniform bool aaEnabled;
varying vec2 vUv;

${fxaaCode}

${ditheringCode}

// Linear to sRGB conversion (gamma 2.2 approximation)
// Required because ShaderMaterial doesn't get automatic colorSpace conversion
vec3 linearToSRGB(vec3 linear) {
  return pow(linear, vec3(1.0 / 2.2));
}

void main() {
  vec4 color;
  
  // Apply FXAA if enabled
  if (aaEnabled) {
    color = applyFXAA(tDiffuse, vUv, resolution);
  } else {
    color = texture2D(tDiffuse, vUv);
  }
  
  // Convert linear render target to sRGB for display
  color.rgb = linearToSRGB(color.rgb);
  
  // Apply dithering AFTER gamma correction (operates in perceptual space)
  // Slightly stronger (1.5x) for better banding breakup
  color.rgb = applyDither(color.rgb, gl_FragCoord.xy, 1.5 / 255.0);
  
  gl_FragColor = color;
}
`;
