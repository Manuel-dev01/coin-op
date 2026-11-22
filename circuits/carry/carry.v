// CARRY: CAB-1 v0 launch cabinet (rules: docs/CABINETS.md; IO standard: docs/CAB1.md).
//
// A carry pulse runs clockwise around a ring of 16 gates drawn as a 6x4 rectangle in the 8x8 frame.
// Ring position 0 (top-left corner) is the carry-out gate; it is always lit. Press A (rising edge) while the
// pulse is on the gate: +1 score, the ring speeds up, and the pulse is re-injected at a ring position drawn
// from the LFSR. Press A anywhere else: lose a life. 3 lives; OVER when the third life is lost.
//
// This is the "target in its own frame" form of the game: q is the distance from the gate to the pulse, so
// the gate never moves and the LFSR picks where the next pulse starts. It saves one 4->16 decoder and a 4-bit
// comparator against drawing a moving target (docs/CABINETS.md has the measured difference).
//
// State (28 bits; all zero is the pre-RESET state):
//   q[3:0]  pulse position on the ring (0 = on the gate)
//   l[8:0]  LFSR, x^9 + x^5 + 1 (Fibonacci, shifts right, fb = l[0] ^ l[5]); steps once per hit
//   s[7:0]  score (u8; it cannot wrap: a hit needs a rising edge of A, so hits <= ticks/2 < 256 for maxTicks <= 511)
//   k[1:0]  lives lost (lives = 3 - k, over = (k == 3))
//   pa      A on the previous tick (rising-edge detector)
//   d[1:0]  step divider: the pulse moves when d == 0, then d reloads with 3 - spd (period 4 - spd ticks)
//   f[1:0]  sfx of the previous tick: 1 = hit, 2 = miss with lives left (the losing miss shows as OVER, sfx 0)
//
// RESET: q = 12 (4 steps before the gate), l = SEED[8:0] ^ 9'h100, s = k = f = 0, d = 3, pa = A.
//        Only SEED[8:0] is used (a seed-dependent start position cost 12 NAND). The LFSR sticks at 0 only for
//        SEED[8:0] = 0x100; that seed still plays, but every re-injection lands on position 0.
// Speed: spd = min(s, 3): 4 ticks per step at score 0, then 3, 2, and 1 tick per step from score 3 on.
// Freeze: while over, press = 0 and the divider holds, so no register changes; pa is 1 at the losing press
//         and pa' = A | over keeps it at 1.
module carry (
  input  wire        clk,
  input  wire        left,
  input  wire        right,
  input  wire        a,
  input  wire        b,
  input  wire        reset,
  input  wire [15:0] seed,
  output wire [63:0] frame,
  output wire [15:0] score,
  output wire [1:0]  lives,
  output wire        over,
  output wire [2:0]  sfx
);
  reg [3:0] q;
  reg [8:0] l;
  reg [7:0] s;
  reg [1:0] k;
  reg       pa;
  reg [1:0] d;
  reg [1:0] f;

  wire nr    = ~reset;
  wire nov   = ~(k[0] & k[1]);          // not over
  wire run   = nov & nr;
  wire press = a & ~pa & run;
  wire on    = (q == 4'd0);
  wire hit   = press & on;
  wire miss  = press & ~on;
  wire last  = k[1] & ~k[0];            // k == 2: this miss loses the last life
  wire z     = ~(d[0] | d[1]);
  wire stp   = z & run;
  wire hi    = |s[7:2];
  wire [1:0] spd = s[1:0] | {2{hi}};    // min(s, 3)
  wire fb    = l[0] ^ l[5];
  wire [3:0] rnd = {l[8], l[6], l[3], l[1]};

  // score next, hand-structured ripple incrementer; mm folds RESET into the 'no carry' term
  wire [8:0] sc, nsc;
  assign sc[0] = hit;
  assign nsc[0] = ~hit;
  wire [7:0] sn;
  genvar m;
  generate
    for (m = 0; m < 8; m = m + 1) begin : sinc
      wire mm = nr & nsc[m];
      assign sn[m] = ~(~(s[m] & mm) & ~(~s[m] & sc[m]));
      assign nsc[m+1] = ~(s[m] & sc[m]);
      assign sc[m+1] = ~nsc[m+1];
    end
  endgenerate

  // LFSR next, hand-structured 3-way mux (load / shift / hold) with shared selects
  wire       lh = ~hit & nr;
  wire [8:0] ln = ~(~({9{reset}} & (seed[8:0] ^ 9'h100)) & ~({9{hit}} & {fb, l[8:1]}) & ~({9{lh}} & l));

  always @(posedge clk) begin
    pa <= a | (~nov & nr);
    q  <= reset ? 4'd12 : hit ? rnd : q + {3'd0, stp};
    l  <= ln;
    s  <= sn;
    k  <= nr ? k + {1'b0, miss} : 2'd0;
    d  <= reset ? 2'd3 : ~run ? d : z ? ~spd : d - 2'd1;
    f  <= {miss & ~last, hit};          // press is 0 on a RESET tick, so f clears there
  end

  // ---- view (registers only) ---------------------------------------------------------------------------
  // Pulse decoder, hand-structured (ABC keeps this form): lo/hi 2->4 predecode, one AND per ring cell.
  wire [3:0] nq = ~q;
  wire [3:0] lo = {~(~(q[1] & q[0])), ~(~(q[1] & nq[0])), ~(~(nq[1] & q[0])), ~(~(nq[1] & nq[0]))};
  wire [3:0] hq = {~(~(q[3] & q[2])), ~(~(q[3] & nq[2])), ~(~(nq[3] & q[2])), ~(~(nq[3] & nq[2]))};
  wire [15:0] ring;
  assign ring[0] = 1'b1;                // the gate (the pulse merges into it when q == 0)
  genvar i;
  generate
    for (i = 1; i < 16; i = i + 1) begin : cell
      assign ring[i] = lo[i % 4] & hq[i / 4];
    end
  endgenerate

  // Ring layout: rows 2..5, cols 1..6, clockwise from (2,1).
  //   pos  0..5  -> (2,1)..(2,6)     pos 6, 7  -> (3,6), (4,6)
  //   pos  8..13 -> (5,6)..(5,1)     pos 14,15 -> (4,1), (3,1)
  assign frame[15:0]  = 16'd0;
  assign frame[16]    = 1'b0;
  assign frame[22:17] = ring[5:0];
  assign frame[23]    = 1'b0;
  assign frame[24]    = 1'b0;
  assign frame[25]    = ring[15];
  assign frame[29:26] = 4'd0;
  assign frame[30]    = ring[6];
  assign frame[31]    = 1'b0;
  assign frame[32]    = 1'b0;
  assign frame[33]    = ring[14];
  assign frame[37:34] = 4'd0;
  assign frame[38]    = ring[7];
  assign frame[39]    = 1'b0;
  assign frame[40]    = 1'b0;
  assign frame[46:41] = {ring[8], ring[9], ring[10], ring[11], ring[12], ring[13]};
  assign frame[63:47] = 17'd0;

  assign score = {8'd0, s};
  assign lives = ~k;
  assign over  = ~nov;
  assign sfx   = {1'b0, f};
endmodule
