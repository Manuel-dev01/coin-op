// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice TapeOut processor (circuits contract, ERC-721). Selectors verified against the
///         implementation bytecode at 0x977f217887E085D298Cb3819cDAD5A0ee35F29B2 (docs/RESEARCH.md §3).
///         Unresolved selectors (tapeout, metadata) are deliberately NOT declared here until S2 confirms them.
interface ITapeOutProcessor {
    /// @dev Reverts with "has latch: use step" for circuits that contain a LATCH.
    function eval(uint256 id, bytes calldata inputs) external view returns (bytes memory outputs);

    /// @dev Return order (newState, outputs) vs (outputs, newState) is TBC in S1 — see docs/NETLIST.md.
    function step(uint256 id, bytes calldata state, bytes calldata inputs)
        external
        view
        returns (bytes memory, bytes memory);

    function netlist(uint256 id) external view returns (bytes memory);
    function nextId() external view returns (uint256);
    function transistors() external view returns (address);
    function factory() external view returns (address);
}
