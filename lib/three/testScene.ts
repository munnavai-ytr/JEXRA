import type { GeneratedVideoCode } from '@/lib/codeVideo/types';

/**
 * Built-in 8-second 9:16 Studio 3D test scene powered exclusively by `api.three.*`:
 * - Studio environment (`api.three.studio({ mood: 'studio', accent: '#38bdf8' })`)
 * - Procedural concept coupe built with `api.three.build` + `api.three.materials`
 * - 11 registered sub-parts animated via staggered `api.three.parts.explode(...)`
 * - 3-shot sequence with cut + blend transitions, orbit + handheld + push-in moves
 * - Scene budget check via `api.three.budget()`
 * - 2D `overlay(ctx, state, api)` title card inside safe rect + `api.three.finish(state.t)`
 */
export const THREE_TEST_VIDEO_CODE_SOURCE = `
var _vehicleGroup = null;
var _shots = [
  {
    start: 0,
    duration: 2.6,
    size: 'wide',
    move: 'orbit',
    azimuth: -0.58,
    elevation: 0.24,
    orbitDegrees: 40,
    target: [0, 0.52, 0],
    boundingRadius: 1.7
  },
  {
    start: 2.6,
    duration: 2.9,
    size: 'close',
    move: 'handheld',
    azimuth: 0.64,
    elevation: 0.34,
    handheldAmount: 0.85,
    seed: 19,
    target: [0, 0.72, 0],
    boundingRadius: 1.7,
    transition: 'cut'
  },
  {
    start: 5.5,
    duration: 2.5,
    size: 'medium',
    move: 'push-in',
    azimuth: -0.26,
    elevation: 0.21,
    target: [0, 0.5, 0],
    boundingRadius: 1.7,
    transition: 'blend',
    blendDuration: 0.45
  }
];

function setup3D(scene, _camera, THREE, api) {
  var tk = api.three;
  tk.studio({ mood: 'studio', accent: '#38bdf8', radius: 11 });

  _vehicleGroup = new THREE.Group();
  _vehicleGroup.name = 'apex_concept_coupe';
  scene.add(_vehicleGroup);

  var bodyPaint = tk.materials.glossPaint('#dc2626');
  var carbonMat = tk.materials.matte('#18181b', { roughness: 0.68, metalness: 0.18 });
  var alloyMat = tk.materials.brushedMetal('#cbd5e1');
  var chromeMat = tk.materials.chrome();
  var glassMat = tk.materials.glass({ color: '#bae6fd', opacity: 0.42 });
  var tireMat = tk.materials.rubber({ color: '#111318' });
  var glowMat = tk.materials.emissive('#38bdf8', 2.4);
  var tailGlowMat = tk.materials.emissive('#fb7185', 2.2);

  // 1. Chassis tub
  var chassis = tk.build.roundedBox(1.52, 0.24, 3.32, 0.06, {
    name: 'chassis_tub',
    material: carbonMat,
    position: [0, 0.34, 0]
  });
  _vehicleGroup.add(chassis);
  tk.parts.register('chassis', chassis, { explodeVector: [0, -0.06, 0], delay: 0.0 });

  // 2. Sculpted extruded side body silhouette
  var profilePts = [
    [-1.58, -0.14],
    [-1.46, 0.14],
    [-0.78, 0.26],
    [-0.22, 0.5],
    [0.58, 0.48],
    [1.46, 0.3],
    [1.6, 0.08],
    [1.54, -0.14]
  ];
  var bodyShell = tk.build.extrudeShape(profilePts, 1.38, true, {
    name: 'body_shell',
    material: bodyPaint,
    position: [0, 0.56, 0],
    rotation: [0, Math.PI * 0.5, 0]
  });
  _vehicleGroup.add(bodyShell);
  tk.parts.register('body_shell', bodyShell, { explodeVector: [0, 0.52, 0], delay: 0.06 });

  // 3. Front aero hood cowl
  var hood = tk.build.roundedBox(1.22, 0.14, 1.05, 0.05, {
    name: 'hood_cowl',
    material: bodyPaint,
    position: [0, 0.64, 0.88],
    rotation: [0.16, 0, 0]
  });
  _vehicleGroup.add(hood);
  tk.parts.register('hood', hood, { explodeVector: [0, 0.85, 0.55], rotate: [-0.24, 0, 0], delay: 0.12 });

  // 4. Glass cockpit canopy
  var canopy = tk.build.roundedBox(1.12, 0.34, 1.36, 0.12, {
    name: 'cockpit_canopy',
    material: glassMat,
    position: [0, 0.84, -0.08]
  });
  _vehicleGroup.add(canopy);
  tk.parts.register('cockpit', canopy, { explodeVector: [0, 1.25, 0], delay: 0.18 });

  // 5. Brushed alloy roof spine
  var roofSpine = tk.build.roundedBox(0.84, 0.09, 1.12, 0.03, {
    name: 'roof_spine',
    material: alloyMat,
    position: [0, 1.02, -0.14]
  });
  _vehicleGroup.add(roofSpine);
  tk.parts.register('roof_spine', roofSpine, { explodeVector: [0, 1.62, -0.12], delay: 0.24 });

  // 6. Lathe + ring + emissive turbine core inside bay
  var turbineCore = new THREE.Group();
  turbineCore.name = 'turbine_core';
  turbineCore.position.set(0, 0.62, -0.58);
  var turbineHousing = tk.build.lathe(
    [[0.02, -0.34], [0.22, -0.3], [0.26, 0.0], [0.21, 0.3], [0.02, 0.34]],
    { material: alloyMat, rotation: [Math.PI * 0.5, 0, 0] }
  );
  var turbineRing = tk.build.ring(0.18, 0.29, 0.08, {
    material: glowMat,
    rotation: [Math.PI * 0.5, 0, 0]
  });
  var turbineManifold = tk.build.tubePath(
    [[-0.22, 0.08, -0.18], [-0.14, 0.22, 0.0], [0.14, 0.22, 0.0], [0.22, 0.08, -0.18]],
    0.032,
    { material: chromeMat }
  );
  turbineCore.add(turbineHousing);
  turbineCore.add(turbineRing);
  turbineCore.add(turbineManifold);
  _vehicleGroup.add(turbineCore);
  tk.parts.register('turbine_core', turbineCore, { explodeVector: [0, 1.08, -0.36], rotate: [0, 0.5, 0], delay: 0.3 });

  // 7. Front splitter & DRL bar
  var frontSplitter = new THREE.Group();
  frontSplitter.position.set(0, 0.25, 1.64);
  var splitterBlade = tk.build.roundedBox(1.56, 0.07, 0.34, 0.02, { material: carbonMat });
  var drlBar = tk.build.roundedBox(1.36, 0.05, 0.06, 0.02, {
    material: glowMat,
    position: [0, 0.14, 0.02]
  });
  var intakeTube = tk.build.tubePath(
    [[-0.56, 0.07, 0.08], [0, 0.05, 0.13], [0.56, 0.07, 0.08]],
    0.025,
    { material: alloyMat }
  );
  frontSplitter.add(splitterBlade);
  frontSplitter.add(drlBar);
  frontSplitter.add(intakeTube);
  _vehicleGroup.add(frontSplitter);
  tk.parts.register('front_splitter', frontSplitter, { explodeVector: [0, 0.06, 0.72], delay: 0.36 });

  // 8. Rear aero wing + tail light strip
  var rearWing = new THREE.Group();
  rearWing.position.set(0, 0.88, -1.52);
  var wingBlade = tk.build.roundedBox(1.54, 0.05, 0.3, 0.02, { material: carbonMat, position: [0, 0.18, 0] });
  var pylonL = tk.build.roundedBox(0.05, 0.24, 0.16, 0.015, { material: alloyMat, position: [-0.42, 0.04, 0.02] });
  var pylonR = tk.build.roundedBox(0.05, 0.24, 0.16, 0.015, { material: alloyMat, position: [0.42, 0.04, 0.02] });
  var tailLight = tk.build.roundedBox(1.26, 0.045, 0.05, 0.015, { material: tailGlowMat, position: [0, -0.22, -0.05] });
  rearWing.add(wingBlade);
  rearWing.add(pylonL);
  rearWing.add(pylonR);
  rearWing.add(tailLight);
  _vehicleGroup.add(rearWing);
  tk.parts.register('rear_wing', rearWing, { explodeVector: [0, 0.62, -0.68], rotate: [0.18, 0, 0], delay: 0.42 });

  // 9-12. Four wheels with brake discs
  var wheelDefs = [
    { name: 'wheel_fl', pos: [-0.82, 0.34, 1.04], explode: [-0.62, 0.04, 0.12], delay: 0.46 },
    { name: 'wheel_fr', pos: [0.82, 0.34, 1.04], explode: [0.62, 0.04, 0.12], delay: 0.5 },
    { name: 'wheel_rl', pos: [-0.84, 0.36, -1.04], explode: [-0.66, 0.04, -0.14], delay: 0.54 },
    { name: 'wheel_rr', pos: [0.84, 0.36, -1.04], explode: [0.66, 0.04, -0.14], delay: 0.58 }
  ];
  for (var wi = 0; wi < wheelDefs.length; wi++) {
    var wd = wheelDefs[wi];
    var wUnit = new THREE.Group();
    wUnit.position.set(wd.pos[0], wd.pos[1], wd.pos[2]);
    var wheelMesh = tk.build.wheel({
      radius: wd.pos[2] < 0 ? 0.36 : 0.34,
      width: 0.22,
      spokes: 5,
      tireMaterial: tireMat,
      rimMaterial: chromeMat,
      hubMaterial: alloyMat
    });
    var disc = tk.build.disc(0.2, 0.04, {
      axis: 'x',
      material: alloyMat,
      position: [wd.pos[0] < 0 ? 0.1 : -0.1, 0, 0]
    });
    wUnit.add(wheelMesh);
    wUnit.add(disc);
    _vehicleGroup.add(wUnit);
    tk.parts.register(wd.name, wUnit, { explodeVector: wd.explode, delay: wd.delay });
  }

  // Subtle floor turntable ring beneath vehicle
  var plinthRing = tk.build.ring(2.02, 2.16, 0.03, {
    material: alloyMat,
    position: [0, 0.015, 0],
    castShadow: false
  });
  scene.add(plinthRing);

  tk.budget();
  tk.shotSequence(0, _shots);
}

function update3D(t, state, api) {
  var duration = state && state.duration > 0 ? state.duration : 8;
  var p = api.clamp(t / duration, 0, 1);

  // Explode schedule: assembled 0..1.4s -> explode 1.4..3.6s -> hold 3.6..5.6s -> reassemble 5.6..7.2s -> hero hold
  var explodeAmt = 0;
  if (t >= 1.4 && t < 3.6) {
    explodeAmt = api.easeInOutCubic((t - 1.4) / 2.2);
  } else if (t >= 3.6 && t < 5.6) {
    explodeAmt = 1;
  } else if (t >= 5.6 && t < 7.2) {
    explodeAmt = 1 - api.easeInOutCubic((t - 5.6) / 1.6);
  }
  api.three.parts.explode(explodeAmt);

  if (t >= 3.2 && t <= 5.8) {
    api.three.parts.highlight('turbine_core', t, { intensity: 2.8 });
  } else {
    api.three.parts.highlight('', t);
  }

  if (_vehicleGroup) {
    _vehicleGroup.rotation.y = -0.3 + p * Math.PI * 0.42;
  }

  api.three.shotSequence(t, _shots);
}

function overlay(ctx, state, api) {
  var safe = api.getSafeRect(state);
  var t = state.t;
  var alpha = api.clamp(t / 0.55, 0, 1) * api.clamp((state.duration - t) / 0.5, 0, 1);
  if (alpha > 0.01) {
    ctx.save();
    ctx.globalAlpha = alpha;
    api.drawTextInRect(ctx, 'STUDIO PROTOTYPE', {
      x: safe.x,
      y: safe.y + 4,
      w: safe.w,
      h: 28
    }, {
      fontSize: 16,
      fontWeight: '700',
      color: '#38bdf8',
      align: 'left',
      maxLines: 1,
      language: state.language
    });
    api.drawTextInRect(ctx, 'APEX AERO ARCHITECTURE', {
      x: safe.x,
      y: safe.y + 30,
      w: safe.w,
      h: 64
    }, {
      fontSize: 32,
      fontWeight: '800',
      color: '#f8fafc',
      align: 'left',
      maxLines: 1,
      language: state.language
    });
    ctx.restore();
  }
  api.three.finish(t, { vignette: 0.34, grain: 0.14 });
}
`.trim();

export function createThreeTestVideoCode(
  resolution: { width: number; height: number; fps: 24 | 30 } = {
    width: 720,
    height: 1280,
    fps: 30,
  }
): GeneratedVideoCode {
  return {
    version: 1,
    engine: 'canvas2d-code-v1',
    code: THREE_TEST_VIDEO_CODE_SOURCE,
    meta: {
      title: 'Studio 3D Prototype Test',
      aspect: '9:16',
      width: resolution.width,
      height: resolution.height,
      fps: resolution.fps,
      totalDuration: 8,
      language: 'en',
      palette: ['#09090b', '#DC2626', '#38BDF8', '#F8FAFC'],
      fontFamily: 'Inter',
      screenTextPolicy: 'titles',
    },
    scenesSummary: [
      { id: 'three-test-1', label: 'Wide Reveal', start: 0, end: 2.6 },
      { id: 'three-test-2', label: 'Exploded View', start: 2.6, end: 5.5 },
      { id: 'three-test-3', label: 'Reassembly & Push-In', start: 5.5, end: 8 },
    ],
  };
}
