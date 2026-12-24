import test from "node:test";
import assert from "node:assert/strict";
import {
  buildPresetBlocks,
  buildSnippetSpecs,
  composeBlocksText,
  makeBlock,
  mergeImportedBlocks,
  moveBlock,
  reconcileBlocks,
  removeBlock,
  replaceBlockWithSnippet,
  replacementCandidates,
  resetBlockWeight,
  stepBlockWeight,
  toggleMuteBlock,
  updateBlockMeta,
  updateBlockText,
  type LibrarySnippet,
} from "../src/page-blocks.ts";
import { fresh } from "../src/model.ts";
import { freshSnippet } from "../src/snippets.ts";

const lib: LibrarySnippet[] = [
  {
    id: "s-style-1",
    name: "淡彩",
    category: "画风",
    subgroup: "水彩",
    target: "positive",
    content: "watercolor, soft lighting",
  },
  {
    id: "s-style-2",
    name: "厚涂",
    category: "画风",
    subgroup: "油画",
    target: "positive",
    content: "impasto, painterly",
  },
  {
    id: "s-style-3",
    name: "湿画水彩",
    category: "画风",
    subgroup: "水彩",
    target: "positive",
    content: "wet watercolor, paper texture",
  },
  {
    id: "s-hair",
    name: "银发",
    category: "外观",
    subgroup: "发型",
    target: "positive",
    content: "silver hair",
  },
];

test("composeBlocksText handles weights, mute toggling, reordering, text editing, and deletion", () => {
  let blocks = [
    makeBlock({
      kind: "snippet",
      label: "淡彩",
      category: "画风",
      subgroup: "水彩",
      snippetId: "s-style-1",
      sourceText: "watercolor, soft lighting",
    }),
    makeBlock({
      kind: "snippet",
      label: "银发",
      category: "外观",
      subgroup: "发型",
      snippetId: "s-hair",
      sourceText: "silver hair",
      weight: 1.2,
    }),
  ];
  assert.equal(
    composeBlocksText(blocks),
    "watercolor, soft lighting,\n1.2::silver hair::",
  );

  // Mute second block removes it from live text while keeping it in state
  blocks = toggleMuteBlock(blocks, blocks[1].id);
  assert.equal(composeBlocksText(blocks), "watercolor, soft lighting");
  assert.equal(blocks.length, 2);

  // Unmute & adjust weight
  blocks = toggleMuteBlock(blocks, blocks[1].id);
  blocks = stepBlockWeight(blocks, blocks[0].id, 0.1);
  assert.equal(
    composeBlocksText(blocks),
    "1.1::watercolor, soft lighting::,\n1.2::silver hair::",
  );
  blocks = resetBlockWeight(blocks, blocks[0].id);

  // Reorder blocks
  blocks = moveBlock(blocks, blocks[1].id, 0);
  assert.equal(
    composeBlocksText(blocks),
    "1.2::silver hair::,\nwatercolor, soft lighting",
  );

  // Edit title/note metadata (must never leak into composed prompt text)
  blocks = updateBlockMeta(blocks, blocks[0].id, {
    label: "主角色头发",
    note: "保持银发长发质感",
  });
  assert.equal(blocks[0].label, "主角色头发");
  assert.equal(blocks[0].note, "保持银发长发质感");
  assert.equal(
    composeBlocksText(blocks),
    "1.2::silver hair::,\nwatercolor, soft lighting",
  );

  // Edit & replace & remove
  blocks = updateBlockText(blocks, blocks[0].id, "long silver hair");
  assert.equal(
    composeBlocksText(blocks),
    "1.2::long silver hair::,\nwatercolor, soft lighting",
  );
  blocks = replaceBlockWithSnippet(blocks, blocks[1].id, lib[2]);
  assert.equal(blocks[1].label, "湿画水彩");
  assert.equal(
    composeBlocksText(blocks),
    "1.2::long silver hair::,\nwet watercolor, paper texture",
  );
  blocks = removeBlock(blocks, blocks[0].id);
  assert.equal(composeBlocksText(blocks), "wet watercolor, paper texture");
});

test("reconcileBlocks auto-recognizes weighted library snippets, preserves user freehand text and muted blocks", () => {
  const existing = [
    {
      ...makeBlock({
        kind: "snippet",
        label: "厚涂",
        category: "画风",
        snippetId: "s-style-2",
        sourceText: "impasto, painterly",
      }),
      muted: true,
    },
  ];
  const live =
    "1.2::watercolor, soft lighting::,\nmy custom forest,\nsilver hair";
  const next = reconcileBlocks(live, existing, lib, "positive");
  assert.equal(next.length, 4);
  assert.equal(next[0].label, "厚涂");
  assert.equal(next[0].muted, true);
  assert.equal(next[1].label, "淡彩");
  assert.equal(next[1].weight, 1.2);
  assert.equal(next[1].kind, "snippet");
  assert.equal(next[2].kind, "custom");
  assert.equal(next[2].sourceText, "my custom forest");
  assert.equal(next[3].label, "银发");
  assert.equal(next[3].kind, "snippet");

  // Re-reconciling unchanged or lightly edited text reuses custom block IDs & notes (no UUID churn)
  const annotated = updateBlockMeta(next, next[2].id, {
    label: "背景",
    note: "森林氛围",
  });
  const stable = reconcileBlocks(
    live + ",\nextra moon",
    annotated,
    lib,
    "positive",
  );
  assert.equal(stable[2].id, annotated[2].id);
  assert.equal(stable[2].label, "背景");
  assert.equal(stable[2].note, "森林氛围");

  // Consecutive unrecognized freehand lines coalesce into a single custom block
  const multiFree = reconcileBlocks(
    "draft line 1,\ndraft line 2,\ndraft line 3",
    [],
    lib,
    "positive",
  );
  assert.equal(multiFree.length, 1);
  assert.equal(multiFree[0].kind, "custom");
  assert.equal(
    multiFree[0].sourceText,
    "draft line 1,\ndraft line 2,\ndraft line 3",
  );

  // Multi-line snippet (even weighted) stays a single recognized block
  const multiLib: LibrarySnippet[] = [
    ...lib,
    {
      id: "s-multi",
      name: "组合长词",
      category: "场景",
      target: "positive",
      content: "golden sunset,\nreflection on ocean",
    },
  ];
  const recognizedMulti = reconcileBlocks(
    "1.2::golden sunset,\nreflection on ocean::",
    [],
    multiLib,
    "positive",
  );
  assert.equal(recognizedMulti.length, 1);
  assert.equal(recognizedMulti[0].label, "组合长词");
  assert.equal(recognizedMulti[0].weight, 1.2);
});

test("replacementCandidates prioritizes same subgroup, then same category, excluding current snippet", () => {
  const block = makeBlock({
    kind: "snippet",
    label: "淡彩",
    category: "画风",
    subgroup: "水彩",
    snippetId: "s-style-1",
    sourceText: "watercolor, soft lighting",
  });
  const cands = replacementCandidates(block, lib, "positive");
  assert.deepEqual(
    cands.map((c) => c.name),
    ["湿画水彩", "厚涂"],
  );
});

test("buildPresetBlocks, buildSnippetSpecs, and mergeImportedBlocks preserve structure and drafts", () => {
  const p = fresh({
    prompt: "lighthouse",
    style: "watercolor",
    quality: "best quality",
    negative: "lowres",
    model: "",
    width: "",
    height: "",
    steps: "",
    guidance: "",
    sampler: "",
    seed: "",
    qualityMode: "",
    ucMode: "",
    roles: [
      { name: "Aria", prompt: "1girl", negative: "blurry", x: 50, y: 50 },
    ],
    custom: false,
  });
  p.name = "海岸";
  const pb = buildPresetBlocks(p);
  assert.equal(pb.positive?.length, 3);
  assert.equal(pb.positive?.[0].label, "海岸 · 画风");
  assert.equal(pb.negative?.[0].label, "海岸 · 负面词");
  assert.equal(pb.roles?.[0].positive?.[0].label, "海岸 · Aria");

  const sn = {
    ...freshSnippet("外观", "positive", undefined, "发型"),
    name: "银发",
    content: "silver hair",
  };
  const specs = buildSnippetSpecs([sn], { [sn.id]: 1.3 });
  const merged = mergeImportedBlocks(
    "keep my draft",
    [],
    specs.positive,
    "append",
    lib,
    "positive",
  );
  assert.equal(merged.length, 2);
  assert.equal(merged[0].kind, "custom");
  assert.equal(merged[0].sourceText, "keep my draft");
  assert.equal(merged[1].label, "银发");
  assert.equal(merged[1].weight, 1.3);
  assert.equal(composeBlocksText(merged), "keep my draft,\n1.3::silver hair::");
});
