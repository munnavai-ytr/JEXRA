'use client';

import React from 'react';
import {
  Camera,
  Image as ImageIcon,
  Loader2,
  Moon,
  Pause,
  Play,
  Power,
  Repeat,
  RotateCcw,
  Sun,
  Sunrise,
} from 'lucide-react';
import type { SetHour, SetStillCam } from '@/lib/shortkit/engine/sets/types';
import type { LeakCheckResult } from '@/lib/shortkit/engine/leakGuard';
import type { Heat } from '@/lib/shortkit/engine/safety';

export type PreviewScaleId = '360p' | '540p' | '1080p';
export type CameraChoice = 'original' | 'demo';

export interface SetStillThumb {
  id: string;
  label: string;
  blobUrl: string;
}

export interface StatusInfo {
  skyOk: boolean | null;
  skyResolution: '1k' | '2k';
  fps: number;
  avgMs: number | null;
  dropped: number;
  geometries: number;
  textures: number;
  calls: number;
  triangles: number;
  buildMs: number | null;
  heapMb: number | null;
}

function formatFrameTime(frame: number, fps = 30): string {
  const totalSeconds = Math.max(0, frame) / fps;
  const mins = Math.floor(totalSeconds / 60);
  const secs = (totalSeconds % 60).toFixed(1).padStart(4, '0');
  return `${mins}:${secs}`;
}

function hourIcon(h: SetHour) {
  if (h === 'night') return <Moon className="w-4 h-4" />;
  if (h === 'dawn') return <Sunrise className="w-4 h-4" />;
  return <Sun className="w-4 h-4" />;
}

function hourLabel(h: SetHour): string {
  if (h === 'night') return 'Night';
  if (h === 'dawn') return 'Dawn';
  return 'Afternoon';
}

export const SetStillsPanel = React.memo(function SetStillsPanel({
  setName,
  stillCams,
  stills,
  capturing,
  disabled,
  hotReason,
  onCapture,
}: {
  setName: string;
  stillCams: SetStillCam[];
  stills: SetStillThumb[];
  capturing: boolean;
  disabled: boolean;
  hotReason?: string | null;
  onCapture: () => void;
}) {
  return (
    <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3.5 space-y-2.5">
      <div className="flex items-center justify-between">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--jx-text-2)] flex items-center gap-1.5">
          <ImageIcon className="w-3.5 h-3.5" />
          <span>Set stills (3 angles · 0.35)</span>
        </h2>
        <button
          type="button"
          disabled={disabled}
          onClick={onCapture}
          className="rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-2.5 py-1 text-[11px] font-semibold text-[var(--jx-text)] disabled:opacity-50"
        >
          {capturing ? 'Capturing…' : stills.length > 0 ? 'Refresh' : 'Capture stills'}
        </button>
      </div>

      {hotReason && (
        <div className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
          {hotReason}
        </div>
      )}

      <div className="grid grid-cols-3 gap-2">
        {stillCams.map((cam) => {
          const thumb = stills.find((t) => t.id === cam.id);
          return (
            <div
              key={cam.id}
              className="rounded-xl overflow-hidden border border-[var(--jx-border)] bg-[var(--jx-surface-2)]"
            >
              <div className="aspect-[9/16] w-full bg-black/15 flex items-center justify-center">
                {thumb ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={thumb.blobUrl}
                    alt={`${setName} ${cam.label}`}
                    className="w-full h-full object-cover"
                  />
                ) : capturing ? (
                  <Loader2 className="w-4 h-4 animate-spin text-[var(--jx-text-2)]" />
                ) : (
                  <span className="px-2 text-[10px] font-mono text-center text-[var(--jx-text-2)]">
                    Not captured
                  </span>
                )}
              </div>
              <div className="px-1.5 py-1 text-[10px] font-mono text-center text-[var(--jx-text-2)] truncate">
                {cam.label}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
});

export const TransportPanel = React.memo(function TransportPanel({
  engineRunning,
  playing,
  loop,
  frame,
  totalFrames = 300,
  disabled,
  resetDisabled,
  autoPauseNotice,
  onTogglePlay,
  onLoopToggle,
  onSeek,
  onStopEngine,
  onResetEngine,
}: {
  engineRunning: boolean;
  playing: boolean;
  loop: boolean;
  frame: number;
  totalFrames?: number;
  disabled: boolean;
  resetDisabled?: boolean;
  autoPauseNotice: string | null;
  onTogglePlay: () => void;
  onLoopToggle: (next: boolean) => void;
  onSeek: (next: number) => void;
  onStopEngine: () => void;
  onResetEngine: () => void;
}) {
  const maxFrame = Math.max(1, Math.round(totalFrames)) - 1;
  const clampedFrame = Math.min(maxFrame, Math.max(0, frame));

  return (
    <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={!engineRunning || disabled}
          onClick={onTogglePlay}
          className="flex-1 min-w-[96px] min-h-[42px] rounded-xl jexra-gradient px-3 py-2 text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50"
        >
          {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
          <span>{playing ? 'Pause' : 'Play'}</span>
        </button>

        <button
          type="button"
          onClick={() => onLoopToggle(!loop)}
          aria-pressed={loop}
          className={`min-h-[42px] rounded-xl px-3 py-2 text-sm font-medium inline-flex items-center justify-center gap-1.5 border transition-colors ${
            loop
              ? 'bg-[var(--jx-accent)]/15 border-[var(--jx-accent)] text-[var(--jx-text)]'
              : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)]'
          }`}
        >
          <Repeat className="w-4 h-4" />
          <span>Loop</span>
        </button>

        {engineRunning && (
          <button
            type="button"
            disabled={disabled}
            onClick={onStopEngine}
            title="Stop engine and free GPU/RAM"
            className="min-h-[42px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2 text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
          >
            <Power className="w-3.5 h-3.5" />
            <span>Stop</span>
          </button>
        )}

        <button
          type="button"
          disabled={resetDisabled}
          onClick={onResetEngine}
          title="Dispose GPU scene, clear character caches, and restart engine"
          className="min-h-[42px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2 text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Reset engine</span>
        </button>
      </div>

      {autoPauseNotice && (
        <div className="text-[11px] font-mono text-amber-700 dark:text-amber-300">
          {autoPauseNotice}
        </div>
      )}

      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-xs font-medium text-[var(--jx-text)]">
          <label htmlFor="studio-frame-slider">Timeline</label>
          <span className="font-mono text-[var(--jx-text-2)]">
            {clampedFrame} / {maxFrame} · {formatFrameTime(clampedFrame, 30)}
          </span>
        </div>
        <input
          id="studio-frame-slider"
          type="range"
          min={0}
          max={maxFrame}
          step={1}
          value={clampedFrame}
          disabled={!engineRunning || disabled}
          onChange={(e) => onSeek(Number(e.target.value))}
          className="w-full accent-[var(--jx-accent)] cursor-pointer disabled:opacity-50"
        />
      </div>
    </section>
  );
});

export const OptionsPanel = React.memo(function OptionsPanel({
  availableHours,
  hour,
  showCameraMode,
  cameraMode,
  canPresetDemoCam,
  subtitlesOn,
  banglaSample,
  previewScaleId,
  sky2k,
  disabled,
  onHourChange,
  onCameraModeChange,
  onSubtitlesToggle,
  onBanglaToggle,
  onPreviewScaleChange,
  onSky2kChange,
}: {
  availableHours: SetHour[];
  hour: SetHour;
  showCameraMode: boolean;
  cameraMode: CameraChoice;
  canPresetDemoCam: boolean;
  subtitlesOn: boolean;
  banglaSample: boolean;
  previewScaleId: PreviewScaleId;
  sky2k: boolean;
  disabled: boolean;
  onHourChange: (h: SetHour) => void;
  onCameraModeChange: (c: CameraChoice) => void;
  onSubtitlesToggle: (on: boolean) => void;
  onBanglaToggle: (on: boolean) => void;
  onPreviewScaleChange: (s: PreviewScaleId) => void;
  onSky2kChange: (on: boolean) => void;
}) {
  return (
    <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-3">
      <div
        className={`grid gap-2 ${
          availableHours.length === 3 ? 'grid-cols-3' : 'grid-cols-2'
        }`}
      >
        {availableHours.map((hOption) => (
          <button
            key={hOption}
            type="button"
            onClick={() => onHourChange(hOption)}
            className={`min-h-[40px] rounded-xl px-2.5 py-2 text-xs font-semibold inline-flex items-center justify-center gap-1.5 border transition-colors ${
              hour === hOption
                ? 'jexra-gradient border-transparent'
                : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text)]'
            }`}
          >
            {hourIcon(hOption)}
            <span>{hourLabel(hOption)}</span>
          </button>
        ))}
      </div>

      {showCameraMode && (
        <div className="space-y-1.5">
          <div className="text-xs font-medium text-[var(--jx-text-2)] flex items-center gap-1.5">
            <Camera className="w-3.5 h-3.5" />
            <span>Camera</span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onCameraModeChange('original')}
              className={`min-h-[38px] rounded-xl px-3 py-1.5 text-xs font-semibold border transition-colors ${
                cameraMode === 'original' || !canPresetDemoCam
                  ? 'jexra-gradient border-transparent'
                  : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text)]'
              }`}
            >
              Set default
            </button>
            <button
              type="button"
              disabled={!canPresetDemoCam}
              onClick={() => onCameraModeChange('demo')}
              className={`min-h-[38px] rounded-xl px-3 py-1.5 text-xs font-semibold border transition-colors disabled:opacity-40 ${
                canPresetDemoCam && cameraMode === 'demo'
                  ? 'jexra-gradient border-transparent'
                  : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text)]'
              }`}
            >
              Preset demo
            </button>
          </div>
        </div>
      )}

      <div className="space-y-1.5">
        <div className="text-xs font-medium text-[var(--jx-text-2)]">Preview size</div>
        <div className="grid grid-cols-3 gap-2">
          {(
            [
              { id: '360p', label: '360×640' },
              { id: '540p', label: '540×960' },
              { id: '1080p', label: '1080 (heavy)' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              disabled={disabled}
              onClick={() => onPreviewScaleChange(item.id)}
              className={`min-h-[34px] rounded-xl px-2 py-1 text-[11px] font-mono font-semibold border transition-colors disabled:opacity-50 ${
                previewScaleId === item.id
                  ? 'jexra-gradient border-transparent'
                  : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text)]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2 pt-1 text-xs text-[var(--jx-text)]">
        <label className="flex items-center gap-1.5 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={subtitlesOn}
            onChange={(e) => onSubtitlesToggle(e.target.checked)}
            className="h-4 w-4 rounded accent-[var(--jx-accent)]"
          />
          <span>Subtitles</span>
        </label>

        <label className="flex items-center gap-1.5 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={banglaSample}
            onChange={(e) => onBanglaToggle(e.target.checked)}
            className="h-4 w-4 rounded accent-[var(--jx-accent)]"
          />
          <span>Bangla</span>
        </label>

        <label className="flex items-center gap-1.5 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={sky2k}
            disabled={disabled}
            onChange={(e) => onSky2kChange(e.target.checked)}
            className="h-4 w-4 rounded accent-[var(--jx-accent)]"
          />
          <span>Sky 2k</span>
        </label>
      </div>
    </section>
  );
});

export const CameraCheckPanel = React.memo(function CameraCheckPanel({
  title,
  pass,
  lines,
}: {
  title: string;
  pass: boolean;
  lines: string[];
}) {
  return (
    <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-2">
      <div className="flex items-center justify-between">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--jx-text-2)]">
          Camera check ({title})
        </h2>
        <span
          className={`text-xs font-mono font-bold ${
            pass
              ? 'text-emerald-600 dark:text-emerald-400'
              : 'text-red-600 dark:text-red-400'
          }`}
        >
          {pass ? 'PASS' : 'FAIL'}
        </span>
      </div>
      <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 font-mono text-[11px] leading-relaxed space-y-1 overflow-x-auto">
        {lines.map((line, idx) => {
          const isFail = line.includes('FAIL');
          const isPass = line.includes('PASS');
          const cls = isFail
            ? 'text-red-600 dark:text-red-400'
            : isPass
              ? 'text-emerald-600 dark:text-emerald-400'
              : 'text-[var(--jx-text-2)]';
          return (
            <div key={idx} className={cls}>
              {line}
            </div>
          );
        })}
      </div>
    </section>
  );
});

export const StatusPanel = React.memo(function StatusPanel({
  webgl2Available,
  webcodecsSupported,
  engineRunning,
  sky2k,
  heat,
  status,
  leakResult,
  leakNote,
}: {
  webgl2Available: boolean;
  webcodecsSupported: boolean;
  engineRunning: boolean;
  sky2k: boolean;
  heat: Heat;
  status: StatusInfo;
  leakResult: LeakCheckResult | null;
  leakNote?: string | null;
}) {
  return (
    <section
      aria-label="Renderer status"
      className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 text-xs space-y-2"
    >
      <div className="flex items-center justify-between">
        <span className="text-[var(--jx-text-2)]">WebGL2 / WebCodecs</span>
        <span className="font-mono font-medium text-[var(--jx-text)]">
          {webgl2Available ? 'yes' : 'no'} / {webcodecsSupported ? 'yes' : 'no'}
        </span>
      </div>
      <div className="flex items-center justify-between">
        <span className="text-[var(--jx-text-2)]">Engine / Thermal</span>
        <span className="font-mono font-medium text-[var(--jx-text)]">
          {engineRunning ? 'running' : 'off (0 WebGL)'} · {heat}
        </span>
      </div>
      <div className="flex items-center justify-between">
        <span className="text-[var(--jx-text-2)]">Set build time</span>
        <span className="font-mono font-medium text-[var(--jx-text)]">
          {status.buildMs === null ? '—' : `${status.buildMs.toFixed(1)} ms`}
        </span>
      </div>
      <div className="flex items-center justify-between">
        <span className="text-[var(--jx-text-2)]">Sky loaded</span>
        <span className="font-mono font-medium text-[var(--jx-text)]">
          {!engineRunning
            ? 'idle'
            : status.skyOk === null
              ? `loading (${sky2k ? '2k' : '1k'})…`
              : status.skyOk
                ? `yes (${status.skyResolution})`
                : `no → flat sky fallback (${status.skyResolution})`}
        </span>
      </div>
      <div className="flex items-center justify-between">
        <span className="text-[var(--jx-text-2)]">FPS / Avg draw</span>
        <span className="font-mono font-medium text-[var(--jx-text)]">
          {status.fps} fps ·{' '}
          {status.avgMs === null ? '—' : `${status.avgMs.toFixed(1)} ms`}
        </span>
      </div>
      <div className="flex items-center justify-between">
        <span className="text-[var(--jx-text-2)]">Dropped frames</span>
        <span className="font-mono font-medium text-[var(--jx-text)]">
          {status.dropped}
        </span>
      </div>
      <div className="flex items-center justify-between">
        <span className="text-[var(--jx-text-2)]">Geometries / Textures</span>
        <span className="font-mono font-medium text-[var(--jx-text)]">
          {status.geometries} / {status.textures}
        </span>
      </div>
      <div className="flex items-center justify-between">
        <span className="text-[var(--jx-text-2)]">Draw calls / Triangles</span>
        <span
          className={`font-mono font-medium ${
            status.calls > 350 || status.triangles > 400_000
              ? 'text-red-600 dark:text-red-400'
              : 'text-[var(--jx-text)]'
          }`}
        >
          {status.calls} (≤350) / {status.triangles.toLocaleString()} (≤400k)
        </span>
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[var(--jx-text-2)] shrink-0">Leak guard</span>
        <span
          className={`font-mono font-semibold text-right ${
            leakResult === null
              ? 'text-[var(--jx-text-2)]'
              : leakResult.status === 'OK'
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-amber-600 dark:text-amber-300'
          }`}
        >
          {leakResult === null ? 'not run' : leakResult.message}
        </span>
      </div>
      {leakNote && (
        <div className="text-[11px] font-mono text-[var(--jx-text-2)] leading-snug">
          {leakNote}
        </div>
      )}
      {status.heapMb !== null && (
        <div className="flex items-center justify-between">
          <span className="text-[var(--jx-text-2)]">JS Heap</span>
          <span className="font-mono font-medium text-[var(--jx-text)]">
            {status.heapMb.toFixed(1)} MB
          </span>
        </div>
      )}
    </section>
  );
});
