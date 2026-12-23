import { Transfer, DriveSyncControls, ChromeSyncCard } from "./transfer-ui.tsx";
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
  ExternalLink,
  Copy,
  KeyRound,
  Users,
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
  const [filter, setFilter] = useState<"all" | "pending" | "done">("all");
  const pendingCount = jobs.filter((j: any) => j.state !== "done").length;
  const visibleJobs = jobs.filter((j: any) =>
    filter === "all"
      ? true
      : filter === "done"
        ? j.state === "done"
        : j.state !== "done",
  );
  return (
    <>
      <div className="row title-bar">
        <h2>
          归档与冲突 {jobs.length > 0 && <em>{pendingCount || jobs.length}</em>}
        </h2>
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
      <small>
        {state.info || "生成新图后自动跟踪各目标的写入与上传进度。"}
      </small>
      <Conflicts state={state} run={run} />
      {jobs.length > 0 && (
        <div className="filter-bar">
          {(
            [
              ["all", `全部 (${jobs.length})`],
              ["pending", `待处理 (${pendingCount})`],
              ["done", `已完成 (${jobs.length - pendingCount})`],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              className={"pill-tab" + (filter === k ? " on" : "")}
              onClick={() => setFilter(k)}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {!jobs.length && !(state.conflicts?.length > 0) && (
        <section className="empty">
          <div className="orb">
            <Cloud />
          </div>
          <h3>暂无待处理任务</h3>
          <p>
            在设置中连接保存目录或 Google Drive，新生成的图片将自动归档为带参数
            PNG。
          </p>
        </section>
      )}
      {visibleJobs.map((j: any) => {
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
              <span className={"tag-pill " + (done ? "mint" : "amber")}>
                {done
                  ? j.target === "dav" || j.target === "drive"
                    ? "上传完成"
                    : "已写入"
                  : j.state === "paused"
                    ? "待处理"
                    : "等待重试"}
              </span>
            </div>
            <div className="job-path">
              {j.actual
                ? [...j.path.split("/").slice(0, -1), j.actual].join("/")
                : j.path}
            </div>
            <small>
              {new Date(j.time).toLocaleString()}
              {j.reason ? " · " + j.reason : ""}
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
                  className="primary"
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
                  className="link"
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

function DriveCard({ state, run }: Props) {
  const { owner, drive } = state;
  const cfg = state.driveConfig ?? {
    builtinClient: !!chrome.runtime.getManifest().oauth2?.client_id,
    customClientId: "",
    mode: chrome.runtime.getManifest().oauth2?.client_id ? "builtin" : "none",
    redirectUri: `https://${chrome.runtime.id}.chromiumapp.org/oauth2`,
  };
  const [clientIdInput, setClientIdInput] = useState<string>(
    cfg.customClientId || "",
  );
  const readyToConnect = cfg.mode !== "none";

  const ensureGoogleHostAndConnect = (switchAccount = false) =>
    run(async () => {
      const googleOrigin = "https://www.googleapis.com/*";
      if (!(await chrome.permissions.contains({ origins: [googleOrigin] }))) {
        const granted = await chrome.permissions.request({
          origins: [googleOrigin],
        });
        if (!granted) throw Error("未授予 Google Drive 接口访问权限");
      }
      return api<string>("drive", { owner, switchAccount });
    });

  const CustomClientForm = (
    <div style={{ marginTop: 8 }}>
      <label>
        Google OAuth 客户端 ID（免重新编译）
        <input
          placeholder="1234567890-xxxx.apps.googleusercontent.com"
          value={clientIdInput}
          onChange={(e) => setClientIdInput(e.target.value)}
        />
      </label>
      <small>
        OAuth 回调地址（创建 Web 应用客户端时填入已获授权的重定向 URI）：
      </small>
      <div className="code-row">
        <code>{cfg.redirectUri}</code>
        <button
          className="link"
          onClick={() =>
            run(async () => {
              await navigator.clipboard.writeText(cfg.redirectUri);
              return "已复制 OAuth 回调地址";
            })
          }
        >
          <Copy />
          复制
        </button>
      </div>
      <div className="row wrap">
        <button
          className={cfg.mode === "none" ? "primary" : ""}
          onClick={() =>
            run(() =>
              api<string>("setDriveClient", {
                owner,
                clientId: clientIdInput,
              }),
            )
          }
        >
          <KeyRound />
          保存客户端 ID
        </button>
        {cfg.customClientId && (
          <button
            className="link"
            onClick={() =>
              run(async () => {
                setClientIdInput("");
                return api<string>("setDriveClient", { owner, clientId: "" });
              })
            }
          >
            恢复默认配置
          </button>
        )}
      </div>
    </div>
  );

  return (
    <section className="google-card">
      <div className="row">
        <span className={"google-badge" + (drive?.enabled ? " mint" : "")}>
          <Cloud />
        </span>
        <div className="grow">
          <h3>Google Drive 直传与云盘</h3>
          <small>仅请求本应用创建的专属文件权限（drive.file）</small>
        </div>
        <span className={"tag-pill " + (drive?.enabled ? "mint" : "")}>
          {drive?.enabled ? "已连接" : "未连接"}
        </span>
      </div>

      {owner === "local" ? (
        <small className="transfer-note" style={{ marginTop: 8 }}>
          请先在「用量」中核对 NovelAI 账号（无需刷新网页），即可登录 Google
          Drive。
        </small>
      ) : !readyToConnect ? (
        <>
          <small style={{ marginTop: 8 }}>
            当前构建未内置客户端 ID。若仅需同步预设，可直接使用上方的「Chrome
            账号云同步」；如需原图直传 Drive，在下方填入 Web 客户端 ID
            即可直接登录：
          </small>
          {CustomClientForm}
        </>
      ) : (
        <>
          {drive?.enabled && (
            <div className="row" style={{ marginTop: 10 }}>
              <a
                target="_blank"
                rel="noreferrer"
                href={"https://drive.google.com/drive/folders/" + drive.folder}
              >
                {drive.display} · 打开归档目录 <ExternalLink />
              </a>
            </div>
          )}
          <div className="row wrap" style={{ marginTop: 10 }}>
            <button
              className={drive?.enabled ? "" : "primary"}
              onClick={() => ensureGoogleHostAndConnect(false)}
            >
              {drive?.enabled ? "重新连接" : "连接 Google Drive"}
            </button>
            <button
              onClick={() => ensureGoogleHostAndConnect(true)}
              title="清除缓存令牌并重新选择或授权 Google 账号"
            >
              <Users />
              切换账号
            </button>
            {drive?.enabled && (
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
            连接后在「全局归档规则」勾选 Google Drive
            并保存偏好即可自动直传原图。
          </small>
          {drive?.enabled && (
            <DriveSyncControls key={drive.id} state={state} run={run} />
          )}
          <details className="subtle-details">
            <summary>
              自定义 OAuth 客户端
              {cfg.mode === "custom" ? "（当前使用自定义 ID）" : "（高级可选）"}
            </summary>
            {CustomClientForm}
          </details>
        </>
      )}
    </section>
  );
}

type SettingsCat = "all" | "google" | "archive" | "policy" | "backup";

export function LocalSettings({ state, run }: Props) {
  const [s, set] = useState(state.settings);
  const [cat, setCat] = useState<SettingsCat>("all");
  const { owner } = state;
  const show = (c: SettingsCat) => cat === "all" || cat === c;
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
      <div className="row title-bar">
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

      <div className="filter-bar">
        {(
          [
            ["all", "全部"],
            ["google", "云端同步"],
            ["archive", "归档目录"],
            ["policy", "提醒策略"],
            ["backup", "备份迁移"],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            className={"pill-tab" + (cat === k ? " on" : "")}
            onClick={() => setCat(k)}
          >
            {label}
          </button>
        ))}
      </div>

      {show("google") && (
        <>
          <ChromeSyncCard state={state} run={run} />
          <DriveCard state={state} run={run} />
          <DavUI key={owner + (state.link?.id || "")} state={state} run={run} />
        </>
      )}

      {show("archive") && (
        <>
          <section>
            <div className="section-head">
              <h3>设备文件夹</h3>
              <small>带参数 PNG 原图</small>
            </div>
            <small>
              若侧边栏内无法弹出系统目录选择器，请点右上角「独立设置页」授权。
            </small>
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
                <div className="row" style={{ marginTop: 4 }}>
                  <small>
                    {state.dirs[t]
                      ? state.dirs[t] +
                        (state.granted?.[t] ? " · 可写入" : " · 需授权")
                      : "未授权"}
                  </small>
                  <span className="spacer" />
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
          </section>
          <div className="row" style={{ margin: "12px 0 4px" }}>
            <h3>全局归档规则</h3>
          </div>
          <RouteEditor
            a={s.archive}
            update={(archive) => set({ ...s, archive })}
          />
        </>
      )}

      {show("backup") && <Transfer state={state} run={run} />}

      {show("policy") && (
        <>
          <section>
            <div className="section-head">
              <h3>额度提醒与时区</h3>
              <small>面板与图标角标</small>
            </div>
            <div className="cols-3">
              {(["anlas", "usage", "days"] as const).map((k, i) => (
                <label key={k}>
                  {["余额阈值 (Anlas)", "V5 阈值 (%)", "到期提醒 (天)"][i]}
                  <input
                    type="number"
                    min="0"
                    value={s[k]}
                    onChange={(e) => set({ ...s, [k]: +e.target.value })}
                  />
                </label>
              ))}
            </div>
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
              启用浏览器系统通知
            </label>
          </section>
          <section>
            <h3>冲突与异常处理</h3>
            {(Object.keys(choices) as (keyof typeof choices)[]).map((k) => (
              <label key={k} className="policy-row">
                <span>{choices[k]}</span>
                <select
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
                  <span className="tag-pill">预留模块</span>
                </div>
                <small style={{ marginTop: 4 }}>
                  尚未启用，不采集任何故事正文。
                </small>
              </section>
            ))}
        </>
      )}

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
