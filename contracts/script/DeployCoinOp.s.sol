// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {VmSafe} from "forge-std/Vm.sol";
import {ITapeOutFactory} from "../src/interfaces/ITapeOutFactory.sol";
import {IOpener} from "../src/interfaces/IOpener.sol";
import {IDeWebHub} from "../src/interfaces/IDeWebHub.sol";
import {ISiteRegistry, IDomainBinding} from "../src/interfaces/ISiteRegistry.sol";
import {ReplayVerifier} from "../src/ReplayVerifier.sol";
import {CabinetEngine} from "../src/CabinetEngine.sol";
import {TournamentHub} from "../src/TournamentHub.sol";

/// SUPERSEDED by script/CoinOp.s.sol (staged, guarded; docs/DEPLOY.md). Kept as a one-command simulation; it refuses to
/// broadcast.
///
/// Deploys ReplayVerifier, CabinetEngine and TournamentHub and wires engine.setHub (one-shot).
/// This script never reads a private key: the signer comes from the CLI (--account / --ledger / --sender).
///
/// Dry run (simulation only, nothing sent):
///   ADMIN=0x... PLATFORM=0x... forge script script/DeployCoinOp.s.sol --fork-url https://rpc.xlayer.tech \
///     --sender 0xc3fa98E6e276f840B636fB2D979d2a3F37585938
contract DeployCoinOp is Script {
    address constant FACTORY = 0x1f09DAeFA827f02CBb40967cc91b259763760761;
    address constant OPENER = 0x536adD8F30f03b69f6fbF29d425A816A0dC50106;
    address constant TAPESEND = 0xe61A9C7213a6Aa616C246a2B569e555B417b25ee;
    address constant SITE_REGISTRY = 0xd6EFb7adCc9c83dC4924Ad56f6a8E4e969b9ADB6;
    address constant DOMAIN_BINDING = 0x68809Fd2fb343aA57D0aeB7f33Defe477c9666f9;
    address constant USDT0 = 0x779Ded0c9e1022225f8E0630b35a9b54bE713736;

    function run() external returns (ReplayVerifier verifier, CabinetEngine engine, TournamentHub hub) {
        require(block.chainid == 196, "X Layer only");
        require(!vm.isContext(VmSafe.ForgeContext.ScriptBroadcast), "use script/CoinOp.s.sol");
        address admin = vm.envAddress("ADMIN");
        address platform = vm.envAddress("PLATFORM");

        vm.startBroadcast();
        verifier = new ReplayVerifier();
        engine = new CabinetEngine(
            admin,
            ITapeOutFactory(FACTORY),
            IOpener(OPENER),
            IDeWebHub(TAPESEND),
            ISiteRegistry(SITE_REGISTRY),
            IDomainBinding(DOMAIN_BINDING)
        );
        address[] memory tokens = new address[](1);
        tokens[0] = USDT0; // native OKB pools can be allowed later via queueToken(address(0), true)
        hub = new TournamentHub(engine, verifier, admin, platform, tokens);
        if (admin == msg.sender) engine.setHub(address(hub));
        vm.stopBroadcast();

        console.log("ReplayVerifier", address(verifier));
        console.log("CabinetEngine ", address(engine));
        console.log("TournamentHub ", address(hub));
        if (admin != msg.sender) console.log("ADMIN must now call engine.setHub(hub) once");
    }
}
