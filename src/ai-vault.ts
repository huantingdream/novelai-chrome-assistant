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

interface EncryptedSecret {
  key: CryptoKey;
  iv: Uint8Array<ArrayBuffer>;
  cipher: ArrayBuffer;
}

const PROFILES_KEY = "ai/profiles";
const ACTIVE_KEY = "ai/active";
const secretKeyOf = (id: string) => "ai/secret/" + id;
const sessionKeyOf = (id: string) => "ai-key:" + id;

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

async function ensureHostPermission(baseUrl: string): Promise<void> {
  const pattern = aiOriginPattern(baseUrl);
  const granted = await chrome.permissions.contains({ origins: [pattern] });
  if (!granted) {
    throw Error(`尚未授权访问主机 ${pattern}，请在侧栏点击确认授权后重试`);
  }
}

export async function aiState(): Promise<{
  profiles: AiProfileView[];
  activeId: string;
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
  return { profiles, activeId };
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
  const next = list.filter((p) => p.id !== id);
  await chrome.storage.session.remove(sessionKeyOf(id));
  await del("system", secretKeyOf(id));
  await put("system", PROFILES_KEY, next);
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
