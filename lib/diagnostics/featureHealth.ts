export type HealthStatus = 'ok' | 'warn' | 'fail';

export interface HealthCheckOutcome {
  status: HealthStatus;
  reason: string;
}

export interface HealthProbe {
  id: string;
  label: string;
  timeoutMs?: number;
  run: () => Promise<HealthCheckOutcome> | HealthCheckOutcome;
}

export interface HealthCheckRow {
  id: string;
  label: string;
  status: HealthStatus;
  reason: string;
  checkedAtIso: string;
}

export interface FeatureHealthReport {
  checkedAtIso: string;
  passed: number;
  warnings: number;
  failed: number;
  rows: HealthCheckRow[];
  lastErrors: string[];
}

const DEFAULT_TIMEOUT_MS = 5000;

export function scrubHealthText(raw: string): string {
  return raw
    .replace(/\bsk-[A-Za-z0-9_-]{8,}/g, '[redacted-key]')
    .replace(/\bAIza[0-9A-Za-z_-]{8,}/g, '[redacted-key]')
    .replace(/\bghp_[A-Za-z0-9]{8,}/g, '[redacted-token]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]')
    .replace(/([?&](?:token|key|api_key|access_token|secret)=)[^&\s]+/gi, '$1[redacted]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
}

function statusSymbol(status: HealthStatus): string {
  if (status === 'ok') return 'OK';
  if (status === 'warn') return '!';
  return 'FAIL';
}

export async function runFeatureHealthChecks(
  probes: readonly HealthProbe[],
  opts: {
    nowIso: () => string;
    setTimeoutFn?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
    clearTimeoutFn?: (handle: ReturnType<typeof setTimeout>) => void;
    lastErrors?: readonly string[];
  }
): Promise<FeatureHealthReport> {
  const setTimer = opts.setTimeoutFn ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = opts.clearTimeoutFn ?? ((h) => clearTimeout(h));
  const checkedAtIso = opts.nowIso();

  const rows: HealthCheckRow[] = [];
  let passed = 0;
  let warnings = 0;
  let failed = 0;

  for (const probe of probes) {
    const timeoutMs = probe.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    let timerHandle: ReturnType<typeof setTimeout> | undefined;
    let outcome: HealthCheckOutcome;

    try {
      const timeoutPromise = new Promise<HealthCheckOutcome>((resolve) => {
        timerHandle = setTimer(() => {
          resolve({
            status: 'fail',
            reason: `Timed out after ${Math.round(timeoutMs / 1000)} s`,
          });
        }, timeoutMs);
      });
      const result = await Promise.race([
        Promise.resolve().then(() => probe.run()),
        timeoutPromise,
      ]);
      outcome = {
        status: result.status,
        reason: scrubHealthText(result.reason),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Check failed unexpectedly';
      outcome = {
        status: 'fail',
        reason: scrubHealthText(msg),
      };
    } finally {
      if (timerHandle !== undefined) clearTimer(timerHandle);
    }

    if (outcome.status === 'ok') passed += 1;
    else if (outcome.status === 'warn') warnings += 1;
    else failed += 1;

    rows.push({
      id: probe.id,
      label: probe.label,
      status: outcome.status,
      reason: outcome.reason,
      checkedAtIso: opts.nowIso(),
    });
  }

  const lastErrors = (opts.lastErrors ?? [])
    .slice(0, 5)
    .map((e) => scrubHealthText(e))
    .filter(Boolean);

  return {
    checkedAtIso,
    passed,
    warnings,
    failed,
    rows,
    lastErrors,
  };
}

export function formatFeatureHealthReport(report: FeatureHealthReport): string {
  const lines: string[] = [
    `JEXRA Feature Health (${report.checkedAtIso})`,
    `Summary: ${report.passed} ok · ${report.warnings} warn · ${report.failed} fail`,
    '',
  ];
  for (const row of report.rows) {
    lines.push(`${statusSymbol(row.status)} ${row.label}: ${row.reason}`);
  }
  if (report.lastErrors.length > 0) {
    lines.push('', 'Last errors:');
    for (const err of report.lastErrors) {
      lines.push(`- ${err}`);
    }
  }
  return lines.join('\n');
}
