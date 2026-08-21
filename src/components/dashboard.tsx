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
import { meetsLiquidityRequirement, targetDeltaRange } from "@/lib/calculations";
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
const number = (value: number) => value.toLocaleString("en-US");
const contractName = (candidate: EnrichedCandidate) =>
  `${candidate.symbol} ${candidate.expiration.slice(2).replaceAll("-", "")}P${candidate.strike}`;
const hasCompanyEvent = (candidate: EnrichedCandidate) =>
  candidate.eventRisks.some((event) => event.type === "earnings" || event.type === "dividend");
const candidateColumnWidths = [96, 80, 75, 105, 95, 90, 95, 145, 90, 80, 80, 70, 80, 70, 70, 70, 65];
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
        const items: EnrichedCandidate[] = response.candidates;
        setCandidates(items);
        setMarketMeta(response);
        setSelectedId((current) => items.some((item) => item.id === current)
          ? current
          : items.reduce<EnrichedCandidate | undefined>((best, item) =>
              !best || item.score.total > best.score.total ? item : best, undefined)?.id ?? "");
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

  const changeExpiryType = (nextType: ExpiryType) => {
    setExpiryType(nextType);
    const available = expirations.filter((entry) => nextType === "all" || entry.type === nextType);
    setQuery((current) => {
      const expiration = available.some((entry) => entry.date === current.expiration)
        ? current.expiration
        : available[0]?.date ?? "";
      rememberExpiration(expiration, nextType);
      return expiration === current.expiration ? current : { ...current, expiration };
    });
  };

  return (
    <main className="app-shell">
      <AppHeader active="sell-put" />

      <section className="filterbar" aria-label="候选合约筛选">
        <div className="expiry-row">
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
        </div>
        <div className="filter-controls">
          <div className="segmented-filter">
            <span className="segmented-label">到期类型</span>
            <div className="segmented-control" role="group" aria-label="到期类型">
              {([
                ["all", "全部"],
                ["weekly", "W"],
                ["monthly", "M"],
                ["quarterly", "Q"],
              ] as const).map(([value, label]) => (
                <button type="button" key={value} className={expiryType === value ? "is-active" : ""} aria-pressed={expiryType === value} onClick={() => changeExpiryType(value)}>{label}</button>
              ))}
            </div>
          </div>
          <div className="segmented-filter">
            <span className="segmented-label">目标 Delta</span>
            <div className="segmented-control" role="group" aria-label="目标 Delta">
              {([0.12, 0.16, 0.2] as const).map((value) => (
                <button
                  type="button"
                  key={value}
                  className={query.targetDelta === value ? "is-active" : ""}
                  aria-pressed={query.targetDelta === value}
                  title={`接受 |Delta| ${targetDeltaRange(value).min.toFixed(2)}–${targetDeltaRange(value).max.toFixed(2)}`}
                  onClick={() => setQuery((current) => ({ ...current, targetDelta: value }))}
                >{value.toFixed(2)}</button>
              ))}
            </div>
          </div>
          <div className="segmented-filter">
            <span className="segmented-label">资产范围</span>
            <div className="segmented-control" role="group" aria-label="资产范围">
              {([
                ["all", "全部"],
                ["stock", "个股"],
                ["etf", "ETF"],
              ] as const).map(([value, label]) => {
                const active = value === "all" ? query.instrumentTypes.length === 2 : query.instrumentTypes.length === 1 && query.instrumentTypes[0] === value;
                return <button type="button" key={value} className={active ? "is-active" : ""} aria-pressed={active} onClick={() => setQuery((current) => ({ ...current, instrumentTypes: value === "all" ? ["stock", "etf"] : [value] }))}>{label}</button>;
              })}
            </div>
          </div>
          <div className="segmented-filter">
            <span className="segmented-label">流动性要求</span>
            <div className="segmented-control" role="group" aria-label="流动性要求">
              {([
                ["medium", "标准", "相对价差不超过 20%，且成交量不少于 80 或未平仓量不少于 500"],
                ["high", "严格", "相对价差不超过 12%，且成交量不少于 500 或未平仓量不少于 2,000"],
              ] as const).map(([value, label, description]) => (
                <button type="button" key={value} title={description} aria-label={`${label}：${description}`} className={query.liquidityLevel === value ? "is-active" : ""} aria-pressed={query.liquidityLevel === value} onClick={() => setQuery((current) => ({ ...current, liquidityLevel: value as LiquidityLevel }))}>{label}</button>
              ))}
            </div>
          </div>
          <div className="filter-result-count" aria-live="polite">{loading ? "正在筛选…" : `${candidates.length} 个候选`}</div>
        </div>
      </section>

      <section className="workspace">
        <div className="chart-panel">
          <div className="section-heading dashboard-section-heading">
            <div><h1>机会分布</h1></div>
            <div className="legend" aria-label="图表图例">
              <strong>流动性要求</strong>
              <span><i className="dot best" />严格</span>
              <span><i className="dot high" />标准</span>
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
                  <YAxis type="number" dataKey="annualizedReturn" domain={[0, chartBounds.yMax]} tickFormatter={(value) => `${Math.round(value * 100)}%`} tick={{ fill: "var(--chart-label)", fontSize: 11 }} axisLine={false} tickLine={false} width={64} label={{ value: "现金担保年化回报", fill: "var(--chart-label)", angle: -90, position: "insideLeft" }} />
                  <ZAxis type="number" range={[150, 150]} />
                  <ReferenceLine x={chartBounds.xSplit} stroke="var(--chart-label)" strokeWidth={1.5} strokeDasharray="5 4" />
                  <ReferenceLine y={chartBounds.ySplit} stroke="var(--chart-label)" strokeWidth={1.5} strokeDasharray="5 4" />
                  {selected && <>
                    <ReferenceLine x={selected.downsideBuffer} stroke="var(--blue)" strokeOpacity={0.55} strokeWidth={1} strokeDasharray="2 4" />
                    <ReferenceLine y={selected.annualizedReturn} stroke="var(--blue)" strokeOpacity={0.55} strokeWidth={1} strokeDasharray="2 4" />
                  </>}
                  <Tooltip content={<CustomTooltip />} cursor={{ stroke: "var(--chart-label)", strokeDasharray: "3 3" }} isAnimationActive={false} />
                  <Scatter data={candidates} isAnimationActive={false} onClick={(point) => {
                    const datum = (point as unknown as { payload?: EnrichedCandidate }).payload;
                    if (datum) selectCandidate(datum);
                  }} shape="circle">
                    {candidates.map((item) => (
                      <Cell key={item.id} fill={meetsLiquidityRequirement(item, "high") ? "var(--green)" : "var(--blue)"} stroke={item.id === selectedId ? "var(--blue)" : hasCompanyEvent(item) ? "var(--orange)" : "var(--chart-outline)"} strokeWidth={item.id === selectedId ? 3 : hasCompanyEvent(item) ? 3 : 1.5} cursor="pointer" />
                    ))}
                    <LabelList
                      dataKey="symbol"
                      content={(props) => <CandidateLabel {...props} placements={labelPlacements} />}
                    />
                  </Scatter>
                </ScatterChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <ScorePanel candidate={selected} />
      </section>

      <section className="table-section">
        <div className="section-heading dashboard-section-heading"><div><h2>候选合约</h2></div></div>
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
              {loading ? <tr><td colSpan={17} className="table-empty">加载中…</td></tr> : sorted.map((item) => (
                <tr key={item.id} className={item.id === selectedId ? "selected-row" : ""} onClick={() => selectCandidate(item)} tabIndex={0} onKeyDown={(event) => { if (event.key === "Enter") selectCandidate(item); }}>
                  <td><div className="symbol-cell"><b>{item.symbol}</b>{item.instrumentType === "etf" && <em>ETF</em>}</div></td>
                  <td>{item.spotPrice.toFixed(2)}</td><td>{item.strike}</td><td>{item.bid.toFixed(2)} / {item.ask.toFixed(2)}</td>
                  <td className="positive">{pct(item.annualizedReturn)}</td><td>{item.breakeven.toFixed(2)}</td><td>{pct(item.downsideBuffer)}</td><td>{number(item.volume)} / {number(item.openInterest)}</td><td>{pct(item.relativeSpread)}</td>
                  <td>{item.impliedVolatility ? `${(item.impliedVolatility * 100).toFixed(1)}%` : "—"}</td>
                  <td>{item.historicalVolatility !== null ? `${(item.historicalVolatility * 100).toFixed(1)}%` : "—"}</td>
                  <td>{item.delta.toFixed(2)}</td>
                  <td>{item.gamma?.toFixed(4) ?? "—"}</td><td>{item.vega?.toFixed(3) ?? "—"}</td><td>{item.theta?.toFixed(3) ?? "—"}</td><td>{item.rho?.toFixed(3) ?? "—"}</td>
                  <td className="positive">{item.score.total}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <footer className="market-update-footer" aria-label="行情状态">
        <span>{marketMeta.source === "cboe" ? "Cboe 延迟行情" : marketMeta.source === "yahoo" ? "Yahoo 延迟行情" : marketMeta.source === "cache" ? "本地缓存行情" : loading ? "正在获取行情" : "行情暂不可用"}</span>
        <small>
          {loading
            ? marketMeta.totalSymbols
              ? `正在扫描 ${marketMeta.scannedSymbols ?? 0}/${marketMeta.totalSymbols}`
              : "正在扫描候选合约"
            : marketMeta.quoteTimestamp
              ? <>截至 {new Date(marketMeta.quoteTimestamp).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}{marketMeta.delayedByMinutes !== null && <em>· 约延迟 {marketMeta.delayedByMinutes} 分钟</em>}</>
              : "等待更新"}
        </small>
      </footer>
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
    <th>行权价</th><th>买盘 / 卖盘</th>
    <Sortable label="年化回报" column="annualizedReturn" sort={sort} onSort={onSort} />
    <th>盈亏平衡</th>
    <Sortable label="下行缓冲" column="downsideBuffer" sort={sort} onSort={onSort} />
    <th>成交量 / 未平仓量</th><th>相对价差</th><th>IV</th><th>HV</th><th>Delta</th><th>Gamma</th><th>Vega</th><th>Theta</th><th>Rho</th>
    <Sortable label="评分" column="score" sort={sort} onSort={onSort} />
  </tr>;
}

function ScorePanel({ candidate }: { candidate?: EnrichedCandidate }) {
  if (!candidate) return <aside className="score-panel"><EmptyState showSuggestion={false} /></aside>;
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
    <div className="decision-metrics" aria-label="合约关键指标">
      <div><span>年化回报</span><b className="positive">{pct(candidate.annualizedReturn)}</b></div>
      <div><span>下行缓冲</span><b>{pct(candidate.downsideBuffer)}</b></div>
      <div><span>盈亏平衡</span><b>{candidate.breakeven.toFixed(2)}</b></div>
      <div><span>相对价差</span><b>{pct(candidate.relativeSpread)}</b></div>
    </div>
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

function Sortable({ label, column, sort, onSort }: { label: string; column: SortKey; sort: { key: SortKey; direction: string }; onSort: (key: SortKey) => void }) {
  const active = sort.key === column;
  return <th aria-sort={active ? sort.direction === "desc" ? "descending" : "ascending" : "none"}>
    <button className={active ? "sort-button active" : "sort-button"} onClick={() => onSort(column)}>
      <span className="sort-indicator" aria-hidden="true">{active ? sort.direction === "desc" ? "↓" : "↑" : "↕"}</span>
      <span className="sort-label">{label}</span>
    </button>
  </th>;
}

function EmptyState({ showSuggestion = true }: { showSuggestion?: boolean }) {
  return <div className="empty-state"><strong>当前条件没有合格候选</strong>{showSuggestion && <span>尝试调整目标 Delta、降低流动性要求或切换资产范围。</span>}</div>;
}
