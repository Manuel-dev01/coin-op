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
///         3. `enter`: one entry per wallet. `commit` (until `end`): an entrant posts a hash of the run + bond, so no
///            replay is public while anyone can still play. `reveal` (after `end`, for revealWindow): the run itself.
///         4. `challenge` (anyone, from the reveal until end + revealWindow + CHALLENGE_WINDOW): one chunk is re-run with the processor's `step()`
///            through ReplayVerifier. A fraud proof invalidates the claim and credits its bond to the challenger.
///         5. `finalize` (anyone, after end + revealWindow + CHALLENGE_WINDOW, once): ranks the surviving claims and pays, from the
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
    uint256 public constant MAX_CLAIMS = 5000; // committers per tournament; bounds finalize's scan
    uint256 public constant MIN_REVEAL_WINDOW = 10 minutes;
    uint256 public constant MAX_REVEAL_WINDOW = 2 days;
    uint256 public constant MAX_DURATION = 30 days;
    uint256 public constant CONFIG_DELAY = 1 days;

    enum ClaimStatus {
        None,
        Pending, // revealed; counts at finalize unless invalidated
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
        uint32 revealWindow; // seconds after `end` in which commitments can be revealed
        uint96 bond; // OKB per player, may be 0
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
        uint32 revealWindow;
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
        uint32 commitSeq; // order of the player's final commit; breaks ties
        uint96 bond;
        bytes32 commitment; // keccak256(abi.encode(inputsPacked, checkpoints))
    }

    struct Commitment {
        bytes32 hash;
        uint96 bond; // moves to the claim on reveal
        uint32 seq;
        bool revealed;
    }

    struct Reveal {
        uint16 score;
        uint32 nTicks;
        bytes32 salt;
        bytes inputsPacked;
        bytes32[] checkpoints;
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
    mapping(uint256 => mapping(address => Commitment)) internal _commits;
    mapping(uint256 => uint256) public commitCountOf; // tid => players with a commitment
    mapping(uint256 => uint32) public commitSeqOf; // tid => last commit sequence number
    mapping(uint256 => Leg[]) internal _legs;

    uint256 public claimCount;
    mapping(uint256 => Claim) internal _claims; // claimId (1-based)

    mapping(uint256 => mapping(address => uint256)) public committed; // cabinetId => token => unpaid pool total
    mapping(address => uint256) public credit; // OKB bonds owed (pull)
    uint256 public totalCredit;
    uint256 public totalBondsHeld; // bonds of unrevealed commitments and Pending claims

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
        uint32 revealWindow,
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
    event Committed(uint256 indexed tid, address indexed player, bytes32 commitHash, uint32 seq);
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
    error BadReveal();
    error AlreadyRevealed();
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
        if (p.revealWindow < MIN_REVEAL_WINDOW || p.revealWindow > MAX_REVEAL_WINDOW) revert BadParams();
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
        t.revealWindow = p.revealWindow;
        t.bond = p.bond;
        t.perPlayerSeed = p.perPlayerSeed;
        t.creatorBps = p.creatorBps;
        t.platformBps = p.platformBps;
        t.maxTicks = maxTicks;
        _prizeBps[tid] = p.prizeBps;
        committed[p.cabinetId][p.token] += p.pool;

        emit TournamentCreated(tid, p.cabinetId, msg.sender, p.token, p.pool, p.start, p.end, container);
        emit TournamentRules(
            tid, p.revealWindow, p.bond, p.perPlayerSeed, p.creatorBps, p.platformBps, p.prizeBps, creator, t.platform
        );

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

    /// @notice Commit to a run while the tournament is live. `commitHash` (see `hashRun`) hides the replay and score until
    ///         the tournament is over, so nobody can copy or extend it. The first commit pays the bond (msg.value ==
    ///         bond); a later commit by the same player replaces the hash, costs nothing more (msg.value == 0) and takes
    ///         a new, later place in the tie order. A commit that is never revealed cannot rank.
    function commit(uint256 tid, bytes32 commitHash) external payable nonReentrant {
        Tournament storage t = _tournament(tid);
        if (!t.seeded) revert NotOpen();
        if (block.timestamp > t.end) revert Closed();
        if (!entered[tid][msg.sender]) revert NotEntered();
        if (commitHash == bytes32(0)) revert BadClaim();
        Commitment storage k = _commits[tid][msg.sender];
        if (k.hash == bytes32(0)) {
            if (msg.value != t.bond) revert BadBond();
            if (commitCountOf[tid] >= MAX_CLAIMS) revert TooManyClaims();
            commitCountOf[tid]++;
            k.bond = uint96(msg.value);
            totalBondsHeld += msg.value;
        } else if (msg.value != 0) {
            revert BadBond();
        }
        k.hash = commitHash;
        k.seq = ++commitSeqOf[tid];
        emit Committed(tid, msg.sender, commitHash, k.seq);
    }

    /// @notice Open a commitment, after `end` and until `end + revealWindow`. Anyone may relay it: the hash fixes the
    ///         player, who alone gets the prize and the bond. `nTicks` is the round length: the first gameplay tick whose
    ///         outputs show OVER = 1, or the cabinet's maxTicks. `inputsPacked` is the canonical 4-bit-per-tick replay;
    ///         `checkpoints[j]` is the keccak256 of the canonical state after chunk j (ReplayVerifier). The full replay
    ///         is emitted in `Claimed`; storage keeps only its commitment.
    function reveal(uint256 tid, address player, Reveal calldata r) external nonReentrant returns (uint256 claimId) {
        Tournament storage t = _tournament(tid);
        if (block.timestamp <= t.end) revert TooEarly();
        if (block.timestamp > revealDeadline(tid)) revert Closed();
        Commitment storage k = _commits[tid][player];
        if (k.hash == bytes32(0) || k.hash != hashRun(tid, player, r)) revert BadReveal();
        if (k.revealed) revert AlreadyRevealed();
        if (r.nTicks == 0 || r.nTicks > t.maxTicks) revert BadClaim();
        if (!Cab1.isCanonicalReplay(r.inputsPacked, r.nTicks)) revert BadClaim();
        if (r.checkpoints.length != Cab1.chunkCount(r.nTicks)) revert BadClaim();

        k.revealed = true;
        claimId = ++claimCount;
        _claims[claimId] = Claim({
            tid: tid,
            player: player,
            score: r.score,
            nTicks: r.nTicks,
            status: ClaimStatus.Pending,
            blockNumber: uint64(block.number),
            commitSeq: k.seq,
            bond: k.bond,
            commitment: keccak256(abi.encode(r.inputsPacked, r.checkpoints))
        });
        k.bond = 0; // now held by the claim; totalBondsHeld is unchanged
        _claimIds[tid].push(claimId);
        currentClaimOf[tid][player] = claimId;
        emit Claimed(tid, claimId, player, r.score, r.nTicks, _seedOf(t, player), r.inputsPacked, r.checkpoints);
    }

    /// @notice After the reveal window, credit back the bond of a commitment that was never revealed.
    function reclaimBond(uint256 tid, address player) external nonReentrant {
        if (block.timestamp <= revealDeadline(tid)) revert TooEarly();
        Commitment storage k = _commits[tid][player];
        uint256 b = k.bond;
        if (b == 0) revert NothingToWithdraw();
        k.bond = 0;
        totalBondsHeld -= b;
        credit[player] += b;
        totalCredit += b;
        emit BondCredited(player, 0, b);
    }

    /// @notice The hash to pass to `commit`. Bound to this chain, hub, tournament and player, so a copied hash cannot be
    ///         revealed by anyone else. `salt` must be 32 random bytes kept secret until the reveal. Compute it locally:
    ///         sending a run to a third-party RPC before `end` discloses it.
    function hashRun(uint256 tid, address player, Reveal calldata r) public view returns (bytes32) {
        return keccak256(
            abi.encode(
                block.chainid, address(this), tid, player, r.score, r.nTicks, r.inputsPacked, r.checkpoints, r.salt
            )
        );
    }

    function revealDeadline(uint256 tid) public view returns (uint256) {
        Tournament storage t = _tournament(tid);
        return uint256(t.end) + t.revealWindow;
    }

    /// @notice Last second at which a claim can be challenged; `finalize` works after it.
    function challengeDeadline(uint256 tid) public view returns (uint256) {
        return revealDeadline(tid) + CHALLENGE_WINDOW;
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
    ///         `challengeDeadline`. If the batch payout fails (e.g. the engine's OKB float is empty or a recipient
    ///         rejects OKB), the legs stay scheduled and `settle` / `settleLeg` pay them later.
    function finalize(uint256 tid) external nonReentrant {
        Tournament storage t = _tournament(tid);
        if (t.finalized) revert AlreadyFinalized();
        if (block.timestamp <= challengeDeadline(tid)) revert TooEarly();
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

    function commitmentOf(uint256 tid, address player) external view returns (Commitment memory) {
        return _commits[tid][player];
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
        if (block.timestamp > challengeDeadline(c.tid) || t.finalized) revert WindowOver();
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

    /// @dev Top-K pending claims with score > 0, by score descending; ties go to the earlier commit (lower
    ///      commitSeq, whatever the reveal order). Invalidated and unrevealed runs never rank. One claim per player.
    function _rank(uint256 tid) internal view returns (uint256[] memory winners) {
        uint256 k = _prizeBps[tid].length;
        uint256[] memory top = new uint256[](k);
        uint16[] memory topScore = new uint16[](k);
        uint32[] memory topSeq = new uint32[](k);
        uint256 n;
        uint256[] storage ids = _claimIds[tid];
        for (uint256 i = 0; i < ids.length; i++) {
            Claim storage c = _claims[ids[i]];
            if (c.status != ClaimStatus.Pending || c.score == 0) continue;
            uint16 s = c.score;
            uint32 q = c.commitSeq;
            if (n == k && !_beats(s, q, topScore[k - 1], topSeq[k - 1])) continue;
            uint256 pos = n < k ? n : k - 1;
            while (pos > 0 && _beats(s, q, topScore[pos - 1], topSeq[pos - 1])) {
                top[pos] = top[pos - 1];
                topScore[pos] = topScore[pos - 1];
                topSeq[pos] = topSeq[pos - 1];
                pos--;
            }
            top[pos] = ids[i];
            topScore[pos] = s;
            topSeq[pos] = q;
            if (n < k) n++;
        }
        winners = new uint256[](n);
        for (uint256 i = 0; i < n; i++) {
            winners[i] = top[i];
        }
    }

    function _beats(uint16 s, uint32 q, uint16 s2, uint32 q2) internal pure returns (bool) {
        return s > s2 || (s == s2 && q < q2);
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
