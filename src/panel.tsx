import { PromptTools } from "./prompt-ui.tsx";
import { PromptBar } from "./prompt-bar.tsx";
import { PositionGrid } from "./position-grid.tsx";
import { PngImportPanel } from "./png-import-ui.tsx";
import { SnippetWorkbench } from "./snippets-ui.tsx";
import { buildBranchTree } from "./snippets.ts";
import { AiPromptWorkbench } from "./ai-ui.tsx";
import { positive } from "./prompt.ts";
import { Usage } from "./usage-ui.tsx";
import { LocalSettings, Tasks, type SettingsTab } from "./archive-ui.tsx";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Sparkles,
  Plus,
  SlidersHorizontal,
  Cloud,
  BarChart3,
  Layers,
  Blocks,
  Settings2,
  ChevronRight,
  ChevronDown,
  Pencil,
  Trash2,
  ArrowDownToLine,
  Check,
  ExternalLink,
  X,
  ArrowUp,
  ArrowDown,
  Copy,
  ChevronLeft,
  Search,
  Star,
  List,
  LayoutGrid,
  ArrowUpDown,
  ImageUp,
  Palette,
  Undo2,
} from "lucide-react";
import { api, page, type State } from "./client.ts";
import {
  blank,
  fresh,
  fromPage,
  editParts,
  snapshot,
  keys,
  labels,
  modes,
  targets,
  uid,
  type Fields,
  type Preset,
  type Archive,
  type Key,
  type Target,
} from "./model.ts";
import { lifetime, stamp } from "./time.ts";
import "./style.css";

export type ThemeId = "nai" | "dark" | "light";
export const THEMES: { id: ThemeId; label: string }[] = [
  { id: "nai", label: "NovelAI 靛金" },
  { id: "dark", label: "Material 暗色" },
  { id: "light", label: "柔和浅色" },
];
const THEME_KEY = "nai-theme";

export function loadTheme(): ThemeId {
  try {
    const v = localStorage.getItem(THEME_KEY);
    if (v === "nai" || v === "dark" || v === "light") return v;
  } catch {}
  return "nai";
}

export function applyTheme(theme: ThemeId) {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {}
}

export interface ToastNotice {
  text: string;
  actionLabel?: string;
  onAction?: () => void | Promise<void>;
}

export type RunResult = string | ToastNotice | void;
export type Run = (fn: () => Promise<RunResult>) => void;

export const readyTargets = (
  state?: State,
): Partial<Record<Target, boolean>> =>
  state
    ? {
        local: Boolean(state.dirs?.local),
        folder: Boolean(state.dirs?.folder),
        drive: Boolean(state.drive?.enabled),
        dav: Boolean(state.link?.media),
      }
    : {};

export function RouteEditor({
  a,
  ready,
  update,
}: {
  a: Archive;
  ready?: Partial<Record<Target, boolean>>;
  update: (v: Archive) => void;
}) {
  const readyCount = ready
    ? a.dest.filter((k) => ready[k]).length
    : a.dest.length;
  const skippedCount = ready ? a.dest.length - readyCount : 0;
  return (
    <section>
      <div className="section-head">
        <h3>保存位置与命名</h3>
        <small>
          {!a.dest.length
            ? "已停用保存"
            : ready
              ? `本机生效 ${readyCount} 处` +
                (skippedCount > 0 ? `（跳过 ${skippedCount} 处未配置）` : "")
              : `已选 ${a.dest.length} 处`}
        </small>
      </div>
      <div className="row wrap">
        {(Object.keys(targets) as Target[]).map((k) => {
          const on = a.dest.includes(k);
          const unready = on && ready && !ready[k];
          return (
            <button
              key={k}
              aria-pressed={on}
              title={
                unready
                  ? "当前设备尚未授权/连接此位置，生图时会自动跳过"
                  : undefined
              }
              className={"chip" + (on ? (unready ? " on unready" : " on") : "")}
              onClick={() =>
                update({
                  ...a,
                  dest: on ? a.dest.filter((x) => x !== k) : [...a.dest, k],
                })
              }
            >
              {on && <Check />}
              {targets[k]}
            </button>
          );
        })}
      </div>
      <div className="cols">
        <label>
          子目录模板
          <input
            value={a.dir}
            onChange={(e) => update({ ...a, dir: e.target.value })}
          />
        </label>
        <label>
          文件名模板
          <input
            value={a.file}
            onChange={(e) => update({ ...a, file: e.target.value })}
          />
        </label>
      </div>
      <small>
        {
          "未连接或未选文件夹的位置在本机自动跳过，不会产生失败任务。变量：{date} {time} {preset} {seed} {index} {id}。"
        }
      </small>
    </section>
  );
}

const FIELD_GROUPS: { title: string; items: Key[] }[] = [
  {
    title: "提示词与画质",
    items: ["prompt", "style", "quality", "negative", "qualityMode", "ucMode"],
  },
  {
    title: "生成参数",
    items: ["model", "sampler", "width", "height", "steps", "guidance", "seed"],
  },
  {
    title: "多角色与站位",
    items: ["roles", "roleUC", "positions"],
  },
];

type Draft = Preset & { imported?: boolean };
function Editor({
  init,
  state,
  groups,
  close,
  run,
}: {
  init: Draft;
  state: State;
  groups: string[];
  close: () => void;
  run: Run;
}) {
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);
  const [p, set] = useState<Preset>(init),
    f = p.values;
  const textRefs = useRef<Partial<Record<Key, HTMLTextAreaElement | null>>>({});
  const patch = (x: Partial<Fields>) =>
    set(
      positive.some((k) => k in x)
        ? editParts(p, x)
        : { ...p, values: { ...f, ...x } },
    );
  const savePreset = () =>
    run(async () => {
      if (!p.name.trim()) throw Error("请填写预设名称");
      if (!p.saved.length) throw Error("至少保存一个字段");
      const saved = snapshot(p);
      await api("save", { p: saved, owner: state.owner });
      close();
      return "预设已保存";
    });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        savePreset();
      } else if (e.key === "Escape") {
        e.preventDefault();
        close();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  const roleFields = p.saved.some((k) =>
    ["roles", "roleUC", "positions"].includes(k),
  );
  function changeRole(i: number, x: object) {
    patch({ roles: f.roles.map((r, j) => (j === i ? { ...r, ...x } : r)) });
  }
  function move(i: number, d: number) {
    const roles = [...f.roles];
    roles.splice(i + d, 0, ...roles.splice(i, 1));
    patch({ roles });
  }
  return (
    <>
      <div className="row editor-bar sticky-bar">
        <button className="icon" aria-label="返回预设列表" onClick={close}>
          <ChevronLeft />
        </button>
        <h2>编辑预设</h2>
        <span className="spacer" />
        <button
          className="primary"
          title="保存预设（Cmd / Ctrl + S）"
          onClick={savePreset}
        >
          <Check />
          保存预设
        </button>
      </div>
      <section>
        <div className="cols">
          <label>
            预设名称
            <input
              value={p.name}
              maxLength={120}
              placeholder="如 海岸水彩"
              onChange={(e) => set({ ...p, name: e.target.value })}
            />
          </label>
          <label>
            自动应用
            <select
              value={p.mode}
              onChange={(e) =>
                set({ ...p, mode: e.target.value as Preset["mode"] })
              }
            >
              {Object.entries(modes).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="cols">
          <label>
            预设分组（可选）
            <input
              list="nai-preset-groups"
              value={p.group ?? ""}
              maxLength={40}
              placeholder="如 日常 / 厚涂 / 二次元"
              onChange={(e) => set({ ...p, group: e.target.value })}
            />
            <datalist id="nai-preset-groups">
              {groups.map((g) => (
                <option key={g} value={g} />
              ))}
            </datalist>
          </label>
          <label
            className="row notify-box"
            style={{ alignSelf: "end", margin: "10px 0" }}
          >
            <input
              type="checkbox"
              checked={!!p.pinned}
              onChange={(e) => set({ ...p, pinned: e.target.checked })}
            />
            置顶此预设
          </label>
        </div>
        <small>
          {p.mode === "combine"
            ? "主体中可写 {subject} 插入网页自由输入；留空则直接拼接页面主体。"
            : p.mode === "lock"
              ? "每次点击生成或快捷键触发前自动恢复勾选字段。"
              : "进入生图页时自动恢复一次，不覆盖已有草稿。"}
          {lifetime(init) && " · " + lifetime(init)}
        </small>
      </section>
      <PromptTools
        p={p}
        initial={init}
        fromPage={!!init.imported}
        update={set}
      />
      <section>
        <div className="row">
          <h3>字段范围</h3>
          <small>
            保存 {p.saved.length} · 应用 {p.apply.length}
          </small>
          <span className="spacer" />
          <button
            className="link"
            onClick={() => set({ ...p, saved: keys, apply: keys })}
          >
            全选
          </button>
          <button
            className="link"
            onClick={() => set({ ...p, saved: [], apply: [] })}
          >
            清除
          </button>
        </div>
        <small>未勾选「保存」的字段不会写入预设。</small>
        <div className="field field-head" style={{ marginTop: 8 }}>
          <small>内容</small>
          <small>保存</small>
          <small>应用</small>
        </div>
        {FIELD_GROUPS.map((group) => (
          <React.Fragment key={group.title}>
            <div className="field-group-title">{group.title}</div>
            {group.items.map((k) => {
              const included = p.saved.includes(k),
                checked = p.apply.includes(k);
              const isMultiline =
                k === "prompt" ||
                k === "negative" ||
                k === "style" ||
                k === "quality";
              const canEdit =
                (included || positive.some((part) => part === k && !f[part])) &&
                k !== "roles" &&
                k !== "roleUC" &&
                k !== "positions";
              const inlineInput =
                canEdit &&
                k !== "prompt" &&
                k !== "negative" &&
                k !== "style" &&
                k !== "quality";
              return (
                <div
                  key={k}
                  className={"key" + (inlineInput ? " inline-param" : "")}
                >
                  <div
                    className={"field" + (inlineInput ? " inline-grid" : "")}
                  >
                    <span>{labels[k]}</span>
                    {inlineInput && (
                      <input
                        aria-label={labels[k]}
                        placeholder={
                          k === "seed" ? "留空每次随机" : "与网页显示值一致"
                        }
                        value={f[k]}
                        onChange={(e) => patch({ [k]: e.target.value })}
                      />
                    )}
                    <input
                      type="checkbox"
                      aria-label={"保存" + labels[k]}
                      checked={included}
                      onChange={() =>
                        set({
                          ...p,
                          saved: included
                            ? p.saved.filter((x) => x !== k)
                            : [...p.saved, k],
                          apply: included
                            ? p.apply.filter((x) => x !== k)
                            : [...p.apply, k],
                        })
                      }
                    />
                    <input
                      type="checkbox"
                      aria-label={"应用" + labels[k]}
                      disabled={!included}
                      checked={checked}
                      onChange={() =>
                        set({
                          ...p,
                          apply: checked
                            ? p.apply.filter((x) => x !== k)
                            : [...p.apply, k],
                        })
                      }
                    />
                  </div>
                  {canEdit && isMultiline && (
                    <>
                      <PromptBar
                        compact
                        value={f[k]}
                        onChange={(next) => patch({ [k]: next })}
                        textareaRef={{
                          get current() {
                            return textRefs.current[k] ?? null;
                          },
                        }}
                      />
                      <textarea
                        ref={(el) => {
                          textRefs.current[k] = el;
                        }}
                        aria-label={labels[k]}
                        rows={k === "prompt" ? 3 : 2}
                        placeholder={
                          k === "style"
                            ? "如 watercolor, anime style"
                            : k === "quality"
                              ? "如 best quality, very aesthetic"
                              : undefined
                        }
                        value={f[k]}
                        onChange={(e) => patch({ [k]: e.target.value })}
                      />
                    </>
                  )}
                </div>
              );
            })}
          </React.Fragment>
        ))}
      </section>
      {roleFields && (
        <section>
          <div className="section-head">
            <h3>角色与站位</h3>
            <small>{f.roles.length} 名角色</small>
          </div>
          <label className="row">
            <input
              type="checkbox"
              checked={f.custom}
              onChange={(e) => patch({ custom: e.target.checked })}
            />
            自定义位置（5×5 画布网格 / 百分比坐标）
          </label>
          {p.saved.includes("positions") && f.custom && f.roles.length > 0 && (
            <PositionGrid
              roles={f.roles}
              onMove={(idx, x, y) => changeRole(idx, { x, y })}
            />
          )}
          {f.roles.map((r, i) => (
            <article key={i}>
              <div className="row">
                <span className="tag-pill blue">#{i + 1}</span>
                <input
                  style={{ margin: 0 }}
                  value={r.name}
                  placeholder="角色名"
                  onChange={(e) => changeRole(i, { name: e.target.value })}
                />
                <button
                  className="icon"
                  disabled={!i}
                  onClick={() => move(i, -1)}
                >
                  <ArrowUp />
                </button>
                <button
                  className="icon"
                  disabled={i === f.roles.length - 1}
                  onClick={() => move(i, 1)}
                >
                  <ArrowDown />
                </button>
                <button
                  className="icon danger"
                  onClick={() =>
                    patch({ roles: f.roles.filter((_, j) => j !== i) })
                  }
                >
                  <X />
                </button>
              </div>
              {p.saved.includes("roles") && (
                <textarea
                  placeholder="角色提示词"
                  value={r.prompt}
                  onChange={(e) => changeRole(i, { prompt: e.target.value })}
                />
              )}
              {p.saved.includes("roleUC") && (
                <textarea
                  placeholder="角色负面词"
                  value={r.negative}
                  onChange={(e) => changeRole(i, { negative: e.target.value })}
                />
              )}
              {p.saved.includes("positions") && f.custom && (
                <div className="cols">
                  {(["x", "y"] as const).map((k) => (
                    <label key={k}>
                      {k.toUpperCase()}
                      <input
                        type="number"
                        value={r[k]}
                        min="0"
                        max="100"
                        onChange={(e) =>
                          changeRole(i, { [k]: +e.target.value })
                        }
                      />
                    </label>
                  ))}
                </div>
              )}
            </article>
          ))}
          <button
            disabled={f.roles.length >= 22}
            onClick={() =>
              patch({
                roles: [
                  ...f.roles,
                  { name: "", prompt: "", negative: "", x: 50, y: 50 },
                ],
              })
            }
          >
            <Plus />
            添加角色
          </button>
        </section>
      )}
      <label className="row">
        <input
          type="checkbox"
          checked={!!p.archive}
          onChange={(e) =>
            set({
              ...p,
              archive: e.target.checked ? state.settings.archive : null,
            })
          }
        />
        本预设使用独立归档规则
      </label>
      {p.archive && (
        <RouteEditor
          a={p.archive}
          ready={readyTargets(state)}
          update={(archive) => set({ ...p, archive })}
        />
      )}
      <button className="wide" onClick={close}>
        取消编辑
      </button>
    </>
  );
}

function FieldChoice({
  p,
  submit,
}: {
  p: Preset;
  submit: (value: Preset) => void;
}) {
  const [mask, setMask] = useState(p.apply);
  return (
    <details className="choose">
      <summary>按项应用</summary>
      <small>仅在当前标签页临时生效，刷新后恢复默认范围。</small>
      <div className="row wrap">
        {p.saved.map((k) => (
          <button
            key={k}
            aria-pressed={mask.includes(k)}
            className={"chip" + (mask.includes(k) ? " on" : "")}
            onClick={() =>
              setMask(
                mask.includes(k) ? mask.filter((x) => x !== k) : [...mask, k],
              )
            }
          >
            {mask.includes(k) && <Check />}
            {labels[k]}
          </button>
        ))}
      </div>
      <div className="row">
        <button className="link" onClick={() => setMask([])}>
          清除勾选
        </button>
        <span className="spacer" />
        <button
          disabled={!mask.length}
          className="primary"
          onClick={() => submit({ ...p, apply: mask })}
        >
          套用所选 {mask.length} 项
        </button>
      </div>
    </details>
  );
}

function quickMeterLabel(state: State) {
  const m = state.meter;
  if (
    m?.tier === "Paper" &&
    m.trialLimit !== undefined &&
    m.trial !== undefined
  )
    return `试用 ${m.trial}/${m.trialLimit}`;
  if (m?.total !== undefined) return `${m.total.toLocaleString("zh-CN")} Anlas`;
  return state.owner === "local"
    ? "本机空间"
    : "账号 " + state.owner.slice(0, 6);
}

const PRESET_VIEW_KEY = "nai-preset-view";
const PRESET_SORT_KEY = "nai-preset-sort";

function loadPref<T extends string>(
  key: string,
  allowed: readonly T[],
): T | null {
  try {
    const v = localStorage.getItem(key);
    return v && (allowed as readonly string[]).includes(v) ? (v as T) : null;
  } catch {
    return null;
  }
}

function savePref(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {}
}

function App() {
  const [state, setState] = useState<State>(),
    [editing, setEdit] = useState<Draft>(),
    [pngImport, setPngImport] = useState(false),
    [toast, show] = useState<ToastNotice | null>(null),
    [theme, setTheme] = useState<ThemeId>(() => {
      const init = loadTheme();
      applyTheme(init);
      return init;
    }),
    [tab, setTab] = useState(location.hash === "#settings" ? 3 : 0),
    [settingsSub, setSettingsSub] = useState<SettingsTab>("archive"),
    [presetView, setPresetView] = useState<"snippets" | "ai" | "presets">(
      "snippets",
    ),
    [query, setQuery] = useState(""),
    [activeGroup, setActiveGroup] = useState<string>("all"),
    [savedView, setSavedView] = useState<"compact" | "cards" | null>(() =>
      loadPref(PRESET_VIEW_KEY, ["compact", "cards"] as const),
    ),
    [sortBy, setSortBy] = useState<"recent" | "name">(
      () => loadPref(PRESET_SORT_KEY, ["recent", "name"] as const) ?? "recent",
    ),
    [expandedId, setExpandedId] = useState<string>(""),
    [busy, setBusy] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const changeTheme = (next: ThemeId) => {
    setTheme(next);
    applyTheme(next);
  };
  const cycleTheme = () => {
    const idx = THEMES.findIndex((t) => t.id === theme);
    const next = THEMES[(idx + 1) % THEMES.length];
    changeTheme(next.id);
    show({ text: `已切换外观：${next.label}` });
  };
  const refresh = async () => setState(await api("state"));
  useEffect(() => {
    void api("attach")
      .catch(() => {})
      .then(refresh)
      .catch((e) => show({ text: e.message }));
    const refreshMeter = (m: any) => {
      if (m.op === "updated") void refresh().catch(() => {});
    };
    chrome.runtime.onMessage.addListener(refreshMeter);
    const timer = setInterval(() => {
      if (!document.hidden) refresh().catch(() => {});
    }, 3500);
    return () => {
      clearInterval(timer);
      chrome.runtime.onMessage.removeListener(refreshMeter);
    };
  }, []);
  useEffect(() => {
    if (toast) {
      const t = setTimeout(() => show(null), toast.actionLabel ? 7200 : 5200);
      return () => clearTimeout(t);
    }
  }, [toast]);
  useEffect(() => {
    setEdit(undefined);
    setPngImport(false);
    setActiveGroup("all");
    setExpandedId("");
  }, [state?.owner]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (editing || pngImport || tab !== 0 || presetView !== "presets") return;
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);
      if (e.key === "/" && !inInput && searchRef.current) {
        e.preventDefault();
        searchRef.current.focus();
      } else if (e.key === "Escape" && query) {
        setQuery("");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editing, pngImport, tab, presetView, query]);
  const items: Preset[] = state?.items ?? [];
  const groups = useMemo(() => {
    const seen = new Set<string>();
    for (const p of items) {
      const g = p.group?.trim();
      if (g) seen.add(g);
    }
    return Array.from(seen);
  }, [items]);
  const pinnedCount = useMemo(
    () => items.filter((p) => p.pinned).length,
    [items],
  );
  const ungroupedCount = useMemo(
    () => items.filter((p) => !p.group?.trim()).length,
    [items],
  );
  useEffect(() => {
    if (
      activeGroup !== "all" &&
      activeGroup !== "__pinned__" &&
      activeGroup !== "__ungrouped__" &&
      !groups.includes(activeGroup)
    )
      setActiveGroup("all");
    if (activeGroup === "__pinned__" && pinnedCount === 0)
      setActiveGroup("all");
  }, [activeGroup, groups, pinnedCount]);
  const run: Run = async (fn) => {
    setBusy(true);
    try {
      const msg = await fn();
      await refresh();
      if (typeof msg === "string" && msg) show({ text: msg });
      else if (msg && typeof msg === "object" && msg.text) show(msg);
    } catch (e) {
      show({ text: e instanceof Error ? e.message : "操作失败" });
    } finally {
      setBusy(false);
    }
  };
  if (!state)
    return (
      <main className="loading-screen">
        {toast?.text || "正在打开绘图助手…"}
      </main>
    );
  const { owner, selected } = state;
  const pendingTasks =
    (state.conflicts?.length || 0) +
    (state.jobs?.filter((j: any) => j.state !== "done").length || 0);
  const effectiveView: "compact" | "cards" =
    savedView ?? (items.length >= 6 ? "compact" : "cards");
  const toggleView = () => {
    const next = effectiveView === "compact" ? "cards" : "compact";
    setSavedView(next);
    savePref(PRESET_VIEW_KEY, next);
  };
  const toggleSort = () => {
    const next = sortBy === "recent" ? "name" : "recent";
    setSortBy(next);
    savePref(PRESET_SORT_KEY, next);
  };
  const togglePin = (p: Preset) =>
    run(async () => {
      await api("save", {
        owner,
        p: { ...p, pinned: !p.pinned },
      });
      return p.pinned ? `已取消置顶「${p.name}」` : `已置顶「${p.name}」`;
    });
  const deletePreset = (p: Preset) =>
    run(async () => {
      const u = await api<{ items: Preset[] }>("save", {
        owner,
        p: { ...p, deleted: true },
      });
      const deletedRow = u?.items?.find((x) => x.id === p.id);
      return {
        text: `已删除预设「${p.name}」`,
        actionLabel: "撤销",
        onAction: () =>
          run(async () => {
            if (!deletedRow) throw Error("无法恢复该预设");
            await api("save", {
              owner,
              p: {
                ...p,
                rev: deletedRow.rev,
                history: deletedRow.history,
                deleted: undefined,
              },
            });
            return `已恢复预设「${p.name}」`;
          }),
      };
    });
  const q = query.trim().toLowerCase();
  const visibleItems = items
    .filter((p) => {
      if (activeGroup === "__pinned__" && !p.pinned) return false;
      if (activeGroup === "__ungrouped__" && p.group?.trim()) return false;
      if (
        activeGroup !== "all" &&
        activeGroup !== "__pinned__" &&
        activeGroup !== "__ungrouped__" &&
        p.group?.trim() !== activeGroup
      )
        return false;
      if (!q) return true;
      return [
        p.name,
        p.group,
        p.values.style,
        p.values.prompt,
        p.values.quality,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q);
    })
    .sort((a, b) => {
      const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
      if (pinDiff) return pinDiff;
      if (sortBy === "name") return a.name.localeCompare(b.name, "zh-CN");
      return (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
    });
  const selectedPreset = items.find((p) => p.id === selected);
  const showGroupBar = groups.length > 0 || pinnedCount > 0;
  const undoPageWrite = () =>
    run(async () => {
      const errors = await page<string[]>("undo", { owner });
      return errors?.length
        ? "部分项未能恢复：" + errors.join("、")
        : "已撤回刚才的页面写入";
    });
  const apply = (p: Preset | null, partial = false) =>
    run(async () => {
      const errors = await page("apply", { p, owner, partial });
      await api("select", { id: p?.id ?? "", owner });
      if (errors?.length) return "未应用：" + errors.join("、");
      if (!p) return "已停用自动套用";
      return {
        text: "已应用「" + p.name + "」",
        actionLabel: "撤回",
        onAction: undoPageWrite,
      };
    });
  const currentThemeLabel =
    THEMES.find((t) => t.id === theme)?.label ?? "NovelAI 靛金";
  return (
    <main>
      {busy && <div className="busy-bar" aria-hidden="true" />}
      <header className="topbar">
        <div className="brand">
          <img
            className="brand-icon"
            width="28"
            height="28"
            src="mark128.png"
          />
          <div className="brand-text">
            <strong>绘图助手</strong>
            <small>NovelAI Studio</small>
          </div>
        </div>
        <div className="topbar-actions">
          <button
            className="icon theme-btn"
            aria-label="切换外观主题"
            title={`外观：${currentThemeLabel}（点击切换）`}
            onClick={cycleTheme}
          >
            <Palette />
          </button>
          <button
            className="status-pill"
            title="查看账号与实时余额"
            onClick={() => {
              setEdit(undefined);
              setPngImport(false);
              setTab(1);
            }}
          >
            <span
              className={"status-dot" + (owner !== "local" ? " online" : "")}
            />
            {quickMeterLabel(state)}
          </button>
          <a
            className="ext-pill"
            title="打开 NovelAI 生图页"
            target="_blank"
            rel="noreferrer"
            href="https://novelai.net/image"
          >
            生图页 <ExternalLink />
          </a>
        </div>
      </header>
      {toast && (
        <div className="toast" role="status">
          <span className="toast-text">{toast.text}</span>
          {toast.actionLabel && toast.onAction && (
            <button
              type="button"
              className="toast-action"
              onClick={() => {
                const fn = toast.onAction!;
                show(null);
                void fn();
              }}
            >
              <Undo2 />
              {toast.actionLabel}
            </button>
          )}
          <button
            type="button"
            className="toast-close"
            aria-label="关闭提示"
            onClick={() => show(null)}
          >
            <X aria-hidden="true" />
          </button>
        </div>
      )}
      <fieldset
        className={"app-body" + (busy ? " is-busy" : "")}
        disabled={busy}
      >
        {editing ? (
          <Editor
            init={editing}
            groups={groups}
            close={() => setEdit(undefined)}
            run={run}
            state={state}
          />
        ) : pngImport ? (
          <PngImportPanel
            close={() => setPngImport(false)}
            run={run}
            onCreatePreset={(draft) => {
              setPngImport(false);
              setEdit({ ...draft, imported: true });
            }}
            onSaveSnippet={async (draft) => {
              await api("saveSnippet", { owner, s: draft });
            }}
            onApplyPreset={(p, partial) => {
              setPngImport(false);
              apply(p, partial);
            }}
          />
        ) : (
          <>
            <nav>
              {["预设", "用量", "任务", "设置"].map((s, i) => {
                const Icon = [Layers, BarChart3, Cloud, Settings2][i];
                return (
                  <button
                    aria-label={s}
                    className={i === tab ? "active" : ""}
                    key={s}
                    onClick={() => setTab(i)}
                  >
                    <Icon />
                    {s}
                    {i === 2 && pendingTasks > 0 && (
                      <span className="nav-dot" aria-hidden="true" />
                    )}
                  </button>
                );
              })}
            </nav>
            {tab === 0 && (
              <>
                <div
                  className="sub-nav cols-3"
                  role="tablist"
                  aria-label="预设模式"
                >
                  <button
                    aria-label="词块拼装"
                    aria-pressed={presetView === "snippets"}
                    className={presetView === "snippets" ? "on" : ""}
                    onClick={() => setPresetView("snippets")}
                  >
                    <Blocks />
                    词块 ({buildBranchTree(state.snippets ?? []).roots.length})
                  </button>
                  <button
                    aria-label="AI 转换"
                    aria-pressed={presetView === "ai"}
                    className={presetView === "ai" ? "on" : ""}
                    onClick={() => setPresetView("ai")}
                  >
                    <Sparkles />
                    AI 转换
                  </button>
                  <button
                    aria-label="整套预设"
                    aria-pressed={presetView === "presets"}
                    className={presetView === "presets" ? "on" : ""}
                    onClick={() => setPresetView("presets")}
                  >
                    <Layers />
                    预设 ({items.length})
                  </button>
                </div>
                {presetView === "ai" ? (
                  <AiPromptWorkbench
                    state={state}
                    run={run}
                    onOpenSettings={() => {
                      setSettingsSub("ai");
                      setTab(3);
                    }}
                    onCreatePreset={(draft) => {
                      setPresetView("presets");
                      setEdit(draft);
                    }}
                    onUndoWrite={undoPageWrite}
                  />
                ) : presetView === "snippets" ? (
                  <SnippetWorkbench
                    state={state}
                    run={run}
                    onCreatePreset={(draft) => {
                      setPresetView("presets");
                      setEdit(draft);
                    }}
                  />
                ) : (
                  <>
                    <div className="row title-bar">
                      <h2>
                        我的预设 <em>{items.length}</em>
                      </h2>
                      <span className="spacer" />
                      {items.length > 0 && (
                        <>
                          <button
                            className="icon"
                            aria-label={
                              effectiveView === "compact"
                                ? "切换为卡片视图"
                                : "切换为紧凑列表"
                            }
                            title={
                              effectiveView === "compact"
                                ? "切换为卡片视图"
                                : "切换为紧凑列表（少下拉）"
                            }
                            onClick={toggleView}
                          >
                            {effectiveView === "compact" ? (
                              <LayoutGrid />
                            ) : (
                              <List />
                            )}
                          </button>
                          <button
                            className="icon"
                            aria-label={
                              sortBy === "recent"
                                ? "按名称排序"
                                : "按最近更新排序"
                            }
                            title={
                              sortBy === "recent"
                                ? "当前：最近更新（点按名称排序）"
                                : "当前：名称排序（点按最近更新）"
                            }
                            onClick={toggleSort}
                          >
                            <ArrowUpDown />
                          </button>
                        </>
                      )}
                      <button
                        className="icon"
                        aria-label="读图导参"
                        title="从 NovelAI 原图提取提示词与参数"
                        onClick={() => setPngImport(true)}
                      >
                        <ImageUp />
                      </button>
                      <button
                        className="icon"
                        title="新建空白预设"
                        onClick={() => setEdit(fresh())}
                      >
                        <Plus />
                      </button>
                      <button
                        className="primary"
                        onClick={() =>
                          run(async () => {
                            setEdit({
                              ...fromPage(
                                await page<Fields>("read", { owner }),
                              ),
                              imported: true,
                            });
                          })
                        }
                      >
                        <ArrowDownToLine />
                        从页面保存
                      </button>
                    </div>
                    {selectedPreset && items.length >= 4 && (
                      <div className="active-preset-bar">
                        <span className="status-dot online" />
                        <span className="grow active-preset-name">
                          当前启用：<b>{selectedPreset.name}</b>
                        </span>
                        <button
                          className="link"
                          onClick={() => apply(selectedPreset)}
                        >
                          重用
                        </button>
                        <button className="link" onClick={() => apply(null)}>
                          停用
                        </button>
                      </div>
                    )}
                    {items.length >= 3 && (
                      <div className="search-box">
                        <Search />
                        <input
                          ref={searchRef}
                          aria-label="搜索预设"
                          placeholder="搜索预设名称、分组或提示词… (按 / 聚焦)"
                          value={query}
                          onChange={(e) => setQuery(e.target.value)}
                        />
                        {query && (
                          <button
                            className="icon"
                            aria-label="清空搜索"
                            onClick={() => setQuery("")}
                          >
                            <X />
                          </button>
                        )}
                      </div>
                    )}
                    {showGroupBar && (
                      <div
                        className="filter-bar"
                        role="tablist"
                        aria-label="预设分组筛选"
                      >
                        <button
                          className={
                            "pill-tab" + (activeGroup === "all" ? " on" : "")
                          }
                          onClick={() => setActiveGroup("all")}
                        >
                          全部 ({items.length})
                        </button>
                        {pinnedCount > 0 && (
                          <button
                            className={
                              "pill-tab" +
                              (activeGroup === "__pinned__" ? " on" : "")
                            }
                            onClick={() => setActiveGroup("__pinned__")}
                          >
                            已置顶 ({pinnedCount})
                          </button>
                        )}
                        {groups.map((g) => (
                          <button
                            key={g}
                            className={
                              "pill-tab" + (activeGroup === g ? " on" : "")
                            }
                            onClick={() => setActiveGroup(g)}
                          >
                            {g} (
                            {items.filter((p) => p.group?.trim() === g).length})
                          </button>
                        ))}
                        {groups.length > 0 && ungroupedCount > 0 && (
                          <button
                            className={
                              "pill-tab" +
                              (activeGroup === "__ungrouped__" ? " on" : "")
                            }
                            onClick={() => setActiveGroup("__ungrouped__")}
                          >
                            未分组 ({ungroupedCount})
                          </button>
                        )}
                      </div>
                    )}
                    {!items.length && (
                      <section className="empty">
                        <div className="orb">
                          <Sparkles />
                        </div>
                        <h2>留住常用的画风与参数</h2>
                        <p>
                          在生图页调好提示词与参数后点击「从页面保存」，自动拆分画风、主体与质量词。
                        </p>
                        <button onClick={() => setEdit(fresh(blank()))}>
                          <Plus />
                          新建空白预设
                        </button>
                      </section>
                    )}
                    {!!items.length && !visibleItems.length && (
                      <section className="empty">
                        <p>
                          {query
                            ? `未找到匹配「${query}」的预设`
                            : "该分组下暂无预设"}
                        </p>
                        <button
                          onClick={() => {
                            setQuery("");
                            setActiveGroup("all");
                          }}
                        >
                          显示全部预设
                        </button>
                      </section>
                    )}
                    {effectiveView === "compact" && visibleItems.length > 0 ? (
                      <div className="preset-compact-list">
                        {visibleItems.map((p) => {
                          const isSelected = selected === p.id;
                          const isOpen = expandedId === p.id;
                          return (
                            <div
                              key={p.id}
                              className={
                                "preset-row-card" +
                                (isSelected ? " selected" : "") +
                                (isOpen ? " open" : "")
                              }
                            >
                              <div className="preset-row-head">
                                <button
                                  className={
                                    "icon pin-btn" + (p.pinned ? " pinned" : "")
                                  }
                                  aria-label={
                                    (p.pinned ? "取消置顶 " : "置顶 ") + p.name
                                  }
                                  title={p.pinned ? "取消置顶" : "置顶常用预设"}
                                  onClick={() => togglePin(p)}
                                >
                                  <Star />
                                </button>
                                <button
                                  type="button"
                                  className="preset-row-trigger"
                                  aria-expanded={isOpen}
                                  title={[
                                    p.name,
                                    p.group && `分组：${p.group}`,
                                    modes[p.mode],
                                    `${p.apply.length} 项`,
                                    lifetime(p),
                                  ]
                                    .filter(Boolean)
                                    .join(" · ")}
                                  onClick={() =>
                                    setExpandedId(isOpen ? "" : p.id)
                                  }
                                >
                                  <span className="preset-row-title">
                                    {p.name}
                                  </span>
                                  <span className="preset-row-tags">
                                    {isSelected && (
                                      <span className="tag-pill mint">
                                        已启用
                                      </span>
                                    )}
                                    {p.group && (
                                      <span className="tag-pill blue">
                                        {p.group}
                                      </span>
                                    )}
                                    <span className="tag-pill">
                                      {p.apply.length} 项
                                    </span>
                                  </span>
                                </button>
                                <button
                                  className={
                                    "compact-apply " +
                                    (isSelected ? "primary" : "tonal")
                                  }
                                  onClick={() => apply(p)}
                                >
                                  {isSelected ? "重用" : "应用"}
                                </button>
                                <button
                                  className="icon"
                                  aria-label={
                                    (isOpen ? "收起 " : "展开 ") + p.name
                                  }
                                  onClick={() =>
                                    setExpandedId(isOpen ? "" : p.id)
                                  }
                                >
                                  {isOpen ? <ChevronDown /> : <ChevronRight />}
                                </button>
                              </div>
                              {isOpen && (
                                <div className="preset-row-body">
                                  <div className="preset-meta">
                                    <span className="tag-pill">
                                      {modes[p.mode]}
                                    </span>
                                    {p.archive && (
                                      <span className="tag-pill blue">
                                        独立归档
                                      </span>
                                    )}
                                    {p.updatedAt && (
                                      <span
                                        className="tag-pill"
                                        title={lifetime(p)}
                                      >
                                        {stamp(p.updatedAt)}
                                      </span>
                                    )}
                                  </div>
                                  <div className="preset-snippet">
                                    {[
                                      p.values.style,
                                      p.values.prompt,
                                      p.values.quality,
                                    ]
                                      .filter(Boolean)
                                      .join(",\n") ||
                                      p.apply.map((k) => labels[k]).join(" · ")}
                                  </div>
                                  <div className="row wrap">
                                    <button onClick={() => setEdit(p)}>
                                      <Pencil />
                                      编辑
                                    </button>
                                    <button
                                      onClick={() =>
                                        setEdit({
                                          ...p,
                                          id: uid(),
                                          rev: uid(),
                                          history: [],
                                          pinned: undefined,
                                          createdAt: undefined,
                                          updatedAt: undefined,
                                          name: p.name + " 副本",
                                        })
                                      }
                                    >
                                      <Copy />
                                      复制
                                    </button>
                                    {isSelected && (
                                      <button
                                        className="link"
                                        onClick={() => apply(null)}
                                      >
                                        停用
                                      </button>
                                    )}
                                    <span className="spacer" />
                                    <button
                                      className="icon danger"
                                      title="删除（支持撤销）"
                                      onClick={() => deletePreset(p)}
                                    >
                                      <Trash2 />
                                    </button>
                                  </div>
                                  <FieldChoice
                                    key={p.rev}
                                    p={p}
                                    submit={(chosen) => apply(chosen, true)}
                                  />
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      visibleItems.map((p, i) => {
                        const isSelected = selected === p.id;
                        return (
                          <section
                            className={
                              "preset" + (isSelected ? " selected" : "")
                            }
                            key={p.id}
                          >
                            <div className="row card-head">
                              <span className={"badge b" + (i % 3)}>
                                <SlidersHorizontal />
                              </span>
                              <div className="grow">
                                <strong>{p.name}</strong>
                                <div className="preset-meta">
                                  {isSelected && (
                                    <span className="tag-pill mint">
                                      已启用
                                    </span>
                                  )}
                                  {p.group && (
                                    <span className="tag-pill blue">
                                      {p.group}
                                    </span>
                                  )}
                                  <span className="tag-pill">
                                    {modes[p.mode]}
                                  </span>
                                  <span className="tag-pill">
                                    {p.apply.length} 项
                                  </span>
                                  {p.archive && (
                                    <span className="tag-pill blue">
                                      独立归档
                                    </span>
                                  )}
                                  {p.updatedAt && (
                                    <span
                                      className="tag-pill"
                                      title={lifetime(p)}
                                    >
                                      {stamp(p.updatedAt)}
                                    </span>
                                  )}
                                </div>
                              </div>
                              <div className="preset-actions">
                                <button
                                  className={
                                    "icon pin-btn" + (p.pinned ? " pinned" : "")
                                  }
                                  aria-label={
                                    (p.pinned ? "取消置顶 " : "置顶 ") + p.name
                                  }
                                  title={p.pinned ? "取消置顶" : "置顶常用预设"}
                                  onClick={() => togglePin(p)}
                                >
                                  <Star />
                                </button>
                                <button
                                  className="icon"
                                  title="编辑"
                                  onClick={() => setEdit(p)}
                                >
                                  <Pencil />
                                </button>
                                <button
                                  className="icon"
                                  title="复制"
                                  onClick={() =>
                                    setEdit({
                                      ...p,
                                      id: uid(),
                                      rev: uid(),
                                      history: [],
                                      pinned: undefined,
                                      createdAt: undefined,
                                      updatedAt: undefined,
                                      name: p.name + " 副本",
                                    })
                                  }
                                >
                                  <Copy />
                                </button>
                                <button
                                  className="icon danger"
                                  title="删除（支持撤销）"
                                  onClick={() => deletePreset(p)}
                                >
                                  <Trash2 />
                                </button>
                              </div>
                            </div>
                            <div className="preset-snippet">
                              {[
                                p.values.style,
                                p.values.prompt,
                                p.values.quality,
                              ]
                                .filter(Boolean)
                                .join(",\n") ||
                                p.apply.map((k) => labels[k]).join(" · ")}
                            </div>
                            <div className="row">
                              <small>
                                {p.archive
                                  ? "保存至独立目标"
                                  : "跟随全局归档规则"}
                              </small>
                              <span className="spacer" />
                              {isSelected && (
                                <button
                                  className="link"
                                  onClick={() => apply(null)}
                                >
                                  停用
                                </button>
                              )}
                              <button
                                className={isSelected ? "primary" : "tonal"}
                                onClick={() => apply(p)}
                              >
                                {isSelected ? "重新应用" : "应用"}
                                <ChevronRight />
                              </button>
                            </div>
                            <FieldChoice
                              key={p.rev}
                              p={p}
                              submit={(chosen) => apply(chosen, true)}
                            />
                          </section>
                        );
                      })
                    )}
                    {state.settings.archive.dest.length > 0 &&
                      !state.settings.archive.dest.some(
                        (k) => readyTargets(state)[k],
                      ) && (
                        <button
                          className="wide tonal"
                          onClick={() => setTab(3)}
                        >
                          <Cloud />
                          配置原图保存目录或连接网盘
                          <ChevronRight />
                        </button>
                      )}
                  </>
                )}
                <small className="foot">
                  {owner === "local"
                    ? "本机空间 · 打开已登录的 NovelAI 后自动识别账号"
                    : `账号 ${owner.slice(0, 8)} · 预设与同步按账号独立隔离`}
                </small>
              </>
            )}
            {tab === 1 && (
              <>
                <Usage state={state} run={run} />
                <section>
                  <div className="section-head">
                    <h3>无刷新账号核对</h3>
                    <span
                      className={
                        "tag-pill " + (owner === "local" ? "amber" : "mint")
                      }
                    >
                      {owner === "local" ? "待核对" : "已绑定"}
                    </span>
                  </div>
                  <p>
                    生图页的余额与试用次数会自动同步。若安装插件前页面已打开，可在后台静默核对套餐，完全保留当前草稿。
                  </p>
                  <button
                    className={owner === "local" ? "primary" : ""}
                    onClick={() =>
                      run(async () => {
                        await api("attach");
                        return page<string>("verify");
                      })
                    }
                  >
                    核对账号 · 不刷新当前页
                  </button>
                </section>
              </>
            )}
            {tab === 2 && <Tasks state={state} run={run} />}
            {tab === 3 && (
              <LocalSettings
                key={owner + state.settings.rev}
                state={state}
                run={run}
                theme={theme}
                onThemeChange={changeTheme}
                initialSub={settingsSub}
                onSubChange={setSettingsSub}
                onGoAiWorkbench={() => {
                  setPresetView("ai");
                  setTab(0);
                }}
              />
            )}
          </>
        )}
      </fieldset>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
