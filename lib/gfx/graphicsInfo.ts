export interface GraphicsInfoSnapshot {
  userAgent: string;
  deviceMemory?: number;
  hardwareConcurrency?: number;
  devicePixelRatio: number;
  screenWidth: number;
  screenHeight: number;
  webgl2Supported: boolean;
  webglRenderer?: string | null;
  webglVendor?: string | null;
  maxTextureSize?: number | null;
  maxRenderbufferSize?: number | null;
  offscreenCanvasSupported: boolean;
  videoEncoderSupported: boolean;
  audioEncoderSupported: boolean;
  contextLostCount: number;
  contextRestoredCount: number;
  safeModeEnabled: boolean;
  performanceModeEnabled?: boolean;
  previewSleepEnabled?: boolean;
  previewSleeping?: boolean;
  webglContextsAlive?: number;
}

export function parseBrowserFamily(ua: string): string {
  const raw = ua.trim();
  if (!raw) return 'Unknown';

  const edg = raw.match(/Edg(?:A|iOS)?\/(\d+[\d.]*)/);
  if (edg) return `Edge ${edg[1]}`;

  const opr = raw.match(/(?:OPR|Opera)\/(\d+[\d.]*)/);
  if (opr) return `Opera ${opr[1]}`;

  const samsung = raw.match(/SamsungBrowser\/(\d+[\d.]*)/);
  if (samsung) return `Samsung Internet ${samsung[1]}`;

  const fx = raw.match(/Firefox\/(\d+[\d.]*)/);
  if (fx) return `Firefox ${fx[1]}`;

  const crios = raw.match(/CriOS\/(\d+[\d.]*)/);
  if (crios) return `Chrome iOS ${crios[1]}`;

  const chrome = raw.match(/Chrome\/(\d+[\d.]*)/);
  if (chrome) return `Chrome ${chrome[1]}`;

  const safari = raw.match(/Version\/(\d+[\d.]*).*Safari\//);
  if (safari) return `Safari ${safari[1]}`;

  return 'Unknown browser';
}

export function formatGraphicsInfo(snap: GraphicsInfoSnapshot): string {
  const browser = parseBrowserFamily(snap.userAgent);
  const mem =
    typeof snap.deviceMemory === 'number' && Number.isFinite(snap.deviceMemory)
      ? `${snap.deviceMemory} GB`
      : 'n/a';
  const cores =
    typeof snap.hardwareConcurrency === 'number' && Number.isFinite(snap.hardwareConcurrency)
      ? `${snap.hardwareConcurrency}`
      : 'n/a';
  const dpr = Number.isFinite(snap.devicePixelRatio) ? snap.devicePixelRatio.toFixed(2) : 'n/a';

  const perfOn = snap.performanceModeEnabled ?? snap.safeModeEnabled;

  return [
    `Performance mode: ${perfOn ? 'ON' : 'OFF'}`,
    `Safe graphics: ${snap.safeModeEnabled ? 'ON' : 'OFF'}`,
    `Browser: ${browser}`,
    `Hardware: memory=${mem}, cores=${cores}, dpr=${dpr}, screen=${snap.screenWidth}x${snap.screenHeight}`,
    `WebGL2: ${snap.webgl2Supported ? 'supported' : 'unavailable'}`,
    `GPU Vendor: ${snap.webglVendor || 'unavailable'}`,
    `GPU Renderer: ${snap.webglRenderer || 'unavailable'}`,
    `Limits: MAX_TEXTURE_SIZE=${snap.maxTextureSize ?? 'n/a'}, MAX_RENDERBUFFER_SIZE=${snap.maxRenderbufferSize ?? 'n/a'}`,
    `APIs: OffscreenCanvas=${snap.offscreenCanvasSupported ? 'yes' : 'no'}, VideoEncoder=${snap.videoEncoderSupported ? 'yes' : 'no'}, AudioEncoder=${snap.audioEncoderSupported ? 'yes' : 'no'}`,
    `Context events (session): lost=${snap.contextLostCount}, restored=${snap.contextRestoredCount}`,
    `Preview sleep: ${snap.previewSleepEnabled !== false ? 'ON' : 'OFF'} (currently sleeping: ${snap.previewSleeping ? 'yes' : 'no'})`,
    `WebGL contexts alive: ${snap.webglContextsAlive ?? 0}`,
  ].join('\n');
}

export function collectBrowserGraphicsInfo(
  contextCounts: { lost: number; restored: number },
  safeModeEnabled: boolean
): GraphicsInfoSnapshot {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return {
      userAgent: '',
      devicePixelRatio: 1,
      screenWidth: 0,
      screenHeight: 0,
      webgl2Supported: false,
      offscreenCanvasSupported: false,
      videoEncoderSupported: false,
      audioEncoderSupported: false,
      contextLostCount: contextCounts.lost,
      contextRestoredCount: contextCounts.restored,
      safeModeEnabled,
    };
  }

  const nav = window.navigator as Navigator & { deviceMemory?: number };
  let webgl2Supported = false;
  let webglRenderer: string | null = null;
  let webglVendor: string | null = null;
  let maxTextureSize: number | null = null;
  let maxRenderbufferSize: number | null = null;

  let canvas: HTMLCanvasElement | null = null;
  let gl: WebGL2RenderingContext | null = null;
  try {
    canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    gl = canvas.getContext('webgl2', { failIfMajorPerformanceCaveat: false });
    if (gl) {
      webgl2Supported = true;
      const debugExt = gl.getExtension('WEBGL_debug_renderer_info');
      if (debugExt) {
        try {
          webglRenderer = String(gl.getParameter(debugExt.UNMASKED_RENDERER_WEBGL) ?? '');
          webglVendor = String(gl.getParameter(debugExt.UNMASKED_VENDOR_WEBGL) ?? '');
        } catch {
          webglRenderer = String(gl.getParameter(gl.RENDERER) ?? '');
          webglVendor = String(gl.getParameter(gl.VENDOR) ?? '');
        }
      } else {
        webglRenderer = String(gl.getParameter(gl.RENDERER) ?? '');
        webglVendor = String(gl.getParameter(gl.VENDOR) ?? '');
      }
      const texSize = gl.getParameter(gl.MAX_TEXTURE_SIZE);
      const rbSize = gl.getParameter(gl.MAX_RENDERBUFFER_SIZE);
      maxTextureSize = typeof texSize === 'number' ? texSize : null;
      maxRenderbufferSize = typeof rbSize === 'number' ? rbSize : null;
    }
  } catch {
    webgl2Supported = false;
  } finally {
    try {
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
      // ignore cleanup failure
    }
    canvas = null;
    gl = null;
  }

  return {
    userAgent: nav.userAgent || '',
    deviceMemory: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : undefined,
    hardwareConcurrency:
      typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : undefined,
    devicePixelRatio: window.devicePixelRatio || 1,
    screenWidth: window.screen?.width || window.innerWidth || 0,
    screenHeight: window.screen?.height || window.innerHeight || 0,
    webgl2Supported,
    webglRenderer,
    webglVendor,
    maxTextureSize,
    maxRenderbufferSize,
    offscreenCanvasSupported: typeof OffscreenCanvas !== 'undefined',
    videoEncoderSupported: typeof VideoEncoder !== 'undefined',
    audioEncoderSupported: typeof AudioEncoder !== 'undefined',
    contextLostCount: contextCounts.lost,
    contextRestoredCount: contextCounts.restored,
    safeModeEnabled,
  };
}
