import type { User } from "./db.ts";
export async function api<T = any>(op: string, data: object = {}): Promise<T> {
  const res = await chrome.runtime.sendMessage({ op, ...data });
  if (!res || res.error) throw Error(res?.error || "请重新打开扩展");
  return res.data as T;
}
export async function page<T = any>(op: string, data: object = {}): Promise<T> {
  const tabs = await chrome.tabs.query({
    url: "https://novelai.net/*",
    currentWindow: true,
  });
  const tab = tabs
    .filter((t) => t.url?.match(/novelai.net\/(?:[a-z]{2}\/)?images?\b/))
    .sort(
      (a, b) =>
        Number(b.active) - Number(a.active) ||
        (b.lastAccessed || 0) - (a.lastAccessed || 0),
    )[0];
  if (!tab?.id) throw Error("请先打开 NovelAI 生图页");
  const res = await chrome.tabs
    .sendMessage(tab.id, { op, ...data })
    .catch(() => null);
  if (!res || res.error)
    throw Error(res?.error || "请刷新 NovelAI 生图页后重试");
  return res.data;
}
export type State = User & { [k: string]: any };
