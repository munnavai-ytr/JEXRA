'use client';

import { useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import type { VideoSpec } from '@/lib/engine';
import { sceneSignature, thumbnailTimes } from '@/lib/editor/timeline';
import { readTimelineThumbsEnabled } from '@/lib/gfx/timelineThumbsPref';

const MAX_THUMB_CACHE_ENTRIES = 160;
const CAPTURE_GAP_MS = 120;
const WAIT_READY_POLL_MS = 60;
const MAX_WAIT_READY_ATTEMPTS = 25;

// Module-level cache keyed by `${sceneSignature}:${t}` so unchanged scenes reuse frames across edits
const THUMB_CACHE = new Map<string, string>();

function cacheSet(key: string, val: string) {
  if (THUMB_CACHE.has(key)) {
    THUMB_CACHE.delete(key);
  }
  THUMB_CACHE.set(key, val);
  while (THUMB_CACHE.size > MAX_THUMB_CACHE_ENTRIES) {
    const oldest = THUMB_CACHE.keys().next().value;
    if (oldest === undefined) break;
    THUMB_CACHE.delete(oldest);
  }
}

interface AbortToken {
  aborted: boolean;
  abort: () => void;
  onAbort: (cb: () => void) => () => void;
}

function createAbortToken(): AbortToken {
  const listeners = new Set<() => void>();
  const token: AbortToken = {
    aborted: false,
    abort() {
      if (token.aborted) return;
      token.aborted = true;
      for (const cb of listeners) cb();
      listeners.clear();
    },
    onAbort(cb: () => void) {
      if (token.aborted) {
        cb();
        return () => {};
      }
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
  };
  return token;
}

function sleepAbortable(ms: number, token: AbortToken): Promise<void> {
  if (token.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    let off = () => {};
    const id = window.setTimeout(() => {
      off();
      resolve();
    }, ms);
    off = token.onAbort(() => {
      window.clearTimeout(id);
      resolve();
    });
  });
}

export interface TimelineThumbnailProgress {
  capturing: boolean;
  progress: number;
}

interface UseTimelineThumbnailsArgs {
  spec: VideoSpec;
  active: boolean;
  sleep: boolean;
  playing: boolean;
  busy: boolean;
  interacting: boolean;
  captureFrameRef: MutableRefObject<
    ((t: number, opts?: { unedited?: boolean }) => Promise<string | null>) | null
  >;
  restoreTimeRef: MutableRefObject<number>;
  onRestoreTime: (t: number) => void;
}

export function useTimelineThumbnails({
  spec,
  active,
  sleep,
  playing,
  busy,
  interacting,
  captureFrameRef,
  restoreTimeRef,
  onRestoreTime,
}: UseTimelineThumbnailsArgs): {
  thumbs: Record<string, string>;
  enabled: boolean;
  progressState: TimelineThumbnailProgress;
} {
  const [prefEnabled, setPrefEnabled] = useState<boolean>(() =>
    readTimelineThumbsEnabled()
  );
  const [rev, setRev] = useState(0);
  const [progressState, setProgressState] = useState<TimelineThumbnailProgress>({
    capturing: false,
    progress: 0,
  });

  // Keys where capture returned null are skipped so muted fallback stays active without infinite retries
  const [failedKeys, setFailedKeys] = useState<Record<string, true>>({});
  const interactingRef = useRef<boolean>(interacting);
  useEffect(() => {
    interactingRef.current = interacting;
  }, [interacting]);

  useEffect(() => {
    const sync = () => setPrefEnabled(readTimelineThumbsEnabled());
    window.addEventListener('jexra:timelinethumbs', sync);
    return () => window.removeEventListener('jexra:timelinethumbs', sync);
  }, []);

  // Thumbnails are always computed from the spec without edit
  const baseScenes = useMemo(() => {
    if (!spec.edit) return spec.scenes;
    const { edit: _drop, ...baseSpec } = spec;
    void _drop;
    return baseSpec.scenes;
  }, [spec]);

  const signatures = useMemo(
    () => baseScenes.map((s) => sceneSignature(s)),
    [baseScenes]
  );

  const slots = useMemo(
    () => thumbnailTimes(baseScenes, 1.5, 24),
    [baseScenes]
  );

  const slotKeys = useMemo(
    () =>
      slots.map((slot) => ({
        slot,
        cacheKey: `${signatures[slot.sceneIndex] ?? slot.sceneId}:${slot.t}`,
      })),
    [slots, signatures]
  );

  const thumbs = useMemo(() => {
    void rev;
    if (!prefEnabled) return {};
    const out: Record<string, string> = {};
    for (const item of slotKeys) {
      const cached = THUMB_CACHE.get(item.cacheKey);
      if (cached) {
        out[item.cacheKey] = cached;
      }
    }
    return out;
  }, [prefEnabled, slotKeys, rev]);

  const missing = useMemo(
    () => {
      void rev;
      return prefEnabled
        ? slotKeys.filter(
            (item) =>
              !THUMB_CACHE.has(item.cacheKey) && !failedKeys[item.cacheKey]
          )
        : [];
    },
    [prefEnabled, slotKeys, failedKeys, rev]
  );

  const eligible =
    prefEnabled &&
    active &&
    !sleep &&
    !playing &&
    !busy &&
    !interacting &&
    missing.length > 0;

  useEffect(() => {
    if (!eligible) return;

    const token = createAbortToken();
    const savedTime = restoreTimeRef.current;
    let didCapture = false;

    const run = async () => {
      let attempts = 0;
      while (!token.aborted && !captureFrameRef.current && attempts < MAX_WAIT_READY_ATTEMPTS) {
        attempts += 1;
        await sleepAbortable(WAIT_READY_POLL_MS, token);
      }

      if (token.aborted || !captureFrameRef.current) return;

      setProgressState({ capturing: true, progress: 0.05 });

      const queue = missing.slice();
      for (let i = 0; i < queue.length; i += 1) {
        if (token.aborted) break;
        if (i > 0) {
          await sleepAbortable(CAPTURE_GAP_MS, token);
          if (token.aborted) break;
        }
        const fn = captureFrameRef.current;
        if (!fn) break;

        didCapture = true;
        const item = queue[i];
        const dataUrl = await fn(item.slot.t, { unedited: true });
        if (dataUrl) {
          cacheSet(item.cacheKey, dataUrl);
          setRev((r) => r + 1);
        } else if (!token.aborted) {
          setFailedKeys((prev) =>
            prev[item.cacheKey] ? prev : { ...prev, [item.cacheKey]: true }
          );
        }

        if (!token.aborted) {
          setProgressState({
            capturing: true,
            progress: Math.min(1, (i + 1) / queue.length),
          });
        }
      }

      if (didCapture && !interactingRef.current) {
        onRestoreTime(savedTime);
      }
      if (!token.aborted) {
        setProgressState({ capturing: false, progress: 1 });
      }
    };

    void run();

    return () => {
      token.abort();
      if (didCapture && !interactingRef.current) {
        onRestoreTime(savedTime);
      }
      Promise.resolve().then(() => {
        setProgressState({ capturing: false, progress: 0 });
      });
    };
  }, [eligible, missing, captureFrameRef, restoreTimeRef, onRestoreTime]);

  return {
    thumbs,
    enabled: prefEnabled,
    progressState,
  };
}
