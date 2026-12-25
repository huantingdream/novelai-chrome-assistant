import { exportAll, importAll } from "./import-store.ts";
import { driveSyncState, setDriveSync, syncDrive } from "./drive-sync.ts";
import {
  chromeSyncState,
  scheduleChromeSync,
  setChromeSync,
  syncChrome,
  watchChromeSync,
} from "./chrome-sync.ts";
import {
  connectDrive,
  driveConfigState,
  driveLink,
  setCustomDriveClient,
} from "./drive-auth.ts";
import { attach, verify, screen, changed } from "./attach.ts";
import { registerSidePanel, resetGlobalSidePanel } from "./sidepanel.ts";
import { alerts, reading } from "./usage.ts";
import { allCategories, freshSnippet } from "./snippets.ts";
import { snippetTarget } from "./model.ts";
import { configureLink, linkState } from "./vault.ts";
import {
  aiState,
  configureAiSync,
  deleteAiProfile,
  listAiModels,
  runAiConvert,
  saveAiProfile,
  selectAiProfile,
  testAiConfig,
} from "./ai-vault.ts";
import {
  all,
  put,
  get,
  active,
  edit,
  save,
  attachSnippetsToMaster,
  detachSnippetFromMaster,
  saveSnippet,
  saveSnippetCategories,
  renameSnippetCategory,
  renameSnippetSubgroup,
  removeSnippetSubgroup,
  configure,
  user,
} from "./db.ts";
import { sync, resolveConflict } from "./sync.ts";
import { monitor, stats } from "./monitor.ts";
import { queueState, drain, begin, collect, retry } from "./queue.ts";
import { isImagePage } from "./wire.ts";

registerSidePanel();
watchChromeSync();

chrome.runtime.onInstalled.addListener(() => {
  resetGlobalSidePanel();
  void attach();
});
chrome.alarms.create("dataSync", { periodInMinutes: 5 });
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === "dataSync")
    void sync()
      .finally(() => syncDrive())
      .finally(() => syncChrome());
});
chrome.alarms.create("resume", { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === "resume") void drain();
});
chrome.tabs.onRemoved.addListener((tab) => {
  void chrome.storage.session.remove("tab:" + tab);
});
chrome.runtime.onStartup.addListener(() => {
  resetGlobalSidePanel();
  void drain();
});

async function handle(m: any, s: chrome.runtime.MessageSender): Promise<any> {
  const owner = await active();
  if (s.url?.startsWith(chrome.runtime.getURL(""))) {
    if (m.owner && m.owner !== owner) throw Error("当前账号已变更，请重新打开");
    if (m.op === "attach") return attach();
    if (m.op === "exportAll") return exportAll(owner);
    if (m.op === "importAll") {
      const res = await importAll(owner, m.raw, m.options);
      scheduleChromeSync();
      return res;
    }
    if (m.op === "setChromeSync") return setChromeSync(owner, !!m.enabled);
    if (m.op === "syncChrome") return syncChrome(true, owner);
    if (m.op === "setDriveClient")
      return setCustomDriveClient(String(m.clientId ?? ""));
    if (m.op === "setDriveSync") return setDriveSync(owner, m.config, m.stats);
    if (m.op === "syncDrive") return syncDrive(true, owner);
    if (m.op === "drive") {
      const value = await connectDrive(
        owner,
        !!m.disconnect,
        !!m.switchAccount,
      );
      if (!m.disconnect) {
        void drain(true);
        void syncDrive(true, owner);
      }
      return value;
    }
    if (m.op === "aiSaveProfile") {
      const res = await saveAiProfile(m);
      scheduleChromeSync();
      return res;
    }
    if (m.op === "aiDeleteProfile") {
      const res = await deleteAiProfile(String(m.id ?? ""));
      scheduleChromeSync();
      return res;
    }
    if (m.op === "aiSelectProfile") {
      const res = await selectAiProfile(String(m.id ?? ""));
      scheduleChromeSync();
      return res;
    }
    if (m.op === "aiSetSync") {
      const res = await configureAiSync(owner, m);
      if (m.syncNow && owner !== "local") {
        const parts: string[] = [];
        const cMsg = await syncChrome(true, owner);
        if (cMsg) parts.push(cMsg);
        const dMsg = await syncDrive(true, owner);
        if (dMsg) parts.push(dMsg);
        if (await get("system", owner + "/dav")) {
          const wMsg = await sync(true);
          if (wMsg) parts.push(wMsg);
        }
        return parts.length
          ? `${res.message} · ${parts.join(" / ")}`
          : res.message;
      }
      scheduleChromeSync();
      return res.message;
    }
    if (m.op === "aiSyncNow") {
      if (owner === "local") throw Error("请先在用量页核对 NovelAI 账号");
      const parts: string[] = [];
      const cMsg = await syncChrome(true, owner);
      if (cMsg) parts.push("Chrome: " + cMsg);
      const dMsg = await syncDrive(true, owner);
      if (dMsg) parts.push("Drive: " + dMsg);
      if (await get("system", owner + "/dav")) {
        const wMsg = await sync(true);
        if (wMsg) parts.push("WebDAV: " + wMsg);
      }
      return parts.length
        ? parts.join(" · ")
        : "尚未开启 Chrome / Google Drive / WebDAV 同步，请先在「设置 → 同步」开启至少一项";
    }
    if (m.op === "aiTest") return testAiConfig(m);
    if (m.op === "aiModels") return listAiModels(m);
    if (m.op === "aiConvert") return runAiConvert(m);
    if (m.op === "state") {
      const u =
        (await get<Awaited<ReturnType<typeof user>>>("users", owner)) ??
        (await edit(owner, () => {}));
      return {
        ...u,
        ai: await aiState(owner),
        drive: await driveLink(owner),
        driveConfig: await driveConfigState(),
        ...(await driveSyncState(owner)),
        ...(await chromeSyncState(owner)),
        meter: (await screen(owner)) ?? u.meter,
        stats: await stats(u),
        ...(await linkState(owner)),
        conflicts: await all("conflicts", owner),
        ...(await queueState(owner)),
        items: u.items.filter((p) => !p.deleted),
        snippets: (u.snippets ?? []).filter((s) => !s.deleted),
      };
    }
    if (m.op === "dav" || m.op === "forget") {
      await configureLink(owner, m);
      await put("system", owner + "/status", null);
      if (m.op === "dav") void drain(true);
      return;
    }
    if (m.op === "sync") return sync(true);
    if (m.op === "resolve") {
      await resolveConflict(owner, m.rev, m.choice);
      const davMsg = (await get("system", owner + "/dav"))
        ? await sync(true)
        : "";
      const driveMsg = await syncDrive(true, owner);
      const chromeMsg = await syncChrome(true, owner);
      return driveMsg || chromeMsg || davMsg || "已处理版本冲突";
    }
    if (
      m.op === "renew" &&
      (m.target === "local" || m.target === "folder") &&
      typeof m.binding === "string"
    )
      return drain(false, { owner, target: m.target, binding: m.binding });
    if (m.op === "resume") return drain();
    if (m.op === "job") return retry(owner, m.id, m.action);
    if (m.op === "save") {
      const res = await edit(owner, (u) => save(u, m.p));
      scheduleChromeSync();
      return res;
    }
    if (m.op === "saveSnippet") {
      const res = await edit(owner, (u) => saveSnippet(u, m.s));
      scheduleChromeSync();
      return res;
    }
    if (m.op === "attachSnippets") {
      const res = await edit(owner, (u) =>
        attachSnippetsToMaster(
          u,
          String(m.parentId ?? ""),
          Array.isArray(m.snippetIds) ? m.snippetIds.map(String) : [],
          String(m.branchGroup ?? ""),
          {
            syncTarget: Boolean(m.syncTarget),
            ...(typeof m.branchDefault === "boolean"
              ? { branchDefault: m.branchDefault }
              : {}),
          },
        ),
      );
      scheduleChromeSync();
      return res;
    }
    if (m.op === "detachSnippet") {
      const res = await edit(owner, (u) =>
        detachSnippetFromMaster(u, String(m.snippetId ?? "")),
      );
      scheduleChromeSync();
      return res;
    }
    if (m.op === "saveSnippetCategories") {
      const res = await edit(owner, (u) =>
        saveSnippetCategories(u, m.categories),
      );
      scheduleChromeSync();
      return res;
    }
    if (m.op === "renameSnippetCategory") {
      const res = await edit(owner, (u) =>
        renameSnippetCategory(
          u,
          String(m.from ?? ""),
          String(m.to ?? ""),
          m.target || undefined,
        ),
      );
      scheduleChromeSync();
      return res;
    }
    if (m.op === "renameSnippetSubgroup") {
      const res = await edit(owner, (u) =>
        renameSnippetSubgroup(
          u,
          String(m.category ?? ""),
          String(m.from ?? ""),
          String(m.to ?? ""),
        ),
      );
      scheduleChromeSync();
      return res;
    }
    if (m.op === "removeSnippetSubgroup") {
      const res = await edit(owner, (u) =>
        removeSnippetSubgroup(
          u,
          String(m.category ?? ""),
          String(m.subgroup ?? ""),
        ),
      );
      scheduleChromeSync();
      return res;
    }
    if (m.op === "settings") {
      const res = await edit(owner, (u) => {
        configure(u, m.settings);
        u.alerts = alerts(u.meter, u.settings);
      });
      if (owner === (await active()))
        await chrome.action.setBadgeText({
          text: res.alerts.length ? "!" : "",
        });
      scheduleChromeSync();
      return res;
    }
    if (m.op === "muteTrialAlert") {
      const muted = Boolean(m.muted);
      const res = await edit(owner, (u) => {
        const next = { ...u.settings };
        if (muted) next.muteTrialAlert = true;
        else delete next.muteTrialAlert;
        configure(u, next);
        u.alerts = alerts(u.meter, u.settings);
      });
      if (owner === (await active()))
        await chrome.action.setBadgeText({
          text: res.alerts.length ? "!" : "",
        });
      scheduleChromeSync();
      return muted
        ? "已关闭当前账号的试用提醒，以后不再显示"
        : "已恢复试用提醒";
    }
    if (m.op === "select")
      return edit(owner, (u) => {
        u.selected = m.id;
      });
  } else if (
    s.tab?.id &&
    s.url &&
    new URL(s.url).origin === "https://novelai.net"
  ) {
    const key = "tab:" + s.tab.id;
    const bound = (await chrome.storage.session.get(key))[key] as
      { owner: string; document?: string } | undefined;
    const verified = bound?.owner === owner && bound?.document === s.documentId;
    if (
      m.op === "verify" &&
      s.documentId &&
      isImagePage(new URL(s.url).pathname)
    )
      return verify(s.tab.id, s.documentId, s.tab.windowId);
    if (m.op === "pageRoles" && isImagePage(new URL(s.url).pathname))
      return true;
    if (m.op === "visible" && isImagePage(new URL(s.url).pathname)) {
      const meter = reading.parse(m.meter);
      if (verified && owner !== "local") await monitor({ op: "meter", meter });
      else if (owner === "local" && meter.trialLimit !== undefined) {
        const prior = await screen(owner);
        if ((meter.trialAt ?? 0) >= (prior?.trialAt ?? 0))
          await chrome.storage.session.set({
            screen: { meter, at: Date.now(), tab: s.tab.id },
          });
      }
      changed();
      return;
    }
    if (m.op === "meter" || m.op === "reset") {
      if (m.op === "meter" && !m.account && !verified) return;
      if (m.op === "reset" && m.passive && bound && bound.owner !== owner)
        return;
      const data = await monitor(m);
      if (m.op === "reset") await chrome.storage.session.remove(key);
      else if (data?.owner && m.account)
        await chrome.storage.session.set({
          [key]: { owner: data.owner, document: s.documentId },
        });
      if (data?.owner && owner !== data.owner) {
        void drain(true);
        void sync()
          .finally(() => syncDrive(false, data.owner))
          .finally(() => syncChrome(false, data.owner));
      }
      changed();
      return data;
    }
    if (!isImagePage(new URL(s.url).pathname)) throw Error("请打开生图页");
    if ((owner !== "local" && !verified) || (m.owner && m.owner !== owner))
      throw Error("请在用量页核对当前账号，无需刷新");
    if (m.op === "begin") return begin(owner, s.tab.id, m);
    if (["piece", "image", "finish"].includes(m.op))
      return collect(owner, s.tab.id, m);
    if (m.op === "quickSaveSnippet") {
      const name = String(m.name ?? "").trim();
      const category = String(m.category ?? "").trim();
      const content = String(m.content ?? "").trim();
      const target = snippetTarget.parse(m.target ?? "positive");
      if (!name || !category || !content) throw Error("请填写完整的词块信息");
      await edit(owner, (u) => {
        const cats = allCategories(
          u.snippets ?? [],
          u.settings.snippetCategories,
        );
        if (!cats.some((c) => c.name === category)) {
          saveSnippetCategories(u, [...cats, { name: category, target }]);
        }
        saveSnippet(u, {
          ...freshSnippet(category, target, u.settings.snippetCategories),
          name,
          content,
        });
      });
      scheduleChromeSync();
      changed();
      return { ok: true };
    }
    if (m.op === "form") {
      if (
        (await chrome.storage.session.get("probe:" + s.tab.id))[
          "probe:" + s.tab.id
        ]
      )
        return { p: null, owner, prefs: (await user(owner)).settings };
      const u = await user(owner);
      return {
        owner,
        p:
          u.items.find(
            (x) => x.id === (m.current ?? u.selected) && !x.deleted,
          ) ?? null,
        prefs: u.settings,
        snippets: (u.snippets ?? [])
          .filter((x) => !x.deleted)
          .map((x) => ({
            id: x.id,
            name: x.name,
            category: x.category,
            ...(x.subgroup ? { subgroup: x.subgroup } : {}),
            target: x.target,
            content: x.content,
          })),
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
