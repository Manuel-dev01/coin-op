import { cabinetById } from "../cabinets";
import { useI18n } from "../lib/i18n";
import { href, useRoute } from "../lib/router";
import { WalletButton } from "./components/Bits";
import { About } from "./pages/About";
import { CabinetPage } from "./pages/Cabinet";
import { Lobby } from "./pages/Lobby";
import { Proof } from "./pages/Proof";
import { ReplayPage } from "./pages/ReplayView";

export function App() {
  const { t, lang, setLang } = useI18n();
  const route = useRoute();
  const [page = "", a, b] = route.parts;

  let body;
  if (page === "cabinet" && a) {
    const def = cabinetById(a);
    body = def ? <CabinetPage key={def.id} def={def} seedParam={route.query.get("seed")} /> : <p className="error">{t("cab.notFound", { id: a })}</p>;
  } else if (page === "replay") body = <ReplayPage key={`${a}/${b}`} def={a ? cabinetById(a) : undefined} fragment={b} />;
  else if (page === "proof") body = <Proof />;
  else if (page === "about") body = <About />;
  else body = <Lobby />;

  const nav: Array<[string, string, string]> = [
    ["", href(), t("nav.lobby")],
    ["replay", href("replay"), t("nav.replay")],
    ["proof", href("proof"), t("nav.proof")],
    ["about", href("about"), t("nav.about")],
  ];
  return (
    <>
      <header className="shell-header">
        <a className="brand" href={href()}>{t("app.name")}</a>
        <WalletButton />
        <button className="btn btn-small" type="button" onClick={() => setLang(lang === "en" ? "zh" : "en")}>{t("lang.toggle")}</button>
        <nav className="nav">
          {nav.map(([key, to, label]) => (
            <a key={key} href={to} className={(page === key || (key === "" && page === "cabinet")) ? "active" : ""}>{label}</a>
          ))}
        </nav>
      </header>
      <main className="main">{body}</main>
      <footer className="footer">X Layer · chain 196 · TapeOut</footer>
    </>
  );
}
