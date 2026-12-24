import { deflateSync, inflateSync } from "fflate";
import { active, all, get, put, user } from "./db.ts";
import { Pause, Temporary } from "./dav.ts";
import { syncData } from "./drive-data.ts";
import { buildAiSyncEnvelope } from "./ai-vault.ts";
import { pack, type Pack } from "./merge.ts";
import { receive } from "./sync.ts";
import { changed } from "./attach.ts";

export interface SyncStorageLike {
  get(keys?: string | string[] | null): Promise<Record<string, any>>;
  set(items: Record<string, any>): Promise<void>;
  remove(keys: string | string[]): Promise<void>;
}

export const CHUNK_CHARS = 7000;
export const MAX_CHUNKS = 12;
export const MAX_SYNC_BYTES = CHUNK_CHARS * MAX_CHUNKS;

export const chromeSyncPrefix = (owner: string) =>
  "nai:c1:" + owner.slice(0, 16) + ":";

function toBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 0x4000)
    out += String.fromCharCode(...bytes.subarray(i, i + 0x4000));
  return btoa(out);
}

function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(input),
  );
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

export async function readChromeSnapshot(
  area: SyncStorageLike,
  owner: string,
): Promise<{ raw: string; pack: Pack; bytes: number; chunks: number } | null> {
  const pfx = chromeSyncPrefix(owner);
  const metaKey = pfx + "m";
  const meta = (await area.get(metaKey))[metaKey];
  if (!meta) return null;
  if (
    typeof meta !== "object" ||
    meta.v !== 1 ||
    meta.owner !== owner ||
    !Number.isInteger(meta.n) ||
    meta.n < 1 ||
    meta.n > MAX_CHUNKS ||
    typeof meta.hash !== "string"
  )
    throw new Pause("Chrome 云端同步版本不兼容或账号不符");
  const keys = Array.from({ length: meta.n }, (_, i) => pfx + i);
  const rows = await area.get(keys);
  let b64 = "";
  for (const k of keys) {
    if (typeof rows[k] !== "string" || !rows[k].length)
      throw new Temporary("Chrome 正在从云端同步分片，稍后自动合并");
    b64 += rows[k];
  }
  if ((await sha256Hex(b64)) !== meta.hash)
    throw new Temporary("Chrome 云端分片仍在传输中，稍后自动合并");
  let raw: string;
  try {
    raw = new TextDecoder().decode(inflateSync(fromBase64(b64)));
  } catch {
    throw new Pause("无法解压 Chrome 同步数据，已保留本机记录");
  }
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(raw);
  } catch {
    throw new Pause("Chrome 同步数据损坏，已保留本机记录");
  }
  const parsed = pack.safeParse(parsedJson);
  if (!parsed.success || parsed.data.owner !== owner)
    throw new Pause("Chrome 同步快照校验失败，已保留本机记录");
  return { raw, pack: parsed.data, bytes: b64.length, chunks: meta.n };
}

export async function writeChromeSnapshot(
  area: SyncStorageLike,
  owner: string,
  raw: string,
): Promise<{ bytes: number; chunks: number }> {
  const verified = pack.parse(JSON.parse(raw));
  if (verified.owner !== owner) throw new Pause("账号不匹配，已取消同步写入");
  const compressed = deflateSync(new TextEncoder().encode(raw), { level: 9 });
  const b64 = toBase64(compressed);
  if (b64.length > MAX_SYNC_BYTES)
    throw new Pause(
      "预设数据超出 Chrome 原生同步容量（上限约 84 KB 压缩数据），请改用 Google Drive 或 WebDAV",
    );
  const chunks: string[] = [];
  for (let i = 0; i < b64.length; i += CHUNK_CHARS)
    chunks.push(b64.slice(i, i + CHUNK_CHARS));
  const pfx = chromeSyncPrefix(owner);
  const metaKey = pfx + "m";
  const oldN = Number((await area.get(metaKey))[metaKey]?.n) || 0;
  const hash = await sha256Hex(b64);
  const batch: Record<string, any> = {
    [metaKey]: {
      v: 1,
      owner,
      n: chunks.length,
      hash,
      at: Date.now(),
    },
  };
  chunks.forEach((chunk, i) => {
    batch[pfx + i] = chunk;
  });
  await area.set(batch);
  if (oldN > chunks.length) {
    const stale = Array.from(
      { length: oldN - chunks.length },
      (_, i) => pfx + (chunks.length + i),
    );
    await area.remove(stale);
  }
  return { bytes: b64.length, chunks: chunks.length };
}

export async function exchangeChromeSync(
  area: SyncStorageLike,
  owner: string,
  apply: (remote: Pack | null) => Promise<string>,
): Promise<{ wrote: boolean; bytes: number }> {
  const prev = await readChromeSnapshot(area, owner);
  const next = await apply(prev?.pack ?? null);
  if (prev && prev.raw === next) return { wrote: false, bytes: prev.bytes };
  const res = await writeChromeSnapshot(area, owner, next);
  return { wrote: true, bytes: res.bytes };
}

type ChromeSyncCfg = { enabled: boolean; grant: string };
type ChromeSyncStatus = {
  message: string;
  at: number;
  halt: boolean;
  bytes?: number;
};

const cfgKey = (owner: string) => owner + "/chromeSync";
const statusKey = (owner: string) => owner + "/chromeSyncStatus";

export async function chromeSyncState(owner: string) {
  if (owner === "local") return { chromeSync: null, chromeStatus: null };
  const cfg = await get<ChromeSyncCfg | undefined>("system", cfgKey(owner));
  return {
    chromeSync: cfg?.enabled ? { enabled: true } : null,
    chromeStatus: cfg?.enabled
      ? ((await get<ChromeSyncStatus | null>("system", statusKey(owner))) ??
        null)
      : null,
  };
}

export async function setChromeSync(owner: string, enabled: boolean) {
  if (owner === "local" || owner !== (await active()))
    throw new Pause("请先在用量页核对 NovelAI 账号");
  const next: ChromeSyncCfg = { enabled, grant: crypto.randomUUID() };
  await put("system", cfgKey(owner), next);
  await put("system", statusKey(owner), null);
  if (!enabled) return "已停止 Chrome 账号同步，云端备份仍保留";
  return syncChrome(true, owner);
}

export async function syncChrome(manual = false, expected?: string) {
  const owner = await active();
  if (owner === "local" || (expected && expected !== owner)) return;
  const cfg = await get<ChromeSyncCfg | undefined>("system", cfgKey(owner));
  if (!cfg?.enabled) return;
  const current = async () =>
    owner === (await active()) &&
    (await get<ChromeSyncCfg | undefined>("system", cfgKey(owner)))?.grant ===
      cfg.grant;
  return navigator.locks.request("data-sync", async () => {
    if (!(await current())) return "同步状态已变更";
    const prev = await get<ChromeSyncStatus | null>("system", statusKey(owner));
    if (!manual && prev?.halt) return;
    let message = "",
      halt = false,
      bytes = prev?.bytes;
    try {
      const result = await exchangeChromeSync(
        chrome.storage.sync,
        owner,
        async (remote) => {
          if (remote) {
            if (!(await current())) throw new Pause("账号已切换，已暂停同步");
            await receive(owner, remote, { config: true, stats: false });
          }
          const u = await user(owner);
          const conflicts = (await all("conflicts", owner)).length;
          if (conflicts && u.settings.policy.conflict === "ask")
            throw new Pause("有版本冲突，请到任务页选择");
          message = conflicts ? "已保留冲突版本，请到任务页处理" : "";
          const aiSync = await buildAiSyncEnvelope(owner);
          return syncData(u, [], { config: true, stats: false }, aiSync);
        },
      );
      bytes = result.bytes;
      message ||= result.wrote ? "Chrome 账号同步完成" : "Chrome 云端已是最新";
    } catch (e) {
      message =
        e instanceof Pause || e instanceof Temporary
          ? e.message
          : "Chrome 同步未完成，请确认浏览器已登录 Google 账号并开启同步";
      halt =
        e instanceof Pause ||
        e instanceof SyntaxError ||
        (await user(owner)).settings.policy.offline === "ask";
    }
    if (await current()) {
      await put("system", statusKey(owner), {
        message,
        at: Date.now(),
        halt,
        bytes,
      });
      changed();
    }
    return message;
  });
}

let syncTimer: ReturnType<typeof setTimeout> | undefined;
export function scheduleChromeSync(delayMs = 1500) {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => {
    void syncChrome(false);
  }, delayMs);
}

export function watchChromeSync() {
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "sync") return;
    if (
      Object.keys(changes).some(
        (k) => k.startsWith("nai:c1:") && k.endsWith(":m"),
      )
    )
      scheduleChromeSync(1200);
  });
}
