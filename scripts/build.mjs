import { build } from "vite";
import { writeFile, readFile } from "node:fs/promises";
import { zlibSync } from "fflate";
import { crc32 } from "node:zlib";
const outDir = process.env.NAI_OUT || "dist";
await build({
  base: "./",
  build: { outDir, target: "chrome116", modulePreload: false },
});
for (const name of ["worker", "content", "bridge"]) {
  await build({
    configFile: false,
    publicDir: false,
    build: {
      outDir,
      emptyOutDir: false,
      target: "chrome116",
      lib: {
        entry: "src/" + name + ".ts",
        name: "nai" + name,
        formats: ["iife"],
        fileName: () => name + ".js",
      },
    },
  });
}
// Draw a luminous four-point star on an indigo tile. No external assets.
function word(n) {
  let b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}
function chunk(tag, data) {
  const b = Buffer.concat([Buffer.from(tag), data]);
  return Buffer.concat([word(data.length), b, word(crc32(b))]);
}
for (const s of [16, 32, 48, 128]) {
  const d = [];
  for (let j = 0; j < s; j++) {
    d.push(0);
    for (let i = 0; i < s; i++) {
      const x = (i + 0.5) / s,
        y = (j + 0.5) / s;
      const star = (a, b, r) =>
        Math.sqrt(Math.abs(x - a) / r) + Math.sqrt(Math.abs(y - b) / r) < 1;
      const c =
        star(0.45, 0.54, 0.4) || star(0.77, 0.24, 0.135)
          ? [246, 255, 252, 255]
          : [
              Math.floor(80 + 55 * x),
              Math.floor(166 - 68 * y),
              231,
              Math.hypot(
                Math.max(Math.abs(x - 0.5) - 0.27, 0),
                Math.max(Math.abs(y - 0.5) - 0.27, 0),
              ) > 0.22
                ? 0
                : 255,
            ];
      d.push(...c);
    }
  }
  await writeFile(
    outDir + "/mark" + s + ".png",
    Buffer.concat([
      Buffer.from("89504e470d0a1a0a", "hex"),
      chunk(
        "IHDR",
        Buffer.concat([word(s), word(s), Buffer.from([8, 6, 0, 0, 0])]),
      ),
      chunk("IDAT", zlibSync(Uint8Array.from(d))),
      chunk("IEND", Buffer.alloc(0)),
    ]),
  );
}

const client =
  process.env.NAI_GOOGLE_CLIENT_ID ||
  (await readFile("google-client.local", "utf8").catch(() => "")).trim();
if (client) {
  if (!/^\d+-[a-z0-9-]+\.apps\.googleusercontent\.com$/i.test(client))
    throw Error("Invalid Google Chrome extension client ID");
  const path = outDir + "/manifest.json";
  const m = JSON.parse(await readFile(path, "utf8"));
  m.oauth2 = {
    client_id: client,
    scopes: ["https://www.googleapis.com/auth/drive.file"],
  };
  m.host_permissions.push("https://www.googleapis.com/*");
  await writeFile(path, JSON.stringify(m, null, 2));
}
