// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test, console} from "forge-std/Test.sol";
import {stdJson} from "forge-std/StdJson.sol";
import {ITapeOutProcessor} from "../../src/interfaces/ITapeOutProcessor.sol";
import {ReplayVerifier} from "../../src/ReplayVerifier.sol";

interface ICabErc20 {
    function approve(address, uint256) external returns (bool);
}

interface ICabFactory {
    function createCPU(string calldata, string calldata, string calldata, uint256, uint256)
        external
        payable
        returns (address transistors, address circuits);
}

interface ICabTransistors {
    function mint(uint256 id, uint256 amount) external; // nonpayable: paid in BEM
    function balanceOf(address, uint256) external view returns (uint256);
}

/// Chains step() calls inside one call frame, the way a chunked eth_call or a dispute transaction would.
contract CabRunner {
    function run(ITapeOutProcessor p, uint256 id, bytes memory state, bytes[] calldata ins, uint256 from, uint256 n)
        external
        view
        returns (bytes memory, bytes memory out)
    {
        for (uint256 t = from; t < from + n; t++) {
            (state, out) = p.step(id, state, ins[t]);
        }
        return (state, out);
    }

    /// Steps until fewer than `reserve` gas units are left; returns the number of completed ticks.
    function runBudget(ITapeOutProcessor p, uint256 id, bytes memory state, bytes[] calldata ins, uint256 reserve)
        external
        view
        returns (uint256 n)
    {
        while (n < ins.length && gasleft() > reserve) {
            (state,) = p.step(id, state, ins[n]);
            n++;
        }
    }
}

/// Cabinet tape-out parity: tape out the two CAB-1 launch cabinets (circuits/carry, circuits/bitrain) on a fresh
/// processor on an X Layer mainnet fork, then check every fixture row of step() against the reference simulator,
/// re-run each fixture round as one chained call, and log gas. Fixtures: contracts/test/fixtures/cab-*.json
/// (compiler/scripts/export-cab-fixtures.ts; rows were cross-checked against the behavioural models and the RTL
/// reference before export). Nothing is broadcast; BEM is dealt on the fork only.
///   forge test --fork-url https://rpc.xlayer.tech --fork-retries 10 --fork-retry-backoff 2000 --rpc-timeout 90 \
///     --match-contract CabinetParityTest -vv
contract CabinetParityTest is Test {
    using stdJson for string;

    ICabFactory constant FACTORY = ICabFactory(0x1f09DAeFA827f02CBb40967cc91b259763760761);
    ICabErc20 constant BEM = ICabErc20(0x60e62Efa9405d6873C5deaBD4E6CC91c25363952);
    address constant DEPLOYER = 0xc3fa98E6e276f840B636fB2D979d2a3F37585938;
    uint256 constant ETH_CALL_CAP = 50_000_000; // public RPC eth_call gas cap (docs/NETLIST.md §5)
    uint256 constant CHUNK = 30;

    ICabTransistors t;
    ITapeOutProcessor p;
    CabRunner runner;

    string[2] names = ["carry", "bitrain"];

    uint256[2] ids;

    /// Fresh processor, both cabinets taped out (runs before every test; each test has its own 2^30 gas budget,
    /// so the 2 x 1084 fixture rows are split over several tests).
    function setUp() public {
        if (block.chainid != 196) vm.skip(true);
        deal(address(BEM), DEPLOYER, 10e8); // 10 BEM, fork only
        vm.deal(DEPLOYER, 1 ether); // fork only
        runner = new CabRunner();
        string[2] memory js = [_fixture(names[0]), _fixture(names[1])];
        uint256 nNand = js[0].readUint(".nNand") + js[1].readUint(".nNand");
        uint256 nLatch = js[0].readUint(".nLatch") + js[1].readUint(".nLatch");

        vm.startPrank(DEPLOYER);
        BEM.approve(address(FACTORY), type(uint256).max);
        (address tr, address circ) = FACTORY.createCPU(
            "COIN-OP cabinet fork test", "COCAB", "Cabinet parity test processor (fork only)", 1_000_000, 1000
        );
        t = ICabTransistors(tr);
        p = ITapeOutProcessor(circ);
        BEM.approve(tr, type(uint256).max);
        t.mint(0, nNand);
        t.mint(1, nLatch);
        for (uint256 i = 0; i < 2; i++) {
            bytes memory nl = js[i].readBytes(".netlist");
            uint256 fee = p.TAPEOUT_FEE();
            uint256 g = gasleft();
            ids[i] = p.tapeout{value: fee}(nl, uint32(js[i].readUint(".nIn")), uint32(js[i].readUint(".nOut")));
            uint256 used = g - gasleft();
            console.log(string.concat("tapeout ", names[i], ": id"), ids[i], "gas", used);
            console.log("  bytes", nl.length, "gas/byte", used / nl.length);
        }
        vm.stopPrank();
    }

    function _fixture(string memory name) internal view returns (string memory) {
        return vm.readFile(string.concat("test/fixtures/cab-", name, ".json"));
    }

    function test_tapeoutInfo() public view {
        console.log("fork block", block.number);
        assertEq(t.balanceOf(DEPLOYER, 0), 0, "all NAND transistors used");
        assertEq(t.balanceOf(DEPLOYER, 1), 0, "all LATCH transistors used");
        for (uint256 i = 0; i < 2; i++) {
            _checkInfo(ids[i], _fixture(names[i]));
        }
    }

    // rows: carry 4 rounds x 271 steps x ~0.68M gas fits one test; bitrain (~1.2M per step) needs two
    function test_carryRows() public view {
        _checkRows(ids[0], names[0], _fixture(names[0]), 0, 4);
    }

    function test_bitrainRows01() public view {
        _checkRows(ids[1], names[1], _fixture(names[1]), 0, 2);
    }

    function test_bitrainRows23() public view {
        _checkRows(ids[1], names[1], _fixture(names[1]), 2, 4);
    }

    // gas: each round as one chained call (final state must match), 30-tick chunks, ticks per 50M-gas call.
    // Each test stays under Foundry's default 2^30 gas limit.
    function test_carryRounds01() public view {
        _checkRounds(ids[0], names[0], _fixture(names[0]), 0, 2);
    }

    function test_carryRounds23() public view {
        _checkRounds(ids[0], names[0], _fixture(names[0]), 2, 4);
    }

    function test_bitrainRound0() public view {
        _checkRounds(ids[1], names[1], _fixture(names[1]), 0, 1);
    }

    function test_bitrainRound1() public view {
        _checkRounds(ids[1], names[1], _fixture(names[1]), 1, 2);
    }

    function test_bitrainRound2() public view {
        _checkRounds(ids[1], names[1], _fixture(names[1]), 2, 3);
    }

    function test_bitrainRound3() public view {
        _checkRounds(ids[1], names[1], _fixture(names[1]), 3, 4);
    }

    // The contracts' own verifier on the real chips: runChunk gas for 30 ticks, and verifyFull (round 2, "antibot",
    // which ends early) must agree with the fixture's OVER tick and score.
    function test_replayVerifier() public {
        ReplayVerifier v = new ReplayVerifier();
        for (uint256 i = 0; i < 2; i++) {
            _verifier(v, ids[i], names[i], _fixture(names[i]));
        }
    }

    function _verifier(ReplayVerifier v, uint256 id, string memory name, string memory j) internal view {
        uint32 nState = uint32(j.readUint(".nState"));
        bytes memory s0 = new bytes((uint256(nState) + 7) / 8);
        bytes memory replay = j.readBytes(".rounds[0].replay");
        uint256 g = gasleft();
        v.runChunk(p, id, s0, replay, uint16(j.readUint(".rounds[0].seed")), 0, CHUNK);
        console.log(string.concat(name, ": ReplayVerifier.runChunk(30 ticks) gas"), g - gasleft());

        ReplayVerifier.Round memory r;
        r.processor = p;
        r.circuitId = id;
        r.nState = nState;
        r.seed = uint16(j.readUint(".rounds[2].seed"));
        r.maxTicks = 270;
        r.nTicks = uint32(j.readUint(".rounds[2].overTick"));
        r.score = uint16(j.readUint(".rounds[2].score"));
        bytes memory full = j.readBytes(".rounds[2].replay");
        bytes memory cut = new bytes((uint256(r.nTicks) + 1) / 2);
        for (uint256 k = 0; k < cut.length; k++) {
            cut[k] = full[k];
        }
        if (r.nTicks % 2 == 1) cut[cut.length - 1] = cut[cut.length - 1] & 0x0f;
        (ReplayVerifier.Verdict verdict, uint16 sc,) = v.verifyFull(r, cut);
        assertEq(uint256(verdict), uint256(ReplayVerifier.Verdict.Holds), string.concat(name, " verdict"));
        assertEq(sc, r.score, string.concat(name, " score"));
    }

    function _checkInfo(uint256 id, string memory j) internal view {
        (uint32 nIn, uint32 nOut, uint32 nState, uint32 gates) = p.circuitInfo(id);
        assertEq(uint256(nIn), 21, "CAB-1 nIn");
        assertEq(uint256(nOut), 86, "CAB-1 nOut");
        assertEq(uint256(nIn), j.readUint(".nIn"), "nIn");
        assertEq(uint256(nOut), j.readUint(".nOut"), "nOut");
        assertEq(uint256(nState), j.readUint(".nState"), "nState");
        assertEq(uint256(gates), j.readUint(".gates"), "gateCount");
        assertEq(p.netlist(id), j.readBytes(".netlist"), "netlist bytes");
    }

    struct Rows {
        bytes[] st;
        bytes[] ins;
        bytes[] ns;
        bytes[] outs;
    }

    function _rows(string memory j) internal pure returns (Rows memory r) {
        r.st = j.readBytesArray(".states");
        r.ins = j.readBytesArray(".inputs");
        r.ns = j.readBytesArray(".newStates");
        r.outs = j.readBytesArray(".outputs");
    }

    /// Every fixture row: step(id, state, inputs) == (newState, outputs). Logs per-step gas.
    function _checkRows(uint256 id, string memory name, string memory j, uint256 fromRound, uint256 toRound)
        internal
        view
    {
        Rows memory R = _rows(j);
        assertEq(R.st.length, j.readUint(".nRows"), "rows");
        uint256 steps = j.readUint(".roundTicks");
        uint256 r0 = fromRound * steps;
        uint256 n = (toRound - fromRound) * steps;
        uint256 gMin = type(uint256).max;
        uint256 gMax;
        uint256 gSum;
        for (uint256 r = r0; r < r0 + n; r++) {
            uint256 used = _row(id, name, R, r);
            if (used < gMin) gMin = used;
            if (used > gMax) gMax = used;
            gSum += used;
        }
        uint256 gates = j.readUint(".gates");
        console.log(string.concat(name, ": rows matched"), n, "from row", r0);
        console.log("  gates", gates);
        console.log("  step gas min/avg/max", gMin, gSum / n, gMax);
        console.log("  avg step gas per gate", gSum / n / gates);
    }

    function _row(uint256 id, string memory name, Rows memory R, uint256 r) internal view returns (uint256 used) {
        uint256 g = gasleft();
        (bytes memory s2, bytes memory o2) = p.step(id, R.st[r], R.ins[r]);
        used = g - gasleft();
        assertEq(s2, R.ns[r], string.concat(name, " newState @", vm.toString(r)));
        assertEq(o2, R.outs[r], string.concat(name, " outputs @", vm.toString(r)));
    }

    /// Each fixture round (RESET + nTicks gameplay ticks) as one chained call: final state and last outputs must
    /// match the fixture. Logs gas for the round, for 30-tick chunks, and ticks per 50M-gas call.
    function _checkRounds(uint256 id, string memory name, string memory j, uint256 from, uint256 to) internal view {
        Rows memory R = _rows(j);
        for (uint256 k = from; k < to; k++) {
            _round(id, name, j, R, k);
        }
    }

    struct RoundGas {
        uint256 round;
        uint256 chunk0;
        uint256 chunkLast;
        uint256 fit;
    }

    function _round(uint256 id, string memory name, string memory j, Rows memory R, uint256 k) internal view {
        string memory rk = string.concat(".rounds[", vm.toString(k), "]");
        uint256 steps = j.readUint(".roundTicks");
        uint256 first = j.readUint(string.concat(rk, ".firstRow"));
        bytes[] memory rin = new bytes[](steps);
        for (uint256 x = 0; x < steps; x++) {
            rin[x] = R.ins[first + x];
        }
        RoundGas memory G;
        uint256 g = gasleft();
        (bytes memory fin, bytes memory lastOut) = runner.run(p, id, R.st[first], rin, 0, steps);
        G.round = g - gasleft();
        assertEq(fin, j.readBytes(string.concat(rk, ".finalState")), string.concat(name, " round final state"));
        assertEq(lastOut, R.outs[first + steps - 1], string.concat(name, " round last outputs"));
        _chunks(id, R.st[first], R.st[first + steps - CHUNK], rin, G);

        console.log(string.concat(name, " round ", j.readString(string.concat(rk, ".policy"))), "steps", steps);
        console.log("  round gas (chained, one call)", G.round, "per step", G.round / steps);
        console.log("  30-tick chunk gas: first / last", G.chunk0, G.chunkLast);
        console.log("  ticks completed in a 50M-gas call", G.fit);
    }

    /// 30-tick chunks (the first one, from the zero state, and the last full one), and how many ticks fit in one
    /// 50M-gas eth_call (net of the 21k intrinsic gas; calldata gas is not included).
    function _chunks(uint256 id, bytes memory s0, bytes memory sLast, bytes[] memory rin, RoundGas memory G)
        internal
        view
    {
        uint256 lastFrom = rin.length - CHUNK;
        uint256 g = gasleft();
        runner.run(p, id, s0, rin, 0, CHUNK);
        G.chunk0 = g - gasleft();
        g = gasleft();
        runner.run(p, id, sLast, rin, lastFrom, CHUNK);
        G.chunkLast = g - gasleft();
        // reserve = one step plus 5%; the cap is net of the 21k intrinsic gas
        G.fit = runner.runBudget{gas: ETH_CALL_CAP - 21_000}(p, id, s0, rin, (G.chunk0 / CHUNK) * 105 / 100);
    }
}
