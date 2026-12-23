import test from "node:test";
import assert from "node:assert/strict";
import { defaults, change, fresh } from "../src/model.ts";
import { merge, resolveVersion, pack } from "../src/merge.ts";
const owner = "a".repeat(32);
test("two devices converge, offline conflicting edits keep both versions", () => {
  const p = { ...fresh(), name: "one" };
  const a = { items: [change({ ...p, name: "local" })], settings: defaults() };
  const other = change({ ...p, name: "remote" });
  const remote = { owner, schema: 1 as const, items: [other] };
  assert.equal(merge(a, remote).length, 1);
  resolveVersion(a, other, "both");
  assert.equal(a.items.length, 2);
  assert.equal(merge(a, remote).length, 0);
  assert.equal(a.items[0].name, "local");
  assert.match(a.items[1].name, /remote/);
});
test("foreign fields do not survive validation", () => {
  const r = pack.parse({
    schema: 1,
    owner,
    login: "test",
    settings: { ...defaults(), credential: "test" },
  });
  assert.equal("login" in r, false);
  assert.equal("credential" in r.settings!, false);
});

test("concurrent deletion and offline edit can recover the edited version", () => {
  const p = { ...fresh(), name: "sample" };
  const a = { items: [change({ ...p, deleted: true })], settings: defaults() };
  const edit = change({ ...p, name: "recovered" });
  const remote = { schema: 1 as const, owner, items: [edit] };
  assert.equal(merge(a, remote).length, 1);
  resolveVersion(a, edit, "other");
  assert.equal(a.items[0].name, "recovered");
  assert.ok(!a.items[0].deleted);
  assert.equal(merge(a, remote).length, 0);
});
