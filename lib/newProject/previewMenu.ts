export type PreviewMenuItemId =
  | 'undo_last'
  | 'edit_plan'
  | 'redo_scene'
  | 'regenerate_all'
  | 'voice_settings'
  | 'save_style'
  | 'build_report'
  | 'new_idea';

export interface PreviewMenuContext {
  busy: boolean;
  hasBuildMeta: boolean;
  sceneCount: number;
  activeModel?: string | null;
  callsUsed?: number;
  fallbackCount?: number;
  hasVoice?: boolean;
  hasUndo?: boolean;
  lastUndoLabel?: string;
}

export interface PreviewMenuItem {
  id: PreviewMenuItemId;
  label: string;
  subtitle: string;
  summary: string;
  costLine: string;
  confirmLabel: string;
  destructive?: boolean;
  enabled: boolean;
  visible: boolean;
}

export function previewMenuItems(ctx: PreviewMenuContext): PreviewMenuItem[] {
  const minCalls = Math.max(1, Math.ceil(ctx.sceneCount / 3));
  const maxCalls = Math.max(2, ctx.sceneCount * 2 + 2);
  const modelSuffix = ctx.activeModel ? ` on ${ctx.activeModel}` : '';

  const baseItems: PreviewMenuItem[] = [
    {
      id: 'edit_plan',
      label: 'Edit plan',
      subtitle: 'Adjust beats, script, or voice choice',
      summary: 'Go back to the Plan step to edit beats or text. Your current preview stays until you rebuild.',
      costLine: 'free until you rebuild',
      confirmLabel: 'Go to plan',
      enabled: !ctx.busy,
      visible: true,
    },
    {
      id: 'redo_scene',
      label: 'Redo a scene…',
      subtitle: `Pick any of ${ctx.sceneCount} scenes to rebuild`,
      summary: 'Replace a single scene with a fresh AI version while keeping all other scenes unchanged.',
      costLine: '1–2 AI calls',
      confirmLabel: 'Redo scene',
      enabled: !ctx.busy && ctx.sceneCount > 0,
      visible: true,
    },
    {
      id: 'regenerate_all',
      label: 'Regenerate all',
      subtitle: `Rebuild all ${ctx.sceneCount} scenes from the plan`,
      summary: `Replaces all ${ctx.sceneCount} scenes${modelSuffix} using your current plan.`,
      costLine: `${minCalls}–${maxCalls} AI calls`,
      confirmLabel: 'Regenerate all',
      destructive: true,
      enabled: !ctx.busy,
      visible: true,
    },
    {
      id: 'voice_settings',
      label: 'Voice settings',
      subtitle: ctx.hasVoice
        ? 'Adjust sync, volume, replace, or regenerate'
        : 'Add AI voice or upload a recording',
      summary: 'Open voice controls to add, replace, sync, or regenerate the narration track.',
      costLine: ctx.hasVoice ? 'free to sync · regenerating AI voice uses ElevenLabs credits' : 'AI voice uses ElevenLabs credits · upload is free',
      confirmLabel: 'Done',
      enabled: !ctx.busy,
      visible: true,
    },
    {
      id: 'save_style',
      label: 'Save this style as a video type',
      subtitle: 'Turn this video into a reusable type',
      summary: 'Analyze this finished video and draft a reusable video type pack you can pick next time.',
      costLine: '1–2 AI calls',
      confirmLabel: 'Draft video type',
      enabled: !ctx.busy,
      visible: true,
    },
    {
      id: 'build_report',
      label: 'Build report',
      subtitle:
        ctx.callsUsed !== undefined
          ? `${ctx.callsUsed} call${ctx.callsUsed === 1 ? '' : 's'}${
              ctx.fallbackCount && ctx.fallbackCount > 0
                ? ` · ${ctx.fallbackCount} simple`
                : ''
            }`
          : 'Inspect AI calls and framing notes',
      summary: 'View AI calls used, auto-fixes, framing notes, and simple fallback scenes.',
      costLine: 'free',
      confirmLabel: 'Close',
      enabled: ctx.hasBuildMeta,
      visible: ctx.hasBuildMeta,
    },
    {
      id: 'new_idea',
      label: 'New idea',
      subtitle: 'Start a fresh video from scratch',
      summary: 'Clear the current workspace and start a brand-new video idea.',
      costLine: 'free',
      confirmLabel: 'Start new idea',
      enabled: !ctx.busy,
      visible: true,
    },
  ];

  if (ctx.hasUndo) {
    return [
      {
        id: 'undo_last',
        label: 'Undo last change',
        subtitle: ctx.lastUndoLabel ? `Undo: ${ctx.lastUndoLabel}` : 'Restore previous version',
        summary: 'Restore the video exactly as it was before your last edit without making any AI calls.',
        costLine: 'free (0 AI calls)',
        confirmLabel: 'Undo change',
        enabled: !ctx.busy,
        visible: true,
      },
      ...baseItems,
    ];
  }

  return baseItems;
}
