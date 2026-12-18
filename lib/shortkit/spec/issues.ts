export type Severity = 'error' | 'warning' | 'fixed';

export interface SpecIssue {
  code: string;
  severity: Severity;
  path: string;
  message: string;
  hint?: string;
}

export class SpecError extends Error {
  readonly issues: SpecIssue[];

  constructor(issues: SpecIssue[]) {
    const errors = issues.filter((i) => i.severity === 'error');
    const list = errors.length > 0 ? errors : issues;
    const first = list[0]?.message ?? 'Invalid ShortSpec';
    const summary = list.length > 1 ? `${first} (+${list.length - 1} more)` : first;
    super(summary);
    this.name = 'SpecError';
    this.issues = issues;
  }
}
