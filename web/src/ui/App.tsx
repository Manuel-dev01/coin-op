import { Component, lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from "react";
import { cabinetById } from "../cabinets";
import { deployment } from "../lib/deployment";
import { useI18n } from "../lib/i18n";
import { href, useRoute } from "../lib/router";
import { BottomTabs, ComingSoon, Header, useDesk, type Tab } from "./app/Shell";
import { Landing } from "./pages/Landing";

// The landing is the first screen and stays in the main chunk; every other page loads when it is opened.
const About = lazy(() => import("./pages/About").then((m) => ({ default: m.About })));
const CabinetPage = lazy(() => import("./pages/Cabinet").then((m) => ({ default: m.CabinetPage })));
const CabinetInfo = lazy(() => import("./pages/Cabinet").then((m) => ({ default: m.CabinetInfo })));
const Lobby = lazy(() => import("./pages/Lobby").then((m) => ({ default: m.Lobby })));
const Proof = lazy(() => import("./pages/Proof").then((m) => ({ default: m.Proof })));
const ReplayPage = lazy(() => import("./pages/ReplayView").then((m) => ({ default: m.ReplayPage })));

// Wallet UI only exists while tournament contracts are deployed; it loads with them.
const WalletButton = lazy(() => import("./components/Bits").then((m) => ({ default: m.WalletButton })));
const WalletSheet = lazy(() => import("./components/WalletSheet").then((m) => ({ default: m.WalletSheet })));
const WalletLifecycle = lazy(() => import("../lib/wallet").then((m) => ({ default: () => (m.useWalletLifecycle(), null) })));
const Dots = () => <span className="dots" aria-hidden="true"><i /><i /><i /></span>;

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
  const { t } = useI18n();
  const route = useRoute();
  const [sheet, setSheet] = useState(false);
  const openSheet = useCallback(() => setSheet(true), []);
  const closeSheet = useCallback(() => setSheet(false), []);
  const offline = useOffline();
  const desk = useDesk();
  const [page = "", a, b] = route.parts;

  // the landing is full-bleed with its own navigation (designs/COIN-OP Landing v2)
  if (page === "" || page.startsWith("ld-")) return <Landing />;

  let body;
  let legacy = false; // pages still on the older layout classes
  let tab: Tab = null;
  if (page === "cabinet" && a) {
    const def = cabinetById(a);
    tab = "arcade";
    body = !def ? <p className="error" style={{ padding: 16 }}>{t("cab.notFound", { id: a })}</p>
      : b === "info" ? <CabinetInfo key={def.id} def={def} />
      : <CabinetPage key={def.id} def={def} seedParam={route.query.get("seed")} />;
  } else if (page === "replay") body = <ReplayPage key={`${a}/${b}`} def={a ? cabinetById(a) : undefined} fragment={b} />;
  else if (page === "proof") (tab = "proof"), (body = <Proof />);
  else if (page === "about") (legacy = true), (body = <About />);
  else if (page === "tournaments") (legacy = true), (tab = "tournaments"), (body = <TournamentsPage />);
  else if (page === "tournament") (legacy = true), (tab = "tournaments"), (body = b === "play" ? <TournamentPlayPage key={a} id={a} onConnect={openSheet} /> : <TournamentPage key={a} id={a} onConnect={openSheet} />);
  else if (page === "me") (legacy = true), (tab = "me"), (body = <MePage onConnect={openSheet} />);
  else if (page === "sponsor" || page === "create") {
    tab = page;
    body = (
      <div style={{ padding: 16, maxWidth: 720, margin: "0 auto", width: "100%", boxSizing: "border-box" }}>
        <ComingSoon title={t(page === "sponsor" ? "soon.sponsorT" : "soon.createT")} body={t(page === "sponsor" ? "soon.sponsorB" : "soon.createB")} cta={<a href={href("arcade")} style={{ color: "#ffb547", fontWeight: 600, fontSize: 14, textDecoration: "none" }}>{t("soon.practice")} ›</a>} />
      </div>
    );
  } else (tab = "arcade"), (body = <Lobby />);

  // the controls need the bottom of a phone screen while playing (App 1 · 03 has no header or tabs)
  const immersive = page === "cabinet" || page === "replay" || (page === "tournament" && b === "play");
  const wallet = deployment() ? <Suspense fallback={null}><WalletButton onOpen={openSheet} /></Suspense> : null;
  return (
    <>
      <a className="skip" href="#main" onClick={(e) => (e.preventDefault(), document.getElementById("main")?.focus())}>{t("nav.skip")}</a>
      {!(immersive && !desk) && <Header desk={desk} tab={tab} wallet={wallet} />}
      {deployment()?.local && <div className="banner warn" role="status">! {t("common.localFork")}</div>}
      {offline && <div className="banner" role="status">! {t("common.offline")}</div>}
      <main className={legacy ? "main" : undefined} id="main" tabIndex={-1} style={legacy ? undefined : { paddingBottom: !desk && !immersive ? 84 : 0, minHeight: "60vh" }}>
        <Boundary key={page} text={t("common.rpcNone")} retry={t("common.refresh")}>
          <Suspense fallback={<p className="dim row" style={{ padding: 16 }}><Dots />{t("common.loading")}</p>}>{body}</Suspense>
        </Boundary>
      </main>
      {!desk && !immersive && <BottomTabs tab={tab} />}
      {deployment() && <Suspense fallback={null}><WalletLifecycle /></Suspense>}
      {sheet && <Suspense fallback={null}><WalletSheet onClose={closeSheet} /></Suspense>}
    </>
  );
}
