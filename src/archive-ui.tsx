import { Transfer, DriveSyncControls } from "./transfer-ui.tsx";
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
  if (renew && same) await api("renew", { owner, target: t, binding: prev.id });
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
          <p>先到设置中授权保存目录。新图将归档为带参数的 PNG。</p>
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
                  ? j.target === "dav" || j.target === "drive"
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
                    run(async () => {
                      const blob = await get<Blob>("photos", j.image);
                      if (!blob) throw Error("暂存的原图已清理");
                      const a = document.createElement("a");
                      a.href = URL.createObjectURL(blob);
                      a.download = j.actual || j.path.split("/").pop();
                      a.click();
                      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
                      return "已交给浏览器下载，原任务仍保留";
                    })
                  }
                >
                  另存原图
                </button>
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
      <Transfer state={state} run={run} />
      <section>
        <h3>设备目录</h3>
        <p>各位置保存 PNG 原图，保留站点提供的提示词、角色配置和种子。</p>
        <p>
          授权在当前设备生效。若侧边栏无法打开选择器，请使用独立设置页。重新授权同一目录后，会自动补存因权限中断的图片。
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
              <small>
                {state.dirs[t]
                  ? state.dirs[t] +
                    (state.granted?.[t] ? " · 可写入" : " · 需授权")
                  : "未授权"}
              </small>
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
      <section>
        <div className="row">
          <Cloud />
          <h3>Google Drive 直传</h3>
          <span className="spacer" />
          <small>{state.drive?.enabled ? "已连接" : "未连接"}</small>
        </div>
        <p>
          直接上传到 Google
          云端硬盘，无需安装同步客户端。只请求本应用使用的文件权限。原图可能包含提示词和种子。
        </p>
        {!chrome.runtime.getManifest().oauth2?.client_id ? (
          <small>
            此构建需配置 Google OAuth 客户端，详见安装说明。扩展 ID 为{" "}
            {chrome.runtime.id}
          </small>
        ) : owner === "local" ? (
          <small>请在「用量」中核对 NovelAI 账号，无需刷新网页。</small>
        ) : (
          <>
            {state.drive?.enabled && (
              <a
                target="_blank"
                rel="noreferrer"
                href={
                  "https://drive.google.com/drive/folders/" + state.drive.folder
                }
              >
                {state.drive.display} · 打开归档目录
              </a>
            )}
            <div className="row wrap">
              <button onClick={() => run(() => api("drive", { owner }))}>
                {state.drive?.enabled ? "重新连接" : "连接 Google Drive"}
              </button>
              {state.drive?.enabled && (
                <button
                  className="link"
                  onClick={() =>
                    run(() => api("drive", { owner, disconnect: true }))
                  }
                >
                  断开连接
                </button>
              )}
            </div>
            <small>
              连接时会创建 NovelAI 专用子目录。选择下方「Google
              Drive」并保存偏好，或单独编辑预设的归档位置。断开后可在 Google
              账号中撤销授权。
            </small>
            {state.drive?.enabled && (
              <DriveSyncControls key={state.drive.id} state={state} run={run} />
            )}
          </>
        )}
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
