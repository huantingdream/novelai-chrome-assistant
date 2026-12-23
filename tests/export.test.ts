import { test } from "node:test";
import assert from "node:assert/strict";
import { crc32, inflateSync } from "node:zlib";
import { metadata, encodePNG, exportPNG } from "../src/export.ts";
import { seed } from "../src/wire.ts";
function fixture(le: boolean) {
  const fields = {
    Title: "Image",
    Description: "日出",
    Comment: JSON.stringify({ prompt: "山湖", seed: 42, steps: 22 }),
  };
  const comment = Buffer.from("ASCII\0\0\0" + JSON.stringify(fields) + "\0");
  const size = comment.length + 44;
  const bytes = Buffer.alloc(20 + size + (size % 2));
  bytes.write("RIFF");
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write("WEBPEXIF", 8);
  bytes.writeUInt32LE(size, 16);
  const v = new DataView(bytes.buffer, bytes.byteOffset + 20);
  v.setUint16(0, le ? 0x4949 : 0x4d4d);
  v.setUint16(2, 42, le);
  v.setUint32(4, 8, le);
  for (const [i, tag, type, length, ptr] of [
    [8, 0x8769, 4, 1, 26],
    [26, 0x9286, 7, comment.length, 44],
  ]) {
    v.setUint16(i, 1, le);
    v.setUint16(i + 2, tag, le);
    v.setUint16(i + 4, type, le);
    v.setUint32(i + 6, length, le);
    v.setUint32(i + 10, ptr, le);
  }
  bytes.set(comment, 64);
  return { bytes, fields };
}
test("WebP EXIF nested parameters are preserved in both byte orders", () => {
  for (const le of [true, false]) {
    const { bytes, fields } = fixture(le);
    assert.deepEqual(metadata(bytes), fields);
    assert.throws(() => metadata(bytes.subarray(0, -2)));
    bytes.writeUInt32BE(0xffffffff, 20 + 26 + 10);
    assert.throws(() => metadata(bytes));
  }
});
test("PNG export preserves color, alpha bits, Unicode prompts, chunk CRC and seed", async () => {
  const { fields } = fixture(false);
  const pixels = Uint8Array.of(0, 128, 255, 254, 222, 95, 8, 255);
  const png = await encodePNG(2, 1, pixels, fields);
  assert.equal(await exportPNG(png), png);
  assert.equal(seed(png), 42);
  const p = Buffer.from(png);
  const tags: Record<string, string> = {};
  for (let i = 8; i + 12 <= png.length;) {
    const n = p.readUInt32BE(i);
    const type = p.toString("ascii", i + 4, i + 8);
    assert.equal(
      crc32(p.subarray(i + 4, i + 8 + n)),
      p.readUInt32BE(i + 8 + n),
    );
    const payload = p.subarray(i + 8, i + 8 + n);
    if (type === "tEXt") {
      const [key, value] = payload.toString().split("\0");
      tags[key] = value;
    }
    if (type === "IDAT") {
      const row = inflateSync(payload);
      assert.equal(row[0], 1);
      for (let j = 5; j < row.length; j++) row[j] += row[j - 4];
      assert.deepEqual([...row.subarray(1)], [...pixels]);
    }
    i += 12 + n;
  }
  assert.deepEqual(tags, fields);
});
test("unknown inputs never get a fake PNG extension", async () => {
  await assert.rejects(exportPNG(Buffer.from("Not an image")));
  await assert.rejects(exportPNG(Buffer.from("RIFF\x04\0\0\0WEBP")));
});
