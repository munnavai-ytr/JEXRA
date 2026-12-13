import { isThreeVideoCode, validateGeneratedVideoCode } from './codeValidator';
import { buildSandboxIframeHtml } from './sandboxHtml';
import type { GeneratedVideoCode } from './types';

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (reason?: unknown) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Manages an isolated `<iframe sandbox="allow-scripts">` (opaque null origin)
 * for executing AI-generated Canvas 2D or Three.js video code.
 *
 * Supports two consumption modes:
 * 1) Preview mode (`renderFrameBitmap`): host communicates with sandbox via MessageChannel
 *    and returns a zero-copy transferred `ImageBitmap`.
 * 2) Worker Export mode (`handoffRenderPort`): parent binds a dedicated MessageChannel
 *    so `mp4Export.worker.ts` requests frames directly from the sandbox.
 */
export class SandboxVideoHost {
  private iframe: HTMLIFrameElement | null = null;
  private port: MessagePort | null = null;
  private readyPromise: Promise<void> | null = null;
  private disposed = false;
  private reqSeq = 0;
  private pending = new Map<number, PendingRequest>();
  private enable3D = false;
  private lastFrameRenderMs: number | null = null;

  private cleanupBootListener: (() => void) | null = null;

  private constructor(enable3D = false) {
    this.enable3D = enable3D;
  }

  static async create(opts?: { enable3D?: boolean }): Promise<SandboxVideoHost> {
    if (typeof document === 'undefined') {
      throw new Error('SandboxVideoHost requires a browser DOM environment.');
    }
    const host = new SandboxVideoHost(Boolean(opts?.enable3D));
    try {
      await host.mountIframe();
      return host;
    } catch (err) {
      host.dispose();
      throw err;
    }
  }

  getLastFrameRenderMs(): number | null {
    return this.lastFrameRenderMs;
  }

  private async mountIframe(): Promise<void> {
    if (this.readyPromise) return this.readyPromise;

    let threeBundleJs: string | undefined;
    if (this.enable3D) {
      const mod = await import('@/lib/three/threeSandboxBundle');
      threeBundleJs = mod.THREE_SANDBOX_BUNDLE_JS;
    }

    this.readyPromise = new Promise<void>((resolve, reject) => {
      const iframe = document.createElement('iframe');
      iframe.setAttribute('sandbox', 'allow-scripts');
      iframe.setAttribute('aria-hidden', 'true');
      iframe.tabIndex = -1;
      iframe.style.position = 'fixed';
      iframe.style.left = '-9999px';
      iframe.style.top = '-9999px';
      iframe.style.width = '2px';
      iframe.style.height = '2px';
      iframe.style.opacity = '0';
      iframe.style.pointerEvents = 'none';
      iframe.style.border = '0';

      const BOOT_TIMEOUT_MS = 15_000;
      const BIND_RETRY_INTERVAL_MS = 1_500;
      const MAX_BIND_RETRIES = 3;

      let settled = false;
      let iframeLoaded = false;
      let bindAttempts = 0;
      let retriesRemaining = MAX_BIND_RETRIES;
      let sandboxBootError = '';
      let bindRetryTimer: ReturnType<typeof setTimeout> | null = null;

      const handlePortMessage = (ev: MessageEvent<Record<string, unknown>>) => {
        const msg = ev.data;
        if (!msg) return;

        if (msg.type === 'sandbox-ready') {
          if (!settled) {
            settled = true;
            cleanupTimers();
            resolve();
          }
          return;
        }

        const reqId = typeof msg.reqId === 'number' ? msg.reqId : -1;
        const entry = this.pending.get(reqId);
        if (!entry) return;
        this.pending.delete(reqId);
        clearTimeout(entry.timer);

        if (msg.type === 'init-ok') {
          entry.resolve(undefined);
          return;
        }
        if (msg.type === 'frame' && msg.bitmap) {
          this.lastFrameRenderMs =
            typeof msg.renderMs === 'number' && Number.isFinite(msg.renderMs)
              ? msg.renderMs
              : null;
          entry.resolve(msg.bitmap as ImageBitmap);
          return;
        }
        if (msg.type === 'error') {
          const message =
            typeof msg.message === 'string' && msg.message
              ? msg.message
              : 'Sandbox execution failed.';
          const err = new Error(message);
          err.name = msg.phase === 'compile' ? 'SandboxCompileError' : 'SandboxRenderError';
          entry.reject(err);
          return;
        }
        entry.reject(new Error('Unexpected response from rendering sandbox.'));
      };

      const onWindowMessage = (ev: MessageEvent<Record<string, unknown>>) => {
        if (ev.source !== iframe.contentWindow) return;
        const data = ev.data;
        if (!data || data.type !== 'jexra-sandbox-boot-error') return;
        const msg =
          typeof data.message === 'string' && data.message.trim()
            ? data.message.trim()
            : 'Sandbox inline script failed to start.';
        sandboxBootError = msg;
        if (!settled) {
          settled = true;
          cleanupTimers();
          this.dispose();
          reject(new Error(`Isolated rendering sandbox failed to start: ${msg}`));
        }
      };

      window.addEventListener('message', onWindowMessage);

      const bootTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanupTimers();
        const details = [
          `iframe loaded: ${iframeLoaded ? 'yes' : 'no'}`,
          `bind attempts: ${bindAttempts}`,
          sandboxBootError ? `boot error: ${sandboxBootError}` : null,
        ]
          .filter(Boolean)
          .join(', ');
        this.dispose();
        reject(new Error(`Timed out initializing isolated rendering sandbox (${details}).`));
      }, BOOT_TIMEOUT_MS);

      const cleanupTimers = () => {
        clearTimeout(bootTimer);
        if (bindRetryTimer !== null) {
          clearTimeout(bindRetryTimer);
          bindRetryTimer = null;
        }
        window.removeEventListener('message', onWindowMessage);
        if (this.cleanupBootListener === cleanupTimers) {
          this.cleanupBootListener = null;
        }
      };
      this.cleanupBootListener = cleanupTimers;

      const sendBindPort = () => {
        if (settled || this.disposed || !iframe.contentWindow) return;
        if (this.port) {
          try {
            this.port.onmessage = null;
            this.port.close();
          } catch {
            // Ignore cleanup of unacknowledged port
          }
          this.port = null;
        }
        const channel = new MessageChannel();
        this.port = channel.port1;
        channel.port1.onmessage = handlePortMessage;
        channel.port1.start();

        bindAttempts += 1;
        try {
          iframe.contentWindow.postMessage({ type: 'jexra-bind-port' }, '*', [channel.port2]);
        } catch (err) {
          if (!settled) {
            settled = true;
            cleanupTimers();
            this.dispose();
            reject(err);
          }
          return;
        }

        if (retriesRemaining > 0 && !settled) {
          retriesRemaining -= 1;
          bindRetryTimer = setTimeout(() => {
            if (!settled && !this.disposed && iframeLoaded) {
              sendBindPort();
            }
          }, BIND_RETRY_INTERVAL_MS);
        }
      };

      iframe.onload = () => {
        iframeLoaded = true;
        sendBindPort();
      };

      iframe.onerror = () => {
        if (!settled) {
          settled = true;
          cleanupTimers();
          this.dispose();
          reject(new Error('Failed to load isolated rendering sandbox iframe.'));
        }
      };

      iframe.srcdoc = buildSandboxIframeHtml(
        threeBundleJs ? { threeBundleJs } : undefined
      );
      this.iframe = iframe;
      document.body.appendChild(iframe);
    });

    return this.readyPromise;
  }

  async init(
    videoCode: GeneratedVideoCode,
    opts?: {
      width?: number;
      height?: number;
      fps?: number;
      imageEntries?: { id: string; bitmap: ImageBitmap }[];
      timeoutMs?: number;
    }
  ): Promise<void> {
    if (this.disposed) {
      throw new Error('SandboxVideoHost has been disposed.');
    }

    const validation = validateGeneratedVideoCode(videoCode.code);
    if (!validation.ok) {
      throw new Error(validation.errors[0] || 'Generated video code failed security validation.');
    }

    if (validation.mode === '3d' && !this.enable3D) {
      this.enable3D = true;
      this.cleanupBootListener?.();
      this.cleanupBootListener = null;
      if (this.port) {
        try {
          this.port.postMessage({ type: 'dispose' });
          this.port.close();
        } catch {
          // Ignore
        }
        this.port = null;
      }
      if (this.iframe) {
        try {
          this.iframe.remove();
        } catch {
          // Ignore
        }
        this.iframe = null;
      }
      this.readyPromise = null;
    }

    await this.mountIframe();
    if (!this.port || this.disposed) {
      throw new Error('Sandbox message channel unavailable.');
    }

    const reqId = ++this.reqSeq;
    const timeoutMs = opts?.timeoutMs ?? 8000;
    const imageEntries = opts?.imageEntries ?? [];
    const transferables: Transferable[] = imageEntries.map((e) => e.bitmap);

    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(reqId);
        reject(new Error('Timed out compiling video code inside sandbox.'));
      }, timeoutMs);

      this.pending.set(reqId, {
        resolve: () => resolve(),
        reject,
        timer,
      });

      this.port!.postMessage(
        {
          type: 'init',
          reqId,
          code: validation.sanitizedCode,
          meta: {
            ...videoCode.meta,
            width: opts?.width ?? videoCode.meta.width,
            height: opts?.height ?? videoCode.meta.height,
            fps: opts?.fps ?? videoCode.meta.fps,
          },
          imageEntries,
        },
        transferables
      );
    });
  }

  async renderFrameBitmap(params: {
    timeSec: number;
    width: number;
    height: number;
    duration: number;
    fps: number;
    frameIndex: number;
    timeoutMs?: number;
  }): Promise<ImageBitmap> {
    if (this.disposed || !this.port) {
      throw new Error('SandboxVideoHost is not active.');
    }

    const reqId = ++this.reqSeq;
    const timeoutMs = params.timeoutMs ?? 4000;

    return new Promise<ImageBitmap>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(reqId);
        reject(
          new Error(
            `Frame ${params.frameIndex} render timed out inside sandbox (${timeoutMs}ms).`
          )
        );
      }, timeoutMs);

      this.pending.set(reqId, {
        resolve: (val) => resolve(val as ImageBitmap),
        reject,
        timer,
      });

      this.port!.postMessage({
        type: 'render',
        reqId,
        timeSec: params.timeSec,
        width: params.width,
        height: params.height,
        duration: params.duration,
        fps: params.fps,
        frameIndex: params.frameIndex,
      });
    });
  }

  /**
   * Attaches an external MessagePort directly to the already-initialized sandbox iframe
   * so a Web Worker (mp4Export.worker.ts) can request frames and receive ImageBitmaps
   * directly without bouncing pixel buffers through the main thread.
   */
  handoffRenderPort(portForSandbox: MessagePort): void {
    if (this.disposed || !this.iframe?.contentWindow) {
      throw new Error('SandboxVideoHost is not active for port handoff.');
    }
    this.iframe.contentWindow.postMessage({ type: 'jexra-bind-port' }, '*', [portForSandbox]);
  }

  /**
   * Re-binds a fresh main-thread control MessagePort after a worker handoff
   * so subsequent fallback attempts (`renderFrameBitmap`) continue working without re-init.
   */
  async reclaimHostPort(): Promise<void> {
    if (this.disposed || !this.iframe?.contentWindow) {
      throw new Error('SandboxVideoHost is not active for port reclaim.');
    }

    for (const [reqId, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new DOMException('Sandbox port rebound', 'AbortError'));
      this.pending.delete(reqId);
    }

    if (this.port) {
      try {
        this.port.close();
      } catch {
        // Ignore
      }
    }

    const channel = new MessageChannel();
    this.port = channel.port1;

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new Error('Timed out rebinding sandbox control port.'));
      }, 4000);

      channel.port1.onmessage = (ev: MessageEvent<Record<string, unknown>>) => {
        const msg = ev.data;
        if (!msg) return;

        if (msg.type === 'sandbox-ready') {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve();
          }
          return;
        }

        const reqId = typeof msg.reqId === 'number' ? msg.reqId : -1;
        const entry = this.pending.get(reqId);
        if (!entry) return;
        this.pending.delete(reqId);
        clearTimeout(entry.timer);

        if (msg.type === 'init-ok') {
          entry.resolve(undefined);
          return;
        }
        if (msg.type === 'frame' && msg.bitmap) {
          this.lastFrameRenderMs =
            typeof msg.renderMs === 'number' && Number.isFinite(msg.renderMs)
              ? msg.renderMs
              : null;
          entry.resolve(msg.bitmap as ImageBitmap);
          return;
        }
        if (msg.type === 'error') {
          const message =
            typeof msg.message === 'string' && msg.message
              ? msg.message
              : 'Sandbox execution failed.';
          const err = new Error(message);
          err.name = msg.phase === 'compile' ? 'SandboxCompileError' : 'SandboxRenderError';
          entry.reject(err);
          return;
        }
        entry.reject(new Error('Unexpected response from rendering sandbox.'));
      };

      channel.port1.start();
      try {
        this.iframe!.contentWindow!.postMessage({ type: 'jexra-bind-port' }, '*', [
          channel.port2,
        ]);
      } catch (err) {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(err);
        }
      }
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.cleanupBootListener?.();
    this.cleanupBootListener = null;

    for (const [reqId, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new DOMException('Sandbox disposed', 'AbortError'));
      this.pending.delete(reqId);
    }

    if (this.port) {
      try {
        this.port.postMessage({ type: 'dispose' });
        this.port.close();
      } catch {
        // Ignore cleanup errors
      }
      this.port = null;
    }

    if (this.iframe) {
      try {
        this.iframe.remove();
      } catch {
        // Ignore DOM removal errors
      }
      this.iframe = null;
    }
  }
}

/**
 * Loads any approved `uploadedImageId` stored in IndexedDB into transferable `ImageBitmap`s
 * on the parent page (the sandboxed iframe itself has ZERO IndexedDB access).
 */
export async function loadApprovedCodeVideoImageBitmaps(
  uploadedImageId?: string
): Promise<{ id: string; bitmap: ImageBitmap }[]> {
  if (!uploadedImageId || typeof createImageBitmap === 'undefined') {
    return [];
  }
  try {
    const { loadUploadedImageBlob } = await import('@/lib/cryptoVault');
    const stored = await loadUploadedImageBlob(uploadedImageId);
    if (!stored?.blob) return [];
    const bmp = await createImageBitmap(stored.blob);
    return [{ id: 'uploaded', bitmap: bmp }];
  } catch {
    return [];
  }
}

/**
 * Renders a thumbnail JPEG data URL for a Code-to-Video project by running
 * its generated code cleanly inside `SandboxVideoHost` at a representative sample frame.
 */
export async function renderCodeVideoThumbnailDataUrl(
  videoCode: GeneratedVideoCode,
  maxDim = 260
): Promise<string | null> {
  if (typeof document === 'undefined') return null;

  const srcW = Math.max(1, videoCode.meta.width);
  const srcH = Math.max(1, videoCode.meta.height);
  const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
  const w = Math.max(64, Math.round((srcW * scale) / 2) * 2);
  const h = Math.max(64, Math.round((srcH * scale) / 2) * 2);

  let host: SandboxVideoHost | null = null;
  let bitmap: ImageBitmap | null = null;

  try {
    const imageEntries = await loadApprovedCodeVideoImageBitmaps(
      videoCode.meta.uploadedImageId
    );
    const enable3D =
      (videoCode.meta.renderMode ??
        (isThreeVideoCode(videoCode.code) ? '3d' : '2d')) === '3d';
    host = await SandboxVideoHost.create({
      enable3D,
    });
    await host.init(videoCode, { width: w, height: h, imageEntries });

    const sampleTime = Math.min(
      Math.max(0.45, videoCode.meta.totalDuration * 0.14),
      Math.max(0.2, videoCode.meta.totalDuration * 0.5)
    );
    bitmap = await host.renderFrameBitmap({
      timeSec: sampleTime,
      width: w,
      height: h,
      duration: videoCode.meta.totalDuration,
      fps: videoCode.meta.fps,
      frameIndex: Math.floor(sampleTime * videoCode.meta.fps),
    });

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return null;
    ctx.fillStyle = '#09090b';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bitmap, 0, 0, w, h);
    return canvas.toDataURL('image/jpeg', 0.78);
  } catch {
    return null;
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
