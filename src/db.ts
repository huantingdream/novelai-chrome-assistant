import { openDB } from "idb";
import {
  change,
  defaults,
  prefs,
  snapshot,
  snippetCategory,
  type Preset,
  type Prefs,
  type Snippet,
  type SnippetCategory,
} from "./model.ts";
import { sanitizeSnippet } from "./snippets.ts";
import type { Meter } from "./wire.ts";
export const db =
  typeof indexedDB !== "undefined"
    ? openDB("novelai-studio", 1, {
        upgrade(d) {
          for (const name of [
            "users",
            "photos",
            "jobs",
            "events",
            "system",
            "conflicts",
          ])
            d.createObjectStore(name);
        },
      })
    : (null as unknown as ReturnType<typeof openDB>);
export const get = async <T = any>(store: string, key: string): Promise<T> =>
  (await db).get(store, key);
export const put = async (store: string, key: string, data: unknown) =>
  (await db).put(store, data, key);
export const del = async (store: string, key: string) =>
  (await db).delete(store, key);
export const all = async <T = any>(
  store: string,
  owner: string,
): Promise<T[]> =>
  (await db).getAll(store, IDBKeyRange.bound(owner + "/", owner + "/\uffff"));
export interface User {
  owner: string;
  settings: Prefs;
  items: Preset[];
  snippets?: Snippet[];
  selected: string;
  meter: Meter;
  info: string;
  alerts: string[];
}
export async function user(owner: string): Promise<User> {
  const found = await get<User>("users", owner);
  if (found) return { ...found, snippets: found.snippets ?? [] };
  return {
    owner,
    settings: defaults(),
    items: [],
    snippets: [],
    selected: "",
    meter: {},
    info: "",
    alerts: [],
  };
}
export async function edit(owner: string, fn: (u: User) => void) {
  const tx = (await db).transaction("users", "readwrite");
  const raw: User | undefined = await tx.store.get(owner);
  const u: User = raw
    ? { ...raw, snippets: raw.snippets ?? [] }
    : {
        owner,
        settings: defaults(),
        items: [],
        snippets: [],
        selected: "",
        meter: {},
        info: "",
        alerts: [],
      };
  try {
    fn(u);
  } catch (e) {
    tx.abort();
    await tx.done.catch(() => {});
    throw e;
  }
  await tx.store.put(u, owner);
  await tx.done;
  return u;
}
export async function active(): Promise<string> {
  return String((await chrome.storage.session.get("owner")).owner || "local");
}
export function save(u: User, input: Preset) {
  const p = snapshot(input),
    v = u.items.find((x) => x.id === p.id);
  if (v && p.rev !== v.rev) throw Error("此预设已更新，请重新打开后编辑");
  const now = Date.now();
  // Legacy presets have no creation time; never invent one.
  const created = v ? v.createdAt : now;
  if (created) p.createdAt = created;
  else delete p.createdAt;
  p.updatedAt = now;
  u.items = [change(p), ...u.items.filter((x) => x.id !== p.id)];
  if (p.deleted && u.selected === p.id) u.selected = "";
}
export function saveSnippet(u: User, input: Snippet) {
  const s = sanitizeSnippet(input);
  if (!s.deleted && !s.content) throw Error("请填写词块提示词内容");
  const list = u.snippets ?? [];
  const v = list.find((x) => x.id === s.id);
  if (v && s.rev !== v.rev) throw Error("此词块已更新，请重新打开后编辑");
  const now = Date.now();
  const created = v ? v.createdAt : now;
  if (created) s.createdAt = created;
  else delete s.createdAt;
  s.updatedAt = now;
  u.snippets = [change(s), ...list.filter((x) => x.id !== s.id)];
}
export function saveSnippetCategories(u: User, categories: SnippetCategory[]) {
  const parsed = snippetCategory.array().max(64).parse(categories);
  const dedup = new Map<string, SnippetCategory>();
  for (const c of parsed) {
    if (!dedup.has(c.name)) dedup.set(c.name, c);
  }
  const next = Array.from(dedup.values());
  const updated: Prefs = { ...u.settings };
  if (next.length) updated.snippetCategories = next;
  else delete updated.snippetCategories;
  u.settings = change(prefs.parse(updated));
}
export function renameSnippetCategory(
  u: User,
  oldName: string,
  newName: string,
) {
  const from = oldName.trim(),
    to = newName.trim();
  if (!from || !to) throw Error("请填写分类名称");
  if (to.length > 40) throw Error("分类名称最多 40 个字");
  if (from === to) return;
  const now = Date.now();
  u.snippets = (u.snippets ?? []).map((s) =>
    !s.deleted && s.category === from
      ? change({ ...s, category: to, updatedAt: now })
      : s,
  );
  if (u.settings.snippetCategories?.length) {
    const mapped = u.settings.snippetCategories.map((c) =>
      c.name === from ? { ...c, name: to } : c,
    );
    saveSnippetCategories(u, mapped);
  }
}
export function configure(u: User, input: Prefs) {
  const p = prefs.parse(input);
  if (u.settings.rev !== p.rev) throw Error("设置已更新，请刷新后重试");
  u.settings = change(p);
}
