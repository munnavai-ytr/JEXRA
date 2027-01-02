'use client';

import type { ModuleRegistry, VideoSpec } from '@/lib/engine';
import type { VideoPlan } from '@/lib/engine/plan';
import type { ExportTier } from '@/lib/export';
import { BottomSheetFrame } from '@/components/ai/BottomSheetFrame';
import { ExportCard } from './ExportCard';

interface ExportSheetProps {
  open: boolean;
  exporting: boolean;
  plan: VideoPlan;
  spec: VideoSpec;
  registry: ModuleRegistry;
  projectScopeId: string;
  voiceMissing: boolean;
  disabled?: boolean;
  advancedDetails?: boolean;
  quality: ExportTier;
  onQualityChange: (tier: ExportTier) => void;
  onExportingChange: (exporting: boolean) => void;
  onClose: () => void;
}

export function ExportSheet({
  open,
  exporting,
  plan,
  spec,
  registry,
  projectScopeId,
  voiceMissing,
  disabled = false,
  advancedDetails = false,
  quality,
  onQualityChange,
  onExportingChange,
  onClose,
}: ExportSheetProps) {
  const handleClose = () => {
    if (exporting) return;
    onClose();
  };

  return (
    <BottomSheetFrame
      open={open}
      title="Export video"
      busy={exporting}
      maxWidthClass="max-w-md"
      onClose={handleClose}
    >
      <ExportCard
        variant="sheet"
        plan={plan}
        spec={spec}
        registry={registry}
        projectScopeId={projectScopeId}
        voiceMissing={voiceMissing}
        disabled={disabled}
        advancedDetails={advancedDetails}
        initialQuality={quality}
        onQualityChange={onQualityChange}
        onBackToVideo={handleClose}
        onExportingChange={onExportingChange}
      />
    </BottomSheetFrame>
  );
}
