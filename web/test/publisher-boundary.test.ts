import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { loadDir } from "../../scripts/publish-deweb";

it("refuses a linked directory that would publish files outside the selected build", () => {
  const base = mkdtempSync(join(tmpdir(), "coinop-publisher-test-"));
  try {
    const build = join(base, "dist");
    const outside = join(base, "private");
    mkdirSync(build);
    mkdirSync(outside);
    writeFileSync(join(build, "index.html"), "<p>MOCK test site</p>");
    writeFileSync(join(outside, "secret.json"), '{"MOCK":"must stay outside the build"}');
    symlinkSync(outside, join(build, "linked"), process.platform === "win32" ? "junction" : "dir");
    expect(() => loadDir(build)).toThrow(/link/i);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
