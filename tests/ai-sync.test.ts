import test from "node:test";
import assert from "node:assert/strict";
import {
  decryptAiSyncPayload,
  encryptAiSyncPayload,
  makeDeletedAiItem,
  mergeAiSyncedItems,
  type AiSyncedItem,
  type AiSyncPayload,
} from "../src/ai-sync.ts";
import { pack } from "../src/merge.ts";

const OWNER_A = "a".repeat(32);
const OWNER_B = "b".repeat(32);

test("encryptAiSyncPayload / decryptAiSyncPayload protect API keys with PBKDF2 + AES-GCM + owner AAD", async () => {
  const payload: AiSyncPayload = {
    v: 1,
    activeId: "11111111-1111-4111-8111-111111111111",
    items: [
      {
        id: "11111111-1111-4111-8111-111111111111",
        name: "My OpenAI",
        protocol: "openai",
        baseUrl: "https://api.openai.com/v1",
        model: "gpt-5-mini",
        apiKey: "sk-super-secret-value-9999",
        temperature: 0.7,
        updatedAt: 1700000000000,
      },
    ],
  };

  await assert.rejects(
    () => encryptAiSyncPayload(payload, "12345", OWNER_A, 100_000),
    /至少需要 6 位/,
  );

  const env = await encryptAiSyncPayload(
    payload,
    "my-strong-pass",
    OWNER_A,
    100_000,
  );
  const rawJson = JSON.stringify(env);
  assert.equal(rawJson.includes("sk-super-secret-value-9999"), false);
  assert.equal(rawJson.includes("My OpenAI"), false);
  assert.equal(rawJson.includes("gpt-5-mini"), false);

  // Validated by Pack schema alongside normal sync data
  const validPack = pack.parse({
    schema: 1,
    owner: OWNER_A,
    aiSync: env,
  });
  assert.equal(validPack.aiSync?.v, 1);

  // Decrypts cleanly with matching passphrase + owner
  const restored = await decryptAiSyncPayload(env, "my-strong-pass", OWNER_A);
  assert.deepEqual(restored.items, payload.items);
  assert.equal(restored.activeId, payload.activeId);

  // Wrong passphrase fails
  await assert.rejects(
    () => decryptAiSyncPayload(env, "wrong-passphrase", OWNER_A),
    /口令不匹配/,
  );

  // Wrong owner (AAD mismatch) fails
  await assert.rejects(
    () => decryptAiSyncPayload(env, "my-strong-pass", OWNER_B),
    /口令不匹配/,
  );

  // Tampered ciphertext fails GCM auth
  const tampered = { ...env, ct: env.ct.slice(0, -4) + "AAAA" };
  await assert.rejects(
    () => decryptAiSyncPayload(tampered, "my-strong-pass", OWNER_A),
    /口令不匹配/,
  );
});

test("mergeAiSyncedItems merges disjoint items, prefers newer edits, and propagates tombstones", () => {
  const id1 = "11111111-1111-4111-8111-111111111111";
  const id2 = "22222222-2222-4222-8222-222222222222";
  const id3 = "33333333-3333-4333-8333-333333333333";

  const local: AiSyncedItem[] = [
    {
      id: id1,
      name: "DeepSeek Old",
      protocol: "openai",
      baseUrl: "https://api.deepseek.com/v1",
      model: "deepseek-chat",
      apiKey: "sk-old",
      updatedAt: 1000,
    },
    {
      id: id2,
      name: "To Be Deleted",
      protocol: "gemini",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      model: "gemini-2.5-flash",
      apiKey: "gem-key",
      updatedAt: 2000,
    },
  ];

  const remote: AiSyncedItem[] = [
    {
      id: id1,
      name: "DeepSeek New",
      protocol: "openai",
      baseUrl: "https://api.deepseek.com/v1",
      model: "deepseek-reasoner",
      apiKey: "sk-new",
      updatedAt: 3000,
    },
    makeDeletedAiItem(id2, 2500, "gemini"),
    {
      id: id3,
      name: "Claude Remote",
      protocol: "claude",
      baseUrl: "https://api.anthropic.com/v1",
      model: "claude-sonnet-4-20250514",
      apiKey: "sk-ant-remote",
      updatedAt: 1500,
    },
  ];

  const { merged, changed } = mergeAiSyncedItems(local, remote);
  assert.equal(changed, true);
  assert.equal(merged.length, 3);
  const byId = new Map(merged.map((x) => [x.id, x]));
  assert.equal(byId.get(id1)?.name, "DeepSeek New");
  assert.equal(byId.get(id1)?.apiKey, "sk-new");
  assert.equal(byId.get(id2)?.deleted, true);
  assert.equal(byId.get(id3)?.name, "Claude Remote");
});
