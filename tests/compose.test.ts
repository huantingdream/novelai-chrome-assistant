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
  assert.equal(r.output, "watercolor, fox, best");
  for (let i = 0; i < 3; i++) r = compose(p, { ...form, prompt: r.output }, r);
  assert.equal(r.output, "watercolor, fox, best");
  assert.equal(
    compose(p, { ...form, prompt: r.output.replace("fox", "cat") }, r).output,
    "watercolor, cat, best",
  );
});
test("template preserves prompt syntax", () => {
  const p = fresh({ ...blank(), prompt: "art, {subject}, light" });
  p.mode = "combine";
  assert.equal(
    compose(p, { ...blank(), prompt: "||blue|red||" }).output,
    "art, ||blue|red||, light",
  );
});
test("unchecked fields are removed from saved data, not just hidden", () => {
  const p = fresh({ ...blank(), negative: "private", seed: "11" });
  p.name = "T";
  p.saved = ["seed"];
  const s = snapshot(p);
  assert.deepEqual(s.apply, ["seed"]);
  assert.equal(s.values.negative, "");
  assert.equal(relation(change(p), change(p)), "conflict");
});

test("switching only style preserves existing quality and subject", () => {
  const a = fresh({ ...blank(), prompt: "cat", style: "oil", quality: "best" });
  const first = compose(a, blank());
  const b = fresh({ ...blank(), style: "ink" });
  b.apply = ["style"];
  assert.equal(
    compose(b, { ...blank(), prompt: first.output }, first).output,
    "ink, cat, best",
  );
});
