// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice TapeSend DeWEB hub on X Layer. Proxy 0xe61A9C7213a6Aa616C246a2B569e555B417b25ee (same address as BSC,
///         from TapeKit send/README.md, MIT). Live implementation (ERC-1967 slot, block 76,482,201):
///         0xf6b86f44bD039bACc8D3670971D556202d579261. NOTE: this is NOT the implementation the cloned TapeKit client pins
///         for chain 196 (0xdcc57797089ebd9f26e686379a4323f353a3f9c6, TapeKit commit 37c617e, 2026-10-22); a newer
///         TapeSend client release presumably pins it (unverified). Owner 0x571d447f4f24688eC35Ccf07f1D6993655F6aF15,
///         isSealed() == false (upgradeable).
///         Every selector below is present in the live implementation bytecode. Signatures from TapeKit
///         send/contracts/src/DeWebHub.sol; behaviour from test/fork/S4TapeSend.t.sol. See docs/S4.md.
interface IDeWebHub {
    struct Entry {
        address from; // sender container (this chain)
        uint56 blockNumber;
        uint40 timestamp;
        bytes32 digest; // keccak256(ref ++ keccak256(payload))
    }

    struct OutEntry {
        bytes32 to;
        uint32 inboxIndex;
        uint56 blockNumber;
        uint40 timestamp;
        bytes32 digest;
    }

    struct KeyView {
        address container;
        bytes32 endpoint;
        bool opened;
        address current;
        uint8 suite;
        uint16 keyIndex;
        bytes32 key;
        bool usable;
        uint32 version;
        uint64 chains;
    }

    /// @dev 0xa181b579. Nonpayable (no protocol fee). msg.sender must be ownerOf(tokenId) of a genuine TapeOut
    ///      processor, and the sender's container must be opened (paid). The CONTAINER does not call this: the holder
    ///      calls it directly and "sends as" the container. `to` = uint32(0) ++ uint64(chainId) ++ address(container);
    ///      only the format is checked. Payload 1..MAX_PAYLOAD bytes, stored only in the Sent event.
    function send(address circuits, uint256 tokenId, bytes32 to, bytes32 ref, bytes calldata payload)
        external
        returns (uint256 inboxIndex);

    /// @dev 0x23e0bbc6. Holder must be an EOA (or EIP-7702 account) and tx.origin: a contract holder reverts
    ///      ContractHolder(). So engine-owned containers cannot publish an encryption key.
    function publishKey(address circuits, uint256 tokenId, uint8 suite, uint16 keyIndex, bytes32 key, uint64 chains)
        external;
    /// @dev 0x08394925.
    function revokeKey(address circuits, uint256 tokenId) external;

    /// @dev 0x9343ecd9 / 0x3e605450 / 0x2eec4913.
    function inboxCount(bytes32 to) external view returns (uint256);
    function inboxAt(bytes32 to, uint256 i) external view returns (Entry memory);
    function inboxPage(bytes32 to, uint256 start, uint256 n) external view returns (Entry[] memory);
    /// @dev 0xf0549006 / 0xcf082720.
    function outboxCount(address from) external view returns (uint256);
    function outboxPage(address from, uint256 start, uint256 n) external view returns (OutEntry[] memory);
    /// @dev 0x120950e3.
    function digestOf(bytes32 ref, bytes calldata payload) external pure returns (bytes32);
    /// @dev 0x4b893642. bytes32((chainid << 160) | container).
    function endpointOf(address container) external view returns (bytes32);
    /// @dev 0x0c1905e5.
    function accountOf(address circuits, uint256 tokenId) external view returns (address);
    /// @dev 0x3145c6cb.
    function keyFor(address circuits, uint256 tokenId) external view returns (KeyView memory);

    /// @dev 0xcfdd2b73 = 16,000; 0x69fc09b9 = 200.
    function MAX_PAYLOAD() external view returns (uint256);
    function MAX_PAGE() external view returns (uint256);
    /// @dev 0x8da5cb5b / 0x631f9852 / 0x12e905b0.
    function owner() external view returns (address);
    function isSealed() external view returns (bool);
    function selfAddress() external view returns (address);

    event Sent(
        bytes32 indexed to, address indexed from, bytes32 indexed ref, uint256 inboxIndex, uint256 outboxIndex, bytes payload
    );
}
