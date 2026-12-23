import { get, put, del, active, db } from "./db.ts";
import { Dav, Pause, address } from "./dav.ts";
export interface Link {
  id: string;
  grant: string;
  url: string;
  login: string;
  remember: boolean;
  stats: boolean;
  config: boolean;
  media: boolean;
}
interface Vault {
  key: CryptoKey;
  iv: Uint8Array<ArrayBuffer>;
  cipher: ArrayBuffer;
}
const keyOf = (owner: string) => owner + "/dav";
const pwOf = (owner: string) => owner + "/vault";
const sessionOf = (id: string) => "webdav:" + id;
export async function secret(owner: string, l: Link) {
  if (!l.remember)
    return String(
      (await chrome.storage.session.get(sessionOf(l.id)))[sessionOf(l.id)] ||
        "",
    );
  const saved = await get<Vault>("system", pwOf(owner));
  if (!saved) return "";
  const raw = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: saved.iv,
      additionalData: new TextEncoder().encode(l.id),
    },
    saved.key,
    saved.cipher,
  );
  return new TextDecoder().decode(raw);
}
export async function connection(owner: string) {
  if (owner === "local") throw new Pause("请先在 NovelAI 登录并刷新页面");
  const l = await get<Link>("system", keyOf(owner));
  if (!l) throw new Pause("请先配置 WebDAV");
  const password = await secret(owner, l);
  if (!password) throw new Pause("请重新输入 WebDAV 应用密码");
  if (
    !(await chrome.permissions.contains({
      origins: ["https://" + address(l.url).hostname + "/*"],
    }))
  )
    throw new Pause("请重新授权 WebDAV 主机");
  const client = new Dav(
    l.url,
    l.login,
    password,
    async () =>
      owner === (await active()) &&
      (await get("system", keyOf(owner)))?.grant === l.grant,
  );
  return { l, client };
}
export async function configureLink(owner: string, m: any) {
  if (owner === "local") throw new Pause("请先登录 NovelAI 并刷新生图页");
  const old = await get<Link>("system", keyOf(owner));
  if (m.op === "forget") {
    if (old) {
      await chrome.storage.session.remove(sessionOf(old.id));
      await put("system", keyOf(owner), {
        ...old,
        remember: false,
        grant: crypto.randomUUID(),
      });
    }
    await del("system", pwOf(owner));
    return;
  }
  const url = address(m.url),
    login = String(m.login || "").trim();
  if (!login || login.includes(":")) throw new Pause("请填写 WebDAV 用户名");
  const same = old && old.login === login && old.url === url.href;
  const password = m.password || (same ? await secret(owner, old) : "");
  if (!password) throw new Pause("请填写应用密码");
  const l: Link = {
    login,
    grant: crypto.randomUUID(),
    url: url.href,
    id: same ? old.id : crypto.randomUUID(),
    remember: !!m.remember,
    stats: !!m.stats,
    config: !!m.config,
    media: !!m.media,
  };
  if (
    !(await chrome.permissions.contains({
      origins: ["https://" + url.hostname + "/*"],
    }))
  )
    throw new Pause("请授权所选主机");
  const client = new Dav(
    url.href,
    login,
    password,
    async () => (await active()) === owner,
  );
  await client.check();
  if (l.media || l.config || l.stats) {
    const dir = "NovelAI/" + owner;
    await client.mkdir(dir);
    await client.verifyConditions(dir);
  }
  let saved: Vault | undefined;
  if (l.remember) {
    const key = await crypto.subtle.generateKey(
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const cipher = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(l.id) },
      key,
      new TextEncoder().encode(password),
    );
    saved = { key, iv, cipher };
  }
  if (old) await chrome.storage.session.remove(sessionOf(old.id));
  if (!l.remember)
    await chrome.storage.session.set({ [sessionOf(l.id)]: password });
  const tx = (await db).transaction("system", "readwrite");
  if (saved) await tx.store.put(saved, pwOf(owner));
  else await tx.store.delete(pwOf(owner));
  await tx.store.put(l, keyOf(owner));
  await tx.done;
}
export async function linkState(owner: string) {
  const link = await get<Link>("system", keyOf(owner));
  return {
    link,
    unlocked:
      !!link &&
      !!(link.remember
        ? await get("system", pwOf(owner))
        : (await chrome.storage.session.get(sessionOf(link.id)))[
            sessionOf(link.id)
          ]),
    syncStatus: await get("system", owner + "/status"),
  };
}
