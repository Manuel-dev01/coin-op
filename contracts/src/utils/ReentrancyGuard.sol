// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Minimal storage-based reentrancy guard (no transient storage, so it does not depend on EIP-1153 support).
abstract contract ReentrancyGuard {
    uint256 private _locked = 1;

    error Reentrancy();

    modifier nonReentrant() {
        if (_locked != 1) revert Reentrancy();
        _locked = 2;
        _;
        _locked = 1;
    }
}
