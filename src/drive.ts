import { Pause, Temporary } from "./dav.ts";
import { suffix } from "./paths.ts";
export const scope = "https://www.googleapis.com/auth/drive.file";
const endpoint = "https://www.googleapis.com";
const api = "/drive/v3/";
const folder = "application/vnd.google-apps.folder";
const resultFields = "id,trashed,name,size,parents,sha256Checksum";
const encoded = (s: string) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
export const validId = (s: string) => {
  if (typeof s !== "string" || !/^[\w-]{1,190}$/.test(s))
    throw new Pause("Drive 返回了无效标识");
  return s;
};
export interface Reservation {
  id: string;
  parent: string;
  name: string;
}
export interface DriveLink {
  id: string;
  person: string;
  folder: string;
  display: string;
  enabled: boolean;
}
export class DriveClient {
  private token: string;
  guard: () => Promise<boolean>;
  constructor(token: string, guard: () => Promise<boolean>) {
    this.token = token;
    this.guard = guard;
  }
  async request(
    path: string,
    method = "GET",
    body?: BodyInit,
    headers: Record<string, string> = {},
    allow: number[] = [],
  ) {
    if (!(await this.guard())) throw new Pause("Drive 账号或目标已变更");
    const url = new URL(path, endpoint);
    if (
      url.origin !== endpoint ||
      !/^\/(?:upload\/)?drive\/v3\//.test(url.pathname) ||
      url.username ||
      url.password
    )
      throw new Pause("Drive 拒绝外部上传地址");
    const r = await fetch(url, {
      method,
      body,
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      headers: { ...headers, Authorization: "Bearer " + this.token },
      signal: AbortSignal.timeout(25000),
    }).catch(() => {
      throw new Temporary("Google Drive 连接中断，稍后重试");
    });
    if (r.ok || allow.includes(r.status)) return r;
    if (r.status === 401) throw new Pause("请重新授权 Google Drive");
    const reason = (await r.json().catch(() => null))?.error?.errors?.[0]
      ?.reason;
    if (reason === "storageQuotaExceeded")
      throw new Pause("Google Drive 空间不足");
    if (
      [408, 429].includes(r.status) ||
      r.status >= 500 ||
      ["rateLimitExceeded", "userRateLimitExceeded"].includes(reason)
    )
      throw new Temporary("Google Drive 服务繁忙，稍后重试");
    throw new Pause(
      "Google Drive 操作失败，请检查授权及文件夹 (" + r.status + ")",
    );
  }
  async person() {
    const { user } = await (
      await this.request(api + "about?fields=user(permissionId,displayName)")
    ).json();
    return {
      person: validId(user?.permissionId),
      display: String(user?.displayName || "Google Drive"),
    };
  }
  async find(parent: string, name: string, isFolder = false) {
    const q =
      "'" +
      validId(parent) +
      "' in parents and trashed = false and name = '" +
      encoded(name) +
      "'" +
      (isFolder ? " and mimeType = '" + folder + "'" : "");
    const params = new URLSearchParams({
      q,
      spaces: "drive",
      fields: "files(id),incompleteSearch",
      pageSize: "1",
    });
    const r = await (await this.request(api + "files?" + params)).json();
    if (r.incompleteSearch) throw new Temporary("Drive 查询不完整，稍后重试");
    return r.files?.[0]?.id ? validId(r.files[0].id) : undefined;
  }
  async directory(parent: string, name: string) {
    const prior = await this.find(parent, name, true);
    if (prior) return prior;
    const d = await this.request(
      api + "files?fields=id",
      "POST",
      JSON.stringify({ name, parents: [parent], mimeType: folder }),
      { "Content-Type": "application/json" },
    );
    return validId((await d.json()).id);
  }
  async verify(target: Reservation, blob: Blob) {
    const r = await this.request(
      api + "files/" + validId(target.id) + "?fields=" + resultFields,
      "GET",
      undefined,
      {},
      [404],
    );
    if (r.status === 404) return false;
    const item = await r.json();
    if (
      item.id !== target.id ||
      item.trashed ||
      !item.parents?.includes(target.parent) ||
      Number(item.size) !== blob.size
    )
      throw new Pause("Drive 文件状态不符，已保留本机副本");
    if (item.sha256Checksum) {
      const hash = Array.from(
        new Uint8Array(
          await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()),
        ),
        (x) => x.toString(16).padStart(2, "0"),
      ).join("");
      if (hash !== item.sha256Checksum)
        throw new Pause("Drive 文件校验失败，已保留本机副本");
    }
    return true;
  }
  async updateJSON(target: Reservation, blob: Blob, etag?: string) {
    const id = validId(target.id);
    const start = await this.request(
      "/upload/drive/v3/files/" + id + "?uploadType=resumable&fields=id",
      "PATCH",
      "{}",
      {
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Type": "application/json",
        "X-Upload-Content-Length": String(blob.size),
        ...(etag ? { "If-Match": etag } : {}),
      },
      [412],
    );
    if (start.status === 412)
      throw new Temporary("云端版本刚刚变化，请重新同步");
    const url = start.headers.get("Location");
    if (
      !url ||
      !(
        url.startsWith(endpoint + "/upload/drive/v3/files/" + id + "?") ||
        url.startsWith(endpoint + "/upload/drive/v3/files?")
      )
    )
      throw new Pause("Drive 同步地址异常");
    await this.request(url, "PUT", blob, {
      "Content-Type": "application/json",
    });
    if (!(await this.verify(target, blob)))
      throw new Temporary("等待 Drive 确认同步结果");
  }
  async upload(
    root: string,
    path: string,
    blob: Blob,
    ask: boolean,
    saved: Reservation | undefined,
    store: (r: Reservation) => Promise<void>,
  ) {
    let target = saved;
    if (target && (await this.verify(target, blob))) return target.name;
    if (!target) {
      const parts = path.split("/"),
        base = parts.pop()!;
      let parent = validId(root);
      for (const name of parts) parent = await this.directory(parent, name);
      let name = base;
      for (let i = 0; await this.find(parent, name); i++) {
        if (ask) throw new Pause("同名文件，请选择改名保存");
        if (i > 99) throw new Pause("同名文件太多，请调整模板");
        name = suffix(base, i + 1);
      }
      const ids = await (
        await this.request(api + "files/generateIds?count=1&space=drive")
      ).json();
      target = { id: validId(ids.ids?.[0]), parent, name };
      await store(target);
    }
    const create = await this.request(
      "/upload/drive/v3/files?uploadType=resumable&fields=id",
      "POST",
      JSON.stringify({
        id: target.id,
        name: target.name,
        parents: [validId(target.parent)],
        mimeType: blob.type,
      }),
      {
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Type": blob.type,
        "X-Upload-Content-Length": String(blob.size),
      },
      [409],
    );
    if (create.status !== 409) {
      const location = create.headers.get("Location");
      if (
        !location ||
        !location.startsWith(endpoint + "/upload/drive/v3/files?")
      )
        throw new Pause("无法确认 Google Drive 上传地址");
      await this.request(
        location,
        "PUT",
        blob,
        { "Content-Type": blob.type },
        [409],
      );
    }
    if (!(await this.verify(target, blob)))
      throw new Temporary("等待 Google Drive 确认写入");
    return target.name;
  }
}
