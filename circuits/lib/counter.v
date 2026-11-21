// 4-bit counter with enable. Same behaviour as counter4() in sim/src/spikes.ts.
// Inputs (bit order): en. Outputs: q[3:0] = value before this tick's increment.
// One implicit clock: each processor step() is one rising edge of clk.
module counter (
  input  wire       clk,
  input  wire       en,
  output wire [3:0] q
);
  reg [3:0] cnt;
  always @(posedge clk)
    if (en) cnt <= cnt + 4'd1;
  assign q = cnt;
endmodule
