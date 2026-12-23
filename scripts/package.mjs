import { zipSync } from "fflate";
import { readFile, writeFile, mkdir } from "node:fs/promises";
const root = process.env.NAI_OUT || "dist";
const files = {};
// Package only referenced files, even if a sync provider wrote conflict copies.
const html = await readFile(root + "/index.html", "utf8");
const manifest = JSON.parse(await readFile(root + "/manifest.json", "utf8"));
const names = new Set([
  "manifest.json",
  "index.html",
  manifest.background.service_worker,
  ...Object.values(manifest.icons),
  ...manifest.content_scripts.flatMap((c) => c.js),
  ...Array.from(
    html.matchAll(/(?:src|href)="\.\/(assets\/[\w.-]+)"/g),
    (m) => m[1],
  ),
]);
if (![...names].some((p) => p.startsWith("assets/") && p.endsWith(".js")))
  throw Error("Missing panel");
for (const name of names) {
  if (!/^(?:assets\/)?[\w-]+\.[\w-]+$/.test(name))
    throw Error("Invalid package path");
  files[name] = new Uint8Array(await readFile(root + "/" + name));
}
await mkdir("artifacts", { recursive: true });
await writeFile(
  "artifacts/novelai-chrome-assistant.zip",
  zipSync(files, { level: 9 }),
);
