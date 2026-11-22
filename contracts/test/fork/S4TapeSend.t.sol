// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {console} from "forge-std/Test.sol";
import {S4Fixture, IERC721S4} from "../mocks/S4Fixture.sol";
import {IContainer} from "../../src/interfaces/IContainer.sol";
import {IDeWebHub} from "../../src/interfaces/IDeWebHub.sol";

/// S4 part 3: a TapeSend message from container A (engine-held cabinet) to container B (a player's circuit) and back,
/// on an X Layer fork. Payloads are opaque bytes here; encryption is a client concern. Nothing is broadcast.
/// forge test --fork-url https://rpc.xlayer.tech --match-contract S4TapeSendTest -vv
contract S4TapeSendTest is S4Fixture {
    IDeWebHub constant HUB = IDeWebHub(0xe61A9C7213a6Aa616C246a2B569e555B417b25ee);
    bytes32 constant IMPL_SLOT = 0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc;

    // DeWebHub custom errors (TapeKit send/contracts/src/DeWebHub.sol)
    bytes4 constant NOT_HOLDER = bytes4(keccak256("NotHolder()"));
    bytes4 constant NOT_OPENED = bytes4(keccak256("NotOpened()"));
    bytes4 constant CONTRACT_HOLDER = bytes4(keccak256("ContractHolder()"));
    bytes4 constant BAD_ENDPOINT = bytes4(keccak256("BadEndpoint()"));

    uint256 idA; // cabinet: held by the engine
    uint256 idB; // friend: held by an EOA
    IContainer a;
    IContainer b;
    address friend = makeAddr("friend");

    function setUp() public {
        _forkOnly();
        uint256[] memory ids = _createProcessor(3);
        idA = ids[0];
        idB = ids[1];
        _deployEngine();
        _giveToEngine(idA);
        a = _openViaEngine(idA);
        vm.prank(DEPLOYER);
        IERC721S4(circuits).transferFrom(DEPLOYER, friend, idB);
        vm.deal(friend, 1 ether);
        vm.prank(friend);
        b = IContainer(OPENER.open{value: 0.08 ether}(circuits, idB));
    }

    function test_hubState() public view {
        assertEq(address(uint160(uint256(vm.load(address(HUB), IMPL_SLOT)))), 0xf6b86f44bD039bACc8D3670971D556202d579261);
        assertEq(HUB.selfAddress(), 0xf6b86f44bD039bACc8D3670971D556202d579261);
        assertEq(HUB.owner(), 0x571d447f4f24688eC35Ccf07f1D6993655F6aF15);
        assertFalse(HUB.isSealed());
        assertEq(HUB.MAX_PAYLOAD(), 16_000);
        assertEq(HUB.accountOf(circuits, idA), address(a), "hub derives the same container as the opener");
        assertEq(HUB.endpointOf(address(a)), bytes32((uint256(196) << 160) | uint256(uint160(address(a)))));
    }

    function test_sendAtoBandBack() public {
        bytes32 toB = HUB.endpointOf(address(b));
        bytes memory payload = bytes('{"t":"ghost","cab":1,"score":4242,"claim":7}'); // opaque to the hub
        uint256 okb0 = address(engine).balance;

        uint256 g = gasleft();
        bytes memory ret = engine.invoke(
            address(HUB), 0, abi.encodeCall(IDeWebHub.send, (circuits, idA, toB, bytes32(0), payload))
        );
        console.log("send A->B gas (engine holder, first message)", g - gasleft(), "payload bytes", payload.length);
        assertEq(abi.decode(ret, (uint256)), 0, "inboxIndex 0");
        assertEq(address(engine).balance, okb0, "send is nonpayable: no fee");

        assertEq(HUB.inboxCount(toB), 1);
        IDeWebHub.Entry memory e = HUB.inboxAt(toB, 0);
        assertEq(e.from, address(a), "inbox entry records the sender CONTAINER, not the engine");
        assertEq(e.blockNumber, block.number);
        assertEq(e.digest, HUB.digestOf(bytes32(0), payload));
        assertEq(e.digest, keccak256(abi.encodePacked(bytes32(0), keccak256(payload))));
        assertEq(HUB.outboxCount(address(a)), 1);
        IDeWebHub.OutEntry[] memory out = HUB.outboxPage(address(a), 0, 10);
        assertEq(out.length, 1);
        assertEq(out[0].to, toB);

        // Second message (warm storage).
        g = gasleft();
        engine.invoke(address(HUB), 0, abi.encodeCall(IDeWebHub.send, (circuits, idA, toB, bytes32(0), payload)));
        console.log("send A->B gas (second message)", g - gasleft());
        assertEq(HUB.inboxPage(toB, 0, 10).length, 2);

        // B (EOA holder) replies to A.
        bytes32 toA = HUB.endpointOf(address(a));
        vm.prank(friend);
        HUB.send(circuits, idB, toA, bytes32(uint256(1)), bytes("gg"));
        assertEq(HUB.inboxCount(toA), 1);
        assertEq(HUB.inboxAt(toA, 0).from, address(b));
    }

    function test_sendViaContainerExecuteFails() public {
        bytes32 toB = HUB.endpointOf(address(b));
        vm.deal(address(this), 1 ether);
        uint256 fee = a.EXEC_FEE();
        bytes memory cd = abi.encodeCall(IDeWebHub.send, (circuits, idA, toB, bytes32(0), bytes("hi")));
        // msg.sender at the hub would be the container, which is not ownerOf(idA).
        vm.expectRevert(NOT_HOLDER);
        engine.exec{value: fee}(address(a), address(HUB), 0, cd, 0);
    }

    function test_sendRules() public {
        // Precompute everything that makes an external call, so vm.prank applies to HUB.send itself.
        bytes32 toB = HUB.endpointOf(address(b));
        bytes32 toA = HUB.endpointOf(address(a));
        bytes32 toEoa = HUB.endpointOf(makeAddr("someEOA"));
        address stranger = makeAddr("stranger");

        // Not the holder.
        vm.prank(stranger);
        vm.expectRevert(NOT_HOLDER);
        HUB.send(circuits, idA, toB, bytes32(0), bytes("x"));

        // Unopened sender container (#3 is held by DEPLOYER and not opened).
        vm.prank(DEPLOYER);
        vm.expectRevert(NOT_OPENED);
        HUB.send(circuits, 3, toB, bytes32(0), bytes("x"));

        // Bad endpoint format (chain id missing).
        vm.prank(friend);
        vm.expectRevert(BAD_ENDPOINT);
        HUB.send(circuits, idB, bytes32(uint256(uint160(address(a)))), bytes32(0), bytes("x"));

        // An EOA-shaped endpoint passes the format check: the hub cannot tell containers from EOAs.
        vm.prank(friend);
        HUB.send(circuits, idB, toEoa, bytes32(0), bytes("x"));
        assertEq(HUB.inboxCount(toEoa), 1);

        // Payload limits: empty and > MAX_PAYLOAD revert; exactly MAX_PAYLOAD is accepted.
        vm.prank(friend);
        vm.expectRevert();
        HUB.send(circuits, idB, toA, bytes32(0), "");
        bytes memory big = new bytes(16_001);
        vm.prank(friend);
        vm.expectRevert();
        HUB.send(circuits, idB, toA, bytes32(0), big);
        bytes memory max = new bytes(16_000);
        vm.prank(friend);
        uint256 g = gasleft();
        HUB.send(circuits, idB, toA, bytes32(0), max);
        console.log("send 16000-byte payload gas", g - gasleft());
    }

    function test_keys() public {
        // A contract holder (the engine) cannot publish an encryption key.
        vm.expectRevert(CONTRACT_HOLDER);
        engine.invoke(
            address(HUB), 0, abi.encodeCall(IDeWebHub.publishKey, (circuits, idA, uint8(1), uint16(0), bytes32(uint256(1)), uint64(4)))
        );
        // An EOA holder can (must also be tx.origin).
        vm.prank(friend, friend);
        uint256 g = gasleft();
        HUB.publishKey(circuits, idB, 1, 0, bytes32(uint256(0xabc)), 4); // bit 2 = X Layer in TapeSend's chain table
        console.log("publishKey gas", g - gasleft());
        IDeWebHub.KeyView memory k = HUB.keyFor(circuits, idB);
        assertTrue(k.usable);
        assertTrue(k.opened);
        assertEq(k.current, friend);
        assertEq(k.key, bytes32(uint256(0xabc)));
        assertEq(k.container, address(b));
        // The cabinet container has no usable key, so TapeSend clients cannot encrypt TO it.
        assertFalse(HUB.keyFor(circuits, idA).usable);
    }
}
