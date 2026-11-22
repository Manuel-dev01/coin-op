/**
 * Fixed-timestep loop: the simulation ticks at exactly `hz` (catching up after small hitches), while drawing
 * happens on requestAnimationFrame with alpha = progress into the next tick (for glow/interpolation).
 */
export type LoopHandle = { stop: () => void };

export function startLoop(opts: { hz: number; onTick: () => boolean | void; onFrame: (alpha: number) => void; maxCatchUp?: number }): LoopHandle {
  const dt = 1000 / opts.hz;
  const maxCatchUp = opts.maxCatchUp ?? 3;
  let acc = 0;
  let last = performance.now();
  let raf = 0;
  let running = true;
  const frame = (now: number) => {
    if (!running) return;
    acc += Math.min(now - last, dt * (maxCatchUp + 1));
    last = now;
    let n = 0;
    while (acc >= dt && n < maxCatchUp) {
      acc -= dt;
      n++;
      if (opts.onTick() === false) {
        running = false;
        opts.onFrame(0);
        return;
      }
    }
    if (n === maxCatchUp) acc = Math.min(acc, dt);
    opts.onFrame(acc / dt);
    raf = requestAnimationFrame(frame);
  };
  // Pause-safe: a hidden tab stops rAF; on return we do not fast-forward through the gap.
  const onVis = () => {
    if (!document.hidden) last = performance.now();
  };
  document.addEventListener("visibilitychange", onVis);
  raf = requestAnimationFrame(frame);
  return {
    stop() {
      running = false;
      cancelAnimationFrame(raf);
      document.removeEventListener("visibilitychange", onVis);
    },
  };
}
