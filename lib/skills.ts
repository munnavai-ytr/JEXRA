import type { SkillOutlineItem, SkillRecord } from './types';

export const SKILL_NAME_MAX = 100;

export function generateSkillId(): string {
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function validateSkillName(rawName: string): {
  valid: boolean;
  name: string;
  error?: string;
} {
  const name = typeof rawName === 'string' ? rawName.trim() : '';
  if (!name) {
    return { valid: false, name: '', error: 'Skill name is required.' };
  }
  if (name.length > SKILL_NAME_MAX) {
    return {
      valid: false,
      name: name.slice(0, SKILL_NAME_MAX),
      error: `Skill name must be ${SKILL_NAME_MAX} characters or fewer.`,
    };
  }
  return { valid: true, name };
}

export function formatSkillBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

export function formatSkillDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: d.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined,
  });
}

export function normalizeSkillRecord(raw: Partial<SkillRecord> & { id: string }): SkillRecord {
  const now = new Date().toISOString();
  const outline: SkillOutlineItem[] = Array.isArray(raw.outline) ? raw.outline : [];
  return {
    id: raw.id,
    name: (raw.name || 'Untitled Skill').trim().slice(0, SKILL_NAME_MAX) || 'Untitled Skill',
    fileNames: Array.isArray(raw.fileNames) && raw.fileNames.length > 0 ? raw.fileNames : ['skill.txt'],
    totalBytes: typeof raw.totalBytes === 'number' && Number.isFinite(raw.totalBytes) ? raw.totalBytes : 0,
    totalChars: typeof raw.totalChars === 'number' && Number.isFinite(raw.totalChars) ? raw.totalChars : 0,
    sectionCount:
      typeof raw.sectionCount === 'number' && Number.isFinite(raw.sectionCount)
        ? raw.sectionCount
        : outline.length,
    outline,
    keywordIndex:
      raw.keywordIndex && typeof raw.keywordIndex === 'object' ? raw.keywordIndex : {},
    contentHash: typeof raw.contentHash === 'string' ? raw.contentHash : '',
    createdAt: typeof raw.createdAt === 'string' && raw.createdAt ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : now,
    ...(raw.deleted ? { deleted: true } : {}),
  };
}

export function isAcceptedSkillFileNameOrMime(file: { name: string; type?: string }): boolean {
  const mime = (file.type || '').toLowerCase();
  if (mime.startsWith('image/') || mime.startsWith('audio/') || mime.startsWith('video/')) {
    return false;
  }
  if (
    mime === 'application/pdf' ||
    mime === 'application/zip' ||
    mime === 'application/x-zip-compressed'
  ) {
    return false;
  }
  return true;
}
