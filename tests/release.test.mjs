import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

test("both ZIPs ship a standalone shim, complete runtime and licenses", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "tokenpilot-pack-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  for (const file of ["build.mjs", "pack.mjs", "runtime.mjs", "README.md", "orca-plugin.json", "src", "shims"]) {
    cpSync(file, join(cwd, file), { recursive: true });
  }
  symlinkSync(resolve("node_modules"), join(cwd, "node_modules"), "dir");
  for (const script of ["build.mjs", "pack.mjs"]) execFileSync(process.execPath, [script], { cwd });
  const manager = "shims/opencode-v2/ecotokens-shim.mjs";
  const plugin = "shims/opencode-v2/ecotokens-plugin.ts";
  const files = ["README.md", "orca-plugin.json", "worker.mjs", "panel.tsx", "protocol.ts",
    "JSONC-LICENSE.md", "TOML-LICENSE.md", manager, plugin];
  for (const name of ["TokenPilot", "RTK-Manager"]) {
    const zip = join(cwd, "release", name + ".zip");
    const entries = execFileSync("unzip", ["-Z1", zip], { encoding: "utf8" }).trim().split("\n");
    assert.deepEqual(entries.filter(x => !x.endsWith("/")).sort(), files.map(x => name + "/" + x).sort());
    const home = mkdtempSync(join(tmpdir(), "tokenpilot-install-"));
    t.after(() => rmSync(home, { recursive: true, force: true }));
    execFileSync("unzip", ["-q", zip, "-d", home]);
    const root = join(home, name);
    for (const file of files) {
      const data = readFileSync(join(root, file));
      assert.ok(data.length, file);
      assert.deepEqual(data, readFileSync(join(cwd, "dist", file)));
    }
    const config = join(home, ".config/opencode");
    const legacy = join(config, "plugins/ecotokens.ts");
    mkdirSync(join(config, "plugins"), { recursive: true });
    cpSync("tests/fixtures/ecotokens-v1.ts", legacy);
    const run = (script, op) => JSON.parse(execFileSync(process.execPath, [script, op, "--json"],
      { cwd: root, env: { HOME: home }, encoding: "utf8" }));
    assert.equal(run(manager, "install").mode, "shim");
    assert.deepEqual(readFileSync(join(config, "plugins/ecotokens-plugin.ts")), readFileSync(plugin));
    const installed = join(config, "bin/ecotokens-shim.mjs");
    assert.equal(run(installed, "sync").mode, "shim");
    assert.equal(run(installed, "restore").mode, "legacy");
    assert.deepEqual(readFileSync(legacy), readFileSync("tests/fixtures/ecotokens-v1.ts"));
  }
});
