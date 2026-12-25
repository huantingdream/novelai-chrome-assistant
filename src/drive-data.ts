import { DriveClient, validId } from "./drive.ts";
import { Pause, Temporary } from "./dav.ts";
import { pack, type Pack } from "./merge.ts";
import type { AiSyncEnvelope } from "./ai-sync.ts";
import { snapshot, blank, type Snippet } from "./model.ts";
import { sanitizeSnippet } from "./snippets.ts";
import type { User } from "./db.ts";
import type { Entry } from "./usage.ts";
import { limit } from "./transfer.ts";
export type Scope = { config: boolean; stats: boolean };
export function redactSnippet(s: Snippet): Snippet {
  return s.deleted
    ? sanitizeSnippet({
        ...s,
        name: "已删除",
        category: "已删除",
        subgroup: undefined,
        pinned: undefined,
        parentId: undefined,
        branchGroup: undefined,
        branchDefault: undefined,
        branchModes: undefined,
        content: "",
      })
    : sanitizeSnippet(s);
}
export function syncData(
  user: User,
  entries: Entry[],
  scope: Scope,
  aiSync?: AiSyncEnvelope,
) {
  const out: Pack = { owner: user.owner, schema: 1 };
  if (scope.config) {
    out.settings = user.settings;
    out.items = user.items.map((p) =>
      p.deleted
        ? snapshot({
            ...p,
            name: "已删除",
            saved: [],
            apply: [],
            values: blank(),
            archive: null,
            layout: undefined,
            pinned: undefined,
            group: undefined,
          })
        : snapshot(p),
    );
    if (user.snippets?.length) out.snippets = user.snippets.map(redactSnippet);
    if (aiSync) out.aiSync = aiSync;
  }
  if (scope.stats) out.events = entries;
  const raw = JSON.stringify(pack.parse(out));
  if (new TextEncoder().encode(raw).length > limit)
    throw new Pause("Drive 同步数据超过 24 MB");
  return raw;
}

const prefix = "nai-sync-v1-";
const validName =
  /^nai-sync-v1-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.json$/;
export const deviceFile = (id: string) => prefix + id + ".json";
type Remote = {
  id: string;
  name: string;
  version: string;
  size: string;
  mimeType: string;
};
async function list(client: DriveClient, folder: string) {
  const files: Remote[] = [];
  let cursor = "";
  for (let i = 0; i < 10; i++) {
    const query = new URLSearchParams({
      q:
        "'" +
        validId(folder) +
        "' in parents and trashed = false and name contains '" +
        prefix +
        "'",
      fields:
        "nextPageToken,incompleteSearch,files(id,name,size,version,mimeType)",
      spaces: "drive",
      pageSize: "100",
      ...(cursor ? { pageToken: cursor } : {}),
    });
    const page = await (
      await client.request("/drive/v3/files?" + query)
    ).json();
    if (page.incompleteSearch)
      throw new Temporary("Drive 列表不完整，稍后再试");
    for (const item of page.files ?? []) {
      if (!validName.test(item.name)) continue;
      validId(item.id);
      if (
        item.mimeType !== "application/json" ||
        !Number.isSafeInteger(+item.size) ||
        +item.size > limit
      )
        throw new Pause("Drive 同步文件类型或大小异常");
      files.push(item);
    }
    if (!page.nextPageToken) return files;
    cursor = page.nextPageToken;
  }
  throw new Pause("同步文件过多，已暂停写入");
}
export async function exchange(
  client: DriveClient,
  folder: string,
  owner: string,
  device: string,
  apply: (data: Pack[]) => Promise<string>,
) {
  const name = deviceFile(device);
  if (!validName.test(name)) throw new Pause("设备标识异常");
  const files = await list(client, folder);
  if (files.filter((f) => f.name === name).length > 1)
    throw new Pause("存在同名设备文件，已停止写入");
  const documents: Pack[] = [];
  let previous = "",
    etag = "";
  let total = 0;
  for (const file of files) {
    total += Number(file.size);
    if (total > 64 * 1024 * 1024) throw new Pause("同步文件总量超过 64 MB");
    const r = await client.request(
      "/drive/v3/files/" + validId(file.id) + "?alt=media",
    );
    const raw = await r.text();
    if (new TextEncoder().encode(raw).length !== Number(file.size))
      throw new Temporary("Drive 文件已变化，请重新同步");
    const parsed = pack.safeParse(JSON.parse(raw));
    if (!parsed.success || parsed.data.owner !== owner)
      throw new Pause("同步文件版本或 NovelAI 账号不匹配，已暂停");
    if (file.name === name) {
      previous = raw;
      etag = r.headers.get("ETag") || "";
    }
    documents.push(parsed.data);
  }
  // Read and validate every device first. A device only replaces its own file.
  const next = await apply(documents);
  if (next === previous) return false;
  const blob = new Blob([next], { type: "application/json" });
  const me = files.find((f) => f.name === name);
  if (!me) {
    await client.upload(folder, name, blob, true, undefined, async () => {});
  } else {
    const latest = await (
      await client.request(
        "/drive/v3/files/" + me.id + "?fields=version,name,parents,trashed",
      )
    ).json();
    if (
      latest.trashed ||
      latest.version !== me.version ||
      latest.name !== name ||
      !latest.parents?.includes(folder)
    )
      throw new Temporary("本机同步文件已变化，稍后重新合并");
    await client.updateJSON({ id: me.id, parent: folder, name }, blob, etag);
  }
  return true;
}
