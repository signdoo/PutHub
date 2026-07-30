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

function environmentScore(value: MarketEnvironmentResponse) {
  const vix = value.snapshots.find((item) => item.symbol === "VIX")?.price;
  const equities = value.snapshots.filter((item) => item.symbol !== "VIX");
  const advancing = equities.filter((item) => item.changePercent > 0).length;
  const base = value.regime === "risk-on" ? 17 : value.regime === "risk-off" ? 83 : 50;
  const vixOffset = vix ? Math.max(-6, Math.min(6, (vix - 20) * 0.6)) : 0;
  const breadthOffset = equities.length ? (equities.length / 2 - advancing) * 3 : 0;
  return Math.round(Math.max(7, Math.min(93, base + vixOffset + breadthOffset)));
}

function rememberEnvironment(value: MarketEnvironmentResponse): EnvironmentDirection {
  try {
    const current = { quoteTimestamp: value.quoteTimestamp, score: environmentScore(value) };
    const saved = JSON.parse(window.localStorage.getItem(MARKET_HISTORY_KEY) ?? "[]") as Array<typeof current>;
    const history = [...saved.filter((item) => item.quoteTimestamp !== current.quoteTimestamp), current].slice(-2);
    window.localStorage.setItem(MARKET_HISTORY_KEY, JSON.stringify(history));
    if (history.length < 2) return { label: "建立观察基准", detail: "下次更新后显示变化", tone: "baseline" };
    const delta = history[1].score - history[0].score;
    if (delta <= -3) return { label: "环境改善", detail: `风险位置下降 ${Math.abs(delta)} 点`, tone: "improving" };
    if (delta >= 3) return { label: "环境转弱", detail: `风险位置上升 ${delta} 点`, tone: "weakening" };
    return { label: "环境稳定", detail: `风险位置变化 ${Math.abs(delta)} 点`, tone: "stable" };
  } catch {
    return { label: "等待比较", detail: "本地历史暂不可用", tone: "baseline" };
  }
}

export function MarketEnvironment() {
  const [data, setData] = useState(initial);
  const [loading, setLoading] = useState(true);
  const [direction, setDirection] = useState<EnvironmentDirection>({ label: "建立观察基准", detail: "下次更新后显示变化", tone: "baseline" });

  useEffect(() => {
    let active = true;
    const refresh = (showLoading: boolean) => {
      if (showLoading) setLoading(true);
      void fetch("/api/market-environment")
        .then((response) => response.json())
        .then((value: MarketEnvironmentResponse) => {
          if (active) {
            setData(value);
            setDirection(rememberEnvironment(value));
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
    "risk-on": ["偏积极", "主要指数与波动率支持较正常的风险偏好。"],
    neutral: ["中性", "保持正常缓冲，避免仅因权利金提高仓位。"],
    "risk-off": ["偏谨慎", "系统性风险偏高，建议降低仓位并选择更远行权价。"],
  }[data.regime];
  const vix = data.snapshots.find((item) => item.symbol === "VIX");
  const spy = data.snapshots.find((item) => item.symbol === "SPY");
  const qqq = data.snapshots.find((item) => item.symbol === "QQQ");
  const iwm = data.snapshots.find((item) => item.symbol === "IWM");
  const spyTrend = data.indicators.find((item) => item.id === "sp500-trend");
  const qqqTrend = data.indicators.find((item) => item.id === "nasdaq-trend");
  const events = data.events ?? [];
  const equitySnapshots = data.snapshots.filter((item) => item.symbol !== "VIX");
  const advancing = equitySnapshots.filter((item) => item.changePercent > 0).length;
  const vixBand = !vix ? null
    : vix.price < 15 ? { label: "低波动", tone: "cool", meaning: "市场预期平静，但 Sell Put 权利金通常偏低。" }
    : vix.price < 20 ? { label: "常态", tone: "good", meaning: "波动率处于常见区间，适合正常评估机会。" }
    : vix.price < 30 ? { label: "波动升高", tone: "warn", meaning: "风险溢价增加，应提高缓冲并控制仓位。" }
    : { label: "高风险", tone: "danger", meaning: "市场压力显著，谨防跳空、IV扩张与集中指派。" };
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

  return (
    <main className="app-shell">
      <AppHeader active="market" />
      <section className="market-page">
        <div className="market-title">
          <div><span className="eyebrow">MARKET REGIME</span><h1>市场环境</h1><p>从指数表现和市场波动率判断 Sell Put 的系统性风险。</p></div>
          <div className={`regime-badge ${data.regime}`}>
            <div className="regime-badge-head"><span>当前环境</span><strong>{loading ? "读取中" : regime[0]}</strong></div>
            <div className="regime-position" aria-label={`市场环境位置：${loading ? "读取中" : regime[0]}`}>
              <span className="risk-on" /><span className="neutral" /><span className="risk-off" />
              {!loading && <i style={{ left: `${regimePosition}%` }} />}
            </div>
            <div className="regime-labels"><span>偏积极</span><span>中性</span><span>偏谨慎</span></div>
            <div className={`regime-change ${direction.tone}`}>
              <strong>{direction.tone === "improving" ? "↙" : direction.tone === "weakening" ? "↗" : "→"} {direction.label}</strong>
              <span>{direction.detail}</span>
            </div>
          </div>
        </div>

        <section className="event-calendar">
          <div className="section-heading">
            <div><span className="eyebrow">UPCOMING EVENTS</span><h2>重要事件日历</h2></div>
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
          <div className="section-heading">
            <div><span className="eyebrow">CORE SIGNALS</span><h2>核心市场信号</h2></div>
          </div>
          {loading ? <div className="market-loading">正在读取 Cboe 延迟行情…</div> : (
            <div className="market-signal-grid">
              <article className="market-signal-card">
                <header><span>大盘趋势</span><em className="signal-period">20 / 50 / 200日均线</em></header>
                <strong className={`signal-value ${spyTrend?.tone ?? dailyTone(spy?.changePercent)}`}>{spyTrend?.status ?? dailyStatus(spy?.changePercent)}</strong>
                <div className="market-reading"><b>SPY {formatChange(spy?.changePercent)}</b><span>{spy?.price.toFixed(2) ?? "—"}</span></div>
                <p>{spyTrend ? `${spyTrend.value}；${spyTrend.description}` : "结合标普 500 当日表现观察大盘方向。"}</p>
              </article>
              <article className="market-signal-card">
                <header><span>成长股风险</span><em className="signal-period">今日表现</em></header>
                <strong className={`signal-value ${dailyTone(qqq?.changePercent)}`}>{dailyStatus(qqq?.changePercent)}</strong>
                <div className="market-reading"><b>QQQ {formatChange(qqq?.changePercent)}</b><span>{qqq?.price.toFixed(2) ?? "—"}</span></div>
                <p>{qqqTrend ? `${qqqTrend.status}趋势；高 Beta 标的对其回撤更敏感。` : "QQQ 用于观察科技与高 Beta 标的的短线风险。"}</p>
              </article>
              <article className="market-signal-card">
                <header><span>小盘风险偏好</span><em className="signal-period">今日表现</em></header>
                <strong className={`signal-value ${dailyTone(iwm?.changePercent)}`}>{dailyStatus(iwm?.changePercent)}</strong>
                <div className="market-reading"><b>IWM {formatChange(iwm?.changePercent)}</b><span>{iwm?.price.toFixed(2) ?? "—"}</span></div>
                <p>小盘股通常对流动性和风险偏好更敏感；当前主要指数 {advancing}/{equitySnapshots.length} 上涨。</p>
              </article>
              <article className="market-signal-card vix-signal-card">
                <header><span>市场波动</span><em className={`signal-status ${vixBand?.tone ?? "muted"}`}>{vixBand?.label ?? "未知"}</em></header>
                <div className="vix-reading"><strong>{vix?.price.toFixed(2) ?? "—"}</strong><span>VIX · 未来约30天预期波动</span></div>
                <div className="vix-scale" aria-label="VIX 经验区间">
                  <span className={`cool ${vixBand?.tone === "cool" ? "active" : ""}`}>&lt;15</span>
                  <span className={`good ${vixBand?.tone === "good" ? "active" : ""}`}>15–20</span>
                  <span className={`warn ${vixBand?.tone === "warn" ? "active" : ""}`}>20–30</span>
                  <span className={`danger ${vixBand?.tone === "danger" ? "active" : ""}`}>≥30</span>
                </div>
                <p>{vixBand?.meaning ?? "暂未取得 VIX 数据。"} VIX 不预测涨跌方向。</p>
              </article>
            </div>
          )}
        </section>

        <section className="strategy-summary">
          <div className="section-heading">
            <div><span className="eyebrow">STRATEGY GUIDE</span><h2>SELL PUT 建议</h2></div>
          </div>
          <div className="strategy-content">
            <div className="strategy-copy">
              <h3>{regime[1]}</h3>
              <ul>{data.notes.map((note) => <li key={note}>{note}</li>)}</ul>
            </div>
            <div className="strategy-rules">
              <div><span>目标 Delta</span><strong>{data.regime === "risk-off" ? "0.10–0.15" : data.regime === "risk-on" ? "0.16–0.20" : "0.15–0.18"}</strong></div>
              <div><span>最低缓冲</span><strong>{data.regime === "risk-off" ? "≥ 12%" : "≥ 8%"}</strong></div>
              <div><span>建议期限</span><strong>21–45 DTE</strong></div>
              <div><span>仓位建议</span><strong>{data.regime === "risk-off" ? "常态的 50%" : "现金担保"}</strong></div>
              <div><span>事件风险</span><strong>避免跨财报</strong></div>
            </div>
          </div>
          <p className="market-disclaimer">这是行情环境提示，不代表盈利概率或交易建议。</p>
        </section>

        <div className="market-footer">
          <span>{data.source === "cboe" ? "Cboe 延迟行情" : data.source === "yahoo" ? "Yahoo 延迟行情" : data.source === "cache" ? "缓存行情" : "数据暂不可用"}</span>
          {data.quoteTimestamp && <time>更新于 {new Date(data.quoteTimestamp).toLocaleString("zh-CN")}</time>}
        </div>
      </section>
    </main>
  );
}
