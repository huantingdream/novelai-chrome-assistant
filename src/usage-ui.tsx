import { api, type State } from "./client.ts";
import type { Run } from "./panel.tsx";
import { TRIAL_ALERT } from "./usage.ts";
import { BarChart3, Activity, Bell, BellOff } from "lucide-react";

const number = (value?: number) =>
  value === undefined ? "—" : value.toLocaleString("zh-CN");

export function Usage({ state, run }: { state: State; run: Run }) {
  const m = state.meter;
  const trial = m.tier === "Paper" && m.trialLimit !== undefined;
  return (
    <>
      <div className="row title-bar">
        <h2>额度与统计</h2>
        <span className="spacer" />
        <span
          className={"tag-pill " + (state.owner === "local" ? "amber" : "blue")}
        >
          {state.owner === "local"
            ? "尚未识别账号"
            : "账号 " + state.owner.slice(0, 8)}
        </span>
      </div>
      {state.alerts.map((a) => (
        <div className="warn" key={a}>
          <Bell />
          <span className="grow">{a}</span>
          {a === TRIAL_ALERT && (
            <button
              className="link warn-dismiss"
              onClick={() =>
                run(() =>
                  api<string>("muteTrialAlert", {
                    owner: state.owner,
                    muted: true,
                  }),
                )
              }
            >
              <BellOff />
              不再提醒
            </button>
          )}
        </div>
      ))}
      <section className="meter">
        <div className="row">
          <span className="tag-pill blue">
            {trial ? "免费试用" : m.tier || "套餐暂不可用"}
          </span>
          <span className="spacer" />
          <small>
            {trial
              ? "按生图页实时显示"
              : m.active === false
                ? "未激活"
                : m.expires
                  ? "有效期至 " + new Date(m.expires).toLocaleDateString()
                  : "—"}
          </small>
        </div>
        {trial ? (
          <>
            <div className="num">
              {number(m.trial)} <small>/ {number(m.trialLimit)} 次可用</small>
            </div>
            <progress max={m.trialLimit} value={m.trial} />
            <p>余额 {number(m.total)} Anlas · 试用次数与 Anlas 独立核算</p>
          </>
        ) : (
          <>
            <div className="num">
              {number(m.total)} <small>Anlas</small>
            </div>
            <div className="row wrap" style={{ margin: "4px 0 0" }}>
              <span className="tag-pill">订阅 {number(m.fixed)}</span>
              <span className="tag-pill">另购 {number(m.paid)}</span>
            </div>
            {m.tier === "Paper" && <p>等待生图页显示免费试用次数</p>}
          </>
        )}
        {m.tier !== "Paper" && m.percent !== undefined && (
          <>
            <hr />
            <div className="row">
              <Activity /> <span>V5 剩余配额</span> <span className="spacer" />
              <b>{number(m.percent)}%</b>
            </div>
            <progress max="100" value={m.percent} style={{ marginTop: 6 }} />
            <small>额外用量 {number(m.boost)}%</small>
          </>
        )}
        <small>
          {m.at
            ? "更新于 " + new Date(m.at).toLocaleString()
            : "打开已登录的生图页后自动同步，无需刷新页面。"}
        </small>
      </section>
      <div className="row" style={{ margin: "12px 0 8px" }}>
        <BarChart3 />
        <h3>生图消耗统计</h3>
        <span className="spacer" />
        <small>{state.settings.zone}</small>
      </div>
      <div className="cols">
        {(["day", "month"] as const).map((k) => {
          const v = state.stats[k];
          return (
            <section className="stat-card" key={k}>
              <small>{k === "day" ? "今日生成" : "本月累计"}</small>
              <div className="num">
                {v.images} <small>张</small>
              </div>
              <div className="row">
                <span className="tag-pill">{v.batches} 批</span>
                <small>{number(v.estimated)} Anlas</small>
              </div>
              {v.unknown > 0 && <small>另有 {v.unknown} 批费用未知</small>}
            </section>
          );
        })}
      </div>
      <small style={{ marginTop: 8 }}>
        按批次去重统计页面报价，多目标归档与重传不重复计费；实际结算以 NovelAI
        账单为准。
      </small>
    </>
  );
}
