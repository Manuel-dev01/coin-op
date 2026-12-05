/** ABIs of the contracts the watchtower talks to (contracts/src). test/unit/abi.test.ts checks them against the sources' build. */
import { parseAbi } from "viem";

export const hubAbi = parseAbi([
  "struct Tournament { uint256 cabinetId; address token; address sponsor; address creator; address platform; uint256 pool; uint256 paidOut; uint64 start; uint64 end; uint32 revealWindow; uint96 bond; bool perPlayerSeed; bool seeded; bool finalized; uint16 creatorBps; uint16 platformBps; uint32 maxTicks; bytes32 tournamentSeed; }",
  "struct Claim { uint256 tid; address player; uint16 score; uint32 nTicks; uint8 status; uint64 blockNumber; uint32 commitSeq; uint96 bond; bytes32 commitment; }",
  "struct Round { address processor; uint256 circuitId; uint32 nState; uint16 seed; uint32 maxTicks; uint32 nTicks; uint16 score; }",
  "struct Leg { address to; uint256 amount; uint8 kind; uint256 claimId; bool paid; }",
  "function engine() view returns (address)",
  "function verifier() view returns (address)",
  "function tournamentCount() view returns (uint256)",
  "function tournament(uint256 tid) view returns (Tournament)",
  "function claimCountOf(uint256 tid) view returns (uint256)",
  "function claimIdsOf(uint256 tid, uint256 offset, uint256 limit) view returns (uint256[])",
  "function getClaim(uint256 claimId) view returns (Claim)",
  "function roundOf(uint256 claimId) view returns (Round)",
  "function legsOf(uint256 tid) view returns (Leg[])",
  "function leaderboard(uint256 tid) view returns (uint256[])",
  "function challengeDeadline(uint256 tid) view returns (uint256)",
  "function revealDeadline(uint256 tid) view returns (uint256)",
  "function credit(address) view returns (uint256)",
  "function challenge(uint256 claimId, uint256 chunkIndex, bytes stateAtChunkStart, bytes inputsPacked, bytes32[] checkpoints) returns (uint8 verdict)",
  "function finalize(uint256 tid)",
  "function withdraw()",
  "function settle(uint256 tid)",
  "function settleLeg(uint256 tid, uint256 legIndex)",
  "event Claimed(uint256 indexed tid, uint256 indexed claimId, address indexed player, uint16 score, uint32 nTicks, uint16 seed, bytes inputsPacked, bytes32[] checkpoints)",
  "event Challenged(uint256 indexed tid, uint256 indexed claimId, address indexed challenger, uint256 chunkIndex, uint8 verdict)",
  "error NoTournament()",
  "error NotPending()",
  "error WindowOver()",
  "error BadCommitment()",
  "error ClaimHolds()",
  "error TooEarly()",
  "error AlreadyFinalized()",
  "error NotFinalized()",
  "error LegPaidAlready()",
  "error BadClaim()",
  "error Reentrancy()",
  "error BadRoundShape()",
  "error ChunkOutOfRange()",
  "error BadStartState()",
  "error NonCanonicalReplay()",
]);

export const verifierAbi = parseAbi([
  "struct Chunk { bytes state; bytes outputs; bool overSeen; uint256 overTick; uint16 scoreAtOver; }",
  "function runChunk(address processor, uint256 circuitId, bytes state, bytes inputsPacked, uint16 seed, uint256 fromTick, uint256 n) view returns (Chunk)",
]);

export const processorAbi = parseAbi([
  "function netlist(uint256 id) view returns (bytes)",
  "function circuitInfo(uint256 id) view returns (uint32 nIn, uint32 nOut, uint32 nState, uint32 gateCount)",
]);

export const CLAIM_STATUS = ["None", "Pending", "Invalid"] as const;
export const VERDICTS = ["Holds", "BadCheckpoint", "EarlyOver", "NotOver", "WrongScore"] as const;
export type Verdict = (typeof VERDICTS)[number];
