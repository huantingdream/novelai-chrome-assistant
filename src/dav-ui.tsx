import { useState } from "react";
import { Cloud, RefreshCw, ChevronDown } from "lucide-react";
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
    <details className="fold-card" open={!!unlocked || !!link?.url}>
      <summary>
        <span className={"google-badge" + (unlocked ? " mint" : "")}>
          <Cloud />
        </span>
        <div className="grow">
          <h3>WebDAV 私有云</h3>
          <small>
            {unlocked
              ? link?.url || "已连接私有目录"
              : "可选 · 原图归档与私有云同步"}
          </small>
        </div>
        <span className={"tag-pill " + (unlocked ? "mint" : "")}>
          {unlocked ? "已授权" : "未连接"}
        </span>
        <ChevronDown className="chevron" />
      </summary>
      <div className="fold-body">
        {owner === "local" ? (
          <small className="transfer-note" style={{ marginTop: 10 }}>
            为防止账号混用，请先在 NovelAI 登录并在「用量」核对账号后再配置。
          </small>
        ) : (
          <>
            <label>
              HTTPS 目录地址
              <input
                type="url"
                placeholder="https://cloud.example/dav/"
                value={l.url}
                onChange={(e) => set({ ...l, url: e.target.value })}
              />
            </label>
            <div className="cols">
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
                  placeholder={unlocked ? "留空沿用现有" : "可撤销应用密码"}
                  value={l.password}
                  onChange={(e) => set({ ...l, password: e.target.value })}
                />
              </label>
            </div>
            <div className="cols" style={{ gap: "2px 10px", marginTop: 6 }}>
              {Object.entries({
                remember: "本机加密记住密码",
                media: "允许上传原图",
                config: "同步预设与偏好",
                stats: "同步生图统计",
              }).map(([k, title]) => (
                <label className="row" key={k} style={{ margin: "4px 0" }}>
                  <input
                    type="checkbox"
                    checked={l[k]}
                    onChange={(e) => set({ ...l, [k]: e.target.checked })}
                  />
                  {title}
                </label>
              ))}
            </div>
            <div className="row wrap">
              <button onClick={save}>验证并保存连接</button>
              {unlocked && (
                <button
                  className="tonal"
                  onClick={() => run(() => api("sync", { owner }))}
                >
                  <RefreshCw />
                  立即同步
                </button>
              )}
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
            <small>
              {syncStatus
                ? syncStatus.message +
                  " · " +
                  new Date(syncStatus.at).toLocaleString()
                : "验证时自动探测条件写入保护；开启的数据每 5 分钟同步一次。"}
            </small>
          </>
        )}
      </div>
    </details>
  );
}

export function Conflicts({ state, run }: Props) {
  return (
    <>
      {(state.conflicts || []).map((v: Version) => {
        const isSnippet = "content" in v;
        const isPreset = "values" in v;
        const local = isSnippet
          ? (state.snippets ?? []).find((x) => x.id === v.id)
          : isPreset
            ? state.items.find((x) => x.id === v.id)
            : state.settings;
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
            <div className="row">
              <b>
                版本冲突 ·{" "}
                {isSnippet ? `词块 ${v.name}` : isPreset ? v.name : "偏好设置"}
              </b>
              <span className="spacer" />
              <span className="tag-pill amber">待选择</span>
            </div>
            <details style={{ marginTop: 8 }}>
              <summary>展开对比本机与云端数据</summary>
              <p>本机版本</p>
              <pre>{show(local)}</pre>
              <p>云端版本</p>
              <pre>{show(v)}</pre>
            </details>
            <div className="row wrap">
              {Object.entries({
                local: "保留本机",
                other: "采用远端",
                ...("id" in v && !v.deleted ? { both: "全部保留" } : {}),
              }).map(([choice, label], idx) => (
                <button
                  key={choice}
                  className={idx === 0 ? "primary" : ""}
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
