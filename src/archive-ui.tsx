import { features } from "./features.ts";
import { DavUI, Conflicts } from "./dav-ui.tsx";
import { useState } from "react";
import {
  FolderOpen,
  Check,
  Cloud,
  RefreshCw,
  HardDrive,
  Settings2,
} from "lucide-react";
import { RouteEditor, type Run } from "./panel.tsx";
import { api, type State } from "./client.ts";
import { get, put } from "./db.ts";
import { targets, uid, type Target } from "./model.ts";
import type { Directory } from "./queue.ts";
type Props = { state: State; run: Run };
async function chooseDir(owner: string, t: string, renew: boolean) {
  const key = owner + "/" + t;
  let prev = renew ? await get("system", key) : null;
  const handle: Directory =
    prev?.handle ??
    (await (window as any).showDirectoryPicker({ mode: "readwrite" }));
  if ((await handle.requestPermission({ mode: "readwrite" })) !== "granted")
    throw Error("未取得写入权限");
  prev ??= await get("system", key);
  const same = prev && (await handle.isSameEntry(prev.handle));
  await put("system", key, { id: same ? prev.id : uid(), handle });
  return "已授权 · " + handle.name;
}
export function Tasks({ state, run }: Props) {
  const { jobs, owner } = state;
  return (
    <>
      <div className="row">
        <h2>归档任务</h2>
        <span className="spacer" />
        <button
          onClick={() =>
            run(async () => {
              await api("resume", { owner });
              return "已核对待传任务";
            })
          }
        >
          <RefreshCw />
          刷新
        </button>
      </div>
      <p>{state.info || "生成新图后显示各位置的保存状态。"}</p>
      <Conflicts state={state} run={run} />
      {!jobs.length && (
        <section className="empty">
          <div className="orb">
            <Cloud />
          </div>
          <h3>暂无归档任务</h3>
          <p>先到设置中授权保存目录。只有新生成的图片会加入队列。</p>
        </section>
      )}
      {jobs.map((j: any) => {
        const task = (action: string) =>
          run(async () => {
            await api("job", { owner, id: j.id, action });
          });
        const done = j.state === "done";
        return (
          <section key={j.id}>
            <div className="row">
              <b>{targets[j.target as Target]}</b>
              <span className="spacer" />
              <small style={{ color: done ? "var(--mint)" : "#ffca94" }}>
                {done
                  ? j.target === "dav"
                    ? "上传完成"
                    : "已写入"
                  : j.state === "paused"
                    ? "待处理"
                    : "等待重试"}
              </small>
            </div>
            <p>
              {j.actual
                ? [...j.path.split("/").slice(0, -1), j.actual].join("/")
                : j.path}
            </p>
            <small>
              {new Date(j.time).toLocaleString()} {j.reason}
            </small>
            {!done && (
              <div className="row wrap">
                <button
                  onClick={() =>
                    task(j.reason.includes("同名") ? "rename" : "retry")
                  }
                >
                  {j.reason.includes("同名") ? "改名保存" : "重试"}
                </button>
                {j.reason.includes("已变更") && (
                  <button
                    onClick={() => {
                      if (confirm("确认改用当前配置的目标？")) task("rebind");
                    }}
                  >
                    使用新目标
                  </button>
                )}
                <button
                  onClick={() => {
                    if (
                      confirm(
                        "取消这个目标的任务？若没有其他待传目标，暂存原图也会清除。",
                      )
                    )
                      task("discard");
                  }}
                >
                  取消任务
                </button>
              </div>
            )}
          </section>
        );
      })}
    </>
  );
}
export function LocalSettings({ state, run }: Props) {
  const [s, set] = useState(state.settings);
  const { owner } = state;
  const choices = {
    draft: "已有草稿",
    model: "模型冲突",
    conflict: "同步冲突",
    file: "图片重名",
    offline: "断网后",
  };
  const rule = {
    draft: "保留并提示",
    model: "跳过并提示",
    conflict: "保留两版",
    file: "追加序号",
    offline: "自动重试",
  };
  return (
    <>
      <div className="row">
        <h2>偏好设置</h2>
        <span className="spacer" />
        <button
          onClick={() =>
            chrome.tabs.create({
              url: chrome.runtime.getURL("index.html#settings"),
            })
          }
        >
          <Settings2 />
          独立设置页
        </button>
      </div>
      <section>
        <h3>设备目录</h3>
        <p>
          授权在当前设备生效。若侧边栏无法打开选择器，请使用独立设置页。授权后可在任务页重试。
        </p>
        {(["local", "folder"] as const).map((t) => (
          <article key={t}>
            <div className="row">
              <HardDrive />
              <b>{targets[t]}</b>
              <span className="spacer" />
              <button onClick={() => run(() => chooseDir(owner, t, false))}>
                <FolderOpen />
                选择
              </button>
            </div>
            <div className="row">
              <small>{state.dirs[t] || "未授权"}</small>
              {state.dirs[t] && (
                <button
                  className="link"
                  onClick={() => run(() => chooseDir(owner, t, true))}
                >
                  重新授权
                </button>
              )}
            </div>
          </article>
        ))}
        <small>网盘客户端负责将同步目录上传至云端。</small>
      </section>
      <DavUI key={owner + (state.link?.id || "")} state={state} run={run} />
      <h2>全局归档规则</h2>
      <RouteEditor a={s.archive} update={(archive) => set({ ...s, archive })} />
      <section>
        <h3>额度提醒</h3>
        <p>告警会在用量页和插件图标显示。浏览器通知可单独启用。</p>
        {(["anlas", "usage", "days"] as const).map((k, i) => (
          <label key={k}>
            {["余额阈值（Anlas）", "V5 剩余阈值（%）", "提前提醒到期（天）"][i]}
            <input
              type="number"
              min="0"
              value={s[k]}
              onChange={(e) => set({ ...s, [k]: +e.target.value })}
            />
          </label>
        ))}
        <label>
          统计时区
          <select
            value={s.zone}
            onChange={(e) => set({ ...s, zone: e.target.value })}
          >
            {[
              ...new Set([
                s.zone,
                "UTC",
                ...Intl.supportedValuesOf("timeZone"),
              ]),
            ].map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
        <label className="row">
          <input
            type="checkbox"
            checked={s.notify}
            onChange={async (e) => {
              const notify =
                e.target.checked &&
                (await chrome.permissions.request({
                  permissions: ["notifications"],
                }));
              set({ ...s, notify });
            }}
          />
          浏览器通知
        </label>
      </section>
      <section>
        <h3>冲突处理</h3>
        {(Object.keys(choices) as (keyof typeof choices)[]).map((k) => (
          <label key={k} className="row">
            {choices[k]}
            <span className="spacer" />
            <select
              style={{ width: "54%" }}
              value={s.policy[k]}
              onChange={(e) =>
                set({ ...s, policy: { ...s.policy, [k]: e.target.value } })
              }
            >
              <option value="auto">{rule[k]}</option>
              <option value="ask">
                {k === "offline"
                  ? "手动重试"
                  : k === "conflict"
                    ? "等待处理"
                    : "先询问"}
              </option>
            </select>
          </label>
        ))}
      </section>
      {features
        .filter((f) => !f.enabled)
        .map((f) => (
          <section key={f.id}>
            <div className="row">
              <b>{f.title}</b>
              <span className="spacer" />
              <small>预留</small>
            </div>
            <small>尚未启用，不读取故事正文。</small>
          </section>
        ))}
      <button
        className="wide primary sticky"
        onClick={() =>
          run(async () => {
            await api("settings", { owner, settings: s });
            return "设置已保存";
          })
        }
      >
        <Check />
        保存偏好设置
      </button>
    </>
  );
}
