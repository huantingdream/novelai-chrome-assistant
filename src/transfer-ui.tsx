import { useRef, useState } from "react";
import {
  Archive,
  Download,
  UploadCloud,
  RefreshCw,
  Cloud,
  FileJson,
  Chrome,
} from "lucide-react";
import { api, type State } from "./client.ts";
import type { Run } from "./panel.tsx";
import { readBackup, limit, type Choices, type Backup } from "./transfer.ts";
import { MAX_SYNC_BYTES } from "./chrome-sync.ts";

type Props = { state: State; run: Run };

export function ChromeSyncCard({ state, run }: Props) {
  const { chromeSync, chromeStatus, owner } = state;
  const enabled = !!chromeSync?.enabled;
  const usedKb = chromeStatus?.bytes
    ? Math.max(0.1, Math.round((chromeStatus.bytes / 1024) * 10) / 10)
    : 0;
  const maxKb = Math.round(MAX_SYNC_BYTES / 1024);
  return (
    <section className="google-card">
      <div className="row">
        <span className={"google-badge" + (enabled ? " mint" : "")}>
          <Chrome />
        </span>
        <div className="grow">
          <h3>Chrome 账号云同步</h3>
          <small>免 API · 跟随浏览器已登录的 Google 账号同步预设与偏好</small>
        </div>
        <span
          className={
            "tag-pill " +
            (enabled ? (chromeStatus?.halt ? "amber" : "mint") : "")
          }
        >
          {enabled ? (chromeStatus?.halt ? "已暂停" : "已开启") : "零配置"}
        </span>
      </div>
      {owner === "local" ? (
        <small className="transfer-note">
          请先在「用量」页核对 NovelAI 账号，确保预设按账号安全隔离后再开启。
        </small>
      ) : (
        <>
          {enabled && chromeStatus?.bytes !== undefined && (
            <div style={{ margin: "10px 0 4px" }}>
              <div className="row">
                <small>云端压缩占用</small>
                <span className="spacer" />
                <small>
                  {usedKb} / {maxKb} KB
                </small>
              </div>
              <progress
                className="m3-bar"
                max={MAX_SYNC_BYTES}
                value={chromeStatus.bytes}
                style={{ marginTop: 4 }}
              />
            </div>
          )}
          <div className="row wrap">
            {!enabled ? (
              <button
                className="primary"
                onClick={() =>
                  run(() => api("setChromeSync", { owner, enabled: true }))
                }
              >
                开启 Chrome 同步
              </button>
            ) : (
              <>
                <button
                  className="tonal"
                  onClick={() => run(() => api("syncChrome", { owner }))}
                >
                  <RefreshCw />
                  立即同步 Chrome
                </button>
                <button
                  className="link"
                  onClick={() =>
                    run(() => api("setChromeSync", { owner, enabled: false }))
                  }
                >
                  停止同步
                </button>
              </>
            )}
          </div>
          {chromeStatus ? (
            <small className={chromeStatus.halt ? "transfer-note" : ""}>
              {chromeStatus.message} ·{" "}
              {new Date(chromeStatus.at).toLocaleString()}
            </small>
          ) : (
            <small>
              保存预设后自动增量同步（需两端相同扩展 ID 并开启浏览器扩展同步）。
            </small>
          )}
        </>
      )}
    </section>
  );
}

function ImportPreview({
  state,
  run,
  data,
  close,
}: { data: Backup; close: () => void } & Props) {
  const foreign = data.owner !== state.owner;
  const snippetCount = data.snippets?.length ?? 0;
  const [options, set] = useState<Choices>({
    presets: data.items.length > 0,
    snippets: snippetCount > 0,
    settings: !!data.settings && !state.settings.history.length,
    stats: !foreign && data.events.length > 0,
    selected: false,
    strategy: "both",
    foreign: false,
  });
  const ids = new Set(state.items.map((p) => p.id)),
    names = new Set(state.items.map((p) => p.name));
  const overlap = data.items.filter((p) => ids.has(p.id) || names.has(p.name));
  const canApply =
    (!foreign || options.foreign) &&
    (options.presets ||
      !!options.snippets ||
      options.settings ||
      options.stats);
  const toggle = (
    k: "presets" | "snippets" | "settings" | "stats" | "selected" | "foreign",
    label: string,
  ) => (
    <label className="row">
      <input
        type="checkbox"
        checked={!!options[k]}
        onChange={(e) => set({ ...options, [k]: e.target.checked })}
      />
      {label}
    </label>
  );
  return (
    <article className="restore-plan">
      <div className="row">
        <FileJson />
        <b>导入预览</b>
      </div>
      <small>
        {data.createdAt
          ? new Date(data.createdAt).toLocaleString()
          : "同步快照"}{" "}
        · {data.items.length} 套预设
        {snippetCount > 0 ? ` · ${snippetCount} 个词块` : ""} ·{" "}
        {data.events.length} 批统计
      </small>
      {!!data.items.length && toggle("presets", "导入全部预设及各自的归档规则")}
      {snippetCount > 0 &&
        toggle("snippets", `导入全部 ${snippetCount} 个词块`)}
      {(options.presets || options.snippets) && (
        <>
          {options.presets && (
            <details>
              <summary>查看预设名称 · {overlap.length} 套同名或已有</summary>
              <div className="restore-names">
                {data.items.map((p) => (
                  <small key={p.id}>{p.name}</small>
                ))}
              </div>
            </details>
          )}
          <label>
            同名或同项处理
            <select
              value={options.strategy}
              onChange={(e) =>
                set({
                  ...options,
                  strategy: e.target.value as Choices["strategy"],
                })
              }
            >
              <option value="both">保留两份，内容相同则跳过</option>
              <option value="keep">保留本机，跳过冲突</option>
              <option value="replace">使用备份更新冲突项</option>
            </select>
          </label>
          {options.presets &&
            data.selected &&
            toggle("selected", "恢复备份中选中的预设")}
        </>
      )}
      {data.settings && toggle("settings", "采用备份的全局偏好及归档规则")}
      {data.events.length > 0 &&
        !foreign &&
        toggle("stats", "合并生图统计，按批次去重")}
      {foreign && (
        <>
          <p className="warn">来源与当前账号不同，本次不导入统计。</p>
          {toggle("foreign", "确认将配置导入当前账号")}
        </>
      )}
      <small>不会删除现有预设或覆盖当前网页草稿。</small>
      <div className="row wrap">
        <button
          className="primary"
          disabled={!canApply}
          onClick={() =>
            run(async () => {
              const msg = await api<string>("importAll", {
                owner: state.owner,
                raw: JSON.stringify(data),
                options,
              });
              close();
              return msg;
            })
          }
        >
          确认导入
        </button>
        <button onClick={close}>取消导入</button>
      </div>
    </article>
  );
}

export function Transfer({ state, run }: Props) {
  const pick = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<Backup>();
  const exportAll = () =>
    run(async () => {
      const raw = await api<string>("exportAll", { owner: state.owner });
      const blob = new Blob([raw], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download =
        "NovelAI-backup-" +
        new Date().toISOString().slice(0, 19).replace(/:/g, "-") +
        ".json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      return "已交给浏览器下载，请妥善保管备份";
    });
  return (
    <section className="transfer">
      <div className="row">
        <span className="google-badge">
          <Archive />
        </span>
        <div className="grow">
          <h3>本地备份与迁移</h3>
          <small>打包预设、词块、全局偏好与生图统计为单个 JSON 文件</small>
        </div>
        <span className="tag-pill">
          {state.items.length} 套
          {(state.snippets?.length ?? 0) > 0
            ? ` · ${state.snippets!.length} 块`
            : ""}
        </span>
      </div>
      <div className="row transfer-buttons">
        <button className="primary" onClick={exportAll}>
          <Download />
          导出全部
        </button>
        <button onClick={() => pick.current?.click()}>
          <UploadCloud />
          导入备份
        </button>
      </div>
      <input
        type="file"
        hidden
        aria-label="选择备份文件"
        accept=".json,application/json"
        ref={pick}
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (!f) return;
          setFile(undefined);
          run(async () => {
            if (f.size > limit) throw Error("请选择不超过 24 MB 的文件");
            setFile(readBackup(await f.text()));
          });
        }}
      />
      <small>
        文件含明文提示词；不含原图、草稿与连接凭据。也可直接导入单个同步快照文件。
      </small>
      {state.owner === "local" && (
        <small className="transfer-note">
          当前处于本机空间；如需迁移特定账号的数据，请先到「用量」核对账号。
        </small>
      )}
      {file && (
        <ImportPreview
          key={file.createdAt}
          state={state}
          run={run}
          data={file}
          close={() => setFile(undefined)}
        />
      )}
    </section>
  );
}

export function DriveSyncControls({ state, run }: Props) {
  const { driveSync: current, driveStatus: status, owner } = state;
  const [config, setConfig] = useState<boolean>(!!current?.config);
  const [stats, setStats] = useState<boolean>(!!current?.stats);
  const active = !!current?.config || !!current?.stats;
  const dirty = config !== !!current?.config || stats !== !!current?.stats;
  return (
    <article className="drive-sync">
      <div className="row">
        <Cloud />
        <b>Drive 跨设备同步</b>
        <span className="spacer" />
        <span
          className={
            "tag-pill " + (active ? (status?.halt ? "amber" : "mint") : "")
          }
        >
          {active ? (status?.halt ? "已暂停" : "已开启") : "未开启"}
        </span>
      </div>
      <label className="row">
        <input
          type="checkbox"
          checked={config}
          onChange={(e) => setConfig(e.target.checked)}
        />
        同步预设、提示词与全局偏好（无容量瓶颈）
      </label>
      <label className="row">
        <input
          type="checkbox"
          checked={stats}
          onChange={(e) => setStats(e.target.checked)}
        />
        同步 Drive 生图消耗统计
      </label>
      <div className="row wrap">
        {(!active || dirty) && (
          <button
            className="primary"
            disabled={!dirty}
            onClick={() =>
              run(() => api("setDriveSync", { owner, config, stats }))
            }
          >
            {config || stats
              ? active
                ? "保存同步选项"
                : "开启并同步"
              : active
                ? "停止同步"
                : "开启并同步"}
          </button>
        )}
        {active && !dirty && (
          <button onClick={() => run(() => api("syncDrive", { owner }))}>
            <RefreshCw />
            立即同步 Drive
          </button>
        )}
      </div>
      {status && (
        <small className={status.halt ? "transfer-note" : ""}>
          {status.message} · {new Date(status.at).toLocaleString()}
        </small>
      )}
      <small>
        每 5 分钟自动双向合并，冲突进入「任务」对比，停止不删云端文件。
      </small>
    </article>
  );
}
