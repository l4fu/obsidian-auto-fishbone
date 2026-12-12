/**
 * Prepare a dist/dev build for obsidian-integration-testing.
 * The harness looks for dist/dev/main.js + manifest.json; the plugin's normal
 * build writes main.js at the repo root (used for installing into a vault).
 * This script bundles the same source into dist/dev without touching that flow.
 */
import { build } from "esbuild";
import { copyFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { builtinModules as nodeBuiltins } from "node:module";

const builtinModules = [...new Set(nodeBuiltins.flatMap((m) => [m, `node:${m}`]))];

const out = "dist/dev";
await mkdir(out, { recursive: true });

await build({
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: [
    "obsidian",
    "electron",
    "@codemirror/autocomplete",
    "@codemirror/collab",
    "@codemirror/commands",
    "@codemirror/language",
    "@codemirror/lint",
    "@codemirror/search",
    "@codemirror/state",
    "@codemirror/view",
    "@lezer/common",
    "@lezer/highlight",
    "@lezer/lr",
    ...builtinModules,
  ],
  format: "cjs",
  target: "es2022",
  logLevel: "warning",
  treeShaking: true,
  outfile: join(out, "main.js"),
});

for (const file of ["manifest.json", "styles.css"]) {
  await copyFile(file, join(out, file));
}

console.log(`Prepared ${out}/ (main.js, manifest.json, styles.css)`);
