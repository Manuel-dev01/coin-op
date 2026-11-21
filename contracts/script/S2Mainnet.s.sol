// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {stdJson} from "forge-std/StdJson.sol";
import {ITapeOutProcessor} from "../src/interfaces/ITapeOutProcessor.sol";

interface IERC20 {
    function approve(address, uint256) external returns (bool);
    function balanceOf(address) external view returns (uint256);
    function allowance(address, address) external view returns (uint256);
}

interface IFactory {
    function createCPU(string calldata, string calldata, string calldata, uint256, uint256)
        external
        payable
        returns (address transistors, address circuits);
    function deployFee() external view returns (uint256);
    function protocolFee() external view returns (uint256);
}

interface ITransistors {
    function mint(uint256 id, uint256 amount) external;
    function balanceOf(address, uint256) external view returns (uint256);
    function mintPrice() external view returns (uint256);
}

/// S2 on mainnet, one stage at a time so each first-of-kind transaction is approved separately.
///
///   STAGE=create  forge script script/S2Mainnet.s.sol --rpc-url $XLAYER_RPC            # simulate only
///   STAGE=create  forge script script/S2Mainnet.s.sol --rpc-url $XLAYER_RPC --broadcast # ONLY after user approval
///   STAGE=mint    ... (needs COINOP_TRANSISTORS)
///   STAGE=tapeout ... (needs COINOP_PROCESSOR)
///
/// Reads DEPLOYER_PK from the environment (.env); never logs it.
contract S2Mainnet is Script {
    using stdJson for string;

    IFactory constant FACTORY = IFactory(0x1f09DAeFA827f02CBb40967cc91b259763760761);
    IERC20 constant BEM = IERC20(0x60e62Efa9405d6873C5deaBD4E6CC91c25363952);

    function run() external {
        require(block.chainid == 196, "not X Layer");
        uint256 pk = vm.envUint("DEPLOYER_PK");
        address me = vm.addr(pk);
        string memory stage = vm.envString("STAGE");
        console.log("deployer", me);
        console.log("OKB wei", me.balance, "BEM units", BEM.balanceOf(me));

        if (_eq(stage, "create")) {
            string memory name = vm.envOr("CPU_NAME", string("COIN-OP"));
            string memory symbol = vm.envOr("CPU_SYMBOL", string("COINOP"));
            string memory story = vm.envOr(
                "CPU_STORY",
                string(unicode"COIN-OP arcade: every machine is a chip. 每一台街机，都是一颗链上芯片。")
            );
            uint256 supply = vm.envOr("CPU_SUPPLY", uint256(1_000_000));
            uint256 price = vm.envOr("CPU_MINT_PRICE", uint256(1000)); // BEM base units per transistor
            uint256 fee = FACTORY.deployFee();
            require(BEM.balanceOf(me) >= fee, "need BEM for deployFee");
            console.log("createCPU", name, symbol);
            console.log("supply", supply, "mintPrice (BEM units)", price);
            console.log("deployFee (BEM units)", fee);
            vm.startBroadcast(pk);
            if (BEM.allowance(me, address(FACTORY)) < fee) BEM.approve(address(FACTORY), fee);
            (address tr, address circ) = FACTORY.createCPU(name, symbol, story, supply, price);
            vm.stopBroadcast();
            console.log("COINOP_PROCESSOR (circuits)", circ);
            console.log("COINOP_TRANSISTORS", tr);
        } else if (_eq(stage, "mint")) {
            ITransistors t = ITransistors(vm.envAddress("COINOP_TRANSISTORS"));
            uint256 nNand = vm.envOr("MINT_NAND", uint256(200));
            uint256 nLatch = vm.envOr("MINT_LATCH", uint256(40));
            uint256 cost = (nNand + nLatch) * t.mintPrice() + 2 * FACTORY.protocolFee();
            require(BEM.balanceOf(me) >= cost, "need BEM for mint");
            console.log("mint NAND", nNand, "LATCH", nLatch);
            console.log("BEM cost (units)", cost);
            vm.startBroadcast(pk);
            if (BEM.allowance(me, address(t)) < cost) BEM.approve(address(t), cost);
            t.mint(0, nNand);
            t.mint(1, nLatch);
            vm.stopBroadcast();
        } else if (_eq(stage, "tapeout")) {
            ITapeOutProcessor p = ITapeOutProcessor(vm.envAddress("COINOP_PROCESSOR"));
            string memory json = vm.readFile("test/fixtures/s2-spikes.json");
            uint256 fee = p.TAPEOUT_FEE();
            console.log("TAPEOUT_FEE wei", fee);
            vm.startBroadcast(pk);
            uint256 idC = p.tapeout{value: fee}(json.readBytes(".counter4.netlist"), 1, 4);
            uint256 idL = p.tapeout{value: fee}(json.readBytes(".lfsr16.netlist"), 17, 16);
            vm.stopBroadcast();
            console.log("counter4 id", idC, "lfsr16 id", idL);
        } else {
            revert("STAGE must be create|mint|tapeout");
        }
    }

    function _eq(string memory a, string memory b) internal pure returns (bool) {
        return keccak256(bytes(a)) == keccak256(bytes(b));
    }
}
