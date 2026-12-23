import { useDrive } from "./drive-auth.ts";
import type { DriveLink, Reservation } from "./drive.ts";
const remote = (t: Target) => t === "drive" || t === "dav";
import { connection, type Link } from "./vault.ts";
import { identical, Pause, Temporary } from "./dav.ts";
import { active, all, get, put, edit, user, db } from "./db.ts";
import type { Target, Archive } from "./model.ts";
import { format, seed, bytes64 } from "./wire.ts";
import { pathFor, suffix, retryDelay } from "./paths.ts";
type Batch = {
  owner: string;
  id: string;
  now: number;
  name: string;
  rule: Archive;
  count: number;
  completed?: number;
  presetRev?: string;
  cost?: number;
  seed?: number;
  file: boolean;
  offline: boolean;
  binding: Partial<Record<Target, string>>;
};
type Job = {
  id: string;
  owner: string;
  image: string;
  target: Target;
  path: string;
  actual?: string;
  reservation?: Reservation;
  binding?: string;
  ask: boolean;
  manual: boolean;
  state: "waiting" | "done" | "paused";
  reason: string;
  tries: number;
  after: number;
  time: number;
};
export type Directory = FileSystemDirectoryHandle & {
  queryPermission: (o: any) => Promise<string>;
  requestPermission: (o: any) => Promise<string>;
};
type Folder = { handle: Directory; id: string };
export async function dests(owner: string) {
  const out: Record<string, string> = {};
  const granted: Record<string, boolean> = {};
  for (const target of ["local", "folder"]) {
    const f = await get<Folder>("system", owner + "/" + target);
    if (f) {
      out[target] = f.handle.name;
      granted[target] =
        (await f.handle
          .queryPermission({ mode: "readwrite" })
          .catch(() => "denied")) === "granted";
    }
  }
  return { dirs: out, granted };
}
const unfinished = new Map<
  string,
  { batch: Batch; chunks: string[]; size: number }
>();
export async function isTargetConfigured(
  owner: string,
  target: Target,
): Promise<boolean> {
  if (target === "local" || target === "folder")
    return Boolean(await get<Folder>("system", owner + "/" + target));
  if (target === "drive")
    return Boolean((await get<DriveLink>("system", owner + "/drive"))?.enabled);
  if (target === "dav")
    return Boolean((await get<Link>("system", owner + "/dav"))?.media);
  return false;
}

export async function filterConfiguredTargets(
  owner: string,
  dest: Target[],
): Promise<Target[]> {
  const unique = [...new Set(dest)];
  const checks = await Promise.all(
    unique.map((t) => isTargetConfigured(owner, t)),
  );
  return unique.filter((_, i) => checks[i]);
}

export async function begin(owner: string, tab: number, m: any) {
  if (
    typeof m.id !== "string" ||
    !/^[0-9a-f-]{36}$/.test(m.id) ||
    unfinished.size > 16
  )
    throw Error("批次信息异常");
  const u = await user(owner);
  const p = u.items.find((x) => x.id === m.preset && !x.deleted);
  const rawRule = p?.archive ?? u.settings.archive;
  const activeDest = await filterConfiguredTargets(owner, rawRule.dest);
  const rule: Archive = { ...rawRule, dest: activeDest };
  const batch: Batch = {
    presetRev: p?.rev,
    owner,
    id: m.id,
    now: Date.now(),
    name: p?.name || "默认",
    count: 0,
    rule,
    file: u.settings.policy.file === "ask",
    offline: u.settings.policy.offline === "ask",
    binding: {},
  };
  if (Number.isSafeInteger(m.cost) && m.cost >= 0) batch.cost = m.cost;
  if (Number.isSafeInteger(m.seed) && m.seed >= 0) batch.seed = m.seed;
  for (const t of activeDest)
    batch.binding[t] = (await get("system", owner + "/" + t))?.id;
  await put("system", "batch/" + tab + ":" + m.id, batch);
}
export async function collect(owner: string, tab: number, m: any) {
  if (typeof m.id !== "string" || !/^[0-9a-f-]{36}$/.test(m.id))
    throw Error("无效的批次");
  const key = "batch/" + tab + ":" + m.id;
  let entry = unfinished.get(key);
  if (!entry) {
    const saved = await get<Batch>("system", key);
    if (saved?.owner === owner && Date.now() - saved.now < 10 * 60e3) {
      entry = { batch: saved, chunks: [], size: 0 };
      unfinished.set(key, entry);
    }
  }
  if (!entry || entry.batch.owner !== owner)
    throw Error("账号或批次已变更，请使用站点原生下载");
  const { batch, chunks } = entry;
  if (m.op === "piece") {
    if (
      typeof m.data !== "string" ||
      m.data.length > 800000 ||
      (entry.size += m.data.length) > 140000000
    )
      throw Error("图片过大，请使用原生下载");
    chunks.push(m.data);
    return;
  }
  if (m.op === "image") {
    const b = bytes64(chunks.join(""));
    chunks.length = 0;
    const ext = format(b);
    if (ext !== "png" || batch.count >= 32) throw Error("原图格式异常");
    const index = batch.count++;
    batch.completed ??= Date.now();
    const image = owner + "/" + batch.id + "-" + index;
    const path = pathFor(
      batch.rule,
      batch.now,
      batch.name,
      batch.id,
      index,
      seed(b) ?? (index === 0 ? batch.seed : undefined),
      ext,
    );
    const tx = (await db).transaction(
      ["photos", "jobs", "events", "system"],
      "readwrite",
    );
    await tx.objectStore("system").put(batch, key);
    if (batch.rule.dest.length)
      await tx.objectStore("photos").put(
        new Blob([b.buffer as ArrayBuffer], {
          type: "image/png",
        }),
        image,
      );
    for (const target of new Set(batch.rule.dest)) {
      const id = image + "/" + target;
      const job: Job = {
        id,
        owner,
        target,
        path,
        image,
        binding: batch.binding[target],
        ask: batch.file,
        manual: batch.offline,
        state: "waiting",
        tries: 0,
        reason: "",
        after: 0,
        time: batch.now,
      };
      await tx.objectStore("jobs").put(job, id);
    }
    await tx.objectStore("events").put(
      {
        id: batch.id,
        time: batch.completed,
        count: batch.count,
        cost: batch.cost,
      },
      owner + "/" + batch.id,
    );
    await tx.done;
    return;
  }
  unfinished.delete(key);
  await (await db).delete("system", key);
  if (m.error || !batch.count)
    await edit(owner, (u) => {
      u.info = "未取得完整原图，请在 NovelAI 使用原生下载。";
    });
  else
    await edit(owner, (u) => {
      u.info = "最近生成 " + batch.count + " 张 · " + batch.name;
    });
  await drain();
}
export async function queueState(owner: string) {
  const list = (await all<Job>("jobs", owner)).sort((a, b) => b.time - a.time);
  return {
    ...(await dests(owner)),
    jobs: list
      .filter((j) => j.state !== "done")
      .concat(list.filter((j) => j.state === "done").slice(0, 25)),
  };
}

async function writeLocal(j: Job, data: Blob) {
  const f = await get<Folder>("system", j.owner + "/" + j.target);
  if (
    !f ||
    (await f.handle.queryPermission({ mode: "readwrite" })) !== "granted"
  )
    throw new Pause("请到设置中授权目录");
  if (j.binding && j.binding !== f.id)
    throw new Pause("保存目录已变更，请确认后重试");
  let dir: FileSystemDirectoryHandle = f.handle;
  const parts = j.path.split("/"),
    base = parts.pop()!;
  for (const s of parts)
    dir = await dir.getDirectoryHandle(s, { create: true });
  for (let n = 0; n < 1000; n++) {
    const name = suffix(base, n);
    let handle: FileSystemFileHandle;
    try {
      handle = await dir.getFileHandle(name);
      if (j.actual === name && (await identical(await handle.getFile(), data)))
        return;
      if (j.ask) throw new Pause("同名文件，请选择改名保存");
      continue;
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "NotFoundError")) throw e;
    }
    j.actual = name;
    j.binding = f.id;
    await put("jobs", j.id, j);
    handle = await dir.getFileHandle(name, { create: true });
    if ((await handle.getFile()).size > 0) continue;
    const writer = await handle.createWritable();
    try {
      await writer.write(data);
      await writer.close();
    } catch (e) {
      await writer.abort().catch(() => {});
      throw e;
    }
    if ((await handle.getFile()).size !== data.size)
      throw new Pause("写入不完整");
    return;
  }
  throw new Pause("同名文件太多，请更换命名规则");
}
async function clean(j: Job) {
  const tx = (await db).transaction(["jobs", "photos"], "readwrite");
  const others: Job[] = await tx
    .objectStore("jobs")
    .getAll(IDBKeyRange.bound(j.image + "/", j.image + "/\uffff"));
  if (others.every((x) => x.state === "done"))
    await tx.objectStore("photos").delete(j.image);
  await tx.done;
}
async function processJob(j: Job) {
  if (
    j.state !== "waiting" ||
    j.after > Date.now() ||
    j.owner !== (await active())
  )
    return;
  try {
    const data = await get<Blob>("photos", j.image);
    if (!data) throw new Pause("原图不可用");
    if (j.target === "drive") {
      j.actual = await useDrive(j.owner, j.binding, (c, l) =>
        c.upload(
          l.folder,
          j.path,
          data,
          j.ask,
          j.reservation,
          async (target) => {
            j.reservation = target;
            j.actual = target.name;
            await put("jobs", j.id, j);
          },
        ),
      );
    } else if (j.target === "dav") {
      const { l, client } = await connection(j.owner);
      if (!l.media) throw new Pause("请在 WebDAV 设置开启原图上传");
      if (j.binding !== l.id) throw new Pause("目标已变更，请核对后重试");
      j.binding = l.id;
      j.actual = await client.upload(
        "NovelAI/" + j.owner + "/images/" + j.path,
        data,
        j.ask,
        j.actual,
        async (name) => {
          j.actual = name;
          await put("jobs", j.id, j);
        },
      );
    } else await writeLocal(j, data);
    j.state = "done";
    j.reason = "";
    await put("jobs", j.id, j);
    await clean(j);
  } catch (e) {
    j.reason =
      e instanceof Pause || e instanceof Temporary
        ? e.message
        : "写入失败，请检查目录权限和剩余空间";
    if (e instanceof Pause || j.manual || !remote(j.target)) j.state = "paused";
    j.after = Date.now() + retryDelay(j.tries++);
    await put("jobs", j.id, j);
  }
}
export async function drain(
  resume = false,
  renewed?: { owner: string; target: "local" | "folder"; binding: string },
) {
  return navigator.locks.request("archive", async () => {
    const owner = await active();
    const storage = await db;
    const keys = await storage.getAllKeys(
      "system",
      IDBKeyRange.bound("batch/", "batch/\uffff"),
    );
    for (const key of keys) {
      const b = await storage.get("system", key);
      if (b && Date.now() - b.now > 10 * 60e3) {
        unfinished.delete(String(key));
        await storage.delete("system", key);
      }
    }
    const list = (await all<Job>("jobs", owner)).sort(
      (a, b) =>
        Number(remote(a.target)) - Number(remote(b.target)) || a.time - b.time,
    );
    for (const j of list) {
      if (
        (j.target === "local" || j.target === "folder") &&
        j.state === "paused" &&
        !j.binding &&
        !(await get<Folder>("system", owner + "/" + j.target))
      ) {
        await delJob(j);
        continue;
      }
      if (
        renewed &&
        owner === renewed.owner &&
        j.target === renewed.target &&
        j.binding === renewed.binding &&
        j.state === "paused" &&
        j.reason === "请到设置中授权目录"
      ) {
        j.state = "waiting";
        j.after = 0;
      }
      if (
        resume &&
        remote(j.target) &&
        j.state === "paused" &&
        /请先连接|请先配置|重新输入|请重新授权|请先在|授权失败|请在 WebDAV/.test(
          j.reason,
        )
      ) {
        j.state = "waiting";
        j.after = 0;
      }
      if (j.state === "waiting") await processJob(j);
    }
    const stale = list
      .filter((j) => j.state === "done")
      .sort((a, b) => b.time - a.time)
      .slice(60);
    for (const j of stale) await delJob(j);
  });
}
async function delJob(j: Job) {
  await (await db).delete("jobs", j.id);
  await clean(j);
}
export async function retry(owner: string, id: string, action: string) {
  await navigator.locks.request("archive", async () => {
    const j = await get<Job>("jobs", id);
    if (!j || j.owner !== owner || j.state === "done") return;
    if (action === "discard") return delJob(j);
    if (action === "rename") j.ask = false;
    if (action === "rebind") {
      const id = (await get("system", owner + "/" + j.target))?.id;
      if (id !== j.binding) {
        delete j.reservation;
        delete j.actual;
      }
      j.binding = id;
    }
    j.after = 0;
    j.state = "waiting";
    j.reason = "";
    await put("jobs", id, j);
  });
  await drain();
}
