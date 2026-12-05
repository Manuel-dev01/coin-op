// Screens: every state renders in both languages, texts exist for every code, and before the close nothing on a
// tournament screen (text, link or attribute) contains the run.
import { readdirSync, readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement as h, type ReactElement } from "react";
import { renderToString } from "react-dom/server";
// These screens are tested in their "not live" state; the mainnet deployment is covered in tapesend-flow.test.ts.
vi.mock("../src/lib/deployment", () => ({ deployment: () => null }));
import { hexToBytes } from "@coin-op/sim";
import { DICT, I18nProvider } from "../src/lib/i18n";
import { duration, formatUnits, windowText } from "../src/lib/format";
import { seedFor } from "../src/engine/chain";
import { buildRun, ClaimVault, newSalt } from "../src/engine/claim";
import { circuitFor } from "../src/engine/cabinet";
import { ClaimFlow } from "../src/engine/claimFlow";
import { canShare, LeakGuard, SeedBook } from "../src/engine/leak";
import { packInputLog, replayToFragment } from "../src/engine/replay";
import { derivePlayer, NATIVE, phaseOf, ZERO_HASH, type Tournament } from "../src/engine/tournament";
import { cabinets } from "../src/cabinets";
import { backupText, uiError, type TournamentCtx } from "../src/lib/arena";
import { FlowError } from "../src/engine/claimFlow";
import { WalletError } from "../src/engine/wallet";
import { ClaimPanel, CreditPanel, Leaderboard } from "../src/ui/components/Claim";
import { parseTid, TournamentsPage, TournamentPage, TournamentPlayPage, MePage } from "../src/ui/pages/Tournaments";
import { Landing } from "../src/ui/pages/Landing";
import { Lobby } from "../src/ui/pages/Lobby";
import { CabinetPage } from "../src/ui/pages/Cabinet";
import { WalletSheet } from "../src/ui/components/WalletSheet";
import { HUB, memKV, PLAYER } from "./helpers/fakeHub";

const render = (el: ReactElement) => renderToString(h(I18nProvider, null, el));
const def = cabinets.find((c) => c.id === "carry")!;
const circuit = circuitFor(def);
const SEED = 1234;
const END = 2000n;
const log = Array.from({ length: def.maxTicks }, (_, i) => (i % 7 === 3 ? 4 : i % 5 === 0 ? 1 : 0));
const run = buildRun(circuit, def.maxTicks, SEED, log);
const reveal = { ...run, salt: newSalt() };
const scope = { chainId: 196, hub: HUB, tid: 7n, player: PLAYER };
const fragment = replayToFragment({ seed: SEED, log: log.slice(0, run.nTicks) });
const secrets = [reveal.salt.slice(2), run.inputsPacked.slice(2), fragment, ...run.checkpoints.map((c) => c.slice(2))];

const t0: Tournament = {
  tid: 7n, cabinetId: 1n, token: NATIVE, sponsor: HUB, creator: HUB, platform: HUB, pool: 10n ** 18n, paidOut: 0n, start: 1000n, end: END,
  revealWindow: 600, bond: 10n ** 15n, perPlayerSeed: false, seeded: true, finalized: false, creatorBps: 1000, platformBps: 500,
  maxTicks: def.maxTicks, tournamentSeed: ZERO_HASH,
};
function ctxAt(now: bigint, o: { revealed?: boolean; finalized?: boolean; paid?: boolean | null; invalid?: boolean; hasRun?: boolean; credit?: bigint } = {}): TournamentCtx {
  const vault = new ClaimVault(memKV());
  const hash = vault.save(scope, reveal);
  if (o.hasRun === false) vault.list = () => [];
  const flow = new ClaimFlow({ reader: { addr: { chainId: 196, hub: HUB, engine: HUB } } as never, vault, guard: new LeakGuard() });
  const claim = { id: 3n, tid: 7n, player: PLAYER, score: run.score, nTicks: run.nTicks, status: 1, blockNumber: 1n, commitSeq: 1, bond: 0n };
  const t = { ...t0, finalized: !!o.finalized };
  const legs = o.paid == null ? [] : [{ to: PLAYER, amount: 5n * 10n ** 17n, kind: 0, claimId: 3n, paid: o.paid }];
  const pl = {
    address: PLAYER, entered: true, seed: SEED, credit: o.credit ?? 0n,
    commitment: { hash, bond: o.revealed ? 0n : t.bond, seq: 1, revealed: !!o.revealed },
    claimId: o.revealed && !o.invalid ? 3n : 0n, claim: o.revealed && !o.invalid ? claim : null,
  };
  const view = {
    t, timestamp: now, prizeBps: [5000], entrants: 4, commits: 3, claims: o.revealed ? 1 : 0, legs, sharedSeed: SEED,
    leaderboard: now > END ? (o.revealed ? [{ rank: 1, claim }] : []) : null, player: pl, token: { address: NATIVE, symbol: "OKB", decimals: 18 },
    cabinet: { cabinetId: 1n, processor: HUB, circuitId: 3n, container: HUB, creator: HUB, nState: 27, gateCount: 277, maxTicks: 270, tickHz: 6, siteName: "" },
  };
  const myRun = flow.findRun(scope, hash);
  return {
    a: { reader: { addr: { chainId: 196, hub: HUB, engine: HUB } }, vault, flow, attempts: null, local: false } as never,
    view, now, phase: phaseOf(t, now, legs), player: derivePlayer(t, pl, legs, now), account: PLAYER, scope, def, myRun,
    // as lib/arena.ts computes it
    myReplay: canShare({ kind: "tournament", end: END }, now, new SeedBook(null)) && myRun ? fragment : null,
    refresh: async () => {},
  };
}

beforeEach(() => {
  vi.unstubAllGlobals();
});

describe("no leaks on screen before the close", () => {
  it.each([1500n, END])("at %s: no share link, replay link, log or salt", (now) => {
    const ctx = ctxAt(now);
    expect(ctx.player!.kind).toBe("committed");
    const html = render(h(ClaimPanel, { ctx })) + render(h(Leaderboard, { ctx }));
    for (const s of secrets) expect(html).not.toContain(s);
    expect(html).not.toContain("#/replay");
    expect(html).not.toContain(`score</th>`);
    expect(html).toContain(DICT.en["claim.noShare"]);
    expect(html).toContain("4 entered, 3 committed");
    // the backup exists (so the search above is meaningful) but is only handed to the player
    expect(backupText(ctx)!.text).toContain(reveal.salt);
  });
  it("after the close the player's own replay link appears", () => {
    const html = render(h(ClaimPanel, { ctx: ctxAt(END + 1n) }));
    expect(html).toContain(`#/replay/carry/${fragment}`);
  });
});

describe("claim states render, in both languages", () => {
  const CD = END + 600n + 1800n;
  const cases: [string, TournamentCtx, string][] = [
    ["committed", ctxAt(1500n), "claim.committed"],
    ["committed elsewhere", ctxAt(1500n, { hasRun: false }), "claim.notHere"],
    ["revealOpen", ctxAt(END + 1n), "claimT.revealOpen"],
    ["revealOpen without the run", ctxAt(END + 1n, { hasRun: false }), "backup.import"],
    ["missedReveal", ctxAt(END + 601n), "claim.missed"],
    ["revealed", ctxAt(END + 601n, { revealed: true }), "claimT.revealed"],
    ["invalidated", ctxAt(END + 601n, { revealed: true, invalid: true }), "claim.invalid"],
    ["awaitingFinalize", ctxAt(CD + 1n, { revealed: true }), "claim.finalize"],
    ["notRanked", ctxAt(CD + 1n, { revealed: true, finalized: true }), ""],
    ["won", ctxAt(CD + 1n, { revealed: true, finalized: true, paid: false }), "claim.settle"],
    ["paid", ctxAt(CD + 1n, { revealed: true, finalized: true, paid: true }), "claim.paidHead"],
  ];
  it.each(cases)("%s", (name, ctx, key) => {
    expect(ctx.player!.kind).toBe(name.split(" ")[0]);
    const plain = (s: string) => s.replace(/&#x27;/g, "'");
    for (const lang of ["en", "zh"] as const) {
      vi.stubGlobal("localStorage", { getItem: () => lang, setItem() {} });
      const html = plain(render(h(ClaimPanel, { ctx })) + render(h(Leaderboard, { ctx })) + render(h(CreditPanel, { ctx })));
      if (key) expect(html).toContain(DICT[lang][key as keyof typeof DICT.en]);
      expect(html).not.toMatch(/\{\w+\}/);
    }
  });
  it("claims are marked unverified exactly until the challenge deadline", () => {
    const at = (now: bigint) => render(h(Leaderboard, { ctx: ctxAt(now, { revealed: true }) }));
    expect(at(CD)).toContain(DICT.en["lb.unverified"]);
    expect(at(CD + 1n)).not.toContain(DICT.en["lb.unverified"]);
  });
  it("import and reveal button depend on the run being here", () => {
    expect(render(h(ClaimPanel, { ctx: ctxAt(END + 1n) }))).not.toContain("<textarea");
    expect(render(h(ClaimPanel, { ctx: ctxAt(END + 1n, { hasRun: false }) }))).toContain("<textarea");
  });
  it("credit is shown exactly", () => {
    expect(render(h(CreditPanel, { ctx: ctxAt(1500n, { credit: 1_500_000_000_000_000n }) }))).toContain("0.0015 OKB");
  });
});

describe("without a deployment", () => {
  it("tournament screens say they are not live and show no numbers", () => {
    const noop = () => {};
    for (const el of [h(TournamentsPage), h(TournamentPage, { id: "1", onConnect: noop }), h(TournamentPlayPage, { id: "1", onConnect: noop })])
      expect(render(el)).toContain(DICT.en["t.notLive"]);
    expect(render(h(MePage, { onConnect: noop }))).toContain(DICT.en["me.launchBody"]);
    expect(render(h(Lobby))).toContain(DICT.en["t.notLive"]);
    expect(render(h(Landing))).toContain(DICT.en["t.notLiveBody"]);
    expect(render(h(CabinetPage, { def, seedParam: "5" }))).toContain("CARRY");
    expect(render(h(WalletSheet, { onClose: noop }))).toContain(DICT.en["wallet.notInstalledTitle"].replace("'", "&#x27;"));
  });
  it("no design sample data reached the source", () => {
    const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${d}/${e.name}`) : [`${d}/${e.name}`]));
    const src = files("src").filter((f) => /\.(tsx?|css)$/.test(f)).map((f) => readFileSync(f, "utf8")).join("\n");
    expect(src).not.toMatch(/SAMPLE DATA|0x7a3f|0x3f9c|0x91d0|0x0c77|7Kq2|support\.js/);
    expect(src).not.toMatch(/fonts\.googleapis|fonts\.gstatic/);
    expect(readFileSync("index.html", "utf8")).not.toMatch(/(src|href)="https?:/);
  });
});

describe("texts", () => {
  const has = (k: string) => k in DICT.en;
  it("exist for every code the engine can return", () => {
    const codes = (file: string, type: string) => {
      const src = readFileSync(`src/engine/${file}`, "utf8");
      const m = src.match(new RegExp(`export type ${type} =([\\s\\S]*?);`))![1]!;
      return [...m.replace(/\/\/.*$/gm, "").matchAll(/"(\w+)"/g)].map((x) => x[1]!);
    };
    const flow = codes("claimFlow.ts", "FlowErrorCode");
    const werr = codes("wallet.ts", "WalletErrorCode");
    const phases = codes("tournament.ts", "Phase");
    const imports = codes("backup.ts", "ImportError");
    expect([flow.length, werr.length, phases.length, imports.length].every((n) => n > 4)).toBe(true);
    for (const c of flow) expect(has(`flow.${c}`), c).toBe(true);
    for (const c of werr) expect(has(`werr.${c}`), c).toBe(true);
    for (const c of phases) expect(has(`t.phase.${c}`), c).toBe(true);
    for (const c of imports) expect(has(`backup.err.${c}`), c).toBe(true);
    for (const c of ["confirmed", "unknown", "reverted", "dropped", "overwritten"]) expect(has(`tx.${c}`), c).toBe(true);
    for (const c of ["unavailable", "writeFailed", "iframe", "private"]) expect(has(`store.${c}`), c).toBe(true);
  });
  it("uiError maps errors to keys", () => {
    expect(uiError(new FlowError("closed")).key).toBe("flow.closed");
    expect(uiError(new FlowError("reverted", "x", "BadBond"))).toEqual({ key: "flow.reverted", detail: "BadBond" });
    expect(uiError(new WalletError("rejected", "x")).key).toBe("werr.rejected");
    expect(uiError(new Error("boom"))).toEqual({ key: "flow.rpc", detail: "boom" });
  });
});

describe("helpers", () => {
  it("formatUnits is exact", () => {
    expect(formatUnits(100_000_000n, 6)).toBe("100");
    expect(formatUnits(1n, 18)).toBe("0.000000000000000001");
    expect(formatUnits(1_234_500n, 6)).toBe("1.2345");
    expect(formatUnits(0n, 6)).toBe("0");
  });
  it("durations", () => {
    expect([duration(-5n), duration(0n), duration(249n), duration(3661n), duration(90_061n)]).toEqual(["0:00", "0:00", "4:09", "1h 01m", "1d 01h"]);
    expect([windowText(21600, "en"), windowText(5400, "zh")]).toEqual(["6 h", "1 小时 30 分钟"]);
  });
  it("tournament ids", () => {
    expect([parseTid("7"), parseTid("0"), parseTid("-1"), parseTid("1e3"), parseTid(undefined)]).toEqual([7n, null, null, null, null]);
  });
  it("seedFor is a u16 and depends on the player only with perPlayerSeed (value checked against seedOf in the e2e)", () => {
    const s = seedFor({ ...t0, tournamentSeed: `0x${"ab".repeat(32)}` }, null);
    expect(s).toBeGreaterThanOrEqual(0);
    expect(s).toBeLessThan(65536);
    expect(seedFor({ ...t0, perPlayerSeed: true, tournamentSeed: `0x${"ab".repeat(32)}` }, PLAYER)).not.toBe(s);
  });
  it("packing used by the leak search matches the engine", () => {
    expect(Buffer.from(packInputLog(log.slice(0, run.nTicks))).toString("hex")).toBe(Buffer.from(hexToBytes(run.inputsPacked)).toString("hex"));
  });
});
