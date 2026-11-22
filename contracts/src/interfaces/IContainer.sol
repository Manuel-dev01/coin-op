// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice TapeOut circuit container (ERC-6551 account). Logic contract 0x6B6fDa1483367e939314070a4f233c1DFD35996B
///         behind beacon 0x9b135f586F7850A3Fa92210c298F732b20bC8f44 (upgradeable by its owner; isSealed() == false
///         at block 76,482,201). Every selector below is present in the logic bytecode and hashes to its signature.
///         Behaviour notes are from the S4 fork tests (test/fork/S4Container.t.sol); see docs/S4.md.
interface IContainer {
    /// @dev 0x51945447. Only owner() (the current circuit NFT holder) may call: anyone else reverts NotOwner()
    ///      (0x30cd7471). operation != 0 reverts OnlyCall() (0x90afeb14), so no delegatecall/create.
    ///      msg.value pays EXEC_FEE() to the opener treasury, excess refunded to msg.sender (the caller must be able to
    ///      receive OKB). `value` is paid from the container's own balance.
    function execute(address to, uint256 value, bytes calldata data, uint8 operation)
        external
        payable
        returns (bytes memory);

    /// @dev 0x47e1da2a. Same rules as execute(); msg.value pays BATCH_FEE().
    function executeBatch(address[] calldata to, uint256[] calldata value, bytes[] calldata data)
        external
        payable
        returns (bytes[] memory);

    /// @dev 0x00124bf4. 1.3e15 wei = 0.0013 OKB.
    function EXEC_FEE() external pure returns (uint256);

    /// @dev 0x87d26640. 3.3e15 wei = 0.0033 OKB.
    function BATCH_FEE() external pure returns (uint256);

    /// @dev 0xfc0c546a. (chainId, processor circuits contract, tokenId).
    function token() external view returns (uint256 chainId, address tokenContract, uint256 tokenId);

    /// @dev 0x8da5cb5b. Follows the circuit NFT's ownerOf.
    function owner() external view returns (address);

    /// @dev 0xc19d93fb. Nonce; increments on each execute.
    function state() external view returns (uint256);

    /// @dev 0x523e3260. ERC-6551: returns 0x523e3260 for the owner, 0 otherwise (fork test). The trace shows it reads
    ///      ownerOf, payments.paid(this) and market.listingOf(circuits, id); the listed-circuit case is unverified.
    function isValidSigner(address signer, bytes calldata context) external view returns (bytes4);

    /// @dev 0x1626ba7e. ERC-1271.
    function isValidSignature(bytes32 hash, bytes calldata signature) external view returns (bytes4);

    /// @dev 0xc45a0155 / 0x80f55605 / 0xa6d23e10 / 0x61d027b3: pinned protocol addresses.
    function factory() external view returns (address);
    function market() external view returns (address);
    function payments() external view returns (address);
    function treasury() external view returns (address);
}
