import {
  CAMERA_FRAMINGS,
  CAMERA_MOVES,
  CAMERA_SPEEDS,
  LIGHT_MOODS,
  MAX_PATCH_OPS,
  TRANSITION_TYPES,
  type CameraFraming,
  type CameraMove,
  type CameraSpeed,
  type LightMood,
  type PatchOp,
  type TransitionTypeOp,
} from './patchOps';

export {
  CAMERA_FRAMINGS,
  CAMERA_MOVES,
  CAMERA_SPEEDS,
  LIGHT_MOODS,
  MAX_PATCH_OPS,
  TRANSITION_TYPES,
};

export interface VideoToolSwatch {
  hex: string;
  label: string;
}

export const VIDEO_TOOL_SWATCHES: readonly VideoToolSwatch[] = [
  { hex: '#0B0F1A', label: 'Midnight' },
  { hex: '#1E293B', label: 'Slate' },
  { hex: '#0F766E', label: 'Teal' },
  { hex: '#1D4ED8', label: 'Cobalt' },
  { hex: '#7C2D12', label: 'Rust' },
  { hex: '#6D28D9', label: 'Violet' },
  { hex: '#14532D', label: 'Forest' },
  { hex: '#E7E5E4', label: 'Stone' },
];

export const FRAMING_LABELS: Record<CameraFraming, string> = {
  close: 'Close',
  medium: 'Medium',
  wide: 'Wide',
};

export const MOVE_LABELS: Record<CameraMove, string> = {
  static: 'Still',
  dolly_in: 'Zoom in',
  dolly_out: 'Zoom out',
  orbit: 'Orbit',
  pan: 'Pan',
};

export const SPEED_LABELS: Record<CameraSpeed, string> = {
  slow: 'Slow',
  normal: 'Normal',
  fast: 'Fast',
};

export const LIGHT_LABELS: Record<LightMood, string> = {
  day: 'Day',
  night: 'Night',
  warm: 'Warm',
  cool: 'Cool',
  dramatic: 'Dramatic',
  bright: 'Bright',
  dim: 'Dim',
};

export const TRANSITION_LABELS: Record<TransitionTypeOp, string> = {
  cut: 'Cut',
  fade: 'Fade',
  slide: 'Slide',
  zoom: 'Zoom',
  wipe: 'Wipe',
};

export interface VideoToolDraft {
  framing?: CameraFraming;
  move?: CameraMove;
  speed?: CameraSpeed;
  light?: LightMood;
  background?: string;
  ground?: string;
  bloom?: boolean;
  vignette?: boolean;
  transition?: TransitionTypeOp;
}

export function emptyVideoToolDraft(): VideoToolDraft {
  return {};
}

function hasCameraChange(draft: VideoToolDraft): boolean {
  if (draft.framing || draft.move) return true;
  if (draft.speed && draft.move !== 'static') return true;
  return false;
}

function countOpsPerScene(draft: VideoToolDraft): number {
  let count = 0;
  if (hasCameraChange(draft)) count += 1;
  if (draft.light) count += 1;
  if (draft.background) count += 1;
  if (draft.ground) count += 1;
  if (draft.bloom !== undefined || draft.vignette !== undefined) count += 1;
  if (draft.transition) count += 1;
  return count;
}

export function buildVideoPatchOps(
  draft: VideoToolDraft,
  sceneIds: readonly string[]
): PatchOp[] {
  const uniqueIds: string[] = [];
  const seen = new Set<string>();
  for (const raw of sceneIds) {
    const id = raw.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    uniqueIds.push(id);
  }
  if (uniqueIds.length === 0) return [];

  const ops: PatchOp[] = [];
  const includeCamera = hasCameraChange(draft);
  const includeEffects = draft.bloom !== undefined || draft.vignette !== undefined;

  for (const sceneId of uniqueIds) {
    if (includeCamera) {
      const camOp: Extract<PatchOp, { op: 'set_camera' }> = {
        op: 'set_camera',
        sceneId,
        ...(draft.framing ? { framing: draft.framing } : {}),
        ...(draft.move ? { move: draft.move } : {}),
        ...(draft.speed && draft.move !== 'static' ? { speed: draft.speed } : {}),
      };
      ops.push(camOp);
    }

    if (draft.light) {
      ops.push({
        op: 'set_light',
        sceneId,
        mood: draft.light,
      });
    }

    if (draft.background) {
      ops.push({
        op: 'set_color',
        sceneId,
        target: 'background',
        color: draft.background,
      });
    }

    if (draft.ground) {
      ops.push({
        op: 'set_color',
        sceneId,
        target: 'ground',
        color: draft.ground,
      });
    }

    if (includeEffects) {
      ops.push({
        op: 'set_effects',
        sceneId,
        ...(draft.bloom !== undefined ? { bloom: draft.bloom } : {}),
        ...(draft.vignette !== undefined ? { vignette: draft.vignette } : {}),
      });
    }

    if (draft.transition) {
      ops.push({
        op: 'set_transition',
        sceneId,
        type: draft.transition,
      });
    }
  }

  return ops;
}

export function countDraftChanges(draft: VideoToolDraft): number {
  let count = 0;
  if (hasCameraChange(draft)) count += 1;
  if (draft.light) count += 1;
  if (draft.background) count += 1;
  if (draft.ground) count += 1;
  if (draft.bloom !== undefined) count += 1;
  if (draft.vignette !== undefined) count += 1;
  if (draft.transition) count += 1;
  return count;
}

export function exceedsOpLimit(draft: VideoToolDraft, sceneCount: number): boolean {
  if (sceneCount <= 0) return false;
  return countOpsPerScene(draft) * sceneCount > MAX_PATCH_OPS;
}

export function summarizeDraft(draft: VideoToolDraft): string {
  const parts: string[] = [];

  if (hasCameraChange(draft)) {
    const camBits: string[] = [];
    if (draft.framing) camBits.push(FRAMING_LABELS[draft.framing].toLowerCase());
    if (draft.move) {
      if (draft.move === 'static') {
        camBits.push('still');
      } else {
        if (draft.speed && draft.speed !== 'normal') {
          camBits.push(SPEED_LABELS[draft.speed].toLowerCase());
        }
        camBits.push(MOVE_LABELS[draft.move].toLowerCase());
      }
    } else if (draft.speed) {
      camBits.push(`${SPEED_LABELS[draft.speed].toLowerCase()} speed`);
    }
    parts.push(`${camBits.join(' ')} camera`);
  }

  if (draft.light) {
    parts.push(`${LIGHT_LABELS[draft.light].toLowerCase()} light`);
  }
  if (draft.background) {
    parts.push('background colour');
  }
  if (draft.ground) {
    parts.push('ground colour');
  }
  if (draft.bloom !== undefined) {
    parts.push(draft.bloom ? 'glow on' : 'glow off');
  }
  if (draft.vignette !== undefined) {
    parts.push(draft.vignette ? 'vignette on' : 'vignette off');
  }
  if (draft.transition) {
    parts.push(`${TRANSITION_LABELS[draft.transition].toLowerCase()} transition`);
  }

  if (parts.length === 0) return 'Video look';
  const joined = parts.slice(0, 3).join(', ');
  const suffix = parts.length > 3 ? ` +${parts.length - 3} more` : '';
  const text = `${joined}${suffix}`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}
