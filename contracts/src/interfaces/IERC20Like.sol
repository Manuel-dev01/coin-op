// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice The ERC-20 subset COIN-OP uses (USDT0 on X Layer: 0x779Ded0c9e1022225f8E0630b35a9b54bE713736, 6 dp).
interface IERC20Like {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function balanceOf(address who) external view returns (uint256);
}
