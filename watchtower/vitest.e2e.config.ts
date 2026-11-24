import { defineConfig } from "vitest/config";
import { alias } from "./vitest.shared";

/** Needs network (forks X Layer mainnet) and Foundry's anvil and forge. Sends transactions to the local fork only. */
export default defineConfig({
  resolve: { alias },
  test: { include: ["test/e2e/**/*.test.ts"], environment: "node", testTimeout: 1_800_000, hookTimeout: 1_800_000, bail: 1, fileParallelism: false },
});
