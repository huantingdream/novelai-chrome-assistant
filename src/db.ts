import { openDB } from "idb";
import {
  change,
  defaults,
  prefs,
  snapshot,
  type Preset,
  type Prefs,
} from "./model.ts";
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
  selected: string;
  meter: Meter;
  info: string;
  alerts: string[];
}
export async function user(owner: string): Promise<User> {
  return (
    (await get("users", owner)) ?? {
      owner,
      settings: defaults(),
      items: [],
      selected: "",
      meter: {},
      info: "",
      alerts: [],
    }
  );
}
export async function edit(owner: string, fn: (u: User) => void) {
  const tx = (await db).transaction("users", "readwrite");
  const u: User = (await tx.store.get(owner)) ?? {
    owner,
    settings: defaults(),
    items: [],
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
export function configure(u: User, input: Prefs) {
  const p = prefs.parse(input);
  if (u.settings.rev !== p.rev) throw Error("设置已更新，请刷新后重试");
  u.settings = change(p);
}
