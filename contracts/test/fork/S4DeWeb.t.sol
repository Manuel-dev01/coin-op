// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {console} from "forge-std/Test.sol";
import {S4Fixture} from "../mocks/S4Fixture.sol";
import {IContainer} from "../../src/interfaces/IContainer.sol";
import {ISiteRegistry, IDomainBinding} from "../../src/interfaces/ISiteRegistry.sol";

/// S4 part 2: publish a hello-world DeWEB site for an engine-owned container on an X Layer fork, read it back, and
/// activate its on-chain name. Nothing is broadcast.
/// forge test --fork-url https://rpc.xlayer.tech --match-contract S4DeWebTest -vv
contract S4DeWebTest is S4Fixture {
    ISiteRegistry constant SR = ISiteRegistry(0xd6EFb7adCc9c83dC4924Ad56f6a8E4e969b9ADB6);
    IDomainBinding constant DB = IDomainBinding(0x68809Fd2fb343aA57D0aeB7f33Defe477c9666f9);
    bytes32 constant IMPL_SLOT = 0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc;

    bytes constant HELLO =
        '<!doctype html><html lang="en"><meta charset="utf-8"><title>COIN-OP</title><body><h1>COIN-OP: hello from X Layer</h1></body></html>';

    uint256 id;
    IContainer c;
    address stranger = makeAddr("stranger");

    function setUp() public {
        _forkOnly();
        uint256[] memory ids = _createProcessor(1);
        id = ids[0];
        _deployEngine();
        _giveToEngine(id);
        c = _openViaEngine(id);
    }

    function test_pinnedImplementations() public view {
        assertEq(address(uint160(uint256(vm.load(address(SR), IMPL_SLOT)))), 0xa85c4143d1D4A77f54b8e4ecC9E6D1418Afea45f);
        assertEq(address(uint160(uint256(vm.load(address(DB), IMPL_SLOT)))), 0x5eBF29b80789e548907C707530C3C7607C4347Df);
        assertEq(SR.CHUNK_MAX(), 24_000);
        assertEq(SR.CHUNKS_MAX(), 350);
        assertEq(SR.OPERATOR_TTL_MAX(), 30 days);
        assertEq(SR.opener(), address(OPENER));
        assertEq(DB.registry(), address(SR));
        assertEq(DB.monthlyFee(), 0, "X Layer monthly fee is 0 at the pinned block");
    }

    function _put(bytes memory data, string memory path) internal returns (uint256 gasUsed) {
        bytes memory cd = abi.encodeCall(
            ISiteRegistry.putFile, (address(c), path, "text/html; charset=utf-8", sha256(data), data)
        );
        uint256 g = gasleft();
        engine.invoke(address(SR), 0, cd);
        gasUsed = g - gasleft();
    }

    function test_helloWorldPublishedByHolder() public {
        assertTrue(SR.isOpenedContainer(address(c)));
        assertTrue(SR.canEdit(address(c), address(engine)), "holder (engine contract) can edit");
        assertFalse(SR.canEdit(address(c), stranger));
        // Surprise: the container itself is also an editor (it is its own valid signer), so putFile through
        // container.execute works too (but costs EXEC_FEE). See test_strangerAndContainerCannotWrite.
        assertTrue(SR.canEdit(address(c), address(c)), "the container itself is an editor");

        uint256 gasUsed = _put(HELLO, "index.html");
        console.log("putFile hello-world gas (bytes)", gasUsed, HELLO.length);

        (uint32 size, string memory ct, bytes32 h, uint40 updatedAt, uint256 chunks) = SR.fileInfo(address(c), "index.html");
        assertEq(size, HELLO.length);
        assertEq(ct, "text/html; charset=utf-8");
        assertEq(h, sha256(HELLO));
        assertEq(updatedAt, block.timestamp);
        assertEq(chunks, 1);
        bytes memory back = SR.read(address(c), "index.html");
        assertEq(back, HELLO);
        assertEq(sha256(back), h, "sha256 of the bytes read back matches the declared hash");
        assertEq(SR.readRange(address(c), "index.html", 0, 15), bytes("<!doctype html>"));
        assertEq(SR.pathCount(address(c)), 1);
        assertEq(SR.paths(address(c))[0], "index.html");

        uint256 g = gasleft();
        engine.invoke(address(SR), 0, abi.encodeCall(ISiteRegistry.setFallback, (address(c), "index.html")));
        console.log("setFallback gas", g - gasleft());
        assertEq(SR.fallbackPath(address(c)), "index.html");
    }

    function test_strangerCannotWriteContainerCan() public {
        bytes memory cd = abi.encodeCall(ISiteRegistry.putFile, (address(c), "index.html", "text/html", sha256(HELLO), HELLO));
        vm.prank(stranger);
        (bool ok,) = address(SR).call(cd);
        assertFalse(ok, "stranger cannot write");

        // Through the container's execute (msg.sender = container): record whether the registry accepts it.
        vm.deal(address(this), 1 ether);
        uint256 fee = c.EXEC_FEE();
        uint256 g = gasleft();
        engine.exec{value: fee}(address(c), address(SR), 0, cd, 0);
        console.log("putFile hello-world via container.execute gas (+ EXEC_FEE)", g - gasleft());
        assertEq(SR.read(address(c), "index.html"), HELLO);
    }

    function test_operatorCanPublish() public {
        address hot = makeAddr("hotWallet");
        uint256 g = gasleft();
        engine.invoke(address(SR), 0, abi.encodeCall(ISiteRegistry.setOperator, (address(c), hot, 7 days)));
        console.log("setOperator gas", g - gasleft());
        assertTrue(SR.canEdit(address(c), hot));
        assertEq(SR.operatorOf(address(c)), hot);
        console.log("operatorUntil", SR.operatorUntil(address(c)), "now", block.timestamp);

        bytes32 h = sha256(HELLO); // precompile call: compute before prank
        vm.prank(hot);
        SR.putFile(address(c), "index.html", "text/html", h, HELLO);
        assertEq(SR.read(address(c), "index.html"), HELLO);

        vm.warp(block.timestamp + 7 days + 1);
        assertFalse(SR.canEdit(address(c), hot), "operator expires");

        vm.expectRevert();
        engine.invoke(address(SR), 0, abi.encodeCall(ISiteRegistry.setOperator, (address(c), hot, 31 days)));
    }

    /// Gas per KB: one full 24,000-byte chunk via putFile, then appendChunk.
    function test_gasPerKB() public {
        bytes memory chunk = new bytes(24_000);
        for (uint256 i = 0; i < chunk.length; i++) {
            chunk[i] = bytes1(uint8(65 + (i % 26)));
        }
        bytes memory full = bytes.concat(chunk, chunk);
        bytes memory cd =
            abi.encodeCall(ISiteRegistry.putFile, (address(c), "big.js", "text/javascript", sha256(full), chunk));
        uint256 g = gasleft();
        engine.invoke(address(SR), 0, cd);
        uint256 g1 = g - gasleft();
        g = gasleft();
        engine.invoke(address(SR), 0, abi.encodeCall(ISiteRegistry.appendChunk, (address(c), "big.js", 1, chunk)));
        uint256 g2 = g - gasleft();
        console.log("putFile 24000 B gas", g1);
        console.log("appendChunk 24000 B gas", g2);
        console.log("gas per KB (append)", g2 * 1024 / 24_000);
        (uint32 size,, bytes32 h,, uint256 chunks) = SR.fileInfo(address(c), "big.js");
        assertEq(size, 48_000);
        assertEq(chunks, 2);
        bytes memory back = SR.read(address(c), "big.js");
        assertEq(sha256(back), h);
        assertEq(back, full);

        // Wrong expectIndex is rejected (no duplicate appends).
        vm.expectRevert();
        engine.invoke(address(SR), 0, abi.encodeCall(ISiteRegistry.appendChunk, (address(c), "big.js", 1, chunk)));
        // Over CHUNK_MAX is rejected.
        bytes memory tooBig = new bytes(24_001);
        vm.expectRevert();
        engine.invoke(
            address(SR), 0, abi.encodeCall(ISiteRegistry.putFile, (address(c), "x", "text/plain", bytes32(0), tooBig))
        );
    }

    /// Activation: bind the canonical on-chain name `<#ID>.2.<processor number>.tape` for the container.
    function test_activateName() public {
        string memory name = string.concat(vm.toString(id), ".2.", vm.toString(cpuNumber), ".tape");
        console.log("on-chain name", name);
        console.log("gateway URL  https://", string.concat(vm.toString(id), "-2-", vm.toString(cpuNumber), ".tapekit.org/"));
        assertFalse(DB.isContainerLive(address(c)));
        assertFalse(DB.isLive(name, address(c)));

        // A stranger cannot bind for our container.
        vm.prank(stranger);
        vm.expectRevert();
        DB.bind(name, address(c), 1);

        uint256 fee = DB.monthlyFee();
        uint256 g = gasleft();
        engine.invoke(address(DB), 0, abi.encodeCall(IDomainBinding.bind, (name, address(c), 120)));
        console.log("bind 120 months gas, fee wei", g - gasleft(), fee * 120);
        assertTrue(DB.isLive(name, address(c)));
        assertTrue(DB.isContainerLive(address(c)));
        console.log("containerPaidUntil", DB.containerPaidUntil(address(c)), "now", block.timestamp);
        assertEq(DB.paidUntil(keccak256(bytes(name)), address(c)), DB.containerPaidUntil(address(c)));

        // Beyond MAX_AHEAD is rejected.
        vm.expectRevert();
        engine.invoke(address(DB), 0, abi.encodeCall(IDomainBinding.bind, (name, address(c), 1)));
    }
}
