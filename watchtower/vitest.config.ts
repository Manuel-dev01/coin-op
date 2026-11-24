import { defineConfig } from "vitest/config";
import { alias } from "./vitest.shared";

export default defineConfig({
  resolve: { alias },
  test: { include: ["test/unit/**/*.test.ts"], environment: "node", testTimeout: 30_000 },
});
