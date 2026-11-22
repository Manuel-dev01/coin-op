// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice DeWEB site store on X Layer. Proxy 0xd6EFb7adCc9c83dC4924Ad56f6a8E4e969b9ADB6 (UUPS), implementation
///         0xa85c4143d1D4A77f54b8e4ecC9E6D1418Afea45f (ERC-1967 slot, block 76,482,201; equal to the one TapeKit's kernel
///         pins for X Layer). Every selector below is present in the implementation bytecode. Signatures come from
///         TapeKit SPEC.md Appendix B (CC0) and 4byte; behaviour notes are from test/fork/S4DeWeb.t.sol. See docs/S4.md.
interface ISiteRegistry {
    // ---- write: onlyEditor = current circuit holder, or an operator set by the holder ----
    /// @dev 0xfab2ed82. First chunk (<= CHUNK_MAX bytes); replaces the whole file if it exists.
    function putFile(address container, string calldata path, string calldata contentType, bytes32 sha256Hash, bytes calldata data)
        external;
    /// @dev 0xe2b51347. expectIndex must equal the current chunk count.
    function appendChunk(address container, string calldata path, uint256 expectIndex, bytes calldata data) external;
    /// @dev 0x0a9c1871.
    function removeFile(address container, string calldata path) external;
    /// @dev 0x4dc21ad0. SPA fallback path.
    function setFallback(address container, string calldata path) external;
    /// @dev 0xc88cb026. One operator per container, ttl <= OPERATOR_TTL_MAX() (30 days).
    function setOperator(address container, address op, uint256 ttl) external;

    // ---- read ----
    /// @dev 0x6c609107. chunkCount == 0 means no such file.
    function fileInfo(address container, string calldata path)
        external
        view
        returns (uint32 size, string memory contentType, bytes32 sha256Hash, uint40 updatedAt, uint256 chunkCount);
    /// @dev 0xccaa7afb. Whole file; reverts NoSuchFile() if absent.
    function read(address container, string calldata path) external view returns (bytes memory);
    /// @dev 0x15a4cae2.
    function readRange(address container, string calldata path, uint256 offset, uint256 len) external view returns (bytes memory);
    /// @dev 0xb554782b.
    function pathCount(address container) external view returns (uint256);
    /// @dev 0xb056072c.
    function pathsRange(address container, uint256 from, uint256 n) external view returns (string[] memory);
    /// @dev 0x599e4610.
    function paths(address container) external view returns (string[] memory);
    /// @dev 0xa76c7713.
    function fallbackPath(address container) external view returns (string memory);
    /// @dev 0x8951bab2.
    function isOpenedContainer(address container) external view returns (bool);
    /// @dev 0xbcfe519c. Name from 4byte. Fork test: true for the circuit holder (an EOA or a contract), for the
    ///      container itself (it is its own valid signer), and for a live operator; false for anyone else. Holder
    ///      checks go through container.isValidSigner, which also reads market.listingOf (a listed circuit is frozen,
    ///      per TapeKit SPEC §11; not exercised in our tests).
    function canEdit(address container, address who) external view returns (bool);
    /// @dev 0x636f35d3 / 0xc85cf62b (names from 4byte; read in the fork test).
    function operatorOf(address container) external view returns (address);
    function operatorUntil(address container) external view returns (uint256);
    /// @dev 0x9a8a305f = 24,000; 0x78d2df64 = 350; 0x3bba3a3a = 2,592,000 s.
    function CHUNK_MAX() external view returns (uint256);
    function CHUNKS_MAX() external view returns (uint256);
    function OPERATOR_TTL_MAX() external view returns (uint256);
    /// @dev 0x9c9b4cdb. The opener 0x536a…0106.
    function opener() external view returns (address);
}

/// @notice DeWEB payment contract on X Layer. Proxy 0x68809Fd2fb343aA57D0aeB7f33Defe477c9666f9 (UUPS), implementation
///         0x5eBF29b80789e548907C707530C3C7607C4347Df (ERC-1967 slot, block 76,482,201; equal to TapeKit's pin).
///         Selector-verified; behaviour from test/fork/S4DeWeb.t.sol.
interface IDomainBinding {
    /// @dev 0x69e292ce. msg.value = months * monthlyFee(). monthlyFee() == 0 on X Layer at block 76,482,201.
    ///      Only the container's effective holder may call (TapeKit SPEC B.6; exercised in the fork test).
    function bind(string calldata name, address container, uint256 months) external payable;
    /// @dev 0xd6b062cd.
    function isLive(string calldata name, address container) external view returns (bool);
    /// @dev 0xdcca979e.
    function isContainerLive(address container) external view returns (bool);
    /// @dev 0x9ebfd859.
    function containerPaidUntil(address container) external view returns (uint40);
    /// @dev 0x2110540f. nameHash = keccak256(bytes(name)).
    function paidUntil(bytes32 nameHash, address container) external view returns (uint40);
    /// @dev 0x8cfd3e40. Wei per 30 days.
    function monthlyFee() external view returns (uint256);
    /// @dev 0x6354b81b. 311,040,000 s (120 x 30 days).
    function MAX_AHEAD() external view returns (uint256);
    /// @dev 0x7b103999. The SiteRegistry proxy.
    function registry() external view returns (address);
    /// @dev 0xf25f4b56.
    function feeWallet() external view returns (address);
}
