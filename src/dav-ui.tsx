import { useState } from "react";
import { Cloud, RefreshCw } from "lucide-react";
import type { Run } from "./panel.tsx";
import { api, type State } from "./client.ts";
import { address } from "./dav.ts";
import type { Version } from "./merge.ts";
type Props = { state: State; run: Run };
export function DavUI({ state, run }: Props) {
  const { link, owner, unlocked, syncStatus } = state;
  const [l, set] = useState({
    login: "",
    url: "",
    config: false,
    stats: false,
    media: false,
    remember: false,
    ...link,
    password: "",
  });
  const save = () =>
    run(async () => {
      const u = address(l.url);
      const origin = "https://" + u.hostname + "/*";
      if (!(await chrome.permissions.request({ origins: [origin] })))
        throw Error("未授权此 WebDAV 主机");
      await api("dav", { ...l, owner });
      set({ ...l, password: "" });
      return "连接成功，已保存此设备的配置";
    });
  return (
    <section>
      <div className="row">
        <Cloud />
        <h3>WebDAV</h3>
        <span className="spacer" />
        <small>{unlocked ? "已授权" : "未连接"}</small>
      </div>
      {owner === "local" ? (
        <p>
          为防止账号混用，请先在 NovelAI
          登录，刷新生图页，等插件识别账号后再连接。
        </p>
      ) : (
        <>
          <label>
            已有的 HTTPS 文件夹
            <input
              type="url"
              placeholder="https://cloud.example/dav/"
              value={l.url}
              onChange={(e) => set({ ...l, url: e.target.value })}
            />
          </label>
          <label>
            用户名
            <input
              autoComplete="off"
              value={l.login}
              onChange={(e) => set({ ...l, login: e.target.value })}
            />
          </label>
          <label>
            应用密码
            <input
              type="password"
              autoComplete="new-password"
              placeholder={
                unlocked ? "留空沿用现有密码" : "输入可撤销的应用密码"
              }
              value={l.password}
              onChange={(e) => set({ ...l, password: e.target.value })}
            />
          </label>
          {Object.entries({
            remember: "在这台设备上记住密码",
            media: "允许上传原图（需勾选归档位置）",
            config: "同步预设与偏好",
            stats: "同步生图统计",
          }).map(([k, title]) => (
            <label className="row" key={k}>
              <input
                type="checkbox"
                checked={l[k]}
                onChange={(e) => set({ ...l, [k]: e.target.checked })}
              />
              {title}
            </label>
          ))}
          <small>
            启用上传或同步时会创建并删除一个临时空文件，检查服务器能否防止覆盖。记住密码会在本机保存加密副本，无法防范已被控制的浏览器。图片和预设可能含提示词，请只使用可信的私人目录。
          </small>
          <div className="row wrap">
            <button onClick={save}>验证并保存连接</button>
            {link && (
              <button
                className="link"
                onClick={() =>
                  run(async () => {
                    await api("forget", { owner });
                    set({ ...l, remember: false, password: "" });
                    return "已忘记密码，待传任务已保留";
                  })
                }
              >
                忘记密码
              </button>
            )}
          </div>
          {unlocked && (
            <button
              className="wide"
              onClick={() => run(() => api("sync", { owner }))}
            >
              <RefreshCw />
              立即同步
            </button>
          )}
          <small>
            {syncStatus
              ? syncStatus.message +
                " · " +
                new Date(syncStatus.at).toLocaleString()
              : "已启用的数据每 5 分钟同步一次。请到任务页处理冲突。"}
          </small>
        </>
      )}
    </section>
  );
}
export function Conflicts({ state, run }: Props) {
  return (
    <>
      {(state.conflicts || []).map((v: Version) => {
        const local =
          "id" in v ? state.items.find((x) => x.id === v.id) : state.settings;
        const show = (v?: Version) =>
          !v || ("deleted" in v && v.deleted)
            ? "已删除"
            : JSON.stringify(
                v,
                (k, x) =>
                  ["rev", "history", "id"].includes(k) ? undefined : x,
                2,
              );
        return (
          <section key={v.rev}>
            <b>版本冲突 · {"name" in v ? v.name : "偏好设置"}</b>
            <details>
              <summary>对比两份数据</summary>
              <p>本机</p>
              <pre>{show(local)}</pre>
              <p>远端</p>
              <pre>{show(v)}</pre>
            </details>
            <div className="row wrap">
              {Object.entries({
                local: "保留本机",
                other: "采用远端",
                ...("id" in v && !v.deleted ? { both: "全部保留" } : {}),
              }).map(([choice, label]) => (
                <button
                  key={choice}
                  onClick={() =>
                    run(() =>
                      api("resolve", {
                        rev: v.rev,
                        choice,
                        owner: state.owner,
                      }),
                    )
                  }
                >
                  {label}
                </button>
              ))}
            </div>
          </section>
        );
      })}
    </>
  );
}
