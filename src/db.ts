import { openDB } from "idb";
import {
  change,
  defaults,
  prefs,
  snapshot,
  snippetCategory,
  snippetTarget,
  type Preset,
  type Prefs,
  type Snippet,
  type SnippetCategory,
  type SnippetTarget,
} from "./model.ts";
import {
  allCategories,
  normalizeSubgroups,
  sanitizeSnippet,
} from "./snippets.ts";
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
    const subs = normalizeSubgroups(c.subgroups);
    const existing = dedup.get(c.name);
    if (!existing) {
      dedup.set(c.name, {
        name: c.name,
        target: c.target,
        ...(subs.length ? { subgroups: subs } : {}),
      });
    } else if (subs.length) {
      const merged = normalizeSubgroups([
        ...(existing.subgroups ?? []),
        ...subs,
      ]);
      dedup.set(c.name, {
        ...existing,
        ...(merged.length ? { subgroups: merged } : {}),
      });
    }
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
  nextTarget?: SnippetTarget,
) {
  const from = oldName.trim(),
    to = newName.trim();
  if (!from || !to) throw Error("请填写标签名称");
  if (to.length > 40) throw Error("标签名称最多 40 个字");
  const validTarget = nextTarget ? snippetTarget.parse(nextTarget) : undefined;
  if (from === to && !validTarget) return;
  const now = Date.now();
  if (from !== to) {
    u.snippets = (u.snippets ?? []).map((s) =>
      !s.deleted && s.category === from
        ? change({ ...s, category: to, updatedAt: now })
        : s,
    );
  }
  const base = allCategories(u.snippets ?? [], u.settings.snippetCategories);
  const existing = u.settings.snippetCategories ?? [];
  const hadExplicit = existing.some((c) => c.name === from);
  const source = hadExplicit ? existing : base;
  const mapped: SnippetCategory[] = [];
  const seen = new Set<string>();
  for (const c of source) {
    const subs = normalizeSubgroups(c.subgroups);
    const next: SnippetCategory =
      c.name === from
        ? {
            name: to,
            target: validTarget ?? c.target,
            ...(subs.length ? { subgroups: subs } : {}),
          }
        : {
            name: c.name,
            target: c.target,
            ...(subs.length ? { subgroups: subs } : {}),
          };
    if (seen.has(next.name)) {
      const idx = mapped.findIndex((x) => x.name === next.name);
      if (idx >= 0) {
        const mergedSubs = normalizeSubgroups([
          ...(mapped[idx].subgroups ?? []),
          ...(next.subgroups ?? []),
        ]);
        mapped[idx] = {
          ...mapped[idx],
          ...(c.name === from && validTarget ? { target: validTarget } : {}),
          ...(mergedSubs.length ? { subgroups: mergedSubs } : {}),
        };
      }
      continue;
    }
    seen.add(next.name);
    mapped.push(next);
  }
  if (!seen.has(to)) {
    const fallbackTarget =
      validTarget ??
      (u.snippets ?? []).find((s) => !s.deleted && s.category === to)?.target ??
      "positive";
    mapped.push({ name: to, target: fallbackTarget });
  }
  saveSnippetCategories(u, mapped);
}
export function renameSnippetSubgroup(
  u: User,
  categoryName: string,
  oldSubgroup: string,
  newSubgroup: string,
) {
  const cat = categoryName.trim(),
    from = oldSubgroup.trim(),
    to = newSubgroup.trim();
  if (!cat) throw Error("请指定所属标签");
  if (!from || !to) throw Error("请填写小分组名称");
  if (to.length > 40) throw Error("小分组名称最多 40 个字");
  if (from === to) return;
  const now = Date.now();
  u.snippets = (u.snippets ?? []).map((s) =>
    !s.deleted && s.category === cat && s.subgroup === from
      ? change({ ...s, subgroup: to, updatedAt: now })
      : s,
  );
  const base = allCategories(u.snippets ?? [], u.settings.snippetCategories);
  const mapped = base.map((c) => {
    if (c.name !== cat) return c;
    const nextSubs = normalizeSubgroups([
      ...(c.subgroups ?? []).map((g) => (g === from ? to : g)),
      to,
    ]);
    return {
      name: c.name,
      target: c.target,
      ...(nextSubs.length ? { subgroups: nextSubs } : {}),
    };
  });
  saveSnippetCategories(u, mapped);
}
export function removeSnippetSubgroup(
  u: User,
  categoryName: string,
  subgroupName: string,
) {
  const cat = categoryName.trim(),
    sub = subgroupName.trim();
  if (!cat || !sub) throw Error("请指定要移除的小分组");
  const now = Date.now();
  u.snippets = (u.snippets ?? []).map((s) => {
    if (s.deleted || s.category !== cat || s.subgroup !== sub) return s;
    const next: Snippet = { ...s, updatedAt: now };
    delete next.subgroup;
    return change(next);
  });
  const base = allCategories(u.snippets ?? [], u.settings.snippetCategories);
  const mapped = base.map((c) => {
    if (c.name !== cat) return c;
    const nextSubs = normalizeSubgroups(
      (c.subgroups ?? []).filter((g) => g !== sub),
    );
    return {
      name: c.name,
      target: c.target,
      ...(nextSubs.length ? { subgroups: nextSubs } : {}),
    };
  });
  saveSnippetCategories(u, mapped);
}
export function configure(u: User, input: Prefs) {
  const p = prefs.parse(input);
  if (u.settings.rev !== p.rev) throw Error("设置已更新，请刷新后重试");
  u.settings = change(p);
}
