// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice TapeOut processor (circuits contract, ERC-721). Every selector below is present in the implementation
///         bytecode at 0x977f217887E085D298Cb3819cDAD5A0ee35F29B2 and its signature hashes to that selector
///         (docs/RESEARCH.md §3). Read functions are additionally confirmed by mainnet calls
///         (test/fork/ProcessorSmoke.t.sol, sim/scripts/diff-onchain.ts). Netlist semantics: docs/NETLIST.md.
interface ITapeOutProcessor {
    /// @dev Reverts "has latch: use step" if the circuit has state; "no circuit" for unknown ids.
    function eval(uint256 id, bytes calldata inputs) external view returns (bytes memory outputs);

    /// @dev Return order confirmed in S1: (newState, outputs). Works for combinational circuits too (newState = "").
    function step(uint256 id, bytes calldata state, bytes calldata inputs)
        external
        view
        returns (bytes memory newState, bytes memory outputs);

    function netlist(uint256 id) external view returns (bytes memory);

    /// @dev gateCount is flattened: a REF counts its target's gateCount.
    function circuitInfo(uint256 id) external view returns (uint32 nIn, uint32 nOut, uint32 nState, uint32 gateCount);

    function nextId() external view returns (uint256);
    function ownerOf(uint256 id) external view returns (address);
    function transistors() external view returns (address);
    function factory() external view returns (address);

    // --- Selector-verified, behaviour NOT yet exercised (S2): ---
    /// @dev 0x7bd3ac1d. Payable; expected to require TAPEOUT_FEE and burn one transistor per gate.
    function tapeout(bytes calldata nl, uint32 nIn, uint32 nOut) external payable returns (uint256 id);
    /// @dev 0xadfb2b69. 1.3e15 wei (0.0013 OKB) on the Cerebr processor at block 76,076,125.
    function TAPEOUT_FEE() external pure returns (uint256);
    /// @dev 0x2d2c5565.
    function TREASURY() external pure returns (address);
}
