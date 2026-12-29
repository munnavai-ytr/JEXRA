'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Search,
  Volume2,
} from 'lucide-react';
import { BottomSheetFrame } from '@/components/ai/BottomSheetFrame';
import type { ElevenLabsVoiceSummary } from '@/lib/connections/elevenlabs/browser/api';

interface VoicePickerSheetProps {
  open: boolean;
  voices: readonly ElevenLabsVoiceSummary[];
  selectedVoiceId: string | null;
  languageLabel: string;
  loading?: boolean;
  onRefresh: () => void;
  onSelect: (voice: ElevenLabsVoiceSummary) => void;
  onClose: () => void;
}

function formatVoiceTags(voice: ElevenLabsVoiceSummary): string {
  const parts: string[] = [];
  if (voice.labels) {
    const { accent, gender, age, use_case } = voice.labels;
    if (accent) parts.push(accent);
    if (gender) parts.push(gender);
    if (age) parts.push(age);
    if (use_case && parts.length < 3) parts.push(use_case);
  }
  if (parts.length === 0 && voice.category) {
    parts.push(voice.category);
  }
  return parts.join(' · ');
}

export function VoicePickerSheet({
  open,
  voices,
  selectedVoiceId,
  languageLabel,
  loading = false,
  onRefresh,
  onSelect,
  onClose,
}: VoicePickerSheetProps) {
  const [query, setQuery] = useState('');
  const [playingId, setPlayingId] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const pauseSampleElement = () => {
    const audio = audioRef.current;
    if (audio) {
      try {
        audio.pause();
        audio.currentTime = 0;
        audio.src = '';
      } catch {
        // ignore audio stop errors
      }
      audioRef.current = null;
    }
  };

  const stopSample = () => {
    pauseSampleElement();
    setPlayingId(null);
  };

  useEffect(() => {
    if (!open) {
      pauseSampleElement();
    }
    return () => {
      pauseSampleElement();
    };
  }, [open]);

  const effectivePlayingId = open ? playingId : null;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return voices;
    return voices.filter((v) => {
      const hay = `${v.name} ${v.category || ''} ${Object.values(v.labels || {}).join(' ')}`.toLowerCase();
      return hay.includes(q);
    });
  }, [voices, query]);

  const togglePlaySample = (voice: ElevenLabsVoiceSummary) => {
    if (!voice.preview_url) return;
    if (effectivePlayingId === voice.voice_id) {
      stopSample();
      return;
    }
    stopSample();
    try {
      const audio = new Audio(voice.preview_url);
      audioRef.current = audio;
      setPlayingId(voice.voice_id);
      audio.onended = () => setPlayingId(null);
      audio.onerror = () => setPlayingId(null);
      void audio.play().catch(() => setPlayingId(null));
    } catch {
      setPlayingId(null);
    }
  };

  return (
    <BottomSheetFrame
      open={open}
      title="Choose a voice"
      subtitle={`Remembered for ${languageLabel} on this device`}
      onClose={() => {
        stopSample();
        onClose();
      }}
      headerRight={
        <button
          type="button"
          disabled={loading}
          onClick={onRefresh}
          aria-label="Refresh voices"
          className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] disabled:opacity-50"
        >
          {loading ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <RefreshCw className="w-4 h-4" />
          )}
        </button>
      }
    >
      <div className="space-y-3">
        <div className="relative">
          <Search className="w-4 h-4 text-[var(--jx-text-3)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search voices, accents, styles..."
            aria-label="Search voices"
            className="w-full min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] pl-10 pr-3.5 text-sm text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          />
        </div>

        {voices.length === 0 ? (
          <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-5 text-center space-y-2">
            <Volume2 className="w-5 h-5 text-[var(--jx-text-3)] mx-auto" />
            <p className="text-xs text-[var(--jx-text-2)]">
              {loading ? 'Loading voices from ElevenLabs…' : 'No voices loaded yet.'}
            </p>
            {!loading && (
              <button
                type="button"
                onClick={onRefresh}
                className="min-h-[40px] px-3.5 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)]"
              >
                Load voices
              </button>
            )}
          </div>
        ) : filtered.length === 0 ? (
          <p className="py-6 text-center text-xs text-[var(--jx-text-2)]">
            No matching voices
          </p>
        ) : (
          <div className="rounded-[16px] bg-[var(--jx-surface-2)]/40 border border-[var(--jx-border)] divide-y divide-[var(--jx-border)] overflow-hidden">
            {filtered.map((voice, idx) => {
              const selected = voice.voice_id === selectedVoiceId;
              const isPlaying = effectivePlayingId === voice.voice_id;
              const tags = formatVoiceTags(voice);
              return (
                <div
                  key={voice.voice_id}
                  style={idx < 8 ? ({ '--i': idx } as React.CSSProperties) : undefined}
                  className={`${
                    idx < 8 ? 'jx-stagger ' : ''
                  }flex items-center gap-2 px-3 py-2 hover:bg-[var(--jx-surface-2)]/70`}
                >
                  {voice.preview_url && (
                    <button
                      type="button"
                      onClick={() => togglePlaySample(voice)}
                      aria-label={isPlaying ? `Stop ${voice.name} sample` : `Play ${voice.name} sample`}
                      className={`min-w-[44px] min-h-[44px] rounded-xl border flex items-center justify-center shrink-0 transition-colors ${
                        isPlaying
                          ? 'bg-[var(--jx-accent)] text-[var(--jx-on-accent)] border-[var(--jx-accent)]'
                          : 'bg-[var(--jx-surface)] border-[var(--jx-border)] text-[var(--jx-text)]'
                      }`}
                    >
                      {isPlaying ? (
                        <Pause className="w-4 h-4" />
                      ) : (
                        <Play className="w-4 h-4" />
                      )}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      stopSample();
                      onSelect(voice);
                      onClose();
                    }}
                    className="flex-1 min-w-0 min-h-[44px] py-1 text-left flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[var(--jx-text)] truncate">
                        {voice.name}
                      </p>
                      {tags && (
                        <p className="text-[11px] text-[var(--jx-text-2)] truncate capitalize">
                          {tags}
                        </p>
                      )}
                    </div>
                    {selected && (
                      <span className="jx-pop w-6 h-6 rounded-full bg-[var(--jx-accent)]/15 text-[var(--jx-accent)] flex items-center justify-center shrink-0">
                        <Check className="w-3.5 h-3.5" />
                      </span>
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </BottomSheetFrame>
  );
}
