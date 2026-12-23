import { PromptTools } from "./prompt-ui.tsx";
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
  type Target,
} from "./model.ts";
import "./style.css";
export function RouteEditor({
  a,
  update,
}: {
  a: Archive;
  update: (v: Archive) => void;
}) {
  return (
    <section>
      <h3>保存位置</h3>
      <div className="row wrap">
        {(Object.keys(targets) as Target[]).map((k) => (
          <button
            key={k}
            aria-pressed={a.dest.includes(k)}
            className={a.dest.includes(k) ? "chip on" : "chip"}
            onClick={() =>
              update({
                ...a,
                dest: a.dest.includes(k)
                  ? a.dest.filter((x) => x !== k)
                  : [...a.dest, k],
              })
            }
          >
            {a.dest.includes(k) && <Check />}
            {targets[k]}
          </button>
        ))}
      </div>
      <label>
        子目录
        <input
          value={a.dir}
          onChange={(e) => update({ ...a, dir: e.target.value })}
        />
      </label>
      <label>
        文件名
        <input
          value={a.file}
          onChange={(e) => update({ ...a, file: e.target.value })}
        />
      </label>
      <small>
        {
          "可用 {date} {time} {preset} {seed} {index} {id}，自动保留扩展名。取消所有位置可停用保存。"
        }
      </small>
    </section>
  );
}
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
      <div className="row">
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
        <small>
          {p.mode === "combine"
            ? "主体提示词中可写 {subject} 代表自由输入。留空则直接用页面主体。"
            : p.mode === "lock"
              ? "每次手动点击生成时恢复勾选字段。"
              : "打开页面时加载一次，保留后续修改。"}
        </small>
      </section>
      <PromptTools
        p={p}
        initial={init}
        fromPage={!!init.imported}
        update={set}
      />
      <div className="row">
        <h3>字段范围</h3>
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
      <small>分别选择保存和应用的内容。未保存的字段会从预设移除。</small>
      <section>
        <div className="field">
          <small>内容</small>
          <small>保存</small>
          <small>应用</small>
        </div>
        {[
          ...positive,
          ...keys.filter((k) => !positive.some((part) => k === part)),
        ].map((k) => {
          const included = p.saved.includes(k),
            checked = p.apply.includes(k);
          return (
            <div key={k} className="key">
              <div className="field">
                <span>{labels[k]}</span>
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
              {(included || positive.some((part) => part === k && !f[part])) &&
                k !== "roles" &&
                k !== "roleUC" &&
                k !== "positions" &&
                (["prompt", "negative", "style", "quality"].includes(k) ? (
                  <textarea
                    aria-label={labels[k]}
                    rows={k === "prompt" ? 4 : 2}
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
                ) : (
                  <input
                    aria-label={labels[k]}
                    placeholder={
                      k === "seed" ? "留空每次随机" : "与网页显示值一致"
                    }
                    value={f[k]}
                    onChange={(e) => patch({ [k]: e.target.value })}
                  />
                ))}
            </div>
          );
        })}
      </section>
      {roleFields && (
        <section>
          <h3>角色与站位</h3>
          <label className="row">
            <input
              type="checkbox"
              checked={f.custom}
              onChange={(e) => patch({ custom: e.target.checked })}
            />
            自定义位置（百分比）
          </label>
          {f.roles.map((r, i) => (
            <article key={i}>
              <div className="row">
                <b>#{i + 1}</b>
                <input
                  value={r.name}
                  placeholder="角色名"
                  onChange={(e) => changeRole(i, { name: e.target.value })}
                />
                <button disabled={!i} onClick={() => move(i, -1)}>
                  <ArrowUp />
                </button>
                <button
                  disabled={i === f.roles.length - 1}
                  onClick={() => move(i, 1)}
                >
                  <ArrowDown />
                </button>
                <button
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
                <div className="row">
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
      <small>仅在当前标签页生效，刷新后恢复默认勾选。</small>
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
function App() {
  const [state, setState] = useState<State>(),
    [editing, setEdit] = useState<Draft>(),
    [toast, show] = useState(""),
    [tab, setTab] = useState(location.hash === "#settings" ? 3 : 0),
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
  if (!state) return <main>{toast || "正在打开绘图助手…"}</main>;
  const { items, owner, selected } = state;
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
      <header>
        <div className="brand">
          <img width="32" height="32" src="mark32.png" />
          <div>
            <strong>绘图助手</strong>
            <small>NOVELAI ASSISTANT</small>
          </div>
        </div>
        <a
          title="打开 NovelAI"
          target="_blank"
          rel="noreferrer"
          href="https://novelai.net/image"
        >
          生图页 <ExternalLink />
        </a>
      </header>
      {toast && (
        <button className="toast" role="status" onClick={() => show("")}>
          {toast}
          <X />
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
                    className={i === tab ? "active" : ""}
                    key={s}
                    onClick={() => setTab(i)}
                  >
                    <Icon />
                    {s}
                  </button>
                );
              })}
            </nav>
            {tab === 0 && (
              <>
                <div className="row title">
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
                          ...fromPage(await page<Fields>("read", { owner })),
                          imported: true,
                        });
                      })
                    }
                  >
                    <ArrowDownToLine />
                    从页面保存
                  </button>
                </div>
                {!items.length && (
                  <section className="empty">
                    <div className="orb">
                      <Sparkles />
                    </div>
                    <h2>留住喜欢的画风</h2>
                    <p>
                      先在生图页调好提示词和参数，再点「从页面保存」。也可以手动创建一套预设。
                    </p>
                    <button onClick={() => setEdit(fresh(blank()))}>
                      <Plus />
                      新建空白预设
                    </button>
                  </section>
                )}
                {items.map((p, i) => (
                  <section
                    className={
                      "preset " + (selected === p.id ? "selected" : "")
                    }
                    key={p.id}
                  >
                    <div className="row">
                      <span className={"badge b" + (i % 3)}>
                        <SlidersHorizontal />
                      </span>
                      <div className="grow">
                        <strong>{p.name}</strong>
                        <small>
                          {modes[p.mode]} · {p.apply.length} 项
                        </small>
                      </div>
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
                            name: p.name + " 副本",
                          })
                        }
                      >
                        <Copy />
                      </button>
                      <button
                        className="icon"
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
                    <p>
                      {[p.values.style, p.values.prompt, p.values.quality]
                        .filter(Boolean)
                        .join(", ") ||
                        p.apply.map((k) => labels[k]).join(" · ")}
                    </p>
                    <div className="row">
                      <small>{p.archive ? "独立归档" : "全局归档"}</small>
                      <span className="spacer" />
                      {selected === p.id && (
                        <button className="link" onClick={() => apply(null)}>
                          停用
                        </button>
                      )}
                      <button
                        className={p.id === selected ? "primary" : ""}
                        onClick={() => apply(p)}
                      >
                        {p.id === selected ? "重新应用" : "应用"}
                        <ChevronRight />
                      </button>
                    </div>
                    <FieldChoice
                      key={p.rev}
                      p={p}
                      submit={(chosen) => apply(chosen, true)}
                    />
                  </section>
                ))}
                {state.settings.archive.dest.includes("local") &&
                  !state.dirs.local && (
                    <button className="wide" onClick={() => setTab(3)}>
                      <Cloud />
                      设置原图保存目录
                      <ChevronRight />
                    </button>
                  )}
                <small className="foot">
                  {owner === "local"
                    ? "本机模式 · 登录后自动识别账号"
                    : "账号 " + owner.slice(0, 8) + " · 数据按账号隔离"}
                </small>
              </>
            )}
            {tab === 1 && (
              <>
                <Usage state={state} />
                <section>
                  <h3>账号连接</h3>
                  <p>
                    网页余额与试用次数会自动更新。若安装前已打开网页，可在后台临时打开一个生图页核对套餐。当前草稿保持不变。
                  </p>
                  <button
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
