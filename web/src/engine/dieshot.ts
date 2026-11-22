/**
 * "Die shot" layout: every cell of the netlist placed on a grid by topological depth.
 *   column 0      = constants + chip inputs + LATCH outputs (state is a source within a tick)
 *   column d >= 1 = NAND (or REF block) whose deepest fan-in sits in column d-1
 * Within a column, cells are ordered by the barycentre of their fan-ins (one left-to-right pass), which
 * untangles most wires cheaply. Coordinates are normalised to [0,1] so any canvas size works.
 * Lighting uses stepBits(...).signals: signal value 1 = lit.
 */
import { OP_LATCH, OP_NAND, type Circuit } from "@coin-op/sim";

export type CellKind = "const" | "input" | "latch" | "nand" | "ref" | "output";

export type DieCell = {
  /** signal index this cell drives (for REF: its first output) */
  sig: number;
  kind: CellKind;
  col: number;
  x: number;
  y: number;
  /** fan-in signal indices (LATCH: its d input, which closes the feedback loop across ticks) */
  ins: number[];
};

export type DieLayout = {
  cells: DieCell[];
  /** signal index -> cell index (REF outputs all map to the REF cell) */
  cellOfSig: Int32Array;
  cols: number;
  maxRows: number;
  counts: { nand: number; latch: number; input: number; ref: number };
  /** wires as [fromCell, toCell] within one tick */
  wires: Array<[number, number]>;
  /** wires into a LATCH d pin: the value it will hold next tick */
  feedback: Array<[number, number]>;
};

export function layoutDie(c: Circuit): DieLayout {
  const { nIn, nOut } = c.info;
  const nSig = c.nSignals;
  const depth = new Int32Array(nSig);
  const cellOfSig = new Int32Array(nSig).fill(-1);
  const cells: DieCell[] = [];
  const counts = { nand: 0, latch: 0, input: 0, ref: 0 };
  const firstOutSig = nSig - nOut;

  const add = (sig: number, kind: CellKind, col: number, ins: number[]) => {
    cellOfSig[sig] = cells.length;
    cells.push({ sig, kind, col, x: 0, y: 0, ins });
  };
  add(0, "const", 0, []);
  add(1, "const", 0, []);
  for (let i = 0; i < nIn; i++) {
    add(2 + i, "input", 0, []);
    counts.input++;
  }
  for (const e of c.elements) {
    if (e.op === OP_NAND) {
      depth[e.out] = Math.max(depth[e.a]!, depth[e.b]!) + 1;
      add(e.out, e.out >= firstOutSig ? "output" : "nand", depth[e.out]!, [e.a, e.b]);
      counts.nand++;
    } else if (e.op === OP_LATCH) {
      depth[e.out] = 0;
      add(e.out, "latch", 0, [e.d]);
      counts.latch++;
    } else {
      let d = 0;
      for (const s of e.ins) d = Math.max(d, depth[s]!);
      d += 1;
      add(e.out, "ref", d, e.ins);
      for (let k = 0; k < e.nOut; k++) {
        depth[e.out + k] = d;
        cellOfSig[e.out + k] = cells.length - 1;
      }
      counts.ref++;
    }
  }

  let cols = 1;
  for (const cell of cells) cols = Math.max(cols, cell.col + 1);
  const byCol: number[][] = Array.from({ length: cols }, () => []);
  cells.forEach((cell, i) => byCol[cell.col]!.push(i));
  let maxRows = 1;
  for (const v of byCol) maxRows = Math.max(maxRows, v.length);

  const place = (col: number, order: number[]) => {
    const n = order.length;
    order.forEach((ci, k) => {
      const cell = cells[ci]!;
      cell.x = cols === 1 ? 0.5 : col / (cols - 1);
      cell.y = (k + 0.5) / n;
    });
  };
  place(0, byCol[0]!);
  for (let col = 1; col < cols; col++) {
    const ids = byCol[col]!;
    const key = new Map<number, number>();
    for (const ci of ids) {
      const ins = cells[ci]!.ins;
      let s = 0;
      for (const sig of ins) s += cells[cellOfSig[sig]!]!.y;
      key.set(ci, ins.length ? s / ins.length : 0.5);
    }
    ids.sort((a, b) => key.get(a)! - key.get(b)! || a - b);
    place(col, ids);
  }

  const wires: Array<[number, number]> = [];
  const feedback: Array<[number, number]> = [];
  cells.forEach((cell, ci) => {
    for (const sig of cell.ins) {
      const from = cellOfSig[sig]!;
      if (from < 0 || sig < 2) continue; // constant rails are not drawn
      (cell.kind === "latch" ? feedback : wires).push([from, ci]);
    }
  });
  return { cells, cellOfSig, cols, maxRows, counts, wires, feedback };
}

/** Lit-cell statistics for a signal vector (shown next to the die). */
export function litCount(L: DieLayout, signals: ArrayLike<number>): { lit: number; total: number } {
  let lit = 0;
  for (const c of L.cells) if (c.kind !== "const" && signals[c.sig]) lit++;
  return { lit, total: L.cells.length - 2 };
}

export type DieTheme = {
  bg: string;
  wireOff: string;
  wireOn: string;
  nandOff: string;
  nandOn: string;
  latchOff: string;
  latchOn: string;
  ioOff: string;
  ioOn: string;
};

/** Draw the die at pixel size w×h. `signals` may be empty (everything dark). */
export function drawDieShot(
  ctx: CanvasRenderingContext2D,
  L: DieLayout,
  signals: ArrayLike<number>,
  theme: DieTheme,
  w: number,
  h: number,
) {
  const pad = Math.max(6, Math.min(w, h) * 0.03);
  const iw = w - 2 * pad;
  const ih = h - 2 * pad;
  const X = (x: number) => pad + x * iw;
  const Y = (y: number) => pad + y * ih;
  const cellW = Math.max(1.5, Math.min((iw / Math.max(1, L.cols)) * 0.55, 14));
  const cellH = Math.max(1.5, Math.min((ih / Math.max(1, L.maxRows)) * 0.7, 10));
  const lit = (sig: number) => !!signals[sig];

  ctx.shadowBlur = 0;
  ctx.globalAlpha = 1;
  ctx.fillStyle = theme.bg;
  ctx.fillRect(0, 0, w, h);

  const drawWires = (on: boolean, list: Array<[number, number]>, loop: boolean) => {
    ctx.beginPath();
    for (const [a, b] of list) {
      const A = L.cells[a]!;
      const B = L.cells[b]!;
      if (lit(A.sig) !== on) continue;
      const x0 = X(A.x), y0 = Y(A.y), x1 = X(B.x), y1 = Y(B.y);
      ctx.moveTo(x0, y0);
      if (loop) ctx.bezierCurveTo(x0 + iw * 0.12, y0 - ih * 0.1, x1 - iw * 0.12, y1 - ih * 0.1, x1, y1);
      else ctx.bezierCurveTo((x0 + x1) / 2, y0, (x0 + x1) / 2, y1, x1, y1);
    }
    ctx.stroke();
  };
  ctx.lineWidth = Math.max(0.5, Math.min(w, h) / 900);
  ctx.globalAlpha = 0.3;
  ctx.strokeStyle = theme.wireOff;
  drawWires(false, L.wires, false);
  ctx.globalAlpha = 0.6;
  ctx.strokeStyle = theme.wireOn;
  ctx.shadowColor = theme.wireOn;
  ctx.shadowBlur = 4;
  drawWires(true, L.wires, false);
  ctx.globalAlpha = 0.35;
  ctx.strokeStyle = theme.latchOn;
  ctx.shadowColor = theme.latchOn;
  drawWires(true, L.feedback, true);
  ctx.globalAlpha = 1;

  for (const cell of L.cells) {
    const on = lit(cell.sig);
    let fill: string;
    if (cell.kind === "latch") fill = on ? theme.latchOn : theme.latchOff;
    else if (cell.kind === "nand" || cell.kind === "ref") fill = on ? theme.nandOn : theme.nandOff;
    else fill = on ? theme.ioOn : theme.ioOff;
    ctx.shadowColor = fill;
    ctx.shadowBlur = on ? (cell.kind === "latch" ? 12 : 6) : 0;
    ctx.fillStyle = fill;
    const big = cell.kind === "latch" ? 1.5 : 1;
    const cw = cellW * big;
    const ch = cellH * big;
    ctx.fillRect(X(cell.x) - cw / 2, Y(cell.y) - ch / 2, cw, ch);
    if (cell.kind === "latch") {
      ctx.shadowBlur = 0;
      ctx.strokeStyle = theme.latchOn;
      ctx.lineWidth = 1;
      ctx.strokeRect(X(cell.x) - cw / 2 - 1.5, Y(cell.y) - ch / 2 - 1.5, cw + 3, ch + 3);
    }
  }
  ctx.shadowBlur = 0;
}

/** Nearest cell to normalised (x, y) within radius r, or -1. */
export function cellAt(L: DieLayout, x: number, y: number, r = 0.03): number {
  let best = -1;
  let bd = r * r;
  L.cells.forEach((c, i) => {
    const d = (c.x - x) ** 2 + (c.y - y) ** 2;
    if (d < bd) {
      bd = d;
      best = i;
    }
  });
  return best;
}
