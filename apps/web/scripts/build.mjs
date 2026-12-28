import { build } from "esbuild";
import { cp, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../", import.meta.url));
await mkdir(root + "dist/assets", { recursive: true });
await build({
  entryPoints: [root + "src/main.tsx"],
  bundle: true,
  format: "esm",
  outfile: root + "dist/assets/app.mjs",
  target: "es2022",
  minify: true,
  loader: { ".woff2": "file", ".woff": "file", ".ttf": "file" },
  assetNames: "[name]-[hash]",
  jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
  legalComments: "eof",
  external: ["/assets/*"],
});
await cp(root + "public", root + "dist", { recursive: true });
await cp(root + "index.html", root + "dist/index.html");
await build({
  entryPoints: [root + "src/search-worker.ts"],
  outfile: root + "dist/assets/search.worker.mjs",
  target: "es2022",
  format: "esm",
  bundle: true,
  minify: true,
});
// Keep the advanced editor and its worker off the initial workbench load.
await build({
  entryPoints: { terminal: root + "src/terminal-entry.ts", monaco: root + "src/monaco-entry.ts" },
  outdir: root + "dist/assets",
  outExtension: { ".js": ".mjs" },
  bundle: true,
  format: "esm",
  minify: true,
  target: "es2022",
  loader: { ".ttf": "dataurl" },
});
await build({
  entryPoints: [
    root + "node_modules/monaco-editor/esm/vs/editor/editor.worker.js",
  ],
  outfile: root + "dist/assets/editor.worker.js",
  bundle: true,
  minify: true,
  target: "es2022",
});
await cp(
  root + "node_modules/monaco-editor/LICENSE",
  root + "dist/licenses/monaco-editor.txt",
);
await cp(
  root + "node_modules/monaco-editor/ThirdPartyNotices.txt",
  root + "dist/licenses/monaco-notices.txt",
);
await build({
  entryPoints: [root + "src/ruff-worker.ts"],
  outfile: root + "dist/assets/ruff.worker.mjs",
  target: "es2022",
  format: "esm",
  bundle: true,
  minify: true,
  legalComments: "eof",
});
await cp(
  root + "node_modules/@astral-sh/ruff-wasm-web/ruff_wasm_bg.wasm",
  root + "dist/assets/ruff_wasm_bg.wasm",
);
for (const pkg of [
  "@astral-sh/ruff-wasm-web",
  "@lezer/python",
  "@lezer/lr",
  "@lezer/highlight",
  "@lezer/common",
  "@xterm/xterm",
  "@xterm/addon-fit",
]) {
  await cp(
    root + "node_modules/" + pkg + "/LICENSE",
    root + "dist/licenses/" + pkg.replace("/", "-") + ".txt",
  );
}
console.log(
  "Built optional React workbench in apps/web/dist. CLI package is unchanged.",
);
