import test from "node:test";
import assert from "node:assert/strict";
import { pathFor, suffix, retryDelay } from "../src/paths.ts";
import { defaultArchive } from "../src/model.ts";
test("stable path, ordinal, original format and suffix", () => {
  const p = pathFor(
    defaultArchive(),
    new Date(2025, 1, 3, 2, 3, 4).getTime(),
    "sky",
    "batch",
    3,
    0,
    "webp",
  );
  assert.equal(p, "2025-02-03/sky/020304_seed0_04.webp");
  assert.equal(suffix(p, 2), "2025-02-03/sky/020304_seed0_04_2.webp");
});
test("invalid directories never escape target", () => {
  const p = pathFor(
    { ...defaultArchive(), dir: "../{preset}/.." },
    0,
    "../:x",
    "id",
    0,
    undefined,
    "png",
  );
  assert.ok(!p.includes("..") && !p.includes(":") && p.endsWith(".png"));
  assert.equal(retryDelay(20), 3600000);
});
