/** Which tournament contracts the app talks to. Kept tiny: the main bundle imports it. */
import { CHAIN, DEPLOYMENT, type Hex } from "../config/deployments";

export type Deployment = { rpc: string | readonly string[]; hub: Hex; engine: Hex; verifier: Hex | null; local: boolean };

const env = import.meta.env;
/**
 * The deployed contracts, or null while they are not on mainnet. In `vite dev` only, VITE_COINOP_HUB / _ENGINE / _RPC
 * point the app at a local anvil fork; every screen is then labelled MOCK. Production builds ignore these.
 */
export function deployment(): Deployment | null {
  if (env.DEV && env.VITE_COINOP_HUB && env.VITE_COINOP_ENGINE && env.VITE_COINOP_RPC)
    return { rpc: env.VITE_COINOP_RPC, hub: env.VITE_COINOP_HUB, engine: env.VITE_COINOP_ENGINE, verifier: null, local: true };
  const { hub, engine, verifier } = DEPLOYMENT;
  return hub && engine ? { rpc: CHAIN.rpcs, hub, engine, verifier, local: false } : null;
}
