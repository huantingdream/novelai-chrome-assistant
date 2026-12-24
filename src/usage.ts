import { z } from "zod";
import type { Prefs } from "./model.ts";
import type { Meter } from "./wire.ts";
const val = z.number().nonnegative().finite();
export const reading = z
  .object({
    tier: z.enum(["Paper", "Tablet", "Scroll", "Opus"]),
    active: z.boolean(),
    expires: val.max(1e14),
    fixed: val,
    paid: val,
    total: val,
    percent: val,
    boost: val,
    trial: val.int(),
    trialLimit: val.int().positive(),
    trialAt: val.max(1e14),
  })
  .partial();
export const event = z.object({
  id: z.uuid(),
  time: val.max(1e14),
  count: val.int().min(1).max(32),
  cost: val.optional(),
});
export type Entry = z.infer<typeof event>;
export function summarize(list: Entry[], zone: string, now = Date.now()) {
  const date = new Intl.DateTimeFormat("sv-SE", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const stamp = date.format(now);
  function total() {
    return { images: 0, estimated: 0, unknown: 0, batches: 0 };
  }
  const day = total(),
    month = total();
  for (const item of new Map(list.map((e) => [e.id, e])).values()) {
    const d = date.format(item.time);
    if (d.slice(0, 7) !== stamp.slice(0, 7)) continue;
    for (const sum of d === stamp ? [day, month] : [month]) {
      sum.images += item.count;
      sum.batches++;
      if (item.cost !== undefined) sum.estimated += item.cost;
      else sum.unknown++;
    }
  }
  return { day, month };
}

export interface DailyPoint {
  date: string;
  label: string;
  images: number;
  batches: number;
  estimated: number;
}

export function dailySeries(
  list: Entry[],
  zone: string,
  days = 14,
  now = Date.now(),
): DailyPoint[] {
  const count = Math.max(1, Math.min(60, Math.floor(days)));
  const fmt = new Intl.DateTimeFormat("sv-SE", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const keys: string[] = [];
  const buckets = new Map<string, DailyPoint>();
  for (let offset = count - 1; offset >= 0; offset--) {
    const d = fmt.format(now - offset * 86400e3);
    if (!buckets.has(d)) {
      keys.push(d);
      buckets.set(d, {
        date: d,
        label: d.slice(5),
        images: 0,
        batches: 0,
        estimated: 0,
      });
    }
  }
  for (const item of new Map(list.map((e) => [e.id, e])).values()) {
    const d = fmt.format(item.time);
    const b = buckets.get(d);
    if (!b) continue;
    b.images += item.count;
    b.batches++;
    if (item.cost !== undefined) b.estimated += item.cost;
  }
  return keys.map((k) => buckets.get(k)!);
}
export const COMMON_IMAGE_COSTS = [17, 20, 28] as const;

export interface CostStats {
  paidImages: number;
  paidCost: number;
  paidBatches: number;
  avgPerImage?: number;
  lastPerImage?: number;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export function costStats(list: Entry[]): CostStats {
  const unique = Array.from(new Map(list.map((e) => [e.id, e])).values()).sort(
    (a, b) => b.time - a.time,
  );
  let paidImages = 0;
  let paidCost = 0;
  let paidBatches = 0;
  let lastPerImage: number | undefined;
  for (const item of unique) {
    if (item.cost === undefined || item.cost <= 0 || item.count <= 0) continue;
    paidImages += item.count;
    paidCost += item.cost;
    paidBatches++;
    if (lastPerImage === undefined)
      lastPerImage = round1(item.cost / item.count);
  }
  return {
    paidImages,
    paidCost,
    paidBatches,
    avgPerImage: paidImages > 0 ? round1(paidCost / paidImages) : undefined,
    lastPerImage,
  };
}

export function estimateImages(
  totalAnlas: number | undefined,
  costPerImage: number,
): number | undefined {
  if (
    totalAnlas === undefined ||
    !Number.isFinite(totalAnlas) ||
    totalAnlas < 0 ||
    !Number.isFinite(costPerImage) ||
    costPerImage <= 0
  )
    return undefined;
  return Math.floor(totalAnlas / costPerImage);
}

export interface PageQuoteInfo {
  cost?: number;
  batchSize: number;
}

export interface CapacityEstimate {
  defaultCost: number;
  defaultSource: "page" | "history" | "standard";
  pagePerImage?: number;
  pageFree: boolean;
  historyPerImage?: number;
  estimatedFromAnlas?: number;
  trialRemaining?: number;
  tiers: { label: string; cost: number; images: number }[];
}

export function estimateCapacity(
  m: Meter,
  cost?: CostStats,
  pageQuote?: PageQuoteInfo,
): CapacityEstimate {
  const pagePerImage =
    pageQuote?.cost !== undefined && pageQuote.cost > 0
      ? round1(pageQuote.cost / Math.max(1, pageQuote.batchSize || 1))
      : undefined;
  const pageFree = pageQuote?.cost === 0;
  const historyPerImage = cost?.avgPerImage;

  let defaultCost: number = COMMON_IMAGE_COSTS[0];
  let defaultSource: CapacityEstimate["defaultSource"] = "standard";
  if (pagePerImage !== undefined && pagePerImage > 0) {
    defaultCost = pagePerImage;
    defaultSource = "page";
  } else if (historyPerImage !== undefined && historyPerImage > 0) {
    defaultCost = historyPerImage;
    defaultSource = "history";
  }

  const total = m.total;
  const estimatedFromAnlas = estimateImages(total, defaultCost);
  const trialRemaining =
    m.tier === "Paper" && m.trialLimit !== undefined && m.trial !== undefined
      ? m.trial
      : undefined;

  const tiers: { label: string; cost: number; images: number }[] = [];
  if (total !== undefined) {
    const seen = new Set<number>();
    const addTier = (label: string, unit: number | undefined) => {
      if (!unit || unit <= 0 || seen.has(unit)) return;
      seen.add(unit);
      const images = estimateImages(total, unit);
      if (images !== undefined) tiers.push({ label, cost: unit, images });
    };
    addTier("当前配置", pagePerImage);
    addTier("历史均耗", historyPerImage);
    for (const c of COMMON_IMAGE_COSTS) addTier(`${c} Anlas`, c);
  }

  return {
    defaultCost,
    defaultSource,
    pagePerImage,
    pageFree,
    historyPerImage,
    estimatedFromAnlas,
    trialRemaining,
    tiers,
  };
}

export const TRIAL_ALERT = "试用图片次数不足";
export function alerts(m: Meter, p: Prefs, now = Date.now()) {
  if (!m.at || now - m.at > 12 * 3600e3) return [];
  const warnings: string[] = [];
  if (m.total !== undefined && m.total <= p.anlas && m.tier !== "Paper")
    warnings.push("Anlas 余额偏低");
  if (m.tier !== "Paper" && m.percent !== undefined && m.percent <= p.usage)
    warnings.push("V5 剩余用量不足");
  if (
    !p.muteTrialAlert &&
    m.tier === "Paper" &&
    m.trialLimit !== undefined &&
    m.trial !== undefined &&
    m.trial <= 1
  )
    warnings.push(TRIAL_ALERT);
  if (m.expires && m.expires > now && m.expires - now <= p.days * 86400e3)
    warnings.push("订阅即将到期");
  return warnings;
}
