/**
 * TapeOut netlist codec. Format documented in docs/NETLIST.md.
 *
 * Signals: 0 = const 0, 1 = const 1, 2..2+nIn-1 = inputs, then each element appends its
 * output signal(s) in netlist order (REF appends nOut signals). All integers are big-endian.
 *
 *   NAND  = 0x00 · a:u24 · b:u24                                       (7 bytes)
 *   LATCH = 0x01 · d:u24                                               (4 bytes)
 *   REF   = 0x02 · cpu:address(20) · id:u64 · nIn:u8 · nOut:u8 · in:u24 × nIn
 *
 * There is no header: nIn/nOut are passed to tapeout() and read back via circuitInfo().
 */

export const OP_NAND = 0;
export const OP_LATCH = 1;
export const OP_REF = 2;

export type Nand = { op: typeof OP_NAND; a: number; b: number; out: number };
export type Latch = { op: typeof OP_LATCH; d: number; out: number };
export type Ref = {
  op: typeof OP_REF;
  cpu: `0x${string}`;
  id: bigint;
  ins: number[];
  nOut: number;
  out: number; // first output signal; outputs are out..out+nOut-1
};
export type Element = Nand | Latch | Ref;

export class NetlistError extends Error {}

export function decodeNetlist(bytes: Uint8Array, nIn: number): Element[] {
  let p = 0;
  let next = 2 + nIn;
  const els: Element[] = [];
  const need = (n: number) => {
    if (p + n > bytes.length) throw new NetlistError(`truncated at byte ${p}: need ${n}`);
  };
  const u8 = () => (need(1), bytes[p++]!);
  const u24 = () => {
    need(3);
    const v = (bytes[p]! << 16) | (bytes[p + 1]! << 8) | bytes[p + 2]!;
    p += 3;
    return v;
  };
  const past = (s: number) => s >= 0 && s < next;

  while (p < bytes.length) {
    const at = p;
    const op = u8();
    if (op === OP_NAND) {
      const a = u24(), b = u24();
      if (!past(a) || !past(b)) throw new NetlistError(`NAND@${at} references future signal (${a},${b}) >= ${next}`);
      els.push({ op, a, b, out: next++ });
    } else if (op === OP_LATCH) {
      // d may reference any signal, including later ones (feedback through state).
      els.push({ op, d: u24(), out: next++ });
    } else if (op === OP_REF) {
      need(20);
      let cpu = "0x";
      for (let i = 0; i < 20; i++) cpu += bytes[p++]!.toString(16).padStart(2, "0");
      need(8);
      let id = 0n;
      for (let i = 0; i < 8; i++) id = (id << 8n) | BigInt(bytes[p++]!);
      const n = u8(), m = u8();
      const ins: number[] = [];
      for (let i = 0; i < n; i++) ins.push(u24());
      for (const s of ins) if (!past(s)) throw new NetlistError(`REF@${at} references future signal ${s}`);
      els.push({ op, cpu: cpu as `0x${string}`, id, ins, nOut: m, out: next });
      next += m;
    } else {
      throw new NetlistError(`unknown opcode 0x${op.toString(16)} at byte ${at}`);
    }
  }
  for (const e of els) {
    if (e.op === OP_LATCH && (e.d < 0 || e.d >= next)) throw new NetlistError(`LATCH d=${e.d} out of range (${next} signals)`);
  }
  return els;
}

export function encodeNetlist(els: readonly Element[]): Uint8Array {
  const out: number[] = [];
  const u24 = (v: number) => {
    if (!Number.isInteger(v) || v < 0 || v > 0xffffff) throw new NetlistError(`u24 out of range: ${v}`);
    out.push((v >>> 16) & 255, (v >>> 8) & 255, v & 255);
  };
  for (const e of els) {
    out.push(e.op);
    if (e.op === OP_NAND) (u24(e.a), u24(e.b));
    else if (e.op === OP_LATCH) u24(e.d);
    else {
      const h = e.cpu.replace(/^0x/, "");
      for (let i = 0; i < 40; i += 2) out.push(parseInt(h.slice(i, i + 2), 16));
      for (let i = 7; i >= 0; i--) out.push(Number((e.id >> BigInt(8 * i)) & 0xffn));
      out.push(e.ins.length, e.nOut);
      for (const s of e.ins) u24(s);
    }
  }
  return Uint8Array.from(out);
}

export function signalCount(els: readonly Element[], nIn: number): number {
  let n = 2 + nIn;
  for (const e of els) n += e.op === OP_REF ? e.nOut : 1;
  return n;
}
