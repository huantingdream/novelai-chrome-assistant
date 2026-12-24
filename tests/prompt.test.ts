import test from "node:test";
import assert from "node:assert/strict";
import { splitPrompt, orderedPrompt, moveTag, tagsOf } from "../src/prompt.ts";
import { blank, fromPage, editParts, snapshot, preset } from "../src/model.ts";
import { compose } from "../src/compose.ts";

test("style, artist and quality are independent and round-trip with original punctuation", () => {
  const prompt =
    "masterpiece,  lighthouse，watercolor,\nartist: Sky_Lake, {best_quality}, lighthouse";
  const p = fromPage({ ...blank(), prompt });
  assert.equal(p.values.style, "watercolor, artist: Sky_Lake");
  assert.equal(p.values.prompt, "lighthouse, lighthouse");
  assert.equal(p.values.quality, "masterpiece, {best_quality}");
  assert.ok(
    (["style", "prompt", "quality"] as const).every((k) => p.apply.includes(k)),
  );
  const saved = snapshot({ ...p, name: "Travel" });
  assert.equal(orderedPrompt(saved.values, saved.layout), prompt);
  assert.equal(compose(saved, blank()).output, prompt);
  assert.equal(compose({ ...saved, mode: "lock" }, blank()).output, prompt);
});
test("case, Chinese, emphasis, nested weights and artist groups retain spelling", () => {
  const orig =
    "水彩，1.25::artist: Example, artist: Other::, 山湖、[VERY aesthetic], {{masterpiece}}, (high quality:1.2), 超清";
  const a = splitPrompt(orig);
  assert.equal(a.style, "水彩, 1.25::artist: Example, artist: Other::");
  assert.equal(a.prompt, "山湖");
  assert.equal(
    a.quality,
    "[VERY aesthetic], {{masterpiece}}, (high quality:1.2), 超清",
  );
  assert.equal(orderedPrompt(a, a.layout), orig);
});
test("mixed groups, quoted text, random options and escaped delimiters stay whole", () => {
  const raw = String.raw`{watercolor, boat}, 1.5::masterpiece, fox::, ||blue, sky|red, silk||, "best quality, artist: Anne", red\,blue`;
  const a = splitPrompt(raw + ", very aesthetic");
  assert.equal(a.prompt, raw);
  assert.equal(a.style, "");
  assert.equal(a.quality, "very aesthetic");
  assert.equal(tagsOf(a.prompt).length, 5);
});
test("no partial matches in prose, names or incomplete syntax", () => {
  for (const prompt of [
    "I painted watercolor flowers, high quality paper, artist at work",
    "two   boats，snow\n rock",
    "artist:me, ||a,b",
    "1.3::watercolor, hero, highres",
    "{highres, tree",
    "watercolor, dog]",
    "",
    "an artist: test, simple background",
  ]) {
    assert.deepEqual(splitPrompt(prompt), { prompt, style: "", quality: "" });
  }
});
test("negative, character and native presets remain separate; unselected text cannot leak", () => {
  const role = {
    name: "A",
    prompt: "watercolor",
    negative: "masterpiece",
    x: 20,
    y: 50,
  };
  const data = {
    ...blank(),
    prompt: "masterpiece, portrait, artist: private_tag",
    roles: [role],
    negative: "best quality",
    qualityMode: "Heavy",
  };
  const p = fromPage(data);
  assert.deepEqual(p.values.roles, [role]);
  assert.equal(p.values.negative, data.negative);
  assert.equal(p.values.qualityMode, "Heavy");
  assert.equal(data.prompt, "masterpiece, portrait, artist: private_tag");
  const clean = snapshot({ ...p, name: "mask", saved: ["quality", "prompt"] });
  assert.equal(clean.layout, undefined);
  assert.equal(JSON.stringify(clean).includes("private_tag"), false);
  assert.equal(clean.values.negative, "");
  assert.ok(!preset.safeParse({ ...clean, layout: "private_tag" }).success);
  assert.equal(compose(clean, blank()).output, "portrait,\nmasterpiece");
});
test("manual reclassification enables a new field, moves exactly one occurrence and previews edits", () => {
  const p = fromPage({
    ...blank(),
    prompt: "custom ink, island, custom ink, highres",
  });
  const moved = editParts(p, moveTag(p.values, "prompt", 2, "style"));
  assert.equal(moved.layout, undefined);
  assert.equal(moved.values.prompt, "custom ink, island");
  assert.equal(moved.values.style, "custom ink");
  assert.ok(moved.saved.includes("style") && moved.apply.includes("style"));
  assert.equal(
    compose(moved, blank()).output,
    "custom ink,\ncustom ink, island,\nhighres",
  );
  const edited = editParts(moved, { style: "pixel art" });
  assert.equal(
    compose(edited, blank()).output,
    "pixel art,\ncustom ink, island,\nhighres",
  );
  assert.equal(orderedPrompt(edited.values, p.layout), undefined);
});
test("applying the original twice, partial switches and fixed-plus-free prompts stay stable", () => {
  const prompt = "best quality, fox, watercolor";
  const p = fromPage({ ...blank(), prompt });
  const first = compose(p, blank());
  assert.equal(compose(p, { ...blank(), prompt }, first).output, prompt);
  const next = fromPage({ ...blank(), prompt: "ink painting, train" });
  assert.equal(
    compose({ ...next, apply: ["style"] }, { ...blank(), prompt }, first)
      .output,
    "ink painting,\nfox,\nbest quality",
  );
  const combine = { ...p, mode: "combine" as const };
  assert.equal(
    compose(combine, { ...blank(), prompt }).output,
    "watercolor,\nfox,\nbest quality",
  );
  assert.equal(
    compose(combine, { ...blank(), prompt: "rain" }).output,
    "watercolor,\nfox,\nrain,\nbest quality",
  );
});
