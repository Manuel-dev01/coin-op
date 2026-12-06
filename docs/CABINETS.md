# Launch cabinets: CARRY and BIT RAIN

IO, timing and round rules: [CAB1.md](CAB1.md). Both cabinets are flat (no REF) and original designs. All numbers on
this page come from the commands in §6.

| | CARRY | BIT RAIN |
|---|---|---|
| Source / model | `circuits/carry/carry.v`, `model.ts` | `circuits/bitrain/bitrain.v`, `model.ts` |
| NAND (budget) | **250** (≤250) | **449** (≤450) |
| LATCH (budget) | **27** (≤50) | **70** (≤110) |
| Gates / netlist bytes | 277 / 1,858 | 519 / 3,423 |
| State bytes (canonical) | 4 | 9 |
| NANDs that exist only for the 86 CAB-1 outputs | 69 | 25 |
| **Distinct games** | **512** (uses SEED[8:0]) | **65,536** (uses all of SEED) |
| Best play in 270 ticks | 12..32, median 27 (exact, all 512 seeds) | 37..64, median 56 (beam search, 20 seeds: a lower bound) |
| SCORE register | 6 bits; cannot wrap for maxTicks ≤ 340 | 8 bits; cannot wrap for maxTicks ≤ 328 |

Keep `maxTicks` at or below those limits. Each game is fully determined by (SEED, buttons).

## 1. CARRY
- **Screen (reverse video):** a ring of 16 cells, a 6×4 rectangle in rows 2..5, cols 1..6, walked clockwise from its
  top-left corner (2,1). All cells are lit except the one the pulse is on. The corner is the **gate** (position 0);
  three constant lit pixels at (1,0), (1,1), (2,0) mark it.
- **Press A** (rising edge; holding A is one press) while the pulse is on the gate: +1, and the pulse jumps to
  position 0, 4, 8 or 12 picked by the LFSR, plus 1 if it was due to move on that tick. **Press A elsewhere:** lose a
  life. 3 lives.
- **Speed:** the pulse moves every 4 ticks at score 0..1, every 2 ticks at 2..7, every tick from 8 on. The gate window
  shrinks with it (4, 2, 1 ticks).
- **RESET:** pulse at position 15. It moves onto the gate on tick 1, so the first carry is a warm-up. A counts as released.
- **LFSR:** 9 bits, x⁹+x⁵+1, loaded with SEED[8:0], one step per tick. SEED[8:0] = 0 sticks at 0: every jump goes to 0
  (its best score is the 12 above).
- LEFT, RIGHT, B and SEED[15:9] are unused.

## 2. BIT RAIN
- **Screen (reverse video):** every cell is lit except objects and the player. Row 0 is the **cloud**, rows 1..6 the
  field, row 7 the player (one dark cell).
- **Objects:** a row holds at most one. A single dark cell is a **data bit**: +1 if you are under it when it leaves row
  6. A dark pair (lanes 2p, 2p+1) is a **glitch**: it costs a life if you are under it when it leaves. Missed data
  bits cost nothing. 3 lives. Good and bad objects differ by shape, so no blinking is needed.
- **Move:** LEFT/RIGHT move one lane per tick while held (level-triggered; both = stay), lanes 0..7, no wrap.
- **Fall:** the field shifts every N ticks, N = 4, 3, 2, 1 at scores 0..7, 8..15, 16..23, 24+. On a shift tick the
  bottom row is checked against the player's lane before that tick's move.
- **Cloud:** it shows what the LFSR would drop right now and changes every tick, like static. What it shows on a shift
  tick becomes row 1. Mix: 1/4 empty, 1/2 data bit, 1/4 glitch.
- **RESET:** empty field, player in lane 3. Tick 1 is a shift tick.
- **LFSR:** 16 bits, x¹⁶+x¹⁴+x¹³+x¹¹+1, loaded with SEED ^ 1, one step per tick. SEED = 1 sticks at 0 (empty game).
- A and B are unused.

## 3. What changed to fit the budgets
From the first versions (CARRY 332 NAND, BIT RAIN 563 NAND). Pin layout and Moore timing are unchanged.

**Both**
- Reverse video. Palette metadata can swap `on`/`off` to show bright objects; nothing on-chain depends on it.
- The LFSR steps every tick instead of once per hit/shift, so *when* you act changes what comes next. The seed alone no
  longer fixes BIT RAIN's rows: they also depend on when shifts happen, which depends on the score.
- OVER follows LIVES = 0 by one tick (CAB1.md §2).

**BIT RAIN:** still 8 lanes, 6 stored rows, a top row, 3 lives and 4 speeds. Changed:
- Row 0 was a stable preview of the next row; it is now static that only matters on shift ticks.
- Spawn mix was 1/2 empty, 3/8 data, 1/8 glitch. It is now 1/4, 1/2, 1/4: busier and more dangerous.
- The first shift is on tick 1 instead of tick 4.

**CARRY:** still 16 positions, 3 lives and a speed ramp. Changed:
- Jump targets: 4 (were 16). After a jump the pulse is 3, 4, 7, 8, 11, 12 or 15 steps from the gate, or still on it
  (only at the slower speeds).
- Speeds: 3 (were 4), ramping at scores 2 and 8.
- Score register: 6 bits (was 8). Start: position 15 (was 12).

**Difference from the original design (both versions):** the first design moved the *target*. Here the gate is fixed and the *pulse* is
moved by the LFSR, and the LFSR picks the distance to the target either way. Measured on the first version, a moving target
cost 56 more NAND and 4 more LATCH (388/32 against 332/28), because it needs a second 4→16 decoder and a comparator.

**More seed bits for CARRY:** not cheap. Each LFSR bit is 3 NAND. A 15-bit LFSR (32,768 games) measured 271 NAND against 253
on the same prototype: **+18 NAND**, over budget.
A 9-bit game space can be enumerated offline, and perfect play for a known seed can be scripted. That is true of any
seed published before the round; a small seed space also makes repeats across tournaments likely.

**Floor.** CARRY has no slack: 69 of its 250 NAND are the CAB-1 output list. We did not find a smaller version that keeps
3 lives, 3 speeds and an LFSR-driven jump; that is a search result, not a proof of minimality.

## 4. Gas (measured on an X Layer fork, block 76,738,090)
In-EVM cost of `step()` from a test contract, excluding intrinsic and calldata gas. "Round" is 271 steps: the RESET tick
plus 270 gameplay ticks (`contracts/src/Cab1.sol`), chained in one call.

| | CARRY | BIT RAIN |
|---|---|---|
| tape-out gas | 1,384,122 | 2,089,015 |
| gas per tick, min / avg / max (1,084 rows) | 685,322 / 687,337 / 709,248 | 1,258,112 / 1,262,891 and 1,260,315 (two halves) / 1,282,989 |
| gas per gate per tick | 2,481 | 2,428–2,433 |
| 271-step round (4 rounds, min–max) | 186,105,427 – 186,560,338 | 341,586,031 – 342,333,364 |
| 30-tick chunk, bare `step` loop (max) | 20,728,013 | 38,014,328 |
| 30-tick chunk through `ReplayVerifier.runChunk` | 20,963,270 | 38,179,148 |
| ticks per 50M-gas `eth_call` (bare loop, net of 21k intrinsic) | 72 | 39 |

- A 30-tick dispute chunk is 10% (CARRY) and 18% (BIT RAIN) of the 210M block gas limit, before the rest of a challenge
  transaction (calldata, storage, payout), which this test does not include.
- A full round does not fit in one 210M block for BIT RAIN; CARRY's 186M would fit but leaves little room.
- The compiler's `gates × 2,400` estimate is 1–4% low for these circuits.

## 5. Verification
| Check | Result |
|---|---|
| Netlist vs behavioural model, all outputs and registers, every tick | 0 mismatches: 1000 streams x 270 ticks for each cabinet |
| Netlist vs RTL (`sat -seq`) and model vs RTL | 0 mismatches: CARRY 1000 streams, BIT RAIN 400 streams, x 270 ticks (BIT RAIN reduced because sat -seq is slow: 2349 s with 2 jobs) |
| Test suite (`compiler/test/cabinets.test.ts`) | 22/22: budgets, CAB-1 layout, freeze on every OVER tick (164,629 and 72,453 ticks), Moore outputs, RESET determinism from 200 random states, SEED only under RESET, scripted play, negative controls |
| Fork tape-out (`CabinetParityTest`) | 11/11: `circuitInfo` and `netlist` match, 2,168/2,168 `step` rows, 8 chained rounds, and `ReplayVerifier.verifyFull` returns `Holds` for a real early-OVER round on each chip |
| CARRY perfect play, 270 steps | seeds 0x0001 / 0x00a5 / 0x1234 / 0xbeef score 21 / 17 / 19 / 21 with no life lost (greedy: press at the first chance) |

Streams (`cabStreams`): RESET + random SEED on tick 0, then a mix of random, sparse, bot, bot with mid-round RESETs,
and losing-bot input; SEED pins are random on every tick.

**Limits.** The RTL reference shares Yosys' Verilog frontend with synthesis. The models are independent of the gate structure
but were written by the same author as the Verilog, so they catch implementation errors more than misread rules. No human playtest has
been done: whether 1-tick windows at 6 Hz are fun, and whether reverse video reads well on a phone, is untested.

## 6. Reproduce
```bash
cd compiler
npx tsx src/cli.ts build ../circuits/carry/carry.v --top carry          # counts, port map
npx tsx src/cli.ts build ../circuits/bitrain/bitrain.v --top bitrain
npx vitest run test/cabinets.test.ts                                     # ~95 s
npx tsx scripts/cabinet-bounds.ts                                        # score limits, distinct games, beam search
npx tsx scripts/cabinet-parity.ts --only carry --rtl-streams 1000        # reports/cab-parity-carry.json
npx tsx scripts/cabinet-parity.ts --only bitrain --rtl-streams 400       # reports/cab-parity-bitrain.json
npx tsx scripts/export-cab-fixtures.ts                                   # contracts/test/fixtures/cab-*.json
cd ../contracts && forge test --fork-url https://rpc.xlayer.tech --fork-retries 10 --fork-retry-backoff 2000 \
  --rpc-timeout 90 --match-contract CabinetParityTest -vv
```
