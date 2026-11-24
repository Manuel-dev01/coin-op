// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {VmSafe} from "forge-std/Vm.sol";
import {stdJson} from "forge-std/StdJson.sol";
import {ITapeOutProcessor} from "../src/interfaces/ITapeOutProcessor.sol";
import {IOpener} from "../src/interfaces/IOpener.sol";
import {IDeWebHub} from "../src/interfaces/IDeWebHub.sol";
import {ISiteRegistry, IDomainBinding} from "../src/interfaces/ISiteRegistry.sol";
import {IERC20Like} from "../src/interfaces/IERC20Like.sol";
import {ITapeOutFactory} from "../src/interfaces/ITapeOutFactory.sol";
import {ReplayVerifier} from "../src/ReplayVerifier.sol";
import {CabinetEngine} from "../src/CabinetEngine.sol";
import {TournamentHub} from "../src/TournamentHub.sol";

interface IFactoryRead is ITapeOutFactory {
    function cpuAt(uint256) external view returns (address);
}

interface IERC20Full is IERC20Like {
    function approve(address, uint256) external returns (bool);
    function allowance(address, address) external view returns (uint256);
}

interface IERC721Send {
    function safeTransferFrom(address from, address to, uint256 id) external;
}

/// Shared guards, printing and the deployments file for script/CoinOp.s.sol.
abstract contract CoinOpBase is Script {
    using stdJson for string;

    IFactoryRead internal constant FACTORY = IFactoryRead(0x1f09DAeFA827f02CBb40967cc91b259763760761);
    IOpener internal constant OPENER = IOpener(0x536adD8F30f03b69f6fbF29d425A816A0dC50106);
    IDeWebHub internal constant TAPESEND = IDeWebHub(0xe61A9C7213a6Aa616C246a2B569e555B417b25ee);
    ISiteRegistry internal constant SITES = ISiteRegistry(0xd6EFb7adCc9c83dC4924Ad56f6a8E4e969b9ADB6);
    IDomainBinding internal constant BINDING = IDomainBinding(0x68809Fd2fb343aA57D0aeB7f33Defe477c9666f9);
    address internal constant USDT0 = 0x779Ded0c9e1022225f8E0630b35a9b54bE713736;
    ITapeOutProcessor internal constant CPU = ITapeOutProcessor(0xf51fb89babe6280b6a6Dc698e38B34909076DC2E);
    uint256 internal constant CPU_NUMBER = 441; // factory.cpuAt index, 0-based (docs/DEPLOY.md A.1)
    address internal constant NATIVE = address(0);
    address internal constant FORGE_DEFAULT_SENDER = 0x1804c8AB1F12E6bbf3894d4083f33e07309d1f38;

    // Cabinets. maxTicks must stay under the cap (docs/CABINETS.md), or a round can outrun what the chip supports.
    uint256 internal constant CARRY_ID = 3;
    uint256 internal constant BITRAIN_ID = 4;
    uint32 internal constant CARRY_MAX_TICKS_CAP = 340;
    uint32 internal constant BITRAIN_MAX_TICKS_CAP = 328;

    // A protocol fee above these stops the stage instead of being paid.
    uint256 internal constant MAX_OPEN_FEE = 0.08 ether;
    uint256 internal constant MAX_FLOAT = 0.05 ether;

    ReplayVerifier internal verifier;
    CabinetEngine internal engine;
    TournamentHub internal hub;
    address internal me;
    uint256 internal startBalance;
    uint256 internal gasTotal;
    uint256 internal valueTotal;

    // ------------------------------------------------------------------ signer and mode

    /// The sender is --sender (with --account, or --unlocked on a fork), or DEPLOYER_PK's address when KEY_FROM_ENV=true.
    /// The key is never printed.
    modifier stage(string memory name) {
        _stageStart(name);
        _;
        _stageEnd();
    }

    function _stageStart(string memory name) internal {
        _guardNetwork();
        me = vm.envOr("KEY_FROM_ENV", false) ? vm.addr(vm.envUint("DEPLOYER_PK")) : msg.sender;
        require(me != FORGE_DEFAULT_SENDER, "pass --sender <address>, or KEY_FROM_ENV=true");
        bool live = _live();
        if (live) {
            require(
                keccak256(bytes(vm.envOr("APPROVED", string("")))) == keccak256(bytes(name)),
                "broadcast refused: set APPROVED=<stage> once the user has approved exactly this stage"
            );
        }
        console.log(string.concat("=== stage ", name, live ? " (BROADCAST) ===" : " (simulation, nothing is sent) ==="));
        console.log("sender", me);
        startBalance = me.balance;
        console.log("sender OKB (wei)", startBalance);
    }

    function _stageEnd() internal {
        uint256 need = valueTotal + gasTotal * block.basefee;
        console.log("--- OKB value sent (wei)", valueTotal);
        console.log("--- approx gas (execution + 21000 + calldata, per tx)", gasTotal);
        console.log("--- approx total OKB needed (wei), at the base fee", need);
        require(startBalance >= need, "sender does not hold enough OKB for this stage");
        _save();
    }

    function _live() internal view returns (bool) {
        return vm.isContext(VmSafe.ForgeContext.ScriptBroadcast) || vm.isContext(VmSafe.ForgeContext.ScriptResume);
    }

    function _guardNetwork() internal view {
        require(block.chainid == 196, "X Layer (196) only");
        require(FACTORY.cpuAt(CPU_NUMBER) == address(CPU) && FACTORY.isCPU(address(CPU)), "unexpected processor");
        require(SITES.opener() == address(OPENER), "unexpected opener");
        require(BINDING.registry() == address(SITES), "unexpected binding");
        require(USDT0.code.length > 0, "USDT0 has no code");
    }

    function _begin() internal {
        if (vm.envOr("KEY_FROM_ENV", false)) vm.startBroadcast(vm.envUint("DEPLOYER_PK"));
        else vm.startBroadcast(me);
    }

    function _end() internal {
        vm.stopBroadcast();
    }

    /// Print one transaction and add it to the totals. `g` = execution gas measured in the simulation.
    function _tx(string memory what, address to, uint256 value, uint256 g, uint256 calldataBytes) internal {
        uint256 total = g + 21_000 + 16 * calldataBytes;
        console.log(string.concat("TX  ", what));
        console.log("    to", to);
        console.log("    value (wei)", value);
        console.log("    approx gas", total);
        gasTotal += total;
        valueTotal += value;
    }

    function _skip(string memory why) internal pure {
        console.log(string.concat("SKIP ", why));
    }

    // ------------------------------------------------------------------ deployments file

    function _file() internal view returns (string memory f) {
        f = vm.envOr("DEPLOYMENTS_FILE", string("script/deployments/196.json"));
    }

    /// Load the three contracts. Reverts unless each has code and they reference each other.
    function _load() internal {
        string memory j = vm.readFile(_file());
        verifier = ReplayVerifier(j.readAddress(".verifier"));
        engine = CabinetEngine(payable(j.readAddress(".engine")));
        hub = TournamentHub(j.readAddress(".hub"));
        require(address(verifier).code.length > 0, "verifier has no code");
        _assertEngine();
        _assertHub();
    }

    function _assertEngine() internal view {
        require(address(engine).code.length > 0, "engine has no code");
        require(address(engine.factory()) == address(FACTORY), "engine.factory");
        require(address(engine.opener()) == address(OPENER), "engine.opener");
        require(address(engine.tapeSend()) == address(TAPESEND), "engine.tapeSend");
        require(address(engine.siteRegistry()) == address(SITES), "engine.siteRegistry");
        require(address(engine.domainBinding()) == address(BINDING), "engine.domainBinding");
    }

    function _assertHub() internal view {
        require(address(hub).code.length > 0, "hub has no code");
        require(address(hub.engine()) == address(engine), "hub.engine");
        require(address(hub.verifier()) == address(verifier), "hub.verifier");
        require(hub.tokenAllowed(USDT0), "USDT0 not allowed");
    }

    function _wired() internal view {
        require(engine.hub() == address(hub), "engine.hub is not our hub: run wire() first");
    }

    /// Rebuild the file from what the (simulated) chain says. A dry run writes <file>.dry-run.json, never the real file.
    function _save() internal {
        if (address(engine) == address(0) || address(hub) == address(0)) return;
        string memory o = string.concat(
            "{\n", _kv("chainId", vm.toString(block.chainid), false), _kv("block", vm.toString(block.number), false)
        );
        o = string.concat(
            o, _kv("processor", vm.toString(address(CPU)), true), _kv("processorNumber", vm.toString(CPU_NUMBER), false)
        );
        o = string.concat(
            o,
            _kv("verifier", vm.toString(address(verifier)), true),
            _kv("engine", vm.toString(address(engine)), true),
            _kv("hub", vm.toString(address(hub)), true)
        );
        o = string.concat(
            o,
            _kv("engineHub", vm.toString(engine.hub()), true),
            _kv("engineAdmin", vm.toString(engine.admin()), true),
            _kv("hubAdmin", vm.toString(hub.admin()), true),
            _kv("platform", vm.toString(hub.platform()), true)
        );
        o = string.concat(
            o,
            _kv("okbPoolsAllowed", hub.tokenAllowed(NATIVE) ? "true" : "false", false),
            _kv("engineFloatWei", vm.toString(address(engine).balance), true),
            _kv("tournamentCount", vm.toString(hub.tournamentCount()), false),
            "  \"cabinets\": ["
        );
        for (uint256 i = 1; i <= engine.cabinetCount(); i++) {
            o = string.concat(o, i == 1 ? "\n    " : ",\n    ", _cabinetJson(i));
        }
        o = string.concat(o, "\n  ]\n}\n");
        string memory f = _live() || vm.envOr("SAVE_REAL", false) ? _file() : string.concat(_file(), ".dry-run.json");
        try vm.writeFile(f, o) {
            console.log("wrote", f);
        } catch {
            console.log("could not write the deployments file (set FOUNDRY_FS_PERMISSIONS, docs/DEPLOY.md). Contents:");
            console.log(o);
        }
    }

    function _kv(string memory k, string memory v, bool quoted) internal pure returns (string memory) {
        string memory q = quoted ? "\"" : "";
        return string.concat("  \"", k, "\": ", q, v, q, ",\n");
    }

    function _cabinetJson(uint256 i) internal view returns (string memory s) {
        CabinetEngine.Cabinet memory c = engine.cabinet(i);
        s = string.concat("{\"cabinetId\": ", vm.toString(i), ", \"circuitId\": ", vm.toString(c.circuitId));
        s = string.concat(s, ", \"container\": \"", vm.toString(c.container), "\", \"creator\": \"");
        s = string.concat(s, vm.toString(c.creator), "\", \"maxTicks\": ", vm.toString(uint256(c.maxTicks)));
        s = string.concat(s, ", \"tickHz\": ", vm.toString(uint256(c.tickHz)), ", \"stepGas\": ");
        s = string.concat(s, vm.toString(uint256(c.stepGas)), ", \"siteName\": \"", c.siteName, "\"}");
    }

    // ------------------------------------------------------------------ cabinets

    function _siteName(uint256 circuitId) internal pure returns (string memory) {
        return string.concat(vm.toString(circuitId), ".2.", vm.toString(CPU_NUMBER), ".tape");
    }

    /// The circuit on-chain must be, byte for byte, the fixture the parity tests ran on.
    function _assertCircuit(uint256 circuitId) internal view returns (uint32 cap) {
        string memory f;
        if (circuitId == CARRY_ID) (f, cap) = ("test/fixtures/cab-carry.json", CARRY_MAX_TICKS_CAP);
        else if (circuitId == BITRAIN_ID) (f, cap) = ("test/fixtures/cab-bitrain.json", BITRAIN_MAX_TICKS_CAP);
        else revert("unknown cabinet circuit: expected 3 (CARRY) or 4 (BIT RAIN)");
        require(
            keccak256(CPU.netlist(circuitId)) == keccak256(vm.readFile(f).readBytes(".netlist")), "netlist != fixture"
        );
        (uint32 nIn, uint32 nOut,,) = CPU.circuitInfo(circuitId);
        require(nIn == 21 && nOut == 86, "not CAB-1");
    }
}
