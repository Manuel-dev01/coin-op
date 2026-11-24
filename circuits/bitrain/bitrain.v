// BIT RAIN: CAB-1 v0 launch cabinet (rules: docs/CABINETS.md; IO standard: docs/CAB1.md).
//
// Bits rain down 8 lanes onto the player. The whole frame is in reverse video: every cell is lit except where
// there is an object or the player (one NAND per cell instead of NAND + NOT). Frame row 0 is the cloud, rows 1..6
// are the field, row 7 is the player.
// A single dark cell is a data bit: be under it when it leaves the bottom field row for +1. A dark pair (lanes 2p
// and 2p+1) is a glitch: be under it when it leaves and you lose a life. A row holds at most one object, so a dark
// pair is always a glitch. 3 lives. LEFT/RIGHT move one lane per tick while held (both: stay); no wrap-around.
//
// State (70 bits; all zero is the pre-RESET state):
//   H[23:0], Lo[11:0]  field rows 1..6: row r has H[4r-1:4r-4] one-hot lane pair, Lo[2r-1:2r-2] = 00 empty,
//                      01 bit in the left lane of the pair, 10 bit in the right lane, 11 glitch
//   l[15:0]  LFSR x^16+x^14+x^13+x^11+1 (shifts right, new bit 15 = l0^l2^l3^l5); steps every tick while running
//   P[2:0]   player lane            s[7:0]  score (no-wrap bound: docs/CABINETS.md)
//   k[1:0]   lives lost             o       OVER
//   d[1:0]   shift divider          f[1:0]  sfx of the previous tick: f[0] = caught a bit, f[1] = hit by a glitch
//
// The cloud is what the LFSR would drop right now: pair {l[9], l[12]}, kind {l[15], l[6]} (00 nothing, 01/10 data
// bit, 11 glitch). It changes every tick; whatever it shows on a shift tick enters field row 1.
// Shift tick (d == 0): the bottom row leaves (catch / hit, against the player's lane before this tick's move), rows
// move down one, the cloud enters row 1. d then reloads with 3 - min(score >> 3, 3): the field moves every 4, 3, 2,
// and from score 24 on every 1 tick. After RESET d = 0, so the first gameplay tick is a shift tick.
// Over: the third glitch sets k = 3. On the next tick (LIVES = 0, OVER = 0) alive = 0 clears l, d and f (their fixed
//       points), holds everything else and sets o. So from the first tick whose outputs show OVER = 1 no register
//       changes until RESET. Nothing scores or hurts on the in-between tick.
// RESET: field empty, P = 3, l = SEED ^ 1 (only SEED = 1 gives a stuck, empty cloud), s = k = o = d = f = 0.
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
  localparam SW = 8;
  reg [23:0]   H;
  reg [11:0]   Lo;
  reg [15:0]   l;
  reg [2:0]    P;
  reg [SW-1:0] s;
  reg [1:0]    k;
  reg          o;
  reg [1:0]    d;
  reg [1:0]    f;

  wire nr    = ~reset;
  wire nov   = ~(k[0] & k[1]);
  wire alive = nov & nr;
  wire z     = ~(d[0] | d[1]);
  wire sh    = z & alive;                // shift this tick
  wire ho    = ~sh & nr;                 // hold (both selects are 0 on RESET, which clears the field)
  wire [1:0] lvl = s[4:3] | {2{|s[SW-1:5]}};   // min(s >> 3, 3)

  // cloud (= frame row 0)
  wire [3:0] Hs = {l[9] & l[12], l[9] & ~l[12], ~l[9] & l[12], ~l[9] & ~l[12]};
  wire [1:0] Ls = {l[15], l[6]};

  // player lane decode (shared by the view, the clamp and the collision test)
  wire [2:0] nP = ~P;
  wire [3:0] pq = {P[2] & P[1], P[2] & nP[1], nP[2] & P[1], nP[2] & nP[1]};

  // bottom row (frame row 6) vs player
  wire [3:0] Hb = H[23:20];
  wire [1:0] Lb = Lo[11:10];
  wire under = (|(Hb & pq)) & ((Lb[1] & P[0]) | (Lb[0] & nP[0]));
  wire both  = Lb[1] & Lb[0];
  wire catch = sh & under & ~both;
  wire hurt  = sh & under & both;

  wire mvR = right & ~left & alive & ~(pq[3] & P[0]);
  wire mvL = left & ~right & alive & ~(pq[0] & nP[0]);

  // score next: ripple incrementer; RESET forces every carry to 1 and every mm to 0, which clears the register
  wire [SW-1:0] sn;
  wire [SW:0]   c;
  assign c[0] = catch;
  genvar m;
  generate
    for (m = 0; m < SW; m = m + 1) begin : inc
      wire n  = ~(s[m] & c[m]);
      wire mm = ~c[m+1];
      assign c[m+1] = ~(n & nr);
      assign sn[m] = ~(~(s[m] & mm) & ~(c[m] & mm));
    end
  endgenerate

  // Field: hand-structured muxes with shared selects (ABC maps the if/else form worse).
  wire [23:0] Hin = {H[19:0], Hs};
  wire [11:0] Lin = {Lo[9:0], Ls};
  always @(posedge clk) begin
    H    <= ~(~({24{sh}} & Hin) & ~({24{ho}} & H));
    Lo   <= ~(~({12{sh}} & Lin) & ~({12{ho}} & Lo));
    l    <= ~(~({16{reset}} & (seed ^ 16'd1)) & ~({16{alive}} & {l[0] ^ l[2] ^ l[3] ^ l[5], l[15:1]}));
    P    <= reset ? 3'd3 : P + {2'd0, mvR} - {2'd0, mvL};
    s    <= sn;
    k[0] <= (k[0] ^ hurt) & nr;
    k[1] <= ~(~(k[1] & nr) & ~(k[0] & hurt));
    o    <= ~nov & nr;
    d    <= {2{alive}} & (z ? ~lvl : d - 2'd1);
    f    <= {hurt, catch};
  end

  // ---- view (registers only) ---------------------------------------------------------------------------
  wire [27:0] Hv = {H, Hs};
  wire [13:0] Lv = {Lo, Ls};
  genvar rr, cc;
  generate
    for (rr = 0; rr < 7; rr = rr + 1) begin : row
      for (cc = 0; cc < 8; cc = cc + 1) begin : col
        assign frame[rr * 8 + cc] = ~(Hv[rr * 4 + cc / 2] & Lv[rr * 2 + cc % 2]);
      end
    end
    for (cc = 0; cc < 8; cc = cc + 1) begin : player
      assign frame[56 + cc] = ~(pq[cc / 2] & ((cc % 2) ? P[0] : nP[0]));
    end
  endgenerate

  assign score = {{(16-SW){1'b0}}, s};
  assign lives = ~k;
  assign over  = o;
  assign sfx   = {1'b0, f};
endmodule
