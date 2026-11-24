// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {UnitBase} from "../helpers/UnitBase.sol";
import {TournamentHub} from "../../src/TournamentHub.sol";
import {ReplayVerifier} from "../../src/ReplayVerifier.sol";
import {RejectingReceiver} from "../mocks/MockTapeOut.sol";

/// forge test --match-contract TournamentHubTest
contract TournamentHubTest is UnitBase {
    uint256 constant POOL = 100e6; // 100 mUSDT0

    function _play(uint256 tid, address who, uint256 rngSeed) internal view returns (Run memory) {
        uint256 b = 3 + rngSeed % 4;
        return _honest(tid, who, _replay(rngSeed, MAX_TICKS, _bAt3(b, b + 5, b + 11)));
    }

    function _std() internal returns (uint256 tid) {
        tid = _create(_params(POOL, _prizes3(5000, 2000, 1000), 0));
        _enter(tid, alice);
        _enter(tid, bob);
        _enter(tid, carol);
    }

    function _flip(Run memory r) internal pure returns (Run memory f) {
        f.score = r.score;
        f.nTicks = r.nTicks;
        f.inputs = bytes.concat(r.inputs);
        f.checkpoints = new bytes32[](r.checkpoints.length);
        for (uint256 i = 0; i < r.checkpoints.length; i++) {
            f.checkpoints[i] = r.checkpoints[i];
        }
    }

    // ================================================================== create / open / enter

    function test_create_depositsPoolIntoContainer() public {
        uint256 tid = _create(_params(POOL, _prizes3(5000, 2000, 1000), 0));
        assertEq(usdt.balanceOf(box), POOL, "pool sits in the coin box");
        assertEq(hub.committed(cab, address(usdt)), POOL);
        TournamentHub.Tournament memory t = hub.tournament(tid);
        assertEq(t.sponsor, sponsor);
        assertEq(t.creator, creator);
        assertEq(t.platform, platformAddr);
        assertEq(t.maxTicks, MAX_TICKS);
        assertEq(hub.prizeBpsOf(tid).length, 3);

        // native OKB pool
        TournamentHub.TournamentParams memory p = _params(1 ether, _prizes1(8000), 0);
        p.token = address(0);
        _create(p);
        assertEq(box.balance, 1 ether);
        assertEq(hub.committed(cab, address(0)), 1 ether);
    }

    function test_create_guards() public {
        TournamentHub.TournamentParams memory p = _params(POOL, _prizes3(5000, 2000, 1000), 0);
        usdt.mint(sponsor, 10 * POOL);
        vm.startPrank(sponsor);
        usdt.approve(address(hub), type(uint256).max);

        p.entryFee = 1;
        vm.expectRevert(TournamentHub.PaidPoolsNotInV0.selector);
        hub.createTournament(p);
        p.entryFee = 0;

        p.token = makeAddr("random");
        vm.expectRevert(TournamentHub.TokenNotAllowed.selector);
        hub.createTournament(p);
        p.token = address(usdt);

        p.prizeBps = _prizes3(9000, 500, 100); // + 1500 creator/platform > 10000
        vm.expectRevert(TournamentHub.BadParams.selector);
        hub.createTournament(p);
        p.prizeBps = _prizes3(5000, 0, 1000);
        vm.expectRevert(TournamentHub.BadParams.selector);
        hub.createTournament(p);
        p.prizeBps = new uint16[](11);
        vm.expectRevert(TournamentHub.BadParams.selector);
        hub.createTournament(p);
        p.prizeBps = _prizes1(1000);

        p.end = p.start;
        vm.expectRevert(TournamentHub.BadParams.selector);
        hub.createTournament(p);
        p.end = p.start + 31 days;
        vm.expectRevert(TournamentHub.BadParams.selector);
        hub.createTournament(p);
        p.end = p.start + 1 days;

        p.pool = 0;
        vm.expectRevert(TournamentHub.BadParams.selector);
        hub.createTournament(p);
        p.pool = POOL;

        vm.deal(sponsor, 1 ether);
        vm.expectRevert(TournamentHub.BadDeposit.selector);
        hub.createTournament{value: 1}(p);

        p.cabinetId = 99;
        vm.expectRevert();
        hub.createTournament(p);
        vm.stopPrank();

        p.cabinetId = cab;
        p.token = address(0);
        vm.deal(sponsor, 1 ether);
        vm.prank(sponsor);
        vm.expectRevert(TournamentHub.BadDeposit.selector);
        hub.createTournament{value: POOL - 1}(p);

        vm.prank(admin);
        hub.setPaused(true);
        vm.prank(sponsor);
        vm.expectRevert(TournamentHub.Paused.selector);
        hub.createTournament{value: POOL}(p);
    }

    function test_openAndEnter() public {
        TournamentHub.TournamentParams memory p = _params(POOL, _prizes1(5000), 0);
        p.start = uint64(block.timestamp + 1 hours);
        p.end = uint64(block.timestamp + 2 hours);
        uint256 tid = _create(p);

        vm.expectRevert(TournamentHub.NotStarted.selector);
        hub.open(tid);
        _enter(tid, alice); // before start: entry ok, seed not yet fixed
        assertFalse(hub.tournament(tid).seeded);
        vm.prank(alice);
        vm.expectRevert(TournamentHub.AlreadyEntered.selector);
        hub.enter(tid);

        vm.roll(block.number + 10);
        vm.warp(p.start);
        _enter(tid, bob); // first entry after start fixes the seed
        TournamentHub.Tournament memory t = hub.tournament(tid);
        assertTrue(t.seeded);
        assertEq(t.tournamentSeed, keccak256(abi.encode(blockhash(block.number - 1), tid)));
        assertEq(hub.seedOf(tid, alice), uint16(uint256(keccak256(abi.encode(t.tournamentSeed, cab)))));
        assertEq(hub.seedOf(tid, alice), hub.seedOf(tid, bob), "shared seed");
        vm.expectRevert(TournamentHub.AlreadyOpen.selector);
        hub.open(tid);
        assertEq(hub.entrantCount(tid), 2);
        assertEq(hub.entrantsOf(tid, 0, 10)[1], bob);

        vm.warp(p.end + 1);
        vm.prank(carol);
        vm.expectRevert(TournamentHub.Closed.selector);
        hub.enter(tid);
    }

    // ================================================================== claim

    function test_commit_guards() public {
        uint256 tid = _create(_params(POOL, _prizes1(5000), 0.01 ether));
        vm.deal(alice, 1 ether);
        vm.prank(alice);
        vm.expectRevert(TournamentHub.NotOpen.selector);
        hub.commit{value: 0.01 ether}(tid, "h");
        _enter(tid, bob); // opens
        vm.prank(alice);
        vm.expectRevert(TournamentHub.NotEntered.selector);
        hub.commit{value: 0.01 ether}(tid, "h");
        _enter(tid, alice);

        vm.startPrank(alice);
        vm.expectRevert(TournamentHub.BadBond.selector);
        hub.commit{value: 0}(tid, "h");
        vm.expectRevert(TournamentHub.BadClaim.selector);
        hub.commit{value: 0.01 ether}(tid, bytes32(0));
        hub.commit{value: 0.01 ether}(tid, "h");
        vm.expectRevert(TournamentHub.BadBond.selector); // the bond is paid once
        hub.commit{value: 0.01 ether}(tid, "h2");
        hub.commit(tid, "h2");
        vm.stopPrank();
        assertEq(hub.commitmentOf(tid, alice).hash, bytes32("h2"));
        assertEq(hub.commitmentOf(tid, alice).seq, 2, "a replacement goes to the back of the tie order");
        assertEq(hub.commitCountOf(tid), 1);
        assertEq(hub.totalBondsHeld(), 0.01 ether);
        assertEq(hub.claimCountOf(tid), 0, "nothing is public before the end");

        vm.warp(hub.tournament(tid).end + 1);
        vm.prank(alice);
        vm.expectRevert(TournamentHub.Closed.selector);
        hub.commit(tid, "h3");
    }

    function test_reveal_guards() public {
        uint256 tid = _create(_params(POOL, _prizes1(5000), 0.01 ether));
        _enter(tid, alice);
        Run memory r = _honest(tid, alice, _replay(1, MAX_TICKS, _bAt3(3, 6, 9)));
        _commit(tid, alice, r);
        TournamentHub.Reveal memory v = _reveal(tid, alice, r);
        uint256 end = hub.tournament(tid).end;

        vm.warp(end);
        vm.expectRevert(TournamentHub.TooEarly.selector); // still hidden at `end` itself
        hub.reveal(tid, alice, v);
        vm.warp(end + 1);
        vm.expectRevert(TournamentHub.BadReveal.selector);
        hub.reveal(tid, bob, v); // never committed
        v.salt = "wrong";
        vm.expectRevert(TournamentHub.BadReveal.selector);
        hub.reveal(tid, alice, v);
        v = _reveal(tid, alice, r);
        v.score += 1;
        vm.expectRevert(TournamentHub.BadReveal.selector); // the score is bound too
        hub.reveal(tid, alice, v);

        v = _reveal(tid, alice, r);
        vm.prank(carol); // a relayer: the claim still belongs to alice
        uint256 id = hub.reveal(tid, alice, v);
        TournamentHub.Claim memory c = hub.getClaim(id);
        assertEq(c.player, alice);
        assertEq(c.score, r.score);
        assertEq(c.bond, 0.01 ether);
        assertEq(uint8(c.status), uint8(TournamentHub.ClaimStatus.Pending));
        assertEq(c.blockNumber, block.number);
        assertEq(c.commitment, keccak256(abi.encode(r.inputs, r.checkpoints)));
        assertEq(hub.currentClaimOf(tid, alice), id);
        assertEq(hub.totalBondsHeld(), 0.01 ether, "moved, not released");
        vm.expectRevert(TournamentHub.AlreadyRevealed.selector);
        hub.reveal(tid, alice, v);
        vm.warp(hub.revealDeadline(tid) + 1);
        vm.expectRevert(TournamentHub.NothingToWithdraw.selector); // a revealed bond cannot be reclaimed
        hub.reclaimBond(tid, alice);
    }

    function test_reveal_rejectsMalformedRuns() public {
        for (uint256 i = 0; i < 4; i++) {
            uint256 tid = _create(_params(POOL, _prizes1(5000), 0));
            _enter(tid, alice);
            Run memory r = _honest(tid, alice, _replay(1, MAX_TICKS, _bAt3(3, 6, 9)));
            if (i == 0) {
                r.nTicks = 0;
                r.inputs = "";
            } else if (i == 1) {
                r.nTicks = MAX_TICKS + 1;
                r.inputs = new bytes(61);
            } else if (i == 2) {
                r.inputs = bytes.concat(r.inputs, hex"00"); // trailing byte
            } else {
                r.checkpoints = new bytes32[](5); // wrong count
            }
            _commit(tid, alice, r);
            vm.warp(hub.tournament(tid).end + 1);
            TournamentHub.Reveal memory v = _reveal(tid, alice, r);
            vm.expectRevert(TournamentHub.BadClaim.selector);
            hub.reveal(tid, alice, v);
        }
    }

    // ------------------------------------------------------------------ replay copying

    /// The attacks from docs/CONTRACTS.md 5.4: copying a hash, or copying / extending a replay once it is public.
    function test_copying_isBlocked() public {
        uint256 tid = _create(_params(POOL, _prizes1(5000), 0));
        _enter(tid, alice);
        _enter(tid, bob);
        Run memory ra = _play(tid, alice, 1);
        _commit(tid, alice, ra);

        // Bob sees only alice's hash while the tournament is live. Committing the same hash is useless to him.
        bytes32 h = hub.commitmentOf(tid, alice).hash;
        vm.prank(bob);
        hub.commit(tid, h);
        vm.warp(hub.tournament(tid).end + 1);
        TournamentHub.Reveal memory v = _reveal(tid, alice, ra);
        hub.reveal(tid, alice, v);
        vm.expectRevert(TournamentHub.BadReveal.selector); // the hash is bound to alice
        hub.reveal(tid, bob, v);
        v = _reveal(tid, bob, ra);
        vm.expectRevert(TournamentHub.BadReveal.selector); // a copy made now was never committed
        hub.reveal(tid, bob, v);
        vm.prank(bob);
        vm.expectRevert(TournamentHub.Closed.selector); // and neither a copy nor an extension can be committed any more
        hub.commit(tid, keccak256("extended copy"));
    }

    function test_replacedCommitCannotBeRevealed() public {
        uint256 tid = _std();
        Run memory r1 = _play(tid, alice, 1);
        Run memory r2 = _play(tid, alice, 2);
        _commit(tid, alice, r1);
        _commit(tid, alice, r2);
        vm.warp(hub.tournament(tid).end + 1);
        TournamentHub.Reveal memory v = _reveal(tid, alice, r1);
        vm.expectRevert(TournamentHub.BadReveal.selector);
        hub.reveal(tid, alice, v);
        hub.reveal(tid, alice, _reveal(tid, alice, r2));
    }

    function test_ties_earlierCommitWins_evenIfRevealedLater() public {
        uint256 tid = _std();
        Run memory r = _play(tid, alice, 1); // shared seed: the same run is honest for both players
        assertGt(r.score, 0);
        _commit(tid, alice, r); // alice commits first
        _commit(tid, bob, r);
        vm.warp(hub.tournament(tid).end + 1);
        hub.reveal(tid, bob, _reveal(tid, bob, r)); // bob reveals first
        uint256 ia = hub.reveal(tid, alice, _reveal(tid, alice, r));
        assertEq(hub.leaderboard(tid)[0], ia);
    }

    function test_unrevealedNeverRanks_bondReclaimable() public {
        uint256 tid = _create(_params(POOL, _prizes1(5000), 0.01 ether));
        _enter(tid, alice);
        Run memory r = _play(tid, alice, 1);
        _commit(tid, alice, r);
        uint256 deadline = hub.revealDeadline(tid);
        vm.warp(deadline);
        vm.expectRevert(TournamentHub.TooEarly.selector);
        hub.reclaimBond(tid, alice);
        vm.warp(deadline + 1);
        TournamentHub.Reveal memory v = _reveal(tid, alice, r);
        vm.expectRevert(TournamentHub.Closed.selector);
        hub.reveal(tid, alice, v);
        hub.reclaimBond(tid, alice); // anyone may call; the credit is alice's
        assertEq(hub.credit(alice), 0.01 ether);
        assertEq(hub.totalBondsHeld(), 0);
        vm.warp(hub.challengeDeadline(tid) + 1);
        hub.finalize(tid);
        assertEq(usdt.balanceOf(sponsor), POOL, "no revealed run: full refund");
        uint256 bal = alice.balance;
        vm.prank(alice);
        hub.withdraw();
        assertEq(alice.balance - bal, 0.01 ether);
        vm.prank(alice);
        vm.expectRevert(TournamentHub.NothingToWithdraw.selector);
        hub.withdraw();
    }

    function test_revealWindow_bounds() public {
        TournamentHub.TournamentParams memory p = _params(POOL, _prizes1(5000), 0);
        usdt.mint(sponsor, POOL);
        uint32 lo = uint32(hub.MIN_REVEAL_WINDOW());
        uint32 hi = uint32(hub.MAX_REVEAL_WINDOW());
        vm.startPrank(sponsor);
        usdt.approve(address(hub), POOL);
        p.revealWindow = lo - 1;
        vm.expectRevert(TournamentHub.BadParams.selector);
        hub.createTournament(p);
        p.revealWindow = hi + 1;
        vm.expectRevert(TournamentHub.BadParams.selector);
        hub.createTournament(p);
        vm.stopPrank();
    }

    // ================================================================== challenge

    function test_challenge_fakeScoreInvalidatedBondToChallenger() public {
        uint256 tid = _create(_params(POOL, _prizes1(5000), 0.02 ether));
        _enter(tid, alice);
        Run memory fake = _play(tid, alice, 3);
        fake.score += 500; // fabricated high score, honest checkpoints
        uint256 id = _claim(tid, alice, fake);

        _revealAll(tid);
        uint256 last = fake.checkpoints.length - 1;
        bytes memory s = _stateAtChunk(tid, alice, fake, last);
        // earlier chunks hold, so challenging them reverts
        if (last > 0) {
            bytes memory s0 = _stateAtChunk(tid, alice, fake, 0);
            vm.prank(watchtower);
            vm.expectRevert(TournamentHub.ClaimHolds.selector);
            hub.challenge(id, 0, s0, fake.inputs, fake.checkpoints);
        }
        vm.prank(watchtower);
        vm.expectRevert(TournamentHub.BadCommitment.selector);
        hub.challenge(id, last, s, fake.inputs, new bytes32[](fake.checkpoints.length));

        vm.prank(watchtower);
        ReplayVerifier.Verdict v = hub.challenge(id, last, s, fake.inputs, fake.checkpoints);
        assertEq(uint8(v), uint8(ReplayVerifier.Verdict.WrongScore));
        assertEq(uint8(hub.getClaim(id).status), uint8(TournamentHub.ClaimStatus.Invalid));
        assertEq(hub.credit(watchtower), 0.02 ether, "bond to the challenger");
        assertEq(hub.currentClaimOf(tid, alice), 0);

        vm.prank(watchtower);
        vm.expectRevert(TournamentHub.NotPending.selector);
        hub.challenge(id, last, s, fake.inputs, fake.checkpoints);
    }

    function test_challenge_fabricatedCheckpoints() public {
        uint256 tid = _std();
        Run memory fake = _play(tid, bob, 4);
        fake.score = 60000;
        for (uint256 i = 0; i < fake.checkpoints.length; i++) {
            fake.checkpoints[i] = keccak256(abi.encode("garbage", i));
        }
        uint256 id = _claim(tid, bob, fake);
        _revealAll(tid);
        bytes memory s0 = _stateAtChunk(tid, bob, fake, 0);
        vm.prank(watchtower);
        ReplayVerifier.Verdict v = hub.challenge(id, 0, s0, fake.inputs, fake.checkpoints);
        assertEq(uint8(v), uint8(ReplayVerifier.Verdict.BadCheckpoint));
        assertEq(hub.credit(watchtower), 0, "bond was 0 in this tournament");
    }

    function test_challenge_honestClaimSurvivesEveryChunk() public {
        uint256 tid = _std();
        Run memory r = _honest(tid, carol, _replay(5, MAX_TICKS, _none())); // never over: runs to maxTicks
        assertEq(r.nTicks, MAX_TICKS);
        assertEq(r.checkpoints.length, 5); // 121 ticks
        uint256 id = _claim(tid, carol, r);
        _revealAll(tid);
        for (uint256 j = 0; j < r.checkpoints.length; j++) {
            bytes memory s = _stateAtChunk(tid, carol, r, j);
            vm.expectRevert(TournamentHub.ClaimHolds.selector);
            hub.challenge(id, j, s, r.inputs, r.checkpoints);
        }
    }

    function test_challenge_windowCloses() public {
        uint256 tid = _std();
        Run memory fake = _play(tid, alice, 6);
        fake.score += 1;
        uint256 id = _claim(tid, alice, fake);
        _afterWindow(tid);
        uint256 last = fake.checkpoints.length - 1;
        bytes memory s = _stateAtChunk(tid, alice, fake, last);
        vm.expectRevert(TournamentHub.WindowOver.selector);
        hub.challenge(id, last, s, fake.inputs, fake.checkpoints);
    }

    // ================================================================== finalize

    function test_finalize_paysTopKSplitsAndRefund() public {
        uint256 tid = _std();
        Run memory ra = _play(tid, alice, 11);
        Run memory rb = _play(tid, bob, 12);
        Run memory rc = _play(tid, carol, 13);
        uint256 ia = _claim(tid, alice, ra);
        uint256 ib = _claim(tid, bob, rb);
        uint256 ic = _claim(tid, carol, rc);

        vm.expectRevert(TournamentHub.TooEarly.selector);
        hub.finalize(tid);
        _afterWindow(tid);

        uint256[] memory lb = hub.leaderboard(tid);
        assertEq(lb.length, 3);
        hub.finalize(tid);

        // Expected ranking computed from the verified scores (ties -> earlier claim).
        uint256[3] memory ids = [ia, ib, ic];
        uint16[3] memory sc = [ra.score, rb.score, rc.score];
        for (uint256 i = 0; i < 3; i++) {
            for (uint256 j = i + 1; j < 3; j++) {
                if (sc[j] > sc[i] || (sc[j] == sc[i] && ids[j] < ids[i])) {
                    (sc[i], sc[j]) = (sc[j], sc[i]);
                    (ids[i], ids[j]) = (ids[j], ids[i]);
                }
            }
        }
        for (uint256 i = 0; i < 3; i++) {
            assertEq(lb[i], ids[i], "leaderboard order");
        }
        assertEq(usdt.balanceOf(hub.getClaim(ids[0]).player), 50e6);
        assertEq(usdt.balanceOf(hub.getClaim(ids[1]).player), 20e6);
        assertEq(usdt.balanceOf(hub.getClaim(ids[2]).player), 10e6);
        assertEq(usdt.balanceOf(creator), 10e6);
        assertEq(usdt.balanceOf(platformAddr), 5e6);
        assertEq(usdt.balanceOf(sponsor), 5e6, "unawarded 5% back to the sponsor");
        assertEq(usdt.balanceOf(box), 0);
        TournamentHub.Tournament memory t = hub.tournament(tid);
        assertEq(t.paidOut, POOL);
        assertTrue(t.finalized);
        assertEq(hub.committed(cab, address(usdt)), 0);
        TournamentHub.Leg[] memory legs = hub.legsOf(tid);
        assertEq(legs.length, 6);
        for (uint256 i = 0; i < legs.length; i++) {
            assertTrue(legs[i].paid);
        }

        vm.expectRevert(TournamentHub.AlreadyFinalized.selector);
        hub.finalize(tid);
    }

    function test_finalize_onlyOwnPoolEvenIfContainerHoldsMore() public {
        uint256 t1 = _create(_params(POOL, _prizes1(8000), 0));
        uint256 t2 = _create(_params(7e6, _prizes1(8000), 0));
        usdt.mint(box, 1000e6); // stray tokens sent straight to the container
        _enter(t1, alice);
        _claim(t1, alice, _play(t1, alice, 21));
        _afterWindow(t1);
        hub.finalize(t1);
        assertEq(usdt.balanceOf(box), 7e6 + 1000e6, "t2's pool and the stray tokens are untouched");
        assertEq(hub.committed(cab, address(usdt)), 7e6);
        hub.finalize(t2); // nobody played t2: full refund
        assertEq(usdt.balanceOf(sponsor), 7e6 + POOL * 5 / 100, "t2 refunded + t1 unawarded 5% (no prize dust)");
        assertEq(usdt.balanceOf(box), 1000e6, "stray tokens stay: no path moves them");
    }

    function test_finalize_ties_earlierClaimWins_andZeroScoreNeverRanks() public {
        uint256 tid = _std();
        Run memory ra = _play(tid, alice, 31);
        // Bob's run differs from Alice's only by LEFT on the final tick: that changes the final state (so it is not a
        // duplicate) but not SCORE/OVER, because outputs are Moore. Same score, later claim -> ranks second.
        bytes memory full = bytes.concat(ra.inputs);
        uint256 nib = ra.nTicks - 1;
        uint8 v = uint8(full[nib >> 1]) >> ((nib & 1) * 4) & 0x0f;
        _setNib(full, nib, v ^ 1);
        Run memory rb = _honest(tid, bob, full);
        assertEq(rb.score, ra.score);
        assertEq(rb.nTicks, ra.nTicks);
        assertTrue(rb.checkpoints[rb.checkpoints.length - 1] != ra.checkpoints[ra.checkpoints.length - 1]);

        Run memory zero = _honest(tid, carol, new bytes(MAX_TICKS / 2)); // no buttons at all -> score 0
        assertEq(zero.score, 0);

        uint256 ib = _claim(tid, bob, rb); // bob claims FIRST
        uint256 ia = _claim(tid, alice, ra);
        _claim(tid, carol, zero);
        _afterWindow(tid);
        uint256[] memory lb = hub.leaderboard(tid);
        assertEq(lb.length, 2, "score 0 does not rank");
        assertEq(lb[0], ib);
        assertEq(lb[1], ia);
        hub.finalize(tid);
        assertEq(usdt.balanceOf(bob), 50e6);
        assertEq(usdt.balanceOf(alice), 20e6);
        assertEq(usdt.balanceOf(sponsor), 15e6, "3rd prize (10%) + 5% back to sponsor");
    }

    function test_finalize_noClaims_fullRefund() public {
        uint256 tid = _std();
        _afterWindow(tid);
        hub.finalize(tid);
        assertEq(usdt.balanceOf(sponsor), POOL);
        assertEq(usdt.balanceOf(creator), 0, "no creator/platform split without a winner");
        assertEq(hub.legsOf(tid).length, 1);
    }

    function test_fullLoop_fakeChallengedHonestPaid_nativeOKB() public {
        TournamentHub.TournamentParams memory p = _params(1 ether, _prizes1(8000), 0.001 ether);
        p.token = address(0);
        uint256 tid = _create(p);
        _enter(tid, alice);
        _enter(tid, bob);
        Run memory honest = _play(tid, alice, 41);
        Run memory fake = _play(tid, bob, 42);
        fake.score = honest.score + 100;
        _claim(tid, alice, honest);
        uint256 fid = _claim(tid, bob, fake);
        _revealAll(tid);

        assertEq(hub.leaderboard(tid)[0], fid, "the fake leads until challenged");
        uint256 last = fake.checkpoints.length - 1;
        bytes memory s = _stateAtChunk(tid, bob, fake, last);
        vm.prank(watchtower);
        hub.challenge(fid, last, s, fake.inputs, fake.checkpoints);

        _afterWindow(tid);
        uint256 a0 = alice.balance;
        hub.finalize(tid);
        assertEq(alice.balance - a0, 0.8 ether, "honest winner paid in OKB from the container");
        assertEq(box.balance, 0);
        assertEq(hub.credit(watchtower), 0.001 ether);
        assertEq(hub.credit(alice), 0.001 ether, "surviving claim's bond refunded");
        assertEq(address(hub).balance, hub.totalCredit());
    }

    // ================================================================== settlement failures

    function test_settlementDeferredWhenFloatEmpty_thenSettle() public {
        uint256 tid = _std();
        _claim(tid, alice, _play(tid, alice, 51));
        vm.prank(admin);
        engine.withdrawFloat(payable(admin), address(engine).balance);
        _afterWindow(tid);
        hub.finalize(tid);
        assertTrue(hub.tournament(tid).finalized);
        assertEq(hub.tournament(tid).paidOut, 0, "batch failed: nothing paid, nothing lost");
        assertEq(usdt.balanceOf(box), POOL);
        assertFalse(hub.legsOf(tid)[0].paid);

        vm.deal(address(engine), 0.01 ether);
        hub.settle(tid);
        assertEq(hub.tournament(tid).paidOut, POOL);
        assertEq(usdt.balanceOf(alice), 50e6);
        vm.expectRevert(TournamentHub.LegPaidAlready.selector);
        hub.settleLeg(tid, 0);
    }

    function test_failingRecipientIsIsolated() public {
        uint256 tid = _std();
        _claim(tid, alice, _play(tid, alice, 61));
        _claim(tid, bob, _play(tid, bob, 62));
        usdt.setBlocked(creator, true); // the creator leg will always fail
        _afterWindow(tid);
        hub.finalize(tid);
        assertEq(hub.tournament(tid).paidOut, 0);
        TournamentHub.Leg[] memory legs = hub.legsOf(tid);
        for (uint256 i = 0; i < legs.length; i++) {
            if (legs[i].kind == TournamentHub.LegKind.Creator) {
                vm.expectRevert();
                hub.settleLeg(tid, i);
            } else {
                hub.settleLeg(tid, i);
            }
        }
        uint256 creatorShare = POOL * 1000 / 10_000;
        assertEq(hub.tournament(tid).paidOut, POOL - creatorShare);
        assertEq(usdt.balanceOf(box), creatorShare, "only the failing leg's amount remains");
        assertEq(hub.committed(cab, address(usdt)), creatorShare);
    }

    function test_nativeRejectingWinnerDoesNotBlockOthers() public {
        RejectingReceiver rr = new RejectingReceiver();
        TournamentHub.TournamentParams memory p = _params(1 ether, _prizes3(5000, 2000, 1000), 0);
        p.token = address(0);
        uint256 tid = _create(p);
        _enter(tid, address(rr));
        _enter(tid, alice);
        _claim(tid, address(rr), _play(tid, address(rr), 71));
        _claim(tid, alice, _play(tid, alice, 72));
        _afterWindow(tid);
        hub.finalize(tid);
        assertEq(hub.tournament(tid).paidOut, 0, "batch reverted as a whole");
        TournamentHub.Leg[] memory legs = hub.legsOf(tid);
        for (uint256 i = 0; i < legs.length; i++) {
            if (legs[i].to == address(rr)) continue;
            hub.settleLeg(tid, i);
        }
        assertGt(alice.balance, 0);
    }

    // ================================================================== per-player seeds

    function test_perPlayerSeed_copiedReplayFailsVerification() public {
        TournamentHub.TournamentParams memory p = _params(POOL, _prizes1(8000), 0);
        p.perPlayerSeed = true;
        uint256 tid = _create(p);
        _enter(tid, alice);
        _enter(tid, bob);
        assertTrue(hub.seedOf(tid, alice) != hub.seedOf(tid, bob));
        Run memory ra = _play(tid, alice, 81);
        _claim(tid, alice, ra);
        uint256 copy = _claim(tid, bob, ra); // bob's round uses bob's seed
        _revealAll(tid);
        assertEq(hub.roundOf(copy).seed, hub.seedOf(tid, bob));
        // Under bob's seed the LFSR state differs from tick 1 on, so alice's checkpoint 0 cannot match.
        vm.prank(watchtower);
        ReplayVerifier.Verdict v = hub.challenge(copy, 0, new bytes(5), ra.inputs, ra.checkpoints);
        assertEq(uint8(v), uint8(ReplayVerifier.Verdict.BadCheckpoint), "copied replay is refuted");
    }

    // ================================================================== admin

    function test_admin_delayedConfigAndSnapshots() public {
        address np = makeAddr("newPlatform");
        vm.prank(alice);
        vm.expectRevert(TournamentHub.NotAdmin.selector);
        hub.queuePlatform(np);
        vm.prank(admin);
        hub.queuePlatform(np);
        vm.expectRevert(TournamentHub.NotQueued.selector);
        hub.applyPlatform();
        uint256 tid = _std(); // created before the change: keeps the old platform
        _claim(tid, alice, _play(tid, alice, 91));
        _revealAll(tid);
        vm.warp(block.timestamp + 1 days);
        hub.applyPlatform();
        assertEq(hub.platform(), np);
        assertEq(hub.tournament(tid).platform, platformAddr, "existing tournament keeps its snapshot");

        address tok = makeAddr("tok");
        vm.prank(admin);
        hub.queueToken(tok, true);
        vm.expectRevert(TournamentHub.NotQueued.selector);
        hub.applyToken(tok);
        vm.warp(block.timestamp + 1 days);
        hub.applyToken(tok);
        assertTrue(hub.tokenAllowed(tok));

        // Pausing blocks new tournaments only.
        vm.prank(admin);
        hub.setPaused(true);
        _afterWindow(tid);
        hub.finalize(tid);
        assertGt(usdt.balanceOf(alice), 0, "paused hub still settles existing tournaments");

        vm.prank(admin);
        hub.transferAdmin(bob);
        vm.prank(bob);
        hub.acceptAdmin();
        assertEq(hub.admin(), bob);
    }
}
