'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MotionConfig, motion, useReducedMotion } from 'motion/react';
import {
  Activity,
  AlertCircle,
  ArrowLeft,
  Clock,
  Disc3,
  Layers,
  ListMusic,
  Music,
  Pause,
  Play,
  Plus,
  Save,
  SlidersHorizontal,
} from 'lucide-react';
import { loadMusicBlob } from '@/lib/audio/audioStore';
import { BeatClickPlayer } from '@/lib/music/beatClickPlayer';
import {
  formatMusicTime,
  formatMusicTimestampDecimal,
  getAdjustedBeatGrid,
  type AiImagesUnavailableNotice,
  type BeatMultiplier,
  type LyricLineTiming,
  type MusicAnalysis,
  type MusicLengthSetting,
  type MusicLyricLanguage,
  type MusicRatio,
  type MusicSceneVisualSummary,
  type MusicTrackData,
  type MusicVideoPlan,
  type UploadedPictureData,
} from '@/lib/music/types';
import { BeatGridControl } from './BeatGridControl';
import { MusicPreviewPlayer } from './MusicPreviewPlayer';
import { WaveformTimelineBar } from './WaveformTimelineBar';

interface MusicProjectViewProps {
  title: string;
  musicTrack: MusicTrackData;
  analysis: MusicAnalysis;
  direction: string;
  lyrics: string[];
  lyricTiming: LyricLineTiming[];
  lyricLanguage?: MusicLyricLanguage;
  ratio: MusicRatio;
  lengthSetting: MusicLengthSetting;
  pictures?: UploadedPictureData[];
  plan?: MusicVideoPlan | null;
  sceneSummaries?: MusicSceneVisualSummary[];
  lowEndMode?: boolean;
  preferProceduralOnly?: boolean;
  aiImagesNotice?: AiImagesUnavailableNotice | null;
  retryingAiImages?: boolean;
  saving?: boolean;
  generatingVideo?: boolean;
  onBackToEditor: () => void;
  onOpenReviewLyrics?: () => void;
  onChangeBeatMultiplier?: (next: BeatMultiplier) => void;
  onGenerateVideo?: () => void;
  onRetryWithAiImages?: () => void;
  onUpdatePlan?: (nextPlan: MusicVideoPlan) => void;
  onUpdateSceneSummary?: (summary: MusicSceneVisualSummary) => void;
  onAddPicture?: (pic: UploadedPictureData) => void;
  onOpenExport?: () => void;
  onSaveProject?: () => void;
  onNewProject: () => void;
}

export function MusicProjectView(props: MusicProjectViewProps) {
  return <MusicProjectViewInner key={props.musicTrack.blobId} {...props} />;
}

function MusicProjectViewInner({
  title,
  musicTrack,
  analysis,
  direction,
  lyrics,
  lyricTiming,
  lyricLanguage = 'unknown',
  ratio,
  lengthSetting,
  pictures = [],
  plan = null,
  sceneSummaries = [],
  lowEndMode = false,
  preferProceduralOnly = false,
  aiImagesNotice = null,
  retryingAiImages = false,
  saving = false,
  generatingVideo = false,
  onBackToEditor,
  onOpenReviewLyrics,
  onChangeBeatMultiplier,
  onGenerateVideo,
  onRetryWithAiImages,
  onUpdatePlan,
  onUpdateSceneSummary,
  onAddPicture,
  onOpenExport,
  onSaveProject,
  onNewProject,
}: MusicProjectViewProps) {
  const prefersReducedMotion = useReducedMotion();
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const beatClickRef = useRef<BeatClickPlayer | null>(null);
  const rafRef = useRef<number | null>(null);

  const [audioReady, setAudioReady] = useState(false);
  const [audioMissing, setAudioMissing] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [beatClicksOn, setBeatClicksOn] = useState(false);

  const beatGrid = useMemo(
    () => getAdjustedBeatGrid(analysis, musicTrack.beatMultiplier ?? 1),
    [analysis, musicTrack.beatMultiplier]
  );

  const beatClicksRef = useRef(beatClicksOn);
  useEffect(() => {
    beatClicksRef.current = beatClicksOn;
  }, [beatClicksOn]);

  useEffect(() => {
    // When MusicPreviewPlayer is mounted for a generated plan, it owns the active audio instance.
    if (!musicTrack.blobId || Boolean(plan)) return;
    let cancelled = false;

    const clicker = new BeatClickPlayer();
    beatClickRef.current = clicker;

    void loadMusicBlob(musicTrack.blobId)
      .then((rec) => {
        if (cancelled) return;
        if (!rec?.blob) {
          setAudioMissing(true);
          return;
        }
        const url = URL.createObjectURL(rec.blob);
        objectUrlRef.current = url;
        const audio = new Audio(url);
        audio.preload = 'auto';
        audio.onended = () => setPlaying(false);
        audioRef.current = audio;
        setAudioReady(true);
      })
      .catch(() => {
        if (!cancelled) {
          setAudioMissing(true);
        }
      });

    return () => {
      cancelled = true;
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.src = '';
        audioRef.current = null;
      }
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
      clicker.dispose();
      beatClickRef.current = null;
    };
  }, [musicTrack.blobId, plan]);

  useEffect(() => {
    if (!playing) {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      return;
    }
    const loop = () => {
      const audio = audioRef.current;
      if (audio) {
        const t = audio.currentTime || 0;
        setCurrentTime(t);
        const clicker = beatClickRef.current;
        if (beatClicksRef.current && clicker) {
          clicker.tick(t, beatGrid.beats, beatGrid.downbeats);
        }
      }
      rafRef.current = requestAnimationFrame(loop);
    };
    rafRef.current = requestAnimationFrame(loop);
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [playing, beatGrid.beats, beatGrid.downbeats]);

  const seekTo = useCallback(
    (timeSec: number) => {
      const clamped = Math.max(0, Math.min(musicTrack.duration, timeSec));
      if (audioRef.current) {
        audioRef.current.currentTime = clamped;
      }
      beatClickRef.current?.reset(clamped, beatGrid.beats);
      setCurrentTime(clamped);
    },
    [musicTrack.duration, beatGrid.beats]
  );

  const togglePlay = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio || !audioReady) return;
    if (playing) {
      audio.pause();
      setPlaying(false);
    } else {
      beatClickRef.current?.reset(audio.currentTime || 0, beatGrid.beats);
      try {
        await audio.play();
        setPlaying(true);
      } catch {
        // Ignore transient play block
      }
    }
  }, [audioReady, playing, beatGrid.beats]);

  const activeLineIndex = useMemo(() => {
    for (let i = 0; i < lyricTiming.length; i++) {
      if (currentTime >= lyricTiming[i].start - 0.04 && currentTime < lyricTiming[i].end) {
        return i;
      }
    }
    return -1;
  }, [lyricTiming, currentTime]);

  const activeLine =
    activeLineIndex >= 0 && lyricTiming[activeLineIndex]
      ? {
          item: lyricTiming[activeLineIndex],
          next: lyricTiming[activeLineIndex + 1] ?? null,
        }
      : null;

  const hasLyrics = lyrics.length > 0;

  return (
    <MotionConfig reducedMotion="user">
      <div className="max-w-3xl mx-auto flex flex-col gap-4 pb-8">
        {/* Top bar */}
        <header className="flex items-center justify-between gap-2 pt-0.5">
          <div className="flex items-center gap-2 min-w-0">
            <motion.button
              type="button"
              whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
              onClick={onBackToEditor}
              aria-label="Back to music editor"
              className="min-w-[44px] min-h-[44px] -ml-1 rounded-xl flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] hover:bg-[var(--jx-surface)] transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
            </motion.button>
            <div className="min-w-0">
              <h1 className="text-[20px] sm:text-[22px] font-semibold text-[var(--jx-text)] tracking-tight truncate">
                {title || musicTrack.fileName || 'Music project'}
              </h1>
              <p className="text-[12px] text-[var(--jx-text-3)]">
                {plan ? 'Video preview ready' : 'Ready for video generation'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {onSaveProject && (
              <motion.button
                type="button"
                whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
                disabled={saving}
                onClick={onSaveProject}
                aria-label="Save music project"
                className="min-w-[44px] min-h-[44px] rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] flex items-center justify-center text-[var(--jx-accent)] hover:bg-[var(--jx-surface-2)] disabled:opacity-50"
              >
                <Save className="w-4 h-4" />
              </motion.button>
            )}
            <motion.button
              type="button"
              whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
              onClick={onNewProject}
              aria-label="Start new music video"
              className="min-w-[44px] min-h-[44px] rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)]"
            >
              <Plus className="w-4 h-4" />
            </motion.button>
          </div>
        </header>

        {/* Rendered Preview Player (when music video plan is generated) */}
        {plan && onChangeBeatMultiplier && onUpdatePlan && onUpdateSceneSummary && onAddPicture && onOpenExport ? (
          <MusicPreviewPlayer
            title={title || musicTrack.fileName || 'Music video'}
            track={musicTrack}
            analysis={analysis}
            plan={plan}
            lyricTiming={lyricTiming}
            lyricLanguage={lyricLanguage}
            ratio={ratio}
            durationSec={lengthSetting.mode === 'custom' ? lengthSetting.seconds : musicTrack.duration}
            pictures={pictures}
            sceneSummaries={sceneSummaries}
            lowEndMode={lowEndMode}
            preferProceduralOnly={preferProceduralOnly}
            aiImagesNotice={aiImagesNotice}
            retryingAiImages={retryingAiImages}
            onRetryWithAiImages={onRetryWithAiImages}
            onChangeBeatMultiplier={onChangeBeatMultiplier}
            onUpdatePlan={onUpdatePlan}
            onUpdateSceneSummary={onUpdateSceneSummary}
            onAddPicture={onAddPicture}
            onOpenExport={onOpenExport}
          />
        ) : (
        <section className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-9 h-9 rounded-xl bg-[var(--jx-accent)]/12 border border-[var(--jx-accent)]/25 flex items-center justify-center shrink-0">
                <Music className="w-4 h-4 text-[var(--jx-accent)]" />
              </span>
              <div className="min-w-0">
                <p className="text-[14px] font-medium text-[var(--jx-text)] truncate">
                  {musicTrack.fileName}
                </p>
                <p className="text-[12px] text-[var(--jx-text-3)] tabular-nums">
                  {formatMusicTime(musicTrack.duration)} · {ratio} ·{' '}
                  {lengthSetting.mode === 'auto'
                    ? 'Auto length'
                    : `${formatMusicTime(lengthSetting.seconds)} custom`}
                </p>
              </div>
            </div>

            <motion.button
              type="button"
              whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
              aria-pressed={beatClicksOn}
              onClick={() => {
                const next = !beatClicksOn;
                if (next) {
                  beatClickRef.current?.reset(currentTime, beatGrid.beats);
                  beatClickRef.current?.triggerClick(true);
                }
                setBeatClicksOn(next);
              }}
              className={`min-h-[38px] px-3 rounded-xl border text-[12px] font-medium inline-flex items-center gap-1.5 shrink-0 transition-colors ${
                beatClicksOn
                  ? 'bg-[var(--jx-accent)]/15 border-[var(--jx-accent)]/50 text-[var(--jx-accent)]'
                  : 'bg-[var(--jx-surface-2)] border-[var(--jx-border)] text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
              }`}
            >
              <Activity className="w-3.5 h-3.5" />
              <span>Beat clicks</span>
            </motion.button>
          </div>

          <WaveformTimelineBar
            duration={musicTrack.duration}
            currentTime={currentTime}
            peaks={musicTrack.waveformPeaks}
            energyCurve={analysis.energyCurve}
            beats={beatGrid.beats}
            downbeats={beatGrid.downbeats}
            sections={analysis.sections}
            onSeek={seekTo}
          />

          <div className="flex items-center justify-between gap-3 flex-wrap">
            <motion.button
              type="button"
              whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
              disabled={!audioReady}
              onClick={() => void togglePlay()}
              className="min-h-[44px] px-4 rounded-xl jexra-gradient text-[13px] font-semibold inline-flex items-center gap-2 disabled:opacity-50"
            >
              {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              <span>{playing ? 'Pause' : 'Play music'}</span>
            </motion.button>

            <span className="font-mono text-[12px] tabular-nums text-[var(--jx-text-2)]">
              {formatMusicTimestampDecimal(currentTime)} / {formatMusicTimestampDecimal(musicTrack.duration)}
            </span>
          </div>

          {onChangeBeatMultiplier && (
            <div className="pt-2 border-t border-[var(--jx-border)]">
              <BeatGridControl
                value={beatGrid.multiplier}
                layoutId="project-beat-grid-pill"
                onChange={(next) => {
                  onChangeBeatMultiplier(next);
                  const nextGrid = getAdjustedBeatGrid(analysis, next);
                  beatClickRef.current?.reset(currentTime, nextGrid.beats);
                }}
              />
            </div>
          )}

          {audioMissing && (
            <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 py-2.5 flex items-start gap-2 text-[12px] text-[var(--jx-text-2)]">
              <AlertCircle className="w-4 h-4 text-[var(--jx-accent)] shrink-0 mt-0.5" />
              <span>
                The audio file stays on the device where it was uploaded. Go back to editor to re-upload the track if you want to play it on this device.
              </span>
            </div>
          )}
        </section>
        )}

        {/* Live synced lyric card (when lyrics exist) */}
        {hasLyrics && (
          <section className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-medium text-[var(--jx-text-3)]">
                Synced lyrics preview
              </span>
              {onOpenReviewLyrics && (
                <button
                  type="button"
                  onClick={onOpenReviewLyrics}
                  className="min-h-[34px] px-3 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[12px] font-medium text-[var(--jx-accent)] inline-flex items-center gap-1.5 hover:brightness-110"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>Edit timing</span>
                </button>
              )}
            </div>

            <div className="rounded-xl bg-[var(--jx-surface-2)]/70 border border-[var(--jx-border)] p-4 text-center space-y-1.5 min-h-[78px] flex flex-col justify-center">
              <p className="text-[15px] font-semibold text-[var(--jx-text)] leading-snug">
                {activeLine ? activeLine.item.text : lyricTiming[0]?.text || lyrics[0]}
              </p>
              {activeLine?.next && (
                <p className="text-[13px] text-[var(--jx-text-3)] leading-snug">
                  {activeLine.next.text}
                </p>
              )}
            </div>
          </section>
        )}

        {/* Analysis Summary Grid */}
        <section
          aria-label="Music analysis summary"
          className="grid grid-cols-3 gap-2.5"
        >
          <div className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3.5 space-y-1">
            <div className="flex items-center gap-1.5 text-[var(--jx-text-3)] text-[12px]">
              <Disc3 className="w-3.5 h-3.5 text-[var(--jx-accent)] shrink-0" />
              <span>Tempo</span>
            </div>
            <p className="text-[15px] font-semibold text-[var(--jx-text)] tabular-nums">
              {Math.round(beatGrid.bpm)} BPM
            </p>
            <p className="text-[11px] text-[var(--jx-text-3)]">
              {analysis.degraded
                ? 'Fallback beat grid'
                : `${Math.round(analysis.tempo.confidence * 100)}% confidence`}
            </p>
          </div>

          <div className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3.5 space-y-1">
            <div className="flex items-center gap-1.5 text-[var(--jx-text-3)] text-[12px]">
              <Layers className="w-3.5 h-3.5 text-[var(--jx-accent)] shrink-0" />
              <span>Sections</span>
            </div>
            <p className="text-[15px] font-semibold text-[var(--jx-text)] tabular-nums">
              {analysis.sections.length}
            </p>
            <p className="text-[11px] text-[var(--jx-text-3)] truncate">
              {beatGrid.beats.length} beats
            </p>
          </div>

          <div className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3.5 space-y-1">
            <div className="flex items-center gap-1.5 text-[var(--jx-text-3)] text-[12px]">
              <ListMusic className="w-3.5 h-3.5 text-[var(--jx-accent)] shrink-0" />
              <span>Lyrics</span>
            </div>
            <p className="text-[15px] font-semibold text-[var(--jx-text)] tabular-nums">
              {hasLyrics ? `${lyricTiming.length || lyrics.length} lines` : 'None'}
            </p>
            <p className="text-[11px] text-[var(--jx-text-3)] truncate">
              {hasLyrics ? 'Timed & ready' : 'Instrumental'}
            </p>
          </div>
        </section>

        {direction.trim() && (
          <section className="rounded-2xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-4 space-y-1">
            <div className="flex items-center gap-1.5 text-[12px] font-medium text-[var(--jx-text-3)]">
              <Clock className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
              <span>Creative direction</span>
            </div>
            <p className="text-[13px] text-[var(--jx-text-2)] leading-relaxed whitespace-pre-wrap">
              {direction}
            </p>
          </section>
        )}

        {/* Video Generation / Regeneration CTA */}
        <div className="pt-2">
          <motion.button
            type="button"
            whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
            disabled={generatingVideo || !onGenerateVideo}
            onClick={onGenerateVideo}
            className={`w-full min-h-[52px] rounded-2xl text-[14px] font-semibold transition-all disabled:opacity-50 ${
              plan
                ? 'bg-[var(--jx-surface)] border border-[var(--jx-border)] text-[var(--jx-text-2)] hover:text-[var(--jx-text)] hover:border-[var(--jx-accent)]/45'
                : 'jexra-gradient shadow-lg'
            }`}
          >
            {generatingVideo
              ? 'Generating video...'
              : plan
                ? 'Regenerate music video'
                : 'Generate video'}
          </motion.button>
        </div>
      </div>
    </MotionConfig>
  );
}
