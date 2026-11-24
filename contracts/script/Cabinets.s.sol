// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {stdJson} from "forge-std/StdJson.sol";
import {ITapeOutProcessor} from "../src/interfaces/ITapeOutProcessor.sol";

interface IBem {
    function approve(address, uint256) external returns (bool);
    function balanceOf(address) external view returns (uint256);
    function allowance(address, address) external view returns (uint256);
}

interface ITransistorsMint {
    function mint(uint256 id, uint256 amount) external;
    function balanceOf(address, uint256) external view returns (uint256);
    function mintPrice() external view returns (uint256);
    function protocolFee() external view returns (uint256);
}

/// Mint only the missing transistors, then tape out CARRY and BIT RAIN. Simulates unless --broadcast is passed, which
/// needs the user's approval. Never logs DEPLOYER_PK.
contract Cabinets is Script {
    using stdJson for string;

    IBem constant BEM = IBem(0x60e62Efa9405d6873C5deaBD4E6CC91c25363952);

    function run() external {
        require(block.chainid == 196, "not X Layer");
        uint256 pk = vm.envUint("DEPLOYER_PK");
        address me = vm.addr(pk);
        ITapeOutProcessor p = ITapeOutProcessor(vm.envAddress("COINOP_PROCESSOR"));
        ITransistorsMint t = ITransistorsMint(p.transistors());
        string memory carry = vm.readFile("test/fixtures/cab-carry.json");
        string memory rain = vm.readFile("test/fixtures/cab-bitrain.json");
        uint256 nand = _missing(t, me, 0, carry.readUint(".nNand") + rain.readUint(".nNand"));
        uint256 latch = _missing(t, me, 1, carry.readUint(".nLatch") + rain.readUint(".nLatch"));
        uint256 cost = (nand + latch) * t.mintPrice() + t.protocolFee() * ((nand > 0 ? 1 : 0) + (latch > 0 ? 1 : 0));
        uint256 fee = p.TAPEOUT_FEE();
        console.log("mint NAND", nand, "LATCH", latch);
        console.log("BEM cost (units)", cost, "have", BEM.balanceOf(me));
        console.log("tape-out fees (wei)", 2 * fee);
        require(BEM.balanceOf(me) >= cost && me.balance > 2 * fee, "insufficient funds");

        vm.startBroadcast(pk);
        if (cost > 0 && BEM.allowance(me, address(t)) < cost) BEM.approve(address(t), cost);
        if (nand > 0) t.mint(0, nand);
        if (latch > 0) t.mint(1, latch);
        uint256 idC = p.tapeout{value: fee}(carry.readBytes(".netlist"), 21, 86);
        uint256 idR = p.tapeout{value: fee}(rain.readBytes(".netlist"), 21, 86);
        vm.stopBroadcast();
        console.log("CARRY id", idC, "BIT RAIN id", idR);
    }

    function _missing(ITransistorsMint t, address who, uint256 id, uint256 need) internal view returns (uint256) {
        uint256 have = t.balanceOf(who, id);
        return need > have ? need - have : 0;
    }
}
