# COIN-OP documentation

Start with the [project README](../README.md). These pages go deeper, roughly in the order a reviewer would read them.

| Doc | What it covers |
|---|---|
| [CAB1.md](CAB1.md) | The CAB-1 cabinet I/O standard: ports, timing and round rules every game follows |
| [CABINETS.md](CABINETS.md) | The launch cabinets CARRY and BIT RAIN: rules, gate budgets, and the commands behind every number |
| [NETLIST.md](NETLIST.md) | TapeOut netlist format and `eval`/`step` semantics, plus the simulator parity evidence |
| [COMPILER.md](COMPILER.md) | Verilog → Yosys/ABC → TapeOut cells, and the parity checks against RTL and models |
| [CONTRACTS.md](CONTRACTS.md) | TournamentHub, CabinetEngine, ReplayVerifier: design, storage, invariants, gas |
| [WATCHTOWER.md](WATCHTOWER.md) | The `coinop` verifier and keeper: how claims are checked, failure modes, hosting |
| [TAPESEND.md](TAPESEND.md) | Ghost challenges and payout receipts over TapeSend |
| [SECURITY.md](SECURITY.md) | Trust model, known risks, Slither triage, pre-launch review, how to report a bug |
| [DEPLOYMENTS.md](DEPLOYMENTS.md) | Every mainnet address and transaction |
| [DEPLOY.md](DEPLOY.md) | The runbook used for the mainnet launch and for DeWEB publishing |
| [RESEARCH.md](RESEARCH.md) | X Layer and TapeOut facts checked on chain before the build (cited by the contract interfaces) |
| [S4.md](S4.md) | Fork tests of TapeOut containers, DeWEB and TapeSend that the integration is built on |
