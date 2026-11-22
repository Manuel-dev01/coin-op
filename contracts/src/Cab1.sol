// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title Cab1: the CAB-1 v0 cabinet I/O standard (docs/SPEC.md §4, docs/CONTRACTS.md §2).
/// @notice Every bit position the contracts depend on lives here, so a timing or pin change by the circuits agent is a
///         one-file edit. All TapeOut IO is bit-packed LSB-first: bit i is `byte[i >> 3] >> (i & 7) & 1`
///         (docs/NETLIST.md §4).
///
///         Round layout:
///         - tick 0 is the RESET tick: RESET = 1 and SEED = the round seed; all buttons 0.
///         - ticks 1..nTicks are gameplay ticks. Gameplay tick t reads nibble (t - 1) of the replay stream.
///         - the round ends at the first gameplay tick whose outputs show OVER = 1, or at maxTicks.
///           The score is SCORE in that tick's outputs. The outputs of tick 0 are never scored.
///
///         Replay stream: 4 bits per gameplay tick (LEFT, RIGHT, A, B in the nibble's bits 0..3); tick 1 is the low
///         nibble of byte 0. Canonical form: exactly ceil(nTicks * 4 / 8) bytes with zero padding bits.
library Cab1 {
    // ---- inputs (nIn = 21) ----
    uint256 internal constant N_IN = 21;
    uint256 internal constant IN_LEFT = 0;
    uint256 internal constant IN_RIGHT = 1;
    uint256 internal constant IN_A = 2;
    uint256 internal constant IN_B = 3;
    uint256 internal constant IN_RESET = 4;
    uint256 internal constant IN_SEED = 5; // u16, bits 5..20, read only when RESET = 1
    uint256 internal constant IN_BYTES = (N_IN + 7) / 8; // 3

    // ---- outputs (nOut = 86) ----
    uint256 internal constant N_OUT = 86;
    uint256 internal constant OUT_FRAME = 0; // 64 bits, 8x8 row-major
    uint256 internal constant OUT_SCORE = 64; // u16
    uint256 internal constant OUT_LIVES = 80; // 2 bits
    uint256 internal constant OUT_OVER = 82;
    uint256 internal constant OUT_SFX = 83; // 3 bits
    uint256 internal constant OUT_BYTES = (N_OUT + 7) / 8; // 11

    // ---- round ----
    uint256 internal constant BITS_PER_TICK = 4; // replay bits per gameplay tick: LEFT, RIGHT, A, B
    uint256 internal constant RESET_TICKS = 1; // tick 0 is the RESET tick
    uint256 internal constant FIRST_SCORED_TICK = 1; // OVER/SCORE of the RESET tick are ignored
    uint256 internal constant CHUNK_TICKS = 30; // checkpoint interval K

    error NonCanonicalReplay();

    // ------------------------------------------------------------------ seed

    /// @notice seed = uint16(keccak256(abi.encode(tournamentSeed, cabinetId))) (SPEC §4). If `player` is non-zero the
    ///         seed is also bound to the player (TournamentHub option `perPlayerSeed`, see docs/CONTRACTS.md §5).
    function seedFor(bytes32 tournamentSeed, uint256 cabinetId, address player) internal pure returns (uint16) {
        if (player == address(0)) return uint16(uint256(keccak256(abi.encode(tournamentSeed, cabinetId))));
        return uint16(uint256(keccak256(abi.encode(tournamentSeed, cabinetId, player))));
    }

    // ------------------------------------------------------------------ inputs

    /// @notice Canonical 3-byte input vector for tick `t` of a round.
    function inputsAt(bytes calldata replay, uint256 t, uint16 seed) internal pure returns (bytes memory) {
        if (t < RESET_TICKS) return resetInputs(seed);
        uint256 base = (t - RESET_TICKS) * BITS_PER_TICK;
        uint256 bits;
        for (uint256 j = 0; j < BITS_PER_TICK; j++) {
            // replay nibble bit j drives input bit j: LEFT = 0, RIGHT = 1, A = 2, B = 3
            bits |= _bitCd(replay, base + j) << (IN_LEFT + j);
        }
        return _pack(bits);
    }

    /// @notice Input vector of the RESET tick: RESET = 1, SEED = seed, buttons 0.
    function resetInputs(uint16 seed) internal pure returns (bytes memory) {
        return _pack((uint256(1) << IN_RESET) | (uint256(seed) << IN_SEED));
    }

    function _pack(uint256 bits) private pure returns (bytes memory v) {
        v = new bytes(IN_BYTES);
        for (uint256 i = 0; i < IN_BYTES; i++) {
            // casting to 'uint8' is safe because we intend to keep exactly the low byte of each 8-bit group
            // forge-lint: disable-next-line(unsafe-typecast)
            v[i] = bytes1(uint8(bits >> (8 * i)));
        }
    }

    function replayLength(uint256 nTicks) internal pure returns (uint256) {
        return (nTicks * BITS_PER_TICK + 7) / 8;
    }

    /// @notice True iff `replay` is exactly ceil(nTicks*4/8) bytes and every bit past nTicks*4 is zero.
    function isCanonicalReplay(bytes calldata replay, uint256 nTicks) internal pure returns (bool) {
        if (replay.length != replayLength(nTicks)) return false;
        uint256 usedBits = nTicks * BITS_PER_TICK;
        uint256 rem = usedBits & 7;
        if (rem == 0 || replay.length == 0) return true;
        return uint8(replay[replay.length - 1]) >> rem == 0;
    }

    // ------------------------------------------------------------------ outputs

    function score(bytes memory outputs) internal pure returns (uint16) {
        return uint16(field(outputs, OUT_SCORE, 16));
    }

    function lives(bytes memory outputs) internal pure returns (uint8) {
        return uint8(field(outputs, OUT_LIVES, 2));
    }

    function over(bytes memory outputs) internal pure returns (bool) {
        return field(outputs, OUT_OVER, 1) == 1;
    }

    /// @notice `width` bits starting at bit `offset`, LSB-first. Missing bytes read as 0 (like the processor).
    function field(bytes memory b, uint256 offset, uint256 width) internal pure returns (uint256 v) {
        for (uint256 i = 0; i < width; i++) {
            uint256 k = offset + i;
            uint256 byteIdx = k >> 3;
            if (byteIdx < b.length) v |= ((uint256(uint8(b[byteIdx])) >> (k & 7)) & 1) << i;
        }
    }

    // ------------------------------------------------------------------ state

    /// @notice Canonical encoding of an `nState`-bit state: exactly ceil(nState/8) bytes, padding bits zero. Missing
    ///         bytes read as zero and extra bytes are dropped, mirroring the processor's lenient reading.
    function canonicalState(bytes memory state, uint256 nState) internal pure returns (bytes memory c) {
        uint256 len = (nState + 7) / 8;
        c = new bytes(len);
        uint256 n = state.length < len ? state.length : len;
        for (uint256 i = 0; i < n; i++) {
            c[i] = state[i];
        }
        uint256 rem = nState & 7;
        // mask = low `rem` bits set (1 << rem is the intended order: rem < 8)
        // forge-lint: disable-next-line(incorrect-shift)
        if (rem != 0 && len > 0) c[len - 1] = bytes1(uint8(c[len - 1]) & uint8((1 << rem) - 1));
    }

    /// @notice Checkpoint hash: keccak256 of the canonical state bytes.
    function hashState(bytes memory state, uint256 nState) internal pure returns (bytes32) {
        return keccak256(canonicalState(state, nState));
    }

    /// @notice Hash of the all-zero start state (checkpoint "0", implicit in every claim).
    function zeroStateHash(uint256 nState) internal pure returns (bytes32) {
        return keccak256(new bytes((nState + 7) / 8));
    }

    /// @notice Number of 30-tick chunks in a round of `nTicks` gameplay ticks (plus the RESET tick).
    function chunkCount(uint256 nTicks) internal pure returns (uint256) {
        return (nTicks + RESET_TICKS + CHUNK_TICKS - 1) / CHUNK_TICKS;
    }

    function _bitCd(bytes calldata b, uint256 k) private pure returns (uint256) {
        uint256 byteIdx = k >> 3;
        if (byteIdx >= b.length) return 0;
        return (uint256(uint8(b[byteIdx])) >> (k & 7)) & 1;
    }
}
