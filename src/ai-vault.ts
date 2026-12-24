import { del, get, put } from "./db.ts";
import {
  aiOriginPattern,
  aiProfileSchema,
  convertNaturalToPrompt,
  fetchAiModels,
  isLocalAiHost,
  normalizeAiBaseUrl,
  testAiProfile,
  type AiConvertRequest,
  type AiProfile,
  type AiProfileView,
  type AiProtocol,
} from "./ai.ts";
import {
  canonicalAiPayload,
  decryptAiSyncPayload,
  encryptAiSyncPayload,
  makeDeletedAiItem,
  mergeAiSyncedItems,
  sha256Hex,
  type AiSyncEnvelope,
  type AiSyncedItem,
  type AiSyncPayload,
} from "./ai-sync.ts";

interface EncryptedSecret {
  key: CryptoKey;
  iv: Uint8Array<ArrayBuffer>;
  cipher: ArrayBuffer;
}

export interface AiSyncConfig {
  enabled: boolean;
  rememberPassphrase: boolean;
}

export interface AiSyncStatus {
  state: "ok" | "need_passphrase" | "wrong_passphrase";
  message: string;
  at: number;
}

interface AiTombstone {
  id: string;
  updatedAt: number;
  protocol?: AiProtocol;
}

interface CachedEnvelope {
  fingerprint: string;
  envelope: AiSyncEnvelope;
}

interface PendingEnvelope {
  envelope: AiSyncEnvelope;
  at: number;
}

const PROFILES_KEY = "ai/profiles";
const ACTIVE_KEY = "ai/active";
const TOMBSTONES_KEY = "ai/tombstones";
const SYNC_CFG_KEY = "ai/syncConfig";
const SYNC_PASS_DB_KEY = "ai/syncPassphrase";
const SYNC_PASS_SESSION_KEY = "ai-sync-passphrase";
const secretKeyOf = (id: string) => "ai/secret/" + id;
const sessionKeyOf = (id: string) => "ai-key:" + id;
const lastEnvelopeKeyOf = (owner: string) => "ai/lastEnvelope/" + owner;
const pendingEnvelopeKeyOf = (owner: string) => "ai/pendingEnvelope/" + owner;
const syncStatusKeyOf = (owner: string) => "ai/syncStatus/" + owner;

async function readProfiles(): Promise<AiProfile[]> {
  const raw = await get<AiProfile[]>("system", PROFILES_KEY);
  if (!Array.isArray(raw)) return [];
  const valid: AiProfile[] = [];
  for (const item of raw) {
    const parsed = aiProfileSchema.safeParse(item);
    if (parsed.success) valid.push(parsed.data);
  }
  return valid;
}

async function readTombstones(): Promise<AiTombstone[]> {
  const raw = await get<AiTombstone[]>("system", TOMBSTONES_KEY);
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (x) =>
      x &&
      typeof x.id === "string" &&
      typeof x.updatedAt === "number" &&
      Number.isFinite(x.updatedAt),
  );
}

async function readSyncConfig(): Promise<AiSyncConfig> {
  const raw = await get<AiSyncConfig | undefined>("system", SYNC_CFG_KEY);
  return {
    enabled: raw?.enabled !== false,
    rememberPassphrase: raw?.rememberPassphrase !== false,
  };
}

async function readSecret(profile: AiProfile): Promise<string> {
  if (!profile.rememberKey) {
    const k = sessionKeyOf(profile.id);
    return String((await chrome.storage.session.get(k))[k] || "");
  }
  const saved = await get<EncryptedSecret>("system", secretKeyOf(profile.id));
  if (!saved) return "";
  try {
    const raw = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: saved.iv,
        additionalData: new TextEncoder().encode(profile.id),
      },
      saved.key,
      saved.cipher,
    );
    return new TextDecoder().decode(raw);
  } catch {
    return "";
  }
}

async function hasSecret(profile: AiProfile): Promise<boolean> {
  if (!profile.rememberKey) {
    const k = sessionKeyOf(profile.id);
    return Boolean((await chrome.storage.session.get(k))[k]);
  }
  return Boolean(await get("system", secretKeyOf(profile.id)));
}

async function writeSecret(
  id: string,
  rememberKey: boolean,
  apiKey: string,
): Promise<void> {
  const sk = sessionKeyOf(id);
  const dk = secretKeyOf(id);
  if (!apiKey) {
    await chrome.storage.session.remove(sk);
    await del("system", dk);
    return;
  }
  if (!rememberKey) {
    await del("system", dk);
    await chrome.storage.session.set({ [sk]: apiKey });
    return;
  }
  const key = await crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(id) },
    key,
    new TextEncoder().encode(apiKey),
  );
  await chrome.storage.session.remove(sk);
  await put("system", dk, { key, iv, cipher } satisfies EncryptedSecret);
}

async function readSyncPassphrase(cfg?: AiSyncConfig): Promise<string> {
  const c = cfg ?? (await readSyncConfig());
  if (!c.rememberPassphrase) {
    return String(
      (await chrome.storage.session.get(SYNC_PASS_SESSION_KEY))[
        SYNC_PASS_SESSION_KEY
      ] || "",
    );
  }
  const saved = await get<EncryptedSecret>("system", SYNC_PASS_DB_KEY);
  if (!saved) return "";
  try {
    const raw = await crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: saved.iv,
        additionalData: new TextEncoder().encode("ai-sync-passphrase"),
      },
      saved.key,
      saved.cipher,
    );
    return new TextDecoder().decode(raw);
  } catch {
    return "";
  }
}

async function hasSyncPassphrase(cfg?: AiSyncConfig): Promise<boolean> {
  const c = cfg ?? (await readSyncConfig());
  if (!c.rememberPassphrase) {
    return Boolean(
      (await chrome.storage.session.get(SYNC_PASS_SESSION_KEY))[
        SYNC_PASS_SESSION_KEY
      ],
    );
  }
  return Boolean(await get("system", SYNC_PASS_DB_KEY));
}

async function writeSyncPassphrase(
  remember: boolean,
  passphrase: string,
): Promise<void> {
  if (!passphrase) {
    await chrome.storage.session.remove(SYNC_PASS_SESSION_KEY);
    await del("system", SYNC_PASS_DB_KEY);
    return;
  }
  if (!remember) {
    await del("system", SYNC_PASS_DB_KEY);
    await chrome.storage.session.set({ [SYNC_PASS_SESSION_KEY]: passphrase });
    return;
  }
  const key = await crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = await crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv,
      additionalData: new TextEncoder().encode("ai-sync-passphrase"),
    },
    key,
    new TextEncoder().encode(passphrase),
  );
  await chrome.storage.session.remove(SYNC_PASS_SESSION_KEY);
  await put("system", SYNC_PASS_DB_KEY, {
    key,
    iv,
    cipher,
  } satisfies EncryptedSecret);
}

async function ensureHostPermission(baseUrl: string): Promise<void> {
  const pattern = aiOriginPattern(baseUrl);
  const granted = await chrome.permissions.contains({ origins: [pattern] });
  if (!granted) {
    throw Error(`尚未授权访问主机 ${pattern}，请在侧栏点击确认授权后重试`);
  }
}

async function collectLocalSyncedItems(): Promise<AiSyncedItem[]> {
  const profiles = await readProfiles();
  const tombstones = await readTombstones();
  const items: AiSyncedItem[] = [];
  const liveIds = new Set<string>();

  for (const p of profiles) {
    liveIds.add(p.id);
    const key = p.rememberKey ? await readSecret(p) : "";
    items.push({
      id: p.id,
      name: p.name,
      protocol: p.protocol,
      baseUrl: p.baseUrl,
      model: p.model,
      apiKey: key,
      ...(typeof p.temperature === "number"
        ? { temperature: p.temperature }
        : {}),
      ...(p.customSystemPrompt
        ? { customSystemPrompt: p.customSystemPrompt }
        : {}),
      createdAt: p.createdAt ?? p.updatedAt ?? Date.now(),
      updatedAt: p.updatedAt ?? p.createdAt ?? Date.now(),
    });
  }

  for (const t of tombstones) {
    if (!liveIds.has(t.id)) {
      items.push(makeDeletedAiItem(t.id, t.updatedAt, t.protocol));
    }
  }
  return items;
}

async function applyMergedAiItems(
  merged: AiSyncedItem[],
  remoteActiveId?: string,
): Promise<void> {
  const existingProfiles = await readProfiles();
  const existingMap = new Map(existingProfiles.map((p) => [p.id, p]));
  const nextProfiles: AiProfile[] = [];
  const nextTombstones: AiTombstone[] = [];

  for (const item of merged) {
    if (item.deleted) {
      nextTombstones.push({
        id: item.id,
        updatedAt: item.updatedAt,
        protocol: item.protocol,
      });
      await chrome.storage.session.remove(sessionKeyOf(item.id));
      await del("system", secretKeyOf(item.id));
      continue;
    }

    const prev = existingMap.get(item.id);
    let baseUrl: string;
    try {
      baseUrl = normalizeAiBaseUrl(item.baseUrl, item.protocol);
    } catch {
      continue;
    }
    const rememberKey = item.apiKey ? true : (prev?.rememberKey ?? true);
    const parsed = aiProfileSchema.safeParse({
      id: item.id,
      name: item.name || prev?.name || "AI 配置",
      protocol: item.protocol,
      baseUrl,
      model: item.model || prev?.model || "",
      rememberKey,
      ...(typeof item.temperature === "number"
        ? { temperature: item.temperature }
        : {}),
      ...(item.customSystemPrompt
        ? { customSystemPrompt: item.customSystemPrompt }
        : {}),
      createdAt: item.createdAt ?? prev?.createdAt ?? item.updatedAt,
      updatedAt: item.updatedAt,
    });
    if (!parsed.success) continue;
    nextProfiles.push(parsed.data);

    if (item.apiKey) {
      await writeSecret(item.id, true, item.apiKey);
    } else if (!prev) {
      await writeSecret(item.id, rememberKey, "");
    }
  }

  await put("system", PROFILES_KEY, nextProfiles);
  await put("system", TOMBSTONES_KEY, nextTombstones.slice(0, 64));

  const currentActive = String((await get<string>("system", ACTIVE_KEY)) || "");
  if (!nextProfiles.some((p) => p.id === currentActive)) {
    const nextActive =
      remoteActiveId && nextProfiles.some((p) => p.id === remoteActiveId)
        ? remoteActiveId
        : (nextProfiles[0]?.id ?? "");
    await put("system", ACTIVE_KEY, nextActive);
  }
}

export async function aiState(owner = "local"): Promise<{
  profiles: AiProfileView[];
  activeId: string;
  sync: {
    enabled: boolean;
    rememberPassphrase: boolean;
    hasPassphrase: boolean;
    hasPendingRemote: boolean;
    status: AiSyncStatus | null;
  };
}> {
  const list = await readProfiles();
  const storedActive = String((await get<string>("system", ACTIVE_KEY)) || "");
  const activeId = list.some((p) => p.id === storedActive)
    ? storedActive
    : (list[0]?.id ?? "");
  const profiles: AiProfileView[] = await Promise.all(
    list.map(async (p) => ({
      ...p,
      hasKey: await hasSecret(p),
    })),
  );
  const cfg = await readSyncConfig();
  const pending =
    owner !== "local"
      ? await get<PendingEnvelope | undefined>(
          "system",
          pendingEnvelopeKeyOf(owner),
        )
      : undefined;
  const status =
    owner !== "local"
      ? ((await get<AiSyncStatus | null>("system", syncStatusKeyOf(owner))) ??
        null)
      : null;
  return {
    profiles,
    activeId,
    sync: {
      enabled: cfg.enabled,
      rememberPassphrase: cfg.rememberPassphrase,
      hasPassphrase: await hasSyncPassphrase(cfg),
      hasPendingRemote: Boolean(pending?.envelope),
      status,
    },
  };
}

export async function configureAiSync(
  owner: string,
  input: {
    enabled?: boolean;
    passphrase?: string;
    rememberPassphrase?: boolean;
    clearPassphrase?: boolean;
    forceReset?: boolean;
  },
): Promise<{ message: string; merged: boolean }> {
  const prevCfg = await readSyncConfig();
  const nextCfg: AiSyncConfig = {
    enabled:
      typeof input.enabled === "boolean" ? input.enabled : prevCfg.enabled,
    rememberPassphrase:
      typeof input.rememberPassphrase === "boolean"
        ? input.rememberPassphrase
        : prevCfg.rememberPassphrase,
  };

  let nextPass =
    typeof input.passphrase === "string" ? input.passphrase.trim() : "";
  if (input.clearPassphrase) {
    nextPass = "";
  } else if (!nextPass) {
    nextPass = await readSyncPassphrase(prevCfg);
  } else if (nextPass.length < 6) {
    throw Error("AI 同步口令至少需要 6 位字符");
  }

  let merged = false;
  if (nextCfg.enabled && nextPass && owner !== "local") {
    const pending = await get<PendingEnvelope | undefined>(
      "system",
      pendingEnvelopeKeyOf(owner),
    );
    if (pending?.envelope) {
      try {
        const remote = await decryptAiSyncPayload(
          pending.envelope,
          nextPass,
          owner,
        );
        const local = await collectLocalSyncedItems();
        const res = mergeAiSyncedItems(local, remote.items);
        if (res.changed) {
          await applyMergedAiItems(res.merged, remote.activeId);
          merged = true;
        }
        await del("system", pendingEnvelopeKeyOf(owner));
        await put("system", syncStatusKeyOf(owner), {
          state: "ok",
          message: "已用口令解锁并合并云端 AI 配置",
          at: Date.now(),
        } satisfies AiSyncStatus);
      } catch {
        if (!input.forceReset) {
          throw Error(
            "该口令无法解密云端已有的 AI 配置，请核对口令；若忘记旧口令，可勾选「覆盖旧云端密文」后保存",
          );
        }
        await del("system", pendingEnvelopeKeyOf(owner));
        await del("system", syncStatusKeyOf(owner));
      }
    }
  }

  await put("system", SYNC_CFG_KEY, nextCfg);
  await writeSyncPassphrase(nextCfg.rememberPassphrase, nextPass);
  if (owner !== "local") {
    await del("system", lastEnvelopeKeyOf(owner));
    if (!nextCfg.enabled) {
      await del("system", syncStatusKeyOf(owner));
    }
  }

  if (!nextCfg.enabled) {
    return {
      message: "已关闭 AI 配置跨设备同步（本机配置保留）",
      merged: false,
    };
  }
  if (input.clearPassphrase) {
    return { message: "已清除本机 AI 同步口令", merged: false };
  }
  if (merged) {
    return { message: "已解锁并合并云端 AI 配置", merged: true };
  }
  if (!nextPass) {
    return { message: "已开启 AI 同步，请设置加密口令后生效", merged: false };
  }
  return { message: "AI 端到端加密同步设置已保存", merged: false };
}

export async function buildAiSyncEnvelope(
  owner: string,
): Promise<AiSyncEnvelope | undefined> {
  if (!owner || owner === "local") return undefined;
  const cfg = await readSyncConfig();
  if (!cfg.enabled) return undefined;
  const passphrase = await readSyncPassphrase(cfg);
  if (!passphrase) return undefined;

  const items = await collectLocalSyncedItems();
  if (!items.length) return undefined;

  const activeId = String((await get<string>("system", ACTIVE_KEY)) || "");
  const payload: AiSyncPayload = {
    v: 1,
    items,
    ...(activeId ? { activeId } : {}),
  };
  const fingerprint = await sha256Hex(
    owner + "\0" + passphrase + "\0" + canonicalAiPayload(payload),
  );
  const cached = await get<CachedEnvelope | undefined>(
    "system",
    lastEnvelopeKeyOf(owner),
  );
  if (cached?.fingerprint === fingerprint && cached.envelope) {
    return cached.envelope;
  }
  const envelope = await encryptAiSyncPayload(payload, passphrase, owner);
  await put("system", lastEnvelopeKeyOf(owner), {
    fingerprint,
    envelope,
  } satisfies CachedEnvelope);
  return envelope;
}

export async function receiveAiSyncEnvelope(
  owner: string,
  envelope: AiSyncEnvelope,
): Promise<{ applied: boolean; locked: boolean }> {
  if (!owner || owner === "local") return { applied: false, locked: false };
  const cfg = await readSyncConfig();
  if (!cfg.enabled) return { applied: false, locked: false };

  const passphrase = await readSyncPassphrase(cfg);
  if (!passphrase) {
    await put("system", pendingEnvelopeKeyOf(owner), {
      envelope,
      at: Date.now(),
    } satisfies PendingEnvelope);
    await put("system", syncStatusKeyOf(owner), {
      state: "need_passphrase",
      message: "发现云端加密 AI 配置，请在「设置 → AI」输入同步口令解锁",
      at: Date.now(),
    } satisfies AiSyncStatus);
    return { applied: false, locked: true };
  }

  let remote: AiSyncPayload;
  try {
    remote = await decryptAiSyncPayload(envelope, passphrase, owner);
  } catch {
    await put("system", pendingEnvelopeKeyOf(owner), {
      envelope,
      at: Date.now(),
    } satisfies PendingEnvelope);
    await put("system", syncStatusKeyOf(owner), {
      state: "wrong_passphrase",
      message: "云端 AI 配置口令不匹配，请在「设置 → AI」核对同步口令",
      at: Date.now(),
    } satisfies AiSyncStatus);
    return { applied: false, locked: true };
  }

  const local = await collectLocalSyncedItems();
  const { merged, changed } = mergeAiSyncedItems(local, remote.items);
  if (changed) {
    await applyMergedAiItems(merged, remote.activeId);
    await del("system", lastEnvelopeKeyOf(owner));
  }
  await del("system", pendingEnvelopeKeyOf(owner));
  await put("system", syncStatusKeyOf(owner), {
    state: "ok",
    message: changed ? "已从云端合并 AI 配置" : "AI 配置已与云端同步",
    at: Date.now(),
  } satisfies AiSyncStatus);
  return { applied: changed, locked: false };
}

export async function saveAiProfile(input: {
  id?: string;
  name: string;
  protocol: AiProtocol;
  baseUrl: string;
  model: string;
  apiKey?: string;
  clearKey?: boolean;
  rememberKey?: boolean;
  temperature?: number;
  customSystemPrompt?: string;
  setActive?: boolean;
}): Promise<{ profile: AiProfileView; activeId: string }> {
  const list = await readProfiles();
  const id =
    input.id && list.some((p) => p.id === input.id)
      ? input.id
      : crypto.randomUUID();
  const existing = list.find((p) => p.id === id);
  const baseUrl = normalizeAiBaseUrl(input.baseUrl, input.protocol);
  const rememberKey = input.rememberKey !== false;
  const now = Date.now();
  const profile = aiProfileSchema.parse({
    id,
    name: String(input.name || "").trim(),
    protocol: input.protocol,
    baseUrl,
    model: String(input.model || "").trim(),
    rememberKey,
    ...(typeof input.temperature === "number" &&
    Number.isFinite(input.temperature)
      ? { temperature: Math.max(0, Math.min(2, input.temperature)) }
      : {}),
    ...(input.customSystemPrompt?.trim()
      ? { customSystemPrompt: input.customSystemPrompt.trim() }
      : {}),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  });

  const incomingKey =
    typeof input.apiKey === "string" ? input.apiKey.trim() : "";
  let finalKey = incomingKey;
  if (!finalKey && !input.clearKey && existing) {
    finalKey = await readSecret(existing);
  }

  const isLocal = isLocalAiHost(new URL(baseUrl).hostname);
  if (!finalKey && !isLocal) {
    throw Error("远程 AI 服务请填写 API Key");
  }

  await writeSecret(id, rememberKey, finalKey);
  const next = existing
    ? list.map((p) => (p.id === id ? profile : p))
    : [profile, ...list];
  await put("system", PROFILES_KEY, next);

  const tombstones = (await readTombstones()).filter((t) => t.id !== id);
  await put("system", TOMBSTONES_KEY, tombstones);

  let activeId = String((await get<string>("system", ACTIVE_KEY)) || "");
  if (input.setActive || !activeId || !next.some((p) => p.id === activeId)) {
    activeId = id;
    await put("system", ACTIVE_KEY, activeId);
  }
  return {
    profile: { ...profile, hasKey: Boolean(finalKey) },
    activeId,
  };
}

export async function deleteAiProfile(id: string): Promise<string> {
  const list = await readProfiles();
  const removed = list.find((p) => p.id === id);
  const next = list.filter((p) => p.id !== id);
  await chrome.storage.session.remove(sessionKeyOf(id));
  await del("system", secretKeyOf(id));
  await put("system", PROFILES_KEY, next);
  if (removed) {
    const tombstones = [
      { id, updatedAt: Date.now(), protocol: removed.protocol },
      ...(await readTombstones()).filter((t) => t.id !== id),
    ].slice(0, 64);
    await put("system", TOMBSTONES_KEY, tombstones);
  }
  const current = String((await get<string>("system", ACTIVE_KEY)) || "");
  const activeId =
    current === id || !next.some((p) => p.id === current)
      ? (next[0]?.id ?? "")
      : current;
  await put("system", ACTIVE_KEY, activeId);
  return activeId;
}

export async function selectAiProfile(id: string): Promise<string> {
  const list = await readProfiles();
  if (!list.some((p) => p.id === id)) throw Error("未找到指定的 AI 配置");
  await put("system", ACTIVE_KEY, id);
  return id;
}

export async function testAiConfig(input: {
  id?: string;
  protocol: AiProtocol;
  baseUrl: string;
  model: string;
  apiKey?: string;
}) {
  const baseUrl = normalizeAiBaseUrl(input.baseUrl, input.protocol);
  const model = String(input.model || "").trim();
  if (!model) throw Error("请先填写模型名称");
  await ensureHostPermission(baseUrl);
  let key = String(input.apiKey || "").trim();
  if (!key && input.id) {
    const list = await readProfiles();
    const existing = list.find((p) => p.id === input.id);
    if (existing) key = await readSecret(existing);
  }
  return testAiProfile({ protocol: input.protocol, baseUrl, model }, key);
}

export async function listAiModels(input: {
  id?: string;
  protocol: AiProtocol;
  baseUrl: string;
  apiKey?: string;
}) {
  const baseUrl = normalizeAiBaseUrl(input.baseUrl, input.protocol);
  await ensureHostPermission(baseUrl);
  let key = String(input.apiKey || "").trim();
  if (!key && input.id) {
    const list = await readProfiles();
    const existing = list.find((p) => p.id === input.id);
    if (existing) key = await readSecret(existing);
  }
  return fetchAiModels({ protocol: input.protocol, baseUrl }, key);
}

export async function runAiConvert(input: {
  profileId?: string;
  request: AiConvertRequest;
}) {
  const list = await readProfiles();
  if (!list.length) {
    throw Error("请先在「设置 → AI」中添加并配置一个 AI 接口");
  }
  const activeId = String((await get<string>("system", ACTIVE_KEY)) || "");
  const profile =
    list.find((p) => p.id === input.profileId) ??
    list.find((p) => p.id === activeId) ??
    list[0];
  await ensureHostPermission(profile.baseUrl);
  const apiKey = await readSecret(profile);
  if (!apiKey && !isLocalAiHost(new URL(profile.baseUrl).hostname)) {
    throw Error(
      `配置「${profile.name}」的 API Key 未解锁或已失效，请在「设置 → AI」重新输入`,
    );
  }
  return convertNaturalToPrompt(profile, apiKey, input.request);
}
