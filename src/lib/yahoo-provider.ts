import "server-only";

import { MARKET_UNIVERSE } from "./market-universe";
import { putGreeks } from "./greeks";
import { memoizeProviderCall } from "./provider-memo";
import { readCache, writeCache, type CacheAccessOptions } from "./server-cache";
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

const YAHOO_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Accept: "application/json,text/plain,*/*",
};

type YahooSession = { cookie: string; crumb: string };

// One handshake per process. A rejection stays cached so a scan that gets
// 401 from every symbol does not repeat the cookie/crumb requests.
let yahooSessionPromise: Promise<YahooSession> | null = null;
let yahooCrumbWarned = false;

export function resetYahooSessionForTests() {
  yahooSessionPromise = null;
  yahooCrumbWarned = false;
}

function cookiePairs(response: Response) {
  const raw = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
  return raw.flatMap((cookie) => {
    const pair = cookie.split(";")[0]?.trim() ?? "";
    return pair.includes("=") ? [pair] : [];
  });
}

function mergeCookiePairs(current: string, next: string[]) {
  const pairs = new Map<string, string>();
  for (const part of [...current.split(";"), ...next]) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    pairs.set(trimmed.slice(0, eq), trimmed);
  }
  return [...pairs.values()].join("; ");
}

function warnYahooCrumb(error: unknown) {
  if (yahooCrumbWarned) return;
  yahooCrumbWarned = true;
  console.warn("Yahoo crumb failed", error);
}

async function loadYahooSession(): Promise<YahooSession> {
  const consent = await fetch("https://fc.yahoo.com", {
    headers: YAHOO_HEADERS,
    redirect: "manual",
    signal: AbortSignal.timeout(8_000),
  });
  let cookie = mergeCookiePairs("", cookiePairs(consent));
  if (!cookie) throw new Error("Yahoo cookie missing");
  const crumbResponse = await fetch("https://query1.finance.yahoo.com/v1/test/getcrumb", {
    headers: { ...YAHOO_HEADERS, Cookie: cookie },
    signal: AbortSignal.timeout(8_000),
  });
  cookie = mergeCookiePairs(cookie, cookiePairs(crumbResponse));
  if (!crumbResponse.ok) throw new Error(`Yahoo crumb ${crumbResponse.status}`);
  const crumb = (await crumbResponse.text()).trim();
  if (!crumb || crumb.startsWith("{")) throw new Error("Yahoo crumb missing");
  return { cookie, crumb };
}

function yahooSession() {
  if (!yahooSessionPromise) {
    yahooSessionPromise = loadYahooSession();
    void yahooSessionPromise.catch(() => undefined);
  }
  return yahooSessionPromise;
}

// The v7 options endpoint returns 401 Invalid Crumb until the request carries
// the cookie from fc.yahoo.com and the crumb from getcrumb. Chart quotes do not.
async function fetchYahooOptions(url: string) {
  const first = await fetch(url, { headers: YAHOO_HEADERS, signal: AbortSignal.timeout(9_000) });
  if (first.status !== 401) return first;
  try {
    const session = await yahooSession();
    const authed = new URL(url);
    authed.searchParams.set("crumb", session.crumb);
    const retried = await fetch(authed, {
      headers: { ...YAHOO_HEADERS, Cookie: session.cookie },
      signal: AbortSignal.timeout(9_000),
    });
    if (retried.status === 401) {
      yahooSessionPromise = Promise.reject(new Error("Yahoo crumb rejected"));
      void yahooSessionPromise.catch(() => undefined);
    }
    return retried;
  } catch (error) {
    warnYahooCrumb(error);
    return first;
  }
}

const cacheKey = (value: string) => value.replace(/[^a-zA-Z0-9_-]/g, "_");
const FILE_CACHE: CacheAccessOptions = { backend: "file" };
const QUOTE_MAX_AGE_MS = 20 * 60_000;
const isoDate = (timestamp: number) => new Date(timestamp * 1000).toISOString().slice(0, 10);
const dteFor = (date: string) => Math.max(0, Math.ceil((new Date(`${date}T20:00:00Z`).getTime() - Date.now()) / 86_400_000));

export type ProviderScanOptions = { refresh?: boolean };

export async function getYahooUnderlyingSnapshot(symbol: string, options?: ProviderScanOptions) {
  const requestSymbol = symbol === "VIX" ? "^VIX" : symbol;
  return memoizeProviderCall(`yahoo-chart:${requestSymbol}`, () => loadYahooUnderlyingSnapshot(symbol, requestSymbol, options));
}

async function loadYahooUnderlyingSnapshot(symbol: string, requestSymbol: string, options?: ProviderScanOptions) {
  const key = cacheKey(`yahoo-chart-${requestSymbol}`);
  const cached = await readCache<YahooChart>(key, QUOTE_MAX_AGE_MS, FILE_CACHE);
  if (cached && !cached.stale && !options?.refresh) return parseYahooSnapshot(symbol, cached.value, false);
  try {
    const response = await fetch(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(requestSymbol)}?range=5d&interval=1d`,
      { headers: YAHOO_HEADERS, signal: AbortSignal.timeout(8_000), cache: "no-store" },
    );
    if (!response.ok) throw new Error(`Yahoo chart ${response.status}`);
    const payload = await response.json() as YahooChart;
    await writeCache(key, payload, FILE_CACHE);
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

async function yahooOptions(symbol: string, expiration?: string, options?: ProviderScanOptions): Promise<YahooResult> {
  return memoizeProviderCall(`yahoo-options:${symbol}:${expiration ?? ""}`, () => loadYahooOptions(symbol, expiration, options));
}

async function loadYahooOptions(symbol: string, expiration: string | undefined, options?: ProviderScanOptions): Promise<YahooResult> {
  const key = cacheKey(`${symbol}-${expiration ?? "expirations"}`);
  const cached = await readCache<YahooResult>(key, QUOTE_MAX_AGE_MS, FILE_CACHE);
  if (cached && !cached.stale && !options?.refresh) return cached.value;
  const epoch = expiration ? Math.floor(new Date(`${expiration}T12:00:00Z`).getTime() / 1000) : undefined;
  const url = `https://query2.finance.yahoo.com/v7/finance/options/${encodeURIComponent(symbol)}${epoch ? `?date=${epoch}` : ""}`;
  try {
    const response = await fetchYahooOptions(url);
    if (!response.ok) throw new Error(`Yahoo ${response.status}`);
    const json = await response.json() as { optionChain?: { result?: YahooResult[] } };
    const result = json.optionChain?.result?.[0];
    if (!result) throw new Error("Yahoo returned no option chain");
    await writeCache(key, result, FILE_CACHE);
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


export async function getYahooExpirations(options?: ProviderScanOptions): Promise<ExpirationOption[]> {
  const result = await yahooOptions("SPY", undefined, options);
  const all = (result.expirationDates ?? [])
    .map(isoDate)
    .filter((date) => dteFor(date) > 0)
    .map(classifyExpiration);
  return selectExpirationOptions(all);
}

function candidatesFromYahooPuts(
  item: (typeof MARKET_UNIVERSE)[number],
  result: YahooResult,
  expiration: string,
): OptionCandidate[] {
  const spot = result.quote?.regularMarketPrice ?? 0;
  const quoteTime = result.quote?.regularMarketTime ?? 0;
  const dte = dteFor(expiration);
  return (result.options?.[0]?.puts ?? []).flatMap((contract): OptionCandidate[] => {
    const bid = contract.bid ?? 0;
    const ask = contract.ask ?? 0;
    const iv = contract.impliedVolatility ?? 0;
    const greeks = putGreeks(spot, contract.strike, dte, iv);
    if (greeks.delta === null) return [];
    return [{
      id: contract.contractSymbol,
      symbol: item.symbol,
      companyName: result.quote?.shortName ?? item.name,
      instrumentType: item.type,
      spotPrice: spot,
      expiration,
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
}

function yahooCandidateResponse(
  candidates: OptionCandidate[],
  newestQuote: number,
  scanned: number,
  scannedSymbolNames: string[],
  totalSymbols: number,
): CandidateResponse {
  if (!candidates.length) throw new Error("Yahoo scan returned no usable option contracts");
  const quoteTimestamp = newestQuote ? new Date(newestQuote * 1000).toISOString() : new Date().toISOString();
  return {
    candidates,
    quoteTimestamp,
    marketSession: "closed",
    delayedByMinutes: Math.max(0, Math.floor((Date.now() - new Date(quoteTimestamp).getTime()) / 60_000)),
    source: "yahoo",
    isStale: Date.now() - new Date(quoteTimestamp).getTime() > 90 * 60_000,
    scannedSymbols: scanned,
    scannedSymbolNames,
    totalSymbols,
  };
}

export async function scanYahooCandidates(query: CandidateQuery, onlySymbols?: string[], options?: ProviderScanOptions): Promise<CandidateResponse> {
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
      const result = await yahooOptions(item.symbol, query.expiration, options);
      newestQuote = Math.max(newestQuote, result.quote?.regularMarketTime ?? 0);
      scanned += 1;
      scannedSymbolNames.push(item.symbol);
      return candidatesFromYahooPuts(item, result, query.expiration);
    }));
    results.forEach((result) => { if (result.status === "fulfilled") batches.push(...result.value); });
  }

  return yahooCandidateResponse(batches, newestQuote, scanned, scannedSymbolNames, universe.length);
}

export async function scanYahooUniverse(
  expirationDates: readonly string[],
  onlySymbols?: string[],
  options?: ProviderScanOptions,
): Promise<CandidateResponse> {
  const requestedSymbols = onlySymbols ? new Set(onlySymbols) : null;
  const universe = MARKET_UNIVERSE.filter((item) => !requestedSymbols || requestedSymbols.has(item.symbol));
  if (onlySymbols && !universe.length) {
    return {
      candidates: [],
      quoteTimestamp: new Date().toISOString(),
      marketSession: "closed",
      delayedByMinutes: 0,
      source: "yahoo",
      isStale: false,
      scannedSymbols: 0,
      scannedSymbolNames: [],
      totalSymbols: 0,
    };
  }
  const batches: OptionCandidate[] = [];
  let newestQuote = 0;
  let scanned = 0;
  const scannedSymbolNames: string[] = [];

  for (let index = 0; index < universe.length; index += 3) {
    const results = await Promise.allSettled(universe.slice(index, index + 3).map(async (item) => {
      const contracts: OptionCandidate[] = [];
      let sawChain = false;
      for (let expirationIndex = 0; expirationIndex < expirationDates.length; expirationIndex += 3) {
        const slice = expirationDates.slice(expirationIndex, expirationIndex + 3);
        const chains = await Promise.allSettled(slice.map(async (expiration) => {
          const result = await yahooOptions(item.symbol, expiration, options);
          return { expiration, result };
        }));
        chains.forEach((chain) => {
          if (chain.status !== "fulfilled") return;
          sawChain = true;
          newestQuote = Math.max(newestQuote, chain.value.result.quote?.regularMarketTime ?? 0);
          contracts.push(...candidatesFromYahooPuts(item, chain.value.result, chain.value.expiration));
        });
      }
      if (sawChain) {
        scanned += 1;
        scannedSymbolNames.push(item.symbol);
      }
      return contracts;
    }));
    results.forEach((result) => { if (result.status === "fulfilled") batches.push(...result.value); });
  }

  return yahooCandidateResponse(batches, newestQuote, scanned, scannedSymbolNames, universe.length);
}
