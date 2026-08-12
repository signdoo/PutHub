import "server-only";

import { MARKET_UNIVERSE } from "./market-universe";
import { putGreeks } from "./greeks";
import { readCache, writeCache } from "./server-cache";
import type { CandidateQuery, CandidateResponse, ExpirationOption, OptionCandidate } from "./types";

type YahooContract = {
  contractSymbol: string; strike: number; bid?: number; ask?: number; volume?: number;
  openInterest?: number; impliedVolatility?: number; lastTradeDate?: number;
};
type YahooResult = {
  expirationDates?: number[];
  quote?: { regularMarketPrice?: number; regularMarketTime?: number; marketState?: string; shortName?: string };
  options?: Array<{ puts?: YahooContract[] }>;
};
type YahooChart = {
  chart?: {
    result?: Array<{
      meta?: {
        regularMarketPrice?: number;
        previousClose?: number;
        chartPreviousClose?: number;
        regularMarketTime?: number;
      };
    }>;
  };
};

const headers = { "User-Agent": "Mozilla/5.0 PutHub/0.1 personal-use" };
const cacheKey = (value: string) => value.replace(/[^a-zA-Z0-9_-]/g, "_");
const isoDate = (timestamp: number) => new Date(timestamp * 1000).toISOString().slice(0, 10);
const dteFor = (date: string) => Math.max(0, Math.ceil((new Date(`${date}T20:00:00Z`).getTime() - Date.now()) / 86_400_000));

export async function getYahooUnderlyingSnapshot(symbol: string) {
  const requestSymbol = symbol === "VIX" ? "^VIX" : symbol;
  const key = cacheKey(`yahoo-chart-${requestSymbol}`);
  const cached = await readCache<YahooChart>(key, 20 * 60_000);
  if (cached && !cached.stale) return parseYahooSnapshot(symbol, cached.value, false);
  try {
    const response = await fetch(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(requestSymbol)}?range=5d&interval=1d`,
      { headers, signal: AbortSignal.timeout(8_000), cache: "no-store" },
    );
    if (!response.ok) throw new Error(`Yahoo chart ${response.status}`);
    const payload = await response.json() as YahooChart;
    await writeCache(key, payload);
    return parseYahooSnapshot(symbol, payload, false);
  } catch (error) {
    if (cached) return parseYahooSnapshot(symbol, cached.value, true);
    throw error;
  }
}

function parseYahooSnapshot(symbol: string, payload: YahooChart, fromStaleCache: boolean) {
  const meta = payload.chart?.result?.[0]?.meta;
  const price = meta?.regularMarketPrice;
  const previousClose = meta?.previousClose ?? meta?.chartPreviousClose;
  if (!price || !previousClose) throw new Error(`Yahoo chart returned no quote for ${symbol}`);
  return {
    symbol,
    price,
    changePercent: ((price - previousClose) / previousClose) * 100,
    iv30: null,
    quoteTimestamp: meta.regularMarketTime
      ? new Date(meta.regularMarketTime * 1000).toISOString()
      : new Date().toISOString(),
    fromStaleCache,
  };
}

async function yahooOptions(symbol: string, expiration?: string): Promise<YahooResult> {
  const key = cacheKey(`${symbol}-${expiration ?? "expirations"}`);
  const cached = await readCache<YahooResult>(key, 20 * 60_000);
  if (cached && !cached.stale) return cached.value;
  const epoch = expiration ? Math.floor(new Date(`${expiration}T12:00:00Z`).getTime() / 1000) : undefined;
  const url = `https://query2.finance.yahoo.com/v7/finance/options/${encodeURIComponent(symbol)}${epoch ? `?date=${epoch}` : ""}`;
  try {
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(9_000) });
    if (!response.ok) throw new Error(`Yahoo ${response.status}`);
    const json = await response.json() as { optionChain?: { result?: YahooResult[] } };
    const result = json.optionChain?.result?.[0];
    if (!result) throw new Error("Yahoo returned no option chain");
    await writeCache(key, result);
    return result;
  } catch (error) {
    if (cached) return cached.value;
    throw error;
  }
}

function classifyExpiration(date: string): ExpirationOption {
  const value = new Date(`${date}T12:00:00Z`);
  const day = value.getUTCDate();
  const month = value.getUTCMonth();
  const isThirdFriday = value.getUTCDay() === 5 && day >= 15 && day <= 21;
  const quarterEnd = new Date(Date.UTC(value.getUTCFullYear(), month + 1, 0));
  while (quarterEnd.getUTCDay() === 0 || quarterEnd.getUTCDay() === 6) quarterEnd.setUTCDate(quarterEnd.getUTCDate() - 1);
  const isQuarterly = [2, 5, 8, 11].includes(month) && day === quarterEnd.getUTCDate();
  const type = isQuarterly ? "quarterly" : isThirdFriday ? "monthly" : "weekly";
  return { date, dte: dteFor(date), type, typeLabel: type === "weekly" ? "W" : type === "monthly" ? "M" : "Q" };
}

function selectExpirationOptions(all: ExpirationOption[]): ExpirationOption[] {
  const weekly = all.filter((item) => item.type === "weekly");
  const fridayWeekly = weekly.filter(
    (item) => new Date(`${item.date}T12:00:00Z`).getUTCDay() === 5,
  );
  const preferredWeekly = [
    ...new Map(
      [...weekly.slice(0, 6), ...fridayWeekly.slice(0, 6), ...weekly].map((item) => [item.date, item]),
    ).values(),
  ].slice(0, 12);
  const selected = new Map(
    [
      ...preferredWeekly,
      ...all.filter((item) => item.type === "monthly").slice(0, 7),
      ...all.filter((item) => item.type === "quarterly").slice(0, 3),
    ].map((item) => [item.date, item]),
  );

  for (const item of all) {
    if (selected.size >= 22) break;
    selected.set(item.date, item);
  }

  return [...selected.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, 22);
}


export async function getYahooExpirations(): Promise<ExpirationOption[]> {
  const result = await yahooOptions("SPY");
  const all = (result.expirationDates ?? [])
    .map(isoDate)
    .filter((date) => dteFor(date) > 0)
    .map(classifyExpiration);
  return selectExpirationOptions(all);
}

export async function scanYahooCandidates(query: CandidateQuery, onlySymbols?: string[]): Promise<CandidateResponse> {
  const requestedSymbols = onlySymbols ? new Set(onlySymbols) : null;
  const universe = MARKET_UNIVERSE.filter((item) =>
    query.instrumentTypes.includes(item.type) && (!requestedSymbols || requestedSymbols.has(item.symbol))
  );
  const batches: OptionCandidate[] = [];
  let newestQuote = 0;
  let scanned = 0;
  const scannedSymbolNames: string[] = [];

  for (let index = 0; index < universe.length; index += 4) {
    const results = await Promise.allSettled(universe.slice(index, index + 4).map(async (item) => {
      const result = await yahooOptions(item.symbol, query.expiration);
      const spot = result.quote?.regularMarketPrice ?? 0;
      const quoteTime = result.quote?.regularMarketTime ?? 0;
      newestQuote = Math.max(newestQuote, quoteTime);
      scanned += 1;
      scannedSymbolNames.push(item.symbol);
      return (result.options?.[0]?.puts ?? []).flatMap((contract): OptionCandidate[] => {
        const bid = contract.bid ?? 0;
        const ask = contract.ask ?? 0;
        const iv = contract.impliedVolatility ?? 0;
        const dte = dteFor(query.expiration);
        const greeks = putGreeks(spot, contract.strike, dte, iv);
        if (greeks.delta === null) return [];
        return [{
          id: contract.contractSymbol,
          symbol: item.symbol,
          companyName: result.quote?.shortName ?? item.name,
          instrumentType: item.type,
          spotPrice: spot,
          expiration: query.expiration,
          dte,
          strike: contract.strike,
          bid,
          ask,
          delta: greeks.delta,
          volume: contract.volume ?? 0,
          openInterest: contract.openInterest ?? 0,
          ivRank: null,
          impliedVolatility: iv || null,
          historicalVolatility: null,
          gamma: greeks.gamma,
          vega: greeks.vega,
          theta: greeks.theta,
          rho: greeks.rho,
          earningsDate: null,
          quoteTimestamp: quoteTime ? new Date(quoteTime * 1000).toISOString() : new Date().toISOString(),
        }];
      });
    }));
    results.forEach((result) => { if (result.status === "fulfilled") batches.push(...result.value); });
  }

  if (!batches.length) throw new Error("Yahoo scan returned no usable option contracts");
  const quoteTimestamp = newestQuote ? new Date(newestQuote * 1000).toISOString() : new Date().toISOString();
  return {
    candidates: batches,
    quoteTimestamp,
    marketSession: "closed",
    delayedByMinutes: Math.max(0, Math.floor((Date.now() - new Date(quoteTimestamp).getTime()) / 60_000)),
    source: "yahoo",
    isStale: Date.now() - new Date(quoteTimestamp).getTime() > 90 * 60_000,
    scannedSymbols: scanned,
    scannedSymbolNames,
    totalSymbols: universe.length,
  };
}
