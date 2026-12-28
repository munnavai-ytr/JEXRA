export type PreviewMenuItemId =
  | 'undo_last'
  | 'fix_mistake'
  | 'edit_voice'
  | 'edit_captions'
  | 'edit_plan'
  | 'report'
  | 'new_idea';

export interface PreviewMenuContext {
  busy: boolean;
  hasBuildMeta: boolean;
  sceneCount: number;
  hasVoice?: boolean;
  hasUndo?: boolean;
  lastUndoLabel?: string;
  captionsOn?: boolean;
  changeCount?: number;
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
  const baseItems: PreviewMenuItem[] = [
    {
      id: 'fix_mistake',
      label: 'Fix a mistake',
      subtitle: 'Tap the part that looks wrong and describe the fix',
      summary:
        'Pause on this frame, point at an object (optional), and let AI review the smallest fix.',
      costLine: '1 AI call to check · shows cost before applying',
      confirmLabel: 'Review fix',
      enabled: !ctx.busy && ctx.sceneCount > 0,
      visible: true,
    },
    {
      id: 'edit_voice',
      label: 'Edit voice',
      subtitle: ctx.hasVoice
        ? 'Change voice, speed, sync, or regenerate'
        : 'Add AI voice or upload your recording',
      summary:
        'Adjust voice, speed, volume, or sync — any change that uses credits asks first.',
      costLine: ctx.hasVoice
        ? 'free to sync · regenerating AI voice uses voice credits'
        : 'AI voice uses voice credits · upload is free',
      confirmLabel: 'Done',
      enabled: !ctx.busy,
      visible: true,
    },
    {
      id: 'edit_captions',
      label: 'Edit captions',
      subtitle: ctx.captionsOn
        ? 'Change style, edit wording, or add a caption'
        : 'Turn captions on, pick a style, or add text',
      summary: 'Edit on-screen caption lines, add a timed caption, or change the look.',
      costLine: 'free',
      confirmLabel: 'Done',
      enabled: !ctx.busy,
      visible: true,
    },
    {
      id: 'edit_plan',
      label: 'Edit plan',
      subtitle: 'Adjust scenes, script, or voice choice',
      summary:
        'Go back to the Plan step to edit scenes or text. Your current preview stays until you rebuild.',
      costLine: 'free until you rebuild',
      confirmLabel: 'Go to plan',
      enabled: !ctx.busy,
      visible: true,
    },
    {
      id: 'report',
      label: 'Report',
      subtitle:
        ctx.changeCount && ctx.changeCount > 0
          ? `${ctx.sceneCount} scenes · ${ctx.changeCount} change${ctx.changeCount === 1 ? '' : 's'}`
          : `${ctx.sceneCount} scenes · summary & usage`,
      summary:
        'See a plain-language summary of your video, edited scenes, and changes made.',
      costLine: 'free',
      confirmLabel: 'Close',
      enabled: true,
      visible: true,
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
        subtitle: ctx.lastUndoLabel
          ? `Undo: ${ctx.lastUndoLabel}`
          : 'Restore previous version',
        summary:
          'Restore the video exactly as it was before your last edit without making any AI calls.',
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
