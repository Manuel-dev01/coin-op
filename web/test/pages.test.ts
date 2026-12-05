// Server-render smoke test: every page renders without throwing, and the DEMO cabinet is labelled.
import { describe, expect, it, vi } from "vitest";
import { createElement as h, type ReactElement } from "react";
import { renderToString } from "react-dom/server";
// These screens are tested in their "not live" state; the mainnet deployment is covered in tapesend-flow.test.ts.
vi.mock("../src/lib/deployment", () => ({ deployment: () => null }));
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

describe("launch screens (App 1-3 designs)", async () => {
  const { CabinetInfo } = await import("../src/ui/pages/Cabinet");
  const { DICT } = await import("../src/lib/i18n");
  const { circuitFor } = await import("../src/engine/cabinet");
  const br = cabinets.find((c) => c.id === "bit-rain")!;
  const ca = cabinets.find((c) => c.id === "carry")!;
  it("cabinet facts come from the bundled netlist and config", () => {
    for (const d of [br, ca]) {
      const info = circuitFor(d).info;
      const html = render(h(CabinetInfo, { def: d }));
      expect(html).toContain(`${info.gateCount - info.nState} NAND`);
      expect(html).toContain(`${info.nState} LATCH`);
      expect(html).toContain(`#${d.onchain!.circuitId}`);
      expect(html).toContain(DICT.en["common.soon"]); // tournament entry is not offered at launch
    }
  });
  it("lobby says tournaments are coming soon and shows no sample numbers", () => {
    const html = render(h(Lobby));
    expect(html).toContain(DICT.en["t.notLive"]);
    expect(html).not.toMatch(/SAMPLE|— USDT|—h —m/);
    expect(html).toContain("#/cabinet/bit-rain");
  });
  it("play screen starts in the ready state, practice only, no game-over sheet", () => {
    const html = render(h(CabinetPage, { def: br, seedParam: "4660" }));
    expect(html).toContain(DICT.en["play.practiceBanner"]);
    expect(html).toContain(DICT.en["play.hintStart"]);
    expect(html).not.toContain('role="dialog"');
  });
  it("a replay says it was re-run locally, never verified on chain", () => {
    const html = render(h(ReplayPage, { def: br, fragment: replayToFragment({ seed: 4660, log: [1, 2, 0, 0] }) }));
    expect(html).toContain(DICT.en["replay.rerun"]);
    expect(html).not.toMatch(/VERIFIED/);
  });
});
