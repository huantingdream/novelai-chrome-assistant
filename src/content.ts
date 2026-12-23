import { as64, bus, images, isImagePage } from "./wire.ts";
import {
  balance,
  quote,
  ready,
  apply,
  capture,
  generate,
  clearComposition,
} from "./dom.ts";
import type { Form, Preset } from "./model.ts";
import { api } from "./client.ts";
let running = false,
  loaded = false,
  local: Preset | null | undefined,
  owner = "",
  lastRoute = "";
function note(text: string) {
  const el = document.createElement("div");
  el.textContent = text;
  el.style.cssText =
    "position:fixed;left:16px;bottom:24px;z-index:2147483647;background:#1d2336;color:white;padding:12px 18px;font:14px system-ui;border:1px solid #6579aa;border-radius:14px;max-width:440px;pointer-events:none";
  document.body.append(el);
  setTimeout(() => el.remove(), 4200);
}
async function form() {
  const f = await api<Form>("form");
  if (owner && owner !== f.owner) {
    local = undefined;
    clearComposition();
    loaded = false;
  }
  owner = f.owner;
  if (local === undefined) local = f.p;
  if (local !== undefined && local?.id === f.p?.id) local = f.p;
  return { ...f, p: local === undefined ? f.p : local };
}
async function set(p: Preset, ask: boolean) {
  if (running) throw Error("请等待当前预设完成");
  running = true;
  try {
    const errors = await apply(p, ask);
    if (errors.length) note("未应用：" + errors.join("、"));
    return errors;
  } finally {
    running = false;
  }
}
chrome.runtime.onMessage.addListener((m, s, done) => {
  if (
    !s.url?.startsWith(chrome.runtime.getURL("")) ||
    !isImagePage(location.pathname)
  )
    return;
  const handle = async () => {
    const f = await form();
    if (m.owner && m.owner !== f.owner) throw Error("账号已切换");
    if (m.op === "read") return capture();
    if (m.op === "apply") {
      local = m.p;
      loaded = true;
      if (local) return set(local, f.prefs.policy.model === "ask");
      clearComposition();
    }
  };
  handle().then(
    (data) => done({ data }),
    (e) => done({ error: e.message }),
  );
  return true;
});
async function welcome() {
  if (!isImagePage(location.pathname)) {
    loaded = false;
    return;
  }
  if (lastRoute !== location.pathname) {
    loaded = false;
    lastRoute = location.pathname;
  }
  if (loaded || running || !ready()) return;
  loaded = true;
  const f = await form();
  if (!f.p || f.p.mode === "lock") return;
  const cur = await capture(false);
  if (cur.prompt || cur.negative || cur.roles.length) {
    if (
      f.prefs.policy.draft === "auto" ||
      !confirm("已存在草稿，改用「" + f.p.name + "」？")
    ) {
      note("已保留草稿，可在绘图助手中应用预设");
      return;
    }
  }
  await set(f.p, f.prefs.policy.model === "ask");
}
setInterval(() => {
  if (chrome.runtime?.id) void welcome().catch(() => {});
}, 1500);
// One user gesture, at most one submission; no timers or automatic generations.
function before(e: Event) {
  if (!e.isTrusted || !isImagePage(location.pathname)) return;
  if (
    e instanceof KeyboardEvent &&
    (!(e.ctrlKey || e.metaKey) || e.key !== "Enter" || e.repeat)
  )
    return;
  const button = generate();
  if (
    !button ||
    !(e.target instanceof Element) ||
    (!(e instanceof KeyboardEvent) && !button.contains(e.target))
  )
    return;
  if (
    e instanceof KeyboardEvent &&
    !e.target.closest("[data-prompt-input],.ProseMirror,textarea")
  )
    return;
  if (!local || local.mode === "restore") return;
  e.preventDefault();
  e.stopImmediatePropagation();
  if (running) return;
  void (async () => {
    const f = await form();
    if (!f.p) return;
    const warnings = await set(f.p, f.prefs.policy.model === "ask");
    if (warnings.length && f.prefs.policy.model === "ask") return;
    if (warnings.some((w) => /取消|暂停|请核对|正向词/.test(w))) return;
    if (button.isConnected && !button.matches(":disabled") && f.owner === owner)
      button.click();
  })().catch((e) => note(e.message));
}
window.addEventListener("click", before, true);
window.addEventListener("keydown", before, true);

const pending = new Map<string, Promise<string>>();
window.addEventListener("message", (e) => {
  if (
    e.source !== window ||
    e.origin !== location.origin ||
    e.data?.bus !== bus ||
    !isImagePage(location.pathname)
  )
    return;
  const d = e.data,
    id = d.id;
  if (d.kind === "reset" || d.kind === "meter") {
    if (d.kind === "reset") {
      pending.clear();
      loaded = false;
      local = undefined;
      clearComposition();
    }
    void api(d.kind, { meter: d.meter, account: d.account })
      .then((r) => {
        if (r?.owner && owner !== r.owner) {
          local = undefined;
          loaded = false;
          owner = r.owner;
          clearComposition();
        }
      })
      .catch(() => {});
    return;
  }
  if (typeof id !== "string" || id.length !== 36) return;
  if (d.kind === "start") {
    const cost = quote(),
      chosen = local?.id;
    const task = (async () => {
      const f = await form();
      const id = crypto.randomUUID();
      const seed = (await capture(false).catch(() => null))?.seed;
      await api("begin", {
        id,
        preset: chosen ?? f.p?.id,
        cost,
        seed: seed ? Number(seed) : undefined,
      });
      return id;
    })();
    pending.set(id, task);
    task.catch(() => pending.delete(id));
    setTimeout(() => pending.delete(id), 5 * 60 * 1000);
  } else if (d.kind === "result" || d.kind === "failed") {
    const task = pending.get(id);
    if (!task) return;
    pending.delete(id);
    void (async () => {
      const key = await task;
      try {
        if (
          !(d.bytes instanceof ArrayBuffer) ||
          d.bytes.byteLength > 128 * 1024 * 1024
        )
          throw Error("无原图");
        const output = images(new Uint8Array(d.bytes));
        if (!output.length) throw Error("原图格式暂不支持");
        for (const b of output) {
          for (let i = 0; i < b.length; i += 393216)
            await api("piece", {
              id: key,
              data: as64(b.subarray(i, i + 393216)),
            });
          await api("image", { id: key });
        }
        await api("finish", { id: key });
      } catch (err) {
        await api("finish", { id: key, error: true }).catch(() => {});
        throw err;
      }
    })().catch(() => note("自动归档未完成，请从 NovelAI 下载原图"));
  }
});

let seen: number | undefined;
setInterval(() => {
  if (!chrome.runtime?.id || !isImagePage(location.pathname) || !ready())
    return;
  const total = balance();
  if (total === undefined || seen === total) return;
  seen = total;
  if (owner && owner !== "local")
    void api("meter", { meter: { total } }).catch(() => {});
}, 4500);
