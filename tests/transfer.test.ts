import test from "node:test";
import assert from "node:assert/strict";
import {
  backup,
  readBackup,
  prepareImport,
  limit,
  type Choices,
} from "../src/transfer.ts";
import { defaults, change, uid, fresh, type Preset } from "../src/model.ts";
import { syncData } from "../src/drive-data.ts";
import type { User } from "../src/db.ts";
const owner = "a".repeat(32);
function entry(name: string, prompt: string): Preset {
  const x = fresh();
  x.name = name;
  x.saved = ["prompt"];
  x.values.prompt = prompt;
  return x;
}
function user(...items: Preset[]): User {
  return {
    owner,
    items,
    selected: items[0]?.id || "",
    settings: defaults(),
    meter: { paid: 123 },
    info: "private",
    alerts: [],
  };
}
const event = { id: uid(), time: 12345, count: 2, cost: 17 };
const both: Choices = {
  presets: true,
  stats: true,
  settings: true,
  selected: true,
  foreign: false,
  strategy: "both",
};
test("portable file contains only saved fields and stats, no deleted or device data", () => {
  const one = entry("海岸", "beach");
  one.values.negative = "private unchecked";
  one.archive = { dest: ["drive"], dir: "art", file: "{seed}" };
  const u = {
    ...user(one, { ...entry("private", "private"), deleted: true }),
    token: "private-token",
    password: "private",
  };
  const raw = backup(u, [{ ...event, ...{ secret: "private" } }]);
  assert.doesNotMatch(raw, /private|token|password|paid|alerts/);
  const data = readBackup("\uFEFF" + raw);
  assert.equal(data.items.length, 1);
  assert.equal(data.items[0].values.negative, "");
  assert.deepEqual(data.items[0].apply, ["prompt"]);
  assert.deepEqual(data.events, [event]);
  assert.equal(data.selected, one.id);
  const to = prepareImport(user(), data, both).next;
  assert.equal(to.items[0].values.prompt, "beach");
  assert.deepEqual(to.items[0].archive, one.archive);
  assert.equal(to.selected, one.id);
});
test("refuse unsupported formats, invalid files, duplicate IDs and oversized input", () => {
  const data = readBackup(backup(user(entry("山", "hill")), []));
  for (const value of [
    null,
    {},
    [],
    { ...data, version: 2 },
    { ...data, items: [...data.items, ...data.items] },
    { ...data, events: [{ ...event, count: 0 }] },
  ])
    assert.throws(() => readBackup(JSON.stringify(value)), /无法读取/);
  assert.throws(() => readBackup("x".repeat(limit + 1)), /24 MB/);
});
test("handle name collisions, repeated copies and explicit overwrite with revision history", () => {
  const incoming = entry("海", "sunrise");
  const local = user(entry("海", "sunset"));
  const data = readBackup(backup(user(incoming), []));
  const copy = prepareImport(local, data, both);
  assert.equal(copy.copied, 1);
  assert.equal(copy.next.items.length, 2);
  assert.equal(copy.next.selected, copy.next.items[1].id);
  assert.equal(prepareImport(copy.next, data, both).skipped, 1);
  const keep = prepareImport(local, data, { ...both, strategy: "keep" });
  assert.equal(keep.skipped, 1);
  assert.equal(keep.next.items[0].values.prompt, "sunset");
  const replace = prepareImport(local, data, { ...both, strategy: "replace" });
  assert.equal(replace.next.items[0].values.prompt, "sunrise");
  assert.equal(replace.next.items[0].id, local.items[0].id);
  assert.ok(replace.next.items[0].history.includes(local.items[0].rev));
  assert.equal(local.items[0].values.prompt, "sunset");
});
test("preserve different source IDs with matching names, leave selection local by default", () => {
  const a = entry("海", "beach"),
    b = entry("海", "island");
  const data = readBackup(backup(user(a, b), []));
  const restored = prepareImport(user(), data, { ...both, selected: false });
  assert.equal(restored.next.selected, "");
  assert.equal(restored.copied, 0);
  assert.deepEqual(
    restored.next.items.map((x) => x.id),
    [a.id, b.id],
  );
  assert.equal(prepareImport(restored.next, data, both).skipped, 2);
});
test("reject copying statistics between accounts even when preferences are explicitly accepted", () => {
  const data = readBackup(backup(user(entry("山", "hill")), [event]));
  const dest = { ...user(), owner: "local" };
  assert.throws(() => prepareImport(dest, data, both), /跨账号/);
  assert.throws(
    () => prepareImport(dest, data, { ...both, foreign: true }),
    /统计/,
  );
  const accept = { ...both, stats: false, foreign: true };
  assert.equal(prepareImport(dest, data, accept).added, 1);
  assert.throws(
    () =>
      prepareImport(dest, data, { ...accept, settings: false, presets: false }),
    /请选择/,
  );
});
test("sync JSON can be recovered manually without resurrecting deletions or copying disabled categories", () => {
  const removed = change({ ...entry("private", "private"), deleted: true });
  const local = user(entry("树", "tree"), removed);
  const raw = syncData(local, [event], { config: true, stats: false });
  assert.doesNotMatch(raw, /private|events|selected|paid/);
  assert.equal(JSON.parse(raw).items[1].deleted, true);
  assert.equal(JSON.parse(raw).items[1].id, removed.id);
  assert.equal(readBackup(raw).items.length, 1);
  const stats = syncData(local, [event], { config: false, stats: true });
  assert.deepEqual(JSON.parse(stats), { schema: 1, owner, events: [event] });
  assert.deepEqual(readBackup(stats).events, [event]);
});
