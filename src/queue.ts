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
  for (const target of ["local", "folder"]) {
    const f = await get<Folder>("system", owner + "/" + target);
    if (f) out[target] = f.handle.name;
  }
  return out;
}
const unfinished = new Map<
  string,
  { batch: Batch; chunks: string[]; size: number }
>();
export async function begin(owner: string, tab: number, m: any) {
  if (
    typeof m.id !== "string" ||
    !/^[0-9a-f-]{36}$/.test(m.id) ||
    unfinished.size > 16
  )
    throw Error("批次信息异常");
  const u = await user(owner);
  const p = u.items.find((x) => x.id === m.preset && !x.deleted);
  const rule = p?.archive ?? u.settings.archive;
  const batch: Batch = {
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
  for (const t of new Set(rule.dest))
    batch.binding[t] = (await get("system", owner + "/" + t))?.id;
  unfinished.set(tab + ":" + m.id, { batch, chunks: [], size: 0 });
}
export async function collect(owner: string, tab: number, m: any) {
  const key = tab + ":" + m.id,
    entry = unfinished.get(key);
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
    if (!ext || batch.count >= 32) throw Error("原图格式异常");
    const index = batch.count++;
    const image = owner + "/" + batch.id + "-" + index;
    const path = pathFor(
      batch.rule,
      batch.now,
      batch.name,
      batch.id,
      index,
      seed(b) ?? (batch.seed === undefined ? undefined : batch.seed + index),
      ext,
    );
    const tx = (await db).transaction(
      ["photos", "jobs", "events"],
      "readwrite",
    );
    if (batch.rule.dest.length)
      await tx
        .objectStore("photos")
        .put(
          new Blob([b.buffer as ArrayBuffer], {
            type: "image/" + (ext === "jpg" ? "jpeg" : ext),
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
    await tx
      .objectStore("events")
      .put(
        { id: batch.id, time: batch.now, count: batch.count, cost: batch.cost },
        owner + "/" + batch.id,
      );
    await tx.done;
    return;
  }
  unfinished.delete(key);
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
    dirs: await dests(owner),
    jobs: list
      .filter((j) => j.state !== "done")
      .concat(list.filter((j) => j.state === "done").slice(0, 25)),
  };
}
export async function identical(a: Blob, b: Blob) {
  if (a.size !== b.size) return false;
  const x = new Uint8Array(await a.arrayBuffer()),
    y = new Uint8Array(await b.arrayBuffer());
  return x.every((v, i) => v === y[i]);
}
export class Pause extends Error {}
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
    if (j.target === "dav") throw new Pause("请配置 WebDAV");
    else await writeLocal(j, data);
    j.state = "done";
    j.reason = "";
    await put("jobs", j.id, j);
    await clean(j);
  } catch (e) {
    j.reason =
      e instanceof Pause ? e.message : "写入失败，请检查目录权限和剩余空间";
    if (e instanceof Pause || j.manual || j.target !== "dav")
      j.state = "paused";
    j.after = Date.now() + retryDelay(j.tries++);
    await put("jobs", j.id, j);
  }
}
export async function drain() {
  return navigator.locks.request("archive", async () => {
    const owner = await active();
    const list = await all<Job>("jobs", owner);
    for (const j of list) if (j.state === "waiting") await processJob(j);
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
    if (action === "rebind")
      j.binding = (await get("system", owner + "/" + j.target))?.id;
    j.after = 0;
    j.state = "waiting";
    j.reason = "";
    await put("jobs", id, j);
  });
  await drain();
}
