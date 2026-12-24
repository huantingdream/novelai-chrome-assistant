import { active, edit, user, get, db, all, put, del } from "./db.ts";
import { connection, type Link } from "./vault.ts";
import { Pause, Temporary } from "./dav.ts";
import {
  merge,
  pack,
  resolveVersion,
  type Version,
  type Pack,
} from "./merge.ts";
import { redactSnippet } from "./drive-data.ts";
import { buildAiSyncEnvelope, receiveAiSyncEnvelope } from "./ai-vault.ts";
import { alerts, type Entry } from "./usage.ts";
export async function resolveConflict(
  owner: string,
  id: string,
  choice: "local" | "other" | "both",
) {
  const key = owner + "/" + id;
  const other = await get<Version>("conflicts", key);
  if (!other) return;
  await edit(owner, (u) => resolveVersion(u, other, choice));
  await del("conflicts", key);
}
export async function receive(
  owner: string,
  remote: Pack,
  link: Pick<Link, "stats" | "config">,
) {
  if (owner !== remote.owner || owner !== (await active()))
    throw new Pause("账号不匹配，已暂停同步");
  if (link.stats && remote.events?.length) {
    const tx = (await db).transaction("events", "readwrite");
    for (const e of remote.events) {
      const key = owner + "/" + e.id,
        prior: Entry = await tx.store.get(key);
      if (!prior || prior.count < e.count) await tx.store.put(e, key);
    }
    await tx.done;
  }
  if (link.config) {
    let conflict: Version[] = [];
    await edit(owner, (u) => {
      conflict = merge(u, remote);
      if (!u.items.some((x) => x.id === u.selected && !x.deleted))
        u.selected = "";
      u.alerts = alerts(u.meter, u.settings);
    });
    for (const v of conflict) await put("conflicts", owner + "/" + v.rev, v);
    if (remote.aiSync) {
      await receiveAiSyncEnvelope(owner, remote.aiSync);
    }
  }
}
async function replicate(owner: string) {
  const { l, client } = await connection(owner);
  if (!l.config && !l.stats) return "已连接 · 数据同步未开启";
  const dir = "NovelAI/" + owner + "/sync";
  await client.mkdir(dir);
  const names = await client.list(dir);
  const own = l.id + ".json";
  let previous = "",
    etag = "",
    seen = false;
  for (const n of names) {
    const r = await client.request("GET", dir + "/" + n);
    if (!r.ok) throw new Pause("无法读取同步文件，保留本机记录");
    const raw = await r.text();
    if (raw.length > 24 * 1024 * 1024) throw new Pause("同步文件超过 24 MB");
    if (n === own) {
      previous = raw;
      etag = r.headers.get("ETag") || "";
      seen = true;
    }
    const result = pack.safeParse(JSON.parse(raw));
    if (!result.success) throw new Pause("远端文件版本不兼容，已暂停同步");
    await receive(owner, result.data, l);
  }
  const u = await user(owner);
  const conflicts = await all<Version>("conflicts", owner);
  if (conflicts.length && u.settings.policy.conflict === "ask")
    throw new Pause("有待处理的版本，请先选择");
  const data: Pack = { schema: 1, owner };
  if (l.config) {
    data.items = u.items;
    if (u.snippets?.length) data.snippets = u.snippets.map(redactSnippet);
    data.settings = u.settings;
    const aiSync = await buildAiSyncEnvelope(owner);
    if (aiSync) data.aiSync = aiSync;
  }
  if (l.stats) data.events = await all<Entry>("events", owner);
  const raw = JSON.stringify(pack.parse(data));
  if (raw.length > 24 * 1024 * 1024)
    throw new Pause("同步数据过大，保留本机记录");
  if (raw !== previous) {
    const hasTag = /^"[^"]+"$/.test(etag);
    const target =
      seen && !hasTag ? l.id + "_" + crypto.randomUUID() + ".json" : own;
    const rev = owner + "/synced/" + l.id;
    const hash = Array.from(
      new Uint8Array(
        await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw)),
      ),
    ).join("-");
    if (target === own || hash !== (await get("system", rev))) {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (hasTag) headers["If-Match"] = etag;
      else headers["If-None-Match"] = "*";
      const r = await client.request("PUT", dir + "/" + target, headers, raw);
      if (r.status === 412) throw new Temporary("远端文件已更新，请重新同步");
      if (![200, 201, 204].includes(r.status))
        throw new Pause("同步写入未确认 (" + r.status + ")");
      await put("system", rev, hash);
    }
  }
  return conflicts.length ? "已保留冲突版本，请对比选择" : "同步完成";
}
export async function sync(manual = false) {
  return navigator.locks.request(
    "data-sync",
    { ifAvailable: true },
    async (lock) => {
      if (!lock) return "同步中";
      const owner = await active();
      const l = await get<Link>("system", owner + "/dav");
      if (!manual && (!l || (!l.stats && !l.config) || owner === "local"))
        return;
      const status = await get("system", owner + "/status");
      if (!manual && status?.halt) return;
      let message = "",
        halt = false;
      try {
        message = await replicate(owner);
      } catch (e) {
        message =
          e instanceof Pause || e instanceof Temporary
            ? e.message
            : "同步失败，请检查远端格式或配置";
        halt =
          e instanceof Pause ||
          (await user(owner)).settings.policy.offline === "ask";
      }
      await put("system", owner + "/status", { message, at: Date.now(), halt });
      return message;
    },
  );
}
