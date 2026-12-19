import { compileSpec, type CompileReport } from '../shortkit/spec/compile.ts';
import type { SpecIssue } from '../shortkit/spec/issues.ts';
import { normalizeSpec } from '../shortkit/spec/normalize.ts';
import { parseSpec, type ShortSpec } from '../shortkit/spec/schema.ts';
import { validateSpec } from '../shortkit/spec/validate.ts';
import type { DemoStory } from '../shortkit/engine/demos/types.ts';
import {
  readProjectScene,
  type ProjectRecord,
  type ProjectStatus,
} from '../types.ts';
import type { ProjectWritePayload } from '../../services/supabase.ts';
import {
  STORY_ENGINE_TAG,
  type StoryPromptMeta,
  type StorySceneData,
  type StoryVideoMeta,
} from './types.ts';

const MAX_SCENE_JSON_BYTES = 100 * 1024;

function utf8ByteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).byteLength;
  }
  return text.length * 2;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function sanitizePrompt(raw: unknown): StoryPromptMeta | undefined {
  if (!isPlainRecord(raw)) return undefined;
  const idea = typeof raw.idea === 'string' ? raw.idea : '';
  const seconds =
    typeof raw.seconds === 'number' && Number.isFinite(raw.seconds)
      ? raw.seconds
      : 20;
  const language: 'en' | 'bn' = raw.language === 'bn' ? 'bn' : 'en';
  const preferredSetId =
    typeof raw.preferredSetId === 'string' && raw.preferredSetId.trim()
      ? raw.preferredSetId.trim()
      : 'auto';
  const note =
    typeof raw.note === 'string' && raw.note.trim().length > 0
      ? raw.note.trim()
      : undefined;
  if (!idea) return undefined;
  return note ? { idea, seconds, language, preferredSetId, note } : { idea, seconds, language, preferredSetId };
}

function sanitizeVideo(raw: unknown): StoryVideoMeta | undefined {
  if (!isPlainRecord(raw)) return undefined;
  const exportedAt = typeof raw.exportedAt === 'string' ? raw.exportedAt : '';
  const width = typeof raw.width === 'number' && Number.isFinite(raw.width) ? raw.width : 0;
  const height = typeof raw.height === 'number' && Number.isFinite(raw.height) ? raw.height : 0;
  const frames = typeof raw.frames === 'number' && Number.isFinite(raw.frames) ? raw.frames : 0;
  const fps = typeof raw.fps === 'number' && Number.isFinite(raw.fps) ? raw.fps : 30;
  const sizeBytes =
    typeof raw.sizeBytes === 'number' && Number.isFinite(raw.sizeBytes) ? raw.sizeBytes : 0;
  const resId = typeof raw.resId === 'string' && raw.resId ? raw.resId : '360p';
  if (!exportedAt || width <= 0 || height <= 0 || frames <= 0) return undefined;
  return { exportedAt, width, height, frames, fps, sizeBytes, resId };
}

export function isStoryProject(project: ProjectRecord): boolean {
  const scene = readProjectScene(project);
  return scene.engine === STORY_ENGINE_TAG;
}

export interface ParsedStoryResult {
  data: StorySceneData;
  story: DemoStory;
  report: CompileReport;
  issues: SpecIssue[];
}

export function parseStoryScene(
  project: ProjectRecord
): { ok: true; data: StorySceneData; story: DemoStory; report: CompileReport; issues: SpecIssue[] } | { ok: false; error: string } {
  try {
    const raw = readProjectScene(project);
    if (raw.engine !== STORY_ENGINE_TAG) {
      return { ok: false, error: 'This project is not a Story Video project.' };
    }

    const parsed = parseSpec(raw.spec);
    if (!parsed.ok) {
      const firstMsg = parsed.issues[0]?.message ?? 'Invalid story spec.';
      return { ok: false, error: `Story script is corrupted or invalid: ${firstMsg}` };
    }

    const { spec: normSpec, fixed } = normalizeSpec(parsed.spec);
    const valIssues = validateSpec(normSpec);
    const errors = valIssues.filter((i) => i.severity === 'error');
    if (errors.length > 0) {
      return { ok: false, error: `Story script failed checks: ${errors[0].message}` };
    }

    const { story, report } = compileSpec(normSpec);
    const data: StorySceneData = {
      engine: STORY_ENGINE_TAG,
      version: 1,
      spec: normSpec,
    };

    const prompt = sanitizePrompt(raw.prompt);
    if (prompt) data.prompt = prompt;

    if (typeof raw.llmProvider === 'string' && raw.llmProvider.trim().length > 0) {
      data.llmProvider = raw.llmProvider.trim();
    }

    if (typeof raw.llmModel === 'string' && raw.llmModel.trim().length > 0) {
      data.llmModel = raw.llmModel.trim();
    }

    const video = sanitizeVideo(raw.video);
    if (video) data.video = video;

    return {
      ok: true,
      data,
      story,
      report,
      issues: [...report.warnings, ...fixed],
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to read story project.',
    };
  }
}

export function buildStoryScene(input: {
  spec: ShortSpec;
  prompt?: StoryPromptMeta;
  llmProvider?: string;
  llmModel?: string;
  video?: StoryVideoMeta;
}): StorySceneData {
  const data: StorySceneData = {
    engine: STORY_ENGINE_TAG,
    version: 1,
    spec: input.spec,
  };
  if (input.prompt) {
    data.prompt = {
      idea: input.prompt.idea,
      seconds: input.prompt.seconds,
      language: input.prompt.language,
      preferredSetId: input.prompt.preferredSetId,
      ...(input.prompt.note && input.prompt.note.trim()
        ? { note: input.prompt.note.trim() }
        : {}),
    };
  }
  if (input.llmProvider && input.llmProvider.trim().length > 0) {
    data.llmProvider = input.llmProvider.trim();
  }
  if (input.llmModel && input.llmModel.trim().length > 0) {
    data.llmModel = input.llmModel.trim();
  }
  if (input.video) {
    data.video = { ...input.video };
  }

  // Keep serialized scene under 100 KB; drop prompt.note first if oversize
  if (utf8ByteLength(JSON.stringify(data)) >= MAX_SCENE_JSON_BYTES && data.prompt?.note) {
    const { note: _dropped, ...restPrompt } = data.prompt;
    void _dropped;
    data.prompt = restPrompt;
  }

  return data;
}

export function toProjectPayload(args: {
  id?: string;
  spec: ShortSpec;
  prompt?: StoryPromptMeta;
  llmProvider?: string;
  llmModel?: string;
  video?: StoryVideoMeta;
  status: ProjectStatus;
}): ProjectWritePayload {
  const scene = buildStoryScene({
    spec: args.spec,
    prompt: args.prompt,
    llmProvider: args.llmProvider,
    llmModel: args.llmModel,
    video: args.video,
  });

  if (utf8ByteLength(JSON.stringify(scene)) >= MAX_SCENE_JSON_BYTES) {
    throw new Error('Story project data exceeds the 100 KB limit.');
  }

  return {
    ...(args.id ? { id: args.id } : {}),
    title: args.spec.title,
    mode: 'idea',
    aspect: '9:16',
    duration: `${args.spec.seconds}s`,
    model: args.llmModel && args.llmModel.trim() ? args.llmModel.trim() : null,
    scene: scene as unknown as Record<string, unknown>,
    status: args.status,
  };
}

export function slugifyTitle(title: string): string {
  const ascii = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return ascii || 'story';
}

export function storyVideoFilename(title: string): string {
  return `jexra-${slugifyTitle(title)}.mp4`;
}
