import { afterEach, expect, it, vi } from "vitest";
import { cabinetById } from "../src/cabinets";
import { LANDING } from "../src/lib/i18n.landing";
import { LandingScene } from "../src/ui/landing/scene";

afterEach(() => vi.unstubAllGlobals());

it("reduced motion does not start an autoplay timer or animation frame loop", () => {
  // MOCK browser scheduling; the machines still execute the real cabinet circuits.
  const interval = vi.fn(() => 1);
  const raf = vi.fn(() => 2);
  vi.stubGlobal("window", { setInterval: interval });
  vi.stubGlobal("document", { hidden: false });
  vi.stubGlobal("addEventListener", vi.fn());
  vi.stubGlobal("removeEventListener", vi.fn());
  vi.stubGlobal("requestAnimationFrame", raf);
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  vi.stubGlobal("clearInterval", vi.fn());
  vi.stubGlobal("IntersectionObserver", undefined);
  const scene = new LandingScene({}, cabinetById("bit-rain")!, cabinetById("carry")!, LANDING.en, true);
  try {
    scene.mount();
    expect(interval).not.toHaveBeenCalled();
    expect(raf).not.toHaveBeenCalled();
  } finally {
    scene.unmount();
  }
});
