#!/usr/bin/env node
/**
 * ecotokens V2 shim manager for OpenCode.
 *
 * Commands:
 *   install  Back up OpenCode config + V1 ecotokens plugin, move the V1 file
 *            out of auto-discovery, and install the V2 shim + this script.
 *   sync     Run after `ecotokens install --target opencode` (reinstall or
 *            upgrade): move the newly written plugins/ecotokens.ts into
 *            ecotokens/v1/ecotokens.ts and keep the active shim in place.
 *   restore  One-click exit from the shim: remove the shim and put the V1
 *            file back into plugins/ecotokens.ts (unless a newer official
 *            plugins/ecotokens.ts is already present, in which case it is
 *            kept and the archived V1 copy is only backed up).
 *   status   Show the current state (--json for machine-readable output).
 *
 * Options: --root <opencode config dir> (or OPENCODE_CONFIG_DIR),
 *          --shim <path/to/ecotokens-plugin.ts>, --json.
 */
import { createHash } from "node:crypto"
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs"
import { homedir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const SCRIPT_PATH = fileURLToPath(import.meta.url)
const SCRIPT_DIR = path.dirname(SCRIPT_PATH)
const SHIM_MARKER = "ecotokens-v2-shim"
const COMMANDS = new Set(["install", "sync", "restore", "status"])

function usage(code = 0) {
  const text = `Usage: node ecotokens-shim.mjs [install|sync|restore|status] [--root DIR] [--shim FILE] [--json]`
  ;(code === 0 ? process.stdout : process.stderr).write(text + "\n")
  process.exit(code)
}

const positional = []
let rootArg
let shimArg
let json = false
for (let i = 0; i < process.argv.length - 2; i++) {
  const arg = process.argv[i + 2]
  if (arg === "-h" || arg === "--help") usage(0)
  else if (arg === "--root") rootArg = process.argv[++i + 2]
  else if (arg === "--shim") shimArg = process.argv[++i + 2]
  else if (arg === "--json") json = true
  else if (arg.startsWith("-")) {
    process.stderr.write(`Unknown option: ${arg}\n`)
    usage(2)
  } else positional.push(arg)
}
if (positional.length > 1 || (positional[0] && !COMMANDS.has(positional[0]))) {
  process.stderr.write(`Unknown command: ${positional.join(" ")}\n`)
  usage(2)
}
const command = positional[0] ?? "status"

if (rootArg === "") usage(2)
if (shimArg === "") usage(2)

const root = path.resolve(rootArg || process.env.OPENCODE_CONFIG_DIR || path.join(homedir(), ".config", "opencode"))
const paths = {
  root,
  config: [path.join(root, "opencode.json"), path.join(root, "opencode.jsonc")],
  pluginsDir: path.join(root, "plugins"),
  legacy: path.join(root, "plugins", "ecotokens.ts"),
  activeShim: path.join(root, "plugins", "ecotokens-plugin.ts"),
  v1: path.join(root, "ecotokens", "v1", "ecotokens.ts"),
  canonicalShim: path.join(root, "ecotokens", "v2", "ecotokens-plugin.ts"),
  installedScript: path.join(root, "bin", "ecotokens-shim.mjs"),
  backups: path.join(root, "backups"),
}

let backupDir = null
const backupRecord = []

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex")
const fileHash = (file) => (existsSync(file) && statSync(file).isFile() ? sha256(readFileSync(file)) : null)
const sameFile = (a, b) => !!a && !!b && existsSync(a) && existsSync(b) && fileHash(a) === fileHash(b)

function fail(message) {
  process.stderr.write(`error: ${message}\n`)
  process.exit(1)
}

function backupRoot(action) {
  if (backupDir) return backupDir
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z").replace("T", "-")
  let dir = path.join(paths.backups, stamp)
  for (let n = 1; existsSync(dir); n++) dir = path.join(paths.backups, `${stamp}-${n}`)
  mkdirSync(dir, { recursive: true })
  backupDir = dir
  backupRecord.push({ kind: "manifest", action, createdAt: new Date().toISOString(), root })
  return dir
}

function backupFile(file, note) {
  if (!existsSync(file) || !statSync(file).isFile()) return null
  const dir = backupRoot(command)
  const rel = path.relative(root, file)
  const dest = path.join(dir, rel)
  mkdirSync(path.dirname(dest), { recursive: true })
  copyFileSync(file, dest)
  const hash = sha256(readFileSync(file))
  backupRecord.push({ kind: "file", file: rel, note, sha256: hash })
  return { dest, hash }
}

function flushBackupManifest() {
  if (!backupDir) return
  writeFileSync(
    path.join(backupDir, "manifest.json"),
    JSON.stringify({ createdAt: backupRecord[0]?.createdAt, action: command, root, files: backupRecord.slice(1) }, null, 2) + "\n",
  )
}

function atomicCopy(source, target) {
  mkdirSync(path.dirname(target), { recursive: true })
  const tmp = `${target}.tmp-${process.pid}-${Date.now()}`
  copyFileSync(source, tmp)
  try {
    renameSync(tmp, target)
  } catch (error) {
    try {
      unlinkSync(tmp)
    } catch {}
    throw error
  }
}

function removeIfEmpty(dir) {
  try {
    if (existsSync(dir) && statSync(dir).isDirectory()) rmdirSync(dir)
  } catch {}
}

function validShim(file) {
  if (!existsSync(file) || !statSync(file).isFile()) return false
  const text = readFileSync(file, "utf8")
  return text.includes(SHIM_MARKER) && text.includes("@opencode/plugin") && text.includes("EcotokensPlugin")
}

function findShimSource() {
  const candidates = []
  if (shimArg) candidates.push(path.resolve(shimArg))
  candidates.push(path.join(SCRIPT_DIR, "ecotokens-plugin.ts"))
  candidates.push(paths.canonicalShim)
  if (existsSync(paths.activeShim) && validShim(paths.activeShim)) candidates.push(paths.activeShim)
  for (const candidate of candidates) {
    if (validShim(candidate)) return candidate
  }
  return null
}

function installManagerScript() {
  if (path.resolve(SCRIPT_PATH) === path.resolve(paths.installedScript)) return false
  if (existsSync(paths.installedScript) && sameFile(SCRIPT_PATH, paths.installedScript)) {
    try {
      chmodSync(paths.installedScript, 0o755)
    } catch {}
    return false
  }
  if (existsSync(paths.installedScript)) backupFile(paths.installedScript, "previous-manager-script")
  atomicCopy(SCRIPT_PATH, paths.installedScript)
  try {
    chmodSync(paths.installedScript, 0o755)
  } catch {}
  return true
}

function ensureShim(preferSource) {
  const source = preferSource ?? findShimSource()
  if (!source) fail("ecotokens-plugin.ts shim source not found (run install from the repo shims/opencode-v2 directory or pass --shim)")
  if (!validShim(source)) fail(`not a valid ecotokens V2 shim: ${source}`)
  let changed = false
  if (path.resolve(source) !== path.resolve(paths.canonicalShim)) {
    if (!sameFile(source, paths.canonicalShim)) {
      if (existsSync(paths.canonicalShim)) backupFile(paths.canonicalShim, "previous-canonical-shim")
      atomicCopy(source, paths.canonicalShim)
      changed = true
    }
  }
  if (!sameFile(paths.canonicalShim, paths.activeShim)) {
    if (existsSync(paths.activeShim)) backupFile(paths.activeShim, "previous-active-shim")
    atomicCopy(paths.canonicalShim, paths.activeShim)
    changed = true
  }
  return changed
}

function syncV1() {
  let changed = false
  if (existsSync(paths.legacy)) {
    if (!existsSync(paths.v1)) {
      backupFile(paths.legacy, "installed-ecotokens-v1")
      atomicCopy(paths.legacy, paths.v1)
      unlinkSync(paths.legacy)
      changed = true
    } else if (sameFile(paths.legacy, paths.v1)) {
      backupFile(paths.legacy, "duplicate-ecotokens-v1")
      unlinkSync(paths.legacy)
      changed = true
    } else {
      backupFile(paths.v1, "previous-ecotokens-v1")
      backupFile(paths.legacy, "installed-ecotokens-v1")
      atomicCopy(paths.legacy, paths.v1)
      unlinkSync(paths.legacy)
      changed = true
    }
  }
  if (!existsSync(paths.v1)) {
    fail(
      "ecotokens V1 plugin file not found. Run `ecotokens install --target opencode` first, or restore with --root pointing at the right OpenCode config.",
    )
  }
  return changed
}

function statusData() {
  const active = existsSync(paths.activeShim)
  const activeValid = active && validShim(paths.activeShim)
  const canonical = existsSync(paths.canonicalShim)
  const canonicalValid = canonical && validShim(paths.canonicalShim)
  const v1 = existsSync(paths.v1)
  const legacy = existsSync(paths.legacy)
  let mode
  if (active && !activeValid) mode = "invalid-shim"
  else if (active && !v1) mode = "missing-v1"
  else if (active && legacy) mode = v1 ? "shim-with-extra-legacy" : "missing-v1"
  else if (active) mode = "shim"
  else if (legacy) mode = "legacy"
  else mode = "none"
  const ok = (mode === "shim" || mode === "legacy" || mode === "none") && (!canonical || canonicalValid)
  return {
    command: "status",
    root,
    mode,
    ok,
    paths: {
      v1: paths.v1,
      activeShim: paths.activeShim,
      canonicalShim: paths.canonicalShim,
      legacyPlugin: paths.legacy,
      managerScript: paths.installedScript,
      backups: paths.backups,
    },
    exists: {
      v1,
      activeShim: active,
      canonicalShim: canonical,
      legacyPlugin: legacy,
      managerScript: existsSync(paths.installedScript),
    },
    valid: { activeShim: activeValid, canonicalShim: canonicalValid },
    sha256: {
      v1: fileHash(paths.v1),
      activeShim: fileHash(paths.activeShim),
      canonicalShim: fileHash(paths.canonicalShim),
      legacyPlugin: fileHash(paths.legacy),
    },
    backupDir,
  }
}

function printHuman(data) {
  const yes = (v) => (v ? "yes" : "no")
  process.stdout.write(
    [
      `root: ${data.root}`,
      `mode: ${data.mode}`,
      `ok: ${yes(data.ok)}`,
      `v1 (${data.exists.v1 ? data.sha256.v1 : "missing"}): ${data.paths.v1}`,
      `active shim (${data.exists.activeShim ? data.sha256.activeShim : "missing"}): ${data.paths.activeShim}`,
      `canonical shim (${data.exists.canonicalShim ? data.sha256.canonicalShim : "missing"}): ${data.paths.canonicalShim}`,
      `legacy plugin (${data.exists.legacyPlugin ? data.sha256.legacyPlugin : "missing"}): ${data.paths.legacyPlugin}`,
      `manager script (${yes(data.exists.managerScript)}): ${data.paths.managerScript}`,
      `backups: ${data.paths.backups}`,
      ...(data.backupDir ? [`backup created: ${data.backupDir}`] : []),
    ].join("\n") + "\n",
  )
}

if (command === "install") {
  for (const config of paths.config) backupFile(config, "opencode-config")
  if (existsSync(paths.legacy)) backupFile(paths.legacy, "original-ecotokens-v1")
  const source = findShimSource()
  if (!source) fail("ecotokens-plugin.ts shim source not found (run from repo shims/opencode-v2 or pass --shim)")
  // Move V1 into place before the shim becomes visible to the plugin watcher,
  // so the active shim never imports a not-yet-created V1 file.
  syncV1()
  ensureShim(source)
  installManagerScript()
} else if (command === "sync") {
  syncV1()
  ensureShim()
  installManagerScript()
} else if (command === "restore") {
  if (existsSync(paths.activeShim)) {
    backupFile(paths.activeShim, "removed-active-shim")
    unlinkSync(paths.activeShim)
  }
  if (existsSync(paths.canonicalShim)) {
    backupFile(paths.canonicalShim, "removed-canonical-shim")
    unlinkSync(paths.canonicalShim)
  }
  if (existsSync(paths.v1)) {
    if (!existsSync(paths.legacy)) {
      backupFile(paths.v1, "restored-ecotokens-v1")
      atomicCopy(paths.v1, paths.legacy)
      unlinkSync(paths.v1)
    } else if (sameFile(paths.v1, paths.legacy)) {
      backupFile(paths.v1, "duplicate-ecotokens-v1")
      unlinkSync(paths.v1)
    } else {
      // A newer plugins/ecotokens.ts (for example an official V2 build) is
      // already present. Keep it and archive the old V1 copy only in backups.
      backupFile(paths.v1, "archived-ecotokens-v1")
      unlinkSync(paths.v1)
    }
  }
  removeIfEmpty(path.join(root, "ecotokens", "v1"))
  removeIfEmpty(path.join(root, "ecotokens", "v2"))
  removeIfEmpty(path.join(root, "ecotokens"))
}

flushBackupManifest()
const report = statusData()
if (json) process.stdout.write(JSON.stringify(report, null, 2) + "\n")
else printHuman(report)
if (command !== "status" && !report.ok) process.exitCode = 1
else if (command === "status" && !report.ok) process.exitCode = 1
