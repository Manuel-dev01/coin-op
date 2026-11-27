/**
 * App-wide singletons that are needed before (or without) the tournament code. No viem here: this is in the main bundle.
 */
import { CHAIN, DEPLOYMENT, DEWEB, type Hex } from "../config/deployments";
import { LeakGuard, SeedBook } from "../engine/leak";
import { browserStorageEnv, assessStorage, safeLocalStorage, type StorageRisk } from "../engine/storage";
import { originInfo, type OriginInfo } from "../engine/origin";
import { ChainClock } from "../engine/tournament";
import { WalletStore } from "../engine/wallet";

export type Deployment = { rpc: string; hub: Hex; engine: Hex; verifier: Hex | null; local: boolean };

const env = import.meta.env;
const hasWindow = typeof window !== "undefined";
/**
 * The deployed contracts, or null while they are not on mainnet. In `vite dev` only, VITE_COINOP_HUB / _ENGINE / _RPC
 * point the app at a local anvil fork; every screen is then labelled MOCK. Production builds ignore these.
 */
export function deployment(): Deployment | null {
  if (env.DEV && env.VITE_COINOP_HUB && env.VITE_COINOP_ENGINE && env.VITE_COINOP_RPC)
    return { rpc: env.VITE_COINOP_RPC, hub: env.VITE_COINOP_HUB, engine: env.VITE_COINOP_ENGINE, verifier: null, local: true };
  const { hub, engine, verifier } = DEPLOYMENT;
  return hub && engine ? { rpc: CHAIN.rpc, hub, engine, verifier, local: false } : null;
}

/** This page's origin, and whether tournament secrets may live here (docs/DEPLOY.md §A.2). */
export const origin: OriginInfo = originInfo(hasWindow ? window.location.host : "localhost", DEWEB.lobbySiteId, DEWEB.processorNumber);

export const store: Storage | null = hasWindow ? safeLocalStorage() : null;
export const leakGuard = new LeakGuard();
export const seedBook = new SeedBook(store);
export const chainClock = new ChainClock();

export const wallet = new WalletStore(
  hasWindow ? (window as never) : ({ addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true } as never),
  { id: CHAIN.id, name: CHAIN.name, rpc: CHAIN.rpc, explorer: CHAIN.explorer },
  store,
  (body) => leakGuard.check(body),
);

export function observeChainTime(ts: bigint) {
  chainClock.observe(ts);
  seedBook.observe(ts);
}

let risk: Promise<StorageRisk> | null = null;
/** Assessed once per page load. */
export function storageRisk(): Promise<StorageRisk> {
  risk ??= hasWindow ? assessStorage(browserStorageEnv()) : Promise.resolve({ level: "unproven" });
  return risk;
}
