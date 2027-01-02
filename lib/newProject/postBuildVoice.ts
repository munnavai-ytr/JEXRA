import type { VoiceChoiceMode } from './voiceChoice';

export type PostBuildVoiceStage =
  | 'idle'
  | 'generating'
  | 'aligning'
  | 'matching'
  | 'done'
  | 'failed';

export interface PostBuildVoiceState {
  stage: PostBuildVoiceStage;
  mode: VoiceChoiceMode;
  reason: string | null;
}

export type PostBuildVoiceAction =
  | { type: 'START'; mode: VoiceChoiceMode }
  | { type: 'STAGE'; stage: 'generating' | 'aligning' | 'matching' }
  | { type: 'SUCCEED' }
  | { type: 'FAIL'; reason: string }
  | { type: 'RETRY'; mode: VoiceChoiceMode }
  | { type: 'CONTINUE_WITHOUT_VOICE' }
  | { type: 'RESET'; mode?: VoiceChoiceMode };

export function createPostBuildVoiceState(
  mode: VoiceChoiceMode = 'ai'
): PostBuildVoiceState {
  return {
    stage: 'idle',
    mode,
    reason: null,
  };
}

export function postBuildVoiceReducer(
  state: PostBuildVoiceState,
  action: PostBuildVoiceAction
): PostBuildVoiceState {
  switch (action.type) {
    case 'START':
    case 'RETRY': {
      if (action.mode === 'none') {
        return {
          stage: 'done',
          mode: 'none',
          reason: null,
        };
      }
      return {
        stage: action.mode === 'ai' ? 'generating' : 'aligning',
        mode: action.mode,
        reason: null,
      };
    }
    case 'STAGE':
      return {
        ...state,
        stage: action.stage,
        reason: null,
      };
    case 'SUCCEED':
      return {
        ...state,
        stage: 'done',
        reason: null,
      };
    case 'FAIL':
      return {
        ...state,
        stage: 'failed',
        reason: action.reason.trim() || 'Could not add voice.',
      };
    case 'CONTINUE_WITHOUT_VOICE':
      return {
        stage: 'idle',
        mode: state.mode,
        reason: null,
      };
    case 'RESET':
      return {
        stage: 'idle',
        mode: action.mode ?? state.mode,
        reason: null,
      };
    default:
      return state;
  }
}

export function describePostBuildVoiceStage(
  stage: PostBuildVoiceStage,
  mode: VoiceChoiceMode
): string {
  switch (stage) {
    case 'generating':
      return 'Generating AI voice…';
    case 'aligning':
      return mode === 'upload' ? 'Reading your voice…' : 'Reading voice…';
    case 'matching':
      return 'Matching captions…';
    case 'failed':
      return "Voice wasn't added";
    case 'done':
      return 'Voice ready';
    case 'idle':
    default:
      return '';
  }
}
