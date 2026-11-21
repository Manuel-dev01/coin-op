// Loadable 16-bit Fibonacci LFSR. Same behaviour as lfsr16() in sim/src/spikes.ts.
// Polynomial x^16 + x^14 + x^13 + x^11 + 1, fb = s0 ^ s2 ^ s3 ^ s5, next = (s >> 1) | (fb << 15).
// Inputs (bit order): load, seed[15:0]. Outputs: state[15:0] (before this tick).
module lfsr16 (
  input  wire        clk,
  input  wire        load,
  input  wire [15:0] seed,
  output wire [15:0] state
);
  reg  [15:0] s;
  wire        fb = s[0] ^ s[2] ^ s[3] ^ s[5];
  always @(posedge clk)
    s <= load ? seed : {fb, s[15:1]};
  assign state = s;
endmodule
