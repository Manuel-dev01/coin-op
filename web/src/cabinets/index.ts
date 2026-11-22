/**
 * Cabinet registry: every web/src/cabinets/*.json is bundled and validated at load time.
 * Drop a CAB-1 v0 JSON here (CabinetDef shape, or a compiler fixture with `netlist` + metadata) and it appears
 * in the lobby. A file that fails validation is reported in `cabinetErrors` instead of breaking the app.
 */
import { normalizeCabinet, type CabinetDef } from "../engine/cabinet";

const files = import.meta.glob("./*.json", { eager: true, import: "default" }) as Record<string, unknown>;

export const cabinets: CabinetDef[] = [];
export const cabinetErrors: string[] = [];

for (const [path, raw] of Object.entries(files).sort(([a], [b]) => a.localeCompare(b))) {
  const fallback = path.replace(/^\.\//, "").replace(/\.json$/, "");
  try {
    cabinets.push(normalizeCabinet(raw, fallback));
  } catch (e) {
    cabinetErrors.push(`${path}: ${(e as Error).message}`);
  }
}
// Real cabinets first, DEMO last.
cabinets.sort((a, b) => Number(!!a.demo) - Number(!!b.demo) || a.id.localeCompare(b.id));

export const cabinetById = (id: string) => cabinets.find((c) => c.id === id);
