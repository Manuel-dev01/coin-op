// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, console} from "forge-std/Test.sol";
import {ChallengeRelay} from "../../src/ChallengeRelay.sol";

contract ChallengeRelayTest is Test {
    ChallengeRelay relay;
    address player = makeAddr("player");
    address friend = makeAddr("friend");

    event ChallengeRequested(
        uint256 indexed id, address indexed from, address indexed to, uint16 cabinetId, bytes replayBlob
    );

    function setUp() public {
        relay = new ChallengeRelay();
    }

    /// version 1 · seed BE · nTicks BE · ceil(n/2) bytes of `fill` (odd n: last byte's high nibble zero).
    function blob(uint16 seed, uint16 nTicks, uint8 fill) internal pure returns (bytes memory b) {
        uint256 len = (uint256(nTicks) + 1) / 2;
        b = new bytes(5 + len);
        b[0] = 0x01;
        b[1] = bytes1(uint8(seed >> 8));
        b[2] = bytes1(uint8(seed));
        b[3] = bytes1(uint8(nTicks >> 8));
        b[4] = bytes1(uint8(nTicks));
        for (uint256 i = 0; i < len; i++) b[5 + i] = bytes1(fill);
        if (nTicks & 1 == 1 && len > 0) b[4 + len] = bytes1(fill & 0x0f);
    }

    function test_requestEmitsAndCounts() public {
        bytes memory b = blob(0x1234, 270, 0x21);
        assertEq(b.length, 140);
        assertEq(relay.maxBlobLength(), 140);
        vm.expectEmit(true, true, true, true, address(relay));
        emit ChallengeRequested(1, player, friend, 4, b);
        vm.prank(player);
        uint256 g = gasleft();
        uint256 id = relay.request(friend, 4, b);
        console.log("request gas (first, 270 ticks, 140 B), excl. tx base and calldata", g - gasleft());
        assertEq(id, 1);
        assertEq(relay.count(), 1);
        assertEq(relay.blockOf(1), block.number);

        vm.roll(block.number + 5);
        vm.prank(friend);
        g = gasleft();
        assertEq(relay.request(player, 3, blob(7, 1, 0x04)), 2);
        console.log("request gas (second, 1 tick)", g - gasleft());
        assertEq(relay.blockOf(2), block.number);
        assertEq(relay.blockOf(1), block.number - 5);
    }

    function test_rejectsZeroRecipientAndCabinet() public {
        vm.expectRevert(ChallengeRelay.ZeroRecipient.selector);
        relay.request(address(0), 4, blob(1, 10, 0));
        vm.expectRevert(ChallengeRelay.BadCabinet.selector);
        relay.request(friend, 0, blob(1, 10, 0));
    }

    function test_rejectsBadBlobs() public {
        bytes memory b = blob(1, 10, 0);
        b[0] = 0x02; // unknown version
        vm.expectRevert(ChallengeRelay.BadBlob.selector);
        relay.request(friend, 4, b);

        vm.expectRevert(ChallengeRelay.BadBlob.selector);
        relay.request(friend, 4, hex"01000100"); // shorter than the header

        vm.expectRevert(ChallengeRelay.BadBlob.selector);
        relay.request(friend, 4, blob(1, 0, 0)); // zero ticks

        vm.expectRevert(ChallengeRelay.BadBlob.selector);
        relay.request(friend, 4, blob(1, 271, 0)); // longer than any CAB-1 round

        bytes memory shortLog = blob(1, 10, 0);
        shortLog[4] = bytes1(uint8(12)); // header says 12 ticks, 5 bytes of log
        vm.expectRevert(ChallengeRelay.BadBlob.selector);
        relay.request(friend, 4, shortLog);

        bytes memory longer = bytes.concat(blob(1, 10, 0), hex"00"); // trailing byte
        vm.expectRevert(ChallengeRelay.BadBlob.selector);
        relay.request(friend, 4, longer);

        bytes memory pad = blob(1, 11, 0);
        pad[pad.length - 1] = 0x10; // odd tick count: the padding nibble must be zero
        vm.expectRevert(ChallengeRelay.BadBlob.selector);
        relay.request(friend, 4, pad);
        assertEq(relay.count(), 0);
    }

    function test_noValue() public {
        vm.deal(player, 1 ether);
        vm.prank(player);
        (bool ok,) = address(relay).call{value: 1}(abi.encodeCall(ChallengeRelay.request, (friend, 4, blob(1, 2, 0))));
        assertFalse(ok, "nonpayable");
        (ok,) = address(relay).call{value: 1}("");
        assertFalse(ok, "no receive");
        assertEq(address(relay).balance, 0);
    }

    function testFuzz_validBlobsAccepted(uint16 seed, uint16 nTicks, uint8 fill, address to, uint16 cab) public {
        nTicks = uint16(bound(nTicks, 1, 270));
        vm.assume(to != address(0) && cab != 0);
        uint256 id = relay.request(to, cab, blob(seed, nTicks, fill));
        assertEq(id, relay.count());
    }
}
