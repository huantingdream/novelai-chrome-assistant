import { exportPNG } from "./export.ts";
import { trackTrial } from "./trial.ts";
import { as64, bus, images, isImagePage } from "./wire.ts";
import {
  visibleMeter,
  quote,
  readPageQuote,
  readPageRoles,
  ready,
  apply,
  applyPromptParts,
  capture,
  generate,
  clearComposition,
  restoreSnapshot,
} from "./dom.ts";
import { buildPresetBlocks, type BlockSpec } from "./page-blocks.ts";
import { PageBlocksController } from "./page-blocks-ui.ts";
import type { Fields, Form, Preset, SnippetTarget } from "./model.ts";
import { api } from "./client.ts";
function install() {
  const key = Symbol.for("nai-studio-content/2");
  const world = window as any;
  if (world[key] === chrome.runtime.id) return;
  world[key] = chrome.runtime.id;
  const hot = document.readyState !== "loading";
  const observe = trackTrial(performance.timeOrigin);
  const readScreen = () => observe(visibleMeter());
  let running = false,
    loaded = false,
    local: Preset | null | undefined,
    mask: Preset["apply"] | undefined,
    owner = "",
    lastRoute = "",
    undoSnap: { owner: string; fields: Fields; at: number } | undefined;
  function note(text: string) {
    const el = document.createElement("div");
    el.textContent = text;
    el.style.cssText =
      "position:fixed;left:16px;bottom:24px;z-index:2147483647;background:#1d2336;color:white;padding:12px 18px;font:14px system-ui;border:1px solid #6579aa;border-radius:14px;max-width:440px;pointer-events:none";
    document.body.append(el);
    setTimeout(() => el.remove(), 4200);
  }
  const blocks = new PageBlocksController({
    onBeforeWrite: async () => {
      const before = await capture(false).catch(() => undefined);
      if (before && owner) undoSnap = { owner, fields: before, at: Date.now() };
    },
    onNotice: (text) => note(text),
  });
  async function form() {
    let f = await api<Form>("form", {
      current: local === undefined ? undefined : (local?.id ?? ""),
    });
    if (owner && owner !== f.owner) {
      local = undefined;
      mask = undefined;
      undoSnap = undefined;
      blocks.reset();
      f = await api<Form>("form");
      clearComposition();
      loaded = false;
    }
    owner = f.owner;
    local = mask && f.p ? { ...f.p, apply: mask } : f.p;
    return { ...f, p: local };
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
      if (m.op === "verify") return api("verify");
      if (m.op === "present") return { ready: ready() };
      if (m.op === "quote") return readPageQuote();
      if (m.op === "roles") return readPageRoles();
      if (m.op === "ping") {
        await scan(true);
        return { ready: true };
      }
      const f = await form();
      if (m.owner && m.owner !== f.owner) throw Error("账号已切换");
      if (m.op === "read") {
        blocks.flushPendingEdits();
        return capture();
      }
      if (m.op === "undo") {
        if (!undoSnap || undoSnap.owner !== f.owner)
          throw Error("当前没有可撤回的页面写入记录");
        if (running) throw Error("请等待当前操作完成");
        running = true;
        try {
          const snap = undoSnap.fields;
          undoSnap = undefined;
          const errors = await restoreSnapshot(snap);
          if (errors.length) note("部分项未能恢复：" + errors.join("、"));
          blocks.reset();
          return errors;
        } finally {
          running = false;
        }
      }
      if (m.op === "apply") {
        mask = m.partial ? m.p?.apply : undefined;
        local = m.p;
        loaded = true;
        if (local) {
          const before = await capture(false).catch(() => undefined);
          if (before)
            undoSnap = { owner: f.owner, fields: before, at: Date.now() };
          const errors = await set(local, f.prefs.policy.model === "ask");
          const presetBlocks = buildPresetBlocks(local);
          if (presetBlocks.positive) {
            blocks.recordImport(
              "positive",
              presetBlocks.positive,
              "replace",
              before?.prompt ?? "",
            );
          }
          if (presetBlocks.negative) {
            blocks.recordImport(
              "negative",
              presetBlocks.negative,
              "replace",
              before?.negative ?? "",
            );
          }
          if (presetBlocks.roles) {
            for (const r of presetBlocks.roles) {
              if (r.positive) {
                blocks.recordImport(
                  `character:${r.index}`,
                  r.positive,
                  "replace",
                  before?.roles[r.index]?.prompt ?? "",
                );
              }
              if (r.negative) {
                blocks.recordImport(
                  `characterNegative:${r.index}`,
                  r.negative,
                  "replace",
                  before?.roles[r.index]?.negative ?? "",
                );
              }
            }
          }
          return errors;
        }
        clearComposition();
      }
      if (m.op === "applySnippets") {
        if (running) throw Error("请等待当前应用完成");
        running = true;
        try {
          const before = await capture(false).catch(() => undefined);
          if (before)
            undoSnap = { owner: f.owner, fields: before, at: Date.now() };
          const mode: "replace" | "append" =
            m.mode === "replace" ? "replace" : "append";
          const roleIdxInput =
            typeof m.roleIndex === "number" ? m.roleIndex : 0;
          const incomingRoles = Array.isArray(m.roles)
            ? (m.roles as {
                name?: string;
                prompt?: string;
                negative?: string;
              }[])
            : [];
          const errors = await applyPromptParts({
            positive: typeof m.positive === "string" ? m.positive : "",
            negative: typeof m.negative === "string" ? m.negative : "",
            character: typeof m.character === "string" ? m.character : "",
            characterNegative:
              typeof m.characterNegative === "string"
                ? m.characterNegative
                : "",
            roleIndex:
              typeof m.roleIndex === "number" ? m.roleIndex : undefined,
            roles: incomingRoles.length ? incomingRoles : undefined,
            mode,
          });
          if (errors.length) note("未应用：" + errors.join("、"));
          const incomingBlocks = (m.blocks ?? {}) as Partial<
            Record<SnippetTarget, BlockSpec[]>
          >;
          const resolvedRoleIdx =
            roleIdxInput < 0
              ? (before?.roles.length ?? 0)
              : Math.min(roleIdxInput, 21);
          if (typeof m.positive === "string" && m.positive.trim()) {
            const specs = incomingBlocks.positive?.length
              ? incomingBlocks.positive
              : [
                  {
                    kind: "snippet" as const,
                    label: "导入正向",
                    sourceText: m.positive,
                  },
                ];
            blocks.recordImport("positive", specs, mode, before?.prompt ?? "");
          }
          if (typeof m.negative === "string" && m.negative.trim()) {
            const specs = incomingBlocks.negative?.length
              ? incomingBlocks.negative
              : [
                  {
                    kind: "snippet" as const,
                    label: "导入负面",
                    sourceText: m.negative,
                  },
                ];
            blocks.recordImport(
              "negative",
              specs,
              mode,
              before?.negative ?? "",
            );
          }
          if (incomingRoles.length) {
            for (let i = 0; i < Math.min(incomingRoles.length, 22); i++) {
              const r = incomingRoles[i];
              const label = r.name?.trim() || `角色 ${i + 1}`;
              if (r.prompt?.trim()) {
                blocks.recordImport(
                  `character:${i}`,
                  [
                    {
                      kind: "snippet" as const,
                      label: `AI · ${label}`,
                      sourceText: r.prompt,
                    },
                  ],
                  mode,
                  before?.roles[i]?.prompt ?? "",
                );
              }
              if (r.negative?.trim()) {
                blocks.recordImport(
                  `characterNegative:${i}`,
                  [
                    {
                      kind: "snippet" as const,
                      label: `AI 负面 · ${label}`,
                      sourceText: r.negative,
                    },
                  ],
                  mode,
                  before?.roles[i]?.negative ?? "",
                );
              }
            }
          } else {
            if (typeof m.character === "string" && m.character.trim()) {
              const specs = incomingBlocks.character?.length
                ? incomingBlocks.character
                : [
                    {
                      kind: "snippet" as const,
                      label: "导入人物词",
                      sourceText: m.character,
                    },
                  ];
              blocks.recordImport(
                `character:${resolvedRoleIdx}`,
                specs,
                mode,
                before?.roles[resolvedRoleIdx]?.prompt ?? "",
              );
            }
            if (
              typeof m.characterNegative === "string" &&
              m.characterNegative.trim()
            ) {
              const specs = incomingBlocks.characterNegative?.length
                ? incomingBlocks.characterNegative
                : [
                    {
                      kind: "snippet" as const,
                      label: "导入人物负面",
                      sourceText: m.characterNegative,
                    },
                  ];
              blocks.recordImport(
                `characterNegative:${resolvedRoleIdx}`,
                specs,
                mode,
                before?.roles[resolvedRoleIdx]?.negative ?? "",
              );
            }
          }
          return errors;
        } finally {
          running = false;
        }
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
      blocks.reset();
      return;
    }
    if (lastRoute !== location.pathname) {
      loaded = false;
      lastRoute = location.pathname;
    }
    if (loaded || running || !ready()) return;
    const f = await form();
    loaded = true;
    if (hot || !f.p || f.p.mode === "lock") return;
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
  const welcomeTimer = setInterval(() => {
    if (!chrome.runtime?.id) {
      clearInterval(welcomeTimer);
      blocks.reset();
      return;
    }
    void welcome().catch(() => {});
  }, 1500);
  // One user gesture, at most one submission; no timers or automatic generations.
  let price: { value?: number; time: number } | undefined;
  function rememberQuote() {
    price = { value: quote(), time: Date.now() };
  }
  function before(e: Event) {
    if (!chrome.runtime?.id || !e.isTrusted || !isImagePage(location.pathname))
      return;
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
    rememberQuote();
    blocks.flushPendingEdits();
    if (!local || local.mode === "restore") return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (running) return;
    void (async () => {
      const f = await form();
      if (!f.p) {
        note("当前预设已停用，请核对后再生成");
        return;
      }
      const warnings = await set(f.p, f.prefs.policy.model === "ask");
      if (warnings.length && f.prefs.policy.model === "ask") return;
      if (warnings.some((w) => /取消|暂停|请核对|正向词/.test(w))) return;
      rememberQuote();
      if (
        button.isConnected &&
        !button.matches(":disabled") &&
        f.owner === owner
      )
        button.click();
    })().catch((e) => note(e.message));
  }
  window.addEventListener("click", before, true);
  window.addEventListener("keydown", before, true);

  const pending = new Map<string, Promise<string>>();
  window.addEventListener("message", (e) => {
    if (
      !chrome.runtime?.id ||
      e.source !== window ||
      e.origin !== location.origin ||
      e.data?.bus !== bus
    )
      return;
    const d = e.data,
      id = d.id;
    if (d.kind === "reset" || d.kind === "meter") {
      if (d.kind === "reset") {
        pending.clear();
        loaded = false;
        local = undefined;
        mask = undefined;
        undoSnap = undefined;
        owner = "";
        blocks.reset();
        clearComposition();
      }
      const shown =
        isImagePage(location.pathname) && ready() ? readScreen() : {};
      void api(d.kind, {
        meter: { ...d.meter, ...(shown.trialLimit ? shown : {}) },
        account: d.account,
      })
        .then((r) => {
          if (r?.owner && owner !== r.owner) {
            local = undefined;
            mask = undefined;
            loaded = false;
            owner = r.owner;
            blocks.reset();
            clearComposition();
          }
        })
        .catch(() => {});
      return;
    }
    if (
      !isImagePage(location.pathname) ||
      typeof id !== "string" ||
      id.length !== 36
    )
      return;
    if (d.kind === "start") {
      const cost =
          (price && Date.now() - price.time < 4000 ? price.value : undefined) ??
          quote(),
        chosen = local?.id;
      price = undefined;
      const task = (async () => {
        const f = await form();
        const id = crypto.randomUUID();
        const seed = (await capture(false).catch(() => null))?.seed;
        await api("begin", {
          id,
          owner: f.owner,
          preset: chosen ?? f.p?.id,
          cost,
          seed: seed ? Number(seed) : undefined,
        });
        return id;
      })();
      pending.set(id, task);
      task.catch(() => {
        pending.delete(id);
        note("未能核对当前账号，未启动归档，请手动下载原图");
      });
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
          for (const source of output) {
            const b = await exportPNG(source);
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

  let seen = "";
  let guest = false;
  window.addEventListener(
    "click",
    (e) => {
      if (
        e.isTrusted &&
        e.target instanceof Element &&
        /^(log out|sign out|退出登录|ログアウト)$/i.test(
          e.target.closest("button,[role=menuitem]")?.textContent?.trim() ?? "",
        )
      ) {
        void api("reset").catch(() => {});
        pending.clear();
        local = undefined;
        mask = undefined;
        loaded = false;
        owner = "";
        blocks.reset();
        clearComposition();
      }
    },
    true,
  );
  let seenRoles = "";
  async function scan(force = false) {
    if (!chrome.runtime?.id || !isImagePage(location.pathname) || !ready())
      return;
    const roleInfo = readPageRoles();
    const roleSig = JSON.stringify(roleInfo);
    if (force || roleSig !== seenRoles) {
      seenRoles = roleSig;
      chrome.runtime
        .sendMessage({ op: "pageRoles", roles: roleInfo })
        .catch(() => {});
    }
    const login = Array.from(document.querySelectorAll("button")).some(
      (b) =>
        b.offsetWidth &&
        /^(log in|登录|ログイン)$/i.test(b.textContent?.trim() ?? ""),
    );
    if (guest && login && document.visibilityState === "visible") {
      if (owner !== "local")
        void api("reset", { passive: true })
          .then(() => {
            owner = "local";
            loaded = false;
            local = undefined;
            mask = undefined;
            pending.clear();
            clearComposition();
          })
          .catch(() => {});
      return;
    }
    guest = login;
    if (login) return;
    const reading = readScreen();
    const signature = JSON.stringify(reading);
    if (signature === "{}" || (!force && signature === seen)) return;
    await api("visible", { meter: reading });
    seen = signature;
  }
  const update = () => {
    void scan().catch(() => {});
  };
  let queued = false;
  const isOwnMutation = (m: MutationRecord) => {
    const t = m.target as HTMLElement | null;
    if (
      t instanceof Element &&
      (t.classList.contains("nai-assistant-blocks-host") ||
        t.closest(".nai-assistant-blocks-host"))
    )
      return true;
    if (m.type === "attributes" && m.attributeName === "data-nai-raw-masked")
      return true;
    if (m.type === "childList") {
      const nodes = [
        ...Array.from(m.addedNodes),
        ...Array.from(m.removedNodes),
      ];
      if (
        nodes.length > 0 &&
        nodes.every(
          (n) =>
            n instanceof Element &&
            (n.classList.contains("nai-assistant-blocks-host") ||
              n.id === "nai-assistant-raw-mask-style"),
        )
      )
        return true;
    }
    return false;
  };
  const observer = new MutationObserver((mutations) => {
    if (!chrome.runtime?.id) {
      observer.disconnect();
      clearInterval(pollTimer);
      clearInterval(welcomeTimer);
      blocks.reset();
      return;
    }
    if (mutations.every(isOwnMutation)) return;
    if (queued || !isImagePage(location.pathname)) return;
    queued = true;
    setTimeout(() => {
      queued = false;
      update();
    }, 300);
  });
  observer.observe(document, {
    subtree: true,
    childList: true,
    characterData: true,
  });
  const pollTimer = setInterval(() => {
    if (!chrome.runtime?.id) {
      clearInterval(pollTimer);
      clearInterval(welcomeTimer);
      observer.disconnect();
      blocks.reset();
      return;
    }
    update();
  }, 4500);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) void scan(true).catch(() => {});
  });
  update();
}
install();
