import type { PlanLlm } from '../plan/types';
import type { ModuleRegistry } from '../registry/registry';
import type { Scene, VideoSpec } from '../spec/types';

export type DirectorStage =
  | 'waiting'
  | 'designing'
  | 'repairing'
  | 'fallback'
  | 'done';

export type DirectorLintCode =
  | 'NO_SUBJECT'
  | 'HERO_OFF_FRAME'
  | 'CAMERA_INSIDE'
  | 'MOSTLY_OFF_FRAME'
  | 'TOO_SMALL'
  | 'NO_LIGHT'
  | 'NO_MOTION'
  | 'TOO_FEW_SHAPES';

export interface DirectorLintIssue {
  code: DirectorLintCode;
  severity: 'error' | 'warn';
  message: string;
  nodeId?: string;
}

export interface DirectedScene {
  beatId: string;
  scene: Scene;
  notes?: string;
}

export interface DirectorProgressEvent {
  sceneIndex: number;
  beatId: string;
  stage: DirectorStage;
  callsUsed: number;
  maxCalls: number;
  retryNotice?: string;
}

export interface DirectorHost {
  llm: PlanLlm;
  registry: ModuleRegistry;
  signal?: AbortSignal;
  onProgress?: (event: DirectorProgressEvent) => void;
}

export interface DirectorOptions {
  seed?: number;
  fps?: 24 | 30;
  chunkSize?: number;
  maxCalls?: number;
  temperature?: number;
  maxTokens?: number;
  extraPromptSections?: string[];
  resume?: Record<string, DirectedScene>;
  onSceneDone?: (directed: DirectedScene, sceneIndex: number) => void;
  instruction?: string;
  onFailure?: 'fallback' | 'keep';
}

export interface DirectorSceneReport {
  beatId: string;
  sceneId: string;
  source: 'ai' | 'repaired' | 'fallback' | 'resumed' | 'unchanged';
  lintWarnings: DirectorLintIssue[];
  lintErrors: DirectorLintIssue[];
  fixed: string[];
  warnings: string[];
  notes?: string;
}

export interface DirectorResult {
  spec: VideoSpec;
  callsUsed: number;
  maxCalls: number;
  fixed: string[];
  warnings: string[];
  lintWarnings: DirectorLintIssue[];
  sceneReports: DirectorSceneReport[];
  fallbackBeatIds: string[];
  directedScenes: Record<string, DirectedScene>;
}

export interface RedoSceneResult {
  spec: VideoSpec;
  callsUsed: number;
  fixed: string[];
  warnings: string[];
  lintWarnings: DirectorLintIssue[];
  sceneReport: DirectorSceneReport;
  directedScene: DirectedScene;
}
