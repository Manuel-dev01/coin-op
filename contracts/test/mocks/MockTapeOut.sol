// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// MOCK / TEST ONLY. Stand-ins for the TapeOut protocol so the COIN-OP contracts can be unit- and invariant-tested
/// without a fork. Behaviour mirrors what docs/NETLIST.md and docs/S4.md measured on X Layer mainnet; the fork test
/// (test/fork/CoinOpFlow.t.sol) re-runs the same flow against the real contracts and checks MockProcessor against the
/// real processor's step() on the test circuit.

interface IERC721ReceiverMock {
    function onERC721Received(address, address, uint256, bytes calldata) external returns (bytes4);
}

/// @notice MOCK processor: a plain-Solidity evaluator of TapeOut netlists (NAND + LATCH; REF unsupported) with a
///         minimal ERC-721. Semantics per docs/NETLIST.md: signals 0/1 constants, inputs 2.., one signal per cell,
///         outputs = last nOut signals, LATCH reads its current state and latches s[d] after the pass, LSB-first IO.
contract MockProcessor {
    struct Circ {
        bytes nl;
        uint32 nIn;
        uint32 nOut;
        uint32 nState;
        uint32 gates;
    }

    uint256 public nextId = 1;
    mapping(uint256 => Circ) internal _c;
    mapping(uint256 => address) internal _owner;

    event Transfer(address indexed from, address indexed to, uint256 indexed id);

    function tapeout(bytes calldata nl, uint32 nIn, uint32 nOut) external payable returns (uint256 id) {
        uint256 p;
        uint32 latches;
        uint32 cells;
        while (p < nl.length) {
            uint8 op = uint8(nl[p]);
            if (op == 0) {
                p += 7;
            } else if (op == 1) {
                p += 4;
                latches++;
            } else {
                revert("mock: REF unsupported");
            }
            cells++;
        }
        require(p == nl.length && cells >= nOut, "mock: bad netlist");
        id = nextId++;
        _c[id] = Circ(nl, nIn, nOut, latches, cells);
        _owner[id] = msg.sender;
        emit Transfer(address(0), msg.sender, id);
    }

    function circuitInfo(uint256 id) external view returns (uint32, uint32, uint32, uint32) {
        Circ storage c = _get(id);
        return (c.nIn, c.nOut, c.nState, c.gates);
    }

    function netlist(uint256 id) external view returns (bytes memory) {
        return _get(id).nl;
    }

    function ownerOf(uint256 id) external view returns (address o) {
        o = _owner[id];
        require(o != address(0), "mock: no token");
    }

    function transferFrom(address from, address to, uint256 id) public {
        require(_owner[id] == from && msg.sender == from, "mock: not owner");
        _owner[id] = to;
        emit Transfer(from, to, id);
    }

    function safeTransferFrom(address from, address to, uint256 id) external {
        transferFrom(from, to, id);
        if (to.code.length > 0) {
            require(
                IERC721ReceiverMock(to).onERC721Received(msg.sender, from, id, "")
                    == IERC721ReceiverMock.onERC721Received.selector,
                "mock: receiver"
            );
        }
    }

    function eval(uint256 id, bytes calldata inputs) external view returns (bytes memory outputs) {
        Circ storage c = _get(id);
        require(c.nState == 0, "has latch: use step");
        (, outputs) = _step(c, "", inputs);
    }

    function step(uint256 id, bytes calldata state, bytes calldata inputs)
        external
        view
        returns (bytes memory newState, bytes memory outputs)
    {
        return _step(_get(id), state, inputs);
    }

    function _get(uint256 id) internal view returns (Circ storage c) {
        c = _c[id];
        require(c.gates != 0, "no circuit");
    }

    function _step(Circ storage c, bytes memory state, bytes memory inputs)
        internal
        view
        returns (bytes memory newState, bytes memory outputs)
    {
        bytes memory nl = c.nl;
        uint256 nIn = c.nIn;
        uint256 nSig = 2 + nIn + c.gates;
        bytes memory s = new bytes(nSig);
        s[1] = 0x01;
        for (uint256 i = 0; i < nIn; i++) {
            if (_bit(inputs, i)) s[2 + i] = 0x01;
        }
        uint256[] memory latchD = new uint256[](c.nState);
        uint256 p;
        uint256 out = 2 + nIn;
        uint256 k;
        while (p < nl.length) {
            if (nl[p] == 0x00) {
                uint256 a = _u24(nl, p + 1);
                uint256 b = _u24(nl, p + 4);
                s[out] = (s[a] == 0x01 && s[b] == 0x01) ? bytes1(0x00) : bytes1(0x01);
                p += 7;
            } else {
                latchD[k] = _u24(nl, p + 1);
                if (_bit(state, k)) s[out] = 0x01;
                k++;
                p += 4;
            }
            out++;
        }
        newState = new bytes((uint256(c.nState) + 7) / 8);
        for (uint256 i = 0; i < c.nState; i++) {
            if (s[latchD[i]] == 0x01) newState[i >> 3] |= bytes1(uint8(1 << (i & 7)));
        }
        uint256 nOut = c.nOut;
        outputs = new bytes((nOut + 7) / 8);
        for (uint256 i = 0; i < nOut; i++) {
            if (s[nSig - nOut + i] == 0x01) outputs[i >> 3] |= bytes1(uint8(1 << (i & 7)));
        }
    }

    function _bit(bytes memory b, uint256 i) internal pure returns (bool) {
        uint256 j = i >> 3;
        return j < b.length && (uint8(b[j]) >> (i & 7)) & 1 == 1;
    }

    function _u24(bytes memory b, uint256 p) internal pure returns (uint256) {
        return (uint256(uint8(b[p])) << 16) | (uint256(uint8(b[p + 1])) << 8) | uint256(uint8(b[p + 2]));
    }
}

/// @notice MOCK factory: isCPU only.
contract MockFactory {
    mapping(address => bool) public isCPU;

    function setCPU(address p, bool v) external {
        isCPU[p] = v;
    }
}

interface IOwnerOf {
    function ownerOf(uint256) external view returns (address);
}

/// @notice MOCK ERC-6551 container with the S4-measured rules: only the NFT holder may execute, operation must be 0,
///         msg.value pays the fee to the treasury and the excess is refunded to msg.sender, inner reverts bubble.
contract MockContainer {
    uint256 public constant EXEC_FEE = 0.0013 ether;
    uint256 public constant BATCH_FEE = 0.0033 ether;
    address public immutable circuits;
    uint256 public immutable tokenId;
    address public immutable treasury;
    uint256 public state;

    error NotOwner();
    error OnlyCall();

    constructor(address circuits_, uint256 tokenId_, address treasury_) {
        circuits = circuits_;
        tokenId = tokenId_;
        treasury = treasury_;
    }

    receive() external payable {}

    function owner() public view returns (address) {
        return IOwnerOf(circuits).ownerOf(tokenId);
    }

    function token() external view returns (uint256, address, uint256) {
        return (block.chainid, circuits, tokenId);
    }

    function execute(address to, uint256 value, bytes calldata data, uint8 operation)
        external
        payable
        returns (bytes memory ret)
    {
        if (msg.sender != owner()) revert NotOwner();
        if (operation != 0) revert OnlyCall();
        _fee(EXEC_FEE);
        state++;
        ret = _call(to, value, data);
    }

    function executeBatch(address[] calldata to, uint256[] calldata value, bytes[] calldata data)
        external
        payable
        returns (bytes[] memory rets)
    {
        if (msg.sender != owner()) revert NotOwner();
        require(to.length == value.length && to.length == data.length, "mock: len");
        _fee(BATCH_FEE);
        state++;
        rets = new bytes[](to.length);
        for (uint256 i = 0; i < to.length; i++) {
            rets[i] = _call(to[i], value[i], data[i]);
        }
    }

    function _fee(uint256 fee) internal {
        require(msg.value >= fee, "mock: fee");
        (bool ok,) = treasury.call{value: fee}("");
        require(ok, "mock: treasury");
        if (msg.value > fee) {
            (ok,) = msg.sender.call{value: msg.value - fee}("");
            require(ok, "mock: refund");
        }
    }

    function _call(address to, uint256 value, bytes calldata data) internal returns (bytes memory ret) {
        bool ok;
        (ok, ret) = to.call{value: value}(data);
        if (!ok) {
            assembly {
                revert(add(ret, 0x20), mload(ret))
            }
        }
    }
}

/// @notice MOCK opener: CREATE2 containers at a predictable address, FEE = 0.08 OKB, refunds excess to msg.sender.
contract MockOpener {
    uint256 public constant FEE = 0.08 ether;
    address public immutable treasury;
    mapping(address => mapping(uint256 => bool)) public isOpened;

    constructor(address treasury_) {
        treasury = treasury_;
    }

    function accountOf(address circuits, uint256 id) public view returns (address) {
        bytes32 salt = keccak256(abi.encode(circuits, id));
        bytes32 h = keccak256(
            abi.encodePacked(
                bytes1(0xff),
                address(this),
                salt,
                keccak256(abi.encodePacked(type(MockContainer).creationCode, abi.encode(circuits, id, treasury)))
            )
        );
        return address(uint160(uint256(h)));
    }

    function open(address circuits, uint256 id) external payable returns (address account) {
        require(!isOpened[circuits][id], "mock: opened");
        require(msg.value >= FEE, "mock: fee");
        isOpened[circuits][id] = true;
        account = address(new MockContainer{salt: keccak256(abi.encode(circuits, id))}(circuits, id, treasury));
        (bool ok,) = treasury.call{value: FEE}("");
        require(ok);
        if (msg.value > FEE) {
            (ok,) = msg.sender.call{value: msg.value - FEE}("");
            require(ok, "mock: refund");
        }
    }
}

/// @notice MOCK ERC-20 (6 decimals, like USDT0) with an optional blocklist to simulate a failing recipient.
contract MockERC20 {
    string public constant symbol = "mUSDT0";
    uint8 public constant decimals = 6;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    mapping(address => bool) public blocked;
    uint256 public totalSupply;

    event Transfer(address indexed from, address indexed to, uint256 value);

    function mint(address to, uint256 amt) external {
        balanceOf[to] += amt;
        totalSupply += amt;
        emit Transfer(address(0), to, amt);
    }

    function setBlocked(address who, bool b) external {
        blocked[who] = b;
    }

    function approve(address s, uint256 amt) external returns (bool) {
        allowance[msg.sender][s] = amt;
        return true;
    }

    function transfer(address to, uint256 amt) external returns (bool) {
        _move(msg.sender, to, amt);
        return true;
    }

    function transferFrom(address from, address to, uint256 amt) external returns (bool) {
        uint256 a = allowance[from][msg.sender];
        require(a >= amt, "mock: allowance");
        if (a != type(uint256).max) allowance[from][msg.sender] = a - amt;
        _move(from, to, amt);
        return true;
    }

    function _move(address from, address to, uint256 amt) internal {
        require(!blocked[to] && !blocked[from], "mock: blocked");
        require(balanceOf[from] >= amt, "mock: balance");
        balanceOf[from] -= amt;
        balanceOf[to] += amt;
        emit Transfer(from, to, amt);
    }
}

/// @notice MOCK TapeSend hub: only the NFT holder may send (S4 §3.3); records the last message.
contract MockTapeSendHub {
    uint256 public count;
    bytes public lastPayload;
    bytes32 public lastTo;

    function send(address circuits, uint256 tokenId, bytes32 to, bytes32, bytes calldata payload)
        external
        returns (uint256)
    {
        require(IOwnerOf(circuits).ownerOf(tokenId) == msg.sender, "NotHolder");
        lastPayload = payload;
        lastTo = to;
        return count++;
    }
}

/// @notice MOCK DeWEB SiteRegistry + DomainBinding: record calls.
contract MockSiteRegistry {
    mapping(address => address) public operatorOf;
    mapping(address => uint256) public operatorUntil;
    string public lastName;
    uint256 public lastMonths;

    function setOperator(address container, address op, uint256 ttl) external {
        require(ttl <= 30 days, "ttl");
        operatorOf[container] = op;
        operatorUntil[container] = block.timestamp + ttl;
    }

    function bind(string calldata name, address, uint256 months) external payable {
        lastName = name;
        lastMonths = months;
    }
}

/// @notice MOCK recipient that rejects OKB (to test a failing payout leg).
contract RejectingReceiver {
    receive() external payable {
        revert("no thanks");
    }
}
