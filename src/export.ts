import { format } from "./wire.ts";

const encode = (s: string) => new TextEncoder().encode(s);
const decode = (b: Uint8Array) =>
  new TextDecoder("utf-8", { fatal: true }).decode(b);
const keys = [
  "Title",
  "Description",
  "Software",
  "Source",
  "Generation time",
  "Comment",
];
const invalid = (): never => {
  throw Error("无法还原带参数的 PNG，请使用 NovelAI 原生下载");
};

// NovelAI stores the export fields as JSON in TIFF ExifIFD.UserComment.
// Follow the two offsets only, never search compressed pixels for "seed".
function readExif(chunk: Uint8Array): Record<string, string> {
  const b =
    chunk[0] === 69 && decode(chunk.subarray(0, 6)) === "Exif\0\0"
      ? chunk.subarray(6)
      : chunk;
  const v = new DataView(b.buffer, b.byteOffset, b.length);
  const le = v.getUint16(0) === 0x4949;
  if ((!le && v.getUint16(0) !== 0x4d4d) || v.getUint16(2, le) !== 42)
    return invalid();
  const u16 = (i: number) => v.getUint16(i, le);
  const u32 = (i: number) => v.getUint32(i, le);
  function entry(offset: number, tag: number, type: number) {
    if (offset < 8 || offset + 2 > b.length) return invalid();
    const count = u16(offset);
    if (count > 1024 || offset + 2 + 12 * count > b.length) return invalid();
    for (let n = 0; n < count; n++) {
      const i = offset + 2 + 12 * n;
      if (u16(i) === tag && u16(i + 2) === type)
        return { size: u32(i + 4), offset: u32(i + 8) };
    }
    return invalid();
  }
  const child = entry(u32(4), 0x8769, 4);
  if (child.size !== 1) return invalid();
  const { offset, size } = entry(child.offset, 0x9286, 7);
  if (size < 9 || size > 2e6 || offset + size > b.length) return invalid();
  const text = b.subarray(offset, offset + size);
  const raw = decode(text)
    .replace(/^ASCII\0{3}/, "")
    .replace(/\0+$/, "");
  const fields = JSON.parse(raw);
  if (typeof fields?.Comment !== "string") return invalid();
  const params = JSON.parse(fields.Comment);
  if (!params || typeof params !== "object" || Array.isArray(params))
    return invalid();
  return fields;
}
export function metadata(b: Uint8Array) {
  if (format(b) !== "webp") return invalid();
  const v = new DataView(b.buffer, b.byteOffset, b.length);
  const end = v.getUint32(4, true) + 8;
  if (end > b.length) return invalid();
  for (let i = 12; i + 8 <= end;) {
    const n = v.getUint32(i + 4, true);
    if (n > end - i - 8) return invalid();
    if (v.getUint32(i) === 0x45584946)
      return readExif(b.subarray(i + 8, i + 8 + n));
    i += 8 + n + (n % 2);
  }
  return invalid();
}

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  return n;
});
function chunk(tag: string, data = new Uint8Array(0) as Uint8Array) {
  const out = new Uint8Array(data.length + 12);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(encode(tag), 4);
  out.set(data, 8);
  let crc = 0xffffffff;
  for (let i = 4; i < out.length - 4; i++)
    crc = (crc >>> 8) ^ crcTable[(crc ^ out[i]) & 255];
  view.setUint32(out.length - 4, ~crc);
  return out;
}
export async function encodePNG(
  width: number,
  height: number,
  rgba: Uint8Array,
  fields: Record<string, string>,
) {
  if (
    !width ||
    !height ||
    width * height > 24e6 ||
    rgba.length !== width * height * 4
  )
    return invalid();
  const header = new Uint8Array(13),
    v = new DataView(header.buffer);
  v.setUint32(0, width);
  v.setUint32(4, height);
  header.set([8, 6], 8);
  const parts = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
  ];
  for (const key of keys)
    if (typeof fields[key] === "string")
      parts.push(chunk("tEXt", encode(key + "\0" + fields[key])));
  const stride = 4 * width;
  const sub = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const src = y * stride,
      dst = src + y;
    sub[dst] = 1;
    for (let i = 0; i < stride; i++)
      sub[dst + i + 1] = rgba[src + i] - (i < 4 ? 0 : rgba[src + i - 4]);
  }
  const stream = new Blob([sub])
    .stream()
    .pipeThrough(new CompressionStream("deflate"));
  const data = new Uint8Array(await new Response(stream).arrayBuffer());
  parts.push(chunk("IDAT", data), chunk("IEND"));
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}
export async function exportPNG(b: Uint8Array) {
  if (format(b) === "png") return b;
  const fields = metadata(b);
  // Keep straight alpha. Canvas and forced format conversion can round RGB
  // for partially transparent pixels that carry the embedded generation data.
  const decoder = new ImageDecoder({
    data: b as Uint8Array<ArrayBuffer>,
    type: "image/webp",
    colorSpaceConversion: "none",
  });
  try {
    const { image } = await decoder.decode({ frameIndex: 0 });
    try {
      const { codedWidth: w, codedHeight: h, format: f } = image;
      if (!f || !["RGBA", "RGBX", "BGRA", "BGRX"].includes(f) || w * h > 24e6)
        return invalid();
      const px = new Uint8Array(w * h * 4);
      await image.copyTo(px, { layout: [{ offset: 0, stride: w * 4 }] });
      for (let i = 0; i < px.length; i += 4) {
        if (f[0] === "B") {
          const t = px[i];
          px[i] = px[i + 2];
          px[i + 2] = t;
        }
        if (f[3] === "X") px[i + 3] = 255;
      }
      return encodePNG(w, h, px, fields);
    } finally {
      image.close();
    }
  } finally {
    decoder.close();
  }
}
