import * as fs from "node:fs";
import { join, dirname, basename, delimiter, isAbsolute, sep } from "node:path";
import { homedir } from "node:os";
import { createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import * as net from "node:net";
import * as http from "node:http";
import {
  parseTree,
  parse as parseJsonValue,
  modify,
  applyEdits,
  type Node,
  type ParseError,
} from "jsonc-parser";

export type EnvPaths = {
  home: string;
  claudeDir: string;
  codexDir: string;
  opencodeDir: string;
  ccSwitchDir: string;
  rtkSupportDir: string;
  pathDirs: string[];
};

export type Semver = { major: number; minor: number; patch: number; raw: string };

export type ToolInfo = {
  name: string;
  path: string;
  version: string;
  semver: Semver | null;
  error?: "timeout" | "spawn" | "exit" | "empty";
};

export function resolveEnv(): EnvPaths {
  const isolated = !!process.env.TOKENPILOT_HOME;
  const home = process.env.TOKENPILOT_HOME || process.env.HOME || homedir();
  const claudeDir = process.env.CLAUDE_CONFIG_DIR || join(home, ".claude");
  const codexDir = process.env.CODEX_HOME || join(home, ".codex");
  const xdg = process.env.XDG_CONFIG_HOME || join(home, ".config");
  const opencodeDir = process.env.OPENCODE_CONFIG_DIR || join(xdg, "opencode");
  const ccSwitchDir = join(home, ".cc-switch");
  const rtkSupportDir = join(home, "Library/Application Support/rtk");
  const fromPath = (process.env.PATH || "")
    .split(delimiter)
    .filter((p) => p && isAbsolute(p));
  const extra = [
    join(home, ".local/bin"),
    join(home, ".opencode/bin"),
    join(home, ".claude/local"),
    join(home, ".npm-global/bin"),
    join(home, ".bun/bin"),
    join(home, ".cargo/bin"),
    // When TOKENPILOT_HOME is set (isolated samples/tests), do not fall back to this
    // machine's global install locations; only the injected PATH and that home are used.
    ...(isolated ? [] : ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"]),
  ];
  const pathDirs = [...new Set([...fromPath, ...extra])];
  return { home, claudeDir, codexDir, opencodeDir, ccSwitchDir, rtkSupportDir, pathDirs };
}

export function displayPath(env: EnvPaths, p: string) {
  if (!p) return "";
  if (p === env.home) return "~";
  if (p.startsWith(env.home + sep)) return "~" + p.slice(env.home.length);
  return p;
}

export function findExecutable(env: EnvPaths, name: string, extra: string[] = []) {
  const candidates = [
    ...env.pathDirs.map((d) => join(d, name)),
    ...extra,
  ];
  for (const p of candidates) {
    if (!isAbsolute(p)) continue;
    try {
      const st = fs.statSync(p);
      if (!st.isFile()) continue;
      fs.accessSync(p, fs.constants.X_OK);
      return p;
    } catch {}
  }
  return "";
}

export function toolEnv(extra?: Record<string, string>): NodeJS.ProcessEnv {
  return {
    ...process.env,
    NO_COLOR: "1",
    CI: "1",
    RTK_TELEMETRY_DISABLED: "1",
    DISABLE_AUTOUPDATER: "1",
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    ...extra,
  };
}

export type ExecResult = {
  ok: boolean;
  code: number | null;
  signal?: string;
  stdout: string;
  stderr: string;
  error?: "timeout" | "spawn" | "exit" | "output";
  ms: number;
};

export function exec(
  bin: string,
  args: string[],
  opts: {
    input?: string;
    timeoutMs?: number;
    cwd?: string;
    env?: NodeJS.ProcessEnv;
  } = {},
): Promise<ExecResult> {
  const started = Date.now();
  const timeoutMs = opts.timeoutMs ?? 4000;
  return new Promise((resolve) => {
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(bin, args, {
        cwd: opts.cwd,
        env: opts.env ?? toolEnv(),
        stdio: ["pipe", "pipe", "pipe"],
      });
    } catch {
      resolve({ ok: false, code: null, stdout: "", stderr: "", error: "spawn", ms: 0 });
      return;
    }
    let out = "";
    let err = "";
    let done = false;
    let timedOut = false;
    const finish = (r: Omit<ExecResult, "ms">) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ ...r, ms: Date.now() - started });
    };
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill("SIGKILL");
      } catch {}
      finish({ ok: false, code: null, stdout: out, stderr: err, error: "timeout" });
    }, Math.max(200, timeoutMs));
    child.stdout?.on("data", (d: Buffer) => {
      if (out.length < 1024 * 1024) out += d.toString("utf8");
    });
    child.stderr?.on("data", (d: Buffer) => {
      if (err.length < 200 * 1024) err += d.toString("utf8");
    });
    child.on("error", () => {
      if (timedOut) return;
      finish({ ok: false, code: null, stdout: out, stderr: err, error: "spawn" });
    });
    child.on("close", (code, signal) => {
      if (timedOut) return;
      finish({
        ok: code === 0,
        code,
        signal: signal ?? undefined,
        stdout: out,
        stderr: err,
        error: code === 0 ? undefined : "exit",
      });
    });
    try {
      child.stdin?.on("error", () => {});
      if (opts.input !== undefined) child.stdin?.end(opts.input);
      else child.stdin?.end();
    } catch {}
  });
}

export async function toolInfo(name: string, path: string): Promise<ToolInfo> {
  if (!path) return { name, path: "", version: "", semver: null };
  const r = await exec(path, ["--version"], { timeoutMs: 3500 });
  const text = (r.stdout || "") + "\n" + (r.stderr || "");
  const parsed = parseVersion(text);
  if (!parsed.version) {
    return {
      name,
      path,
      version: "",
      semver: null,
      error:
        r.error === "timeout" || r.error === "spawn" || r.error === "exit"
          ? r.error
          : "empty",
    };
  }
  return { name, path, version: parsed.version, semver: parsed.semver };
}

export function parseVersion(text: string): { version: string; semver: Semver | null } {
  const m = text.match(/\d+\.\d+(?:\.\d+)?(?:[-+][\w.-]+)?/);
  if (!m) return { version: "", semver: null };
  const p = m[0].match(/^(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!p) return { version: "", semver: null };
  return {
    version: m[0],
    semver: { major: +p[1], minor: +p[2], patch: +(p[3] ?? 0), raw: m[0] },
  };
}

export function cmpSemver(a: Semver, b: Semver) {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  return a.patch - b.patch;
}

export function minSemver(raw: string): Semver {
  const p = parseVersion(raw);
  return p.semver ?? { major: 0, minor: 0, patch: 0, raw };
}

export function sha256(text: string) {
  return createHash("sha256").update(text).digest("hex");
}

export type FileRead = {
  path: string;
  exists: boolean;
  raw: string;
  problem?: "unsafe" | "too_large" | "read";
  detail?: string;
};

export function readSafe(path: string): FileRead {
  try {
    const st = fs.lstatSync(path);
    if (!st.isFile())
      return { path, exists: true, raw: "", problem: "unsafe", detail: "不是普通文件（可能是符号链接或目录）" };
    if (st.size > 4 * 1024 * 1024)
      return { path, exists: true, raw: "", problem: "too_large", detail: "文件超过 4 MB" };
    const uid = process.getuid?.();
    if (uid !== undefined && st.uid !== uid)
      return { path, exists: true, raw: "", problem: "unsafe", detail: "文件所有者不是当前用户" };
    return { path, exists: true, raw: fs.readFileSync(path, "utf8") };
  } catch (e: any) {
    if (e?.code === "ENOENT") return { path, exists: false, raw: "" };
    return { path, exists: false, raw: "", problem: "read", detail: String(e?.code ?? "read") };
  }
}

export function writeAtomic(path: string, content: string) {
  fs.mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  let mode = 0o600;
  try {
    const st = fs.lstatSync(path);
    if (st.isFile()) mode = st.mode & 0o777;
  } catch {}
  const tmp = join(
    dirname(path),
    "." + basename(path) + ".tokenpilot-" + randomBytes(6).toString("hex"),
  );
  try {
    fs.writeFileSync(tmp, content, { flag: "wx", mode });
    fs.chmodSync(tmp, mode);
    fs.renameSync(tmp, path);
  } finally {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {}
  }
}

export type JsonParse =
  | { ok: true; value: any; raw: string }
  | { ok: false; error: string; raw: string };

function lineOf(raw: string, offset: number) {
  let line = 1;
  let col = 1;
  for (let i = 0; i < offset && i < raw.length; i++) {
    if (raw[i] === "\n") {
      line++;
      col = 1;
    } else col++;
  }
  return { line, col };
}

function duplicateKey(n: Node | undefined): string | null {
  if (!n) return null;
  if (n.type === "object") {
    const keys = (n.children ?? []).map((c) => c.children?.[0]?.value);
    const seen = new Set<string>();
    for (const k of keys) {
      if (typeof k === "string") {
        if (seen.has(k)) return k;
        seen.add(k);
      }
    }
  }
  for (const c of n.children ?? []) {
    const d = duplicateKey(c);
    if (d) return d;
  }
  return null;
}

export function parseJsonc(raw: string): JsonParse {
  const clean = raw.replace(/^\uFEFF/, "");
  const errors: ParseError[] = [];
  const tree = parseTree(clean, errors, { allowTrailingComma: true, disallowComments: false });
  if (errors.length) {
    const e = errors[0];
    const pos = lineOf(clean, e.offset);
    return { ok: false, raw, error: `第 ${pos.line} 行第 ${pos.col} 列` };
  }
  const dup = duplicateKey(tree);
  if (dup) return { ok: false, raw, error: `存在重复键 ${dup}` };
  const errors2: ParseError[] = [];
  let value: any;
  try {
    value = parseJsonValue(clean, errors2, { allowTrailingComma: true, disallowComments: false });
  } catch {
    return { ok: false, raw, error: "无法解析" };
  }
  if (errors2.length || value === undefined)
    return { ok: false, raw, error: "无法解析" };
  return { ok: true, value, raw };
}

export function editJson(raw: string, keyPath: (string | number)[], value: unknown) {
  const edits = modify(raw, keyPath, value, {
    formattingOptions: { insertSpaces: true, tabSize: 2, eol: "\n" },
  });
  return applyEdits(raw, edits);
}

export function probeTcp(port: number, timeoutMs = 700, host = "127.0.0.1") {
  return new Promise<boolean>((resolve) => {
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      resolve(false);
      return;
    }
    let settled = false;
    const sock = net.connect({ host, port });
    const done = (v: boolean) => {
      if (settled) return;
      settled = true;
      try {
        sock.destroy();
      } catch {}
      resolve(v);
    };
    sock.setTimeout(timeoutMs, () => done(false));
    sock.once("connect", () => done(true));
    sock.once("error", () => done(false));
  });
}

export function httpGetJson(
  port: number,
  path: string,
  timeoutMs = 1200,
): Promise<{ status: number; text: string; json: any }> {
  return new Promise((resolve) => {
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      resolve({ status: 0, text: "", json: null });
      return;
    }
    let done = false;
    const finish = (v: { status: number; text: string; json: any }) => {
      if (done) return;
      done = true;
      resolve(v);
    };
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        path,
        method: "GET",
        agent: false,
        headers: { Accept: "application/json" },
      },
      (res) => {
        let text = "";
        res.on("data", (c: Buffer) => {
          text += c.toString("utf8");
          if (text.length > 64 * 1024) req.destroy();
        });
        res.on("end", () => {
          let json: any = null;
          try {
            json = JSON.parse(text);
          } catch {}
          finish({ status: res.statusCode ?? 0, text, json });
        });
        res.on("error", () => finish({ status: 0, text: "", json: null }));
      },
    );
    req.setTimeout(timeoutMs, () => {
      req.destroy();
      finish({ status: 0, text: "", json: null });
    });
    req.on("error", () => finish({ status: 0, text: "", json: null }));
    req.end();
  });
}

export function parseLocalUrl(value: string): { port: number; host: string } | null {
  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== "http:") return null;
    const host = u.hostname.toLowerCase();
    if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(host)) return null;
    const port = u.port ? Number(u.port) : 80;
    if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
    return { port, host };
  } catch {
    return null;
  }
}

export function shellQuote(p: string) {
  if (/^[\w./+@%-]+$/.test(p)) return p;
  return "'" + p.replace(/'/g, "'\\''") + "'";
}

export function firstLine(text: string, max = 180) {
  const line = (text || "").split(/\r?\n/).find((l) => l.trim()) ?? "";
  return line.trim().slice(0, max);
}
