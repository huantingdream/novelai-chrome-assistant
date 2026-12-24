import { active, all, get, put, user } from "./db.ts";
import { driveLink, useDrive } from "./drive-auth.ts";
import { Pause, Temporary } from "./dav.ts";
import { syncData, exchange, type Scope } from "./drive-data.ts";
import { buildAiSyncEnvelope } from "./ai-vault.ts";
import { receive } from "./sync.ts";
import { changed } from "./attach.ts";
import type { Entry } from "./usage.ts";

type Settings = Scope & { binding: string; device: string; grant: string };
const key = (owner: string) => owner + "/driveSync";
const status = (owner: string) => owner + "/driveSyncStatus";
async function settings(owner: string) {
  const cfg = await get<Settings | undefined>("system", key(owner));
  const link = await driveLink(owner);
  return link?.enabled && link.id === cfg?.binding ? cfg : undefined;
}
export async function driveSyncState(owner: string) {
  const cfg = await settings(owner);
  return {
    driveSync: cfg ? { config: cfg.config, stats: cfg.stats } : null,
    driveStatus: cfg ? await get("system", status(owner)) : null,
  };
}
export async function setDriveSync(
  owner: string,
  config: boolean,
  stats: boolean,
) {
  const old = await settings(owner),
    link = await driveLink(owner);
  if (owner === "local" || !link?.enabled || owner !== (await active()))
    throw new Pause("请先核对账号并连接 Google Drive");
  if (typeof config !== "boolean" || typeof stats !== "boolean")
    throw Error("未选择同步内容");
  const next: Settings = {
    device: old?.device ?? crypto.randomUUID(),
    binding: link.id,
    config,
    stats,
    grant: crypto.randomUUID(),
  };
  await put("system", key(owner), next);
  await put("system", status(owner), null);
  if (!config && !stats) return "已停止数据同步，原有云端文件保留";
  return syncDrive(true, owner);
}
export async function syncDrive(manual = false, expected?: string) {
  const owner = await active();
  if (owner === "local" || (expected && expected !== owner)) return;
  const cfg = await settings(owner);
  if (!cfg || (!cfg.stats && !cfg.config)) return;
  const current = async () =>
    owner === (await active()) && (await settings(owner))?.grant === cfg.grant;
  return navigator.locks.request("data-sync", async () => {
    if (!(await current())) return "连接已变化，未同步";
    const prev = await get("system", status(owner));
    if (!manual && prev?.halt) return;
    let message = "",
      halt = false;
    try {
      await useDrive(owner, cfg.binding, async (client, link) => {
        const guard = client.guard;
        client.guard = async () => (await guard()) && (await current());
        const wrote = await exchange(
          client,
          link.folder,
          owner,
          cfg.device,
          async (docs) => {
            for (const doc of docs) {
              if (!(await current())) throw new Pause("授权已变化，已暂停");
              await receive(owner, doc, cfg);
            }
            const u = await user(owner);
            const conflicts = cfg.config
              ? (await all("conflicts", owner)).length
              : 0;
            if (conflicts && u.settings.policy.conflict === "ask")
              throw new Pause("有版本冲突，请到任务页选择");
            const events = cfg.stats ? await all<Entry>("events", owner) : [];
            message = conflicts ? "已保留冲突版本，请到任务页处理" : "";
            const aiSync = cfg.config
              ? await buildAiSyncEnvelope(owner)
              : undefined;
            return syncData(u, events, cfg, aiSync);
          },
        );
        message ||= wrote ? "Drive 同步完成" : "Drive 已是最新";
      });
    } catch (e) {
      message =
        e instanceof Pause || e instanceof Temporary
          ? e.message
          : "Drive 同步失败，请检查文件版本或网络";
      halt =
        e instanceof Pause ||
        e instanceof SyntaxError ||
        (await user(owner)).settings.policy.offline === "ask";
    }
    if (await current()) {
      await put("system", status(owner), { message, at: Date.now(), halt });
      changed();
    }
    return message;
  });
}
