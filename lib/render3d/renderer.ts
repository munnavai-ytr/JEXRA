import * as THREE from 'three';
import {
  evaluateFrame,
  evaluateSceneAt,
  type FrameNode,
  type FrameState,
  type VideoSpec,
} from '@/lib/engine';
import { SceneGraphCache } from './cache';
import {
  createOutlineShaderMaterial,
  createToonGradientTexture,
  registerCoreRenderers,
} from './coreRenderers';
import { acquireWebGL2Context } from './env';
import {
  createStudioEnvironmentTarget,
  ENV_INTENSITY,
  FALLBACK_LIGHT_INTENSITY,
} from './environment';
import {
  recordContextCreated,
  recordContextDisposed,
  recordContextLost,
  recordContextRestored,
} from './gfxStats';
import { formatPickLabel, normalizedToNdc, type PickResult } from './picking';
import {
  applyCameraViewOffset,
  applyFrameCamera,
  ASPECT_9_16,
  DEG2RAD,
  transitionParams,
} from './math';
import { createRendererRegistry, type RendererRegistry } from './registry';
import {
  BACKGROUND_GRADIENT_FRAG,
  BLUR_FRAG,
  BRIGHT_PASS_FRAG,
  COMPOSITE_FRAG,
  FULLSCREEN_VERT,
} from './shaders';
import {
  QUALITY_TIERS,
  RendererInitError,
  type AssetResolver,
  type CreateVideoRendererOptions,
  type RenderInfo,
  type RenderLook,
  type RenderQuality,
  type VideoRenderer,
} from './types';

interface BuiltSceneGraph {
  sceneIndex: number;
  scene: THREE.Scene;
  nodesById: Map<string, { obj: THREE.Object3D; module: string }>;
  fallbackLight?: THREE.HemisphereLight;
  shadowUsed: boolean;
}

export function shouldClearSceneCache(
  prevSpec: VideoSpec | null,
  nextSpec: VideoSpec
): boolean {
  if (!prevSpec) return true;
  return (
    prevSpec.scenes !== nextSpec.scenes ||
    prevSpec.palette !== nextSpec.palette ||
    prevSpec.assets !== nextSpec.assets ||
    prevSpec.meta.seed !== nextSpec.meta.seed ||
    prevSpec.meta.width !== nextSpec.meta.width ||
    prevSpec.meta.height !== nextSpec.meta.height
  );
}

const MAX_DIAGNOSTICS = 50;
const EMPTY_ASSETS: AssetResolver = { getImage: () => null };
const _tintColor = new THREE.Color('#000000');
const _bgColorA = new THREE.Color('#0f172a');
const _bgColorB = new THREE.Color('#1e293b');
const _clearColor = new THREE.Color('#0f172a');

export function createVideoRenderer(
  opts: CreateVideoRendererOptions & { rendererRegistry?: RendererRegistry }
): VideoRenderer {
  const gl = acquireWebGL2Context(opts.canvas);
  if (!gl) {
    throw new RendererInitError('WebGL2 is unavailable in this browser.');
  }

  let quality: RenderQuality = opts.quality ?? 'medium';
  let look: RenderLook = opts.look ?? 'standard';
  let assets: AssetResolver = opts.assets ?? EMPTY_ASSETS;
  let assetVersion = 0;
  let spec: VideoSpec | null = null;
  let lastFrame: FrameState | null = null;
  let contextLost = false;
  let disposed = false;
  let sceneBuilds = 0;

  const diagnostics: string[] = [];
  const diagSet = new Set<string>();
  const addDiagnostic = (msg: string) => {
    if (diagSet.has(msg)) return;
    if (diagnostics.length >= MAX_DIAGNOSTICS) return;
    diagSet.add(msg);
    diagnostics.push(msg);
  };

  const moduleRegistry = opts.registry;
  const rendererRegistry = opts.rendererRegistry ?? createRendererRegistry();
  if (!opts.rendererRegistry) {
    registerCoreRenderers(rendererRegistry);
  }

  const tier = () => QUALITY_TIERS[quality];

  const renderer = new THREE.WebGLRenderer({
    canvas: opts.canvas,
    context: gl,
    antialias: false,
    alpha: false,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: true,
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.autoClear = false;
  renderer.info.autoReset = false;
  renderer.shadowMap.enabled = tier().shadows;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setSize(tier().width, tier().height, false);
  recordContextCreated();

  const syncPixel = new Uint8Array(4);

  const maxSamples = gl.getParameter(gl.MAX_SAMPLES) || 0;
  const camera = new THREE.PerspectiveCamera(40, ASPECT_9_16, 0.1, 200);
  const pickCamera = new THREE.PerspectiveCamera(40, ASPECT_9_16, 0.1, 200);
  const raycaster = new THREE.Raycaster();
  let lastIncomingGraph: BuiltSceneGraph | null = null;
  const quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quadGeo = new THREE.PlaneGeometry(2, 2);

  // Background gradient quad (drawn first into target before 3D scene)
  const bgMat = new THREE.ShaderMaterial({
    uniforms: {
      uColorA: { value: _bgColorA },
      uColorB: { value: _bgColorB },
      uAngleRad: { value: Math.PI },
    },
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: BACKGROUND_GRADIENT_FRAG,
    depthTest: false,
    depthWrite: false,
  });
  const bgQuad = new THREE.Mesh(quadGeo, bgMat);
  bgQuad.frustumCulled = false;
  const bgScene = new THREE.Scene();
  bgScene.add(bgQuad);

  // Post-processing pass scenes (no EffectComposer / three/examples)
  const brightMat = new THREE.ShaderMaterial({
    uniforms: {
      tInput: { value: null },
      uThreshold: { value: 0.85 },
    },
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: BRIGHT_PASS_FRAG,
    depthTest: false,
    depthWrite: false,
  });
  const brightScene = new THREE.Scene();
  brightScene.add(new THREE.Mesh(quadGeo, brightMat));

  const blurMat = new THREE.ShaderMaterial({
    uniforms: {
      tInput: { value: null },
      uDirection: { value: new THREE.Vector2(1 / 360, 0) },
    },
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: BLUR_FRAG,
    depthTest: false,
    depthWrite: false,
  });
  const blurScene = new THREE.Scene();
  blurScene.add(new THREE.Mesh(quadGeo, blurMat));

  const compositeMat = new THREE.ShaderMaterial({
    uniforms: {
      tIncoming: { value: null },
      tOutgoing: { value: null },
      tBloom: { value: null },
      uHasTransition: { value: 0 },
      uTrMode: { value: 0 },
      uEased: { value: 0 },
      uProgress: { value: 0 },
      uAspect: { value: ASPECT_9_16 },
      uSafeMode: { value: 0 },
      uAccentColor: { value: new THREE.Color('#E3A63F') },
      uOutOffset: { value: new THREE.Vector2(0, 0) },
      uInOffset: { value: new THREE.Vector2(0, 0) },
      uOutScale: { value: 1 },
      uInScale: { value: 1 },
      uOutAlpha: { value: 0 },
      uInAlpha: { value: 1 },
      uWipeAxis: { value: new THREE.Vector2(1, 0) },
      uWipeSign: { value: 1 },
      uWipeEdge: { value: 0.04 },
      uBloomAmount: { value: 0 },
      uVignetteAmount: { value: 0 },
      uTintColor: { value: _tintColor },
      uTintAmount: { value: 0 },
      uGrainAmount: { value: 0 },
      uGrainFrame: { value: 0 },
    },
    vertexShader: FULLSCREEN_VERT,
    fragmentShader: COMPOSITE_FRAG,
    depthTest: false,
    depthWrite: false,
  });
  const compositeScene = new THREE.Scene();
  compositeScene.add(new THREE.Mesh(quadGeo, compositeMat));

  // Shared geometry cache + toon gradient map + neutral studio environment owned by renderer
  const geometryCache = new Map<string, THREE.BufferGeometry>();
  const toonGradient = createToonGradientTexture();
  let envRT: THREE.WebGLRenderTarget | null = null;

  const rebuildEnvironment = () => {
    envRT?.dispose();
    envRT = null;
    try {
      envRT = createStudioEnvironmentTarget(renderer);
    } catch (err) {
      addDiagnostic(
        `Studio environment unavailable: ${err instanceof Error ? err.message : 'PMREM failed'}`
      );
      envRT = null;
    }
  };
  rebuildEnvironment();

  const getGeometry = (key: string, factory: () => THREE.BufferGeometry) => {
    const existing = geometryCache.get(key);
    if (existing) return existing;
    const created = factory();
    geometryCache.set(key, created);
    return created;
  };

  // Render targets (rtA & rtB allocated eagerly; bloom targets allocated only when bloom is active)
  let rtA: THREE.WebGLRenderTarget | null = null;
  let rtB: THREE.WebGLRenderTarget | null = null;
  let bloomA: THREE.WebGLRenderTarget | null = null;
  let bloomB: THREE.WebGLRenderTarget | null = null;

  const makeRenderTarget = (w: number, h: number, allowMsaa: boolean) => {
    const t = tier();
    const samples = allowMsaa && t.msaaSamples > 0 ? Math.min(t.msaaSamples, maxSamples) : 0;
    return new THREE.WebGLRenderTarget(w, h, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      depthBuffer: true,
      stencilBuffer: false,
      samples,
    });
  };

  const disposeBloomTargets = () => {
    bloomA?.dispose();
    bloomB?.dispose();
    bloomA = null;
    bloomB = null;
  };

  const allocateMainTargets = () => {
    rtA?.dispose();
    rtB?.dispose();
    disposeBloomTargets();
    const t = tier();
    rtA = makeRenderTarget(t.width, t.height, true);
    rtB = makeRenderTarget(t.width, t.height, true);
    renderer.setSize(t.width, t.height, false);
    renderer.shadowMap.enabled = t.shadows;
  };

  const ensureBloomTargets = () => {
    const t = tier();
    const bw = Math.max(1, Math.floor(t.width / 2));
    const bh = Math.max(1, Math.floor(t.height / 2));
    if (bloomA && bloomA.width === bw && bloomA.height === bh && bloomB) {
      return;
    }
    disposeBloomTargets();
    bloomA = makeRenderTarget(bw, bh, false);
    bloomB = makeRenderTarget(bw, bh, false);
  };

  allocateMainTargets();

  const disposeGraph = (graph: BuiltSceneGraph) => {
    for (const entry of graph.nodesById.values()) {
      const def = rendererRegistry.get(entry.module);
      try {
        def?.dispose(entry.obj);
      } catch {
        // Never throw during disposal
      }
    }
    if (graph.fallbackLight) {
      graph.fallbackLight.dispose();
    }
    graph.nodesById.clear();
  };

  // Bounded LRU cache: keep at most 3 scene graphs alive
  const sceneCache = new SceneGraphCache<BuiltSceneGraph>(3, (evicted) => {
    disposeGraph(evicted);
  });

  const makeCtx = (graphState: { shadowUsed: boolean }) => ({
    look,
    quality,
    assets,
    camera,
    shadowsEnabled: tier().shadows,
    shadowMapSize: tier().shadowMapSize,
    allowShadowCaster() {
      if (!tier().shadows || graphState.shadowUsed) return false;
      graphState.shadowUsed = true;
      return true;
    },
    addDiagnostic,
    assetVersion,
    getGeometry,
    getToonGradient: () => toonGradient,
    getOutlineMaterial: (scale: readonly [number, number, number]) =>
      createOutlineShaderMaterial(scale),
  });

  const buildSceneGraph = (sceneIndex: number, frame: FrameState): BuiltSceneGraph => {
    const scene = new THREE.Scene();
    if (look === 'standard' && envRT) {
      scene.environment = envRT.texture;
      scene.environmentIntensity = ENV_INTENSITY;
    }
    const nodesById = new Map<string, { obj: THREE.Object3D; module: string }>();
    const graphState = { shadowUsed: false };
    const ctx = makeCtx(graphState);
    let hasLight = false;

    for (let i = 0; i < frame.nodes.length; i += 1) {
      const node: FrameNode = frame.nodes[i];
      const def = rendererRegistry.get(node.module);
      if (!def) {
        addDiagnostic(`No renderer for module '${node.module}'`);
        continue;
      }
      const obj = def.create(node, ctx);
      const shapeProp =
        typeof node.props?.shape === 'string' ? node.props.shape : undefined;
      obj.userData.nodeId = node.id;
      obj.userData.nodeModule = node.module;
      obj.userData.nodeLabel = formatPickLabel(node.id, node.module, shapeProp);
      obj.traverse((child) => {
        if (!child.userData.nodeId) child.userData.nodeId = node.id;
        if (!child.userData.nodeModule) child.userData.nodeModule = node.module;
        if (!child.userData.nodeLabel) child.userData.nodeLabel = obj.userData.nodeLabel;
      });
      if (node.module === 'light') {
        hasLight = true;
        const target = (obj.userData as { target?: THREE.Object3D } | undefined)?.target;
        if (target) scene.add(target);
      }

      const parentEntry = node.parentId ? nodesById.get(node.parentId) : undefined;
      if (parentEntry) {
        parentEntry.obj.add(obj);
      } else {
        scene.add(obj);
      }
      nodesById.set(node.id, { obj, module: node.module });
    }

    let fallbackLight: THREE.HemisphereLight | undefined;
    if (!hasLight) {
      fallbackLight = new THREE.HemisphereLight(0xe2e8f0, 0x1e293b, FALLBACK_LIGHT_INTENSITY);
      scene.add(fallbackLight);
    }

    sceneBuilds += 1;
    return {
      sceneIndex,
      scene,
      nodesById,
      fallbackLight,
      shadowUsed: graphState.shadowUsed,
    };
  };

  const syncSceneGraph = (graph: BuiltSceneGraph, frame: FrameState) => {
    const ctx = makeCtx({ shadowUsed: graph.shadowUsed });
    for (let i = 0; i < frame.nodes.length; i += 1) {
      const node = frame.nodes[i];
      const entry = graph.nodesById.get(node.id);
      if (!entry) continue;
      const def = rendererRegistry.get(entry.module);
      if (def) def.update(entry.obj, node, ctx);
    }
  };

  const getOrBuildScene = (sceneIndex: number, frame: FrameState): BuiltSceneGraph => {
    const key = `scene:${sceneIndex}`;
    let graph = sceneCache.get(key);
    if (!graph) {
      graph = buildSceneGraph(sceneIndex, frame);
      sceneCache.set(key, graph);
    } else {
      syncSceneGraph(graph, frame);
    }
    return graph;
  };

  const renderSceneToTarget = (
    graph: BuiltSceneGraph,
    frame: FrameState,
    target: THREE.WebGLRenderTarget
  ) => {
    renderer.setRenderTarget(target);

    if (frame.background.kind === 'gradient' && frame.background.b) {
      _clearColor.set(frame.background.a);
      renderer.setClearColor(_clearColor, 1);
      renderer.clear(true, true, false);
      bgMat.uniforms.uColorA.value.set(frame.background.a);
      bgMat.uniforms.uColorB.value.set(frame.background.b);
      bgMat.uniforms.uAngleRad.value = ((frame.background.angleDeg ?? 180) * DEG2RAD);
      renderer.render(bgScene, quadCamera);
      renderer.clear(false, true, false);
    } else {
      _clearColor.set(frame.background.a);
      renderer.setClearColor(_clearColor, 1);
      renderer.clear(true, true, false);
    }

    renderer.render(graph.scene, camera);
  };

  const onContextLost = (e: Event) => {
    e.preventDefault();
    contextLost = true;
    recordContextLost();
    addDiagnostic('WebGL context lost');
  };

  const onContextRestored = () => {
    contextLost = false;
    recordContextRestored();
    sceneCache.clear();
    allocateMainTargets();
    rebuildEnvironment();
    addDiagnostic('WebGL context restored');
  };

  opts.canvas.addEventListener('webglcontextlost', onContextLost);
  opts.canvas.addEventListener('webglcontextrestored', onContextRestored);

  const renderInfo: RenderInfo = {
    calls: 0,
    triangles: 0,
    scenePassCalls: 0,
    scenePassTriangles: 0,
    sceneBuilds: 0,
    width: tier().width,
    height: tier().height,
    quality,
  };

  const emptyFrameFallback = (): FrameState => ({
    t: 0,
    sceneIndex: 0,
    localT: 0,
    background: { kind: 'color', a: '#0f172a' },
    camera: { pos: [0, 1.2, 3], target: [0, 0.8, 0], fovDeg: 40, roll: 0 },
    nodes: [],
    effects: [],
    stats: { nodes: 0, triangles: 0, draws: 0 },
  });

  return {
    setSpec(nextSpec: VideoSpec) {
      const clearCache = shouldClearSceneCache(spec, nextSpec);
      spec = nextSpec;
      lastFrame = null;
      if (clearCache) {
        sceneCache.clear();
      }
    },

    renderAt(t: number, overrideSpec?: VideoSpec): FrameState {
      const activeSpec = overrideSpec ?? spec;
      if (!activeSpec || disposed || contextLost || !rtA || !rtB) {
        return lastFrame ?? emptyFrameFallback();
      }

      try {
        renderer.info.reset();
        const frame = evaluateFrame(activeSpec, moduleRegistry, t);
        // Apply incoming camera BEFORE building/syncing so billboards face this frame's camera
        applyFrameCamera(camera, frame.camera, ASPECT_9_16);
        applyCameraViewOffset(camera, frame.view);
        const inGraph = getOrBuildScene(frame.sceneIndex, frame);
        lastIncomingGraph = inGraph;
        pickCamera.copy(camera);
        renderSceneToTarget(inGraph, frame, rtA);
        const scenePassCalls = renderer.info.render.calls;
        const scenePassTriangles = renderer.info.render.triangles;

        let hasTransition = false;
        if (frame.transition) {
          const fromIdx = frame.transition.fromScene;
          const prevScene = activeSpec.scenes[fromIdx];
          if (prevScene) {
            const outFrame = evaluateSceneAt(
              activeSpec,
              moduleRegistry,
              fromIdx,
              frame.transition.fromLocal ?? prevScene.dur
            );
            // Apply outgoing camera BEFORE building/syncing so outgoing billboards face their own camera
            applyFrameCamera(camera, outFrame.camera, ASPECT_9_16);
            applyCameraViewOffset(camera, frame.transition.fromView);
            const outGraph = getOrBuildScene(fromIdx, outFrame);
            renderSceneToTarget(outGraph, outFrame, rtB);
            hasTransition = true;
          }
        }

        // Gather incoming scene effects
        let vignetteAmount = 0;
        let tintAmount = 0;
        let tintHex = '#000000';
        let grainAmount = 0;
        let bloomAmount = 0;
        let bloomThreshold = 0.85;

        for (let i = 0; i < frame.effects.length; i += 1) {
          const fx = frame.effects[i];
          const p = fx.props;
          if (fx.module === 'fx.vignette') {
            vignetteAmount = typeof p.amount === 'number' ? p.amount : 0.35;
          } else if (fx.module === 'fx.tint') {
            tintAmount = typeof p.amount === 'number' ? p.amount : 0.15;
            if (typeof p.color === 'string') tintHex = p.color;
          } else if (fx.module === 'fx.grain') {
            grainAmount = typeof p.amount === 'number' ? p.amount : 0.12;
          } else if (fx.module === 'fx.bloom') {
            bloomAmount = typeof p.amount === 'number' ? p.amount : 0.3;
            bloomThreshold = typeof p.threshold === 'number' ? p.threshold : 0.85;
          }
        }

        const useBloom = tier().bloom && bloomAmount > 0;
        if (useBloom) {
          ensureBloomTargets();
          if (bloomA && bloomB) {
            brightMat.uniforms.tInput.value = rtA.texture;
            brightMat.uniforms.uThreshold.value = bloomThreshold;
            renderer.setRenderTarget(bloomA);
            renderer.clear(true, false, false);
            renderer.render(brightScene, quadCamera);

            blurMat.uniforms.tInput.value = bloomA.texture;
            blurMat.uniforms.uDirection.value.set(1 / bloomA.width, 0);
            renderer.setRenderTarget(bloomB);
            renderer.clear(true, false, false);
            renderer.render(blurScene, quadCamera);

            blurMat.uniforms.tInput.value = bloomB.texture;
            blurMat.uniforms.uDirection.value.set(0, 1 / bloomA.height);
            renderer.setRenderTarget(bloomA);
            renderer.clear(true, false, false);
            renderer.render(blurScene, quadCamera);
          }
        }

        // Composite pass to default framebuffer (canvas)
        compositeMat.uniforms.tIncoming.value = rtA.texture;
        compositeMat.uniforms.tOutgoing.value = rtB.texture;
        compositeMat.uniforms.tBloom.value = bloomA ? bloomA.texture : rtA.texture;

        compositeMat.uniforms.uAspect.value = tier().width / Math.max(1, tier().height);
        compositeMat.uniforms.uSafeMode.value = quality === 'low' ? 1 : 0;

        if (hasTransition && frame.transition) {
          const tp = transitionParams(
            frame.transition.type,
            frame.transition.progress,
            frame.transition.dir ?? 'l'
          );
          compositeMat.uniforms.uHasTransition.value = 1;
          compositeMat.uniforms.uTrMode.value = tp.mode;
          compositeMat.uniforms.uEased.value = tp.eased;
          compositeMat.uniforms.uProgress.value = tp.rawProgress;
          compositeMat.uniforms.uOutOffset.value.set(tp.outOffset[0], tp.outOffset[1]);
          compositeMat.uniforms.uInOffset.value.set(tp.inOffset[0], tp.inOffset[1]);
          compositeMat.uniforms.uOutScale.value = tp.outScale;
          compositeMat.uniforms.uInScale.value = tp.inScale;
          compositeMat.uniforms.uOutAlpha.value = tp.outAlpha;
          compositeMat.uniforms.uInAlpha.value = tp.inAlpha;
          compositeMat.uniforms.uWipeAxis.value.set(tp.wipeAxis[0], tp.wipeAxis[1]);
          compositeMat.uniforms.uWipeSign.value = tp.wipeSign;
          compositeMat.uniforms.uWipeEdge.value = tp.wipeEdge;
        } else {
          compositeMat.uniforms.uHasTransition.value = 0;
          compositeMat.uniforms.uTrMode.value = 0;
          compositeMat.uniforms.uProgress.value = 0;
        }

        compositeMat.uniforms.uBloomAmount.value = useBloom && bloomA ? bloomAmount : 0;
        compositeMat.uniforms.uVignetteAmount.value = vignetteAmount;
        _tintColor.set(tintHex);
        compositeMat.uniforms.uTintColor.value.copy(_tintColor);
        compositeMat.uniforms.uTintAmount.value = tintAmount;
        compositeMat.uniforms.uGrainAmount.value = grainAmount;
        compositeMat.uniforms.uGrainFrame.value = Math.floor(frame.t * activeSpec.meta.fps);

        renderer.setRenderTarget(null);
        renderer.clear(true, false, false);
        renderer.render(compositeScene, quadCamera);

        renderInfo.calls = renderer.info.render.calls;
        renderInfo.triangles = renderer.info.render.triangles;
        renderInfo.scenePassCalls = scenePassCalls;
        renderInfo.scenePassTriangles = scenePassTriangles;
        renderInfo.sceneBuilds = sceneBuilds;
        renderInfo.width = tier().width;
        renderInfo.height = tier().height;
        renderInfo.quality = quality;

        lastFrame = frame;
        return frame;
      } catch (err) {
        addDiagnostic(
          `Render error: ${err instanceof Error ? err.message : 'unknown error'}`
        );
        return lastFrame ?? emptyFrameFallback();
      }
    },

    syncGpu() {
      if (disposed || contextLost) return;
      try {
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, syncPixel);
      } catch {
        // Ignore readback failure if context is unavailable
      }
    },

    getContext(): WebGL2RenderingContext | null {
      return disposed || contextLost ? null : gl;
    },

    resize(cssW: number, cssH: number) {
      // Internal resolution comes strictly from quality tier; canvas CSS scales maintaining 9:16
      if (cssW <= 0 || cssH <= 0 || disposed) return;
      const t = tier();
      if (opts.canvas.width !== t.width || opts.canvas.height !== t.height) {
        renderer.setSize(t.width, t.height, false);
      }
    },

    setQuality(nextQuality: RenderQuality) {
      if (nextQuality === quality || disposed) return;
      quality = nextQuality;
      allocateMainTargets();
      sceneCache.clear();
      renderInfo.width = tier().width;
      renderInfo.height = tier().height;
      renderInfo.quality = quality;
    },

    setLook(nextLook: RenderLook) {
      if (nextLook === look || disposed) return;
      look = nextLook;
      sceneCache.clear();
    },

    invalidateAssets() {
      assetVersion += 1;
    },

    pickAt(nx: number, ny: number): PickResult | null {
      if (disposed || contextLost || !lastIncomingGraph) return null;
      const ndc = normalizedToNdc(nx, ny);
      lastIncomingGraph.scene.updateMatrixWorld(true);
      pickCamera.updateMatrixWorld(true);
      raycaster.setFromCamera(new THREE.Vector2(ndc.x, ndc.y), pickCamera);
      const hits = raycaster.intersectObjects(lastIncomingGraph.scene.children, true);
      for (const hit of hits) {
        let cur: THREE.Object3D | null = hit.object;
        let visible = true;
        while (cur) {
          if (!cur.visible) {
            visible = false;
            break;
          }
          cur = cur.parent;
        }
        if (!visible) continue;
        const mod = hit.object.userData?.nodeModule as string | undefined;
        if (mod === 'light') continue;
        const nodeId = hit.object.userData?.nodeId as string | undefined;
        if (!nodeId) continue;
        const label =
          (hit.object.userData?.nodeLabel as string | undefined) || formatPickLabel(nodeId, mod);
        return {
          nodeId,
          label,
          distance: hit.distance,
          point: { x: hit.point.x, y: hit.point.y, z: hit.point.z },
        };
      }
      return null;
    },

    get info(): RenderInfo {
      return { ...renderInfo };
    },

    get diagnostics(): string[] {
      return diagnostics.slice();
    },

    get contextLost(): boolean {
      return contextLost;
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      lastIncomingGraph = null;
      opts.canvas.removeEventListener('webglcontextlost', onContextLost);
      opts.canvas.removeEventListener('webglcontextrestored', onContextRestored);

      sceneCache.clear();
      for (const geo of geometryCache.values()) {
        geo.dispose();
      }
      geometryCache.clear();

      rtA?.dispose();
      rtB?.dispose();
      disposeBloomTargets();
      envRT?.dispose();
      envRT = null;
      toonGradient.dispose();

      quadGeo.dispose();
      bgMat.dispose();
      brightMat.dispose();
      blurMat.dispose();
      compositeMat.dispose();

      renderer.dispose();
      try {
        renderer.forceContextLoss();
      } catch {
        // Ignore if context already lost
      }
      recordContextDisposed();
    },
  };
}
