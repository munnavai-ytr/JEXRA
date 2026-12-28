export interface PickResult {
  nodeId: string;
  label: string;
  distance: number;
  point: { x: number; y: number; z: number };
}

export function normalizedToNdc(nx: number, ny: number): { x: number; y: number } {
  const safeX = Number.isFinite(nx) ? Math.max(0, Math.min(1, nx)) : 0.5;
  const safeY = Number.isFinite(ny) ? Math.max(0, Math.min(1, ny)) : 0.5;
  const x = safeX * 2 - 1;
  const y = -(safeY * 2 - 1);
  return {
    x: x === 0 ? 0 : x,
    y: y === 0 ? 0 : y,
  };
}

function titleCaseToken(raw: string): string {
  return raw
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function formatPickLabel(
  nodeId: string,
  moduleName?: string,
  shape?: string
): string {
  const mod = moduleName ? titleCaseToken(moduleName) : '';
  const shp = shape ? titleCaseToken(shape) : '';
  if (mod && shp) return `${mod} · ${shp}`;
  if (shp) return shp;
  if (mod) return mod;
  return titleCaseToken(nodeId) || 'Object';
}
