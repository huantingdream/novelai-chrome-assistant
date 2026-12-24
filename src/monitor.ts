import { combineMeter } from "./trial.ts";
import { active, edit, all, type User } from "./db.ts";
import {
  reading,
  summarize,
  costStats,
  dailySeries,
  alerts,
  type Entry,
} from "./usage.ts";
export async function stats(u: User) {
  const list = await all<Entry>("events", u.owner);
  return {
    ...summarize(list, u.settings.zone),
    cost: costStats(list),
    series: dailySeries(list, u.settings.zone, 14),
  };
}
export async function monitor(m: any) {
  const before = await active();
  if (m.op === "reset") {
    await chrome.storage.session.remove(["owner", "screen"]);
    await chrome.action.setBadgeText({ text: "" });
    return;
  }
  const owner =
    typeof m.account === "string" && /^[\da-f]{32}$/.test(m.account)
      ? m.account
      : before;
  const meter = reading.parse(m.meter);
  if (owner !== before) {
    await chrome.storage.session.remove("screen");
    await chrome.storage.session.set({ owner });
  }
  if (owner === "local") return;
  if (!Object.keys(meter).length) {
    if (owner !== before) await chrome.action.setBadgeText({ text: "" });
    return { owner };
  }
  let fresh: string[] = [];
  const u = await edit(owner, (u) => {
    u.meter = combineMeter(u.meter, meter);
    const next = alerts(u.meter, u.settings);
    fresh = next.filter((item) => !u.alerts.includes(item));
    u.alerts = next;
  });
  if (owner !== (await active())) return;
  await chrome.action.setBadgeText({ text: u.alerts.length ? "!" : "" });
  if (
    fresh.length &&
    u.settings.notify &&
    (await chrome.permissions.contains({ permissions: ["notifications"] }))
  ) {
    await chrome.notifications.create("quota-" + owner, {
      type: "basic",
      title: "NovelAI · 绘图助手",
      iconUrl: "mark128.png",
      message: fresh.join(" · "),
    });
  }
  return { owner };
}
