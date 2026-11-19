import "server-only";
import { consumeCboeChainFetches, getCboeExpirations, getCboeUnderlyingSnapshot, scanCboeCandidates, scanCboeUniverse } from "./cboe-provider";
import { getUpcomingMarketEvents } from "./market-events";
import { MARKET_UNIVERSE } from "./market-universe";
import { getMarketIndicators, getVixChanges } from "./market-indicators";
import { assembleSnapshot, fixtureMarketEnvironment, type PrecomputedSnapshot } from "./precomputed-snapshot";
import { withProviderMemo } from "./provider-memo";
import { readPrecomputedSnapshot } from "./precomputed-store";
import type { CandidateQuery, CandidateResponse, MarketEnvironmentResponse, MarketSnapshot } from "./types";
import { getYahooExpirations, getYahooUnderlyingSnapshot, scanYahooCandidates, scanYahooUniverse } from "./yahoo-provider";

type ScanOptions = { refresh?: boolean };

const names: Record<string, string> = {
  SPY: "标普 500",
  QQQ: "纳斯达克 100",
  IWM: "罗素 2000",
  VIX: "恐慌指数",
};

export function mergeCandidateResponses(primary: CandidateResponse, secondary: CandidateResponse): CandidateResponse {
  const candidates = new Map(secondary.candidates.map((candidate) => [candidate.id, candidate]));
  primary.candidates.forEach((candidate) => candidates.set(candidate.id, candidate));
  const scannedSymbolNames = [...new Set([
    ...(primary.scannedSymbolNames ?? []),
    ...(secondary.scannedSymbolNames ?? []),
  ])];
  return {
    ...primary,
    candidates: [...candidates.values()],
    quoteTimestamp: [primary.quoteTimestamp, secondary.quoteTimestamp].filter(Boolean).sort().at(-1) ?? "",
    delayedByMinutes: Math.max(primary.delayedByMinutes ?? 0, secondary.delayedByMinutes ?? 0),
    isStale: primary.isStale || secondary.isStale,
    scannedSymbols: scannedSymbolNames.length,
    scannedSymbolNames,
    totalSymbols: Math.max(primary.totalSymbols ?? 0, scannedSymbolNames.length),
  };
}

export async function loadLiveExpirations(options?: ScanOptions) {
  try {
    return { expirations: await getCboeExpirations(options), source: "cboe" as const };
  } catch (cboeError) {
    console.warn("Cboe expirations failed", cboeError);
    return { expirations: await getYahooExpirations(options), source: "yahoo" as const };
  }
}

export async function scanLiveCandidates(query: CandidateQuery): Promise<CandidateResponse> {
  try {
    let response = await scanCboeCandidates(query);
    const expectedSymbols = MARKET_UNIVERSE
      .filter((item) => query.instrumentTypes.includes(item.type))
      .map((item) => item.symbol);
    const completed = new Set(response.scannedSymbolNames ?? []);
    const missingSymbols = expectedSymbols.filter((symbol) => !completed.has(symbol));
    if (missingSymbols.length) {
      try {
        response = mergeCandidateResponses(response, await scanYahooCandidates(query, missingSymbols));
        response.totalSymbols = expectedSymbols.length;
      } catch (supplementError) {
        console.warn("Yahoo candidate supplement failed", { missingSymbols, supplementError });
      }
    }
    return response;
  } catch (cboeError) {
    console.warn("Cboe candidate scan failed", cboeError);
    return scanYahooCandidates(query);
  }
}

async function scanAllCandidates(expirationDates: string[], options?: ScanOptions): Promise<CandidateResponse> {
  const expected = MARKET_UNIVERSE.map((item) => item.symbol);
  try {
    const primary = await scanCboeUniverse(expirationDates, options);
    const completed = new Set(primary.scannedSymbolNames ?? []);
    const missing = expected.filter((symbol) => !completed.has(symbol));
    if (!missing.length) return { ...primary, totalSymbols: expected.length };
    try {
      return mergeCandidateResponses(
        { ...primary, totalSymbols: expected.length },
        await scanYahooUniverse(expirationDates, missing, options),
      );
    } catch (supplementError) {
      console.warn("Yahoo candidate supplement failed", { missing, supplementError });
      return { ...primary, totalSymbols: expected.length };
    }
  } catch (cboeError) {
    console.warn("Cboe candidate scan failed", cboeError);
    return scanYahooUniverse(expirationDates, undefined, options);
  }
}

export async function loadLiveMarketEnvironment(options?: ScanOptions): Promise<MarketEnvironmentResponse> {
  const [settledSnapshots, indicators] = await Promise.all([
    Promise.allSettled(["SPY", "QQQ", "IWM", "VIX"].map(async (symbol) => {
      try {
        return { ...(await getCboeUnderlyingSnapshot(symbol, options)), provider: "cboe" as const };
      } catch (cboeError) {
        console.warn(`Cboe snapshot failed for ${symbol}; trying Yahoo`, cboeError);
        return { ...(await getYahooUnderlyingSnapshot(symbol, options)), provider: "yahoo" as const };
      }
    })),
    getMarketIndicators().catch((error) => {
      console.warn("Market indicators failed", error);
      return [];
    }),
  ]);
  const results = settledSnapshots.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
  if (!results.length) throw new Error("All market snapshot providers failed");
  const snapshots: MarketSnapshot[] = results.map((item) => ({ ...item, name: names[item.symbol] ?? item.symbol }));
  const vixSnapshot = snapshots.find((item) => item.symbol === "VIX");
  const vix = vixSnapshot?.price ?? 20;
  const vixChanges = vixSnapshot
    ? await getVixChanges(vixSnapshot.price, vixSnapshot.changePercent, vixSnapshot.quoteTimestamp).catch(() => undefined)
    : undefined;
  const positiveBreadth = snapshots.filter((item) => item.symbol !== "VIX" && item.changePercent > 0).length;
  const regime = vix >= 25 || positiveBreadth === 0 ? "risk-off" : vix < 18 && positiveBreadth >= 2 ? "risk-on" : "neutral";
  const notes = [
    vix >= 25 ? "VIX 处于高位，Sell Put 应提高缓冲并降低仓位。" : vix < 18 ? "VIX 偏低，权利金溢价可能有限。" : "VIX 处于中性区间。",
    positiveBreadth >= 2 ? "主要指数多数上涨，短期风险偏好较稳定。" : "主要指数表现偏弱，注意系统性回撤。",
  ];
  return {
    snapshots,
    regime,
    source: results.some((item) => item.fromStaleCache) ? "cache" : results.some((item) => item.provider === "yahoo") ? "yahoo" : "cboe",
    quoteTimestamp: snapshots.map((item) => item.quoteTimestamp).sort().at(-1) ?? new Date().toISOString(),
    notes,
    indicators,
    events: [],
    vixChanges,
  };
}

export async function buildLiveSnapshot(now = new Date()): Promise<PrecomputedSnapshot> {
  consumeCboeChainFetches();
  return withProviderMemo(() => collectLiveSnapshot(now));
}

async function collectLiveSnapshot(now: Date): Promise<PrecomputedSnapshot> {
  const expirations = await loadLiveExpirations({ refresh: true });
  const scan = await scanAllCandidates(expirations.expirations.map((item) => item.date), { refresh: true });
  let marketEnvironment: MarketEnvironmentResponse;
  try {
    marketEnvironment = await loadLiveMarketEnvironment({ refresh: true });
  } catch (error) {
    console.warn("Market environment scan failed", error);
    const previous = await readPrecomputedSnapshot();
    marketEnvironment = previous?.marketEnvironment ?? fixtureMarketEnvironment(now);
  }
  marketEnvironment = { ...marketEnvironment, events: getUpcomingMarketEvents(60, now) };
  return assembleSnapshot({
    now,
    expirations: expirations.expirations,
    expirationSource: expirations.source,
    scan,
    marketEnvironment,
  });
}
