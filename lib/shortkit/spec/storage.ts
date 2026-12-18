import { listDemos, registerDemo, unregisterDemo } from '../engine/demos';
import type { DemoStory } from '../engine/demos/types';
import { compileSpec } from './compile';
import { SpecError } from './issues';
import { parseSpec, type ShortSpec } from './schema';

export const SPEC_STORAGE_KEY = 'jexra.script.spec.v1';
export const MAX_SPEC_STORAGE_BYTES = 100 * 1024;

export function saveSpec(spec: ShortSpec): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const json = JSON.stringify(spec);
    if (json.length > MAX_SPEC_STORAGE_BYTES) {
      return false;
    }
    window.localStorage.setItem(SPEC_STORAGE_KEY, json);
    return true;
  } catch {
    return false;
  }
}

export function loadSpec():
  | { ok: true; spec: ShortSpec }
  | { ok: false; error: string }
  | null {
  if (typeof window === 'undefined') return null;
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(SPEC_STORAGE_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;

  try {
    const parsedJson = JSON.parse(raw) as unknown;
    const parsed = parseSpec(parsedJson);
    if (!parsed.ok) {
      const msg = parsed.issues[0]?.message ?? 'Stored ShortSpec failed schema validation.';
      return { ok: false, error: msg };
    }
    return { ok: true, spec: parsed.spec };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Stored ShortSpec is not valid JSON.',
    };
  }
}

export function clearSpec(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(SPEC_STORAGE_KEY);
  } catch {
    // ignore storage failures
  }
  for (const d of listDemos()) {
    if (d.generated) {
      unregisterDemo(d.id);
    }
  }
}

export function loadGeneratedDemo(): { story: DemoStory | null; error: string | null } {
  const loaded = loadSpec();
  if (!loaded) {
    return { story: null, error: null };
  }
  if (!loaded.ok) {
    return { story: null, error: `Generated script error: ${loaded.error}` };
  }

  try {
    const { story } = compileSpec(loaded.spec);
    for (const d of listDemos()) {
      if (d.generated && d.id !== story.id) {
        unregisterDemo(d.id);
      }
    }
    registerDemo(story);
    return { story, error: null };
  } catch (err) {
    const msg =
      err instanceof SpecError
        ? err.message
        : err instanceof Error
          ? err.message
          : String(err);
    return { story: null, error: `Generated script compile error: ${msg}` };
  }
}
