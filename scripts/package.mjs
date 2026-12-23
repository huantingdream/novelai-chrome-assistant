import { zipSync } from "fflate";
import { readFile, writeFile, readdir, mkdir } from "node:fs/promises";
const files = {};
for (const f of await readdir("dist", { recursive: true, withFileTypes: true }))
  if (f.isFile()) {
    const p = f.parentPath + "/" + f.name;
    files[p.slice(p.indexOf("dist/") + 5)] = new Uint8Array(await readFile(p));
  }
if (!files["manifest.json"]) throw Error("Missing manifest");
await mkdir("artifacts", { recursive: true });
await writeFile(
  "artifacts/novelai-chrome-assistant.zip",
  zipSync(files, { level: 9 }),
);
