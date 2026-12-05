/**
 * Lazy chunk: tournaments list (App 1 · 05), detail + leaderboard (06), entered (09), tournament play, Me (App 3 · 19)
 * and Settings (20). Behind the undeployed-contracts gate every tournament screen says "coming soon".
 * Commit-reveal states the designs lack are drawn in their style (components/Claim.tsx).
 */
import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import {
  cabinetFor, useAction, useAttempts, useChainNow, useNetlistCheck, useStorageRisk, useTournament, useTournamentDef, useTournaments, type TournamentCtx,
} from "../../lib/arena";
import { deployment, origin, store, wallet } from "../../lib/app";
import { explorerAddress } from "../../config/deployments";
import { bpsPct, duration, formatUnits, localTime, shortAddr, windowText } from "../../lib/format";
import { pick, useI18n, type MsgKey } from "../../lib/i18n";
import { href } from "../../lib/router";
import { setSettings, useSettings } from "../../lib/settings";
import { useWallet } from "../../lib/wallet";
import type { Attempt } from "../../engine/attempts";
import type { CabinetDef } from "../../engine/cabinet";
import type { TournamentSummary } from "../../engine/chain";
import { canFinalize, challengeDeadline, phaseDeadline, phaseOf, prizeFor, revealDeadline, ZERO_HASH, type Phase, type Tournament } from "../../engine/tournament";
import { S } from "../landing/css";
import { LABEL, primaryBtn, quietBtn, secondaryBtn, themeOf } from "../app/kit";
import { ComingSoon, useDesk } from "../app/Shell";
import { ActionButton, ActionStatus, ClaimPanel, CommitSheet, CreditPanel, Leaderboard, OriginLine, StorageNotice } from "../components/Claim";
import { Sheet } from "../components/WalletSheet";
import { PlayScreen } from "./Cabinet";
import { GhostList } from "./GhostList";

const Dots = () => <span className="dots" aria-hidden="true"><i /><i /><i /></span>;
const PAGE = S("padding:16px 16px 0;display:flex;flex-direction:column;gap:14px;max-width:720px;margin:0 auto;width:100%;box-sizing:border-box");
const Loading = ({ text }: { text: string }) => <p style={S("margin:0;color:#a89f8f;display:flex;gap:8px;align-items:center;font-size:14px")}><Dots />{text}</p>;

function NotLive() {
  const { t } = useI18n();
  return <ComingSoon title={t("t.notLive")} body={t("t.notLiveBody")} cta={<a href={href("arcade")} style={{ ...primaryBtn(themeOf(undefined), 44), padding: "0 18px", fontSize: 14 }}>▶ {t("nav.play")}</a>} />;
}

const COUNT: Partial<Record<Phase, MsgKey>> = { upcoming: "t.startsIn", unopened: "t.endsIn", live: "t.endsIn", reveal: "t.revealIn", challenge: "t.challengeIn" };
const PHASE_COL: Record<Phase, string> = { upcoming: "#a89f8f", unopened: "#ffb547", live: "#7ee2a8", reveal: "#ffb547", challenge: "#f2d15c", finalizable: "#ffb547", settling: "#f2d15c", settled: "#a89f8f" };
function PhaseBadge({ phase }: { phase: Phase }) {
  const { t } = useI18n();
  return <span style={{ ...S("font:600 11px 'IBM Plex Mono',monospace;display:flex;gap:6px;align-items:center;white-space:nowrap"), color: PHASE_COL[phase] }}>{t(`t.phase.${phase}` as MsgKey)}</span>;
}
function Stat({ k, v, big }: { k: string; v: ReactNode; big?: boolean }) {
  return <div style={S("display:flex;flex-direction:column;gap:2px;min-width:0")}>{k}<span style={{ ...S("font:600 16px 'IBM Plex Mono',monospace;color:#f3ecdf;overflow-wrap:anywhere"), fontSize: big ? 15 : 16 }}>{v}</span></div>;
}
function countdown(tt: Tournament, phase: Phase, now: bigint): [MsgKey, string] | null {
  const d = phaseDeadline(tt, now);
  const k = COUNT[phase];
  return k && d !== null ? [k, duration(d - now)] : null;
}

// ------------------------------------------------------------------ 05 · list

type Filter = "now" | "upcoming" | "ended";
const filterOf = (p: Phase): Filter => (p === "upcoming" ? "upcoming" : p === "live" || p === "unopened" || p === "reveal" || p === "challenge" ? "now" : "ended");

function TournamentCard({ s, now }: { s: TournamentSummary; now: bigint }) {
  const { t, lang } = useI18n();
  const def = cabinetFor(s.cabinet);
  const th = themeOf(def);
  const phase = phaseOf(s.t, now);
  const cd = countdown(s.t, phase, now);
  return (
    <a href={href("tournament", s.t.tid.toString())} style={{ ...S("border-radius:16px;padding:16px;display:flex;flex-direction:column;gap:12px;text-decoration:none;color:#f3ecdf"), background: th.card, border: `1px solid ${th.cardBd}` }}>
      <div style={S("display:flex;justify-content:space-between;align-items:center;gap:8px")}><span style={{ ...S("font:400 18px 'Silkscreen',monospace"), color: th.col }}>{def ? pick(lang, def.name) : `#${s.cabinet.circuitId}`}</span><PhaseBadge phase={phase} /></div>
      <div style={S("font-size:14px;color:#cfc6b6")}>{t("t.n", { id: s.t.tid.toString() })} · {t("t.sponsoredBy", { who: shortAddr(s.t.sponsor) })} · {t("t.freeShort")}</div>
      <div style={S("display:grid;grid-template-columns:repeat(3,1fr);gap:8px;font:500 10px 'IBM Plex Mono',monospace;color:#a89f8f")}>
        <Stat k={t("t.pool")} v={`${formatUnits(s.t.pool, s.token.decimals)} ${s.token.symbol}`} />
        <Stat k={cd ? t(cd[0]) : t("t.end")} v={cd ? cd[1] : localTime(s.t.end, lang)} />
        <Stat k={t("t.committed")} v={s.commits} />
      </div>
      <div style={S("display:flex;justify-content:flex-end")}><span style={{ ...primaryBtn(th, 40), padding: "0 16px", fontSize: 14, borderRadius: 10 }}>{phase === "live" || phase === "unopened" || phase === "upcoming" ? t("t.enter") : t("t.open")}</span></div>
    </a>
  );
}

export function TournamentsPage() {
  const { t } = useI18n();
  const l = useTournaments();
  const now = useChainNow();
  const [chosen, setF] = useState<Filter | null>(null);
  const head = <div style={S("display:flex;justify-content:space-between;align-items:baseline")}><h1 style={S("margin:0;font-weight:600;font-size:24px")}>{t("t.title")}</h1></div>;
  if (!l.live) return <div style={PAGE}>{head}<NotLive /></div>;
  if (!origin.allowed) return <div style={PAGE}>{head}<OriginGate path="#/tournaments" /></div>;
  const all = l.data && now !== null ? l.data.items.map((s) => [s, filterOf(phaseOf(s.t, now))] as const) : [];
  // until the player picks a tab, show the first one that has something
  const f: Filter = chosen ?? (["now", "upcoming", "ended"] as const).find((k) => all.some(([, x]) => x === k)) ?? "now";
  const items = all.filter(([, x]) => x === f).map(([s]) => s);
  return (
    <div style={PAGE}>
      {head}
      <div role="tablist" style={S("display:grid;grid-template-columns:repeat(3,1fr);background:#1a1712;border-radius:12px;padding:4px;font-size:14px;font-weight:500")}>
        {(["now", "upcoming", "ended"] as const).map((k) => (
          <button key={k} role="tab" aria-selected={f === k} type="button" onClick={() => setF(k)} style={{ ...S("height:38px;border-radius:9px;border:0;cursor:pointer;font:inherit"), background: f === k ? "#f3ecdf" : "transparent", color: f === k ? "#100e0b" : "#a89f8f" }}>{t(`t.f.${k}` as MsgKey)}</button>
        ))}
      </div>
      {!l.data || now === null ? <Loading text={l.error ? t("common.rpcNone") : t("common.loading")} /> : (
        <>
          {l.error && <div style={S("font-size:12px;color:#f2d15c")}>! {t("common.rpcDown")}</div>}
          {items.length === 0 && <ComingSoon title={t("t.none")} body={t("t.noneBody")} />}
          {items.map((s) => <TournamentCard key={s.t.tid.toString()} s={s} now={now} />)}
        </>
      )}
      <div style={S("font-size:12px;color:#a89f8f;line-height:1.5;padding:0 4px")}>{t("t.listNote")}</div>
    </div>
  );
}

/** Tournament secrets live in one origin's storage only (docs/DEPLOY.md §A.2): elsewhere, send the player to the lobby. */
function OriginGate({ path }: { path: string }) {
  const { t } = useI18n();
  return (
    <div style={S("background:#2a2410;border:1px solid #4a3f1a;border-radius:16px;padding:16px;display:flex;flex-direction:column;gap:10px")}>
      <div style={S("font-size:15px;line-height:1.5")}>! {t("origin.wrong")}</div>
      {origin.lobby ? <a href={origin.lobby + path} style={primaryBtn(themeOf(undefined), 48)}>{t("origin.go")}</a> : <div style={S("font-size:13px;color:#a89f8f")}>{t("origin.none")}</div>}
      <OriginLine />
    </div>
  );
}

// ------------------------------------------------------------------ 06 · detail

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
  if (tid === null) return <div style={S("color:#ff8a6b")}>✗ {t("t.notFound")}</div>;
  if (!r.data) {
    if (r.error && /tournament failed/.test(r.error)) return <div style={S("color:#ff8a6b")}>✗ {t("t.notFound")}</div>;
    return <Loading text={r.error ? t("common.rpcNone") : t("common.loading")} />;
  }
  return <>{r.error && <div style={S("font-size:12px;color:#f2d15c")}>! {t("common.rpcDown")}</div>}{children(r.data)}</>;
}

export function TournamentPage({ id, onConnect }: { id: string | undefined; onConnect: () => void }) {
  const { t } = useI18n();
  return (
    <div style={PAGE}>
      <a href={href("tournaments")} style={S("font-size:14px;color:#a89f8f;text-decoration:none")}>‹ {t("t.title")}</a>
      <WithTournament id={id}>{(ctx) => <Detail ctx={ctx} onConnect={onConnect} />}</WithTournament>
    </div>
  );
}

function Detail({ ctx, onConnect }: { ctx: TournamentCtx; onConnect: () => void }) {
  const { t, lang } = useI18n();
  const desk = useDesk();
  const { view, phase, now, def } = ctx;
  const th = themeOf(def);
  const tt = view.t;
  const amt = (v: bigint) => `${formatUnits(v, view.token.decimals)} ${view.token.symbol}`;
  const cd = countdown(tt, phase, now);
  const kv = (k: string, v: ReactNode) => <div style={S("display:flex;justify-content:space-between;gap:12px;padding:9px 12px;border-bottom:1px solid #2e2921")}><span style={S("color:#a89f8f")}>{k}</span><span style={S("text-align:right")}>{v}</span></div>;
  const facts = (
    <>
      <section style={S("display:flex;flex-direction:column;gap:8px")}>
        <span style={LABEL}>{t("t.prizes").toUpperCase()}</span>
        <div style={S("display:flex;flex-direction:column;border:1px solid #2e2921;border-radius:12px;overflow:hidden;font:500 12px 'IBM Plex Mono',monospace")}>
          {view.prizeBps.map((b, i) => <div key={i}>{kv(t("t.rank", { n: i + 1 }), `${amt(prizeFor(tt, view.prizeBps, i + 1))} · ${bpsPct(b)}%`)}</div>)}
          {kv(t("t.start"), localTime(tt.start, lang))}
          {kv(t("t.end"), localTime(tt.end, lang))}
          {kv(t("t.revealBy"), localTime(revealDeadline(tt), lang))}
          {kv(t("t.challengeBy"), localTime(challengeDeadline(tt), lang))}
          {kv(t("t.sponsor"), <a href={explorerAddress(tt.sponsor)} target="_blank" rel="noopener noreferrer" style={S("color:#f3ecdf;text-decoration:none")}>{shortAddr(tt.sponsor)} <span style={S("color:#ffb547")}>↗</span></a>)}
        </div>
        <div style={S("font-size:12px;color:#938a7a")}>{t("t.split", { creator: bpsPct(tt.creatorBps), platform: bpsPct(tt.platformBps) })} {t("t.timesNote")}</div>
      </section>
      <section style={S("display:flex;flex-direction:column;gap:8px")}>
        <span style={LABEL}>{t("t.rules").toUpperCase()}</span>
        <ul style={S("margin:0;padding-left:18px;font-size:13px;line-height:1.55;color:#cfc6b6;display:flex;flex-direction:column;gap:6px")}>
          <li>{t(tt.perPlayerSeed ? "t.rule.seedOwn" : "t.rule.seed")}</li>
          <li>{t("t.rule.attempts")}</li>
          <li>{t("t.rule.commit")}</li>
          <li>{t("t.rule.reveal", { window: windowText(tt.revealWindow, lang) })}</li>
          <li>{t("t.rule.check")}</li>
          {tt.bond > 0n && <li>{t("t.rule.bond", { bond: formatUnits(tt.bond, 18) })}</li>}
        </ul>
        <div style={S("background:#f3ecdf;color:#1d1408;border-radius:4px;padding:12px;font-size:13px;line-height:1.5")}>{t("t.unaudited")}</div>
      </section>
    </>
  );
  const main = (
    <>
      <div style={S("display:flex;justify-content:space-between;align-items:flex-end;gap:12px")}>
        <div style={S("display:flex;flex-direction:column;gap:4px")}>
          <span style={{ ...S("font:400 24px 'Silkscreen',monospace"), color: th.col }}>{def ? pick(lang, def.name) : `#${view.cabinet.circuitId}`}</span>
          <span style={S("font-weight:600;font-size:17px")}>{t("t.n", { id: tt.tid.toString() })}</span>
        </div>
        <PhaseBadge phase={phase} />
      </div>
      <div style={S("display:grid;grid-template-columns:repeat(3,1fr);gap:1px;background:#2e2921;border:1px solid #2e2921;border-radius:12px;overflow:hidden;font:500 10px 'IBM Plex Mono',monospace;color:#a89f8f")}>
        <div style={S("background:#1a1712;padding:10px")}><Stat k={t("t.pool")} v={amt(tt.pool)} big /></div>
        <div style={S("background:#1a1712;padding:10px")}><Stat k={cd ? t(cd[0]) : t("t.end")} v={cd ? cd[1] : localTime(tt.end, lang)} big /></div>
        <div style={S("background:#1a1712;padding:10px")}><Stat k={now > tt.end ? t("t.revealed") : t("t.entered")} v={now > tt.end ? `${view.claims}/${view.commits}` : view.entrants} big /></div>
      </div>
      <div style={S("display:flex;justify-content:space-between;align-items:center;padding:10px 12px;background:#1a1712;border-radius:10px;font:500 12px 'IBM Plex Mono',monospace")}>
        <span style={S("color:#a89f8f")}>{t("t.coinBox").toUpperCase()}</span>
        <a href={explorerAddress(view.cabinet.container)} target="_blank" rel="noopener noreferrer" style={S("color:#f3ecdf;text-decoration:none")}>{shortAddr(view.cabinet.container)} <span style={S("color:#ffb547")}>↗</span></a>
      </div>
      <div style={S("font-size:13px;line-height:1.55;color:#cfc6b6")}>{t("t.summary", { n: view.prizeBps.length, window: windowText(tt.revealWindow, lang) })}</div>
      <Entry ctx={ctx} onConnect={onConnect} />
      <ClaimPanel ctx={ctx} />
      <CreditPanel ctx={ctx} />
      <Leaderboard ctx={ctx} />
      {canFinalize(tt, now) && ctx.player?.kind !== "awaitingFinalize" && <FinalizeCard ctx={ctx} onConnect={onConnect} />}
    </>
  );
  if (desk)
    return <div style={S("display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr);gap:28px")}><div style={S("display:flex;flex-direction:column;gap:14px")}>{main}</div><div style={S("display:flex;flex-direction:column;gap:18px")}>{facts}</div></div>;
  return <div style={S("display:flex;flex-direction:column;gap:14px;padding-bottom:16px")}>{main}{facts}</div>;
}

/** Enter / open / play, and App 1 · 09 "entered". */
function Entry({ ctx, onConnect }: { ctx: TournamentCtx; onConnect: () => void }) {
  const { t } = useI18n();
  const w = useWallet();
  const a = useAction(ctx.refresh);
  const th = themeOf(ctx.def);
  const { player: s, phase, view } = ctx;
  const tid = view.t.tid;
  const before = phase === "upcoming" || phase === "unopened" || phase === "live";
  if (w.status !== "connected")
    return before ? <button type="button" onClick={onConnect} style={primaryBtn(th, 56)}>{t("t.connectToEnter")}</button>
      : phase === "reveal" ? (
        <div style={S("background:#2a2410;border:1px solid #4a3f1a;border-radius:16px;padding:14px;display:flex;flex-direction:column;gap:10px")}>
          <div style={S("font-size:14px;line-height:1.5")}>{t("t.connectToRevealBody")}</div>
          <button type="button" onClick={onConnect} style={primaryBtn(th, 48)}>{t("t.connectToReveal")}</button>
        </div>
      ) : null;
  if (!s) return <Loading text={t("common.loading")} />;
  const entered = s.kind === "entered" || s.kind === "committed";
  return (
    <>
      {before && <StorageNotice />}
      {entered && (
        <div style={S("display:flex;flex-direction:column;gap:10px;padding:4px 0")}>
          <div style={S("display:flex;justify-content:space-between;align-items:center;gap:8px")}>
            <span style={S("font:600 11px 'IBM Plex Mono',monospace;color:#7ee2a8;letter-spacing:.08em")}>✓ {t("t.entered")}</span>
            <span style={S("font:600 12px 'IBM Plex Mono',monospace;background:#1a1712;border:1px solid #3a3328;border-radius:999px;padding:6px 10px;display:flex;gap:8px;align-items:center")}><span style={S("width:8px;height:8px;border-radius:50%;background:#7ee2a8")} />{shortAddr(w.account!)} · X Layer</span>
          </div>
          {s.kind === "entered" && <div style={S("font-size:15px;line-height:1.55;color:#cfc6b6")}>{s.waiting === "start" ? t("t.waitStart") : t("t.enteredBody")}</div>}
        </div>
      )}
      {s.kind === "notEntered" && (s.canEnter ? <ActionButton a={a} onClick={() => void a.run((x, onTx) => ctx.a.flow.enter(tid, x, onTx))}>{t("t.enter")} · {t("t.freeShort")}</ActionButton> : <div style={S("font-size:14px;color:#a89f8f")}>{t("t.closedNoEntry")}</div>)}
      {s.kind === "entered" && s.waiting === "open" && (
        <>
          <div style={S("font-size:13px;color:#a89f8f;line-height:1.5")}>{t("t.openNote")}</div>
          <ActionButton a={a} onClick={() => void a.run((x, onTx) => ctx.a.flow.open(tid, x, onTx))}>{t("t.openBtn")}</ActionButton>
        </>
      )}
      {((s.kind === "entered" && s.waiting === "commit") || s.kind === "committed") && (
        <div style={S("display:grid;grid-template-columns:1fr;gap:10px")}>
          <a href={href("tournament", tid.toString(), "play")} style={primaryBtn(th, 56)}>▶ {s.kind === "committed" ? t("t.playAgain") : t("t.playRun")}</a>
          {ctx.def && <a href={href("cabinet", ctx.def.id)} style={{ ...quietBtn(48), border: "1.5px solid #3a3328", background: "transparent" }}>{t("t.practiceFirst")}</a>}
        </div>
      )}
      {s.kind === "missedCommit" && <div style={S("font-size:14px;color:#a89f8f")}>{t("t.missedCommit")}</div>}
      <ActionStatus a={a} />
    </>
  );
}

function FinalizeCard({ ctx, onConnect }: { ctx: TournamentCtx; onConnect: () => void }) {
  const { t } = useI18n();
  const w = useWallet();
  const a = useAction(ctx.refresh);
  return (
    <div style={S("background:#1a1712;border:1px solid #2e2921;border-radius:16px;padding:16px;display:flex;flex-direction:column;gap:12px")}>
      <div style={S("font-size:14px;line-height:1.5")}>{t("claim.waitFinal")}</div>
      {w.status === "connected"
        ? <ActionButton a={a} kind="secondary" onClick={() => void a.run((x, onTx) => ctx.a.flow.finalize(ctx.view.t.tid, x, onTx))}>{t("claim.finalize")}</ActionButton>
        : <button type="button" onClick={onConnect} style={secondaryBtn(themeOf(undefined))}>{t("wallet.connectShort")}</button>}
      <ActionStatus a={a} />
    </div>
  );
}

// ------------------------------------------------------------------ tournament play

export function TournamentPlayPage({ id, onConnect }: { id: string | undefined; onConnect: () => void }) {
  return <WithTournament id={id}>{(ctx) => <PlayGate ctx={ctx} onConnect={onConnect} />}</WithTournament>;
}

function PlayGate({ ctx, onConnect }: { ctx: TournamentCtx; onConnect: () => void }) {
  const { t } = useI18n();
  const w = useWallet();
  const def = useTournamentDef(ctx);
  const chip = useNetlistCheck(ctx);
  const s = ctx.player;
  const back = <a href={href("tournament", ctx.view.t.tid.toString())} style={S("font-size:14px;color:#a89f8f;text-decoration:none")}>{t("play.back")}</a>;
  const wrap = (x: ReactNode) => <div style={PAGE}>{back}{x}</div>;
  if (w.status !== "connected") return wrap(<button type="button" onClick={onConnect} style={primaryBtn(themeOf(undefined), 56)}>{t("t.connectToEnter")}</button>);
  if (chip === "noCabinet") return wrap(<div style={S("color:#ff8a6b")}>✗ {t("t.noCabinet")}</div>);
  if (chip === "mismatch") return wrap(<div style={S("color:#ff8a6b")}>✗ {t("t.mismatch")}</div>);
  if (chip !== "match" || !s || !def) return wrap(<Loading text={t("t.checkingChip")} />);
  const playable = (s.kind === "entered" && s.waiting === "commit") || s.kind === "committed";
  if (!playable) {
    const key: MsgKey = s.kind === "notEntered" ? (s.canEnter ? "flow.notEntered" : "t.closedNoEntry") : s.kind === "entered" ? "flow.notOpen" : "flow.closed";
    return wrap(<div style={S("font-size:15px")}>{t(key)}</div>);
  }
  return <Play ctx={ctx} def={def} seed={ctx.view.player!.seed} />;
}

function Play({ ctx, def, seed }: { ctx: TournamentCtx; def: CabinetDef; seed: number }) {
  const { t } = useI18n();
  const { list, add } = useAttempts(ctx);
  const [last, setLast] = useState<Attempt | null>(null);
  const [picked, setPicked] = useState<Attempt | null>(null);
  const [showAll, setShowAll] = useState(false);
  const risk = useStorageRisk();
  const th = themeOf(def);
  const myRun = ctx.view.player!.commitment.hash !== ZERO_HASH ? ctx.myRun : null;
  const isCommitted = (x: Attempt) => !!myRun && myRun.inputsPacked === x.packed && myRun.nTicks === x.nTicks;
  const blocked = risk?.level === "blocked";
  const row = (x: Attempt) => (
    <div key={x.id} style={S("display:flex;justify-content:space-between;align-items:center;gap:10px;min-height:48px;border-bottom:1px solid #2e2921")}>
      <span style={S("font:500 13px 'IBM Plex Mono',monospace")}>{t("play.attempt", { score: x.score, ticks: x.nTicks })}</span>
      {isCommitted(x) ? <span style={S("font:600 11px 'IBM Plex Mono',monospace;color:#7ee2a8")}>{t("play.committed")}</span>
        : <button type="button" disabled={x.score === 0 || blocked} onClick={() => (setShowAll(false), setPicked(x))} style={{ ...secondaryBtn(th, 40), padding: "0 12px", fontSize: 13, opacity: x.score === 0 || blocked ? 0.4 : 1 }}>{t("play.pick")}</button>}
    </div>
  );
  return (
    <>
      <PlayScreen def={def} seed={seed} tag={t("play.tournamentTag")} banner={t("play.banner")} quit={href("tournament", ctx.view.t.tid.toString())}
        onOver={(e) => setLast(add({ seed: e.seed, score: e.out.score, over: e.out.over, log: e.log }))}
        over={(session, snap) => (
          <div role="dialog" aria-label={t("cab.over")} style={S("position:fixed;left:0;right:0;bottom:0;z-index:20;display:flex;justify-content:center")}>
            <div className="sheet-max" style={S("width:100%;max-width:520px;overflow-y:auto;background:#221d16;border-radius:24px 24px 0 0;box-shadow:0 -12px 40px rgba(0,0,0,.6),inset 0 1px 0 #3a3328;padding:10px 20px 24px;padding-bottom:max(24px, env(safe-area-inset-bottom));display:flex;flex-direction:column;gap:12px;box-sizing:border-box")}>
              <div style={S("width:36px;height:4px;border-radius:2px;background:#3a3328;align-self:center")} />
              <div style={S("display:flex;justify-content:space-between;align-items:flex-start")}>
                <div style={S("display:flex;flex-direction:column;gap:4px")}><span style={LABEL}>{t("cab.over")}</span><span style={{ ...S("font:400 56px/1 'Silkscreen',monospace"), color: th.col }}>{String(snap.out.score).padStart(3, "0")}</span></div>
                <div style={S("text-align:right;font:500 11px/1.7 'IBM Plex Mono',monospace;color:#a89f8f")}>{t("over.ticks")} {snap.tick}/{def.maxTicks}<br />{t("play.attemptsN", { n: list.length })}</div>
              </div>
              <div style={S("background:#1a1712;border-radius:12px;padding:12px;font-size:13.5px;line-height:1.5;color:#cfc6b6")}>{t("over.tournamentBody")}</div>
              <StorageNotice />
              {(!store || blocked) && <div style={S("font-size:12px;color:#f2d15c")}>! {t("play.memOnly")}</div>}
              {last && !isCommitted(last) && <button type="button" disabled={last.score === 0 || blocked} onClick={() => setPicked(last)} style={{ ...primaryBtn(th, 56), opacity: last.score === 0 || blocked ? 0.45 : 1 }}>{last.score === 0 ? t("flow.scoreZero") : t("play.pick")}</button>}
              <div style={S("display:grid;grid-template-columns:1fr 1fr;gap:10px")}>
                <button type="button" onClick={(e) => (e.currentTarget.blur(), session.start())} style={secondaryBtn(th)}>{t("cab.restart")}</button>
                <button type="button" onClick={() => setShowAll(true)} style={quietBtn()}>{t("play.attempts")}</button>
              </div>
              <div style={S("font-size:12px;color:#a89f8f;text-align:center;line-height:1.45")}>{t("play.noShare")}</div>
            </div>
          </div>
        )}
      />
      {showAll && (
        <Sheet onClose={() => setShowAll(false)} label={t("play.attempts")}>
          <span style={LABEL}>{t("play.attempts").toUpperCase()}</span>
          <div style={S("font-size:12px;color:#7ee2a8")}>✓ {t("t.chipOk")}</div>
          {list.length === 0 ? <div style={S("color:#a89f8f")}>{t("play.none")}</div> : list.slice(0, 10).map(row)}
          <button type="button" onClick={() => setShowAll(false)} style={S("height:44px;background:none;border:0;font-size:15px;color:#a89f8f;cursor:pointer")}>{t("common.close")}</button>
        </Sheet>
      )}
      {picked && <CommitSheet ctx={ctx} attempt={picked} onClose={() => setPicked(null)} />}
    </>
  );
}

// ------------------------------------------------------------------ 19 · me, 20 · settings

export function MePage({ onConnect, tab }: { onConnect: () => void; tab?: string }) {
  const { t } = useI18n();
  const w = useWallet();
  const [settings, setOpen] = useState(false);
  const live = !!deployment();
  const ghosts = tab === "ghosts";
  const seg = (on: boolean) => ({ ...S("height:36px;border-radius:9px;display:flex;align-items:center;justify-content:center;text-decoration:none"), background: on ? "#f3ecdf" : "transparent", color: on ? "#100e0b" : "#a89f8f" });
  return (
    <div style={PAGE}>
      <div style={S("display:flex;justify-content:space-between;align-items:center")}>
        <div style={S("display:flex;flex-direction:column;gap:4px;min-width:0")}>
          <h1 style={S("margin:0;font-weight:600;font-size:24px")}>{t("nav.me")}</h1>
          {w.status === "connected" && w.account && (
            <span style={S("font:500 12px 'IBM Plex Mono',monospace;color:#a89f8f;display:flex;gap:6px;align-items:center")}><span style={{ width: 7, height: 7, borderRadius: "50%", background: w.wrongNetwork ? "#f2d15c" : "#7ee2a8" }} />{shortAddr(w.account)} · {w.wrongNetwork ? t("wallet.wrongTag") : "X Layer"}</span>
          )}
        </div>
        <button type="button" aria-label={t("me.settings")} onClick={() => setOpen(true)} style={S("width:44px;height:44px;border-radius:12px;background:#1a1712;border:0;color:#f3ecdf;font-size:18px;cursor:pointer")}>⚙</button>
      </div>
      <nav aria-label={t("nav.me")} style={S("display:grid;grid-template-columns:repeat(2,1fr);background:#1a1712;border-radius:12px;padding:4px;font-size:14px;font-weight:500")}>
        <a href={href("me")} aria-current={!ghosts ? "page" : undefined} style={seg(!ghosts)}>{t("me.tabRuns")}</a>
        <a href={href("me", "ghosts")} aria-current={ghosts ? "page" : undefined} style={seg(ghosts)}>{t("me.tabGhosts")}</a>
      </nav>
      {ghosts ? (
        <GhostList onConnect={onConnect} />
      ) : !live ? (
        <ComingSoon title={t("me.noRuns")} body={t("me.launchBody")} cta={<a href={href("arcade")} style={S("color:#ffb547;font-weight:600;font-size:14px;text-decoration:none")}>{t("soon.practice")} ›</a>} />
      ) : w.status !== "connected" ? (
        <ComingSoon title={t("me.noRuns")} body={t("me.practice")} cta={<button type="button" onClick={onConnect} style={{ ...secondaryBtn(themeOf(undefined), 44), padding: "0 16px" }}>{t("wallet.connectShort")}</button>} />
      ) : origin.allowed ? <MyTournaments /> : <OriginGate path="#/me" />}
      <nav aria-label={t("nav.more")} style={S("display:flex;gap:18px;flex-wrap:wrap;padding:6px 4px 0;font-size:14px")}>
        <a href={href("sponsor")} style={S("color:#ffb547;text-decoration:none;min-height:32px;display:flex;align-items:center")}>{t("nav.sponsor")} ›</a>
        <a href={href("create")} style={S("color:#cfc6b6;text-decoration:none;min-height:32px;display:flex;align-items:center")}>{t("nav.create")} ›</a>
        <a href={href("about")} style={S("color:#cfc6b6;text-decoration:none;min-height:32px;display:flex;align-items:center")}>{t("nav.about")} ›</a>
      </nav>
      {settings && <SettingsSheet onClose={() => setOpen(false)} />}
    </div>
  );
}

function MyTournaments() {
  const { t } = useI18n();
  const l = useTournaments();
  const [seen, setSeen] = useState<Record<string, boolean>>({});
  const report = useCallback((tid: bigint, shown: boolean) => setSeen((m) => (m[tid.toString()] === shown ? m : { ...m, [tid.toString()]: shown })), []);
  if (!l.data) return <Loading text={l.error ? t("common.rpcNone") : t("common.loading")} />;
  const ids = l.data.items.slice(0, 8).map((s) => s.t.tid);
  const toList = <a href={href("tournaments")} style={S("color:#ffb547;font-weight:600;font-size:14px;text-decoration:none")}>{t("nav.tournaments")} ›</a>;
  if (!ids.length) return <ComingSoon title={t("me.noRuns")} body={t("me.noRunsBody")} cta={toList} />;
  // Rows hide tournaments this wallet has not entered: show loading until they report, then an empty state if none showed.
  const vals = ids.map((id) => seen[id.toString()]);
  const empty = vals.every((v) => v === false);
  const loading = !empty && !vals.some((v) => v === true);
  return (
    <div style={S("display:flex;flex-direction:column;gap:8px")}>
      {ids.map((id) => <MyRow key={id.toString()} tid={id} report={report} />)}
      {loading && <Loading text={t("common.loading")} />}
      {empty && <ComingSoon title={t("me.noRuns")} body={t("me.noRunsBody")} cta={toList} />}
    </div>
  );
}

const STATUS: Partial<Record<string, [MsgKey, string, MsgKey]>> = {
  entered: ["me.s.entered", "#cfc6b6", "me.a.play"],
  committed: ["me.s.committed", "#ffb547", "me.a.track"],
  revealOpen: ["me.s.revealOpen", "#ffb547", "me.a.reveal"],
  missedReveal: ["me.s.missed", "#ff8a6b", "me.a.why"],
  missedCommit: ["me.s.missedCommit", "#a89f8f", "me.a.track"],
  revealed: ["me.s.revealed", "#ffb547", "me.a.track"],
  awaitingFinalize: ["me.s.awaiting", "#ffb547", "me.a.track"],
  invalidated: ["me.s.invalid", "#ff8a6b", "me.a.why"],
  notRanked: ["me.s.notRanked", "#cfc6b6", "me.a.track"],
  won: ["me.s.won", "#7ee2a8", "me.a.track"],
  paid: ["me.s.paid", "#7ee2a8", "me.a.receipt"],
};
function MyRow({ tid, report }: { tid: bigint; report: (tid: bigint, shown: boolean) => void }) {
  const { t, lang } = useI18n();
  const r = useTournament(tid);
  const s = r.data?.player;
  const shown = r.data ? !!s && s.kind !== "notEntered" && !!STATUS[s.kind] : null;
  useEffect(() => {
    if (shown !== null) report(tid, shown);
  }, [tid, shown, report]);
  if (!r.data || !s || s.kind === "notEntered" || !STATUS[s.kind]) return null;
  const [k, col, act] = STATUS[s.kind]!;
  const th = themeOf(r.data.def);
  const score = "claim" in s ? String(s.claim.score).padStart(3, "0") : "—";
  const amount = "amount" in s ? ` ${formatUnits(s.amount, r.data.view.token.decimals)} ${r.data.view.token.symbol}` : "";
  return (
    <a href={href("tournament", tid.toString())} style={S("background:#1a1712;border:1px solid #2e2921;border-radius:12px;padding:10px 12px;display:grid;grid-template-columns:1fr auto;gap:4px;align-items:center;text-decoration:none;color:#f3ecdf")}>
      <div style={S("display:flex;flex-direction:column;gap:3px")}><span style={{ ...S("font:400 13px 'Silkscreen',monospace"), color: th.col }}>{r.data.def ? pick(lang, r.data.def.name) : `#${r.data.view.cabinet.circuitId}`}</span><span style={S("font-size:13px;color:#a89f8f")}>{t("t.n", { id: tid.toString() })} · {localTime(r.data.view.t.end, lang)}</span></div>
      <span style={S("font:400 24px 'Silkscreen',monospace;text-align:right")}>{score}</span>
      <span style={{ ...S("font:600 11px 'IBM Plex Mono',monospace"), color: col }}>{t(k)}{amount}</span>
      <span style={S("font-size:13px;color:#ffb547;text-align:right")}>{t(act)} ›</span>
    </a>
  );
}

function Toggle({ on, label, sub, flip }: { on: boolean; label: string; sub: string; flip: () => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={flip} style={S("display:flex;justify-content:space-between;align-items:center;gap:12px;min-height:64px;border:0;border-bottom:1px solid #2e2921;background:none;color:#f3ecdf;text-align:left;cursor:pointer;padding:0;font:inherit")}>
      <span style={S("display:flex;flex-direction:column;gap:2px")}><span style={S("font-size:15px")}>{label}</span><span style={S("font-size:12px;color:#a89f8f;line-height:1.4")}>{sub}</span></span>
      <span aria-hidden="true" style={{ ...S("width:52px;height:32px;flex:none;border-radius:999px;position:relative"), background: on ? "#ffb547" : "transparent", boxShadow: `inset 0 0 0 1.5px ${on ? "#ffb547" : "#3a3328"}` }}>
        <span style={{ ...S("position:absolute;top:4px;width:24px;height:24px;border-radius:50%;display:flex;align-items:center;justify-content:center;font:700 11px 'IBM Plex Mono',monospace;color:#100e0b"), left: on ? 24 : 4, background: on ? "#100e0b" : "#938a7a", color: on ? "#ffb547" : "#100e0b" }}>{on ? "✓" : "✕"}</span>
      </span>
    </button>
  );
}

export function SettingsSheet({ onClose }: { onClose: () => void }) {
  const { t, lang, setLang } = useI18n();
  const st = useSettings();
  const w = useWallet();
  const seg = (l: "en" | "zh", text: string) => (
    <button type="button" aria-pressed={lang === l} onClick={() => setLang(l)} lang={l === "zh" ? "zh-CN" : "en"} style={{ ...S("cursor:pointer;border:0;border-radius:999px;padding:7px 12px;font:600 12px 'IBM Plex Mono',monospace"), background: lang === l ? "#f3ecdf" : "transparent", color: lang === l ? "#100e0b" : "#a89f8f" }}>{text}</button>
  );
  return (
    <Sheet onClose={onClose} label={t("me.settings")}>
      <div style={S("font-weight:600;font-size:20px;margin-bottom:4px")}>{t("me.settings")}</div>
      <div style={S("display:flex;justify-content:space-between;align-items:center;min-height:56px;border-bottom:1px solid #2e2921")}>
        <span style={S("font-size:15px")}>{t("me.language")}</span>
        <div style={S("display:flex;border:1px solid #3a3328;border-radius:999px;padding:3px")}>{seg("en", "EN")}{seg("zh", "中文")}</div>
      </div>
      <Toggle on={st.sound} label={t("set.sound")} sub={t("set.soundSub")} flip={() => setSettings({ sound: !st.sound })} />
      <Toggle on={st.haptics} label={t("set.haptics")} sub={t("set.hapticsSub")} flip={() => setSettings({ haptics: !st.haptics })} />
      <Toggle on={st.motion === "reduce"} label={t("set.motion")} sub={t("set.motionSub")} flip={() => setSettings({ motion: st.motion === "reduce" ? "os" : "reduce" })} />
      {deployment() && (
        <div style={S("display:flex;justify-content:space-between;align-items:center;min-height:56px;border-bottom:1px solid #2e2921;font-size:15px")}>
          <span>{t("me.wallet")}</span>
          {w.status === "connected" && w.account ? <button type="button" onClick={() => wallet.disconnect()} style={S("background:none;border:0;cursor:pointer;font:500 12px 'IBM Plex Mono',monospace;color:#a89f8f")}>{shortAddr(w.account)} · {t("wallet.disconnect")}</button> : <span style={S("font:500 12px 'IBM Plex Mono',monospace;color:#938a7a")}>—</span>}
        </div>
      )}
      <a href={href("about")} onClick={onClose} style={S("display:flex;justify-content:space-between;align-items:center;min-height:56px;font-size:15px;color:#f3ecdf;text-decoration:none")}><span>{t("set.limits")}</span><span style={S("color:#ffb547")}>›</span></a>
      <button type="button" onClick={onClose} style={S("height:44px;background:none;border:0;font-size:15px;color:#a89f8f;cursor:pointer")}>{t("common.close")}</button>
    </Sheet>
  );
}

// ------------------------------------------------------------------ landing deck (audit ux-1)

/**
 * Landing cabinet deck when tournament contracts are deployed: the newest running or upcoming tournament on this cabinet,
 * read from chain (pool, countdown, commits). Until one exists (or while loading) it renders `fallback` unchanged.
 */
export function LandingDeck({ cabinet, fallback, enterStyle, enterLabel, practice }: { cabinet: string; fallback: JSX.Element; enterStyle: CSSProperties; enterLabel: string; practice: JSX.Element }) {
  const { t } = useI18n();
  const l = useTournaments();
  const now = useChainNow();
  if (!l.data || now === null) return fallback;
  const s = l.data.items
    .filter((x) => cabinetFor(x.cabinet)?.id === cabinet && filterOf(phaseOf(x.t, now)) !== "ended")
    .sort((a, b) => (a.t.tid < b.t.tid ? 1 : -1))[0];
  if (!s) return fallback;
  const phase = phaseOf(s.t, now);
  const cd = countdown(s.t, phase, now);
  return (
    <>
      <div style={S("display:flex;justify-content:space-between;align-items:center;font:600 11px 'IBM Plex Mono',monospace")}>
        <PhaseBadge phase={phase} /><span style={S("color:#a89f8f")}>{t("t.n", { id: s.t.tid.toString() })} · {t("t.freeShort")}</span>
      </div>
      <div style={S("display:grid;grid-template-columns:repeat(3,1fr);gap:8px;font:500 10px 'IBM Plex Mono',monospace;color:#a89f8f")}>
        <Stat k={t("t.pool")} v={`${formatUnits(s.t.pool, s.token.decimals)} ${s.token.symbol}`} big />
        <Stat k={cd ? t(cd[0]) : t("t.end")} v={cd ? cd[1] : "—"} big />
        <Stat k={t("t.committed")} v={s.commits} big />
      </div>
      <a href={href("tournament", s.t.tid.toString())} style={enterStyle}>{enterLabel}</a>
      {practice}
    </>
  );
}
