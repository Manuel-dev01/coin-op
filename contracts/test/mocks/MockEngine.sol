// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IOpener} from "../../src/interfaces/IOpener.sol";
import {IContainer} from "../../src/interfaces/IContainer.sol";

/// @notice MOCK for the S4 spike only. Stands in for CabinetEngine: holds circuit NFTs, opens their containers and
///         drives payouts through IContainer.execute. Not production code: a single admin can move anything.
contract MockEngine {
    address public immutable admin;
    IOpener public immutable opener;

    error NotAdmin();

    constructor(address admin_, IOpener opener_) {
        admin = admin_;
        opener = opener_;
    }

    modifier onlyAdmin() {
        if (msg.sender != admin) revert NotAdmin();
        _;
    }

    /// @dev Refunds of excess EXEC_FEE / open FEE come back here.
    receive() external payable {}

    function onERC721Received(address, address, uint256, bytes calldata) external pure returns (bytes4) {
        return this.onERC721Received.selector;
    }

    function openContainer(address circuits, uint256 id) external payable onlyAdmin returns (address account) {
        account = opener.open{value: msg.value}(circuits, id);
    }

    /// @notice Pay `amount` of `token` from the container to `to`. msg.value must cover EXEC_FEE.
    function payoutERC20(address container, address token, address to, uint256 amount)
        external
        payable
        onlyAdmin
        returns (bytes memory)
    {
        return IContainer(container).execute{value: msg.value}(
            token, 0, abi.encodeWithSignature("transfer(address,uint256)", to, amount), 0
        );
    }

    /// @notice Pay native OKB from the container's own balance. msg.value covers EXEC_FEE only.
    function payoutNative(address container, address to, uint256 amount) external payable onlyAdmin returns (bytes memory) {
        return IContainer(container).execute{value: msg.value}(to, amount, "", 0);
    }

    function exec(address container, address to, uint256 value, bytes calldata data, uint8 op)
        external
        payable
        onlyAdmin
        returns (bytes memory)
    {
        return IContainer(container).execute{value: msg.value}(to, value, data, op);
    }

    function execBatch(address container, address[] calldata to, uint256[] calldata value, bytes[] calldata data)
        external
        payable
        onlyAdmin
        returns (bytes[] memory)
    {
        return IContainer(container).executeBatch{value: msg.value}(to, value, data);
    }

    /// @notice Call anything as the engine itself (e.g. SiteRegistry.putFile or DeWebHub.send, which want the holder).
    function invoke(address target, uint256 value, bytes calldata data) external payable onlyAdmin returns (bytes memory) {
        (bool ok, bytes memory ret) = target.call{value: value}(data);
        if (!ok) {
            assembly {
                revert(add(ret, 0x20), mload(ret)) // bubble the callee's revert data unchanged
            }
        }
        return ret;
    }
}
