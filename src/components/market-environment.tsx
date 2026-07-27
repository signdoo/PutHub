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
};

export function MarketEnvironment() {
  const [data, setData] = useState(initial);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/market-environment")
      .then((response) => response.json())
      .then((value: MarketEnvironmentResponse) => setData(value))
      .finally(() => setLoading(false));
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
          </div>
        </div>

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
          <div className="strategy-copy">
            <span className="eyebrow">SELL PUT 建议</span>
            <h2>{regime[0]}环境：{regime[1]}</h2>
            <ul>{data.notes.map((note) => <li key={note}>{note}</li>)}</ul>
          </div>
          <div className="strategy-rules">
            <div><span>目标 Delta</span><strong>{data.regime === "risk-off" ? "0.10–0.15" : data.regime === "risk-on" ? "0.16–0.20" : "0.15–0.18"}</strong></div>
            <div><span>最低缓冲</span><strong>{data.regime === "risk-off" ? "≥ 12%" : "≥ 8%"}</strong></div>
            <div><span>建议期限</span><strong>21–45 DTE</strong></div>
            <div><span>仓位建议</span><strong>{data.regime === "risk-off" ? "常态的 50%" : "现金担保"}</strong></div>
            <div><span>事件风险</span><strong>避免跨财报</strong></div>
          </div>
          <p className="market-disclaimer">这是行情环境提示，不代表盈利概率或交易建议。</p>
        </section>

        <section className="indicator-groups">
          <div className="indicator-column">
            <IndicatorGroup
              title="今日风险"
              subtitle="波动率结构是否正在预警短期压力"
              indicators={data.indicators.filter((item) => item.category === "risk")}
            />
            <IndicatorGroup
              title="信用与流动性"
              subtitle="信用市场、利率曲线和整体金融条件"
              indicators={data.indicators.filter((item) => item.category === "liquidity")}
            />
          </div>
          <div className="indicator-column">
            <IndicatorGroup
              title="趋势状态"
              subtitle="主要指数相对20、50和200日均线的位置"
              indicators={data.indicators.filter((item) => item.category === "trend")}
            />
            <IndicatorGroup
              title="长期估值"
              subtitle="慢变化指标，只作为仓位和长期背景参考"
              indicators={data.indicators.filter((item) => item.category === "valuation")}
            />
          </div>
        </section>

        <div className="market-footer">
          <span>{data.source === "cboe" ? "Cboe 延迟行情" : data.source === "yahoo" ? "Yahoo 延迟行情" : data.source === "cache" ? "缓存行情" : "数据暂不可用"}</span>
          {data.quoteTimestamp && <time>更新于 {new Date(data.quoteTimestamp).toLocaleString("zh-CN")}</time>}
        </div>
      </section>
    </main>
  );
}

function IndicatorGroup({ title, subtitle, indicators }: { title: string; subtitle: string; indicators: MarketEnvironmentResponse["indicators"] }) {
  return (
    <article className="indicator-group">
      <header><div><h2>{title}</h2><p>{subtitle}</p></div><span>{indicators.length} 项</span></header>
      <div className="indicator-list">
        {indicators.length === 0 ? <div className="indicator-empty">数据暂不可用</div> : indicators.map((item) => (
          <div className="indicator-item" key={item.id}>
            <div className="indicator-name"><strong>{item.name}</strong><time>{item.asOf}</time></div>
            <b>{item.value}</b>
            <em className={`signal-status ${item.tone}`}>{item.status}</em>
            <p>{item.description}</p>
          </div>
        ))}
      </div>
    </article>
  );
}
