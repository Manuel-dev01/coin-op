/** Canvas renderer for the CAB-1 8x8 frame. Colours come from the cabinet palette. */
export type FramePalette = { on: string; off: string; glow: string; bg: string; invert?: boolean };

export function drawFrame(ctx: CanvasRenderingContext2D, frame: ArrayLike<number>, p: FramePalette, size: number, glow = 1) {
  const n = 8;
  const gap = size * 0.02;
  const cell = (size - gap * (n + 1)) / n;
  ctx.shadowBlur = 0;
  ctx.fillStyle = p.bg;
  ctx.fillRect(0, 0, size, size);
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++) {
      const on = !!frame[r * n + c];
      ctx.fillStyle = on ? p.on : p.off;
      ctx.shadowColor = p.glow;
      ctx.shadowBlur = on !== !!p.invert ? cell * 0.6 * glow : 0;
      ctx.fillRect(gap + c * (cell + gap), gap + r * (cell + gap), cell, cell);
    }
  ctx.shadowBlur = 0;
}
