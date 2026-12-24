import { useEffect, useState } from "react";
import { api, page, type State } from "./client.ts";
import type { Run } from "./panel.tsx";
import {
  COMMON_IMAGE_COSTS,
  estimateCapacity,
  estimateImages,
  TRIAL_ALERT,
  type DailyPoint,
  type PageQuoteInfo,
} from "./usage.ts";
import {
  BarChart3,
  Activity,
  Bell,
  BellOff,
  Calculator,
  TrendingUp,
} from "lucide-react";

const CUSTOM_COST_KEY = "nai-custom-unit-cost";
function loadCustomCost(): string {
  try {
    return localStorage.getItem(CUSTOM_COST_KEY) ?? "";
  } catch {
    return "";
  }
}
function saveCustomCost(v: string) {
  try {
    if (v) localStorage.setItem(CUSTOM_COST_KEY, v);
    else localStorage.removeItem(CUSTOM_COST_KEY);
  } catch {}
}

const number = (value?: number) =>
  value === undefined ? "—" : value.toLocaleString("zh-CN");

export function Usage({ state, run }: { state: State; run: Run }) {
  const m = state.meter;
  const trial = m.tier === "Paper" && m.trialLimit !== undefined;
  const [pageQuote, setPageQuote] = useState<PageQuoteInfo>();
  const [customCost, setCustomCostState] = useState<string>(() =>
    loadCustomCost(),
  );
  const setCustomCost = (v: string) => {
    setCustomCostState(v);
    saveCustomCost(v);
  };

  useEffect(() => {
    let alive = true;
    void page<PageQuoteInfo>("quote")
      .then((q) => {
        if (alive && q) setPageQuote(q);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [state.owner, m.at]);

  const capacity = estimateCapacity(m, state.stats?.cost, pageQuote);
  const parsedCustom = Number(customCost);
  const usingCustom =
    customCost.trim() !== "" &&
    Number.isFinite(parsedCustom) &&
    parsedCustom > 0;
  const unitCost = usingCustom ? parsedCustom : capacity.defaultCost;
  const predictedAnlasImages = estimateImages(m.total, unitCost);
  const sourceLabel = usingCustom
    ? "按自定义单价"
    : capacity.defaultSource === "page"
      ? "按当前生图页报价"
      : capacity.defaultSource === "history"
        ? "按历史付费均耗"
        : "按常规单图参考";
  const showCapacity =
    m.total !== undefined || capacity.trialRemaining !== undefined;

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

      {showCapacity && (
        <section className="capacity-card" aria-label="可生成张数预测">
          <div className="row">
            <Calculator />
            <h3>可生成张数预测</h3>
            <span className="spacer" />
            <span className="tag-pill blue">{sourceLabel}</span>
          </div>
          {predictedAnlasImages !== undefined ? (
            <>
              <div className="num">
                约 {number(predictedAnlasImages)} <small>张</small>
              </div>
              <small>
                按 {number(m.total)} Anlas ÷ {unitCost} Anlas/张估算
                {capacity.trialRemaining !== undefined &&
                  ` · 另有免费试用 ${number(capacity.trialRemaining)} 次（独立核算）`}
              </small>
            </>
          ) : (
            <>
              <div className="num">
                {number(capacity.trialRemaining)} <small>次免费试用</small>
              </div>
              <small>试用次数与 Anlas 余额独立核算</small>
            </>
          )}

          {m.tier === "Opus" && (
            <small className="capacity-note">
              Opus 常规单图（≤1024×1024、≤28 步）免费；此处按消耗 Anlas
              的场景（大图、多图、Vibe 等）估算。
            </small>
          )}
          {capacity.pageFree && m.tier !== "Paper" && m.tier !== "Opus" && (
            <small className="capacity-note">
              当前生图页按钮显示为免费生成，下方按付费单价提供参考。
            </small>
          )}

          {m.total !== undefined && (
            <>
              <div className="capacity-controls">
                <div className="row wrap" style={{ margin: 0 }}>
                  {capacity.pagePerImage !== undefined && (
                    <button
                      type="button"
                      className={
                        "pill-tab" +
                        (!usingCustom && capacity.defaultSource === "page"
                          ? " on"
                          : "")
                      }
                      onClick={() => setCustomCost("")}
                    >
                      当前页 {capacity.pagePerImage}
                    </button>
                  )}
                  {capacity.historyPerImage !== undefined && (
                    <button
                      type="button"
                      className={
                        "pill-tab" +
                        ((!usingCustom &&
                          capacity.defaultSource === "history") ||
                        (usingCustom &&
                          parsedCustom === capacity.historyPerImage)
                          ? " on"
                          : "")
                      }
                      onClick={() =>
                        setCustomCost(
                          capacity.defaultSource === "history"
                            ? ""
                            : String(capacity.historyPerImage),
                        )
                      }
                    >
                      历史均耗 {capacity.historyPerImage}
                    </button>
                  )}
                  {COMMON_IMAGE_COSTS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      className={
                        "pill-tab" +
                        (unitCost === c &&
                        (usingCustom || capacity.defaultSource === "standard")
                          ? " on"
                          : "")
                      }
                      onClick={() => setCustomCost(String(c))}
                    >
                      {c} Anlas
                    </button>
                  ))}
                </div>
                <label className="capacity-input-row">
                  <span>单张估算 (Anlas)</span>
                  <input
                    aria-label="单张预估 Anlas"
                    type="number"
                    min="1"
                    max="9999"
                    step="0.5"
                    placeholder={String(capacity.defaultCost)}
                    value={customCost}
                    onChange={(e) => setCustomCost(e.target.value)}
                  />
                </label>
              </div>
              {capacity.tiers.length > 0 && (
                <div className="capacity-grid">
                  {capacity.tiers.slice(0, 3).map((t) => (
                    <div className="capacity-tier" key={t.label}>
                      <small>{t.label}</small>
                      <b>{number(t.images)} 张</b>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </section>
      )}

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
      {(() => {
        const series: DailyPoint[] = state.stats?.series ?? [];
        const totalImages = series.reduce((a, b) => a + b.images, 0);
        if (!series.length || totalImages === 0) return null;
        const maxImages = Math.max(1, ...series.map((d) => d.images));
        const totalCost = series.reduce((a, b) => a + b.estimated, 0);
        return (
          <section className="trend-card" aria-label="近 14 天生图趋势">
            <div className="row">
              <TrendingUp />
              <h3>近 {series.length} 天出图趋势</h3>
              <span className="spacer" />
              <small>
                共 {number(totalImages)} 张 · {number(totalCost)} Anlas
              </small>
            </div>
            <div
              className="trend-bars"
              role="img"
              aria-label="近 14 天每日出图柱状图"
            >
              {series.map((d, idx) => {
                const pct =
                  d.images > 0
                    ? Math.max(10, Math.round((d.images / maxImages) * 100))
                    : 3;
                const isLast = idx === series.length - 1;
                return (
                  <div
                    key={d.date}
                    className={"trend-col" + (isLast ? " today" : "")}
                    title={`${d.date}：${d.images} 张 / ${d.batches} 批 / 约 ${d.estimated} Anlas`}
                  >
                    <div className="trend-bar-wrap">
                      <div
                        className={
                          "trend-bar" + (d.images === 0 ? " empty-bar" : "")
                        }
                        style={{ height: `${pct}%` }}
                      />
                    </div>
                    {(idx === 0 ||
                      idx === Math.floor(series.length / 2) ||
                      isLast) && (
                      <span className="trend-tick">
                        {isLast ? "今天" : d.label}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        );
      })()}
      <small style={{ marginTop: 8 }}>
        按批次去重统计页面报价，多目标归档与重传不重复计费；实际结算以 NovelAI
        账单为准。
      </small>
    </>
  );
}
