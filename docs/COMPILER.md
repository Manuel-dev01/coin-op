# COIN-OP compiler (`compiler/`)

Verilog → Yosys (YoWASP, in-process WebAssembly) → `$_NAND_`/`$_NOT_`/`$_DFF_P_` → TapeOut netlist bytes
(docs/NETLIST.md) + IO map + gate/gas report.

```bash
cd compiler
npx tsx src/cli.ts build ../circuits/lib/score.v --top score [--clock clk] [--out score.json] [--json]
pnpm test                      # vitest, 49 tests: mapper unit tests, parity (25 RTL streams, 1000 model streams), cabinets
pnpm parity:full               # 1000 streams x 50 ticks per circuit vs the RTL reference -> reports/s3-parity.json
pnpm export:fixtures           # contracts/test/fixtures/s3-*.json (rows cross-checked vs RTL + model first)
cd ../contracts && forge test --fork-url https://rpc.xlayer.tech --match-contract S3ParityTest -vv
```

## 1. Pipeline

| Step | Code | What |
|---|---|---|
| Yosys | `src/yosys.ts`, `src/synth.ts` | `@yowasp/yosys` **0.55.944** (pinned, see §6), files passed as an in-memory tree |
| Map | `src/map.ts` | Yosys JSON → `Element[]` (`sim/src/netlist.ts`), encoded with `encodeNetlist` and re-decoded with `decodeNetlist` as a topological-order check |
| Report | `src/report.ts`, `src/cli.ts` | NAND/LATCH/bytes, estimated gas per tick, ticks per 50M-gas eth_call |
| RTL reference | `src/rtl.ts` | Yosys `sat -seq` on the *pre-synthesis* design (§5) |
| Harness | `src/harness.ts` | port values ↔ bit vectors, run streams on `sim/`, diff traces, seeded random streams |

### Yosys script (`SYNTH_SCRIPT` in `src/synth.ts`)
```
read_verilog -sv <each file>
hierarchy -check -top <top>
synth -flatten -top <top>
async2sync
dfflegalize -cell $_DFF_P_ 01
abc -g NAND
abc -g NAND
abc -g NAND
opt_clean
check -assert
stat
write_json out.json
```
- `-flatten`: one flat module, because REF is expensive on-chain.
- `dfflegalize -cell $_DFF_P_ 01` turns every FF (enable, sync reset, etc.) into a plain posedge DFF plus logic.
- `abc -g NAND` maps to `$_NAND_` and `$_NOT_` only. Running it **3×** shrinks `score.v` from 232 to 203 combinational
  cells (counter and lfsr16 unchanged). A 4th or 6th pass gave 207; a unit-cost genlib gave 238 / 231 on score (but 66 vs 70 on lfsr16)
  (`npx tsx scripts/abc-variants.ts`). No `$_BUF_` or other cell types appear for the reference circuits.

## 2. Mapping rules (`src/map.ts`)
| Yosys | TapeOut |
|---|---|
| `$_NAND_(A,B)` | `NAND(a,b)` |
| `$_NOT_(A)` | `NAND(a,a)` |
| `$_BUF_` | alias, no cell |
| `$_DFF_P_(C,D,Q)` | `LATCH(d = D)`; Q is the latch's signal. C must be the clock port |
| bit `"0"` / `"1"` | signal 0 / 1 |
| bit `"x"` / `"z"`, undriven net | **constant 0**, with a warning |
| anything else | error (`unsupported cell types: …`) |

Signal layout: `0,1` constants · `2..2+nIn-1` inputs · then all LATCHes (DFF order in the JSON = **state bit order**) ·
then the body NANDs in DFS post-order (topological; a cycle throws `combinational loop through cell …`) · then the
**tail**: the last `nOut` signals, output bit *j* = signal `nSignals − nOut + j`.

Tail, per output bit (cheapest first):
- **direct (0 extra):** the net is a NAND/NOT whose only consumer is this output bit. The cell itself moves to the tail.
  Such cells have no other consumers, so moving them can't break topological order.
- **duplicated (1):** the net is a NAND/NOT that also feeds other logic. Emit a copy of that NAND.
- **constant (1):** `NAND(1,1)` = 0, `NAND(0,0)` = 1.
- **double-inverted (1 or 2):** the net is an input or a latch Q. Emit `NOT(x)` in the body and `NOT` of that in the
  tail. If the body already has `NOT(x)`, reuse it (1 gate). One pre-inverter is shared by all outputs driven by
  the same net.

Other checks: one clock only, and it may feed only DFF clock pins. No `inout`. Multiple drivers are an error. DFF
`init` attributes are ignored with a warning.

### IO ordering convention
- **Inputs:** input ports in **declaration order**, minus the clock port (default `clk`, `--clock` to rename).
  Each port is **LSB first**: bit *i* is the 2^i bit of the port's value (Yosys SigSpec order). Input bit *k* is
  signal `2+k`, packed LSB-first into the `inputs` bytes.
- **Outputs:** output ports in declaration order, LSB first.
- **State:** DFF order in the Yosys JSON. The ioMap names each bit (`cnt[2]`, `s[7]` …) from Yosys netnames,
  preferring a non-port name.
- The CLI prints the map (for example `clr@0 add@1 delta[3:0]@2..5 target[7:0]@6..13`). `--out` writes the full
  `ioMap` (`inputBits`, `outputBits`, `state`).
- **Clock:** single and implicit. Each `step()` is one rising edge. Outputs are combinational in
  (state before the tick, inputs), so a Moore output such as `q = cnt` shows the value *before* the tick's update,
  the same as the S2 spikes.

## 3. Reference circuits (`circuits/lib/`)
| Circuit | Behaviour |
|---|---|
| `counter.v` | 4-bit counter with enable. Same IO as `counter4()` |
| `lfsr16.v` | Loadable LFSR, x^16+x^14+x^13+x^11+1. Same IO as `lfsr16()` |
| `score.v` | 8-bit saturating add (`clr`, `add`, `delta[3:0]`), high-score register, `win = score >= target[7:0]` |

The compiled output is deterministic. These numbers are printed by `pnpm test`, `export:fixtures` and the CLI:

| Circuit | nIn/nOut/nState | NAND | LATCH | gates | bytes | tail | hand-built S2 |
|---|---|---|---|---|---|---|---|
| counter | 1/4/4 | 27 | 4 | **31** | 205 | 4 double-inv (4 reused inverters) | 34 |
| lfsr16 | 17/16/16 | 98 | 16 | **114** | 750 | 16 double-inv (4 reused) | 124 |
| score | 14/17/16 | 219 | 16 | **235** | 1,597 | 1 direct + 16 double-inv (16 reused) | n/a |

## 4. Gas
**Estimate in the CLI:** `gates × 2,400`. The basis is `eval(16)`: 1,405,707 gas for 590 NANDs, or 2,383 per gate.
Ticks per chunk is `floor(50M / estimate)`.

**Measured** on an X Layer mainnet fork at blocks 76,485,000 and 76,583,228 (`S3ParityTest -vv`; both runs gave identical gas):
- Fresh processor created with `createCPU`, as the deployer via `vm.prank`.
- Step gas is the in-EVM cost of the external `step` call from the test contract. It excludes the 21k intrinsic cost
  of a transaction or eth_call.

| Circuit | gates | tapeout gas | step gas min / avg / max (200 rows) | avg step gas per gate |
|---|---|---|---|---|
| counter | 31 | 289,290 | 83,447 / 84,711 / 85,940 | 2,732 |
| lfsr16 | 114 | 462,201 | 282,968 / 288,628 / 294,781 | 2,531 |
| score | 235 | 800,136 | 555,165 / 557,414 / 563,099 | 2,371 |

From counter to score, the marginal cost is (557,414 − 84,711) / (235 − 31) ≈ **2,317 gas per gate**, plus about
13k of fixed per-call overhead. The 2,400 estimate is therefore slightly conservative for circuits of a few hundred
gates. At that rate a 50M eth_call chunk holds 83 ticks of `score`.

## 5. Parity
**Golden model.**
- iverilog is not installed (`winget search icarus` timed out after 60 s).
- The YoWASP build has **no `sim` command** (`help sim` → "No such command").
- So the RTL reference is **Yosys `sat -seq N+1 -set-init-zero -set-at t <port> <value> … -dump_json`** run on
  `read_verilog; hierarchy; proc; flatten; opt_clean`. That is the word-level design: `$add`, `$mux`, `$gt`,
  `$ge`, `$dff`, with no techmap, no ABC and none of our mapper.
- Every input of every step is pinned and the initial state is zero, so the SAT model is unique: it is a
  simulation.
- WaveJSON position *t* gives the outputs and register values of tick *t*. Position N+1 gives the state after the
  last tick.

**Second golden.** A hand-written behavioural model per circuit (`test/reference.ts`), written from the `.v` header
comments.

**What is compared, every tick:** all output ports, all registers before the tick, and the state after the last tick.

**Streams.**
- Random and seeded (`randomStreams`): per stream and per port, a bit density p.
- p is often near 0 or 1, so control inputs are sometimes rare. Data inputs are sometimes near all-ones, which
  exercises saturation and carries.

**Results.**
| Check | Command | Result |
|---|---|---|
| A, full: netlist vs RTL vs model, 1000 streams × 50 ticks per circuit | `pnpm parity:full` | **0 mismatches** vs RTL and vs model, for each of counter, lfsr16 and score: 1000 streams, 50,000 ticks compared per circuit (seed 1; 21 s / 47 s / 104 s). Report: `compiler/reports/s3-parity.json` |
| A, default: 25 RTL streams + 1000 model streams per circuit; also matches the hand-built S2 netlists on 1000 streams | `pnpm test` | all pass (49 tests in 3 files on 2026-12-06; this check was 27 tests in 2 files when first written) |
| Negative controls | `pnpm test` | output-0-stuck and latch-0-stuck mutants are caught by both goldens. Stuck-at-1 sweep over every NAND, 20 streams vs the model: counter 27/27, lfsr16 98/98, score 215/219 killed |
| B: on-chain | `forge test --fork-url https://rpc.xlayer.tech --match-contract S3ParityTest -vv` | 3 tapeouts, `circuitInfo` and `netlist(id)` equal the compiled values, **600/600 step rows** (3 × 4 streams × 50 ticks) match `(newState, outputs)` |

## 6. Gotchas and known limitations
- **YoWASP version.** `@yowasp/yosys` 0.71.x (release and dev) is built with wasm exnref.
  - Under Node 24 it fails with "invalid value type 'exn'" unless `--experimental-wasm-exnref` is set.
  - With the flag set, `abc` still dies with an uncaught `WebAssembly.Exception`.
  - 0.55.944 works with no flags. Pin it.
  - The first run per process compiles the roughly 70 MB wasm, which takes about 1–3 s.
- **x values** become constant 0, with a warning. Yosys usually removes them before the mapper sees them.
- **DFF init values are ignored.** On-chain state is whatever the caller passes, normally zeros, and the RTL
  reference uses `-set-init-zero` to match. Use a normal reset input if a design needs a non-zero start state.
- **Async resets** are converted by `async2sync`: the reset acts at the tick, and Q is muxed combinationally.
  - Only one clock is supported. The clock may not be used as data.
  - There is no latch inference (`$_DLATCH_` is rejected as unsupported).
  - Memories are lowered to FFs by `synth`. This is untested, and `sat` RTL reference support for memories has not
    been checked.
- **Shared Verilog frontend.** The RTL reference uses the same `read_verilog` frontend as synthesis. A frontend bug
  would affect both. The behavioural models and the hand-built S2 netlists are the independent checks.
- **Speed.** The RTL reference costs about 21 / 47 / 104 ms per 50-tick stream for counter / lfsr16 / score in the last full run (2026-11-22), and roughly 3× that under memory pressure (2026-11-21).
  That is why the default test uses 25 RTL streams and the 1000-stream run is a script.
- **Gate count.** The 3× ABC recipe is empirical. NOT costs as much as NAND on-chain but ABC prices it lower, so
  there is room for a unit-cost mapper later.
