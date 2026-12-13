import { SandboxVideoHost } from '@/lib/codeVideo/sandboxHost';
import type { GeneratedVideoCode } from '@/lib/codeVideo/types';

export interface ThreeCapabilityResult {
  supported: boolean;
  reason: string;
  webglVersion?: 'webgl2' | 'webgl1' | null;
  maxTextureSize?: number | null;
  testFrameMs?: number | null;
}

const MIN_REQUIRED_TEXTURE_SIZE = 512;

const PROBE_3D_VIDEO_CODE: GeneratedVideoCode = {
  version: 1,
  engine: 'canvas2d-code-v1',
  code: `
var _probeMesh = null;
function setup3D(scene, camera, THREE, api) {
  scene.background = new THREE.Color('#09090b');
  camera.position.set(0, 0, 3);
  camera.lookAt(0, 0, 0);
  var light = new THREE.DirectionalLight(0xffffff, 1.5);
  light.position.set(2, 3, 2);
  scene.add(light);
  var geo = new THREE.BoxGeometry(1, 1, 1);
  var mat = new THREE.MeshStandardMaterial({ color: 0xf5c451 });
  _probeMesh = new THREE.Mesh(geo, mat);
  scene.add(_probeMesh);
}
function update3D(t, state, api) {
  if (_probeMesh) {
    _probeMesh.rotation.y = t;
  }
}
`,
  meta: {
    title: 'WebGL Probe',
    aspect: '1:1',
    width: 128,
    height: 128,
    fps: 30,
    totalDuration: 1,
    language: 'en',
    palette: ['#09090b', '#f5c451', '#ffffff'],
    fontFamily: 'Inter',
  },
  scenesSummary: [{ id: 'probe', label: 'Probe', start: 0, end: 1 }],
};

let cachedResult: ThreeCapabilityResult | null = null;
let inFlightCheck: Promise<ThreeCapabilityResult> | null = null;

export function clearThreeCapabilityCache(): void {
  cachedResult = null;
  inFlightCheck = null;
}

function probeWebGLContext(doc: Document): {
  ok: boolean;
  webglVersion: 'webgl2' | 'webgl1' | null;
  maxTextureSize: number | null;
  reason: string;
} {
  let canvas: HTMLCanvasElement | null = null;
  let gl: WebGLRenderingContext | WebGL2RenderingContext | null = null;
  let webglVersion: 'webgl2' | 'webgl1' | null = null;

  try {
    canvas = doc.createElement('canvas');
    if (!canvas || typeof canvas.getContext !== 'function') {
      return {
        ok: false,
        webglVersion: null,
        maxTextureSize: null,
        reason: '3D is not supported on this device (canvas unavailable).',
      };
    }

    const attrs: WebGLContextAttributes = {
      antialias: true,
      preserveDrawingBuffer: true,
      alpha: false,
      powerPreference: 'high-performance',
    };

    const gl2 = canvas.getContext('webgl2', attrs) as WebGL2RenderingContext | null;
    if (gl2) {
      gl = gl2;
      webglVersion = 'webgl2';
    } else {
      const gl1 = (canvas.getContext('webgl', attrs) ||
        canvas.getContext('experimental-webgl', attrs)) as WebGLRenderingContext | null;
      if (gl1) {
        gl = gl1;
        webglVersion = 'webgl1';
      }
    }

    if (!gl) {
      return {
        ok: false,
        webglVersion: null,
        maxTextureSize: null,
        reason: '3D is not supported on this device (WebGL is unavailable).',
      };
    }

    if (typeof gl.isContextLost === 'function' && gl.isContextLost()) {
      return {
        ok: false,
        webglVersion,
        maxTextureSize: null,
        reason: '3D is not supported on this device (WebGL context lost).',
      };
    }

    const rawMaxTex =
      typeof gl.getParameter === 'function' ? Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) : 0;
    const maxTextureSize = Number.isFinite(rawMaxTex) && rawMaxTex > 0 ? rawMaxTex : null;

    if (!maxTextureSize || maxTextureSize < MIN_REQUIRED_TEXTURE_SIZE) {
      return {
        ok: false,
        webglVersion,
        maxTextureSize,
        reason: `3D is not supported on this device (max texture size ${maxTextureSize ?? 0}px is below ${MIN_REQUIRED_TEXTURE_SIZE}px).`,
      };
    }

    return {
      ok: true,
      webglVersion,
      maxTextureSize,
      reason: 'WebGL available',
    };
  } catch (err) {
    return {
      ok: false,
      webglVersion,
      maxTextureSize: null,
      reason:
        err instanceof Error && err.message
          ? err.message
          : '3D is not supported on this device.',
    };
  } finally {
    if (gl && typeof gl.getExtension === 'function') {
      try {
        const loseExt = gl.getExtension('WEBGL_lose_context');
        loseExt?.loseContext();
      } catch {
        // Ignore probe context release errors
      }
    }
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}

async function runCapabilityCheck(options?: {
  documentRef?: Document;
}): Promise<ThreeCapabilityResult> {
  const doc = options?.documentRef ?? (typeof document !== 'undefined' ? document : undefined);
  if (!doc) {
    return {
      supported: false,
      webglVersion: null,
      maxTextureSize: null,
      testFrameMs: null,
      reason: '3D is not supported in this environment (DOM/WebGL unavailable).',
    };
  }

  const probe = probeWebGLContext(doc);
  if (!probe.ok) {
    return {
      supported: false,
      webglVersion: probe.webglVersion,
      maxTextureSize: probe.maxTextureSize,
      testFrameMs: null,
      reason: probe.reason,
    };
  }

  let host: SandboxVideoHost | null = null;
  let bitmap: ImageBitmap | null = null;

  try {
    const startMs = typeof performance !== 'undefined' ? performance.now() : 0;
    host = await SandboxVideoHost.create({ enable3D: true });
    await host.init(PROBE_3D_VIDEO_CODE, {
      width: 128,
      height: 128,
      fps: 30,
      timeoutMs: 12_000,
    });
    bitmap = await host.renderFrameBitmap({
      timeSec: 0,
      width: 128,
      height: 128,
      duration: 1,
      fps: 30,
      frameIndex: 0,
      timeoutMs: 8_000,
    });
    const hostMs = host.getLastFrameRenderMs();
    const measuredMs =
      hostMs !== null
        ? hostMs
        : typeof performance !== 'undefined'
          ? Number((performance.now() - startMs).toFixed(2))
          : null;

    if (!bitmap || bitmap.width < 2 || bitmap.height < 2) {
      return {
        supported: false,
        webglVersion: probe.webglVersion,
        maxTextureSize: probe.maxTextureSize,
        testFrameMs: measuredMs,
        reason: '3D is not supported on this device (sandbox frame output was empty).',
      };
    }

    return {
      supported: true,
      webglVersion: probe.webglVersion,
      maxTextureSize: probe.maxTextureSize,
      testFrameMs: measuredMs,
      reason: `Supported (${probe.webglVersion === 'webgl2' ? 'WebGL2' : 'WebGL1'}, max texture ${probe.maxTextureSize}px, sandbox test render passed)`,
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err || '');
    return {
      supported: false,
      webglVersion: probe.webglVersion,
      maxTextureSize: probe.maxTextureSize,
      testFrameMs: null,
      reason: rawMsg || '3D is not supported on this device.',
    };
  } finally {
    if (bitmap) {
      try {
        bitmap.close();
      } catch {
        // Ignore
      }
    }
    host?.dispose();
  }
}

export async function checkThreeCapability(options?: {
  forceRefresh?: boolean;
  documentRef?: Document;
}): Promise<ThreeCapabilityResult> {
  if (!options?.forceRefresh && cachedResult) {
    return cachedResult;
  }
  if (!options?.forceRefresh && inFlightCheck) {
    return inFlightCheck;
  }

  const run = runCapabilityCheck({ documentRef: options?.documentRef })
    .then((result) => {
      cachedResult = result;
      return result;
    })
    .finally(() => {
      if (inFlightCheck === run) {
        inFlightCheck = null;
      }
    });

  inFlightCheck = run;
  return run;
}
