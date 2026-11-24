import { useEffect, useMemo, useRef } from "react";
import { circuitFor, type CabinetDef } from "../../engine/cabinet";
import { startLoop } from "../../engine/loop";
import { Machine } from "../../engine/machine";
import { reducedMotion } from "../../lib/dom";
import { FrameScreen, type FrameScreenHandle } from "./FrameScreen";

/** The real chip in the real simulator, with random buttons. With reduced motion it shows one still frame. */
export function Attract({ def }: { def: CabinetDef }) {
  const screen = useRef<FrameScreenHandle>(null);
  const circuit = useMemo(() => circuitFor(def), [def]);
  useEffect(() => {
    let m = new Machine(circuit, def.maxTicks, 0x1234);
    const buttons = () => (Math.random() < 0.5 ? 0 : 1 << Math.floor(Math.random() * 3));
    if (reducedMotion()) {
      for (let i = 0; i < 24; i++) m.tick(0);
      screen.current?.draw(m.out.frame, 0);
      return;
    }
    screen.current?.draw(m.out.frame, 0);
    const h = startLoop({
      hz: def.tickHz,
      onTick: () => {
        m.tick(buttons());
        if (m.finished) m = new Machine(circuit, def.maxTicks, Math.floor(Math.random() * 65536));
        screen.current?.draw(m.out.frame, 0);
      },
      onFrame: () => {},
    });
    return () => h.stop();
  }, [circuit, def]);
  return <FrameScreen ref={screen} def={def} />;
}
