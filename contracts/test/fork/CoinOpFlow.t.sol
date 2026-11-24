// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {console} from "forge-std/Test.sol";
import {stdJson} from "forge-std/StdJson.sol";
import {CoinOpHelpers} from "../helpers/CoinOpHelpers.sol";
import {ITapeOutProcessor} from "../../src/interfaces/ITapeOutProcessor.sol";
import {ITapeOutFactory} from "../../src/interfaces/ITapeOutFactory.sol";
import {IOpener} from "../../src/interfaces/IOpener.sol";
import {IContainer} from "../../src/interfaces/IContainer.sol";
import {IDeWebHub} from "../../src/interfaces/IDeWebHub.sol";
import {ISiteRegistry, IDomainBinding} from "../../src/interfaces/ISiteRegistry.sol";
import {IERC20Like} from "../../src/interfaces/IERC20Like.sol";
import {ReplayVerifier} from "../../src/ReplayVerifier.sol";
import {CabinetEngine} from "../../src/CabinetEngine.sol";
import {TournamentHub} from "../../src/TournamentHub.sol";

interface IBemFork {
    function approve(address, uint256) external returns (bool);
}

interface IFactoryFork {
    function createCPU(string calldata, string calldata, string calldata, uint256, uint256)
        external
        payable
        returns (address transistors, address circuits);
}

interface ITransistorsFork {
    function mint(uint256 id, uint256 amount) external;
}

interface IERC721Fork {
    function safeTransferFrom(address from, address to, uint256 id) external;
}

/// COIN-OP v0 contracts against the REAL TapeOut contracts on an X Layer mainnet fork. Nothing is broadcast; BEM,
/// USDT0 and OKB are dealt on the fork only. The cabinet is the MOCK/TEST "TAP" circuit (test/fixtures/mock-cab1-tap.json,
/// 506 cells: 469 NAND + 37 LATCH), taped out on a freshly created processor.
///   forge test --fork-url https://rpc.xlayer.tech --fork-retries 10 --fork-retry-backoff 2000 --rpc-timeout 90 \
///     --match-contract CoinOpFlowTest -vv
contract CoinOpFlowTest is CoinOpHelpers {
    using stdJson for string;

    address constant FACTORY = 0x1f09DAeFA827f02CBb40967cc91b259763760761;
    IOpener constant OPENER = IOpener(0x536adD8F30f03b69f6fbF29d425A816A0dC50106);
    address constant BEM = 0x60e62Efa9405d6873C5deaBD4E6CC91c25363952;
    IERC20Like constant USDT0 = IERC20Like(0x779Ded0c9e1022225f8E0630b35a9b54bE713736);
    address constant OPENER_TREASURY = 0xE2f77062c6060503e0289c6638D1B0A7C76cBB9d;
    address constant TAPESEND = 0xe61A9C7213a6Aa616C246a2B569e555B417b25ee;
    address constant SITE_REGISTRY = 0xd6EFb7adCc9c83dC4924Ad56f6a8E4e969b9ADB6;
    address constant DOMAIN_BINDING = 0x68809Fd2fb343aA57D0aeB7f33Defe477c9666f9;
    address constant DEPLOYER = 0xc3fa98E6e276f840B636fB2D979d2a3F37585938; // public address only; no key is used

    uint32 constant MAX_TICKS = 270; // 45 s at 6 Hz

    address admin = makeAddr("admin");
    address platformAddr = makeAddr("platform");
    address sponsor = makeAddr("sponsor");
    address alice = makeAddr("alice");
    address bob = makeAddr("bob");
    address carol = makeAddr("carol");
    address watchtower = makeAddr("watchtower");

    ITapeOutProcessor p;
    uint256 circuitId;
    uint256 cab;
    address box;
    uint256 listGas;

    function setUp() public {
        if (block.chainid != 196) vm.skip(true);
        string memory j = _fixture();
        deal(BEM, DEPLOYER, 10e8); // fork only
        vm.deal(DEPLOYER, 1 ether); // fork only
        vm.startPrank(DEPLOYER);
        IBemFork(BEM).approve(FACTORY, type(uint256).max);
        (address tr, address circ) =
            IFactoryFork(FACTORY).createCPU("COIN-OP", "COINOP", "COIN-OP v0 contracts fork test", 1_000_000, 1000);
        IBemFork(BEM).approve(tr, type(uint256).max);
        ITransistorsFork(tr).mint(0, j.readUint(".nNand"));
        ITransistorsFork(tr).mint(1, j.readUint(".nLatch"));
        p = ITapeOutProcessor(circ);
        circuitId = p.tapeout{value: p.TAPEOUT_FEE()}(j.readBytes(".netlist"), 21, 86);
        vm.stopPrank();

        verifier = new ReplayVerifier();
        engine = new CabinetEngine(
            admin,
            ITapeOutFactory(FACTORY),
            OPENER,
            IDeWebHub(TAPESEND),
            ISiteRegistry(SITE_REGISTRY),
            IDomainBinding(DOMAIN_BINDING)
        );
        address[] memory tokens = new address[](2);
        tokens[0] = address(USDT0);
        tokens[1] = address(0);
        hub = new TournamentHub(engine, verifier, admin, platformAddr, tokens);
        vm.prank(admin);
        engine.setHub(address(hub));
        vm.deal(address(engine), 0.05 ether); // EXEC_FEE float

        // Creator hands the cabinet NFT to the engine and lists it (pays the 0.08 OKB open FEE).
        vm.prank(DEPLOYER);
        IERC721Fork(circ).safeTransferFrom(DEPLOYER, address(engine), circuitId);
        uint256 g = gasleft();
        vm.prank(DEPLOYER);
        cab = engine.listCabinet{value: 0.08 ether}(
            p,
            circuitId,
            CabinetEngine.CabinetMeta({
                tickHz: 6, maxTicks: MAX_TICKS, version: 1, creator: DEPLOYER, siteName: "MOCK-TAP (fork test only)"
            })
        );
        listGas = g - gasleft();
        box = engine.containerOf(cab);
    }

    // ------------------------------------------------------------------ listing + parity

    function test_fork_listing() public view {
        CabinetEngine.Cabinet memory c = engine.cabinet(cab);
        (uint32 nIn, uint32 nOut, uint32 nState, uint32 gates) = p.circuitInfo(circuitId);
        assertEq(abi.encode(nIn, nOut, nState, gates), abi.encode(uint32(21), uint32(86), uint32(37), uint32(506)));
        assertEq(c.container, OPENER.accountOf(address(p), circuitId));
        assertTrue(OPENER.isOpened(address(p), circuitId));
        assertEq(IContainer(box).owner(), address(engine));
        console.log("listCabinet gas (incl. opener.open + 1 measured step)", listGas);
        console.log("stepGas measured at listing (cold RESET step)", c.stepGas);
    }

    /// The TS simulator, the Solidity mock and the real processor agree on every tick of the fixture scenarios.
    function test_fork_simParity() public view {
        string memory j = _fixture();
        string[3] memory names = ["short", "over", "maxTicks"];
        for (uint256 n = 0; n < 3; n++) {
            string memory k = string.concat(".scenarios.", names[n]);
            ReplayVerifier.Round memory r = ReplayVerifier.Round({
                processor: p,
                circuitId: circuitId,
                nState: 37,
                seed: uint16(j.readUint(string.concat(k, ".seed"))),
                maxTicks: uint32(j.readUint(string.concat(k, ".maxTicks"))),
                nTicks: uint32(j.readUint(string.concat(k, ".nTicks"))),
                score: uint16(j.readUint(string.concat(k, ".score")))
            });
            (ReplayVerifier.Verdict v, uint16 score, bytes32[] memory cps) =
                verifier.verifyFull(r, j.readBytes(string.concat(k, ".inputs")));
            assertEq(uint8(v), 0, names[n]);
            assertEq(score, r.score);
            bytes32[] memory simCps = j.readBytes32Array(string.concat(k, ".checkpoints"));
            assertEq(keccak256(abi.encode(cps)), keccak256(abi.encode(simCps)), "checkpoints == sim");
        }
        // and raw step() rows for the short scenario
        for (uint256 t = 0; t <= 10; t++) {
            string memory row = string.concat(".scenarios.short.ticks[", vm.toString(t), "]");
            (, bytes memory out) =
                p.step(circuitId, j.readBytes(string.concat(row, ".state")), j.readBytes(string.concat(row, ".inputs")));
            assertEq(out, j.readBytes(string.concat(row, ".outputs")));
        }
    }

    // ------------------------------------------------------------------ gas

    /// First call in a fresh transaction: cold netlist storage, like a watchtower eth_call or a challenge tx.
    function test_fork_gas_30tickChunk() public view {
        string memory j = _fixture();
        bytes memory inputs = j.readBytes(".scenarios.over.inputs");
        bytes memory z = new bytes(5);
        uint256 g = gasleft();
        ReplayVerifier.Chunk memory k = verifier.runChunk(p, circuitId, z, inputs, 0xace1, 0, 30);
        uint256 used = g - gasleft();
        console.log("runChunk 30 ticks @ 506 cells (cold start), gas", used);
        console.log("  per tick", used / 30, "per cell-tick", used / 30 / 506);
        assertEq(keccak256(k.state), j.readBytes32(".scenarios.over.checkpoints[0]"));
        assertLt(used, 50_000_000, "fits the public RPC eth_call cap");
        assertLt(used, 105_000_000, "well under half the 210M block gas limit");

        g = gasleft();
        p.step(circuitId, z, hex"300000");
        console.log("single step after warm-up, gas", g - gasleft());
    }

    // ------------------------------------------------------------------ the full loop

    function test_fork_fullLoop_fakeChallenged_winnerPaidFromContainer() public {
        // Sponsor funds a 100 USDT0 pool into the coin box.
        uint256 pool = 100e6;
        deal(address(USDT0), sponsor, pool); // fork only
        uint16[] memory prizes = new uint16[](3);
        (prizes[0], prizes[1], prizes[2]) = (5000, 2500, 1000);
        TournamentHub.TournamentParams memory tp = TournamentHub.TournamentParams({
            cabinetId: cab,
            token: address(USDT0),
            pool: pool,
            entryFee: 0,
            start: uint64(block.timestamp),
            end: uint64(block.timestamp + 1 hours),
            revealWindow: 1 hours,
            bond: 0.001 ether,
            perPlayerSeed: false,
            creatorBps: 1000,
            platformBps: 500,
            prizeBps: prizes
        });
        vm.prank(sponsor);
        (bool ok,) = address(USDT0).call(abi.encodeWithSignature("approve(address,uint256)", address(hub), pool));
        assertTrue(ok);
        uint256 g = gasleft();
        vm.prank(sponsor);
        uint256 tid = hub.createTournament(tp);
        console.log("createTournament gas (incl. USDT0 transferFrom into container)", g - gasleft());
        assertEq(USDT0.balanceOf(box), pool);

        g = gasleft();
        vm.prank(alice);
        hub.enter(tid); // first entry after start also fixes the seed
        console.log("enter gas (first, opens: seed from blockhash)", g - gasleft());
        vm.prank(bob);
        hub.enter(tid);
        vm.prank(carol);
        hub.enter(tid);
        TournamentHub.Tournament memory t = hub.tournament(tid);
        console.log("tournament seed (shared)", hub.seedOf(tid, alice));
        assertTrue(t.tournamentSeed != bytes32(0));

        // Honest runs, re-executed on the real processor (rounds of 2-4 chunks).
        Run memory ra = _honest(tid, alice, _replay(101, MAX_TICKS, _bAt3(20, 50, 85)));
        Run memory rb = _honest(tid, bob, _replay(202, MAX_TICKS, _bAt3(10, 30, 45)));
        // Carol fabricates a high score on a real-length replay with honest checkpoints.
        Run memory rc = _honest(tid, carol, _replay(303, MAX_TICKS, _bAt3(15, 25, 35)));
        rc.score = 999;
        console.log("alice score", ra.score, "nTicks", ra.nTicks);
        console.log("bob score", rb.score, "nTicks", rb.nTicks);
        console.log("carol fake score", rc.score, "real nTicks", rc.nTicks);

        g = gasleft();
        uint256 ia = _claim(tid, alice, ra);
        console.log("commit gas (alice, incl. test hashing and queueing)", g - gasleft());
        uint256 ib = _claim(tid, bob, rb);
        uint256 ic = _claim(tid, carol, rc);
        _daveFake(tid);
        _revealAll(tid);
        assertEq(hub.leaderboard(tid)[0], ic, "the fake leads until challenged");

        // Watchtower: the final chunk refutes the score.
        uint256 last = rc.checkpoints.length - 1;
        bytes memory s = _stateAtChunk(tid, carol, rc, last);
        // A challenge against an honest chunk fails and changes nothing.
        bytes memory sa = _stateAtChunk(tid, alice, ra, 0);
        vm.prank(watchtower);
        vm.expectRevert(TournamentHub.ClaimHolds.selector);
        hub.challenge(ia, 0, sa, ra.inputs, ra.checkpoints);
        vm.prank(watchtower);
        g = gasleft();
        ReplayVerifier.Verdict v = hub.challenge(ic, last, s, rc.inputs, rc.checkpoints);
        uint256 challengeGas = g - gasleft();
        console.log("challenge gas (final chunk, ticks):", challengeGas, (uint256(rc.nTicks) + 1) - 30 * last);
        assertEq(uint8(v), uint8(ReplayVerifier.Verdict.WrongScore));
        assertEq(uint8(hub.getClaim(ic).status), uint8(TournamentHub.ClaimStatus.Invalid));
        assertEq(hub.credit(watchtower), 0.001 ether);

        _fullChunkChallenge();

        bool aliceFirst = ra.score > rb.score || (ra.score == rb.score && ia < ib); // ties: earlier claim
        _settleAndCheck(tid, aliceFirst ? alice : bob, aliceFirst ? bob : alice);
    }

    Run internal rd;
    uint256 internal id4;

    /// A second fake, with a fabricated checkpoint 0.
    function _daveFake(uint256 tid) internal {
        address dave = makeAddr("dave");
        vm.prank(dave);
        hub.enter(tid);
        Run memory r = _honest(tid, dave, _replay(404, MAX_TICKS, _bAt3(40, 60, 80)));
        r.checkpoints[0] = keccak256("fabricated");
        r.score = 777;
        id4 = _claim(tid, dave, r);
        rd = r;
    }

    /// A full 30-tick chunk challenge (fabricated checkpoint 0).
    function _fullChunkChallenge() internal {
        vm.prank(watchtower);
        uint256 g = gasleft();
        ReplayVerifier.Verdict v = hub.challenge(id4, 0, new bytes(5), rd.inputs, rd.checkpoints);
        console.log("challenge gas (full 30-tick chunk)", g - gasleft());
        assertEq(uint8(v), uint8(ReplayVerifier.Verdict.BadCheckpoint));
    }

    function _settleAndCheck(uint256 tid, address first, address second) internal {
        uint256 pool = 100e6;
        TournamentHub.Tournament memory t = hub.tournament(tid);
        assertEq(hub.challengeDeadline(tid), uint256(t.end) + 1 hours + 30 minutes);
        vm.warp(hub.challengeDeadline(tid) + 1);
        uint256 tr0 = OPENER_TREASURY.balance;
        uint256 f0 = address(engine).balance;
        uint256 g = gasleft();
        hub.finalize(tid);
        console.log("finalize gas (rank 4 claims + 5 legs via one executeBatch)", g - gasleft());

        assertEq(USDT0.balanceOf(first), 50e6, "1st place from the container");
        assertEq(USDT0.balanceOf(second), 25e6, "2nd place");
        assertEq(USDT0.balanceOf(carol), 0, "the refuted fake gets nothing");
        assertEq(USDT0.balanceOf(DEPLOYER), 10e6, "creator split");
        assertEq(USDT0.balanceOf(platformAddr), 5e6, "platform split");
        assertEq(USDT0.balanceOf(sponsor), 10e6, "unfilled 3rd prize back to the sponsor");
        assertEq(USDT0.balanceOf(box), 0);
        assertEq(hub.tournament(tid).paidOut, pool);
        uint256 batchFee = IContainer(box).BATCH_FEE();
        assertEq(OPENER_TREASURY.balance - tr0, batchFee, "one BATCH_FEE to the opener treasury");
        assertEq(f0 - address(engine).balance, batchFee, "paid from the engine float");
        console.log("BATCH_FEE (wei)", batchFee);

        vm.expectRevert(TournamentHub.AlreadyFinalized.selector);
        hub.finalize(tid);
    }

    function test_fork_singlePayoutGas_andFeelessAdminPaths() public {
        deal(address(USDT0), box, 5e6); // fork only
        uint256 g = gasleft();
        vm.prank(address(hub));
        engine.payout(cab, address(USDT0), alice, 1e6);
        console.log("engine.payout USDT0 (1 execute) gas", g - gasleft());
        assertEq(USDT0.balanceOf(alice), 1e6);

        uint256 u0 = USDT0.balanceOf(box);
        vm.startPrank(admin);
        g = gasleft();
        engine.sendMessage(cab, IDeWebHub(TAPESEND).endpointOf(box), bytes32("hello"), bytes("COIN-OP test"));
        console.log("sendMessage gas", g - gasleft());
        g = gasleft();
        engine.setSiteOperator(cab, admin, 7 days);
        console.log("setSiteOperator gas", g - gasleft());
        vm.stopPrank();
        assertEq(ISiteRegistry(SITE_REGISTRY).operatorOf(box), admin);
        assertEq(USDT0.balanceOf(box), u0, "admin paths moved nothing");
    }
}
