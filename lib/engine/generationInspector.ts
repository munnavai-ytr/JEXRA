import type {
  DirectorNotes,
  EngineCallLogItem,
  EngineGenerationReport,
  QualityMode,
  SceneTelemetryEntry,
} from '@/lib/types';

export const GENERATION_INSPECTOR_STORAGE_KEY = 'jexra_generation_inspector_v1';
export const MAX_STORED_GENERATION_RECORDS = 10;

export type VerdictCategory =
  | 'ok'
  | 'token_limit'
  | 'google_busy'
  | 'key_rejected'
  | 'rate_limit'
  | 'model_not_found'
  | 'timeout'
  | 'no_internet'
  | 'network_error'
  | 'safety_blocked'
  | 'format_error'
  | 'empty_response'
  | 'bad_response'
  | 'app_code_error';

export interface SanitizedCallTimelineItem {
  id: string;
  label: string;
  stage?: string;
  startMs: number;
  durationMs: number;
  model: string;
  requestSent: boolean;
  httpStatus?: number;
  headersMs?: number;
  firstDataMs?: number;
  finishReason: string;
  promptTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  maxOutputTokens?: number;
  parseStatus:
    | 'ok'
    | 'salvaged'
    | 'truncated'
    | 'invalid_json'
    | 'safety_blocked'
    | 'empty'
    | 'not_applicable';
  jsonErrorPosition?: number;
  retries: number;
  switches: number;
  usedFallback: boolean;
  thinkingAdjusted?: boolean;
  timeoutPhase?: 'ttft' | 'stream_idle' | 'per_call_cap' | 'global_deadline';
  sawOverload?: boolean;
  status: 'ok' | 'salvaged' | 'error' | 'timeout' | 'aborted';
  error?: string;
}

export interface StoredGenerationRecord {
  id: string;
  createdAt: string;
  qualityMode?: QualityMode;
  requestedDurationSec?: number;
  actualDurationSec?: number;
  modelUsed: string;
  modelChain: string[];
  usedFallback: boolean;
  switchReasons: string[];
  calls: number;
  promptTokens: number;
  outputTokens: number;
  thoughtTokens: number;
  totalTokens: number;
  finishReason: string;
  lastOutputTokens?: number;
  lastMaxOutputTokens?: number;
  jsonErrorPosition?: number;
  totalDurationMs?: number;
  verdict: string;
  verdictCategory: VerdictCategory;
  errorClass?: string;
  lastError?: string;
  planTokensPerScene?: number;
  layoutConsecutiveRepeats?: number;
  layoutMaxRepeatStreak?: number;
  opacityOnlyScenesCount?: number;
  apiHelpersCalled?: string[];
  directorGuardChanges?: string[];
  renderMode?: '2d' | '3d';
  renderModeReason?: string;
  threeFallbackUsed?: boolean;
  threeFallbackReason?: string;
  directorNotes?: DirectorNotes;
  sceneTelemetry?: SceneTelemetryEntry[];
  callTimeline: SanitizedCallTimelineItem[];
}

const BLOCKED_FINISH_REASONS = new Set([
  'SAFETY',
  'RECITATION',
  'PROHIBITED_CONTENT',
  'BLOCKLIST',
  'SPII',
  'IMAGE_SAFETY',
  'MALFORMED_FUNCTION_CALL',
]);

/**
 * Masks an API key for display so the full secret is never shown or stored.
 * Returns "none" when empty.
 */
export function maskApiKey(apiKey?: string | null): string {
  const clean = (apiKey || '').trim();
  if (!clean) return 'none';
  if (clean.length <= 8) return '****';
  if (clean.length <= 12) {
    return `${clean.slice(0, 2)}...${clean.slice(-2)}`;
  }
  return `${clean.slice(0, 4)}...${clean.slice(-4)}`;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Redacts API keys, auth headers, query tokens, and any supplied prompt/script text
 * from strings before displaying, copying, or persisting diagnostics/inspector logs.
 */
export function redactSensitiveText(
  input: string | undefined | null,
  opts?: {
    knownKeys?: string[];
    sensitiveTexts?: string[];
  }
): string {
  if (!input) return '';
  let out = String(input);

  // Strip explicitly passed API keys first
  for (const key of opts?.knownKeys ?? []) {
    const clean = (key || '').trim();
    if (clean.length >= 6) {
      out = out.replace(new RegExp(escapeRegExp(clean), 'g'), '[REDACTED_KEY]');
    }
  }

  // Strip explicitly passed prompt / script bodies or long lines
  for (const secretText of opts?.sensitiveTexts ?? []) {
    const clean = (secretText || '').trim();
    if (clean.length >= 8) {
      out = out.replace(new RegExp(escapeRegExp(clean), 'g'), '[REDACTED_INPUT]');
    }
    for (const line of clean.split(/\r?\n/)) {
      const l = line.trim();
      if (l.length >= 16) {
        out = out.replace(new RegExp(escapeRegExp(l), 'g'), '[REDACTED_INPUT]');
      }
    }
  }

  // Strip Google API keys (AIza...) and common bearer/sk tokens
  out = out.replace(/AIza[0-9A-Za-z_-]{12,}/g, 'AIza...[REDACTED]');
  out = out.replace(/\bsk-(?:or-v1-|proj-|live-|test-)?[0-9A-Za-z_-]{16,}/g, 'sk-...[REDACTED]');
  out = out.replace(/(Bearer\s+)[A-Za-z0-9._~+/-]{8,}/gi, '$1[REDACTED]');
  out = out.replace(/([?&](?:key|api_key|apiKey|token)=)[^&\s"']+/gi, '$1[REDACTED]');
  out = out.replace(/(x-goog-api-key["']?\s*[:=]\s*["']?)[^\s"',}]+/gi, '$1[REDACTED]');

  // Strip embedded prompt/script blocks if an internal error echoed them
  out = out.replace(
    /(User\s+(?:Brief|Script|Prompt)\s*:\s*""")[\s\S]*?(""")/gi,
    '$1[REDACTED_INPUT]$2'
  );

  return out;
}

function inferCallFailed(c: Partial<EngineCallLogItem>): boolean {
  if (c.status === 'error' || c.status === 'timeout') return true;
  if (
    c.parseStatus === 'truncated' ||
    c.parseStatus === 'invalid_json' ||
    c.parseStatus === 'safety_blocked' ||
    c.parseStatus === 'empty'
  ) {
    return true;
  }
  return false;
}

/**
 * Classifies a generation report into a deterministic one-line plain-words verdict.
 */
export function computeGenerationVerdict(
  report: Partial<EngineGenerationReport> | Partial<StoredGenerationRecord>
): { verdict: string; category: VerdictCategory } {
  const timeline = report.callTimeline ?? [];
  const lastCall = timeline.length > 0 ? timeline[timeline.length - 1] : undefined;
  const errMsg = report.lastError || lastCall?.error || '';
  const errClass = report.errorClass || '';
  const lower = errMsg.toLowerCase();
  const finishUpper = (lastCall?.finishReason || report.finishReason || '').toUpperCase();
  const httpStatus = lastCall?.httpStatus;

  const hasFailure =
    Boolean(report.lastError) ||
    Boolean(report.errorClass) ||
    Boolean(lastCall && inferCallFailed(lastCall));

  if (!hasFailure) {
    const model = report.modelUsed || 'AI';
    return {
      category: 'ok',
      verdict: report.usedFallback
        ? `OK — generated with ${model} (backup used)`
        : `OK — generated with ${model}`,
    };
  }

  // 1. Key rejected
  if (
    errClass === 'LlmAuthError' ||
    httpStatus === 401 ||
    httpStatus === 403 ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('invalid api key') ||
    lower.includes('no gemini api key') ||
    lower.includes('key rejected') ||
    lower.includes('authentication failed') ||
    lower.includes('permission_denied')
  ) {
    return { category: 'key_rejected', verdict: 'key rejected' };
  }

  // 2. Safety block
  const responseFailureKind =
    'responseFailureKind' in report ? report.responseFailureKind : undefined;
  if (
    responseFailureKind === 'safety_blocked' ||
    lastCall?.parseStatus === 'safety_blocked' ||
    BLOCKED_FINISH_REASONS.has(finishUpper) ||
    /\bblocked\s*\((?:safety|recitation|prohibited_content|blocklist|spii)\b/i.test(errMsg)
  ) {
    return { category: 'safety_blocked', verdict: 'response blocked for safety' };
  }

  // 3. Token limit truncation
  if (
    responseFailureKind === 'truncated' ||
    lastCall?.parseStatus === 'truncated' ||
    finishUpper === 'MAX_TOKENS' ||
    /\bmax_tokens\b|cut off at the token limit|hit token limit|truncated/i.test(errMsg)
  ) {
    const ms = lastCall?.durationMs ?? report.totalDurationMs ?? 0;
    const sec = ms > 0 ? Math.max(1, Math.round(ms / 1000)) : 0;
    return {
      category: 'token_limit',
      verdict:
        sec > 0
          ? `AI responded in ${sec} s but the plan was cut off at the token limit`
          : 'AI responded but the plan was cut off at the token limit',
    };
  }

  // 4. Google busy (503)
  const reportSawOverload =
    ('sawOverload' in report && Boolean(report.sawOverload)) || Boolean(lastCall?.sawOverload);
  if (
    errClass === 'LlmOverloadedError' ||
    httpStatus === 503 ||
    (reportSawOverload && errClass !== 'LlmTimeoutError' && errClass !== 'DeadlineExceededError') ||
    /503 overloaded|experiencing high demand|google is busy/i.test(errMsg)
  ) {
    return { category: 'google_busy', verdict: 'Google was busy (503) on all tries' };
  }

  // 5. Rate limit / quota
  if (
    errClass === 'LlmRateLimitError' ||
    httpStatus === 429 ||
    /429 rate limit|quota exhausted|resource_exhausted|rate limit/i.test(errMsg)
  ) {
    return { category: 'rate_limit', verdict: 'quota or rate limit reached' };
  }

  // 6. Model not found (404)
  if (httpStatus === 404 || /was not found \(404\)|models\/.*not found|\b404\b/i.test(errMsg)) {
    return { category: 'model_not_found', verdict: 'model not found (404)' };
  }

  // 7. No internet
  if (
    (errClass === 'LlmNetworkError' &&
      (lastCall?.requestSent === false || /offline|no internet|err_internet_disconnected/i.test(errMsg))) ||
    /navigator\.online\s*=\s*false|device is offline|device offline|no internet/i.test(errMsg)
  ) {
    return { category: 'no_internet', verdict: 'no internet connection' };
  }

  // 8. Timeout
  if (
    errClass === 'LlmTimeoutError' ||
    errClass === 'DeadlineExceededError' ||
    httpStatus === 504 ||
    lastCall?.status === 'timeout' ||
    Boolean(lastCall?.timeoutPhase) ||
    /timed out|timeout|stalled|global deadline|exceeded available stage time budget/i.test(errMsg)
  ) {
    return { category: 'timeout', verdict: 'no response (timeout)' };
  }

  // 9. Network transport error
  if (errClass === 'LlmNetworkError' || /failed to fetch|network error|network request failed/i.test(errMsg)) {
    return { category: 'network_error', verdict: 'network error reaching AI' };
  }

  // 10. Invalid JSON / format error
  const jsonPos = report.jsonErrorPosition ?? lastCall?.jsonErrorPosition;
  if (
    responseFailureKind === 'invalid_json' ||
    lastCall?.parseStatus === 'invalid_json' ||
    jsonPos !== undefined ||
    /invalid json|unexpected token|expected .* json|unterminated string/i.test(errMsg)
  ) {
    return { category: 'format_error', verdict: 'AI returned a plan with a format error' };
  }

  // 11. Empty AI response
  if (
    responseFailureKind === 'empty' ||
    lastCall?.parseStatus === 'empty' ||
    /empty response|empty stream|returned an empty/i.test(errMsg)
  ) {
    return { category: 'empty_response', verdict: 'AI returned an empty response' };
  }

  // 12. Internal code error in our app (non-LLM error or zero calls / request never sent cleanly)
  const isNonLlmCodeClass =
    Boolean(errClass) &&
    !errClass.startsWith('Llm') &&
    errClass !== 'DeadlineExceededError' &&
    errClass !== 'GeminiApiError' &&
    errClass !== 'AbortError';

  if (
    isNonLlmCodeClass ||
    errClass === 'TypeError' ||
    errClass === 'ReferenceError' ||
    errClass === 'RangeError' ||
    ((report.calls ?? 0) === 0 && !lastCall)
  ) {
    return { category: 'app_code_error', verdict: 'code error in our app' };
  }

  return { category: 'bad_response', verdict: 'AI returned an unusable response' };
}

function sanitizeTimelineItem(
  item: EngineCallLogItem,
  opts?: { knownKeys?: string[]; sensitiveTexts?: string[] }
): SanitizedCallTimelineItem {
  const attempts = Math.max(1, item.attempts ?? 1);
  const retries = item.retries ?? Math.max(0, attempts - 1);
  const switches =
    item.switches ??
    (item.switchReasons && item.switchReasons.length > 0
      ? item.switchReasons.length
      : Math.max(0, (item.modelChain?.length ?? 1) - 1));

  const parseStatus: SanitizedCallTimelineItem['parseStatus'] =
    item.parseStatus ??
    (item.responseFailureKind
      ? item.responseFailureKind
      : item.status === 'salvaged'
        ? 'salvaged'
        : item.status === 'ok'
          ? 'ok'
          : 'not_applicable');

  return {
    id: item.id,
    label: item.label,
    ...(item.stage ? { stage: item.stage } : {}),
    startMs: Math.round(item.startMs || 0),
    durationMs: Math.max(0, Math.round(item.durationMs || 0)),
    model: item.model || 'unknown',
    requestSent: item.requestSent ?? (item.httpStatus !== undefined || item.status === 'ok' || item.status === 'salvaged'),
    ...(item.httpStatus !== undefined ? { httpStatus: item.httpStatus } : {}),
    ...(item.headersMs !== undefined ? { headersMs: Math.max(0, Math.round(item.headersMs)) } : {}),
    ...(item.firstDataMs !== undefined
      ? { firstDataMs: Math.max(0, Math.round(item.firstDataMs)) }
      : {}),
    finishReason: item.finishReason || 'UNKNOWN',
    promptTokens: item.promptTokens || 0,
    outputTokens: item.outputTokens || 0,
    thoughtTokens: item.thoughtTokens || 0,
    ...(item.maxOutputTokens !== undefined ? { maxOutputTokens: item.maxOutputTokens } : {}),
    parseStatus,
    ...(item.jsonErrorPosition !== undefined ? { jsonErrorPosition: item.jsonErrorPosition } : {}),
    retries,
    switches,
    usedFallback: Boolean(item.usedFallback),
    ...(item.thinkingAdjusted ? { thinkingAdjusted: true } : {}),
    ...(item.timeoutPhase ? { timeoutPhase: item.timeoutPhase } : {}),
    ...(item.sawOverload ? { sawOverload: true } : {}),
    status: item.status,
    ...(item.error ? { error: redactSensitiveText(item.error, opts).slice(0, 320) } : {}),
  };
}

/**
 * Strips any API keys or user prompts/scripts and returns a metadata-only record
 * safe to save to localStorage and copy as a bug report.
 */
export function sanitizeGenerationReportForStorage(
  report: EngineGenerationReport,
  opts?: { knownKeys?: string[]; sensitiveTexts?: string[] }
): StoredGenerationRecord {
  const sanitizedTimeline = (report.callTimeline ?? []).map((item) =>
    sanitizeTimelineItem(item, opts)
  );
  const redactedLastError = report.lastError
    ? redactSensitiveText(report.lastError, opts).slice(0, 400)
    : undefined;

  const enrichedForVerdict: Partial<EngineGenerationReport> = {
    ...report,
    lastError: redactedLastError,
    callTimeline: sanitizedTimeline.map((c) => ({
      ...c,
      attempts: c.retries + 1,
    })),
  };
  const { verdict, category } = computeGenerationVerdict(enrichedForVerdict);

  return {
    id: `gen_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    createdAt: report.createdAt || new Date().toISOString(),
    ...(report.qualityMode ? { qualityMode: report.qualityMode } : {}),
    ...(report.requestedDurationSec !== undefined
      ? { requestedDurationSec: report.requestedDurationSec }
      : {}),
    ...(report.actualDurationSec !== undefined
      ? { actualDurationSec: report.actualDurationSec }
      : {}),
    modelUsed: report.modelUsed || 'unknown',
    modelChain: [...(report.modelChain ?? [])],
    usedFallback: Boolean(report.usedFallback || report.fallbackUsed),
    switchReasons: (report.switchReasons ?? []).map((s) => redactSensitiveText(s, opts)),
    calls: report.calls || sanitizedTimeline.length,
    promptTokens: report.promptTokens || 0,
    outputTokens: report.outputTokens || 0,
    thoughtTokens: report.thoughtTokens || 0,
    totalTokens: report.totalTokens || 0,
    finishReason: report.finishReason || 'UNKNOWN',
    ...(report.lastOutputTokens !== undefined ? { lastOutputTokens: report.lastOutputTokens } : {}),
    ...(report.lastMaxOutputTokens !== undefined
      ? { lastMaxOutputTokens: report.lastMaxOutputTokens }
      : {}),
    ...(report.jsonErrorPosition !== undefined
      ? { jsonErrorPosition: report.jsonErrorPosition }
      : {}),
    ...(report.totalDurationMs !== undefined
      ? { totalDurationMs: Math.round(report.totalDurationMs) }
      : {}),
    verdict,
    verdictCategory: category,
    ...(report.errorClass ? { errorClass: report.errorClass } : {}),
    ...(redactedLastError ? { lastError: redactedLastError } : {}),
    ...(report.planTokensPerScene !== undefined ? { planTokensPerScene: report.planTokensPerScene } : {}),
    ...(report.layoutConsecutiveRepeats !== undefined
      ? { layoutConsecutiveRepeats: report.layoutConsecutiveRepeats }
      : {}),
    ...(report.layoutMaxRepeatStreak !== undefined
      ? { layoutMaxRepeatStreak: report.layoutMaxRepeatStreak }
      : {}),
    ...(report.opacityOnlyScenesCount !== undefined
      ? { opacityOnlyScenesCount: report.opacityOnlyScenesCount }
      : {}),
    ...(report.apiHelpersCalled ? { apiHelpersCalled: [...report.apiHelpersCalled] } : {}),
    ...(report.directorGuardChanges && report.directorGuardChanges.length > 0
      ? {
          directorGuardChanges: report.directorGuardChanges
            .map((s) => redactSensitiveText(String(s), opts).slice(0, 140))
            .slice(0, 20),
        }
      : {}),
    ...(report.renderMode ? { renderMode: report.renderMode } : {}),
    ...(report.renderModeReason
      ? { renderModeReason: redactSensitiveText(report.renderModeReason, opts).slice(0, 160) }
      : {}),
    ...(report.threeFallbackUsed !== undefined ? { threeFallbackUsed: report.threeFallbackUsed } : {}),
    ...(report.threeFallbackReason
      ? { threeFallbackReason: redactSensitiveText(report.threeFallbackReason, opts).slice(0, 180) }
      : {}),
    ...(report.directorNotes
      ? {
          directorNotes: {
            ...(report.directorNotes.renderMode ? { renderMode: report.directorNotes.renderMode } : {}),
            ...(report.directorNotes.renderModeReason
              ? {
                  renderModeReason: redactSensitiveText(
                    report.directorNotes.renderModeReason,
                    opts
                  ).slice(0, 160),
                }
              : {}),
            ...(report.directorNotes.treatment
              ? {
                  treatment: {
                    concept: redactSensitiveText(report.directorNotes.treatment.concept, opts).slice(0, 160),
                    visualMetaphor: redactSensitiveText(
                      report.directorNotes.treatment.visualMetaphor,
                      opts
                    ).slice(0, 140),
                    look: redactSensitiveText(report.directorNotes.treatment.look, opts).slice(0, 100),
                    renderMode: report.directorNotes.treatment.renderMode,
                    pacing: redactSensitiveText(report.directorNotes.treatment.pacing, opts).slice(0, 100),
                    transitionStyle: redactSensitiveText(
                      report.directorNotes.treatment.transitionStyle,
                      opts
                    ).slice(0, 100),
                    motionStyle: redactSensitiveText(
                      report.directorNotes.treatment.motionStyle,
                      opts
                    ).slice(0, 100),
                    soundStyle: redactSensitiveText(
                      report.directorNotes.treatment.soundStyle,
                      opts
                    ).slice(0, 100),
                    whyThisMode: redactSensitiveText(
                      report.directorNotes.treatment.whyThisMode,
                      opts
                    ).slice(0, 160),
                  },
                }
              : {}),
            ...(report.directorNotes.stageSummaries
              ? {
                  stageSummaries: Object.fromEntries(
                    Object.entries(report.directorNotes.stageSummaries)
                      .filter(([, val]) => typeof val === 'string' && val.trim().length > 0)
                      .map(([k, val]) => [
                        k,
                        redactSensitiveText(String(val), opts).slice(0, 140),
                      ])
                  ),
                }
              : {}),
          },
        }
      : {}),
    ...(report.sceneTelemetry && report.sceneTelemetry.length > 0
      ? {
          sceneTelemetry: report.sceneTelemetry.map((s) => ({
            sceneId: String(s.sceneId || '').slice(0, 48),
            layout: String(s.layout || 'default').slice(0, 48),
            camera: String(s.camera || 'none').slice(0, 32),
            transitionIn: String(s.transitionIn || 'crossfade').slice(0, 32),
            transitionOut: String(s.transitionOut || 'crossfade').slice(0, 32),
            motion: String(s.motion || 'none').slice(0, 80),
            apiHelpersUsed: Array.isArray(s.apiHelpersUsed) ? s.apiHelpersUsed.slice(0, 24) : [],
          })),
        }
      : {}),
    callTimeline: sanitizedTimeline,
  };
}

export function loadGenerationHistory(): StoredGenerationRecord[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const raw = window.localStorage.getItem(GENERATION_INSPECTOR_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is StoredGenerationRecord => Boolean(item && typeof item === 'object'))
      .slice(0, MAX_STORED_GENERATION_RECORDS);
  } catch {
    return [];
  }
}

export function saveGenerationRecord(
  record: StoredGenerationRecord
): StoredGenerationRecord[] {
  const existing = loadGenerationHistory();
  const next = [record, ...existing].slice(0, MAX_STORED_GENERATION_RECORDS);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(GENERATION_INSPECTOR_STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // Ignore storage quota errors
  }
  return next;
}

export function saveGenerationReportToHistory(
  report: EngineGenerationReport,
  opts?: { knownKeys?: string[]; sensitiveTexts?: string[] }
): StoredGenerationRecord {
  const sanitized = sanitizeGenerationReportForStorage(report, opts);
  saveGenerationRecord(sanitized);
  return sanitized;
}

export function clearGenerationHistory(): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(GENERATION_INSPECTOR_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export function formatGenerationRecordReport(record: StoredGenerationRecord): string {
  const lines: string[] = [
    `JEXRA Generation Report (${record.createdAt})`,
    `Verdict: ${record.verdict}`,
    `Model: ${record.modelUsed} | Fallback used: ${record.usedFallback ? 'yes' : 'no'} | Quality: ${record.qualityMode ?? 'fast'}`,
    `Tokens: in=${record.promptTokens}, out=${record.outputTokens}, thoughts=${record.thoughtTokens}, total=${record.totalTokens} | Finish: ${record.finishReason}`,
  ];
  if (record.totalDurationMs !== undefined) {
    lines.push(`Total time: ${(record.totalDurationMs / 1000).toFixed(1)}s | Calls: ${record.calls}`);
  }
  if (record.modelChain.length > 0) {
    lines.push(`Model chain: ${record.modelChain.join(' -> ')}`);
  }
  if (record.switchReasons.length > 0) {
    lines.push(`Switches: ${record.switchReasons.join(' | ')}`);
  }
  if (record.lastError) {
    lines.push(`Error (${record.errorClass || 'Error'}): ${record.lastError}`);
  }
  if (record.sceneTelemetry && record.sceneTelemetry.length > 0) {
    const streak = record.layoutMaxRepeatStreak ?? 1;
    const repeatDesc =
      streak >= 2 ? `layout repeated ${streak} times in a row` : 'no consecutive layout repeat';
    const opacityCount = record.opacityOnlyScenesCount ?? 0;
    const tokScenePart =
      record.planTokensPerScene !== undefined ? ` | Plan tokens/scene: ${record.planTokensPerScene}` : '';
    lines.push(
      `Scenes (${record.sceneTelemetry.length}): ${repeatDesc} (${record.layoutConsecutiveRepeats ?? 0} consecutive) | scenes using only opacity transitions: ${opacityCount}/${record.sceneTelemetry.length}${tokScenePart}`
    );
    lines.push(
      `Runtime helpers called: ${record.apiHelpersCalled && record.apiHelpersCalled.length > 0 ? record.apiHelpersCalled.join(', ') : 'none'}`
    );
    for (const sc of record.sceneTelemetry) {
      lines.push(
        `  - ${sc.sceneId}: layout=${sc.layout} | cam=${sc.camera} | in=${sc.transitionIn} | out=${sc.transitionOut} | motion=${sc.motion}`
      );
    }
  }
  if (record.directorNotes) {
    lines.push("Director's notes:");
    if (record.renderMode || record.directorNotes.renderMode) {
      const m = record.renderMode || record.directorNotes.renderMode;
      const r = record.renderModeReason || record.directorNotes.renderModeReason || '';
      lines.push(`  Render mode: ${m?.toUpperCase()}${r ? ` (${r})` : ''}`);
    }
    if (record.threeFallbackUsed) {
      lines.push(
        `  3D fallback: Used flat 2D (${record.threeFallbackReason || 'verification failed'})`
      );
    }
    const t = record.directorNotes.treatment;
    if (t) {
      lines.push(
        `  Treatment: look=${t.look || 'default'}, concept=${t.concept}, metaphor=${t.visualMetaphor}, pacing=${t.pacing}`
      );
    }
    const s = record.directorNotes.stageSummaries;
    if (s) {
      for (const stageKey of ['understand', 'direct', 'storyboard', 'build', 'polish'] as const) {
        if (s[stageKey]) {
          lines.push(`  ${s[stageKey]}`);
        }
      }
    }
  }
  if (record.directorGuardChanges && record.directorGuardChanges.length > 0) {
    lines.push(
      `Director Guard changes (${record.directorGuardChanges.length}): ${record.directorGuardChanges.join('; ')}`
    );
  }
  if (record.callTimeline.length > 0) {
    lines.push('', `Call Timeline (${record.callTimeline.length}):`);
    for (const c of record.callTimeline) {
      const capPart = c.maxOutputTokens !== undefined ? `/${c.maxOutputTokens}` : '';
      const hdrPart = c.headersMs !== undefined ? `hdr=${c.headersMs}ms` : 'hdr=—';
      const firstPart = c.firstDataMs !== undefined ? `first=${c.firstDataMs}ms` : 'first=—';
      lines.push(
        `- [${c.stage || c.label}] ${c.model} | sent=${c.requestSent ? 'yes' : 'no'} | HTTP=${c.httpStatus ?? '—'} | ${hdrPart} | ${firstPart} | total=${c.durationMs}ms | finish=${c.finishReason} | tok=${c.promptTokens}->${c.outputTokens}${capPart} | parse=${c.parseStatus} | retries=${c.retries} | switches=${c.switches} | fb=${c.usedFallback ? 'yes' : 'no'}${c.error ? ` | err=${c.error}` : ''}`
      );
    }
  }
  return redactSensitiveText(lines.join('\n'));
}
