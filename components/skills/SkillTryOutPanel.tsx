'use client';

import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Loader2, Play, RotateCcw, X } from 'lucide-react';
import { loadEncryptedApiKey } from '@/lib/cryptoVault';
import { CATEGORY_TRYOUT_SAMPLES } from '@/lib/skills';
import { SkillCategory, SkillPlatform } from '@/lib/types';
import { polishTextWithSkill } from '@/services/engine/skillPolish';
import { useAppStore } from '@/store/useAppStore';

interface SkillTryOutPanelProps {
  skillName: string;
  polishingPrompt: string;
  category: SkillCategory;
  targetPlatform: SkillPlatform;
  onClose: () => void;
}

export function SkillTryOutPanel({
  skillName,
  polishingPrompt,
  category,
  targetPlatform,
  onClose,
}: SkillTryOutPanelProps) {
  const models = useAppStore((s) => s.models);
  const keyType = useAppStore((s) => s.settings.keyType);
  const selectedModel = useAppStore((s) => s.settings.selectedModel);

  const [customSampleText, setCustomSampleText] = useState('');
  const [hasEditedSample, setHasEditedSample] = useState(false);
  const [running, setRunning] = useState(false);
  const [afterText, setAfterText] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [noteMsg, setNoteMsg] = useState('');
  const [modelUsed, setModelUsed] = useState('');

  const abortRef = useRef<AbortController | null>(null);
  const sampleText = hasEditedSample ? customSampleText : CATEGORY_TRYOUT_SAMPLES[category];

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handleRun = async () => {
    if (running) return;
    if (!polishingPrompt.trim()) {
      setErrorMsg('Write a polishing prompt first before running Try Out.');
      return;
    }
    if (!sampleText.trim()) {
      setErrorMsg('Enter some sample text to test.');
      return;
    }

    setErrorMsg('');
    setNoteMsg('');
    setAfterText('');
    setModelUsed('');
    setRunning(true);

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const apiKey = (await loadEncryptedApiKey())?.trim();
      if (!apiKey) {
        setErrorMsg('Add your Gemini API key in Settings to run Try Out.');
        setRunning(false);
        return;
      }

      const res = await polishTextWithSkill({
        sourceText: sampleText,
        skill: {
          id: 'tryout',
          name: skillName.trim() || 'Draft Skill',
          polishingPrompt: polishingPrompt.trim(),
          category,
          targetPlatform,
        },
        model: selectedModel || undefined,
        availableModels: models,
        keyType,
        signal: controller.signal,
        onChunk: (partial) => {
          setAfterText(partial);
        },
      });

      if (res.modelUsed) setModelUsed(res.modelUsed);

      if (!res.applied) {
        setAfterText(res.originalText);
        setNoteMsg(
          res.fallbackReason
            ? `Guard kept original text: ${res.fallbackReason}`
            : 'Guard kept your original text.'
        );
      } else {
        setAfterText(res.polishedText);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setNoteMsg('Try Out cancelled.');
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Try Out failed.');
      }
    } finally {
      setRunning(false);
    }
  };

  const handleCancelRun = () => {
    abortRef.current?.abort();
    setRunning(false);
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-[var(--jx-text)]">
            Try Out Skill
          </h3>
          <p className="text-xs text-[var(--jx-text-3)]">
            Tests your polishing prompt without creating a project or video.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            abortRef.current?.abort();
            onClose();
          }}
          className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] inline-flex items-center gap-1.5 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451]/60"
        >
          <X className="w-3.5 h-3.5" />
          <span>Back</span>
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {/* Before */}
        <div className="rounded-[14px] bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 flex flex-col gap-2 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="skill-tryout-before"
              className="text-xs font-semibold text-[var(--jx-text-2)]"
            >
              Before (editable sample)
            </label>
            <button
              type="button"
              onClick={() => {
                setHasEditedSample(false);
                setCustomSampleText('');
              }}
              className="min-h-[32px] px-2 rounded-lg text-[11px] font-medium text-[var(--jx-text-3)] hover:text-[var(--jx-text)] inline-flex items-center gap-1"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset sample</span>
            </button>
          </div>
          <textarea
            id="skill-tryout-before"
            rows={6}
            value={sampleText}
            onChange={(e) => {
              setHasEditedSample(true);
              setCustomSampleText(e.target.value);
            }}
            placeholder="Paste a sample idea or script here..."
            className="w-full min-h-[140px] rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3 text-sm text-[var(--jx-text)] leading-[1.7] resize-y focus:outline-none focus:ring-2 focus:ring-[#F5C451]/50"
          />
        </div>

        {/* After */}
        <div className="rounded-[14px] bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3 flex flex-col gap-2 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[var(--jx-text-2)]">
              After (polished)
            </span>
            {modelUsed && (
              <span className="font-mono text-[10px] text-[var(--jx-text-3)] truncate max-w-[160px]">
                {modelUsed}
              </span>
            )}
          </div>
          <div className="w-full min-h-[140px] flex-1 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] p-3 text-sm text-[var(--jx-text)] leading-[1.7] whitespace-pre-wrap break-words overflow-y-auto">
            {running && !afterText ? (
              <div className="flex items-center gap-2 text-xs text-[var(--jx-text-2)]">
                <Loader2 className="w-4 h-4 animate-spin text-[var(--jx-accent)]" />
                <span>Polishing sample...</span>
              </div>
            ) : afterText ? (
              afterText
            ) : (
              <span className="text-xs text-[var(--jx-text-3)]">
                Tap Run to see how this Skill rewrites the sample text.
              </span>
            )}
          </div>
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3.5 py-2.5 flex items-start gap-2 text-xs text-rose-500 dark:text-rose-400"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {noteMsg && !errorMsg && (
        <div className="rounded-xl bg-amber-500/10 border border-amber-500/25 px-3.5 py-2.5 text-xs text-amber-600 dark:text-amber-300">
          {noteMsg}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2">
        {running ? (
          <button
            type="button"
            onClick={handleCancelRun}
            className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center gap-1.5"
          >
            <X className="w-3.5 h-3.5" />
            <span>Cancel</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void handleRun()}
            disabled={!polishingPrompt.trim() || !sampleText.trim()}
            className="min-h-[44px] px-5 rounded-xl jexra-gradient text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <Play className="w-3.5 h-3.5" />
            <span>Run Try Out</span>
          </button>
        )}
      </div>
    </div>
  );
}
