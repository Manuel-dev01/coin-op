// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {console} from "forge-std/Script.sol";
import {CoinOpBase, IERC20Full, IERC721Send} from "./CoinOpBase.sol";
import {IContainer} from "../src/interfaces/IContainer.sol";
import {IERC20Like} from "../src/interfaces/IERC20Like.sol";
import {ReplayVerifier} from "../src/ReplayVerifier.sol";
import {CabinetEngine} from "../src/CabinetEngine.sol";
import {TournamentHub} from "../src/TournamentHub.sol";

/// Mainnet stages, one per kind of transaction (docs/DEPLOY.md has the runbook). Run from contracts/:
///
///   forge script script/CoinOp.s.sol --sig "deploy()" --rpc-url $XLAYER_RPC --sender $DEPLOYER        # simulate
///   ... plus --broadcast and APPROVED=deploy: ONLY after the user approved that stage (project rule: approve each first-of-kind mainnet tx)
///
/// Every stage checks the chain, the TapeOut addresses, our own wiring and the balances, prints each transaction and the
/// total, skips what is already done, and records script/deployments/196.json. `check()` is read-only.
///
/// What the keys can do:
///   engine.admin: setHub (once), listCabinet, TapeSend from a cabinet, setSiteOperator (whoever it names can replace that
///     cabinet's web page for up to 30 days), bindSite, withdraw the engine's own OKB float, hand over the admin role.
///   hub.admin: pause NEW tournaments, queue (24 h delay) the platform address or the token allowlist for NEW tournaments,
///     hand over the admin role.
///   Neither can move a cabinet NFT, a container's contents, a pool, a claim, a leg or a bond.
///   hub.platform: no powers. It only receives the platform split.
contract CoinOp is CoinOpBase {
    // ================================================================== 1. contracts

    /// Env: ADMIN, PLATFORM (required), OKB_POOLS (bool, default false: allow OKB pools from day one; otherwise it takes
    /// queueOkbPools + 24 h + applyOkbPools).
    function deploy() external stage("deploy") {
        address admin = vm.envAddress("ADMIN");
        address platform = vm.envAddress("PLATFORM");
        bool okbPools = vm.envOr("OKB_POOLS", false);
        require(admin != address(0) && platform != address(0), "ADMIN and PLATFORM must be set");
        console.log("ADMIN (engine + hub; see the header for its powers)", admin);
        console.log("PLATFORM (receives the platform split, no powers)", platform);
        console.log("OKB pools allowed at deployment", okbPools);
        _loadPartial();
        _begin();
        if (address(verifier).code.length == 0) {
            uint256 g = gasleft();
            verifier = new ReplayVerifier();
            _tx("deploy ReplayVerifier", address(verifier), 0, g - gasleft(), type(ReplayVerifier).creationCode.length);
        } else {
            _skip("ReplayVerifier already deployed");
        }
        if (address(engine).code.length == 0) {
            uint256 g = gasleft();
            engine = new CabinetEngine(admin, FACTORY, OPENER, TAPESEND, SITES, BINDING);
            _tx("deploy CabinetEngine", address(engine), 0, g - gasleft(), type(CabinetEngine).creationCode.length + 192);
        } else {
            _skip("CabinetEngine already deployed");
        }
        if (address(hub).code.length == 0) {
            address[] memory tokens = new address[](okbPools ? 2 : 1);
            tokens[0] = USDT0; // the second entry stays address(0) = native OKB
            uint256 g = gasleft();
            hub = new TournamentHub(engine, verifier, admin, platform, tokens);
            _tx("deploy TournamentHub", address(hub), 0, g - gasleft(), type(TournamentHub).creationCode.length + 256);
        } else {
            _skip("TournamentHub already deployed");
        }
        _end();
        _assertEngine();
        _assertHub();
        require(engine.admin() == admin && hub.admin() == admin && hub.platform() == platform, "admin/platform mismatch");
        console.log("verifier", address(verifier));
        console.log("engine  ", address(engine));
        console.log("hub     ", address(hub));
    }

    /// Use whatever an earlier, interrupted deploy left on-chain. Files written for transactions that never landed are
    /// recognised by the missing code. An engine that was already wired to another hub cannot be reused.
    function _loadPartial() internal {
        string memory j;
        try vm.readFile(_file()) returns (string memory s) {
            j = s;
        } catch {
            return;
        }
        address v = vm.parseJsonAddress(j, ".verifier");
        address e = vm.parseJsonAddress(j, ".engine");
        address h = vm.parseJsonAddress(j, ".hub");
        if (v.code.length > 0) verifier = ReplayVerifier(v);
        if (e.code.length > 0) engine = CabinetEngine(payable(e));
        if (h.code.length > 0) hub = TournamentHub(h);
    }

    /// One-shot and permanent: the only contract that can ever make this engine pay out.
    function wire() external stage("wire") {
        _load();
        if (engine.hub() == address(hub)) {
            _skip("already wired");
            return;
        }
        require(engine.hub() == address(0), "engine is wired to ANOTHER hub: redeploy");
        require(me == engine.admin(), "sender must be engine.admin");
        _begin();
        uint256 g = gasleft();
        engine.setHub(address(hub));
        _tx("engine.setHub(hub): permanent", address(engine), 0, g - gasleft(), 36);
        _end();
        _wired();
    }

    // ================================================================== 2. float

    /// Top the engine's OKB float up to `targetWei` (pays EXEC_FEE / BATCH_FEE). engine.admin can withdraw it again.
    function fundFloat(uint256 targetWei) external stage("fundFloat") {
        _load();
        _wired();
        require(targetWei <= MAX_FLOAT, "float target above 0.05 OKB");
        uint256 have = address(engine).balance;
        if (have >= targetWei) {
            _skip("float already at the target");
            return;
        }
        uint256 amt = targetWei - have;
        _begin();
        uint256 g = gasleft();
        (bool ok,) = address(engine).call{value: amt}("");
        _tx("send OKB to the engine float", address(engine), amt, g - gasleft(), 0);
        _end();
        require(ok && address(engine).balance == targetWei, "float transfer failed");
    }

    // ================================================================== 3. cabinets

    /// PERMANENT: the engine has no way to send a cabinet NFT back.
    function deposit(uint256 circuitId) external stage("deposit") {
        _load();
        _wired();
        _assertCircuit(circuitId);
        address owner = CPU.ownerOf(circuitId);
        if (owner == address(engine)) {
            _skip("the engine already holds this cabinet");
            return;
        }
        require(owner == me, "sender does not own this circuit");
        console.log("PERMANENT: the engine can never return circuit", circuitId);
        _begin();
        uint256 g = gasleft();
        IERC721Send(address(CPU)).safeTransferFrom(me, address(engine), circuitId);
        _tx("processor.safeTransferFrom(sender, engine, id)", address(CPU), 0, g - gasleft(), 100);
        _end();
        require(CPU.ownerOf(circuitId) == address(engine), "engine does not hold it");
        require(engine.depositorOf(address(CPU), circuitId) == me, "depositor not recorded");
    }

    /// Opens the coin box (opener.FEE, 0.08 OKB). Env: CREATOR (default: the sender), MAX_TICKS (default 270).
    function list(uint256 circuitId) external stage("list") {
        _load();
        _wired();
        uint32 cap = _assertCircuit(circuitId);
        require(CPU.ownerOf(circuitId) == address(engine), "run deposit() first");
        uint256 cab = engine.cabinetOf(address(CPU), circuitId);
        if (cab != 0) {
            _skip("already listed");
            return;
        }
        uint256 maxTicks = vm.envOr("MAX_TICKS", uint256(270));
        require(maxTicks > 0 && maxTicks <= cap, "maxTicks above this chip's cap");
        address creator = vm.envOr("CREATOR", me);
        require(me == engine.admin() || creator == me, "only the admin can list for another creator");
        bool opened = OPENER.isOpened(address(CPU), circuitId);
        uint256 fee = opened ? 0 : OPENER.FEE();
        require(fee <= MAX_OPEN_FEE, "opener fee rose above 0.08 OKB");
        require(me.balance >= fee, "not enough OKB for the open fee");
        address box = OPENER.accountOf(address(CPU), circuitId);
        console.log("cabinet circuit", circuitId, "maxTicks", maxTicks);
        console.log("tickHz 6, creator (gets the creator split of every later tournament)", creator);
        console.log("site name", _siteName(circuitId));
        console.log("container (coin box)", box);
        CabinetEngine.CabinetMeta memory m = CabinetEngine.CabinetMeta({
            tickHz: 6,
            maxTicks: uint32(maxTicks),
            version: 1,
            creator: creator,
            siteName: _siteName(circuitId)
        });
        _begin();
        uint256 g = gasleft();
        cab = engine.listCabinet{value: fee}(CPU, circuitId, m);
        _tx("engine.listCabinet: permanent; opens the coin box", address(engine), fee, g - gasleft(), 420);
        _end();
        CabinetEngine.Cabinet memory c = engine.cabinet(cab);
        require(c.container == box && OPENER.isOpened(address(CPU), circuitId), "container");
        require(IContainer(box).owner() == address(engine), "container owner");
        require(c.maxTicks == maxTicks && c.tickHz == 6 && c.creator == creator, "meta");
        console.log("cabinetId", cab, "stepGas", c.stepGas);
    }

    // ================================================================== 4. tournament

    struct Plan {
        TournamentHub.TournamentParams p;
        bool native;
        address box;
    }

    /// Reads the tournament plan from the environment:
    ///   CABINET (circuit id 3|4), TOKEN (USDT0|OKB), POOL (base units), START, END (unix; or START_IN, DURATION seconds),
    ///   BOND (wei, required > 0), REVEAL_WINDOW (default 21600), CREATOR_BPS, PLATFORM_BPS, PRIZE_BPS (comma list),
    ///   MAX_POOL_USDT0 (default 100e6), MAX_POOL_OKB (default 0.05e18).
    function _plan() internal view returns (Plan memory x) {
        uint256 circuitId = vm.envUint("CABINET");
        uint32 cap = _assertCircuit(circuitId);
        uint256 cab = engine.cabinetOf(address(CPU), circuitId);
        require(cab != 0, "cabinet not listed");
        CabinetEngine.Cabinet memory c = engine.cabinet(cab);
        require(c.maxTicks <= cap, "listed maxTicks above this chip's cap");
        x.box = c.container;
        string memory tok = vm.envString("TOKEN");
        x.native = keccak256(bytes(tok)) == keccak256("OKB");
        require(x.native || keccak256(bytes(tok)) == keccak256("USDT0"), "TOKEN must be USDT0 or OKB");
        x.p.cabinetId = cab;
        x.p.token = x.native ? NATIVE : USDT0;
        x.p.pool = vm.envUint("POOL");
        uint256 maxPool =
            x.native ? vm.envOr("MAX_POOL_OKB", uint256(0.05 ether)) : vm.envOr("MAX_POOL_USDT0", uint256(100e6));
        require(x.p.pool > 0 && x.p.pool <= maxPool, "pool is zero or above the cap (MAX_POOL_*)");
        _planTimes(x.p);
        uint256 bond = vm.envUint("BOND");
        require(bond > 0, "refused: a funded tournament needs a non-zero bond (docs/SECURITY.md)");
        require(bond <= 0.01 ether, "bond above 0.01 OKB: too dear for players");
        x.p.bond = uint96(bond);
        x.p.perPlayerSeed = false;
        _planSplits(x.p);
        require(hub.tokenAllowed(x.p.token), "token not allowed on the hub");
        require(!hub.paused(), "hub is paused");
    }

    function _planTimes(TournamentHub.TournamentParams memory p) internal view {
        uint256 s = vm.envOr("START", block.timestamp + vm.envOr("START_IN", uint256(0)));
        uint256 e = vm.envOr("END", s + vm.envOr("DURATION", uint256(0)));
        require(e > s && e > block.timestamp && e - s >= 10 minutes && e - s <= 30 days, "bad START/END");
        require(s + 1 hours >= block.timestamp, "START is more than an hour in the past");
        uint256 w = vm.envOr("REVEAL_WINDOW", uint256(21600));
        require(w >= hub.MIN_REVEAL_WINDOW() && w <= hub.MAX_REVEAL_WINDOW(), "bad REVEAL_WINDOW");
        p.start = uint64(s);
        p.end = uint64(e);
        p.revealWindow = uint32(w);
    }

    function _planSplits(TournamentHub.TournamentParams memory p) internal view {
        uint256[] memory prizes = vm.envUint("PRIZE_BPS", ",");
        uint256 c = vm.envUint("CREATOR_BPS");
        uint256 f = vm.envUint("PLATFORM_BPS");
        uint256 sum = c + f;
        require(prizes.length > 0 && prizes.length <= hub.MAX_WINNERS(), "1-10 prizes");
        p.prizeBps = new uint16[](prizes.length);
        for (uint256 i = 0; i < prizes.length; i++) {
            require(prizes[i] > 0 && prizes[i] <= 10_000, "bad prize");
            require(i == 0 || prizes[i] <= prizes[i - 1], "prizes must not increase with rank");
            p.prizeBps[i] = uint16(prizes[i]);
            sum += prizes[i];
        }
        require(sum <= 10_000, "splits above 100%");
        p.creatorBps = uint16(c);
        p.platformBps = uint16(f);
    }

    function _printPlan(Plan memory x) internal view {
        console.log(x.native ? "token OKB, pool (wei)" : "token USDT0, pool (6 decimals)", x.p.pool);
        console.log("sponsor (gets unfilled prizes and dust back)", me);
        console.log("cabinetId", x.p.cabinetId, "container", x.box);
        console.log("start", x.p.start, "end", x.p.end);
        console.log("revealWindow (s)", x.p.revealWindow, "finalize after", x.p.end + x.p.revealWindow + 1800);
        console.log("bond per player (wei)", x.p.bond);
        console.log("creatorBps", x.p.creatorBps, "platformBps", x.p.platformBps);
        for (uint256 i = 0; i < x.p.prizeBps.length; i++) {
            console.log("  prize rank, bps", i + 1, x.p.prizeBps[i]);
        }
    }

    /// Exactly the pool, to the hub. Only for USDT0 pools.
    function approvePool() external stage("approvePool") {
        _load();
        _wired();
        Plan memory x = _plan();
        _printPlan(x);
        require(!x.native, "OKB pools need no approval");
        IERC20Full t = IERC20Full(USDT0);
        require(t.balanceOf(me) >= x.p.pool, "sender does not hold the pool in USDT0");
        if (t.allowance(me, address(hub)) == x.p.pool) {
            _skip("allowance already equals the pool");
            return;
        }
        _begin();
        uint256 g = gasleft();
        t.approve(address(hub), x.p.pool);
        _tx("USDT0.approve(hub, pool)", USDT0, 0, g - gasleft(), 68);
        _end();
        require(t.allowance(me, address(hub)) == x.p.pool, "approve failed");
    }

    /// Moves the pool into the coin box. It cannot be cancelled: the money leaves only through finalize.
    /// Env: TID = the id it must get (hub.tournamentCount() + 1). A re-run after success is refused because of it.
    function createTournament() external stage("createTournament") {
        _load();
        _wired();
        require(vm.envUint("TID") == hub.tournamentCount() + 1, "TID is not the next tournament id: already created?");
        Plan memory x = _plan();
        _printPlan(x);
        require(address(engine).balance >= IContainer(x.box).BATCH_FEE(), "fund the engine float first");
        if (!x.native) {
            require(IERC20Full(USDT0).allowance(me, address(hub)) >= x.p.pool, "run approvePool() first");
            require(IERC20Like(USDT0).balanceOf(me) >= x.p.pool, "sender does not hold the pool in USDT0");
        }
        uint256 b0 = x.native ? x.box.balance : IERC20Like(USDT0).balanceOf(x.box);
        _begin();
        uint256 g = gasleft();
        uint256 tid = hub.createTournament{value: x.native ? x.p.pool : 0}(x.p);
        _tx("hub.createTournament: pool -> coin box", address(hub), x.native ? x.p.pool : 0, g - gasleft(), 600);
        _end();
        uint256 b1 = x.native ? x.box.balance : IERC20Like(USDT0).balanceOf(x.box);
        require(b1 == b0 + x.p.pool, "the pool is not in the coin box");
        console.log("tid", tid, "coin box balance", b1);
    }

    /// Pays the prizes from the coin box (anyone may call, after challengeDeadline).
    function finalize(uint256 tid) external stage("finalize") {
        _load();
        _wired();
        if (hub.tournament(tid).finalized) {
            _skip("already finalized");
            return;
        }
        require(block.timestamp > hub.challengeDeadline(tid), "too early");
        _begin();
        uint256 g = gasleft();
        hub.finalize(tid);
        _tx("hub.finalize (BATCH_FEE comes from the engine float)", address(hub), 0, g - gasleft(), 36);
        _end();
        TournamentHub.Leg[] memory legs = hub.legsOf(tid);
        for (uint256 i = 0; i < legs.length; i++) {
            console.log(legs[i].paid ? "leg paid  " : "leg UNPAID", legs[i].to, legs[i].amount);
        }
    }

    // ================================================================== 5. optional admin stages

    function queueOkbPools() external stage("queueOkbPools") {
        _load();
        if (hub.tokenAllowed(NATIVE) || hub.pendingTokenEta(NATIVE) != 0) {
            _skip("already allowed or queued");
            return;
        }
        require(me == hub.admin(), "sender must be hub.admin");
        _begin();
        uint256 g = gasleft();
        hub.queueToken(NATIVE, true);
        _tx("hub.queueToken(OKB, true)", address(hub), 0, g - gasleft(), 68);
        _end();
        console.log("applyOkbPools() works after", hub.pendingTokenEta(NATIVE));
    }

    function applyOkbPools() external stage("applyOkbPools") {
        _load();
        if (hub.tokenAllowed(NATIVE)) {
            _skip("already allowed");
            return;
        }
        _begin();
        uint256 g = gasleft();
        hub.applyToken(NATIVE);
        _tx("hub.applyToken(OKB)", address(hub), 0, g - gasleft(), 36);
        _end();
    }

    /// Open the lobby's container. Its circuit stays with the sender (an EOA), never in the engine.
    function openLobby(uint256 circuitId) external stage("openLobby") {
        require(circuitId == 1 || circuitId == 2, "the lobby circuit is 1 (counter4) or 2 (lfsr16)");
        require(CPU.ownerOf(circuitId) == me, "sender does not own the lobby circuit");
        if (OPENER.isOpened(address(CPU), circuitId)) {
            _skip("already open");
            return;
        }
        uint256 fee = OPENER.FEE();
        require(fee <= MAX_OPEN_FEE && me.balance >= fee, "opener fee");
        _begin();
        uint256 g = gasleft();
        address box = OPENER.open{value: fee}(address(CPU), circuitId);
        _tx("opener.open(processor, lobby circuit)", address(OPENER), fee, g - gasleft(), 68);
        _end();
        require(box == OPENER.accountOf(address(CPU), circuitId) && IContainer(box).owner() == me, "lobby container");
        console.log("lobby container", box);
        console.log("lobby name", _siteName(circuitId));
    }

    /// Let `operator` publish the lobby site for `ttl` seconds. Whoever can edit the lobby can read the claim secrets in
    /// players' browsers (docs/DEPLOY.md A.2): keep it short.
    function lobbyOperator(uint256 circuitId, address operator, uint256 ttl) external stage("lobbyOperator") {
        require(circuitId == 1 || circuitId == 2, "the lobby circuit is 1 or 2");
        require(CPU.ownerOf(circuitId) == me, "sender does not own the lobby circuit");
        require(OPENER.isOpened(address(CPU), circuitId), "run openLobby() first");
        require(ttl > 0 && ttl <= 30 days, "ttl is 1 s to 30 days");
        address box = OPENER.accountOf(address(CPU), circuitId);
        _begin();
        uint256 g = gasleft();
        SITES.setOperator(box, operator, ttl);
        _tx("siteRegistry.setOperator(lobby)", address(SITES), 0, g - gasleft(), 100);
        _end();
        require(SITES.canEdit(box, operator), "operator cannot edit");
    }

    /// Let `operator` publish a cabinet's site (files only) for `ttl` seconds, at most 30 days.
    function siteOperator(uint256 circuitId, address operator, uint256 ttl) external stage("siteOperator") {
        _load();
        uint256 cab = engine.cabinetOf(address(CPU), circuitId);
        require(cab != 0, "cabinet not listed");
        require(me == engine.admin(), "sender must be engine.admin");
        require(ttl > 0 && ttl <= 30 days, "ttl is 1 s to 30 days");
        address box = engine.containerOf(cab);
        if (SITES.operatorOf(box) == operator && SITES.operatorUntil(box) > block.timestamp + ttl - 1 days) {
            _skip("operator already set for about that long");
            return;
        }
        _begin();
        uint256 g = gasleft();
        engine.setSiteOperator(cab, operator, ttl);
        _tx("engine.setSiteOperator", address(engine), 0, g - gasleft(), 100);
        _end();
        require(SITES.canEdit(box, operator), "operator cannot edit");
    }

    /// Activate a cabinet's name. The fee is 0 today; env MAX_BIND_FEE (wei, default 0) caps what is paid.
    function bindCabinet(uint256 circuitId, uint256 months) external stage("bindCabinet") {
        _load();
        uint256 cab = engine.cabinetOf(address(CPU), circuitId);
        require(cab != 0, "cabinet not listed");
        require(me == engine.admin(), "sender must be engine.admin");
        address box = engine.containerOf(cab);
        string memory name = _siteName(circuitId);
        if (BINDING.isLive(name, box)) {
            _skip("already live");
            return;
        }
        uint256 fee = months * BINDING.monthlyFee();
        require(fee <= vm.envOr("MAX_BIND_FEE", uint256(0)), "bind fee above MAX_BIND_FEE");
        _begin();
        uint256 g = gasleft();
        engine.bindSite{value: fee}(cab, name, months);
        _tx(string.concat("engine.bindSite ", name), address(engine), fee, g - gasleft(), 228);
        _end();
        require(BINDING.isLive(name, box), "not live");
    }

    // ================================================================== 6. read-only post-check

    /// Sends nothing. With SAVE_REAL=true it also rewrites the deployments file from the chain's state.
    function check() external {
        _guardNetwork();
        _load();
        console.log("verifier", address(verifier));
        console.log("engine", address(engine));
        console.log("hub", address(hub));
        console.log("engine.hub wired", engine.hub() == address(hub));
        console.log("engine.admin", engine.admin(), "pending", engine.pendingAdmin());
        console.log("hub.admin", hub.admin(), "pending", hub.pendingAdmin());
        console.log("hub.platform", hub.platform());
        console.log("engine float (wei)", address(engine).balance);
        console.log("hub OKB (wei)", address(hub).balance, "bonds held + credits", hub.totalBondsHeld() + hub.totalCredit());
        require(address(hub).balance >= hub.totalBondsHeld() + hub.totalCredit(), "hub is short of bond money");
        require(address(verifier).codehash == keccak256(type(ReplayVerifier).runtimeCode), "verifier bytecode differs");
        for (uint256 i = 1; i <= engine.cabinetCount(); i++) {
            CabinetEngine.Cabinet memory c = engine.cabinet(i);
            require(address(c.processor) == address(CPU), "foreign processor listed");
            require(CPU.ownerOf(c.circuitId) == address(engine), "engine lost a cabinet");
            require(IContainer(c.container).owner() == address(engine), "engine does not control a coin box");
            console.log("cabinet / circuit / maxTicks", i, c.circuitId, c.maxTicks);
            console.log("  container", c.container, "creator", c.creator);
            console.log("  committed USDT0 / held", hub.committed(i, USDT0), IERC20Like(USDT0).balanceOf(c.container));
            console.log("  committed OKB / held", hub.committed(i, NATIVE), c.container.balance);
            require(IERC20Like(USDT0).balanceOf(c.container) >= hub.committed(i, USDT0), "USDT0 missing from a coin box");
            require(c.container.balance >= hub.committed(i, NATIVE), "OKB missing from a coin box");
        }
        console.log("tournaments", hub.tournamentCount());
        if (vm.envOr("SAVE_REAL", false)) _save();
        console.log("CHECK PASSED");
    }
}
