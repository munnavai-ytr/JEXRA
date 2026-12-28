'use client';

import { useState } from 'react';
import { Send } from 'lucide-react';
import type { VideoSpec } from '@/lib/engine';
import type { VideoPlan } from '@/lib/engine/plan';
import type {
  ElevenLabsConnectionMeta,
  SavedVoicePref,
} from '@/lib/connections/useConnectionsStore';
import { BottomSheetFrame } from '@/components/ai/BottomSheetFrame';
import {
  VoiceCard,
  type AiVoiceErrorState,
  type GenerateAiVoiceRequest,
  type VoiceErrorState,
  type VoiceProcessingStage,
} from './VoiceCard';

interface EditVoiceSheetProps {
  open: boolean;
  plan: VideoPlan;
  spec: VideoSpec;
  fileName?: string;
  voiceSource?: 'upload' | 'ai';
  voiceLanguage?: string;
  confidence?: number;
  peaks: Float32Array | null;
  voiceMissing: boolean;
  processingStage: VoiceProcessingStage;
  error: VoiceErrorState | null;
  elevenMeta: ElevenLabsConnectionMeta;
  aiVoiceError: AiVoiceErrorState | null;
  aiVoiceReused: boolean;
  aiOverDurationSec: number | null;
  catalogRefreshing: boolean;
  disabled?: boolean;
  onClose: () => void;
  onAttachFile: (file: File) => void;
  onResync: () => void;
  onSyncChange: (offsetSec: number, gain: number) => void;
  onRemove: () => void;
  onClearError: () => void;
  onConnectElevenLabs: () => void;
  onRefreshElevenCatalog: () => void;
  onSelectVoiceForLanguage: (languageCode: string, voice: SavedVoicePref) => void;
  onGenerateAiVoice: (req: GenerateAiVoiceRequest) => void;
  onCancelAiVoice: () => void;
  onClearAiVoiceError: () => void;
  onSheetOpenChange?: (open: boolean) => void;
  onAskAiEdit: (requestText: string) => void;
}

export function EditVoiceSheet({
  open,
  plan,
  spec,
  fileName,
  voiceSource,
  voiceLanguage,
  confidence,
  peaks,
  voiceMissing,
  processingStage,
  error,
  elevenMeta,
  aiVoiceError,
  aiVoiceReused,
  aiOverDurationSec,
  catalogRefreshing,
  disabled,
  onClose,
  onAttachFile,
  onResync,
  onSyncChange,
  onRemove,
  onClearError,
  onConnectElevenLabs,
  onRefreshElevenCatalog,
  onSelectVoiceForLanguage,
  onGenerateAiVoice,
  onCancelAiVoice,
  onClearAiVoiceError,
  onSheetOpenChange,
  onAskAiEdit,
}: EditVoiceSheetProps) {
  const [askText, setAskText] = useState('');

  const handleAskSubmit = () => {
    const clean = askText.trim();
    if (!clean) return;
    setAskText('');
    onClose();
    onAskAiEdit(clean);
  };

  return (
    <BottomSheetFrame
      open={open}
      onClose={onClose}
      title="Edit voice"
      subtitle="Change voice, speed, sync, or upload your own. Regenerating AI voice may reset manual caption edits."
    >
      <div className="space-y-4">
        <VoiceCard
          plan={plan}
          spec={spec}
          fileName={fileName}
          voiceSource={voiceSource}
          voiceLanguage={voiceLanguage}
          confidence={confidence}
          peaks={peaks}
          voiceMissing={voiceMissing}
          processingStage={processingStage}
          error={error}
          elevenMeta={elevenMeta}
          aiVoiceError={aiVoiceError}
          aiVoiceReused={aiVoiceReused}
          aiOverDurationSec={aiOverDurationSec}
          catalogRefreshing={catalogRefreshing}
          disabled={disabled}
          onAttachFile={onAttachFile}
          onResync={onResync}
          onSyncChange={onSyncChange}
          onRemove={onRemove}
          onClearError={onClearError}
          onConnectElevenLabs={onConnectElevenLabs}
          onRefreshElevenCatalog={onRefreshElevenCatalog}
          onSelectVoiceForLanguage={onSelectVoiceForLanguage}
          onGenerateAiVoice={onGenerateAiVoice}
          onCancelAiVoice={onCancelAiVoice}
          onClearAiVoiceError={onClearAiVoiceError}
          onSheetOpenChange={onSheetOpenChange}
        />

        <div className="pt-2 border-t border-[var(--jx-border)] space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]">
            Describe a change
          </p>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={askText}
              onChange={(e) => setAskText(e.target.value)}
              maxLength={240}
              placeholder="e.g. Make the voice a bit faster"
              className="flex-1 min-h-[38px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3 text-xs text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus:ring-2 focus:ring-[var(--jx-accent)]"
            />
            <button
              type="button"
              disabled={disabled || !askText.trim()}
              onClick={handleAskSubmit}
              aria-label="Ask AI to edit voice"
              className="min-h-[38px] min-w-[38px] rounded-xl bg-[var(--jx-accent)] text-white flex items-center justify-center disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </BottomSheetFrame>
  );
}
