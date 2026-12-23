import { monitor, stats } from "./monitor.ts";
import { queueState, drain, begin, collect, retry } from "./queue.ts";
chrome.alarms.create("resume", { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === "resume") void drain();
});
chrome.runtime.onStartup.addListener(() => void drain());
import { active, edit, save, configure, user } from "./db.ts";
import { isImagePage } from "./wire.ts";
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
async function handle(m: any, s: chrome.runtime.MessageSender): Promise<any> {
  const owner = await active();
  if (s.url?.startsWith(chrome.runtime.getURL(""))) {
    if (m.owner && m.owner !== owner) throw Error("当前账号已变更，请重新打开");
    if (m.op === "state") {
      const u = await user(owner);
      if (!u.items.length)
        await edit(owner, (x) => {
          if (!x.items.length) x.settings = u.settings;
        });
      return {
        ...u,
        stats: await stats(u),
        ...(await queueState(owner)),
        items: u.items.filter((p) => !p.deleted),
      };
    }
    if (m.op === "resume") return drain();
    if (m.op === "job") return retry(owner, m.id, m.action);
    if (m.op === "save") return edit(owner, (u) => save(u, m.p));
    if (m.op === "settings")
      return edit(owner, (u) => configure(u, m.settings));
    if (m.op === "select")
      return edit(owner, (u) => {
        u.selected = m.id;
      });
  } else if (
    s.tab?.id &&
    s.url &&
    new URL(s.url).origin === "https://novelai.net" &&
    isImagePage(new URL(s.url).pathname)
  ) {
    if (m.op === "meter" || m.op === "reset") return monitor(m);
    if (m.op === "begin") return begin(owner, s.tab.id, m);
    if (["piece", "image", "finish"].includes(m.op))
      return collect(owner, s.tab.id, m);
    if (m.op === "form") {
      const u = await user(owner);
      return {
        owner,
        p: u.items.find((x) => x.id === u.selected && !x.deleted) ?? null,
        prefs: u.settings,
      };
    }
  }
  throw Error("未知操作");
}
chrome.runtime.onMessage.addListener((m, s, done) => {
  void handle(m, s).then(
    (data) => done({ data }),
    (err) => done({ error: err instanceof Error ? err.message : "操作失败" }),
  );
  return true;
});
