# COIN-OP: every machine is a chip

Entry for **X Layer TapeOut Accelerate** (Build X Series). Submit by **2026-12-07 23:59 UTC**; our internal target is **12:00 UTC**.

COIN-OP is an arcade on X Layer. The rules of each game are taped out as a TapeOut NAND/LATCH circuit (a "chip"). You play at full speed in the browser on a bit-exact simulator. Before any prize is paid, the chip itself re-runs the winning game with `step()`. Each cabinet then pays out from its own ERC-6551 coin box.

## Current status and risks

The initial launch is **free play, replays and the proof page**. Prize tournaments are coming later; the COIN-OP
engine, replay verifier and tournament hub are **not deployed on mainnet**. CARRY and BIT RAIN are live TapeOut
circuits #3 and #4; see [the status log](docs/STATUS.md) for deployment evidence.

**The COIN-OP contracts and TapeOut integrations are unaudited.** Tests and simulator parity are not a security
audit. Upstream factory, container, site and messaging infrastructure can be upgraded by their owners, and future
prize promotions may lose funds. See [the security notes](docs/SECURITY.md) and [verified research](docs/RESEARCH.md).

## Files in this folder
| File | What it is |
|---|---|
| [MASTER_PROMPT.md](MASTER_PROMPT.md) | **Start here.** Paste it into a fresh Claude Code session opened in this folder. |
| [CLAUDE.md](CLAUDE.md) | Project rules and context, loaded automatically by any coding session in this folder |
| [PLAN.md](PLAN.md) | Strategy: Tracks A–D, the five ideas, the champion rationale, business model, day-by-day roadmap, risks, demo script, submission checklist |
| [docs/SPEC.md](docs/SPEC.md) | Technical build spec: repo layout, CAB-1 standard, contract interfaces, verification protocol, compiler, simulator, frontend, tests |
| [docs/RESEARCH.md](docs/RESEARCH.md) | Verified facts: addresses, ABI selectors, measured gas, ecosystem tools, competitor landscape, open questions |
| [docs/STATUS.md](docs/STATUS.md) | Progress log and current roadmap day; every session updates it |
| [scripts/measure-gas.sh](scripts/measure-gas.sh) | Reproduces the mainnet gas and ABI measurements that the plan relies on |

## Key dates
- **Mon Nov 16:** Day 0. Set up and post questions to the organizers.
- **Tue Nov 17 – Thu Nov 19:** technical spikes S1–S4.
- **Fri Nov 20:** go/no-go gate. If the sequential-logic spikes fail, fall back to AJO MACHINE (PLAN.md §8).
- **Sat Nov 28:** free-play launch (BIT RAIN, CARRY), replays and the proof page; prize tournaments come later.
- **Fri Dec 4:** feature freeze.
- **Sat Dec 5:** record the video.
- **Mon Dec 7:** submit by 12:00 UTC.

## Links
- Event page: https://web3.okx.com/xlayer/build-x-series
- Submission form: https://forms.gle/EoDNbxQ65dev1wFd9
- Support Telegram: https://t.me/+-7ouB60aYig2MmM1
- TapeOut: https://tapeout.net · whitepaper https://tapeout.net/TapeOut-Protocol.pdf · TapeKit https://github.com/TapeOutProtocol/TapeKit · FabX https://fabx.tech
