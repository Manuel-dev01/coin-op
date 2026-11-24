import { useI18n } from "../../lib/i18n";
import { deployment } from "../../lib/app";
import { href } from "../../lib/router";

export function About() {
  const { t } = useI18n();
  return (
    <>
      <h1>{t("about.title")}</h1>
      <p>{t("about.p1")}</p>
      <p>{t("about.p2")}</p>
      <p>{t("about.p3")}</p>
      {!deployment() && <div className="notice">{t("about.status")}</div>}
      <p className="small dim">{t("about.p4")}</p>
      <p><a href={href("proof")}>{t("nav.proof")} →</a></p>
    </>
  );
}
