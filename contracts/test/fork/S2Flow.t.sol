// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, console} from "forge-std/Test.sol";
import {stdJson} from "forge-std/StdJson.sol";
import {ITapeOutProcessor} from "../../src/interfaces/ITapeOutProcessor.sol";

interface IERC20 {
    function approve(address, uint256) external returns (bool);
    function balanceOf(address) external view returns (uint256);
}

interface IFactory {
    function createCPU(string calldata, string calldata, string calldata, uint256, uint256)
        external
        payable
        returns (address transistors, address circuits);
    function deployFee() external view returns (uint256);
    function protocolFee() external view returns (uint256);
    function isCPU(address) external view returns (bool);
}

interface ITransistors {
    function mint(uint256 id, uint256 amount) external; // nonpayable: paid in BEM
    function balanceOf(address, uint256) external view returns (uint256);
    function mintPrice() external view returns (uint256);
    function supplyCap() external view returns (uint256);
    function minted() external view returns (uint256);
    function creator() external view returns (address);
    function owed(address) external view returns (uint256);
}

/// S2 dry run on a mainnet fork. Nothing here is broadcast. BEM is dealt to the deployer on the fork only.
/// forge test --fork-url https://rpc.xlayer.tech --match-contract S2FlowTest -vv
contract S2FlowTest is Test {
    using stdJson for string;

    IFactory constant FACTORY = IFactory(0x1f09DAeFA827f02CBb40967cc91b259763760761);
    IERC20 constant BEM = IERC20(0x60e62Efa9405d6873C5deaBD4E6CC91c25363952);
    address constant DEPLOYER = 0xc3fa98E6e276f840B636fB2D979d2a3F37585938;

    // Proposed issuance terms (need user approval before mainnet).
    uint256 constant SUPPLY = 1_000_000;
    uint256 constant MINT_PRICE = 1000; // BEM base units (8 dp) per transistor = 0.00001 BEM; factory cap is 1e12

    function setUp() public {
        if (block.chainid != 196) vm.skip(true);
    }

    string json;
    ITransistors t;
    ITapeOutProcessor p;
    uint256 okb0;
    uint256 bem0;

    function _step(uint256 id, string memory key) internal view {
        for (uint256 i = 0; i < 20; i++) {
            string memory k = string.concat(".", key, ".steps[", vm.toString(i), "]");
            (bytes memory ns, bytes memory out) =
                p.step(id, json.readBytes(string.concat(k, ".state")), json.readBytes(string.concat(k, ".inputs")));
            assertEq(ns, json.readBytes(string.concat(k, ".newState")), string.concat(key, " newState @", vm.toString(i)));
            assertEq(out, json.readBytes(string.concat(k, ".outputs")), string.concat(key, " outputs @", vm.toString(i)));
        }
    }

    function _create() internal {
        console.log("deployFee (BEM units)", FACTORY.deployFee());
        console.log("protocolFee", FACTORY.protocolFee());
        BEM.approve(address(FACTORY), type(uint256).max);
        uint256 g = gasleft();
        (address tr, address circ) =
            FACTORY.createCPU("COIN-OP", "COINOP", "COIN-OP arcade: every machine is a chip.", SUPPLY, MINT_PRICE);
        console.log("createCPU gas", g - gasleft());
        console.log("circuits", circ);
        console.log("transistors", tr);
        assertTrue(FACTORY.isCPU(circ));
        console.log("after createCPU: OKB spent", okb0 - DEPLOYER.balance, "BEM spent", bem0 - BEM.balanceOf(DEPLOYER));
        t = ITransistors(tr);
        p = ITapeOutProcessor(circ);
        assertEq(t.mintPrice(), MINT_PRICE);
        assertEq(t.supplyCap(), SUPPLY);
        assertEq(t.creator(), DEPLOYER);
    }

    function _mint(uint256 nNand, uint256 nLatch) internal {
        BEM.approve(address(t), type(uint256).max);
        uint256 okb1 = DEPLOYER.balance;
        uint256 bem1 = BEM.balanceOf(DEPLOYER);
        uint256 g = gasleft();
        t.mint(0, nNand);
        t.mint(1, nLatch);
        console.log("2x mint gas", g - gasleft());
        console.log("mint: OKB spent", okb1 - DEPLOYER.balance, "BEM spent", bem1 - BEM.balanceOf(DEPLOYER));
        console.log("creator owed (BEM units)", t.owed(DEPLOYER));
        assertEq(t.balanceOf(DEPLOYER, 0), nNand);
        assertEq(t.balanceOf(DEPLOYER, 1), nLatch);
    }

    function _tapeout(string memory key, uint32 nIn, uint32 nOut) internal returns (uint256 id) {
        uint256 okb = DEPLOYER.balance;
        uint256 g = gasleft();
        id = p.tapeout{value: p.TAPEOUT_FEE()}(json.readBytes(string.concat(".", key, ".netlist")), nIn, nOut);
        console.log(string.concat("tapeout ", key, " gas"), g - gasleft(), "id", id);
        console.log("  OKB spent", okb - DEPLOYER.balance);
        console.log("  NAND left", t.balanceOf(DEPLOYER, 0), "LATCH left", t.balanceOf(DEPLOYER, 1));
    }

    function test_fullS2Flow() public {
        json = vm.readFile("test/fixtures/s2-spikes.json");
        deal(address(BEM), DEPLOYER, 10e8); // 10 BEM, fork only
        vm.deal(DEPLOYER, 0.375 ether); // mirrors the real funded balance
        okb0 = DEPLOYER.balance;
        bem0 = BEM.balanceOf(DEPLOYER);

        vm.startPrank(DEPLOYER);
        _create();
        _mint(200, 40);
        uint256 idC = _tapeout("counter4", 1, 4);
        uint256 idL = _tapeout("lfsr16", 17, 16);
        vm.stopPrank();

        (uint32 nIn, uint32 nOut, uint32 nState, uint32 gates) = p.circuitInfo(idC);
        assertEq(abi.encode(nIn, nOut, nState, gates), abi.encode(uint32(1), uint32(4), uint32(4), uint32(34)));
        (nIn, nOut, nState, gates) = p.circuitInfo(idL);
        assertEq(abi.encode(nIn, nOut, nState, gates), abi.encode(uint32(17), uint32(16), uint32(16), uint32(124)));
        assertEq(p.netlist(idC), json.readBytes(".counter4.netlist"));
        assertEq(p.ownerOf(idC), DEPLOYER);

        _step(idC, "counter4");
        _step(idL, "lfsr16");
        uint256 g = gasleft();
        p.step(idL, hex"0000", hex"000000");
        console.log("step lfsr16 gas (view)", g - gasleft());
        console.log("TOTAL OKB spent", okb0 - DEPLOYER.balance, "BEM spent", bem0 - BEM.balanceOf(DEPLOYER));
    }
}
