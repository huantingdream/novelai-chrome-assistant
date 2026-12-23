import { zipSync } from "fflate";
import { readFile, writeFile, readdir, mkdir } from "node:fs/promises";
const root = process.env.NAI_OUT || "dist";
const files = {};
for (const f of await readdir(root, { recursive: true, withFileTypes: true }))
  if (f.isFile()) {
    const p = f.parentPath + "/" + f.name;
    files[p.slice(root.length + 1).replaceAll("\\", "/")] = new Uint8Array(
      await readFile(p),
    );
  }
if (!files["manifest.json"]) throw Error("Missing manifest");
await mkdir("artifacts", { recursive: true });
await writeFile(
  "artifacts/novelai-chrome-assistant.zip",
  zipSync(files, { level: 9 }),
);
