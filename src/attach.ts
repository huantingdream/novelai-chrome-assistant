import { isImagePage } from "./wire.ts";
import { active } from "./db.ts";
import { reading } from "./usage.ts";
export const changed = () => {
  void chrome.runtime.sendMessage({ op: "updated" }).catch(() => {});
};
const tabs = async () =>
  (await chrome.tabs.query({ url: "https://novelai.net/*" })).filter(
    (t) =>
      t.id && t.url && isImagePage(new URL(t.url).pathname) && !t.discarded,
  );
async function bind(tabId: number) {
  const response = await chrome.tabs
    .sendMessage(tabId, { op: "ping" })
    .catch(() => null);
  if (response?.data?.ready) return;
  const target = { tabId };
  await chrome.scripting.executeScript({ target, files: ["content.js"] });
  await chrome.scripting.executeScript({
    target,
    world: "MAIN",
    files: ["bridge.js"],
  });
}
export async function attach() {
  await Promise.allSettled((await tabs()).map((t) => bind(t.id!)));
}
export async function screen(owner: string) {
  if (owner !== "local") return null;
  const { screen } = (await chrome.storage.session.get("screen")) as {
    screen?: { meter: unknown; at: number };
  };
  if (!screen || Date.now() - screen.at > 12 * 3600e3) return null;
  return { ...reading.parse(screen.meter), at: screen.at };
}
// A temporary tab lets the site request its own account data without reloading
// the editor. Never read cookies or tokens. Bind only the initiating document.
export async function verify(
  tabId: number,
  documentId: string,
  windowId: number,
) {
  return navigator.locks.request(
    "account-probe",
    { ifAvailable: true },
    async (lock) => {
      if (!lock) throw Error("正在核对账号");
      const source = await chrome.tabs.get(tabId);
      if (
        !source.url ||
        !isImagePage(new URL(source.url).pathname) ||
        source.incognito
      )
        throw Error("请在普通窗口打开生图页");
      const p = await chrome.tabs.create({
        windowId,
        url: "about:blank",
        active: false,
      });
      if (!p.id) return;
      const id = p.id;
      const key = "probe:" + id;
      const url = "https://novelai.net/image";
      try {
        await chrome.storage.session.set({ [key]: true });
        await chrome.tabs.update(id, { url });
        for (let i = 0; i < 50; i++) {
          await new Promise((r) => setTimeout(r, 350));
          const k = "tab:" + id;
          const probe = (await chrome.storage.session.get(k))[k] as
            { owner: string } | undefined;
          if (!probe || probe.owner !== (await active())) continue;
          const data = await chrome.tabs.sendMessage(
            tabId,
            { op: "present" },
            { documentId },
          );
          if (!data?.data?.ready) throw Error("原标签页已变化");
          const origin = "tab:" + tabId;
          await chrome.storage.session.set({
            [origin]: { owner: probe.owner, document: documentId },
          });
          await chrome.tabs.sendMessage(tabId, { op: "ping" }, { documentId });
          changed();
          return "已核对当前账号，原页面未刷新";
        }
        throw Error("尚未识别登录账号，已保留原页面");
      } finally {
        await chrome.storage.session.remove(key);
        const t = await chrome.tabs.get(id).catch(() => null);
        if (t && !t.active && (t.url === url || t.url === "about:blank"))
          await chrome.tabs.remove(id).catch(() => {});
      }
    },
  );
}
