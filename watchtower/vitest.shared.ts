import { fileURLToPath } from "node:url";

const path = (rel: string) => fileURLToPath(new URL(rel, import.meta.url)).replaceAll("\\", "/");

/** The simulator and the web engine are imported from source, so the watchtower runs the code players run. */
export const alias = [
  { find: "@coin-op/sim", replacement: path("../sim/src/index.ts") },
  { find: /^@coin-op\/engine\/(.*)$/, replacement: `${path("../web/src/engine/")}$1` },
];
