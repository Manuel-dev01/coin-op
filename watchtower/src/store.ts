/** Files on disk: one receipt per claim, and the in-flight transaction. Writes are atomic (temp file + rename). */
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeSync } from "node:fs";
import { join } from "node:path";
import type { Address, Hex } from "viem";
import type { Verdict } from "./abi";
import { redact } from "./log";

export type ReceiptStatus =
  | "verified" // Pending; simulator and chain both say Holds
  | "fraud" // Pending; proven bad, not voided yet
  | "voided" // Invalid on chain
  | "disagree" // simulator and chain differ: NOT verified, needs a person
  | "error"; // data missing or a call failed: NOT verified, retried

export type Receipt = {
  schema: "coinop.receipt.v1";
  chainId: number;
  hub: Address;
  claimId: string;
  tid: string;
  player: Address;
  score: number;
  nTicks: number;
  commitment: Hex;
  claimBlock: string;
  status: ReceiptStatus;
  verdict: Verdict | null;
  badChunk: number | null;
  chunks: number | null;
  circuit: { processor: Address; circuitId: string; netlistHash: Hex; gates: number; nState: number } | null;
  round: { seed: number; maxTicks: number } | null;
  sim: { verdict: Verdict; badChunk: number | null; score: number | null; ms: number } | null;
  chain: { verdict: Verdict; badChunk: number | null; score: number | null; chunksRun: number; ethCalls: number; atBlock: string; ms: number } | null;
  /** eth_estimateGas of each runChunk (includes the 21k transaction base and calldata) */
  gas: { source: "eth_estimateGas(runChunk)"; perChunk: string[]; total: string } | null;
  challenge: { tx: Hex | null; block: string | null; gasUsed: string | null; verdict: Verdict | null; by: "this watchtower" | "not this watchtower" } | null;
  note: string | null;
  updatedAt: string;
};

export type TxAttempt = { hash: Hex; raw: Hex; maxFee: string; tip: string };
export type InFlight = { label: string; nonce: number; to: Address; data: Hex; gas: string; attempts: TxAttempt[]; startedAt: string };

export const toJson = (v: unknown, pretty = true) =>
  redact(JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x), pretty ? 2 : 0));

export function writeAtomic(file: string, text: string): void {
  const tmp = `${file}.${process.pid}.tmp`;
  const fd = openSync(tmp, "w");
  try {
    writeSync(fd, text);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, file);
}

export class Store {
  readonly dir: string;
  readonly receiptsDir: string;
  private readonly stateFile: string;
  private readonly lockFile: string;

  constructor(dataDir: string, readonly chainId: number, readonly hub: Address) {
    this.dir = join(dataDir, `${chainId}-${hub.toLowerCase()}`);
    this.receiptsDir = join(this.dir, "receipts");
    this.stateFile = join(this.dir, "inflight.json");
    this.lockFile = join(this.dir, "lock");
    mkdirSync(this.receiptsDir, { recursive: true });
  }

  private file(claimId: string | bigint): string {
    return join(this.receiptsDir, `claim-${claimId}.json`);
  }

  receipt(claimId: string | bigint): Receipt | null {
    const f = this.file(claimId);
    if (!existsSync(f)) return null;
    try {
      const r = JSON.parse(readFileSync(f, "utf8")) as Receipt;
      const ok =
        r.schema === "coinop.receipt.v1" && r.chainId === this.chainId && r.claimId === String(claimId) &&
        r.hub.toLowerCase() === this.hub.toLowerCase();
      return ok ? r : null;
    } catch {
      return null; // unreadable: the claim is verified again
    }
  }

  receipts(): Receipt[] {
    return readdirSync(this.receiptsDir)
      .map((f) => /^claim-(\d+)\.json$/.exec(f)?.[1])
      .filter((x): x is string => !!x)
      .sort((a, b) => Number(a) - Number(b))
      .map((id) => this.receipt(id))
      .filter((r): r is Receipt => !!r);
  }

  save(r: Receipt): void {
    writeAtomic(this.file(r.claimId), toJson(r) + "\n");
  }

  inFlight(): InFlight | null {
    if (!existsSync(this.stateFile)) return null;
    try {
      return JSON.parse(readFileSync(this.stateFile, "utf8")) as InFlight;
    } catch {
      return null;
    }
  }

  setInFlight(x: InFlight | null): void {
    if (x) writeAtomic(this.stateFile, toJson(x) + "\n");
    else rmSync(this.stateFile, { force: true });
  }

  /** One process per data directory, so two senders never fight over nonces. A lock not refreshed for 2 minutes is stale. */
  lock(): void {
    if (existsSync(this.lockFile)) {
      const pid = Number(readFileSync(this.lockFile, "utf8"));
      const fresh = Date.now() - statSync(this.lockFile).mtimeMs < 120_000;
      if (fresh && pid && pid !== process.pid && alive(pid)) throw new Error(`another watchtower (pid ${pid}) is using ${this.dir}`);
    }
    writeAtomic(this.lockFile, String(process.pid));
  }

  touchLock(): void {
    const now = new Date();
    try {
      utimesSync(this.lockFile, now, now);
    } catch {
      /* re-created by the next lock() */
    }
  }

  unlock(): void {
    rmSync(this.lockFile, { force: true });
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}
