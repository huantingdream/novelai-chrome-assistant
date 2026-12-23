import { as64 } from "./wire.ts";
import { suffix } from "./paths.ts";
export class Pause extends Error {}
export class Temporary extends Error {}
export function address(input: string) {
  const u = new URL(input.trim());
  if (u.protocol !== "https:" || u.username || u.password || u.search || u.hash)
    throw new Pause("请输入不含密码、查询参数的 HTTPS 文件夹网址");
  u.pathname = u.pathname.replace(/\/+$/, "") + "/";
  return u;
}
export async function identical(a: Blob, b: Blob) {
  if (a.size !== b.size) return false;
  const x = new Uint8Array(await a.arrayBuffer()),
    y = new Uint8Array(await b.arrayBuffer());
  return x.every((v, i) => v === y[i]);
}
export class Dav {
  root: URL;
  private basic: string;
  guard: () => Promise<boolean>;
  constructor(
    base: string,
    name: string,
    password: string,
    guard: () => Promise<boolean>,
  ) {
    this.root = address(base);
    this.basic =
      "Basic " + as64(new TextEncoder().encode(name + ":" + password));
    this.guard = guard;
  }
  async request(
    method: string,
    path: string,
    headers: Record<string, string> = {},
    body?: Blob | string,
  ) {
    if (!(await this.guard())) throw new Pause("账号或目标已变更");
    const segments = path.split("/");
    if (segments.some((p) => p === "." || p === ".." || p.includes("\\")))
      throw new Pause("无效的文件名");
    const url = this.root.href + segments.map(encodeURIComponent).join("/");
    const r = await fetch(url, {
      method,
      headers: { ...headers, Authorization: this.basic },
      body,
      redirect: "error",
      cache: "no-store",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(22000),
    }).catch(() => {
      throw new Temporary("连接失败，请检查网络及服务器地址");
    });
    if (r.status === 401 || r.status === 403)
      throw new Pause("授权失败，请检查应用密码和目录权限");
    if (r.status === 507) throw new Pause("服务器空间不足");
    if ([408, 423, 429].includes(r.status) || r.status >= 500)
      throw new Temporary("服务繁忙，稍后重试 (" + r.status + ")");
    return r;
  }
  async check() {
    const r = await this.request("PROPFIND", "", { Depth: "0" });
    if (r.status !== 207)
      throw new Pause("无法读取 WebDAV 根目录 (" + r.status + ")");
  }
  async mkdir(dir: string) {
    let path = "";
    for (const s of dir.split("/").filter(Boolean)) {
      path += s + "/";
      const r = await this.request("MKCOL", path);
      if (![201, 405, 301].includes(r.status))
        throw new Pause("创建目录失败 (" + r.status + ")");
    }
  }
  // Only probe disposable random names. Never test preconditions against user files.
  async verifyConditions(dir: string) {
    const path = dir + "/.write-test-" + crypto.randomUUID();
    const headers = {
      "If-None-Match": "*",
      "Content-Type": "application/octet-stream",
    };
    const first = await this.request("PUT", path, headers, "");
    if (![201, 204, 200].includes(first.status))
      throw new Pause("无法检查 WebDAV 条件写入，已暂停");
    try {
      const second = await this.request("PUT", path, headers, "");
      const match = await this.request(
        "PUT",
        path,
        { "If-Match": '"' + crypto.randomUUID() + '"' },
        "",
      );
      if (second.status !== 412 || match.status !== 412)
        throw new Pause("服务器不支持安全的条件写入，已暂停");
    } finally {
      const cleaned = await this.request("DELETE", path);
      if (!cleaned.ok && cleaned.status !== 404)
        throw new Pause("请允许清理写入测试文件后重试");
    }
  }
  async list(dir: string) {
    const r = await this.request("PROPFIND", dir + "/", { Depth: "1" });
    if (r.status !== 207) throw new Pause("读取目录失败 (" + r.status + ")");
    const xml = await r.text();
    const names = [...xml.matchAll(/<(?:[\w.-]+:)?href\b[^>]*>([^<]*)<\//gi)]
      .map((x) => x[1].trim().split("/").pop()!)
      .filter((x) => /^[0-9a-f-]{36}(?:_[0-9a-f-]{36})?\.json$/.test(x));
    if (names.length > 300) throw new Pause("同步文件过多，请检查服务器目录");
    return [...new Set(names)];
  }
  async upload(
    path: string,
    data: Blob,
    ask: boolean,
    current: string | undefined,
    mark: (name: string) => Promise<void>,
  ) {
    const cut = path.lastIndexOf("/"),
      dir = path.slice(0, cut + 1),
      base = path.slice(cut + 1);
    await this.mkdir(dir);
    for (let i = 0; i < 200; i++) {
      const name = suffix(base, i),
        full = dir + name;
      const previous = await this.request("GET", full);
      if (previous.ok) {
        if (name === current && (await identical(data, await previous.blob())))
          return name;
        if (ask) throw new Pause("同名文件，请选择改名保存");
        continue;
      }
      if (previous.status !== 404)
        throw new Pause("无法确认远端文件 (" + previous.status + ")");
      await mark(name);
      const r = await this.request(
        "PUT",
        full,
        { "If-None-Match": "*", "Content-Type": data.type },
        data,
      );
      if (r.status === 412) {
        if (ask) throw new Pause("同名文件，请选择改名保存");
        continue;
      }
      if (![200, 201, 204].includes(r.status))
        throw new Pause("上传未确认 (" + r.status + ")");
      return name;
    }
    throw new Pause("同名文件太多，请修改模板");
  }
}
