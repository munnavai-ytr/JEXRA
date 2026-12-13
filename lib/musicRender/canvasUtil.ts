export type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export function get2dContext(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  options?: CanvasRenderingContext2DSettings
): Ctx2D | null {
  return canvas.getContext('2d', options) as Ctx2D | null;
}
