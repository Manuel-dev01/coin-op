// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, console} from "forge-std/Test.sol";
import {stdJson} from "forge-std/StdJson.sol";
import {ITapeOutProcessor} from "../../src/interfaces/ITapeOutProcessor.sol";
import {IOpener} from "../../src/interfaces/IOpener.sol";
import {IContainer} from "../../src/interfaces/IContainer.sol";
import {MockEngine} from "./MockEngine.sol";

interface IERC20S4 {
    function approve(address, uint256) external returns (bool);
    function transfer(address, uint256) external returns (bool);
    function balanceOf(address) external view returns (uint256);
    function symbol() external view returns (string memory);
    function decimals() external view returns (uint8);
}

interface IFactoryS4 {
    function createCPU(string calldata, string calldata, string calldata, uint256, uint256)
        external
        payable
        returns (address transistors, address circuits);
    function cpuCount() external view returns (uint256);
    function cpuAt(uint256) external view returns (address);
}

interface ITransistorsS4 {
    function mint(uint256 id, uint256 amount) external;
}

interface IERC721S4 {
    function transferFrom(address from, address to, uint256 id) external;
    function ownerOf(uint256 id) external view returns (address);
}

/// @notice Fork-only fixture for the S4 spike (MOCK/test code). Recreates the S2 flow on an X Layer mainnet fork:
///         BEM is dealt to the deployer ON THE FORK ONLY, then createCPU -> mint -> tapeout counter4. Nothing here is
///         ever broadcast. Addresses: docs/RESEARCH.md §3a/§4 and docs/S4.md.
abstract contract S4Fixture is Test {
    using stdJson for string;

    IFactoryS4 constant FACTORY = IFactoryS4(0x1f09DAeFA827f02CBb40967cc91b259763760761);
    IOpener constant OPENER = IOpener(0x536adD8F30f03b69f6fbF29d425A816A0dC50106);
    IERC20S4 constant BEM = IERC20S4(0x60e62Efa9405d6873C5deaBD4E6CC91c25363952);
    /// USDT0 on X Layer. Verified on-chain at block 76,482,201: name/symbol "USD₮0", 6 decimals, ERC-1967 proxy.
    IERC20S4 constant USDT0 = IERC20S4(0x779Ded0c9e1022225f8E0630b35a9b54bE713736);
    address constant OPENER_TREASURY = 0xE2f77062c6060503e0289c6638D1B0A7C76cBB9d;
    address constant DEPLOYER = 0xc3fa98E6e276f840B636fB2D979d2a3F37585938; // public address only; no key is used

    ITapeOutProcessor internal p;
    address internal circuits;
    uint256 internal cpuNumber; // factory.cpuAt index (for DeWEB names)
    MockEngine internal engine;

    function _forkOnly() internal {
        if (block.chainid != 196) vm.skip(true);
    }

    /// createCPU + mint + `n` tapeouts of counter4 (34 cells: 30 NAND + 4 LATCH). Circuits are owned by DEPLOYER.
    function _createProcessor(uint256 n) internal returns (uint256[] memory ids) {
        string memory json = vm.readFile("test/fixtures/s2-spikes.json");
        bytes memory nl = json.readBytes(".counter4.netlist");
        deal(address(BEM), DEPLOYER, 10e8); // fork only
        vm.deal(DEPLOYER, 1 ether);
        vm.startPrank(DEPLOYER);
        BEM.approve(address(FACTORY), type(uint256).max);
        (address tr, address circ) = FACTORY.createCPU("COIN-OP", "COINOP", "S4 fork spike", 1_000_000, 1000);
        BEM.approve(tr, type(uint256).max);
        ITransistorsS4(tr).mint(0, 30 * n);
        ITransistorsS4(tr).mint(1, 4 * n);
        p = ITapeOutProcessor(circ);
        ids = new uint256[](n);
        for (uint256 i = 0; i < n; i++) {
            ids[i] = p.tapeout{value: p.TAPEOUT_FEE()}(nl, 1, 4);
        }
        vm.stopPrank();
        circuits = circ;
        cpuNumber = FACTORY.cpuCount() - 1;
        assertEq(FACTORY.cpuAt(cpuNumber), circ, "cpuAt(last) is our processor");
    }

    function _deployEngine() internal {
        engine = new MockEngine(address(this), OPENER);
    }

    /// Move a circuit NFT from DEPLOYER to the engine (CabinetEngine.listCabinet precondition).
    function _giveToEngine(uint256 id) internal {
        vm.prank(DEPLOYER);
        IERC721S4(circuits).transferFrom(DEPLOYER, address(engine), id);
        assertEq(p.ownerOf(id), address(engine));
    }

    function _openViaEngine(uint256 id) internal returns (IContainer c) {
        uint256 fee = OPENER.FEE();
        vm.deal(address(this), address(this).balance + fee);
        c = IContainer(engine.openContainer{value: fee}(circuits, id));
    }

    receive() external payable {}
}
