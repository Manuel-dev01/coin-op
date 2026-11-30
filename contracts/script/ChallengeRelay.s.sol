// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {VmSafe} from "forge-std/Vm.sol";
import {ChallengeRelay} from "../src/ChallengeRelay.sol";

/// Deploy ChallengeRelay (docs/TAPESEND.md). One transaction, gas only, no value. Run from contracts/:
///
///   export FOUNDRY_CONFIG=script/foundry.deploy.toml
///   forge script script/ChallengeRelay.s.sol --sig "deploy()" --rpc-url $XLAYER_RPC --sender $DEPLOYER     # simulate
///   ... plus --broadcast, KEY_FROM_ENV=true and APPROVED=challenge-relay: ONLY after the user approved this stage
///
/// The contract has no owner, no admin and holds no funds, so the deployer keeps no powers over it.
/// Records script/deployments/challenge-relay-196.json.
contract DeployChallengeRelay is Script {
    address constant FORGE_DEFAULT_SENDER = 0x1804c8AB1F12E6bbf3894d4083f33e07309d1f38;
    string constant STAGE = "challenge-relay";
    string constant FILE = "script/deployments/challenge-relay-196.json";

    function deploy() external {
        require(block.chainid == 196, "X Layer (196) only");
        bool keyFromEnv = vm.envOr("KEY_FROM_ENV", false);
        address me = keyFromEnv ? vm.addr(vm.envUint("DEPLOYER_PK")) : msg.sender;
        require(me != FORGE_DEFAULT_SENDER, "pass --sender <address>, or KEY_FROM_ENV=true");
        bool live = vm.isContext(VmSafe.ForgeContext.ScriptBroadcast) || vm.isContext(VmSafe.ForgeContext.ScriptResume);
        if (live) {
            require(
                keccak256(bytes(vm.envOr("APPROVED", string("")))) == keccak256(bytes(STAGE)),
                "broadcast refused: set APPROVED=challenge-relay once the user has approved exactly this stage"
            );
        }
        console.log(string.concat("=== stage ", STAGE, live ? " (BROADCAST) ===" : " (simulation, nothing is sent) ==="));
        console.log("sender", me);
        console.log("sender OKB (wei)", me.balance);

        if (keyFromEnv) vm.startBroadcast(vm.envUint("DEPLOYER_PK"));
        else vm.startBroadcast(me);
        uint256 g = gasleft();
        ChallengeRelay relay = new ChallengeRelay();
        uint256 used = g - gasleft();
        vm.stopBroadcast();

        uint256 total = used + 53_000 + 16 * type(ChallengeRelay).creationCode.length; // create base + calldata (upper bound)
        console.log("TX  deploy ChallengeRelay at", address(relay));
        console.log("    approx gas", total);
        console.log("    approx OKB (wei) at the base fee", total * block.basefee);
        require(relay.count() == 0 && relay.maxBlobLength() == 140, "unexpected relay");

        if (live) {
            vm.writeFile(
                FILE,
                string.concat(
                    '{\n  "chainId": 196,\n  "challengeRelay": "', vm.toString(address(relay)), '",\n  "deployer": "',
                    vm.toString(me), '",\n  "block": ', vm.toString(block.number), "\n}\n"
                )
            );
        }
    }
}
