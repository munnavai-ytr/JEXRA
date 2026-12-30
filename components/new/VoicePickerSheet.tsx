'use client';

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  Bookmark,
  Check,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Search,
  Volume2,
  X,
} from 'lucide-react';
import { BottomSheetFrame } from '@/components/ai/BottomSheetFrame';
import type { ElevenLabsVoiceSummary } from '@/lib/connections/elevenlabs/browser/api';

const SAVED_VOICES_STORAGE_KEY = 'jexra:saved-ai-voices';
const EMPTY_SAVED_JSON = '[]';

const savedListeners = new Set<() => void>();
let cachedRawSaved: string | null = null;
let cachedSavedIds: string[] = [];

function emitSavedChange() {
  for (const listener of savedListeners) {
    listener();
  }
}

function subscribeSavedVoices(listener: () => void): () => void {
  savedListeners.add(listener);
  if (typeof window === 'undefined') {
    return () => {
      savedListeners.delete(listener);
    };
  }
  const onStorage = (e: StorageEvent) => {
    if (e.key === SAVED_VOICES_STORAGE_KEY) {
      cachedRawSaved = null;
      listener();
    }
  };
  window.addEventListener('storage', onStorage);
  return () => {
    savedListeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

function readSavedRaw(): string {
  if (typeof window === 'undefined') return EMPTY_SAVED_JSON;
  try {
    return window.localStorage.getItem(SAVED_VOICES_STORAGE_KEY) ?? EMPTY_SAVED_JSON;
  } catch {
    return EMPTY_SAVED_JSON;
  }
}

function getSavedIdsSnapshot(): string[] {
  const raw = readSavedRaw();
  if (raw === cachedRawSaved) return cachedSavedIds;
  cachedRawSaved = raw;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      cachedSavedIds = parsed.filter((id): id is string => typeof id === 'string');
    } else {
      cachedSavedIds = [];
    }
  } catch {
    cachedSavedIds = [];
  }
  return cachedSavedIds;
}

const SERVER_EMPTY_IDS: string[] = [];

function getServerSavedSnapshot(): string[] {
  return SERVER_EMPTY_IDS;
}

function toggleSavedVoiceId(voiceId: string) {
  if (typeof window === 'undefined') return;
  const current = getSavedIdsSnapshot();
  const next = current.includes(voiceId)
    ? current.filter((id) => id !== voiceId)
    : [...current, voiceId];
  const raw = JSON.stringify(next);
  try {
    window.localStorage.setItem(SAVED_VOICES_STORAGE_KEY, raw);
    cachedRawSaved = raw;
    cachedSavedIds = next;
  } catch {
    cachedRawSaved = raw;
    cachedSavedIds = next;
  }
  emitSavedChange();
}

type VoiceFilterTab = 'all' | 'saved';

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
  const [prevOpen, setPrevOpen] = useState(open);
  const [query, setQuery] = useState('');
  const [activeTab, setActiveTab] = useState<VoiceFilterTab>('all');
  const [draftVoiceId, setDraftVoiceId] = useState<string | null>(selectedVoiceId);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const savedIds = useSyncExternalStore(
    subscribeSavedVoices,
    getSavedIdsSnapshot,
    getServerSavedSnapshot
  );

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

  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setQuery('');
      setActiveTab('all');
      setDraftVoiceId(selectedVoiceId);
      setPlayingId(null);
    }
  }

  useEffect(() => {
    if (!open) {
      pauseSampleElement();
    }
    return () => {
      pauseSampleElement();
    };
  }, [open]);

  const savedSet = useMemo(() => new Set(savedIds), [savedIds]);

  const savedVoices = useMemo(
    () => voices.filter((v) => savedSet.has(v.voice_id)),
    [voices, savedSet]
  );

  const baseList = activeTab === 'saved' ? savedVoices : voices;

  const trimmedQuery = query.trim();
  const filtered = useMemo(() => {
    const q = trimmedQuery.toLowerCase();
    if (!q) return baseList;
    return baseList.filter((v) => {
      const hay = `${v.name} ${v.category || ''} ${Object.values(v.labels || {}).join(' ')}`.toLowerCase();
      return hay.includes(q);
    });
  }, [baseList, trimmedQuery]);

  const selectedDraftVoice = useMemo(
    () => voices.find((v) => v.voice_id === draftVoiceId) ?? null,
    [voices, draftVoiceId]
  );

  const isFiltering = trimmedQuery.length > 0 || activeTab === 'saved';
  const countText = isFiltering
    ? `${filtered.length} of ${voices.length}`
    : `${voices.length} ${voices.length === 1 ? 'voice' : 'voices'}`;

  const effectivePlayingId = open ? playingId : null;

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

  const handleClose = () => {
    stopSample();
    onClose();
  };

  const handleConfirm = () => {
    if (!selectedDraftVoice) return;
    stopSample();
    onSelect(selectedDraftVoice);
    onClose();
  };

  return (
    <BottomSheetFrame
      open={open}
      title="AI voices"
      subtitle={`Remembered for ${languageLabel}`}
      onClose={handleClose}
      headerRight={
        <div className="flex items-center gap-0.5 shrink-0">
          <span className="font-mono tabular-nums text-[12px] text-[var(--jx-text-3)] whitespace-nowrap pr-1">
            {countText}
          </span>
          <button
            type="button"
            disabled={loading}
            onClick={onRefresh}
            aria-label="Refresh voices"
            className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-[var(--jx-text-2)] hover:text-[var(--jx-text)] hover:bg-[var(--jx-surface-2)] disabled:opacity-50 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            {loading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <RefreshCw className="w-4 h-4" strokeWidth={1.75} />
            )}
          </button>
        </div>
      }
      footer={
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-[11px] text-[var(--jx-text-3)] leading-tight">
              Selected
            </p>
            <p className="text-[13px] font-medium text-[var(--jx-text)] truncate leading-tight mt-0.5">
              {selectedDraftVoice?.name ?? 'None selected'}
            </p>
          </div>
          <button
            type="button"
            disabled={!selectedDraftVoice}
            onClick={handleConfirm}
            className="min-h-[44px] px-5 rounded-xl bg-[var(--jx-accent)] text-[var(--jx-on-accent)] text-[13px] font-semibold shrink-0 disabled:opacity-45 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            Use voice
          </button>
        </div>
      }
    >
      <div className="-mx-4 sm:-mx-5 -my-4 bg-[var(--jx-surface)]">
        {/* Search + Filter tabs */}
        <div className="sticky top-0 z-10 bg-[var(--jx-surface)] px-4 pt-3 border-b border-[var(--jx-border)] space-y-2.5">
          <div className="relative">
            <Search
              className="w-4 h-4 text-[var(--jx-text-3)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              strokeWidth={1.75}
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search voices, accent, style..."
              aria-label="Search voices"
              className={`w-full h-11 min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] pl-10 text-sm text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] [&::-webkit-search-cancel-button]:hidden ${
                query.length > 0 ? 'pr-11' : 'pr-3.5'
              }`}
            />
            {query.length > 0 && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear search"
                className="absolute right-0 top-1/2 -translate-y-1/2 w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-[var(--jx-text-3)] hover:text-[var(--jx-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                <X className="w-4 h-4" strokeWidth={2} />
              </button>
            )}
          </div>

          <div
            role="tablist"
            aria-label="Voice list filter"
            className="grid grid-cols-2 -mx-4 px-4"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'all'}
              onClick={() => setActiveTab('all')}
              className={`relative min-h-[44px] px-3 text-[13px] font-medium flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--jx-accent)] ${
                activeTab === 'all'
                  ? 'bg-[var(--jx-surface-2)] text-[#f4f4f5]'
                  : 'bg-transparent text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
              }`}
            >
              <span>All ({voices.length})</span>
              <span
                aria-hidden="true"
                className={`absolute left-0 right-0 bottom-0 h-[2px] ${
                  activeTab === 'all' ? 'bg-[var(--jx-accent)]' : 'bg-transparent'
                }`}
              />
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'saved'}
              onClick={() => setActiveTab('saved')}
              className={`relative min-h-[44px] px-3 text-[13px] font-medium flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--jx-accent)] ${
                activeTab === 'saved'
                  ? 'bg-[var(--jx-surface-2)] text-[#f4f4f5]'
                  : 'bg-transparent text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
              }`}
            >
              <span>Saved ({savedVoices.length})</span>
              <span
                aria-hidden="true"
                className={`absolute left-0 right-0 bottom-0 h-[2px] ${
                  activeTab === 'saved' ? 'bg-[var(--jx-accent)]' : 'bg-transparent'
                }`}
              />
            </button>
          </div>
        </div>

        {/* Voice list / Empty states */}
        {voices.length === 0 ? (
          <div className="px-6 py-10 text-center space-y-3">
            <Volume2 className="w-5 h-5 text-[var(--jx-text-3)] mx-auto" strokeWidth={1.75} />
            <p className="text-[13px] text-[var(--jx-text-2)]">
              {loading ? 'Loading voices from ElevenLabs…' : 'No voices loaded yet.'}
            </p>
            {!loading && (
              <button
                type="button"
                onClick={onRefresh}
                className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[13px] font-semibold text-[var(--jx-text)] jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                Load voices
              </button>
            )}
          </div>
        ) : activeTab === 'saved' && savedVoices.length === 0 ? (
          <div className="px-6 py-10 text-center space-y-2">
            <Bookmark className="w-5 h-5 text-[var(--jx-text-3)] mx-auto" strokeWidth={1.75} />
            <p className="text-[13px] text-[var(--jx-text-2)] leading-relaxed max-w-[260px] mx-auto">
              No saved voices yet. Tap the bookmark icon on any voice to save it.
            </p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="px-6 py-10 text-center space-y-2">
            <p className="text-[13px] text-[var(--jx-text-2)] break-words">
              No voices match &ldquo;{trimmedQuery}&rdquo;
            </p>
            <button
              type="button"
              onClick={() => setQuery('')}
              className="min-h-[44px] px-4 rounded-xl text-[13px] font-medium text-[var(--jx-accent)] hover:bg-[var(--jx-surface-2)] jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              Clear search
            </button>
          </div>
        ) : (
          <ul className="divide-y divide-[var(--jx-border)]">
            {filtered.map((voice) => {
              const isSelected = voice.voice_id === draftVoiceId;
              const isPlaying = effectivePlayingId === voice.voice_id;
              const isSaved = savedSet.has(voice.voice_id);
              const tags = formatVoiceTags(voice);
              return (
                <li
                  key={voice.voice_id}
                  className={`flex items-center gap-3 min-h-[64px] px-4 py-2 ${
                    isSelected
                      ? 'bg-[var(--jx-surface-2)]'
                      : 'bg-[var(--jx-surface)] hover:bg-[var(--jx-surface-2)]'
                  }`}
                >
                  {voice.preview_url ? (
                    <button
                      type="button"
                      onClick={() => togglePlaySample(voice)}
                      aria-label={
                        isPlaying ? `Pause ${voice.name} sample` : `Play ${voice.name} sample`
                      }
                      aria-pressed={isPlaying}
                      className={`w-11 h-11 min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center shrink-0 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                        isPlaying
                          ? 'bg-[var(--jx-accent)] text-[var(--jx-on-accent)]'
                          : 'bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[var(--jx-text)]'
                      }`}
                    >
                      {isPlaying ? (
                        <Pause className="w-4 h-4" strokeWidth={2} />
                      ) : (
                        <Play className="w-4 h-4 ml-0.5" strokeWidth={2} />
                      )}
                    </button>
                  ) : (
                    <span
                      aria-hidden="true"
                      className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-full bg-[var(--jx-surface-2)] border border-[var(--jx-border)] flex items-center justify-center shrink-0 text-[var(--jx-text-3)]"
                    >
                      <Volume2 className="w-4 h-4" strokeWidth={1.75} />
                    </span>
                  )}

                  <button
                    type="button"
                    onClick={() => setDraftVoiceId(voice.voice_id)}
                    aria-pressed={isSelected}
                    className="flex-1 min-w-0 min-h-[44px] py-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] rounded-lg"
                  >
                    <p className="text-[14px] font-semibold text-[var(--jx-text)] truncate leading-snug">
                      {voice.name}
                    </p>
                    {tags && (
                      <p className="text-[11.5px] text-[var(--jx-text-2)] truncate capitalize leading-snug mt-0.5">
                        {tags}
                      </p>
                    )}
                  </button>

                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => toggleSavedVoiceId(voice.voice_id)}
                      aria-pressed={isSaved}
                      aria-label={isSaved ? 'Remove from saved' : 'Save voice'}
                      className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center hover:bg-[var(--jx-surface)] jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                    >
                      <Bookmark
                        className={`w-4 h-4 ${
                          isSaved
                            ? 'text-[var(--jx-accent)] fill-[var(--jx-accent)]'
                            : 'text-[var(--jx-text-3)]'
                        }`}
                        strokeWidth={1.75}
                      />
                    </button>

                    <span className="w-5 h-5 flex items-center justify-center shrink-0">
                      {isSelected && (
                        <Check
                          className="w-4 h-4 text-[var(--jx-accent)]"
                          strokeWidth={2.25}
                          aria-label="Selected"
                        />
                      )}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </BottomSheetFrame>
  );
}
