import { useRef, useState } from "react";
import {
  Archive,
  Download,
  UploadCloud,
  RefreshCw,
  Cloud,
  FileJson,
} from "lucide-react";
import { api, type State } from "./client.ts";
import type { Run } from "./panel.tsx";
import { readBackup, limit, type Choices, type Backup } from "./transfer.ts";
type Props = { state: State; run: Run };

function ImportPreview({
  state,
  run,
  data,
  close,
}: { data: Backup; close: () => void } & Props) {
  const foreign = data.owner !== state.owner;
  const [options, set] = useState<Choices>({
    presets: data.items.length > 0,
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
    (options.presets || options.settings || options.stats);
  const toggle = (
    k: "presets" | "settings" | "stats" | "selected" | "foreign",
    label: string,
  ) => (
    <label className="row">
      <input
        type="checkbox"
        checked={options[k]}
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
        · {data.items.length} 套预设 · {data.events.length} 批统计
      </small>
      {!!data.items.length && toggle("presets", "导入全部预设及各自的归档规则")}
      {options.presets && (
        <>
          <details>
            <summary>查看预设名称 · {overlap.length} 套同名或已有</summary>
            <div className="restore-names">
              {data.items.map((p) => (
                <small key={p.id}>{p.name}</small>
              ))}
            </div>
          </details>
          <label>
            同名或同一预设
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
          {data.selected && toggle("selected", "恢复备份中选中的预设")}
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
      <small>
        不会删除其他预设或修改当前网页。导入的归档规则会影响后续新图，已开启的数据同步也会同步新内容。
      </small>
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
        <Archive />
        <h3>备份与迁移</h3>
        <span className="spacer" />
        <small>{state.items.length} 套预设</small>
      </div>
      <p>
        将全部已保存预设、偏好、归档规则和生图统计打包到一个 JSON
        文件，在其他电脑导入。
      </p>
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
        备份含明文提示词。图片、草稿、密码和授权不打包。新设备需重新选择目录、连接网盘。
      </small>
      {state.owner === "local" && (
        <small className="transfer-note">
          当前是本机空间。要迁移账号数据，请先在「用量」核对账号。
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
        <b>跨设备同步</b>
        <span className="spacer" />
        <small>
          {active ? (status?.halt ? "已暂停" : "已开启") : "未开启"}
        </small>
      </div>
      <label className="row">
        <input
          type="checkbox"
          checked={config}
          onChange={(e) => setConfig(e.target.checked)}
        />
        同步预设、提示词与全局偏好
      </label>
      <label className="row">
        <input
          type="checkbox"
          checked={stats}
          onChange={(e) => setStats(e.target.checked)}
        />
        同步 Drive 生图统计
      </label>
      <small>
        使用此 Google Drive 的专属目录，以明文 JSON 每 5
        分钟双向合并一次。两端需登录相同的 NovelAI 和 Google
        账号，并分别开启同步。
      </small>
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
        与图片直传分开设置。冲突可在「任务」里处理，停止同步不会删除云端文件。
      </small>
    </article>
  );
}
