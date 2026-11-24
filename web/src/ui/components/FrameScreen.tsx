import { forwardRef, useEffect, useImperativeHandle, useRef, type ReactNode } from "react";
import { drawFrame } from "../../engine/render";
import type { CabinetDef } from "../../engine/cabinet";
import { cssVar, fitCanvas, reducedMotion } from "../../lib/dom";

export type FrameScreenHandle = { draw: (frame: ArrayLike<number>, alpha?: number) => void };

/** The 8x8 CAB-1 screen. Imperative draw() so the rAF loop can paint without React re-renders. */
export const FrameScreen = forwardRef<FrameScreenHandle, { def: CabinetDef; frame?: ArrayLike<number>; children?: ReactNode }>(
  function FrameScreen({ def, frame, children }, ref) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const last = useRef<ArrayLike<number>>(frame ?? new Uint8Array(64));
    const draw = (f: ArrayLike<number>, alpha = 0) => {
      const cv = canvas.current;
      if (!cv) return;
      last.current = f;
      const { w } = fitCanvas(cv, 1);
      const ctx = cv.getContext("2d");
      if (!ctx) return;
      drawFrame(ctx, f, { ...def.palette, bg: cssVar("--c-frame-bg", "#020403") }, w, reducedMotion() ? 0 : 1 - 0.3 * alpha);
    };
    useImperativeHandle(ref, () => ({ draw }));
    useEffect(() => {
      if (frame) draw(frame);
    });
    useEffect(() => {
      const on = () => draw(last.current);
      window.addEventListener("resize", on);
      return () => window.removeEventListener("resize", on);
    }, []);
    return (
      <div className="screen">
        <canvas ref={canvas} aria-label="8x8 cabinet screen" />
        {children}
      </div>
    );
  },
);
