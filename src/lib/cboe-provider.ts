import "server-only";

import { MARKET_UNIVERSE } from "./market-universe";
import { memoizeProviderCall } from "./provider-memo";
import { readCache, writeCache, type CacheAccessOptions } from "./server-cache";
import type { CandidateQuery, CandidateResponse, ExpirationOption, OptionCandidate } from "./types";

type CboeOption = {
  option: string;
  bid?: number;
  ask?: number;
  iv?: number;
  open_interest?: number;
  volume?: number;
  delta?: number;
  gamma?: number;
  vega?: number;
  theta?: number;
  rho?: number;
  last_trade_time?: string;
};
type CboePayload = {
  timestamp: string;
  data: {
    symbol: string;
    current_price: number;
    price_change_percent?: number;
    iv30?: number;
    last_trade_time?: string;
    options: CboeOption[];
  };
};

const dteFor = (date: string) => Math.max(0, Math.ceil((new Date(`${date}T20:00:00Z`).getTime() - Date.now()) / 86_400_000));

// cdn.cboe.com now redirects to cdn-api.cboe.com, and that host returns 403
// unless the request presents the Cboe site as Referer.
export const CBOE_API_BASE = "https://cdn-api.cboe.com";

export const CBOE_REQUEST_HEADERS = {
  "User-Agent": "PutHub/0.1 personal-use",
  Referer: "https://www.cboe.com/",
  Origin: "https://www.cboe.com",
} as const;

export function cboeFetch(path: string, timeoutMs = 15_000) {
  return fetch(`${CBOE_API_BASE}${path}`, {
    headers: CBOE_REQUEST_HEADERS,
    signal: AbortSignal.timeout(timeoutMs),
  });
}

function parseOccSymbol(symbol: string) {
  const match = symbol.match(/^(.+?)(\d{6})([CP])(\d{8})$/);
  if (!match) return null;
  const [, root, compactDate, side, strike] = match;
  const date = `20${compactDate.slice(0, 2)}-${compactDate.slice(2, 4)}-${compactDate.slice(4, 6)}`;
  return { root, date, side, strike: Number(strike) / 1000 };
}

export type ProviderScanOptions = { refresh?: boolean };

// Full chains stay on the runner (memory during a scan, local file for a
// later retry). They are not written to Upstash.
const FILE_CACHE: CacheAccessOptions = { backend: "file" };
const CHAIN_MAX_AGE_MS = 20 * 60_000;
let cboeChainFetches = 0;

export function consumeCboeChainFetches() {
  const count = cboeChainFetches;
  cboeChainFetches = 0;
  return count;
}

async function cboeChain(symbol: string, options?: ProviderScanOptions): Promise<{ payload: CboePayload; fromStaleCache: boolean }> {
  return memoizeProviderCall(`cboe:${symbol}`, () => loadCboeChain(symbol, options));
}

async function loadCboeChain(symbol: string, options?: ProviderScanOptions): Promise<{ payload: CboePayload; fromStaleCache: boolean }> {
  const key = `cboe-${symbol}`;
  const cached = await readCache<CboePayload>(key, CHAIN_MAX_AGE_MS, FILE_CACHE);
  if (cached && !cached.stale && !options?.refresh) return { payload: cached.value, fromStaleCache: false };
  try {
    cboeChainFetches += 1;
    const response = await cboeFetch(`/api/global/delayed_quotes/options/${encodeURIComponent(symbol)}.json`);
    if (!response.ok) throw new Error(`Cboe ${response.status}`);
    const payload = await response.json() as CboePayload;
    if (!payload.data?.options?.length) throw new Error("Cboe returned no option chain");
    await writeCache(key, payload, FILE_CACHE);
    return { payload, fromStaleCache: false };
  } catch (error) {
    if (cached) return { payload: cached.value, fromStaleCache: true };
    throw error;
  }
}

export async function getCboeUnderlyingSnapshot(symbol: string, options?: ProviderScanOptions) {
  const requestSymbol = symbol === "VIX" ? "_VIX" : symbol;
  const { payload, fromStaleCache } = await cboeChain(requestSymbol, options);
  return {
    symbol,
    price: payload.data.current_price,
    changePercent: payload.data.price_change_percent ?? 0,
    iv30: payload.data.iv30 ?? null,
    quoteTimestamp: new Date(`${payload.timestamp.replace(" ", "T")}Z`).toISOString(),
    fromStaleCache,
  };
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


export async function getCboeExpirations(options?: ProviderScanOptions): Promise<ExpirationOption[]> {
  const { payload } = await cboeChain("SPY", options);
  const all = [...new Set(payload.data.options.map((item) => parseOccSymbol(item.option)?.date).filter((date): date is string => Boolean(date)))]
    .filter((date) => dteFor(date) > 0)
    .sort()
    .map(classifyExpiration);
  return selectExpirationOptions(all);
}

function candidateFromCboe(item: (typeof MARKET_UNIVERSE)[number], contract: CboeOption, payload: CboePayload): OptionCandidate | null {
  const parsed = parseOccSymbol(contract.option);
  if (!parsed || parsed.side !== "P") return null;
  const quoteTimestamp = contract.last_trade_time || payload.data.last_trade_time || payload.timestamp;
  return {
    id: contract.option,
    symbol: item.symbol,
    companyName: item.name,
    instrumentType: item.type,
    spotPrice: payload.data.current_price,
    expiration: parsed.date,
    dte: dteFor(parsed.date),
    strike: parsed.strike,
    bid: contract.bid ?? 0,
    ask: contract.ask ?? 0,
    delta: contract.delta ?? 0,
    volume: contract.volume ?? 0,
    openInterest: contract.open_interest ?? 0,
    ivRank: null,
    impliedVolatility: contract.iv ?? null,
    historicalVolatility: null,
    gamma: contract.gamma ?? null,
    vega: contract.vega ?? null,
    theta: contract.theta ?? null,
    rho: contract.rho ?? null,
    earningsDate: null,
    quoteTimestamp: quoteTimestamp.includes("T") ? `${quoteTimestamp}Z` : new Date(`${quoteTimestamp}Z`).toISOString(),
  };
}

async function scanCboeSymbols(
  universe: typeof MARKET_UNIVERSE,
  accept: (candidate: OptionCandidate) => boolean,
  options?: ProviderScanOptions,
): Promise<CandidateResponse> {
  const candidates: OptionCandidate[] = [];
  let scanned = 0;
  const scannedSymbolNames: string[] = [];
  let stale = false;
  let newestTimestamp = "";

  for (let index = 0; index < universe.length; index += 6) {
    const results = await Promise.allSettled(universe.slice(index, index + 6).map(async (item) => {
      const { payload, fromStaleCache } = await cboeChain(item.symbol, options);
      stale ||= fromStaleCache;
      scanned += 1;
      scannedSymbolNames.push(item.symbol);
      newestTimestamp = payload.timestamp > newestTimestamp ? payload.timestamp : newestTimestamp;
      return payload.data.options.flatMap((contract) => {
        const candidate = candidateFromCboe(item, contract, payload);
        return candidate && accept(candidate) ? [candidate] : [];
      });
    }));
    results.forEach((result) => { if (result.status === "fulfilled") candidates.push(...result.value); });
  }

  if (!candidates.length) throw new Error("Cboe scan returned no contracts for this expiration");
  const timestamp = newestTimestamp ? new Date(`${newestTimestamp.replace(" ", "T")}Z`).toISOString() : new Date().toISOString();
  // Cboe labels this public feed as delayed; never present it as real-time even
  // when the response envelope itself carries a current generation timestamp.
  const delayedByMinutes = Math.max(15, Math.floor((Date.now() - new Date(timestamp).getTime()) / 60_000));
  return {
    candidates,
    quoteTimestamp: timestamp,
    marketSession: "closed",
    delayedByMinutes,
    source: stale ? "cache" : "cboe",
    isStale: stale || delayedByMinutes > 90,
    scannedSymbols: scanned,
    scannedSymbolNames,
    totalSymbols: universe.length,
  };
}

export async function scanCboeCandidates(query: CandidateQuery, options?: ProviderScanOptions): Promise<CandidateResponse> {
  const universe = MARKET_UNIVERSE.filter((item) => query.instrumentTypes.includes(item.type));
  return scanCboeSymbols(universe, (candidate) => candidate.expiration === query.expiration, options);
}

export async function scanCboeUniverse(expirationDates: readonly string[], options?: ProviderScanOptions): Promise<CandidateResponse> {
  const allowed = new Set(expirationDates);
  return scanCboeSymbols(MARKET_UNIVERSE, (candidate) => allowed.has(candidate.expiration), options);
}
