/**
 * Creator overview (App 3 · 24). What works today: check a CAB-1 cabinet file against the real limits (the CAB-1 pin
 * map, CabinetEngine's listing gate) and play it in this browser. Taping out and listing from this site: coming soon.
 */
import { useState } from "react";
import { OP_REF } from "@coin-op/sim";
import { CabinetError, circuitFor, normalizeCabinet, type CabinetDef } from "../../engine/cabinet";
import { pick, useI18n } from "../../lib/i18n";
import { href, navigate } from "../../lib/router";
import { S } from "../landing/css";
import { LABEL, primaryBtn, quietBtn, themeOf } from "../app/kit";

/** contracts/src/CabinetEngine.sol listing limits; gas per cell-tick measured on a fork (docs/CONTRACTS.md §6). */
export const LIMITS = { maxTicks: 3600, maxHz: 60, maxChunkGas: 100_000_000, gasPerCellTick: 2392, chunkTicks: 30 };

export type Lint = { ok: boolean; text: string };
export function lintCabinet(raw: unknown): { def: CabinetDef | null; lints: Lint[] } {
  const lints: Lint[] = [];
  let def: CabinetDef;
  try {
    def = normalizeCabinet(raw, "upload");
  } catch (e) {
    return { def: null, lints: [{ ok: false, text: e instanceof CabinetError ? e.message : `not a cabinet file: ${(e as Error).message}` }] };
  }
  lints.push({ ok: true, text: "CAB-1 v0: 21 inputs, 86 outputs" });
  let c;
  try {
    c = circuitFor(def);
  } catch (e) {
    lints.push({ ok: false, text: `netlist does not decode: ${(e as Error).message}` });
    return { def: null, lints };
  }
  const refs = c.elements.filter((e) => e.op === OP_REF).length;
  lints.push({ ok: true, text: `${c.info.gateCount - c.info.nState} NAND · ${c.info.nState} LATCH` });
  if (refs) lints.push({ ok: false, text: `${refs} REF sub-circuits: the browser simulator and the cost limits here assume a flat netlist` });
  const chunkGas = c.info.gateCount * LIMITS.gasPerCellTick * LIMITS.chunkTicks;
  lints.push({ ok: chunkGas <= LIMITS.maxChunkGas, text: `30-tick dispute chunk ≈ ${(chunkGas / 1e6).toFixed(1)}M gas (listing limit 100M)` });
  lints.push({ ok: def.maxTicks <= LIMITS.maxTicks, text: `round: ${def.maxTicks} ticks (limit ${LIMITS.maxTicks})` });
  lints.push({ ok: def.tickHz <= LIMITS.maxHz, text: `${def.tickHz} ticks/s (limit ${LIMITS.maxHz})` });
  return { def: lints.every((l) => l.ok) ? def : null, lints };
}

/** The uploaded cabinet, kept in memory only for the preview route. */
let preview: CabinetDef | null = null;
export const previewCabinet = () => preview;

export function CreatePage() {
  const { t, lang } = useI18n();
  const [res, setRes] = useState<ReturnType<typeof lintCabinet> | null>(null);
  const th = themeOf(undefined);
  const steps: [string, string, string, string, boolean][] = [
    ["01", "#7ee2a8", t("cr.s1"), t("cr.s1d"), true],
    ["02", res?.def ? "#7ee2a8" : "#ffb547", t("cr.s2"), t("cr.s2d"), true],
    ["03", res?.def ? "#ffb547" : "#938a7a", t("cr.s3"), t("cr.s3d"), true],
    ["04", "#938a7a", t("cr.s4"), t("common.soon"), false],
    ["05", "#938a7a", t("cr.s5"), t("common.soon"), false],
  ];
  const load = async (f: File) => {
    try {
      setRes(lintCabinet(JSON.parse(await f.text())));
    } catch (e) {
      setRes({ def: null, lints: [{ ok: false, text: `not JSON: ${(e as Error).message}` }] });
    }
  };
  return (
    <div style={S("padding:18px 16px;display:flex;flex-direction:column;gap:14px;max-width:560px;margin:0 auto;width:100%;box-sizing:border-box")}>
      <div style={S("font:600 11px 'IBM Plex Mono',monospace;color:#ffb547;letter-spacing:.08em")}>{t("cr.kicker")}</div>
      <h1 style={S("margin:0;font-weight:600;font-size:26px;line-height:1.15")}>{t("cr.title")}</h1>
      <div style={S("font-size:14px;line-height:1.55;color:#cfc6b6")}>{t("cr.body")}</div>
      <div style={S("display:flex;flex-direction:column;border:1px solid #2e2921;border-radius:14px;overflow:hidden")}>
        {steps.map(([g, c, title, d, live]) => (
          <div key={g} style={S("display:grid;grid-template-columns:34px 1fr auto;gap:10px;align-items:center;padding:8px 12px;border-bottom:1px solid #2e2921;min-height:44px;box-sizing:border-box")}>
            <span style={{ ...S("font:600 12px 'IBM Plex Mono',monospace"), color: c }}>{g}</span>
            <div style={S("display:flex;flex-direction:column;gap:2px")}><span style={{ fontWeight: 600, fontSize: 14, color: live ? "#f3ecdf" : "#938a7a" }}>{title}</span><span style={S("font-size:12px;color:#a89f8f;line-height:1.4")}>{d}</span></div>
            {g === "01" ? <a href={href("about")} style={S("color:#ffb547;text-decoration:none")}>›</a> : <span style={{ color: live ? "#ffb547" : "#3a3328" }}>›</span>}
          </div>
        ))}
      </div>
      <div style={S("background:#1a1712;border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:6px")}>
        <span style={S("font:600 11px 'IBM Plex Mono',monospace;color:#a89f8f")}>{t("cr.lint")}</span>
        {res ? res.lints.map((l, i) => <span key={i} style={{ ...S("font:500 12px/1.7 'IBM Plex Mono',monospace;overflow-wrap:anywhere"), color: l.ok ? "#cfc6b6" : "#ff8a6b" }}>{l.ok ? "✓" : "✗"} {l.text}</span>)
          : <span style={S("font-size:13px;color:#938a7a;line-height:1.5")}>{t("cr.lintEmpty")}</span>}
      </div>
      <label style={{ ...primaryBtn(th, 54), cursor: "pointer" }}>
        {t("cr.upload")}
        <input type="file" hidden accept=".json,application/json" onChange={(e) => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ""; if (f) void load(f); }} />
      </label>
      {res?.def && (
        <button type="button" onClick={() => ((preview = res.def), navigate(href("create", "preview")))} style={{ ...quietBtn(48), border: "1.5px solid #ffb547", color: "#ffb547", background: "transparent" }}>
          ▶ {t("cr.preview", { name: pick(lang, res.def.name) })}
        </button>
      )}
      <span style={LABEL}>{t("cr.note")}</span>
    </div>
  );
}
