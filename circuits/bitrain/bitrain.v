// BIT RAIN: CAB-1 v0 launch cabinet (rules: docs/CABINETS.md; IO standard: docs/CAB1.md).
//
// Bits rain down 8 lanes. Frame rows 0..6 are the field (row 0 at the top), row 7 is the player.
// A single lit cell is a data bit: be under it when it leaves the bottom row for +1. A 2-wide block (two lit
// cells side by side, lanes 2p and 2p+1) is a glitch: be under it when it leaves and you lose a life.
// Good bits are never horizontally adjacent, so a lit pair is always a glitch. 3 lives.
// The field shifts down every N ticks; N = 4 - min(score >> 3, 3) (4, 3, 2, then 1 tick per row from 24).
// LEFT/RIGHT move the player one lane per tick while held (both or neither: stay); no wrap-around.
//
// Field encoding (6 bits per row instead of 8): a row holds at most one object.
//   H[r][3:0]  one-hot lane pair (0 = empty row); Lo[r][1:0] half: 01 = left lane, 10 = right lane, 11 = both
//   cell (r, c) lit  <=>  H[r][c >> 1] & Lo[r][c & 1]
//
// State (69 bits; all zero is the pre-RESET state):
//   H/Lo  rows 1..6 x 6 bits (row 0 is the spawn preview, computed from l, not stored)
//   l[15:0] LFSR x^16+x^14+x^13+x^11+1, fb = l[0]^l[2]^l[3]^l[5], shifts right (as circuits/lib/lfsr16.v)
//   P[2:0] player lane                     s[7:0]  score (u8, see docs/CABINETS.md for the no-wrap bound)
//   k[1:0] lives lost (over = k == 3)      d[1:0]  shift divider    f[1:0] sfx of the previous tick
//
// On a shift tick (d == 0 and not over), using the state before the tick:
//   - the bottom row leaves the field: if it covers lane P, a single bit scores +1, a glitch costs a life;
//   - every row moves down one; row 1 takes the preview row 0, then the LFSR steps once. Row 0 is:
//       object present  l[0]            (1/2)       glitch   l[3] & l[6]   (1/4 of objects)
//       lane pair       {l[9], l[12]}               half     l[15] (good bits only)
// So the sequence of spawned rows depends only on SEED, not on the player.
// RESET: field empty, P = 3, l = SEED ^ 16'h8000 (only SEED = 0x8000 gives a stuck LFSR: no spawns),
//        s = k = f = 0, d = 3.
// Freeze: while over, shifts and moves are disabled and the divider holds, so no register changes.
module bitrain (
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
  // Stored rows 1..6 (row r at H[4r-1 : 4r-4], Lo[2r-1 : 2r-2]). Frame row 0 is not stored: it is the
  // spawn preview, a function of the LFSR, and it is exactly what enters row 1 on the next shift.
  reg [23:0] H;
  reg [11:0] Lo;
  reg [2:0]  P;
  reg [15:0] l;
  reg [7:0]  s;
  reg [1:0]  k;
  reg [1:0]  d;
  reg [1:0]  f;

  wire nr  = ~reset;
  wire nov = ~(k[0] & k[1]);
  wire run = nov & nr;
  wire z   = ~(d[0] | d[1]);
  wire sh  = z & run;                    // shift this tick
  wire ho  = ~sh & nr;                   // hold (both selects are 0 on RESET, which clears the field)
  wire hi  = |s[7:5];
  wire [1:0] lvl = s[4:3] | {2{hi}};     // min(s >> 3, 3)
  wire fb  = l[0] ^ l[2] ^ l[3] ^ l[5];

  // spawn (= frame row 0)
  wire       v  = l[0];
  wire       g  = l[3] & l[6];
  wire [1:0] pp = {l[9], l[12]};
  wire [3:0] Hs = {v & pp[1] & pp[0], v & pp[1] & ~pp[0], v & ~pp[1] & pp[0], v & ~pp[1] & ~pp[0]};
  wire [1:0] Ls = {g | l[15], g | ~l[15]};

  // bottom row (row 6) vs player
  wire [3:0] Hb = H[23:20];
  wire [1:0] Lb = Lo[11:10];
  wire under = Hb[P[2:1]] & Lb[P[0]];
  wire gl    = Lb[0] & Lb[1];
  wire catch = sh & under & ~gl;
  wire hurt  = sh & under & gl;
  wire last  = k[1] & ~k[0];

  // player
  wire mvR = right & ~left & run & ~(P == 3'd7);
  wire mvL = left & ~right & run & ~(P == 3'd0);

  // score next, hand-structured ripple incrementer; mm folds RESET into the 'no carry' term
  wire [8:0] sc, nsc;
  assign sc[0] = catch;
  assign nsc[0] = ~catch;
  wire [7:0] sn;
  genvar m;
  generate for (m = 0; m < 8; m = m + 1) begin : sinc
    wire mm = nr & nsc[m];
    assign sn[m] = ~(~(s[m] & mm) & ~(~s[m] & sc[m]));
    assign nsc[m+1] = ~(s[m] & sc[m]); assign sc[m+1] = ~nsc[m+1];
  end endgenerate
  // Field and LFSR: hand-structured muxes with shared selects (ABC maps the if/else form ~100 NAND worse).
  wire [23:0] Hin = {H[19:0], Hs};
  wire [11:0] Lin = {Lo[9:0], Ls};
  always @(posedge clk) begin
    H  <= ~(~({24{sh}} & Hin) & ~({24{ho}} & H));
    Lo <= ~(~({12{sh}} & Lin) & ~({12{ho}} & Lo));
    P  <= reset ? 3'd3 : P + {2'd0, mvR} - {2'd0, mvL};
    l  <= ~(~({16{reset}} & (seed ^ 16'h8000)) & ~({16{sh}} & {fb, l[15:1]}) & ~({16{ho}} & l));
    s  <= sn;
    k  <= nr ? k + {1'b0, hurt} : 2'd0;
    d  <= reset ? 2'd3 : ~run ? d : z ? ~lvl : d - 2'd1;
    f  <= {hurt & ~last, catch};
  end

  // ---- view (registers only) ---------------------------------------------------------------------------
  wire [2:0] nP = ~P;
  wire [3:0] pq = {~(~(P[2] & P[1])), ~(~(P[2] & nP[1])), ~(~(nP[2] & P[1])), ~(~(nP[2] & nP[1]))};
  wire [27:0] Hv = {H, Hs};
  wire [13:0] Lv = {Lo, Ls};
  genvar rr, c;
  generate
    for (rr = 0; rr < 7; rr = rr + 1) begin : row
      for (c = 0; c < 8; c = c + 1) begin : col
        assign frame[rr * 8 + c] = Hv[rr * 4 + c / 2] & Lv[rr * 2 + c % 2];
      end
    end
    for (c = 0; c < 8; c = c + 1) begin : player
      assign frame[56 + c] = pq[c / 2] & ((c % 2) ? P[0] : nP[0]);
    end
  endgenerate

  assign score = {8'd0, s};
  assign lives = ~k;
  assign over  = ~nov;
  assign sfx   = {1'b0, f};
endmodule
