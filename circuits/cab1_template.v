// CAB-1 v0 cabinet template (docs/CAB1.md). Copy this module, rename it, keep the ports exactly as declared.
//
// The compiler (compiler/, docs/COMPILER.md) numbers circuit inputs and outputs by port DECLARATION ORDER,
// each port LSB first, and drops the clock port named `clk`. So this declaration order IS the bit layout:
//
//   inputs  (nIn = 21)   bit 0 LEFT | 1 RIGHT | 2 A | 3 B | 4 RESET | 5..20 SEED[0..15]
//   outputs (nOut = 86)  bit 0..63 FRAME | 64..79 SCORE[0..15] | 80..81 LIVES[0..1] | 82 OVER | 83..85 SFX[0..2]
//
//   FRAME bit (row*8 + col) = lit; row 0 is the top row, col 0 the left column.
//
// Timing (Moore): one processor step() is one tick = one rising edge of the implicit clock `clk`.
// Every output must be a function of the registers only (the state BEFORE this tick), never of this tick's
// inputs. The outputs of tick t therefore show the state after ticks 0..t-1; the inputs of tick t first
// show up in the outputs of tick t+1.
//
// Rules a cabinet must follow:
//   - RESET=1: load the start state from SEED. RESET has priority over everything else, at any tick.
//     SEED is read only on a RESET tick; on other ticks its bits must be ignored.
//   - Registers have no initial values on-chain (state starts as the caller passes it, normally all zeros);
//     a round always starts with a RESET tick, so the start state must come from RESET, not from `initial`.
//   - OVER=1 is sticky: once the outputs show OVER=1, the state must not change again until a RESET
//     (newState == state on every non-RESET tick).
//   - No REF, no memories, one clock, no inout. Keep the logic flat (REF costs ~4x per gate on-chain).
module cab1_template (
  input  wire        clk,     // implicit: one step() = one rising edge. Not a circuit input.
  input  wire        left,    // in[0]
  input  wire        right,   // in[1]
  input  wire        a,       // in[2]
  input  wire        b,       // in[3]
  input  wire        reset,   // in[4]
  input  wire [15:0] seed,    // in[5..20], read only when reset = 1
  output wire [63:0] frame,   // out[0..63], bit row*8+col, row 0 = top
  output wire [15:0] score,   // out[64..79]
  output wire [1:0]  lives,   // out[80..81]
  output wire        over,    // out[82]
  output wire [2:0]  sfx      // out[83..85], event code of the previous tick, 0 = none
);
  // Example state: a score register and a game-over flag. Replace with the cabinet's logic.
  reg [15:0] s;
  reg        o;
  always @(posedge clk) begin
    if (reset) begin
      s <= 16'd0;
      o <= 1'b0;
    end else if (!o) begin
      if (a) s <= s + 16'd1;   // placeholder rule
      if (b) o <= 1'b1;        // placeholder rule
    end
  end
  // Outputs from registers only (Moore).
  assign frame = 64'd0;
  assign score = s;
  assign lives = 2'd0;
  assign over  = o;
  assign sfx   = 3'd0;
endmodule
