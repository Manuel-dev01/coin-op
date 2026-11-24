/** Cabinet definitions: the data a player needs to run one CAB-1 chip in the browser. */
import { buildCircuit, hexToBytes, type Circuit } from "@coin-op/sim";
import { CAB1 } from "./cab1";

export type I18nText = { en: string; zh: string };

export type CabinetDef = {
  id: string;
  name: I18nText;
  blurb?: I18nText;
  /** true = not a real launch cabinet. The UI must show a DEMO/MOCK label whenever this is set. */
  demo?: boolean;
  netlistHex: `0x${string}`;
  nIn: number;
  nOut: number;
  tickHz: number;
  maxTicks: number;
  palette: { on: string; off: string; glow: string; /** reverse-video chip: objects are the unlit cells */ invert?: boolean };
  controls: Partial<Record<"left" | "right" | "a" | "b", I18nText>>;
  /** Where the chip is taped out, once it is. null/absent = not on chain yet. */
  onchain?: { processor: `0x${string}`; circuitId: string; tx?: `0x${string}` } | null;
  /** Provenance, e.g. the Verilog file or generator script. */
  source?: string;
};

export class CabinetError extends Error {}

const DEFAULT_PALETTE = { on: "#39ff88", off: "#0b1a12", glow: "#39ff88" };

/**
 * Accepts either a full CabinetDef or a compiler fixture ({ netlist, nIn, nOut, ... } as in
 * contracts/test/fixtures/s3-counter.json) merged with cabinet metadata. Throws on anything not CAB-1 v0.
 */
export function normalizeCabinet(raw: unknown, fallbackId = "cabinet"): CabinetDef {
  if (!raw || typeof raw !== "object") throw new CabinetError("cabinet JSON is not an object");
  const r = raw as Record<string, any>;
  const netlistHex = (r.netlistHex ?? r.netlist) as string | undefined;
  if (typeof netlistHex !== "string" || !/^0x[0-9a-fA-F]*$/.test(netlistHex))
    throw new CabinetError(`${fallbackId}: netlistHex missing or not 0x-hex`);
  const def: CabinetDef = {
    id: String(r.id ?? fallbackId),
    name: r.name && typeof r.name === "object" ? r.name : { en: String(r.name ?? fallbackId), zh: String(r.name ?? fallbackId) },
    blurb: r.blurb,
    demo: !!r.demo,
    netlistHex: netlistHex as `0x${string}`,
    nIn: Number(r.nIn),
    nOut: Number(r.nOut),
    tickHz: Number(r.tickHz ?? 6),
    maxTicks: Number(r.maxTicks ?? 270),
    palette: { ...DEFAULT_PALETTE, ...(r.palette ?? {}) },
    controls: r.controls ?? {},
    onchain: r.onchain ?? null,
    source: r.source,
  };
  if (def.nIn !== CAB1.nIn || def.nOut !== CAB1.nOut)
    throw new CabinetError(`${def.id}: not CAB-1 v0 (nIn ${def.nIn}/${CAB1.nIn}, nOut ${def.nOut}/${CAB1.nOut})`);
  if (!(def.tickHz > 0 && def.tickHz <= 60)) throw new CabinetError(`${def.id}: bad tickHz ${def.tickHz}`);
  if (!(Number.isInteger(def.maxTicks) && def.maxTicks > 0 && def.maxTicks < 65536))
    throw new CabinetError(`${def.id}: bad maxTicks ${def.maxTicks}`);
  return def;
}

const cache = new Map<string, Circuit>();

/** Decode the netlist with the reference simulator (cached per netlist). */
export function circuitFor(def: CabinetDef): Circuit {
  const key = `${def.nIn}:${def.nOut}:${def.netlistHex}`;
  let c = cache.get(key);
  if (!c) {
    c = buildCircuit(hexToBytes(def.netlistHex), def.nIn, def.nOut);
    cache.set(key, c);
  }
  return c;
}
