// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {console} from "forge-std/Test.sol";
import {UnitBase} from "../helpers/UnitBase.sol";
import {CoinOpHelpers} from "../helpers/CoinOpHelpers.sol";
import {TournamentHub} from "../../src/TournamentHub.sol";
import {CabinetEngine} from "../../src/CabinetEngine.sol";
import {ReplayVerifier} from "../../src/ReplayVerifier.sol";
import {MockERC20} from "../mocks/MockTapeOut.sol";

/// @notice Random actor for the settlement invariants. Model assumption (docs/CONTRACTS.md §7): an honest watchtower
///         is live, so every fabricated claim is challenged inside the window (here: right after it is posted).
///         Honest claims are computed by re-execution, never hand-written.
contract SettlementHandler is CoinOpHelpers {
    MockERC20 internal usdt;
    address internal creator;
    address internal box;
    address internal admin;
    address internal watchtower = address(0xBEEF);
    address internal sponsor = address(0x5905);
    address[4] internal players = [address(0xA1), address(0xA2), address(0xA3), address(0xA4)];
    uint256 internal cab;

    uint256[] public tids;
    mapping(uint256 => bool) public honest; // claimId => produced by honest re-execution
    mapping(uint256 => uint256) public finalizeOk; // tid => successful finalize calls
    mapping(address => uint256) public usdtLegsPaidTo; // ghost: sum of paid USDT legs per recipient
    mapping(uint256 => mapping(uint256 => bool)) internal _legCounted;
    bool public honestInvalidated;
    bool public adminMovedFunds;
    bool public doubleFinalizeSucceeded;
    bool public fakeSurvived;
    uint256 public calls;
    // campaign coverage counters (sum over all runs is printed by afterInvariant with -vv)
    bool public revealedOutsideWindow;
    uint256 public nCommits;
    uint256 public nHonest;
    uint256 public nFake;
    uint256 public nChallengesWon;
    uint256 public nFinalized;
    uint256 public nLegsPaid;

    constructor(
        ReplayVerifier v,
        CabinetEngine e,
        TournamentHub h,
        MockERC20 u,
        address box_,
        address admin_,
        uint256 cab_,
        address creator_
    ) {
        creator = creator_;
        verifier = v;
        engine = e;
        hub = h;
        usdt = u;
        box = box_;
        admin = admin_;
        cab = cab_;
    }

    function tidCount() external view returns (uint256) {
        return tids.length;
    }

    /// Biased to the 3 most recent tournaments so that runs reach claims and settlement.
    function _tid(uint256 s) internal view returns (uint256) {
        uint256 n = tids.length < 3 ? tids.length : 3;
        return tids[tids.length - 1 - s % n];
    }

    // ------------------------------------------------------------------ actions

    function create(uint256 poolSeed, uint256 kSeed, bool native, uint256 durSeed) external {
        calls++;
        uint256 k = 1 + kSeed % 3;
        uint16[] memory prizes = new uint16[](k);
        for (uint256 i = 0; i < k; i++) {
            prizes[i] = uint16(1000 + (kSeed >> (8 * i)) % 1000);
        }
        uint256 pool = 1 + poolSeed % 1_000_000e6;
        TournamentHub.TournamentParams memory p = TournamentHub.TournamentParams({
            cabinetId: cab,
            token: native ? address(0) : address(usdt),
            pool: pool,
            entryFee: 0,
            start: uint64(block.timestamp),
            end: uint64(block.timestamp + 1 hours + durSeed % 3 hours),
            bond: uint96(kSeed % 2 == 0 ? 0 : 0.001 ether),
            revealWindow: uint32(10 minutes + durSeed % 2 hours),
            perPlayerSeed: (poolSeed >> 200) % 2 == 1,
            creatorBps: uint16(kSeed % 1500),
            platformBps: uint16((kSeed >> 32) % 800),
            prizeBps: prizes
        });
        if (native) {
            vm.deal(sponsor, pool);
            vm.prank(sponsor);
            tids.push(hub.createTournament{value: pool}(p));
        } else {
            usdt.mint(sponsor, pool);
            vm.prank(sponsor);
            usdt.approve(address(hub), pool);
            vm.prank(sponsor);
            tids.push(hub.createTournament(p));
        }
    }

    function enter(uint256 tidSeed, uint256 who) external {
        if (tids.length == 0) return;
        calls++;
        vm.prank(players[who % 4]);
        try hub.enter(_tid(tidSeed)) {} catch {}
    }

    function _shortRun(uint256 tid, address p, uint256 rng) internal view returns (Run memory) {
        uint256 b = 1 + rng % 3;
        return _honest(tid, p, _replay(rng, 60, _bAt3(b, b + 2, b + 4)));
    }

    /// Enters the player if needed (players always enter before claiming).
    function _canClaim(uint256 tid, address p) internal returns (bool) {
        TournamentHub.Tournament memory t = hub.tournament(tid);
        if (block.timestamp > t.end) return false;
        if (!hub.entered(tid, p)) {
            vm.prank(p);
            hub.enter(tid);
        }
        return hub.tournament(tid).seeded;
    }

    struct Posted {
        address player;
        bool isHonest;
        Run run;
    }

    mapping(uint256 => mapping(address => Posted)) internal _posted; // tid => player => latest commitment

    function _post(uint256 tid, address p, Run memory r, bool isHonest) internal {
        _commit(tid, p, r);
        Posted storage x = _posted[tid][p];
        x.player = p;
        x.isHonest = isHonest;
        x.run = r;
        nCommits++;
    }

    function commitHonest(uint256 tidSeed, uint256 who, uint256 rng) external {
        if (tids.length == 0) return;
        uint256 tid = _tid(tidSeed);
        address p = players[who % 4];
        if (!_canClaim(tid, p)) return;
        calls++;
        _post(tid, p, _shortRun(tid, p, rng), true);
    }

    function commitFake(uint256 tidSeed, uint256 who, uint256 rng, uint16 inflate, bool fakeCheckpoints) external {
        if (tids.length == 0) return;
        uint256 tid = _tid(tidSeed);
        address p = players[who % 4];
        if (!_canClaim(tid, p)) return;
        calls++;
        Run memory r = _shortRun(tid, p, rng);
        uint256 s = uint256(r.score) + 1 + inflate % 1000;
        r.score = uint16(s > type(uint16).max ? type(uint16).max : s);
        if (fakeCheckpoints) r.checkpoints[0] = keccak256(abi.encode(rng));
        _post(tid, p, r, false);
    }

    /// Reveal a player's commitment (any time: early and late reveals must fail). A live watchtower then challenges it.
    function reveal(uint256 tidSeed, uint256 who) external {
        if (tids.length == 0) return;
        uint256 tid = _tid(tidSeed);
        address p = players[who % 4];
        Posted memory x = _posted[tid][p];
        if (x.player == address(0)) return;
        calls++;
        bool inWindow = block.timestamp > hub.tournament(tid).end && block.timestamp <= hub.revealDeadline(tid);
        try hub.reveal(tid, p, _reveal(tid, p, x.run)) returns (uint256 id) {
            if (!inWindow) revealedOutsideWindow = true;
            honest[id] = x.isHonest;
            if (x.isHonest) nHonest++;
            else nFake++;
            bytes memory s = _stateAtChunk(tid, p, x.run, 0);
            vm.prank(watchtower);
            try hub.challenge(id, 0, s, x.run.inputs, x.run.checkpoints) {
                if (x.isHonest) honestInvalidated = true;
                else nChallengesWon++;
            } catch {
                if (!x.isHonest) fakeSurvived = true;
            }
        } catch {}
    }

    function reclaimBond(uint256 tidSeed, uint256 who) external {
        if (tids.length == 0) return;
        calls++;
        try hub.reclaimBond(_tid(tidSeed), players[who % 4]) {} catch {}
    }

    function warp(uint256 dt) external {
        calls++;
        vm.warp(block.timestamp + dt % 75 minutes);
        vm.roll(block.number + 1 + dt % 100);
    }

    function finalize(uint256 tidSeed) external {
        if (tids.length == 0) return;
        calls++;
        uint256 tid = _tid(tidSeed);
        try hub.finalize(tid) {
            finalizeOk[tid]++;
            nFinalized++;
            if (finalizeOk[tid] > 1) doubleFinalizeSucceeded = true;
            _countLegs(tid);
        } catch {}
        // A second finalize must always fail.
        try hub.finalize(tid) {
            doubleFinalizeSucceeded = true;
        } catch {}
    }

    function settle(uint256 tidSeed, uint256 legSeed, bool one) external {
        if (tids.length == 0) return;
        calls++;
        uint256 tid = _tid(tidSeed);
        if (one) {
            uint256 n = hub.legsOf(tid).length;
            if (n == 0) return;
            try hub.settleLeg(tid, legSeed % n) {} catch {}
        } else {
            try hub.settle(tid) {} catch {}
        }
        _countLegs(tid);
    }

    function float(bool drain) external {
        calls++;
        if (drain) {
            vm.prank(admin);
            engine.withdrawFloat(payable(admin), address(engine).balance);
        } else {
            vm.deal(address(engine), 1 ether);
        }
    }

    function withdraw(uint256 who) external {
        calls++;
        address p = who % 5 == 4 ? watchtower : players[who % 4];
        vm.prank(p);
        try hub.withdraw() {} catch {}
    }

    /// Every admin function, in random order; none may change any container balance.
    function adminAction(uint256 sel, address x) external {
        calls++;
        uint256 u0 = usdt.balanceOf(box);
        uint256 n0 = box.balance;
        vm.startPrank(admin);
        uint256 s = sel % 9;
        if (s == 0) hub.setPaused(sel % 2 == 0);
        else if (s == 1 && x != address(0)) hub.queuePlatform(x);
        else if (s == 2) try hub.applyPlatform() {} catch {} else if (s == 3) hub.queueToken(x, sel % 2 == 0);
        else if (s == 4) try hub.applyToken(x) {} catch {} else if (s == 5) engine.sendMessage(
            cab, bytes32(uint256(196) << 160 | uint160(x)), bytes32(sel), "hi"
        );
        else if (s == 6) engine.setSiteOperator(cab, x, sel % 30 days);
        else if (s == 7) engine.bindSite(cab, "x.2.1.tape", 1 + sel % 120);
        else if (address(engine).balance > 0) engine.withdrawFloat(payable(admin), sel % address(engine).balance);
        vm.stopPrank();
        if (usdt.balanceOf(box) != u0 || box.balance != n0) adminMovedFunds = true;
    }

    // ------------------------------------------------------------------ ghost bookkeeping

    function _countLegs(uint256 tid) internal {
        TournamentHub.Leg[] memory legs = hub.legsOf(tid);
        address token = hub.tournament(tid).token;
        for (uint256 i = 0; i < legs.length; i++) {
            if (legs[i].paid && !_legCounted[tid][i]) {
                _legCounted[tid][i] = true;
                nLegsPaid++;
                if (token == address(usdt)) usdtLegsPaidTo[legs[i].to] += legs[i].amount;
            }
        }
    }

    function recipients() external view returns (address[] memory r) {
        r = new address[](7);
        for (uint256 i = 0; i < 4; i++) {
            r[i] = players[i];
        }
        r[4] = sponsor;
        r[5] = creator;
        r[6] = watchtower;
    }
}

/// forge test --match-contract SettlementInvariant   (64 runs x 64 calls, foundry.toml)
contract SettlementInvariant is UnitBase {
    SettlementHandler handler;

    function setUp() public override {
        super.setUp();
        handler = new SettlementHandler(verifier, engine, hub, usdt, box, admin, cab, creator);
        targetContract(address(handler));
        bytes4[] memory sel = new bytes4[](14);
        sel[0] = handler.create.selector;
        sel[1] = handler.enter.selector;
        sel[2] = handler.enter.selector; // weight: entries matter
        sel[3] = handler.commitHonest.selector;
        sel[4] = handler.commitFake.selector;
        sel[5] = handler.warp.selector;
        sel[6] = handler.finalize.selector;
        sel[7] = handler.settle.selector;
        sel[8] = handler.float.selector;
        sel[9] = handler.withdraw.selector;
        sel[10] = handler.adminAction.selector;
        sel[11] = handler.reveal.selector;
        sel[12] = handler.reveal.selector; // weight: reveals matter
        sel[13] = handler.reclaimBond.selector;
        targetSelector(FuzzSelector({addr: address(handler), selectors: sel}));
    }

    /// Container balance == what the hub still owes from it: nothing leaves except paid legs.
    function invariant_containerBalanceEqualsCommitted() public view {
        assertEq(usdt.balanceOf(box), hub.committed(cab, address(usdt)), "USDT");
        assertEq(box.balance, hub.committed(cab, address(0)), "OKB");
    }

    /// Per tournament: paid <= pool; once finalized, the scheduled legs sum to exactly the pool.
    function invariant_payoutsNeverExceedPool() public view {
        uint256 n = handler.tidCount();
        for (uint256 i = 0; i < n; i++) {
            uint256 tid = handler.tids(i);
            TournamentHub.Tournament memory t = hub.tournament(tid);
            assertLe(t.paidOut, t.pool);
            TournamentHub.Leg[] memory legs = hub.legsOf(tid);
            uint256 sum;
            uint256 paid;
            for (uint256 j = 0; j < legs.length; j++) {
                sum += legs[j].amount;
                if (legs[j].paid) paid += legs[j].amount;
            }
            assertEq(paid, t.paidOut);
            if (t.finalized) assertEq(sum, t.pool, "legs == pool");
            else assertEq(legs.length, 0);
        }
    }

    /// Every leg goes to a verified winner (an honest, never-invalidated claim), the creator, the platform snapshot
    /// or the sponsor.
    function invariant_legsOnlyToAllowedRecipients() public view {
        uint256 n = handler.tidCount();
        for (uint256 i = 0; i < n; i++) {
            uint256 tid = handler.tids(i);
            TournamentHub.Tournament memory t = hub.tournament(tid);
            TournamentHub.Leg[] memory legs = hub.legsOf(tid);
            for (uint256 j = 0; j < legs.length; j++) {
                TournamentHub.Leg memory l = legs[j];
                if (l.kind == TournamentHub.LegKind.Prize) {
                    TournamentHub.Claim memory c = hub.getClaim(l.claimId);
                    assertTrue(handler.honest(l.claimId), "prize only to an honest replay");
                    assertEq(uint8(c.status), uint8(TournamentHub.ClaimStatus.Pending));
                    assertEq(c.tid, tid);
                    assertEq(l.to, c.player);
                } else if (l.kind == TournamentHub.LegKind.Creator) {
                    assertEq(l.to, t.creator);
                } else if (l.kind == TournamentHub.LegKind.Platform) {
                    assertEq(l.to, t.platform);
                } else {
                    assertEq(l.to, t.sponsor);
                }
            }
        }
    }

    /// Token balances of all recipients equal the paid USDT legs addressed to them (no other source or path).
    function invariant_recipientBalancesMatchLegs() public view {
        address[] memory r = handler.recipients();
        for (uint256 i = 0; i < r.length; i++) {
            if (r[i] == address(0)) continue;
            assertEq(usdt.balanceOf(r[i]), handler.usdtLegsPaidTo(r[i]));
        }
    }

    function invariant_noDoubleFinalize() public view {
        assertFalse(handler.doubleFinalizeSucceeded());
        uint256 n = handler.tidCount();
        for (uint256 i = 0; i < n; i++) {
            assertLe(handler.finalizeOk(handler.tids(i)), 1);
        }
    }

    function invariant_noAdminFundPath() public view {
        assertFalse(handler.adminMovedFunds());
    }

    /// Fraud proofs are sound (no honest claim is ever invalidated) and complete (every fabricated claim is).
    function invariant_challengesSoundAndComplete() public view {
        assertFalse(handler.honestInvalidated());
        assertFalse(handler.fakeSurvived());
        assertFalse(handler.revealedOutsideWindow());
    }

    /// The hub's OKB covers every bond it holds and every credit it owes.
    function invariant_bondSolvency() public view {
        assertEq(address(hub).balance, hub.totalCredit() + hub.totalBondsHeld());
    }

    function _pastEnds() internal {
        for (uint256 i = 0; i < handler.tidCount(); i++) {
            uint256 e = hub.tournament(handler.tids(i)).end;
            if (block.timestamp <= e) vm.warp(e + 1);
        }
    }

    function _pastDeadlines() internal {
        for (uint256 i = 0; i < handler.tidCount(); i++) {
            uint256 e = hub.challengeDeadline(handler.tids(i));
            if (block.timestamp <= e) vm.warp(e + 1);
        }
    }

    /// Deterministic walk through every handler path (proves the campaign's actions are reachable and effective).
    function test_handlerSmoke() public {
        handler.create(50e6, 2, false, 0); // 3 prizes, bond 0.001
        handler.create(1 ether, 1, true, 0); // native
        handler.enter(0, 0);
        handler.commitHonest(0, 0, 7);
        handler.commitHonest(0, 1, 8);
        handler.commitFake(0, 2, 9, 50, false);
        handler.commitFake(1, 3, 10, 5, true);
        handler.commitHonest(1, 1, 11);
        handler.commitHonest(0, 3, 12); // never revealed
        handler.adminAction(5, address(0x1234));
        handler.reveal(0, 0); // too early: must fail
        assertEq(handler.nHonest() + handler.nFake(), 0);
        _pastEnds();
        for (uint256 i = 0; i < 3; i++) {
            handler.reveal(0, i);
            handler.reveal(1, i);
        }
        handler.reveal(1, 3);
        _pastDeadlines();
        handler.reclaimBond(0, 3);
        handler.finalize(0);
        handler.finalize(1);
        handler.settle(0, 0, false);
        handler.withdraw(4);
        console.log("smoke: honest", handler.nHonest(), "fake", handler.nFake());
        console.log("  challenges won", handler.nChallengesWon(), "finalized", handler.nFinalized());
        console.log("  legs paid", handler.nLegsPaid());
        assertGt(handler.nHonest(), 0);
        assertGt(handler.nChallengesWon(), 0);
        assertEq(handler.nFinalized(), 2);
        assertGt(handler.nLegsPaid(), 0);
        invariant_containerBalanceEqualsCommitted();
        invariant_payoutsNeverExceedPool();
        invariant_legsOnlyToAllowedRecipients();
        invariant_recipientBalancesMatchLegs();
        invariant_bondSolvency();
    }

    function afterInvariant() external view {
        console.log("run coverage: honest", handler.nHonest(), "fake", handler.nFake());
        console.log("  challenges won", handler.nChallengesWon(), "finalized", handler.nFinalized());
        console.log("  legs paid", handler.nLegsPaid(), "tournaments", handler.tidCount());
    }
}
