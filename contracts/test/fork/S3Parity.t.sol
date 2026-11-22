// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, console} from "forge-std/Test.sol";
import {stdJson} from "forge-std/StdJson.sol";
import {ITapeOutProcessor} from "../../src/interfaces/ITapeOutProcessor.sol";

interface IS3Erc20 {
    function approve(address, uint256) external returns (bool);
}

interface IS3Factory {
    function createCPU(string calldata, string calldata, string calldata, uint256, uint256)
        external
        payable
        returns (address transistors, address circuits);
}

interface IS3Transistors {
    function mint(uint256 id, uint256 amount) external; // nonpayable: paid in BEM
    function balanceOf(address, uint256) external view returns (uint256);
}

/// S3 parity B: tape out the Yosys-compiled reference circuits (compiler/, circuits/lib/) on a fresh processor
/// on an X Layer mainnet fork, then check every fixture row of step() against the reference simulator.
/// Fixtures: contracts/test/fixtures/s3-*.json (compiler/scripts/export-fixtures.ts; rows were cross-checked
/// against the RTL reference and a behavioural model before export). Nothing is broadcast; BEM is dealt on the fork.
///   forge test --fork-url https://rpc.xlayer.tech --match-contract S3ParityTest -vv
contract S3ParityTest is Test {
    using stdJson for string;

    IS3Factory constant FACTORY = IS3Factory(0x1f09DAeFA827f02CBb40967cc91b259763760761);
    IS3Erc20 constant BEM = IS3Erc20(0x60e62Efa9405d6873C5deaBD4E6CC91c25363952);
    address constant DEPLOYER = 0xc3fa98E6e276f840B636fB2D979d2a3F37585938;

    IS3Transistors t;
    ITapeOutProcessor p;

    string[3] names = ["counter", "lfsr16", "score"];

    function setUp() public {
        if (block.chainid != 196) vm.skip(true);
    }

    function _fixture(string memory name) internal view returns (string memory) {
        return vm.readFile(string.concat("test/fixtures/s3-", name, ".json"));
    }

    function test_s3Parity() public {
        console.log("fork block", block.number);
        deal(address(BEM), DEPLOYER, 10e8); // 10 BEM, fork only
        vm.deal(DEPLOYER, 1 ether); // fork only

        uint256 nNand;
        uint256 nLatch;
        string[3] memory js;
        for (uint256 i = 0; i < 3; i++) {
            js[i] = _fixture(names[i]);
            nNand += js[i].readUint(".nNand");
            nLatch += js[i].readUint(".nLatch");
        }

        vm.startPrank(DEPLOYER);
        BEM.approve(address(FACTORY), type(uint256).max);
        (address tr, address circ) =
            FACTORY.createCPU("COIN-OP S3 fork test", "COS3", "S3 parity test processor (fork only)", 1_000_000, 1000);
        t = IS3Transistors(tr);
        p = ITapeOutProcessor(circ);
        BEM.approve(tr, type(uint256).max);
        t.mint(0, nNand);
        t.mint(1, nLatch);

        uint256[3] memory ids;
        for (uint256 i = 0; i < 3; i++) {
            bytes memory nl = js[i].readBytes(".netlist");
            uint32 nIn = uint32(js[i].readUint(".nIn"));
            uint32 nOut = uint32(js[i].readUint(".nOut"));
            uint256 fee = p.TAPEOUT_FEE();
            uint256 g = gasleft();
            ids[i] = p.tapeout{value: fee}(nl, nIn, nOut);
            uint256 used = g - gasleft();
            console.log(string.concat("tapeout ", names[i], ": id"), ids[i], "gas", used);
            console.log("  bytes", nl.length, "gas/byte", used / nl.length);
        }
        vm.stopPrank();
        assertEq(t.balanceOf(DEPLOYER, 0), 0, "all NAND transistors used");
        assertEq(t.balanceOf(DEPLOYER, 1), 0, "all LATCH transistors used");

        for (uint256 i = 0; i < 3; i++) {
            _check(ids[i], names[i], js[i]);
        }
    }

    function _check(uint256 id, string memory name, string memory j) internal view {
        (uint32 nIn, uint32 nOut, uint32 nState, uint32 gates) = p.circuitInfo(id);
        assertEq(uint256(nIn), j.readUint(".nIn"), "nIn");
        assertEq(uint256(nOut), j.readUint(".nOut"), "nOut");
        assertEq(uint256(nState), j.readUint(".nState"), "nState");
        assertEq(uint256(gates), j.readUint(".gates"), "gateCount");
        assertEq(p.netlist(id), j.readBytes(".netlist"), "netlist bytes");

        uint256 n = j.readUint(".nRows");
        uint256 gMin = type(uint256).max;
        uint256 gMax;
        uint256 gSum;
        for (uint256 r = 0; r < n; r++) {
            uint256 used = _row(id, name, j, r);
            if (used < gMin) gMin = used;
            if (used > gMax) gMax = used;
            gSum += used;
        }
        console.log(string.concat(name, ": rows matched"), n, "gates", gates);
        console.log("  step gas min/avg/max", gMin, gSum / n, gMax);
        console.log("  avg step gas per gate", gSum / n / gates);
    }

    /// One fixture row: step(id, state, inputs) must equal (newState, outputs). Returns the gas of the step call.
    function _row(uint256 id, string memory name, string memory j, uint256 r) internal view returns (uint256 used) {
        string memory k = string.concat(".rows[", vm.toString(r), "]");
        bytes memory st = j.readBytes(string.concat(k, ".state"));
        bytes memory inp = j.readBytes(string.concat(k, ".inputs"));
        uint256 g = gasleft();
        (bytes memory ns, bytes memory out) = p.step(id, st, inp);
        used = g - gasleft();
        assertEq(ns, j.readBytes(string.concat(k, ".newState")), string.concat(name, " newState @", vm.toString(r)));
        assertEq(out, j.readBytes(string.concat(k, ".outputs")), string.concat(name, " outputs @", vm.toString(r)));
    }
}
