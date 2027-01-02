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
  uniform int uTrMode;        // 0..4 basic, 5..20 trending, 21..26 JEXRA
  uniform float uEased;
  uniform float uProgress;
  uniform float uAspect;
  uniform float uSafeMode;
  uniform vec3 uAccentColor;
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

  vec2 mirrorUv(vec2 uv) {
    vec2 m = mod(abs(uv), vec2(2.0));
    return vec2(1.0) - abs(m - vec2(1.0));
  }

  vec3 sampleMirror(sampler2D tex, vec2 uv) {
    return texture2D(tex, clamp(mirrorUv(uv), vec2(0.0), vec2(1.0))).rgb;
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

  float hash11(float p) {
    float x = fract(p * 0.1031);
    x *= x + 33.33;
    x *= x + x;
    return fract(x);
  }

  float hash21(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float vnoise1(float x) {
    float i = floor(x);
    float f = fract(x);
    float u = f * f * (3.0 - 2.0 * f);
    return mix(hash11(i), hash11(i + 1.0), u);
  }

  float vnoise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  vec3 sampleBoxBlur(sampler2D tex, vec2 uv, float radius, float aspect, bool safe) {
    int count = safe ? 4 : 8;
    vec3 acc = vec3(0.0);
    float total = 0.0;
    for (int i = 0; i < 8; i++) {
      if (i >= count) break;
      float fi = float(i);
      float ang = fi * (safe ? 1.5707963 : 0.7853982) + 0.35;
      float r = radius * (safe ? 0.85 : (0.55 + 0.45 * mod(fi, 2.0)));
      vec2 off = vec2(cos(ang) / max(aspect, 0.1), sin(ang)) * r;
      acc += sampleMirror(tex, uv + off);
      total += 1.0;
    }
    return acc / max(total, 1.0);
  }

  vec3 sampleRadialBlur(sampler2D tex, vec2 uv, float scale, float blurAmt, bool safe) {
    int count = safe ? 4 : 8;
    vec2 dir = (uv - vec2(0.5)) / max(scale, 0.001);
    vec3 acc = vec3(0.0);
    float denom = max(float(count - 1), 1.0);
    for (int i = 0; i < 8; i++) {
      if (i >= count) break;
      float t = float(i) / denom - 0.5;
      vec2 suv = dir * (1.0 + t * blurAmt) + vec2(0.5);
      acc += sampleMirror(tex, suv);
    }
    return acc / float(count);
  }

  vec3 sampleDirBlurX(sampler2D tex, vec2 uv, float spread, bool safe) {
    int count = safe ? 4 : 8;
    vec3 acc = vec3(0.0);
    float denom = max(float(count - 1), 1.0);
    for (int i = 0; i < 8; i++) {
      if (i >= count) break;
      float t = float(i) / denom - 0.5;
      acc += sampleMirror(tex, vec2(uv.x + t * spread, uv.y));
    }
    return acc / float(count);
  }

  float hexAperture(vec2 p) {
    float d0 = abs(p.y);
    float d1 = abs(dot(p, vec2(0.8660254, 0.5)));
    float d2 = abs(dot(p, vec2(0.8660254, -0.5)));
    return max(d0, max(d1, d2));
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
    } else if (uTrMode == 4) {
      vec3 outCol = sampleClamped(tOutgoing, vUv);
      vec3 inCol = sampleClamped(tIncoming, vUv);
      float coord = dot(vUv, uWipeAxis);
      float pos = uWipeSign > 0.0 ? coord : (1.0 - coord);
      float edge = max(uWipeEdge, 0.001);
      float reveal = 1.0 - smoothstep(uEased - edge, uEased + edge, pos);
      color = mix(outCol, inCol, reveal);
    } else if (uProgress <= 0.0001) {
      color = sampleClamped(tOutgoing, vUv);
    } else if (uProgress >= 0.9999) {
      color = sampleClamped(tIncoming, vUv);
    } else {
      float p = clamp(uProgress, 0.0, 1.0);
      float e = clamp(uEased, 0.0, 1.0);
      float aspect = max(uAspect, 0.1);
      bool safe = uSafeMode > 0.5;
      float PI = 3.14159265;
      float env = sin(p * PI);

      if (uTrMode == 5) {
        // dip_black: A fades to black, B fades up from black
        if (p < 0.5) {
          float k = 1.0 - smoothstep(0.0, 0.5, p);
          color = sampleClamped(tOutgoing, vUv) * k;
        } else {
          float k = smoothstep(0.5, 1.0, p);
          color = sampleClamped(tIncoming, vUv) * k;
        }
      } else if (uTrMode == 6) {
        // white_flash: single bright flash, swap at peak
        vec3 base = p < 0.5 ? sampleClamped(tOutgoing, vUv) : sampleClamped(tIncoming, vUv);
        float flash = env * env * env;
        color = mix(base, vec3(1.0), clamp(flash * 1.02, 0.0, 1.0));
      } else if (uTrMode == 7) {
        // blur: A blurs out, B sharpens in (max 8 samples total, 4 in safe mode)
        float rad = env * 0.028;
        if (p <= 0.36) {
          color = sampleBoxBlur(tOutgoing, vUv, rad, aspect, safe);
        } else if (p >= 0.64) {
          color = sampleBoxBlur(tIncoming, vUv, rad, aspect, safe);
        } else {
          float m = smoothstep(0.36, 0.64, p);
          int halfCount = safe ? 2 : 4;
          vec3 accA = vec3(0.0);
          vec3 accB = vec3(0.0);
          for (int i = 0; i < 4; i++) {
            if (i >= halfCount) break;
            float fi = float(i);
            float ang = fi * (safe ? 3.14159265 : 1.5707963) + 0.4;
            vec2 off = vec2(cos(ang) / aspect, sin(ang)) * rad;
            accA += sampleMirror(tOutgoing, vUv + off);
            accB += sampleMirror(tIncoming, vUv + off);
          }
          float inv = 1.0 / max(float(halfCount), 1.0);
          color = mix(accA * inv, accB * inv, m);
        }
      } else if (uTrMode == 8) {
        // zoom_swipe: fast zoom into A with radial blur, B settles from larger
        if (p < 0.5) {
          float h = p * 2.0;
          float sc = 1.0 + h * h * 0.9;
          float bl = h * 0.14;
          color = sampleRadialBlur(tOutgoing, vUv, sc, bl, safe);
        } else {
          float h = (p - 0.5) * 2.0;
          float invH = 1.0 - h;
          float sc = 1.0 + invH * invH * 0.65;
          float bl = invH * 0.12;
          color = sampleRadialBlur(tIncoming, vUv, sc, bl, safe);
        }
      } else if (uTrMode == 9) {
        // pull_out: A shrinks away revealing B behind
        float scA = max(1.0 - 0.65 * e, 0.25);
        float scB = 1.06 - 0.06 * e;
        vec2 uvA = (vUv - vec2(0.5)) / scA + vec2(0.5);
        vec2 uvB = (vUv - vec2(0.5)) / scB + vec2(0.5);
        vec3 colB = sampleMirror(tIncoming, uvB);
        vec2 dA = abs(uvA - vec2(0.5));
        float edgeDist = max(dA.x, dA.y);
        float maskA = (1.0 - smoothstep(0.495, 0.505, edgeDist)) * (1.0 - smoothstep(0.68, 1.0, p));
        float shadow = (1.0 - smoothstep(0.49, 0.56, edgeDist)) * (1.0 - maskA) * 0.35 * (1.0 - e);
        vec3 colA = sampleClamped(tOutgoing, uvA);
        color = mix(colB * (1.0 - shadow), colA, maskA);
      } else if (uTrMode == 10) {
        // flash_zoom: quick punch zoom plus one short flash
        if (p < 0.5) {
          float h = p * 2.0;
          float sc = 1.0 + h * h * 0.55;
          color = sampleMirror(tOutgoing, (vUv - vec2(0.5)) / sc + vec2(0.5));
        } else {
          float h = (p - 0.5) * 2.0;
          float invH = 1.0 - h;
          float sc = 1.0 + invH * invH * 0.45;
          color = sampleMirror(tIncoming, (vUv - vec2(0.5)) / sc + vec2(0.5));
        }
        float f = max(0.0, 1.0 - abs(p - 0.5) * 3.8);
        color = mix(color, vec3(1.0, 0.98, 0.92), f * f * 0.85);
      } else if (uTrMode == 11) {
        // bounce_drop: B drops from top and bounces once
        float y = uInOffset.y;
        vec2 uvB = vec2(vUv.x, vUv.y - y);
        vec2 uvA = (vUv - vec2(0.5)) / max(uOutScale, 0.5) + vec2(0.5);
        vec3 colA = sampleMirror(tOutgoing, uvA) * (1.0 - 0.25 * e);
        vec3 colB = sampleClamped(tIncoming, uvB);
        float showB = step(0.0, uvB.y) * step(uvB.y, 1.0);
        float dropShadow = smoothstep(-0.08, 0.0, uvB.y) * (1.0 - showB) * 0.4;
        color = mix(colA * (1.0 - dropShadow), colB, showB);
      } else if (uTrMode == 12) {
        // shake: strong decaying quake, swap in the middle
        vec2 uvS = vUv - uOutOffset;
        if (p < 0.42) {
          color = sampleMirror(tOutgoing, uvS);
        } else if (p > 0.58) {
          color = sampleMirror(tIncoming, uvS);
        } else {
          float m = smoothstep(0.42, 0.58, p);
          color = mix(sampleMirror(tOutgoing, uvS), sampleMirror(tIncoming, uvS), m);
        }
      } else if (uTrMode == 13) {
        // glitch: horizontal slices jump with RGB split (deterministic, <= 3 samples)
        float stepT = floor(p * 12.0);
        float band = floor(vUv.y * 18.0);
        float h = hash21(vec2(band, stepT)) - 0.5;
        float jump = step(0.18, abs(h)) * h * 0.14 * env;
        float split = 0.02 * env * (0.6 + 0.4 * sin(p * 25.0 + band));
        vec2 guv = vec2(vUv.x + jump, vUv.y);
        if (p < 0.5) {
          float r = sampleMirror(tOutgoing, guv + vec2(split, 0.0)).r;
          float g = sampleMirror(tOutgoing, guv).g;
          float b = sampleMirror(tOutgoing, guv - vec2(split, 0.0)).b;
          color = vec3(r, g, b);
        } else {
          float r = sampleMirror(tIncoming, guv + vec2(split, 0.0)).r;
          float g = sampleMirror(tIncoming, guv).g;
          float b = sampleMirror(tIncoming, guv - vec2(split, 0.0)).b;
          color = vec3(r, g, b);
        }
        float barMask = step(0.92, hash21(vec2(band * 2.1, stepT + 3.0))) * env;
        color = mix(color, mix(vec3(0.15, 0.95, 1.0), vec3(1.0, 0.2, 0.55), step(0.0, h)), barMask * 0.3);
      } else if (uTrMode == 14) {
        // liquid: wavy sinusoidal distortion melts A into B (2 samples total)
        float waveX = sin(vUv.y * 14.0 + p * 8.0) * 0.055 + cos(vUv.y * 27.0 - p * 6.0) * 0.018;
        float waveY = cos(vUv.x * 11.0 - p * 7.0) * 0.04;
        vec2 w = vec2(waveX, waveY) * env;
        vec3 colA = sampleMirror(tOutgoing, vUv + w);
        vec3 colB = sampleMirror(tIncoming, vUv - w);
        float blend = smoothstep(0.15, 0.85, p + waveX * 1.4);
        color = mix(colA, colB, blend);
      } else if (uTrMode == 15) {
        // light_sweep: bright diagonal bar crosses and reveals B
        vec2 pc = (vUv - vec2(0.5)) * vec2(aspect, 1.0);
        float span = 0.5 * aspect + 0.325;
        float d = clamp((pc.x + pc.y * 0.65) / max(span, 0.1) * 0.5 + 0.5, 0.0, 1.0);
        float beamPos = mix(-0.28, 1.28, e);
        float reveal = 1.0 - smoothstep(beamPos - 0.06, beamPos + 0.06, d);
        vec3 colA = sampleClamped(tOutgoing, vUv);
        vec3 colB = sampleClamped(tIncoming, vUv);
        color = mix(colA, colB, reveal);
        float beamX = abs(d - beamPos) / 0.085;
        float beam = exp(-(beamX * beamX)) * env;
        color += vec3(1.0, 0.96, 0.88) * beam * 0.95;
      } else if (uTrMode == 16) {
        // spin: rotate and zoom through in aspect-corrected space
        float ang;
        float sc;
        if (p < 0.5) {
          float h = p * 2.0;
          float eh = h * h * (3.0 - 2.0 * h);
          ang = eh * 1.5707963;
          sc = 1.0 + eh * 0.85;
        } else {
          float h = (p - 0.5) * 2.0;
          float eh = h * h * (3.0 - 2.0 * h);
          ang = -(1.0 - eh) * 1.5707963;
          sc = 1.85 - eh * 0.85;
        }
        float ca = cos(ang);
        float sa = sin(ang);
        vec2 q = (vUv - vec2(0.5)) * vec2(aspect, 1.0);
        vec2 rq = vec2(q.x * ca - q.y * sa, q.x * sa + q.y * ca) / max(sc, 0.01);
        vec2 uvR = rq / vec2(aspect, 1.0) + vec2(0.5);
        color = p < 0.5 ? sampleMirror(tOutgoing, uvR) : sampleMirror(tIncoming, uvR);
      } else if (uTrMode == 17) {
        // heat_flash: warm overexposed burst with red-yellow tint, single peak
        vec3 base = p < 0.5 ? sampleClamped(tOutgoing, vUv) : sampleClamped(tIncoming, vUv);
        float heat = env * env;
        vec3 warm = mix(vec3(1.0, 0.22, 0.04), vec3(1.0, 0.9, 0.35), clamp(heat * 1.15, 0.0, 1.0));
        color = base * (1.0 + heat * 0.95);
        color = mix(color, warm, clamp(heat * 0.88, 0.0, 0.96));
      } else if (uTrMode == 18) {
        // flip: card flip around vertical axis
        float ang = e * PI;
        float w = abs(cos(ang));
        float persp = 1.0 + (vUv.x - 0.5) * sin(ang) * 0.16;
        vec2 c = vUv - vec2(0.5);
        vec2 fuv = vec2(c.x / max(w, 0.001), c.y * persp) + vec2(0.5);
        float inside = inBounds(fuv);
        float shade = 0.35 + 0.65 * w;
        vec3 cardCol = p < 0.5 ? sampleClamped(tOutgoing, fuv) : sampleClamped(tIncoming, fuv);
        vec3 backBg = vec3(0.05, 0.05, 0.06);
        color = mix(backBg, cardCol * shade, inside);
      } else if (uTrMode == 19) {
        // echo: 3 fading offset copies slide into B (4 samples total)
        float invE = 1.0 - e;
        vec2 uvA = vec2(vUv.x + e * 0.55, vUv.y);
        vec3 colA = sampleMirror(tOutgoing, uvA);
        vec3 copy1 = sampleMirror(tIncoming, vec2(vUv.x - invE * 0.12, vUv.y));
        vec3 copy2 = sampleMirror(tIncoming, vec2(vUv.x - invE * 0.24, vUv.y));
        vec3 copy3 = sampleMirror(tIncoming, vec2(vUv.x - invE * 0.36, vUv.y));
        vec3 trail = copy1 * 0.55 + copy2 * 0.30 + copy3 * 0.15;
        float showB = smoothstep(0.0, 0.85, e);
        color = mix(colA, trail, showB);
        // Snap cleanly to crisp incoming copy near finish
        float crisp = smoothstep(0.62, 1.0, p);
        color = mix(color, copy1, crisp);
      } else if (uTrMode == 20) {
        // stretch: fast directional stretch and snap
        float stretchAmt = 1.0 + env * env * 2.2;
        vec2 suv = vec2((vUv.x - 0.5) / stretchAmt + 0.5, vUv.y);
        float spread = env * env * 0.085;
        if (p < 0.5) {
          color = sampleDirBlurX(tOutgoing, suv, spread, safe);
        } else {
          color = sampleDirBlurX(tIncoming, suv, spread, safe);
        }
      } else if (uTrMode == 21) {
        // voxel_build: B assembles from square blocks rising in a wave (aspect-corrected)
        float cols = 8.0;
        float rows = max(4.0, floor(cols / aspect + 0.5));
        vec2 grid = vec2(cols, rows);
        vec2 cell = floor(vUv * grid);
        vec2 cellUv = fract(vUv * grid);
        float waveCoord = (cell.x / cols) * 0.35 + (cell.y / rows) * 0.65;
        float jitter = hash21(cell) * 0.18;
        float startT = (waveCoord * 0.6 + jitter) * 0.82;
        float localP = clamp((p - startT) / 0.24, 0.0, 1.0);
        float lpE = localP * localP * (3.0 - 2.0 * localP);
        if (localP <= 0.0) {
          color = sampleClamped(tOutgoing, vUv);
        } else if (localP >= 1.0) {
          color = sampleClamped(tIncoming, vUv);
        } else {
          float yRise = (1.0 - lpE) * 0.28;
          vec2 localSample = (cellUv - vec2(0.5)) / max(0.35 + 0.65 * lpE, 0.1) + vec2(0.5) + vec2(0.0, yRise);
          vec2 bUv = (cell + clamp(localSample, vec2(0.0), vec2(1.0))) / grid;
          vec3 outC = sampleClamped(tOutgoing, vUv);
          vec3 inC = sampleClamped(tIncoming, bUv);
          float inside = inBounds(localSample);
          vec2 border = abs(localSample - vec2(0.5));
          float rim = smoothstep(0.41, 0.49, max(border.x, border.y)) * inside * (1.0 - lpE);
          color = mix(outC, inC, inside * smoothstep(0.0, 0.55, lpE));
          color += uAccentColor * rim * 0.65;
        }
      } else if (uTrMode == 22) {
        // portal_ring: glowing amber ring opens from center with B inside
        vec2 q = (vUv - vec2(0.5)) * vec2(aspect, 1.0);
        float dist = length(q);
        float maxR = length(vec2(0.5 * aspect, 0.5)) + 0.06;
        float radius = e * maxR;
        float reveal = 1.0 - smoothstep(radius - 0.012, radius + 0.012, dist);
        vec3 colA = sampleClamped(tOutgoing, vUv);
        vec2 uvB = (vUv - vec2(0.5)) / (1.0 + (1.0 - e) * 0.12) + vec2(0.5);
        vec3 colB = sampleMirror(tIncoming, uvB);
        color = mix(colA, colB, reveal);
        float ringDist = abs(dist - radius);
        float cX = ringDist / 0.012;
        float hX = ringDist / 0.048;
        float core = exp(-(cX * cX));
        float halo = exp(-(hX * hX)) * 0.55;
        float glowFade = smoothstep(0.0, 0.08, p) * (1.0 - smoothstep(0.90, 1.0, p));
        color += (uAccentColor * (core * 1.2 + halo) + vec3(1.0, 0.94, 0.72) * core * 0.45) * glowFade;
      } else if (uTrMode == 23) {
        // ink_spread: organic ink blot reveals B (procedural deterministic noise)
        vec2 q = (vUv - vec2(0.5)) * vec2(aspect, 1.0);
        float dist = length(q);
        float maxR = length(vec2(0.5 * aspect, 0.5)) + 0.24;
        float n1 = vnoise2(q * 7.5 + vec2(3.1, 7.4));
        float n2 = vnoise2(q * 16.0 - vec2(5.2, 2.3));
        float organic = (n1 * 0.68 + n2 * 0.32 - 0.5) * 0.34;
        float thresh = mix(-0.18, maxR, e);
        float field = dist + organic;
        float reveal = 1.0 - smoothstep(thresh - 0.025, thresh + 0.025, field);
        float inkBand = (1.0 - smoothstep(0.0, 0.04, abs(field - thresh))) * env;
        vec3 colA = sampleClamped(tOutgoing, vUv);
        vec3 colB = sampleClamped(tIncoming, vUv);
        color = mix(colA, colB, reveal);
        color = mix(color, vec3(0.05, 0.04, 0.03), inkBand * 0.8);
      } else if (uTrMode == 24) {
        // paper_tear: A splits along a jagged edge and both halves slide apart
        float jag = (vnoise1(vUv.y * 15.0 + 1.7) - 0.5) * 0.085
          + (vnoise1(vUv.y * 41.0 + 8.3) - 0.5) * 0.025;
        float splitX = 0.5 + jag;
        float shift = e * 0.66;
        vec3 colB = sampleClamped(tIncoming, vUv);
        float leftEdge = splitX - shift;
        float rightEdge = splitX + shift;
        float inLeft = 1.0 - smoothstep(leftEdge - 0.004, leftEdge + 0.004, vUv.x);
        float inRight = smoothstep(rightEdge - 0.004, rightEdge + 0.004, vUv.x);
        vec3 colLeft = sampleClamped(tOutgoing, vec2(vUv.x + shift, vUv.y));
        vec3 colRight = sampleClamped(tOutgoing, vec2(vUv.x - shift, vUv.y));
        float paperL = smoothstep(leftEdge - 0.022, leftEdge, vUv.x) * inLeft;
        float paperR = (1.0 - smoothstep(rightEdge, rightEdge + 0.022, vUv.x)) * inRight;
        float paper = max(paperL, paperR) * smoothstep(0.0, 0.06, p);
        float shadowL = smoothstep(leftEdge, leftEdge + 0.05, vUv.x);
        float shadowR = smoothstep(rightEdge - 0.05, rightEdge, vUv.x);
        float shadow = (1.0 - shadowL) + shadowR;
        vec3 bg = colB * (1.0 - clamp(shadow, 0.0, 1.0) * 0.35 * (1.0 - e * 0.5));
        color = bg;
        color = mix(color, colLeft, inLeft);
        color = mix(color, colRight, inRight);
        color = mix(color, vec3(0.95, 0.93, 0.89), paper * 0.9);
      } else if (uTrMode == 25) {
        // shutter: six camera blades close, then open on B
        float closeAmt = p < 0.5 ? (p * 2.0) : (1.0 - (p - 0.5) * 2.0);
        float cE = closeAmt * closeAmt * (3.0 - 2.0 * closeAmt);
        float twist = cE * 0.65;
        vec2 q = (vUv - vec2(0.5)) * vec2(aspect, 1.0);
        float ct = cos(twist);
        float st = sin(twist);
        vec2 rq = vec2(q.x * ct - q.y * st, q.x * st + q.y * ct);
        float d = hexAperture(rq);
        float maxAp = length(vec2(0.5 * aspect, 0.5)) + 0.08;
        float apR = mix(maxAp, 0.0, cE);
        vec3 base = p < 0.5 ? sampleClamped(tOutgoing, vUv) : sampleClamped(tIncoming, vUv);
        float openMask = 1.0 - smoothstep(apR - 0.008, apR + 0.008, d);
        // Subtle seam lines separating the 6 blades when closed
        float safeRx = (abs(rq.x) < 1e-5 && abs(rq.y) < 1e-5) ? 1e-5 : rq.x;
        float ang = atan(rq.y, safeRx);
        float bladeSeam = abs(sin((ang + 0.5235988) * 3.0));
        float seamLine = 1.0 - smoothstep(0.01, 0.035, bladeSeam);
        vec3 bladeCol = vec3(0.08, 0.085, 0.095) + uAccentColor * seamLine * 0.14 * cE;
        float rim = (1.0 - smoothstep(0.0, 0.018, abs(d - apR))) * cE;
        color = mix(bladeCol, base, openMask) + uAccentColor * rim * 0.45;
      } else if (uTrMode == 26) {
        // amber_sweep: three accent-colored bands sweep across, B appears behind them
        vec2 pc = (vUv - vec2(0.5)) * vec2(aspect, 1.0);
        float span = max(0.5 * aspect + 0.25, 0.25);
        float d = clamp((pc.x - pc.y * 0.35) / span * 0.5 + 0.5, 0.0, 1.0);
        float b1 = mix(-0.35, 1.35, clamp((p - 0.0) / 0.80, 0.0, 1.0));
        float b2 = mix(-0.35, 1.35, clamp((p - 0.10) / 0.80, 0.0, 1.0));
        float b3 = mix(-0.35, 1.35, clamp((p - 0.20) / 0.80, 0.0, 1.0));
        float revealB = 1.0 - smoothstep(b3 - 0.02, b3 + 0.02, d);
        vec3 colA = sampleClamped(tOutgoing, vUv);
        vec3 colB = sampleClamped(tIncoming, vUv);
        color = mix(colA, colB, revealB);
        float w1 = 1.0 - smoothstep(0.0, 0.09, abs(d - b1));
        float w2 = 1.0 - smoothstep(0.0, 0.095, abs(d - b2));
        float w3 = 1.0 - smoothstep(0.0, 0.09, abs(d - b3));
        vec3 bandLight = mix(uAccentColor, vec3(1.0, 0.92, 0.65), 0.35);
        vec3 bandDark = uAccentColor * 0.62;
        color = mix(color, bandLight, w1 * 0.92 * env);
        color = mix(color, uAccentColor, w2 * 0.96 * env);
        color = mix(color, bandDark, w3 * 0.92 * env);
      } else {
        color = mix(sampleClamped(tOutgoing, vUv), sampleClamped(tIncoming, vUv), e);
      }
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
