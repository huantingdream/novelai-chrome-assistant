import { bus, images, isImagePage } from "./wire.ts";
import { ready, apply, capture, generate, clearComposition } from "./dom.ts";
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
window.addEventListener("message", (e) => {
  if (
    e.source !== window ||
    e.origin !== location.origin ||
    e.data?.bus !== bus ||
    !isImagePage(location.pathname)
  )
    return;
  if (e.data.kind === "result")
    console.info(
      "NovelAI Assistant",
      images(new Uint8Array(e.data.bytes)).length,
    );
});
