import type { SkillOutlineItem, SkillSectionRecord } from './types';

export const SKILL_SECTION_TARGET_MIN = 3000;
export const SKILL_SECTION_TARGET_MAX = 4000;
export const SKILL_MAX_KEYWORDS_PER_SECTION = 24;

const KEYWORD_STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'your', 'you',
  'are', 'was', 'were', 'will', 'can', 'not', 'but', 'have', 'has', 'had',
  'use', 'using', 'used', 'keep', 'make', 'more', 'most', 'very', 'only',
  'when', 'where', 'what', 'which', 'while', 'then', 'than', 'also', 'just',
  'about', 'over', 'such', 'like', 'each', 'every', 'some', 'many', 'all',
  'one', 'two', 'three', 'how', 'why', 'who', 'its', 'they', 'their', 'them',
  'এটা', 'এই', 'এবং', 'কিন্তু', 'জন্য', 'থেকে', 'হবে', 'করে', 'করা', 'হয়', 'যেন',
  'নিয়ে', 'দিয়ে', 'একটি', 'সব', 'আর', 'বা', 'না', 'ও', 'তে',
]);

export function utf8ByteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).byteLength;
  }
  return Buffer.byteLength(text, 'utf8');
}

export function isBinaryBytes(chunk: Uint8Array, isFirstChunk = false): string | null {
  if (chunk.byteLength === 0) return null;

  // Detect common binary signatures and UTF-16/UTF-32 BOMs
  if (isFirstChunk && chunk.byteLength >= 2) {
    if (
      (chunk[0] === 0xff && chunk[1] === 0xfe) ||
      (chunk[0] === 0xfe && chunk[1] === 0xff)
    ) {
      return 'UTF-16 files are not supported. Please save your Skill file as UTF-8 text.';
    }
    if (chunk.byteLength >= 4) {
      // %PDF, PNG, ZIP/DOCX/EPUB (PK\x03\x04), GIF, JPEG
      if (chunk[0] === 0x25 && chunk[1] === 0x50 && chunk[2] === 0x44 && chunk[3] === 0x46) {
        return 'PDF files are not supported. Export or save your Skill as plain text or Markdown.';
      }
      if (chunk[0] === 0x89 && chunk[1] === 0x50 && chunk[2] === 0x4e && chunk[3] === 0x47) {
        return 'Image files are not supported as Skills. Choose a UTF-8 text or Markdown file.';
      }
      if (chunk[0] === 0x50 && chunk[1] === 0x4b && chunk[2] === 0x03 && chunk[3] === 0x04) {
        return 'Archive or Office documents are not supported. Choose a plain UTF-8 text or Markdown file.';
      }
      if (chunk[0] === 0xff && chunk[1] === 0xd8 && chunk[2] === 0xff) {
        return 'Image files are not supported as Skills. Choose a UTF-8 text or Markdown file.';
      }
    }
  }

  let controlCount = 0;
  for (let i = 0; i < chunk.byteLength; i++) {
    const b = chunk[i];
    if (b === 0x00) {
      return 'This file appears to be binary (contains null bytes). Choose a UTF-8 text or Markdown file.';
    }
    // Suspicious C0 control chars excluding \t (9), \n (10), \r (13), ESC (27)
    if ((b < 0x09 || (b > 0x0d && b < 0x20 && b !== 0x1b)) || b === 0x7f) {
      controlCount += 1;
    }
  }

  if (controlCount >= 8 && controlCount / chunk.byteLength > 0.02) {
    return 'This file appears to contain binary control data. Choose a UTF-8 text or Markdown file.';
  }

  return null;
}

/**
 * Adjusts a slice end index backwards so it never lands between a UTF-16
 * surrogate pair or splits a trailing combining mark / Indic vowel sign / ZWJ cluster.
 */
export function safeSliceEnd(text: string, targetEnd: number): number {
  if (targetEnd >= text.length) return text.length;
  if (targetEnd <= 0) return 0;

  let idx = targetEnd;

  // Never split between high surrogate (0xD800..0xDBFF) and low surrogate (0xDC00..0xDFFF)
  const prevCode = text.charCodeAt(idx - 1);
  const nextCode = text.charCodeAt(idx);
  if (prevCode >= 0xd800 && prevCode <= 0xdbff && nextCode >= 0xdc00 && nextCode <= 0xdfff) {
    idx -= 1;
  }

  // Never leave a trailing combining mark, Indic dependent vowel/virama, variation selector, or ZWJ dangling
  let guard = 0;
  while (idx > 1 && idx < text.length && guard < 16) {
    const ch = text[idx];
    const code = ch.charCodeAt(0);
    const isCombiningOrJoiner =
      code === 0x200d ||
      code === 0x200c ||
      (code >= 0xfe00 && code <= 0xfe0f) ||
      /\p{M}/u.test(ch);
    if (!isCombiningOrJoiner) {
      // Also avoid cutting right after ZWJ/virama (0x09CD Bengali hasant, 0x094D Devanagari virama)
      const prev = text.charCodeAt(idx - 1);
      if (prev === 0x200d || prev === 0x09cd || prev === 0x094d) {
        idx -= 1;
        guard += 1;
        continue;
      }
      break;
    }
    idx -= 1;
    // Re-check surrogate pair if we stepped back onto a low surrogate
    if (idx > 0) {
      const p = text.charCodeAt(idx - 1);
      const n = text.charCodeAt(idx);
      if (p >= 0xd800 && p <= 0xdbff && n >= 0xdc00 && n <= 0xdfff) {
        idx -= 1;
      }
    }
    guard += 1;
  }

  return Math.max(1, idx);
}

/**
 * Finds a clean split point in [minChars, maxChars] preferring paragraph breaks,
 * then line breaks, then sentence/word breaks, always respecting safeSliceEnd.
 */
export function findBestSplitBoundary(
  text: string,
  targetMin = SKILL_SECTION_TARGET_MIN,
  targetMax = SKILL_SECTION_TARGET_MAX
): number {
  if (text.length <= targetMax) return text.length;

  const searchFloor = Math.min(text.length, Math.max(400, Math.floor(targetMin * 0.6)));
  const searchCeil = Math.min(text.length, targetMax);
  const windowSlice = text.slice(0, searchCeil);

  // 1. Prefer paragraph boundary (\n\n) inside [searchFloor, searchCeil]
  const paraBreak = windowSlice.lastIndexOf('\n\n');
  if (paraBreak >= searchFloor) {
    return safeSliceEnd(text, paraBreak + 2);
  }

  // 2. Prefer single newline
  const lineBreak = windowSlice.lastIndexOf('\n');
  if (lineBreak >= searchFloor) {
    return safeSliceEnd(text, lineBreak + 1);
  }

  // 3. Prefer sentence boundary
  for (let i = searchCeil - 1; i >= searchFloor; i--) {
    const ch = text[i];
    if ((ch === '.' || ch === '!' || ch === '?' || ch === '।' || ch === '؟') && /\s/.test(text[i + 1] || '')) {
      return safeSliceEnd(text, i + 1);
    }
  }

  // 4. Prefer whitespace boundary
  for (let i = searchCeil - 1; i >= Math.max(200, Math.floor(targetMin * 0.4)); i--) {
    if (/\s/.test(text[i])) {
      return safeSliceEnd(text, i + 1);
    }
  }

  // 5. Continuous unspaced line: cut safely without breaking UTF-16 surrogates / grapheme marks
  return safeSliceEnd(text, searchCeil);
}

export function extractSectionKeywords(title: string, text: string): string[] {
  const counts = new Map<string, number>();
  const feed = (src: string, weight: number) => {
    const tokens = src.toLowerCase().match(/[\p{L}\p{N}\p{M}_-]+/gu) ?? [];
    for (const rawTok of tokens) {
      const tok = rawTok.replace(/^[_-]+|[_-]+$/g, '');
      if (tok.length < 2 || KEYWORD_STOP_WORDS.has(tok)) continue;
      counts.set(tok, (counts.get(tok) ?? 0) + weight);
    }
  };

  feed(title, 3);
  feed(text.slice(0, 6000), 1);

  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, SKILL_MAX_KEYWORDS_PER_SECTION)
    .map(([tok]) => tok);
}

export function extractFirstContentLine(title: string, bodyText: string): string {
  const lines = bodyText.split(/\r?\n/);
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    // Skip redundant heading repetition if it matches title
    const strippedHeading = trimmed.replace(/^#{1,6}\s+/, '').trim();
    if (strippedHeading === title && lines.length > 1) continue;
    return trimmed.slice(0, 140);
  }
  return title.slice(0, 140);
}

export interface StreamingParsedSection {
  sectionId: string;
  index: number;
  title: string;
  firstLine: string;
  text: string;
  charCount: number;
  byteCount: number;
  fileName: string;
  keywords: string[];
}

export class StreamingFnv1a64 {
  private h1 = 0x811c9dc5;
  private h2 = 0xcbf29ce4;

  updateText(text: string): void {
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      this.h1 ^= c & 0xff;
      this.h1 = Math.imul(this.h1, 0x01000193) >>> 0;
      this.h2 ^= (c >>> 8) ^ (i & 0xff);
      this.h2 = Math.imul(this.h2, 0x01000193) >>> 0;
    }
  }

  digestHex(): string {
    return (
      (this.h1 >>> 0).toString(16).padStart(8, '0') +
      (this.h2 >>> 0).toString(16).padStart(8, '0')
    );
  }
}

function parseMarkdownHeading(line: string): string | null {
  const m = line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
  if (!m) return null;
  const heading = m[2].trim();
  return heading.length > 0 ? heading.slice(0, 140) : null;
}

export class StreamingSkillAccumulator {
  private readonly skillId: string;
  private readonly onSection: (sec: StreamingParsedSection) => void;
  private readonly targetMin: number;
  private readonly targetMax: number;

  private currentFileName = 'skill.txt';
  private lineCarry = '';
  private currentTitle = '';
  private currentBody = '';
  private currentHasHeading = false;
  private inFence = false;
  private fenceChar = '';
  private nextIndex = 0;
  private partCounterForTitle = 0;
  private totalChars = 0;
  private fileStartBomChecked = false;
  private readonly hasher = new StreamingFnv1a64();
  readonly outline: SkillOutlineItem[] = [];
  readonly keywordIndex: Record<string, string[]> = {};

  constructor(options: {
    skillId: string;
    onSection: (sec: StreamingParsedSection) => void;
    targetMin?: number;
    targetMax?: number;
  }) {
    this.skillId = options.skillId;
    this.onSection = options.onSection;
    this.targetMin = options.targetMin ?? SKILL_SECTION_TARGET_MIN;
    this.targetMax = options.targetMax ?? SKILL_SECTION_TARGET_MAX;
  }

  startFile(fileName: string): void {
    this.flushCurrentSection();
    this.currentFileName = fileName || 'skill.txt';
    this.lineCarry = '';
    this.currentTitle = '';
    this.currentBody = '';
    this.currentHasHeading = false;
    this.inFence = false;
    this.fenceChar = '';
    this.partCounterForTitle = 0;
    this.fileStartBomChecked = false;
  }

  pushText(chunk: string): void {
    if (!chunk) return;
    let clean = chunk;
    if (!this.fileStartBomChecked) {
      this.fileStartBomChecked = true;
      if (clean.charCodeAt(0) === 0xfeff) {
        clean = clean.slice(1);
      }
    }
    if (!clean) return;

    this.hasher.updateText(clean);

    // Combine with any partial trailing line (protecting surrogate boundary cleanly)
    const combined = this.lineCarry + clean;
    let start = 0;

    for (let i = 0; i < combined.length; i++) {
      if (combined.charCodeAt(i) === 10 /* \n */) {
        const rawLine = combined.slice(start, i);
        const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
        this.processLine(line);
        start = i + 1;
      }
    }

    this.lineCarry = combined.slice(start);

    // Protect RAM if a file contains a giant line without newlines
    if (this.lineCarry.length >= this.targetMax * 2) {
      const cut = safeSliceEnd(this.lineCarry, this.targetMax);
      const piece = this.lineCarry.slice(0, cut);
      this.lineCarry = this.lineCarry.slice(cut);
      this.appendBodyText(piece);
      this.drainOversizedBody(false);
    }
  }

  finishFile(): void {
    if (this.lineCarry.length > 0) {
      const line = this.lineCarry.endsWith('\r')
        ? this.lineCarry.slice(0, -1)
        : this.lineCarry;
      this.lineCarry = '';
      this.processLine(line);
    }
    this.flushCurrentSection();
  }

  getSummary(): {
    totalChars: number;
    sectionCount: number;
    contentHash: string;
    outline: SkillOutlineItem[];
    keywordIndex: Record<string, string[]>;
  } {
    return {
      totalChars: this.totalChars,
      sectionCount: this.nextIndex,
      contentHash: this.hasher.digestHex(),
      outline: this.outline,
      keywordIndex: this.keywordIndex,
    };
  }

  private processLine(line: string): void {
    const trimmed = line.trim();
    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/);
    if (fenceMatch) {
      const markerChar = fenceMatch[1][0];
      if (!this.inFence) {
        this.inFence = true;
        this.fenceChar = markerChar;
      } else if (markerChar === this.fenceChar) {
        this.inFence = false;
        this.fenceChar = '';
      }
    }

    if (!this.inFence) {
      const heading = parseMarkdownHeading(line);
      if (heading) {
        // Flush any accumulated content before starting this heading section
        if (this.currentBody.trim().length > 0) {
          this.flushCurrentSection();
        }
        this.currentTitle = heading;
        this.currentHasHeading = true;
        this.partCounterForTitle = 0;
        this.appendBodyText(line + '\n');
        return;
      }
    }

    this.appendBodyText(line + '\n');

    // If no heading or current section exceeds targetMax, flush incrementally on paragraph/safe boundaries
    if (this.currentBody.length >= this.targetMax) {
      this.drainOversizedBody(false);
    }
  }

  private appendBodyText(text: string): void {
    this.currentBody += text;
  }

  private drainOversizedBody(flushAll: boolean): void {
    while (
      this.currentBody.length > 0 &&
      (flushAll ? this.currentBody.length > this.targetMax : this.currentBody.length >= this.targetMax)
    ) {
      const cut = findBestSplitBoundary(this.currentBody, this.targetMin, this.targetMax);
      const slice = this.currentBody.slice(0, cut);
      this.currentBody = this.currentBody.slice(cut);
      this.emitPiece(slice, true);
    }
  }

  private flushCurrentSection(): void {
    this.drainOversizedBody(true);
    if (this.currentBody.trim().length > 0) {
      this.emitPiece(this.currentBody, false);
    }
    this.currentBody = '';
  }

  private emitPiece(rawPiece: string, hasMoreAfter: boolean): void {
    const trimmed = rawPiece.trim();
    if (!trimmed) return;

    const index = this.nextIndex++;
    const sectionId = `s${index}`;

    let title: string;
    if (this.currentHasHeading && this.currentTitle) {
      this.partCounterForTitle += 1;
      title =
        this.partCounterForTitle > 1 || hasMoreAfter
          ? `${this.currentTitle} (part ${this.partCounterForTitle})`
          : this.currentTitle;
    } else {
      const firstSentenceOrLine = extractFirstContentLine('', trimmed).slice(0, 64);
      title = firstSentenceOrLine
        ? `Section ${index + 1}: ${firstSentenceOrLine}`
        : `Section ${index + 1}`;
    }

    const firstLine = extractFirstContentLine(title, trimmed);
    const charCount = trimmed.length;
    const byteCount = utf8ByteLength(trimmed);
    const keywords = extractSectionKeywords(title, trimmed);

    this.totalChars += charCount;

    const outlineItem: SkillOutlineItem = {
      id: sectionId,
      index,
      title,
      firstLine,
      charCount,
      byteCount,
      fileName: this.currentFileName,
    };
    this.outline.push(outlineItem);
    this.keywordIndex[sectionId] = keywords;

    this.onSection({
      sectionId,
      index,
      title,
      firstLine,
      text: trimmed,
      charCount,
      byteCount,
      fileName: this.currentFileName,
      keywords,
    });
  }
}

export function parseSkillTextSync(
  skillId: string,
  files: Array<{ name: string; text: string }>,
  revision?: string
): {
  sections: SkillSectionRecord[];
  outline: SkillOutlineItem[];
  keywordIndex: Record<string, string[]>;
  totalChars: number;
  totalBytes: number;
  contentHash: string;
  fileNames: string[];
} {
  const sections: SkillSectionRecord[] = [];
  const acc = new StreamingSkillAccumulator({
    skillId,
    onSection: (sec) => {
      const key = revision
        ? `${skillId}:${revision}:${sec.index}`
        : `${skillId}:${sec.index}`;
      sections.push({
        key,
        skillId,
        ...sec,
      });
    },
  });

  const fileNames: string[] = [];
  let totalBytes = 0;

  for (const file of files) {
    fileNames.push(file.name);
    totalBytes += utf8ByteLength(file.text);
    acc.startFile(file.name);
    const CHUNK = 16 * 1024;
    for (let pos = 0; pos < file.text.length; ) {
      const end = safeSliceEnd(file.text, Math.min(file.text.length, pos + CHUNK));
      acc.pushText(file.text.slice(pos, end));
      pos = end;
    }
    acc.finishFile();
  }

  const summary = acc.getSummary();
  return {
    sections,
    outline: summary.outline,
    keywordIndex: summary.keywordIndex,
    totalChars: summary.totalChars,
    totalBytes,
    contentHash: summary.contentHash,
    fileNames,
  };
}

export async function parseSkillTextInputsSync(
  skillId: string,
  files: Array<{ name: string; text: string }>
): Promise<{
  sections: SkillSectionRecord[];
  outline: SkillOutlineItem[];
  keywordIndex: Record<string, string[]>;
  totalChars: number;
  totalBytes: number;
  contentHash: string;
  fileNames: string[];
}> {
  return parseSkillTextSync(skillId, files);
}

/**
 * Deterministic local fallback scorer used when the AI section-selector
 * call returns invalid/unmatched section IDs or fails.
 */
export function scoreOutlineSectionsLocally(params: {
  outline: SkillOutlineItem[];
  keywordIndex: Record<string, string[]>;
  queryText: string;
  maxSections?: number;
  tokenBudget?: number;
  estimateTokensFn?: (chars: number) => number;
}): string[] {
  const { outline, keywordIndex, queryText } = params;
  if (outline.length === 0) return [];

  const maxSections = params.maxSections ?? 8;
  const estTokens =
    params.estimateTokensFn ?? ((chars: number) => Math.max(1, Math.ceil(chars / 3.2)));

  const queryTokens = new Set(
    (queryText || '')
      .toLowerCase()
      .match(/[\p{L}\p{N}\p{M}_-]+/gu)
      ?.map((t) => t.replace(/^[_-]+|[_-]+$/g, ''))
      .filter((t) => t.length >= 2 && !KEYWORD_STOP_WORDS.has(t)) ?? []
  );

  const scored = outline.map((item, pos) => {
    const kws = keywordIndex[item.id] ?? [];
    const kwSet = new Set(kws);
    let score = 0;

    // 1. Direct keyword overlap
    for (const q of queryTokens) {
      if (kwSet.has(q)) {
        score += 5;
      } else {
        for (const kw of kws) {
          if (kw.includes(q) || q.includes(kw)) {
            score += 2;
            break;
          }
        }
      }
    }

    // 2. Title + firstLine direct substring boost
    const hay = `${item.title} ${item.firstLine}`.toLowerCase();
    for (const q of queryTokens) {
      if (hay.includes(q)) score += 3;
    }

    // 3. Mild preference for intro / opening guidelines when scores tie
    if (pos === 0) score += 1.5;
    if (/rule|tone|style|structure|hook|guide|voice|pacing|নিয়ম|ধরন|শুরু/i.test(item.title)) {
      score += 1;
    }

    return { item, score, pos };
  });

  scored.sort((a, b) => b.score - a.score || a.pos - b.pos);

  const selected: string[] = [];
  let usedTokens = 0;
  const budget = params.tokenBudget ?? Infinity;

  for (const entry of scored) {
    if (selected.length >= maxSections) break;
    const secTokens = estTokens(entry.item.charCount) + 40;
    if (usedTokens + secTokens > budget && selected.length > 0) {
      continue;
    }
    selected.push(entry.item.id);
    usedTokens += secTokens;
  }

  // Keep reading order when returned
  const orderMap = new Map(outline.map((o, idx) => [o.id, idx]));
  selected.sort((a, b) => (orderMap.get(a) ?? 0) - (orderMap.get(b) ?? 0));
  return selected;
}
