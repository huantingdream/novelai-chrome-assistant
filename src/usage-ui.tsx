import type { State } from "./client.ts";
import { BarChart3, Activity, Bell } from "lucide-react";
const number = (value?: number) =>
  value === undefined ? "—" : value.toLocaleString("zh-CN");
export function Usage({ state }: { state: State }) {
  const m = state.meter;
  const trial = m.tier === "Paper" && m.trialLimit !== undefined;
  return (
    <>
      <div className="row">
        <h2>当前用量</h2>
        <span className="spacer" />
        <small>
          {state.owner === "local"
            ? "尚未识别账号"
            : "账号 " + state.owner.slice(0, 8)}
        </small>
      </div>
      {state.alerts.map((a) => (
        <p className="warn" key={a}>
          <Bell /> {a}
        </p>
      ))}
      <section className="meter">
        <div className="row">
          <b>{trial ? "免费试用" : m.tier || "套餐暂不可用"}</b>
          <span className="spacer" />
          <small>
            {trial
              ? "按生图页显示"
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
            <p>余额 {number(m.total)} Anlas · 免费次数单独计算</p>
          </>
        ) : (
          <>
            <div className="num">
              {number(m.total)} <small>Anlas</small>
            </div>
            <div className="row">
              <span>订阅 {number(m.fixed)}</span>
              <span className="spacer" />
              <span>另购 {number(m.paid)}</span>
            </div>
            {m.tier === "Paper" && <p>等待生图页显示免费试用次数</p>}
          </>
        )}
        {m.tier !== "Paper" && m.percent !== undefined && (
          <>
            <hr />
            <div className="row">
              <Activity /> V5 用量剩余 <span className="spacer" />
              <b>{number(m.percent)}%</b>
            </div>
            <progress max="100" value={m.percent} />
            <small>额外用量 {number(m.boost)}%</small>
          </>
        )}
        <small>
          {m.at
            ? "最近读取 " + new Date(m.at).toLocaleString()
            : "打开已登录的生图页后将自动识别，无需刷新。"}
        </small>
      </section>
      <h3 className="row">
        <BarChart3 /> 生图统计
      </h3>
      <div className="cols">
        {(["day", "month"] as const).map((k) => {
          const v = state.stats[k];
          return (
            <section key={k}>
              <small>{k === "day" ? "今天" : "本月"}</small>
              <div className="num">
                {v.images} <small>张</small>
              </div>
              <b>{v.batches} 批</b>
              <p>
                预计消耗
                <br />
                {number(v.estimated)} Anlas
              </p>
              {v.unknown > 0 && <small>另有 {v.unknown} 批费用未知</small>}
            </section>
          );
        })}
      </div>
      <small>
        按 {state.settings.zone}{" "}
        统计插件记录的成功批次。费用取生成时的页面报价，实际扣费以 NovelAI
        为准。跨设备合并请在 Google Drive 或 WebDAV 开启统计同步。
      </small>
    </>
  );
}
