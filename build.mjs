import { build } from "esbuild";
import { runtime } from "./runtime.mjs";
import { mkdirSync, copyFileSync, rmSync, existsSync, statSync } from "node:fs";

// Start from a clean dist so a failed build can never leave old artifacts looking current.
rmSync("dist", { recursive: true, force: true });
mkdirSync("dist", { recursive: true });

for (const file of ["orca-plugin.json", "src/panel.tsx", "src/protocol.ts"]) {
  copyFileSync(file, "dist/" + file.split("/").pop());
}

await build({
  entryPoints: ["src/worker.ts"],
  bundle: true,
  mainFields: ["module", "main"],
  platform: "node",
  target: "node20",
  format: "esm",
  outfile: "dist/worker.mjs",
  logLevel: "warning",
});

copyFileSync("node_modules/smol-toml/LICENSE", "dist/TOML-LICENSE.md");
copyFileSync("node_modules/jsonc-parser/LICENSE.md", "dist/JSONC-LICENSE.md");

mkdirSync("dist/shims/opencode-v2", { recursive: true });
for (const file of runtime) {
  const full = "dist/" + file;
  if (file === "README.md" || file.startsWith("shims/")) copyFileSync(file, full);
  if (!existsSync(full) || statSync(full).size === 0) {
    throw new Error("build output is incomplete: missing or empty " + full);
  }
}
