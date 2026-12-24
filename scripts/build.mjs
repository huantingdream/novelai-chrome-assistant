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
// Draw a NovelAI-inspired midnight-indigo (#13152c) & cream-yellow (#f5f3c2)
// quill + canvas/prompt-tag icon via supersampled SDF. No external assets.
function word(n) {
  let b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}
function chunk(tag, data) {
  const b = Buffer.concat([Buffer.from(tag), data]);
  return Buffer.concat([word(data.length), b, word(crc32(b))]);
}
const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
const mix = (a, b, t) => a + (b - a) * t;
function sdRoundBox(x, y, cx, cy, hw, hh, r) {
  const dx = Math.abs(x - cx) - (hw - r);
  const dy = Math.abs(y - cy) - (hh - r);
  return (
    Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) +
    Math.min(Math.max(dx, dy), 0) -
    r
  );
}
function sdCapsule(x, y, ax, ay, bx, by, r0, r1 = r0) {
  const pax = x - ax,
    pay = y - ay;
  const bax = bx - ax,
    bay = by - ay;
  const h = clamp((pax * bax + pay * bay) / (bax * bax + bay * bay));
  const r = mix(r0, r1, h);
  return Math.hypot(pax - bax * h, pay - bay * h) - r;
}
function blend(dst, r, g, b, a) {
  if (a <= 0) return;
  const inv = 1 - a;
  dst[0] = r * a + dst[0] * inv;
  dst[1] = g * a + dst[1] * inv;
  dst[2] = b * a + dst[2] * inv;
  dst[3] = a + dst[3] * inv;
}

// Signed distance to a sleek NovelAI-style quill silhouette in local (u, v) space:
// u in [0, 1] runs from nib tip (0) to feather tip (1); v is perpendicular offset.
function sdQuill(x, y) {
  const tx = 0.25,
    ty = 0.72;
  const ex = 0.81,
    ey = 0.18;
  const dx = ex - tx,
    dy = ey - ty;
  const len = Math.hypot(dx, dy);
  const ux = dx / len,
    uy = dy / len;
  // Normal pointing toward top-left of the diagonal axis
  const nx = uy,
    ny = -ux;
  const px = x - tx,
    py = y - ty;
  const u = (px * ux + py * uy) / len;
  // Gentle organic S-curve along the quill spine
  const bend = Math.sin(clamp(u) * Math.PI) * 0.032;
  const v = (px * nx + py * ny) / len - bend;

  // Slender calligraphy stem / nib at bottom-left (u in [0, 0.30])
  const stemD = sdCapsule(u, v, 0.0, 0.0, 0.31, 0.0, 0.011, 0.032) * len;

  // Feather vane envelope (u in [0.18, 1.0])
  let vaneD = 1;
  if (u > 0.12 && u < 1.06) {
    const t = clamp((u - 0.18) / 0.82, 0, 1);
    // Asymmetric sleek plume: fuller upper-left edge, sculpted lower-right edge, graceful pointed tip
    const arch = Math.pow(Math.sin(t * Math.PI), 0.78);
    const wTop = 0.22 * arch * (0.68 + 0.42 * t);
    const wBot = 0.175 * arch * (0.88 + 0.16 * (1 - t));
    const dVert = Math.max(v - wTop, -wBot - v);
    const dEnd = Math.max(0.18 - u, u - 1.0);
    vaneD = Math.max(dVert, dEnd) * len;

    // Two signature tapered feather notches on the lower-right vane
    const n1 = sdCapsule(u, v, 0.47, -0.045, 0.56, -0.23, 0.008, 0.028) * len;
    const n2 = sdCapsule(u, v, 0.7, -0.035, 0.81, -0.2, 0.007, 0.025) * len;
    vaneD = Math.max(vaneD, -n1, -n2);
  }

  let bodyD = Math.min(stemD, vaneD);

  // Inner quill spine slit (cleanly carved inside the plume, leaving the nib stem solid)
  const spineD = sdCapsule(u, v, 0.21, 0.0, 0.78, 0.006, 0.011, 0.005) * len;
  bodyD = Math.max(bodyD, -spineD);

  return { d: bodyD, u, v };
}

function sampleIcon(x, y, size) {
  const aa = 1 / (size * 2.2);
  const cov = (d) => clamp(0.5 - d / aa);
  const out = [0, 0, 0, 0];

  // 1. NovelAI Midnight Indigo rounded tile (#13152c -> #1d2042)
  const tileD = sdRoundBox(x, y, 0.5, 0.5, 0.465, 0.465, 0.22);
  const tileA = cov(tileD);
  if (tileA > 0) {
    const t = clamp((x * 0.35 + y * 0.85) * 0.95);
    let br = mix(31, 18, t);
    let bg = mix(34, 20, t);
    let bb = mix(68, 43, t);
    // Subtle warm cream-indigo studio vignette from top-right
    const glow = Math.max(0, 1 - Math.hypot(x - 0.74, y - 0.24) * 1.4);
    br += glow * 28;
    bg += glow * 27;
    bb += glow * 32;
    // Delicate NovelAI cream-tinted inner border
    const rim = clamp(1 - Math.abs(tileD + 0.016) / 0.018) * 0.24;
    br = mix(br, 245, rim);
    bg = mix(bg, 243, rim);
    bb = mix(bb, 194, rim);
    blend(out, br, bg, bb, tileA);
  }

  // 2. Minimalist rounded canvas viewfinder brackets (cleanly framing without touching pills)
  const brkR = size <= 16 ? 0.016 : 0.012;
  // Top-left bracket: vertical + corner arc + horizontal
  const tlCorner = Math.min(
    sdCapsule(x, y, 0.155, 0.37, 0.155, 0.235, brkR),
    sdCapsule(x, y, 0.235, 0.155, 0.37, 0.155, brkR),
    x < 0.235 && y < 0.235
      ? Math.abs(Math.hypot(x - 0.235, y - 0.235) - 0.08) - brkR
      : 1,
  );
  // Bottom-right bracket
  const brCorner = Math.min(
    sdCapsule(x, y, 0.845, 0.63, 0.845, 0.765, brkR),
    sdCapsule(x, y, 0.765, 0.845, 0.63, 0.845, brkR),
    x > 0.765 && y > 0.765
      ? Math.abs(Math.hypot(x - 0.765, y - 0.765) - 0.08) - brkR
      : 1,
  );
  const frameA = cov(Math.min(tlCorner, brCorner)) * tileA * 0.65;
  if (frameA > 0) blend(out, 134, 144, 212, frameA);

  // 3. Minimal prompt tag pills (representing structured prompt & snippet management)
  const pillR = size <= 16 ? 0.036 : 0.027;
  // Bottom row: soft lavender-blue pill + NovelAI cream-yellow accent pill (well clear of brackets)
  const tag1A = cov(sdCapsule(x, y, 0.21, 0.765, 0.42, 0.765, pillR)) * tileA;
  if (tag1A > 0) blend(out, 148, 158, 232, tag1A * 0.92);
  const tag2A = cov(sdCapsule(x, y, 0.515, 0.765, 0.64, 0.765, pillR)) * tileA;
  if (tag2A > 0) blend(out, 245, 243, 194, tag2A * 0.9);
  // Subtle upper-left micro prompt tag pills (hidden at 16px to stay ultra clean)
  if (size >= 32) {
    const tag3A = cov(sdCapsule(x, y, 0.24, 0.275, 0.36, 0.275, 0.022)) * tileA;
    if (tag3A > 0) blend(out, 130, 142, 212, tag3A * 0.68);
    const tag4A = cov(sdCapsule(x, y, 0.24, 0.355, 0.32, 0.355, 0.022)) * tileA;
    if (tag4A > 0) blend(out, 130, 142, 212, tag4A * 0.44);
  }

  // 4. NovelAI signature Cream-Yellow Quill (#f5f3c2) with subtle warm gold depth
  const qSh = sdQuill(x - 0.015, y - 0.024);
  const qShA = clamp(1 - (qSh.d + 0.004) / 0.065) * 0.38 * tileA;
  if (qShA > 0) blend(out, 6, 7, 18, qShA);

  const q = sdQuill(x, y);
  const qA = cov(q.d) * tileA;
  if (qA > 0) {
    const qt = clamp(q.u);
    const qr = mix(255, 242, qt);
    const qg = mix(252, 237, qt);
    const qb = mix(220, 178, qt);
    blend(out, qr, qg, qb, qA);
  }

  return out;
}

for (const s of [16, 32, 48, 128]) {
  const ss = s <= 32 ? 4 : 3;
  const d = [];
  for (let j = 0; j < s; j++) {
    d.push(0);
    for (let i = 0; i < s; i++) {
      let r = 0,
        g = 0,
        b = 0,
        a = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const px = (i + (sx + 0.5) / ss) / s;
          const py = (j + (sy + 0.5) / ss) / s;
          const c = sampleIcon(px, py, s);
          r += c[0] * c[3];
          g += c[1] * c[3];
          b += c[2] * c[3];
          a += c[3];
        }
      }
      const n = ss * ss;
      const alpha = a / n;
      if (alpha > 1e-4) {
        d.push(
          Math.round(clamp(r / a, 0, 255)),
          Math.round(clamp(g / a, 0, 255)),
          Math.round(clamp(b / a, 0, 255)),
          Math.round(clamp(alpha * 255, 0, 255)),
        );
      } else {
        d.push(0, 0, 0, 0);
      }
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

const portable =
  process.env.NAI_PORTABLE === "1"
    ? JSON.parse(await readFile("google-portable.local", "utf8"))
    : undefined;
if (
  portable &&
  (!portable.client_id ||
    !/^([A-Za-z0-9+/]{4}){20,}(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(
      portable.key,
    ))
)
  throw Error("Invalid portable Chrome configuration");
const client =
  portable?.client_id ||
  process.env.NAI_GOOGLE_CLIENT_ID ||
  (await readFile("google-client.local", "utf8").catch(() => "")).trim();
if (client) {
  if (!/^\d+-[a-z0-9-]+\.apps\.googleusercontent\.com$/i.test(client))
    throw Error("Invalid Google Chrome extension client ID");
  const path = outDir + "/manifest.json";
  const m = JSON.parse(await readFile(path, "utf8"));
  if (portable) m.key = portable.key;
  m.oauth2 = {
    client_id: client,
    scopes: ["https://www.googleapis.com/auth/drive.file"],
  };
  m.host_permissions.push("https://www.googleapis.com/*");
  await writeFile(path, JSON.stringify(m, null, 2));
}
