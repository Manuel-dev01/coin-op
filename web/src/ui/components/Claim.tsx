/**
 * Claim tracker, commit sheet, backup and import, receipt, leaderboard: designs App 2 · 10-12 and App 1 · 06, adapted
 * to commit-reveal (the designs predate it). Every state and number comes from lib/arena.ts and the chain.
 */
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { revealReminderIcs } from "../../engine/ics";
import type { Attempt } from "../../engine/attempts";
import type { PreparedCommit } from "../../engine/claimFlow";
import type { Hex } from "../../engine/rpc";
import { requestPersistence } from "../../engine/storage";
import { challengeDeadline, claimsAreUnverified, commitValue, revealDeadline, ZERO_HASH, type PlayerState } from "../../engine/tournament";
import { explorerAddress, explorerTx } from "../../config/deployments";
import {
  backupSaved, backupText, markBackupSaved, prepareCommit, restoreBackup, useAction, useStorageRisk,
  type TournamentCtx, type UiError,
} from "../../lib/arena";
import { origin } from "../../lib/app";
import { copyText, reducedMotion, saveTextFile } from "../../lib/dom";
import { duration, formatUnits, localTime, shortAddr } from "../../lib/format";
import { pick, useI18n, type MsgKey } from "../../lib/i18n";
import { href, shareUrl } from "../../lib/router";
import { S } from "../landing/css";
import { LABEL, primaryBtn, quietBtn, secondaryBtn, themeOf } from "../app/kit";
import { Sheet } from "./WalletSheet";

type Action = ReturnType<typeof useAction>;
const T = themeOf(undefined); // amber: tournament chrome
const CARD = S("background:#1a1712;border:1px solid #2e2921;border-radius:16px;padding:16px;display:flex;flex-direction:column;gap:12px");
const ROW = S("display:flex;justify-content:space-between;align-items:center;gap:12px;padding:10px 12px;background:#1a1712;border-radius:10px;font:500 12px 'IBM Plex Mono',monospace");
const Dots = () => <span className="dots" aria-hidden="true"><i /><i /><i /></span>;

export function ErrorLine({ e }: { e: UiError | null }) {
  const { t } = useI18n();
  return e ? <p role="alert" style={S("margin:0;font-size:13px;line-height:1.5;color:#ff8a6b")}>✗ {t(e.key as MsgKey, { detail: e.detail ?? "" })}</p> : null;
}

/** Wallet / confirming / result line for one action, with the tx link. */
export function ActionStatus({ a }: { a: Action }) {
  const { t } = useI18n();
  const k = a.result?.kind;
  return (
    <div aria-live="polite" style={S("display:flex;flex-direction:column;gap:4px")}>
      {a.busy && <p style={S("margin:0;font-size:13px;color:#ffb547;display:flex;gap:8px;align-items:center")}><Dots />{t(a.busy === "wallet" ? "tx.wallet" : "tx.confirming")}</p>}
      {a.result && k !== "walletError" && (
        <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5, color: k === "confirmed" ? "#7ee2a8" : k === "unknown" ? "#f2d15c" : "#ff8a6b" }}>
          {k === "confirmed" ? "✓ " : k === "unknown" ? "! " : "✗ "}{t(`tx.${k}` as MsgKey)}
        </p>
      )}
      <ErrorLine e={a.error} />
      {a.tx && <div style={ROW}><span style={S("color:#a89f8f")}>TX</span><a href={explorerTx(a.tx)} target="_blank" rel="noopener noreferrer" style={S("color:#f3ecdf;text-decoration:none")}>{shortAddr(a.tx)} <span style={S("color:#ffb547")}>↗</span></a></div>}
    </div>
  );
}

export function ActionButton({ a, onClick, children, kind = "primary" }: { a: Action; onClick: () => void; children: ReactNode; kind?: "primary" | "secondary" }) {
  const base = kind === "primary" ? primaryBtn(T, 56) : secondaryBtn(T, 48);
  return (
    <button type="button" disabled={!!a.busy} onClick={onClick} style={{ ...base, width: "100%", gap: 10, opacity: a.busy ? 0.85 : 1 }}>
      {a.busy && <Dots />}{a.busy ? (a.busy === "wallet" ? (<ConfirmText />) : children) : children}
    </button>
  );
}
function ConfirmText() {
  const { t } = useI18n();
  return <>{t("tx.wallet")}</>;
}

const Check = ({ checked, disabled, onChange, children }: { checked: boolean; disabled?: boolean; onChange: (v: boolean) => void; children: ReactNode }) => (
  <label style={{ ...S("display:flex;gap:10px;align-items:flex-start;font-size:14px;line-height:1.45;min-height:44px;padding:8px 0;cursor:pointer"), opacity: disabled ? 0.5 : 1 }}>
    <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.currentTarget.checked)} style={{ width: 22, height: 22, flex: "none", margin: 0, accentColor: "#ffb547" }} />
    <span>{children}</span>
  </label>
);

// ------------------------------------------------------------------ backup

export function BackupBox({ name, text, hash, onSaved }: { name: string; text: string; hash: Hex; onSaved: () => void }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const [touched, setTouched] = useState(false);
  const [ok, setOk] = useState(false);
  return (
    <div style={S("background:#2a2410;border:1.5px solid #f2d15c;border-radius:16px;padding:16px;display:flex;flex-direction:column;gap:10px")}>
      <div style={S("display:flex;gap:10px;align-items:center")}>
        <span style={S("width:22px;height:22px;flex:none;border-radius:6px;background:#f2d15c;color:#100e0b;display:flex;align-items:center;justify-content:center;font-weight:700")}>!</span>
        <span style={S("font-weight:600;font-size:16px")}>{t("backup.title")}</span>
      </div>
      <div style={S("font-size:14px;line-height:1.5;color:#cfc6b6")}>{t("backup.body")}</div>
      <div style={S("display:grid;grid-template-columns:1fr 1fr;gap:10px")}>
        <button type="button" style={primaryBtn(T, 48)} onClick={() => (saveTextFile(name, text, "application/json"), setTouched(true))}>{t("backup.save")}</button>
        <button type="button" style={secondaryBtn(T, 48)} onClick={async () => { const c = await copyText(text); setCopied(c); if (c) setTouched(true); }}>{copied ? t("backup.copied") : t("backup.copy")}</button>
      </div>
      <div style={S("font-size:12px;line-height:1.5;color:#a89f8f")}>{t("backup.webview")} {t("backup.anyOrigin")}</div>
      <Check checked={ok} disabled={!touched} onChange={(v) => { setOk(v); if (v) (markBackupSaved(hash), onSaved()); }}>{t("commit.iSaved")}</Check>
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
    <div style={CARD}>
      <span style={LABEL}>{t("backup.import").toUpperCase()}</span>
      <div style={S("font-size:13px;line-height:1.5;color:#a89f8f")}>{t("backup.importHint")}</div>
      <textarea value={text} aria-label={t("backup.import")} autoComplete="off" spellCheck={false} onChange={(e) => setText(e.currentTarget.value)}
        style={S("width:100%;min-height:80px;box-sizing:border-box;background:#0b0a08;color:#f3ecdf;border:1.5px solid #3a3328;border-radius:12px;font:500 16px 'IBM Plex Mono',monospace;padding:10px")} />
      <div style={S("display:grid;grid-template-columns:1fr 1fr;gap:10px")}>
        <button type="button" disabled={!text.trim()} onClick={() => run(text)} style={{ ...primaryBtn(T, 48), opacity: text.trim() ? 1 : 0.5 }}>{t("backup.importBtn")}</button>
        <label style={{ ...quietBtn(48), cursor: "pointer" }}>
          {t("backup.file")}
          <input type="file" hidden accept=".json,.txt,application/json,text/plain" onChange={async (e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ""; if (f) run(await f.text()); }} />
        </label>
      </div>
      {msg && <p role="status" style={{ margin: 0, fontSize: 13, color: msg.ok ? "#7ee2a8" : "#ff8a6b" }}>{msg.ok ? "" : "✗ "}{t(msg.key)}</p>}
    </div>
  );
}

/** Which origin's storage holds the run (docs/DEPLOY.md §A.2). */
export function OriginLine() {
  const { t } = useI18n();
  return (
    <div style={S("display:flex;flex-direction:column;gap:4px")}>
      <span style={S("font:500 10.5px 'IBM Plex Mono',monospace;color:#938a7a;word-break:break-all")}>{t("origin.here", { host: origin.host })}</span>
      {origin.open && <span style={S("font-size:12px;color:#f2d15c;line-height:1.45")}>! {t("origin.open")}</span>}
    </div>
  );
}

export function StorageNotice() {
  const { t } = useI18n();
  const r = useStorageRisk();
  if (r?.level !== "blocked") return null;
  return (
    <div role="alert" style={S("background:#1a1712;border:1px solid #5a2a1f;border-radius:16px;padding:14px;display:flex;flex-direction:column;gap:8px")}>
      <div style={S("display:flex;gap:10px;align-items:center")}><span style={S("width:22px;height:22px;border-radius:6px;background:#ff8a6b;color:#100e0b;display:flex;align-items:center;justify-content:center;font-weight:700")}>✗</span><span style={S("font-weight:600;font-size:15px")}>{t("store.blocked")}</span></div>
      <span style={S("font-size:13px;line-height:1.5;color:#cfc6b6")}>{t(`store.${r.reason}` as MsgKey)}</span>
      <span style={S("font:500 10.5px 'IBM Plex Mono',monospace;color:#938a7a")}>code: STORAGE_{r.reason.toUpperCase()}</span>
    </div>
  );
}

// ------------------------------------------------------------------ commit sheet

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
      if ("ok" in r) (setP(r.ok), setSaved(backupSaved(r.ok.hash)));
      else setErr(r.error);
    });
    return () => void (live = false);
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
      <span style={{ ...LABEL, color: done ? "#7ee2a8" : "#ffb547" }}>{done ? `✓ ${t("claim.s.commit").toUpperCase()}` : t("sheet.step2")}</span>
      <div style={S("display:flex;justify-content:space-between;align-items:flex-end;gap:12px")}>
        <span style={S("font-weight:600;font-size:22px;line-height:1.25")}>{done ? t("claimT.committed") : t("commit.title")}</span>
        <span style={S("font:400 30px 'Silkscreen',monospace;color:#ffb547")}>{String(attempt.score).padStart(3, "0")}</span>
      </div>
      <div style={S("font-size:15px;line-height:1.55;color:#cfc6b6")}>{done ? t("claim.committed") : t("commit.body")}</div>
      <StorageNotice />
      <ErrorLine e={err} />
      {p && (
        <>
          <div style={S("display:flex;flex-direction:column;gap:8px;background:#1a1712;border-radius:12px;padding:12px;font-size:13px;color:#cfc6b6")}>
            <div style={S("color:#7ee2a8")}>{t("commit.storedHere")}</div>
            <div>✓ {t("commit.fingerprint")} <span style={S("font:500 12px 'IBM Plex Mono',monospace;color:#f3ecdf")}>{shortAddr(p.hash)}</span></div>
            {!done && (replacing || bond > 0n) && <div>• {replacing ? t("commit.replace") : t("commit.bond", { bond: formatUnits(bond, 18) })}</div>}
          </div>
          {!done && !saved && <div style={S("font-size:13px;color:#f2d15c;line-height:1.5")}>! {t("commit.backupFirst")}</div>}
          {backup && !saved && <BackupBox {...backup} hash={p.hash} onSaved={() => setSaved(true)} />}
          {!done && (
            <button type="button" disabled={!!a.busy || !saved} onClick={() => void a.run((w, onTx) => ctx.a.flow.sendCommit(p, w, { backupConfirmed: saved, onTx }))}
              style={{ ...primaryBtn(T, 56), gap: 10, opacity: !saved ? 0.45 : 1 }}>
              {a.busy && <Dots />}{a.busy === "wallet" ? t("tx.wallet") : t("commit.send")}
            </button>
          )}
        </>
      )}
      <ActionStatus a={a} />
      {done && <div style={S("font-size:14px;line-height:1.55;color:#cfc6b6")}>{t("claim.mustReveal", { from: localTime(ctx.view.t.end + 1n, lang), to: localTime(revealDeadline(ctx.view.t), lang) })}</div>}
      {done && <ReminderButton ctx={ctx} />}
      <OriginLine />
      <button type="button" onClick={onClose} style={S("height:44px;background:none;border:0;font-size:15px;color:#a89f8f;cursor:pointer")}>{done ? t("common.close") : t("common.cancel")}</button>
    </Sheet>
  );
}

export function ReminderButton({ ctx }: { ctx: TournamentCtx }) {
  const { t } = useI18n();
  const tt = ctx.view.t;
  const id = tt.tid.toString();
  const save = () =>
    saveTextFile(`coinop-reveal-${id}.ics`, revealReminderIcs({
      uid: `coinop-${ctx.a.reader.addr.chainId}-${ctx.a.reader.addr.hub}-${id}`,
      start: tt.end, deadline: revealDeadline(tt), title: t("claim.remindTitle", { id }), description: t("claim.remindBody"), url: shareUrl(href("tournament", id)),
    }), "text/calendar");
  return <button type="button" onClick={save} style={{ ...secondaryBtn(T, 48), width: "100%" }}>{t("claim.remind")}</button>;
}

// ------------------------------------------------------------------ claim tracker (App 2 · 10)

type StepState = "done" | "cur" | "todo" | "fail";
const STEPS: Record<string, StepState[]> = {
  committed: ["cur", "todo", "todo", "todo", "todo"],
  revealOpen: ["done", "cur", "todo", "todo", "todo"],
  missedReveal: ["done", "fail", "todo", "todo", "todo"],
  revealed: ["done", "done", "cur", "todo", "todo"],
  invalidated: ["done", "done", "fail", "todo", "todo"],
  awaitingFinalize: ["done", "done", "done", "cur", "todo"],
  notRanked: ["done", "done", "done", "done", "todo"],
  won: ["done", "done", "done", "done", "cur"],
  paid: ["done", "done", "done", "done", "done"],
};
const STEP_NAMES: MsgKey[] = ["claim.s.commit", "claim.s.reveal", "claim.s.check", "claim.s.result", "claim.s.paid"];
const TITLE: Record<string, MsgKey> = {
  committed: "claimT.committed", revealOpen: "claimT.revealOpen", missedReveal: "claimT.missed", revealed: "claimT.revealed", invalidated: "claimT.invalid",
  awaitingFinalize: "claimT.awaiting", notRanked: "claimT.notRanked", won: "claimT.won", paid: "claimT.paid",
};

function Stepper({ states, current }: { states: StepState[]; current: ReactNode }) {
  const { t } = useI18n();
  const curIdx = states.findIndex((s) => s === "cur" || s === "fail");
  const at = curIdx < 0 ? states.length - 1 : curIdx;
  return (
    <ol style={S("list-style:none;margin:0;padding:0;display:flex;flex-direction:column")}>
      {STEP_NAMES.map((n, i) => {
        const s = states[i]!;
        const dot: CSSProperties = s === "done" ? { background: "#7ee2a8", color: "#100e0b" } : s === "cur" ? { background: "#ffb547", color: "#100e0b" } : s === "fail" ? { background: "#ff8a6b", color: "#100e0b" } : { boxShadow: "inset 0 0 0 1.5px #3a3328", color: "#5c5446" };
        const glyph = { done: "✓", cur: "◉", todo: "○", fail: "✗" }[s];
        return (
          <li key={n} aria-current={i === at ? "step" : undefined} style={S("display:grid;grid-template-columns:28px 1fr;gap:12px")}>
            <div style={S("display:flex;flex-direction:column;align-items:center")}>
              <div style={{ ...S("width:24px;height:24px;flex:none;border-radius:50%;display:flex;align-items:center;justify-content:center;font:700 12px 'IBM Plex Mono',monospace"), ...dot }}>{glyph}</div>
              {i < 4 && <div style={{ width: 2, flex: 1, minHeight: 14, background: states[i + 1] !== "todo" && s === "done" ? "#7ee2a8" : "#2e2921" }} />}
            </div>
            <div style={S("display:flex;flex-direction:column;gap:6px;padding-bottom:14px;min-width:0")}>
              <span style={{ fontWeight: 600, fontSize: 15, color: s === "todo" ? "#938a7a" : s === "fail" ? "#ff8a6b" : "#f3ecdf" }}>{t(n)}</span>
              {i === at && current}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

const Box = ({ children, tone }: { children: ReactNode; tone?: "warn" | "bad" | "hot" }) => (
  <div style={{ ...S("background:#1a1712;border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:10px"), border: `1px solid ${tone === "bad" ? "#5a2a1f" : tone === "warn" ? "#4a3f1a" : tone === "hot" ? "#ffb547" : "#3a3328"}` }}>{children}</div>
);
const Line = ({ children, meta }: { children: ReactNode; meta?: ReactNode }) => (
  <>
    <div style={S("font-size:14px;line-height:1.5")}>{children}</div>
    {meta && <div style={S("font:500 11px 'IBM Plex Mono',monospace;color:#ffb547")}>{meta}</div>}
  </>
);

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
  const rank = "claim" in s ? view.leaderboard?.find((r) => r.claim.id === s.claim.id)?.rank : undefined;
  const name = ctx.def ? pick(lang, ctx.def.name) : `#${view.cabinet.circuitId}`;

  let current: ReactNode = null;
  switch (s.kind) {
    case "committed":
      current = (
        <Box>
          <Line meta={`${t("commit.fingerprint").toUpperCase()} ${shortAddr(hash)}`}>{t("claim.committed")}</Line>
          {backup && !backupSaved(hash) && <BackupBox {...backup} hash={hash} onSaved={() => bump((x) => x + 1)} />}
          <div style={S("font-size:13px;line-height:1.5;color:#cfc6b6")}>{t("claim.mustReveal", { from: localTime(view.t.end + 1n, lang), to: localTime(rd, lang) })}</div>
          <ReminderButton ctx={ctx} />
          {backup && backupSaved(hash) && <button type="button" onClick={() => saveTextFile(backup.name, backup.text, "application/json")} style={S("background:none;border:0;color:#cfc6b6;font-size:14px;text-decoration:underline;text-underline-offset:4px;text-decoration-color:#5a4520;cursor:pointer;min-height:40px")}>{t("backup.again")}</button>}
          <div style={S("font-size:12px;color:#a89f8f")}>{t("claim.noShare")}</div>
        </Box>
      );
      break;
    case "revealOpen":
      current = (
        <Box tone="hot">
          <div style={S("display:flex;align-items:baseline;gap:10px;flex-wrap:wrap")}><span style={S("font:400 28px 'Silkscreen',monospace;color:#ffb547")}>{duration(rd - now)}</span><span style={S("font:500 11px 'IBM Plex Mono',monospace;color:#a89f8f")}>{t("claim.left").toUpperCase()} · {localTime(rd, lang)}</span></div>
          <Line>{t("claim.revealBody")}</Line>
          {myRun && <ActionButton a={a} onClick={() => void a.run((w, onTx) => flow.sendReveal(ctx.scope!, w, onTx))}>{t("claim.reveal")}</ActionButton>}
        </Box>
      );
      break;
    case "missedReveal":
      current = (
        <Box tone="bad">
          <Line>{t("claim.missed")}</Line>
          {s.bond > 0n ? <ActionButton a={a} kind="secondary" onClick={() => void a.run((w, onTx) => flow.reclaimBond(tid, view.player!.address, w, onTx))}>{t("claim.reclaim", { bond: formatUnits(s.bond, 18) })}</ActionButton> : <span style={S("font-size:13px;color:#a89f8f")}>{t("claim.reclaimed")}</span>}
        </Box>
      );
      break;
    case "revealed":
      current = <Box><Line meta={`${t("lb.unverified")}${rank ? ` · ${t("claim.provisional", { rank })}` : ""}`}>{t("claim.revealed", { score: s.claim.score, time: localTime(s.challengeUntil, lang) })}</Line></Box>;
      break;
    case "awaitingFinalize":
      current = <Box><Line>{t("claim.waitFinal")}</Line><ActionButton a={a} onClick={() => void a.run((w, onTx) => flow.finalize(tid, w, onTx))}>{t("claim.finalize")}</ActionButton></Box>;
      break;
    case "invalidated":
      current = <Box tone="bad"><div style={S("font:600 11px 'IBM Plex Mono',monospace;color:#ff8a6b;letter-spacing:.08em")}>✗ {t("claimT.invalid").toUpperCase()}</div><Line>{t("claim.invalid")}</Line></Box>;
      break;
    case "notRanked":
      current = <Box><Line>{t("claim.notRanked", { score: s.claim.score })}</Line></Box>;
      break;
    case "won":
      current = <Box tone="hot"><Line>{t("claim.won", { amount: formatUnits(s.amount, view.token.decimals), token: view.token.symbol })}</Line><ActionButton a={a} onClick={() => void a.run((w, onTx) => flow.settle(tid, w, onTx))}>{t("claim.settle")}</ActionButton></Box>;
      break;
    case "paid":
      current = <Receipt ctx={ctx} s={s} />;
      break;
  }
  return (
    <section aria-label={t("claim.title")} style={S("display:flex;flex-direction:column;gap:14px")}>
      <div style={S("display:flex;justify-content:space-between;align-items:flex-end;gap:12px")}>
        <div style={S("display:flex;flex-direction:column;gap:4px;min-width:0")}>
          <span style={LABEL}>{t("claim.title").toUpperCase()} · {name} #{tid.toString()}</span>
          <span style={S("font-weight:600;font-size:22px")}>{t(TITLE[s.kind]!)}</span>
        </div>
        {score !== null && <span style={S("font:400 30px 'Silkscreen',monospace;color:#ffb547")}>{String(score).padStart(3, "0")}</span>}
      </div>
      {sealed && !myRun && <><div style={S("font-size:14px;line-height:1.5;color:#f2d15c")}>! {t("claim.notHere")}</div><ImportBox ctx={ctx} /></>}
      <Stepper states={STEPS[s.kind]!} current={current} />
      <ActionStatus a={a} />
      {ctx.myReplay && ctx.def && <ShareOwn path={href("replay", ctx.def.id, ctx.myReplay)} />}
      <OriginLine />
    </section>
  );
}

/** App 2 · 12: prints out of the coin box slot. Only chain facts: amount, claim, coin box, player. */
function Receipt({ ctx, s }: { ctx: TournamentCtx; s: Extract<PlayerState, { kind: "paid" }> }) {
  const { t, lang } = useI18n();
  const { view } = ctx;
  const rm = reducedMotion();
  const line = (k: string, v: ReactNode) => <div style={S("display:flex;justify-content:space-between;gap:8px")}><span style={S("color:#5c5446")}>{k}</span><span>{v}</span></div>;
  return (
    <div style={S("display:flex;flex-direction:column;align-items:center;padding:6px 0")}>
      <div style={S("font:600 11px 'IBM Plex Mono',monospace;color:#7ee2a8;letter-spacing:.1em;margin-bottom:10px")}>✓ {t("claimT.paid").toUpperCase()}</div>
      <div style={S("width:260px;max-width:100%;height:14px;border-radius:7px;background:#000;box-shadow:inset 0 2px 4px rgba(0,0,0,.9),0 0 0 3px #2e2921,0 0 0 4px #3a3328;position:relative;z-index:2")} />
      <div style={S("width:236px;max-width:92%;overflow:hidden;margin-top:-6px;position:relative;z-index:1")}>
        <div style={{ ...S("background:#f3ecdf;color:#1d1408;padding:24px 18px 20px;display:flex;flex-direction:column;gap:12px;-webkit-mask:radial-gradient(circle 6px at 50% 100%,transparent 98%,#000) 0 0/16px 100%;mask:radial-gradient(circle 6px at 50% 100%,transparent 98%,#000) 0 0/16px 100%"), animation: rm ? "none" : "printIn .6s cubic-bezier(.2,.8,.2,1) both" }}>
          <div style={S("display:flex;justify-content:space-between;font:500 10px 'IBM Plex Mono',monospace;color:#5c5446")}><span>{t("rcpt.head")}</span><span>{ctx.def ? pick(lang, ctx.def.name) : ""}</span></div>
          <div style={S("font:600 13px var(--font);line-height:1.4")}>{t("claim.paidHead")}</div>
          <div style={S("font:400 38px/1 'Silkscreen',monospace;overflow-wrap:anywhere")}>{formatUnits(s.amount, view.token.decimals)}<span style={S("font-size:15px")}> {view.token.symbol}</span></div>
          <div style={S("border-top:1px dashed #b6ab98;padding-top:10px;display:flex;flex-direction:column;gap:6px;font:500 11px 'IBM Plex Mono',monospace")}>
            {line(t("rcpt.run"), `${String(s.claim.score).padStart(3, "0")}${(() => { const r = view.leaderboard?.find((x) => x.claim.id === s.claim.id)?.rank; return r ? ` · #${r}` : ""; })()}`)}
            {line(t("rcpt.claim"), `#${s.claim.id}`)}
            {line(t("rcpt.from"), <a href={explorerAddress(view.cabinet.container)} target="_blank" rel="noopener noreferrer" style={S("color:#6b3a00;text-decoration:none")}>{shortAddr(view.cabinet.container)} ↗</a>)}
            {line(t("rcpt.to"), <a href={explorerAddress(s.claim.player)} target="_blank" rel="noopener noreferrer" style={S("color:#6b3a00;text-decoration:none")}>{shortAddr(s.claim.player)} ↗</a>)}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Only rendered once the close was read from the chain (TournamentCtx.myReplay is null before). */
function ShareOwn({ path }: { path: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  return (
    <div style={S("display:grid;grid-template-columns:1fr 1fr;gap:10px")}>
      <a href={path} style={primaryBtn(T, 48)}>{t("claim.watch")}</a>
      <button type="button" onClick={async () => setCopied(await copyText(shareUrl(path)))} style={secondaryBtn(T, 48)}>{copied ? `✓ ${t("cab.copied")}` : t("claim.share")}</button>
    </div>
  );
}

/** Returned bonds (any tournament). */
export function CreditPanel({ ctx }: { ctx: TournamentCtx }) {
  const { t } = useI18n();
  const a = useAction(ctx.refresh);
  const credit = ctx.view.player?.credit ?? 0n;
  if (credit === 0n && !a.result) return null;
  return (
    <div style={CARD}>
      {credit > 0n && <><div style={S("font-size:14px")}>{t("claim.credit", { amount: formatUnits(credit, 18) })}</div><ActionButton a={a} kind="secondary" onClick={() => void a.run((w, onTx) => ctx.a.flow.withdraw(w, onTx))}>{t("claim.withdraw")}</ActionButton></>}
      <ActionStatus a={a} />
    </div>
  );
}

// ------------------------------------------------------------------ leaderboard (App 1 · 06)

export function Leaderboard({ ctx }: { ctx: TournamentCtx }) {
  const { t, lang } = useI18n();
  const { view, now, account } = ctx;
  const unverified = claimsAreUnverified(view.t, now);
  return (
    <section style={S("display:flex;flex-direction:column;gap:8px")}>
      <div style={S("display:flex;justify-content:space-between;align-items:center;gap:8px")}>
        <span style={LABEL}>{t("lb.title").toUpperCase()}{view.leaderboard ? ` · ${t(unverified ? "lb.labelClaims" : view.t.finalized ? "lb.labelFinal" : "lb.labelStanding")}` : ""}</span>
        {view.leaderboard && unverified && <span style={S("font:600 10px 'IBM Plex Mono',monospace;color:#f2d15c;border:1px solid #4a3f1a;border-radius:3px;padding:2px 5px")}>{t("lb.unverified")}</span>}
      </div>
      {!view.leaderboard ? (
        <div style={S("border:1px dashed #3a3328;border-radius:12px;padding:16px;font-size:14px;line-height:1.5;color:#cfc6b6")}>{t("lb.hidden", { entered: view.entrants, committed: view.commits })}</div>
      ) : (
        <>
          <div style={{ fontSize: 12, lineHeight: 1.5, color: unverified ? "#f2d15c" : "#a89f8f" }}>
            {t("lb.revealedOf", { revealed: view.claims, committed: view.commits })} {unverified ? t("lb.unverifiedNote", { time: localTime(challengeDeadline(view.t), lang) }) : view.t.finalized ? t("lb.final") : t("lb.unchallenged")}
          </div>
          {view.leaderboard.length === 0 ? (
            <div style={S("border:1px dashed #3a3328;border-radius:12px;padding:16px;font-size:14px;color:#a89f8f")}>{t("lb.empty")}</div>
          ) : (
            <div role="table" style={S("display:flex;flex-direction:column;border:1px solid #2e2921;border-radius:12px;overflow:hidden")}>
              <div role="row" style={S("display:grid;grid-template-columns:28px 1fr 56px;gap:8px;padding:0 12px;height:32px;align-items:center;font:500 10px 'IBM Plex Mono',monospace;color:#a89f8f;background:#14110c")}>
                <span role="columnheader">{t("lb.rank")}</span><span role="columnheader">{t("lb.player")}</span><span role="columnheader" style={S("text-align:right")}>{t("lb.score")}</span>
              </div>
              {view.leaderboard.map((r) => {
                const me = !!account && r.claim.player.toLowerCase() === account.toLowerCase();
                return (
                  <div role="row" key={r.claim.id.toString()} style={{ ...S("display:grid;grid-template-columns:28px 1fr 56px;align-items:center;gap:8px;padding:0 12px;height:44px;border-top:1px solid #2e2921;font:500 13px 'IBM Plex Mono',monospace"), background: me ? "#1f1a12" : "#100e0b" }}>
                    <span role="cell" style={S("color:#a89f8f")}>{String(r.rank).padStart(2, "0")}</span>
                    <span role="cell"><a href={explorerAddress(r.claim.player)} target="_blank" rel="noopener noreferrer" style={S("color:#f3ecdf;text-decoration:none")}>{shortAddr(r.claim.player)}</a>{me && <span style={S("margin-left:8px;font-size:10px;color:#ffb547;border:1px solid #5a4520;border-radius:3px;padding:1px 4px")}>{t("lb.you")}</span>}</span>
                    <span role="cell" style={S("text-align:right")}>{r.claim.score}</span>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </section>
  );
}
