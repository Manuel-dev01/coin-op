// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {ITapeOutProcessor} from "../../src/interfaces/ITapeOutProcessor.sol";

/// Run with: forge test --fork-url https://rpc.xlayer.tech --match-path test/fork/*
/// Reproduces the read-only observations in docs/RESEARCH.md §3 against the Cerebr processor.
contract ProcessorSmokeTest is Test {
    ITapeOutProcessor constant CEREBR = ITapeOutProcessor(0xB04EB79D1A5EECaabAAfF7B77d7c27578EE693FF);
    address constant FACTORY = 0x1f09DAeFA827f02CBb40967cc91b259763760761;

    function setUp() public {
        if (block.chainid != 196) vm.skip(true);
    }

    function test_factory() public view {
        assertEq(CEREBR.factory(), FACTORY);
    }

    function test_netlistLengths() public view {
        assertEq(CEREBR.netlist(16).length, 4130);
        assertEq(CEREBR.netlist(12).length, 437);
        assertEq(CEREBR.netlist(14).length, 127);
    }

    function test_evalRevertsOnLatch() public {
        vm.expectRevert(bytes("has latch: use step"));
        CEREBR.eval(14, hex"01");
    }

    function test_step14() public view {
        (bytes memory a, bytes memory b) = CEREBR.step(14, hex"00", hex"01");
        assertEq(a, hex"01");
        assertEq(b, hex"00");
    }
}
