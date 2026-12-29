import { cpSync, rmSync, mkdirSync, existsSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { runtime } from "./runtime.mjs";

const dist = join(process.cwd(), "dist");
const release = join(process.cwd(), "release");

for (const file of runtime) {
  const full = join(dist, file);
  if (!existsSync(full) || statSync(full).size === 0) {
    throw new Error("refusing to package: missing or empty dist/" + file + " (run the build first)");
  }
}

// goal.md names release/RTK-Manager while the plugin itself is named TokenPilot.
// Ship identical loadable folders and archives under both names.
mkdirSync(release, { recursive: true });

for (const name of ["TokenPilot", "RTK-Manager"]) {
  const dir = join(release, name);
  rmSync(dir, { recursive: true, force: true });
  rmSync(dir + ".zip", { force: true });
  mkdirSync(dir, { recursive: true });
  for (const file of runtime) {
    cpSync(join(dist, file), join(dir, file));
  }
  execFileSync("zip", ["-r", "-X", "-q", name + ".zip", name], { cwd: release });
}

for (const name of ["TokenPilot", "RTK-Manager"]) {
  const dir = join(release, name);
  for (const file of runtime) {
    const full = join(dir, file);
    if (!existsSync(full) || statSync(full).size === 0) {
      throw new Error("packaging failed: missing or empty " + full);
    }
  }
  const zip = join(release, name + ".zip");
  if (!existsSync(zip) || statSync(zip).size === 0) {
    throw new Error("packaging failed: missing or empty " + zip);
  }
}
