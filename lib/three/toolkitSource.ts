/**
 * Plain ES2020 3D toolkit source injected into the sandbox iframe ONLY when 3D mode is active.
 * Exposes `api.three.*` helpers (`studio`, `cameraShot`, `shotSequence`, `materials`, `build`,
 * `parts`, `budget`, `stats`, `finish`) on top of the T1 `THREE` + `scene` + `camera` facade.
 *
 * Strictly deterministic from time `t` and seeds, zero per-frame allocations inside camera/update
 * loops, zero external/network fetches, zero raw renderer exposure, and full disposal tracking.
 */
export const SANDBOX_THREE_TOOLKIT_SOURCE = String.raw`
function createThreeToolkit(InternalThree, publicThree, api, env) {
  var scene = env && env.scene ? env.scene : null;
  var camera = env && env.camera ? env.camera : null;
  var useRoomEnvFn = env && typeof env.useRoomEnvironment === 'function' ? env.useRoomEnvironment : null;
  var getRendererInfoFn = env && typeof env.getRendererInfo === 'function' ? env.getRendererInfo : null;
  var getActiveOverlayFn = env && typeof env.getActiveOverlay === 'function' ? env.getActiveOverlay : null;

  var trackedDisposables = [];
  var cachedTextures = {};
  var cachedGeometries = {};
  var registeredParts = [];
  var partByName = {};

  function trackDisposable(item) {
    if (item && typeof item.dispose === 'function' && trackedDisposables.indexOf(item) === -1) {
      trackedDisposables.push(item);
    }
    return item;
  }

  function disposeTrackedResources() {
    for (var i = 0; i < trackedDisposables.length; i++) {
      var item = trackedDisposables[i];
      if (item && typeof item.dispose === 'function') {
        try { item.dispose(); } catch (_e) {}
      }
    }
    trackedDisposables = [];
    cachedTextures = {};
    cachedGeometries = {};
    registeredParts = [];
    partByName = {};
  }

  function clampNum(v, min, max) {
    return api.clamp(typeof v === 'number' && Number.isFinite(v) ? v : min, min, max);
  }

  function lerpNum(a, b, t) {
    return a + (b - a) * t;
  }

  function finiteNum(v, fallback) {
    return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  }

  function easeShot(p, easingName) {
    var x = clampNum(p, 0, 1);
    var name = String(easingName || 'easeInOutCubic');
    if (name === 'linear') return x;
    if (name === 'easeOut' || name === 'easeOutCubic') return api.easeOutCubic(x);
    if (name === 'easeOutQuart') return api.easeOutQuart(x);
    if (name === 'easeIn') return api.easeIn(x);
    return api.easeInOutCubic(x);
  }

  function getCachedGeometry(key, factoryFn) {
    if (cachedGeometries[key]) return cachedGeometries[key];
    var geo = factoryFn();
    cachedGeometries[key] = trackDisposable(geo);
    return geo;
  }

  function createCanvasTextureSafe(key, width, height, drawFn, opts) {
    if (cachedTextures[key]) return cachedTextures[key];
    if (typeof document === 'undefined' || !InternalThree.CanvasTexture) return null;
    try {
      var cvs = document.createElement('canvas');
      cvs.width = width;
      cvs.height = height;
      var c2d = cvs.getContext('2d');
      if (!c2d) return null;
      drawFn(c2d, width, height);
      var tex = new InternalThree.CanvasTexture(cvs);
      if (opts && opts.srgb && InternalThree.SRGBColorSpace) {
        tex.colorSpace = InternalThree.SRGBColorSpace;
      }
      if (opts && opts.repeat && tex.wrapS !== undefined) {
        tex.wrapS = InternalThree.RepeatWrapping || 1000;
        tex.wrapT = InternalThree.RepeatWrapping || 1000;
        if (tex.repeat && typeof tex.repeat.set === 'function') {
          tex.repeat.set(opts.repeat[0] || 1, opts.repeat[1] || 1);
        }
      }
      tex.needsUpdate = true;
      cachedTextures[key] = trackDisposable(tex);
      return tex;
    } catch (_e) {
      return null;
    }
  }

  function makeMaterial(MatCtor, params) {
    var Ctor = MatCtor || InternalThree.MeshStandardMaterial;
    var mat = new Ctor(params);
    return trackDisposable(mat);
  }

  function makeStandardOrPhysical(params) {
    var Ctor = InternalThree.MeshPhysicalMaterial || InternalThree.MeshStandardMaterial;
    return makeMaterial(Ctor, params);
  }

  function resolveColorInput(color, fallback) {
    if (color === undefined || color === null) return fallback;
    return color;
  }

  // =========================================================================
  // 1.1 api.three.studio(opts?)
  // =========================================================================
  var STUDIO_MOODS = {
    studio: {
      bgTop: '#141824',
      bgBottom: '#07080d',
      sky: '#dbeafe',
      groundFill: '#18181b',
      hemiIntensity: 0.48,
      keyColor: '#fff5e4',
      keyIntensity: 2.35,
      rimColor: '#60a5fa',
      rimIntensity: 0.95,
      floorColor: '#13161f',
      floorEdge: '#07080d',
      fogColor: '#090b10',
      roughness: 0.72,
      metalness: 0.16
    },
    night: {
      bgTop: '#060a18',
      bgBottom: '#020308',
      sky: '#93c5fd',
      groundFill: '#09090b',
      hemiIntensity: 0.36,
      keyColor: '#dbeafe',
      keyIntensity: 1.85,
      rimColor: '#38bdf8',
      rimIntensity: 1.35,
      floorColor: '#0c101b',
      floorEdge: '#020308',
      fogColor: '#04060f',
      roughness: 0.65,
      metalness: 0.22
    },
    golden: {
      bgTop: '#24150d',
      bgBottom: '#0b0706',
      sky: '#fde68a',
      groundFill: '#271c15',
      hemiIntensity: 0.5,
      keyColor: '#ffd699',
      keyIntensity: 2.6,
      rimColor: '#f59e0b',
      rimIntensity: 1.05,
      floorColor: '#1b120d',
      floorEdge: '#0b0706',
      fogColor: '#120b07',
      roughness: 0.7,
      metalness: 0.15
    },
    daylight: {
      bgTop: '#cde3f7',
      bgBottom: '#eef4fa',
      sky: '#ffffff',
      groundFill: '#64748b',
      hemiIntensity: 0.75,
      keyColor: '#fffdf7',
      keyIntensity: 2.45,
      rimColor: '#bae6fd',
      rimIntensity: 0.6,
      floorColor: '#cbd5e1',
      floorEdge: '#e2e8f0',
      fogColor: '#e5eef6',
      roughness: 0.82,
      metalness: 0.06
    },
    neon: {
      bgTop: '#140929',
      bgBottom: '#05030a',
      sky: '#c084fc',
      groundFill: '#0f0a1d',
      hemiIntensity: 0.42,
      keyColor: '#f8fafc',
      keyIntensity: 2.0,
      rimColor: '#22d3ee',
      rimIntensity: 1.65,
      floorColor: '#120d21',
      floorEdge: '#05030a',
      fogColor: '#090514',
      roughness: 0.56,
      metalness: 0.28
    }
  };

  function studio(opts) {
    if (!scene) {
      throw new Error('3D scene is not initialized.');
    }
    var o = opts || {};
    var moodKey = String(o.mood || 'studio').trim().toLowerCase();
    var preset = STUDIO_MOODS[moodKey] || STUDIO_MOODS.studio;
    var accentCol = resolveColorInput(o.accent, preset.rimColor);
    var radius = clampNum(finiteNum(o.radius, 12), 4, 40);

    var bgTex = createCanvasTextureSafe(
      'studio_bg_' + moodKey + '_' + String(o.background || ''),
      4,
      256,
      function(c2d, w, h) {
        var topC = typeof o.background === 'string' ? o.background : preset.bgTop;
        var grad = c2d.createLinearGradient(0, 0, 0, h);
        grad.addColorStop(0, topC);
        grad.addColorStop(0.65, preset.bgBottom);
        grad.addColorStop(1, preset.fogColor);
        c2d.fillStyle = grad;
        c2d.fillRect(0, 0, w, h);
      },
      { srgb: true }
    );

    if (bgTex) {
      scene.background = bgTex;
    } else if (InternalThree.Color) {
      scene.background = new InternalThree.Color(resolveColorInput(o.background, preset.bgTop));
    }

    if (o.fog !== false && InternalThree.Fog) {
      scene.fog = new InternalThree.Fog(preset.fogColor, radius * 0.72, radius * 1.9);
    }

    var envTexture = useRoomEnvFn ? useRoomEnvFn(finiteNum(o.envSigma, 0.04)) : null;

    var studioGroup = new InternalThree.Group();
    studioGroup.name = 'studio_rig';

    var fillLight = new InternalThree.HemisphereLight(
      preset.sky,
      preset.groundFill,
      preset.hemiIntensity
    );
    studioGroup.add(fillLight);

    var keyLight = new InternalThree.DirectionalLight(preset.keyColor, preset.keyIntensity);
    keyLight.position.set(4.2, 6.4, 4.6);
    keyLight.castShadow = true;
    if (keyLight.shadow) {
      if (keyLight.shadow.mapSize) {
        keyLight.shadow.mapSize.width = 1024;
        keyLight.shadow.mapSize.height = 1024;
      }
      if (keyLight.shadow.camera) {
        var shadowExtent = Math.min(6, Math.max(3.5, radius * 0.42));
        keyLight.shadow.camera.near = 0.5;
        keyLight.shadow.camera.far = 22;
        keyLight.shadow.camera.left = -shadowExtent;
        keyLight.shadow.camera.right = shadowExtent;
        keyLight.shadow.camera.top = shadowExtent;
        keyLight.shadow.camera.bottom = -shadowExtent;
      }
      keyLight.shadow.bias = -0.0005;
      if ('normalBias' in keyLight.shadow) {
        keyLight.shadow.normalBias = 0.02;
      }
    }
    studioGroup.add(keyLight);

    var rimLight = new InternalThree.DirectionalLight(accentCol, preset.rimIntensity);
    rimLight.position.set(-4.4, 3.2, -4.0);
    rimLight.castShadow = false;
    studioGroup.add(rimLight);

    var ground = null;
    if (o.ground !== false) {
      var groundGeo = getCachedGeometry('studio_ground_' + radius, function() {
        return new InternalThree.PlaneGeometry(radius * 2.6, radius * 2.6);
      });
      var groundMap = createCanvasTextureSafe(
        'studio_ground_tex_' + moodKey,
        256,
        256,
        function(c2d, w, h) {
          var cx = w * 0.5;
          var cy = h * 0.5;
          var g = c2d.createRadialGradient(cx, cy, w * 0.04, cx, cy, w * 0.5);
          g.addColorStop(0, preset.floorColor);
          g.addColorStop(0.55, preset.floorColor);
          g.addColorStop(1, preset.floorEdge);
          c2d.fillStyle = g;
          c2d.fillRect(0, 0, w, h);
        },
        { srgb: true }
      );
      var groundMat = makeMaterial(InternalThree.MeshStandardMaterial, {
        color: groundMap ? '#ffffff' : preset.floorColor,
        map: groundMap || null,
        roughness: preset.roughness,
        metalness: preset.metalness,
        envMapIntensity: 0.7
      });
      ground = new InternalThree.Mesh(groundGeo, groundMat);
      ground.name = 'studio_ground';
      ground.rotation.x = -Math.PI * 0.5;
      ground.position.y = 0;
      ground.receiveShadow = true;
      ground.castShadow = false;
      studioGroup.add(ground);
    }

    scene.add(studioGroup);

    return {
      mood: moodKey,
      group: studioGroup,
      keyLight: keyLight,
      fillLight: fillLight,
      rimLight: rimLight,
      ground: ground,
      fog: scene.fog || null,
      envTexture: envTexture
    };
  }

  // =========================================================================
  // 1.2 api.three.cameraShot & api.three.shotSequence (zero per-frame allocs)
  // =========================================================================
  var SHOT_PRESETS = {
    wide:          { dist: 5.4, fov: 44 },
    medium:        { dist: 3.7, fov: 38 },
    close:         { dist: 2.35, fov: 34 },
    'extreme-close': { dist: 1.55, fov: 30 },
    insert:        { dist: 1.95, fov: 32 }
  };

  var _camTargetVec = InternalThree.Vector3 ? new InternalThree.Vector3(0, 0.55, 0) : { x: 0, y: 0.55, z: 0, set: function(x,y,z){this.x=x;this.y=y;this.z=z;} };
  var _camPosOut = { x: 0, y: 1.6, z: 4.5, tx: 0, ty: 0.55, tz: 0, fov: 38, dist: 4.5, azimuth: 0, elevation: 0.24, p: 0 };
  var _blendOutA = { x: 0, y: 1.6, z: 4.5, tx: 0, ty: 0.55, tz: 0, fov: 38, dist: 4.5, azimuth: 0, elevation: 0.24, p: 0 };
  var _blendOutB = { x: 0, y: 1.6, z: 4.5, tx: 0, ty: 0.55, tz: 0, fov: 38, dist: 4.5, azimuth: 0, elevation: 0.24, p: 0 };

  function readTargetInto(target, outObj) {
    if (Array.isArray(target)) {
      outObj.tx = finiteNum(target[0], 0);
      outObj.ty = finiteNum(target[1], 0.55);
      outObj.tz = finiteNum(target[2], 0);
    } else if (target && typeof target === 'object') {
      outObj.tx = finiteNum(target.x, 0);
      outObj.ty = finiteNum(target.y, 0.55);
      outObj.tz = finiteNum(target.z, 0);
    } else {
      outObj.tx = 0;
      outObj.ty = 0.55;
      outObj.tz = 0;
    }
  }

  function evaluateShotPose(t, shot, outObj, camAspect) {
    var s = shot || {};
    var start = finiteNum(s.start, 0);
    var dur = Math.max(0.05, s.end !== undefined ? finiteNum(s.end, start + 3) - start : finiteNum(s.duration, 3));
    var localT = clampNum(t - start, 0, dur);
    var rawP = clampNum(localT / dur, 0, 1);
    var ep = easeShot(rawP, s.easing);

    var sizeKey = String(s.size || 'medium').trim().toLowerCase().replace(/[\s_]+/g, '-');
    var preset = SHOT_PRESETS[sizeKey] || SHOT_PRESETS.medium;
    var move = String(s.move || 'creep').trim().toLowerCase().replace(/[\s_]+/g, '-');

    var boundingRadius = Math.max(0.25, finiteNum(s.boundingRadius, 1.0));
    var minSafeDist = Math.max(0.6, boundingRadius * 1.25);
    var aspectAdjust = camAspect > 0 && camAspect < 0.85 ? 1.18 : 1.0;

    var baseDist = s.distance !== undefined
      ? finiteNum(s.distance, preset.dist)
      : (s.radius !== undefined ? finiteNum(s.radius, preset.dist) : preset.dist * Math.max(0.85, boundingRadius) * aspectAdjust);
    baseDist = Math.max(minSafeDist, baseDist);

    var baseFov = clampNum(finiteNum(s.fov, preset.fov), 18, 75);
    var azimuth = finiteNum(s.angle !== undefined ? s.angle : s.azimuth, 0.42);
    var elevation = clampNum(finiteNum(s.elevation !== undefined ? s.elevation : s.pitch, 0.24), -0.35, 1.25);

    var dist = baseDist;
    var fov = baseFov;
    var rollRad = clampNum(finiteNum(s.roll, 0), -12, 12) * (Math.PI / 180);

    if (move === 'orbit') {
      var orbRad = finiteNum(s.orbitDegrees, 52) * (Math.PI / 180);
      azimuth += (ep - 0.5) * orbRad;
      elevation += Math.sin(ep * Math.PI) * 0.05;
    } else if (move === 'push-in' || move === 'zoom-in') {
      dist = baseDist * lerpNum(1.16, 0.82, ep);
      fov = baseFov - ep * 2.5;
    } else if (move === 'pull-out' || move === 'zoom-out') {
      dist = baseDist * lerpNum(0.84, 1.24, ep);
      fov = baseFov + ep * 2.0;
    } else if (move === 'pan-left') {
      azimuth += lerpNum(0.32, -0.32, ep);
    } else if (move === 'pan-right' || move === 'pan') {
      azimuth += lerpNum(-0.32, 0.32, ep);
    } else if (move === 'crane-up') {
      elevation = clampNum(elevation + lerpNum(-0.14, 0.28, ep), -0.25, 1.3);
      dist = baseDist * lerpNum(0.95, 1.08, ep);
    } else if (move === 'crane-down') {
      elevation = clampNum(elevation + lerpNum(0.28, -0.1, ep), -0.25, 1.3);
      dist = baseDist * lerpNum(1.06, 0.94, ep);
    } else if (move === 'whip') {
      var whipP = clampNum(localT / Math.min(0.45, dur * 0.42), 0, 1);
      var whipSettle = 1 - api.easeOutCubic(whipP);
      azimuth += whipSettle * 0.85 + rawP * 0.14;
      dist = baseDist * (1 + whipSettle * 0.18);
    } else if (move === 'handheld') {
      var amp = clampNum(finiteNum(s.handheldAmount, 1.0), 0, 3);
      var seed = finiteNum(s.seed, 17);
      var pushPct = lerpNum(1.04, 0.9, ep);
      dist = baseDist * pushPct;
      azimuth += (Math.sin(t * 1.85 + seed) * 0.035 + api.noise1D(t * 2.3 + seed) * 0.025) * amp;
      elevation = clampNum(elevation + (Math.cos(t * 1.55 + seed * 0.7) * 0.025) * amp, -0.25, 1.25);
      rollRad += Math.sin(t * 2.1 + seed) * 0.015 * amp;
    } else if (move === 'creep') {
      dist = baseDist * lerpNum(1.03, 0.95, ep);
      azimuth += lerpNum(-0.08, 0.08, ep);
    }

    dist = Math.max(minSafeDist, dist);
    readTargetInto(s.target, outObj);

    if (move === 'handheld') {
      var ampT = clampNum(finiteNum(s.handheldAmount, 1.0), 0, 3);
      var seedT = finiteNum(s.seed, 17);
      outObj.tx += Math.sin(t * 2.4 + seedT) * 0.022 * ampT;
      outObj.ty += Math.cos(t * 2.0 + seedT) * 0.016 * ampT;
    }

    var cosEl = Math.cos(elevation);
    outObj.x = outObj.tx + Math.sin(azimuth) * cosEl * dist;
    outObj.y = outObj.ty + Math.sin(elevation) * dist;
    outObj.z = outObj.tz + Math.cos(azimuth) * cosEl * dist;
    outObj.fov = fov;
    outObj.dist = dist;
    outObj.azimuth = azimuth;
    outObj.elevation = elevation;
    outObj.p = rawP;
    outObj.rollRad = rollRad;
    outObj.minSafeDist = minSafeDist;
    return outObj;
  }

  function applyPoseToCamera(pose) {
    if (!camera) return;
    if (camera.position && typeof camera.position.set === 'function') {
      camera.position.set(pose.x, pose.y, pose.z);
    }
    if (typeof camera.fov === 'number' && Math.abs(camera.fov - pose.fov) > 0.01) {
      camera.fov = pose.fov;
      if (typeof camera.updateProjectionMatrix === 'function') {
        camera.updateProjectionMatrix();
      }
    }
    _camTargetVec.set(pose.tx, pose.ty, pose.tz);
    if (typeof camera.lookAt === 'function') {
      camera.lookAt(_camTargetVec);
    }
    if (pose.rollRad && camera.rotation) {
      camera.rotation.z += pose.rollRad;
    }
  }

  function cameraShot(t, shot) {
    var aspect = camera && typeof camera.aspect === 'number' ? camera.aspect : 0.5625;
    evaluateShotPose(t, shot, _camPosOut, aspect);
    applyPoseToCamera(_camPosOut);
    return {
      progress: _camPosOut.p,
      distance: _camPosOut.dist,
      fov: _camPosOut.fov,
      azimuth: _camPosOut.azimuth,
      elevation: _camPosOut.elevation
    };
  }

  var MIN_SHOT_DURATION = 0.6;

  function normalizeShotWindows(shots) {
    if (!Array.isArray(shots) || shots.length === 0) return [];
    var out = [];
    var cursor = 0;
    for (var i = 0; i < shots.length; i++) {
      var raw = shots[i] || {};
      var hasExplicitStart = typeof raw.start === 'number' && Number.isFinite(raw.start);
      var hasExplicitEnd = typeof raw.end === 'number' && Number.isFinite(raw.end);
      var sStart = hasExplicitStart ? Math.max(cursor, raw.start) : cursor;
      var rawDur = hasExplicitEnd
        ? raw.end - sStart
        : finiteNum(raw.duration, 2.5);
      var clampedDur = Math.max(MIN_SHOT_DURATION, rawDur);
      var sEnd = sStart + clampedDur;
      cursor = sEnd;
      out.push(Object.assign({}, raw, { start: sStart, end: sEnd, duration: clampedDur }));
    }
    return out;
  }

  function shotSequence(t, shots, opts) {
    var normalized = normalizeShotWindows(shots);
    if (normalized.length === 0) {
      return cameraShot(t, opts || {});
    }
    var o = opts || {};
    var aspect = camera && typeof camera.aspect === 'number' ? camera.aspect : 0.5625;
    var activeIdx = normalized.length - 1;
    for (var i = 0; i < normalized.length; i++) {
      if (t < normalized[i].end - 1e-6 || i === normalized.length - 1) {
        activeIdx = i;
        break;
      }
    }
    var cur = normalized[activeIdx];
    evaluateShotPose(t, cur, _camPosOut, aspect);

    var trans = String(cur.transition || o.transition || 'cut').toLowerCase();
    var blendDur = clampNum(finiteNum(cur.blendDuration, finiteNum(o.blendDuration, 0.35)), 0.05, (cur.duration || 1) * 0.45);
    var intoCur = t - cur.start;

    if (activeIdx > 0 && trans === 'blend' && intoCur >= 0 && intoCur < blendDur) {
      var prev = normalized[activeIdx - 1];
      evaluateShotPose(prev.end, prev, _blendOutA, aspect);
      evaluateShotPose(t, cur, _blendOutB, aspect);
      var w = api.easeInOutCubic(clampNum(intoCur / blendDur, 0, 1));
      _camPosOut.x = lerpNum(_blendOutA.x, _blendOutB.x, w);
      _camPosOut.y = lerpNum(_blendOutA.y, _blendOutB.y, w);
      _camPosOut.z = lerpNum(_blendOutA.z, _blendOutB.z, w);
      _camPosOut.tx = lerpNum(_blendOutA.tx, _blendOutB.tx, w);
      _camPosOut.ty = lerpNum(_blendOutA.ty, _blendOutB.ty, w);
      _camPosOut.tz = lerpNum(_blendOutA.tz, _blendOutB.tz, w);
      _camPosOut.fov = lerpNum(_blendOutA.fov, _blendOutB.fov, w);

      // Re-clamp blended distance strictly outside object bounding sphere
      var dx = _camPosOut.x - _camPosOut.tx;
      var dy = _camPosOut.y - _camPosOut.ty;
      var dz = _camPosOut.z - _camPosOut.tz;
      var curDist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      var minD = Math.max(_blendOutA.minSafeDist || 0.6, _blendOutB.minSafeDist || 0.6);
      if (curDist < minD && curDist > 1e-5) {
        var scale = minD / curDist;
        _camPosOut.x = _camPosOut.tx + dx * scale;
        _camPosOut.y = _camPosOut.ty + dy * scale;
        _camPosOut.z = _camPosOut.tz + dz * scale;
        _camPosOut.dist = minD;
      } else {
        _camPosOut.dist = curDist;
      }
    }

    applyPoseToCamera(_camPosOut);
    return {
      shotIndex: activeIdx,
      progress: _camPosOut.p,
      distance: _camPosOut.dist,
      fov: _camPosOut.fov,
      azimuth: _camPosOut.azimuth,
      elevation: _camPosOut.elevation
    };
  }
  shotSequence.normalize = normalizeShotWindows;
  shotSequence.MIN_SHOT_DURATION = MIN_SHOT_DURATION;

  // =========================================================================
  // 1.3 api.three.materials
  // =========================================================================
  var materials = {
    glossPaint: function(color, opts) {
      var o = opts || {};
      return makeStandardOrPhysical(Object.assign({
        color: resolveColorInput(color, '#e11d48'),
        metalness: 0.25,
        roughness: 0.12,
        clearcoat: 1.0,
        clearcoatRoughness: 0.06,
        envMapIntensity: 1.45
      }, o));
    },
    brushedMetal: function(color, opts) {
      var o = opts || {};
      var grainTex = createCanvasTextureSafe(
        'brushed_metal_grain',
        128,
        128,
        function(c2d, w, h) {
          c2d.fillStyle = '#808080';
          c2d.fillRect(0, 0, w, h);
          var rng = api.createRng(4049);
          for (var y = 0; y < h; y++) {
            var v = Math.floor(105 + rng() * 50);
            c2d.fillStyle = 'rgb(' + v + ',' + v + ',' + v + ')';
            c2d.fillRect(0, y, w, 1);
          }
        },
        { repeat: [2, 2] }
      );
      return makeMaterial(InternalThree.MeshStandardMaterial, Object.assign({
        color: resolveColorInput(color, '#cbd5e1'),
        metalness: 0.88,
        roughness: 0.3,
        roughnessMap: grainTex || null,
        bumpMap: grainTex || null,
        bumpScale: grainTex ? 0.012 : 0,
        envMapIntensity: 1.3
      }, o));
    },
    chrome: function(opts) {
      var o = opts || {};
      return makeMaterial(InternalThree.MeshStandardMaterial, Object.assign({
        color: resolveColorInput(o.color, '#f1f5f9'),
        metalness: 0.98,
        roughness: 0.06,
        envMapIntensity: 1.6
      }, o));
    },
    glass: function(opts) {
      var o = opts || {};
      return makeStandardOrPhysical(Object.assign({
        color: resolveColorInput(o.color, '#dbeafe'),
        metalness: 0.05,
        roughness: 0.06,
        transparent: true,
        opacity: finiteNum(o.opacity, 0.36),
        transmission: 0.78,
        ior: 1.5,
        reflectivity: 0.9,
        clearcoat: 1.0
      }, o));
    },
    rubber: function(opts) {
      var o = opts || {};
      return makeMaterial(InternalThree.MeshStandardMaterial, Object.assign({
        color: resolveColorInput(o.color, '#18181b'),
        metalness: 0.04,
        roughness: 0.88,
        envMapIntensity: 0.38
      }, o));
    },
    matte: function(color, opts) {
      var o = opts || {};
      return makeMaterial(InternalThree.MeshStandardMaterial, Object.assign({
        color: resolveColorInput(color, '#334155'),
        metalness: 0.05,
        roughness: 0.8,
        envMapIntensity: 0.5
      }, o));
    },
    plastic: function(color, opts) {
      var o = opts || {};
      return makeMaterial(InternalThree.MeshStandardMaterial, Object.assign({
        color: resolveColorInput(color, '#e2e8f0'),
        metalness: 0.06,
        roughness: 0.34,
        envMapIntensity: 0.95
      }, o));
    },
    emissive: function(color, intensity) {
      var c = resolveColorInput(color, '#38bdf8');
      return makeMaterial(InternalThree.MeshStandardMaterial, {
        color: c,
        emissive: c,
        emissiveIntensity: finiteNum(intensity, 2.2),
        roughness: 0.22,
        metalness: 0.1
      });
    },
    wireframeHologram: function(color, opts) {
      var o = opts || {};
      var c = resolveColorInput(color, '#38bdf8');
      var Ctor = InternalThree.MeshBasicMaterial || InternalThree.MeshStandardMaterial;
      return makeMaterial(Ctor, Object.assign({
        color: c,
        wireframe: true,
        transparent: true,
        opacity: finiteNum(o.opacity, 0.72)
      }, o));
    }
  };

  // =========================================================================
  // 1.4 api.three.build
  // =========================================================================
  function resolveMeshMaterial(opts, defaultColor) {
    if (opts && opts.material) return opts.material;
    return materials.plastic(opts && opts.color !== undefined ? opts.color : (defaultColor || '#94a3b8'));
  }

  function configureBuiltObject(obj, opts) {
    var o = opts || {};
    if (o.name) obj.name = String(o.name);
    if (typeof obj.traverse === 'function') {
      obj.traverse(function(child) {
        if (child && child.isMesh) {
          child.castShadow = o.castShadow !== false;
          child.receiveShadow = o.receiveShadow !== false;
        }
      });
    } else if (obj.isMesh) {
      obj.castShadow = o.castShadow !== false;
      obj.receiveShadow = o.receiveShadow !== false;
    }
    if (Array.isArray(o.position) && obj.position && typeof obj.position.set === 'function') {
      obj.position.set(finiteNum(o.position[0], 0), finiteNum(o.position[1], 0), finiteNum(o.position[2], 0));
    }
    if (Array.isArray(o.rotation) && obj.rotation && typeof obj.rotation.set === 'function') {
      obj.rotation.set(finiteNum(o.rotation[0], 0), finiteNum(o.rotation[1], 0), finiteNum(o.rotation[2], 0));
    }
    return obj;
  }

  function toVec2List(points) {
    var out = [];
    if (!Array.isArray(points)) return out;
    for (var i = 0; i < points.length; i++) {
      var pt = points[i];
      if (Array.isArray(pt)) {
        out.push(new InternalThree.Vector2(finiteNum(pt[0], 0), finiteNum(pt[1], 0)));
      } else if (pt && typeof pt === 'object') {
        out.push(new InternalThree.Vector2(finiteNum(pt.x, 0), finiteNum(pt.y, 0)));
      }
    }
    return out;
  }

  function toVec3List(points) {
    var out = [];
    if (!Array.isArray(points)) return out;
    for (var i = 0; i < points.length; i++) {
      var pt = points[i];
      if (Array.isArray(pt)) {
        out.push(new InternalThree.Vector3(finiteNum(pt[0], 0), finiteNum(pt[1], 0), finiteNum(pt[2], 0)));
      } else if (pt && typeof pt === 'object') {
        out.push(new InternalThree.Vector3(finiteNum(pt.x, 0), finiteNum(pt.y, 0), finiteNum(pt.z, 0)));
      }
    }
    return out;
  }

  var build = {
    roundedBox: function(w, h, d, radius, opts) {
      var bw = Math.max(0.01, finiteNum(w, 1));
      var bh = Math.max(0.01, finiteNum(h, 1));
      var bd = Math.max(0.01, finiteNum(d, 1));
      var rad = clampNum(finiteNum(radius, Math.min(bw, bh, bd) * 0.12), 0, Math.min(bw, bh, bd) * 0.45);
      var segs = opts && typeof opts.segments === 'number' ? Math.max(1, Math.round(opts.segments)) : 4;
      var key = 'rbox_' + bw + '_' + bh + '_' + bd + '_' + rad + '_' + segs;
      var geo = getCachedGeometry(key, function() {
        if (typeof InternalThree.RoundedBoxGeometry === 'function') {
          return new InternalThree.RoundedBoxGeometry(bw, bh, bd, segs, rad);
        }
        return new InternalThree.BoxGeometry(bw, bh, bd);
      });
      var mesh = new InternalThree.Mesh(geo, resolveMeshMaterial(opts));
      return configureBuiltObject(mesh, opts);
    },
    lathe: function(profilePoints, opts) {
      var o = opts || {};
      var segs = Math.max(8, Math.round(finiteNum(o.segments, 32)));
      var vec2s = toVec2List(profilePoints);
      if (vec2s.length < 2) {
        vec2s = [new InternalThree.Vector2(0.01, 0), new InternalThree.Vector2(0.5, 0.5), new InternalThree.Vector2(0.01, 1)];
      }
      var geo = trackDisposable(new InternalThree.LatheGeometry(vec2s, segs));
      var mesh = new InternalThree.Mesh(geo, resolveMeshMaterial(o));
      return configureBuiltObject(mesh, o);
    },
    extrudeShape: function(points, depth, bevel, opts) {
      var o = opts || {};
      var pts = toVec2List(points);
      var shape = new InternalThree.Shape(pts);
      var d = Math.max(0.01, finiteNum(depth, 0.25));
      var useBevel = Boolean(bevel);
      var bevelThick = typeof bevel === 'number' ? bevel : (useBevel ? Math.min(0.04, d * 0.18) : 0);
      var geo = trackDisposable(new InternalThree.ExtrudeGeometry(shape, {
        depth: d,
        bevelEnabled: useBevel,
        bevelThickness: bevelThick,
        bevelSize: bevelThick * 0.85,
        bevelSegments: useBevel ? 3 : 0
      }));
      if (o.center !== false && typeof geo.center === 'function') {
        geo.center();
      }
      var mesh = new InternalThree.Mesh(geo, resolveMeshMaterial(o));
      return configureBuiltObject(mesh, o);
    },
    cylinderAxis: function(r, h, opts) {
      var o = opts || {};
      var radTop = Math.max(0.005, finiteNum(o.radiusTop !== undefined ? o.radiusTop : r, 0.5));
      var radBottom = Math.max(0.005, finiteNum(o.radiusBottom !== undefined ? o.radiusBottom : r, radTop));
      var height = Math.max(0.01, finiteNum(h, 1));
      var segs = Math.max(8, Math.round(finiteNum(o.segments, 28)));
      var axis = String(o.axis || 'y').toLowerCase();
      var key = 'cyl_' + radTop + '_' + radBottom + '_' + height + '_' + segs + '_' + axis;
      var geo = getCachedGeometry(key, function() {
        var g = new InternalThree.CylinderGeometry(radTop, radBottom, height, segs);
        if (axis === 'x' && typeof g.rotateZ === 'function') g.rotateZ(Math.PI * 0.5);
        else if (axis === 'z' && typeof g.rotateX === 'function') g.rotateX(Math.PI * 0.5);
        return g;
      });
      var mesh = new InternalThree.Mesh(geo, resolveMeshMaterial(o));
      return configureBuiltObject(mesh, o);
    },
    wheel: function(opts) {
      var o = opts || {};
      var radius = Math.max(0.08, finiteNum(o.radius, 0.36));
      var width = Math.max(0.05, finiteNum(o.width, 0.22));
      var spokeCount = Math.max(3, Math.min(12, Math.round(finiteNum(o.spokes, 5))));
      var group = new InternalThree.Group();
      group.name = o.name ? String(o.name) : 'wheel';

      var tireMat = o.tireMaterial || materials.rubber();
      var rimMat = o.rimMaterial || materials.chrome();
      var hubMat = o.hubMaterial || materials.brushedMetal('#94a3b8');

      var tireGeo = getCachedGeometry('wheel_tire_' + radius + '_' + width, function() {
        var g = new InternalThree.CylinderGeometry(radius, radius, width, 32);
        if (typeof g.rotateZ === 'function') g.rotateZ(Math.PI * 0.5);
        return g;
      });
      var tire = new InternalThree.Mesh(tireGeo, tireMat);
      group.add(tire);

      var rimR = radius * 0.68;
      var rimGeo = getCachedGeometry('wheel_rim_' + rimR + '_' + width, function() {
        var g = new InternalThree.CylinderGeometry(rimR, rimR, width * 1.03, 28);
        if (typeof g.rotateZ === 'function') g.rotateZ(Math.PI * 0.5);
        return g;
      });
      var rim = new InternalThree.Mesh(rimGeo, rimMat);
      group.add(rim);

      var spokeGeo = getCachedGeometry('wheel_spoke_' + rimR + '_' + width, function() {
        return new InternalThree.BoxGeometry(width * 1.05, rimR * 0.86, rimR * 0.14);
      });
      for (var s = 0; s < spokeCount; s++) {
        var spoke = new InternalThree.Mesh(spokeGeo, hubMat);
        spoke.rotation.x = (s / spokeCount) * Math.PI;
        group.add(spoke);
      }

      var capGeo = getCachedGeometry('wheel_cap_' + rimR + '_' + width, function() {
        var g = new InternalThree.CylinderGeometry(rimR * 0.24, rimR * 0.24, width * 1.09, 16);
        if (typeof g.rotateZ === 'function') g.rotateZ(Math.PI * 0.5);
        return g;
      });
      var cap = new InternalThree.Mesh(capGeo, rimMat);
      group.add(cap);

      return configureBuiltObject(group, o);
    },
    disc: function(r, h, opts) {
      var rad = Math.max(0.01, finiteNum(r, 0.5));
      var height = Math.max(0.005, finiteNum(h, rad * 0.12));
      return build.cylinderAxis(rad, height, opts);
    },
    ring: function(innerR, outerR, h, opts) {
      var o = opts || {};
      var rOut = Math.max(0.02, finiteNum(outerR, 0.6));
      var rIn = clampNum(finiteNum(innerR, rOut * 0.55), 0.005, rOut * 0.94);
      var height = Math.max(0.008, finiteNum(h, 0.1));
      var key = 'ring_' + rIn + '_' + rOut + '_' + height;
      var geo = getCachedGeometry(key, function() {
        if (typeof InternalThree.Shape === 'function' && typeof InternalThree.ExtrudeGeometry === 'function') {
          var shape = new InternalThree.Shape();
          shape.absarc(0, 0, rOut, 0, Math.PI * 2, false);
          var hole = new InternalThree.Path();
          hole.absarc(0, 0, rIn, 0, Math.PI * 2, true);
          shape.holes.push(hole);
          var g = new InternalThree.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, curveSegments: 32 });
          if (typeof g.rotateX === 'function') g.rotateX(-Math.PI * 0.5);
          if (typeof g.center === 'function') g.center();
          return g;
        }
        return new InternalThree.TorusGeometry((rOut + rIn) * 0.5, (rOut - rIn) * 0.5, 16, 32);
      });
      var mesh = new InternalThree.Mesh(geo, resolveMeshMaterial(o));
      return configureBuiltObject(mesh, o);
    },
    tubePath: function(points, radius, opts) {
      var o = opts || {};
      var vecs = toVec3List(points);
      if (vecs.length < 2) {
        vecs = [new InternalThree.Vector3(0, 0, 0), new InternalThree.Vector3(0, 1, 0)];
      }
      var curve = new InternalThree.CatmullRomCurve3(vecs, Boolean(o.closed));
      var tubSegs = Math.max(8, Math.round(finiteNum(o.tubularSegments, 32)));
      var radSegs = Math.max(6, Math.round(finiteNum(o.radialSegments, 12)));
      var rad = Math.max(0.005, finiteNum(radius, 0.04));
      var geo = trackDisposable(new InternalThree.TubeGeometry(curve, tubSegs, rad, radSegs, Boolean(o.closed)));
      var mesh = new InternalThree.Mesh(geo, resolveMeshMaterial(o));
      return configureBuiltObject(mesh, o);
    },
    scatter: function(count, seed, bounds, factory) {
      var total = Math.max(0, Math.min(200, Math.round(finiteNum(count, 12))));
      var rng = api.createRng(finiteNum(seed, 101));
      var group = new InternalThree.Group();
      group.name = 'scatter_group';
      var b = bounds || {};
      var xr = Array.isArray(b.x) ? b.x : [-(finiteNum(b.width, 6) * 0.5), finiteNum(b.width, 6) * 0.5];
      var yr = Array.isArray(b.y) ? b.y : [0.08, Math.max(0.12, finiteNum(b.height, 0.8))];
      var zr = Array.isArray(b.z) ? b.z : [-(finiteNum(b.depth, 6) * 0.5), finiteNum(b.depth, 6) * 0.5];

      var sharedGeo = typeof factory !== 'function'
        ? getCachedGeometry('scatter_box_unit', function() { return new InternalThree.BoxGeometry(0.18, 0.18, 0.18); })
        : null;
      var sharedMat = typeof factory !== 'function'
        ? materials.matte('#475569')
        : null;

      for (var i = 0; i < total; i++) {
        var obj = typeof factory === 'function'
          ? factory(i, rng, publicThree)
          : new InternalThree.Mesh(sharedGeo, sharedMat);
        if (!obj) continue;
        if (obj.position && typeof obj.position.set === 'function') {
          obj.position.set(
            lerpNum(xr[0], xr[1], rng()),
            lerpNum(yr[0], yr[1], rng()),
            lerpNum(zr[0], zr[1], rng())
          );
        }
        if (obj.rotation && typeof obj.rotation.set === 'function') {
          obj.rotation.set(rng() * 0.3, rng() * Math.PI * 2, rng() * 0.3);
        }
        var s = 0.65 + rng() * 0.7;
        if (obj.scale && typeof obj.scale.setScalar === 'function') {
          obj.scale.setScalar(s);
        } else if (obj.scale && typeof obj.scale.set === 'function') {
          obj.scale.set(s, s, s);
        }
        group.add(obj);
      }
      return group;
    },
    gridFloor: function(opts) {
      var o = opts || {};
      var size = clampNum(finiteNum(o.size, 20), 4, 80);
      var divisions = Math.max(4, Math.min(80, Math.round(finiteNum(o.divisions, 24))));
      var group = new InternalThree.Group();
      group.name = o.name ? String(o.name) : 'grid_floor';

      var baseGeo = getCachedGeometry('grid_plane_' + size, function() {
        return new InternalThree.PlaneGeometry(size, size);
      });
      var baseMat = materials.matte(resolveColorInput(o.baseColor, '#0f121a'));
      var baseMesh = new InternalThree.Mesh(baseGeo, baseMat);
      baseMesh.rotation.x = -Math.PI * 0.5;
      baseMesh.receiveShadow = true;
      baseMesh.castShadow = false;
      group.add(baseMesh);

      if (typeof InternalThree.GridHelper === 'function') {
        var grid = new InternalThree.GridHelper(
          size,
          divisions,
          resolveColorInput(o.accentColor, '#3b82f6'),
          resolveColorInput(o.lineColor, '#1e293b')
        );
        grid.position.y = 0.004;
        if (grid.material) {
          grid.material.transparent = true;
          grid.material.opacity = finiteNum(o.opacity, 0.35);
          trackDisposable(grid.material);
        }
        if (grid.geometry) trackDisposable(grid.geometry);
        group.add(grid);
      }
      return configureBuiltObject(group, Object.assign({ castShadow: false }, o));
    }
  };

  // =========================================================================
  // 1.5 api.three.parts
  // =========================================================================
  var parts = {
    register: function(name, object3D, opts) {
      var key = String(name || ('part_' + (registeredParts.length + 1)));
      if (!object3D) return null;
      var o = opts || {};
      object3D.name = key;
      var bx = object3D.position ? finiteNum(object3D.position.x, 0) : 0;
      var by = object3D.position ? finiteNum(object3D.position.y, 0) : 0;
      var bz = object3D.position ? finiteNum(object3D.position.z, 0) : 0;
      var rx = object3D.rotation ? finiteNum(object3D.rotation.x, 0) : 0;
      var ry = object3D.rotation ? finiteNum(object3D.rotation.y, 0) : 0;
      var rz = object3D.rotation ? finiteNum(object3D.rotation.z, 0) : 0;
      var sx = object3D.scale ? finiteNum(object3D.scale.x, 1) : 1;
      var sy = object3D.scale ? finiteNum(object3D.scale.y, 1) : 1;
      var sz = object3D.scale ? finiteNum(object3D.scale.z, 1) : 1;

      var ev = Array.isArray(o.explodeVector) ? o.explodeVector : [0, 0.5, 0];
      var rv = Array.isArray(o.rotate) ? o.rotate : [0, 0, 0];
      var entry = {
        name: key,
        object: object3D,
        basePos: [bx, by, bz],
        baseRot: [rx, ry, rz],
        baseScale: [sx, sy, sz],
        explodeVector: [finiteNum(ev[0], 0), finiteNum(ev[1], 0), finiteNum(ev[2], 0)],
        rotate: [finiteNum(rv[0], 0), finiteNum(rv[1], 0), finiteNum(rv[2], 0)],
        delay: clampNum(finiteNum(o.delay, registeredParts.length * 0.06), 0, 0.72),
        savedMaterials: null
      };

      if (partByName[key]) {
        for (var i = 0; i < registeredParts.length; i++) {
          if (registeredParts[i].name === key) {
            registeredParts[i] = entry;
            break;
          }
        }
      } else {
        registeredParts.push(entry);
      }
      partByName[key] = entry;
      return object3D;
    },
    explode: function(amount) {
      var amt = clampNum(finiteNum(amount, 0), 0, 1);
      for (var i = 0; i < registeredParts.length; i++) {
        var p = registeredParts[i];
        var localP = 0;
        if (amt <= 0) {
          localP = 0;
        } else if (amt >= 1) {
          localP = 1;
        } else {
          var span = Math.max(0.15, 1 - p.delay);
          localP = api.easeInOutCubic(clampNum((amt - p.delay) / span, 0, 1));
        }

        var obj = p.object;
        if (obj.position && typeof obj.position.set === 'function') {
          obj.position.set(
            p.basePos[0] + p.explodeVector[0] * localP,
            p.basePos[1] + p.explodeVector[1] * localP,
            p.basePos[2] + p.explodeVector[2] * localP
          );
        }
        if (obj.rotation && typeof obj.rotation.set === 'function') {
          obj.rotation.set(
            p.baseRot[0] + p.rotate[0] * localP,
            p.baseRot[1] + p.rotate[1] * localP,
            p.baseRot[2] + p.rotate[2] * localP
          );
        }
      }
      return amt;
    },
    highlight: function(name, t, opts) {
      var o = opts || {};
      var activeName = name ? String(name) : '';
      var intensity = activeName ? finiteNum(o.intensity, 0.45) * (0.7 + 0.3 * Math.sin(finiteNum(t, 0) * 5.2)) : 0;
      for (var i = 0; i < registeredParts.length; i++) {
        var entry = registeredParts[i];
        var isTarget = Boolean(activeName && entry.name === activeName);
        if (entry.object && typeof entry.object.traverse === 'function') {
          entry.object.traverse(function(child) {
            if (child && child.material && typeof child.material.emissiveIntensity === 'number') {
              if (child.__jexraOrigEmissive === undefined) {
                child.__jexraOrigEmissive = child.material.emissiveIntensity;
              }
              child.material.emissiveIntensity = isTarget
                ? Math.max(child.__jexraOrigEmissive, intensity)
                : child.__jexraOrigEmissive;
            }
          });
        }
      }
    },
    get: function(name) {
      var entry = partByName[String(name || '')];
      return entry ? entry.object : null;
    },
    list: function() {
      var names = [];
      for (var i = 0; i < registeredParts.length; i++) {
        names.push(registeredParts[i].name);
      }
      return names;
    },
    reset: function() {
      parts.explode(0);
    }
  };

  // =========================================================================
  // 1.6 api.three.budget & api.three.stats
  // =========================================================================
  function countGeometryTriangles(geometry) {
    if (!geometry) return 0;
    if (geometry.index && typeof geometry.index.count === 'number') {
      return Math.floor(geometry.index.count / 3);
    }
    var posAttr = geometry.attributes && geometry.attributes.position;
    if (posAttr && typeof posAttr.count === 'number') {
      return Math.floor(posAttr.count / 3);
    }
    return 0;
  }

  function stats() {
    var triangles = 0;
    var meshes = 0;
    var lights = 0;
    var shadowLights = 0;
    if (scene && typeof scene.traverse === 'function') {
      scene.traverse(function(obj) {
        if (!obj || obj.visible === false) return;
        if (obj.isMesh || obj.isLine || obj.isPoints) {
          meshes += 1;
          triangles += countGeometryTriangles(obj.geometry);
        }
        if (obj.isLight) {
          lights += 1;
          if (obj.castShadow) shadowLights += 1;
        }
      });
    }
    var rendererInfo = getRendererInfoFn ? getRendererInfoFn() : null;
    var renderedCalls = rendererInfo && typeof rendererInfo.calls === 'number' ? rendererInfo.calls : 0;
    var renderedTris = rendererInfo && typeof rendererInfo.triangles === 'number' ? rendererInfo.triangles : 0;
    return {
      triangles: Math.max(triangles, renderedTris),
      drawCalls: Math.max(meshes, renderedCalls),
      meshes: meshes,
      lights: lights,
      shadowLights: shadowLights
    };
  }

  function budget(opts) {
    var o = opts || {};
    var maxTriangles = Math.max(100, finiteNum(o.maxTriangles, 150000));
    var maxDrawCalls = Math.max(1, finiteNum(o.maxDrawCalls, 300));
    var maxShadowLights = Math.max(0, finiteNum(o.maxShadowLights, 4));
    var s = stats();
    var exceeded = [];
    if (s.triangles > maxTriangles) {
      exceeded.push(s.triangles + ' triangles (limit ' + maxTriangles + ')');
    }
    if (s.drawCalls > maxDrawCalls) {
      exceeded.push(s.drawCalls + ' draw calls (limit ' + maxDrawCalls + ')');
    }
    if (s.shadowLights > maxShadowLights) {
      exceeded.push(s.shadowLights + ' shadow lights (limit ' + maxShadowLights + ')');
    }
    if (exceeded.length > 0) {
      throw new Error('3D scene too heavy: ' + exceeded.join(', '));
    }
    return Object.assign({ ok: true }, s);
  }

  // =========================================================================
  // 1.75 api.three.humanoid (procedural low-poly rig + deterministic poses)
  // =========================================================================
  var HUMANOID_PROPORTIONS = {
    adult: {
      hipY: 0.88,
      pelvisW: 0.24,
      pelvisH: 0.12,
      pelvisD: 0.15,
      spineY: 0.04,
      torsoW: 0.29,
      torsoH: 0.42,
      torsoD: 0.17,
      neckBaseY: 0.47,
      neckR: 0.055,
      neckLen: 0.08,
      headR: 0.135,
      headScaleY: 1.08,
      shoulderX: 0.20,
      shoulderY: 0.41,
      upperArmR: 0.046,
      upperArmLen: 0.27,
      lowerArmR: 0.038,
      lowerArmLen: 0.25,
      handW: 0.065,
      handH: 0.09,
      handD: 0.045,
      hipX: 0.095,
      upperLegR: 0.062,
      upperLegLen: 0.41,
      lowerLegR: 0.048,
      lowerLegLen: 0.41,
      footW: 0.095,
      footH: 0.06,
      footD: 0.18
    },
    child: {
      hipY: 0.54,
      pelvisW: 0.19,
      pelvisH: 0.10,
      pelvisD: 0.13,
      spineY: 0.03,
      torsoW: 0.23,
      torsoH: 0.30,
      torsoD: 0.14,
      neckBaseY: 0.33,
      neckR: 0.046,
      neckLen: 0.05,
      headR: 0.145,
      headScaleY: 1.06,
      shoulderX: 0.155,
      shoulderY: 0.28,
      upperArmR: 0.038,
      upperArmLen: 0.19,
      lowerArmR: 0.032,
      lowerArmLen: 0.18,
      handW: 0.055,
      handH: 0.075,
      handD: 0.04,
      hipX: 0.075,
      upperLegR: 0.05,
      upperLegLen: 0.25,
      lowerLegR: 0.04,
      lowerLegLen: 0.24,
      footW: 0.08,
      footH: 0.05,
      footD: 0.145
    }
  };

  function getCachedSphereGeo(key, radius, widthSegs, heightSegs) {
    var rad = Math.max(0.004, finiteNum(radius, 0.1));
    var ws = Math.max(6, Math.round(finiteNum(widthSegs, 10)));
    var hs = Math.max(4, Math.round(finiteNum(heightSegs, 8)));
    return getCachedGeometry(key + '_' + rad + '_' + ws + '_' + hs, function() {
      if (typeof InternalThree.SphereGeometry === 'function') {
        return new InternalThree.SphereGeometry(rad, ws, hs);
      }
      if (typeof InternalThree.RoundedBoxGeometry === 'function') {
        return new InternalThree.RoundedBoxGeometry(rad * 2, rad * 2, rad * 2, 2, rad * 0.45);
      }
      return new InternalThree.BoxGeometry(rad * 2, rad * 2, rad * 2);
    });
  }

  function makeJointCapMesh(key, radius, segW, segH, mat, opts) {
    var geo = getCachedSphereGeo(key, radius, segW, segH);
    var mesh = new InternalThree.Mesh(geo, mat);
    return configureBuiltObject(mesh, opts);
  }

  function getHumanoidJoints(figure) {
    if (!figure || !figure.userData || !figure.userData.joints) return null;
    return figure.userData.joints;
  }

  function getHumanoidMeta(figure) {
    if (!figure || !figure.userData || !figure.userData.humanoidMeta) {
      return { baseHipY: 0.88, sitHipY: 0.49 };
    }
    return figure.userData.humanoidMeta;
  }

  function setEuler(obj, x, y, z) {
    if (!obj || !obj.rotation) return;
    if (typeof obj.rotation.set === 'function') {
      obj.rotation.set(x, y, z);
    } else {
      obj.rotation.x = x;
      obj.rotation.y = y;
      obj.rotation.z = z;
    }
  }

  function resolvePointDirection(direction, figure) {
    if (typeof direction === 'string') {
      var d = direction.trim().toLowerCase();
      if (d === 'left') return { x: 0.96, y: 0.14, z: 0.24, preset: 'left' };
      if (d === 'right') return { x: -0.96, y: 0.14, z: 0.24, preset: 'right' };
      if (d === 'up') return { x: 0, y: 0.96, z: 0.26, preset: 'up' };
      return { x: 0, y: 0.12, z: 0.99, preset: 'forward' };
    }
    var wx = 0;
    var wy = 0.15;
    var wz = 1;
    if (Array.isArray(direction)) {
      wx = finiteNum(direction[0], 0);
      wy = finiteNum(direction[1], 0.15);
      wz = finiteNum(direction[2], 1);
    } else if (direction && typeof direction === 'object') {
      wx = finiteNum(direction.x, 0);
      wy = finiteNum(direction.y, 0.15);
      wz = finiteNum(direction.z, 1);
    }
    var yaw = figure && figure.rotation ? finiteNum(figure.rotation.y, 0) : 0;
    var cosY = Math.cos(yaw);
    var sinY = Math.sin(yaw);
    var lx = wx * cosY - wz * sinY;
    var lz = wx * sinY + wz * cosY;
    var len = Math.sqrt(lx * lx + wy * wy + lz * lz);
    if (len < 1e-5) {
      return { x: 0, y: 0.12, z: 0.99, preset: 'forward' };
    }
    return { x: lx / len, y: wy / len, z: lz / len, preset: 'vector' };
  }

  var humanoid = {
    create: function(opts) {
      var o = opts || {};
      var propKey = String(o.proportions || 'adult').trim().toLowerCase() === 'child' ? 'child' : 'adult';
      var p = HUMANOID_PROPORTIONS[propKey];
      var heightScale = clampNum(finiteNum(o.height, 1), 0.2, 5);
      var shadowOpts = {
        castShadow: o.castShadow !== false,
        receiveShadow: o.receiveShadow !== false
      };

      var skinMat = o.skinMaterial || o.material || materials.matte(resolveColorInput(o.skinColor, '#e8be9e'));
      var clothingMat = o.clothingMaterial || o.material || materials.matte(resolveColorInput(o.clothingColor, '#3b82f6'));
      var pantsMat = o.pantsMaterial || o.clothingMaterial || o.material || materials.matte(resolveColorInput(o.pantsColor, '#1e293b'));
      var shoeMat = o.shoeMaterial || o.material || materials.rubber({ color: resolveColorInput(o.shoeColor, '#0f172a') });
      var eyeMat = o.eyeMaterial || materials.matte(resolveColorInput(o.eyeColor, '#0f172a'));

      var root = new InternalThree.Group();
      root.name = o.name ? String(o.name) : 'humanoid';

      var hipsGroup = new InternalThree.Group();
      hipsGroup.name = 'hips';
      hipsGroup.position.set(0, p.hipY, 0);
      root.add(hipsGroup);

      var pelvisMesh = build.roundedBox(
        p.pelvisW,
        p.pelvisH,
        p.pelvisD,
        p.pelvisD * 0.28,
        Object.assign({ segments: 1, material: pantsMat, name: 'pelvis', position: [0, 0.01, 0] }, shadowOpts)
      );
      hipsGroup.add(pelvisMesh);

      var spineGroup = new InternalThree.Group();
      spineGroup.name = 'spine';
      spineGroup.position.set(0, p.spineY, 0);
      hipsGroup.add(spineGroup);

      var chestMesh = build.roundedBox(
        p.torsoW,
        p.torsoH,
        p.torsoD,
        p.torsoD * 0.32,
        Object.assign({ segments: 2, material: clothingMat, name: 'chest', position: [0, p.torsoH * 0.52, 0] }, shadowOpts)
      );
      spineGroup.add(chestMesh);

      var neckGroup = new InternalThree.Group();
      neckGroup.name = 'neck';
      neckGroup.position.set(0, p.neckBaseY, 0);
      spineGroup.add(neckGroup);

      var neckMesh = build.cylinderAxis(
        p.neckR,
        p.neckLen,
        Object.assign({
          radiusTop: p.neckR * 0.92,
          radiusBottom: p.neckR * 1.05,
          segments: 10,
          material: skinMat,
          name: 'neck_mesh',
          position: [0, p.neckLen * 0.45, 0]
        }, shadowOpts)
      );
      neckGroup.add(neckMesh);

      var headGroup = new InternalThree.Group();
      headGroup.name = 'head';
      headGroup.position.set(0, p.neckLen, 0);
      neckGroup.add(headGroup);

      var headGeo = getCachedSphereGeo('hum_head_' + propKey, p.headR, 14, 10);
      var headMesh = new InternalThree.Mesh(headGeo, skinMat);
      headMesh.name = 'head_mesh';
      headMesh.position.set(0, p.headR * p.headScaleY, 0);
      if (headMesh.scale && typeof headMesh.scale.set === 'function') {
        headMesh.scale.set(0.95, p.headScaleY, 0.98);
      }
      configureBuiltObject(headMesh, shadowOpts);
      headGroup.add(headMesh);

      var eyeR = p.headR * 0.14;
      var eyeY = p.headR * p.headScaleY + p.headR * 0.08;
      var eyeZ = p.headR * 0.91;
      var eyeX = p.headR * 0.34;
      var leftEye = makeJointCapMesh('hum_eye_' + propKey, eyeR, 8, 6, eyeMat, Object.assign({ name: 'left_eye', position: [eyeX, eyeY, eyeZ] }, shadowOpts));
      var rightEye = makeJointCapMesh('hum_eye_' + propKey, eyeR, 8, 6, eyeMat, Object.assign({ name: 'right_eye', position: [-eyeX, eyeY, eyeZ] }, shadowOpts));
      headGroup.add(leftEye);
      headGroup.add(rightEye);

      function createArmChain(sideKey, sideSign) {
        var shoulderGroup = new InternalThree.Group();
        shoulderGroup.name = sideKey + 'Shoulder';
        shoulderGroup.position.set(sideSign * p.shoulderX, p.shoulderY, 0);
        spineGroup.add(shoulderGroup);

        var shoulderCap = makeJointCapMesh(
          'hum_shoulder_' + propKey,
          p.upperArmR * 1.15,
          10,
          8,
          clothingMat,
          Object.assign({ name: sideKey + '_shoulder_cap' }, shadowOpts)
        );
        shoulderGroup.add(shoulderCap);

        var upperArmGroup = new InternalThree.Group();
        upperArmGroup.name = sideKey + 'UpperArm';
        shoulderGroup.add(upperArmGroup);

        var upperArmMesh = build.cylinderAxis(
          p.upperArmR,
          p.upperArmLen,
          Object.assign({
            radiusTop: p.upperArmR,
            radiusBottom: p.upperArmR * 0.88,
            segments: 10,
            material: clothingMat,
            name: sideKey + '_upper_arm',
            position: [0, -p.upperArmLen * 0.5, 0]
          }, shadowOpts)
        );
        upperArmGroup.add(upperArmMesh);

        var elbowGroup = new InternalThree.Group();
        elbowGroup.name = sideKey + 'Elbow';
        elbowGroup.position.set(0, -p.upperArmLen, 0);
        upperArmGroup.add(elbowGroup);

        var elbowCap = makeJointCapMesh(
          'hum_elbow_' + propKey,
          p.lowerArmR * 1.06,
          8,
          6,
          skinMat,
          Object.assign({ name: sideKey + '_elbow_cap' }, shadowOpts)
        );
        elbowGroup.add(elbowCap);

        var lowerArmGroup = new InternalThree.Group();
        lowerArmGroup.name = sideKey + 'LowerArm';
        elbowGroup.add(lowerArmGroup);

        var lowerArmMesh = build.cylinderAxis(
          p.lowerArmR,
          p.lowerArmLen,
          Object.assign({
            radiusTop: p.lowerArmR,
            radiusBottom: p.lowerArmR * 0.82,
            segments: 10,
            material: skinMat,
            name: sideKey + '_lower_arm',
            position: [0, -p.lowerArmLen * 0.5, 0]
          }, shadowOpts)
        );
        lowerArmGroup.add(lowerArmMesh);

        var handMesh = build.roundedBox(
          p.handW,
          p.handH,
          p.handD,
          p.handD * 0.35,
          Object.assign({
            segments: 1,
            material: skinMat,
            name: sideKey + '_hand',
            position: [0, -p.lowerArmLen - p.handH * 0.42, 0]
          }, shadowOpts)
        );
        lowerArmGroup.add(handMesh);

        return {
          shoulder: shoulderGroup,
          upperArm: upperArmGroup,
          elbow: elbowGroup,
          lowerArm: lowerArmGroup
        };
      }

      function createLegChain(sideKey, sideSign) {
        var hipGroup = new InternalThree.Group();
        hipGroup.name = sideKey + 'Hip';
        hipGroup.position.set(sideSign * p.hipX, 0, 0);
        hipsGroup.add(hipGroup);

        var hipCap = makeJointCapMesh(
          'hum_hip_' + propKey,
          p.upperLegR * 1.05,
          10,
          8,
          pantsMat,
          Object.assign({ name: sideKey + '_hip_cap' }, shadowOpts)
        );
        hipGroup.add(hipCap);

        var upperLegGroup = new InternalThree.Group();
        upperLegGroup.name = sideKey + 'UpperLeg';
        hipGroup.add(upperLegGroup);

        var upperLegMesh = build.cylinderAxis(
          p.upperLegR,
          p.upperLegLen,
          Object.assign({
            radiusTop: p.upperLegR,
            radiusBottom: p.upperLegR * 0.84,
            segments: 10,
            material: pantsMat,
            name: sideKey + '_upper_leg',
            position: [0, -p.upperLegLen * 0.5, 0]
          }, shadowOpts)
        );
        upperLegGroup.add(upperLegMesh);

        var kneeGroup = new InternalThree.Group();
        kneeGroup.name = sideKey + 'Knee';
        kneeGroup.position.set(0, -p.upperLegLen, 0);
        upperLegGroup.add(kneeGroup);

        var kneeCap = makeJointCapMesh(
          'hum_knee_' + propKey,
          p.lowerLegR * 1.06,
          8,
          6,
          pantsMat,
          Object.assign({ name: sideKey + '_knee_cap' }, shadowOpts)
        );
        kneeGroup.add(kneeCap);

        var lowerLegGroup = new InternalThree.Group();
        lowerLegGroup.name = sideKey + 'LowerLeg';
        kneeGroup.add(lowerLegGroup);

        var lowerLegMesh = build.cylinderAxis(
          p.lowerLegR,
          p.lowerLegLen,
          Object.assign({
            radiusTop: p.lowerLegR,
            radiusBottom: p.lowerLegR * 0.78,
            segments: 10,
            material: pantsMat,
            name: sideKey + '_lower_leg',
            position: [0, -p.lowerLegLen * 0.5, 0]
          }, shadowOpts)
        );
        lowerLegGroup.add(lowerLegMesh);

        var footMesh = build.roundedBox(
          p.footW,
          p.footH,
          p.footD,
          p.footH * 0.35,
          Object.assign({
            segments: 1,
            material: shoeMat,
            name: sideKey + '_foot',
            position: [0, -p.lowerLegLen - p.footH * 0.5, p.footD * 0.22]
          }, shadowOpts)
        );
        lowerLegGroup.add(footMesh);

        return {
          hip: hipGroup,
          upperLeg: upperLegGroup,
          knee: kneeGroup,
          lowerLeg: lowerLegGroup
        };
      }

      var leftArm = createArmChain('left', 1);
      var rightArm = createArmChain('right', -1);
      var leftLeg = createLegChain('left', 1);
      var rightLeg = createLegChain('right', -1);

      if (root.scale && typeof root.scale.setScalar === 'function') {
        root.scale.setScalar(heightScale);
      } else if (root.scale && typeof root.scale.set === 'function') {
        root.scale.set(heightScale, heightScale, heightScale);
      }

      configureBuiltObject(root, o);

      var joints = {
        root: root,
        hips: hipsGroup,
        spine: spineGroup,
        neck: neckGroup,
        head: headGroup,
        leftShoulder: leftArm.shoulder,
        leftUpperArm: leftArm.upperArm,
        leftElbow: leftArm.elbow,
        leftLowerArm: leftArm.lowerArm,
        rightShoulder: rightArm.shoulder,
        rightUpperArm: rightArm.upperArm,
        rightElbow: rightArm.elbow,
        rightLowerArm: rightArm.lowerArm,
        leftHip: leftLeg.hip,
        leftUpperLeg: leftLeg.upperLeg,
        leftKnee: leftLeg.knee,
        leftLowerLeg: leftLeg.lowerLeg,
        rightHip: rightLeg.hip,
        rightUpperLeg: rightLeg.upperLeg,
        rightKnee: rightLeg.knee,
        rightLowerLeg: rightLeg.lowerLeg
      };

      if (!root.userData || typeof root.userData !== 'object') {
        root.userData = {};
      }
      Object.defineProperty(root.userData, 'joints', {
        value: joints,
        enumerable: false,
        writable: false,
        configurable: true
      });
      Object.defineProperty(root.userData, 'humanoidMeta', {
        value: {
          proportions: propKey,
          baseHipY: p.hipY,
          sitHipY: p.lowerLegLen + p.footH + 0.03
        },
        enumerable: false,
        writable: false,
        configurable: true
      });

      if (o.registerParts) {
        var prefix = typeof o.registerParts === 'string' ? o.registerParts : root.name;
        parts.register(prefix + '_head', headGroup, { explodeVector: [0, 0.55, 0], delay: 0 });
        parts.register(prefix + '_torso', chestMesh, { explodeVector: [0, 0.2, 0.25], delay: 0.08 });
        parts.register(prefix + '_leftArm', leftArm.shoulder, { explodeVector: [0.5, 0.15, 0], delay: 0.16 });
        parts.register(prefix + '_rightArm', rightArm.shoulder, { explodeVector: [-0.5, 0.15, 0], delay: 0.16 });
        parts.register(prefix + '_leftLeg', leftLeg.hip, { explodeVector: [0.25, -0.4, 0], delay: 0.24 });
        parts.register(prefix + '_rightLeg', rightLeg.hip, { explodeVector: [-0.25, -0.4, 0], delay: 0.24 });
      }

      // Start in a subtle neutral resting stance rather than rigid zero-angle bind pose
      humanoid.poseIdle(root, 0);
      return root;
    },

    /**
     * Base pose: subtle breathing and weight-shift sway deterministic from t.
     * Call first each frame before layering gesture poses (poseWave, posePoint, poseNod, poseTurnHead).
     */
    poseIdle: function(figure, t, opts) {
      var j = getHumanoidJoints(figure);
      if (!j) return figure;
      var o = opts || {};
      var meta = getHumanoidMeta(figure);
      var time = finiteNum(t, 0);
      var amp = clampNum(finiteNum(o.intensity, 1), 0, 2.5);

      var breath = Math.sin(time * 2.1);
      var sway = Math.sin(time * 1.05);

      j.hips.position.set(
        sway * 0.014 * amp,
        meta.baseHipY + breath * 0.01 * amp,
        0
      );
      setEuler(j.hips, 0, sway * 0.028 * amp, sway * 0.018 * amp);
      setEuler(j.spine, 0.02 + breath * 0.018 * amp, sway * 0.02 * amp, -sway * 0.014 * amp);
      setEuler(j.neck, 0, 0, 0);
      setEuler(j.head, breath * 0.018 * amp, Math.sin(time * 0.85) * 0.035 * amp, sway * 0.012 * amp);

      setEuler(j.leftShoulder, 0.04 + breath * 0.015 * amp, 0, 0.07 + breath * 0.014 * amp);
      setEuler(j.leftUpperArm, 0, 0, 0);
      setEuler(j.leftElbow, -0.14 - breath * 0.02 * amp, 0, 0);
      setEuler(j.leftLowerArm, 0, 0, 0);

      setEuler(j.rightShoulder, 0.04 + breath * 0.015 * amp, 0, -0.07 - breath * 0.014 * amp);
      setEuler(j.rightUpperArm, 0, 0, 0);
      setEuler(j.rightElbow, -0.14 - breath * 0.02 * amp, 0, 0);
      setEuler(j.rightLowerArm, 0, 0, 0);

      setEuler(j.leftHip, -0.02, 0, 0.02);
      setEuler(j.leftUpperLeg, 0, 0, 0);
      setEuler(j.leftKnee, 0.04, 0, 0);
      setEuler(j.leftLowerLeg, 0, 0, 0);

      setEuler(j.rightHip, -0.02, 0, -0.02);
      setEuler(j.rightUpperLeg, 0, 0, 0);
      setEuler(j.rightKnee, 0.04, 0, 0);
      setEuler(j.rightLowerLeg, 0, 0, 0);

      return figure;
    },

    /**
     * Base pose: seamless looping walk cycle for cyclePhase in [0, 1].
     * Call instead of poseIdle; cyclePhase=0 and cyclePhase=1 produce the exact same pose.
     */
    poseWalk: function(figure, cyclePhase, opts) {
      var j = getHumanoidJoints(figure);
      if (!j) return figure;
      var o = opts || {};
      var meta = getHumanoidMeta(figure);
      var p = ((finiteNum(cyclePhase, 0) % 1) + 1) % 1;
      if (Math.abs(p - 1) < 1e-12) p = 0;
      var a = p * Math.PI * 2;
      var stride = clampNum(finiteNum(o.stride, 1), 0.2, 1.8);

      var sinA = Math.sin(a);
      var cosA = Math.cos(a);
      var bob = (Math.cos(a * 2) - 1) * 0.022 * stride;

      j.hips.position.set(
        sinA * 0.02 * stride,
        meta.baseHipY + bob,
        0
      );
      setEuler(j.hips, 0.03, sinA * 0.07 * stride, cosA * 0.03 * stride);
      setEuler(j.spine, 0.05 * stride, -sinA * 0.09 * stride, -cosA * 0.025 * stride);
      setEuler(j.neck, 0, 0, 0);
      setEuler(j.head, -0.03, sinA * 0.025 * stride, 0);

      // Legs: negative X swings thigh forward (+Z), positive knee X bends calf backward
      setEuler(j.leftHip, -sinA * 0.55 * stride, 0, 0.02);
      setEuler(j.leftUpperLeg, 0, 0, 0);
      setEuler(j.leftKnee, 0.08 + (0.5 + 0.5 * cosA) * 0.48 * stride, 0, 0);
      setEuler(j.leftLowerLeg, 0, 0, 0);

      setEuler(j.rightHip, sinA * 0.55 * stride, 0, -0.02);
      setEuler(j.rightUpperLeg, 0, 0, 0);
      setEuler(j.rightKnee, 0.08 + (0.5 - 0.5 * cosA) * 0.48 * stride, 0, 0);
      setEuler(j.rightLowerLeg, 0, 0, 0);

      // Opposing arm swing
      setEuler(j.leftShoulder, sinA * 0.42 * stride, 0, 0.08);
      setEuler(j.leftUpperArm, 0, 0, 0);
      setEuler(j.leftElbow, -0.28 + sinA * 0.16 * stride, 0, 0);
      setEuler(j.leftLowerArm, 0, 0, 0);

      setEuler(j.rightShoulder, -sinA * 0.42 * stride, 0, -0.08);
      setEuler(j.rightUpperArm, 0, 0, 0);
      setEuler(j.rightElbow, -0.28 - sinA * 0.16 * stride, 0, 0);
      setEuler(j.rightLowerArm, 0, 0, 0);

      return figure;
    },

    /**
     * Gesture layer: wave hand for phase in [0, 1].
     * Only touches the waving arm's shoulder and elbow so it composes cleanly on top of poseIdle / poseSit.
     */
    poseWave: function(figure, phase, opts) {
      var j = getHumanoidJoints(figure);
      if (!j) return figure;
      var o = opts || {};
      var p = clampNum(finiteNum(phase, 0), 0, 1);
      var env = p < 0.2
        ? api.smoothstep(0, 0.2, p)
        : (p > 0.8 ? 1 - api.smoothstep(0.8, 1, p) : 1);
      if (env <= 1e-4) return figure;

      var isLeft = String(o.side || 'right').trim().toLowerCase() === 'left';
      var sideSign = isLeft ? 1 : -1;
      var shoulder = isLeft ? j.leftShoulder : j.rightShoulder;
      var elbow = isLeft ? j.leftElbow : j.rightElbow;

      var osc = Math.sin(p * Math.PI * 4) * env;
      var targetShoulderX = -0.35;
      var targetShoulderZ = sideSign * 2.15;
      var targetElbowX = -0.75 + osc * 0.15;
      var targetElbowZ = sideSign * (0.25 + osc * 0.45);

      setEuler(
        shoulder,
        lerpNum(0.04, targetShoulderX, env),
        0,
        lerpNum(sideSign * 0.07, targetShoulderZ, env)
      );
      setEuler(
        elbow,
        lerpNum(-0.14, targetElbowX, env),
        0,
        lerpNum(0, targetElbowZ, env)
      );
      return figure;
    },

    /**
     * Base pose: blends smoothly from standing (amount=0) to seated (amount=1).
     * Call instead of poseIdle.
     */
    poseSit: function(figure, amount, opts) {
      var j = getHumanoidJoints(figure);
      if (!j) return figure;
      var o = opts || {};
      var meta = getHumanoidMeta(figure);
      var amt = clampNum(finiteNum(amount, 1), 0, 1);
      var lean = finiteNum(o.lean, 0.06);

      j.hips.position.set(0, lerpNum(meta.baseHipY, meta.sitHipY, amt), 0);
      setEuler(j.hips, 0, 0, 0);
      setEuler(j.spine, lerpNum(0.02, lean, amt), 0, 0);
      setEuler(j.neck, 0, 0, 0);
      setEuler(j.head, 0, 0, 0);

      setEuler(j.leftHip, lerpNum(-0.02, -1.48, amt), 0, lerpNum(0.02, 0.08, amt));
      setEuler(j.leftUpperLeg, 0, 0, 0);
      setEuler(j.leftKnee, lerpNum(0.04, 1.48, amt), 0, 0);
      setEuler(j.leftLowerLeg, 0, 0, 0);

      setEuler(j.rightHip, lerpNum(-0.02, -1.48, amt), 0, lerpNum(-0.02, -0.08, amt));
      setEuler(j.rightUpperLeg, 0, 0, 0);
      setEuler(j.rightKnee, lerpNum(0.04, 1.48, amt), 0, 0);
      setEuler(j.rightLowerLeg, 0, 0, 0);

      setEuler(j.leftShoulder, lerpNum(0.04, -0.35, amt), 0, lerpNum(0.07, 0.1, amt));
      setEuler(j.leftUpperArm, 0, 0, 0);
      setEuler(j.leftElbow, lerpNum(-0.14, -0.78, amt), 0, 0);
      setEuler(j.leftLowerArm, 0, 0, 0);

      setEuler(j.rightShoulder, lerpNum(0.04, -0.35, amt), 0, lerpNum(-0.07, -0.1, amt));
      setEuler(j.rightUpperArm, 0, 0, 0);
      setEuler(j.rightElbow, lerpNum(-0.14, -0.78, amt), 0, 0);
      setEuler(j.rightLowerArm, 0, 0, 0);

      return figure;
    },

    /**
     * Gesture/look layer: direct neck/head turn in radians (clamped to human range: yaw +-60 deg, pitch +-25 deg).
     * Leaves torso, arms, and legs untouched so it layers cleanly on top of base poses.
     */
    poseTurnHead: function(figure, yawRad, pitchRad, opts) {
      var j = getHumanoidJoints(figure);
      if (!j) return figure;
      var o = opts || {};
      var maxYaw = Math.PI / 3;
      var maxPitch = (25 * Math.PI) / 180;
      var yaw = clampNum(finiteNum(yawRad, 0), -maxYaw, maxYaw);
      var pitch = clampNum(finiteNum(pitchRad, 0), -maxPitch, maxPitch);
      var roll = clampNum(finiteNum(o.roll, 0), -0.35, 0.35);

      if (j.neck) {
        setEuler(j.neck, pitch * 0.3, yaw * 0.3, roll * 0.25);
      }
      setEuler(j.head, pitch * 0.7, yaw * 0.7, roll * 0.75);
      return figure;
    },

    /**
     * Gesture layer: raises the appropriate arm to point toward direction
     * ('left'|'right'|'up'|'forward' or [x,y,z] world-space vector) over phase in [0, 1].
     * Only touches the pointing arm's shoulder and elbow so it composes cleanly on top of base poses.
     */
    posePoint: function(figure, direction, phase, opts) {
      var j = getHumanoidJoints(figure);
      if (!j) return figure;
      var o = opts || {};
      var p = clampNum(finiteNum(phase, 0), 0, 1);
      var env = p < 0.2
        ? api.smoothstep(0, 0.2, p)
        : (p > 0.8 ? 1 - api.smoothstep(0.8, 1, p) : 1);
      if (env <= 1e-4) return figure;

      var dir = resolvePointDirection(direction, figure);
      var isLeft;
      if (o.side === 'left') isLeft = true;
      else if (o.side === 'right') isLeft = false;
      else if (dir.preset === 'left') isLeft = true;
      else if (dir.preset === 'right') isLeft = false;
      else isLeft = dir.x > 0.15;

      var sideSign = isLeft ? 1 : -1;
      var shoulder = isLeft ? j.leftShoulder : j.rightShoulder;
      var elbow = isLeft ? j.leftElbow : j.rightElbow;

      var clampedX = clampNum(dir.x, -0.985, 0.985);
      var targetShoulderZ = Math.asin(clampedX);
      var targetShoulderX = Math.atan2(-dir.z, -dir.y);

      setEuler(
        shoulder,
        lerpNum(0.04, targetShoulderX, env),
        0,
        lerpNum(sideSign * 0.07, targetShoulderZ, env)
      );
      setEuler(
        elbow,
        lerpNum(-0.14, -0.06, env),
        0,
        0
      );
      return figure;
    },

    /**
     * Gesture layer: seamless loopable head nod for phase in [0, 1] (phase=0 and phase=1 match).
     * Only touches neck/head X pitch so it composes cleanly on top of poseIdle / poseSit.
     */
    poseNod: function(figure, phase, opts) {
      var j = getHumanoidJoints(figure);
      if (!j) return figure;
      var o = opts || {};
      var p = ((finiteNum(phase, 0) % 1) + 1) % 1;
      if (Math.abs(p - 1) < 1e-12) p = 0;
      var nods = Math.max(1, Math.round(finiteNum(o.count, 2)));
      var amp = clampNum(finiteNum(o.intensity, 1), 0.1, 2) * 0.26;
      var nodAngle = (0.5 - 0.5 * Math.cos(p * Math.PI * 2 * nods)) * amp;

      if (j.neck && j.neck.rotation) {
        j.neck.rotation.x = nodAngle * 0.35;
      }
      if (j.head && j.head.rotation) {
        j.head.rotation.x = nodAngle * 0.65;
      }
      return figure;
    },

    /**
     * Rotates the whole figure root around Y toward a world-space target point [x,y,z] or {x,y,z}.
     */
    lookAt: function(figure, targetPosition) {
      if (!figure || !figure.rotation) return figure;
      var tx = 0;
      var tz = 0;
      if (Array.isArray(targetPosition)) {
        tx = finiteNum(targetPosition[0], 0);
        tz = finiteNum(targetPosition[2], 0);
      } else if (targetPosition && typeof targetPosition === 'object') {
        tx = finiteNum(targetPosition.x, 0);
        tz = finiteNum(targetPosition.z, 0);
      }
      var fx = figure.position ? finiteNum(figure.position.x, 0) : 0;
      var fz = figure.position ? finiteNum(figure.position.z, 0) : 0;
      var dx = tx - fx;
      var dz = tz - fz;
      if (dx * dx + dz * dz > 1e-8) {
        figure.rotation.y = Math.atan2(dx, dz);
      }
      return figure;
    }
  };

  // =========================================================================
  // 1.8 api.three.finish (2D overlay post-finish: vignette + deterministic grain)
  // =========================================================================
  var _finishStateScratch = { width: 720, height: 1280, fps: 30, frame: 0, t: 0 };

  function finish(arg0, arg1, arg2, arg3) {
    var ctx = null;
    var st = null;
    var tVal = 0;
    var o = {};

    if (arg0 && typeof arg0.fillRect === 'function') {
      ctx = arg0;
      st = arg1 || null;
      if (typeof arg2 === 'number') {
        tVal = arg2;
        o = arg3 || {};
      } else {
        o = arg2 || {};
        tVal = st && typeof st.t === 'number' ? st.t : 0;
      }
    } else {
      tVal = finiteNum(arg0, 0);
      o = arg1 || {};
      var active = getActiveOverlayFn ? getActiveOverlayFn() : null;
      if (active) {
        ctx = active.ctx;
        st = active.state;
      }
    }

    if (!ctx || typeof ctx.fillRect !== 'function') {
      return false;
    }

    var w = st && typeof st.width === 'number' ? st.width : 720;
    var h = st && typeof st.height === 'number' ? st.height : 1280;
    var fps = st && typeof st.fps === 'number' ? st.fps : 30;
    _finishStateScratch.width = w;
    _finishStateScratch.height = h;
    _finishStateScratch.fps = fps;
    _finishStateScratch.t = tVal;
    _finishStateScratch.frame = st && typeof st.frame === 'number' ? st.frame : Math.floor(tVal * fps);

    var vigStrength = clampNum(finiteNum(o.vignette, 0.34), 0, 1);
    var grainAmount = clampNum(finiteNum(o.grain, 0.18), 0, 1);
    if (vigStrength > 0.002 && api.light && typeof api.light.vignette === 'function') {
      api.light.vignette(ctx, _finishStateScratch, vigStrength, o.vignetteColor || '#05070c');
    }
    if (grainAmount > 0.002 && api.light && typeof api.light.grain === 'function') {
      api.light.grain(ctx, _finishStateScratch, grainAmount);
    }
    return true;
  }

  var facade = Object.freeze({
    THREE: publicThree,
    scene: scene,
    camera: camera,
    setup: env && typeof env.registerSetup === 'function' ? env.registerSetup : function() {},
    useRoomEnvironment: useRoomEnvFn || function() { return null; },
    studio: studio,
    cameraShot: cameraShot,
    shotSequence: shotSequence,
    materials: Object.freeze(materials),
    build: Object.freeze(build),
    parts: Object.freeze(parts),
    humanoid: Object.freeze(humanoid),
    budget: budget,
    stats: stats,
    finish: finish
  });

  return {
    facade: facade,
    dispose: disposeTrackedResources
  };
}
`;
