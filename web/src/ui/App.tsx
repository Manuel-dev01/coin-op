import { Component, lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from "react";
import { cabinetById } from "../cabinets";
import { deployment } from "../lib/app";
import { useI18n } from "../lib/i18n";
import { href, useRoute } from "../lib/router";
import { useWalletLifecycle } from "../lib/wallet";
import { Dots, WalletButton } from "./components/Bits";
import { WalletSheet } from "./components/WalletSheet";
import { Landing } from "./pages/Landing";

// The landing is the first screen and stays in the main chunk; every other page loads when it is opened.
const About = lazy(() => import("./pages/About").then((m) => ({ default: m.About })));
const CabinetPage = lazy(() => import("./pages/Cabinet").then((m) => ({ default: m.CabinetPage })));
const Lobby = lazy(() => import("./pages/Lobby").then((m) => ({ default: m.Lobby })));
const Proof = lazy(() => import("./pages/Proof").then((m) => ({ default: m.Proof })));
const ReplayPage = lazy(() => import("./pages/ReplayView").then((m) => ({ default: m.ReplayPage })));

// The tournament code pulls in viem; it loads only when one of its screens is opened.
const load = () => import("./pages/Tournaments");
const TournamentsPage = lazy(() => load().then((m) => ({ default: m.TournamentsPage })));
const TournamentPage = lazy(() => load().then((m) => ({ default: m.TournamentPage })));
const TournamentPlayPage = lazy(() => load().then((m) => ({ default: m.TournamentPlayPage })));
const MePage = lazy(() => load().then((m) => ({ default: m.MePage })));

/** A screen that fails (for example a chunk that did not load) says so, and the rest of the app stays usable. */
class Boundary extends Component<{ children: ReactNode; text: string; retry: string }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="card">
        <p className="error">✗ {this.props.text}</p>
        <button className="btn" type="button" onClick={() => window.location.reload()}>{this.props.retry}</button>
      </div>
    );
  }
}

function useOffline() {
  const [off, set] = useState(false);
  useEffect(() => {
    const on = () => set(navigator.onLine === false);
    on();
    window.addEventListener("online", on);
    window.addEventListener("offline", on);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", on);
    };
  }, []);
  return off;
}

export function App() {
  const { t, lang, setLang } = useI18n();
  const route = useRoute();
  useWalletLifecycle();
  const [sheet, setSheet] = useState(false);
  const openSheet = useCallback(() => setSheet(true), []);
  const closeSheet = useCallback(() => setSheet(false), []);
  const offline = useOffline();
  const [page = "", a, b] = route.parts;

  let body;
  if (page === "cabinet" && a) {
    const def = cabinetById(a);
    body = def ? <CabinetPage key={def.id} def={def} seedParam={route.query.get("seed")} /> : <p className="error">{t("cab.notFound", { id: a })}</p>;
  } else if (page === "replay") body = <ReplayPage key={`${a}/${b}`} def={a ? cabinetById(a) : undefined} fragment={b} />;
  else if (page === "proof") body = <Proof />;
  else if (page === "about") body = <About />;
  else if (page === "tournaments") body = <TournamentsPage />;
  else if (page === "tournament") body = b === "play" ? <TournamentPlayPage key={a} id={a} onConnect={openSheet} /> : <TournamentPage key={a} id={a} onConnect={openSheet} />;
  else if (page === "me") body = <MePage onConnect={openSheet} />;
  else if (page === "arcade") body = <Lobby />;
  else body = <Landing />;

  // the landing is full-bleed with its own navigation (designs/COIN-OP Landing v2)
  if (page === "" || page.startsWith("ld-")) return <Landing />;

  const on = (k: string) => (k === "arcade" ? page === "arcade" || page === "cabinet" : k === "tournaments" ? page.startsWith("tournament") : page === k);
  // the controls need the bottom of a phone screen while playing
  const immersive = page === "cabinet" || (page === "tournament" && b === "play");
  const tabs = [
    ["arcade", "▦", t("nav.play")],
    ["tournaments", "◎", t("nav.tournaments")],
    ["proof", "✓", t("nav.proof")],
    ["me", "◐", t("nav.me")],
  ] as const;
  return (
    <>
      <a className="skip" href="#main" onClick={(e) => (e.preventDefault(), document.getElementById("main")?.focus())}>{t("nav.skip")}</a>
      <header className="shell-header">
        <a className="brand" href={href()}>COIN-OP</a>
        <nav className="topnav" aria-label="COIN-OP">
          {tabs.map(([k, , l]) => <a key={k} href={href(k)} className={on(k) ? "active" : ""} aria-current={on(k) ? "page" : undefined}>{l}</a>)}
          <a href={href("replay")} className={on("replay") ? "active" : ""}>{t("nav.replay")}</a>
          <a href={href("about")} className={on("about") ? "active" : ""}>{t("nav.about")}</a>
        </nav>
        <button className="lang" type="button" aria-label={t("me.language")} onClick={() => setLang(lang === "en" ? "zh" : "en")}>
          <span className={lang === "en" ? "on" : ""} lang="en">EN</span><span className={lang === "zh" ? "on" : ""} lang="zh-CN">中文</span>
        </button>
        {deployment() && <WalletButton onOpen={openSheet} />}
      </header>
      {deployment()?.local && <div className="banner warn" role="status">! {t("common.localFork")}</div>}
      {offline && <div className="banner" role="status">! {t("common.offline")}</div>}
      <main className="main" id="main" tabIndex={-1}>
        <Boundary key={page} text={t("common.rpcNone")} retry={t("common.refresh")}>
          <Suspense fallback={<p className="dim row"><Dots />{t("common.loading")}</p>}>{body}</Suspense>
        </Boundary>
      </main>
      <footer className="footer row">
        <span>X Layer · chain 196 · TapeOut</span>
        <a href={href("replay")}>{t("nav.replay")}</a>
        <a href={href("about")}>{t("nav.about")}</a>
      </footer>
      {!immersive && <nav className="tabs-bottom" aria-label="COIN-OP">
        {tabs.map(([k, g, l]) => (
          <a key={k} href={href(k)} className={on(k) ? "active" : ""} aria-current={on(k) ? "page" : undefined}><b aria-hidden="true">{g}</b>{l}</a>
        ))}
      </nav>}
      {sheet && <WalletSheet onClose={closeSheet} />}
    </>
  );
}
