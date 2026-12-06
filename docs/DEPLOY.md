# Mainnet deployment and DeWEB publishing

This is the runbook used for the mainnet launch: the free-play lobby (§L, 2026-11-29), then the contracts and
Season 0 tournaments (§B-§H, 2026-12-05/06). It was rehearsed on a fork first. The resulting addresses and
transactions are in [DEPLOYMENTS.md](DEPLOYMENTS.md). The status notes inside sections are as of when each was written.

Sections: **L launch path (lobby site)** · A gateway findings · B who holds what · C tournament runbook · D rehearsal and
costs · E funding · F explorer verification · G what cannot be undone · H unverified.

## L. Launch path: the free-play lobby on DeWEB (do this first)

No prize tournaments at launch. The launch needs only three kinds of mainnet transaction, all from the deployer, which
already holds the lobby NFT. No COIN-OP contract is deployed and no engine is involved.

### L.1 Which circuit backs the lobby: **#1 counter4** (recommended)
| | #1 counter4 | #2 lfsr16 |
|---|---|---|
| Holder (read block 77,166,930) | deployer | deployer |
| Opened | no | no |
| Container (`opener.accountOf`) | `0x996907b94e58d33C469Fc6ac572C0a212D06b507` | `0x5D72b72D17A59595D6B1763F2dA3dd9304B0F50b` |
| Name / URL | `1.2.441.tape` / `https://1-2-441.tapekit.org/` | `2.2.441.tape` / `https://2-2-441.tapekit.org/` |

Both cost the same (0.08 OKB to open). #1 gives the first, shortest name. Keep #2 unopened as a spare: if it is opened
later (another 0.08 OKB) it can serve as a staging site on a separate origin. The lobby NFT must stay with an EOA, not
the engine: TapeSend keys can only be published by an EOA holder (S4 §3.4).

**Whoever can edit this site can read every player's saved data in the browser** (A.2), today only practice runs, later
claim secrets. Publish with the holder key directly. Name an operator only for the length of one publish, if ever.

### L.2 Cost, from the fork rehearsal on the current build
Fork of mainnet block 77,181,880 (2026-11-29), the real deployer impersonated, gas re-priced at the mainnet
`eth_gasPrice` 20,000,001 wei. Build: 12 files, 478,012 bytes (`index-F6v-etK7.js` is the largest, 12 chunks).

| Step | Tx | Gas | OKB |
|---|---|---|---|
| L1 `opener.open(processor, 1)` | 1 | 167,256 | **0.080003345** (0.08 fee + gas) |
| L2 publish 12 files + `setFallback` | 29 | 109,890,318 | 0.002197806 |
| L3 `bind("1.2.441.tape", container, 120)` | 1 | 185,482 | 0.000003710 (fee 0) |
| **Total** | **31** | **110,243,056** | **0.082204861** |

**Funding: no shortfall.** Live deployer balance at block 77,166,930 (read 2026-11-29): **0.369702594755129738 OKB**,
0.13164404 BEM, 0 USDT0, nonce 12. After the launch path: **0.287497733 OKB** left. BEM and USDT0 are not needed.
The publish gas scales with the build: about 230 gas per byte (`modelGas` in the publisher, conservative), so a 1 MB
build would be about 0.0046 OKB. Re-check with the L2 dry run on the frozen build.

### L.3 Steps and approval points
One-time shell setup (Git Bash). The key is loaded into the environment and never echoed:
```
cd "<repo>"; set -a; . ./.env; set +a              # DEPLOYER_PK from .env (the key holder runs this line)
export XLAYER_RPC=https://rpc.xlayer.tech DEPLOYER=0xc3fa98E6e276f840B636fB2D979d2a3F37585938
export FOUNDRY_CONFIG=script/foundry.deploy.toml   # used by forge from contracts/
```

| Step | Command | Sends | Approval |
|---|---|---|---|
| **L0** Build and freeze | `pnpm --dir web build`, then `cp -r web/dist .cache/site-launch` and publish from that copy. Nobody rebuilds `web/dist` until L4 is done (a concurrent rebuild broke an earlier rehearsal's checks) | nothing | – |
| **L1** Open the lobby container: dry run | `cd contracts && forge script script/CoinOp.s.sol --sig "openLobby(uint256)" 1 --rpc-url $XLAYER_RPC --sender $DEPLOYER` | nothing. Prints `opener.open`, value 0.08 OKB, the container and the name | – |
| **L1** send | `KEY_FROM_ENV=true APPROVED=openLobby forge script script/CoinOp.s.sol --sig "openLobby(uint256)" 1 --rpc-url $XLAYER_RPC --sender $DEPLOYER --broadcast --slow` | 1 tx, **0.08 OKB** + gas | **ASK: first of its kind and > 0.05 OKB** |
| L1 check | `cast call 0x536adD8F30f03b69f6fbF29d425A816A0dC50106 "isOpened(address,uint256)(bool)" 0xf51fb89babe6280b6a6Dc698e38B34909076DC2E 1 --rpc-url $XLAYER_RPC` → `true`; a re-run of the dry run prints `SKIP already open` | | |
| **L2** Publish: dry run | `cd .. && pnpm exec tsx scripts/publish-deweb.ts --circuit 1 --dir .cache/site-launch` | nothing. Prints every `putFile`/`appendChunk`/`setFallback` with node-estimated gas (before L1 it can only model the gas) | – |
| **L2** send | `DEWEB_PUBLISHER_PK=$DEPLOYER_PK pnpm exec tsx scripts/publish-deweb.ts --circuit 1 --dir .cache/site-launch --send` | about 29 tx, gas only (L.2) | **ASK once for the batch: first SiteRegistry writes (3 kinds)** |
| L2 if interrupted | run the same `--send` again: complete files are skipped after their stored bytes are compared, a half-written file continues at the next chunk | | |
| **L3** Bind the name: dry run | `pnpm exec tsx scripts/publish-deweb.ts --circuit 1 --bind` | nothing. Re-reads `monthlyFee` (0 at block 77,166,930) | – |
| **L3** send | `DEWEB_PUBLISHER_PK=$DEPLOYER_PK pnpm exec tsx scripts/publish-deweb.ts --circuit 1 --bind --send` | 1 tx, `120 × monthlyFee` = 0 + gas. Refused if the fee is above `--max-fee` (default 0) | **ASK: first of its kind** |
| **L4** Read back | `pnpm exec tsx scripts/publish-deweb.ts --circuit 1 --dir .cache/site-launch --verify` → `VERIFIED … every byte and sha256 matches` | nothing | – |
| L4 in a browser | open `https://1-2-441.tapekit.org/` on desktop Chrome and in the OKX Wallet app; `/.tape/status` must say `ok`, files verified, block recent. Note which origin the OKX browser lands on (`1-2-441` or `1-2-441-open`) | nothing | – |

The publisher checks before sending: chain id 196; `cpuAt(441)` is our processor; SiteRegistry and DomainBinding
implementations are still the ones the gateway pins (`0xa85c…a45f`, `0x5ebf…47df`, re-read block 77,166,930); the sender can edit;
every path is servable and not reserved; a MIME type per file; no broken local reference; the balance covers twice the
modelled gas. HTML goes last, so a half-done publish never serves an `index.html` that points at missing files.

Later updates are the same L2 command with a new build: only changed files are sent; old hashed assets stay until
`--prune`. Forge's own "Estimated amount required" line leaves out the 0.08 OKB value; the script's
`--- approx total OKB needed` line includes it.

### L.4 What cannot be undone
The 0.08 OKB open fee is spent; the container stays opened forever. The binding is not refundable (free today). Files can be
replaced or removed at any time, but every version stays readable in chain history: never publish anything secret.

### L.5 Rehearsal
`pnpm exec tsx --tsconfig web/tsconfig.json scripts/rehearsal.ts --lobby --dir <frozen build>` starts its own anvil fork
on 8549 and impersonates the deployer (no key). It checks: L1 refused for a cabinet circuit and for a non-holder; open and
idempotent re-run; the container equals `opener.accountOf` on mainnet; a node-estimated dry run; publish interrupted after
3 tx and resumed by the CLI; byte and sha256 read-back; re-run sends nothing; a stranger is refused; bind dry run, bind,
`isLive`; an independent `--verify`. Result on 2026-11-29 (block 77,181,880, current build): **17 checks passed**. Report: `.cache/rehearsal-lobby/report.json`.

## A. DeWEB gateway findings (the web app depends on these)

Sources: TapeKit commit 37c617e; the live gateway files fetched on 2026-11-24 from `1-2-344.tapekit.org`
(`serve.js`, `boot.js`, `kernel/{config,name,path}.js` are identical to that commit; `sw.js` differs only in how it reads
`rpcUrls`); and headless Chrome against that live X Layer site. Nothing below was tested in the OKX Wallet browser.

### A.1 Our URLs
- **Processor numbers are 0-based.** TapeKit's `identity.js` uses `factory.cpuAt(number)` directly and reject
  `number >= cpuCount()`. On chain: `cpuAt(0)` is the first processor, `cpuAt(441)` is ours, `cpuCount()` = 449.
  So our number is **441**. #IDs start at 1.
- On-chain name `<id>.2.441.tape`; gateway `https://<id>-2-441.tapekit.org/`. Circuit 1 is `1.2.441.tape` =
  `https://1-2-441.tapekit.org/`.
- A name with leading zeros, or a host ending in a dot, is rejected.

### A.2 localStorage and origins (claim secrets live here)
1. **Stable and isolated per site.** The origin is `https://<id>-2-441.tapekit.org`. It depends only on the circuit id, the
   chain and the processor number. Republishing, rebinding the name or moving the NFT does not change it. Checked: a value
   survives a reload, another path on the site, and a full browser restart.
2. **There is a second origin.** A browser without Service Workers (some in-app browsers, private windows) is redirected by
   `boot.js` to `https://<id>-2-441-open.tapekit.org`. It serves the same site with **separate** storage (checked both
   ways). One person can end up on either. The app should show which one it is on (`location.hostname`), and the claim
   backup must be importable on the other.
3. **Lobby and cabinet sites do not share storage.** A run committed on `3-2-441…` cannot be revealed from `1-2-441…`.
   **All tournament play must happen on one origin, the lobby.** Cabinet sites should link to the lobby.
4. **Storage is not durable.** `navigator.storage.persist()` returned **false** in headless Chrome, so the browser may
   evict it; Safari also deletes script-written storage after 7 days without a visit (browser policy, not tested here).
   Keep the backup export mandatory.
5. **Who can read the secrets.** Any script on the origin can: i.e. whoever can edit the site (NFT holder or operator),
   and whoever runs tapekit.org (they serve the Service Worker; on the `-open` tier they also serve the files). A leaked
   run can be copied only by someone who commits before `end`, but this is a real trust point: disclose it.
6. `tapekit.org` is not on the Public Suffix List (checked 2026-11-24). Cookies set on `.tapekit.org` are visible to every
   site on the gateway. localStorage is not affected. **Never put anything in cookies.**

### A.3 CSP and RPC (the header the live gateway sends with site files)
`connect-src 'self' blob: data: https: wss:` and `script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:`.
- **Any https or wss RPC works.** Checked from the live site: `rpc.xlayer.tech` and `xlayer.drpc.org` answer 200;
  `http://` is blocked.
- **No off-chain script can load** (a CDN script was blocked). All code must be in the published files. Off-chain styles,
  images and fonts over https are allowed, but they cost the "100% on-chain" badge.
- `frame-ancestors 'self'`: the site cannot be framed by others. `object-src 'none'`.
- `/sw.js` and `/.tape/…` are reserved: a published file there is never read.
- Calls to RPC nodes that read caller keys from the URL are listed as "off-chain" on `/.tape/status`.

### A.4 Asset paths
- The build uses `base: "./"` and a hash router, so `/` loads `index.html` and `./assets/*` resolves. Verified in §D.
- `fallbackPath` is served only for paths without an extension. `/play` works (assets resolve to `/assets/…`), but a
  two-level path such as `/a/b` returns `index.html` whose `./assets` then resolves to `/a/assets/…`: 404. Keep routes in
  the hash.
- The gateway sends `nosniff`, so scripts need a JavaScript MIME type. `contentType` allows only letters, digits and
  `. + / ; = -` and space; anything else becomes `application/octet-stream`.
- There is no immutable caching: every file is `no-cache` at the HTTP layer and cached by on-chain sha256. A new version
  is picked up after up to 2 minutes, or at once with `?tape-reload`.

### A.5 Availability risk
Every read needs the same answer from **2 independent operators**. On X Layer those are only OKX, dRPC, and
`tapetape.org` (added in the live config). In our headless runs the gateway twice answered "Not enough nodes; cannot read
the chain" on a network that was also dropping connections. If the RPCs are rate-limited the site does not load, and a
player cannot reach a saved claim on that origin. Mitigations: the backup export, and a plain mirror of `web/dist` on an
ordinary host that accepts a backup import.

# Tournament path (later promotion)

## B. Who holds what

| Thing | Holder | Why |
|---|---|---|
| Cabinet NFTs #3 CARRY, #4 BIT RAIN | CabinetEngine, forever | holding the NFT is what controls the coin box |
| Lobby NFT: **proposed #1 counter4** (`1.2.441.tape`); #2 lfsr16 stays unused | the deployer EOA (later a colder EOA) | not the engine: a contract holder cannot publish a TapeSend key (S4 §3.4). It holds no prize money. #1 and #2 cost the same 0.08 OKB to open; #1 gives the shorter, first name |
| Lobby site editor | the holder itself (launch path L); an operator only for one publish if a hot key is ever used | **whoever can edit the lobby can read every player's claim secret** (A.2) |
| Cabinet sites | published by the same hot EOA, named by `engine.setSiteOperator` (admin, 30 days at most); the name is bound by the admin through the engine | the engine is the holder and has no other way to publish |
| engine.admin, hub.admin | `ADMIN` | below |
| hub.platform | `PLATFORM` | receives the platform split, no powers |

What each key can do (also in the header of `contracts/script/CoinOp.s.sol`):
- **ADMIN on the engine:** wire the hub once; list cabinets; send TapeSend messages from a cabinet; name a site operator
  (who can replace that cabinet's page for up to 30 days); bind the name; withdraw the engine's own OKB float; hand over
  the role in two steps. A drained float only delays payouts (legs stay scheduled, anyone can top it up and `settle`).
- **ADMIN on the hub:** pause new tournaments; queue (24 h) the platform address or the token allowlist, for new
  tournaments only; hand over the role.
- **Neither can** move a cabinet NFT, coin box contents, pools, claims, legs or bonds.
- **Lobby holder / operator:** replace the website and read claim secrets in players' browsers. The holder can also move
  the lobby NFT and whatever its container holds (nothing).
- **Publisher, watchtower keys:** gas money only; the publisher also has the operator right above.

Handing the admin role to a multisig later: `transferAdmin(multisig)` on the engine **and** the hub, then `acceptAdmin()`
from the multisig on both.

## C. Runbook

Everything simulates unless `--broadcast` (forge) or `--send` (publisher) is given. A broadcast also needs
`APPROVED=<stage>`, so a copied command cannot send a stage that was not approved. The order matters.

Setup, from `contracts/` in Git Bash:
```
export XLAYER_RPC=https://rpc.xlayer.tech DEPLOYER=0xc3fa98E6e276f840B636fB2D979d2a3F37585938
export FOUNDRY_CONFIG=script/foundry.deploy.toml      # foundry.toml plus write access to script/deployments
run() { sig=$1; shift; forge script script/CoinOp.s.sol --sig "$sig" "$@" --rpc-url $XLAYER_RPC --sender $DEPLOYER; }
send() { sig=$1; shift; KEY_FROM_ENV=true APPROVED=${sig%%(*} forge script script/CoinOp.s.sol --sig "$sig" "$@" \
           --rpc-url $XLAYER_RPC --sender $DEPLOYER --broadcast --slow; }
```
`KEY_FROM_ENV=true` uses `DEPLOYER_PK`, which must be in the environment; it is never printed. (Alternative: `--account <keystore>`
without `KEY_FROM_ENV`.) **Each step: `run …` → read the printed transactions → the team approves → `send …` → post-check.**
The rehearsal signs with impersonated accounts; the key path (`KEY_FROM_ENV`, `DEWEB_PUBLISHER_PK`) was tested on the fork with anvil's public dev keys only.

| # | Stage | Command (after `run` / `send`) | First of its kind? | Post-check |
|---|---|---|---|---|
| 0 | Pre-flight | re-run unit, invariant and fork tests and Slither on the commit (SECURITY.md §4); read balances | – | all green |
| 1 | Deploy verifier, engine, hub (3 tx) | `ADMIN=… PLATFORM=… [OKB_POOLS=true] run "deploy()"` | **yes** | `check()`; verify on the explorer (F) |
| 2 | `engine.setHub` **(permanent)** | `run "wire()"` | **yes** | `check()` shows the hub wired |
| 3 | Float (0.02 OKB = 6 batch payouts) | `run "fundFloat(uint256)" 20000000000000000` | **yes** | float in `check()` |
| 4 | Cabinet NFT to the engine **(permanent)** | `run "deposit(uint256)" 3`, later `4` | **yes** | `ownerOf(3)` = engine |
| 5 | List + open coin box | `CREATOR=… run "list(uint256)" 3`, later `4` | **yes, 0.08 OKB each** | container, maxTicks 270, tickHz 6 in `check()` |
| 6 | Open the lobby container | `run "openLobby(uint256)" 1` | **yes, 0.08 OKB** (same call type as inside 5, but direct) | `isOpened` |
| 7a | Lobby operator for one day | `run "lobbyOperator(uint256,address,uint256)" 1 <publisher> 86400` | **yes** | `canEdit(container, publisher)` |
| 7b | Publish the lobby | see below | **yes** | `--verify`, then open the gateway URL |
| 7c | Bind `1.2.441.tape` (120 months, free today) | see below | **yes** | `isLive`; gateway shows the site |
| 8 | Cabinet pages (optional): operator, publish, bind | `run "siteOperator(uint256,address,uint256)" 3 <publisher> 86400`, publish, `run "bindCabinet(uint256,uint256)" 3 120` | **yes** (3 kinds) | `--verify` |
| 9 | Sponsor: approve exactly the pool | tournament env + `run "approvePool()"` | **yes, USDT0** | allowance = pool |
| 10 | Create the tournament **(cannot be cancelled)** | tournament env + `TID=<next> run "createTournament()"` | **yes, moves the pool** | pool is in the coin box; `check()` |
| 11 | Watchtower running before the first reveal | [WATCHTOWER.md](WATCHTOWER.md) | first `challenge`: **yes** | receipts |
| 12 | Finalize, from 6 h 30 min after `END` | `run "finalize(uint256)" <tid>` | **yes** (BATCH_FEE 0.0033 OKB from the float) | every leg paid, coin box empty |

After every broadcast run `SAVE_REAL=true forge script script/CoinOp.s.sol --sig "check()" --rpc-url $XLAYER_RPC`. It sends
nothing, asserts the wiring and solvency, and rewrites `script/deployments/196.json` from the real chain (a stage writes it
before its transactions are mined).

Re-running a stage is safe: what is done is skipped. If a `deploy` was cut off, the same command deploys only what is
missing. `createTournament` refuses a second run because `TID` must be the next id.

Tournament environment (splits are examples; they are choices, not defaults):
```
export CABINET=3 TOKEN=USDT0 POOL=10000000 BOND=1000000000000000 PRIZE_BPS=5000,2500,1000 CREATOR_BPS=1000 PLATFORM_BPS=500
export START=<unix> END=<unix>       # or START_IN / DURATION in seconds; set START and END before step 9 and keep them
```
`REVEAL_WINDOW` defaults to 21600 and `perPlayerSeed` is fixed to false. Refused: zero bond; bond > 0.01 OKB; splits over
100%; a pool over `MAX_POOL_USDT0` (100 USDT0) or `MAX_POOL_OKB` (0.05 OKB); a float below one BATCH_FEE; maxTicks over 340
(CARRY) or 328 (BIT RAIN); a netlist that differs from the tested fixture; an opener or bind fee above the expected one.
The sponsor is the sender: use the sponsor's `--sender`/key if it is not the deployer.

**OKB pools.** Without `OKB_POOLS=true` at step 1 they need `run "queueOkbPools()"` (admin), 24 h, then `run "applyOkbPools()"`.
Decide before deploying.

DeWEB, from the repository root (build first: `pnpm --dir web build`, after the deployed addresses are in
`web/src/config/deployments.ts`):
```
pnpm exec tsx scripts/publish-deweb.ts --circuit 1 --dir web/dist                # 7b dry run: every tx, gas, OKB
DEWEB_PUBLISHER_PK=… pnpm exec tsx scripts/publish-deweb.ts --circuit 1 --dir web/dist --send
pnpm exec tsx scripts/publish-deweb.ts --circuit 1 --dir web/dist --verify       # read-back only
pnpm exec tsx scripts/publish-deweb.ts --circuit 1 --bind                        # 7c dry run
DEWEB_PUBLISHER_PK=<the holder's key> pnpm exec tsx scripts/publish-deweb.ts --circuit 1 --bind --send   # holder only
```
The holder may also publish directly and skip 7a. Updating the site is the same 7b command: only changed files are sent
(old hashed assets stay until `--prune`). If a run is interrupted, run it again: it continues at the next chunk.
`0x9969…b507` is `opener.accountOf(processor, 1)`, read on mainnet.

## D. Rehearsal

```
pnpm --dir web exec vite build --outDir <dir> --emptyOutDir
pnpm exec tsx --tsconfig web/tsconfig.json scripts/rehearsal.ts --dir <dir> [--keep]     # anvil on 8549, about 4 min
pnpm exec tsx scripts/rehearsal-site.ts --circuit 1                                      # after --keep: the site, gateway rules + CSP
```
Result: **55 checks passed** on a fork of block 77,037,620 (2026-11-27); the same script also passed on 2026-11-24
(blocks 76,787,020 and 76,787,744). It runs the real stages and the real publisher on the real chips #3 and #4. Checks
include: every refusal listed in C; idempotent re-runs of every stage; resume after an interrupted publish; the
browser's own run code (`web/src/engine/claim.ts`) equals `ReplayVerifier.verifyFull` on-chain; the commit hash equals
`hub.hashRun`; the fake (score 63) leads until a final-chunk challenge (WrongScore) invalidates it and credits its bond;
an honest claim cannot be challenged (ClaimHolds); finalize opens exactly 6 h 30 min after the close; one BATCH_FEE from
the float; winner 5 USDT0, creator 1, platform 0.5, sponsor 3.5 back, coin box empty; bonds withdrawn; `check()` passes.
On 2026-11-24 the published site was also served from the fork with the gateway's CSP and path rules
(`scripts/rehearsal-site.ts`) and loaded in headless Chrome: page, scripts, CSS and fonts load with no console error,
`/play` falls back to `index.html`, `/a/b` breaks (A.4). Signing with a key from the environment
(`KEY_FROM_ENV=true` with anvil's public dev key, `DEWEB_PUBLISHER_PK` likewise) was also exercised on the fork.

Cost per stage (gas re-priced at the mainnet 20,000,001 wei; "OKB" is the balance change of the payer, values included;
a negative value is a bond coming back):

| Stage | Payer | Tx | Gas | OKB |
|---|---|---|---|---|
| 1 deploy 3 contracts | deployer | 3 | 9,157,605 | 0.000183152109157605 |
| 2 wire engine.setHub | deployer | 1 | 47,392 | 0.000000947840047392 |
| 3 fund engine float | deployer | 1 | 21,055 | 0.020000421100021055 |
| 4 deposit NFT CARRY | deployer | 1 | 96,307 | 0.000001926140096307 |
| 5 list CARRY | deployer | 1 | 1,094,800 | 0.0800218960010948 |
| 4 deposit NFT BIT RAIN | deployer | 1 | 79,207 | 0.000001584140079207 |
| 5 list BIT RAIN | deployer | 1 | 1,647,684 | 0.080032953681647684 |
| 6 open lobby container | deployer | 1 | 167,256 | 0.080003345120167256 |
| 7a lobbyOperator(publisher, 1 day) | deployer | 1 | 135,863 | 0.000002717260135863 |
| 7b publish lobby site | publisher | 27 | 96,986,411 | 0.001939728316986411 |
| 7c bind 1.2.441.tape (120 months) | deployer | 1 | 185,482 | 0.000003709640185482 |
| 8 CARRY siteOperator | deployer | 1 | 145,346 | 0.000002906920145346 |
| 8 CARRY link page (1 file) | publisher | 2 | 470,960 | 0.00000941920047096 |
| 8 CARRY bindCabinet (120 months) | deployer | 1 | 196,152 | 0.000003923040196152 |
| 9 USDT0.approve(hub, pool) | sponsor | 1 | 53,365 | 0.000001067300053365 |
| 10 createTournament | sponsor | 1 | 381,174 | 0.000007623480381174 +10 USDT0 |
| 11 player enter (first, fixes the seed) | player | 1 | 129,630 | 0.00000259260012963 |
| 11 player enter | player | 1 | 82,288 | 0.000001645760082288 |
| 11 commit (bond 0.001 OKB incl.) | player (honest) | 1 | 147,287 | 0.001002945740147287 |
| 11 commit (bond 0.001 OKB incl.) | player (fake score 63) | 1 | 95,999 | 0.001001919980095999 |
| 12 reveal | player | 1 | 235,624 | 0.000004712480235624 |
| 12 reveal | player | 1 | 201,461 | 0.000004029220201461 |
| 13 challenge (final chunk, 12 ticks) | watchtower | 1 | 8,460,125 | 0.000169202508460125 |
| 14 finalize (pays from the coin box) | anyone | 1 | 817,825 | 0.000016356500817825 |
| 15 withdraw bond | player | 1 | 37,481 | -0.000999250379962519 |
| 15 withdraw won bond | watchtower | 1 | 36,065 | -0.000999278699963935 |

Stage 7b here published the 2026-11-27 build with an operator (27 tx); the launch path (L) publishes as the holder.

## E. Funding for the tournament path (live balance 0.369702594755129738 OKB, 0.13164404 BEM, 0 USDT0)

| Item | OKB |
|---|---|
| Deployer stages 1-8 above (incl. 0.16 for two coin boxes, 0.08 lobby, 0.02 float) | 0.260259483 |
| Publisher and watchtower gas (0.002143 measured; in the launch path the deployer publishes) | ~0.0022 |
| **Total, launch and tournament path together** | **~0.2625**, leaving ~0.107 OKB |

- **OKB: no shortfall.** 0.3697 covers launch + tournament path with ~0.107 OKB to spare. That spare can fund a watchtower
  (0.000169 OKB per final-chunk challenge, up to ~0.0007 for a full chunk) and tester bonds (0.001 OKB + ~0.00001 gas
  each, refunded at finalize).
- **USDT0: short by the whole pool** (holds 0). A 10 USDT0 tournament needs 10 USDT0 at the sponsor. With `OKB_POOLS=true` an
  OKB pool (≤ 0.05 OKB cap) could come out of the spare instead.
- **BEM: none needed**: both chips are taped out.


## F. Explorer verification

Prepared and checked: `contracts/script/verification/{ReplayVerifier,CabinetEngine,TournamentHub}.standard.json`
(standard-JSON input). Compiling each with solc 0.8.24 gives creation bytecode identical to forge's (4,905, 13,401 and
24,038 bytes). Regenerate if `src/` changes:
`forge verify-contract --show-standard-json-input <any address> src/X.sol:X > script/verification/X.standard.json`.
Settings: solc 0.8.24, optimizer 200 runs, evmVersion cancun, no libraries.

Constructor arguments (no 0x, for the form):
```
cast abi-encode "c(address,address,address,address,address,address)" $ADMIN 0x1f09DAeFA827f02CBb40967cc91b259763760761 \
  0x536adD8F30f03b69f6fbF29d425A816A0dC50106 0xe61A9C7213a6Aa616C246a2B569e555B417b25ee \
  0xd6EFb7adCc9c83dC4924Ad56f6a8E4e969b9ADB6 0x68809Fd2fb343aA57D0aeB7f33Defe477c9666f9                # CabinetEngine
cast abi-encode "c(address,address,address,address,address[])" <engine> <verifier> $ADMIN $PLATFORM "[0x779Ded0c9e1022225f8E0630b35a9b54bE713736]"
```
(add `,0x0000000000000000000000000000000000000000` to the list if `OKB_POOLS=true`). ReplayVerifier has none.

- **Sourcify: confirmed.** `sourcify.dev/server/chains` lists X Layer (196) as supported, no key needed:
  `forge verify-contract <address> src/X.sol:X --chain 196 --verifier sourcify [--constructor-args <hex>]`.
- **OKX explorer / OKLink: not confirmed.** The X Layer docs pages (`web3.okx.com/xlayer/docs/…/verify-a-smart-contract/…`) could not be
  opened from here; a search summary of them says Foundry uses `--verifier oklink --verifier-url
  https://www.oklink.com/api/v5/explorer/contract/verify-source-code-plugin/XLAYER` with a free OKLink API key, that the
  mainnet short name is `XLAYER` (from the Hardhat page), to wait a minute after deployment, and that OKLink accepts
  `solidity-standard-json-input`. Try that with `--api-key $OKLINK_API_KEY`, or the explorer's own form with the
  standard-JSON file. **UNVERIFIED until it works once.** Sourcify alone does not put a green tick on the OKX explorer,
  as far as we know (unverified).

## G. What cannot be undone

- **Deploy:** nothing to undo; unused contracts just stay. A wrong `ADMIN` or `PLATFORM` before step 2: redeploy.
- **`setHub`:** permanent. A hub bug found after listing means a new engine and new cabinets (new chips).
- **Deposit of an NFT and listing:** permanent. The creator address is fixed per cabinet. The 0.08 OKB is spent.
- **Float:** returnable with `withdrawFloat`.
- **Tournament:** no cancel. The pool leaves only through finalize; with no valid claim it goes back to the sponsor in full.
  `setPaused(true)` stops new tournaments only.
- **Site:** every version can be replaced or removed; old content stays in chain history. Revoke an operator by naming
  another one or letting it expire.
- **Name binding:** cannot be refunded (free today).
- **Stuck payout:** top up the float, then `settle(tid)`, or `settleLeg(tid, i)` to skip a bad recipient.

## H. Unverified

- The gateway with **our** site: it can be opened only after steps 6, 7b and 7c on mainnet. Desktop Chrome works with another
  site on the same gateway; the OKX Wallet in-app browser is untested, including which of the two origins it lands on.
- Explorer verification on OKX/OKLink (F).
- Broadcasting with the real key: exercised on the fork with anvil's public dev keys only; `--account` keystores not tried.
- Whether `monthlyFee` stays 0 and `opener.FEE` 0.08: both are owner-changeable; the scripts stop if they rise.
- Safari's 7-day storage deletion and OKX browser storage behaviour.
