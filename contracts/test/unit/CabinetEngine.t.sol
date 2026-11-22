// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {UnitBase} from "../helpers/UnitBase.sol";
import {ITapeOutProcessor} from "../../src/interfaces/ITapeOutProcessor.sol";
import {CabinetEngine} from "../../src/CabinetEngine.sol";
import {MockContainer} from "../mocks/MockTapeOut.sol";

/// forge test --match-contract CabinetEngineTest
contract CabinetEngineTest is UnitBase {
    ITapeOutProcessor P;

    function setUp() public override {
        super.setUp();
        P = ITapeOutProcessor(address(proc));
    }

    function test_listCabinet_storesMetaAndOpensContainer() public view {
        CabinetEngine.Cabinet memory c = engine.cabinet(cab);
        assertEq(address(c.processor), address(proc));
        assertEq(c.circuitId, circuitId);
        assertEq(c.container, opn.accountOf(address(proc), circuitId));
        assertEq(MockContainer(payable(c.container)).owner(), address(engine));
        assertEq(c.creator, creator);
        assertEq(c.nState, 37);
        assertEq(c.gateCount, 506);
        assertEq(c.maxTicks, MAX_TICKS);
        assertEq(c.tickHz, 6);
        assertGt(c.stepGas, 0);
        assertEq(engine.cabinetOf(address(proc), circuitId), cab);
        assertEq(treasury.balance, 0.08 ether, "open FEE went to the opener treasury");
    }

    function test_listCabinet_refundsExcessAndSkipsFeeIfPreOpened() public {
        uint256 id = _tapeoutTap(alice);
        vm.prank(alice);
        proc.safeTransferFrom(alice, address(engine), id);
        vm.deal(alice, 1 ether);
        vm.prank(alice);
        engine.listCabinet{value: 0.5 ether}(P, id, _meta(alice, 60));
        assertEq(alice.balance, 1 ether - 0.08 ether, "excess refunded");

        // Someone else paid to open a container first: listing charges nothing and refunds everything.
        uint256 id2 = _tapeoutTap(bob);
        vm.deal(carol, 1 ether);
        vm.prank(carol);
        opn.open{value: 0.08 ether}(address(proc), id2);
        vm.prank(bob);
        proc.safeTransferFrom(bob, address(engine), id2);
        vm.deal(bob, 1 ether);
        vm.prank(bob);
        engine.listCabinet{value: 0.08 ether}(P, id2, _meta(bob, 60));
        assertEq(bob.balance, 1 ether);
    }

    function test_listCabinet_guards() public {
        uint256 id = _tapeoutTap(alice);
        vm.deal(alice, 10 ether);
        vm.deal(bob, 10 ether);

        // not held by the engine
        vm.prank(alice);
        vm.expectRevert(CabinetEngine.NotHeld.selector);
        engine.listCabinet{value: 0.08 ether}(P, id, _meta(alice, 60));

        vm.prank(alice);
        proc.safeTransferFrom(alice, address(engine), id);
        // a stranger cannot list someone else's deposit; the depositor cannot name another creator
        vm.prank(bob);
        vm.expectRevert(CabinetEngine.NotDepositor.selector);
        engine.listCabinet{value: 0.08 ether}(P, id, _meta(bob, 60));
        vm.prank(alice);
        vm.expectRevert(CabinetEngine.NotDepositor.selector);
        engine.listCabinet{value: 0.08 ether}(P, id, _meta(bob, 60));
        // bad meta
        vm.prank(alice);
        vm.expectRevert(CabinetEngine.BadMeta.selector);
        engine.listCabinet{value: 0.08 ether}(P, id, _meta(alice, 0));
        vm.prank(alice);
        vm.expectRevert(CabinetEngine.BadMeta.selector);
        engine.listCabinet{value: 0.08 ether}(P, id, _meta(alice, 3601));
        // fee too low
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(CabinetEngine.FeeTooLow.selector, 0.08 ether));
        engine.listCabinet{value: 0.08 ether - 1}(P, id, _meta(alice, 60));
        // listed once only
        vm.prank(alice);
        engine.listCabinet{value: 0.08 ether}(P, id, _meta(alice, 60));
        vm.prank(alice);
        vm.expectRevert(CabinetEngine.AlreadyListed.selector);
        engine.listCabinet{value: 0.08 ether}(P, id, _meta(alice, 60));
    }

    function test_listCabinet_rejectsNonCpuAndNonCab1() public {
        uint256 id = _tapeoutTap(alice);
        vm.prank(alice);
        proc.safeTransferFrom(alice, address(engine), id);
        fac.setCPU(address(proc), false);
        vm.deal(alice, 1 ether);
        vm.prank(alice);
        vm.expectRevert(CabinetEngine.NotCpu.selector);
        engine.listCabinet{value: 0.08 ether}(P, id, _meta(alice, 60));
        fac.setCPU(address(proc), true);

        // Same netlist taped out with the wrong pin counts.
        vm.prank(alice);
        uint256 bad = proc.tapeout(_tapNetlist(), 21, 80);
        vm.prank(alice);
        proc.safeTransferFrom(alice, address(engine), bad);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(CabinetEngine.NotCab1.selector, uint32(21), uint32(80)));
        engine.listCabinet{value: 0.08 ether}(P, bad, _meta(alice, 60));
    }

    function test_listCabinet_rejectsCircuitTooBigForAChunk() public {
        // 4000 NAND cells: far too expensive for a 30-tick on-chain chunk (MAX_CHUNK_GAS = 100M).
        bytes memory nl = new bytes(4000 * 7);
        for (uint256 i = 0; i < 4000; i++) {
            nl[i * 7 + 3] = 0x02; // a = signal 2
            nl[i * 7 + 6] = 0x02; // b = signal 2
        }
        vm.prank(alice);
        uint256 id = proc.tapeout(nl, 21, 86);
        vm.prank(alice);
        proc.safeTransferFrom(alice, address(engine), id);
        vm.deal(alice, 1 ether);
        vm.prank(alice);
        vm.expectPartialRevert(CabinetEngine.ChunkTooExpensive.selector);
        engine.listCabinet{value: 0.08 ether}(P, id, _meta(alice, 60));
    }

    function test_adminCanListPlainTransfer() public {
        uint256 id = _tapeoutTap(alice);
        vm.prank(alice);
        proc.transferFrom(alice, address(engine), id); // no onERC721Received: no depositor recorded
        vm.deal(alice, 1 ether);
        vm.prank(alice);
        vm.expectRevert(CabinetEngine.NotDepositor.selector);
        engine.listCabinet{value: 0.08 ether}(P, id, _meta(alice, 60));
        vm.deal(admin, 1 ether);
        vm.prank(admin);
        uint256 c = engine.listCabinet{value: 0.08 ether}(P, id, _meta(alice, 60));
        assertEq(engine.cabinet(c).creator, alice);
    }

    function test_payout_onlyHub_erc20_native_batch() public {
        usdt.mint(box, 100e6);
        vm.deal(box, 1 ether);
        address[] memory to = new address[](2);
        uint256[] memory amt = new uint256[](2);
        (to[0], to[1], amt[0], amt[1]) = (alice, bob, 1e6, 2e6);

        vm.expectRevert(CabinetEngine.NotHub.selector);
        engine.payout(cab, address(usdt), alice, 1);
        vm.prank(admin);
        vm.expectRevert(CabinetEngine.NotHub.selector);
        engine.payoutBatch(cab, address(usdt), to, amt);

        uint256 t0 = treasury.balance;
        vm.prank(address(hub));
        engine.payout(cab, address(usdt), alice, 5e6);
        assertEq(usdt.balanceOf(alice), 5e6);
        assertEq(treasury.balance - t0, 0.0013 ether, "one EXEC_FEE");

        vm.prank(address(hub));
        engine.payout(cab, address(0), carol, 0.1 ether);
        assertEq(carol.balance, 0.1 ether, "native OKB from the container's own balance");

        // 2 legs: 2 x EXEC_FEE (0.0026) < BATCH_FEE (0.0033) -> singles
        t0 = treasury.balance;
        vm.prank(address(hub));
        engine.payoutBatch(cab, address(usdt), to, amt);
        assertEq(treasury.balance - t0, 0.0026 ether);
        // 3 legs: BATCH_FEE
        address[] memory to3 = new address[](3);
        uint256[] memory amt3 = new uint256[](3);
        (to3[0], to3[1], to3[2], amt3[0], amt3[1], amt3[2]) = (alice, bob, carol, 1, 2, 3);
        t0 = treasury.balance;
        vm.prank(address(hub));
        engine.payoutBatch(cab, address(usdt), to3, amt3);
        assertEq(treasury.balance - t0, 0.0033 ether);
        assertEq(usdt.balanceOf(carol), 3);

        // the container, the engine and address(0) are never recipients
        vm.startPrank(address(hub));
        vm.expectRevert(CabinetEngine.BadRecipient.selector);
        engine.payout(cab, address(usdt), box, 1);
        vm.expectRevert(CabinetEngine.BadRecipient.selector);
        engine.payout(cab, address(usdt), address(engine), 1);
        vm.expectRevert(CabinetEngine.BadRecipient.selector);
        engine.payout(cab, address(usdt), address(0), 1);
        vm.expectRevert(CabinetEngine.NoCabinet.selector);
        engine.payout(999, address(usdt), alice, 1);
        vm.stopPrank();
    }

    function test_payout_failsWithoutFloat() public {
        usdt.mint(box, 100e6);
        vm.prank(admin);
        engine.withdrawFloat(payable(admin), address(engine).balance);
        vm.prank(address(hub));
        vm.expectRevert();
        engine.payout(cab, address(usdt), alice, 1e6);
    }

    function test_setHubOnce() public {
        vm.prank(admin);
        vm.expectRevert(CabinetEngine.HubAlreadySet.selector);
        engine.setHub(alice);
    }

    function test_adminPathsMoveNoContainerFunds() public {
        usdt.mint(box, 100e6);
        vm.deal(box, 1 ether);
        uint256 u0 = usdt.balanceOf(box);
        uint256 n0 = box.balance;

        vm.startPrank(admin);
        engine.sendMessage(cab, bytes32(uint256(uint160(alice)) | (uint256(196) << 160)), bytes32("ref"), "gg");
        engine.setSiteOperator(cab, alice, 7 days);
        engine.bindSite(cab, "1.2.441.tape", 120);
        engine.withdrawFloat(payable(admin), 0.1 ether);
        engine.transferAdmin(bob);
        vm.stopPrank();

        assertEq(tapeSend.lastPayload(), bytes("gg"));
        assertEq(site.operatorOf(box), alice);
        assertEq(usdt.balanceOf(box), u0, "no admin path moved container tokens");
        assertEq(box.balance, n0, "no admin path moved container OKB");

        vm.prank(alice);
        vm.expectRevert(CabinetEngine.NotAdmin.selector);
        engine.sendMessage(cab, bytes32(0), bytes32(0), "x");
        vm.prank(alice);
        vm.expectRevert(CabinetEngine.NotAdmin.selector);
        engine.setSiteOperator(cab, alice, 1);
        vm.prank(alice);
        vm.expectRevert(CabinetEngine.NotAdmin.selector);
        engine.acceptAdmin();
        vm.prank(bob);
        engine.acceptAdmin();
        assertEq(engine.admin(), bob);
    }
}
