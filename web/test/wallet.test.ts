import { afterEach, describe, expect, it } from "vitest";
import { isMobile, okxDeepLink, toWalletError, WalletError, WalletStore } from "../src/engine/wallet";
import { FakeProvider, FakeWindow, HUB, memKV, PLAYER } from "./helpers/fakeHub";

const CHAIN = { id: 196, name: "X Layer", rpc: "https://rpc.xlayer.tech", explorer: "https://x" };
const OTHER = "0x4444444444444444444444444444444444444444" as const;
const open: WalletStore[] = [];
function make(win: FakeWindow, kv = memKV(), guard?: (b: string) => void) {
  const s = new WalletStore(win, CHAIN, kv, guard);
  open.push(s);
  s.start();
  return s;
}
afterEach(() => open.splice(0).forEach((s) => s.stop()));
const announce = (win: FakeWindow, rdns: string, provider: unknown) =>
  win.dispatchEvent(Object.assign(new Event("eip6963:announceProvider"), { detail: { info: { rdns, name: rdns, uuid: rdns }, provider } }));
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("discovery", () => {
  it("no provider: status none, connect reports notInstalled", async () => {
    const s = make(new FakeWindow());
    expect(s.getState().status).toBe("none");
    await expect(s.connect()).rejects.toMatchObject({ code: "notInstalled" });
    expect(s.getState().error).toBe("notInstalled");
  });
  it("OKX comes first whatever the announcement order, and is not listed twice", () => {
    const win = new FakeWindow();
    const okx = new FakeProvider(null);
    win.okxwallet = okx;
    win.ethereum = okx;
    const s = make(win);
    announce(win, "io.metamask", new FakeProvider(null));
    announce(win, "com.okex.wallet", okx);
    expect(s.getState().options.map((o) => [o.id, o.isOkx])).toEqual([["com.okex.wallet", true], ["io.metamask", false]]);
  });
  it("other injected wallets are a fallback; junk announcements are ignored", () => {
    const win = new FakeWindow();
    const s = make(win);
    announce(win, "bad", {});
    announce(win, "bad2", null);
    expect(s.getState().status).toBe("none");
    announce(win, "io.metamask", new FakeProvider(null));
    expect(s.getState()).toMatchObject({ status: "disconnected" });
  });
  it("late injection (ethereum#initialized) is picked up", () => {
    const win = new FakeWindow();
    const s = make(win);
    win.ethereum = new FakeProvider(null);
    win.dispatchEvent(new Event("ethereum#initialized"));
    expect(s.getState().options).toHaveLength(1);
  });
});

describe("connect", () => {
  it("connects; a rejection is reported and leaves it disconnected", async () => {
    const win = new FakeWindow();
    const w = new FakeProvider(null);
    win.okxwallet = w;
    const s = make(win);
    w.connectError = { code: 4001, message: "User rejected" };
    await expect(s.connect()).rejects.toMatchObject({ code: "rejected" });
    expect(s.getState()).toMatchObject({ status: "disconnected", error: "rejected", account: null });
    w.connectError = { code: -32002, message: "already pending" };
    await expect(s.connect()).rejects.toMatchObject({ code: "pending" });
    w.connectError = null;
    expect(await s.connect()).toBe(PLAYER);
    expect(s.getState()).toMatchObject({ status: "connected", account: PLAYER, chainId: 196, wrongNetwork: false, error: null });
  });
  it("restores silently with eth_accounts, never a prompt; not after an explicit disconnect", async () => {
    const kv = memKV();
    const win = new FakeWindow();
    win.okxwallet = new FakeProvider(null);
    const a = make(win, kv);
    await a.connect();
    a.stop();
    const w = new FakeProvider(null);
    const win2 = new FakeWindow();
    win2.okxwallet = w;
    const b = make(win2, kv);
    await tick();
    expect(b.getState().status).toBe("connected");
    expect(w.log).not.toContain("eth_requestAccounts");
    b.disconnect();
    const win3 = new FakeWindow();
    win3.okxwallet = new FakeProvider(null);
    const c = make(win3, kv);
    await tick();
    expect(c.getState().status).toBe("disconnected");
  });
  it("follows account and chain changes; no accounts = disconnected; listeners are removed", async () => {
    const win = new FakeWindow();
    const w = new FakeProvider(null);
    win.okxwallet = w;
    const s = make(win);
    await s.connect();
    w.emit("accountsChanged", [OTHER]);
    expect(s.getState().account).toBe(OTHER);
    w.emit("chainChanged", "0x1");
    expect(s.getState()).toMatchObject({ chainId: 1, wrongNetwork: true });
    w.emit("chainChanged", "0xc4");
    expect(s.getState().wrongNetwork).toBe(false);
    w.emit("accountsChanged", []);
    expect(s.getState()).toMatchObject({ status: "disconnected", account: null });
    expect(w.listenerCount()).toBe(0);
  });
  it("refresh() covers in-app browsers that emit no events", async () => {
    const win = new FakeWindow();
    const w = new FakeProvider(null);
    win.okxwallet = w;
    const s = make(win);
    await s.connect();
    w.accounts = [OTHER];
    w.chainId = 1;
    await s.refresh();
    expect(s.getState()).toMatchObject({ account: OTHER, wrongNetwork: true });
  });
});

describe("network", () => {
  const connected = async (o: ConstructorParameters<typeof FakeProvider>[1]) => {
    const win = new FakeWindow();
    const w = new FakeProvider(null, o);
    win.okxwallet = w;
    const s = make(win);
    await s.connect();
    return { s, w };
  };
  it("switches when the wallet knows the chain", async () => {
    const { s, w } = await connected({ chainId: 1 });
    expect(s.getState().wrongNetwork).toBe(true);
    await s.ensureChain();
    expect(s.getState()).toMatchObject({ chainId: 196, wrongNetwork: false, switching: false });
    expect(w.log).not.toContain("wallet_addEthereumChain");
  });
  it("adds the chain on 4902, then switches", async () => {
    const { s, w } = await connected({ chainId: 1, knowsChain: false });
    await s.ensureChain();
    expect(w.log.filter((m) => m.startsWith("wallet_"))).toEqual(["wallet_switchEthereumChain", "wallet_addEthereumChain", "wallet_switchEthereumChain"]);
    expect(s.getState().wrongNetwork).toBe(false);
  });
  it("a rejected switch is reported and does not try to add", async () => {
    const { s, w } = await connected({ chainId: 1 });
    w.switchError = { code: 4001, message: "User rejected" };
    await expect(s.ensureChain()).rejects.toMatchObject({ code: "rejected" });
    expect(w.log).not.toContain("wallet_addEthereumChain");
    expect(s.getState()).toMatchObject({ wrongNetwork: true, switching: false, error: "rejected" });
  });
  it("a wallet that says yes but stays elsewhere is wrongNetwork", async () => {
    const { s, w } = await connected({ chainId: 1 });
    w.request = new Proxy(w.request, {
      apply: (f, me, a: [{ method: string }]) => (a[0].method === "wallet_switchEthereumChain" ? Promise.resolve(null) : Reflect.apply(f, me, a)),
    });
    await expect(s.ensureChain()).rejects.toMatchObject({ code: "wrongNetwork" });
  });
});

describe("send", () => {
  const tx = { from: PLAYER, to: HUB, data: "0x3ccfd60b" as const, value: 5n };
  const connected = async (guard?: (b: string) => void) => {
    const win = new FakeWindow();
    const w = new FakeProvider(null);
    win.okxwallet = w;
    const s = make(win, memKV(), guard);
    await s.connect();
    return { s, w };
  };
  it("refuses another account or chain, even if no event told us", async () => {
    const { s, w } = await connected();
    w.accounts = [OTHER];
    await expect(s.send(tx)).rejects.toMatchObject({ code: "accountChanged" });
    w.accounts = [PLAYER];
    w.chainId = 1;
    await expect(s.send(tx)).rejects.toMatchObject({ code: "wrongNetwork" });
    expect(w.log).not.toContain("eth_sendTransaction");
    expect(s.getState().wrongNetwork).toBe(true);
  });
  it("maps wallet errors", async () => {
    const { s, w } = await connected();
    w.behaviour = "reject";
    await expect(s.send(tx)).rejects.toMatchObject({ code: "rejected" });
    w.behaviour = "throwFunds";
    await expect(s.send(tx)).rejects.toMatchObject({ code: "insufficientFunds" });
  });
  it("the guard runs before the wallet sees anything", async () => {
    const { s, w } = await connected(() => {
      throw new Error("leak");
    });
    const n = w.log.length;
    await expect(s.send(tx)).rejects.toThrow("leak");
    expect(w.log.length).toBe(n);
  });
  it("sends the chain id with the transaction", async () => {
    const { s, w } = await connected();
    w.behaviour = "pendingForever";
    const seen: unknown[] = [];
    w.request = new Proxy(w.request, {
      apply: (f, me, a: [{ method: string; params?: unknown[] }]) => (a[0].method === "eth_sendTransaction" && seen.push(a[0].params![0]), Reflect.apply(f, me, a)),
    });
    await s.send(tx);
    expect(seen[0]).toEqual({ from: PLAYER, to: HUB, data: "0x3ccfd60b", value: "0x5", chainId: "0xc4" });
  });
});

describe("errors and mobile", () => {
  it("toWalletError", () => {
    expect(toWalletError({ code: 4900 }).code).toBe("disconnected");
    expect(toWalletError({ cause: { code: 4001 } }).code).toBe("rejected");
    expect(toWalletError({ message: "MetaMask Tx Signature: User denied transaction signature." }).code).toBe("rejected");
    expect(toWalletError(new Error("boom")).code).toBe("failed");
    expect(toWalletError(new WalletError("pending", "x")).code).toBe("pending");
  });
  it("mobile detection", () => {
    expect(isMobile("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)")).toBe(true);
    expect(isMobile("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe(false);
  });
  it("deep link keeps the page, and never a replay", () => {
    const at = (hash: string) => decodeURIComponent(decodeURIComponent(okxDeepLink({ origin: "https://a.b", pathname: "/", hash })));
    expect(at("#/tournament/3/play")).toBe("https://web3.okx.com/download?deeplink=okx://wallet/dapp/url?dappUrl=https://a.b/#/tournament/3/play");
    expect(at("#/replay/carry/AQB7AAEP")).toMatch(/dappUrl=https:\/\/a\.b\/#\/$/);
    expect(at("#/cabinet/carry?seed=5&x=AQB7AAEP")).toMatch(/#\/cabinet\/carry$/);
  });
});
