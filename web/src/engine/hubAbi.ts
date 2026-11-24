/** ABI of the parts of TournamentHub / CabinetEngine the app uses (contracts/src/). Reads are eth_call only. */
import { parseAbi } from "viem";

export const hubAbi = parseAbi([
  "struct Tournament { uint256 cabinetId; address token; address sponsor; address creator; address platform; uint256 pool; uint256 paidOut; uint64 start; uint64 end; uint32 revealWindow; uint96 bond; bool perPlayerSeed; bool seeded; bool finalized; uint16 creatorBps; uint16 platformBps; uint32 maxTicks; bytes32 tournamentSeed; }",
  "struct Claim { uint256 tid; address player; uint16 score; uint32 nTicks; uint8 status; uint64 blockNumber; uint32 commitSeq; uint96 bond; bytes32 commitment; }",
  "struct Commitment { bytes32 hash; uint96 bond; uint32 seq; bool revealed; }",
  "struct Reveal { uint16 score; uint32 nTicks; bytes32 salt; bytes inputsPacked; bytes32[] checkpoints; }",
  "struct Leg { address to; uint256 amount; uint8 kind; uint256 claimId; bool paid; }",
  "function tournamentCount() view returns (uint256)",
  "function tournament(uint256 tid) view returns (Tournament)",
  "function prizeBpsOf(uint256 tid) view returns (uint16[])",
  "function entrantCount(uint256 tid) view returns (uint256)",
  "function commitCountOf(uint256 tid) view returns (uint256)",
  "function claimCountOf(uint256 tid) view returns (uint256)",
  "function entered(uint256 tid, address player) view returns (bool)",
  "function commitmentOf(uint256 tid, address player) view returns (Commitment)",
  "function currentClaimOf(uint256 tid, address player) view returns (uint256)",
  "function seedOf(uint256 tid, address player) view returns (uint16)",
  "function credit(address) view returns (uint256)",
  "function legsOf(uint256 tid) view returns (Leg[])",
  "function leaderboard(uint256 tid) view returns (uint256[])",
  "function getClaim(uint256 claimId) view returns (Claim)",
  "function open(uint256 tid)",
  "function enter(uint256 tid)",
  "function commit(uint256 tid, bytes32 commitHash) payable",
  "function reveal(uint256 tid, address player, Reveal r) returns (uint256 claimId)",
  "function reclaimBond(uint256 tid, address player)",
  "function finalize(uint256 tid)",
  "function settle(uint256 tid)",
  "function withdraw()",
  "error NoTournament()",
  "error NotStarted()",
  "error AlreadyOpen()",
  "error NotOpen()",
  "error Closed()",
  "error AlreadyEntered()",
  "error NotEntered()",
  "error BadBond()",
  "error BadClaim()",
  "error BadReveal()",
  "error AlreadyRevealed()",
  "error TooManyClaims()",
  "error TooEarly()",
  "error AlreadyFinalized()",
  "error NotFinalized()",
  "error NothingToWithdraw()",
  "error SendFailed()",
]);

export const engineAbi = parseAbi([
  "struct Cabinet { address processor; uint256 circuitId; address container; address creator; uint32 nState; uint32 gateCount; uint32 maxTicks; uint16 tickHz; uint16 version; uint64 stepGas; uint64 listedAt; string siteName; }",
  "function cabinet(uint256 cabinetId) view returns (Cabinet)",
]);

export const netlistAbi = parseAbi(["function netlist(uint256 id) view returns (bytes)"]);
export const erc20Abi = parseAbi(["function decimals() view returns (uint8)", "function symbol() view returns (string)"]);

export const multicallAbi = parseAbi([
  "struct Call3 { address target; bool allowFailure; bytes callData; }",
  "struct Result { bool success; bytes returnData; }",
  "function aggregate3(Call3[] calls) payable returns (Result[])",
  "function getCurrentBlockTimestamp() view returns (uint256)",
]);
/** Multicall3. `cast codesize` on X Layer mainnet: 3808 bytes (checked 2026-11-24). */
export const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11" as const;
