/**
 * Landing, ported from designs/COIN-OP Landing v2.dc.html: same structure, inline styles (through S()), copy, timings
 * and layout. The scene logic is in ../landing/scene.ts and runs on the real chips. With reduced motion the scroll scene
 * is replaced by a static version of the same five panels (../landing/Static.tsx).
 */
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { cabinetById } from "../../cabinets";
import { COIN_BOXES, CONTRACTS, PROCESSOR, explorerAddress } from "../../config/deployments";
import { deployment } from "../../lib/deployment";
import { reducedMotion } from "../../lib/dom";
import { shortAddr } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { LANDING } from "../../lib/i18n.landing";
import { href } from "../../lib/router";
import { S } from "../landing/css";
import { LandingScene, type RefName, type Refs } from "../landing/scene";
import { StaticScene } from "../landing/Static";

const PAD = "clamp(16px,4vw,48px)";
// Live tournament data for the cabinet decks: in the tournaments chunk, loaded only when contracts are deployed.
const LandingDeck = lazy(() => import("./Tournaments").then((m) => ({ default: m.LandingDeck })));
const scrollTo = (id: string) => (e: { preventDefault: () => void }) => {
  e.preventDefault();
  document.getElementById(id)?.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth" });
};

export function Landing() {
  const { lang, setLang } = useI18n();
  const t = LANDING[lang];
  const br = cabinetById("bit-rain");
  const ca = cabinetById("carry");
  const [desk, setDesk] = useState(() => typeof window !== "undefined" && innerWidth >= 860);
  const [open, setOpen] = useState(0);
  const rm = useMemo(() => reducedMotion(), []);
  const refs = useRef<Refs>({});
  const ref = (k: RefName) => (el: HTMLElement | null) => void (refs.current[k] = el);
  const scene = useRef<LandingScene | null>(null);

  useEffect(() => {
    const on = () => setDesk(innerWidth >= 860);
    addEventListener("resize", on);
    return () => removeEventListener("resize", on);
  }, []);
  useEffect(() => {
    if (!br || !ca) return;
    const s = new LandingScene(refs.current, br, ca, LANDING[lang], rm);
    scene.current = s;
    s.mount();
    return () => {
      s.unmount();
      scene.current = null;
    };
    // the scene is created once; language changes go through setText
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [br, ca, rm, desk]);
  useEffect(() => scene.current?.setText(t), [t]);

  if (!br || !ca) return <p className="error">BIT RAIN / CARRY not bundled</p>;
  const xy = (e: { clientX: number; clientY: number }) => {
    const r = refs.current.stageRef!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top, r.width] as const;
  };
  const panelPos = desk ? S("left:clamp(24px,5vw,80px);top:0;bottom:0;width:min(34vw,500px)") : S("left:20px;right:20px;bottom:16px;max-height:calc(100% - 92px);overflow-y:auto");
  const panel = (k: RefName, kicker: string, title: string, body: string, extra: ReactNode) => (
    <div ref={ref(k)} style={{ ...S("position:absolute;display:flex;flex-direction:column;gap:14px;opacity:0;pointer-events:none;z-index:6"), ...panelPos, justifyContent: desk ? "center" : "flex-end" }}>
      <div style={S("font:500 12px 'IBM Plex Mono',monospace;letter-spacing:.12em;color:#ffb547")}>{kicker}</div>
      <h2 style={S("margin:0;font:600 clamp(26px,3.4vw,52px)/1.05 'IBM Plex Sans','Noto Sans SC',sans-serif;letter-spacing:-.02em;text-wrap:balance")}>{title}</h2>
      <p style={S("margin:0;font-size:clamp(14px,1.2vw,17px);line-height:1.6;color:#cfc6b6;max-width:480px;text-wrap:pretty")}>{body}</p>
      {extra}
    </div>
  );
  const factory = CONTRACTS.find((c) => c.key === "factory")!.address;
  const navLink = S("color:#cfc6b6");

  return (
    <div className="ld">
      <div ref={ref("bgRef")} style={S("position:fixed;left:0;right:0;top:0;height:300vh;pointer-events:none;background-image:linear-gradient(rgba(255,181,71,.035) 1px,transparent 1px),linear-gradient(90deg,rgba(255,181,71,.035) 1px,transparent 1px);background-size:44px 44px;z-index:0")} />

      <nav style={{ ...S("position:fixed;top:0;left:0;right:0;z-index:20;height:60px;display:flex;align-items:center;justify-content:space-between;gap:12px;background:linear-gradient(#100e0b,rgba(16,14,11,.85) 70%,rgba(16,14,11,0))"), padding: `0 ${PAD}` }}>
        <div style={S("display:flex;align-items:center;gap:32px")}>
          <a href={href()} style={S("font:400 20px 'Silkscreen',monospace;color:#ffb547;text-shadow:0 0 10px rgba(255,181,71,.5)")}>COIN-OP</a>
          {desk && (
            <div style={S("display:flex;gap:24px;font-size:14px")}>
              <a href="#ld-tournaments" onClick={scrollTo("ld-tournaments")} style={navLink}>{t.nTourn}</a>
              <a href={href("proof")} style={navLink}>{t.nProof}</a>
              <a href="#ld-sponsor" onClick={scrollTo("ld-sponsor")} style={navLink}>{t.nSponsor}</a>
              <a href="#ld-create" onClick={scrollTo("ld-create")} style={navLink}>{t.nCreate}</a>
            </div>
          )}
        </div>
        <div style={S("display:flex;align-items:center;gap:10px")}>
          <div role="group" aria-label="Language" style={S("display:flex;border:1px solid #3a3328;border-radius:999px;padding:3px;font:600 12px 'IBM Plex Mono',monospace")}>
            <button type="button" className="ld-lang" aria-pressed={lang === "en"} onClick={() => setLang("en")} style={{ ...S("cursor:pointer;border-radius:999px;padding:6px 10px"), background: lang === "en" ? "#f3ecdf" : "transparent", color: lang === "en" ? "#100e0b" : "#a89f8f" }}>EN</button>
            <button type="button" className="ld-lang" aria-pressed={lang === "zh"} lang="zh-CN" onClick={() => setLang("zh")} style={{ ...S("cursor:pointer;border-radius:999px;padding:6px 10px;font-family:'Noto Sans SC',sans-serif"), background: lang === "zh" ? "#f3ecdf" : "transparent", color: lang === "zh" ? "#100e0b" : "#a89f8f" }}>中文</button>
          </div>
          <a href={href("arcade")} style={S("height:40px;padding:0 16px;border-radius:10px;background:#ffb547;color:#1d1408;display:flex;align-items:center;font-weight:600;font-size:14px;box-shadow:inset 0 -3px 0 #b97a1c")}>{t.nPlay}</a>
        </div>
      </nav>

      {rm ? (
        <StaticScene br={br} ca={ca} t={t} desk={desk} />
      ) : (
        <section ref={ref("stickyRef")} style={S("position:relative;height:820vh;z-index:1")}>
          <div
            ref={ref("stageRef")}
            className="ld-stage"
            onMouseMove={(e) => scene.current?.move(...xy(e))}
            onMouseLeave={() => scene.current?.leave()}
            onTouchStart={(e) => e.touches[0] && scene.current?.touch(...xy(e.touches[0]))}
            onTouchMove={(e) => e.touches[0] && scene.current?.touch(...xy(e.touches[0]))}
            onTouchEnd={() => scene.current?.leave()}
            style={S("position:sticky;top:0;overflow:hidden;background:#0b0a08;touch-action:pan-y")}
          >
            <canvas ref={ref("dieCv")} aria-hidden="true" style={S("position:absolute;inset:0;width:100%;height:100%;opacity:0")} />
            <div ref={ref("surf")} style={S("position:absolute;inset:0;background:#100e0b;background-image:linear-gradient(rgba(255,181,71,.03) 1px,transparent 1px),linear-gradient(90deg,rgba(255,181,71,.03) 1px,transparent 1px);background-size:44px 44px")}>
              <div ref={ref("rcpt")} style={S("position:absolute;left:0;top:0;width:220px;background:#f3ecdf;color:#1d1408;padding:16px 14px 20px;box-sizing:border-box;display:flex;flex-direction:column;gap:8px;border-radius:0 0 4px 4px;opacity:0;-webkit-mask:radial-gradient(circle 5px at 50% 100%,transparent 98%,#000) 0 0/14px 100%;mask:radial-gradient(circle 5px at 50% 100%,transparent 98%,#000) 0 0/14px 100%")}>
                <div style={S("font:600 9px 'IBM Plex Mono',monospace;color:#5c5446;display:flex;justify-content:space-between")}><span>COIN BOX · BIT RAIN</span><span>{t.sample}</span></div>
                <div style={S("font:600 12px 'IBM Plex Sans','Noto Sans SC',sans-serif")}>{t.rcptHead}</div>
                <div style={S("font:400 34px/1 'Silkscreen',monospace")}>—<span style={S("font-size:13px")}> USDT</span></div>
                <div style={S("border-top:1px dashed #b6ab98;padding-top:8px;font:500 9.5px/1.8 'IBM Plex Mono',monospace;color:#3d3528")}>SCORE <span ref={ref("rcScore")}>000</span><br />BOX —<br />TX —</div>
              </div>
              <div ref={ref("bez")} style={S("position:absolute;border-radius:28px;background:#070605;box-shadow:inset 0 0 0 2px #2a2419,inset 0 0 50px rgba(255,181,71,.06),0 30px 80px rgba(0,0,0,.5);opacity:0")} />
              <div ref={ref("scr")} aria-label="BIT RAIN, 8x8 screen" role="img" style={S("position:absolute;left:14px;top:14px;right:14px;bottom:14px;display:grid;grid-template-columns:repeat(8,1fr);grid-template-rows:repeat(8,1fr);gap:8px")} />
              <div ref={ref("scan")} style={S("position:absolute;inset:0;background:repeating-linear-gradient(0deg,rgba(0,0,0,.16) 0 1px,transparent 1px 4px);pointer-events:none")} />
            </div>
            <canvas ref={ref("trCv")} aria-hidden="true" style={S("position:absolute;left:0;top:0;width:10px;height:10px;opacity:0;border-radius:16px;box-shadow:inset 0 0 0 1px #2a2419")} />
            <div ref={ref("wStage")} style={S("position:absolute;left:0;top:0;width:680px;height:680px;perspective:1500px;-webkit-perspective:1500px;opacity:0;pointer-events:none;transform-origin:50% 50%")}>
              <div ref={ref("wDisc")} style={S("width:680px;height:680px;border-radius:50%;position:relative;transform-style:preserve-3d;-webkit-transform-style:preserve-3d;background:radial-gradient(circle at 38% 32%,#2e271c,#17130e 62%,#0f0c09);box-shadow:0 0 0 2px #4a3f2e,0 0 0 5px #15110c")}>
                <div style={S("position:absolute;inset:0;border-radius:50%;background:conic-gradient(from 20deg,rgba(255,181,71,.10),rgba(115,215,240,.07),rgba(232,163,224,.06),rgba(255,181,71,.10),rgba(126,226,168,.06),rgba(255,181,71,.10));pointer-events:none")} />
                <div ref={ref("wDies")} style={S("position:absolute;inset:0;transform-style:preserve-3d;-webkit-transform-style:preserve-3d")} />
                <div style={S("position:absolute;left:50%;bottom:-3px;width:120px;height:10px;margin-left:-60px;background:#0b0a08")} />
              </div>
            </div>
            <div ref={ref("ring")} style={S("position:absolute;left:0;top:0;width:240px;height:240px;border-radius:50%;box-shadow:0 0 0 2px #ffb547,0 0 0 8px rgba(16,14,11,.85),0 0 0 9px #3a3328,0 0 40px rgba(255,181,71,.35);pointer-events:none;opacity:0;z-index:5")}>
              <div style={S("position:absolute;left:50%;top:100%;transform:translate(-50%,16px);white-space:nowrap;font:600 10px 'IBM Plex Mono',monospace;background:#100e0b;border:1px solid #3a3328;border-radius:6px;padding:5px 8px;color:#ffb547")}><span ref={ref("ringRead")}>GATE VIEW</span></div>
            </div>
            <div ref={ref("hud")} style={{ ...S("position:absolute;top:72px;display:flex;gap:8px;font:500 11px 'IBM Plex Mono',monospace;color:#cfc6b6;z-index:6;pointer-events:none"), right: PAD }}>
              <span ref={ref("hMode")} style={S("background:#100e0b;border:1px solid #3a3328;border-radius:999px;padding:4px 12px;color:#ffb547;display:flex;align-items:center")}>{t.autoplay}</span>
              <span style={S("background:#100e0b;border:1px solid #3a3328;border-radius:999px;padding:4px 12px")}>SCORE <span ref={ref("hScore")} style={S("font:400 20px 'Silkscreen',monospace;color:#f3ecdf")}>000</span></span>
              <span style={S("background:#100e0b;border:1px solid #3a3328;border-radius:999px;padding:4px 12px")}>TIME <span ref={ref("hTime")} style={S("font:400 20px 'Silkscreen',monospace;color:#f3ecdf")}>0:45</span></span>
            </div>
            <div ref={ref("h0")} style={S("position:absolute;inset:0;z-index:6;pointer-events:none")}>
              <div style={{ ...S("position:absolute;display:flex;flex-direction:column;gap:12px;mix-blend-mode:difference;color:#f3ecdf"), left: PAD, bottom: desk ? "clamp(24px,7vh,64px)" : "200px", maxWidth: desk ? "calc(100vw - 440px)" : "none" }}>
                <h1 style={S("margin:0;font:600 clamp(42px,7vw,128px)/.92 'IBM Plex Sans','Noto Sans SC',sans-serif;letter-spacing:-.04em;max-width:1000px")}>{t.heroA}<br />{t.heroB}</h1>
                <div style={S("font:500 clamp(16px,1.8vw,26px) 'Noto Sans SC',sans-serif")}>{t.heroZh}</div>
              </div>
              <div data-pe="" style={{ ...S("position:absolute;bottom:clamp(16px,4vh,48px);display:flex;flex-direction:column;gap:10px;pointer-events:auto"), right: PAD, left: desk ? "auto" : "16px", alignItems: desk ? "flex-end" : "stretch" }}>
                <div style={S("background:#100e0b;border:1px solid #3a3328;border-radius:12px;padding:10px 14px;font:500 12px 'IBM Plex Mono','Noto Sans SC',monospace;color:#cfc6b6;line-height:1.5;max-width:320px")}>{t.moveHint}</div>
                <div style={S("display:flex;gap:8px;flex-wrap:wrap")}>
                  <a href={href("cabinet", "bit-rain")} style={S("height:52px;padding:0 20px;border-radius:14px;background:#ffb547;color:#1d1408;display:flex;align-items:center;font-weight:600;box-shadow:inset 0 -4px 0 #b97a1c")}>{t.playCta}</a>
                  <a href={href("proof")} style={S("height:52px;padding:0 16px;border-radius:14px;background:#100e0b;border:1.5px solid #3a3328;color:#f3ecdf;display:flex;align-items:center;font-weight:500")}>{t.verifyCta} ↗</a>
                </div>
              </div>
            </div>
            {panel("h1", t.c1k, t.c1t, t.c1b, <div style={S("font:500 12px 'IBM Plex Mono','Noto Sans SC',monospace;color:#a89f8f")}>{t.c1hint}</div>)}
            {panel("h2", t.c2k, t.c2t, t.c2b, (
              <div style={S("display:flex;align-items:center;gap:10px;font:600 11px 'IBM Plex Mono','Noto Sans SC',monospace;color:#ffb547")}>
                <span style={S("width:9px;height:9px;flex:none;border-radius:50%;background:#ffb547")} /><span ref={ref("trLabel")}>—</span>
              </div>
            ))}
            {panel("h3", t.c3k, t.c3t, t.c3b, (
              <>
                <div style={S("display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:4px;max-width:480px")}>
                  {(["st0", "st1", "st2", "st3", "st4"] as const).map((k) => <div key={k} ref={ref(k)} />)}
                </div>
                <div ref={ref("stTxt")} style={S("font-size:15px;line-height:1.5;color:#f3ecdf;min-height:46px;max-width:480px")} />
              </>
            ))}
            {panel("h4", t.c4k, t.c4t, t.c4b, (
              <>
                <div style={S("background:#100e0b;border:1px solid #3a3328;border-radius:12px;padding:12px 14px;display:flex;flex-direction:column;gap:4px;max-width:420px")}>
                  <div ref={ref("wInfoT")} style={S("font:400 17px 'Silkscreen',monospace;color:#ffb547")} />
                  <div ref={ref("wInfoB")} style={S("font-size:13px;line-height:1.45;color:#cfc6b6")} />
                </div>
                <div style={S("display:flex;gap:10px;flex-wrap:wrap")}>
                  <a href={href("arcade")} style={S("height:48px;padding:0 18px;border-radius:12px;background:#ffb547;color:#1d1408;display:flex;align-items:center;font-weight:600;box-shadow:inset 0 -3px 0 #b97a1c")}>{t.seeT}</a>
                  <a href="#ld-create" onClick={scrollTo("ld-create")} style={S("height:48px;padding:0 16px;border-radius:12px;border:1.5px solid #3a3328;color:#f3ecdf;display:flex;align-items:center;font-weight:500")}>{t.crCta}</a>
                </div>
              </>
            ))}
            {desk && (
              <div style={S("position:absolute;right:22px;top:50%;transform:translateY(-50%);display:flex;flex-direction:column;gap:14px;z-index:6")} aria-hidden="true">
                {(["r0", "r1", "r2", "r3", "r4"] as const).map((k) => <div key={k} ref={ref(k)} style={S("width:8px;height:8px;border:1.5px solid #5c5446")} />)}
              </div>
            )}
          </div>
        </section>
      )}

      <Lower t={t} open={open} setOpen={setOpen} refCab={ref} factory={factory} />
    </div>
  );
}

function Lower({ t, open, setOpen, refCab, factory }: { t: (typeof LANDING)["en"]; open: number; setOpen: (n: number) => void; refCab: (k: RefName) => (el: HTMLElement | null) => void; factory: `0x${string}` }) {
  const live = deployment() !== null;
  const pix = [[1, 0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0], [1, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1], [1, 1, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0], [1, 0, 0, 1, 1, 1, 0, 1, 1, 0, 1, 0]];
  const sect = (extra: string) => ({ ...S(extra), padding: "clamp(56px,8vw,110px) clamp(16px,5vw,72px)" }) as CSSProperties;
  const kick = S("font:500 12px 'IBM Plex Mono',monospace;letter-spacing:.12em;color:#ffb547");
  const h2 = S("margin:0;font:600 clamp(28px,3.6vw,48px)/1.1 'IBM Plex Sans','Noto Sans SC',sans-serif;letter-spacing:-.02em");
  const stat = (k: string) => (
    <div style={S("display:flex;flex-direction:column;gap:2px")}>{k}<span style={S("font:600 16px 'IBM Plex Mono',monospace;color:#f3ecdf")}>—</span></div>
  );
  return (
    <div style={S("position:relative;z-index:2;background:#100e0b")}>
      <section id="ld-tournaments" style={sect("background:radial-gradient(80% 60% at 50% 100%,#1c1710,#100e0b);border-top:1px solid #1f1b15")}>
        <div style={S("max-width:1240px;margin:0 auto;display:flex;flex-direction:column;gap:44px")}>
          <div style={S("display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-end;gap:16px")}>
            <div style={S("display:flex;flex-direction:column;gap:12px")}>
              <div style={kick}>{t.tK}</div>
              <h2 style={h2}>{t.tT}</h2>
            </div>
            <div style={S("font-size:14px;color:#a89f8f;max-width:380px;line-height:1.5")}>{live ? <>{t.tNoteLive} <a href={href("tournaments")} style={S("color:#ffb547")}>{t.allT} ›</a></> : t.tNote}</div>
          </div>
          <div style={S("display:flex;flex-wrap:wrap;justify-content:center;gap:clamp(24px,5vw,72px);align-items:flex-end")}>
            {(["a", "b"] as const).map((k) => {
              const A = k === "a";
              const c = A
                ? { marquee: "#1c160d", mq: "#3a2c14", glow: "0 0 14px rgba(255,181,71,.7),0 0 2px #ffe0a8", col: "#ffb547", body: "#1a1712", side: "#241e15", bez: "#070605", bz: "#2a2419", bzg: "rgba(255,181,71,.06)", deck: "#221d16", foot: "linear-gradient(#17130e,#0d0b08)", tag: "#5a4520" }
                : { marquee: "#0b1a1e", mq: "#1b3a42", glow: "0 0 14px rgba(115,215,240,.7),0 0 2px #c9f3ff", col: "#73d7f0", body: "#141819", side: "#1b2224", bez: "#050708", bz: "#1d2a2e", bzg: "rgba(115,215,240,.06)", deck: "#1b2022", foot: "linear-gradient(#111516,#090b0c)", tag: "#1f4650" };
              return (
                <div key={k} ref={refCab(A ? "lowerA" : "lowerB")} className={A ? "ld-cab ld-cab-a" : "ld-cab ld-cab-b"} style={S("width:300px;max-width:100%;display:flex;flex-direction:column;align-items:center;transition:transform .3s cubic-bezier(.2,.8,.2,1)")}>
                  <div style={{ ...S("width:100%;height:76px;clip-path:polygon(6% 0,94% 0,100% 100%,0 100%);display:flex;align-items:center;justify-content:center"), background: c.marquee, boxShadow: `inset 0 -2px 0 ${c.mq}` }}>
                    <span style={{ ...S("font:400 30px 'Silkscreen',monospace"), color: c.col, textShadow: c.glow }}>{A ? "BIT RAIN" : "CARRY"}</span>
                  </div>
                  <div style={{ ...S("width:100%;box-sizing:border-box;padding:20px 22px;display:flex;flex-direction:column;gap:16px"), background: c.body, borderLeft: `10px solid ${c.side}`, borderRight: `10px solid ${c.side}` }}>
                    <div style={{ ...S("border-radius:14px;padding:12px"), background: c.bez, boxShadow: `inset 0 0 0 2px ${c.bz},inset 0 0 30px ${c.bzg}` }}>
                      <div ref={refCab(A ? "cabARef" : "cabBRef")} role="img" aria-label={A ? "BIT RAIN" : "CARRY"} style={S("display:grid;grid-template-columns:repeat(8,1fr);gap:3px")} />
                    </div>
                    <div style={S("font-size:14px;color:#cfc6b6;text-align:center")}>{A ? t.brDesc : t.caDesc}</div>
                  </div>
                  <div style={{ ...S("width:112%;max-width:calc(100vw - 24px);border-radius:10px 10px 4px 4px;padding:16px 18px;box-sizing:border-box;display:flex;flex-direction:column;gap:12px;box-shadow:0 20px 40px rgba(0,0,0,.5)"), background: c.deck }}>
                    {(() => {
                      const practiceLink = <a href={href("cabinet", A ? "bit-rain" : "carry")} style={{ ...S("height:48px;border-radius:12px;display:flex;align-items:center;justify-content:center;font-weight:600;cursor:pointer"), ...(A ? S("background:#ffb547;color:#1d1408;box-shadow:inset 0 -3px 0 #b97a1c") : S("border:1.5px solid #73d7f0;color:#73d7f0")) }}>{t.practice}</a>;
                      const fallback = (
                        <>
                        <div style={S("display:flex;justify-content:space-between;align-items:center;font:600 11px 'IBM Plex Mono',monospace")}>
                          <span style={S("color:#a89f8f")}>○ {t.soonTag}</span>
                        </div>
                        <div style={S("display:grid;grid-template-columns:repeat(3,1fr);gap:8px;font:500 10px 'IBM Plex Mono',monospace;color:#a89f8f")}>
                          {stat(t.pool)}{stat(t.ends)}{stat(t.played)}
                        </div>
                          {practiceLink}
                        </>
                      );
                      if (!live) return fallback;
                      const enterStyle = { ...S("height:48px;border-radius:12px;display:flex;align-items:center;justify-content:center;font-weight:600;cursor:pointer"), ...S(A ? "background:#ffb547;color:#1d1408;box-shadow:inset 0 -3px 0 #b97a1c" : "background:#73d7f0;color:#062027;box-shadow:inset 0 -3px 0 #2f8aa0") };
                      const quiet = <a href={href("cabinet", A ? "bit-rain" : "carry")} style={S("text-align:center;font-size:14px;color:#cfc6b6;min-height:32px;display:flex;align-items:center;justify-content:center")}>{t.practice} ›</a>;
                      return <Suspense fallback={fallback}><LandingDeck cabinet={A ? "bit-rain" : "carry"} fallback={fallback} enterStyle={enterStyle} enterLabel={t.enterBtn} practice={quiet} /></Suspense>;
                    })()}
                  </div>
                  <div style={{ ...S("width:96%;height:26px"), background: c.foot }} />
                </div>
              );
            })}
          </div>
        </div>
      </section>

      <section id="ld-sponsor" style={sect("border-top:1px solid #1f1b15")}>
        <div style={S("max-width:1240px;margin:0 auto;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,380px),1fr));gap:clamp(32px,5vw,72px);align-items:center")}>
          <div style={S("display:flex;flex-direction:column;gap:16px")}>
            <div style={kick}>{t.spK}</div>
            <h2 style={{ ...h2, textWrap: "balance" } as CSSProperties}>{t.spT}</h2>
            <p style={S("margin:0;font-size:16px;line-height:1.6;color:#cfc6b6;max-width:500px;text-wrap:pretty")}>{t.spB}</p>
            {deployment() ? (
              <a href={href("sponsor")} style={S("align-self:flex-start;height:52px;padding:0 22px;border-radius:14px;background:#ffb547;color:#1d1408;display:flex;align-items:center;font-weight:600;text-decoration:none")}>{t.spCta} ›</a>
            ) : (
              <span aria-disabled="true" style={S("align-self:flex-start;height:52px;padding:0 22px;border-radius:14px;background:#2a2419;color:#938a7a;display:flex;align-items:center;font-weight:600")}>{t.spCta} · {t.soon}</span>
            )}
          </div>
          <div style={S("background:#f3ecdf;color:#1d1408;border-radius:4px;padding:28px;display:flex;flex-direction:column;gap:18px;transform:rotate(1.2deg);box-shadow:0 30px 60px rgba(0,0,0,.5)")}>
            <div style={S("display:flex;justify-content:space-between;font:600 10px 'IBM Plex Mono',monospace;color:#5c5446")}><span>{t.repT} · BIT RAIN</span><span style={S("border:1px solid #c9a46b;color:#8a4b00;border-radius:3px;padding:1px 5px")}>{t.sample}</span></div>
            <div style={S("display:grid;grid-template-columns:1fr 1fr;gap:12px;border-bottom:1px dashed #b6ab98;padding-bottom:16px")}>
              <div style={S("display:flex;flex-direction:column;gap:4px")}><span style={S("font:500 11px 'IBM Plex Mono',monospace;color:#5c5446")}>{t.uw}</span><span style={S("font:400 34px 'Silkscreen',monospace")}>—</span></div>
              <div style={S("display:flex;flex-direction:column;gap:4px")}><span style={S("font:500 11px 'IBM Plex Mono',monospace;color:#5c5446")}>{t.vr}</span><span style={S("font:400 34px 'Silkscreen',monospace")}>—</span></div>
            </div>
            <div style={S("display:flex;flex-direction:column;gap:10px")}>
              <span style={S("font:500 11px 'IBM Plex Mono',monospace;color:#5c5446")}>{t.pd}</span>
              <div style={S("display:flex;align-items:flex-end;gap:6px;height:90px")} aria-hidden="true">
                {[100, 72, 56, 40, 30, 22, 16, 12].map((h) => <div key={h} style={{ ...S("flex:1;border:1.5px dashed #b6ab98"), height: `${h}%` }} />)}
              </div>
              <span style={S("font:500 10px 'IBM Plex Mono',monospace;color:#5c5446")}>{t.repNote}</span>
            </div>
          </div>
        </div>
      </section>

      <section id="ld-create" style={sect("background:#0b0a08;border-top:1px solid #1f1b15")}>
        <div style={S("max-width:1240px;margin:0 auto;display:flex;flex-direction:column;gap:40px")}>
          <div style={S("display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-end;gap:20px")}>
            <div style={S("display:flex;flex-direction:column;gap:12px;max-width:640px")}>
              <div style={kick}>{t.crK}</div>
              <h2 style={h2}>{t.crT}</h2>
              <p style={S("margin:0;font-size:16px;line-height:1.6;color:#cfc6b6;text-wrap:pretty")}>{t.crB}</p>
            </div>
            <a href={href("about")} style={S("font-weight:600;border-bottom:1.5px solid #5a4520;padding-bottom:4px")}>{t.crCta} ›</a>
          </div>
          <div style={S("display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr));gap:2px;background:#2a2419;border:2px solid #2a2419;border-radius:14px;overflow:hidden")}>
            {t.steps.map(([n, h, b], i) => (
              <div key={n} style={S("background:#100e0b;padding:24px;display:flex;flex-direction:column;gap:12px;min-height:180px")}>
                <div style={S("font:500 11px 'IBM Plex Mono',monospace;color:#938a7a")}>{n}</div>
                <div style={S("display:grid;grid-template-columns:repeat(6,8px);gap:3px")} aria-hidden="true">
                  {pix[i]!.map((v, j) => <span key={j} style={{ ...S("height:8px;background:#ffb547"), opacity: v ? 1 : 0.15 }} />)}
                </div>
                <div style={S("font-weight:600;font-size:19px;margin-top:auto")}>{h}</div>
                <div style={S("font-size:14px;line-height:1.5;color:#a89f8f")}>{b}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section style={S("padding:clamp(72px,10vw,140px) clamp(16px,5vw,72px)")}>
        <div style={S("max-width:760px;margin:0 auto;background:#f3ecdf;color:#1d1408;padding:clamp(28px,4vw,48px);transform:rotate(-0.8deg);box-shadow:0 30px 70px rgba(0,0,0,.55);display:flex;flex-direction:column;gap:22px;-webkit-mask:radial-gradient(circle 7px at 50% 100%,transparent 98%,#000) 0 0/18px 100%;mask:radial-gradient(circle 7px at 50% 100%,transparent 98%,#000) 0 0/18px 100%")}>
          <div style={S("display:flex;justify-content:space-between;align-items:baseline;border-bottom:2px solid #1d1408;padding-bottom:12px;gap:12px;flex-wrap:wrap")}>
            <span style={S("font:400 24px 'Silkscreen',monospace")}>{t.limK}</span>
            <span style={S("font:500 11px 'IBM Plex Mono',monospace;color:#5c5446")}>{t.limSub}</span>
          </div>
          {t.limits.map(([n, h, b]) => (
            <div key={n} style={S("display:grid;grid-template-columns:36px 1fr;gap:12px")}>
              <span style={S("font:600 14px 'IBM Plex Mono',monospace;color:#8a4b00")}>{n}</span>
              <div style={S("display:flex;flex-direction:column;gap:4px")}><span style={S("font-weight:600;font-size:17px")}>{h}</span><span style={S("font-size:15px;line-height:1.6;color:#3d3528")}>{b}</span></div>
            </div>
          ))}
        </div>
      </section>

      <section style={S("padding:0 clamp(16px,5vw,72px) clamp(72px,10vw,140px)")}>
        <div style={S("max-width:880px;margin:0 auto;display:flex;flex-direction:column;gap:20px")}>
          <h2 style={S("margin:0 0 8px;font:600 clamp(28px,3.6vw,44px)/1.1 'IBM Plex Sans','Noto Sans SC',sans-serif;letter-spacing:-.02em")}>{t.faqT}</h2>
          <div style={S("display:flex;flex-direction:column;border-top:1px solid #2e2921")}>
            {t.faq.map(([q, a], i) => (
              <div key={q} style={S("border-bottom:1px solid #2e2921")}>
                <button type="button" aria-expanded={open === i} onClick={() => setOpen(open === i ? -1 : i)} className="ld-q" style={S("cursor:pointer;display:flex;width:100%;text-align:left;background:none;border:0;color:inherit;justify-content:space-between;align-items:center;gap:16px;padding:20px 0;min-height:44px;font-weight:600;font-size:17px")}>
                  {q}<span style={S("font:400 16px 'Silkscreen',monospace;color:#ffb547;flex:none")}>{open === i ? "−" : "+"}</span>
                </button>
                {open === i && <div style={S("padding:0 0 22px;font-size:15px;line-height:1.65;color:#cfc6b6;max-width:720px")}>{a}</div>}
              </div>
            ))}
          </div>
        </div>
      </section>

      <footer style={S("border-top:1px solid #2e2921;padding:48px clamp(16px,5vw,72px) 40px;background:#0b0a08")}>
        <div style={S("max-width:1240px;margin:0 auto;display:flex;flex-wrap:wrap;justify-content:space-between;gap:40px")}>
          <div style={S("display:flex;flex-direction:column;gap:12px;max-width:360px")}>
            <div style={S("font:400 24px 'Silkscreen',monospace;color:#ffb547;text-shadow:0 0 10px rgba(255,181,71,.4)")}>COIN-OP</div>
            <div style={S("font-size:14px;color:#a89f8f;line-height:1.6")}>{t.foot}</div>
          </div>
          <div style={S("display:flex;flex-direction:column;gap:10px;font:500 12px 'IBM Plex Mono',monospace;color:#a89f8f;min-width:min(260px,100%)")}>
            <div style={S("display:flex;justify-content:space-between;gap:16px")}><span>{t.fArcade}</span><a href={explorerAddress(PROCESSOR)} target="_blank" rel="noopener noreferrer" style={S("color:#f3ecdf")}>{shortAddr(PROCESSOR)} ↗</a></div>
            <div style={S("display:flex;justify-content:space-between;gap:16px")}><span>{t.fBox}</span><a href={explorerAddress(COIN_BOXES[0]!.address)} target="_blank" rel="noopener noreferrer" style={S("color:#f3ecdf")}>{shortAddr(COIN_BOXES[0]!.address)} ↗</a></div>
            <div style={S("display:flex;justify-content:space-between;gap:16px")}><span>{t.fTape}</span><a href={explorerAddress(factory)} target="_blank" rel="noopener noreferrer" style={S("color:#f3ecdf")}>{shortAddr(factory)} ↗</a></div>
            <a href={href("proof")} style={S("margin-top:6px")}>{t.allProof} ›</a>
          </div>
          <div style={S("display:flex;flex-direction:column;gap:8px;font-size:14px")}>
            <a href={href("arcade")} style={S("color:#cfc6b6")}>{t.nPlay}</a>
            <a href="#ld-tournaments" onClick={scrollTo("ld-tournaments")} style={S("color:#cfc6b6")}>{t.nTourn}</a>
            <a href={href("proof")} style={S("color:#cfc6b6")}>{t.nProof}</a>
            <a href="#ld-sponsor" onClick={scrollTo("ld-sponsor")} style={S("color:#cfc6b6")}>{t.nSponsor}</a>
            <a href="#ld-create" onClick={scrollTo("ld-create")} style={S("color:#cfc6b6")}>{t.nCreate}</a>
          </div>
        </div>
        <div style={S("max-width:1240px;margin:36px auto 0;font:500 11px 'IBM Plex Mono',monospace;color:#938a7a")}>{t.footSmall}</div>
      </footer>
    </div>
  );
}
