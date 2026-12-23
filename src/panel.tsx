import { PromptTools } from "./prompt-ui.tsx";
import { SnippetWorkbench } from "./snippets-ui.tsx";
import { positive } from "./prompt.ts";
import { Usage } from "./usage-ui.tsx";
import { LocalSettings, Tasks } from "./archive-ui.tsx";
import React, { useEffect, useState } from "react";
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
  close,
  run,
}: {
  init: Draft;
  state: State;
  close: () => void;
  run: Run;
}) {
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);
  const [p, set] = useState<Preset>(init),
    f = p.values;
  const patch = (x: Partial<Fields>) =>
    set(
      positive.some((k) => k in x)
        ? editParts(p, x)
        : { ...p, values: { ...f, ...x } },
    );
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
      <div className="row editor-bar">
        <button className="icon" aria-label="返回预设列表" onClick={close}>
          <ChevronLeft />
        </button>
        <h2>编辑预设</h2>
        <span className="spacer" />
        <button
          className="primary"
          onClick={() =>
            run(async () => {
              if (!p.name.trim()) throw Error("请填写预设名称");
              if (!p.saved.length) throw Error("至少保存一个字段");
              const saved = snapshot(p);
              await api("save", { p: saved, owner: state.owner });
              close();
              return "预设已保存";
            })
          }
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
                    <textarea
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
            自定义位置（画布百分比坐标）
          </label>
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

export type Run = (fn: () => Promise<string | void>) => void;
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

function App() {
  const [state, setState] = useState<State>(),
    [editing, setEdit] = useState<Draft>(),
    [toast, show] = useState(""),
    [tab, setTab] = useState(location.hash === "#settings" ? 3 : 0),
    [presetView, setPresetView] = useState<"presets" | "snippets">("presets"),
    [query, setQuery] = useState(""),
    [busy, setBusy] = useState(false);
  const refresh = async () => setState(await api("state"));
  useEffect(() => {
    void api("attach")
      .catch(() => {})
      .then(refresh)
      .catch((e) => show(e.message));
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
      const t = setTimeout(() => show(""), 5200);
      return () => clearTimeout(t);
    }
  }, [toast]);
  useEffect(() => {
    setEdit(undefined);
  }, [state?.owner]);
  const run: Run = async (fn) => {
    setBusy(true);
    try {
      const msg = await fn();
      await refresh();
      if (msg) show(msg);
    } catch (e) {
      show(e instanceof Error ? e.message : "操作失败");
    } finally {
      setBusy(false);
    }
  };
  if (!state)
    return (
      <main className="loading-screen">{toast || "正在打开绘图助手…"}</main>
    );
  const { items, owner, selected } = state;
  const pendingTasks =
    (state.conflicts?.length || 0) +
    (state.jobs?.filter((j: any) => j.state !== "done").length || 0);
  const q = query.trim().toLowerCase();
  const visibleItems = q
    ? items.filter((p) =>
        [p.name, p.values.style, p.values.prompt, p.values.quality]
          .join(" ")
          .toLowerCase()
          .includes(q),
      )
    : items;
  const apply = (p: Preset | null, partial = false) =>
    run(async () => {
      const errors = await page("apply", { p, owner, partial });
      await api("select", { id: p?.id ?? "", owner });
      return errors?.length
        ? "未应用：" + errors.join("、")
        : p
          ? "已应用「" + p.name + "」"
          : "已停用自动套用";
    });
  return (
    <main>
      <header className="topbar">
        <div className="brand">
          <img className="brand-icon" width="28" height="28" src="mark32.png" />
          <div className="brand-text">
            <strong>绘图助手</strong>
            <small>NovelAI Studio</small>
          </div>
        </div>
        <div className="topbar-actions">
          <button
            className="status-pill"
            title="查看账号与实时余额"
            onClick={() => {
              setEdit(undefined);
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
        <button className="toast" role="status" onClick={() => show("")}>
          <span>{toast}</span>
          <X aria-hidden="true" />
        </button>
      )}
      <fieldset disabled={busy}>
        {editing ? (
          <Editor
            init={editing}
            close={() => setEdit(undefined)}
            run={run}
            state={state}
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
                  className="sub-nav cols-2"
                  role="tablist"
                  aria-label="预设模式"
                >
                  <button
                    aria-label="整套预设"
                    aria-pressed={presetView === "presets"}
                    className={presetView === "presets" ? "on" : ""}
                    onClick={() => setPresetView("presets")}
                  >
                    <Layers />
                    整套预设 ({items.length})
                  </button>
                  <button
                    aria-label="词块拼装"
                    aria-pressed={presetView === "snippets"}
                    className={presetView === "snippets" ? "on" : ""}
                    onClick={() => setPresetView("snippets")}
                  >
                    <Blocks />
                    词块拼装 ({state.snippets?.length ?? 0})
                  </button>
                </div>
                {presetView === "snippets" ? (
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
                    {items.length >= 3 && (
                      <div className="search-box">
                        <Search />
                        <input
                          aria-label="搜索预设"
                          placeholder="搜索预设名称或提示词…"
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
                        <p>未找到匹配「{query}」的预设</p>
                        <button onClick={() => setQuery("")}>
                          显示全部预设
                        </button>
                      </section>
                    )}
                    {visibleItems.map((p, i) => {
                      const isSelected = selected === p.id;
                      return (
                        <section
                          className={"preset" + (isSelected ? " selected" : "")}
                          key={p.id}
                        >
                          <div className="row">
                            <span className={"badge b" + (i % 3)}>
                              <SlidersHorizontal />
                            </span>
                            <div className="grow">
                              <strong>{p.name}</strong>
                              <div className="preset-meta">
                                {isSelected && (
                                  <span className="tag-pill mint">已启用</span>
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
                                title="删除"
                                onClick={() => {
                                  if (confirm("删除「" + p.name + "」？"))
                                    run(async () => {
                                      await api("save", {
                                        owner,
                                        p: { ...p, deleted: true },
                                      });
                                    });
                                }}
                              >
                                <Trash2 />
                              </button>
                            </div>
                          </div>
                          <div className="preset-snippet">
                            {[p.values.style, p.values.prompt, p.values.quality]
                              .filter(Boolean)
                              .join(", ") ||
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
                    })}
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
              />
            )}
          </>
        )}
      </fieldset>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
