// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ITapeOutProcessor} from "./interfaces/ITapeOutProcessor.sol";
import {ITapeOutFactory} from "./interfaces/ITapeOutFactory.sol";
import {IOpener} from "./interfaces/IOpener.sol";
import {IContainer} from "./interfaces/IContainer.sol";
import {IDeWebHub} from "./interfaces/IDeWebHub.sol";
import {ISiteRegistry, IDomainBinding} from "./interfaces/ISiteRegistry.sol";
import {IERC20Like} from "./interfaces/IERC20Like.sol";
import {ReentrancyGuard} from "./utils/ReentrancyGuard.sol";
import {Cab1} from "./Cab1.sol";

/// @title CabinetEngine: custody of cabinet NFTs and the only driver of their coin boxes (docs/CONTRACTS.md §4).
/// @notice Holding a TapeOut circuit NFT is what controls its ERC-6551 container (S4: only the holder may `execute`).
///         This contract holds every listed cabinet NFT forever and has exactly two code paths that call
///         `container.execute`/`executeBatch`: `payout` and `payoutBatch`, both callable only by TournamentHub, both
///         building a plain value transfer or an ERC-20 `transfer`. It has no function that transfers, approves or
///         lists an NFT, and no admin function reaches a container.
///
///         The engine pays the protocol's EXEC_FEE / BATCH_FEE from its own OKB float (funded by the platform via
///         `receive`). The container refunds any fee overpayment to the engine.
contract CabinetEngine is ReentrancyGuard {
    address public constant NATIVE = address(0);
    uint256 public constant MAX_CHUNK_GAS = 100_000_000; // listing gate: 30 x measured step gas (block limit 210M)
    uint256 public constant MAX_TICKS = 3600; // 10 min at 6 Hz
    uint256 public constant MAX_TICK_HZ = 60;

    struct CabinetMeta {
        uint16 tickHz;
        uint32 maxTicks;
        uint16 version;
        address creator;
        string siteName; // DeWEB name, e.g. "<id>.2.<cpuNumber>.tape"
    }

    struct Cabinet {
        ITapeOutProcessor processor;
        uint256 circuitId;
        address container;
        address creator;
        uint32 nState; // latch bits, from processor.circuitInfo
        uint32 gateCount; // flattened gate count, from processor.circuitInfo
        uint32 maxTicks;
        uint16 tickHz;
        uint16 version;
        uint64 stepGas; // measured at listing: one RESET step from the zero state
        uint64 listedAt;
        string siteName;
    }

    ITapeOutFactory public immutable factory;
    IOpener public immutable opener;
    IDeWebHub public immutable tapeSend;
    ISiteRegistry public immutable siteRegistry;
    IDomainBinding public immutable domainBinding;

    address public admin;
    address public pendingAdmin;
    address public hub; // TournamentHub; set exactly once

    uint256 public cabinetCount;
    mapping(uint256 => Cabinet) internal _cabinets; // cabinetId (1-based) => cabinet
    mapping(address => mapping(uint256 => uint256)) public cabinetOf; // processor => circuitId => cabinetId
    mapping(address => mapping(uint256 => address)) public depositorOf; // processor => circuitId => last safe sender

    event HubSet(address indexed hub);
    event CabinetListed(
        uint256 indexed cabinetId,
        address indexed processor,
        uint256 indexed circuitId,
        address container,
        address creator
    );
    event CabinetSpecs(
        uint256 indexed cabinetId,
        uint32 nState,
        uint32 gateCount,
        uint64 stepGas,
        uint32 maxTicks,
        uint16 tickHz,
        uint16 version,
        string siteName
    );
    event NftReceived(address indexed processor, uint256 indexed circuitId, address indexed from);
    event Payout(uint256 indexed cabinetId, address indexed token, address indexed to, uint256 amount, uint256 fee);
    event MessageSent(uint256 indexed cabinetId, bytes32 indexed to, bytes32 indexed ref, uint256 inboxIndex);
    event SiteOperatorSet(uint256 indexed cabinetId, address indexed operator, uint256 ttl);
    event SiteBound(uint256 indexed cabinetId, string name, uint256 months, uint256 paid);
    event FloatWithdrawn(address indexed to, uint256 amount);
    event AdminTransferStarted(address indexed from, address indexed to);
    event AdminTransferred(address indexed from, address indexed to);

    error NotAdmin();
    error NotHub();
    error HubAlreadySet();
    error NotCpu();
    error NotHeld();
    error NotDepositor();
    error AlreadyListed();
    error NotCab1(uint32 nIn, uint32 nOut);
    error BadMeta();
    error ChunkTooExpensive(uint256 stepGas);
    error FeeTooLow(uint256 needed);
    error ContainerMismatch();
    error NoCabinet();
    error BadRecipient();
    error LengthMismatch();
    error TransferFailed();
    error SendFailed();

    modifier onlyAdmin() {
        if (msg.sender != admin) revert NotAdmin();
        _;
    }

    modifier onlyHub() {
        if (msg.sender != hub) revert NotHub();
        _;
    }

    constructor(
        address admin_,
        ITapeOutFactory factory_,
        IOpener opener_,
        IDeWebHub tapeSend_,
        ISiteRegistry siteRegistry_,
        IDomainBinding domainBinding_
    ) {
        if (admin_ == address(0)) revert BadRecipient();
        admin = admin_;
        factory = factory_;
        opener = opener_;
        tapeSend = tapeSend_;
        siteRegistry = siteRegistry_;
        domainBinding = domainBinding_;
        emit AdminTransferred(address(0), admin_);
    }

    /// @notice OKB float for EXEC_FEE / BATCH_FEE, and the container's / opener's fee refunds.
    receive() external payable {}

    /// @notice Records who sent a cabinet NFT, so that the creator (not only the admin) can list it.
    function onERC721Received(address, address from, uint256 tokenId, bytes calldata) external returns (bytes4) {
        depositorOf[msg.sender][tokenId] = from;
        emit NftReceived(msg.sender, tokenId, from);
        return this.onERC721Received.selector;
    }

    // ================================================================== admin (no funds)

    /// @notice One-shot: wires the TournamentHub. It can never be changed, so no admin can swap in a draining hub.
    function setHub(address hub_) external onlyAdmin {
        if (hub != address(0)) revert HubAlreadySet();
        if (hub_ == address(0)) revert BadRecipient();
        hub = hub_;
        emit HubSet(hub_);
    }

    function transferAdmin(address to) external onlyAdmin {
        pendingAdmin = to;
        emit AdminTransferStarted(admin, to);
    }

    function acceptAdmin() external {
        if (msg.sender != pendingAdmin) revert NotAdmin();
        emit AdminTransferred(admin, msg.sender);
        admin = msg.sender;
        pendingAdmin = address(0);
    }

    /// @notice TapeSend from the cabinet's container. The hub requires the holder (this contract) to call it directly
    ///         (S4 §3.3). Nonpayable on the hub: no value moves.
    function sendMessage(uint256 cabinetId, bytes32 to, bytes32 ref, bytes calldata payload)
        external
        onlyAdmin
        returns (uint256 inboxIndex)
    {
        Cabinet storage c = _cabinet(cabinetId);
        inboxIndex = tapeSend.send(address(c.processor), c.circuitId, to, ref, payload);
        emit MessageSent(cabinetId, to, ref, inboxIndex);
    }

    /// @notice Lets a hot wallet publish the cabinet's DeWEB site (files only; ttl <= 30 days, enforced by the registry).
    function setSiteOperator(uint256 cabinetId, address operator, uint256 ttl) external onlyAdmin {
        Cabinet storage c = _cabinet(cabinetId);
        siteRegistry.setOperator(c.container, operator, ttl);
        emit SiteOperatorSet(cabinetId, operator, ttl);
    }

    /// @notice Activates the cabinet's DeWEB name. msg.value = months * monthlyFee() (0 on X Layer today) and is paid
    ///         by the caller, never by the container.
    function bindSite(uint256 cabinetId, string calldata name, uint256 months) external payable onlyAdmin {
        Cabinet storage c = _cabinet(cabinetId);
        domainBinding.bind{value: msg.value}(name, c.container, months);
        emit SiteBound(cabinetId, name, months, msg.value);
    }

    /// @notice Withdraw the engine's own OKB float. This is never container money: pools are deposited straight into
    ///         containers and bonds sit in TournamentHub.
    function withdrawFloat(address payable to, uint256 amount) external onlyAdmin nonReentrant {
        if (to == address(0)) revert BadRecipient();
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert SendFailed();
        emit FloatWithdrawn(to, amount);
    }

    // ================================================================== listing

    /// @notice List a cabinet. The engine must already hold the circuit NFT. Callable by the admin, or by whoever
    ///         `safeTransferFrom`-ed the NFT here (then `meta.creator` must be the caller). Opens the container
    ///         (msg.value >= opener.FEE(), 0.08 OKB today; any excess is refunded to the caller). If someone else already
    ///         paid to open it, nothing is charged and msg.value is refunded.
    function listCabinet(ITapeOutProcessor processor, uint256 circuitId, CabinetMeta calldata meta)
        external
        payable
        nonReentrant
        returns (uint256 cabinetId)
    {
        address p = address(processor);
        if (!factory.isCPU(p)) revert NotCpu();
        if (processor.ownerOf(circuitId) != address(this)) revert NotHeld();
        if (msg.sender != admin) {
            if (msg.sender != depositorOf[p][circuitId]) revert NotDepositor();
            if (meta.creator != msg.sender) revert NotDepositor();
        }
        if (cabinetOf[p][circuitId] != 0) revert AlreadyListed();
        if (meta.creator == address(0) || meta.maxTicks == 0 || meta.maxTicks > MAX_TICKS) revert BadMeta();
        if (meta.tickHz == 0 || meta.tickHz > MAX_TICK_HZ) revert BadMeta();

        (uint32 nIn, uint32 nOut, uint32 nState, uint32 gateCount) = processor.circuitInfo(circuitId);
        if (nIn != Cab1.N_IN || nOut != Cab1.N_OUT) revert NotCab1(nIn, nOut);
        uint256 stepGas = _measureStep(processor, circuitId, nState);
        address container = opener.accountOf(p, circuitId); // deterministic (ERC-6551), valid before open

        // Effects first, then the opener call (checks-effects-interactions).
        cabinetId = ++cabinetCount;
        cabinetOf[p][circuitId] = cabinetId;
        Cabinet storage c = _cabinets[cabinetId];
        c.processor = processor;
        c.circuitId = circuitId;
        c.container = container;
        c.creator = meta.creator;
        c.nState = nState;
        c.gateCount = gateCount;
        c.maxTicks = meta.maxTicks;
        c.tickHz = meta.tickHz;
        c.version = meta.version;
        // casting to 'uint64' is safe because _measureStep bounds stepGas by MAX_CHUNK_GAS / CHUNK_TICKS
        // forge-lint: disable-next-line(unsafe-typecast)
        c.stepGas = uint64(stepGas);
        c.listedAt = uint64(block.timestamp);
        c.siteName = meta.siteName;
        emit CabinetListed(cabinetId, p, circuitId, container, meta.creator);
        _emitSpecs(cabinetId, c);

        uint256 spent = _openContainer(p, circuitId, container);
        if (msg.value > spent) {
            (bool ok,) = msg.sender.call{value: msg.value - spent}("");
            if (!ok) revert SendFailed();
        }
    }

    function _emitSpecs(uint256 cabinetId, Cabinet storage c) internal {
        emit CabinetSpecs(cabinetId, c.nState, c.gateCount, c.stepGas, c.maxTicks, c.tickHz, c.version, c.siteName);
    }

    /// @dev One RESET step from the zero state, so a challenge chunk is guaranteed to fit in a block. The first step
    ///      in a transaction is the cold, most expensive one, so this over-estimates the later ticks of a chunk.
    function _measureStep(ITapeOutProcessor processor, uint256 circuitId, uint32 nState)
        internal
        view
        returns (uint256 stepGas)
    {
        uint256 g = gasleft();
        processor.step(circuitId, new bytes((uint256(nState) + 7) / 8), Cab1.resetInputs(0));
        stepGas = g - gasleft();
        if (stepGas * Cab1.CHUNK_TICKS > MAX_CHUNK_GAS) revert ChunkTooExpensive(stepGas);
    }

    /// @dev Opens the container unless someone already paid to open it (anyone may; S4 §1.3), then checks that the
    ///      opened account is the predicted one and that this engine controls it.
    function _openContainer(address p, uint256 circuitId, address expected) internal returns (uint256 spent) {
        address container = expected;
        if (!opener.isOpened(p, circuitId)) {
            spent = opener.FEE();
            if (msg.value < spent) revert FeeTooLow(spent);
            container = opener.open{value: spent}(p, circuitId);
        }
        if (container != expected || IContainer(container).owner() != address(this)) revert ContainerMismatch();
    }

    // ================================================================== payouts (TournamentHub only)

    /// @notice Pay `amount` of `token` (NATIVE = OKB) from the cabinet's container to `to`. One EXEC_FEE.
    function payout(uint256 cabinetId, address token, address to, uint256 amount) external onlyHub nonReentrant {
        Cabinet storage c = _cabinet(cabinetId);
        uint256 fee = _payOne(IContainer(c.container), token, to, amount);
        emit Payout(cabinetId, token, to, amount, fee);
    }

    /// @notice Pay several legs from one container in one call. Uses executeBatch (one BATCH_FEE) when that is cheaper
    ///         than n x EXEC_FEE (n >= 3 at today's fees), otherwise n single executes. All-or-nothing.
    function payoutBatch(uint256 cabinetId, address token, address[] calldata to, uint256[] calldata amounts)
        external
        onlyHub
        nonReentrant
    {
        if (to.length != amounts.length) revert LengthMismatch();
        IContainer box = IContainer(_cabinet(cabinetId).container);
        uint256 batchFee = box.BATCH_FEE();
        if (to.length * box.EXEC_FEE() <= batchFee) {
            for (uint256 i = 0; i < to.length; i++) {
                uint256 fee = _payOne(box, token, to[i], amounts[i]);
                emit Payout(cabinetId, token, to[i], amounts[i], fee);
            }
        } else {
            _payBatch(box, token, to, amounts, batchFee);
            for (uint256 i = 0; i < to.length; i++) {
                emit Payout(cabinetId, token, to[i], amounts[i], i == 0 ? batchFee : 0);
            }
        }
    }

    // ================================================================== views

    function cabinet(uint256 cabinetId) external view returns (Cabinet memory) {
        return _cabinet(cabinetId);
    }

    function containerOf(uint256 cabinetId) external view returns (address) {
        return _cabinet(cabinetId).container;
    }

    /// @notice What TournamentHub needs to create tournaments and judge claims.
    function roundInfo(uint256 cabinetId)
        external
        view
        returns (
            ITapeOutProcessor processor,
            uint256 circuitId,
            uint32 nState,
            uint32 maxTicks,
            address container,
            address creator
        )
    {
        Cabinet storage c = _cabinet(cabinetId);
        return (c.processor, c.circuitId, c.nState, c.maxTicks, c.container, c.creator);
    }

    // ================================================================== internals

    function _cabinet(uint256 cabinetId) internal view returns (Cabinet storage c) {
        c = _cabinets[cabinetId];
        if (c.container == address(0)) revert NoCabinet();
    }

    function _payOne(IContainer box, address token, address to, uint256 amount) internal returns (uint256 fee) {
        _checkRecipient(box, to);
        fee = box.EXEC_FEE();
        if (token == NATIVE) {
            box.execute{value: fee}(to, amount, "", 0);
        } else {
            bytes memory ret = box.execute{value: fee}(token, 0, abi.encodeCall(IERC20Like.transfer, (to, amount)), 0);
            _checkTransferReturn(token, ret);
        }
    }

    function _payBatch(
        IContainer box,
        address token,
        address[] calldata to,
        uint256[] calldata amounts,
        uint256 batchFee
    ) internal {
        uint256 n = to.length;
        address[] memory targets = new address[](n);
        uint256[] memory values = new uint256[](n);
        bytes[] memory data = new bytes[](n);
        for (uint256 i = 0; i < n; i++) {
            _checkRecipient(box, to[i]);
            if (token == NATIVE) {
                targets[i] = to[i];
                values[i] = amounts[i];
            } else {
                targets[i] = token;
                data[i] = abi.encodeCall(IERC20Like.transfer, (to[i], amounts[i]));
            }
        }
        bytes[] memory rets = box.executeBatch{value: batchFee}(targets, values, data);
        if (token != NATIVE) {
            for (uint256 i = 0; i < n; i++) {
                _checkTransferReturn(token, rets[i]);
            }
        }
    }

    function _checkRecipient(IContainer box, address to) internal view {
        if (to == address(0) || to == address(box) || to == address(this)) revert BadRecipient();
    }

    /// @dev `execute` returns the inner call's return data: accept `true` or (for non-standard tokens) empty data
    ///      from a contract.
    function _checkTransferReturn(address token, bytes memory ret) internal view {
        if (ret.length == 0) {
            if (token.code.length == 0) revert TransferFailed();
        } else if (ret.length < 32 || !abi.decode(ret, (bool))) {
            revert TransferFailed();
        }
    }
}
