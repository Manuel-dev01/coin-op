// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice TapeOut container opener on X Layer: 0x536adD8F30f03b69f6fbF29d425A816A0dC50106 (not a proxy).
///         Every selector below is present in the deployed bytecode (`cast selectors`) and hashes to its signature.
///         Behaviour notes are from the S4 fork tests (test/fork/S4Container.t.sol) unless marked otherwise.
///         See docs/S4.md.
interface IOpener {
    /// @dev 0x0a0e5c9d. msg.value must be >= FEE(); the excess is refunded (S4 fork test). The caller does NOT have to
    ///      be the NFT holder: anyone may pay to open any circuit (S4 fork test). Creates the ERC-6551 account through
    ///      the registry and marks it paid in payments(). Reverts on a second open.
    function open(address circuits, uint256 tokenId) external payable returns (address account);

    /// @dev 0x0c1905e5. Deterministic: registry.account(implementation(), SALT(), chainid, circuits, tokenId).
    ///      Valid before open(); the address can receive funds before it has code.
    function accountOf(address circuits, uint256 tokenId) external view returns (address);

    /// @dev 0x8b508494.
    function isOpened(address circuits, uint256 tokenId) external view returns (bool);

    /// @dev 0xf13906b8. True once the account has code.
    function isDeployed(address circuits, uint256 tokenId) external view returns (bool);

    /// @dev 0xc57981b5. 8e16 wei = 0.08 OKB at block 76,482,201.
    function FEE() external view returns (uint256);

    /// @dev 0x5c60da1b. ERC-6551 account implementation = 0xAC4F791353eE9F06e2C50Ae4C34680D28Ea52a57, itself a
    ///      beacon proxy over beacon 0x9b135f586F7850A3Fa92210c298F732b20bC8f44 (owner 0xB3D8…3138, isSealed() false).
    function implementation() external view returns (address);

    /// @dev 0x7b103999. 0x000000006551c19487814612e58FE06813775758 (canonical ERC-6551 registry).
    function registry() external view returns (address);

    /// @dev 0xa6d23e10. 0x13b8AFa4Fd1b29B09D23A57A75ba8D3078d44858.
    function payments() external view returns (address);

    /// @dev 0x61d027b3. Receives FEE(): 0xE2f77062c6060503e0289c6638D1B0A7C76cBB9d.
    function treasury() external view returns (address);

    /// @dev 0xc45a0155. The processor factory 0x1f09DAeFA827f02CBb40967cc91b259763760761.
    function factory() external view returns (address);

    /// @dev 0xba9a91a5. bytes32(0).
    function SALT() external view returns (bytes32);
}

/// @notice Container payments table 0x13b8AFa4Fd1b29B09D23A57A75ba8D3078d44858 (selector-verified, read-only use).
interface IContainerPayments {
    /// @dev 0xa340cf79. True once the opener has opened (and been paid for) this account.
    function paid(address account) external view returns (bool);

    /// @dev 0x9c9b4cdb. Returns the opener.
    function opener() external view returns (address);
}
