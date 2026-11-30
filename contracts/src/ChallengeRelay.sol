// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title ChallengeRelay: a public request board for TapeSend ghost challenges.
/// @notice A player who holds no TapeSend container asks COIN-OP to deliver a ghost challenge to a friend. The relayer
///         (the holder of the lobby container, circuit #1 on the COIN-OP processor) reads each request, re-runs the replay
///         on the chip simulator, and sends a TapeSend message from the lobby container to the friend's endpoint, with
///         `ref = bytes32(id)`. See docs/TAPESEND.md.
/// @dev    Event only: holds no funds, accepts no value, has no owner and no admin. Every request is public on chain
///         (who challenged whom, and the replay). The contract checks only the shape of the replay blob; the relayer
///         decides what is delivered (cabinet known, replay valid on the chip, rate limits).
///         `cabinetId` is the circuit id on the COIN-OP processor (3 = CARRY, 4 = BIT RAIN), not a CabinetEngine id.
///         Replay blob (web/src/engine/replay.ts): version u8 = 1 · seed u16 BE · nTicks u16 BE · packed input log,
///         4 button bits per tick, ceil(nTicks / 2) bytes.
contract ChallengeRelay {
    /// @notice The longest round any CAB-1 cabinet plays (CAB-1 v0: 270 gameplay ticks).
    uint256 public constant MAX_TICKS = 270;
    uint256 public constant HEADER = 5;
    uint8 public constant BLOB_VERSION = 1;

    /// @notice Number of requests so far; ids are 1-based.
    uint256 public count;
    /// @notice The block each request was made in, so a reader can fetch its log with a one-block eth_getLogs
    ///         (X Layer caps eth_getLogs at 100 blocks).
    mapping(uint256 => uint64) public blockOf;

    event ChallengeRequested(
        uint256 indexed id, address indexed from, address indexed to, uint16 cabinetId, bytes replayBlob
    );

    error ZeroRecipient();
    error BadCabinet();
    error BadBlob();

    /// @notice Ask for a ghost challenge to be delivered to `to` (a wallet, or a TapeSend container address).
    function request(address to, uint16 cabinetId, bytes calldata replayBlob) external returns (uint256 id) {
        if (to == address(0)) revert ZeroRecipient();
        if (cabinetId == 0) revert BadCabinet();
        uint256 n = replayBlob.length;
        if (n < HEADER || uint8(replayBlob[0]) != BLOB_VERSION) revert BadBlob();
        uint256 nTicks = (uint256(uint8(replayBlob[3])) << 8) | uint256(uint8(replayBlob[4]));
        if (nTicks == 0 || nTicks > MAX_TICKS || n != HEADER + (nTicks + 1) / 2) revert BadBlob();
        if (nTicks & 1 == 1 && uint8(replayBlob[n - 1]) >> 4 != 0) revert BadBlob(); // padding nibble must be zero
        id = ++count;
        blockOf[id] = uint64(block.number);
        emit ChallengeRequested(id, msg.sender, to, cabinetId, replayBlob);
    }

    /// @notice Longest valid blob: 5 + ceil(270 / 2) = 140 bytes.
    function maxBlobLength() external pure returns (uint256) {
        return HEADER + (MAX_TICKS + 1) / 2;
    }
}
