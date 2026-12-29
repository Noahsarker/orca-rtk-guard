import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  copyFileSync,
  writeFileSync,
  readFileSync,
  existsSync,
  statSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { build } from "esbuild";

const rootDir = process.cwd();
const shimSource = join(rootDir, "shims/opencode-v2/ecotokens-plugin.ts");
const managerSource = join(rootDir, "shims/opencode-v2/ecotokens-shim.mjs");
const fixtureSource = join(rootDir, "tests/fixtures/ecotokens-v1.ts");
const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

async function loadShimFixture() {
  const dir = mkdtempSync(join(tmpdir(), "ecotokens-shim-hook-"));
  const v1Dir = join(dir, "ecotokens/v1");
  const activeDir = join(dir, "plugins");
  mkdirSync(v1Dir, { recursive: true });
  mkdirSync(activeDir, { recursive: true });
  copyFileSync(fixtureSource, join(v1Dir, "ecotokens.ts"));
  copyFileSync(shimSource, join(activeDir, "ecotokens-plugin.ts"));
  try {
    const bundle = await build({
      entryPoints: [join(activeDir, "ecotokens-plugin.ts")],
      bundle: true,
      platform: "node",
      format: "esm",
      write: false,
      mainFields: ["module", "main"],
      plugins: [
        {
          name: "stub-plugin-runtime",
          setup(build) {
            build.onResolve({ filter: /^@opencode\/plugin$/ }, () => ({
              path: "@opencode/plugin",
              namespace: "stub",
            }));
            build.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
              contents: "export const Plugin = { define: (value) => value }",
            }));
          },
        },
      ],
    });
    return await import(
      "data:text/javascript;base64," +
        Buffer.from(bundle.outputFiles[0].contents).toString("base64")
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("V2 shim exposes id/setup and passes directory to the V1 plugin", async () => {
  globalThis.__ecotokensFixture = { calls: [], directories: [] };
  const mod = await loadShimFixture();
  const plugin = mod.default;
  assert.equal(plugin.id, "ecotokens");
  assert.equal(typeof plugin.setup, "function");
  const hooks = {};
  await plugin.setup({
    location: { directory: "/tmp/ecotokens-project" },
    tool: { hook: async (name, fn) => (hooks[name] = fn) },
  });
  assert.deepEqual(Object.keys(hooks).sort(), ["execute.after", "execute.before"]);
  assert.deepEqual(globalThis.__ecotokensFixture.directories, ["/tmp/ecotokens-project"]);
  assert.ok(readFileSync(shimSource, "utf8").includes("ecotokens-v2-shim"));
});

test("execute.before wraps shell commands and preserves other input fields", async () => {
  globalThis.__ecotokensFixture = { calls: [], directories: [] };
  const mod = await loadShimFixture();
  const hooks = {};
  await mod.default.setup({
    location: { directory: "/tmp/project" },
    tool: { hook: async (name, fn) => (hooks[name] = fn) },
  });
  const event = {
    tool: "shell",
    sessionID: "ses_1",
    id: "call_1",
    input: { command: "git status", workdir: "/tmp/project", timeout: 30 },
  };
  await hooks["execute.before"](event);
  assert.equal(event.input.command, "ecotokens filter 'git status'");
  assert.equal(event.input.workdir, "/tmp/project");
  assert.equal(event.input.timeout, 30);
  assert.equal(Object.keys(event.input).length, 3);

  const bashEvent = { tool: "Bash", input: { command: "ls -la" } };
  await hooks["execute.before"](bashEvent);
  assert.equal(bashEvent.input.command, "ecotokens filter 'ls -la'");

  const readEvent = { tool: "read", input: { command: "not a shell" } };
  await hooks["execute.before"](readEvent);
  assert.deepEqual(readEvent.input, { command: "not a shell" });
  const calls = globalThis.__ecotokensFixture.calls;
  assert.equal(calls.filter((c) => c.phase === "before").length, 2);
  assert.equal(calls.find((c) => c.phase === "before").input.tool, "bash");
});

test("execute.after filters completed read/grep/glob content only", async () => {
  globalThis.__ecotokensFixture = { calls: [], directories: [] };
  const mod = await loadShimFixture();
  const hooks = {};
  await mod.default.setup({
    location: { directory: "/tmp/project" },
    tool: { hook: async (name, fn) => (hooks[name] = fn) },
  });
  const longText = "a".repeat(240);
  const readResult = {
    content: [{ type: "text", text: longText }],
    output: { structured: true, lines: 10 },
    metadata: { bytes: 240 },
  };
  const readEvent = {
    status: "completed",
    tool: "read",
    sessionID: "ses_1",
    id: "call_2",
    input: { filePath: "/tmp/project/a.txt" },
    result: readResult,
  };
  await hooks["execute.after"](readEvent);
  assert.deepEqual(readEvent.result.content, [
    { type: "text", text: "[eco:read] " + longText.slice(0, 160) + " …" },
  ]);
  assert.deepEqual(readEvent.result.output, { structured: true, lines: 10 });
  assert.deepEqual(readEvent.result.metadata, { bytes: 240 });

  const grepEvent = {
    status: "completed",
    tool: "grep",
    result: { content: [{ type: "text", text: longText }] },
  };
  await hooks["execute.after"](grepEvent);
  assert.equal(grepEvent.result.content[0].text.startsWith("[eco:grep] "), true);

  const globEvent = {
    status: "completed",
    tool: "glob",
    result: { content: [{ type: "text", text: longText }] },
  };
  await hooks["execute.after"](globEvent);
  assert.equal(globEvent.result.content[0].text.startsWith("[eco:glob] "), true);

  const shortEvent = {
    status: "completed",
    tool: "read",
    result: { content: [{ type: "text", text: "short" }] },
  };
  await hooks["execute.after"](shortEvent);
  assert.deepEqual(shortEvent.result.content, [{ type: "text", text: "short" }]);

  const errorEvent = {
    status: "error",
    tool: "read",
    result: { content: [{ type: "text", text: longText }] },
  };
  await hooks["execute.after"](errorEvent);
  assert.deepEqual(errorEvent.result.content, [{ type: "text", text: longText }]);

  const shellAfterEvent = {
    status: "completed",
    tool: "shell",
    result: { content: [{ type: "text", text: longText }] },
  };
  await hooks["execute.after"](shellAfterEvent);
  assert.deepEqual(shellAfterEvent.result.content, [{ type: "text", text: longText }]);

  const filePartEvent = {
    status: "completed",
    tool: "read",
    result: {
      content: [
        { type: "text", text: longText },
        { type: "file", path: "/tmp/project/image.png" },
      ],
    },
  };
  await hooks["execute.after"](filePartEvent);
  assert.equal(filePartEvent.result.content.length, 2);

  const outputFallback = {
    status: "completed",
    tool: "grep",
    result: { output: longText },
  };
  await hooks["execute.after"](outputFallback);
  assert.equal(outputFallback.result.output.startsWith("[eco:grep] "), true);
});

function runManager(args) {
  const proc = spawnSync(process.execPath, [managerSource, ...args], { encoding: "utf8" });
  return { status: proc.status, stdout: proc.stdout, stderr: proc.stderr };
}

function managerRoot() {
  const root = mkdtempSync(join(tmpdir(), "ecotokens-shim-manager-"));
  mkdirSync(join(root, "plugins"), { recursive: true });
  const legacy = join(root, "plugins/ecotokens.ts");
  writeFileSync(legacy, readFileSync(fixtureSource));
  writeFileSync(join(root, "opencode.json"), JSON.stringify({ plugins: ["@magpie-community/opencode-workbuddy-auth"] }, null, 2) + "\n");
  return root;
}

test("manager install backs up config, moves V1 untouched, installs shim", () => {
  const root = managerRoot();
  try {
    const configBefore = sha256(join(root, "opencode.json"));
    const v1Before = sha256(join(root, "plugins/ecotokens.ts"));
    const res = runManager(["install", "--root", root, "--json"]);
    assert.equal(res.status, 0, res.stderr);
    const report = JSON.parse(res.stdout);
    assert.equal(report.mode, "shim");
    assert.equal(report.ok, true);
    assert.equal(report.exists.v1, true);
    assert.equal(report.exists.activeShim, true);
    assert.equal(report.exists.canonicalShim, true);
    assert.equal(report.exists.legacyPlugin, false);
    assert.equal(report.exists.managerScript, true);
    assert.equal(report.sha256.v1, v1Before);
    assert.equal(sha256(join(root, "opencode.json")), configBefore);
    assert.equal(sha256(join(root, "plugins/ecotokens-plugin.ts")), sha256(shimSource));
    assert.equal(sha256(join(root, "ecotokens/v2/ecotokens-plugin.ts")), sha256(shimSource));
    assert.equal(sha256(join(root, "ecotokens/v1/ecotokens.ts")), v1Before);
    assert.ok(report.backupDir && existsSync(report.backupDir));
    assert.ok(existsSync(join(report.backupDir, "opencode.json")));
    assert.ok(existsSync(join(report.backupDir, "plugins/ecotokens.ts")));
    assert.ok(existsSync(join(report.backupDir, "manifest.json")));
    assert.equal(statSync(join(root, "bin/ecotokens-shim.mjs")).mode & 0o111 ? true : false, true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("manager sync handles a reinstall that rewrites plugins/ecotokens.ts", () => {
  const root = managerRoot();
  try {
    assert.equal(runManager(["install", "--root", root, "--json"]).status, 0);
    writeFileSync(join(root, "plugins/ecotokens.ts"), readFileSync(fixtureSource, "utf8") + "\n// upgraded\n");
    const newHash = sha256(join(root, "plugins/ecotokens.ts"));
    const res = runManager(["sync", "--root", root, "--json"]);
    assert.equal(res.status, 0, res.stderr);
    const report = JSON.parse(res.stdout);
    assert.equal(report.mode, "shim");
    assert.equal(report.exists.legacyPlugin, false);
    assert.equal(report.sha256.v1, newHash);
    assert.equal(report.exists.activeShim, true);
    assert.equal(sha256(join(root, "plugins/ecotokens-plugin.ts")), sha256(shimSource));
    assert.ok(report.backupDir && existsSync(join(report.backupDir, "ecotokens/v1/ecotokens.ts")));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("manager restore returns V1 to plugins/ecotokens.ts and removes shim", () => {
  const root = managerRoot();
  try {
    const v1Hash = sha256(join(root, "plugins/ecotokens.ts"));
    assert.equal(runManager(["install", "--root", root, "--json"]).status, 0);
    const res = runManager(["restore", "--root", root, "--json"]);
    assert.equal(res.status, 0, res.stderr);
    const report = JSON.parse(res.stdout);
    assert.equal(report.mode, "legacy");
    assert.equal(report.ok, true);
    assert.equal(report.exists.activeShim, false);
    assert.equal(report.exists.canonicalShim, false);
    assert.equal(report.exists.v1, false);
    assert.equal(report.exists.legacyPlugin, true);
    assert.equal(report.sha256.legacyPlugin, v1Hash);
    assert.ok(existsSync(join(report.backupDir, "plugins/ecotokens-plugin.ts")));
    assert.equal(existsSync(join(root, "ecotokens")), false);
    const status = JSON.parse(runManager(["status", "--root", root, "--json"]).stdout);
    assert.equal(status.mode, "legacy");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("manager restore keeps a newer official plugins/ecotokens.ts instead of overwriting it", () => {
  const root = managerRoot();
  try {
    assert.equal(runManager(["install", "--root", root, "--json"]).status, 0);
    writeFileSync(join(root, "plugins/ecotokens.ts"), "export default { id: 'ecotokens', setup() {} }\n");
    const officialHash = sha256(join(root, "plugins/ecotokens.ts"));
    const res = runManager(["restore", "--root", root, "--json"]);
    assert.equal(res.status, 0, res.stderr);
    const report = JSON.parse(res.stdout);
    assert.equal(report.sha256.legacyPlugin, officialHash);
    assert.equal(report.exists.v1, false);
    assert.equal(report.exists.activeShim, false);
    assert.ok(existsSync(join(report.backupDir, "ecotokens/v1/ecotokens.ts")));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
