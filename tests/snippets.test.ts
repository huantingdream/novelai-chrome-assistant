import test from "node:test";
import assert from "node:assert/strict";
import {
  allCategories,
  assembleSnippets,
  freshSnippet,
  mergePromptText,
  normalizePromptLines,
  presetFromAssembly,
  sanitizeSnippet,
  subgroupsForCategory,
} from "../src/snippets.ts";
import { defaults, change, type Snippet } from "../src/model.ts";
import {
  saveSnippet,
  saveSnippetCategories,
  renameSnippetCategory,
  renameSnippetSubgroup,
  removeSnippetSubgroup,
  type User,
} from "../src/db.ts";
import { merge, resolveVersion } from "../src/merge.ts";
import { syncData, redactSnippet } from "../src/drive-data.ts";
import { backup, readBackup, prepareImport } from "../src/transfer.ts";

const owner = "b".repeat(32);

function makeUser(snippets: Snippet[] = []): User {
  return {
    owner,
    settings: defaults(),
    items: [],
    snippets,
    selected: "",
    meter: {},
    info: "",
    alerts: [],
  };
}

function makeSnippet(
  name: string,
  category: string,
  content: string,
  target:
    "positive" | "negative" | "character" | "characterNegative" = "positive",
): Snippet {
  return {
    ...freshSnippet(category, target),
    name,
    content,
  };
}

test("multi-select assembly keeps order, splits targets, and starts each fragment on a new line", () => {
  const style = makeSnippet("水彩", "画风", " watercolor, painterly, ");
  const angle = makeSnippet("俯视", "视角", ", from above, dynamic angle");
  const hair = makeSnippet("银发", "外貌", "silver hair");
  const eyes = makeSnippet("红瞳", "外貌", "red eyes");
  const uc = makeSnippet(
    "通用负面",
    "反向词",
    "lowres, bad hands,",
    "negative",
  );
  const all = [style, angle, hair, eyes, uc];

  const first = assembleSnippets(
    [style.id, hair.id, eyes.id, angle.id, uc.id],
    all,
  );
  assert.equal(
    first.positive,
    "watercolor, painterly,\nsilver hair,\nred eyes,\nfrom above, dynamic angle",
  );
  assert.equal(first.negative, "lowres, bad hands");

  // Reordering changes final prompt order
  const reordered = assembleSnippets([angle.id, style.id], all);
  assert.equal(
    reordered.positive,
    "from above, dynamic angle,\nwatercolor, painterly",
  );
  assert.equal(reordered.negative, "");
});

test("mergePromptText appends on next line and collapses repeated blank lines or nbsp", () => {
  assert.equal(
    mergePromptText("existing draft", "", "replace"),
    "existing draft",
  );
  assert.equal(
    mergePromptText("existing draft", "watercolor", "replace"),
    "watercolor",
  );
  assert.equal(
    mergePromptText("existing draft, ", "from above, ", "append"),
    "existing draft,\nfrom above",
  );
  assert.equal(mergePromptText("", "silver hair", "append"), "silver hair");

  // Repeated appends with polluted blank lines / spaces never snowball
  let text = "line1,  \n\n\n  \u00a0line2  \n\n";
  text = mergePromptText(text, "line3,", "append");
  assert.equal(text, "line1,\nline2,\nline3");
  text = mergePromptText(text + "\n\n\n", "  line4  ", "append");
  assert.equal(text, "line1,\nline2,\nline3,\nline4");
  assert.equal(
    normalizePromptLines("a,\r\n\r\n  b \u00a0\r\n\r\nc"),
    "a,\nb\nc",
  );
});

test("presetFromAssembly routes style, quality, prompt, negative, and character prompts cleanly", () => {
  const style = makeSnippet("厚涂", "画风", "impasto, painterly");
  const qual = makeSnippet("高画质", "质量词", "masterpiece, best quality");
  const pose = makeSnippet("坐姿", "姿势", "sitting on chair");
  const uc = makeSnippet("基础负面", "反向词", "bad anatomy", "negative");
  const charPos = makeSnippet(
    "银发少女",
    "人物词",
    "1girl, silver hair",
    "character",
  );
  const charPose = makeSnippet("微笑", "人物词", "gentle smile", "character");
  const charUc = makeSnippet(
    "角色去糊",
    "人物反向",
    "mutated hands",
    "characterNegative",
  );
  const assembled = assembleSnippets(
    [style.id, pose.id, qual.id, uc.id, charPos.id, charPose.id, charUc.id],
    [style, qual, pose, uc, charPos, charPose, charUc],
  );
  assert.equal(assembled.character, "1girl, silver hair,\ngentle smile");
  assert.equal(assembled.characterNegative, "mutated hands");
  const draft = presetFromAssembly(assembled);
  assert.equal(draft.values.style, "impasto, painterly");
  assert.equal(draft.values.prompt, "sitting on chair");
  assert.equal(draft.values.quality, "masterpiece, best quality");
  assert.equal(draft.values.negative, "bad anatomy");
  assert.equal(draft.values.roles.length, 1);
  assert.equal(
    draft.values.roles[0].prompt,
    "1girl, silver hair,\ngentle smile",
  );
  assert.equal(draft.values.roles[0].negative, "mutated hands");
  assert.deepEqual(draft.saved, [
    "style",
    "prompt",
    "quality",
    "negative",
    "roles",
    "roleUC",
  ]);
});

test("custom-only tags inherit legacy saved snippets without injecting unused builtins", () => {
  // Fresh empty user has no hardcoded duplicate categories
  assert.deepEqual(allCategories([], undefined), []);

  // Legacy saved snippets (stored without settings.snippetCategories) become custom tags automatically
  const u = makeUser();
  const legacyStyle = makeSnippet("水彩", "画风", "watercolor");
  const legacyChar = makeSnippet(
    "银发",
    "人物词",
    "1girl, silver hair",
    "character",
  );
  saveSnippet(u, legacyStyle);
  saveSnippet(u, legacyChar);
  const inherited = allCategories(u.snippets!, u.settings.snippetCategories);
  assert.deepEqual(
    inherited.map((c) => c.name),
    ["人物词", "画风"],
  );

  // Legacy inherited tag can be renamed & target updated like any custom tag
  renameSnippetCategory(u, "画风", "我的画风", "positive");
  assert.equal(
    u.snippets!.find((s) => s.id === legacyStyle.id)?.category,
    "我的画风",
  );
  assert.ok(u.settings.snippetCategories?.some((c) => c.name === "我的画风"));
  assert.ok(!u.settings.snippetCategories?.some((c) => c.name === "画风"));

  // Explicit custom categories, optimistic locking, and merge-on-rename
  saveSnippetCategories(u, [
    { name: "光影", target: "positive" },
    { name: "氛围光影", target: "positive" },
  ]);
  const s = makeSnippet("夕阳", "光影", "golden hour, rim light");
  saveSnippet(u, s);
  assert.throws(() => saveSnippet(u, { ...s, content: "changed" }), /已更新/);

  renameSnippetCategory(u, "光影", "氛围光影");
  assert.equal(u.snippets!.find((x) => x.id === s.id)?.category, "氛围光影");
  const cats = allCategories(u.snippets!, u.settings.snippetCategories);
  assert.equal(cats.filter((c) => c.name === "氛围光影").length, 1);
  assert.ok(!cats.some((c) => c.name === "光影"));
});

test("snippets merge, resolve conflicts, redact tombstones, and round-trip via backup", () => {
  const base = makeSnippet("仰视", "视角", "from below");
  const localUser = makeUser([change({ ...base, content: "low angle" })]);
  const remoteEdit = change({ ...base, content: "worm's eye view" });
  const conflicts = merge(localUser, {
    owner,
    schema: 1,
    snippets: [remoteEdit],
  });
  assert.equal(conflicts.length, 1);
  resolveVersion(localUser, remoteEdit, "both");
  assert.equal(localUser.snippets?.length, 2);
  assert.equal(localUser.snippets![0].content, "low angle");
  assert.match(localUser.snippets![1].name, /同步副本/);

  // Tombstone redaction in syncData
  const deleted = change({
    ...makeSnippet("秘密词块", "私密分类", "secret prompt"),
    deleted: true,
  });
  const withDeleted = makeUser([localUser.snippets![0], deleted]);
  const syncRaw = syncData(withDeleted, [], { config: true, stats: false });
  assert.doesNotMatch(syncRaw, /秘密词块|私密分类|secret prompt/);
  const parsedSync = readBackup(syncRaw);
  assert.equal(parsedSync.snippets?.length, 1);

  // Full backup & import strategies (both / keep / replace)
  const raw = backup(withDeleted, []);
  const data = readBackup(raw);
  assert.equal(data.snippets?.length, 1);
  const imported = prepareImport(makeUser(), data, {
    presets: true,
    snippets: true,
    settings: false,
    stats: false,
    selected: false,
    foreign: false,
    strategy: "both",
  });
  assert.equal(imported.snippetAdded, 1);
  assert.equal(imported.next.snippets?.length, 1);

  // Duplicate content skipped
  const again = prepareImport(imported.next, data, {
    presets: false,
    snippets: true,
    settings: false,
    stats: false,
    selected: false,
    foreign: false,
    strategy: "both",
  });
  assert.equal(again.snippetSkipped, 1);
});

test("snippet subgroups support hierarchy, rename/merge, safe dissolve, tombstone redaction, and backup isolation", () => {
  const u = makeUser();
  saveSnippetCategories(u, [
    {
      name: "外貌",
      target: "positive",
      subgroups: ["发型", "瞳色", "预置空组"],
    },
  ]);
  const hair = {
    ...freshSnippet("外貌", "positive", u.settings.snippetCategories, " 发型 "),
    name: "银长直",
    content: "silver hair, long hair",
  };
  const eyes = {
    ...freshSnippet("外貌", "positive", u.settings.snippetCategories, "瞳色"),
    name: "红瞳",
    content: "red eyes",
  };
  const emptySubSnippet = sanitizeSnippet({
    ...freshSnippet("外貌", "positive"),
    name: "无分组词",
    subgroup: "   ",
    content: "smile",
  });
  assert.equal(emptySubSnippet.subgroup, undefined);

  saveSnippet(u, hair);
  saveSnippet(u, eyes);
  saveSnippet(u, emptySubSnippet);

  assert.deepEqual(
    subgroupsForCategory("外貌", u.snippets!, u.settings.snippetCategories),
    ["发型", "瞳色", "预置空组"],
  );

  // Rename subgroup updates matching snippets and preserves others
  renameSnippetSubgroup(u, "外貌", "发型", "发色与发型");
  assert.equal(
    u.snippets!.find((s) => s.id === hair.id)?.subgroup,
    "发色与发型",
  );
  assert.equal(u.snippets!.find((s) => s.id === eyes.id)?.subgroup, "瞳色");
  assert.deepEqual(
    subgroupsForCategory("外貌", u.snippets!, u.settings.snippetCategories),
    ["发色与发型", "瞳色", "预置空组"],
  );

  // Merge subgroup into another existing subgroup
  renameSnippetSubgroup(u, "外貌", "瞳色", "发色与发型");
  assert.equal(
    u.snippets!.find((s) => s.id === eyes.id)?.subgroup,
    "发色与发型",
  );
  assert.deepEqual(
    subgroupsForCategory("外貌", u.snippets!, u.settings.snippetCategories),
    ["发色与发型", "预置空组"],
  );

  // Renaming parent category preserves & merges subgroups
  renameSnippetCategory(u, "外貌", "角色外貌", "character");
  assert.equal(u.snippets!.find((s) => s.id === hair.id)?.category, "角色外貌");
  assert.equal(
    u.snippets!.find((s) => s.id === hair.id)?.subgroup,
    "发色与发型",
  );
  assert.deepEqual(
    subgroupsForCategory("角色外貌", u.snippets!, u.settings.snippetCategories),
    ["发色与发型", "预置空组"],
  );

  // Dissolving a subgroup keeps all snippets safely under parent category
  removeSnippetSubgroup(u, "角色外貌", "发色与发型");
  assert.equal(u.snippets!.find((s) => s.id === hair.id)?.category, "角色外貌");
  assert.equal(u.snippets!.find((s) => s.id === hair.id)?.subgroup, undefined);
  assert.deepEqual(
    subgroupsForCategory("角色外貌", u.snippets!, u.settings.snippetCategories),
    ["预置空组"],
  );

  // Tombstone redaction strips private subgroup names
  const deletedSecret = change({
    ...freshSnippet("私密大类", "positive", undefined, "私密小分组"),
    name: "私密词",
    content: "secret tag",
    deleted: true,
  });
  const syncRaw = syncData(makeUser([deletedSecret]), [], {
    config: true,
    stats: false,
  });
  assert.doesNotMatch(syncRaw, /私密大类|私密小分组|私密词|secret tag/);

  // Same snippet name in two different subgroups under the same tag never collides on import
  const a = {
    ...freshSnippet("光影", "positive", undefined, "日间"),
    name: "柔和",
    content: "soft daylight",
  };
  const b = {
    ...freshSnippet("光影", "positive", undefined, "夜间"),
    name: "柔和",
    content: "soft moonlight",
  };
  const exported = backup(makeUser([a, b]), []);
  const parsed = readBackup(exported);
  const imported = prepareImport(makeUser([a]), parsed, {
    presets: false,
    snippets: true,
    settings: false,
    stats: false,
    selected: false,
    foreign: false,
    strategy: "both",
  });
  assert.equal(imported.snippetSkipped, 1);
  assert.equal(imported.snippetAdded, 1);
  assert.equal(imported.next.snippets?.length, 2);
});

test("assembleSnippets applies temporary per-snippet weights and snippet pinned flags redact cleanly", () => {
  const s1 = {
    ...freshSnippet("画风", "positive"),
    name: "水彩",
    content: "watercolor",
    pinned: true,
  };
  const s2 = {
    ...freshSnippet("主体", "positive"),
    name: "银发",
    content: "silver hair",
  };
  const weighted = assembleSnippets([s1.id, s2.id], [s1, s2], {
    [s1.id]: 1.2,
    [s2.id]: 1.0,
  });
  assert.equal(weighted.positive, "1.2::watercolor::,\nsilver hair");

  const draft = presetFromAssembly(weighted, "加权预设", { [s1.id]: 1.2 });
  assert.equal(draft.values.style, "1.2::watercolor::");
  assert.equal(draft.values.prompt, "silver hair");

  const redacted = redactSnippet({ ...s1, deleted: true });
  assert.equal(redacted.pinned, undefined);
  assert.equal(redacted.content, "");
});
