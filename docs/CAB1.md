# CAB-1 v0: the COIN-OP cabinet I/O standard

**Status:** locked (v0, 2026-11-22). Contracts (`contracts/src/Cab1.sol`), the web player (`web/src/engine/cab1.ts`)
and both launch cabinets (`circuits/carry`, `circuits/bitrain`) are built against this page.
Template: [`circuits/cab1_template.v`](../circuits/cab1_template.v). Cabinet rules: [CABINETS.md](CABINETS.md).

A CAB-1 cabinet is one TapeOut sequential circuit (NAND + LATCH, no REF). One processor `step(id, state, inputs)`
is one game tick.

## 1. Pins
All TapeOut IO is bit-packed LSB-first: bit *i* is `byte[i >> 3] >> (i & 7) & 1` (docs/NETLIST.md §4).

**Inputs, nIn = 21** (3 bytes canonical):

| Bit | Signal | Verilog port (declaration order) |
|---|---|---|
| 0 | LEFT | `input left` |
| 1 | RIGHT | `input right` |
| 2 | A | `input a` |
| 3 | B | `input b` |
| 4 | RESET | `input reset` |
| 5..20 | SEED[0..15] (u16, LSB at bit 5) | `input [15:0] seed` |

**Outputs, nOut = 86** (11 bytes canonical). They are the last 86 signals of the netlist (docs/NETLIST.md §1):

| Bit | Signal | Verilog port (declaration order) |
|---|---|---|
| 0..63 | FRAME: bit `row*8 + col` = lit; row 0 is the top row, col 0 the left column. Cabinets may draw in reverse video (objects dark on a lit field); both launch cabinets do, see CABINETS.md | `output [63:0] frame` |
| 64..79 | SCORE (u16, LSB at bit 64) | `output [15:0] score` |
| 80..81 | LIVES (u2) | `output [1:0] lives` |
| 82 | OVER | `output over` |
| 83..85 | SFX (u3 event code, 0 = none) | `output [2:0] sfx` |

**State:** `nState` LATCH bits, opaque to the engine, canonical length `ceil(nState/8)` bytes. The pre-RESET
state is all zeros (that is what the engine passes for tick 0). Its view must show OVER = 0 (the web player shows
tick 0 on its ready screen); other fields of that view are unspecified and never scored.

### How the Verilog ports become these bits
The compiler (`compiler/`, docs/COMPILER.md §2) numbers inputs and outputs by **port declaration order**, each port
LSB first, and drops the clock port named `clk`. So a cabinet module must declare exactly the ports of
`circuits/cab1_template.v`, in that order:

```verilog
module my_cabinet (
  input  wire        clk,     // implicit clock: one step() = one rising edge; not a circuit input
  input  wire        left, right, a, b, reset,
  input  wire [15:0] seed,
  output wire [63:0] frame,
  output wire [15:0] score,
  output wire [1:0]  lives,
  output wire        over,
  output wire [2:0]  sfx
);
```
The compiler prints the map, which must read
`inputs left@0 right@1 a@2 b@3 reset@4 seed[15:0]@5..20` and
`outputs frame[63:0]@0..63 score[15:0]@64..79 lives[1:0]@80..81 over@82 sfx[2:0]@83..85`.
`compiler/test/cabinets.test.ts` asserts this layout for every cabinet, and `CabinetParityTest` checks
`circuitInfo = (21, 86, …)` on-chain.

## 2. Timing (the convention everything depends on)
Let `S_t` be the state passed to tick *t* and `I_t` its inputs. Tick *t* is `step(S_t, I_t) → (S_{t+1}, O_t)`.

- **Outputs are Moore: `O_t = view(S_t)`.** The outputs of tick *t* show the state **before** tick *t*'s update.
  They never depend on `I_t`.
- So the outputs of tick *t* reflect ticks `0..t-1`, and the inputs of tick *t* first show up in `O_{t+1}`.
- `O_t` can be read for any state with any inputs, for example `step(S, 0x000000)`. A verifier that holds the
  final state of a round can read its view this way.
- Tested: for 2,000 reachable states per cabinet, random inputs give the same outputs as all-zero inputs
  ("Moore outputs" in `compiler/test/cabinets.test.ts`).

### A round
| Tick | Inputs | Outputs |
|---|---|---|
| 0 | RESET = 1, SEED = round seed, buttons 0 | `view(0…0)`: the pre-RESET state. **Never scored, never shown as a game frame.** |
| 1 | buttons of gameplay tick 1 (RESET = 0, SEED = 0) | the start screen: the state right after RESET |
| t (1 ≤ t ≤ maxTicks) | buttons of gameplay tick t | the state after gameplay ticks 1..t-1 |

- **Score:** SCORE in the outputs of the first gameplay tick `t ∈ [1, maxTicks]` whose outputs show OVER = 1;
  if there is none, SCORE in the outputs of tick `maxTicks`. This is the rule in `contracts/src/Cab1.sol`.
- Consequence of Moore timing: the buttons of tick `maxTicks` cannot change the score.
- OVER may follow LIVES = 0 by a tick. Both launch cabinets do this: the losing event on tick *t* shows as LIVES = 0
  (OVER = 0) on tick *t*+1 and as OVER = 1 on tick *t*+2. Nothing can score or cost a life in between.
- **Freeze:** once a cabinet's outputs show OVER = 1, its state must not change on any non-RESET tick
  (`newState == state`, bit for bit), starting with the first tick that shows OVER. So SCORE, LIVES and the FRAME stop changing too. Because of this, the score
  equals SCORE of the final state's view, whether or not the round ended early. Tested on every OVER tick of
  1,000 streams per cabinet (§5).
- **RESET** has priority over everything at any tick and must reset the whole state from SEED alone, so a round
  depends only on (SEED, buttons). Tested from 200 random junk states per cabinet. Engines only ever send RESET
  on tick 0 (the replay stream carries 4 button bits per gameplay tick), but the frontend may use RESET to restart.
- **SEED** is read only on a RESET tick. Cabinets ignore it on other ticks (tested by zeroing it).

## 3. SFX convention (both launch cabinets)
SFX is the event of the **previous** tick (it is state, like everything else):

| Code | Meaning |
|---|---|
| 0 | nothing |
| 1 | scored (+1) |
| 2 | lost a life (including the last one) |
| 3 | only in CARRY's power-on view (tick 0 from the all-zero state), because it stores SFX inverted. Ignore tick 0 |
| 4..7 | unused in v0 |

SFX is 0 on every tick that shows OVER = 1. Play the game-over sound on OVER's rising edge.

## 4. Cost of the standard (measured)
Every output bit must be its own netlist element at the tail (docs/NETLIST.md §1), so **86 outputs need at least 86
tail cells**. A tail cell is free only if it is also the last gate of real logic ("direct"). A constant output (an
unused pixel, SCORE's high byte) costs one NAND. An output driven by a latch costs one NAND, or two if the logic has
no inverse of it yet. From the compiler's `tail` statistics (`tail-only` = duplicated + constant + double-inverted +
new pre-inverters, i.e. NANDs that exist only because of the output list):

| Circuit | direct | duplicated | constant | double-inverted | new pre-inverters | tail-only NAND | total NAND |
|---|---|---|---|---|---|---|---|
| `cab1_template` (16-bit counter) | 0 | 0 | 69 | 17 | 0 | **86** | 220 |
| CARRY | 18 | 2 | 59 | 7 | 1 | **69** | 250 |
| BIT RAIN | 64 | 2 | 9 | 11 | 3 | **25** | 449 |

Two ways to keep a cabinet small, both used by the launch cabinets:
- **Reverse video.** A dark object on a lit field is `NAND(row, col)`, one direct tail cell per pixel. A lit object on
  a dark field needs NAND plus NOT.
- **Freeze by fixed point, not by hold.** Clear a register to a value its own next-state logic maps to itself (an XOR
  LFSR at 0) instead of adding a hold input to every bit (3 NAND per bit instead of 6 for a loadable LFSR).

## 5. Checklist for a new cabinet
1. Copy `circuits/cab1_template.v`, keep the ports, write Moore outputs (registers only).
2. RESET loads everything; OVER freezes everything; SEED is used only under RESET.
3. `npx tsx src/cli.ts build <file.v> --top <name>` and check the port map line.
4. Write a behavioural model and add the cabinet to `compiler/test/cabinets.ts`. Then
   `npx vitest run test/cabinets.test.ts` checks the layout, model parity (1,000 × 270 ticks), RTL parity, freeze,
   Moore timing, RESET determinism and SEED handling.
5. `npx tsx scripts/export-cab-fixtures.ts`, then run `CabinetParityTest` on a fork.
