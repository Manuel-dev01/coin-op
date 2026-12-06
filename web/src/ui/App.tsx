import { Component, lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from "react";
import { cabinetById } from "../cabinets";
import { deployment } from "../lib/deployment";
import { useI18n } from "../lib/i18n";
import { href, useRoute } from "../lib/router";
import { BottomTabs, ComingSoon, Header, useDesk, type Tab } from "./app/Shell";
import { useSettings } from "../lib/settings";
import { Landing } from "./pages/Landing";

// The landing is the first screen and stays in the main chunk; every other page loads when it is opened.
const About = lazy(() => import("./pages/About").then((m) => ({ default: m.About })));
const CabinetPage = lazy(() => import("./pages/Cabinet").then((m) => ({ default: m.CabinetPage })));
const CabinetInfo = lazy(() => import("./pages/Cabinet").then((m) => ({ default: m.CabinetInfo })));
const Lobby = lazy(() => import("./pages/Lobby").then((m) => ({ default: m.Lobby })));
const Proof = lazy(() => import("./pages/Proof").then((m) => ({ default: m.Proof })));
const ReplayPage = lazy(() => import("./pages/ReplayView").then((m) => ({ default: m.ReplayPage })));
const GhostPage = lazy(() => import("./pages/Ghost").then((m) => ({ default: m.GhostPage })));

// Wallet UI only exists while tournament contracts are deployed; it loads with them.
const WalletButton = lazy(() => import("./components/Bits").then((m) => ({ default: m.WalletButton })));
const WalletSheet = lazy(() => import("./components/WalletSheet").then((m) => ({ default: m.WalletSheet })));
const WalletLifecycle = lazy(() => import("../lib/wallet").then((m) => ({ default: () => (m.useWalletLifecycle(), null) })));
const Dots = () => <span className="dots" aria-hidden="true"><i /><i /><i /></span>;

const SponsorPage = lazy(() => import("./pages/Sponsor").then((m) => ({ default: m.SponsorPage })));
const CreatePage = lazy(() => import("./pages/Create").then((m) => ({ default: m.CreatePage })));
/** Plays an uploaded cabinet in memory (Create page); labelled as a local preview. */
const CreatePreview = lazy(async () => {
  const [{ previewCabinet }, { PlayScreen }] = await Promise.all([import("./pages/Create"), import("./pages/Cabinet")]);
  return {
    default: function Preview() {
      const { t } = useI18n();
      const def = previewCabinet();
      if (!def) return <div style={{ padding: 16 }}><a href={href("create")} style={{ color: "#ffb547" }}>‹ {t("nav.create")}</a></div>;
      return <PlayScreen def={{ ...def, demo: true }} seed={1} tag={t("cr.previewTag")} banner={t("cr.previewBanner")} quit={href("create")} over={(session) => <div style={{ position: "fixed", left: 0, right: 0, bottom: 24, display: "flex", justifyContent: "center", zIndex: 20 }}><button type="button" onClick={() => session.start()} style={{ height: 48, padding: "0 24px", borderRadius: 12, border: 0, background: "#ffb547", color: "#1d1408", fontWeight: 600 }}>{t("cab.restart")}</button></div>} />;
    },
  };
});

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
    // App 3 · 21: say what broke, what still works, and the one action to take.
    return (
      <div style={{ padding: 16, maxWidth: 520, margin: "0 auto" }}>
        <div role="alert" style={{ background: "#1a1712", border: "1px solid #5a2a1f", borderRadius: 16, padding: 14, display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ display: "flex", gap: 10, alignItems: "center" }}><span style={{ width: 22, height: 22, borderRadius: 6, background: "#ff8a6b", color: "#100e0b", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700 }}>✗</span><span style={{ fontWeight: 600, fontSize: 15 }}>{this.props.text}</span></div>
          <span style={{ font: "500 10.5px var(--mono)", color: "#938a7a" }}>code: SCREEN_LOAD</span>
          <button type="button" onClick={() => window.location.reload()} style={{ height: 44, borderRadius: 12, border: "1.5px solid #3a3328", background: "none", color: "#f3ecdf", fontWeight: 600, fontSize: 14, cursor: "pointer" }}>↻ {this.props.retry}</button>
        </div>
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
  const settings = useSettings();
  useEffect(() => void document.documentElement.classList.toggle("rm", settings.motion === "reduce"), [settings.motion]);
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
  } else if (page === "ghost") body = <GhostPage key={`${a}/${b}`} cabinetId={a} fragment={b} mode={route.parts[3]} rawName={route.query.get("n")} />;
  else if (page === "replay") body = <ReplayPage key={`${a}/${b}`} def={a ? cabinetById(a) : undefined} fragment={b} />;
  else if (page === "proof") (tab = "proof"), (body = <Proof />);
  else if (page === "about") (legacy = true), (body = <About />);
  else if (page === "tournaments") (tab = "tournaments"), (body = <TournamentsPage />);
  else if (page === "tournament") (tab = "tournaments"), (body = b === "play" ? <TournamentPlayPage key={a} id={a} onConnect={openSheet} /> : <TournamentPage key={a} id={a} onConnect={openSheet} />);
  else if (page === "me") (tab = "me"), (body = <MePage onConnect={openSheet} tab={a} />);
  else if (page === "sponsor") (tab = "sponsor"), (body = <SponsorPage onConnect={openSheet} />);
  else if (page === "create" && a === "preview") {
    tab = "create";
    body = <CreatePreview />;
  } else if (page === "create") (tab = "create"), (body = <CreatePage onConnect={openSheet} />);
  else (tab = "arcade"), (body = <Lobby />);

  // the controls need the bottom of a phone screen while playing (App 1 · 03 has no header or tabs)
  const immersive = page === "cabinet" || page === "replay" || page === "ghost" || (page === "tournament" && b === "play") || (page === "create" && a === "preview");
  const wallet = deployment() ? <Suspense fallback={null}><WalletButton onOpen={openSheet} /></Suspense> : null;
  return (
    <>
      <a className="skip" href="#main" onClick={(e) => (e.preventDefault(), document.getElementById("main")?.focus())}>{t("nav.skip")}</a>
      {!(immersive && !desk) && <Header desk={desk} tab={tab} wallet={wallet} />}
      {deployment()?.local && <div className="banner warn" role="status">! {t("common.localFork")}</div>}
      {offline && (
        <div role="status" style={{ background: "#2a2410", borderBottom: "1px solid #4a3f1a", padding: "10px 16px", display: "flex", gap: 10, alignItems: "flex-start", fontSize: 13, lineHeight: 1.45 }}>
          <span style={{ width: 22, height: 22, flex: "none", borderRadius: 6, background: "#f2d15c", color: "#100e0b", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 700 }}>!</span>
          <span>{t("common.offline")}</span>
        </div>
      )}
      <main className={legacy ? "main" : !desk && !immersive ? "main-tabs" : undefined} id="main" tabIndex={-1} style={legacy ? undefined : { ...(desk || immersive ? { paddingBottom: 0 } : {}), minHeight: "60vh" }}>
        <Boundary key={page} text={t("err.screen")} retry={t("err.reload")}>
          <Suspense fallback={<p className="dim row" style={{ padding: 16 }}><Dots />{t("common.loading")}</p>}>{body}</Suspense>
        </Boundary>
      </main>
      {!desk && !immersive && <BottomTabs tab={tab} />}
      {deployment() && <Suspense fallback={null}><WalletLifecycle /></Suspense>}
      {sheet && <Suspense fallback={null}><WalletSheet onClose={closeSheet} /></Suspense>}
    </>
  );
}
