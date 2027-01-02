export type ElevenSignInPhase =
  | 'stash'
  | 'discovery'
  | 'token_exchange'
  | 'capability_models'
  | 'capability_voices'
  | 'vault_save'
  | 'finish';

export interface SignInPhaseRecord {
  phase: ElevenSignInPhase;
  startedAtMs: number;
  endedAtMs?: number;
  httpStatus?: number;
}

export interface ConnectReportPhaseLine {
  phase: ElevenSignInPhase;
  durationMs: number;
  httpStatus?: number;
}

export interface StoredConnectReport {
  updatedAt: string;
  ok: boolean;
  reason: string;
  failedPhase?: ElevenSignInPhase;
  phases: ConnectReportPhaseLine[];
}

export function describeSignInPhase(phase: ElevenSignInPhase): string {
  switch (phase) {
    case 'stash':
      return 'Reading sign-in state…';
    case 'discovery':
      return 'Finding ElevenLabs endpoints…';
    case 'token_exchange':
      return 'Exchanging code…';
    case 'capability_models':
      return 'Checking models…';
    case 'capability_voices':
      return 'Checking voices…';
    case 'vault_save':
      return 'Saving securely…';
    case 'finish':
      return 'Finishing…';
  }
}

export function shouldShowElevenSignInButton(input: {
  publicFlag: boolean;
  isAdmin: boolean;
}): boolean {
  return Boolean(input.publicFlag || input.isAdmin);
}

export function toConnectReportPhases(
  records: readonly SignInPhaseRecord[],
  nowMs: number
): ConnectReportPhaseLine[] {
  return records.map((rec) => {
    const end = typeof rec.endedAtMs === 'number' ? rec.endedAtMs : nowMs;
    const durationMs = Math.max(0, Math.round(end - rec.startedAtMs));
    return {
      phase: rec.phase,
      durationMs,
      ...(typeof rec.httpStatus === 'number' ? { httpStatus: rec.httpStatus } : {}),
    };
  });
}

export function formatConnectReportText(report: StoredConnectReport): string {
  const lines: string[] = [
    'JEXRA ElevenLabs Sign-In Report (scrubbed)',
    `Updated: ${report.updatedAt}`,
    `Outcome: ${report.ok ? 'OK' : 'FAILED'}`,
    `Reason: ${report.reason}`,
  ];
  if (report.failedPhase) {
    lines.push(`Phase: ${report.failedPhase}`);
  }
  lines.push('Phases:');
  if (report.phases.length === 0) {
    lines.push('  (none)');
  } else {
    for (const p of report.phases) {
      const statusPart =
        typeof p.httpStatus === 'number' ? ` HTTP ${p.httpStatus}` : '';
      lines.push(`  - ${p.phase}: ${p.durationMs}ms${statusPart}`);
    }
  }
  return lines.join('\n');
}
