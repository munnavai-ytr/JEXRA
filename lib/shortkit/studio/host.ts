import type { PropDef } from '../library/props/types';
import type { Palette, WorldDef } from '../library/worlds/types';

export interface StudioLlmRequest {
  system: string;
  user: string;
  maxTokens: number;
  temperature?: number;
  signal?: AbortSignal;
  onChars?: (count: number) => void;
}

export interface StudioLlm {
  complete(req: StudioLlmRequest): Promise<string>;
}

export interface StudioLibrary {
  listWorlds(): Promise<WorldDef[]>;
  saveWorld(world: WorldDef): Promise<void>;
  listProps(): Promise<PropDef[]>;
  saveProp(prop: PropDef): Promise<void>;
  listPalettes(): Promise<Palette[]>;
  savePalette(palette: Palette): Promise<void>;
}

export type StudioStage =
  | 'match'
  | 'plan'
  | 'compose'
  | 'validate'
  | 'repair'
  | 'improve'
  | 'done'
  | 'fallback';

export interface StudioProgress {
  stage: StudioStage;
  message: string;
  attempt: number;
  chars: number;
  totalCalls: number;
  totalCharsSent: number;
}

export interface StudioIssue {
  stage: StudioStage | 'zod' | 'check' | 'quality' | 'look' | 'harmony';
  message: string;
}

export const STUDIO_LIMITS = {
  maxDescriptionChars: 600,
  maxResponseBytes: 60 * 1024,
  maxTotalCallsPerWorld: 6,
  maxTotalCharsSentPerWorld: 40_000,
  maxRepairRounds: 2,
  maxImproveRounds: 1,
  maxPropRepairRounds: 2,
  maxPaletteRepairRounds: 2,
  maxRecipeNodes: 60,
  maxRecipeRefs: 40,
  maxRecipePatchOps: 40,
  minAcceptScore: 50,
  improveTargetScore: 78,
  tokens: {
    plan: 1_200,
    compose: 4_500,
    repair: 4_500,
    improve: 4_500,
    prop: 2_800,
    palette: 1_200,
  },
} as const;

export interface StudioErrorLike {
  kind?: string;
  status?: number;
  message?: string;
}

export function isFatalAuthOrCreditError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const kind = (err as StudioErrorLike).kind;
  return kind === 'auth' || kind === 'credits';
}

export function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const obj = err as { name?: string; kind?: string };
  return obj.name === 'AbortError' || obj.kind === 'abort';
}
