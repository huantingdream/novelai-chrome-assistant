import { z } from "zod";
import {
  preset,
  prefs,
  snippet,
  snapshot,
  change,
  uid,
  type Preset,
  type Prefs,
  type Snippet,
} from "./model.ts";
import { sanitizeSnippet } from "./snippets.ts";
import { event, type Entry } from "./usage.ts";
import { pack } from "./merge.ts";
import type { User } from "./db.ts";

export const limit = 24 * 1024 * 1024;
const format = z.object({
  kind: z.literal("novelai-assistant"),
  version: z.literal(1),
  createdAt: z.number().int().nonnegative().max(8640000000000000),
  owner: z.string().regex(/^(?:local|[a-f0-9]{32})$/),
  selected: z.union([z.literal(""), z.uuid()]),
  items: preset.array().max(5000),
  snippets: snippet.array().max(5000).optional(),
  settings: prefs.optional(),
  events: event.array().max(150000),
});
export type Backup = z.infer<typeof format>;
export const choices = z.object({
  presets: z.boolean(),
  snippets: z.boolean().optional(),
  settings: z.boolean(),
  stats: z.boolean(),
  selected: z.boolean(),
  strategy: z.enum(["both", "keep", "replace"]),
  foreign: z.boolean(),
});
export type Choices = z.infer<typeof choices>;

function checkSize(text: string) {
  if (text.length > limit || new TextEncoder().encode(text).byteLength > limit)
    throw Error("数据超过 24 MB，无法使用此备份");
}
export function backup(u: User, events: Entry[], now = Date.now()) {
  const activeSnippets = (u.snippets ?? [])
    .filter((s) => !s.deleted)
    .map(sanitizeSnippet);
  const data = format.parse({
    kind: "novelai-assistant",
    version: 1,
    createdAt: now,
    owner: u.owner,
    selected: u.items.some((p) => !p.deleted && p.id === u.selected)
      ? u.selected
      : "",
    settings: u.settings,
    items: u.items.filter((p) => !p.deleted).map(snapshot),
    ...(activeSnippets.length ? { snippets: activeSnippets } : {}),
    events,
  });
  const text = JSON.stringify(data);
  checkSize(text);
  return text;
}
export function readBackup(text: string): Backup {
  checkSize(text);
  try {
    const raw = JSON.parse(text.replace(/^\uFEFF/, ""));
    let data: Backup;
    if (raw && !("kind" in raw) && raw.schema === 1) {
      const remote = pack.parse(raw);
      if (
        !remote.items &&
        !remote.snippets &&
        !remote.settings &&
        !remote.events
      )
        throw Error();
      const activeSnippets = remote.snippets?.filter((s) => !s.deleted);
      data = format.parse({
        ...remote,
        kind: "novelai-assistant",
        version: 1,
        createdAt: 0,
        selected: "",
        items: remote.items?.filter((p) => !p.deleted) ?? [],
        ...(activeSnippets?.length ? { snippets: activeSnippets } : {}),
        events: remote.events ?? [],
      });
    } else data = format.parse(raw);
    if (
      new Set(data.items.map((p) => p.id)).size !== data.items.length ||
      data.items.some((p) => p.deleted)
    )
      throw Error();
    if (
      data.snippets &&
      (new Set(data.snippets.map((s) => s.id)).size !== data.snippets.length ||
        data.snippets.some((s) => s.deleted))
    )
      throw Error();
    data.items = data.items.map(snapshot);
    if (data.snippets) data.snippets = data.snippets.map(sanitizeSnippet);
    return data;
  } catch {
    throw Error(
      "无法读取备份，请选择有效的绘图助手 JSON 文件，检查版本和内容。",
    );
  }
}
function sameVersion<T extends Preset | Prefs | Snippet>(
  current: T,
  incoming: T,
) {
  const omit = (v: T) =>
    JSON.stringify({
      ...("content" in v
        ? sanitizeSnippet(v)
        : "values" in v
          ? snapshot(v)
          : prefs.parse(v)),
      history: undefined,
      rev: undefined,
    });
  return omit(current) === omit(incoming);
}
function takeVersion<T extends Preset | Prefs | Snippet>(
  current: T,
  other: T,
): T {
  if (other.rev !== current.rev && other.history.includes(current.rev))
    return other;
  return change({
    ...other,
    rev: current.rev,
    history: [...new Set([...current.history, ...other.history, other.rev])],
  });
}
const label = (name: string, n: number) =>
  name.slice(0, 100) + " · 导入副本" + (n > 1 ? " " + n : "");
const snippetKey = (
  s: Pick<
    Snippet,
    "category" | "subgroup" | "name" | "parentId" | "branchGroup"
  >,
) =>
  s.category +
  "\0" +
  (s.subgroup ?? "") +
  "\0" +
  (s.parentId ?? "") +
  "\0" +
  (s.branchGroup ?? "") +
  "\0" +
  s.name;
export function prepareImport(local: User, data: Backup, choice: Choices) {
  const foreign = data.owner !== local.owner;
  const wantSnippets = choice.snippets ?? choice.presets;
  if (foreign && !choice.foreign) throw Error("请先确认跨账号导入");
  if (foreign && choice.stats) throw Error("不同账号的生图统计不能混合");
  if (!choice.presets && !wantSnippets && !choice.stats && !choice.settings)
    throw Error("请选择要导入的数据");
  const incoming = choice.presets ? data.items : [];
  const items = local.items.slice();
  const byId = new Map(items.map((x, i) => [x.id, i]));
  // Match exact IDs first. Two different source entries may legitimately share a name.
  const sourceIds = new Set(incoming.map((p) => p.id));
  const byName = new Map(
    items.flatMap((x, i) =>
      x.deleted || sourceIds.has(x.id) ? [] : [[x.name, i] as const],
    ),
  );
  const usedNames = new Map(
    items.flatMap((x, i) => (x.deleted ? [] : [[x.name, i] as const])),
  );
  const current = new Map<string, string>();
  let added = 0,
    updated = 0,
    copied = 0,
    skipped = 0;
  for (const x of incoming) {
    const old = byId.get(x.id) ?? byName.get(x.name);
    byName.delete(x.name);
    const existing = old === undefined ? undefined : items[old];
    let next = x;
    if (existing && old !== undefined) {
      if (
        !existing.deleted &&
        sameVersion(existing, { ...x, id: existing.id })
      ) {
        current.set(x.id, existing.id);
        skipped++;
        continue;
      }
      if (choice.strategy === "keep") {
        skipped++;
        continue;
      }
      if (choice.strategy === "replace") {
        const item = takeVersion(existing, { ...x, id: existing.id });
        items[old] = item;
        current.set(x.id, item.id);
        updated++;
        continue;
      }
      let n = 1;
      while (usedNames.has(label(x.name, n))) {
        const copy = items[usedNames.get(label(x.name, n))!];
        if (sameVersion(copy, { ...x, id: copy.id, name: copy.name })) {
          current.set(x.id, copy.id);
          break;
        }
        n++;
      }
      if (current.has(x.id)) {
        skipped++;
        continue;
      }
      next = {
        ...x,
        id: uid(),
        name: label(x.name, n),
        rev: uid(),
        history: [],
      };
      copied++;
    }
    current.set(x.id, next.id);
    usedNames.set(next.name, items.length);
    items.push(next);
    added++;
  }
  if (items.length > 5000) throw Error("合并后预设数超过 5000，请先精简备份");

  const incomingSnippetsRaw = wantSnippets ? (data.snippets ?? []) : [];
  const incomingIdSet = new Set(incomingSnippetsRaw.map((s) => s.id));
  // Import master/top-level snippets before child branches so parentId remapping works cleanly.
  const incomingSnippets = [
    ...incomingSnippetsRaw.filter(
      (s) => !s.parentId || !incomingIdSet.has(s.parentId),
    ),
    ...incomingSnippetsRaw.filter((s) =>
      Boolean(s.parentId && incomingIdSet.has(s.parentId)),
    ),
  ];
  const snippets = (local.snippets ?? []).slice();
  const sById = new Map(snippets.map((x, i) => [x.id, i]));
  const sSourceIds = new Set(incomingSnippets.map((s) => s.id));
  const sByName = new Map(
    snippets.flatMap((x, i) =>
      x.deleted || sSourceIds.has(x.id) ? [] : [[snippetKey(x), i] as const],
    ),
  );
  const sUsedNames = new Map(
    snippets.flatMap((x, i) =>
      x.deleted ? [] : [[snippetKey(x), i] as const],
    ),
  );
  const sIdMap = new Map<string, string>();
  let snippetAdded = 0,
    snippetUpdated = 0,
    snippetCopied = 0,
    snippetSkipped = 0;
  for (const rawItem of incomingSnippets) {
    const remappedParent =
      rawItem.parentId && sIdMap.has(rawItem.parentId)
        ? sIdMap.get(rawItem.parentId)!
        : rawItem.parentId;
    const x =
      remappedParent !== rawItem.parentId
        ? sanitizeSnippet({ ...rawItem, parentId: remappedParent })
        : rawItem;
    const key = snippetKey(x);
    const old = sById.get(x.id) ?? sByName.get(key);
    sByName.delete(key);
    const existing = old === undefined ? undefined : snippets[old];
    let next = x;
    if (existing && old !== undefined) {
      if (
        !existing.deleted &&
        sameVersion(existing, { ...x, id: existing.id })
      ) {
        sIdMap.set(x.id, existing.id);
        snippetSkipped++;
        continue;
      }
      if (choice.strategy === "keep") {
        sIdMap.set(x.id, existing.id);
        snippetSkipped++;
        continue;
      }
      if (choice.strategy === "replace") {
        const replaced = takeVersion(existing, { ...x, id: existing.id });
        snippets[old] = replaced;
        sIdMap.set(x.id, replaced.id);
        snippetUpdated++;
        continue;
      }
      let n = 1;
      let duplicate = false;
      while (
        sUsedNames.has(
          snippetKey({
            category: x.category,
            subgroup: x.subgroup,
            parentId: x.parentId,
            branchGroup: x.branchGroup,
            name: label(x.name, n),
          }),
        )
      ) {
        const copy =
          snippets[
            sUsedNames.get(
              snippetKey({
                category: x.category,
                subgroup: x.subgroup,
                parentId: x.parentId,
                branchGroup: x.branchGroup,
                name: label(x.name, n),
              }),
            )!
          ];
        if (sameVersion(copy, { ...x, id: copy.id, name: copy.name })) {
          sIdMap.set(x.id, copy.id);
          duplicate = true;
          break;
        }
        n++;
      }
      if (duplicate) {
        snippetSkipped++;
        continue;
      }
      next = {
        ...x,
        id: uid(),
        name: label(x.name, n),
        rev: uid(),
        history: [],
      };
      snippetCopied++;
    }
    sIdMap.set(x.id, next.id);
    sUsedNames.set(snippetKey(next), snippets.length);
    snippets.push(next);
    snippetAdded++;
  }
  if (snippets.length > 5000)
    throw Error("合并后词块数超过 5000，请先精简备份");

  let settings = local.settings;
  if (
    choice.settings &&
    data.settings &&
    !sameVersion(local.settings, data.settings)
  ) {
    settings = local.settings.history.length
      ? takeVersion(local.settings, data.settings)
      : data.settings;
  }
  const selected =
    choice.selected && choice.presets && data.selected
      ? (current.get(data.selected) ?? local.selected)
      : local.selected;
  return {
    next: {
      ...local,
      items,
      ...(snippets.length || local.snippets ? { snippets } : {}),
      settings,
      selected,
    },
    added,
    copied,
    updated,
    skipped,
    snippetAdded,
    snippetCopied,
    snippetUpdated,
    snippetSkipped,
  };
}
