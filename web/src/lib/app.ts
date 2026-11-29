/**
 * App-wide singletons that are needed before (or without) the tournament code. No viem here: this is in the main bundle.
 */
import { CHAIN, DEWEB } from "../config/deployments";
import { deployment } from "./deployment";

export { deployment, type Deployment } from "./deployment";
import { LeakGuard, SeedBook } from "../engine/leak";
import { browserStorageEnv, assessStorage, safeLocalStorage, type StorageRisk } from "../engine/storage";
import { originInfo, type OriginInfo } from "../engine/origin";
import { ChainClock } from "../engine/tournament";
import { WalletStore } from "../engine/wallet";

const hasWindow = typeof window !== "undefined";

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
