// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice TapeOut processor factory on X Layer: proxy 0x1f09DAeFA827f02CBb40967cc91b259763760761 (ERC-1967 UUPS),
///         implementation 0x336e9F0F4c3fEe7C8c803377e4DEA00293f4ae2a. Only the read used by CabinetEngine is declared.
///         isCPU(address) = 0x5f5a364f: present in the implementation bytecode (checked 2026-11-22 with `cast code`),
///         and returns true for a freshly created processor in test/fork/S2Flow.t.sol.
interface ITapeOutFactory {
    function isCPU(address circuits) external view returns (bool);
}
