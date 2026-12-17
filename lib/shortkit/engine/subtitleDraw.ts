export function drawSubtitle(
  ctx: CanvasRenderingContext2D,
  text: string,
  w: number,
  h: number
): void {
  if (!text) return;

  ctx.save();

  const makeFont = (size: number) =>
    `800 ${size}px Montserrat, "Noto Sans Bengali", "Noto Sans", Arial, sans-serif`;

  let fontSize = Math.round(w * 0.072);
  const maxWidth = w * 0.86;

  ctx.font = makeFont(fontSize);
  let measured = ctx.measureText(text).width;

  if (measured > maxWidth && fontSize > 12) {
    fontSize = Math.max(12, Math.floor((fontSize * maxWidth) / measured));
    ctx.font = makeFont(fontSize);
    measured = ctx.measureText(text).width;
    while (measured > maxWidth && fontSize > 12) {
      fontSize -= 1;
      ctx.font = makeFont(fontSize);
      measured = ctx.measureText(text).width;
    }
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;
  ctx.lineWidth = fontSize * 0.16;
  ctx.strokeStyle = '#000000';
  ctx.fillStyle = '#ffffff';

  const x = w / 2;
  const y = h * 0.7;

  ctx.strokeText(text, x, y);
  ctx.fillText(text, x, y);

  ctx.restore();
}
