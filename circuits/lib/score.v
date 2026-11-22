// Score keeper: 8-bit saturating add, high-score register, threshold compare.
// Exercises an adder, saturation mux, magnitude comparators and register enables.
// Inputs (bit order): clr, add, delta[3:0], target[7:0].
// Outputs (bit order): score[7:0], best[7:0], win  (win is combinational: score >= target this tick).
//   clr=1        -> score <= 0
//   else add=1   -> score <= min(score + delta, 255)
//   best <= max(best, score)   (uses the score before this tick's update)
module score (
  input  wire       clk,
  input  wire       clr,
  input  wire       add,
  input  wire [3:0] delta,
  input  wire [7:0] target,
  output wire [7:0] score,
  output wire [7:0] best,
  output wire       win
);
  reg  [7:0] s;
  reg  [7:0] b;
  wire [8:0] sum = {1'b0, s} + {5'b0, delta};
  wire [7:0] sat = sum[8] ? 8'hff : sum[7:0];
  always @(posedge clk) begin
    if (clr)      s <= 8'd0;
    else if (add) s <= sat;
    if (s > b)    b <= s;
  end
  assign score = s;
  assign best  = b;
  assign win   = s >= target;
endmodule
