// CARRY: CAB-1 v0 launch cabinet (rules: docs/CABINETS.md; IO standard: docs/CAB1.md).
//
// A carry pulse runs clockwise around a ring of 16 cells drawn as a 6x4 rectangle. Ring position 0 (top-left
// corner of the ring) is the carry-out gate. The ring is drawn in reverse video: all 16 cells are lit except the
// one the pulse is on (one NAND per cell instead of NAND + NOT). Three lit pixels outside the corner mark the gate.
// Press A (rising edge) while the pulse is on the gate: +1, and the pulse jumps to a ring position picked by the
// LFSR. Press A anywhere else: lose a life. 3 lives.
//
// State (27 bits; all zero is the pre-RESET state):
//   q[3:0]  pulse position on the ring (0 = on the gate)
//   l[8:0]  LFSR x^9 + x^5 + 1 (shifts right, new bit 8 = l[0] ^ l[5]); steps every tick while the game runs
//   s[5:0]  score (max reachable in 270 gameplay ticks: compiler/scripts/cabinet-bounds.ts)
//   k[1:0]  lives lost (lives = 3 - k)
//   o       OVER
//   npa     NOT (A on the previous tick)
//   d[1:0]  step divider
//   f[1:0]  inverted sfx of the previous tick: f[0] = ~hit, f[1] = ~miss
//
// Step: the pulse moves on ticks where (d[0] & (d[1] | f1)) | f2, with f2 = score >= 8 and f1 = score bit 1 or 2
// (f1 only matters below 8): every 4 ticks at score 0..1, every 2 ticks at 2..7, every tick from 8 on.
// Hit:  q' = {l[8], l[4], 0, 0} + (1 if the pulse was due to move).
// Over: the third miss sets k = 3. On the next tick (LIVES = 0, OVER = 0) the chip stops: alive = 0 puts l, d, npa
//       and f at their fixed points and sets o. So from the first tick whose outputs show OVER = 1 no register
//       changes until RESET. Nothing can score or cost a life on the in-between tick.
// RESET: q = 15 (one step before the gate), l = SEED[8:0], s = k = o = 0, d = 3, A treated as released.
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
  localparam SW = 6;
  reg [3:0]    q;
  reg [8:0]    l;
  reg [SW-1:0] s;
  reg [1:0]    k;
  reg          o;
  reg          npa;
  reg [1:0]    d;
  reg [1:0]    f;

  wire nr    = ~reset;
  wire nov   = ~(k[0] & k[1]);
  wire alive = nov & nr;

  // pulse position decode (shared by the view and the gate test)
  wire [3:0] nq = ~q;
  wire [3:0] lo = {q[1] & q[0], q[1] & nq[0], nq[1] & q[0], nq[1] & nq[0]};
  wire [3:0] hq = {q[3] & q[2], q[3] & nq[2], nq[3] & q[2], nq[3] & nq[2]};

  wire on    = lo[0] & hq[0];
  wire press = a & npa & alive;
  wire hit   = press & on;
  wire miss  = press & ~on;

  wire f2  = |s[SW-1:3];
  wire f1  = s[2] | s[1];
  wire stp = ((d[0] & (d[1] | f1)) | f2) & alive;

  // score next: ripple incrementer; RESET forces every carry to 1 and every mm to 0, which clears the register
  wire [SW-1:0] sn;
  wire [SW:0]   c;
  assign c[0] = hit;
  genvar m;
  generate
    for (m = 0; m < SW; m = m + 1) begin : inc
      wire n  = ~(s[m] & c[m]);
      wire mm = ~c[m+1];
      assign c[m+1] = ~(n & nr);
      assign sn[m] = ~(~(s[m] & mm) & ~(c[m] & mm));
    end
  endgenerate

  always @(posedge clk) begin
    npa  <= ~(a & alive);
    q    <= (q + {3'd0, stp}) | {hit & l[8], hit & l[4], 2'b00} | {4{reset}};  // a hit happens only at q == 0
    l    <= ~(~({9{reset}} & seed[8:0]) & ~({9{alive}} & {l[0] ^ l[5], l[8:1]}));
    s    <= sn;
    k[0] <= (k[0] ^ miss) & nr;
    k[1] <= ~(~(k[1] & nr) & ~(k[0] & miss));
    o    <= ~nov & nr;
    d[0] <= ~(alive & d[0]);
    d[1] <= ~(alive & (d[1] ^ ~d[0]));
    f    <= {~miss, ~hit};
  end

  // ---- view (registers only) ---------------------------------------------------------------------------
  wire [15:0] ring;
  genvar i;
  generate
    for (i = 0; i < 16; i = i + 1) begin : cell
      assign ring[i] = ~(lo[i % 4] & hq[i / 4]);
    end
  endgenerate
  // Ring layout: rows 2..5, cols 1..6, clockwise from (2,1).
  //   pos 0..5 -> (2,1)..(2,6)   6,7 -> (3,6),(4,6)   8..13 -> (5,6)..(5,1)   14,15 -> (4,1),(3,1)
  // Gate marker (constant): (1,0), (1,1), (2,0).
  assign frame[7:0]   = 8'd0;
  assign frame[15:8]  = 8'b00000011;
  assign frame[16]    = 1'b1;
  assign frame[22:17] = ring[5:0];
  assign frame[24:23] = 2'd0;
  assign frame[25]    = ring[15];
  assign frame[29:26] = 4'd0;
  assign frame[30]    = ring[6];
  assign frame[32:31] = 2'd0;
  assign frame[33]    = ring[14];
  assign frame[37:34] = 4'd0;
  assign frame[38]    = ring[7];
  assign frame[40:39] = 2'd0;
  assign frame[46:41] = {ring[8], ring[9], ring[10], ring[11], ring[12], ring[13]};
  assign frame[63:47] = 17'd0;

  assign score = {{(16-SW){1'b0}}, s};
  assign lives = ~k;
  assign over  = o;
  assign sfx   = {1'b0, ~f};
endmodule
