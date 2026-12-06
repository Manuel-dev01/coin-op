# TapeOut netlist format and evaluation semantics

**Status:** confirmed on X Layer mainnet (S1, 2026-11-16). The reference evaluator in `sim/src/` reproduces
on-chain `eval`/`step` with **0 mismatches** on more than 10k vectors for each of Cerebr circuits #14 (LATCH),
#12 (11 REFs) and #16 (590 NANDs). Evidence is in §6.

Sources:
- The tapeout.net frontend's netlist module and ABI fragments, as extracted in Cerebr's repo
  (`sdk/reference/`, MIT, extracted 2026-10-04). We used them only as a hypothesis.
- Everything below was then checked against the chain. The implementation in `sim/` is our own.

## 1. Signals
| Signal index | Meaning |
|---|---|
| `0` | constant 0 |
| `1` | constant 1 |
| `2 … 2+nIn-1` | circuit inputs, input bit *i* is signal `2+i` |
| `2+nIn …` | one signal per NAND/LATCH, `nOut` signals per REF, in netlist order |

**Outputs are the last `nOut` signals.** There is no output list. The canvas compiler terminates each output pin
with a double inverter for this reason.

## 2. Byte format
There is **no header**. `nIn` and `nOut` are arguments to `tapeout(bytes nl, uint32 nIn, uint32 nOut)` and are
read back with `circuitInfo(id)`. Cells are variable-length, and all integers are **big-endian**:

| Op | Encoding | Size |
|---|---|---|
| NAND | `00 · a:u24 · b:u24` | 7 bytes |
| LATCH | `01 · d:u24` | **4 bytes** (not 7) |
| REF | `02 · cpu:address(20) · id:u64 · nIn:u8 · nOut:u8 · in:u24 × nIn` | 32 + 3·nIn bytes |

Ordering rules:
- **NAND and REF inputs must refer to earlier signals.** The netlist is in topological order and the evaluator
  makes one pass.
- **A LATCH `d` may refer to any signal, including later ones.** That is how feedback works.

## 3. Evaluation: one `step` (one tick)
1. Set `s[0]=0`, `s[1]=1` and `s[2+i] = input bit i`.
2. Walk the elements in order:
   - **NAND:** `s[out] = !(s[a] & s[b])`.
   - **LATCH:** `s[out] = state[k]`, its **current** state. *k* is this latch's index in netlist order.
   - **REF:** evaluate the target circuit as one `step`, with its slice of the state. The target's outputs
     become the next `nOut` signals.
3. After the pass, each latch's next state is `s[d]` from this tick's settled values.
4. Return `(newState, outputs)`, **in that order** (confirmed).

## 4. State and IO packing
- **Bit packing:** state, inputs and outputs are bit-packed **LSB-first**. Bit *i* is `byte[i>>3] >> (i&7) & 1`.
- **State layout:** LATCHes in netlist order. A REF's sub-circuit occupies a contiguous slice of `nState(target)`
  bits at its position in the walk.
- **Lengths:** returned `outputs` is exactly `ceil(nOut/8)` bytes and `newState` exactly `ceil(nState/8)` bytes,
  so a circuit without state returns `""`.
- **Lenient input:**
  - Missing bytes read as 0.
  - Extra bytes and padding bits are ignored, in both `state` and `inputs`.
- **Canonical form:** always send canonical-length, zero-padded bytes. Leniency means two different byte strings
  can encode the same replay, so our contracts must hash a canonical encoding.

## 5. Other observed behaviour (mainnet, block 76,076,125)
- **`eval`:**
  - Reverts with `"has latch: use step"` if `nState > 0`.
  - `step` works on circuits without state; it returns `newState = ""` and the same outputs as `eval`.
- **Unknown ids:**
  - Unknown ids revert with `"no circuit"`.
  - Circuit ids start at **1**: `circuitInfo(0)` reverts.
- **`circuitInfo(id)`:** returns `(nIn, nOut, nState, gateCount)`, where `gateCount` is **flattened**: a REF
  counts its target's gates. #12 has 11 REF cells and reports `gateCount = 47`.
- **Recorded probes:** the golden answers are in `sim/test/sim.test.ts`. Some examples:
  - `step(14, 0x00, 0x01) = (0x01, 0x00)`
  - `step(14, 0x01, 0x01) = (0x02, 0x00)`
  - `eval(16, 0x000000) = 0x1000`
- **Gas:**
  - `eval(16)` costs 1,405,707 for 590 NANDs (about 2.4k per gate).
  - `step(14)` costs 91,804 for 19 cells; per-call overhead dominates for small circuits.
  - REF is expensive: #12 costs 533,080 for 47 flattened gates.
- **Public RPC (`rpc.xlayer.tech`):** the **eth_call gas cap is 50,000,000**. Larger `gas` values are silently
  clamped, not rejected. Reproduce with `scripts/measure-rpc-cap.sh`.

## 6. Reproduce
```bash
cd sim
pnpm test                                    # offline: codec round-trip, circuitInfo match, recorded chain answers
anvil --fork-url https://rpc.xlayer.tech --fork-block-number 76076125 --port 8546 --chain-id 196 &
pnpm diff --rpc http://127.0.0.1:8546 --block 76076125 --n 10000 --out reports/s1-fork-76076125.json
pnpm diff --n 100 --seed 7 --out reports/s1-live.json          # live sample on the public RPC
cd ../contracts && forge test --fork-url https://rpc.xlayer.tech
```

| Run | #14 step | #14 trajectory ticks | #12 step / eval | #16 step / eval |
|---|---|---|---|---|
| Fork @76,076,125, seed 1, n=10k (`sim/reports/s1-fork-76076125.json`) | 10,016/10,016 (incl. exhaustive 16) | 10,000/10,000 | 10,512/10,512 · 10,512/10,512 (incl. exhaustive 512) | 10,000/10,000 · 10,000/10,000 |
| Live public RPC @76,076,525, seed 7, n=100 (`sim/reports/s1-live.json`) | 116/116 | 100/100 | 612/612 · 612/612 | 100/100 · 100/100 |

## 7. Implications for COIN-OP
- **Compiler (S3).** Emit NANDs in topological order and LATCHes anywhere, since `d` can point forward. Use
  signals 0/1 for constants. Make the final `nOut` cells the outputs, adding NAND(x,x)·NAND pairs where an output
  is not already a tail cell. A Yosys `$_DFF_P_` maps to LATCH with `d = D` and `Q = the latch's signal`.
- **CAB-1 state.** State is opaque LATCH bits, packed LSB-first, `ceil(nState/8)` bytes. Checkpoints hash the
  canonical bytes.
- **Verification budget.** A chunk for one eth_call must stay under **50M gas** on the public RPC. A 400-gate cabinet
  at about 2.4k gas per gate is about 1M gas per tick, so a chunk holds about 45 ticks. COIN-OP's 30-tick chunk fits
  with margin.
- **Avoid REF in cabinet hot paths.** Measured cost: 533k gas for 47 flattened gates, more than 4× flat NAND.
