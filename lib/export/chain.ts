import { classifyExportRuntimeError, ExportError } from './errors';
import { formatProbeSummary, type ProbeClassification } from './probe';

export type CopyStrategyId = 'S1' | 'S2' | 'S3' | 'S4';

export const COPY_STRATEGY_ORDER: readonly CopyStrategyId[] = ['S1', 'S2', 'S3', 'S4'];

export interface StrategyProbeOutcome<THandle> {
  handle: THandle;
  firstProbe: ProbeClassification;
  midProbe: ProbeClassification;
}

export interface StrategySelectionResult<THandle> {
  strategy: CopyStrategyId;
  handle: THandle;
  usedCached: boolean;
  fallbacks: string[];
  firstProbe: ProbeClassification;
  midProbe: ProbeClassification;
}

export interface SelectCopyStrategyOptions<THandle> {
  cachedStrategy?: CopyStrategyId | null;
  onInvalidateCache?: () => void;
  expectedBgNonBlank?: boolean;
  createAndProbe(strategy: CopyStrategyId): Promise<StrategyProbeOutcome<THandle>>;
  disposeHandle(handle: THandle): void;
  /**
   * Lazy reference probe via gl.readPixels (S4) used to distinguish a genuinely
   * dark scene from a broken copy strategy. Called at most once per selection.
   */
  probeS4Reference?: () => Promise<{
    firstProbe: ProbeClassification;
    midProbe: ProbeClassification;
  } | null>;
}

/**
 * Pure async copy-strategy selector across `S1 -> S2 -> S3 -> S4`:
 * - Tries cached strategy first if provided; invalidates cache if it produces blank.
 * - Verifies two-point probes (`first`, `mid`). When both are blank, checks
 *   expected background luma and a single lazy S4 reference readback before deciding.
 * - Immediately disposes rejected handles so at most one export WebGL context stays alive.
 * - Throws `ExportError('render_blank')` if every available strategy produces blank frames.
 */
export async function selectCopyStrategy<THandle>(
  opts: SelectCopyStrategyOptions<THandle>
): Promise<StrategySelectionResult<THandle>> {
  const {
    cachedStrategy = null,
    onInvalidateCache,
    expectedBgNonBlank = false,
    createAndProbe,
    disposeHandle,
    probeS4Reference,
  } = opts;

  const fallbacks: string[] = [];
  const order: CopyStrategyId[] = [];
  if (cachedStrategy) {
    order.push(cachedStrategy);
  }
  for (const id of COPY_STRATEGY_ORDER) {
    if (id !== cachedStrategy) {
      order.push(id);
    }
  }

  let s4RefPromise: Promise<{
    firstProbe: ProbeClassification;
    midProbe: ProbeClassification;
  } | null> | null = null;
  let s4RefResolved = false;
  let s4RefValue: {
    firstProbe: ProbeClassification;
    midProbe: ProbeClassification;
  } | null = null;

  const getS4Ref = async () => {
    if (!probeS4Reference) return null;
    if (s4RefResolved) return s4RefValue;
    if (!s4RefPromise) {
      s4RefPromise = probeS4Reference()
        .then((res) => {
          s4RefResolved = true;
          s4RefValue = res;
          return res;
        })
        .catch(() => {
          s4RefResolved = true;
          s4RefValue = null;
          return null;
        });
    }
    return s4RefPromise;
  };

  for (const strategy of order) {
    const isCachedAttempt = cachedStrategy !== null && strategy === cachedStrategy;
    let outcome: StrategyProbeOutcome<THandle> | null = null;

    try {
      outcome = await createAndProbe(strategy);
    } catch (err) {
      const classified = classifyExportRuntimeError(err);
      if (classified.kind === 'cancelled' || classified.kind === 'context_lost') {
        throw classified;
      }
      if (isCachedAttempt) {
        onInvalidateCache?.();
      }
      fallbacks.push(`${strategy}:init_${classified.kind}`);
      continue;
    }

    const { firstProbe, midProbe, handle } = outcome;
    const hasPicture = !firstProbe.blank || !midProbe.blank;

    if (hasPicture) {
      return {
        strategy,
        handle,
        usedCached: isCachedAttempt,
        fallbacks,
        firstProbe,
        midProbe,
      };
    }

    if (strategy === 'S4') {
      disposeHandle(handle);
      if (isCachedAttempt) {
        onInvalidateCache?.();
      }
      fallbacks.push(`S4:blank(${formatProbeSummary(firstProbe)}/${formatProbeSummary(midProbe)})`);
      continue;
    }

    const ref = await getS4Ref();
    const refHasPicture = Boolean(ref && (!ref.firstProbe.blank || !ref.midProbe.blank));

    disposeHandle(handle);
    if (isCachedAttempt) {
      onInvalidateCache?.();
    }

    if (refHasPicture || expectedBgNonBlank) {
      fallbacks.push(
        `${strategy}:blank(${formatProbeSummary(firstProbe)}/${formatProbeSummary(midProbe)})`
      );
      continue;
    }

    fallbacks.push(`${strategy}:all_blank`);
  }

  throw new ExportError(
    'render_blank',
    `Export rendered blank across strategies (${fallbacks.join(' -> ')})`
  );
}
