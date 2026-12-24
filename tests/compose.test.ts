import { test } from "node:test";
import assert from "node:assert/strict";
import { fresh, blank, snapshot, change, relation } from "../src/model.ts";
import { compose } from "../src/compose.ts";
test("style only, then edit subject without duplicating fixed text", () => {
  const form = blank();
  form.prompt = "fox";
  const p = fresh({
    ...blank(),
    style: "watercolor",
    quality: "best",
    prompt: "discard",
  });
  p.apply = ["style", "quality"];
  let r = compose(p, form);
  assert.equal(r.output, "watercolor,\nfox,\nbest");
  for (let i = 0; i < 3; i++) r = compose(p, { ...form, prompt: r.output }, r);
  assert.equal(r.output, "watercolor,\nfox,\nbest");
  assert.equal(
    compose(p, { ...form, prompt: r.output.replace("fox", "cat") }, r).output,
    "watercolor,\ncat,\nbest",
  );
  // Compatible with legacy single-line ", " text already present on page
  assert.equal(
    compose(p, { ...form, prompt: "watercolor, wolf, best" }, r).output,
    "watercolor,\nwolf,\nbest",
  );
  // Extra blank lines / nbsp from prior ProseMirror edits never snowball
  assert.equal(
    compose(
      p,
      { ...form, prompt: "watercolor,\n\n\n  wolf\u00a0  \n\n\nbest" },
      r,
    ).output,
    "watercolor,\nwolf,\nbest",
  );
});
test("template preserves prompt syntax and places each part on a new line", () => {
  const p = fresh({ ...blank(), prompt: "art, {subject}, light" });
  p.mode = "combine";
  assert.equal(
    compose(p, { ...blank(), prompt: "||blue|red||" }).output,
    "art,\n||blue|red||,\nlight",
  );
});
test("unchecked fields are removed from saved data, and pinned/group are normalized", () => {
  const p = fresh({ ...blank(), negative: "private", seed: "11" });
  p.name = "T";
  p.saved = ["seed"];
  p.pinned = false;
  p.group = "   ";
  const s = snapshot(p);
  assert.deepEqual(s.apply, ["seed"]);
  assert.equal(s.values.negative, "");
  assert.equal("pinned" in s, false);
  assert.equal("group" in s, false);
  const grouped = snapshot({ ...p, pinned: true, group: " 日常画风 " });
  assert.equal(grouped.pinned, true);
  assert.equal(grouped.group, "日常画风");
  assert.equal(relation(change(p), change(p)), "conflict");
});

test("switching only style preserves existing quality and subject", () => {
  const a = fresh({ ...blank(), prompt: "cat", style: "oil", quality: "best" });
  const first = compose(a, blank());
  const b = fresh({ ...blank(), style: "ink" });
  b.apply = ["style"];
  assert.equal(
    compose(b, { ...blank(), prompt: first.output }, first).output,
    "ink,\ncat,\nbest",
  );
});
