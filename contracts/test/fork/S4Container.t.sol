// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {console} from "forge-std/Test.sol";
import {S4Fixture, IERC20S4, IERC721S4} from "../mocks/S4Fixture.sol";
import {IContainer} from "../../src/interfaces/IContainer.sol";
import {IContainerPayments} from "../../src/interfaces/IOpener.sol";
import {MockEngine} from "../mocks/MockEngine.sol";

/// S4 part 1: an engine-owned circuit's ERC-6551 container pays USDT0 and native OKB. Fork only, nothing broadcast.
/// forge test --fork-url https://rpc.xlayer.tech --match-contract S4ContainerTest -vv
contract S4ContainerTest is S4Fixture {
    bytes4 constant NOT_OWNER = 0x30cd7471; // NotOwner()
    bytes4 constant ONLY_CALL = 0x90afeb14; // OnlyCall()

    uint256 id;
    address winner = makeAddr("winner");
    address stranger = makeAddr("stranger");

    function setUp() public {
        _forkOnly();
        uint256[] memory ids = _createProcessor(1);
        id = ids[0];
        _deployEngine();
        _giveToEngine(id);
    }

    function test_openAccountBasics() public {
        address predicted = OPENER.accountOf(circuits, id);
        assertEq(predicted.code.length, 0, "container is lazy: no code before open");
        assertFalse(OPENER.isOpened(circuits, id));
        assertFalse(OPENER.isDeployed(circuits, id));

        // Funds can be sent to the predicted address before open.
        deal(address(USDT0), predicted, 5e6);

        uint256 fee = OPENER.FEE();
        assertEq(fee, 0.08 ether, "FEE() = 0.08 OKB");
        uint256 t0 = OPENER_TREASURY.balance;
        vm.deal(address(this), 1 ether);
        uint256 e0 = address(this).balance;
        uint256 g = gasleft();
        address acct = engine.openContainer{value: fee + 0.01 ether}(circuits, id); // overpay to test refund
        console.log("open gas (via engine)", g - gasleft());
        assertEq(acct, predicted, "open returns accountOf");
        assertEq(OPENER_TREASURY.balance - t0, fee, "treasury got exactly FEE");
        // The refund goes to msg.sender of open() = the engine.
        assertEq(address(engine).balance, 0.01 ether, "excess refunded to the caller (engine)");
        assertEq(e0 - address(this).balance, fee + 0.01 ether);
        assertTrue(OPENER.isOpened(circuits, id));
        assertTrue(OPENER.isDeployed(circuits, id));
        assertTrue(IContainerPayments(OPENER.payments()).paid(acct));
        assertGt(acct.code.length, 0);

        IContainer c = IContainer(acct);
        (uint256 chainId, address tc, uint256 tid) = c.token();
        assertEq(chainId, 196);
        assertEq(tc, circuits);
        assertEq(tid, id);
        assertEq(c.owner(), address(engine), "owner() = NFT holder");
        assertEq(c.isValidSigner(address(engine), ""), bytes4(0x523e3260));
        assertEq(c.isValidSigner(stranger, ""), bytes4(0));
        assertEq(c.EXEC_FEE(), 0.0013 ether);
        assertEq(c.BATCH_FEE(), 0.0033 ether);
        assertEq(c.market(), 0xd89f358c48a7B632c9845af2a02A32eB90DD75DB);
        assertEq(USDT0.balanceOf(acct), 5e6, "pre-open deposit is there");

        // Second open reverts.
        vm.expectRevert();
        engine.openContainer{value: fee}(circuits, id);
    }

    function test_anyoneCanOpen() public {
        vm.deal(stranger, 1 ether);
        vm.prank(stranger);
        address acct = OPENER.open{value: 0.08 ether}(circuits, id);
        assertEq(acct, OPENER.accountOf(circuits, id));
        assertEq(IContainer(acct).owner(), address(engine), "opener payer gains nothing");
    }

    function test_openUnderpaidReverts() public {
        vm.deal(address(this), 1 ether);
        vm.expectRevert();
        engine.openContainer{value: 0.08 ether - 1}(circuits, id);
    }

    function test_payUSDT0FromContainer() public {
        IContainer c = _openViaEngine(id);
        assertEq(USDT0.symbol(), unicode"USD₮0");
        assertEq(USDT0.decimals(), 6);
        deal(address(USDT0), address(c), 100e6); // fork only: 100 USDT0 pool
        assertEq(USDT0.balanceOf(address(c)), 100e6);

        uint256 fee = c.EXEC_FEE();
        vm.deal(address(this), 1 ether);
        uint256 t0 = OPENER_TREASURY.balance;
        uint256 s0 = c.state();
        uint256 g = gasleft();
        engine.payoutERC20{value: fee}(address(c), address(USDT0), winner, 10e6);
        console.log("execute USDT0 transfer gas (via engine)", g - gasleft());
        assertEq(USDT0.balanceOf(winner), 10e6);
        assertEq(USDT0.balanceOf(address(c)), 90e6);
        assertEq(OPENER_TREASURY.balance - t0, fee, "EXEC_FEE goes to the opener treasury");
        assertGt(c.state(), s0, "state() nonce moved");

        // Overpaying the fee refunds the excess to the caller.
        uint256 e0 = address(engine).balance;
        engine.payoutERC20{value: fee * 3}(address(c), address(USDT0), winner, 1e6);
        assertEq(address(engine).balance - e0, fee * 2, "excess EXEC_FEE refunded to engine");
        assertEq(OPENER_TREASURY.balance - t0, fee * 2);
    }

    function test_executeRules() public {
        IContainer c = _openViaEngine(id);
        deal(address(USDT0), address(c), 100e6);
        uint256 fee = c.EXEC_FEE();
        bytes memory xfer = abi.encodeWithSignature("transfer(address,uint256)", stranger, 1e6);
        vm.deal(stranger, 1 ether);
        vm.deal(address(this), 1 ether);

        // A random EOA cannot move funds, even paying the fee.
        vm.prank(stranger);
        vm.expectRevert(NOT_OWNER);
        c.execute{value: fee}(address(USDT0), 0, xfer, 0);

        // The engine's admin (this test) is not the holder either; only the engine contract is.
        vm.expectRevert(NOT_OWNER);
        c.execute{value: fee}(address(USDT0), 0, xfer, 0);

        // delegatecall (operation 1) and create (2, 3) are rejected.
        for (uint8 op = 1; op <= 3; op++) {
            vm.expectRevert(ONLY_CALL);
            engine.exec{value: fee}(address(c), address(USDT0), 0, xfer, op);
        }

        // No fee / short fee reverts.
        vm.expectRevert();
        engine.exec(address(c), address(USDT0), 0, xfer, 0);
        vm.expectRevert();
        engine.exec{value: fee - 1}(address(c), address(USDT0), 0, xfer, 0);

        // An inner revert bubbles: transferring more than the balance fails the whole execute.
        vm.expectRevert();
        engine.payoutERC20{value: fee}(address(c), address(USDT0), winner, 101e6);
        assertEq(USDT0.balanceOf(address(c)), 100e6);
    }

    function test_nftTransferMovesControl() public {
        IContainer c = _openViaEngine(id);
        deal(address(USDT0), address(c), 100e6);
        uint256 fee = c.EXEC_FEE();
        address newHolder = makeAddr("newHolder");
        vm.deal(address(this), 1 ether);
        vm.deal(newHolder, 1 ether);

        engine.invoke(circuits, 0, abi.encodeCall(IERC721S4.transferFrom, (address(engine), newHolder, id)));
        assertEq(c.owner(), newHolder);

        vm.expectRevert(NOT_OWNER);
        engine.payoutERC20{value: fee}(address(c), address(USDT0), winner, 1e6);

        vm.prank(newHolder);
        c.execute{value: fee}(address(USDT0), 0, abi.encodeWithSignature("transfer(address,uint256)", newHolder, 100e6), 0);
        assertEq(USDT0.balanceOf(newHolder), 100e6, "new holder drains the box: control follows the NFT");
    }

    function test_nativeOKBPayout() public {
        IContainer c = _openViaEngine(id);
        // The container accepts plain OKB transfers (receive/fallback through the beacon proxy).
        vm.deal(address(this), 2 ether);
        (bool ok,) = address(c).call{value: 1 ether}("");
        assertTrue(ok, "container accepts plain OKB");
        assertEq(address(c).balance, 1 ether);

        uint256 fee = c.EXEC_FEE();
        uint256 g = gasleft();
        engine.payoutNative{value: fee}(address(c), winner, 0.25 ether);
        console.log("execute native OKB payout gas (via engine)", g - gasleft());
        assertEq(winner.balance, 0.25 ether);
        assertEq(address(c).balance, 0.75 ether, "value comes from the container; fee from msg.value");
    }

    function test_executeBatchPayout() public {
        IContainer c = _openViaEngine(id);
        deal(address(USDT0), address(c), 100e6);
        address[] memory to = new address[](3);
        uint256[] memory val = new uint256[](3);
        bytes[] memory data = new bytes[](3);
        for (uint256 i = 0; i < 3; i++) {
            to[i] = address(USDT0);
            data[i] = abi.encodeWithSignature(
                "transfer(address,uint256)", makeAddr(string.concat("w", vm.toString(i))), (3 - i) * 10e6
            );
        }
        uint256 fee = c.BATCH_FEE();
        vm.deal(address(this), 1 ether);
        uint256 t0 = OPENER_TREASURY.balance;
        uint256 g = gasleft();
        engine.execBatch{value: fee}(address(c), to, val, data);
        console.log("executeBatch 3x USDT0 gas (via engine)", g - gasleft());
        assertEq(USDT0.balanceOf(makeAddr("w0")), 30e6);
        assertEq(USDT0.balanceOf(makeAddr("w1")), 20e6);
        assertEq(USDT0.balanceOf(makeAddr("w2")), 10e6);
        assertEq(USDT0.balanceOf(address(c)), 40e6);
        assertEq(OPENER_TREASURY.balance - t0, fee);

        // EXEC_FEE is not enough for a batch (amounts reduced so only the fee can make it fail).
        uint256 execFee = c.EXEC_FEE();
        for (uint256 i = 0; i < 3; i++) {
            data[i] = abi.encodeWithSignature("transfer(address,uint256)", winner, 1e6);
        }
        vm.expectRevert();
        engine.execBatch{value: execFee}(address(c), to, val, data);
        // And one failing leg reverts the whole batch.
        data[2] = abi.encodeWithSignature("transfer(address,uint256)", winner, 1000e6);
        vm.expectRevert();
        engine.execBatch{value: fee}(address(c), to, val, data);
        assertEq(USDT0.balanceOf(winner), 0, "batch is atomic");
    }

    /// An EOA holder (no engine) can also drive the container directly: the minimal path for the lobby container.
    function test_eoaHolderExecute() public {
        address acct = OPENER.accountOf(circuits, id);
        engine.invoke(circuits, 0, abi.encodeCall(IERC721S4.transferFrom, (address(engine), DEPLOYER, id)));
        vm.deal(DEPLOYER, 1 ether);
        vm.startPrank(DEPLOYER);
        OPENER.open{value: 0.08 ether}(circuits, id);
        deal(address(USDT0), acct, 10e6);
        uint256 g = gasleft();
        IContainer(acct).execute{value: 0.0013 ether}(
            address(USDT0), 0, abi.encodeWithSignature("transfer(address,uint256)", winner, 10e6), 0
        );
        console.log("execute USDT0 transfer gas (EOA holder)", g - gasleft());
        vm.stopPrank();
        assertEq(USDT0.balanceOf(winner), 10e6);
    }
}
