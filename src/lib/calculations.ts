import type {
  CandidateEventRisk,
  CandidateQuery,
  EnrichedCandidate,
  LiquidityLevel,
  OptionCandidate,
  ScoreBreakdown,
} from "./types";
import { getMarketEventsBetween } from "./market-events";

export const breakeven = (strike: number, bid: number) => strike - bid;
export const collateral = (strike: number, bid: number) => breakeven(strike, bid) * 100;
export const downsideBuffer = (spot: number, strike: number, bid: number) =>
  spot > 0 ? (spot - breakeven(strike, bid)) / spot : 0;
export const annualizedReturn = (strike: number, bid: number, dte: number) => {
  const capital = strike - bid;
  return capital > 0 && dte > 0 ? (bid / capital) * (365 / dte) : 0;
};
export const relativeSpread = (bid: number, ask: number) => {
  const mid = (bid + ask) / 2;
  return mid > 0 ? (ask - bid) / mid : Number.POSITIVE_INFINITY;
};
export const TARGET_DELTA_TOLERANCE = 0.05;

export function targetDeltaRange(targetDelta: number) {
  return {
    min: Math.max(0, Math.round((targetDelta - TARGET_DELTA_TOLERANCE) * 100) / 100),
    max: Math.min(1, Math.round((targetDelta + TARGET_DELTA_TOLERANCE) * 100) / 100),
  };
}

export function isValidOptionContract(candidate: OptionCandidate) {
  return (
    candidate.spotPrice > 0 &&
    candidate.strike > 0 &&
    candidate.bid > 0 &&
    candidate.ask >= candidate.bid &&
    candidate.dte > 0 &&
    Math.abs(candidate.delta) > 0 &&
    Math.abs(candidate.delta) < 1
  );
}

export function meetsStrategyRequirement(candidate: OptionCandidate) {
  const candidateBreakeven = breakeven(candidate.strike, candidate.bid);
  return (
    candidate.strike <= candidate.spotPrice &&
    candidateBreakeven < candidate.spotPrice &&
    downsideBuffer(candidate.spotPrice, candidate.strike, candidate.bid) >= 0
  );
}

export function meetsTargetDelta(candidate: OptionCandidate, targetDelta: number) {
  const { min, max } = targetDeltaRange(targetDelta);
  const absoluteDelta = Math.abs(candidate.delta);
  return absoluteDelta >= min - 1e-9 && absoluteDelta <= max + 1e-9;
}

export const crossesEarnings = (
  earningsDate: string | null,
  expiration: string,
  now = "2025-05-29",
) => Boolean(earningsDate && earningsDate >= now && earningsDate <= expiration);

export function percentile(values: number[], value: number, inverse = false) {
  if (values.length <= 1) return 100;
  const sorted = [...values].sort((a, b) => a - b);
  const below = sorted.filter((entry) => entry < value).length;
  const equal = sorted.filter((entry) => entry === value).length;
  const rank = ((below + Math.max(0, equal - 1) / 2) / (sorted.length - 1)) * 100;
  return Math.round(inverse ? 100 - rank : rank);
}

export function meetsLiquidityRequirement(candidate: OptionCandidate, level: LiquidityLevel) {
  const limits = level === "high"
    ? { minVolume: 500, minOi: 2_000, maxSpread: 0.12 }
    : { minVolume: 80, minOi: 500, maxSpread: 0.2 };
  return (
    isValidOptionContract(candidate) &&
    (candidate.openInterest >= limits.minOi || candidate.volume >= limits.minVolume) &&
    relativeSpread(candidate.bid, candidate.ask) <= limits.maxSpread
  );
}

export function filterLiquidCandidates(candidates: OptionCandidate[], level: LiquidityLevel) {
  return candidates.filter((candidate) => meetsLiquidityRequirement(candidate, level));
}

export function selectCandidatesForQuery(candidates: OptionCandidate[], query: CandidateQuery) {
  const scoped = candidates.filter((candidate) =>
    candidate.expiration === query.expiration &&
    query.instrumentTypes.includes(candidate.instrumentType)
  );
  const valid = scoped.filter(isValidOptionContract);
  const strategyEligible = valid.filter(meetsStrategyRequirement);
  const deltaEligible = strategyEligible.filter((candidate) => meetsTargetDelta(candidate, query.targetDelta));
  const liquid = filterLiquidCandidates(deltaEligible, query.liquidityLevel);
  return closestDeltaPerSymbol(liquid, query.targetDelta);
}

export function closestDeltaPerSymbol(candidates: OptionCandidate[], targetDelta: number) {
  const bySymbol = new Map<string, OptionCandidate[]>();
  candidates.forEach((candidate) => {
    bySymbol.set(candidate.symbol, [...(bySymbol.get(candidate.symbol) ?? []), candidate]);
  });
  return [...bySymbol.values()].map((contracts) =>
    contracts.sort((a, b) => {
      const deltaDistance = Math.abs(Math.abs(a.delta) - targetDelta) -
        Math.abs(Math.abs(b.delta) - targetDelta);
      if (deltaDistance !== 0) return deltaDistance;
      const spreadDistance = relativeSpread(a.bid, a.ask) - relativeSpread(b.bid, b.ask);
      return spreadDistance !== 0 ? spreadDistance : b.openInterest - a.openInterest;
    })[0]
  );
}

export function enrichCandidates(candidates: OptionCandidate[]): EnrichedCandidate[] {
  const today = new Date().toISOString().slice(0, 10);
  const raw = candidates.map((candidate) => ({
    ...candidate,
    breakeven: breakeven(candidate.strike, candidate.bid),
    collateral: collateral(candidate.strike, candidate.bid),
    downsideBuffer: downsideBuffer(candidate.spotPrice, candidate.strike, candidate.bid),
    annualizedReturn: annualizedReturn(candidate.strike, candidate.bid, candidate.dte),
    relativeSpread: relativeSpread(candidate.bid, candidate.ask),
    ivHvRatio: candidate.impliedVolatility && candidate.historicalVolatility
      ? candidate.impliedVolatility / candidate.historicalVolatility
      : null,
    crossesEarnings: crossesEarnings(candidate.earningsDate, candidate.expiration, today),
    eventRisks: [
      ...(crossesEarnings(candidate.earningsDate, candidate.expiration, today) ? [{
        id: `${candidate.symbol}-earnings`,
        date: candidate.earningsDate!,
        label: "财报",
        type: "earnings" as const,
        impact: "high" as const,
      }] : []),
      ...(candidate.dividendDate && candidate.dividendDate >= today && candidate.dividendDate <= candidate.expiration ? [{
        id: `${candidate.symbol}-dividend`,
        date: candidate.dividendDate,
        label: "除息",
        type: "dividend" as const,
        impact: "medium" as const,
      }] : []),
      ...getMarketEventsBetween(today, candidate.expiration).map((event): CandidateEventRisk => ({
        id: event.id,
        date: event.date,
        label: event.name,
        type: "macro",
        impact: event.impact,
      })),
    ],
  }));

  const yields = raw.map((item) => item.annualizedReturn);
  const buffers = raw.map((item) => item.downsideBuffer);
  const spreads = raw.map((item) => item.relativeSpread);
  const volumes = raw.map((item) => Math.log10(item.volume + 1));
  const interests = raw.map((item) => Math.log10(item.openInterest + 1));

  return raw.map((item): EnrichedCandidate => {
    const spreadScore = percentile(spreads, item.relativeSpread, true);
    const oiScore = percentile(interests, Math.log10(item.openInterest + 1));
    const volumeScore = percentile(volumes, Math.log10(item.volume + 1));
    const liquidity = Math.round(spreadScore * 0.45 + oiScore * 0.35 + volumeScore * 0.2);
    const score: ScoreBreakdown = {
      yieldEfficiency: percentile(yields, item.annualizedReturn),
      downsideBuffer: percentile(buffers, item.downsideBuffer),
      liquidity,
      instrumentQuality: item.instrumentType === "etf" ? 95 : 75,
      eventSafety: item.eventRisks.some((event) => event.type === "earnings")
        ? 30
        : item.eventRisks.some((event) => event.impact === "high")
          ? 75
          : item.eventRisks.length
            ? 88
            : 100,
      total: 0,
    };
    score.total = Math.round(
      score.yieldEfficiency * 0.3 +
      score.downsideBuffer * 0.25 +
      score.liquidity * 0.25 +
      score.instrumentQuality * 0.1 +
      score.eventSafety * 0.1,
    );
    return { ...item, score };
  });
}
