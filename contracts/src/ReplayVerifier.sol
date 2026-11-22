// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ITapeOutProcessor} from "./interfaces/ITapeOutProcessor.sol";
import {Cab1} from "./Cab1.sol";

/// @title ReplayVerifier: re-executes CAB-1 rounds with the processor's own `step()` (docs/CONTRACTS.md §3).
/// @notice Stateless and view-only. The watchtower calls it through `eth_call` (free, chunked under the RPC's 50M gas
///         cap); TournamentHub calls `judgeChunk` inside a challenge transaction.
///
///         Checkpoints: a claim of `nTicks` gameplay ticks covers `nTicks + 1` ticks (tick 0 is RESET) split into
///         `Cab1.chunkCount(nTicks)` chunks of `Cab1.CHUNK_TICKS` ticks. `checkpoints[j]` is the hash of the canonical
///         state after chunk j, i.e. at the start of tick min(30(j+1), nTicks+1). The start state of chunk 0 is the
///         all-zero state, so it is implicit.
contract ReplayVerifier {
    /// @notice Everything about a claimed round that verification needs.
    struct Round {
        ITapeOutProcessor processor;
        uint256 circuitId;
        uint32 nState; // from processor.circuitInfo at listing time
        uint16 seed; // Cab1.seedFor(...)
        uint32 maxTicks;
        uint32 nTicks; // claimed round length: the first OVER tick, or maxTicks
        uint16 score; // claimed score
    }

    /// @notice Holds = the claim survives this check. Anything else is a fraud proof.
    enum Verdict {
        Holds,
        BadCheckpoint, // re-executed state differs from the claimed checkpoint
        EarlyOver, // OVER = 1 at a gameplay tick before the claimed nTicks
        NotOver, // nTicks < maxTicks but OVER = 0 at tick nTicks
        WrongScore // SCORE at tick nTicks differs from the claimed score
    }

    /// @notice One fraud-proof attempt: the claim's round, its replay and checkpoints (already matched against the
    ///         claim's commitment by the caller), the chunk to re-run and the challenger's state at that chunk's start.
    struct ChunkCase {
        Round round;
        bytes inputsPacked;
        bytes32[] checkpoints;
        uint256 chunkIndex;
        bytes stateAtChunkStart;
    }

    struct Chunk {
        bytes state;
        bytes outputs;
        bool overSeen;
        uint256 overTick;
        uint16 scoreAtOver;
    }

    struct Exec {
        ITapeOutProcessor processor;
        uint256 circuitId;
        uint16 seed;
    }

    error BadRoundShape();
    error ChunkOutOfRange();
    error BadStartState();

    /// @notice Run ticks [fromTick, fromTick + n) from `state`. Returns a `Chunk`: the state after the last tick, the
    ///         last tick's outputs, whether any scored tick (t >= 1) had OVER = 1, the first such tick (0 if none) and
    ///         SCORE at that tick (0 if none).
    function runChunk(
        ITapeOutProcessor processor,
        uint256 circuitId,
        bytes calldata state,
        bytes calldata inputsPacked,
        uint16 seed,
        uint256 fromTick,
        uint256 n
    ) external view returns (Chunk memory) {
        return _run(Exec(processor, circuitId, seed), state, inputsPacked, fromTick, n);
    }

    /// @notice Re-execute a whole round (short rounds, demos, tests). Gas ~ (nTicks + 1) x step gas, so on-chain use
    ///         is bounded by the block gas limit; off-chain, use runChunk in pieces under the RPC cap.
    /// @return verdict Holds iff the claim (nTicks, score) is exactly what the circuit produces
    /// @return computedScore SCORE at tick nTicks
    /// @return checkpoints the honest checkpoint list for this replay
    function verifyFull(Round calldata r, bytes calldata inputsPacked)
        external
        view
        returns (Verdict verdict, uint16 computedScore, bytes32[] memory checkpoints)
    {
        _checkShape(r, inputsPacked);
        uint256 nChunks = Cab1.chunkCount(r.nTicks);
        checkpoints = new bytes32[](nChunks);
        Chunk memory k;
        k.state = new bytes((uint256(r.nState) + 7) / 8);
        bool early;
        for (uint256 j = 0; j < nChunks; j++) {
            k = _runRoundChunk(r, k.state, inputsPacked, j);
            checkpoints[j] = Cab1.hashState(k.state, r.nState);
            if (k.overSeen && k.overTick < r.nTicks) early = true;
        }
        computedScore = Cab1.score(k.outputs);
        verdict = _finalVerdict(r, k.outputs, early);
    }

    /// @notice The on-chain fraud check for chunk `chunkIndex` of a claim. Reverts if the challenger's inputs are
    ///         malformed (wrong start state, index out of range); returns Holds if the claim survives.
    ///         The caller (TournamentHub) has already checked that `inputsPacked` and `checkpoints` match the claim's
    ///         commitment.
    function judgeChunk(ChunkCase calldata cc) external view returns (Verdict) {
        Round calldata r = cc.round;
        _checkShape(r, cc.inputsPacked);
        uint256 nChunks = Cab1.chunkCount(r.nTicks);
        if (cc.checkpoints.length != nChunks) revert BadRoundShape();
        uint256 j = cc.chunkIndex;
        if (j >= nChunks) revert ChunkOutOfRange();

        bytes32 startHash = j == 0 ? Cab1.zeroStateHash(r.nState) : cc.checkpoints[j - 1];
        if (Cab1.hashState(cc.stateAtChunkStart, r.nState) != startHash) revert BadStartState();

        Chunk memory k = _runRoundChunk(r, cc.stateAtChunkStart, cc.inputsPacked, j);
        if (Cab1.hashState(k.state, r.nState) != cc.checkpoints[j]) return Verdict.BadCheckpoint;
        if (k.overSeen && k.overTick < r.nTicks) return Verdict.EarlyOver;
        if (j == nChunks - 1) return _finalVerdict(r, k.outputs, false);
        return Verdict.Holds;
    }

    // ------------------------------------------------------------------ internals

    /// @dev Chunk j of round r: ticks [30j, min(30j + 30, nTicks + 1)).
    function _runRoundChunk(Round calldata r, bytes memory state, bytes calldata inputsPacked, uint256 j)
        internal
        view
        returns (Chunk memory k)
    {
        uint256 from = j * Cab1.CHUNK_TICKS;
        uint256 n = _min(Cab1.CHUNK_TICKS, uint256(r.nTicks) + Cab1.RESET_TICKS - from);
        k = _run(Exec(r.processor, r.circuitId, r.seed), state, inputsPacked, from, n);
    }

    function _run(Exec memory e, bytes memory state, bytes calldata inputsPacked, uint256 fromTick, uint256 n)
        internal
        view
        returns (Chunk memory k)
    {
        k.state = state;
        for (uint256 t = fromTick; t < fromTick + n; t++) {
            (k.state, k.outputs) = e.processor.step(e.circuitId, k.state, Cab1.inputsAt(inputsPacked, t, e.seed));
            if (!k.overSeen && t >= Cab1.FIRST_SCORED_TICK && Cab1.over(k.outputs)) {
                k.overSeen = true;
                k.overTick = t;
                k.scoreAtOver = Cab1.score(k.outputs);
            }
        }
    }

    function _finalVerdict(Round calldata r, bytes memory out, bool early) internal pure returns (Verdict) {
        if (early) return Verdict.EarlyOver;
        if (r.nTicks < r.maxTicks && !Cab1.over(out)) return Verdict.NotOver;
        if (Cab1.score(out) != r.score) return Verdict.WrongScore;
        return Verdict.Holds;
    }

    function _checkShape(Round calldata r, bytes calldata inputsPacked) internal pure {
        if (r.nTicks == 0 || r.nTicks > r.maxTicks) revert BadRoundShape();
        if (!Cab1.isCanonicalReplay(inputsPacked, r.nTicks)) revert Cab1.NonCanonicalReplay();
    }

    function _min(uint256 a, uint256 b) private pure returns (uint256) {
        return a < b ? a : b;
    }
}
