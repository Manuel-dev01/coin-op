// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {stdJson} from "forge-std/StdJson.sol";
import {UnitBase} from "../helpers/UnitBase.sol";
import {ITapeOutProcessor} from "../../src/interfaces/ITapeOutProcessor.sol";
import {ReplayVerifier} from "../../src/ReplayVerifier.sol";
import {TournamentHub} from "../../src/TournamentHub.sol";

/// @notice The browser's claim code (web/src/engine/claim.ts) against the contracts: score, round length, checkpoints
///         and commit hash must be identical. Fixture: web/scripts/gen-claim-fixture.ts.
contract WebClaimTest is UnitBase {
    using stdJson for string;

    string internal j;
    address internal hubAt;

    function test_webClaimsMatchContracts() public {
        j = vm.readFile("test/fixtures/web-claim.json");
        hubAt = j.readAddress(".scope.hub");
        vm.etch(hubAt, address(hub).code); // hashRun depends only on chainid and address(this)
        vm.chainId(j.readUint(".scope.chainId"));
        uint256 n = j.readUint(".count");
        assertEq(n, 10);
        for (uint256 i = 0; i < n; i++) {
            _check(string.concat(".runs[", vm.toString(i), "]"));
        }
    }

    function _check(string memory k) internal view {
        TournamentHub.Reveal memory r = TournamentHub.Reveal({
            score: uint16(j.readUint(string.concat(k, ".score"))),
            nTicks: uint32(j.readUint(string.concat(k, ".nTicks"))),
            salt: j.readBytes32(string.concat(k, ".salt")),
            inputsPacked: j.readBytes(string.concat(k, ".inputsPacked")),
            checkpoints: j.readBytes32Array(string.concat(k, ".checkpoints"))
        });
        ReplayVerifier.Round memory rd;
        (rd.processor, rd.circuitId, rd.nState,,,) = engine.roundInfo(cab);
        rd.seed = uint16(j.readUint(string.concat(k, ".seed")));
        rd.maxTicks = uint32(j.readUint(string.concat(k, ".maxTicks")));
        rd.nTicks = r.nTicks;
        rd.score = r.score;
        (ReplayVerifier.Verdict v, uint16 score, bytes32[] memory cps) = verifier.verifyFull(rd, r.inputsPacked);
        assertEq(uint8(v), uint8(ReplayVerifier.Verdict.Holds), k);
        assertEq(score, r.score, k);
        assertEq(abi.encode(cps), abi.encode(r.checkpoints), k);
        bytes32 h = TournamentHub(hubAt).hashRun(j.readUint(".scope.tid"), j.readAddress(".scope.player"), r);
        assertEq(h, j.readBytes32(string.concat(k, ".hash")), k);
    }
}
