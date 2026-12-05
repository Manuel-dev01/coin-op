/**
 * App 2 · 13: the ghost share sheet. The link carries the run (seed + inputs); the friend's browser recomputes the score.
 * Share targets open the platforms' own share URLs; WeChat has none, so it copies the text. The QR code is drawn
 * locally (qrcode-generator, loaded when asked for). "Send via TapeSend": TapeSendPanel.
 */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { CabinetDef } from "../../engine/cabinet";
import { ghostUrl } from "../../engine/ghost";
import { copyText } from "../../lib/dom";
import { recordGhost } from "../../lib/ghosts";
import { pick, translate, useI18n, type Lang } from "../../lib/i18n";
import { S } from "../landing/css";
import { Grid8, primaryBtn, themeOf, type GridHandle } from "../app/kit";
import { TapeSendPanel } from "./TapeSendPanel";

const TILE = S("width:52px;height:52px;border-radius:16px;background:#1a1712;border:1px solid #3a3328;display:flex;align-items:center;justify-content:center;font:600 13px 'IBM Plex Mono',monospace;color:#f3ecdf");
const TILE_WRAP = S("display:flex;flex-direction:column;align-items:center;gap:6px;font-size:12px;color:#cfc6b6;background:none;border:0;cursor:pointer;text-decoration:none;padding:0;font-family:inherit;min-width:0");

export function ghostMessage(lang: Lang, def: CabinetDef, score: number) {
  return translate(lang, "gh.msg", { score, name: pick(lang, def.name) });
}

/** A modal bottom sheet (Escape and the backdrop close it). */
export function BottomSheet({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => {
      window.removeEventListener("keydown", k);
      before?.focus?.();
    };
  }, [onClose]);
  return (
    <div onClick={(e) => e.target === e.currentTarget && onClose()} style={S("position:fixed;top:0;left:0;right:0;bottom:0;z-index:30;background:rgba(11,10,8,.75);display:flex;align-items:flex-end;justify-content:center")}>
      <div role="dialog" aria-modal="true" aria-label={label} tabIndex={-1} ref={ref} className="ld-sheet sheet-max-92"
        style={S("width:100%;max-width:480px;overflow-y:auto;box-sizing:border-box;background:#221d16;border-radius:24px 24px 0 0;box-shadow:0 -12px 40px rgba(0,0,0,.6),inset 0 1px 0 #3a3328;padding:10px 18px 24px;padding-bottom:max(24px, env(safe-area-inset-bottom));display:flex;flex-direction:column;gap:14px;outline:none")}>
        <div aria-hidden="true" style={S("width:36px;height:4px;border-radius:2px;background:#3a3328;align-self:center;flex:none")} />
        {children}
      </div>
    </div>
  );
}

function Qr({ text, label }: { text: string; label: string }) {
  const cv = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    import("qrcode-generator").then(
      ({ default: qrcode }) => {
        const c = cv.current, ctx = c?.getContext("2d");
        if (!live || !c || !ctx) return;
        try {
          const q = qrcode(0, "L");
          q.addData(text, "Byte");
          q.make();
          const n = q.getModuleCount(), m = 4, px = Math.max(3, Math.floor(240 / (n + 2 * m)));
          c.width = c.height = (n + 2 * m) * px;
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, c.width, c.height);
          ctx.fillStyle = "#000000";
          for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (q.isDark(r, k)) ctx.fillRect((k + m) * px, (r + m) * px, px, px);
        } catch {
          setFailed(true);
        }
      },
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [text]);
  return failed ? null : <canvas ref={cv} role="img" aria-label={label} style={S("width:220px;max-width:70vw;height:auto;align-self:center;border-radius:8px;image-rendering:pixelated")} />;
}

export function GhostShare({ def, fragment, score, frame, onClose }: { def: CabinetDef; fragment: string; score: number; frame: ArrayLike<number>; onClose: () => void }) {
  const { t, lang } = useI18n();
  const th = themeOf(def);
  const [msgLang, setMsgLang] = useState<Lang>(lang);
  const [note, setNote] = useState<string | null>(null);
  // Copy can fail in some in-app browsers: say so (✗) and show the text selectable so it can be copied by hand.
  const [manual, setManual] = useState<string | null>(null);
  const copy = async (v: string, okMsg: string) => {
    const ok = await copyText(v);
    setNote(ok ? okMsg : t("gh.copyFail"));
    setManual(ok ? null : v);
  };
  const [qr, setQr] = useState(false);
  const thumb = useRef<GridHandle>(null);
  useEffect(() => thumb.current?.draw(frame), [frame]);
  const url = ghostUrl(def.id, fragment);
  const msg = ghostMessage(msgLang, def, score);
  const text = `${msg} ${url}`;
  const secs = Math.round(def.maxTicks / def.tickHz);
  const sent = () => recordGhost({ dir: "sent", cabinet: def.id, fragment, score });
  const enc = encodeURIComponent;
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
  const seg = (on: boolean): CSSProperties => ({ ...S("cursor:pointer;border-radius:999px;padding:6px 12px;border:0;font:600 12px 'IBM Plex Mono',monospace;min-height:32px"), background: on ? "#f3ecdf" : "transparent", color: on ? "#100e0b" : "#a89f8f" });
  const host = typeof location !== "undefined" ? location.host : "";
  return (
    <BottomSheet label={t("gh.shareTitle")} onClose={onClose}>
      <div style={S("display:flex;justify-content:space-between;align-items:center")}>
        <div style={S("font-weight:600;font-size:20px")}>{t("gh.shareTitle")}</div>
        <button type="button" onClick={onClose} aria-label={t("common.close")} style={S("width:36px;height:36px;border-radius:10px;background:#1a1712;border:0;color:#a89f8f;font-size:15px;cursor:pointer")}>✕</button>
      </div>
      <div style={S("background:#100e0b;border:1px solid #3a3328;border-radius:16px;overflow:hidden")}>
        <div style={S("display:flex;gap:14px;padding:14px;align-items:center")}>
          <div style={S("width:84px;flex:none;background:#070605;border-radius:8px;padding:6px;box-sizing:border-box")}>
            <Grid8 ref={thumb} def={def} gap={2} radius="1px" off={0.1} glow={false} label={pick(lang, def.name)} />
          </div>
          <div style={S("display:flex;flex-direction:column;gap:4px;min-width:0")}>
            <span style={{ ...S("font:400 13px 'Silkscreen',monospace"), color: th.col }}>{pick(msgLang, def.name)}</span>
            <span lang={msgLang === "zh" ? "zh-CN" : "en"} style={S("font-weight:600;font-size:17px;line-height:1.25")}>{msg}</span>
            <span style={S("font:500 11px 'IBM Plex Mono',monospace;color:#a89f8f;overflow:hidden;text-overflow:ellipsis;white-space:nowrap")}>{host}/#/ghost/{fragment.slice(0, 4)}… · {t("gh.meta", { secs })}</span>
          </div>
        </div>
      </div>
      <div style={S("display:flex;justify-content:space-between;align-items:center;gap:12px")}>
        <span style={S("font-size:13px;color:#a89f8f")}>{t("gh.msgLang")}</span>
        <div role="radiogroup" aria-label={t("gh.msgLang")} style={S("display:flex;border:1px solid #3a3328;border-radius:999px;padding:3px")}>
          <button type="button" role="radio" aria-checked={msgLang === "en"} onClick={() => setMsgLang("en")} style={seg(msgLang === "en")}>EN</button>
          <button type="button" role="radio" aria-checked={msgLang === "zh"} lang="zh-CN" onClick={() => setMsgLang("zh")} style={seg(msgLang === "zh")}>中文</button>
        </div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: `repeat(${canShare ? 5 : 4},minmax(0,1fr))`, gap: 8, textAlign: "center" }}>
        <a href={`https://wa.me/?text=${enc(text)}`} target="_blank" rel="noopener noreferrer" onClick={sent} style={TILE_WRAP}><span style={TILE}>WA</span>WhatsApp</a>
        <a href={`https://t.me/share/url?url=${enc(url)}&text=${enc(msg)}`} target="_blank" rel="noopener noreferrer" onClick={sent} style={TILE_WRAP}><span style={TILE}>TG</span>Telegram</a>
        <button type="button" onClick={() => (sent(), void copy(text, t("gh.wechatHint")))} style={TILE_WRAP}><span style={TILE}>WX</span>{t("gh.wechat")}</button>
        <button type="button" aria-pressed={qr} onClick={() => (sent(), setQr((v) => !v))} style={TILE_WRAP}><span style={{ ...TILE, fontSize: 18 }}>▦</span>{t("gh.qr")}</button>
        {canShare && (
          <button type="button" onClick={() => (sent(), navigator.share({ title: "COIN-OP", text: msg, url }).catch(() => {}))} style={TILE_WRAP}><span style={{ ...TILE, fontSize: 18 }}>⋯</span>{t("gh.more")}</button>
        )}
      </div>
      {qr && (
        <div style={S("display:flex;flex-direction:column;gap:6px")}>
          <Qr text={url} label={t("gh.qrHint")} />
          <span style={S("font-size:12px;color:#a89f8f;text-align:center")}>{t("gh.qrHint")}</span>
        </div>
      )}
      <button type="button" onClick={() => (sent(), void copy(url, t("gh.copied")))} style={primaryBtn(th, 54)}>{t("gh.copy")}</button>
      {note && <div role="status" style={{ ...S("font-size:13px;text-align:center"), color: manual ? "#ff8a7a" : "#7ee2a8" }}>{manual ? "✗" : "✓"} {note}</div>}
      {manual && (
        <textarea readOnly value={manual} aria-label={t("gh.copy")} onFocus={(e) => e.currentTarget.select()} rows={3}
          style={S("width:100%;box-sizing:border-box;background:#0b0a08;color:#f3ecdf;border:1.5px solid #3a3328;border-radius:12px;font:500 16px 'IBM Plex Mono',monospace;padding:10px;resize:none")} />
      )}
      <TapeSendPanel def={def} fragment={fragment} score={score} />
      <div style={S("font-size:12px;color:#a89f8f;text-align:center;line-height:1.45")}>{t("gh.note")}</div>
    </BottomSheet>
  );
}
