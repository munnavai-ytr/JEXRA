import type { VideoSpec } from '@/lib/engine';
import type { VideoPlan } from '@/lib/engine/plan';
import type { StoredBuildMeta } from '@/lib/newProject/projectVideo';
import type { VoiceChoiceMode } from '@/lib/newProject/voiceChoice';
import type { ChangeLogEntry } from './changeLog';

export const MAX_EDIT_HISTORY = 20;
export const MAX_SNAPSHOT_BYTES = 3 * 1024 * 1024;
export const MAX_TOTAL_HISTORY_BYTES = 8 * 1024 * 1024;

export interface EditSnapshotVoiceRef {
  mode: VoiceChoiceMode;
  assetId?: string;
  aiVoiceSpeed: number;
  aiVoiceCacheKey?: {
    projectId: string;
    script: string;
    voiceId: string;
    modelId: string;
    languageCode: string;
    speed: number;
  };
}

export interface EditSnapshotInput {
  label: string;
  plan: VideoPlan;
  spec: VideoSpec;
  buildMeta?: StoredBuildMeta;
  voiceRef?: EditSnapshotVoiceRef;
  changeLog?: ChangeLogEntry[];
}

export interface EditSnapshot extends EditSnapshotInput {
  id: string;
  approxBytes: number;
}

export interface EditRedoEntry {
  snapshot: EditSnapshot;
  baseKey: string;
}

export interface EditHistoryBuffer {
  seq: number;
  entries: EditSnapshot[];
  redo: EditRedoEntry[];
}

export function computeEditHistoryKey(spec: VideoSpec, plan: VideoPlan): string {
  return JSON.stringify({ spec, plan });
}

export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

export function createEditHistoryBuffer(): EditHistoryBuffer {
  return { seq: 0, entries: [], redo: [] };
}

export function clipUndoLabel(raw: string): string {
  const clean = raw.replace(/\s+/g, ' ').trim();
  if (!clean) return 'Recent edit';
  if (clean.length <= 60) return clean;
  return `${clean.slice(0, 59)}…`;
}

function buildSizedSnapshot(
  input: EditSnapshotInput,
  id: string,
  maxBytes: number
):
  | { ok: true; snapshot: EditSnapshot }
  | { ok: false; skippedReason: 'snapshot_too_large' } {
  const serialized = JSON.stringify({
    plan: input.plan,
    spec: input.spec,
    buildMeta: input.buildMeta,
    voiceRef: input.voiceRef,
    changeLog: input.changeLog,
  });
  const approxBytes = utf8ByteLength(serialized);

  if (approxBytes > maxBytes) {
    return {
      ok: false,
      skippedReason: 'snapshot_too_large',
    };
  }

  return {
    ok: true,
    snapshot: {
      id,
      label: clipUndoLabel(input.label),
      plan: input.plan,
      spec: input.spec,
      ...(input.buildMeta ? { buildMeta: input.buildMeta } : {}),
      ...(input.voiceRef ? { voiceRef: input.voiceRef } : {}),
      ...(input.changeLog ? { changeLog: input.changeLog } : {}),
      approxBytes,
    },
  };
}

function trimStacksForUndoPush(
  entries: EditSnapshot[],
  redo: EditRedoEntry[],
  maxTotalBytes: number
): { entries: EditSnapshot[]; redo: EditRedoEntry[] } {
  const nextEntries = [...entries];
  const nextRedo = [...redo];
  let totalBytes = 0;
  for (const e of nextEntries) totalBytes += e.approxBytes;
  for (const r of nextRedo) totalBytes += r.snapshot.approxBytes;

  while (totalBytes > maxTotalBytes) {
    if (nextEntries.length > 1) {
      const removed = nextEntries.pop();
      if (removed) totalBytes -= removed.approxBytes;
    } else if (nextRedo.length > 0) {
      const removed = nextRedo.pop();
      if (removed) totalBytes -= removed.snapshot.approxBytes;
    } else if (nextEntries.length > 0) {
      const removed = nextEntries.pop();
      if (removed) totalBytes -= removed.approxBytes;
    } else {
      break;
    }
  }
  return { entries: nextEntries, redo: nextRedo };
}

function trimStacksForRedoPush(
  entries: EditSnapshot[],
  redo: EditRedoEntry[],
  maxTotalBytes: number
): { entries: EditSnapshot[]; redo: EditRedoEntry[] } {
  const nextEntries = [...entries];
  const nextRedo = [...redo];
  let totalBytes = 0;
  for (const e of nextEntries) totalBytes += e.approxBytes;
  for (const r of nextRedo) totalBytes += r.snapshot.approxBytes;

  while (totalBytes > maxTotalBytes) {
    if (nextRedo.length > 1) {
      const removed = nextRedo.pop();
      if (removed) totalBytes -= removed.snapshot.approxBytes;
    } else if (nextEntries.length > 0) {
      const removed = nextEntries.pop();
      if (removed) totalBytes -= removed.approxBytes;
    } else if (nextRedo.length > 0) {
      const removed = nextRedo.pop();
      if (removed) totalBytes -= removed.snapshot.approxBytes;
    } else {
      break;
    }
  }
  return { entries: nextEntries, redo: nextRedo };
}

export function pushEditSnapshot(
  buffer: EditHistoryBuffer,
  input: EditSnapshotInput,
  opts: { maxBytes?: number; maxEntries?: number; maxTotalBytes?: number } = {}
): {
  buffer: EditHistoryBuffer;
  pushed: boolean;
  snapshot?: EditSnapshot;
  skippedReason?: 'snapshot_too_large';
} {
  const maxBytes = opts.maxBytes ?? MAX_SNAPSHOT_BYTES;
  const maxEntries = opts.maxEntries ?? MAX_EDIT_HISTORY;
  const maxTotalBytes = opts.maxTotalBytes ?? MAX_TOTAL_HISTORY_BYTES;

  const nextSeq = buffer.seq + 1;
  const built = buildSizedSnapshot(input, `undo_${nextSeq}`, maxBytes);
  if (!built.ok) {
    return {
      buffer,
      pushed: false,
      skippedReason: built.skippedReason,
    };
  }

  const cappedEntries = [built.snapshot, ...buffer.entries].slice(0, maxEntries);
  const trimmed = trimStacksForUndoPush(cappedEntries, buffer.redo, maxTotalBytes);
  return {
    buffer: { seq: nextSeq, entries: trimmed.entries, redo: trimmed.redo },
    pushed: true,
    snapshot: built.snapshot,
  };
}

export function popLastEditSnapshot(buffer: EditHistoryBuffer): {
  buffer: EditHistoryBuffer;
  snapshot: EditSnapshot | null;
} {
  if (buffer.entries.length === 0) {
    return { buffer, snapshot: null };
  }
  const [snapshot, ...rest] = buffer.entries;
  return {
    buffer: { seq: buffer.seq, entries: rest, redo: buffer.redo },
    snapshot,
  };
}

export function pushEditRedoSnapshot(
  buffer: EditHistoryBuffer,
  input: EditSnapshotInput,
  baseKey: string,
  opts: { maxBytes?: number; maxEntries?: number; maxTotalBytes?: number } = {}
): {
  buffer: EditHistoryBuffer;
  pushed: boolean;
  entry?: EditRedoEntry;
  skippedReason?: 'snapshot_too_large';
} {
  const maxBytes = opts.maxBytes ?? MAX_SNAPSHOT_BYTES;
  const maxEntries = opts.maxEntries ?? MAX_EDIT_HISTORY;
  const maxTotalBytes = opts.maxTotalBytes ?? MAX_TOTAL_HISTORY_BYTES;

  const nextSeq = buffer.seq + 1;
  const built = buildSizedSnapshot(input, `redo_${nextSeq}`, maxBytes);
  if (!built.ok) {
    return {
      buffer,
      pushed: false,
      skippedReason: built.skippedReason,
    };
  }

  const entry: EditRedoEntry = { snapshot: built.snapshot, baseKey };
  const cappedRedo = [entry, ...buffer.redo].slice(0, maxEntries);
  const trimmed = trimStacksForRedoPush(buffer.entries, cappedRedo, maxTotalBytes);
  return {
    buffer: { seq: nextSeq, entries: trimmed.entries, redo: trimmed.redo },
    pushed: true,
    entry,
  };
}

export function popLastEditRedoSnapshot(buffer: EditHistoryBuffer): {
  buffer: EditHistoryBuffer;
  entry: EditRedoEntry | null;
} {
  if (buffer.redo.length === 0) {
    return { buffer, entry: null };
  }
  const [entry, ...rest] = buffer.redo;
  return {
    buffer: { seq: buffer.seq, entries: buffer.entries, redo: rest },
    entry,
  };
}

export function clearEditRedoStack(buffer: EditHistoryBuffer): EditHistoryBuffer {
  if (buffer.redo.length === 0) {
    return buffer;
  }
  return { seq: buffer.seq, entries: buffer.entries, redo: [] };
}

export function getPreservedAssetIdsFromHistory(
  buffer: EditHistoryBuffer
): Set<string> {
  const ids = new Set<string>();
  const collect = (entry: EditSnapshot) => {
    const a1 = entry.spec.audio.voice?.assetId;
    if (a1) ids.add(a1);
    const a2 = entry.voiceRef?.assetId;
    if (a2) ids.add(a2);
  };
  for (const entry of buffer.entries) {
    collect(entry);
  }
  for (const redoItem of buffer.redo) {
    collect(redoItem.snapshot);
  }
  return ids;
}
