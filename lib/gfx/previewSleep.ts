export interface PreviewSleepFlags {
  aiVoiceBusy: boolean;
  voiceReading: boolean;
  voicePickerOpen: boolean;
  exporting: boolean;
  userEnabled: boolean;
}

/**
 * Pure policy deciding whether the 3D preview should release its WebGL context.
 */
export function shouldSleepPreview(flags: PreviewSleepFlags): boolean {
  if (!flags.userEnabled) return false;
  return Boolean(
    flags.aiVoiceBusy ||
      flags.voiceReading ||
      flags.voicePickerOpen ||
      flags.exporting
  );
}

export type PreviewSleepPhase = 'awake' | 'sleeping' | 'waking';

export interface PreviewSleepState {
  phase: PreviewSleepPhase;
  resumeTimeSec: number;
  wasPlaying: boolean;
  posterDataUrl: string | null;
}

export function createPreviewSleepState(
  initial?: Partial<PreviewSleepState>
): PreviewSleepState {
  const safeTime =
    typeof initial?.resumeTimeSec === 'number' && Number.isFinite(initial.resumeTimeSec)
      ? Math.max(0, initial.resumeTimeSec)
      : 0;
  return {
    phase: initial?.phase ?? 'awake',
    resumeTimeSec: safeTime,
    wasPlaying: false,
    posterDataUrl: initial?.posterDataUrl ?? null,
  };
}

export function requestSleep(
  state: PreviewSleepState,
  input: { currentTimeSec: number; posterDataUrl?: string | null }
): { nextState: PreviewSleepState; action: 'sleep' | 'noop' } {
  if (state.phase === 'sleeping') {
    return { nextState: state, action: 'noop' };
  }

  const safeTime =
    state.phase === 'waking'
      ? state.resumeTimeSec
      : Number.isFinite(input.currentTimeSec)
        ? Math.max(0, input.currentTimeSec)
        : 0;

  return {
    nextState: {
      phase: 'sleeping',
      resumeTimeSec: safeTime,
      wasPlaying: false,
      posterDataUrl:
        input.posterDataUrl !== undefined ? input.posterDataUrl : state.posterDataUrl,
    },
    action: 'sleep',
  };
}

export function requestWake(
  state: PreviewSleepState
): { nextState: PreviewSleepState; action: 'wake' | 'noop'; resumeTimeSec: number } {
  if (state.phase === 'awake') {
    return { nextState: state, action: 'noop', resumeTimeSec: state.resumeTimeSec };
  }
  if (state.phase === 'waking') {
    return { nextState: state, action: 'noop', resumeTimeSec: state.resumeTimeSec };
  }

  return {
    nextState: {
      ...state,
      phase: 'waking',
      wasPlaying: false,
    },
    action: 'wake',
    resumeTimeSec: state.resumeTimeSec,
  };
}

export function completeWake(state: PreviewSleepState): PreviewSleepState {
  if (state.phase === 'awake' && state.posterDataUrl === null) {
    return state;
  }
  return {
    ...state,
    phase: 'awake',
    wasPlaying: false,
    posterDataUrl: null,
  };
}
