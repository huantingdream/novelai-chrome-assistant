import assert from "node:assert/strict";
import test from "node:test";
import {
  NOVELAI_IMAGE_URL,
  handleActionClick,
  handleTabSidePanelUpdate,
  isNovelAiImageTab,
  isNovelAiUrl,
  resetGlobalSidePanel,
  type SidePanelEnv,
} from "../src/sidepanel.ts";

function createMockEnv(initialTabs: Partial<chrome.tabs.Tab>[] = []) {
  const calls: string[] = [];
  const optionsByTab = new Map<
    number | "global",
    chrome.sidePanel.PanelOptions
  >();
  const env: SidePanelEnv = {
    sidePanel: {
      setPanelBehavior: async (b) => {
        calls.push(`behavior:${Boolean(b.openPanelOnActionClick)}`);
      },
      setOptions: async (opts) => {
        const key = opts.tabId ?? "global";
        optionsByTab.set(key, opts);
        calls.push(
          `options:${key}:${Boolean(opts.enabled)}:${opts.path ?? ""}`,
        );
      },
      open: (async (opts: chrome.sidePanel.OpenOptions) => {
        calls.push(`open:${"tabId" in opts ? opts.tabId : "win"}`);
      }) as typeof chrome.sidePanel.open,
    },
    tabs: {
      query: (async () =>
        initialTabs as chrome.tabs.Tab[]) as typeof chrome.tabs.query,
      update: (async (tabId: number, props: chrome.tabs.UpdateProperties) => {
        calls.push(`tabs.update:${tabId}:${Boolean(props.active)}`);
        return { id: tabId } as chrome.tabs.Tab;
      }) as typeof chrome.tabs.update,
      create: (async (props: chrome.tabs.CreateProperties) => {
        calls.push(`tabs.create:${props.windowId ?? ""}:${props.url ?? ""}`);
        return { id: 99, url: props.url } as chrome.tabs.Tab;
      }) as typeof chrome.tabs.create,
    },
    windows: {
      update: (async (winId: number, info: chrome.windows.UpdateInfo) => {
        calls.push(`windows.update:${winId}:${Boolean(info.focused)}`);
        return { id: winId } as chrome.windows.Window;
      }) as typeof chrome.windows.update,
    },
  };
  return { env, calls, optionsByTab };
}

test("global side panel starts disabled and NovelAI URLs are classified strictly", () => {
  const { env, calls, optionsByTab } = createMockEnv();
  resetGlobalSidePanel(env);
  assert.deepEqual(calls, ["behavior:false", "options:global:false:"]);
  assert.equal(optionsByTab.get("global")?.enabled, false);
  assert.equal(isNovelAiUrl("https://novelai.net/image"), true);
  assert.equal(isNovelAiImageTab("https://novelai.net/image"), true);
  assert.equal(isNovelAiUrl("https://novelai.net.evil.example/image"), false);
  assert.equal(isNovelAiUrl("https://google.com"), false);
  assert.equal(isNovelAiUrl(undefined), false);
});

test("clicking action on NovelAI tab synchronously binds and opens panel only for that tab", () => {
  const { env, calls, optionsByTab } = createMockEnv();
  const result = handleActionClick(
    {
      id: 42,
      windowId: 1,
      url: "https://novelai.net/image",
    } as chrome.tabs.Tab,
    env,
  );
  assert.equal(result, "opened");
  assert.deepEqual(calls, ["options:42:true:index.html?tab=42", "open:42"]);
  assert.equal(optionsByTab.get(42)?.enabled, true);
  assert.equal(optionsByTab.has(43), false);
});

test("clicking action on non-NovelAI tab focuses existing NovelAI image tab or opens a new one", async () => {
  const existing = createMockEnv([
    {
      id: 10,
      windowId: 2,
      url: "https://novelai.net/stories",
      active: false,
      lastAccessed: 100,
    },
    {
      id: 11,
      windowId: 2,
      url: "https://novelai.net/image",
      active: false,
      lastAccessed: 50,
    },
  ]);
  const res1 = await handleActionClick(
    { id: 5, windowId: 1, url: "https://www.google.com" } as chrome.tabs.Tab,
    existing.env,
  );
  assert.equal(res1, "focused");
  assert.deepEqual(existing.calls, [
    "tabs.update:11:true",
    "windows.update:2:true",
  ]);

  const empty = createMockEnv([]);
  const res2 = await handleActionClick(
    { id: 7, windowId: 3, url: undefined } as chrome.tabs.Tab,
    empty.env,
  );
  assert.equal(res2, "created");
  assert.deepEqual(empty.calls, [`tabs.create:3:${NOVELAI_IMAGE_URL}`]);
});

test("navigating a tab away from NovelAI disables its tab-specific side panel", () => {
  const { env, optionsByTab } = createMockEnv();
  handleActionClick(
    {
      id: 42,
      windowId: 1,
      url: "https://novelai.net/image",
    } as chrome.tabs.Tab,
    env,
  );
  assert.equal(optionsByTab.get(42)?.enabled, true);

  // Navigating within NovelAI preserves the tab's side panel
  handleTabSidePanelUpdate(
    42,
    { status: "complete" },
    { id: 42, url: "https://novelai.net/image" } as chrome.tabs.Tab,
    env,
  );
  assert.equal(optionsByTab.get(42)?.enabled, true);

  // Navigating to a non-NovelAI page (where host_permissions leave tab.url undefined) disables it
  handleTabSidePanelUpdate(
    42,
    { status: "complete" },
    { id: 42, url: undefined } as chrome.tabs.Tab,
    env,
  );
  assert.equal(optionsByTab.get(42)?.enabled, false);
});
