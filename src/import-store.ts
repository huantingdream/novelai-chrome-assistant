import { active, db, type User } from "./db.ts";
import { backup, readBackup, choices, prepareImport } from "./transfer.ts";
import { alerts, type Entry } from "./usage.ts";
import { changed } from "./attach.ts";

export async function exportAll(owner: string) {
  const tx = (await db).transaction(["users", "events"], "readonly");
  const [u, events] = await Promise.all([
    tx.objectStore("users").get(owner),
    tx
      .objectStore("events")
      .getAll(IDBKeyRange.bound(owner + "/", owner + "/\uffff")),
  ]);
  await tx.done;
  if (!u || owner !== (await active())) throw Error("账号已变化，请重新导出");
  return backup(u, events);
}

export async function importAll(owner: string, raw: string, options: unknown) {
  const data = readBackup(raw),
    choice = choices.parse(options);
  return navigator.locks.request("data-sync", async () => {
    if (owner !== (await active())) throw Error("账号已变化，请重新选择备份");
    const tx = (await db).transaction(["users", "events"], "readwrite");
    let note = "";
    try {
      const users = tx.objectStore("users"),
        events = tx.objectStore("events");
      const u: User = await users.get(owner);
      if (!u) throw Error("当前账号尚未就绪");
      const {
        next,
        added,
        updated,
        skipped,
        copied,
        snippetAdded,
        snippetUpdated,
        snippetCopied,
        snippetSkipped,
      } = prepareImport(u, data, choice);
      let count = 0;
      if (choice.stats)
        for (const record of data.events) {
          const key = owner + "/" + record.id;
          const prev: Entry | undefined = await events.get(key);
          if (!prev || prev.count < record.count) {
            await events.put(record, key);
            count++;
          }
        }
      next.alerts = alerts(next.meter, next.settings);
      await users.put(next, owner);
      const snippetSummary =
        snippetAdded || snippetUpdated || snippetSkipped
          ? `，词块新增 ${snippetAdded}${snippetCopied ? `（含 ${snippetCopied} 份副本）` : ""}、更新 ${snippetUpdated}、跳过 ${snippetSkipped}`
          : "";
      note =
        "已导入 · 新增 " +
        added +
        " 套" +
        (copied ? "（含 " + copied + " 份副本）" : "") +
        "，更新 " +
        updated +
        " 套，跳过 " +
        skipped +
        " 套" +
        snippetSummary +
        "，合入 " +
        count +
        " 批统计" +
        (choice.settings && data.settings ? "，已导入偏好" : "");
    } catch (e) {
      try {
        tx.abort();
      } catch {}
      await tx.done.catch(() => {});
      throw e;
    }
    await tx.done;
    changed();
    return note;
  });
}
