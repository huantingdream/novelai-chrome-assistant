import test from "node:test";
import assert from "node:assert/strict";
import { summarize, alerts, TRIAL_ALERT } from "../src/usage.ts";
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
test("per-account muteTrialAlert suppresses trial warning without affecting other alerts or accounts", () => {
  const now = Date.now();
  const trialLow = {
    at: now,
    tier: "Paper" as const,
    trial: 1,
    trialLimit: 30,
  };
  const otherAccount = defaults();
  assert.deepEqual(alerts(trialLow, otherAccount, now), [TRIAL_ALERT]);
  const mutedAccount = { ...defaults(), muteTrialAlert: true };
  assert.deepEqual(alerts(trialLow, mutedAccount, now), []);
  assert.deepEqual(alerts({ ...trialLow, trial: 0 }, mutedAccount, now), []);
  // Paid account alerts remain active even if muteTrialAlert is set
  const paidLow = { at: now, tier: "Opus" as const, total: 10, percent: 5 };
  assert.equal(alerts(paidLow, mutedAccount, now).length, 2);
});
