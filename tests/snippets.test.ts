import test from "node:test";
import assert from "node:assert/strict";
import {
  allCategories,
  assembleSnippets,
  freshSnippet,
  mergePromptText,
  presetFromAssembly,
} from "../src/snippets.ts";
import { defaults, change, type Snippet } from "../src/model.ts";
import {
  saveSnippet,
  saveSnippetCategories,
  renameSnippetCategory,
  type User,
} from "../src/db.ts";
import { merge, resolveVersion } from "../src/merge.ts";
import { syncData } from "../src/drive-data.ts";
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

test("multi-select assembly keeps order, splits positive/negative, and cleans punctuation", () => {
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
    "watercolor, painterly, silver hair, red eyes, from above, dynamic angle",
  );
  assert.equal(first.negative, "lowres, bad hands");

  // Reordering changes final prompt order
  const reordered = assembleSnippets([angle.id, style.id], all);
  assert.equal(
    reordered.positive,
    "from above, dynamic angle, watercolor, painterly",
  );
  assert.equal(reordered.negative, "");
});

test("mergePromptText supports replace and append without clobbering untouched slots", () => {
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
    "existing draft, from above",
  );
  assert.equal(mergePromptText("", "silver hair", "append"), "silver hair");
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
  assert.equal(assembled.character, "1girl, silver hair, gentle smile");
  assert.equal(assembled.characterNegative, "mutated hands");
  const draft = presetFromAssembly(assembled);
  assert.equal(draft.values.style, "impasto, painterly");
  assert.equal(draft.values.prompt, "sitting on chair");
  assert.equal(draft.values.quality, "masterpiece, best quality");
  assert.equal(draft.values.negative, "bad anatomy");
  assert.equal(draft.values.roles.length, 1);
  assert.equal(
    draft.values.roles[0].prompt,
    "1girl, silver hair, gentle smile",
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

test("custom categories, renaming, and optimistic locking in db helpers", () => {
  const u = makeUser();
  saveSnippetCategories(u, [{ name: "光影", target: "positive" }]);
  const s = makeSnippet("夕阳", "光影", "golden hour, rim light");
  saveSnippet(u, s);
  assert.equal(u.snippets?.length, 1);
  assert.ok(u.snippets![0].createdAt);
  assert.ok(u.snippets![0].updatedAt);

  // Stale rev rejected
  assert.throws(() => saveSnippet(u, { ...s, content: "changed" }), /已更新/);

  // Rename migrates snippets and custom category list
  renameSnippetCategory(u, "光影", "氛围光影");
  assert.equal(u.snippets![0].category, "氛围光影");
  assert.equal(u.settings.snippetCategories?.[0].name, "氛围光影");
  const cats = allCategories(u.snippets!, u.settings.snippetCategories);
  assert.ok(cats.some((c) => c.name === "氛围光影"));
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
