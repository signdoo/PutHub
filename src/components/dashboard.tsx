"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  CartesianGrid,
  Cell,
  LabelList,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from "recharts";
import { AppHeader } from "./app-header";
import { expiryOptions } from "@/lib/fixtures";
import { getEnrichedCandidates } from "@/lib/data";
import type {
  CandidateResponse,
  CandidateQuery,
  EnrichedCandidate,
  ExpirationOption,
  LiquidityLevel,
} from "@/lib/types";

type SortKey = "score" | "annualizedReturn" | "downsideBuffer" | "spotPrice" | "openInterest";
type ExpiryType = "all" | "weekly" | "monthly" | "quarterly";
type ExpirationPreference = { expiration: string; expiryType: ExpiryType };
const EXPIRATION_PREFERENCE_KEY = "puthub-expiration-preference";
const CANDIDATE_REFRESH_INTERVAL_MS = 5 * 60_000;
const expiryTypes: ExpiryType[] = ["all", "weekly", "monthly", "quarterly"];
const pct = (value: number) => `${(value * 100).toFixed(1)}%`;
const money = (value: number) => value.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
const number = (value: number) => value.toLocaleString("en-US");
const rewardRiskRatio = (candidate: EnrichedCandidate) =>
  Math.abs(candidate.delta) > 0 ? candidate.annualizedReturn / Math.abs(candidate.delta) : 0;
const contractName = (candidate: EnrichedCandidate) =>
  `${candidate.symbol} ${candidate.expiration.slice(2).replaceAll("-", "")}P${candidate.strike}`;
const eventShortLabel = (label: string) =>
  label.includes("FOMC") ? "FOMC"
  : label.includes("CPI") ? "CPI"
  : label.includes("PPI") ? "PPI"
  : label.includes("PCE") ? "PCE"
  : label.includes("非农") ? "非农"
  : label.includes("GDP") ? "GDP"
  : label;
const hasCompanyEvent = (candidate: EnrichedCandidate) =>
  candidate.eventRisks.some((event) => event.type === "earnings" || event.type === "dividend");
const candidateColumnWidths = [96, 80, 75, 105, 70, 95, 90, 95, 110, 145, 90, 80, 80, 70, 70, 70, 95, 65];
const labelOffsets = [
  { dx: 0, dy: -12, anchor: "middle" as const },
  { dx: 11, dy: 2, anchor: "start" as const },
  { dx: -11, dy: 2, anchor: "end" as const },
  { dx: 0, dy: 18, anchor: "middle" as const },
  { dx: 11, dy: -11, anchor: "start" as const },
  { dx: -11, dy: -11, anchor: "end" as const },
  { dx: 11, dy: 15, anchor: "start" as const },
  { dx: -11, dy: 15, anchor: "end" as const },
  { dx: 0, dy: -24, anchor: "middle" as const },
  { dx: 0, dy: 30, anchor: "middle" as const },
  { dx: 22, dy: 2, anchor: "start" as const },
  { dx: -22, dy: 2, anchor: "end" as const },
  { dx: 15, dy: -22, anchor: "start" as const },
  { dx: -15, dy: -22, anchor: "end" as const },
  { dx: 18, dy: 27, anchor: "start" as const },
  { dx: -18, dy: 27, anchor: "end" as const },
];

function buildLabelPlacements(candidates: EnrichedCandidate[], xMax: number, yMax: number) {
  const placements = candidates.map(() => labelOffsets[0]);
  const visited = new Set<number>();
  const isNearby = (left: EnrichedCandidate, right: EnrichedCandidate) =>
    Math.abs(left.downsideBuffer - right.downsideBuffer) / xMax < 0.065 &&
    Math.abs(left.annualizedReturn - right.annualizedReturn) / yMax < 0.065;

  candidates.forEach((_, start) => {
    if (visited.has(start)) return;
    const cluster: number[] = [];
    const pending = [start];
    visited.add(start);
    while (pending.length) {
      const current = pending.shift()!;
      cluster.push(current);
      candidates.forEach((candidate, index) => {
        if (!visited.has(index) && isNearby(candidates[current], candidate)) {
          visited.add(index);
          pending.push(index);
        }
      });
    }
    cluster
      .sort((left, right) =>
        candidates[right].annualizedReturn - candidates[left].annualizedReturn ||
        candidates[left].downsideBuffer - candidates[right].downsideBuffer
      )
      .forEach((candidateIndex, placementIndex) => {
        placements[candidateIndex] = labelOffsets[placementIndex % labelOffsets.length];
      });
  });

  return placements;
}

function CandidateLabel({
  x,
  y,
  value,
  index,
  placements,
}: {
  x?: number | string;
  y?: number | string;
  value?: React.ReactNode;
  index?: number;
  placements: ReturnType<typeof buildLabelPlacements>;
}) {
  if (x === undefined || y === undefined || index === undefined || !value) return null;
  const placement = placements[index] ?? labelOffsets[0];
  return (
    <text
      x={Number(x) + placement.dx}
      y={Number(y) + placement.dy}
      textAnchor={placement.anchor}
      fill="var(--chart-label)"
      fontSize={10}
      fontWeight={600}
      style={{ paintOrder: "stroke", stroke: "var(--chart-outline)", strokeWidth: 3, strokeLinejoin: "round", pointerEvents: "none" }}
    >
      {value}
    </text>
  );
}

function readExpirationPreference(): ExpirationPreference | null {
  try {
    const value = JSON.parse(window.localStorage.getItem(EXPIRATION_PREFERENCE_KEY) ?? "null") as Partial<ExpirationPreference> | null;
    return value && typeof value.expiration === "string" && expiryTypes.includes(value.expiryType as ExpiryType)
      ? { expiration: value.expiration, expiryType: value.expiryType as ExpiryType }
      : null;
  } catch {
    return null;
  }
}

function rememberExpiration(expiration: string, expiryType: ExpiryType) {
  try {
    window.localStorage.setItem(EXPIRATION_PREFERENCE_KEY, JSON.stringify({ expiration, expiryType }));
  } catch {
    // Storage may be unavailable in restricted browser modes; URL state still works.
  }
}

export function resolveInitialExpiration(
  all: ExpirationOption[],
  requestedExpiration: string | null,
  requestedType: string | null,
  saved: ExpirationPreference | null,
) {
  const savedIsValid = Boolean(saved && all.some((entry) => entry.date === saved.expiration));
  const expiryType = expiryTypes.includes(requestedType as ExpiryType)
    ? requestedType as ExpiryType
    : savedIsValid ? saved!.expiryType : "all";
  const visible = all.filter((entry) => expiryType === "all" || entry.type === expiryType);
  const expiration = visible.find((entry) => entry.date === requestedExpiration)?.date
    ?? visible.find((entry) => entry.date === saved?.expiration)?.date
    ?? (expiryType === "all" ? visible.find((entry) => entry.type === "monthly")?.date : undefined)
    ?? visible[0]?.date
    ?? all[0]?.date
    ?? "";
  return { expiryType, expiration };
}

function CustomTooltip({ active, payload }: { active?: boolean; payload?: Array<{ payload: EnrichedCandidate }> }) {
  if (!active || !payload?.length) return null;
  const item = payload[0].payload;
  return (
    <div className="chart-tooltip">
      <strong>{contractName(item)}</strong>
      <span>行权价 <b>{item.strike}</b></span>
      <span>Delta <b>{item.delta.toFixed(2)}</b></span>
      <span>Bid <b>{item.bid.toFixed(2)}</b></span>
      <span>年化回报 <b className="positive">{pct(item.annualizedReturn)}</b></span>
      <span>盈亏平衡 <b>{item.breakeven.toFixed(2)}</b></span>
      <span>到期前事件 <b className={item.eventRisks.length ? "warning" : ""}>{item.eventRisks.length ? `${item.eventRisks.length} 项` : "无"}</b></span>
    </div>
  );
}

export function Dashboard() {
  const [query, setQuery] = useState<CandidateQuery>({
    expiration: "",
    targetDelta: 0.16,
    instrumentTypes: ["stock", "etf"],
    liquidityLevel: "medium",
  });
  const [candidates, setCandidates] = useState<EnrichedCandidate[]>([]);
  const [expirations, setExpirations] = useState<ExpirationOption[]>([]);
  const [ready, setReady] = useState(false);
  const [marketMeta, setMarketMeta] = useState<Pick<CandidateResponse, "quoteTimestamp" | "delayedByMinutes" | "source" | "isStale" | "scannedSymbols" | "totalSymbols">>({
    quoteTimestamp: "",
    delayedByMinutes: null,
    source: "fixture",
    isStale: true,
  });
  const [selectedId, setSelectedId] = useState("");
  const [loading, setLoading] = useState(true);
  const [sort, setSort] = useState<{ key: SortKey; direction: "asc" | "desc" }>({ key: "score", direction: "desc" });
  const [expiryType, setExpiryType] = useState<ExpiryType>("all");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const requestedExpiration = params.get("expiration");
    const targetDelta = Number(params.get("delta"));
    const liquidityLevel = params.get("liquidity") as LiquidityLevel | null;
    const assets = params.get("assets");
    const expiryKind = params.get("expiryType") as ExpiryType | null;
    const savedPreference = readExpirationPreference();
    fetch("/api/expirations")
      .then((response) => response.json())
      .then((payload: { expirations?: ExpirationOption[] }) => {
        const all = payload.expirations ?? [];
        const initialSelection = resolveInitialExpiration(all, requestedExpiration, expiryKind, savedPreference);
        setExpiryType(initialSelection.expiryType);
        setExpirations(all);
        setQuery((current) => ({
          ...current,
          expiration: initialSelection.expiration,
          targetDelta: targetDelta > 0 && targetDelta < 1 ? targetDelta : current.targetDelta,
          liquidityLevel: liquidityLevel === "high" || liquidityLevel === "medium" ? liquidityLevel : current.liquidityLevel,
          instrumentTypes: assets === "stock" ? ["stock"] : assets === "etf" ? ["etf"] : ["stock", "etf"],
        }));
        setReady(true);
      })
      .catch(() => {
        const all = [...expiryOptions];
        const initialSelection = resolveInitialExpiration(all, requestedExpiration, expiryKind, savedPreference);
        setExpiryType(initialSelection.expiryType);
        setExpirations(all);
        setQuery((current) => ({ ...current, expiration: initialSelection.expiration }));
        setReady(true);
      });
  }, []);

  useEffect(() => {
    if (!ready || !query.expiration) return;
    let active = true;
    const refresh = (showLoading: boolean) => {
      if (showLoading) setLoading(true);
      void getEnrichedCandidates(query).then((response) => {
        if (!active) return;
        const items = response.candidates;
        setCandidates(items);
        setMarketMeta(response);
        setSelectedId((current) => items.some((item) => item.id === current) ? current : (items.find((item) => item.symbol === "SPY") ?? items[0])?.id ?? "");
        setLoading(false);
      });
    };
    refresh(true);
    const refreshTimer = window.setInterval(() => refresh(false), CANDIDATE_REFRESH_INTERVAL_MS);
    const params = new URLSearchParams({
      expiration: query.expiration,
      delta: query.targetDelta.toString(),
      liquidity: query.liquidityLevel,
      assets: query.instrumentTypes.length === 2 ? "all" : query.instrumentTypes[0],
      expiryType,
    });
    window.history.replaceState(null, "", `?${params}`);
    return () => {
      active = false;
      window.clearInterval(refreshTimer);
    };
  }, [query, expiryType, ready]);

  const sorted = useMemo(() => [...candidates].sort((a, b) => {
    const value = (candidate: EnrichedCandidate) =>
      sort.key === "score" ? candidate.score.total : candidate[sort.key];
    const delta = value(a) - value(b);
    return sort.direction === "desc" ? -delta : delta;
  }), [candidates, sort]);
  const selected = candidates.find((item) => item.id === selectedId) ?? sorted[0];
  const topReturn = [...candidates].sort((a, b) => b.annualizedReturn - a.annualizedReturn)[0];
  const topRewardRisk = [...candidates].sort((a, b) =>
    rewardRiskRatio(b) - rewardRiskRatio(a) ||
    a.relativeSpread - b.relativeSpread ||
    b.openInterest - a.openInterest
  )[0];
  const topScore = [...candidates].sort((a, b) => b.score.total - a.score.total)[0];
  const chartBounds = useMemo(() => {
    const maxBuffer = Math.max(0, ...candidates.map((item) => item.downsideBuffer));
    const maxReturn = Math.max(0, ...candidates.map((item) => item.annualizedReturn));
    return {
      xMax: Math.max(0.24, Math.ceil((maxBuffer * 1.12) / 0.05) * 0.05),
      yMax: Math.max(0.6, Math.ceil((maxReturn * 1.12) / 0.1) * 0.1),
      xSplit: 0.12,
      ySplit: 0.3,
    };
  }, [candidates]);
  const labelPlacements = useMemo(
    () => buildLabelPlacements(candidates, chartBounds.xMax, chartBounds.yMax),
    [candidates, chartBounds],
  );

  const selectCandidate = useCallback((item: EnrichedCandidate) => {
    setSelectedId(item.id);
  }, []);

  const changeSort = (key: SortKey) => {
    setSort((current) => current.key === key
      ? { key, direction: current.direction === "desc" ? "asc" : "desc" }
      : { key, direction: "desc" });
  };

  return (
    <main className="app-shell">
      <AppHeader active="sell-put" />

      <section className="filterbar" aria-label="候选合约筛选">
        <span className="filter-label">到期日</span>
        <div className="expiry-list">
          {expirations.filter((entry) => expiryType === "all" || entry.type === expiryType).map((entry) => (
            <button key={entry.date} className={query.expiration === entry.date ? "selected" : ""} onClick={() => {
              setQuery({ ...query, expiration: entry.date });
              rememberExpiration(entry.date, expiryType);
            }}>
              <b>{entry.date.slice(5).replace("-", "/")}<em className={`expiry-tag ${entry.type}`}>{entry.typeLabel}</em></b><small>{entry.dte}天</small>
            </button>
          ))}
        </div>
        <label className="field expiry-filter">
          <span>到期类型</span>
          <select value={expiryType} onChange={(event) => {
            const nextType = event.target.value as ExpiryType;
            setExpiryType(nextType);
            const available = expirations.filter((entry) => nextType === "all" || entry.type === nextType);
            setQuery((current) => {
              const expiration = available.some((entry) => entry.date === current.expiration)
                ? current.expiration
                : available[0]?.date ?? "";
              rememberExpiration(expiration, nextType);
              return expiration === current.expiration ? current : { ...current, expiration };
            });
          }}>
            <option value="all">全部周期</option>
            <option value="weekly">周期权</option>
            <option value="monthly">月期权</option>
            <option value="quarterly">季期权</option>
          </select>
        </label>
        <label className="field">
          <span>目标 Delta</span>
          <select value={query.targetDelta} onChange={(event) => setQuery({ ...query, targetDelta: Number(event.target.value) })}>
            <option value="0.12">0.12</option><option value="0.16">0.16</option><option value="0.2">0.20</option>
          </select>
        </label>
        <label className="field">
          <span>资产范围</span>
          <select
            value={query.instrumentTypes.length === 2 ? "all" : query.instrumentTypes[0]}
            onChange={(event) => setQuery({
              ...query,
              instrumentTypes: event.target.value === "all" ? ["stock", "etf"] : [event.target.value as "stock" | "etf"],
            })}
          >
            <option value="all">全部</option>
            <option value="stock">个股</option>
            <option value="etf">ETF</option>
          </select>
        </label>
        <label className="field">
          <span>流动性</span>
          <select value={query.liquidityLevel} onChange={(event) => setQuery({ ...query, liquidityLevel: event.target.value as LiquidityLevel })}>
            <option value="medium">中高</option><option value="high">高</option>
          </select>
        </label>
        <div className={`updated ${marketMeta.isStale ? "stale" : ""}`} aria-label="行情状态">
          <span className="market-status-line">
            <i aria-hidden="true" />
            {marketMeta.source === "cboe" ? "Cboe 延迟行情" : marketMeta.source === "yahoo" ? "Yahoo 延迟行情" : marketMeta.source === "cache" ? "本地缓存行情" : loading ? "正在获取行情" : "行情暂不可用"}
          </span>
          <small>
            {loading
              ? marketMeta.totalSymbols
                ? `正在扫描 ${marketMeta.scannedSymbols ?? 0}/${marketMeta.totalSymbols}`
                : "正在扫描候选合约"
              : marketMeta.quoteTimestamp
                ? <>截至 {new Date(marketMeta.quoteTimestamp).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}{marketMeta.delayedByMinutes !== null && <em>· 约延迟 {marketMeta.delayedByMinutes} 分钟</em>}</>
                : "等待更新"}
          </small>
        </div>
      </section>

      <section className="summary-strip" aria-label="机会摘要">
        <Summary label="年化回报最高" candidate={topReturn} value={topReturn ? pct(topReturn.annualizedReturn) : "—"} />
        <Summary
          label="收益风险比最佳"
          candidate={topRewardRisk}
          value={topRewardRisk ? `${rewardRiskRatio(topRewardRisk).toFixed(2)}×` : "—"}
          detail={topRewardRisk ? `年化 ${pct(topRewardRisk.annualizedReturn)} ÷ |Delta| ${Math.abs(topRewardRisk.delta).toFixed(2)}` : undefined}
        />
        <Summary label="综合优选" candidate={topScore} value={topScore ? `${topScore.score.total}分` : "—"} />
      </section>

      <section className="workspace">
        <div className="chart-panel">
          <div className="section-heading">
            <div><h1>机会分布</h1><p>点击气泡或股票代码选择标的；越靠右上代表回报与缓冲同时更高</p></div>
            <div className="legend" aria-label="图表图例">
              <strong>流动性评分（候选池相对排名）</strong>
              <span><i className="dot best" />高 70+</span>
              <span><i className="dot high" />中高 40–69</span>
              <span><i className="dot medium" />合格 &lt;40</span>
              <span><i className="risk-ring" />财报 / 除息</span>
            </div>
          </div>
          <div
            className="chart-wrap"
            aria-label="现金担保年化回报与下行缓冲散点图"
            onMouseDown={(event) => event.preventDefault()}
          >
            {loading ? <div className="loading">正在扫描候选合约…</div> : candidates.length === 0 ? <EmptyState /> : (
              <ResponsiveContainer width="100%" height="100%">
                <ScatterChart accessibilityLayer={false} margin={{ top: 14, right: 30, bottom: 10, left: 0 }}>
                  <ReferenceArea x1={0} x2={chartBounds.xSplit} y1={0} y2={chartBounds.ySplit} fill="var(--blue)" fillOpacity={0.08} />
                  <ReferenceArea x1={chartBounds.xSplit} x2={chartBounds.xMax} y1={0} y2={chartBounds.ySplit} fill="var(--green)" fillOpacity={0.08} />
                  <ReferenceArea x1={0} x2={chartBounds.xSplit} y1={chartBounds.ySplit} y2={chartBounds.yMax} fill="var(--orange)" fillOpacity={0.08} />
                  <ReferenceArea x1={chartBounds.xSplit} x2={chartBounds.xMax} y1={chartBounds.ySplit} y2={chartBounds.yMax} fill="var(--green)" fillOpacity={0.12} />
                  <CartesianGrid stroke="var(--chart-grid)" strokeOpacity={0.72} vertical={false} />
                  <XAxis type="number" dataKey="downsideBuffer" domain={[0, chartBounds.xMax]} tickFormatter={(value) => `${Math.round(value * 100)}%`} tick={{ fill: "var(--chart-label)", fontSize: 11 }} axisLine={false} tickLine={false} label={{ value: "下行缓冲 (%)", fill: "var(--chart-label)", position: "insideBottom", offset: -5 }} />
                  <YAxis type="number" dataKey="annualizedReturn" domain={[0, chartBounds.yMax]} tickFormatter={(value) => `${Math.round(value * 100)}%`} tick={{ fill: "var(--chart-label)", fontSize: 11 }} axisLine={false} tickLine={false} width={48} label={{ value: "现金担保年化回报", fill: "var(--chart-label)", angle: -90, position: "insideLeft" }} />
                  <ZAxis type="number" range={[150, 150]} />
                  <ReferenceLine x={chartBounds.xSplit} stroke="var(--chart-label)" strokeWidth={1.5} strokeDasharray="5 4" />
                  <ReferenceLine y={chartBounds.ySplit} stroke="var(--chart-label)" strokeWidth={1.5} strokeDasharray="5 4" />
                  <Tooltip content={<CustomTooltip />} cursor={{ stroke: "var(--chart-label)", strokeDasharray: "3 3" }} />
                  <Scatter data={candidates} isAnimationActive={false} onClick={(point) => {
                    const datum = (point as unknown as { payload?: EnrichedCandidate }).payload;
                    if (datum) selectCandidate(datum);
                  }} shape="circle">
                    {candidates.map((item) => (
                      <Cell key={item.id} fill={item.score.liquidity > 70 ? "var(--green)" : item.score.liquidity > 40 ? "var(--blue)" : "var(--yellow)"} stroke={item.id === selectedId ? "var(--blue)" : hasCompanyEvent(item) ? "var(--orange)" : "var(--chart-outline)"} strokeWidth={item.id === selectedId ? 4 : hasCompanyEvent(item) ? 3 : 1.5} cursor="pointer" />
                    ))}
                    <LabelList
                      dataKey="symbol"
                      content={(props) => <CandidateLabel {...props} placements={labelPlacements} />}
                    />
                  </Scatter>
                </ScatterChart>
              </ResponsiveContainer>
            )}
            {!loading && candidates.length > 0 && <>
              <span className="quadrant-label top-left">高回报 · 低缓冲</span>
              <span className="quadrant-label top-right">高回报 · 高缓冲</span>
              <span className="quadrant-label bottom-left">低回报 · 低缓冲</span>
              <span className="quadrant-label bottom-right">低回报 · 高缓冲</span>
            </>}
          </div>
        </div>

        <ScorePanel candidate={selected} />
      </section>

      <section className="table-section">
        <div className="table-heading"><h2>候选合约</h2><span>共 {candidates.length} 个标的 · 基于 Bid 的静态估算</span></div>
        <div className="table-sticky-header">
          <table aria-hidden="true">
            <CandidateColGroup />
            <thead><CandidateHeaderRow sort={sort} onSort={changeSort} /></thead>
          </table>
        </div>
        <div
          className="table-scroll"
          onScroll={(event) => event.currentTarget.closest<HTMLElement>(".table-section")?.style.setProperty("--table-scroll-x", `${event.currentTarget.scrollLeft}`)}
        >
          <table>
            <CandidateColGroup />
            <thead><CandidateHeaderRow sort={sort} onSort={changeSort} /></thead>
            <tbody>
              {loading ? <tr><td colSpan={18} className="table-empty">加载中…</td></tr> : sorted.map((item) => (
                <tr key={item.id} className={item.id === selectedId ? "selected-row" : ""} onClick={() => selectCandidate(item)} tabIndex={0} onKeyDown={(event) => { if (event.key === "Enter") selectCandidate(item); }}>
                  <td><div className="symbol-cell"><b>{item.symbol}</b>{item.instrumentType === "etf" && <em>ETF</em>}</div></td>
                  <td>{item.spotPrice.toFixed(2)}</td><td>{item.strike}</td><td>{item.bid.toFixed(2)} / {item.ask.toFixed(2)}</td><td>{item.delta.toFixed(2)}</td>
                  <td className="positive">{pct(item.annualizedReturn)}</td><td>{item.breakeven.toFixed(2)}</td><td>{pct(item.downsideBuffer)}</td><td>{money(item.collateral)}</td>
                  <td>{number(item.volume)} / {number(item.openInterest)}</td><td>{pct(item.relativeSpread)}</td>
                  <td>{item.impliedVolatility ? `${(item.impliedVolatility * 100).toFixed(1)}%` : "—"}</td>
                  <td>{item.gamma?.toFixed(4) ?? "—"}</td><td>{item.vega?.toFixed(3) ?? "—"}</td><td>{item.theta?.toFixed(3) ?? "—"}</td><td>{item.rho?.toFixed(3) ?? "—"}</td>
                  <td><EventRiskCell candidate={item} /></td><td className="positive">{item.score.total}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}

function CandidateColGroup() {
  return <colgroup>{candidateColumnWidths.map((width, index) => <col key={index} style={{ width }} />)}</colgroup>;
}

function CandidateHeaderRow({ sort, onSort }: { sort: { key: SortKey; direction: "asc" | "desc" }; onSort: (key: SortKey) => void }) {
  return <tr>
    <th>标的</th>
    <Sortable label="正股价" column="spotPrice" sort={sort} onSort={onSort} />
    <th>行权价</th><th>买盘 / 卖盘</th><th>Delta</th>
    <Sortable label="年化回报" column="annualizedReturn" sort={sort} onSort={onSort} />
    <th>盈亏平衡</th>
    <Sortable label="下行缓冲" column="downsideBuffer" sort={sort} onSort={onSort} />
    <th>接货资金</th><th>成交量 / 未平仓量</th><th>相对价差</th><th>IV</th><th>Gamma</th><th>Vega</th><th>Theta</th><th>Rho</th><th>事件</th>
    <Sortable label="评分" column="score" sort={sort} onSort={onSort} />
  </tr>;
}

function Summary({ label, candidate, value, detail }: { label: string; candidate?: EnrichedCandidate; value: string; detail?: string }) {
  return <div className="summary-item"><span>{label}</span><strong>{candidate?.symbol ?? "—"} <b>{value}</b></strong><small>{candidate ? detail ?? `行权价 ${candidate.strike} · Bid ${candidate.bid.toFixed(2)}` : "当前条件无候选"}</small></div>;
}

function ScorePanel({ candidate }: { candidate?: EnrichedCandidate }) {
  if (!candidate) return <aside className="score-panel"><EmptyState /></aside>;
  const bars = [
    ["收益效率", candidate.score.yieldEfficiency],
    ["下行缓冲", candidate.score.downsideBuffer],
    ["流动性", candidate.score.liquidity],
    ["标的质量", candidate.score.instrumentQuality],
    ["事件安全", candidate.score.eventSafety],
  ] as const;
  return <aside className="score-panel">
    <div className="selected-header">
      <span className="eyebrow">选中标的</span>
      <div className="selected-symbol"><h2>{candidate.symbol}</h2>{candidate.instrumentType === "etf" && <em>ETF</em>}</div>
      <p className="company-name">{candidate.companyName}</p>
      <p className="contract-meta">{contractName(candidate)}<span>Delta {candidate.delta.toFixed(2)}</span><span>Bid {candidate.bid.toFixed(2)}</span></p>
    </div>
    <div className="score-value"><span>综合评分<small>当前候选池排名</small></span><strong>{candidate.score.total}<small>/100</small></strong></div>
    <section className="score-breakdown" aria-label="分项评分">
      <div className="score-breakdown-title"><span>分项评分</span><small>候选池百分位</small></div>
      <div className="score-bars">{bars.map(([label, score]) => (
        <div className="score-bar-row" key={label}>
          <span>{label}</span>
          <i><em style={{ width: `${score}%` }} /></i>
          <b>{score}</b>
        </div>
      ))}</div>
    </section>
    <div className="score-formula">
      <span>评分公式</span>
      <code>收益×30% + 缓冲×25% + 流动性×25% + 标的×10% + 事件×10%</code>
    </div>
    <p className="score-note">各项按当前候选池转换为百分位分数；总分仅用于相对排序，不代表盈利概率。</p>
  </aside>;
}

function EventRiskCell({ candidate }: { candidate: EnrichedCandidate }) {
  if (!candidate.eventRisks.length) return <span className="safe">无</span>;
  const companyEvent = candidate.eventRisks.find((event) => event.type !== "macro");
  const first = companyEvent ?? candidate.eventRisks[0];
  const remaining = candidate.eventRisks.length - 1;
  const details = candidate.eventRisks.map((event) => `${event.date.slice(5)} ${event.label}`).join("；");
  return (
    <span className={`event-badge ${first.type === "macro" ? "macro" : ""}`} title={details}>
      {eventShortLabel(first.label)} {first.date.slice(5)}{remaining > 0 ? ` +${remaining}` : ""}
    </span>
  );
}

function Sortable({ label, column, sort, onSort }: { label: string; column: SortKey; sort: { key: SortKey; direction: string }; onSort: (key: SortKey) => void }) {
  return <th><button className="sort-button" onClick={() => onSort(column)}>{label}<span>{sort.key === column ? sort.direction === "desc" ? "↓" : "↑" : "↕"}</span></button></th>;
}

function EmptyState() {
  return <div className="empty-state"><strong>当前条件没有合格候选</strong><span>尝试降低流动性要求或切换到全市场。</span></div>;
}
