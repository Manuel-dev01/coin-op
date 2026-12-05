/**
 * Injected wallets only (EIP-1193, discovered by EIP-6963 and well-known globals). OKX Wallet first, others as a
 * fallback. No WalletConnect, no remote scripts, no viem (this file is in the main bundle).
 */
import { deepLinkSafeHash } from "./leak";
import { revertData, type Hex } from "./rpc";

export type Address = `0x${string}`;
export type Eip1193 = {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
  on?(event: string, fn: (...a: never[]) => void): unknown;
  removeListener?(event: string, fn: (...a: never[]) => void): unknown;
};
export type WalletOption = { id: string; name: string; isOkx: boolean; provider: Eip1193 };
export type ChainSpec = { id: number; name: string; rpc: string; explorer: string };

export type WalletErrorCode =
  | "rejected" // the user said no (4001)
  | "pending" // a request is already open in the wallet (-32002)
  | "notInstalled"
  | "wrongNetwork" // still on another chain after asking
  | "accountChanged" // the account changed between reading and sending
  | "disconnected" // 4900 / 4901
  | "insufficientFunds"
  | "failed";
/**
 * A wallet prompt that never settles (some in-app browsers drop a dismissed prompt) would leave Connect / Switch stuck
 * until reload: give up after PROMPT_TIMEOUT_MS so the button works again. A late answer is ignored.
 */
export const PROMPT_TIMEOUT_MS = 90_000;
function answered<T>(p: Promise<T>, ms = PROMPT_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new WalletError("pending", "the wallet did not answer")), ms);
  });
  return Promise.race([p, late]).finally(() => clearTimeout(timer));
}

export class WalletError extends Error {
  constructor(readonly code: WalletErrorCode, message: string, readonly data?: Hex) {
    super(message);
  }
}

export type WalletState = {
  status: "none" | "disconnected" | "connecting" | "connected";
  options: WalletOption[];
  wallet: WalletOption | null;
  account: Address | null;
  chainId: number | null;
  /** connected, but not on our chain */
  wrongNetwork: boolean;
  switching: boolean;
  error: WalletErrorCode | null;
};

type Win = {
  okxwallet?: unknown;
  ethereum?: unknown;
  addEventListener(t: string, fn: (e: Event) => void): void;
  removeEventListener(t: string, fn: (e: Event) => void): void;
  dispatchEvent(e: Event): boolean;
};
type KV = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const REMEMBER = "coinop.wallet.v1";
/** OKX's EIP-6963 reverse-DNS name. Not confirmed from OKX docs; window.okxwallet identity is the primary check. */
const OKX_RDNS = "com.okex.wallet";
const hexChain = (id: number): Hex => `0x${id.toString(16)}`;

function isProvider(p: unknown): p is Eip1193 {
  return !!p && typeof (p as Eip1193).request === "function";
}

/** Maps the many shapes of wallet errors onto a small set. */
export function toWalletError(e: unknown): WalletError {
  if (e instanceof WalletError) return e;
  const o = (e ?? {}) as { code?: unknown; message?: unknown; data?: unknown; cause?: { code?: unknown } };
  const code = Number(o.code ?? o.cause?.code);
  const msg = typeof o.message === "string" ? o.message : String(e);
  if (code === 4001 || /user (rejected|denied|cancell?ed)|rejected by user/i.test(msg)) return new WalletError("rejected", msg);
  if (code === -32002) return new WalletError("pending", msg);
  if (code === 4900 || code === 4901) return new WalletError("disconnected", msg);
  if (/insufficient (funds|balance)/i.test(msg)) return new WalletError("insufficientFunds", msg);
  return new WalletError("failed", msg, revertData(o.data));
}

export class WalletStore {
  private state: WalletState = {
    status: "none", options: [], wallet: null, account: null, chainId: null, wrongNetwork: false, switching: false, error: null,
  };
  private listeners = new Set<() => void>();
  private bound: { provider: Eip1193; off: () => void } | null = null;
  private stopDiscovery: (() => void) | null = null;

  constructor(
    private readonly win: Win,
    readonly chain: ChainSpec,
    private readonly kv: KV | null = null,
    /** Throws if a request carries something that must not leave the browser (LeakGuard.check). */
    private readonly guard: (body: string) => void = () => {},
  ) {}

  getState = (): WalletState => this.state;
  subscribe = (fn: () => void): (() => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  private set(p: Partial<WalletState>) {
    const s = { ...this.state, ...p };
    s.wrongNetwork = s.status === "connected" && s.chainId !== null && s.chainId !== this.chain.id;
    this.state = s;
    for (const fn of this.listeners) fn();
  }

  // ---------------------------------------------------------------- discovery

  /** Start discovery and silently restore an earlier connection (eth_accounts never opens a prompt). */
  start() {
    if (this.stopDiscovery) return;
    const onAnnounce = (e: Event) => {
      const d = (e as CustomEvent).detail as { info?: { rdns?: string; name?: string; uuid?: string }; provider?: unknown } | undefined;
      if (!d || !isProvider(d.provider)) return;
      const isOkx = d.info?.rdns === OKX_RDNS || d.provider === this.win.okxwallet;
      this.addOption({ id: d.info?.rdns || d.info?.uuid || "injected", name: d.info?.name || "Wallet", isOkx, provider: d.provider });
    };
    const scan = () => {
      if (isProvider(this.win.okxwallet)) this.addOption({ id: OKX_RDNS, name: "OKX Wallet", isOkx: true, provider: this.win.okxwallet });
      const eth = this.win.ethereum;
      if (isProvider(eth)) {
        const f = eth as { isOkxWallet?: boolean; isOKExWallet?: boolean; isMetaMask?: boolean };
        const okx = !!(f.isOkxWallet || f.isOKExWallet);
        this.addOption({
          id: okx ? OKX_RDNS : "injected",
          name: okx ? "OKX Wallet" : f.isMetaMask ? "MetaMask" : "Browser wallet",
          isOkx: okx,
          provider: eth,
        });
      }
    };
    // Some in-app browsers inject after load and fire ethereum#initialized.
    this.win.addEventListener("eip6963:announceProvider", onAnnounce);
    this.win.addEventListener("ethereum#initialized", scan);
    this.win.dispatchEvent(new Event("eip6963:requestProvider"));
    scan();
    const timer = setTimeout(scan, 800);
    this.stopDiscovery = () => {
      clearTimeout(timer);
      this.win.removeEventListener("eip6963:announceProvider", onAnnounce);
      this.win.removeEventListener("ethereum#initialized", scan);
    };
  }

  stop() {
    this.stopDiscovery?.();
    this.stopDiscovery = null;
    this.bound?.off();
    this.bound = null;
  }

  private addOption(o: WalletOption) {
    const list = this.state.options;
    if (list.some((x) => x.provider === o.provider || x.id === o.id)) return;
    const options = [...list, o].sort((a, b) => Number(b.isOkx) - Number(a.isOkx));
    this.set({ options, status: this.state.status === "none" ? "disconnected" : this.state.status });
    if (this.remembered() === o.id && this.state.status === "disconnected") void this.restore(o);
  }

  private remembered(): string | null {
    try {
      return this.kv?.getItem(REMEMBER) ?? null;
    } catch {
      return null;
    }
  }
  private remember(id: string | null) {
    try {
      if (id) this.kv?.setItem(REMEMBER, id);
      else this.kv?.removeItem(REMEMBER);
    } catch {
      /* the connection just isn't remembered */
    }
  }

  private async restore(o: WalletOption) {
    try {
      const accounts = (await o.provider.request({ method: "eth_accounts" })) as Address[];
      if (accounts?.[0] && this.state.status === "disconnected") await this.adopt(o, accounts[0]);
    } catch {
      /* stays disconnected */
    }
  }

  // ---------------------------------------------------------------- connect

  /** Opens the wallet's prompt. Resolves once connected; rejects with a WalletError (also kept in state.error). */
  async connect(id?: string): Promise<Address> {
    const o = id ? this.state.options.find((x) => x.id === id) : this.state.options[0];
    if (!o) {
      this.set({ error: "notInstalled" });
      throw new WalletError("notInstalled", "no wallet in this browser");
    }
    if (this.state.status === "connecting") throw new WalletError("pending", "already connecting");
    this.set({ status: "connecting", error: null });
    try {
      const accounts = (await answered(o.provider.request({ method: "eth_requestAccounts" }))) as Address[];
      if (!accounts?.[0]) throw new WalletError("rejected", "the wallet shared no account");
      await this.adopt(o, accounts[0]);
      return accounts[0];
    } catch (e) {
      const w = toWalletError(e);
      this.set({ status: "disconnected", wallet: null, account: null, error: w.code });
      throw w;
    }
  }

  private async adopt(o: WalletOption, account: Address) {
    const chainId = Number(await o.provider.request({ method: "eth_chainId" }));
    this.bind(o);
    this.remember(o.id);
    this.set({ status: "connected", wallet: o, account, chainId, error: null });
  }

  private bind(o: WalletOption) {
    if (this.bound?.provider === o.provider) return;
    this.bound?.off();
    const onAccounts = (a: unknown) => {
      const acct = Array.isArray(a) ? (a[0] as Address | undefined) : undefined;
      if (acct) {
        if (this.state.status === "connected") this.set({ account: acct });
      } else this.disconnect();
    };
    const onChain = (c: unknown) => this.set({ chainId: Number(c) });
    const onGone = () => void this.refresh();
    const p = o.provider;
    p.on?.("accountsChanged", onAccounts as never);
    p.on?.("chainChanged", onChain as never);
    p.on?.("disconnect", onGone as never);
    this.bound = {
      provider: p,
      off: () => {
        p.removeListener?.("accountsChanged", onAccounts as never);
        p.removeListener?.("chainChanged", onChain as never);
        p.removeListener?.("disconnect", onGone as never);
      },
    };
  }

  /** Re-read account and chain. Some in-app browsers do not emit events; call this when the page becomes visible. */
  async refresh() {
    const w = this.state.wallet;
    if (!w) return;
    try {
      const [accounts, chain] = await Promise.all([
        w.provider.request({ method: "eth_accounts" }) as Promise<Address[]>,
        w.provider.request({ method: "eth_chainId" }),
      ]);
      if (!accounts?.[0]) return this.disconnect();
      this.set({ account: accounts[0], chainId: Number(chain) });
    } catch {
      /* keep the last known state; sends re-check anyway */
    }
  }

  /** Forgets the wallet here. (EIP-1193 has no standard way to revoke the permission.) */
  disconnect() {
    this.bound?.off();
    this.bound = null;
    this.remember(null);
    this.set({ status: this.state.options.length ? "disconnected" : "none", wallet: null, account: null, chainId: null, error: null });
  }

  // ---------------------------------------------------------------- network

  /** Switch to our chain, adding it first if the wallet does not know it. */
  async ensureChain(): Promise<void> {
    const w = this.state.wallet;
    if (!w) throw new WalletError("notInstalled", "not connected");
    const current = async () => Number(await w.provider.request({ method: "eth_chainId" }));
    const want = this.chain.id;
    try {
      if ((await current()) === want) return this.set({ chainId: want });
      this.set({ switching: true, error: null });
      const params = [{ chainId: hexChain(want) }];
      try {
        await answered(w.provider.request({ method: "wallet_switchEthereumChain", params }));
      } catch (e) {
        if (!isUnknownChain(e)) throw e;
        await answered(w.provider.request({
          method: "wallet_addEthereumChain",
          params: [{
            chainId: hexChain(want),
            chainName: this.chain.name,
            nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 },
            rpcUrls: [this.chain.rpc],
            blockExplorerUrls: [this.chain.explorer],
          }],
        }));
        // Adding does not always switch.
        if ((await current()) !== want) await w.provider.request({ method: "wallet_switchEthereumChain", params });
      }
      const now = await current();
      this.set({ chainId: now });
      if (now !== want) throw new WalletError("wrongNetwork", `wallet is on chain ${now}`);
      this.set({ switching: false, error: null });
    } catch (e) {
      const err = toWalletError(e);
      this.set({ switching: false, error: err.code === "failed" ? "wrongNetwork" : err.code });
      throw err.code === "failed" ? new WalletError("wrongNetwork", err.message) : err;
    } finally {
      if (this.state.switching) this.set({ switching: false });
    }
  }

  // ---------------------------------------------------------------- send

  /** Ask the wallet to sign and send. Re-checks the account and the chain with the wallet just before asking. */
  async send(tx: { from: Address; to: Address; data: Hex; value?: bigint }): Promise<Hex> {
    const w = this.state.wallet;
    if (!w || this.state.status !== "connected") throw new WalletError("disconnected", "not connected");
    const body = {
      method: "eth_sendTransaction",
      params: [{ from: tx.from, to: tx.to, data: tx.data, value: `0x${(tx.value ?? 0n).toString(16)}`, chainId: hexChain(this.chain.id) }],
    };
    this.guard(JSON.stringify(body));
    try {
      const accounts = (await w.provider.request({ method: "eth_accounts" })) as Address[];
      if (!accounts?.some((a) => a.toLowerCase() === tx.from.toLowerCase()))
        throw new WalletError("accountChanged", "the wallet is on another account");
      const chainId = Number(await w.provider.request({ method: "eth_chainId" }));
      if (chainId !== this.state.chainId) this.set({ chainId });
      if (chainId !== this.chain.id) throw new WalletError("wrongNetwork", `wallet is on chain ${chainId}`);
      return (await w.provider.request(body)) as Hex;
    } catch (e) {
      throw toWalletError(e);
    }
  }
}

/** 4902, or the shapes wallets wrap it in. */
function isUnknownChain(e: unknown): boolean {
  const o = (e ?? {}) as { code?: unknown; message?: unknown; data?: { originalError?: { code?: unknown } } };
  return (
    Number(o.code) === 4902 ||
    Number(o.data?.originalError?.code) === 4902 ||
    (Number(o.code) !== 4001 && /unrecogni[sz]ed chain|not (been )?added|try adding the chain/i.test(String(o.message ?? "")))
  );
}

// ------------------------------------------------------------------ mobile

export const isMobile = (ua: string) => /android|iphone|ipad|ipod|mobile/i.test(ua);

/**
 * Link that opens this page inside OKX Wallet's browser. Format as quoted from OKX's docs page "App Universal Link"
 * (web3.okx.com/build/docs/waas/app-universal-link) by a web search on 2026-11-24: deep link
 * `okx://wallet/dapp/url?dappUrl=<encoded>`, wrapped as `https://web3.okx.com/download?deeplink=<encoded>` so phones
 * without the app reach the download page. UNVERIFIED on a device.
 *
 * The link goes through web3.okx.com, so it must never carry a run: only whitelisted routes are kept (leak.ts).
 */
export function okxDeepLink(loc: { origin: string; pathname: string; hash: string }): string {
  const page = `${loc.origin}${loc.pathname}${deepLinkSafeHash(loc.hash)}`;
  const deep = `okx://wallet/dapp/url?dappUrl=${encodeURIComponent(page)}`;
  return `https://web3.okx.com/download?deeplink=${encodeURIComponent(deep)}`;
}
