# COIN-OP documentation

Start with the [project README](../README.md). These pages go deeper.

## One-minute reading path
1. **What a game is:** [CAB1.md](CAB1.md), the I/O standard every cabinet circuit follows (ports, ticks, score and
   OVER pins), then [CABINETS.md](CABINETS.md) for CARRY and BIT RAIN and their gate counts.
2. **How it becomes a chip:** [COMPILER.md](COMPILER.md) (Verilog → Yosys/ABC → TapeOut cells) and
   [NETLIST.md](NETLIST.md) (the on-chain netlist format and the `step()` semantics our simulator reproduces bit for
   bit).
3. **How money moves:** [CONTRACTS.md](CONTRACTS.md): TournamentHub (commit–reveal, challenges, settlement),
   ReplayVerifier (re-runs a disputed chunk with `processor.step()`) and CabinetEngine (pays from the coin box).
4. **Who keeps it honest:** [WATCHTOWER.md](WATCHTOWER.md), the 24/7 verifier and keeper, and
   [TAPESEND.md](TAPESEND.md), ghost challenges and payout receipts.
5. **What could go wrong:** [SECURITY.md](SECURITY.md), the trust model, known risks and the Slither triage.
6. **What is on chain:** [DEPLOYMENTS.md](DEPLOYMENTS.md), every mainnet address and transaction.

## All documents
| Doc | What it covers |
|---|---|
| [CAB1.md](CAB1.md) | The CAB-1 cabinet I/O standard: ports, timing and round rules every game follows |
| [CABINETS.md](CABINETS.md) | The launch cabinets CARRY and BIT RAIN: rules, gate budgets, and the commands behind every number |
| [COMPILER.md](COMPILER.md) | Verilog → Yosys/ABC → TapeOut cells, and the parity checks against RTL and models |
| [NETLIST.md](NETLIST.md) | TapeOut netlist format and `eval`/`step` semantics, plus the simulator parity evidence |
| [CONTRACTS.md](CONTRACTS.md) | TournamentHub, CabinetEngine, ReplayVerifier: design, storage, invariants, gas |
| [WATCHTOWER.md](WATCHTOWER.md) | The `coinop` verifier and keeper: how claims are checked, failure modes, hosting |
| [TAPESEND.md](TAPESEND.md) | Ghost challenges and payout receipts over TapeSend |
| [SECURITY.md](SECURITY.md) | Trust model, known risks, Slither triage, pre-launch checklist, how to report a bug |
| [DEPLOYMENTS.md](DEPLOYMENTS.md) | Every mainnet address and transaction |
| [DEPLOY.md](DEPLOY.md) | The runbook used for the mainnet launch and for DeWEB publishing |
| [RESEARCH.md](RESEARCH.md) | X Layer and TapeOut facts checked on chain before the build (cited by the contract interfaces) |
| [S4.md](S4.md) | Fork tests of TapeOut containers, DeWEB and TapeSend that the integration is built on |

## Pre-build checks (S1–S4)
Before building on TapeOut, we checked four things on mainnet or on a mainnet fork. Some docs and code comments
refer to them by these labels:

| Label | Question | Where |
|---|---|---|
| S1 | What exactly do the netlist bytes and `step()` mean, and can a simulator match them bit for bit? | [NETLIST.md](NETLIST.md) |
| S2 | Can we create our own processor, mint transistors and tape out circuits? | [DEPLOYMENTS.md](DEPLOYMENTS.md), `contracts/script/S2Mainnet.s.sol` |
| S3 | Can Verilog compile to netlists the chain accepts, with parity against RTL? | [COMPILER.md](COMPILER.md) |
| S4 | Can a contract pay from a container, host a site on DeWEB, and send TapeSend messages? | [S4.md](S4.md) |
