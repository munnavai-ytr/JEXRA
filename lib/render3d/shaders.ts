/**
 * Pure GLSL shader strings for background gradient, bloom passes, and composite/transition pass.
 * No postprocessing library dependencies. Deterministic grain uses pixel coords + frame index only.
 */

export const FULLSCREEN_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

export const BACKGROUND_GRADIENT_FRAG = /* glsl */ `
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform float uAngleRad;
  varying vec2 vUv;

  void main() {
    vec2 dir = vec2(sin(uAngleRad), -cos(uAngleRad));
    float proj = dot(vUv - vec2(0.5), dir) + 0.5;
    float t = clamp(proj, 0.0, 1.0);
    gl_FragColor = vec4(mix(uColorA, uColorB, t), 1.0);
  }
`;

export const OUTLINE_VERT = /* glsl */ `
  uniform float uThickness;
  uniform vec3 uScale;
  void main() {
    vec3 safeScale = max(abs(uScale), vec3(0.05));
    vec3 offset = normalize(normal) * (uThickness / safeScale);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position + offset, 1.0);
  }
`;

export const OUTLINE_FRAG = /* glsl */ `
  uniform vec3 uColor;
  void main() {
    gl_FragColor = vec4(uColor, 1.0);
  }
`;

export const BRIGHT_PASS_FRAG = /* glsl */ `
  uniform sampler2D tInput;
  uniform float uThreshold;
  varying vec2 vUv;

  void main() {
    vec3 col = texture2D(tInput, vUv).rgb;
    float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
    float soft = smoothstep(uThreshold, uThreshold + 0.25, luma);
    gl_FragColor = vec4(col * soft, 1.0);
  }
`;

export const BLUR_FRAG = /* glsl */ `
  uniform sampler2D tInput;
  uniform vec2 uDirection;
  varying vec2 vUv;

  void main() {
    vec3 sum = vec3(0.0);
    sum += texture2D(tInput, vUv - uDirection * 4.0).rgb * 0.05;
    sum += texture2D(tInput, vUv - uDirection * 3.0).rgb * 0.09;
    sum += texture2D(tInput, vUv - uDirection * 2.0).rgb * 0.12;
    sum += texture2D(tInput, vUv - uDirection * 1.0).rgb * 0.15;
    sum += texture2D(tInput, vUv).rgb * 0.18;
    sum += texture2D(tInput, vUv + uDirection * 1.0).rgb * 0.15;
    sum += texture2D(tInput, vUv + uDirection * 2.0).rgb * 0.12;
    sum += texture2D(tInput, vUv + uDirection * 3.0).rgb * 0.09;
    sum += texture2D(tInput, vUv + uDirection * 4.0).rgb * 0.05;
    gl_FragColor = vec4(sum, 1.0);
  }
`;

export const COMPOSITE_FRAG = /* glsl */ `
  uniform sampler2D tIncoming;
  uniform sampler2D tOutgoing;
  uniform sampler2D tBloom;
  uniform int uHasTransition;
  uniform int uTrMode;        // 0=cut, 1=fade, 2=slide, 3=zoom, 4=wipe
  uniform float uEased;
  uniform vec2 uOutOffset;
  uniform vec2 uInOffset;
  uniform float uOutScale;
  uniform float uInScale;
  uniform float uOutAlpha;
  uniform float uInAlpha;
  uniform vec2 uWipeAxis;
  uniform float uWipeSign;
  uniform float uWipeEdge;

  uniform float uBloomAmount;
  uniform float uVignetteAmount;
  uniform vec3 uTintColor;
  uniform float uTintAmount;
  uniform float uGrainAmount;
  uniform float uGrainFrame;

  varying vec2 vUv;

  vec3 sampleClamped(sampler2D tex, vec2 uv) {
    return texture2D(tex, clamp(uv, vec2(0.0), vec2(1.0))).rgb;
  }

  float inBounds(vec2 uv) {
    vec2 lo = step(vec2(0.0), uv);
    vec2 hi = step(uv, vec2(1.0));
    return lo.x * lo.y * hi.x * hi.y;
  }

  // Deterministic integer-like hash (pixel coord + floor(t * fps))
  float detHash(vec2 p, float frameIdx) {
    vec3 p3 = fract(vec3(p.xyx + frameIdx * 17.31) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z) - 0.5;
  }

  void main() {
    vec3 color;

    if (uHasTransition == 0 || uTrMode == 0) {
      color = sampleClamped(tIncoming, vUv);
    } else if (uTrMode == 1) {
      vec3 outCol = sampleClamped(tOutgoing, vUv);
      vec3 inCol = sampleClamped(tIncoming, vUv);
      color = mix(outCol, inCol, uInAlpha);
    } else if (uTrMode == 2) {
      vec2 outUv = vUv - uOutOffset;
      vec2 inUv = vUv - uInOffset;
      float showIn = inBounds(inUv);
      vec3 outCol = sampleClamped(tOutgoing, outUv);
      vec3 inCol = sampleClamped(tIncoming, inUv);
      color = mix(outCol, inCol, showIn);
    } else if (uTrMode == 3) {
      vec2 outUv = (vUv - vec2(0.5)) / max(uOutScale, 0.001) + vec2(0.5);
      vec2 inUv = (vUv - vec2(0.5)) / max(uInScale, 0.001) + vec2(0.5);
      vec3 outCol = sampleClamped(tOutgoing, outUv) * inBounds(outUv);
      vec3 inCol = sampleClamped(tIncoming, inUv) * inBounds(inUv);
      color = mix(outCol, inCol, uInAlpha);
    } else {
      vec3 outCol = sampleClamped(tOutgoing, vUv);
      vec3 inCol = sampleClamped(tIncoming, vUv);
      float coord = dot(vUv, uWipeAxis);
      float pos = uWipeSign > 0.0 ? coord : (1.0 - coord);
      float edge = max(uWipeEdge, 0.001);
      float reveal = 1.0 - smoothstep(uEased - edge, uEased + edge, pos);
      color = mix(outCol, inCol, reveal);
    }

    if (uBloomAmount > 0.0) {
      color += texture2D(tBloom, vUv).rgb * uBloomAmount;
    }

    if (uTintAmount > 0.0) {
      color = mix(color, uTintColor, uTintAmount);
    }

    if (uVignetteAmount > 0.0) {
      vec2 c = vUv - vec2(0.5);
      float dist = length(c) * 1.41421356;
      float vig = smoothstep(0.45, 1.25, dist);
      color *= 1.0 - vig * clamp(uVignetteAmount, 0.0, 1.0);
    }

    if (uGrainAmount > 0.0) {
      float n = detHash(floor(gl_FragCoord.xy), uGrainFrame);
      color += vec3(n * uGrainAmount * 0.25);
    }

    gl_FragColor = vec4(max(color, vec3(0.0)), 1.0);
    #include <colorspace_fragment>
  }
`;
