import type { User } from "./db.ts";
export async function api<T = any>(op: string, data: object = {}): Promise<T> {
  const res = await chrome.runtime.sendMessage({ op, ...data });
  if (!res || res.error) throw Error(res?.error || "请重新打开扩展");
  return res.data as T;
}
const boundTabId =
  typeof location !== "undefined"
    ? Number(new URLSearchParams(location.search).get("tab")) || 0
    : 0;
const isImageUrl = (url?: string) =>
  !!url?.match(/^https:\/\/novelai\.net\/(?:[a-z]{2}\/)?images?\b/);
export async function page<T = any>(op: string, data: object = {}): Promise<T> {
  let targetId: number | undefined;
  if (boundTabId > 0) {
    const bound = await chrome.tabs.get(boundTabId).catch(() => null);
    if (!bound?.id || !isImageUrl(bound.url))
      throw Error("请先在当前标签页打开 NovelAI 生图页");
    targetId = bound.id;
  } else {
    const tabs = await chrome.tabs.query({
      url: "https://novelai.net/*",
      currentWindow: true,
    });
    targetId = tabs
      .filter((t) => isImageUrl(t.url))
      .sort(
        (a, b) =>
          Number(b.active) - Number(a.active) ||
          (b.lastAccessed || 0) - (a.lastAccessed || 0),
      )[0]?.id;
  }
  if (!targetId) throw Error("请先打开 NovelAI 生图页");
  const res = await chrome.tabs
    .sendMessage(targetId, { op, ...data })
    .catch(() => null);
  if (!res || res.error)
    throw Error(res?.error || "请在用量页重新连接当前标签页");
  return res.data;
}
export type State = User & { [k: string]: any };
