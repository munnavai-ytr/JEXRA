'use client';

import {
  checkStorageRoomForBytes,
  deleteSkillSectionsByPredicate,
  saveLocalSkillMeta,
  saveSkillSectionsBatch,
} from './cryptoVault';
import { isBinaryBytes, StreamingSkillAccumulator } from './skillChunker';
import { generateSkillId, normalizeSkillRecord, validateSkillName } from './skills';
import type { SkillOutlineItem, SkillRecord, SkillSectionRecord } from './types';
import type {
  SkillWorkerDoneMessage,
  SkillWorkerOutboundMessage,
} from '@/workers/skillParser.worker';

export interface SkillUploadProgress {
  percent: number;
  processedBytes: number;
  totalBytes: number;
  currentFileName: string;
  sectionCount: number;
}

export interface StagedSkillResult {
  skillId: string;
  revision: string;
  fileNames: string[];
  totalBytes: number;
  totalChars: number;
  sectionCount: number;
  outline: SkillOutlineItem[];
  keywordIndex: Record<string, string[]>;
  contentHash: string;
}

const FALLBACK_SLICE_BYTES = 64 * 1024;
const SECTION_BATCH_SIZE = 25;

async function parseAndStreamWithoutWorker(params: {
  skillId: string;
  revision: string;
  files: File[];
  signal?: AbortSignal;
  onProgress?: (p: SkillUploadProgress) => void;
}): Promise<SkillWorkerDoneMessage['summary']> {
  const { skillId, revision, files, signal, onProgress } = params;
  const totalBytes = files.reduce((sum, f) => sum + (f.size || 0), 0);
  let processedBytes = 0;
  let pendingBatch: SkillSectionRecord[] = [];
  const fileNames: string[] = [];

  const flushBatch = async () => {
    if (pendingBatch.length === 0) return;
    const batch = pendingBatch;
    pendingBatch = [];
    await saveSkillSectionsBatch(batch);
  };

  const acc = new StreamingSkillAccumulator({
    skillId,
    onSection: (sec) => {
      pendingBatch.push({
        key: `${skillId}:${revision}:${sec.index}`,
        skillId,
        ...sec,
      });
    },
  });

  for (const file of files) {
    if (signal?.aborted) {
      throw new DOMException('Cancelled', 'AbortError');
    }
    const fileName = file.name || 'skill.txt';
    fileNames.push(fileName);
    acc.startFile(fileName);
    const decoder = new TextDecoder('utf-8', { fatal: true });

    let offset = 0;
    let isFirst = true;
    while (offset < file.size) {
      if (signal?.aborted) {
        throw new DOMException('Cancelled', 'AbortError');
      }
      const nextEnd = Math.min(file.size, offset + FALLBACK_SLICE_BYTES);
      const buf = await file.slice(offset, nextEnd).arrayBuffer();
      const bytes = new Uint8Array(buf);
      const binaryErr = isBinaryBytes(bytes, isFirst);
      if (binaryErr) {
        throw new Error(`"${fileName}": ${binaryErr}`);
      }
      isFirst = false;

      let text: string;
      try {
        text = decoder.decode(bytes, { stream: true });
      } catch {
        throw new Error(
          `"${fileName}" is not valid UTF-8 text (or appears to be a binary file).`
        );
      }

      if (text) {
        acc.pushText(text);
        if (pendingBatch.length >= SECTION_BATCH_SIZE) {
          await flushBatch();
        }
      }

      processedBytes += bytes.byteLength;
      onProgress?.({
        percent: totalBytes > 0 ? Math.min(99, Math.round((processedBytes / totalBytes) * 100)) : 50,
        processedBytes,
        totalBytes: Math.max(1, totalBytes),
        currentFileName: fileName,
        sectionCount: acc.outline.length,
      });
      offset = nextEnd;
    }

    try {
      const tail = decoder.decode(new Uint8Array(0), { stream: false });
      if (tail) acc.pushText(tail);
    } catch {
      throw new Error(`"${fileName}" ends with invalid UTF-8 bytes.`);
    }

    acc.finishFile();
    await flushBatch();
  }

  const summary = acc.getSummary();
  if (summary.sectionCount === 0 || summary.totalChars === 0) {
    throw new Error('The selected file(s) contain no readable text.');
  }

  onProgress?.({
    percent: 100,
    processedBytes: Math.max(1, totalBytes),
    totalBytes: Math.max(1, totalBytes),
    currentFileName: fileNames[fileNames.length - 1] || '',
    sectionCount: summary.sectionCount,
  });

  return {
    skillId,
    fileNames,
    totalBytes,
    totalChars: summary.totalChars,
    sectionCount: summary.sectionCount,
    outline: summary.outline,
    keywordIndex: summary.keywordIndex,
    contentHash: summary.contentHash,
  };
}

/**
 * Validates quota, parses files inside a Web Worker using streamed chunks,
 * writes sections to IndexedDB in batches, and returns staged summary.
 * If cancelled or an error occurs, cleans up only this revision's sections.
 */
export async function stageSkillFilesInIndexedDb(params: {
  skillId?: string;
  files: File[];
  signal?: AbortSignal;
  onProgress?: (progress: SkillUploadProgress) => void;
}): Promise<StagedSkillResult> {
  const { files, signal, onProgress } = params;
  if (!files || files.length === 0) {
    throw new Error('Please choose at least one text or Markdown file.');
  }

  if (signal?.aborted) {
    throw new DOMException('Cancelled', 'AbortError');
  }

  const totalBytes = files.reduce((sum, f) => sum + (f.size || 0), 0);
  const quotaCheck = await checkStorageRoomForBytes(totalBytes);
  if (!quotaCheck.ok) {
    throw new Error(quotaCheck.message || 'Not enough storage space on this device.');
  }

  const skillId = params.skillId || generateSkillId();
  const revision = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const activeKeyPrefix = `${skillId}:${revision}:`;

  const cleanupRevision = async () => {
    try {
      await deleteSkillSectionsByPredicate(skillId, (key) => key.startsWith(activeKeyPrefix));
    } catch {
      // Ignore cleanup error
    }
  };

  if (typeof Worker === 'undefined') {
    try {
      const summary = await parseAndStreamWithoutWorker({
        skillId,
        revision,
        files,
        signal,
        onProgress,
      });
      return { ...summary, revision };
    } catch (err) {
      await cleanupRevision();
      throw err;
    }
  }

  return new Promise<StagedSkillResult>((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('../workers/skillParser.worker.ts', import.meta.url), {
        type: 'module',
      });
    } catch {
      // Worker creation blocked: fall back to chunked main-thread reader
      void parseAndStreamWithoutWorker({ skillId, revision, files, signal, onProgress })
        .then((summary) => resolve({ ...summary, revision }))
        .catch(async (err) => {
          await cleanupRevision();
          reject(err);
        });
      return;
    }

    let settled = false;
    let writeQueue = Promise.resolve();
    let writeError: Error | null = null;

    const finishError = async (err: unknown) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      worker.terminate();
      await writeQueue.catch(() => undefined);
      await cleanupRevision();
      reject(err);
    };

    const onAbort = () => {
      try {
        worker.postMessage({ type: 'cancel' });
      } catch {
        // Ignore
      }
      void finishError(new DOMException('Cancelled', 'AbortError'));
    };

    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });

    worker.onmessage = (event: MessageEvent<SkillWorkerOutboundMessage>) => {
      if (settled) return;
      const msg = event.data;

      if (msg.type === 'progress') {
        const pct =
          msg.totalBytes > 0
            ? Math.min(99, Math.round((msg.processedBytes / msg.totalBytes) * 100))
            : 50;
        onProgress?.({
          percent: pct,
          processedBytes: msg.processedBytes,
          totalBytes: msg.totalBytes,
          currentFileName: msg.currentFileName,
          sectionCount: msg.sectionCount,
        });
        return;
      }

      if (msg.type === 'batch') {
        const batch = msg.sections;
        writeQueue = writeQueue
          .then(() => saveSkillSectionsBatch(batch))
          .catch((err) => {
            writeError = err instanceof Error ? err : new Error('Failed to write Skill sections.');
            try {
              worker.postMessage({ type: 'cancel' });
            } catch {
              // Ignore
            }
          });
        return;
      }

      if (msg.type === 'cancelled') {
        void finishError(new DOMException('Cancelled', 'AbortError'));
        return;
      }

      if (msg.type === 'error') {
        void finishError(new Error(msg.message || 'Failed to read Skill file(s).'));
        return;
      }

      if (msg.type === 'done') {
        writeQueue
          .then(() => {
            if (settled) return;
            if (writeError) {
              void finishError(writeError);
              return;
            }
            settled = true;
            signal?.removeEventListener('abort', onAbort);
            worker.terminate();
            onProgress?.({
              percent: 100,
              processedBytes: Math.max(1, msg.summary.totalBytes),
              totalBytes: Math.max(1, msg.summary.totalBytes),
              currentFileName: msg.summary.fileNames[msg.summary.fileNames.length - 1] || '',
              sectionCount: msg.summary.sectionCount,
            });
            resolve({
              ...msg.summary,
              revision,
            });
          })
          .catch((err) => {
            void finishError(err);
          });
      }
    };

    worker.onerror = (err) => {
      void finishError(new Error(err.message || 'Skill file reader worker failed.'));
    };

    worker.onmessageerror = () => {
      void finishError(new Error('Failed to receive parsed Skill data from worker.'));
    };

    try {
      worker.postMessage({
        type: 'parse',
        skillId,
        revision,
        files,
      });
    } catch (err) {
      void finishError(err);
    }
  });
}

export async function finalizeStagedSkill(params: {
  staged: StagedSkillResult;
  name: string;
  existingSkill?: SkillRecord | null;
}): Promise<SkillRecord> {
  const { staged, existingSkill } = params;
  const check = validateSkillName(params.name);
  if (!check.valid) {
    throw new Error(check.error || 'Skill name is required.');
  }

  const nowIso = new Date().toISOString();
  const record = normalizeSkillRecord({
    id: staged.skillId,
    name: check.name,
    fileNames: staged.fileNames,
    totalBytes: staged.totalBytes,
    totalChars: staged.totalChars,
    sectionCount: staged.sectionCount,
    outline: staged.outline,
    keywordIndex: staged.keywordIndex,
    contentHash: staged.contentHash,
    createdAt: existingSkill?.createdAt || nowIso,
    updatedAt: nowIso,
  });

  await saveLocalSkillMeta(record);

  // Clean up previous revision sections after metadata commit (used by Replace File)
  const activeKeyPrefix = `${staged.skillId}:${staged.revision}:`;
  await deleteSkillSectionsByPredicate(
    staged.skillId,
    (key) => !key.startsWith(activeKeyPrefix)
  );

  return record;
}

export async function discardStagedSkill(
  staged: Pick<StagedSkillResult, 'skillId' | 'revision'>
): Promise<void> {
  const activeKeyPrefix = `${staged.skillId}:${staged.revision}:`;
  await deleteSkillSectionsByPredicate(staged.skillId, (key) =>
    key.startsWith(activeKeyPrefix)
  );
}
