// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {stdJson} from "forge-std/StdJson.sol";
import {ITapeOutProcessor} from "../../src/interfaces/ITapeOutProcessor.sol";
import {ReplayVerifier} from "../../src/ReplayVerifier.sol";
import {CabinetEngine} from "../../src/CabinetEngine.sol";
import {TournamentHub} from "../../src/TournamentHub.sol";

/// @notice Test helpers shared by unit, invariant and fork tests. Honest claims are never hand-written: they are
///         computed by re-executing the replay with the cabinet's processor through ReplayVerifier, exactly as the
///         browser simulator / watchtower would.
abstract contract CoinOpHelpers is Test {
    using stdJson for string;

    string internal constant FIXTURE = "test/fixtures/mock-cab1-tap.json"; // sim/scripts/mock-cab1-tap.ts (MOCK/TEST)

    ReplayVerifier internal verifier;
    CabinetEngine internal engine;
    TournamentHub internal hub;

    struct Run {
        uint16 score;
        uint32 nTicks;
        bytes inputs;
        bytes32[] checkpoints;
    }

    function _fixture() internal view returns (string memory) {
        return vm.readFile(FIXTURE);
    }

    function _tapNetlist() internal view returns (bytes memory) {
        return _fixture().readBytes(".netlist");
    }

    function _meta(address creator, uint32 maxTicks) internal pure returns (CabinetEngine.CabinetMeta memory) {
        return CabinetEngine.CabinetMeta({
            tickHz: 6, maxTicks: maxTicks, version: 1, creator: creator, siteName: "MOCK-TAP (test only)"
        });
    }

    /// @notice Deterministic pseudo-random play: A pulses on even ticks, random LEFT/RIGHT, B edges at `bAt`.
    function _replay(uint256 rngSeed, uint256 nTicks, uint256[] memory bAt) internal pure returns (bytes memory r) {
        r = new bytes((nTicks + 1) / 2);
        uint256 x = rngSeed;
        for (uint256 i = 0; i < nTicks; i++) {
            x = uint256(keccak256(abi.encode(x, i)));
            uint8 v;
            if (x % 10 < 3) v |= 1;
            if ((x >> 8) % 10 < 3) v |= 2;
            if (i % 2 == 0 && (x >> 16) % 10 < 8) v |= 4;
            for (uint256 j = 0; j < bAt.length; j++) {
                if (bAt[j] == i) v |= 8;
            }
            _setNib(r, i, v);
        }
    }

    function _setNib(bytes memory r, uint256 i, uint8 v) internal pure {
        uint8 b = uint8(r[i >> 1]);
        if (i & 1 == 0) b = (b & 0xf0) | (v & 0x0f);
        else b = (b & 0x0f) | uint8((v & 0x0f) << 4);
        r[i >> 1] = bytes1(b);
    }

    function _bAt3(uint256 a, uint256 b, uint256 c) internal pure returns (uint256[] memory x) {
        x = new uint256[](3);
        (x[0], x[1], x[2]) = (a, b, c);
    }

    function _none() internal pure returns (uint256[] memory) {
        return new uint256[](0);
    }

    function _canonical(bytes memory full, uint256 nTicks) internal pure returns (bytes memory out) {
        out = new bytes((nTicks + 1) / 2);
        for (uint256 i = 0; i < out.length && i < full.length; i++) {
            out[i] = full[i];
        }
        if (nTicks % 2 == 1 && out.length > 0) out[out.length - 1] = bytes1(uint8(out[out.length - 1]) & 0x0f);
    }

    function _round(uint256 tid, address player, uint32 nTicks, uint16 score)
        internal
        view
        returns (ReplayVerifier.Round memory r)
    {
        TournamentHub.Tournament memory t = hub.tournament(tid);
        (ITapeOutProcessor p, uint256 id, uint32 nState,,,) = engine.roundInfo(t.cabinetId);
        r = ReplayVerifier.Round({
            processor: p,
            circuitId: id,
            nState: nState,
            seed: hub.seedOf(tid, player),
            maxTicks: t.maxTicks,
            nTicks: nTicks,
            score: score
        });
    }

    /// @notice Play `full` (nibbles for up to maxTicks gameplay ticks) for `player` in tournament `tid`: find where the
    ///         round really ends (first OVER, else maxTicks), then let the verifier produce score and checkpoints.
    function _honest(uint256 tid, address player, bytes memory full) internal view returns (Run memory run) {
        ReplayVerifier.Round memory r = _round(tid, player, 0, 0);
        uint256 total = uint256(r.maxTicks) + 1;
        bytes memory state = new bytes((uint256(r.nState) + 7) / 8);
        run.nTicks = r.maxTicks;
        for (uint256 from = 0; from < total; from += 30) {
            uint256 n = total - from < 30 ? total - from : 30;
            ReplayVerifier.Chunk memory k = verifier.runChunk(r.processor, r.circuitId, state, full, r.seed, from, n);
            if (k.overSeen) {
                run.nTicks = uint32(k.overTick);
                break;
            }
            state = k.state;
        }
        run.inputs = _canonical(full, run.nTicks);
        r.nTicks = run.nTicks;
        ReplayVerifier.Verdict v;
        (v, run.score, run.checkpoints) = verifier.verifyFull(r, run.inputs);
        // r.score was 0, so the only acceptable verdicts are Holds (true score 0) or WrongScore.
        assertTrue(v == ReplayVerifier.Verdict.Holds || v == ReplayVerifier.Verdict.WrongScore, "round shape holds");
    }

    /// @notice Canonical state at the start of chunk j of a run (what a challenger re-derives off-chain).
    function _stateAtChunk(uint256 tid, address player, Run memory run, uint256 j)
        internal
        view
        returns (bytes memory)
    {
        ReplayVerifier.Round memory r = _round(tid, player, run.nTicks, run.score);
        bytes memory state = new bytes((uint256(r.nState) + 7) / 8);
        if (j == 0) return state;
        ReplayVerifier.Chunk memory k =
            verifier.runChunk(r.processor, r.circuitId, state, run.inputs, r.seed, 0, 30 * j);
        return k.state;
    }

    function _claim(uint256 tid, address player, Run memory run) internal returns (uint256 id) {
        uint96 bond = hub.tournament(tid).bond;
        vm.deal(player, player.balance + bond);
        vm.prank(player);
        id = hub.claim{value: bond}(tid, run.score, run.nTicks, run.inputs, run.checkpoints);
    }

    function _prizes1(uint16 a) internal pure returns (uint16[] memory p) {
        p = new uint16[](1);
        p[0] = a;
    }

    function _prizes3(uint16 a, uint16 b, uint16 c) internal pure returns (uint16[] memory p) {
        p = new uint16[](3);
        (p[0], p[1], p[2]) = (a, b, c);
    }
}
