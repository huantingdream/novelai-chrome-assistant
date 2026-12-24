import test from "node:test";
import assert from "node:assert/strict";
import {
  summarize,
  alerts,
  TRIAL_ALERT,
  costStats,
  dailySeries,
  estimateImages,
  estimateCapacity,
} from "../src/usage.ts";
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
test("costStats deduplicates batches and estimates remaining image capacity accurately", () => {
  const events = [
    { id: "e1", time: 1000, count: 2, cost: 40 },
    { id: "e1", time: 1000, count: 2, cost: 40 }, // duplicate batch ignored
    { id: "e2", time: 2000, count: 1, cost: 0 }, // free batch excluded from paid avg
    { id: "e3", time: 3000, count: 2, cost: 56 }, // 28/img
    { id: "e4", time: 4000, count: 1 }, // unknown cost excluded
  ];
  const stats = costStats(events);
  assert.equal(stats.paidBatches, 2);
  assert.equal(stats.paidImages, 4);
  assert.equal(stats.paidCost, 96);
  assert.equal(stats.avgPerImage, 24);
  assert.equal(stats.lastPerImage, 28);

  // Page quote takes priority over history
  const fromPage = estimateCapacity({ total: 200, tier: "Scroll" }, stats, {
    cost: 40,
    batchSize: 2,
  });
  assert.equal(fromPage.defaultSource, "page");
  assert.equal(fromPage.defaultCost, 20);
  assert.equal(fromPage.estimatedFromAnlas, 10);

  // Falls back to history average when page quote is free or unavailable
  const fromHistory = estimateCapacity({ total: 200, tier: "Opus" }, stats, {
    cost: 0,
    batchSize: 1,
  });
  assert.equal(fromHistory.pageFree, true);
  assert.equal(fromHistory.defaultSource, "history");
  assert.equal(fromHistory.defaultCost, 24);
  assert.equal(fromHistory.estimatedFromAnlas, 8);

  // Falls back to standard 17 Anlas when no page quote and no paid history
  const fromStandard = estimateCapacity(
    { total: 100, tier: "Paper", trial: 5, trialLimit: 30 },
    costStats([]),
  );
  assert.equal(fromStandard.defaultSource, "standard");
  assert.equal(fromStandard.defaultCost, 17);
  assert.equal(fromStandard.estimatedFromAnlas, 5);
  assert.equal(fromStandard.trialRemaining, 5);
  assert.equal(estimateImages(100, 0), undefined);
  assert.equal(estimateImages(undefined, 17), undefined);
});

test("dailySeries aggregates 14-day deduplicated image counts and estimated costs in timezone", () => {
  const now = Date.parse("2026-06-15T12:00:00Z");
  const dupId = "11111111-1111-4111-8111-111111111111";
  const list = [
    { id: dupId, time: now - 1000, count: 2, cost: 34 },
    { id: dupId, time: now - 1000, count: 2, cost: 34 },
    {
      id: "22222222-2222-4222-8222-222222222222",
      time: now - 3 * 86400e3,
      count: 4,
      cost: 68,
    },
    {
      id: "33333333-3333-4333-8333-333333333333",
      time: now - 20 * 86400e3,
      count: 10,
      cost: 170,
    },
  ];
  const series = dailySeries(list, "UTC", 14, now);
  assert.equal(series.length, 14);
  assert.equal(series[series.length - 1].date, "2026-06-15");
  assert.equal(series[series.length - 1].images, 2);
  assert.equal(series[series.length - 1].estimated, 34);
  assert.equal(series[series.length - 4].images, 4);
  assert.equal(series[series.length - 4].estimated, 68);
  assert.equal(
    series.reduce((a, b) => a + b.images, 0),
    6,
  );
});
