import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";

const { outputFiles } = await build({
  entryPoints: ["src/stats.ts"],
  platform: "node",
  format: "esm",
  mainFields: ["module", "main"],
  bundle: true,
  write: false,
});
const { resetStats } = await import("data:text/javascript;base64," + Buffer.from(outputFiles[0].contents).toString("base64"));

function isolatedEnv(t, tools) {
  const dir = mkdtempSync(join(tmpdir(), "tokenpilot-reset-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [name, code] of Object.entries(tools)) {
    const args = name === "rtk" ? "gain --reset --yes" : "clear --all --yes";
    writeFileSync(join(dir, name), `#!/bin/sh
[ "$#" = 3 ] && [ "$*" = "${args}" ] || exit 2
echo "mock ${name} error" >&2
exit ${code}
`, { mode: 0o755 });
  }
  return { pathDirs: [dir] };
}

test("RTK reset succeeds with the exact CLI arguments", async (t) => {
  const result = await resetStats(isolatedEnv(t, { rtk: 0 }), "rtk");
  assert.equal(result.ok, true);
});

test("RTK exit 1 exposes stderr in both languages", async (t) => {
  const result = await resetStats(isolatedEnv(t, { rtk: 1 }), "rtk");
  assert.equal(result.ok, false);
  assert.match(result.message.zh, /mock rtk error/);
  assert.match(result.message.en, /mock rtk error/);
});

test("missing executable returns a failure without falling back to PATH", async (t) => {
  const result = await resetStats(isolatedEnv(t, {}), "ecotokens");
  assert.equal(result.ok, false);
  assert.match(result.message.en, /ecotokens executable not found/);
});

test("reset all reports partial failure and ecotokens success", async (t) => {
  const result = await resetStats(isolatedEnv(t, { rtk: 1, ecotokens: 0 }), "all");
  assert.equal(result.ok, false);
  assert.match(result.message.en, /mock rtk error/);
  assert.match(result.message.en, /Cleared ecotokens stats/);
});
