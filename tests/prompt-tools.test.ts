import test from "node:test";
import assert from "node:assert/strict";
import {
  applyWeight,
  cleanAndDedupePrompt,
  lintPrompt,
  splitTopLevelTags,
  stepSelectionWeight,
  wrapChoice,
} from "../src/prompt-tools.ts";

test("applyWeight and stepSelectionWeight adjust NovelAI numeric weights and unwrap at 1.0", () => {
  assert.equal(applyWeight("silver hair", 1.2), "1.2::silver hair::");
  assert.equal(applyWeight("1.2::silver hair::", 0.85), "0.85::silver hair::");
  assert.equal(applyWeight("1.2::silver hair::", 1), "silver hair");
  assert.equal(
    stepSelectionWeight("  watercolor  ", 0.1),
    "  1.1::watercolor::  ",
  );
  assert.equal(stepSelectionWeight("1.1::watercolor::", -0.1), "watercolor");
  assert.equal(
    stepSelectionWeight("1.0::watercolor::", -0.1),
    "0.9::watercolor::",
  );
  assert.equal(stepSelectionWeight("0.1::dim::", -0.5), "0.1::dim::");
});

test("wrapChoice builds random option syntax cleanly", () => {
  assert.equal(wrapChoice("day, night, dusk"), "||day|night|dusk||");
  assert.equal(wrapChoice("||day|night||"), "||day|night||");
  assert.equal(wrapChoice(""), "||option1|option2||");
});

test("splitTopLevelTags and cleanAndDedupePrompt preserve nested groups and remove duplicates", () => {
  const raw =
    "  watercolor , 1.2::artist: Foo, soft light:: , ||day|night|| , WATERCOLOR , {best quality}\n" +
    "silver hair,, silver hair , soft light ";
  const tags = splitTopLevelTags(raw);
  assert.equal(tags.length, 8);
  assert.equal(tags[1], "1.2::artist: Foo, soft light::");
  assert.equal(tags[2], "||day|night||");
  assert.equal(
    cleanAndDedupePrompt(raw),
    "watercolor, 1.2::artist: Foo, soft light::, ||day|night||, {best quality},\nsilver hair, soft light",
  );
});

test("lintPrompt reports unbalanced brackets, braces, weight and choice delimiters", () => {
  const ok = lintPrompt("1.2::watercolor::, {soft light}, ||day|night||");
  assert.deepEqual(ok.warnings, []);
  assert.equal(ok.tags, 3);

  const bad = lintPrompt("1.2::watercolor, {soft light, [dim, ||day|night");
  assert.equal(bad.warnings.length, 4);
  assert.ok(bad.warnings.some((w) => w.includes("}")));
  assert.ok(bad.warnings.some((w) => w.includes("]")));
  assert.ok(bad.warnings.some((w) => w.includes("::")));
  assert.ok(bad.warnings.some((w) => w.includes("||")));
});
