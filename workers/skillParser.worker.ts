/// <reference lib="webworker" />

import {
  isBinaryBytes,
  StreamingSkillAccumulator,
} from '../lib/skillChunker';
import type { SkillOutlineItem, SkillSectionRecord } from '../lib/types';

export interface SkillWorkerParseRequest {
  type: 'parse';
  skillId: string;
  revision: string;
  files: File[];
}

export interface SkillWorkerCancelRequest {
  type: 'cancel';
}

export type SkillWorkerInboundMessage = SkillWorkerParseRequest | SkillWorkerCancelRequest;

export interface SkillWorkerProgressMessage {
  type: 'progress';
  processedBytes: number;
  totalBytes: number;
  currentFileName: string;
  sectionCount: number;
}

export interface SkillWorkerBatchMessage {
  type: 'batch';
  sections: SkillSectionRecord[];
}

export interface SkillWorkerDoneMessage {
  type: 'done';
  summary: {
    skillId: string;
    fileNames: string[];
    totalBytes: number;
    totalChars: number;
    sectionCount: number;
    outline: SkillOutlineItem[];
    keywordIndex: Record<string, string[]>;
    contentHash: string;
  };
}

export interface SkillWorkerErrorMessage {
  type: 'error';
  message: string;
}

export interface SkillWorkerCancelledMessage {
  type: 'cancelled';
}

export type SkillWorkerOutboundMessage =
  | SkillWorkerProgressMessage
  | SkillWorkerBatchMessage
  | SkillWorkerDoneMessage
  | SkillWorkerErrorMessage
  | SkillWorkerCancelledMessage;

const SECTION_BATCH_SIZE = 25;
const SLICE_FALLBACK_BYTES = 64 * 1024;

let activeCancelled = false;
let activeReader: ReadableStreamDefaultReader<Uint8Array> | null = null;

async function readFileChunks(
  file: File,
  onChunk: (chunk: Uint8Array, isFirstChunk: boolean) => void
): Promise<void> {
  let isFirst = true;

  if (typeof file.stream === 'function') {
    const reader = file.stream().getReader();
    activeReader = reader;
    try {
      while (!activeCancelled) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          onChunk(value, isFirst);
          isFirst = false;
        }
      }
    } finally {
      activeReader = null;
      try {
        reader.releaseLock();
      } catch {
        // Ignore
      }
    }
    return;
  }

  let offset = 0;
  while (offset < file.size && !activeCancelled) {
    const nextEnd = Math.min(file.size, offset + SLICE_FALLBACK_BYTES);
    const buf = await file.slice(offset, nextEnd).arrayBuffer();
    const bytes = new Uint8Array(buf);
    if (bytes.byteLength > 0) {
      onChunk(bytes, isFirst);
      isFirst = false;
    }
    offset = nextEnd;
  }
}

async function handleParseRequest(msg: SkillWorkerParseRequest): Promise<void> {
  activeCancelled = false;
  const { skillId, revision, files } = msg;

  if (!files || files.length === 0) {
    self.postMessage({
      type: 'error',
      message: 'Please choose at least one text or Markdown file.',
    } satisfies SkillWorkerErrorMessage);
    return;
  }

  const totalBytes = files.reduce((acc, f) => acc + (f.size || 0), 0);
  let processedBytes = 0;
  let lastProgressAt = 0;
  let pendingBatch: SkillSectionRecord[] = [];
  const fileNames: string[] = [];

  const flushBatch = () => {
    if (pendingBatch.length === 0) return;
    const toSend = pendingBatch;
    pendingBatch = [];
    self.postMessage({
      type: 'batch',
      sections: toSend,
    } satisfies SkillWorkerBatchMessage);
  };

  const acc = new StreamingSkillAccumulator({
    skillId,
    onSection: (sec) => {
      pendingBatch.push({
        key: `${skillId}:${revision}:${sec.index}`,
        skillId,
        ...sec,
      });
      if (pendingBatch.length >= SECTION_BATCH_SIZE) {
        flushBatch();
      }
    },
  });

  try {
    for (const file of files) {
      if (activeCancelled) {
        self.postMessage({ type: 'cancelled' } satisfies SkillWorkerCancelledMessage);
        return;
      }

      const fileName = file.name || 'skill.txt';
      fileNames.push(fileName);
      acc.startFile(fileName);

      const decoder = new TextDecoder('utf-8', { fatal: true });

      await readFileChunks(file, (bytes, isFirstChunk) => {
        if (activeCancelled) return;

        const binaryErr = isBinaryBytes(bytes, isFirstChunk);
        if (binaryErr) {
          throw new Error(`"${fileName}": ${binaryErr}`);
        }

        let decoded: string;
        try {
          decoded = decoder.decode(bytes, { stream: true });
        } catch {
          throw new Error(
            `"${fileName}" is not valid UTF-8 text (or appears to be a binary file).`
          );
        }

        if (decoded) {
          acc.pushText(decoded);
        }

        processedBytes += bytes.byteLength;
        const now = Date.now();
        if (now - lastProgressAt >= 60 || processedBytes >= totalBytes) {
          lastProgressAt = now;
          self.postMessage({
            type: 'progress',
            processedBytes,
            totalBytes: Math.max(1, totalBytes),
            currentFileName: fileName,
            sectionCount: acc.outline.length,
          } satisfies SkillWorkerProgressMessage);
        }
      });

      if (activeCancelled) {
        self.postMessage({ type: 'cancelled' } satisfies SkillWorkerCancelledMessage);
        return;
      }

      try {
        const tail = decoder.decode(new Uint8Array(0), { stream: false });
        if (tail) acc.pushText(tail);
      } catch {
        throw new Error(`"${fileName}" ends with invalid UTF-8 bytes.`);
      }

      acc.finishFile();
      flushBatch();
    }

    const summary = acc.getSummary();
    if (summary.sectionCount === 0 || summary.totalChars === 0) {
      self.postMessage({
        type: 'error',
        message: 'The selected file(s) contain no readable text.',
      } satisfies SkillWorkerErrorMessage);
      return;
    }

    self.postMessage({
      type: 'progress',
      processedBytes: Math.max(1, totalBytes),
      totalBytes: Math.max(1, totalBytes),
      currentFileName: fileNames[fileNames.length - 1] || '',
      sectionCount: summary.sectionCount,
    } satisfies SkillWorkerProgressMessage);

    self.postMessage({
      type: 'done',
      summary: {
        skillId,
        fileNames,
        totalBytes,
        totalChars: summary.totalChars,
        sectionCount: summary.sectionCount,
        outline: summary.outline,
        keywordIndex: summary.keywordIndex,
        contentHash: summary.contentHash,
      },
    } satisfies SkillWorkerDoneMessage);
  } catch (err) {
    if (activeCancelled) {
      self.postMessage({ type: 'cancelled' } satisfies SkillWorkerCancelledMessage);
      return;
    }
    self.postMessage({
      type: 'error',
      message: err instanceof Error ? err.message : 'Failed to read Skill file(s).',
    } satisfies SkillWorkerErrorMessage);
  }
}

self.onmessage = (event: MessageEvent<SkillWorkerInboundMessage>) => {
  const msg = event.data;
  if (!msg) return;

  if (msg.type === 'cancel') {
    activeCancelled = true;
    if (activeReader) {
      try {
        void activeReader.cancel();
      } catch {
        // Ignore
      }
    }
    return;
  }

  if (msg.type === 'parse') {
    void handleParseRequest(msg);
  }
};
