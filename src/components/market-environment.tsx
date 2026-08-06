"use client";

import React from "react";
import { useEffect, useState } from "react";
import { AppHeader } from "./app-header";
import type { MarketEnvironmentResponse } from "@/lib/types";

const initial: MarketEnvironmentResponse = {
  snapshots: [],
  regime: "neutral",
  source: "fixture",
  quoteTimestamp: "",
  notes: [],
  indicators: [],
  events: [],
};
const MARKET_REFRESH_INTERVAL_MS = 10 * 60_000;
const MARKET_HISTORY_KEY = "puthub-market-environment-history";
const localDateKey = (value = new Date()) =>
  `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;

type EnvironmentDirection = {
  label: string;
  detail: string;
  tone: "improving" | "stable" | "weakening" | "baseline";
};

type EnvironmentHistory = {
  direction: EnvironmentDirection;
  weekly: EnvironmentDirection;
  monthly: EnvironmentDirection;
};

const baselineDirection = (detail: string): EnvironmentDirection => ({ label: "积累中", detail, tone: "baseline" });

function compareEnvironment(currentScore: number, previousScore: number): EnvironmentDirection {
  const delta = currentScore - previousScore;
  const magnitude = Math.abs(delta);
  if (delta <= -8) return { label: "明显改善", detail: `风险位置 -${magnitude} 点`, tone: "improving" };
  if (delta <= -3) return { label: "改善", detail: `风险位置 -${magnitude} 点`, tone: "improving" };
  if (delta >= 8) return { label: "明显转弱", detail: `风险位置 +${magnitude} 点`, tone: "weakening" };
  if (delta >= 3) return { label: "转弱", detail: `风险位置 +${magnitude} 点`, tone: "weakening" };
  return { label: "稳定", detail: `风险位置 ${delta >= 0 ? "+" : ""}${delta} 点`, tone: "stable" };
}

function environmentScore(value: MarketEnvironmentResponse) {
  const vix = value.snapshots.find((item) => item.symbol === "VIX")?.price;
  const equities = value.snapshots.filter((item) => item.symbol !== "VIX");
  const advancing = equities.filter((item) => item.changePercent > 0).length;
  const base = value.regime === "risk-on" ? 17 : value.regime === "risk-off" ? 83 : 50;
  const vixOffset = vix ? Math.max(-6, Math.min(6, (vix - 20) * 0.6)) : 0;
  const breadthOffset = equities.length ? (equities.length / 2 - advancing) * 3 : 0;
  return Math.round(Math.max(7, Math.min(93, base + vixOffset + breadthOffset)));
}

function rememberEnvironment(value: MarketEnvironmentResponse): EnvironmentHistory {
  try {
    const currentTime = new Date(value.quoteTimestamp).getTime() || Date.now();
    const current = { quoteTimestamp: new Date(currentTime).toISOString(), score: environmentScore(value) };
    const saved = JSON.parse(window.localStorage.getItem(MARKET_HISTORY_KEY) ?? "[]") as Array<typeof current>;
    const currentDay = current.quoteTimestamp.slice(0, 10);
    const history = [...saved.filter((item) => item.quoteTimestamp.slice(0, 10) !== currentDay), current]
      .sort((a, b) => new Date(a.quoteTimestamp).getTime() - new Date(b.quoteTimestamp).getTime())
      .slice(-45);
    window.localStorage.setItem(MARKET_HISTORY_KEY, JSON.stringify(history));
    const previous = history.at(-2);
    const findComparison = (days: number) => {
      const target = currentTime - days * 86_400_000;
      return [...history]
        .reverse()
        .find((item) => new Date(item.quoteTimestamp).getTime() <= target + 86_400_000);
    };
    return {
      direction: previous ? compareEnvironment(current.score, previous.score) : { label: "建立观察基准", detail: "下个交易日显示变化", tone: "baseline" },
      weekly: findComparison(7) ? compareEnvironment(current.score, findComparison(7)!.score) : baselineDirection("需要约 1 周记录"),
      monthly: findComparison(30) ? compareEnvironment(current.score, findComparison(30)!.score) : baselineDirection("需要约 1 月记录"),
    };
  } catch {
    return {
      direction: { label: "等待比较", detail: "本地历史暂不可用", tone: "baseline" },
      weekly: baselineDirection("本地历史暂不可用"),
      monthly: baselineDirection("本地历史暂不可用"),
    };
  }
}

export function MarketEnvironment() {
  const [data, setData] = useState(initial);
  const [loading, setLoading] = useState(true);
  const [direction, setDirection] = useState<EnvironmentDirection>({ label: "建立观察基准", detail: "下次更新后显示变化", tone: "baseline" });
  const [historicalTrend, setHistoricalTrend] = useState({ weekly: baselineDirection("需要约 1 周记录"), monthly: baselineDirection("需要约 1 月记录") });

  useEffect(() => {
    let active = true;
    const refresh = (showLoading: boolean) => {
      if (showLoading) setLoading(true);
      void fetch("/api/market-environment")
        .then((response) => response.json())
        .then((value: MarketEnvironmentResponse) => {
          if (active) {
            setData(value);
            const history = rememberEnvironment(value);
            setDirection(history.direction);
            setHistoricalTrend({ weekly: history.weekly, monthly: history.monthly });
          }
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    };
    refresh(true);
    const refreshTimer = window.setInterval(() => refresh(false), MARKET_REFRESH_INTERVAL_MS);
    return () => {
      active = false;
      window.clearInterval(refreshTimer);
    };
  }, []);

  const regime = {
    "risk-on": "偏积极",
    neutral: "中性",
    "risk-off": "偏谨慎",
  }[data.regime];
  const vix = data.snapshots.find((item) => item.symbol === "VIX");
  const spy = data.snapshots.find((item) => item.symbol === "SPY");
  const qqq = data.snapshots.find((item) => item.symbol === "QQQ");
  const iwm = data.snapshots.find((item) => item.symbol === "IWM");
  const spyTrend = data.indicators.find((item) => item.id === "sp500-trend");
  const events = data.events ?? [];
  const equitySnapshots = data.snapshots.filter((item) => item.symbol !== "VIX");
  const advancing = equitySnapshots.filter((item) => item.changePercent > 0).length;
  const vixBand = !vix ? null
    : vix.price < 15 ? { label: "低波动", tone: "cool" }
    : vix.price < 20 ? { label: "常态", tone: "good" }
    : vix.price < 30 ? { label: "波动升高", tone: "warn" }
    : { label: "高风险", tone: "danger" };
  const regimeBase = data.regime === "risk-on" ? 17 : data.regime === "risk-off" ? 83 : 50;
  const regimeVixOffset = vix ? Math.max(-6, Math.min(6, (vix.price - 20) * 0.6)) : 0;
  const regimeBreadthOffset = equitySnapshots.length ? (equitySnapshots.length / 2 - advancing) * 3 : 0;
  const regimePosition = Math.round(Math.max(7, Math.min(93, regimeBase + regimeVixOffset + regimeBreadthOffset)));
  const dailyStatus = (change: number | undefined) =>
    change === undefined ? "未知" : change > 0.5 ? "偏强" : change < -0.5 ? "承压" : "平稳";
  const dailyTone = (change: number | undefined) =>
    change === undefined ? "muted" : change > 0.5 ? "good" : change < -0.5 ? "danger" : "warn";
  const formatChange = (change: number | undefined) =>
    change === undefined ? "—" : `${change >= 0 ? "+" : ""}${change.toFixed(2)}%`;
  const qqqStatus = dailyStatus(qqq?.changePercent);
  const iwmStatus = dailyStatus(iwm?.changePercent);

  return (
    <main className="app-shell">
      <AppHeader active="market" />
      <section className="market-page">
        <section className={`environment-overview ${data.regime}`}>
          <div className="section-heading market-section-heading">
            <div><h2>当前环境</h2></div>
            <small>基于指数趋势与 VIX 综合判断</small>
          </div>
          <div className="environment-summary">
            <div className="environment-current">
              <div className="environment-current-copy">
                <span>当前判断</span>
                <strong><i />{loading ? "读取中" : regime}</strong>
                <small>{loading ? "正在计算环境状态…" : data.regime === "risk-on" ? "可按常规仓位评估机会" : data.regime === "neutral" ? "保持正常缓冲，优先流动性" : "降低仓位、提高缓冲并避开事件"}</small>
              </div>
              <div className="environment-scale">
                <div className="environment-scale-meta">
                  <span>系统性风险位置</span>
                  <b>{loading ? "计算中" : `${regimePosition} / 100`}</b>
                </div>
                <div className="regime-position" aria-label={`市场环境位置：${loading ? "读取中" : regime}`}>
                  <span className="risk-on" /><span className="neutral" /><span className="risk-off" />
                  {!loading && <i style={{ left: `${regimePosition}%` }} />}
                </div>
                <div className="regime-labels"><span>偏积极</span><span>中性</span><span>偏谨慎</span></div>
              </div>
            </div>
            <div className="regime-change">
              <span className="environment-change-label">环境变化</span>
              {[
                ["较上次", direction],
                ["较上周", historicalTrend.weekly],
                ["较上月", historicalTrend.monthly],
              ].map(([period, trend]) => {
                const item = trend as EnvironmentDirection;
                return (
                  <div className={`environment-trend-row ${item.tone}`} key={period as string}>
                    <span>{period as string}</span>
                    <b>{item.detail}</b>
                    <strong>{item.tone === "improving" ? "↓ " : item.tone === "weakening" ? "↑ " : item.tone === "stable" ? "→ " : ""}{item.label}</strong>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        <section className="event-calendar">
          <div className="section-heading market-section-heading">
            <div><h2>重要事件</h2></div>
            <small>未来 60 天 · 时间均为美东时间</small>
          </div>
          <div className="event-calendar-grid">
            {events.slice(0, 4).map((event) => {
              const daysAway = Math.max(0, Math.round((new Date(`${event.date}T00:00:00Z`).getTime() - new Date(`${localDateKey()}T00:00:00Z`).getTime()) / 86_400_000));
              return (
                <article key={event.id}>
                  <time><b>{event.date.slice(5).replace("-", "/")}</b><span>{daysAway === 0 ? "今天" : `${daysAway} 天后`}</span></time>
                  <div><strong>{event.name}</strong><p>{event.description}</p></div>
                </article>
              );
            })}
            {!events.length && (
              <div className="event-calendar-empty">
                {loading ? "正在获取重要事件…" : "未来 60 天暂无已收录的重要事件"}
              </div>
            )}
          </div>
        </section>

        <section className="market-overview">
          <div className="section-heading market-section-heading">
            <div><h2>核心市场信号</h2></div>
          </div>
          {loading ? <div className="market-loading">正在读取 Cboe 延迟行情…</div> : (
            <div className="market-signal-grid">
              <article className="market-signal-card">
                <header><span>大盘趋势</span><em className="signal-period">20 / 50 / 200日均线</em></header>
                <strong className={`signal-value ${spyTrend?.tone ?? dailyTone(spy?.changePercent)}`}>{spyTrend?.status ?? dailyStatus(spy?.changePercent)}</strong>
                <div className="market-reading"><b>SPY {formatChange(spy?.changePercent)}</b><span>{spy?.price.toFixed(2) ?? "—"}</span></div>
                <div className="signal-scale three" aria-label="大盘趋势阶段">
                  <span className={`danger ${spyTrend?.status === "空头" ? "active" : ""}`}><b>空头</b><small>高于 0/3</small></span>
                  <span className={`warn ${spyTrend?.status === "震荡" ? "active" : ""}`}><b>震荡</b><small>高于 1–2/3</small></span>
                  <span className={`good ${spyTrend?.status === "多头" ? "active" : ""}`}><b>多头</b><small>高于 3/3</small></span>
                </div>
              </article>
              <article className="market-signal-card">
                <header><span>成长股风险</span><em className="signal-period">今日表现</em></header>
                <strong className={`signal-value ${dailyTone(qqq?.changePercent)}`}>{qqqStatus}</strong>
                <div className="market-reading"><b>QQQ {formatChange(qqq?.changePercent)}</b><span>{qqq?.price.toFixed(2) ?? "—"}</span></div>
                <div className="signal-scale three" aria-label="成长股风险阶段">
                  <span className={`danger ${qqqStatus === "承压" ? "active" : ""}`}><b>承压</b><small>&lt; −0.5%</small></span>
                  <span className={`warn ${qqqStatus === "平稳" ? "active" : ""}`}><b>平稳</b><small>−0.5～+0.5%</small></span>
                  <span className={`good ${qqqStatus === "偏强" ? "active" : ""}`}><b>偏强</b><small>&gt; +0.5%</small></span>
                </div>
              </article>
              <article className="market-signal-card">
                <header><span>小盘风险偏好</span><em className="signal-period">今日表现</em></header>
                <strong className={`signal-value ${dailyTone(iwm?.changePercent)}`}>{iwmStatus}</strong>
                <div className="market-reading"><b>IWM {formatChange(iwm?.changePercent)}</b><span>{iwm?.price.toFixed(2) ?? "—"}</span></div>
                <div className="signal-scale three" aria-label="小盘风险偏好阶段">
                  <span className={`danger ${iwmStatus === "承压" ? "active" : ""}`}><b>承压</b><small>&lt; −0.5%</small></span>
                  <span className={`warn ${iwmStatus === "平稳" ? "active" : ""}`}><b>平稳</b><small>−0.5～+0.5%</small></span>
                  <span className={`good ${iwmStatus === "偏强" ? "active" : ""}`}><b>偏强</b><small>&gt; +0.5%</small></span>
                </div>
              </article>
              <article className="market-signal-card">
                <header><span>市场波动</span><em className="signal-period">未来约30天</em></header>
                <strong className={`signal-value ${vixBand?.tone ?? "muted"}`}>{vixBand?.label ?? "未知"}</strong>
                <div className="market-reading"><b>VIX {formatChange(vix?.changePercent)}</b><span>{vix?.price.toFixed(2) ?? "—"}</span></div>
                <div className="signal-scale four" aria-label="VIX 经验区间">
                  <span className={`cool ${vixBand?.tone === "cool" ? "active" : ""}`}><b>低波动</b><small>&lt;15</small></span>
                  <span className={`good ${vixBand?.tone === "good" ? "active" : ""}`}><b>常态</b><small>15–20</small></span>
                  <span className={`warn ${vixBand?.tone === "warn" ? "active" : ""}`}><b>升高</b><small>20–30</small></span>
                  <span className={`danger ${vixBand?.tone === "danger" ? "active" : ""}`}><b>高风险</b><small>≥30</small></span>
                </div>
              </article>
            </div>
          )}
        </section>

        <div className="market-footer">
          <span>{loading ? "正在获取行情数据…" : data.source === "cboe" ? "Cboe 延迟行情" : data.source === "yahoo" ? "Yahoo 延迟行情" : data.source === "cache" ? "缓存行情" : "数据暂不可用"}</span>
          {data.quoteTimestamp && <time>更新于 {new Date(data.quoteTimestamp).toLocaleString("zh-CN")}</time>}
        </div>
      </section>
    </main>
  );
}
