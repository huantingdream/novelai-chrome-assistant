import test from "node:test";
import assert from "node:assert/strict";
import { summarize, alerts } from "../src/usage.ts";
import { defaults } from "../src/model.ts";
test("one estimate per batch, timezone boundaries, duplicates and unknown cost", () => {
  const t = Date.parse("2026-01-31T16:30:00Z");
  const a = { id: "1", time: t, count: 4, cost: 7 },
    b = { id: "2", time: t, count: 2 },
    c = { id: "3", time: t - 3600e3, count: 3 };
  const x = summarize([a, a, b, c], "Asia/Shanghai", t);
  assert.deepEqual(x.month, {
    images: 6,
    estimated: 7,
    batches: 2,
    unknown: 1,
  });
  assert.equal(summarize([a, b, c], "UTC", t).day.images, 9);
});
test("threshold values and freshness", () => {
  const now = Date.now(),
    p = defaults();
  const m = { at: now, total: 20, percent: 2, expires: now + 86000 };
  assert.equal(alerts(m, p, now).length, 3);
  assert.equal(alerts({}, p, now).length, 0);
  assert.equal(alerts(m, p, now + 86400e3).length, 0);
});
