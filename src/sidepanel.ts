import { isImagePage } from "./wire.ts";

export const NOVELAI_IMAGE_URL = "https://novelai.net/image";

export function isNovelAiUrl(url?: string): boolean {
  if (!url) return false;
  try {
    return new URL(url).origin === "https://novelai.net";
  } catch {
    return false;
  }
}

export function isNovelAiImageTab(url?: string): boolean {
  if (!isNovelAiUrl(url)) return false;
  try {
    return isImagePage(new URL(url!).pathname);
  } catch {
    return false;
  }
}

export interface SidePanelEnv {
  sidePanel: Pick<
    typeof chrome.sidePanel,
    "setPanelBehavior" | "setOptions" | "open"
  >;
  tabs: Pick<typeof chrome.tabs, "query" | "update" | "create">;
  windows: Pick<typeof chrome.windows, "update">;
}

export function resetGlobalSidePanel(
  env: Pick<SidePanelEnv, "sidePanel"> = chrome,
) {
  void env.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: false })
    .catch(() => {});
  void env.sidePanel.setOptions({ enabled: false }).catch(() => {});
}

export async function focusOrOpenNovelAi(
  windowId: number | undefined,
  env: Pick<SidePanelEnv, "tabs" | "windows"> = chrome,
): Promise<"focused" | "created"> {
  const list = await env.tabs.query({ url: "https://novelai.net/*" });
  const best = list
    .filter((t) => t.id !== undefined && !t.discarded)
    .sort(
      (a, b) =>
        Number(b.windowId === windowId) - Number(a.windowId === windowId) ||
        Number(isNovelAiImageTab(b.url)) - Number(isNovelAiImageTab(a.url)) ||
        Number(b.active) - Number(a.active) ||
        (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0),
    )[0];
  if (best?.id !== undefined) {
    await env.tabs.update(best.id, { active: true });
    if (
      best.windowId !== undefined &&
      windowId !== undefined &&
      best.windowId !== windowId
    )
      await env.windows.update(best.windowId, { focused: true });
    return "focused";
  }
  await env.tabs.create({
    ...(windowId !== undefined ? { windowId } : {}),
    url: NOVELAI_IMAGE_URL,
  });
  return "created";
}

// Keep setOptions + open synchronous on NovelAI tabs to preserve Chrome's user gesture.
export function handleActionClick(
  tab: chrome.tabs.Tab,
  env: SidePanelEnv = chrome,
): "opened" | Promise<"focused" | "created"> {
  if (tab.id !== undefined && isNovelAiUrl(tab.url)) {
    const path = `index.html?tab=${tab.id}`;
    void env.sidePanel.setOptions({
      tabId: tab.id,
      path,
      enabled: true,
    });
    void env.sidePanel.open({ tabId: tab.id });
    return "opened";
  }
  return focusOrOpenNovelAi(tab.windowId, env);
}

export function handleTabSidePanelUpdate(
  tabId: number,
  info: chrome.tabs.OnUpdatedInfo,
  tab: chrome.tabs.Tab,
  env: Pick<SidePanelEnv, "sidePanel"> = chrome,
) {
  if (info.url !== undefined && !isNovelAiUrl(info.url)) {
    void env.sidePanel.setOptions({ tabId, enabled: false }).catch(() => {});
    return;
  }
  if (info.status === "complete" && !isNovelAiUrl(tab.url)) {
    void env.sidePanel.setOptions({ tabId, enabled: false }).catch(() => {});
  }
}

export function registerSidePanel() {
  resetGlobalSidePanel();
  chrome.action.onClicked.addListener((tab) => {
    void handleActionClick(tab);
  });
  chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
    handleTabSidePanelUpdate(tabId, info, tab);
  });
}
