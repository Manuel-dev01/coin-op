// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, console} from "forge-std/Test.sol";
import {ChallengeRelay} from "../../src/ChallengeRelay.sol";
import {IDeWebHub} from "../../src/interfaces/IDeWebHub.sol";

interface IERC721Owner {
    function ownerOf(uint256) external view returns (address);
}

/// A ghost challenge request on ChallengeRelay, then the relayer's delivery: hub.send from the REAL lobby container
/// (circuit #1 on the COIN-OP processor, opened on mainnet in block 77,214,706) by its real holder (pranked; no key).
/// forge test --fork-url https://rpc.xlayer.tech --fork-block-number 77248226 --match-contract ChallengeRelayForkTest -vv
contract ChallengeRelayForkTest is Test {
    IDeWebHub constant HUB = IDeWebHub(0xe61A9C7213a6Aa616C246a2B569e555B417b25ee);
    address constant PROCESSOR = 0xf51fb89babe6280b6a6Dc698e38B34909076DC2E;
    uint256 constant LOBBY_ID = 1;
    address constant LOBBY = 0x996907b94e58d33C469Fc6ac572C0a212D06b507;
    address constant DEPLOYER = 0xc3fa98E6e276f840B636fB2D979d2a3F37585938;

    ChallengeRelay relay;
    address player = makeAddr("player");
    address friend = makeAddr("friend");

    function setUp() public {
        if (block.chainid != 196) vm.skip(true);
        relay = new ChallengeRelay();
    }

    function endpoint(address a) internal pure returns (bytes32) {
        return bytes32((uint256(196) << 160) | uint256(uint160(a)));
    }

    /// TAP-10 v2 public message: "TS" · 0x02 · 0x00 · UTF-8 JSON {v, kind, subject, body}.
    function publicMessage(string memory subject, string memory body) internal pure returns (bytes memory) {
        return bytes.concat(
            hex"54530200", bytes('{"v":1,"kind":"message","subject":"'), bytes(subject), bytes('","body":"'), bytes(body), bytes('"}')
        );
    }

    function test_lobbyState() public view {
        assertEq(IERC721Owner(PROCESSOR).ownerOf(LOBBY_ID), DEPLOYER, "lobby holder is the deployer EOA");
        assertEq(HUB.accountOf(PROCESSOR, LOBBY_ID), LOBBY, "hub derives the lobby container");
        assertEq(HUB.endpointOf(friend), endpoint(friend), "endpoint encoding");
    }

    function test_requestThenRelayFromLobby() public {
        bytes memory blob = hex"0112340004" hex"2104"; // seed 0x1234, 4 ticks
        vm.prank(player);
        uint256 id = relay.request(friend, 4, blob);
        assertEq(id, 1);

        bytes memory payload = publicMessage(
            unicode"COIN-OP ghost challenge · 幽灵挑战",
            unicode"COIN-OP ghost challenge from 0x...: beat 3 on BIT RAIN -> https://1-2-441.tapekit.org/#/ghost/4/ARI0AAQhBA"
        );
        bytes32 to = endpoint(friend);
        bytes32 ref = bytes32(id);
        uint256 out0 = HUB.outboxCount(LOBBY);

        vm.prank(DEPLOYER, DEPLOYER);
        uint256 g = gasleft();
        uint256 idx = HUB.send(PROCESSOR, LOBBY_ID, to, ref, payload);
        console.log("hub.send from the lobby, first message to a new endpoint: gas", g - gasleft(), "payload bytes", payload.length);
        assertEq(idx, 0);

        IDeWebHub.Entry memory e = HUB.inboxAt(to, 0);
        assertEq(e.from, LOBBY, "inbox shows the LOBBY CONTAINER as sender");
        assertEq(e.digest, HUB.digestOf(ref, payload));
        assertEq(e.digest, keccak256(abi.encodePacked(ref, keccak256(payload))));
        assertEq(HUB.outboxCount(LOBBY), out0 + 1);
        IDeWebHub.OutEntry[] memory out = HUB.outboxPage(LOBBY, out0, 1);
        assertEq(out[0].to, to);
        assertEq(out[0].digest, e.digest, "outbox digest: the relayer's dedupe key");

        // A second message (a receipt) to the same endpoint, warm storage.
        bytes memory receipt = publicMessage(unicode"COIN-OP receipt · 收据", "COIN-OP receipt: paid 50 USDT0 to 0x...");
        vm.prank(DEPLOYER, DEPLOYER);
        g = gasleft();
        HUB.send(PROCESSOR, LOBBY_ID, to, keccak256("receipt"), receipt);
        console.log("hub.send, second message to the same endpoint: gas", g - gasleft(), "payload bytes", receipt.length);
        assertEq(HUB.inboxCount(to), 2);
    }

    function test_onlyTheHolderSendsAsLobby() public {
        vm.prank(player, player);
        vm.expectRevert(bytes4(keccak256("NotHolder()")));
        HUB.send(PROCESSOR, LOBBY_ID, endpoint(friend), bytes32(0), hex"54530200");
        // The relay contract itself has no path to the hub.
        vm.prank(address(relay));
        vm.expectRevert(bytes4(keccak256("NotHolder()")));
        HUB.send(PROCESSOR, LOBBY_ID, endpoint(friend), bytes32(0), hex"54530200");
    }

    function test_deployGas() public {
        uint256 g = gasleft();
        new ChallengeRelay();
        console.log("ChallengeRelay deploy gas (in-test, excl. tx base)", g - gasleft());
    }
}
