/** React bindings for the framework-free engine. Pages use these; they contain no game logic. */
import { useEffect, useMemo, useRef, useState } from "react";
import { bindKeyboard } from "../engine/input";
import { circuitFor, type CabinetDef } from "../engine/cabinet";
import { runReplay, signalsAt, type RunResult } from "../engine/machine";
import { PlaySession, type Snapshot } from "../engine/session";
import { startLoop } from "../engine/loop";
import type { Replay } from "../engine/replay";

/** One PlaySession per (cabinet, seed); keyboard bound while mounted. */
export function usePlaySession(def: CabinetDef, seed: number, onOver?: (s: Snapshot) => void) {
  const session = useMemo(() => new PlaySession(def, circuitFor(def), seed), [def]);
  const [snap, setSnap] = useState<Snapshot>(() => session.snapshot());
  const over = useRef(onOver);
  over.current = onOver;
  useEffect(() => {
    setSnap(session.snapshot());
    let phase = session.snapshot().phase;
    const off = session.subscribe((s) => {
      setSnap(s);
      if (s.phase === "over" && phase !== "over") over.current?.(s); // exactly once per finished round
      phase = s.phase;
    });
    const unbind = bindKeyboard(session.latch);
    const unlock = () => session.sfx.unlock();
    // iOS WebKit (OKX in-app browser) only unlocks audio on touchend/click, not on pointerdown.
    const UNLOCK = ["keydown", "pointerdown", "pointerup", "touchend", "click"] as const;
    for (const e of UNLOCK) window.addEventListener(e, unlock);
    return () => {
      off();
      unbind();
      for (const e of UNLOCK) window.removeEventListener(e, unlock);
      session.dispose();
    };
  }, [session]);
  useEffect(() => {
    if (session.seed !== seed) session.load(seed);
  }, [session, seed]);
  return { session, snap };
}

/** Re-executes a replay once, then exposes a playhead (0 = reset tick) with play/pause at the cabinet's tickHz. */
export function useReplayPlayer(def: CabinetDef, replay: Replay, speed = 1) {
  const circuit = useMemo(() => circuitFor(def), [def]);
  const run: RunResult = useMemo(() => runReplay(circuit, def.maxTicks, replay.seed, replay.log, true), [circuit, def, replay]);
  const last = run.history.length - 1;
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const tRef = useRef(t);
  tRef.current = t;
  useEffect(() => {
    if (!playing) return;
    if (tRef.current >= last) setT(0);
    const h = startLoop({
      hz: def.tickHz * speed,
      onTick: () => {
        const next = Math.min(tRef.current + 1, last);
        tRef.current = next;
        setT(next);
        if (next >= last) {
          setPlaying(false);
          return false;
        }
      },
      onFrame: () => {},
    });
    return () => h.stop();
  }, [playing, last, def.tickHz, speed]);
  const rec = run.history[Math.min(t, last)]!;
  const signals = useMemo(() => signalsAt(circuit, rec), [circuit, rec]);
  return { circuit, run, t, setT: (v: number) => setT(Math.max(0, Math.min(last, v))), last, playing, setPlaying, rec, signals };
}
