// Server-render smoke test: every page renders without throwing, and the DEMO cabinet is labelled.
import { describe, expect, it } from "vitest";
import { createElement as h, type ReactElement } from "react";
import { renderToString } from "react-dom/server";
import { I18nProvider } from "../src/lib/i18n";
import { Lobby } from "../src/ui/pages/Lobby";
import { Proof } from "../src/ui/pages/Proof";
import { About } from "../src/ui/pages/About";
import { CabinetPage } from "../src/ui/pages/Cabinet";
import { ReplayPage } from "../src/ui/pages/ReplayView";
import { cabinets } from "../src/cabinets";
import { replayToFragment } from "../src/engine/replay";

const render = (el: ReactElement) => renderToString(h(I18nProvider, null, el));

describe("pages render", () => {
  const def = cabinets.find((c) => c.demo)!;
  it("lobby, proof, about", () => {
    expect(render(h(Lobby))).toContain("DEMO");
    expect(render(h(Proof))).toContain("0xf51fb89babe6280b6a6Dc698e38B34909076DC2E");
    expect(render(h(About)).length).toBeGreaterThan(200);
  });
  it("cabinet + replay", () => {
    expect(render(h(CabinetPage, { def, seedParam: "42" }))).toContain("DEMO");
    expect(render(h(ReplayPage, { def, fragment: replayToFragment({ seed: 42, log: [1, 2, 4, 0, 0, 4] }) }))).toContain("Seed 42");
    expect(render(h(ReplayPage, { def, fragment: "zz" }))).toContain("could not be decoded");
  });
});
