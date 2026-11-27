/** Lazy chunk: tournament list, detail, play, and Me. */
import { useState } from "react";
import { usePlaySession } from "../../lib/hooks";
import {
  cabinetFor, useAction, useAttempts, useChainNow, useNetlistCheck, useStorageRisk, useTournament, useTournamentDef, useTournaments, type TournamentCtx,
} from "../../lib/arena";
import { deployment, origin, store, wallet } from "../../lib/app";
import { bpsPct, duration, formatUnits, localTime, windowText } from "../../lib/format";
import { pick, useI18n, type MsgKey } from "../../lib/i18n";
import { href } from "../../lib/router";
import { useWallet } from "../../lib/wallet";
import type { Attempt } from "../../engine/attempts";
import type { CabinetDef } from "../../engine/cabinet";
import type { TournamentSummary } from "../../engine/chain";
import { canFinalize, challengeDeadline, phaseDeadline, phaseOf, prizeFor, revealDeadline, ZERO_HASH, type Phase, type Tournament } from "../../engine/tournament";
import { AddrLink, Dots, phosphor, Stat } from "../components/Bits";
import { ActionButton, ActionStatus, ClaimPanel, CommitSheet, CreditPanel, ErrorLine, Leaderboard, StorageNotice } from "../components/Claim";
import { PlayStage } from "../components/PlayStage";

function NotLive() {
  const { t } = useI18n();
  return (
    <div className="card empty">
      <h3>{t("t.notLive")}</h3>
      <p className="small dim">{t("t.notLiveBody")}</p>
      <a className="btn btn-primary" href={href("arcade")}>▶ {t("nav.play")}</a>
    </div>
  );
}

const COUNT: Partial<Record<Phase, MsgKey>> = {
  upcoming: "t.startsIn", unopened: "t.endsIn", live: "t.endsIn", reveal: "t.revealIn", challenge: "t.challengeIn",
};
function PhaseBadge({ phase }: { phase: Phase }) {
  const { t } = useI18n();
  const cls = phase === "live" ? "ok" : phase === "reveal" || phase === "settling" || phase === "challenge" ? "warn" : "dim";
  return <span className={`badge ${cls}`}>{t(`t.phase.${phase}` as MsgKey)}</span>;
}
function CountStat({ tt, phase, now }: { tt: Tournament; phase: Phase; now: bigint }) {
  const { t } = useI18n();
  const d = phaseDeadline(tt, now);
  const k = COUNT[phase];
  return k && d !== null ? <Stat k={t(k)}>{duration(d - now)}</Stat> : null;
}

function TournamentCard({ s, now }: { s: TournamentSummary; now: bigint }) {
  const { t, lang } = useI18n();
  const def = cabinetFor(s.cabinet);
  const phase = phaseOf(s.t, now);
  return (
    <a className="card" style={{ ...phosphor(def), textDecoration: "none", color: "inherit" }} href={href("tournament", s.t.tid.toString())}>
      <div className="row between">
        <h3 className="marquee">{def ? pick(lang, def.name) : `#${s.cabinet.circuitId}`}</h3>
        <PhaseBadge phase={phase} />
      </div>
      <p className="small dim">{t("t.n", { id: s.t.tid.toString() })} · {t("t.free")}</p>
      <div className="stats">
        <Stat k={t("t.pool")}>{formatUnits(s.t.pool, s.token.decimals)} {s.token.symbol}</Stat>
        <CountStat tt={s.t} phase={phase} now={now} />
        <Stat k={t("t.entered")}>{s.entrants}</Stat>
        <Stat k={t("t.committed")}>{s.commits}</Stat>
      </div>
      <b style={{ color: "var(--amber)" }}>{t("t.open")}</b>
    </a>
  );
}

export function TournamentsPage() {
  const { t } = useI18n();
  const l = useTournaments();
  const now = useChainNow();
  return (
    <>
      <h1>{t("t.title")}</h1>
      {!l.live ? (
        <NotLive />
      ) : !l.data || now === null ? (
        <p className="dim row">{l.error ? `! ${t("common.rpcNone")}` : <><Dots />{t("common.loading")}</>}</p>
      ) : (
        <>
          {l.error && <p className="small warn">! {t("common.rpcDown")}</p>}
          {l.data.items.length === 0 && (
            <div className="card empty">
              <h3>{t("t.none")}</h3>
              <p className="small dim">{t("t.noneBody")}</p>
              <a className="btn btn-primary" href={href("arcade")}>▶ {t("nav.play")}</a>
            </div>
          )}
          <div className="grid">{l.data.items.map((s) => <TournamentCard key={s.t.tid.toString()} s={s} now={now} />)}</div>
        </>
      )}
    </>
  );
}

/** Tournament secrets live in one origin's storage only (docs/DEPLOY.md §A.2): elsewhere, send the player to the lobby. */
function OriginGate({ path }: { path: string }) {
  const { t } = useI18n();
  return (
    <div className="card flag">
      <p>{t("origin.wrong")}</p>
      {origin.lobby ? <a className="btn btn-primary" href={origin.lobby + path}>{t("origin.go")}</a> : <p className="small dim">{t("origin.none")}</p>}
      <p className="small dim mono">{t("origin.here", { host: origin.host })}</p>
    </div>
  );
}

// ------------------------------------------------------------------ detail

export function parseTid(s: string | undefined): bigint | null {
  return s && /^[1-9]\d{0,18}$/.test(s) ? BigInt(s) : null;
}

/** Loading / not live / not found wrapper shared by detail and play. */
function WithTournament({ id, children }: { id: string | undefined; children: (ctx: TournamentCtx) => JSX.Element }) {
  const { t } = useI18n();
  const tid = parseTid(id);
  const r = useTournament(origin.allowed ? tid : null);
  if (!r.live) return <NotLive />;
  if (!origin.allowed) return <OriginGate path={tid === null ? "#/tournaments" : `#/tournament/${tid}`} />;
  if (tid === null) return <p className="error">✗ {t("t.notFound")}</p>;
  if (!r.data) {
    if (r.error && /tournament failed/.test(r.error)) return <p className="error">✗ {t("t.notFound")}</p>;
    return <p className="dim row">{r.error ? `! ${t("common.rpcNone")}` : <><Dots />{t("common.loading")}</>}</p>;
  }
  return (
    <>
      {r.error && <p className="small warn">! {t("common.rpcDown")}</p>}
      {children(r.data)}
    </>
  );
}

export function TournamentPage({ id, onConnect }: { id: string | undefined; onConnect: () => void }) {
  const { t } = useI18n();
  return (
    <>
      <a className="small" href={href("tournaments")}>‹ {t("t.title")}</a>
      <WithTournament id={id}>{(ctx) => <Detail ctx={ctx} onConnect={onConnect} />}</WithTournament>
    </>
  );
}

function Detail({ ctx, onConnect }: { ctx: TournamentCtx; onConnect: () => void }) {
  const { t, lang } = useI18n();
  const { view, phase, now, def } = ctx;
  const tt = view.t;
  const amt = (v: bigint) => `${formatUnits(v, view.token.decimals)} ${view.token.symbol}`;
  return (
    <div className="stack" style={phosphor(def)}>
      <div className="row between">
        <h1 className="marquee">{def ? pick(lang, def.name) : `#${view.cabinet.circuitId}`}</h1>
        <PhaseBadge phase={phase} />
      </div>
      <p className="small dim">{t("t.n", { id: tt.tid.toString() })} · {t("t.free")}</p>
      <div className="card">
        <div className="stats">
          <Stat k={t("t.pool")}>{amt(tt.pool)}</Stat>
          <CountStat tt={tt} phase={phase} now={now} />
          <Stat k={t("t.entered")}>{view.entrants}</Stat>
          <Stat k={t("t.committed")}>{view.commits}</Stat>
          {now > tt.end && <Stat k={t("t.revealed")}>{view.claims}</Stat>}
        </div>
      </div>

      <Entry ctx={ctx} onConnect={onConnect} />
      <ClaimPanel ctx={ctx} />
      <CreditPanel ctx={ctx} />
      <Leaderboard ctx={ctx} />
      {canFinalize(tt, now) && ctx.player?.kind !== "awaitingFinalize" && <FinalizeCard ctx={ctx} onConnect={onConnect} />}

      <section className="card">
        <h2 style={{ margin: 0 }}>{t("t.prizes")}</h2>
        <div>
          {view.prizeBps.map((b, i) => (
            <div className="kvrow" key={i}><span className="label">{t("t.rank", { n: i + 1 })}</span><span className="mono">{amt(prizeFor(tt, view.prizeBps, i + 1))} ({bpsPct(b)}%)</span></div>
          ))}
        </div>
        <p className="small dim">{t("t.split", { creator: bpsPct(tt.creatorBps), platform: bpsPct(tt.platformBps) })}</p>
        <div>
          <div className="kvrow"><span className="label">{t("t.coinBox")}</span><AddrLink addr={view.cabinet.container} /></div>
          <div className="kvrow"><span className="label">{t("t.sponsor")}</span><AddrLink addr={tt.sponsor} /></div>
        </div>
      </section>

      <section className="card">
        <h2 style={{ margin: 0 }}>{t("t.times")}</h2>
        <div>
          {([["t.start", tt.start], ["t.end", tt.end], ["t.revealBy", revealDeadline(tt)], ["t.challengeBy", challengeDeadline(tt)]] as const).map(([k, v]) => (
            <div className="kvrow" key={k}><span className="label">{t(k)}</span><span className="mono">{localTime(v, lang)}</span></div>
          ))}
        </div>
        <p className="small dim">{t("t.timesNote")}</p>
      </section>

      <section className="card">
        <h2 style={{ margin: 0 }}>{t("t.rules")}</h2>
        <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
          <li>{t(tt.perPlayerSeed ? "t.rule.seedOwn" : "t.rule.seed")}</li>
          <li>{t("t.rule.attempts")}</li>
          <li>{t("t.rule.commit")}</li>
          <li>{t("t.rule.reveal", { window: windowText(tt.revealWindow, lang) })}</li>
          <li>{t("t.rule.check")}</li>
          {tt.bond > 0n && <li>{t("t.rule.bond", { bond: formatUnits(tt.bond, 18) })}</li>}
        </ul>
        <p className="notice warn-n">{t("t.unaudited")}</p>
      </section>
    </div>
  );
}

/** Enter / open / go and play. */
function Entry({ ctx, onConnect }: { ctx: TournamentCtx; onConnect: () => void }) {
  const { t } = useI18n();
  const w = useWallet();
  const a = useAction(ctx.refresh);
  const { player: s, phase, view } = ctx;
  const tid = view.t.tid;
  const open = phase === "unopened";
  const before = phase === "upcoming" || open || phase === "live";
  if (w.status !== "connected")
    return before ? <button className="btn btn-primary btn-block" type="button" onClick={onConnect}>{t("t.connectToEnter")}</button> : null;
  if (!s) return <p className="dim row"><Dots />{t("common.loading")}</p>;
  return (
    <>
      {before && <StorageNotice />}
      {s.kind === "notEntered" && (s.canEnter
        ? <ActionButton a={a} onClick={() => void a.run((x, onTx) => ctx.a.flow.enter(tid, x, onTx))}>{t("t.enter")}</ActionButton>
        : <p className="notice">{t("t.closedNoEntry")}</p>)}
      {s.kind === "entered" && s.waiting === "start" && <p className="notice">✓ {t("t.waitStart")}</p>}
      {s.kind === "entered" && s.waiting === "open" && (
        <>
          <p className="small dim">{t("t.openNote")}</p>
          <ActionButton a={a} onClick={() => void a.run((x, onTx) => ctx.a.flow.open(tid, x, onTx))}>{t("t.openBtn")}</ActionButton>
        </>
      )}
      {((s.kind === "entered" && s.waiting === "commit") || s.kind === "committed") && (
        <a className="btn btn-primary btn-block" href={href("tournament", tid.toString(), "play")}>▶ {t("t.playRun")}</a>
      )}
      {s.kind === "missedCommit" && <p className="notice">{t("t.missedCommit")}</p>}
      <ActionStatus a={a} />
    </>
  );
}

function FinalizeCard({ ctx, onConnect }: { ctx: TournamentCtx; onConnect: () => void }) {
  const { t } = useI18n();
  const w = useWallet();
  const a = useAction(ctx.refresh);
  return (
    <section className="card">
      <p>{t("claim.waitFinal")}</p>
      {w.status === "connected"
        ? <ActionButton a={a} kind="btn-second" onClick={() => void a.run((x, onTx) => ctx.a.flow.finalize(ctx.view.t.tid, x, onTx))}>{t("claim.finalize")}</ActionButton>
        : <button className="btn btn-second btn-block" type="button" onClick={onConnect}>{t("wallet.connectShort")}</button>}
      <ActionStatus a={a} />
    </section>
  );
}

// ------------------------------------------------------------------ play

export function TournamentPlayPage({ id, onConnect }: { id: string | undefined; onConnect: () => void }) {
  const { t } = useI18n();
  return (
    <>
      <a className="small" href={href("tournament", id ?? "")}>{t("play.back")}</a>
      <WithTournament id={id}>{(ctx) => <PlayGate ctx={ctx} onConnect={onConnect} />}</WithTournament>
    </>
  );
}

function PlayGate({ ctx, onConnect }: { ctx: TournamentCtx; onConnect: () => void }) {
  const { t } = useI18n();
  const w = useWallet();
  const def = useTournamentDef(ctx);
  const chip = useNetlistCheck(ctx);
  const s = ctx.player;
  if (w.status !== "connected") return <button className="btn btn-primary btn-block" type="button" onClick={onConnect}>{t("t.connectToEnter")}</button>;
  if (chip === "noCabinet") return <p className="notice bad-n">✗ {t("t.noCabinet")}</p>;
  if (chip === "mismatch") return <p className="notice bad-n">✗ {t("t.mismatch")}</p>;
  if (chip !== "match" || !s || !def) return <p className="dim row"><Dots />{t("t.checkingChip")}</p>;
  const playable = (s.kind === "entered" && s.waiting === "commit") || s.kind === "committed";
  if (!playable) {
    const key: MsgKey = s.kind === "notEntered" ? (s.canEnter ? "flow.notEntered" : "t.closedNoEntry") : s.kind === "entered" ? "flow.notOpen" : "flow.closed";
    return (
      <div className="card">
        <p>{t(key)}</p>
        <a className="btn btn-primary" href={href("tournament", ctx.view.t.tid.toString())}>{t("play.back")}</a>
      </div>
    );
  }
  return <Play ctx={ctx} def={def} seed={ctx.view.player!.seed} />;
}

function Play({ ctx, def, seed }: { ctx: TournamentCtx; def: CabinetDef; seed: number }) {
  const { t } = useI18n();
  const { list, add } = useAttempts(ctx);
  const { session, snap } = usePlaySession(def, seed, (e) => add({ seed: e.seed, score: e.out.score, over: e.out.over, log: e.log }));
  const risk = useStorageRisk();
  const [picked, setPicked] = useState<Attempt | null>(null);
  const committed = ctx.view.player!.commitment.hash;
  const myRun = committed !== ZERO_HASH ? ctx.myRun : null;
  return (
    <div className="stack" style={phosphor(def)}>
      <p className="notice">{t("play.banner")}</p>
      <PlayStage def={def} session={session} snap={snap} />
      <div className="player">
        <section className="card">
          <h2 style={{ margin: 0 }}>{t("play.attempts")}</h2>
          <p className="small ok">✓ {t("t.chipOk")}</p>
          <StorageNotice />
          {(!store || risk?.level === "blocked") && <p className="small warn">! {t("play.memOnly")}</p>}
          {list.length === 0 && <p className="dim">{t("play.none")}</p>}
          {list.slice(0, 10).map((x) => (
            <div className="row between" key={x.id}>
              <span className="mono">{t("play.attempt", { score: x.score, ticks: x.nTicks })}</span>
              {myRun && myRun.inputsPacked === x.packed && myRun.nTicks === x.nTicks ? (
                <span className="badge ok">{t("play.committed")}</span>
              ) : (
                <button className="btn btn-small" type="button" disabled={snap.phase === "playing" || x.score === 0 || risk?.level === "blocked"} onClick={() => setPicked(x)}>{t("play.pick")}</button>
              )}
            </div>
          ))}
          <p className="small dim">{t("play.noShare")}</p>
        </section>
      </div>
      {picked && <CommitSheet ctx={ctx} attempt={picked} onClose={() => setPicked(null)} />}
    </div>
  );
}

// ------------------------------------------------------------------ me

export function MePage({ onConnect }: { onConnect: () => void }) {
  const { t, lang, setLang } = useI18n();
  const w = useWallet();
  return (
    <>
      <h1>{t("nav.me")}</h1>
      <section className="card">
        <h2 style={{ margin: 0 }}>{t("me.wallet")}</h2>
        {w.status === "connected" && w.account ? (
          <>
            <AddrLink addr={w.account} />
            {w.wrongNetwork && <p className="warn">{t("wallet.wrongTag")}</p>}
            <button className="btn" type="button" onClick={() => wallet.disconnect()}>{t("wallet.disconnect")}</button>
          </>
        ) : (
          <>
            <p className="small dim">{t("me.practice")}</p>
            <button className="btn btn-primary" type="button" onClick={onConnect}>{t("wallet.connectShort")}</button>
          </>
        )}
      </section>
      <section className="card">
        <h2 style={{ margin: 0 }}>{t("me.runs")}</h2>
        {!deployment() ? <p className="small dim">{t("t.notLiveBody")}</p> : w.account ? <MyTournaments /> : <p className="small dim">{t("me.noRunsBody")}</p>}
      </section>
      <section className="card">
        <h2 style={{ margin: 0 }}>{t("me.settings")}</h2>
        <div className="row between"><span>{t("me.language")}</span><button className="btn btn-small" type="button" onClick={() => setLang(lang === "en" ? "zh" : "en")}>{t("lang.toggle")}</button></div>
      </section>
    </>
  );
}

function MyTournaments() {
  const { t } = useI18n();
  const l = useTournaments();
  if (!l.data) return l.error ? <ErrorLine e={{ key: "common.rpcNone" }} /> : <p className="dim row"><Dots />{t("common.loading")}</p>;
  const ids = l.data.items.slice(0, 5).map((s) => s.t.tid);
  if (!ids.length) return <p className="small dim">{t("me.noRunsBody")}</p>;
  return <>{ids.map((id) => <MyRow key={id.toString()} tid={id} />)}</>;
}

const MINE: Partial<Record<string, MsgKey>> = {
  entered: "t.waitStart", missedCommit: "t.missedCommit", committed: "claim.committed", revealOpen: "claim.revealOpen",
  missedReveal: "claim.missed", awaitingFinalize: "claim.waitFinal", invalidated: "claim.invalid", paid: "claim.paidHead",
};
function MyRow({ tid }: { tid: bigint }) {
  const { t, lang } = useI18n();
  const r = useTournament(tid);
  const s = r.data?.player;
  if (!r.data || !s || s.kind === "notEntered") return null;
  const k = s.kind === "entered" && s.waiting !== "start" ? "t.playRun" : MINE[s.kind];
  const amount = "amount" in s ? formatUnits(s.amount, r.data.view.token.decimals) : "";
  const text =
    s.kind === "revealed" ? t("claim.revealed", { score: s.claim.score, time: localTime(s.challengeUntil, lang) })
    : s.kind === "notRanked" ? t("claim.notRanked", { score: s.claim.score })
    : s.kind === "won" ? t("claim.won", { amount, token: r.data.view.token.symbol })
    : k ? t(k) : "";
  return (
    <a className={"card " + (s.kind === "revealOpen" ? "hot" : "")} style={{ textDecoration: "none", color: "inherit" }} href={href("tournament", tid.toString())}>
      <div className="row between"><b>{t("t.n", { id: tid.toString() })}</b><PhaseBadge phase={r.data.phase} /></div>
      <p className="small">{text}{amount && s.kind === "paid" ? ` ${amount} ${r.data.view.token.symbol}` : ""}</p>
    </a>
  );
}
