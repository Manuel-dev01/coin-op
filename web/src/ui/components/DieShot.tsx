import { useEffect, useMemo, useRef } from "react";
import type { Circuit } from "@coin-op/sim";
import { drawDieShot, layoutDie, litCount, type DieLayout } from "../../engine/dieshot";
import { dieThemeFromCss, fitCanvas } from "../../lib/dom";
import { useI18n } from "../../lib/i18n";

/** Canvas view of every gate, lit by `signals`. Layout is computed once per circuit. */
export function DieShot({ circuit, signals }: { circuit: Circuit; signals: ArrayLike<number> }) {
  const { t } = useI18n();
  const layout: DieLayout = useMemo(() => layoutDie(circuit), [circuit]);
  const canvas = useRef<HTMLCanvasElement>(null);
  const sigRef = useRef(signals);
  sigRef.current = signals;

  const paint = () => {
    const cv = canvas.current;
    const ctx = cv?.getContext("2d");
    if (!cv || !ctx) return;
    // portrait phones get a taller die so columns are not squashed
    const { w, h } = fitCanvas(cv, cv.getBoundingClientRect().width < 520 ? 1.15 : 0.75);
    drawDieShot(ctx, layout, sigRef.current, dieThemeFromCss(), w, h);
  };
  useEffect(paint);
  useEffect(() => {
    const cv = canvas.current;
    if (!cv || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => paint());
    ro.observe(cv);
    return () => ro.disconnect();
  }, [layout]);

  const { lit, total } = litCount(layout, signals);
  return (
    <div>
      <div className="die">
        <canvas ref={canvas} aria-label="die shot" />
      </div>
      <div className="legend">
        <span><i style={{ background: "var(--die-nand-on)" }} />{t("replay.legendNand")} {layout.counts.nand}</span>
        <span><i style={{ background: "var(--die-latch-on)" }} />{t("replay.legendLatch")} {layout.counts.latch}</span>
        <span><i style={{ background: "var(--die-io-on)" }} />{t("replay.legendIo")}</span>
        <span>{t("replay.lit", { lit, total })}</span>
      </div>
    </div>
  );
}
