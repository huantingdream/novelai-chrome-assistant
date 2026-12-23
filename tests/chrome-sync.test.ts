import assert from "node:assert/strict";
import test from "node:test";
import {
  CHUNK_CHARS,
  chromeSyncPrefix,
  exchangeChromeSync,
  readChromeSnapshot,
  writeChromeSnapshot,
  type SyncStorageLike,
} from "../src/chrome-sync.ts";
import { syncData } from "../src/drive-data.ts";
import { merge } from "../src/merge.ts";
import { change, defaults, fresh } from "../src/model.ts";
import { Pause, Temporary } from "../src/dav.ts";
import type { User } from "../src/db.ts";

const owner = "c".repeat(32);

function memorySyncArea() {
  const store = new Map<string, any>();
  let writes = 0;
  const area: SyncStorageLike = {
    async get(keys) {
      if (keys == null) return Object.fromEntries(store);
      const list = Array.isArray(keys) ? keys : [keys];
      const out: Record<string, any> = {};
      for (const k of list) if (store.has(k)) out[k] = store.get(k);
      return out;
    },
    async set(items) {
      writes++;
      for (const [k, v] of Object.entries(items)) {
        // Enforce Chrome sync QUOTA_BYTES_PER_ITEM (8,192 bytes)
        const itemBytes =
          Buffer.byteLength(k, "utf8") +
          Buffer.byteLength(JSON.stringify(v), "utf8");
        assert.ok(
          itemBytes <= 8192,
          `Item ${k} exceeded 8,192 bytes (${itemBytes})`,
        );
        store.set(k, structuredClone(v));
      }
    },
    async remove(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) store.delete(k);
    },
  };
  return { area, store, getWrites: () => writes };
}

function makeUser(names: string[]): User {
  return {
    owner,
    settings: defaults(),
    items: names.map((name, idx) => ({
      ...fresh(),
      name,
      values: {
        ...fresh().values,
        prompt: `scenic landscape #${idx}, ` + "detailed lighting, ".repeat(45),
        style: "watercolor, 1.1::artist: Studio::",
        quality: "masterpiece, best quality, very aesthetic",
      },
    })),
    selected: "",
    meter: {},
    info: "",
    alerts: [],
  };
}

test("Chrome native sync compresses multi-chunk presets under 8KB per item, converges two devices, and cleans stale chunks", async () => {
  const { area, store, getWrites } = memorySyncArea();
  // Build enough distinct presets so compressed Base64 spans multiple 7,000-char chunks
  const manyNames = Array.from({ length: 85 }, (_, i) => {
    const entropy = crypto.randomUUID() + "-" + crypto.randomUUID();
    return `预设-${i}-${entropy}`;
  });
  const deviceA = makeUser(manyNames);
  deviceA.items = deviceA.items.map((p) => ({
    ...p,
    values: {
      ...p.values,
      prompt: p.name + ", " + crypto.randomUUID().repeat(4),
    },
  }));
  const rawA = syncData(deviceA, [], { config: true, stats: false });
  const written = await writeChromeSnapshot(area, owner, rawA);
  assert.ok(written.chunks >= 2, "expected multiple chunks");
  assert.ok(written.bytes > CHUNK_CHARS);

  // Device B starts with its own preset, pulls Device A via exchangeChromeSync, and merges
  const deviceB = makeUser(["另一台电脑的画风"]);
  const resB = await exchangeChromeSync(area, owner, async (remote) => {
    assert.ok(remote);
    const conflicts = merge(deviceB, remote);
    assert.equal(conflicts.length, 0);
    return syncData(deviceB, [], { config: true, stats: false });
  });
  assert.equal(resB.wrote, true);
  assert.equal(deviceB.items.length, 86);

  // Repeating sync when unchanged performs zero writes
  const beforeWrites = getWrites();
  const resNoop = await exchangeChromeSync(area, owner, async (remote) => {
    if (remote) merge(deviceB, remote);
    return syncData(deviceB, [], { config: true, stats: false });
  });
  assert.equal(resNoop.wrote, false);
  assert.equal(getWrites(), beforeWrites);

  // Shrinking data removes trailing chunks cleanly
  const compact = makeUser(["精简预设"]);
  compact.settings = change(deviceB.settings);
  const shrunk = await writeChromeSnapshot(
    area,
    owner,
    syncData(compact, [], { config: true, stats: false }),
  );
  assert.equal(shrunk.chunks, 1);
  const pfx = chromeSyncPrefix(owner);
  assert.equal(store.has(pfx + "1"), false);
  const readBack = await readChromeSnapshot(area, owner);
  assert.equal(readBack?.pack.items?.length, 1);
  assert.equal(readBack?.pack.items?.[0].name, "精简预设");
});

test("Chrome native sync rejects partial propagation, wrong account, and oversized snapshots safely", async () => {
  const { area, store } = memorySyncArea();
  const u = makeUser(["测试预设"]);
  await writeChromeSnapshot(
    area,
    owner,
    syncData(u, [], { config: true, stats: false }),
  );

  // Distinct account keyspace reads null (complete isolation)
  assert.equal(await readChromeSnapshot(area, "d".repeat(32)), null);

  // Prefix-colliding or injected metadata for a different full owner is rejected with Pause
  await assert.rejects(
    () => readChromeSnapshot(area, owner.slice(0, 16) + "e".repeat(16)),
    Pause,
  );

  // Tampered / mid-propagation chunk hash throws Temporary without corrupting
  const pfx = chromeSyncPrefix(owner);
  const originalChunk = store.get(pfx + "0");
  store.set(pfx + "0", originalChunk.slice(0, -4) + "AAAA");
  await assert.rejects(() => readChromeSnapshot(area, owner), Temporary);
  store.set(pfx + "0", originalChunk);
  assert.equal((await readChromeSnapshot(area, owner))?.pack.items?.length, 1);

  // Oversized uncompressible payload rejects cleanly with Pause before writing
  const huge = makeUser(
    Array.from({ length: 1200 }, (_, i) => `p${i}-${crypto.randomUUID()}`),
  );
  huge.items = huge.items.map((p) => ({
    ...p,
    values: {
      ...p.values,
      prompt: Array.from({ length: 18 }, () => crypto.randomUUID()).join(","),
    },
  }));
  await assert.rejects(
    () =>
      writeChromeSnapshot(
        area,
        owner,
        syncData(huge, [], { config: true, stats: false }),
      ),
    Pause,
  );
});
