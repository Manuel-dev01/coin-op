/** Claim panel, commit sheet, backups. All decisions come from lib/arena.ts and the engine. */
import { useEffect, useState, type ReactNode } from "react";
import { revealReminderIcs } from "../../engine/ics";
import type { Attempt } from "../../engine/attempts";
import type { PreparedCommit } from "../../engine/claimFlow";
import type { Hex } from "../../engine/rpc";
import { challengeDeadline, claimsAreUnverified, commitValue, revealDeadline, ZERO_HASH } from "../../engine/tournament";
import {
  backupSaved, backupText, markBackupSaved, prepareCommit, restoreBackup, useAction, useStorageRisk,
  type TournamentCtx, type UiError,
} from "../../lib/arena";
import { origin } from "../../lib/app";
import { copyText, saveTextFile } from "../../lib/dom";
import { duration, formatUnits, localTime, shortAddr } from "../../lib/format";
import { useI18n, type MsgKey } from "../../lib/i18n";
import { href, shareUrl } from "../../lib/router";
import { requestPersistence } from "../../engine/storage";
import { AddrLink, Dots, TxLink } from "./Bits";
import { Sheet } from "./WalletSheet";

type Action = ReturnType<typeof useAction>;

export function ErrorLine({ e }: { e: UiError | null }) {
  const { t } = useI18n();
  return e ? <p className="small error" role="alert">✗ {t(e.key as MsgKey, { detail: e.detail ?? "" })}</p> : null;
}

/** Wallet / confirming / result line for one action. */
export function ActionStatus({ a }: { a: Action }) {
  const { t } = useI18n();
  return (
    <div className="stack" style={{ gap: 4 }} aria-live="polite">
      {a.busy && <p className="small row"><Dots />{t(a.busy === "wallet" ? "tx.wallet" : "tx.confirming")}</p>}
      {a.result && a.result.kind !== "walletError" && (
        <p className={"small " + (a.result.kind === "confirmed" ? "ok" : a.result.kind === "unknown" ? "warn" : "error")}>
          {a.result.kind === "confirmed" ? "✓ " : a.result.kind === "unknown" ? "! " : "✗ "}{t(`tx.${a.result.kind}` as MsgKey)}
        </p>
      )}
      <ErrorLine e={a.error} />
      {a.tx && <TxLink hash={a.tx} />}
    </div>
  );
}

export function ActionButton({ a, onClick, children, kind = "btn-primary" }: { a: Action; onClick: () => void; children: ReactNode; kind?: string }) {
  return (
    <button className={`btn btn-block ${kind}`} type="button" disabled={!!a.busy} onClick={onClick}>
      {a.busy && <Dots />}{children}
    </button>
  );
}

// ------------------------------------------------------------------ backup

export function BackupBox({ name, text, hash, onSaved }: { name: string; text: string; hash: Hex; onSaved: () => void }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const [touched, setTouched] = useState(false);
  return (
    <div className="card flag">
      <h3>! {t("backup.title")}</h3>
      <p className="small">{t("backup.body")}</p>
      <div className="row">
        <button className="btn btn-primary" type="button" onClick={() => (saveTextFile(name, text, "application/json"), setTouched(true))}>{t("backup.save")}</button>
        <button
          className="btn"
          type="button"
          onClick={async () => {
            const ok = await copyText(text);
            setCopied(ok);
            if (ok) setTouched(true);
          }}
        >
          {copied ? t("backup.copied") : t("backup.copy")}
        </button>
      </div>
      <p className="small dim">{t("backup.webview")}</p>
      <p className="small dim">{t("backup.anyOrigin")}</p>
      <label className="check">
        <input type="checkbox" disabled={!touched} onChange={(e) => e.currentTarget.checked && (markBackupSaved(hash), onSaved())} />
        <span>{t("commit.iSaved")}</span>
      </label>
    </div>
  );
}

export function ImportBox({ ctx }: { ctx: TournamentCtx }) {
  const { t } = useI18n();
  const [text, setText] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; key: MsgKey } | null>(null);
  const run = (s: string) => {
    const r = restoreBackup(ctx, s);
    if (!r.ok) return setMsg({ ok: false, key: `backup.err.${r.error}` as MsgKey });
    const found = !!ctx.scope && !!ctx.view.player && !!ctx.a.flow.findRun(ctx.scope, ctx.view.player.commitment.hash);
    setMsg(found ? { ok: true, key: "backup.ok" } : { ok: false, key: "backup.okNoMatch" });
    if (found) setText("");
    void ctx.refresh();
  };
  return (
    <div className="card">
      <h3>{t("backup.import")}</h3>
      <p className="small dim">{t("backup.importHint")}</p>
      <textarea value={text} aria-label={t("backup.import")} autoComplete="off" spellCheck={false} onChange={(e) => setText(e.currentTarget.value)} />
      <div className="row">
        <button className="btn btn-primary" type="button" disabled={!text.trim()} onClick={() => run(text)}>{t("backup.importBtn")}</button>
        <label className="btn">
          {t("backup.file")}
          <input
            type="file"
            hidden
            accept=".json,.txt,application/json,text/plain"
            onChange={async (e) => {
              const f = e.currentTarget.files?.[0];
              e.currentTarget.value = "";
              if (f) run(await f.text());
            }}
          />
        </label>
      </div>
      {msg && <p className={"small " + (msg.ok ? "ok" : "error")} role="status">{msg.ok ? "" : "✗ "}{t(msg.key)}</p>}
    </div>
  );
}

/** Which origin's storage holds the run (docs/DEPLOY.md §A.2). */
export function OriginLine() {
  const { t } = useI18n();
  return (
    <>
      <p className="small dim mono">{t("origin.here", { host: origin.host })}</p>
      {origin.open && <p className="small warn">! {t("origin.open")}</p>}
    </>
  );
}

// ------------------------------------------------------------------ storage warning

export function StorageNotice() {
  const { t } = useI18n();
  const r = useStorageRisk();
  if (r?.level !== "blocked") return null;
  return (
    <div className="notice bad-n" role="alert">
      <b>✗ {t("store.blocked")}</b>
      <p>{t(`store.${r.reason}` as MsgKey)}</p>
    </div>
  );
}

// ------------------------------------------------------------------ commit

export function CommitSheet({ ctx, attempt, onClose }: { ctx: TournamentCtx; attempt: Attempt; onClose: () => void }) {
  const { t, lang } = useI18n();
  const [p, setP] = useState<PreparedCommit | null>(null);
  const [err, setErr] = useState<UiError | null>(null);
  const [saved, setSaved] = useState(false);
  const a = useAction(ctx.refresh);
  useEffect(() => {
    let live = true;
    void requestPersistence();
    void prepareCommit(ctx, attempt).then((r) => {
      if (!live) return;
      if ("ok" in r) {
        setP(r.ok);
        setSaved(backupSaved(r.ok.hash));
      } else setErr(r.error);
    });
    return () => {
      live = false;
    };
    // prepared once per opened sheet
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt.id]);

  const me = ctx.view.player!;
  const bond = commitValue(ctx.view.t, me.commitment);
  const replacing = me.commitment.hash !== ZERO_HASH;
  const done = !!p && (a.result?.kind === "confirmed" || me.commitment.hash === p.hash);
  const backup = p ? backupText(ctx) : null;
  return (
    <Sheet onClose={onClose} label={t("commit.title")}>
      <h3>{done ? `✓ ${t("claim.s.commit")}` : t("commit.title")}</h3>
      <div className="pixel">{String(attempt.score).padStart(3, "0")}</div>
      {!done && <p className="small">{t("commit.body")}</p>}
      <StorageNotice />
      <ErrorLine e={err} />
      {p && (
        <>
          <p className="small ok">{t("commit.storedHere")}</p>
          <p className="small"><span className="label">{t("commit.fingerprint")}</span> <span className="mono">{shortAddr(p.hash)}</span></p>
          {!done && <p className="small">{replacing ? t("commit.replace") : bond > 0n ? t("commit.bond", { bond: formatUnits(bond, 18) }) : ""}</p>}
          {!done && p.backupFirst && !saved && <p className="small warn">! {t("commit.backupFirst")}</p>}
          {backup && !saved && (done || p.backupFirst) && <BackupBox {...backup} hash={p.hash} onSaved={() => setSaved(true)} />}
          {!done && (
            <button
              className="btn btn-primary btn-block"
              type="button"
              disabled={!!a.busy || (p.backupFirst && !saved)}
              onClick={() => void a.run((w, onTx) => ctx.a.flow.sendCommit(p, w, { backupConfirmed: saved, onTx }))}
            >
              {a.busy && <Dots />}{t("commit.send")}
            </button>
          )}
        </>
      )}
      <ActionStatus a={a} />
      <OriginLine />
      {done && <p className="small">{t("claim.mustReveal", { from: localTime(ctx.view.t.end + 1n, lang), to: localTime(revealDeadline(ctx.view.t), lang) })}</p>}
      {done && <ReminderButton ctx={ctx} />}
      <button className="btn btn-quiet" type="button" onClick={onClose}>{done ? t("common.close") : t("common.cancel")}</button>
    </Sheet>
  );
}

export function ReminderButton({ ctx }: { ctx: TournamentCtx }) {
  const { t } = useI18n();
  const tt = ctx.view.t;
  const id = tt.tid.toString();
  const save = () =>
    saveTextFile(
      `coinop-reveal-${id}.ics`,
      revealReminderIcs({
        uid: `coinop-${ctx.a.reader.addr.chainId}-${ctx.a.reader.addr.hub}-${id}`,
        start: tt.end,
        deadline: revealDeadline(tt),
        title: t("claim.remindTitle", { id }),
        description: t("claim.remindBody"),
        url: shareUrl(href("tournament", id)),
      }),
      "text/calendar",
    );
  return <button className="btn btn-second btn-block" type="button" onClick={save}>{t("claim.remind")}</button>;
}

// ------------------------------------------------------------------ claim panel

type StepState = "done" | "cur" | "todo" | "fail";
function Steps({ s }: { s: StepState[] }) {
  const { t } = useI18n();
  const names: MsgKey[] = ["claim.s.commit", "claim.s.reveal", "claim.s.check", "claim.s.result", "claim.s.paid"];
  const glyph = { done: "✓", cur: "◉", todo: "○", fail: "✗" };
  return (
    <ol className="steps">
      {names.map((n, i) => (
        <li key={n} className={s[i]} aria-current={s[i] === "cur" ? "step" : undefined}>
          <i aria-hidden="true">{glyph[s[i]!]}</i><b>{t(n)}</b>
        </li>
      ))}
    </ol>
  );
}
const STEPS: Record<string, StepState[]> = {
  committed: ["done", "cur", "todo", "todo", "todo"],
  revealOpen: ["done", "cur", "todo", "todo", "todo"],
  missedReveal: ["done", "fail", "todo", "todo", "todo"],
  revealed: ["done", "done", "cur", "todo", "todo"],
  invalidated: ["done", "done", "fail", "todo", "todo"],
  awaitingFinalize: ["done", "done", "done", "cur", "todo"],
  notRanked: ["done", "done", "done", "done", "todo"],
  won: ["done", "done", "done", "done", "cur"],
  paid: ["done", "done", "done", "done", "done"],
};

export function ClaimPanel({ ctx }: { ctx: TournamentCtx }) {
  const { t, lang } = useI18n();
  const a = useAction(ctx.refresh);
  const { view, player: s, now, myRun } = ctx;
  const [, bump] = useState(0);
  if (!s || !view.player || !STEPS[s.kind]) return null;
  const { flow } = ctx.a;
  const tid = view.t.tid;
  const hash = view.player.commitment.hash;
  const rd = revealDeadline(view.t);
  const sealed = s.kind === "committed" || s.kind === "revealOpen";
  const backup = sealed && myRun ? backupText(ctx) : null;
  const score = "claim" in s ? s.claim.score : null;
  const amount = "amount" in s ? formatUnits(s.amount, view.token.decimals) : "";
  const rank = "claim" in s ? view.leaderboard?.find((r) => r.claim.id === s.claim.id)?.rank : undefined;

  return (
    <section className={"card " + (s.kind === "revealOpen" ? "hot" : "")} aria-label={t("claim.title")}>
      <div className="row between">
        <h2 style={{ margin: 0 }}>{t("claim.title")}</h2>
        {score !== null && <span className="pixel">{String(score).padStart(3, "0")}</span>}
      </div>
      <Steps s={STEPS[s.kind]!} />

      {s.kind === "committed" && (
        <>
          <p>{t("claim.committed")}</p>
          <p className="small"><span className="label">{t("commit.fingerprint")}</span> <span className="mono">{shortAddr(hash)}</span></p>
          {backup && !backupSaved(hash) && <BackupBox {...backup} hash={hash} onSaved={() => bump((x) => x + 1)} />}
          <p className="notice">{t("claim.mustReveal", { from: localTime(view.t.end + 1n, lang), to: localTime(rd, lang) })}</p>
          <ReminderButton ctx={ctx} />
          {backup && backupSaved(hash) && (
            <button className="btn btn-quiet" type="button" onClick={() => saveTextFile(backup.name, backup.text, "application/json")}>{t("backup.again")}</button>
          )}
          <p className="small dim">{t("claim.noShare")}</p>
        </>
      )}

      {s.kind === "revealOpen" && (
        <>
          <h3>{t("claim.revealOpen")}</h3>
          <div><span className="count">{duration(rd - now)}</span> <span className="label">{t("claim.left")} · {localTime(rd, lang)}</span></div>
          <p className="small">{t("claim.revealBody")}</p>
          {myRun && <ActionButton a={a} onClick={() => void a.run((w, onTx) => flow.sendReveal(ctx.scope!, w, onTx))}>{t("claim.reveal")}</ActionButton>}
        </>
      )}
      {sealed && !myRun && (
        <>
          <p className="notice warn-n">! {t("claim.notHere")}</p>
          <ImportBox ctx={ctx} />
        </>
      )}

      {s.kind === "missedReveal" && (
        <>
          <p>✗ {t("claim.missed")}</p>
          {s.bond > 0n ? (
            <ActionButton a={a} onClick={() => void a.run((w, onTx) => flow.reclaimBond(tid, view.player!.address, w, onTx))}>{t("claim.reclaim", { bond: formatUnits(s.bond, 18) })}</ActionButton>
          ) : (
            <p className="small dim">{t("claim.reclaimed")}</p>
          )}
        </>
      )}
      {s.kind === "revealed" && (
        <>
          <p>{t("claim.revealed", { score: s.claim.score, time: localTime(s.challengeUntil, lang) })}</p>
          <p className="small warn">! {t("claim.unverified")}{rank ? ` ${t("claim.provisional", { rank })}.` : ""}</p>
        </>
      )}
      {s.kind === "awaitingFinalize" && (
        <>
          <p>{t("claim.waitFinal")}</p>
          <ActionButton a={a} onClick={() => void a.run((w, onTx) => flow.finalize(tid, w, onTx))}>{t("claim.finalize")}</ActionButton>
        </>
      )}
      {s.kind === "invalidated" && <p className="notice bad-n">✗ {t("claim.invalid")}</p>}
      {s.kind === "notRanked" && <p>{t("claim.notRanked", { score: s.claim.score })}</p>}
      {s.kind === "won" && (
        <>
          <p>{t("claim.won", { amount, token: view.token.symbol })}</p>
          <ActionButton a={a} onClick={() => void a.run((w, onTx) => flow.settle(tid, w, onTx))}>{t("claim.settle")}</ActionButton>
        </>
      )}
      {s.kind === "paid" && (
        <div className="stack" style={{ alignItems: "center", gap: 0 }}>
          <div className="receipt-slot" />
          <div className="receipt">
            <div className="line"><span className="label">{t("rcpt.head")}</span><span className="label">#{tid.toString()}</span></div>
            <b>✓ {t("claim.paidHead")}</b>
            <div className="amount">{amount}</div>
            <div className="line"><span /><span>{view.token.symbol}</span></div>
            <div className="line"><span>{t("rcpt.run")}</span><span>{s.claim.score}</span></div>
            <div className="line"><span>{t("rcpt.claim")}</span><span>#{s.claim.id.toString()}</span></div>
            <div className="line"><span>{t("rcpt.from")}</span><AddrLink addr={view.cabinet.container} /></div>
            <div className="line"><span>{t("rcpt.to")}</span><AddrLink addr={s.claim.player} /></div>
          </div>
        </div>
      )}

      <ActionStatus a={a} />
      <OriginLine />
      {ctx.myReplay && ctx.def && <ShareOwn path={href("replay", ctx.def.id, ctx.myReplay)} />}
    </section>
  );
}

/** Only rendered once the close was read from the chain (TournamentCtx.myReplay is null before). */
function ShareOwn({ path }: { path: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  return (
    <div className="row">
      <a className="btn btn-second" href={path}>{t("claim.watch")}</a>
      <button className="btn btn-quiet" type="button" onClick={async () => setCopied(await copyText(shareUrl(path)))}>
        {copied ? `✓ ${t("cab.copied")}` : t("claim.share")}
      </button>
    </div>
  );
}

/** Returned bonds (any tournament), shown wherever the player's state is shown. */
export function CreditPanel({ ctx }: { ctx: TournamentCtx }) {
  const { t } = useI18n();
  const a = useAction(ctx.refresh);
  const credit = ctx.view.player?.credit ?? 0n;
  if (credit === 0n && !a.result) return null;
  return (
    <section className="card">
      {credit > 0n && (
        <>
          <p>{t("claim.credit", { amount: formatUnits(credit, 18) })}</p>
          <ActionButton a={a} kind="btn-second" onClick={() => void a.run((w, onTx) => ctx.a.flow.withdraw(w, onTx))}>{t("claim.withdraw")}</ActionButton>
        </>
      )}
      <ActionStatus a={a} />
    </section>
  );
}

// ------------------------------------------------------------------ leaderboard

export function Leaderboard({ ctx }: { ctx: TournamentCtx }) {
  const { t, lang } = useI18n();
  const { view, now, account } = ctx;
  const unverified = claimsAreUnverified(view.t, now);
  return (
    <section className="card">
      <div className="row between">
        <h2 style={{ margin: 0 }}>{t("lb.title")}</h2>
        {view.leaderboard && unverified && <span className="badge warn">{t("lb.unverified")}</span>}
      </div>
      {!view.leaderboard ? (
        <p className="dim">{t("lb.hidden", { entered: view.entrants, committed: view.commits })}</p>
      ) : (
        <>
          <p className="small dim">{t("lb.revealedOf", { revealed: view.claims, committed: view.commits })}</p>
          <p className={"small " + (unverified ? "warn" : "dim")}>
            {unverified ? t("lb.unverifiedNote", { time: localTime(challengeDeadline(view.t), lang) }) : view.t.finalized ? t("lb.final") : t("lb.unchallenged")}
          </p>
          {view.leaderboard.length === 0 ? (
            <p className="dim">{t("lb.empty")}</p>
          ) : (
            <table>
              <thead><tr><th>{t("lb.rank")}</th><th>{t("lb.player")}</th><th>{t("lb.score")}</th></tr></thead>
              <tbody>
                {view.leaderboard.map((r) => {
                  const me = !!account && r.claim.player.toLowerCase() === account.toLowerCase();
                  return (
                    <tr key={r.claim.id.toString()} className={me ? "me" : ""}>
                      <td className="mono">{r.rank}</td>
                      <td><AddrLink addr={r.claim.player} />{me && <> <span className="badge">{t("lb.you")}</span></>}</td>
                      <td className="mono">{r.claim.score}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </>
      )}
    </section>
  );
}
