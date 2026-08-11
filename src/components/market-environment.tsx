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
const localDateKey = (value = new Date()) =>
  `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;

export function MarketEnvironment() {
  const [data, setData] = useState(initial);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const refresh = (showLoading: boolean) => {
      if (showLoading) setLoading(true);
      void fetch("/api/market-environment")
        .then((response) => response.json())
        .then((value: MarketEnvironmentResponse) => {
          if (active) setData(value);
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

  const vix = data.snapshots.find((item) => item.symbol === "VIX");
  const spy = data.snapshots.find((item) => item.symbol === "SPY");
  const qqq = data.snapshots.find((item) => item.symbol === "QQQ");
  const iwm = data.snapshots.find((item) => item.symbol === "IWM");
  const spyTrend = data.indicators.find((item) => item.id === "sp500-trend");
  const events = data.events ?? [];
  const delayedByMinutes = data.quoteTimestamp
    ? Math.max(0, Math.floor((Date.now() - new Date(data.quoteTimestamp).getTime()) / 60_000))
    : null;
  const formatChange = (change: number | undefined) =>
    change === undefined ? "—" : `${change >= 0 ? "+" : ""}${change.toFixed(2)}%`;
  const formatVixChange = (value: number | null | undefined) => value === null || value === undefined
    ? "—"
    : `${value > 0 ? "↑" : value < 0 ? "↓" : "→"} ${Math.abs(value).toFixed(1)}%`;
  const changeTone = (value: number | null | undefined) => value === null || value === undefined
    ? "muted"
    : value > 0 ? "danger" : value < 0 ? "good" : "muted";
  const vixLevel = !vix ? { label: "读取中", tone: "muted", index: -1 }
    : vix.price < 15 ? { label: "低波动", tone: "cool", index: 0 }
    : vix.price < 20 ? { label: "常态", tone: "good", index: 1 }
    : vix.price < 30 ? { label: "波动升高", tone: "warn", index: 2 }
    : vix.price < 40 ? { label: "高风险", tone: "danger", index: 3 }
    : { label: "极端风险", tone: "danger", index: 4 };
  const trendAbove = Number(spyTrend?.value.match(/高于 (\d)\/3/)?.[1] ?? 0);
  const trendStatus = spyTrend?.status ?? "读取中";
  const trendTone = spyTrend?.tone ?? "muted";
  const breadthSnapshots = [spy, qqq, iwm].filter((item): item is NonNullable<typeof item> => Boolean(item));
  const breadthPositive = breadthSnapshots.filter((item) => item.changePercent > 0).length;
  const breadthRatio = breadthSnapshots.length ? breadthPositive / breadthSnapshots.length : 0;
  const breadthLevel = !breadthSnapshots.length ? { label: "读取中", tone: "muted", index: -1 }
    : breadthRatio === 0 ? { label: "收缩", tone: "danger", index: 0 }
    : breadthRatio < 2 / 3 ? { label: "偏弱", tone: "warn", index: 1 }
    : breadthRatio < 1 ? { label: "健康", tone: "good", index: 2 }
    : { label: "偏热", tone: "cool", index: 3 };
  const vixTerm = data.indicators.find((item) => item.id === "vix-term");
  const premiumLevel = !vix || !vixTerm ? { label: "读取中", tone: "muted", index: -1 }
    : vixTerm.status === "短端压力" ? { label: "高风险", tone: "danger", index: 3 }
    : vix.price < 15 ? { label: "偏薄", tone: "cool", index: 0 }
    : vix.price < 20 ? { label: "合理", tone: "good", index: 1 }
    : { label: "丰厚", tone: "warn", index: 2 };
  const credit = data.indicators.find((item) => item.id === "hy-spread");
  const creditLevel = !credit ? { label: "读取中", tone: "muted", index: -1 }
    : credit.status === "宽松" ? { label: "宽松", tone: "good", index: 0 }
    : credit.status === "观察" ? { label: "正常", tone: "warn", index: 1 }
    : { label: "压力", tone: "danger", index: 3 };
  const today = new Date(`${localDateKey()}T00:00:00Z`).getTime();
  const nearEvents = events.filter((event) => {
    const days = Math.round((new Date(`${event.date}T00:00:00Z`).getTime() - today) / 86_400_000);
    return days >= 0 && days <= 7;
  });
  const nextEvent = events[0];
  const nextEventDays = nextEvent ? Math.max(0, Math.round((new Date(`${nextEvent.date}T00:00:00Z`).getTime() - today) / 86_400_000)) : null;
  const eventLevel = !events.length ? { label: loading ? "读取中" : "低", tone: loading ? "muted" : "good", index: loading ? -1 : 0 }
    : nearEvents.length === 0 ? { label: "低", tone: "good", index: 0 }
    : nearEvents.length === 1 ? { label: "一般", tone: "warn", index: 1 }
    : nextEventDays !== null && nextEventDays <= 2 ? { label: "临近", tone: "danger", index: 3 }
    : { label: "集中", tone: "warn", index: 2 };

  return (
    <main className="app-shell">
      <AppHeader active="market" />
      <section className="market-page">
        <section className="environment-card-grid" aria-label="当前市场环境">
          <article className={`environment-card tone-${vixLevel.tone}`}>
            <header className="environment-card-header"><div className="environment-card-title"><h2>市场波动</h2></div><small>30 天预期波动</small></header>
            <div className="environment-card-reading"><strong className={vixLevel.tone}>{vixLevel.label}</strong><span>VIX {vix ? vix.price.toFixed(1) : "—"}</span></div>
            <div className="environment-stage-scale five" aria-label={`VIX 当前区间：${vixLevel.label}`}>
              {[["低波动", "<15", "cool"], ["常态", "15–20", "good"], ["波动升高", "20–30", "warn"], ["高风险", "30–40", "danger"], ["极端风险", "≥40", "extreme"]].map(([label, range, tone], index) => <span className={`${tone} ${vixLevel.index === index ? "active" : ""}`} key={label}><b>{label}</b><small>{range}</small></span>)}
            </div>
            <div className="environment-change-grid three">
              {[["当日", data.vixChanges?.daily ?? vix?.changePercent], ["近一周", data.vixChanges?.weekly], ["近一月", data.vixChanges?.monthly]].map(([period, value]) => <div key={period as string}><span>{period as string}</span><b className={changeTone(value as number | null | undefined)}>{formatVixChange(value as number | null | undefined)}</b></div>)}
            </div>
            <p>波动处于{vixLevel.label}区间；数值上升时应同步提高缓冲并控制仓位。</p>
          </article>

          <article className={`environment-card tone-${trendTone}`}>
            <header className="environment-card-header"><div className="environment-card-title"><h2>市场趋势</h2></div><small>20 / 50 / 200 日均线</small></header>
            <div className="environment-card-reading"><strong className={trendTone}>{trendStatus}</strong><span>{spyTrend ? `SPY 高于 ${trendAbove}/3 条均线` : "正在读取趋势…"}</span></div>
            <div className="environment-stage-scale three" aria-label="市场趋势阶段">
              <span className={`danger ${trendStatus === "空头" ? "active" : ""}`}><b>空头</b><small>高于 0/3</small></span><span className={`warn ${trendStatus === "震荡" ? "active" : ""}`}><b>震荡</b><small>高于 1–2/3</small></span><span className={`good ${trendStatus === "多头" ? "active" : ""}`}><b>多头</b><small>高于 3/3</small></span>
            </div>
            <div className="environment-change-grid"><div><span>当日</span><b className={(spy?.changePercent ?? 0) >= 0 ? "good" : "danger"}>{formatChange(spy?.changePercent)}</b></div><div><span>SPY</span><b>{spy?.price.toFixed(2) ?? "—"}</b></div></div>
            <p>{trendStatus === "多头" ? "价格位于主要均线上方，方向性背景对 Sell Put 较友好。" : trendStatus === "空头" ? "主要趋势承压，Sell Put 应增加缓冲并降低仓位。" : "趋势尚未形成一致方向，优先选择质量与流动性更高的标的。"}</p>
          </article>

          <article className={`environment-card tone-${breadthLevel.tone}`}>
            <header className="environment-card-header"><div className="environment-card-title"><h2>市场宽度</h2></div><small>主要指数参与度</small></header>
            <div className="environment-card-reading"><strong className={breadthLevel.tone}>{breadthLevel.label}</strong><span>{breadthSnapshots.length ? `${breadthPositive}/${breadthSnapshots.length} 个指数上涨` : "正在读取市场宽度…"}</span></div>
            <div className="environment-stage-scale four" aria-label="市场宽度阶段">{["收缩", "偏弱", "健康", "偏热"].map((label, index) => <span className={`${["danger", "warn", "good", "cool"][index]} ${breadthLevel.index === index ? "active" : ""}`} key={label}><b>{label}</b><small>{["0%", "1/3", "2/3", "3/3"][index]}</small></span>)}</div>
            <div className="environment-change-grid three">{[spy, qqq, iwm].map((item, index) => <div key={item?.symbol ?? index}><span>{item?.symbol ?? ["SPY", "QQQ", "IWM"][index]}</span><b className={(item?.changePercent ?? 0) >= 0 ? "good" : "danger"}>{formatChange(item?.changePercent)}</b></div>)}</div>
            <p>主要指数参与度越高，整体行情越健康；宽度收缩时应警惕个股风险扩散。</p>
          </article>

          <article className={`environment-card tone-${premiumLevel.tone}`}>
            <header className="environment-card-header"><div className="environment-card-title"><h2>风险溢价</h2></div><small>VIX 期限结构</small></header>
            <div className="environment-card-reading"><strong className={premiumLevel.tone}>{premiumLevel.label}</strong><span>{vixTerm?.value ?? "正在读取期限结构…"}</span></div>
            <div className="environment-stage-scale four" aria-label="风险溢价阶段">{["偏薄", "合理", "丰厚", "高风险"].map((label, index) => <span className={`${["cool", "good", "warn", "danger"][index]} ${premiumLevel.index === index ? "active" : ""}`} key={label}><b>{label}</b><small>{["低 VIX", "正常升水", "波动抬升", "短端倒挂"][index]}</small></span>)}</div>
            <div className="environment-change-grid"><div><span>当前结构</span><b className={vixTerm?.tone ?? "muted"}>{vixTerm?.status ?? "—"}</b></div><div><span>截至</span><b>{vixTerm?.asOf ?? "—"}</b></div></div>
            <p>{vixTerm?.status === "短端压力" ? "短端波动高于长端，近期事件风险集中，不宜只追求更高权利金。" : "期限结构保持正常，权利金对近期风险的补偿相对有序。"}</p>
          </article>

          <article className={`environment-card tone-${creditLevel.tone}`}>
            <header className="environment-card-header"><div className="environment-card-title"><h2>信用环境</h2></div><small>高收益债利差</small></header>
            <div className="environment-card-reading"><strong className={creditLevel.tone}>{creditLevel.label}</strong><span>{credit ? `利差 ${credit.value}` : "正在读取信用数据…"}</span></div>
            <div className="environment-stage-scale four" aria-label="信用环境阶段">{["宽松", "正常", "收紧", "压力"].map((label, index) => <span className={`${["good", "cool", "warn", "danger"][index]} ${creditLevel.index === index ? "active" : ""}`} key={label}><b>{label}</b><small>{["<3%", "3–5%", "快速扩大", "≥5%"][index]}</small></span>)}</div>
            <div className="environment-change-grid"><div><span>当前判断</span><b className={credit?.tone ?? "muted"}>{credit?.status ?? "—"}</b></div><div><span>截至</span><b>{credit?.asOf ?? "—"}</b></div></div>
            <p>信用利差扩大通常早于系统性压力显现，是判断 Sell Put 尾部风险的重要补充。</p>
          </article>

          <article className={`environment-card tone-${eventLevel.tone}`}>
            <header className="environment-card-header"><div className="environment-card-title"><h2>事件风险</h2></div><small>未来 7 天</small></header>
            <div className="environment-card-reading"><strong className={eventLevel.tone}>{eventLevel.label}</strong><span>{loading ? "正在读取事件…" : `${nearEvents.length} 项重要事件`}</span></div>
            <div className="environment-stage-scale four" aria-label="事件风险阶段">{["低", "一般", "集中", "临近"].map((label, index) => <span className={`${["good", "cool", "warn", "danger"][index]} ${eventLevel.index === index ? "active" : ""}`} key={label}><b>{label}</b><small>{["7天无事件", "1项", "多项", "≤2天"][index]}</small></span>)}</div>
            <div className="environment-change-grid"><div><span>最近事件</span><b>{nextEvent?.name ?? "暂无"}</b></div><div><span>时间</span><b>{nextEventDays === null ? "—" : nextEventDays === 0 ? "今天" : `${nextEventDays} 天后`}</b></div></div>
            <p>重大事件临近时，跳空风险可能使 Delta 与常态波动假设短暂失效。</p>
          </article>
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

        <footer className="market-update-footer" aria-label="行情状态">
          <span>{loading ? "正在获取行情数据…" : data.source === "cboe" ? "Cboe 延迟行情" : data.source === "yahoo" ? "Yahoo 延迟行情" : data.source === "cache" ? "本地缓存行情" : "数据暂不可用"}</span>
          <small>
            {loading
              ? "正在获取市场环境"
              : data.quoteTimestamp
                ? <>截至 {new Date(data.quoteTimestamp).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}{delayedByMinutes !== null && <em>· 约延迟 {delayedByMinutes} 分钟</em>}</>
                : "等待更新"}
          </small>
        </footer>
      </section>
    </main>
  );
}
