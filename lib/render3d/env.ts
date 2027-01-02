/**
 * The only module under lib/render3d allowed to create DOM/canvas elements.
 */

export function acquireWebGL2Context(canvas: HTMLCanvasElement): WebGL2RenderingContext | null {
  try {
    return canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: true,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
  } catch {
    return null;
  }
}

export function createCanvasElement(width: number, height: number): HTMLCanvasElement {
  const el = document.createElement('canvas');
  el.width = width;
  el.height = height;
  return el;
}

/**
 * Generates a deterministic procedural placeholder/inspector image canvas for an assetId.
 * Zero network calls, zero randomness.
 */
export function createProceduralAssetCanvas(
  assetId: string,
  width = 256,
  height = 256
): HTMLCanvasElement {
  const canvas = createCanvasElement(width, height);
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  let hash = 2166136261;
  for (let i = 0; i < assetId.length; i += 1) {
    hash ^= assetId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const hueA = Math.abs(hash) % 360;
  const hueB = (hueA + 55) % 360;

  const grad = ctx.createLinearGradient(0, 0, width, height);
  grad.addColorStop(0, `hsl(${hueA} 72% 48%)`);
  grad.addColorStop(1, `hsl(${hueB} 68% 24%)`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  const cell = Math.max(16, Math.floor(Math.min(width, height) / 8));
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  for (let y = 0; y < height; y += cell) {
    for (let x = 0; x < width; x += cell) {
      if (((x / cell + y / cell) & 1) === 0) {
        ctx.fillRect(x, y, cell, cell);
      }
    }
  }

  ctx.strokeStyle = 'rgba(255,255,255,0.32)';
  ctx.lineWidth = Math.max(2, Math.round(Math.min(width, height) * 0.02));
  ctx.strokeRect(ctx.lineWidth, ctx.lineWidth, width - ctx.lineWidth * 2, height - ctx.lineWidth * 2);

  return canvas;
}
