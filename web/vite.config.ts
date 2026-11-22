/// <reference types="vitest" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

// The bit-exact simulator is imported from source (sim/src) so the browser runs the very same code the
// differential tests check against on-chain step(). Relative base so the build works from any static path
// (DeWEB site, TapeKit gateway, plain mirror).
export default defineConfig({
  base: "./",
  plugins: [react()],
  resolve: {
    alias: { "@coin-op/sim": fileURLToPath(new URL("../sim/src/index.ts", import.meta.url)) },
  },
  build: {
    target: "es2020",
    sourcemap: false,
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 300,
  },
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
  },
});
