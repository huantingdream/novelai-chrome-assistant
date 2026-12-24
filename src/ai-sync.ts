import { z } from "zod";
import { aiProtocol, type AiProtocol } from "./ai.ts";

export const AI_SYNC_KDF_ITERATIONS = 210_000;

export const aiSyncEnvelope = z.object({
  v: z.literal(1),
  kdf: z.literal("PBKDF2-SHA256"),
  iter: z.number().int().min(100_000).max(1_000_000),
  salt: z.string().min(16).max(64),
  iv: z.string().min(12).max(32),
  ct: z.string().min(16).max(200_000),
  updatedAt: z.number().int().positive(),
});

export type AiSyncEnvelope = z.infer<typeof aiSyncEnvelope>;

export const aiSyncedItemSchema = z.object({
  id: z.uuid(),
  name: z.string().max(60),
  protocol: aiProtocol,
  baseUrl: z.string().max(500),
  model: z.string().max(160),
  apiKey: z.string().max(4096),
  temperature: z.number().min(0).max(2).optional(),
  customSystemPrompt: z.string().max(4000).optional(),
  deleted: z.boolean().optional(),
  createdAt: z.number().int().positive().optional(),
  updatedAt: z.number().int().positive(),
});

export type AiSyncedItem = z.infer<typeof aiSyncedItemSchema>;

export const aiSyncPayloadSchema = z.object({
  v: z.literal(1),
  items: aiSyncedItemSchema.array().max(64),
  activeId: z.string().max(64).optional(),
});

export type AiSyncPayload = z.infer<typeof aiSyncPayloadSchema>;

function toBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 0x4000) {
    out += String.fromCharCode(...bytes.subarray(i, i + 0x4000));
  }
  return btoa(out);
}

function fromBase64(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function deriveAesKey(
  passphrase: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
  usage: KeyUsage[],
): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt,
      iterations,
    },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    usage,
  );
}

export function canonicalAiPayload(payload: AiSyncPayload): string {
  const sorted = [...payload.items].sort((a, b) => a.id.localeCompare(b.id));
  return JSON.stringify({
    v: 1,
    items: sorted,
    ...(payload.activeId ? { activeId: payload.activeId } : {}),
  });
}

export async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(input),
  );
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

export async function encryptAiSyncPayload(
  payload: AiSyncPayload,
  passphrase: string,
  owner: string,
  iterations = AI_SYNC_KDF_ITERATIONS,
): Promise<AiSyncEnvelope> {
  const cleanPass = passphrase.trim();
  if (cleanPass.length < 6) {
    throw Error("AI 同步口令至少需要 6 位字符");
  }
  const verified = aiSyncPayloadSchema.parse(payload);
  const salt = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(16)));
  const iv = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(12)));
  const key = await deriveAesKey(cleanPass, salt, iterations, ["encrypt"]);
  const plaintext = new TextEncoder().encode(canonicalAiPayload(verified));
  const aad = new TextEncoder().encode("nai-ai-sync-v1:" + owner);
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: aad },
    key,
    plaintext,
  );
  const updatedAt = Math.max(
    Date.now(),
    ...verified.items.map((x) => x.updatedAt || 0),
  );
  return aiSyncEnvelope.parse({
    v: 1,
    kdf: "PBKDF2-SHA256",
    iter: iterations,
    salt: toBase64(salt),
    iv: toBase64(iv),
    ct: toBase64(new Uint8Array(cipher)),
    updatedAt,
  });
}

export async function decryptAiSyncPayload(
  envelope: AiSyncEnvelope,
  passphrase: string,
  owner: string,
): Promise<AiSyncPayload> {
  const parsed = aiSyncEnvelope.parse(envelope);
  const cleanPass = passphrase.trim();
  if (!cleanPass) throw Error("请先输入 AI 同步口令");
  const salt = fromBase64(parsed.salt);
  const iv = fromBase64(parsed.iv);
  const ct = fromBase64(parsed.ct);
  const key = await deriveAesKey(cleanPass, salt, parsed.iter, ["decrypt"]);
  const aad = new TextEncoder().encode("nai-ai-sync-v1:" + owner);
  let raw: ArrayBuffer;
  try {
    raw = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData: aad },
      key,
      ct,
    );
  } catch {
    throw Error("AI 同步口令不匹配或密文校验失败");
  }
  const text = new TextDecoder().decode(raw);
  return aiSyncPayloadSchema.parse(JSON.parse(text));
}

export function mergeAiSyncedItems(
  local: AiSyncedItem[],
  remote: AiSyncedItem[],
): { merged: AiSyncedItem[]; changed: boolean } {
  const byId = new Map<string, AiSyncedItem>();
  for (const item of local) byId.set(item.id, item);

  let changed = false;
  for (const rem of remote) {
    const cur = byId.get(rem.id);
    if (!cur) {
      byId.set(rem.id, rem);
      changed = true;
      continue;
    }
    if (rem.updatedAt > cur.updatedAt) {
      byId.set(rem.id, rem);
      changed = true;
    } else if (rem.updatedAt === cur.updatedAt) {
      if (rem.deleted && !cur.deleted) {
        byId.set(rem.id, rem);
        changed = true;
      } else if (!cur.deleted && !rem.deleted && !cur.apiKey && rem.apiKey) {
        byId.set(rem.id, { ...cur, apiKey: rem.apiKey });
        changed = true;
      }
    }
  }

  const merged = Array.from(byId.values())
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 64);

  return { merged, changed };
}

export function makeDeletedAiItem(
  id: string,
  updatedAt: number,
  protocol: AiProtocol = "openai",
): AiSyncedItem {
  return {
    id,
    name: "",
    protocol,
    baseUrl: "",
    model: "",
    apiKey: "",
    deleted: true,
    updatedAt,
  };
}
