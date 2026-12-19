import type { ShortSpec } from '@/lib/shortkit/spec/schema';

export const STORY_ENGINE_TAG = 'story-v1' as const;

export interface StoryPromptMeta {
  idea: string;
  seconds: number;
  language: 'en' | 'bn';
  preferredSetId: string;
  note?: string;
}

export interface StoryVideoMeta {
  exportedAt: string;
  width: number;
  height: number;
  frames: number;
  fps: number;
  sizeBytes: number;
  resId: string;
}

export interface StorySceneData {
  engine: typeof STORY_ENGINE_TAG;
  version: 1;
  spec: ShortSpec;
  prompt?: StoryPromptMeta;
  llmProvider?: string; // provider id only, never an API key
  llmModel?: string; // model id only, never an API key
  video?: StoryVideoMeta; // metadata only; the MP4 blob lives in IndexedDB
}
