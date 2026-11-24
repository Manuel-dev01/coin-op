// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {CoinOpHelpers} from "./CoinOpHelpers.sol";
import {ITapeOutProcessor} from "../../src/interfaces/ITapeOutProcessor.sol";
import {ITapeOutFactory} from "../../src/interfaces/ITapeOutFactory.sol";
import {IOpener} from "../../src/interfaces/IOpener.sol";
import {IDeWebHub} from "../../src/interfaces/IDeWebHub.sol";
import {ISiteRegistry, IDomainBinding} from "../../src/interfaces/ISiteRegistry.sol";
import {ReplayVerifier} from "../../src/ReplayVerifier.sol";
import {CabinetEngine} from "../../src/CabinetEngine.sol";
import {TournamentHub} from "../../src/TournamentHub.sol";
import {
    MockProcessor,
    MockFactory,
    MockOpener,
    MockERC20,
    MockTapeSendHub,
    MockSiteRegistry
} from "../mocks/MockTapeOut.sol";

/// @notice Unit-test world on MOCK TapeOut contracts (test/mocks/MockTapeOut.sol). The cabinet is the MOCK/TEST "TAP"
///         circuit from test/fixtures/mock-cab1-tap.json, evaluated by MockProcessor (a Solidity netlist evaluator).
abstract contract UnitBase is CoinOpHelpers {
    address internal admin = makeAddr("admin");
    address internal platformAddr = makeAddr("platform");
    address internal creator = makeAddr("creator");
    address internal sponsor = makeAddr("sponsor");
    address internal treasury = makeAddr("treasury");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal carol = makeAddr("carol");
    address internal dave = makeAddr("dave");
    address internal watchtower = makeAddr("watchtower");

    MockProcessor internal proc;
    MockFactory internal fac;
    MockOpener internal opn;
    MockERC20 internal usdt;
    MockTapeSendHub internal tapeSend;
    MockSiteRegistry internal site;

    uint256 internal circuitId;
    uint256 internal cab; // cabinetId
    address internal box; // the cabinet's container

    uint32 internal constant MAX_TICKS = 120;

    function setUp() public virtual {
        proc = new MockProcessor();
        fac = new MockFactory();
        fac.setCPU(address(proc), true);
        opn = new MockOpener(treasury);
        usdt = new MockERC20();
        tapeSend = new MockTapeSendHub();
        site = new MockSiteRegistry();

        verifier = new ReplayVerifier();
        engine = new CabinetEngine(
            admin,
            ITapeOutFactory(address(fac)),
            IOpener(address(opn)),
            IDeWebHub(address(tapeSend)),
            ISiteRegistry(address(site)),
            IDomainBinding(address(site))
        );
        address[] memory tokens = new address[](2);
        tokens[0] = address(usdt);
        tokens[1] = address(0); // native OKB
        hub = new TournamentHub(engine, verifier, admin, platformAddr, tokens);
        vm.prank(admin);
        engine.setHub(address(hub));
        vm.deal(address(engine), 1 ether); // EXEC_FEE float

        circuitId = _tapeoutTap(creator);
        cab = _list(creator, circuitId, MAX_TICKS);
        box = engine.containerOf(cab);
    }

    function _tapeoutTap(address who) internal returns (uint256 id) {
        vm.prank(who);
        id = proc.tapeout(_tapNetlist(), 21, 86);
    }

    function _list(address who, uint256 id, uint32 maxTicks) internal returns (uint256 cabinetId) {
        vm.prank(who);
        proc.safeTransferFrom(who, address(engine), id);
        vm.deal(who, who.balance + 0.08 ether);
        vm.prank(who);
        cabinetId = engine.listCabinet{value: 0.08 ether}(ITapeOutProcessor(address(proc)), id, _meta(who, maxTicks));
    }

    function _params(uint256 pool, uint16[] memory prizes, uint96 bond)
        internal
        view
        returns (TournamentHub.TournamentParams memory p)
    {
        p = TournamentHub.TournamentParams({
            cabinetId: cab,
            token: address(usdt),
            pool: pool,
            entryFee: 0,
            start: uint64(block.timestamp),
            end: uint64(block.timestamp + 1 days),
            revealWindow: 1 hours,
            bond: bond,
            perPlayerSeed: false,
            creatorBps: 1000,
            platformBps: 500,
            prizeBps: prizes
        });
    }

    function _create(TournamentHub.TournamentParams memory p) internal returns (uint256 tid) {
        if (p.token == address(0)) {
            vm.deal(sponsor, sponsor.balance + p.pool);
            vm.prank(sponsor);
            tid = hub.createTournament{value: p.pool}(p);
        } else {
            usdt.mint(sponsor, p.pool);
            vm.prank(sponsor);
            usdt.approve(address(hub), p.pool);
            vm.prank(sponsor);
            tid = hub.createTournament(p);
        }
    }

    function _enter(uint256 tid, address who) internal {
        vm.prank(who);
        hub.enter(tid);
    }

    function _afterWindow(uint256 tid) internal {
        if (block.timestamp <= hub.revealDeadline(tid)) _revealAll(tid);
        uint256 d = hub.challengeDeadline(tid);
        if (block.timestamp <= d) vm.warp(d + 1);
    }
}
