let contextLostCount = 0;
let contextRestoredCount = 0;

export function recordContextLost(): void {
  contextLostCount += 1;
}

export function recordContextRestored(): void {
  contextRestoredCount += 1;
}

export function getContextEventCounts(): { lost: number; restored: number } {
  return {
    lost: contextLostCount,
    restored: contextRestoredCount,
  };
}
