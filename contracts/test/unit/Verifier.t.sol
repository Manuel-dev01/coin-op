// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {stdJson} from "forge-std/StdJson.sol";
import {UnitBase} from "../helpers/UnitBase.sol";
import {ITapeOutProcessor} from "../../src/interfaces/ITapeOutProcessor.sol";
import {Cab1} from "../../src/Cab1.sol";
import {ReplayVerifier} from "../../src/ReplayVerifier.sol";

/// @notice Exposes Cab1's internal functions for testing.
contract Cab1Harness {
    function inputsAt(bytes calldata replay, uint256 t, uint16 seed) external pure returns (bytes memory) {
        return Cab1.inputsAt(replay, t, seed);
    }

    function isCanonicalReplay(bytes calldata replay, uint256 nTicks) external pure returns (bool) {
        return Cab1.isCanonicalReplay(replay, nTicks);
    }

    function canonicalState(bytes calldata s, uint256 n) external pure returns (bytes memory) {
        return Cab1.canonicalState(s, n);
    }

    function decode(bytes calldata out) external pure returns (uint16, uint8, bool) {
        return (Cab1.score(out), Cab1.lives(out), Cab1.over(out));
    }

    function seedFor(bytes32 ts, uint256 cab, address p) external pure returns (uint16) {
        return Cab1.seedFor(ts, cab, p);
    }

    function chunkCount(uint256 n) external pure returns (uint256) {
        return Cab1.chunkCount(n);
    }
}

/// forge test --match-contract VerifierTest
contract VerifierTest is UnitBase {
    using stdJson for string;

    Cab1Harness h;

    function setUp() public override {
        super.setUp();
        h = new Cab1Harness();
    }

    // ------------------------------------------------------------------ Cab1

    function test_cab1_inputEncoding() public view {
        // RESET tick: bit 4 + seed at bits 5..20. seed 0xACE1 -> bits = 0x10 | 0xACE1 << 5 = 0x159C30
        assertEq(h.inputsAt("", 0, 0xACE1), hex"309c15");
        // gameplay tick 1 = low nibble of byte 0, tick 2 = high nibble
        assertEq(h.inputsAt(hex"a5", 1, 7), hex"050000"); // LEFT + A
        assertEq(h.inputsAt(hex"a5", 2, 7), hex"0a0000"); // RIGHT + B
        assertEq(h.inputsAt(hex"a5", 3, 7), hex"000000"); // past the end reads 0
    }

    function test_cab1_canonicalReplay() public view {
        assertTrue(h.isCanonicalReplay(hex"a5", 2));
        assertTrue(h.isCanonicalReplay(hex"05", 1));
        assertFalse(h.isCanonicalReplay(hex"a5", 1), "padding nibble must be zero");
        assertFalse(h.isCanonicalReplay(hex"a500", 2), "extra byte");
        assertFalse(h.isCanonicalReplay(hex"", 1), "short");
        assertTrue(h.isCanonicalReplay(hex"", 0));
    }

    function test_cab1_canonicalState() public view {
        assertEq(h.canonicalState(hex"ffff", 12), hex"ff0f", "padding bits masked");
        assertEq(h.canonicalState(hex"ff", 12), hex"ff00", "missing bytes are zero");
        assertEq(h.canonicalState(hex"ffffff", 12), hex"ff0f", "extra bytes dropped");
        assertEq(h.canonicalState(hex"", 0), hex"");
    }

    function test_cab1_decodeOutputs() public view {
        // SCORE = 0x1234 at bits 64..79 (bytes 8, 9), LIVES = 2 at 80..81, OVER at 82 -> byte 10 = 0b110 = 0x06
        (uint16 s, uint8 l, bool o) = h.decode(hex"000000000000000034120600");
        assertEq(s, 0x1234);
        assertEq(l, 2);
        assertTrue(o);
        (s, l, o) = h.decode(hex"00");
        assertEq(s, 0);
        assertFalse(o);
    }

    function test_cab1_seedAndChunks() public view {
        bytes32 ts = keccak256("t");
        assertEq(h.seedFor(ts, 1, address(0)), uint16(uint256(keccak256(abi.encode(ts, uint256(1))))));
        assertTrue(h.seedFor(ts, 1, alice) != h.seedFor(ts, 1, bob));
        assertEq(h.chunkCount(29), 1); // 30 ticks incl. RESET
        assertEq(h.chunkCount(30), 2);
        assertEq(h.chunkCount(270), 10);
    }

    // ------------------------------------------------------------------ parity: sim (TS) == MockProcessor + verifier

    function _scenarioRound(string memory j, string memory k) internal view returns (ReplayVerifier.Round memory r) {
        r.processor = ITapeOutProcessor(address(proc));
        r.circuitId = circuitId;
        r.nState = uint32(j.readUint(".nState"));
        r.seed = uint16(j.readUint(string.concat(k, ".seed")));
        r.maxTicks = uint32(j.readUint(string.concat(k, ".maxTicks")));
        r.nTicks = uint32(j.readUint(string.concat(k, ".nTicks")));
        r.score = uint16(j.readUint(string.concat(k, ".score")));
    }

    function _parity(string memory name) internal view {
        string memory j = _fixture();
        string memory k = string.concat(".scenarios.", name);
        ReplayVerifier.Round memory r = _scenarioRound(j, k);
        bytes memory inputs = j.readBytes(string.concat(k, ".inputs"));
        (ReplayVerifier.Verdict v, uint16 score, bytes32[] memory cps) = verifier.verifyFull(r, inputs);
        assertEq(uint8(v), 0, "sim's claim holds");
        assertEq(score, r.score, "score == sim");
        bytes32[] memory simCps = j.readBytes32Array(string.concat(k, ".checkpoints"));
        assertEq(cps.length, simCps.length);
        for (uint256 i = 0; i < cps.length; i++) {
            assertEq(cps[i], simCps[i], "checkpoint == sim");
        }
        for (uint256 t = 0; t <= r.nTicks; t++) {
            _row(j, string.concat(k, ".ticks[", vm.toString(t), "]"), inputs, t, r.seed);
        }
    }

    /// One per-tick row: Cab1 input encoding and MockProcessor.step both match the TS simulator.
    function _row(string memory j, string memory row, bytes memory inputs, uint256 t, uint16 seed) internal view {
        bytes memory inp = h.inputsAt(inputs, t, seed);
        assertEq(inp, j.readBytes(string.concat(row, ".inputs")), "inputs");
        (, bytes memory out) = proc.step(circuitId, j.readBytes(string.concat(row, ".state")), inp);
        assertEq(out, j.readBytes(string.concat(row, ".outputs")), "outputs");
    }

    function test_parity_short() public view {
        _parity("short");
    }

    function test_parity_over() public view {
        _parity("over");
    }

    function test_parity_maxTicks() public view {
        _parity("maxTicks");
    }

    function test_fixtureShape() public view {
        string memory j = _fixture();
        (uint32 nIn, uint32 nOut, uint32 nState, uint32 gates) = proc.circuitInfo(circuitId);
        assertEq(nIn, 21);
        assertEq(nOut, 86);
        assertEq(nState, j.readUint(".nState"));
        assertEq(gates, j.readUint(".gates"));
    }

    // ------------------------------------------------------------------ verifyFull / judgeChunk verdicts

    function _shortCase()
        internal
        view
        returns (ReplayVerifier.Round memory r, bytes memory inputs, bytes32[] memory cps)
    {
        string memory j = _fixture();
        r = _scenarioRound(j, ".scenarios.over");
        inputs = j.readBytes(".scenarios.over.inputs");
        cps = j.readBytes32Array(".scenarios.over.checkpoints");
    }

    function test_verifyFull_verdicts() public view {
        (ReplayVerifier.Round memory r, bytes memory inputs,) = _shortCase();
        ReplayVerifier.Round memory bad = r;
        bad.score = r.score + 1;
        (ReplayVerifier.Verdict v,,) = verifier.verifyFull(bad, inputs);
        assertEq(uint8(v), uint8(ReplayVerifier.Verdict.WrongScore));

        // Claim a shorter round: not over yet at that tick.
        bad = r;
        bad.nTicks = r.nTicks - 1;
        (v,,) = verifier.verifyFull(bad, _canonical(inputs, bad.nTicks));
        assertEq(uint8(v), uint8(ReplayVerifier.Verdict.NotOver));

        // Claim a longer round: OVER already happened before the claimed end.
        bad = r;
        bad.nTicks = r.nTicks + 4;
        bytes memory longer = new bytes((bad.nTicks + 1) / 2);
        for (uint256 i = 0; i < inputs.length; i++) {
            longer[i] = inputs[i];
        }
        (v,,) = verifier.verifyFull(bad, longer);
        assertEq(uint8(v), uint8(ReplayVerifier.Verdict.EarlyOver));
    }

    function test_verifyFull_rejectsBadShape() public {
        (ReplayVerifier.Round memory r, bytes memory inputs,) = _shortCase();
        bytes memory padded = bytes.concat(inputs, hex"00");
        vm.expectRevert(Cab1.NonCanonicalReplay.selector);
        verifier.verifyFull(r, padded);
        r.nTicks = r.maxTicks + 1;
        vm.expectRevert(ReplayVerifier.BadRoundShape.selector);
        verifier.verifyFull(r, inputs);
    }

    function _case(ReplayVerifier.Round memory r, bytes memory inputs, bytes32[] memory cps, uint256 j, bytes memory s)
        internal
        pure
        returns (ReplayVerifier.ChunkCase memory)
    {
        return ReplayVerifier.ChunkCase(r, inputs, cps, j, s);
    }

    function _startState(ReplayVerifier.Round memory r, bytes memory inputs, uint256 j)
        internal
        view
        returns (bytes memory)
    {
        bytes memory z = new bytes((uint256(r.nState) + 7) / 8);
        if (j == 0) return z;
        return verifier.runChunk(r.processor, r.circuitId, z, inputs, r.seed, 0, 30 * j).state;
    }

    function test_judgeChunk_honestHoldsEveryChunk() public view {
        (ReplayVerifier.Round memory r, bytes memory inputs, bytes32[] memory cps) = _shortCase();
        for (uint256 j = 0; j < cps.length; j++) {
            ReplayVerifier.Verdict v = verifier.judgeChunk(_case(r, inputs, cps, j, _startState(r, inputs, j)));
            assertEq(uint8(v), 0);
        }
    }

    function test_judgeChunk_detectsFakeCheckpointAndScore() public view {
        (ReplayVerifier.Round memory r, bytes memory inputs, bytes32[] memory cps) = _shortCase();
        // A wrong checkpoint 2 is caught by chunk 1 (its end) ...
        bytes32[] memory bad = new bytes32[](cps.length);
        for (uint256 i = 0; i < cps.length; i++) {
            bad[i] = cps[i];
        }
        bad[1] = keccak256("fabricated");
        assertEq(
            uint8(verifier.judgeChunk(_case(r, inputs, bad, 1, _startState(r, inputs, 1)))),
            uint8(ReplayVerifier.Verdict.BadCheckpoint)
        );
        // ... and an inflated score with honest checkpoints is caught by the final chunk.
        ReplayVerifier.Round memory inflated = r;
        inflated.score = 9999;
        uint256 last = cps.length - 1;
        assertEq(uint8(verifier.judgeChunk(_case(inflated, inputs, cps, 0, _startState(r, inputs, 0)))), 0);
        assertEq(
            uint8(verifier.judgeChunk(_case(inflated, inputs, cps, last, _startState(r, inputs, last)))),
            uint8(ReplayVerifier.Verdict.WrongScore)
        );
    }

    function test_judgeChunk_rejectsBadChallengerInput() public {
        (ReplayVerifier.Round memory r, bytes memory inputs, bytes32[] memory cps) = _shortCase();
        vm.expectRevert(ReplayVerifier.BadStartState.selector);
        verifier.judgeChunk(_case(r, inputs, cps, 1, _startState(r, inputs, 0)));
        vm.expectRevert(ReplayVerifier.ChunkOutOfRange.selector);
        verifier.judgeChunk(_case(r, inputs, cps, cps.length, ""));
        bytes32[] memory short = new bytes32[](1);
        vm.expectRevert(ReplayVerifier.BadRoundShape.selector);
        verifier.judgeChunk(_case(r, inputs, short, 0, ""));
    }

    /// Non-canonical start states (padding bits, trailing bytes) hash like their canonical form, so a challenger
    /// cannot fake a mismatch with an alternative encoding.
    function test_judgeChunk_stateIsHashedCanonically() public view {
        (ReplayVerifier.Round memory r, bytes memory inputs, bytes32[] memory cps) = _shortCase();
        bytes memory s1 = _startState(r, inputs, 1);
        bytes memory noisy = bytes.concat(s1, hex"ff");
        noisy[s1.length - 1] = bytes1(uint8(noisy[s1.length - 1]) | 0xe0); // nState = 37: top 3 bits are padding
        assertEq(uint8(verifier.judgeChunk(_case(r, inputs, cps, 1, noisy))), 0);
    }
}
