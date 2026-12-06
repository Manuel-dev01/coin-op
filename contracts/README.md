# contracts (Foundry)

Solidity ^0.8.24. The four COIN-OP contracts are live on X Layer mainnet (addresses: [docs/DEPLOYMENTS.md](../docs/DEPLOYMENTS.md)):

| Contract | Role |
|---|---|
| `TournamentHub` | sponsored tournaments: commit, reveal, challenge, finalize, settle |
| `CabinetEngine` | holds the cabinet circuit NFTs and pays prizes out of each cabinet's ERC-6551 coin box |
| `ReplayVerifier` | re-executes a disputed 30-tick chunk with the processor's `step()` |
| `ChallengeRelay` | event-only request board for TapeSend ghost challenges (no owner, no funds) |

Design, storage and invariants: [docs/CONTRACTS.md](../docs/CONTRACTS.md). Security notes: [docs/SECURITY.md](../docs/SECURITY.md).

```bash
forge test --no-match-path "test/fork/*"              # unit and invariant tests
forge test --fork-url https://rpc.xlayer.tech          # everything, including fork tests against the real TapeOut contracts
```
