'use client';

import { getCallLog } from '@/lib/ai/callLog';
import { useAiStore } from '@/lib/ai/useAiStore';
import {
  isElevenMetaConnected,
  useConnectionsStore,
} from '@/lib/connections/useConnectionsStore';
import { ensureFreshCredentials } from '@/lib/connections/elevenlabs/oauth/browser/tokenStore';
import { listModels } from '@/lib/connections/elevenlabs/browser/api';
import { deleteVoice, getVoice, putVoice } from '@/lib/audio/voiceStore';
import { usePacksStore } from '@/lib/packs/usePacksStore';
import { APP_VERSION } from '@/lib/logging/errorLogger';
import {
  scrubHealthText,
  type HealthCheckOutcome,
  type HealthProbe,
} from './featureHealth';

export function collectLastHealthErrors(): string[] {
  const errors: string[] = [];
  const callLog = getCallLog();
  for (let i = callLog.length - 1; i >= 0 && errors.length < 5; i -= 1) {
    const entry = callLog[i];
    if (!entry.ok) {
      const msg = [
        entry.purpose ? `[${entry.purpose}]` : '[ai]',
        entry.status !== undefined ? `HTTP ${entry.status}` : entry.kind ?? 'error',
        entry.providerMessage ?? '',
      ]
        .filter(Boolean)
        .join(' ');
      errors.push(scrubHealthText(msg));
    }
  }
  return errors.slice(0, 5);
}

async function probeIndexedDb(): Promise<HealthCheckOutcome> {
  if (typeof indexedDB === 'undefined') {
    return { status: 'fail', reason: 'IndexedDB is not available in this browser.' };
  }
  const dbName = 'jexra-health-probe';
  return await new Promise<HealthCheckOutcome>((resolve) => {
    let settled = false;
    const done = (outcome: HealthCheckOutcome) => {
      if (settled) return;
      settled = true;
      resolve(outcome);
    };
    try {
      const req = indexedDB.open(dbName, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('kv')) {
          db.createObjectStore('kv');
        }
      };
      req.onblocked = () => {
        done({ status: 'warn', reason: 'IndexedDB open was blocked by another tab.' });
      };
      req.onerror = () => {
        done({ status: 'fail', reason: req.error?.message ?? 'IndexedDB could not open.' });
      };
      req.onsuccess = () => {
        const db = req.result;
        try {
          const tx = db.transaction('kv', 'readwrite');
          const store = tx.objectStore('kv');
          const probeVal = `ok-${APP_VERSION}`;
          store.put(probeVal, 'probe');
          const getReq = store.get('probe');
          let readVal: unknown = null;
          getReq.onsuccess = () => {
            readVal = getReq.result;
          };
          store.delete('probe');
          tx.oncomplete = () => {
            db.close();
            if (readVal === probeVal) {
              done({ status: 'ok', reason: 'Read/write succeeded.' });
            } else {
              done({ status: 'warn', reason: 'Write finished, readback mismatched.' });
            }
          };
          tx.onerror = () => {
            db.close();
            done({ status: 'fail', reason: tx.error?.message ?? 'IndexedDB transaction failed.' });
          };
          tx.onabort = () => {
            db.close();
            done({ status: 'fail', reason: 'IndexedDB transaction aborted.' });
          };
        } catch (err) {
          db.close();
          done({
            status: 'fail',
            reason: err instanceof Error ? err.message : 'IndexedDB read/write error.',
          });
        }
      };
    } catch (err) {
      done({
        status: 'fail',
        reason: err instanceof Error ? err.message : 'IndexedDB threw an error.',
      });
    }
  });
}

function probeWebGl2(): HealthCheckOutcome {
  if (typeof document === 'undefined') {
    return { status: 'fail', reason: 'No browser document available.' };
  }
  const canvas = document.createElement('canvas');
  canvas.width = 4;
  canvas.height = 4;
  const gl = canvas.getContext('webgl2', {
    antialias: false,
    alpha: false,
    depth: false,
    preserveDrawingBuffer: false,
  });
  if (!gl) {
    return { status: 'fail', reason: 'WebGL2 context could not be created.' };
  }
  const renderer = (() => {
    try {
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      if (dbg) {
        const val = gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL);
        if (typeof val === 'string' && val.trim()) return val.trim();
      }
      const basic = gl.getParameter(gl.RENDERER);
      return typeof basic === 'string' ? basic : 'WebGL2';
    } catch {
      return 'WebGL2';
    }
  })();
  try {
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    // Ignore context loss cleanup error
  }
  return { status: 'ok', reason: `Ready (${renderer.slice(0, 64)}).` };
}

async function probeWebCodecs(): Promise<HealthCheckOutcome> {
  const hasVideo = typeof VideoEncoder !== 'undefined' && typeof VideoEncoder.isConfigSupported === 'function';
  const hasAudio = typeof AudioEncoder !== 'undefined' && typeof AudioEncoder.isConfigSupported === 'function';
  if (!hasVideo) {
    return { status: 'fail', reason: 'VideoEncoder (WebCodecs) is not supported in this browser.' };
  }
  const vRes = await VideoEncoder.isConfigSupported({
    codec: 'avc1.42001f',
    width: 720,
    height: 1280,
    bitrate: 3_000_000,
    framerate: 30,
  });
  if (!vRes.supported) {
    return { status: 'fail', reason: 'H.264 video encoding is not supported.' };
  }
  if (!hasAudio) {
    return { status: 'warn', reason: 'H.264 ready; AudioEncoder (AAC) unavailable.' };
  }
  const aRes = await AudioEncoder.isConfigSupported({
    codec: 'mp4a.40.2',
    numberOfChannels: 2,
    sampleRate: 48000,
    bitrate: 128_000,
  });
  if (!aRes.supported) {
    return { status: 'warn', reason: 'H.264 ready; AAC audio encoding not supported.' };
  }
  return { status: 'ok', reason: 'H.264 720×1280 + AAC ready.' };
}

export function createBrowserHealthProbes(): HealthProbe[] {
  return [
    {
      id: 'ai_key',
      label: 'AI key & model',
      run: () => {
        const state = useAiStore.getState();
        const active = state.keys.find((k) => k.id === state.activeKeyId) ?? null;
        if (!active) {
          return { status: 'warn', reason: 'No active AI key configured on this device.' };
        }
        const model = state.modelByKey[active.id] || '';
        return {
          status: 'ok',
          reason: model
            ? `${active.providerId} · ${model} (key •••• ${active.last4})`
            : `${active.providerId} (key •••• ${active.last4}, default model)`,
        };
      },
    },
    {
      id: 'last_ai_call',
      label: 'Last AI call',
      run: () => {
        const log = getCallLog();
        const last = log.length > 0 ? log[log.length - 1] : null;
        if (!last) {
          return { status: 'warn', reason: 'No AI calls recorded in this browser yet.' };
        }
        const purpose = last.purpose ? `${last.purpose} · ` : '';
        if (last.ok) {
          return {
            status: 'ok',
            reason: `${purpose}${last.model} succeeded in ${last.latencyMs} ms.`,
          };
        }
        return {
          status: 'fail',
          reason: `${purpose}${last.status !== undefined ? `HTTP ${last.status}` : last.kind ?? 'error'} ${last.providerMessage ?? ''}`.trim(),
        };
      },
    },
    {
      id: 'elevenlabs',
      label: 'ElevenLabs voice',
      timeoutMs: 6000,
      run: async () => {
        const meta = useConnectionsStore.getState().elevenlabs;
        if (!isElevenMetaConnected(meta)) {
          return { status: 'warn', reason: 'ElevenLabs is not connected.' };
        }
        const fresh = await ensureFreshCredentials();
        if (!fresh.ok) {
          return { status: 'fail', reason: fresh.message };
        }
        const models = await listModels(fresh.creds, { timeoutMs: 4500 });
        return {
          status: models.length > 0 ? 'ok' : 'warn',
          reason:
            models.length > 0
              ? `Reachable (${models.length} models listed, free check).`
              : 'Connected, but no models returned.',
        };
      },
    },
    {
      id: 'webgl2',
      label: '3D graphics (WebGL2)',
      run: probeWebGl2,
    },
    {
      id: 'webcodecs',
      label: 'Video export (WebCodecs)',
      timeoutMs: 4000,
      run: probeWebCodecs,
    },
    {
      id: 'indexeddb',
      label: 'IndexedDB storage',
      timeoutMs: 4000,
      run: probeIndexedDb,
    },
    {
      id: 'voice_store',
      label: 'Voice storage',
      timeoutMs: 4000,
      run: async () => {
        const scope = '__health_probe__';
        const asset = 'check';
        const wrote = await putVoice(scope, asset, new Blob(['ok'], { type: 'text/plain' }));
        if (!wrote) {
          return { status: 'fail', reason: 'Could not write to on-device voice store.' };
        }
        const read = await getVoice(scope, asset);
        await deleteVoice(scope, asset);
        if (!read) {
          return { status: 'fail', reason: 'Write succeeded, but readback failed.' };
        }
        return { status: 'ok', reason: 'Read/write succeeded.' };
      },
    },
    {
      id: 'packs',
      label: 'Video types store',
      run: () => {
        const state = usePacksStore.getState();
        const total = state.packs.length;
        const userCount = state.userPacks.length;
        if (total === 0) {
          return { status: 'warn', reason: 'Video types store has not hydrated yet.' };
        }
        return {
          status: 'ok',
          reason: `${total - userCount} built-in · ${userCount} custom loaded.`,
        };
      },
    },
    {
      id: 'edit_router',
      label: 'AI edit router',
      run: () => {
        const log = getCallLog();
        const lastRevise = [...log].reverse().find((e) => e.purpose === 'revise') ?? null;
        if (!lastRevise) {
          return { status: 'warn', reason: 'No edit/revise call recorded yet.' };
        }
        if (lastRevise.ok) {
          return {
            status: 'ok',
            reason: `Last edit routed via ${lastRevise.model} in ${lastRevise.latencyMs} ms.`,
          };
        }
        return {
          status: 'fail',
          reason: `Last edit failed (${lastRevise.status !== undefined ? `HTTP ${lastRevise.status}` : lastRevise.kind ?? 'error'}).`,
        };
      },
    },
    {
      id: 'app_sw',
      label: 'App & offline worker',
      timeoutMs: 3000,
      run: async () => {
        if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
          return { status: 'warn', reason: `v${APP_VERSION} · Service worker not supported.` };
        }
        const reg = await navigator.serviceWorker.getRegistration();
        if (!reg) {
          return { status: 'warn', reason: `v${APP_VERSION} · No active offline worker.` };
        }
        const state = reg.active?.state ?? reg.installing?.state ?? reg.waiting?.state ?? 'unknown';
        return {
          status: reg.active ? 'ok' : 'warn',
          reason: `v${APP_VERSION} · Service worker ${state}.`,
        };
      },
    },
  ];
}
