# TapeSend: ghost challenges and payout receipts

COIN-OP sends two kinds of TapeSend message, both **from the lobby container**: circuit #1 on the COIN-OP processor,
container `0x996907b94e58d33C469Fc6ac572C0a212D06b507`, held by the deployer EOA.

- **Ghost challenge.** A player asks for their finished run to be delivered to a friend's address.
- **Payout receipt.** After a prize leg is paid from a cabinet's coin box, the winner gets a receipt.

Hub facts are in [S4.md](S4.md) §3. In short:
- Only the lobby NFT's holder can call `hub.send`, and the message is recorded as coming from the container.
- Any well-formed endpoint is accepted: `uint32(0) ‖ uint64(196) ‖ address`, for a wallet or a container.
- Payloads are 1 to 16,000 B and exist only in the `Sent` event.
- Sending costs gas only.

| Part | Path |
|---|---|
| Request board (event only) | `contracts/src/ChallengeRelay.sol`, deploy script `contracts/script/ChallengeRelay.s.sol` |
| Message format, inbox reader, request calldata (browser and relay share it) | `web/src/engine/tapesend.ts` |
| Relay and receipt sender | `watchtower/src/relay.ts`, `watchtower/src/receipts.ts`, command `coinop relay` |
| Tests | `contracts/test/unit/ChallengeRelay.t.sol`, `contracts/test/fork/ChallengeRelayFork.t.sol`, `web/test/tapesend.test.ts`, `watchtower/test/unit/relay.test.ts`, `watchtower/test/e2e/relay.test.ts` |

## 1. Flow

**Ghost challenge.**
1. The player finishes a practice run. The ghost link is `#/ghost/<cabinet>/<replayFragment>` ([engine/ghost.ts](../web/src/engine/ghost.ts)).
2. The player enters a friend's address. Their wallet sends `ChallengeRelay.request(to, cabinetId, replayBlob)`.
   - `cabinetId` is the circuit id on our processor (3 = CARRY, 4 = BIT RAIN).
   - `replayBlob` is the replay codec of `engine/replay.ts`, at most 140 B.
   - The player pays the gas (about 74k gas). This is the only step that needs the player's wallet.
3. `coinop relay` reads request `id` with `count()` and `blockOf(id)`, plus a one-block `eth_getLogs`, so the 100-block
   log cap never matters. It then:
   - decodes the blob and re-runs it on the chip simulator. The run must be exactly one finished round with a score of
     at least 1.
   - applies the limits in §4;
   - builds the message with **the score it computed** (never a score from the request);
   - sends `hub.send(processor, 1, endpoint(to), ref = bytes32(id), payload)` as the lobby holder.
4. The friend sees the message in COIN-OP's inbox, which reads `inboxPage` for their wallet's endpoint. A TapeSend client
   also shows it if the friend gave a container address (§5). Opening the link re-runs the chip in the friend's browser.

**Payout receipt.**
1. With `--hub <TournamentHub>`, the relay checks each tournament on every pass.
2. For each **paid** Prize leg of a finalized tournament, it sends one receipt to the winner's endpoint, with
   `ref = keccak256(abi.encode("coinop.receipt.v1", hub, tid, legIndex))`.
3. The payout tx hash comes from `LegPaid` logs, searched in 100-block windows from the last block where the leg was seen
   unpaid, or up to `--max-back` blocks (default 2000) back.
   - If the hash is not found, the receipt says "tx see proof" rather than guess one.
   - The proof link is the tournament page.

Requests are handled strictly in id order. If a request's log can't be read, the pass stops and is retried; the request
is never skipped. Each decision is written to `relay-state.json` before the next request is handled.
- Sending uses the watchtower's crash-safe `Sender` (every signed attempt is stored before broadcast).
- Before every send, the relay checks the lobby's outbox digests. A crash between broadcast and state write therefore
  never sends twice.

## 2. Payload format

The payload is a **TAP-10 v2 public message**, which TapeSend clients open without a key:
`"TS"` (`0x54 0x53`) · `0x02` · `0x00` (public) · UTF-8 JSON `{"v":1,"kind":"message","subject":…,"body":…}`.

- The lead's design said "plain UTF-8 text". The TapeKit source shows the official client rejects a payload without the
  `TS 02` header as "unsupported" (§5).
- So the bilingual plain text goes in `body`. `parseMessage` reads the link back, and also accepts raw UTF-8.

Challenge (`<…>` are filled in per message; on the fork, a 270-tick BIT RAIN challenge made a 1,156 B `hub.send` calldata):
```
subject: COIN-OP ghost challenge · 幽灵挑战
body:    COIN-OP ghost challenge from 0xPlayer…: beat <score> on BIT RAIN → https://1-2-441.tapekit.org/#/ghost/bit-rain/<replayFragment>
         幽灵挑战，来自 0xPlayer…：在《比特雨》中超过 <score> 分 → (same link)
         Score recomputed on the chip by the COIN-OP relay; your browser re-runs it when you open the link. 分数由…
```
Receipt:
```
subject: COIN-OP receipt · 收据
body:    COIN-OP receipt: paid <amount> USD₮0 to 0xWinner… · tournament <tid> · BIT RAIN score <score> · tx 0x… · proof https://1-2-441.tapekit.org/#/tournament/<tid>
         收据：已向 0xWinner… 支付 <amount> USD₮0 · 锦标赛 <tid> · 《比特雨》得分 <score> · 交易 0x… · 证明 …
```

**Trust.** Anyone with an opened container can send any text to any endpoint, including a fake "receipt".
- `readInbox` marks a message **official** only when both hold:
  - the hub's inbox entry says it came from the lobby container;
  - the payload from the `Sent` log hashes to the entry's digest.
- The UI must show everything else as unofficial. A challenge's score is a claim until the link has been re-run.

## 3. Running it

```bash
cd watchtower
COINOP_RELAY=0x… pnpm coinop relay --hub 0x…            # dry run: decides everything, prints what it would send, writes nothing
LOBBY_PK=… pnpm coinop relay --send --hub 0x…            # LOBBY_PK = the key of the lobby NFT's holder (today the deployer)
```
Other options:
- `--rpc url1,url2` (use two), `--interval 10`, `--once` and `--data dir`.
- `--per-sender 5`, `--per-pair 1` and `--per-hour 30`.
- `--min-balance 0.002` (OKB) and `--max-back 2000`.

The relay sends nothing and raises a critical alert if the key no longer holds the lobby NFT or its balance is below
`--min-balance`. Keys are read from the environment only and are redacted from all output.

**Key exposure.** Today the lobby holder is the deployer EOA, so a running relay keeps the deployer key in a long-lived
process. To separate them, move the lobby NFT to a dedicated EOA. That EOA then also becomes the DeWEB site holder, so
publishing must use the same key. This is a decision for the user.

## 4. Spam limits and privacy

- **Limits** are counted on the chain timestamps of accepted requests, so they hold across restarts:
  - 5 per sender per hour;
  - 1 per (sender, recipient, cabinet) per hour;
  - 30 per hour in total, which caps our gas at about 30 × 0.0000041 ≈ 0.00012 OKB an hour.
- **Dropped,** with the reason stored: an unknown cabinet; a recipient that is the lobby or the relay; a replay that
  doesn't decode, isn't exactly one finished round, or scores 0.
- **Contract checks:** `ChallengeRelay` also rejects a zero recipient, cabinet 0, a bad header, 0 or more than 270
  ticks, a wrong length and a non-zero padding nibble.
- **Privacy:** every request and every message is public on X Layer. Anyone can see who challenged whom, when, on which
  cabinet, and the full input log. Receipts show the winner's address and amount, as the TournamentHub events already
  do. The UI must say this before the player sends.

## 5. TapeSend client compatibility

From reading TapeKit at `ebf861b` (2026-11-23), `send/module/src/payload.js` and `content.js`, and
`apps/tapesend/src/data/tapesend.ts` (`openMessage`).

**Not executed: the tooling refused to run downloaded code. So this is "matches the source as read", not "seen
rendered".**
- **Verified by reading:**
  - The official client opens a payload only if it starts with `TS` + version `0x02`. Kind `0x00` (public) needs no key.
  - The content must be strict UTF-8 JSON with `v: 1`, `kind: "message"` and a string `body`. `subject` is optional and
    at most 200 characters.
  - A plain UTF-8 payload, as originally planned, is reported as "unsupported". This is why we use the public format.
- **Unverified:**
  - The client still pins hub implementation `0xdcc5…f9c6` for chain 196, while the live one is `0xf6b8…9261`
    ([S4.md](S4.md) §3.1). The app checks this before publishing a key or sending (`hubChanged`). Whether it still
    *lists* an X Layer inbox is not established.
  - The app shows the inbox of the container its user holds. A message to a plain wallet endpoint, which is most
    players, will not appear there. It appears in COIN-OP's inbox. A player who has a TapeSend container can give its
    address as `to`.

## 6. Measured costs

Gas figures:
- Fork measurements at block 77,248,226. Full transaction gas comes from `watchtower/.cache/relay-e2e-report.json`.
- Execution-only figures come from `forge test` logs.

OKB figures assume a 0.02 gwei base fee (docs/RESEARCH.md). forge's estimate used 0.04 gwei, which doubles them.

| Action | Who pays | Gas | OKB at 0.02 gwei |
|---|---|---|---|
| Deploy `ChallengeRelay` | deployer | 336,110 (fork tx) | ≈ 0.0000067 |
| `request`, 270-tick run (140 B blob) | the player | 73,632 (fork tx) | ≈ 0.0000015 |
| `hub.send`, challenge (1,156 B calldata), new endpoint | lobby holder | 202,928 (fork tx) | ≈ 0.0000041 |
| `hub.send`, receipt (772 B calldata), new endpoint | lobby holder | 176,608 (fork tx) | ≈ 0.0000035 |
| `hub.send`, 196 B, new endpoint (execution only) | lobby holder | 153,588 | — |
| `hub.send`, 115 B, warm endpoint (execution only) | lobby holder | 83,248 | — |

## 7. First-of-kind mainnet transactions (each needs the user's approval; steps 1-3 sent, see docs/STATUS.md)

| # | Transaction | Sender | Cost |
|---|---|---|---|
| 1 | Deploy `ChallengeRelay` (`APPROVED=challenge-relay`, `script/ChallengeRelay.s.sol`). **Sent 2026-11-30:** `0x6201f2dc…861e`, 336,110 gas | deployer | gas only, ≈ 0.0000067 OKB |
| 2 | First `hub.send` from the lobby container, e.g. a test challenge to the user's own wallet. **Sent 2026-12-02** (a plain test message, `web/scripts/tapesend-test.ts`): `0xfdeded73…a5ee`, 188,924 gas | deployer (lobby holder) | gas only, ≈ 0.0000041 OKB |
| 3 | First relayed challenge: a player's `ChallengeRelay.request` (the user's own wallet for the test), then the relay's `hub.send`. **Done 2026-12-05:** request `0x80faf2ab…2814`, delivery `0x2336fe7b…00cb` | player, then deployer | gas only, ≈ 0.0000015 + 0.0000041 OKB |
| 4 | First payout receipt: a `hub.send` after the first real prize payout. Needs the contracts deployed and funded, so it belongs to the promotion | deployer (lobby holder) | gas only, ≈ 0.0000035 OKB |

Then:
- After step 1, put the address in `web/src/config/deployments.ts` `TAPESEND_RELAY` (agent G owns that line) and republish
  the lobby.
- After step 3, open the friend's inbox in COIN-OP, and in a TapeSend client if a container address was used.

## 8. Tests (2026-11-30, agent T; no mainnet transaction sent)

| Command | Result |
|---|---|
| `cd contracts && forge test --match-contract ChallengeRelayTest` | 5/5 (incl. a 256-run fuzz of valid blobs) |
| `cd contracts && forge test --fork-url https://rpc.xlayer.tech --fork-block-number 77248226 --fork-retries 10 --fork-retry-backoff 2000 --rpc-timeout 90 --match-contract ChallengeRelayForkTest -vv` | 4/4: the real hub, the real lobby holder (pranked), from = lobby container, digest = `digestOf`, outbox digest matches, a stranger and the relay contract get `NotHolder` |
| `FOUNDRY_CONFIG=script/foundry.deploy.toml forge script script/ChallengeRelay.s.sol --sig "deploy()" --fork-url https://rpc.xlayer.tech --fork-block-number 77248226 --sender <deployer>` | simulation only, approx 368,747 gas |
| `cd web && npx vitest run test/tapesend.test.ts` | 14/14 (scores agree with `engine/ghost.ts` on both chips; links equal `ghostUrl`; forged and tampered inbox entries are not official) |
| `cd watchtower && npx vitest run test/unit/relay.test.ts` | 12/12 |
| `cd watchtower && E2E_BLOCK=77248226 npx vitest run --config vitest.e2e.config.ts test/e2e/relay.test.ts` | 6/6 on an anvil fork (port 8548): dry run sends nothing; `--send` delivers the challenge and a receipt carrying the real `finalize` tx hash; a rerun sends nothing; a key that lost the lobby sends nothing |

The e2e moves the lobby NFT **on the fork only** to a key derived from a public string. Anvil's dev address
`0x7099…79C8` carries an EIP-7702 delegation on X Layer mainnet (`cast code` = `0xef0100…`), so it rejects
`safeTransferFrom` (`ERC721InvalidReceiver`).
