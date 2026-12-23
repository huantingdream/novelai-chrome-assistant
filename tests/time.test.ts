import assert from "node:assert/strict";
import test from "node:test";
import { lifetime, stamp } from "../src/time.ts";
import { save, type User } from "../src/db.ts";
import { defaults, fresh, preset } from "../src/model.ts";

const owner = "a".repeat(32);
const user = (): User => ({
  owner,
  settings: defaults(),
  items: [],
  selected: "",
  meter: {},
  info: "",
  alerts: [],
});

test("short local time omits the current year only", () => {
  const now = new Date(2026, 11, 23, 12, 0);
  assert.equal(
    stamp(new Date(2026, 11, 23, 16, 5).getTime(), now),
    "12/23 16:05",
  );
  assert.equal(
    stamp(new Date(2025, 0, 2, 3, 4).getTime(), now),
    "2025/01/02 03:04",
  );
  assert.equal(stamp(undefined, now), "");
  assert.equal(lifetime({}), "");
});

test("saving stamps update time, keeps creation time, and never invents one for legacy presets", () => {
  const u = user();
  const p = { ...fresh(), name: "新预设" };
  const before = Date.now();
  save(u, p);
  const first = u.items[0];
  assert.ok(first.createdAt! >= before && first.updatedAt! >= first.createdAt!);
  const created = first.createdAt;
  save(u, { ...first, name: "改名" });
  assert.equal(u.items[0].createdAt, created);
  assert.ok(u.items[0].updatedAt! >= created!);

  const old = { ...fresh(), name: "无时间" };
  u.items = [old];
  save(u, { ...old });
  assert.equal(u.items[0].createdAt, undefined);
  assert.ok(u.items[0].updatedAt);
});

test("older presets without timestamps remain valid", () => {
  const { createdAt, updatedAt, ...plain } = { ...fresh(), name: "x" } as any;
  assert.equal(preset.safeParse(plain).success, true);
});
