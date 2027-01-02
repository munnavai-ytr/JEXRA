let contextLostCount = 0;
let contextRestoredCount = 0;
let webglContextsAlive = 0;
let previewSleepingNow = false;

export function recordContextLost(): void {
  contextLostCount += 1;
}

export function recordContextRestored(): void {
  contextRestoredCount += 1;
}

export function recordContextCreated(): void {
  webglContextsAlive += 1;
}

export function recordContextDisposed(): void {
  webglContextsAlive = Math.max(0, webglContextsAlive - 1);
}

export function getWebGLContextsAlive(): number {
  return webglContextsAlive;
}

export function setPreviewSleepingState(sleeping: boolean): void {
  previewSleepingNow = sleeping;
}

export function isPreviewSleepingNow(): boolean {
  return previewSleepingNow;
}

export function getContextEventCounts(): { lost: number; restored: number } {
  return {
    lost: contextLostCount,
    restored: contextRestoredCount,
  };
}
