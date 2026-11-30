/**
 * Sends one transaction at a time and follows it to a receipt. Crash-safe: every signed attempt is stored before it is
 * broadcast, so a restart follows (or fee-bumps) it instead of sending a second one with a new nonce.
 */
import { keccak256, type Address, type Hex, type PrivateKeyAccount, type TransactionReceipt } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { addSecret, errText, type Log } from "./log";
import { sleep, type RpcPool } from "./rpc";
import type { InFlight, Store } from "./store";

export class InsufficientFunds extends Error {}
export class NotMined extends Error {}

/** Build the account without ever letting the key reach an error message. */
export function accountFromKey(raw: string | undefined, name = "WATCHTOWER_PK"): PrivateKeyAccount {
  if (!raw) throw new Error(`--send needs ${name} in the environment`);
  addSecret(raw);
  const k = raw.trim().replace(/^0x/i, "");
  if (!/^[0-9a-fA-F]{64}$/.test(k)) throw new Error(`${name} is not a 32-byte hex key`);
  try {
    return privateKeyToAccount(`0x${k}`);
  } catch {
    throw new Error(`${name} is not a valid key`);
  }
}

export type SenderOptions = {
  account: PrivateKeyAccount; pool: RpcPool; store: Store; log: Log; chainId: number;
  /** how long one attempt may stay unmined before its fee is raised */
  attemptMs?: number; maxAttempts?: number; maxFeeCapWei?: bigint;
};

export class Sender {
  readonly address: Address;
  constructor(private readonly o: SenderOptions) {
    this.address = o.account.address;
  }

  private get pc() {
    return this.o.pool.client();
  }

  balance(): Promise<bigint> {
    return this.pc.getBalance({ address: this.address });
  }

  /** Follow a transaction left over from a previous run. Returns its receipt, or null if there was none. */
  async resume(): Promise<{ label: string; receipt: TransactionReceipt | null } | null> {
    const f = this.o.store.inFlight();
    if (!f) return null;
    this.o.log.info(`resuming in-flight transaction "${f.label}" (nonce ${f.nonce}, ${f.attempts.length} attempt(s))`);
    return { label: f.label, receipt: await this.follow(f, async () => false) };
  }

  /** `stop` is checked before each fee bump (e.g. the claim is no longer Pending). */
  async send(tx: { label: string; to: Address; data: Hex; gas: bigint }, stop: () => Promise<boolean> = async () => false): Promise<TransactionReceipt> {
    if (this.o.store.inFlight()) await this.resume();
    const nonce = await this.pc.getTransactionCount({ address: this.address, blockTag: "latest" });
    const f: InFlight = { label: tx.label, nonce, to: tx.to, data: tx.data, gas: tx.gas.toString(), attempts: [], startedAt: new Date().toISOString() };
    const r = await this.follow(f, stop);
    if (!r) throw new NotMined(`${tx.label}: nonce ${nonce} was used by another transaction`);
    return r;
  }

  /** Attempt, wait, raise the fee, repeat. null = the nonce is gone and none of our attempts took it. */
  private async follow(f: InFlight, stop: () => Promise<boolean>): Promise<TransactionReceipt | null> {
    const max = this.o.maxAttempts ?? 6;
    for (let i = 0; ; i++) {
      const found = await this.mined(f);
      if (found) return this.done(found);
      if (f.attempts.length && (await this.nonceUsed(f.nonce))) {
        await sleep(1500); // the receipt index can lag behind the nonce
        const late = await this.mined(f);
        this.o.store.setInFlight(null);
        return late;
      }
      if (f.attempts.length && (await stop())) throw new NotMined(`${f.label}: stopped, no longer needed`);
      if (i >= max) throw new NotMined(`${f.label}: not mined after ${f.attempts.length} attempts`);
      await this.attempt(f);
      const until = Date.now() + (this.o.attemptMs ?? 20_000);
      while (Date.now() < until) {
        await sleep(700);
        const r = await this.mined(f).catch(() => null);
        if (r) return this.done(r);
      }
      this.o.log.alert("warn", `slow:${f.label}`, `${f.label}: attempt ${f.attempts.length} is not mined yet, raising the fee`);
    }
  }

  private done(r: TransactionReceipt): TransactionReceipt {
    this.o.store.setInFlight(null);
    return r;
  }

  private async nonceUsed(nonce: number): Promise<boolean> {
    return (await this.pc.getTransactionCount({ address: this.address, blockTag: "latest" })) > nonce;
  }

  private async mined(f: InFlight): Promise<TransactionReceipt | null> {
    for (const a of f.attempts) {
      const raw = await this.o.pool.request<unknown>("eth_getTransactionReceipt", [a.hash]);
      if (raw) return await this.pc.getTransactionReceipt({ hash: a.hash });
    }
    return null;
  }

  private async attempt(f: InFlight): Promise<void> {
    const block = await this.pc.getBlock({ blockTag: "latest" });
    const base = block.baseFeePerGas ?? 0n;
    const suggested = BigInt(await this.o.pool.request<Hex>("eth_maxPriorityFeePerGas", []).catch(() => "0x0" as Hex));
    const price = BigInt(await this.o.pool.request<Hex>("eth_gasPrice", []));
    const cap = this.o.maxFeeCapWei ?? 20_000_000_000n; // 20 gwei, about 1000x today's base fee
    let tip = suggested > 0n ? suggested : 1_000_000n;
    let maxFee = base * 2n + tip;
    if (maxFee < (price * 3n) / 2n) maxFee = (price * 3n) / 2n;
    const prev = f.attempts[f.attempts.length - 1];
    if (prev) {
      const up = (x: bigint) => (x * 130n) / 100n + 1n;
      if (tip < up(BigInt(prev.tip))) tip = up(BigInt(prev.tip));
      if (maxFee < up(BigInt(prev.maxFee))) maxFee = up(BigInt(prev.maxFee));
    }
    if (maxFee > cap) {
      this.o.log.alert("critical", "fee-cap", `${f.label}: wanted ${maxFee} wei/gas, capped at ${cap}`);
      maxFee = cap;
    }
    if (tip > maxFee) tip = maxFee;
    const raw = await this.o.account.signTransaction({
      type: "eip1559", chainId: this.o.chainId, nonce: f.nonce, to: f.to, data: f.data, gas: BigInt(f.gas), value: 0n,
      maxFeePerGas: maxFee, maxPriorityFeePerGas: tip,
    });
    const hash = keccak256(raw);
    f.attempts.push({ hash, raw, maxFee: maxFee.toString(), tip: tip.toString() });
    this.o.store.setInFlight(f); // before the broadcast: a crash from here on is recoverable
    this.o.log.info(`send ${f.label}: tx ${hash} nonce ${f.nonce} gas ${f.gas} maxFee ${maxFee}`);
    let accepted = 0;
    const errors: string[] = [];
    for (let i = 0; i < this.o.pool.size; i++) {
      try {
        await this.o.pool.request("eth_sendRawTransaction", [raw], i);
        accepted++;
      } catch (e) {
        const m = errText(e);
        if (/already known|already imported|already exists/i.test(m)) accepted++;
        else errors.push(m);
      }
    }
    if (accepted) return;
    const all = [...new Set(errors)].join("; ");
    if (/insufficient funds/i.test(all)) {
      f.attempts.pop();
      this.o.store.setInFlight(f.attempts.length ? f : null);
      throw new InsufficientFunds(`${f.label}: wallet ${this.address} cannot pay for gas (up to ${BigInt(f.gas) * maxFee} wei needed)`);
    }
    if (/nonce.*too low|already been used/i.test(all)) return; // the loop finds our attempt, or reports the nonce as used
    this.o.log.alert("critical", `broadcast:${f.label}`, `${f.label}: no RPC accepted the transaction: ${all}`);
  }
}
