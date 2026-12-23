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
