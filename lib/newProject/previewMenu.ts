export type PreviewMenuItemId =
  | 'fix_mistake'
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
  return [
    {
      id: 'fix_mistake',
      label: 'Fix a mistake',
      subtitle: 'Pause, tap the wrong object, describe the fix.',
      summary:
        'Open the editor in Fix mode, tap an object (optional), and review the smallest fix.',
      costLine: '1 AI call to check · shows cost before applying',
      confirmLabel: 'Review fix',
      enabled: !ctx.busy && ctx.sceneCount > 0,
      visible: true,
    },
    {
      id: 'edit_plan',
      label: 'Edit plan',
      subtitle: 'Go back and adjust scenes / script.',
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
      subtitle: 'What was built and what changed.',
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
      subtitle: 'Start a fresh video.',
      summary: 'Clear the current workspace and start a brand-new video idea.',
      costLine: 'free',
      confirmLabel: 'Start new idea',
      enabled: !ctx.busy,
      visible: true,
    },
  ];
}
