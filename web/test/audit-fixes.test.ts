/** Regression tests for the 2026-12-05 pre-launch audit fixes. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { LeakGuard } from "../src/engine/leak";
import { packInputLog } from "../src/engine/replay";
import { typingTarget } from "../src/engine/input";
import { PROMPT_TIMEOUT_MS, WalletStore } from "../src/engine/wallet";
import { lintCabinet } from "../src/ui/pages/Create";
import { translate } from "../src/lib/i18n";
import br from "../src/cabinets/bit-rain.json";
import { FakeWindow, memKV } from "./helpers/fakeHub";

const hex = (b: Uint8Array) => ("0x" + Buffer.from(b).toString("hex")) as `0x${string}`;
// An ABI body with the shapes that caused the false positive: small numbers next to long zero runs.
const BODY = JSON.stringify({ data: "0x" + "0".repeat(63) + "1" + "0".repeat(64) + "0".repeat(62) + "20" + "0".repeat(64) });

describe("LeakGuard (webflow-2)", () => {
  it("a run with one press at its start or end does not block ordinary reads", () => {
    for (const n of [20, 64, 140, 270])
      for (const at of [0, 1, n - 2, n - 1]) {
        const log = new Array(n).fill(0);
        log[at] = 1;
        const g = new LeakGuard();
        g.protect("s", { inputsPacked: hex(packInputLog(log)), nTicks: n });
        expect(() => g.check(BODY)).not.toThrow();
      }
  });
  it("a played run is still caught in any outgoing body, and the salt always is", () => {
    const log = Array.from({ length: 200 }, (_, t) => (t * 7) % 5);
    const packed = hex(packInputLog(log));
    const salt = ("0x" + "ab".repeat(32)) as `0x${string}`;
    const g = new LeakGuard();
    g.protect("s", { inputsPacked: packed, nTicks: 200, salt });
    expect(() => g.check(JSON.stringify({ data: "0xdeadbeef" + packed.slice(2) }))).toThrow();
    expect(() => g.check(JSON.stringify({ data: salt }))).toThrow();
    const idle = new LeakGuard();
    idle.protect("s", { inputsPacked: hex(packInputLog(new Array(100).fill(0))), nTicks: 100, salt });
    expect(() => idle.check(JSON.stringify({ data: salt }))).toThrow();
  });
});

describe("game keys (ux-6)", () => {
  it("keys typed in a field or a sheet over the game are not game input", () => {
    const el = (closest: string | null) => ({ closest: () => closest }) as unknown as EventTarget;
    expect(typingTarget(el("input"))).toBe(true);
    expect(typingTarget(el(null))).toBe(false);
    expect(typingTarget(null)).toBe(false);
    expect(typingTarget({} as EventTarget)).toBe(false); // window: no closest()
  });
});

describe("wallet prompt timeout (ux-4)", () => {
  afterEach(() => vi.useRealTimers());
  it("a connect prompt that never answers resets after the timeout so Connect works again", async () => {
    vi.useFakeTimers();
    const win = new FakeWindow();
    win.ethereum = { request: () => new Promise(() => {}), on() {}, removeListener() {} };
    const s = new WalletStore(win, { id: 196, name: "X Layer", rpc: "https://x", explorer: "https://x" }, memKV());
    s.start();
    const p = s.connect();
    const caught = expect(p).rejects.toMatchObject({ code: "pending" });
    expect(s.getState().status).toBe("connecting");
    await vi.advanceTimersByTimeAsync(PROMPT_TIMEOUT_MS + 1);
    await caught;
    expect(s.getState().status).toBe("disconnected");
    s.stop();
  });
});

describe("Create lints (ux-14)", () => {
  it("each line has an EN/中文 key; the English text is unchanged", () => {
    const r = lintCabinet({ ...br, maxTicks: 5000 });
    for (const l of r.lints) {
      expect(l.text).toBe(translate("en", l.key, l.vars));
      expect(translate("zh", l.key, l.vars)).not.toBe(l.text);
    }
    expect(r.lints.some((l) => !l.ok && /5000/.test(l.text))).toBe(true);
  });
});
