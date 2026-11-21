/**
 * Minimal hand-netlist builder (also the seed of the SPEC §6 "TS DSL" fallback).
 * Emits cells in the on-chain format (docs/NETLIST.md): NANDs reference only earlier signals,
 * LATCH d may be wired later, outputs are appended as the final nOut signals.
 */
import { encodeNetlist, OP_LATCH, OP_NAND, type Element, type Latch } from "./netlist.js";

export type Sig = number;
export const ZERO: Sig = 0;
export const ONE: Sig = 1;

export class Builder {
  private els: Element[] = [];
  private next: number;
  private pendingLatches: Latch[] = [];
  private nOut = 0;
  private sealed = false;

  constructor(readonly nIn: number) {
    this.next = 2 + nIn;
  }

  input(i: number): Sig {
    if (i < 0 || i >= this.nIn) throw new RangeError(`input ${i} out of range`);
    return 2 + i;
  }

  nand(a: Sig, b: Sig): Sig {
    if (this.sealed) throw new Error("outputs already emitted");
    if (a >= this.next || b >= this.next) throw new Error("NAND input must be an existing signal");
    const out = this.next++;
    this.els.push({ op: OP_NAND, a, b, out });
    return out;
  }
  not(a: Sig) { return this.nand(a, a); }
  and(a: Sig, b: Sig) { return this.not(this.nand(a, b)); }
  or(a: Sig, b: Sig) { return this.nand(this.not(a), this.not(b)); }
  xor(a: Sig, b: Sig) {
    const n = this.nand(a, b);
    return this.nand(this.nand(a, n), this.nand(b, n));
  }
  /** s ? a : b */
  mux(s: Sig, a: Sig, b: Sig) { return this.nand(this.nand(s, a), this.nand(this.not(s), b)); }

  /** A state bit. Read `q` now; connect its next value later with setD. */
  latch(): { q: Sig; setD: (d: Sig) => void } {
    const el: Latch = { op: OP_LATCH, d: -1, out: this.next++ };
    this.els.push(el);
    this.pendingLatches.push(el);
    return { q: el.out, setD: (d) => void (el.d = d) };
  }

  /** Emit outputs as the final signals (two inverters each: NOT all, then NOT again in order). */
  outputs(sigs: Sig[]) {
    const inv = sigs.map((s) => this.not(s));
    for (const s of inv) this.not(s);
    this.nOut = sigs.length;
    this.sealed = true;
  }

  build(): { netlist: Uint8Array; nIn: number; nOut: number; nState: number; gates: number } {
    if (!this.sealed) throw new Error("call outputs() first");
    for (const l of this.pendingLatches) if (l.d < 0) throw new Error(`latch s${l.out} has no d`);
    return {
      netlist: encodeNetlist(this.els),
      nIn: this.nIn,
      nOut: this.nOut,
      nState: this.pendingLatches.length,
      gates: this.els.length,
    };
  }
}
