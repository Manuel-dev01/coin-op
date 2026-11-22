// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ITapeOutProcessor} from "./interfaces/ITapeOutProcessor.sol";
import {IERC20Like} from "./interfaces/IERC20Like.sol";
import {ReentrancyGuard} from "./utils/ReentrancyGuard.sol";
import {Cab1} from "./Cab1.sol";
import {ReplayVerifier} from "./ReplayVerifier.sol";
import {CabinetEngine} from "./CabinetEngine.sol";

/// @title TournamentHub: sponsor-funded tournaments with optimistic, challengeable replay claims (docs/CONTRACTS.md §5).
/// @notice Life cycle of a tournament:
///         1. `createTournament`: the sponsor deposits the pool straight into the cabinet's container (coin box).
///         2. `open` (anyone, once `start` is reached; `enter` also does it): the seed is fixed from a blockhash.
///         3. `enter`: one entry per wallet. `claim`: an entrant posts (score, nTicks, replay, checkpoints) + bond.
///            A later claim by the same player supersedes the earlier one.
///         4. `challenge` (anyone, until end + CHALLENGE_WINDOW): one chunk is re-run with the processor's `step()`
///            through ReplayVerifier. A fraud proof invalidates the claim and credits its bond to the challenger.
///         5. `finalize` (anyone, after end + CHALLENGE_WINDOW, once): ranks the surviving claims and pays, from the
///            container: prizes to the top K, the creator and platform splits, and the unawarded rest back to the
///            sponsor. A tournament can never pay more than its own pool, whatever else the container holds.
///
///         Money paths out of a container: only `_settle` -> CabinetEngine.payout(Batch), for legs fixed at finalize.
///         Admin powers: pause new tournaments (instant), and queue platform / token allowlist changes that apply
///         after CONFIG_DELAY to new tournaments only. No admin function reads or writes any tournament's funds.
contract TournamentHub is ReentrancyGuard {
    address public constant NATIVE = address(0);
    uint256 public constant BPS = 10_000;
    uint256 public constant CHALLENGE_WINDOW = 30 minutes;
    uint256 public constant MAX_WINNERS = 10;
    uint256 public constant MAX_CLAIMS = 5000; // per tournament, incl. superseded ones; bounds finalize's scan
    uint256 public constant MAX_DURATION = 30 days;
    uint256 public constant CONFIG_DELAY = 1 days;

    enum ClaimStatus {
        None,
        Pending, // live; counts at finalize unless invalidated
        Superseded, // replaced by a newer claim of the same player
        Invalid // a challenge proved fraud
    }

    enum LegKind {
        Prize,
        Creator,
        Platform,
        Refund
    }

    struct TournamentParams {
        uint256 cabinetId;
        address token; // NATIVE (OKB) or an allowlisted ERC-20
        uint256 pool;
        uint256 entryFee; // must be 0 in v0 (sponsor-funded only; paid pools are stretch work)
        uint64 start;
        uint64 end;
        uint96 bond; // OKB per claim, may be 0
        bool perPlayerSeed; // false: one seed for everyone (SPEC §4); true: seed also bound to the player
        uint16 creatorBps;
        uint16 platformBps;
        uint16[] prizeBps; // rank 1, 2, ... (1..MAX_WINNERS entries, each > 0)
    }

    struct Tournament {
        uint256 cabinetId;
        address token;
        address sponsor;
        address creator; // snapshotted from the cabinet
        address platform; // snapshotted from the hub
        uint256 pool;
        uint256 paidOut;
        uint64 start;
        uint64 end;
        uint96 bond;
        bool perPlayerSeed;
        bool seeded;
        bool finalized;
        uint16 creatorBps;
        uint16 platformBps;
        uint32 maxTicks; // snapshotted from the cabinet
        bytes32 tournamentSeed;
    }

    struct Claim {
        uint256 tid;
        address player;
        uint16 score;
        uint32 nTicks;
        ClaimStatus status;
        uint64 blockNumber; // where the Claimed event (with the replay) is
        uint96 bond;
        bytes32 commitment; // keccak256(abi.encode(inputsPacked, checkpoints))
    }

    struct Leg {
        address to;
        uint256 amount;
        LegKind kind;
        uint256 claimId; // Prize legs only
        bool paid;
    }

    CabinetEngine public immutable engine;
    ReplayVerifier public immutable verifier;

    address public admin;
    address public pendingAdmin;
    address public platform;
    bool public paused;
    mapping(address => bool) public tokenAllowed;

    address public pendingPlatform;
    uint256 public pendingPlatformEta;
    mapping(address => uint256) public pendingTokenEta; // token => eta (0 = nothing queued)
    mapping(address => bool) public pendingTokenAllowed;

    uint256 public tournamentCount;
    mapping(uint256 => Tournament) internal _t;
    mapping(uint256 => uint16[]) internal _prizeBps;
    mapping(uint256 => address[]) internal _entrants;
    mapping(uint256 => mapping(address => bool)) public entered;
    mapping(uint256 => uint256[]) internal _claimIds;
    mapping(uint256 => mapping(address => uint256)) public currentClaimOf;
    mapping(uint256 => mapping(bytes32 => bool)) public replaySeen; // tid => commitment => used
    mapping(uint256 => Leg[]) internal _legs;

    uint256 public claimCount;
    mapping(uint256 => Claim) internal _claims; // claimId (1-based)

    mapping(uint256 => mapping(address => uint256)) public committed; // cabinetId => token => unpaid pool total
    mapping(address => uint256) public credit; // OKB bonds owed (pull)
    uint256 public totalCredit;
    uint256 public totalBondsHeld; // bonds of Pending claims

    // ---- events (the proof page and watchtower index these; see also the view getters) ----
    event TournamentCreated(
        uint256 indexed tid,
        uint256 indexed cabinetId,
        address indexed sponsor,
        address token,
        uint256 pool,
        uint64 start,
        uint64 end,
        address container
    );
    event TournamentRules(
        uint256 indexed tid,
        uint96 bond,
        bool perPlayerSeed,
        uint16 creatorBps,
        uint16 platformBps,
        uint16[] prizeBps,
        address creator,
        address platform
    );
    event TournamentOpened(uint256 indexed tid, bytes32 tournamentSeed, uint16 sharedSeed, uint256 blockNumber);
    event Entered(uint256 indexed tid, address indexed player, uint256 index);
    event Claimed(
        uint256 indexed tid,
        uint256 indexed claimId,
        address indexed player,
        uint16 score,
        uint32 nTicks,
        uint16 seed,
        bytes inputsPacked,
        bytes32[] checkpoints
    );
    event ClaimSuperseded(uint256 indexed tid, uint256 indexed oldClaimId, uint256 indexed newClaimId);
    event Challenged(
        uint256 indexed tid,
        uint256 indexed claimId,
        address indexed challenger,
        uint256 chunkIndex,
        ReplayVerifier.Verdict verdict
    );
    event Finalized(uint256 indexed tid, uint256 nWinners, uint256[] winnerClaimIds, uint256 legs);
    event LegScheduled(
        uint256 indexed tid, uint256 indexed legIndex, LegKind kind, address indexed to, uint256 amount, uint256 claimId
    );
    event LegPaid(uint256 indexed tid, uint256 indexed legIndex, address indexed to, uint256 amount);
    event SettlementDeferred(uint256 indexed tid, bytes reason);
    event BondCredited(address indexed to, uint256 indexed claimId, uint256 amount);
    event Withdrawn(address indexed to, uint256 amount);
    event PausedSet(bool paused);
    event PlatformQueued(address indexed platform, uint256 eta);
    event PlatformSet(address indexed platform);
    event TokenQueued(address indexed token, bool allowed, uint256 eta);
    event TokenSet(address indexed token, bool allowed);
    event AdminTransferStarted(address indexed from, address indexed to);
    event AdminTransferred(address indexed from, address indexed to);

    error NotAdmin();
    error Paused();
    error BadParams();
    error TokenNotAllowed();
    error PaidPoolsNotInV0();
    error BadDeposit();
    error NoTournament();
    error NotStarted();
    error AlreadyOpen();
    error NotOpen();
    error Closed();
    error AlreadyEntered();
    error NotEntered();
    error BadBond();
    error BadClaim();
    error DuplicateReplay();
    error TooManyClaims();
    error NotPending();
    error WindowOver();
    error BadCommitment();
    error ClaimHolds();
    error TooEarly();
    error AlreadyFinalized();
    error NotFinalized();
    error LegPaidAlready();
    error NothingToWithdraw();
    error SendFailed();
    error NotQueued();

    modifier onlyAdmin() {
        if (msg.sender != admin) revert NotAdmin();
        _;
    }

    constructor(
        CabinetEngine engine_,
        ReplayVerifier verifier_,
        address admin_,
        address platform_,
        address[] memory tokens
    ) {
        if (platform_ == address(0) || admin_ == address(0)) revert BadParams();
        engine = engine_;
        verifier = verifier_;
        admin = admin_;
        platform = platform_;
        for (uint256 i = 0; i < tokens.length; i++) {
            tokenAllowed[tokens[i]] = true;
            emit TokenSet(tokens[i], true);
        }
        emit AdminTransferred(address(0), admin_);
        emit PlatformSet(platform_);
    }

    // ================================================================== sponsor

    /// @notice Create a sponsor-funded tournament. The pool goes straight into the cabinet's container: send
    ///         msg.value == pool for OKB, or approve this hub for `pool` of the ERC-20 (msg.value == 0).
    function createTournament(TournamentParams calldata p) external payable nonReentrant returns (uint256 tid) {
        if (paused) revert Paused();
        if (!tokenAllowed[p.token]) revert TokenNotAllowed();
        if (p.entryFee != 0) revert PaidPoolsNotInV0();
        if (p.pool == 0 || p.end <= p.start || p.end <= block.timestamp || p.end - p.start > MAX_DURATION) {
            revert BadParams();
        }
        uint256 nPrizes = p.prizeBps.length;
        if (nPrizes == 0 || nPrizes > MAX_WINNERS) revert BadParams();
        uint256 sum = uint256(p.creatorBps) + p.platformBps;
        for (uint256 i = 0; i < nPrizes; i++) {
            if (p.prizeBps[i] == 0) revert BadParams();
            sum += p.prizeBps[i];
        }
        if (sum > BPS) revert BadParams();

        (,,, uint32 maxTicks, address container, address creator) = engine.roundInfo(p.cabinetId); // reverts if none

        tid = ++tournamentCount;
        Tournament storage t = _t[tid];
        t.cabinetId = p.cabinetId;
        t.token = p.token;
        t.sponsor = msg.sender;
        t.creator = creator;
        t.platform = platform;
        t.pool = p.pool;
        t.start = p.start;
        t.end = p.end;
        t.bond = p.bond;
        t.perPlayerSeed = p.perPlayerSeed;
        t.creatorBps = p.creatorBps;
        t.platformBps = p.platformBps;
        t.maxTicks = maxTicks;
        _prizeBps[tid] = p.prizeBps;
        committed[p.cabinetId][p.token] += p.pool;

        emit TournamentCreated(tid, p.cabinetId, msg.sender, p.token, p.pool, p.start, p.end, container);
        emit TournamentRules(tid, p.bond, p.perPlayerSeed, p.creatorBps, p.platformBps, p.prizeBps, creator, t.platform);

        // Interaction last: move the pool into the coin box and check that exactly `pool` arrived.
        if (p.token == NATIVE) {
            if (msg.value != p.pool) revert BadDeposit();
            uint256 b0 = container.balance;
            (bool ok,) = container.call{value: p.pool}("");
            if (!ok || container.balance != b0 + p.pool) revert BadDeposit();
        } else {
            if (msg.value != 0) revert BadDeposit();
            uint256 b0 = IERC20Like(p.token).balanceOf(container);
            _safeTransferFrom(p.token, msg.sender, container, p.pool);
            if (IERC20Like(p.token).balanceOf(container) != b0 + p.pool) revert BadDeposit();
        }
    }

    // ================================================================== players

    /// @notice Fix the tournament seed. Anyone may call once `start` is reached; `enter` calls it automatically.
    function open(uint256 tid) external nonReentrant {
        Tournament storage t = _tournament(tid);
        if (t.seeded) revert AlreadyOpen();
        _open(tid, t);
    }

    /// @notice One entry per wallet, any time before `end`.
    function enter(uint256 tid) external nonReentrant {
        Tournament storage t = _tournament(tid);
        if (block.timestamp > t.end) revert Closed();
        if (entered[tid][msg.sender]) revert AlreadyEntered();
        entered[tid][msg.sender] = true;
        _entrants[tid].push(msg.sender);
        emit Entered(tid, msg.sender, _entrants[tid].length - 1);
        if (!t.seeded && block.timestamp >= t.start) _open(tid, t);
    }

    /// @notice Post a run. `nTicks` is the round length: the first gameplay tick whose outputs show OVER = 1, or the
    ///         cabinet's maxTicks. `inputsPacked` is the canonical 4-bit-per-tick replay; `checkpoints[j]` is the
    ///         keccak256 of the canonical state after chunk j (ReplayVerifier). msg.value must equal the bond.
    ///         The full replay is emitted in `Claimed`; storage keeps only its commitment.
    function claim(
        uint256 tid,
        uint16 score,
        uint32 nTicks,
        bytes calldata inputsPacked,
        bytes32[] calldata checkpoints
    ) external payable nonReentrant returns (uint256 claimId) {
        Tournament storage t = _tournament(tid);
        if (!t.seeded) revert NotOpen();
        if (block.timestamp > t.end) revert Closed();
        if (!entered[tid][msg.sender]) revert NotEntered();
        if (msg.value != t.bond) revert BadBond();
        if (nTicks == 0 || nTicks > t.maxTicks) revert BadClaim();
        if (!Cab1.isCanonicalReplay(inputsPacked, nTicks)) revert BadClaim();
        if (checkpoints.length != Cab1.chunkCount(nTicks)) revert BadClaim();
        if (_claimIds[tid].length >= MAX_CLAIMS) revert TooManyClaims();

        bytes32 commitment = keccak256(abi.encode(inputsPacked, checkpoints));
        // Exact replays are only accepted once per tournament (a copied replay is rejected; see docs §5.4).
        bytes32 replayKey = t.perPlayerSeed ? keccak256(abi.encode(msg.sender, commitment)) : commitment;
        if (replaySeen[tid][replayKey]) revert DuplicateReplay();
        replaySeen[tid][replayKey] = true;

        claimId = ++claimCount;
        _claims[claimId] = Claim({
            tid: tid,
            player: msg.sender,
            score: score,
            nTicks: nTicks,
            status: ClaimStatus.Pending,
            blockNumber: uint64(block.number),
            bond: uint96(msg.value),
            commitment: commitment
        });
        _claimIds[tid].push(claimId);
        totalBondsHeld += msg.value;

        uint256 prev = currentClaimOf[tid][msg.sender];
        currentClaimOf[tid][msg.sender] = claimId;
        emit Claimed(tid, claimId, msg.sender, score, nTicks, _seedOf(t, msg.sender), inputsPacked, checkpoints);

        if (prev != 0 && _claims[prev].status == ClaimStatus.Pending) {
            Claim storage old = _claims[prev];
            old.status = ClaimStatus.Superseded;
            _releaseBond(old, msg.sender, prev);
            emit ClaimSuperseded(tid, prev, claimId);
        }
    }

    /// @notice Fraud proof against one chunk of a pending claim. Re-supply the claim's replay and checkpoints (from its
    ///         `Claimed` event) and the canonical state at the chunk start (from your own re-execution). If the chunk
    ///         re-run disagrees with the claim, the claim is invalidated and its bond is credited to you; if it agrees,
    ///         this reverts with ClaimHolds.
    function challenge(
        uint256 claimId,
        uint256 chunkIndex,
        bytes calldata stateAtChunkStart,
        bytes calldata inputsPacked,
        bytes32[] calldata checkpoints
    ) external nonReentrant returns (ReplayVerifier.Verdict verdict) {
        Claim storage c = _claims[claimId];
        if (c.status != ClaimStatus.Pending) revert NotPending();
        if (keccak256(abi.encode(inputsPacked, checkpoints)) != c.commitment) revert BadCommitment();
        verdict = _judge(c, chunkIndex, stateAtChunkStart, inputsPacked, checkpoints);
        if (verdict == ReplayVerifier.Verdict.Holds) revert ClaimHolds();

        c.status = ClaimStatus.Invalid;
        if (currentClaimOf[c.tid][c.player] == claimId) currentClaimOf[c.tid][c.player] = 0;
        emit Challenged(c.tid, claimId, msg.sender, chunkIndex, verdict);
        _releaseBond(c, msg.sender, claimId);
    }

    // ================================================================== settlement

    /// @notice Rank, schedule the payout legs and pay them from the container. Anyone may call, once, after
    ///         end + CHALLENGE_WINDOW. If the batch payout fails (e.g. the engine's OKB float is empty or a recipient
    ///         rejects OKB), the legs stay scheduled and `settle` / `settleLeg` pay them later.
    function finalize(uint256 tid) external nonReentrant {
        Tournament storage t = _tournament(tid);
        if (t.finalized) revert AlreadyFinalized();
        if (block.timestamp <= uint256(t.end) + CHALLENGE_WINDOW) revert TooEarly();
        t.finalized = true;

        uint256[] memory winners = _rank(tid);
        uint16[] storage prize = _prizeBps[tid];
        uint256 pool = t.pool;
        uint256 scheduled;
        Leg[] storage legs = _legs[tid];
        if (winners.length > 0) {
            for (uint256 i = 0; i < winners.length; i++) {
                uint256 amt = pool * prize[i] / BPS;
                scheduled += _addLeg(tid, legs, _claims[winners[i]].player, amt, LegKind.Prize, winners[i]);
            }
            scheduled += _addLeg(tid, legs, t.creator, pool * t.creatorBps / BPS, LegKind.Creator, 0);
            scheduled += _addLeg(tid, legs, t.platform, pool * t.platformBps / BPS, LegKind.Platform, 0);
        }
        // Unawarded ranks, rounding dust, or the whole pool when nobody qualified: back to the sponsor.
        _addLeg(tid, legs, t.sponsor, pool - scheduled, LegKind.Refund, 0);

        _releaseSurvivingBonds(tid);

        emit Finalized(tid, winners.length, winners, legs.length);
        _settle(tid, t);
    }

    /// @notice Retry paying every unpaid leg of a finalized tournament in one batch.
    function settle(uint256 tid) external nonReentrant {
        Tournament storage t = _tournament(tid);
        if (!t.finalized) revert NotFinalized();
        _settle(tid, t);
    }

    /// @notice Pay one leg on its own (isolates a recipient whose transfer keeps failing).
    function settleLeg(uint256 tid, uint256 legIndex) external nonReentrant {
        Tournament storage t = _tournament(tid);
        if (!t.finalized) revert NotFinalized();
        Leg storage l = _legs[tid][legIndex];
        if (l.paid) revert LegPaidAlready();
        _markPaid(tid, t, l, legIndex);
        engine.payout(t.cabinetId, t.token, l.to, l.amount);
    }

    /// @notice Withdraw OKB credited from bonds (refunds, and bonds won by successful challenges).
    function withdraw() external nonReentrant {
        uint256 amt = credit[msg.sender];
        if (amt == 0) revert NothingToWithdraw();
        credit[msg.sender] = 0;
        totalCredit -= amt;
        (bool ok,) = msg.sender.call{value: amt}("");
        if (!ok) revert SendFailed();
        emit Withdrawn(msg.sender, amt);
    }

    // ================================================================== admin (no funds)

    /// @notice Stops new tournaments only. Instant, because it can only prevent new money from being committed.
    ///         Existing tournaments keep running: enter, claim, challenge, finalize and settle are unaffected.
    function setPaused(bool p) external onlyAdmin {
        paused = p;
        emit PausedSet(p);
    }

    function queuePlatform(address p) external onlyAdmin {
        if (p == address(0)) revert BadParams();
        pendingPlatform = p;
        pendingPlatformEta = block.timestamp + CONFIG_DELAY;
        emit PlatformQueued(p, pendingPlatformEta);
    }

    /// @notice Anyone may apply a queued change after the delay. Affects tournaments created afterwards only.
    function applyPlatform() external {
        if (pendingPlatformEta == 0 || block.timestamp < pendingPlatformEta) revert NotQueued();
        platform = pendingPlatform;
        pendingPlatform = address(0);
        pendingPlatformEta = 0;
        emit PlatformSet(platform);
    }

    function queueToken(address token, bool allowed) external onlyAdmin {
        pendingTokenAllowed[token] = allowed;
        pendingTokenEta[token] = block.timestamp + CONFIG_DELAY;
        emit TokenQueued(token, allowed, pendingTokenEta[token]);
    }

    function applyToken(address token) external {
        uint256 eta = pendingTokenEta[token];
        if (eta == 0 || block.timestamp < eta) revert NotQueued();
        tokenAllowed[token] = pendingTokenAllowed[token];
        pendingTokenEta[token] = 0;
        emit TokenSet(token, tokenAllowed[token]);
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

    // ================================================================== views

    function tournament(uint256 tid) external view returns (Tournament memory) {
        return _tournament(tid);
    }

    function prizeBpsOf(uint256 tid) external view returns (uint16[] memory) {
        return _prizeBps[tid];
    }

    function getClaim(uint256 claimId) external view returns (Claim memory) {
        return _claims[claimId];
    }

    function claimCountOf(uint256 tid) external view returns (uint256) {
        return _claimIds[tid].length;
    }

    function claimIdsOf(uint256 tid, uint256 offset, uint256 limit) external view returns (uint256[] memory out) {
        return _slice(_claimIds[tid], offset, limit);
    }

    function entrantCount(uint256 tid) external view returns (uint256) {
        return _entrants[tid].length;
    }

    function entrantsOf(uint256 tid, uint256 offset, uint256 limit) external view returns (address[] memory out) {
        address[] storage a = _entrants[tid];
        if (offset >= a.length) return new address[](0);
        uint256 n = a.length - offset < limit ? a.length - offset : limit;
        out = new address[](n);
        for (uint256 i = 0; i < n; i++) {
            out[i] = a[offset + i];
        }
    }

    function legsOf(uint256 tid) external view returns (Leg[] memory) {
        return _legs[tid];
    }

    /// @notice The current top-K pending claims, ranked exactly as `finalize` would rank them now.
    function leaderboard(uint256 tid) external view returns (uint256[] memory) {
        _tournament(tid);
        return _rank(tid);
    }

    /// @notice The seed a player's round must use (0 before `open`).
    function seedOf(uint256 tid, address player) external view returns (uint16) {
        Tournament storage t = _tournament(tid);
        if (!t.seeded) return 0;
        return _seedOf(t, player);
    }

    /// @notice Everything ReplayVerifier needs for a claim (watchtowers pass this to runChunk / verifyFull).
    function roundOf(uint256 claimId) external view returns (ReplayVerifier.Round memory) {
        Claim storage c = _claims[claimId];
        if (c.status == ClaimStatus.None) revert BadClaim();
        return _round(c, _t[c.tid]);
    }

    // ================================================================== internals

    function _tournament(uint256 tid) internal view returns (Tournament storage t) {
        t = _t[tid];
        if (t.pool == 0) revert NoTournament();
    }

    function _open(uint256 tid, Tournament storage t) internal {
        if (block.timestamp < t.start) revert NotStarted();
        if (block.timestamp > t.end) revert Closed();
        t.tournamentSeed = keccak256(abi.encode(blockhash(block.number - 1), tid));
        t.seeded = true;
        emit TournamentOpened(
            tid, t.tournamentSeed, Cab1.seedFor(t.tournamentSeed, t.cabinetId, address(0)), block.number
        );
    }

    function _judge(
        Claim storage c,
        uint256 chunkIndex,
        bytes calldata stateAtChunkStart,
        bytes calldata inputsPacked,
        bytes32[] calldata checkpoints
    ) internal view returns (ReplayVerifier.Verdict) {
        Tournament storage t = _t[c.tid];
        if (block.timestamp > uint256(t.end) + CHALLENGE_WINDOW || t.finalized) revert WindowOver();
        ReplayVerifier.ChunkCase memory cc;
        cc.round = _round(c, t);
        cc.inputsPacked = inputsPacked;
        cc.checkpoints = checkpoints;
        cc.chunkIndex = chunkIndex;
        cc.stateAtChunkStart = stateAtChunkStart;
        return verifier.judgeChunk(cc);
    }

    function _seedOf(Tournament storage t, address player) internal view returns (uint16) {
        return Cab1.seedFor(t.tournamentSeed, t.cabinetId, t.perPlayerSeed ? player : address(0));
    }

    function _round(Claim storage c, Tournament storage t) internal view returns (ReplayVerifier.Round memory r) {
        (ITapeOutProcessor processor, uint256 circuitId, uint32 nState,,,) = engine.roundInfo(t.cabinetId);
        r = ReplayVerifier.Round({
            processor: processor,
            circuitId: circuitId,
            nState: nState,
            seed: _seedOf(t, c.player),
            maxTicks: t.maxTicks,
            nTicks: c.nTicks,
            score: c.score
        });
    }

    /// @dev Top-K pending claims with score > 0, by score descending; ties go to the earlier claim (lower claimId).
    ///      Superseded and invalidated claims never rank. A player has at most one pending claim.
    function _rank(uint256 tid) internal view returns (uint256[] memory winners) {
        uint256 k = _prizeBps[tid].length;
        uint256[] memory top = new uint256[](k);
        uint16[] memory topScore = new uint16[](k);
        uint256 n;
        uint256[] storage ids = _claimIds[tid];
        for (uint256 i = 0; i < ids.length; i++) {
            Claim storage c = _claims[ids[i]];
            if (c.status != ClaimStatus.Pending || c.score == 0) continue;
            uint16 s = c.score;
            if (n == k && s <= topScore[k - 1]) continue; // ids ascend, so an equal score never displaces
            uint256 pos = n < k ? n : k - 1;
            while (pos > 0 && topScore[pos - 1] < s) {
                top[pos] = top[pos - 1];
                topScore[pos] = topScore[pos - 1];
                pos--;
            }
            top[pos] = ids[i];
            topScore[pos] = s;
            if (n < k) n++;
        }
        winners = new uint256[](n);
        for (uint256 i = 0; i < n; i++) {
            winners[i] = top[i];
        }
    }

    function _addLeg(uint256 tid, Leg[] storage legs, address to, uint256 amount, LegKind kind, uint256 claimId)
        internal
        returns (uint256)
    {
        if (amount == 0) return 0;
        legs.push(Leg({to: to, amount: amount, kind: kind, claimId: claimId, paid: false}));
        emit LegScheduled(tid, legs.length - 1, kind, to, amount, claimId);
        return amount;
    }

    function _markPaid(uint256 tid, Tournament storage t, Leg storage l, uint256 legIndex) internal {
        l.paid = true;
        t.paidOut += l.amount;
        committed[t.cabinetId][t.token] -= l.amount;
        emit LegPaid(tid, legIndex, l.to, l.amount);
    }

    /// @dev Effects first (legs marked paid), then one engine call. On failure every effect is rolled back by hand
    ///      (the engine call reverted, so nothing left the container) and the legs stay payable.
    function _settle(uint256 tid, Tournament storage t) internal {
        Leg[] storage legs = _legs[tid];
        uint256 n;
        for (uint256 i = 0; i < legs.length; i++) {
            if (!legs[i].paid) n++;
        }
        if (n == 0) return;
        address[] memory to = new address[](n);
        uint256[] memory amounts = new uint256[](n);
        uint256[] memory idx = new uint256[](n);
        uint256 j;
        for (uint256 i = 0; i < legs.length; i++) {
            if (legs[i].paid) continue;
            to[j] = legs[i].to;
            amounts[j] = legs[i].amount;
            idx[j] = i;
            j++;
            legs[i].paid = true;
            t.paidOut += legs[i].amount;
            committed[t.cabinetId][t.token] -= legs[i].amount;
        }
        try engine.payoutBatch(t.cabinetId, t.token, to, amounts) {
            for (uint256 i = 0; i < n; i++) {
                emit LegPaid(tid, idx[i], to[i], amounts[i]);
            }
        } catch (bytes memory reason) {
            for (uint256 i = 0; i < n; i++) {
                legs[idx[i]].paid = false;
                t.paidOut -= amounts[i];
                committed[t.cabinetId][t.token] += amounts[i];
            }
            emit SettlementDeferred(tid, reason);
        }
    }

    /// @dev Bonds of claims that survived the window go back to their players (totals updated once).
    function _releaseSurvivingBonds(uint256 tid) internal {
        uint256[] storage ids = _claimIds[tid];
        uint256 released;
        for (uint256 i = 0; i < ids.length; i++) {
            Claim storage c = _claims[ids[i]];
            uint256 b = c.bond;
            if (c.status != ClaimStatus.Pending || b == 0) continue;
            c.bond = 0;
            credit[c.player] += b;
            released += b;
            emit BondCredited(c.player, ids[i], b);
        }
        totalBondsHeld -= released;
        totalCredit += released;
    }

    function _releaseBond(Claim storage c, address to, uint256 claimId) internal {
        uint256 b = c.bond;
        if (b == 0) return;
        c.bond = 0;
        totalBondsHeld -= b;
        credit[to] += b;
        totalCredit += b;
        emit BondCredited(to, claimId, b);
    }

    function _safeTransferFrom(address token, address from, address to, uint256 amount) internal {
        (bool ok, bytes memory ret) = token.call(abi.encodeCall(IERC20Like.transferFrom, (from, to, amount)));
        if (!ok || (ret.length > 0 && (ret.length < 32 || !abi.decode(ret, (bool)))) || token.code.length == 0) {
            revert BadDeposit();
        }
    }

    function _slice(uint256[] storage a, uint256 offset, uint256 limit) internal view returns (uint256[] memory out) {
        if (offset >= a.length) return new uint256[](0);
        uint256 n = a.length - offset < limit ? a.length - offset : limit;
        out = new uint256[](n);
        for (uint256 i = 0; i < n; i++) {
            out[i] = a[offset + i];
        }
    }
}
