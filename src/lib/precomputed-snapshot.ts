import { meetsLiquidityRequirement, meetsStrategyRequirement, isValidOptionContract, selectCandidatesForQuery } from "./calculations";
import { expiryOptions, optionFixtures } from "./fixtures";
import { getUsMarketSession } from "./market-hours";
import { getUpcomingMarketEvents } from "./market-events";
import type {
  CandidateQuery,
  CandidateResponse,
  ExpirationOption,
  InstrumentType,
  MarketEnvironmentResponse,
  OptionCandidate,
} from "./types";

export const PRECOMPUTED_SNAPSHOT_KEY = "precomputed-snapshot-v1";
export const SNAPSHOT_MIN_ABS_DELTA = 0.02;
export const SNAPSHOT_MAX_ABS_DELTA = 0.6;
// Two 30-minute scan intervals plus a few minutes of slack. A snapshot from
// the latest successful scan stays fresh; a missed slot marks it stale.
const REGULAR_SESSION_MAX_AGE_MS = 65 * 60_000;

export type PrecomputedSnapshot = {
  version: 1;
  generatedAt: string;
  expirations: ExpirationOption[];
  expirationSource: "cboe" | "yahoo";
  candidates: OptionCandidate[];
  candidateSource: "cboe" | "yahoo" | "cache";
  quoteTimestamp: string;
  quotesFromStaleCache: boolean;
  scannedSymbols: number;
  scannedSymbolNames: string[];
  totalSymbols: number;
  marketEnvironment: MarketEnvironmentResponse;
};

export function dteFor(date: string, now = Date.now()) {
  return Math.max(0, Math.ceil((new Date(`${date}T20:00:00Z`).getTime() - now) / 86_400_000));
}

export function keepSnapshotCandidate(candidate: OptionCandidate) {
  const absoluteDelta = Math.abs(candidate.delta);
  return absoluteDelta >= SNAPSHOT_MIN_ABS_DELTA
    && absoluteDelta <= SNAPSHOT_MAX_ABS_DELTA
    && isValidOptionContract(candidate)
    && meetsStrategyRequirement(candidate)
    && meetsLiquidityRequirement(candidate, "medium");
}

export function parseCandidateQuery(params: { get(name: string): string | null }): CandidateQuery {
  const requestedAssets = params.get("assets") ?? "all";
  const assets = requestedAssets === "stock" || requestedAssets === "etf" ? requestedAssets : "all";
  return {
    expiration: params.get("expiration") ?? "",
    targetDelta: Number(params.get("delta")) || 0.16,
    instrumentTypes: (assets === "all" ? ["stock", "etf"] : [assets]) as InstrumentType[],
    liquidityLevel: params.get("liquidity") === "high" ? "high" : "medium",
  };
}

export function assembleSnapshot(input: {
  now: Date;
  expirations: ExpirationOption[];
  expirationSource: PrecomputedSnapshot["expirationSource"];
  scan: CandidateResponse;
  marketEnvironment: MarketEnvironmentResponse;
}): PrecomputedSnapshot {
  const candidateSource = input.scan.source === "yahoo" || input.scan.source === "cache" ? input.scan.source : "cboe";
  return {
    version: 1,
    generatedAt: input.now.toISOString(),
    expirations: input.expirations,
    expirationSource: input.expirationSource,
    candidates: input.scan.candidates.filter(keepSnapshotCandidate),
    candidateSource,
    quoteTimestamp: input.scan.quoteTimestamp,
    quotesFromStaleCache: input.scan.source === "cache",
    scannedSymbols: input.scan.scannedSymbols ?? 0,
    scannedSymbolNames: input.scan.scannedSymbolNames ?? [],
    totalSymbols: input.scan.totalSymbols ?? 0,
    marketEnvironment: input.marketEnvironment,
  };
}

export function servedSnapshotIsStale(snapshot: PrecomputedSnapshot, now = new Date()) {
  const generatedAt = new Date(snapshot.generatedAt).getTime();
  const age = now.getTime() - generatedAt;
  const quoteTime = new Date(snapshot.quoteTimestamp).getTime();
  const quoteAge = Number.isFinite(quoteTime) ? now.getTime() - quoteTime : Number.POSITIVE_INFINITY;
  if (getUsMarketSession(now) === "regular" && age > REGULAR_SESSION_MAX_AGE_MS) return true;
  return snapshot.quotesFromStaleCache || quoteAge > 90 * 60_000;
}

function delayedByMinutes(snapshot: PrecomputedSnapshot, now: Date) {
  const quoteTime = new Date(snapshot.quoteTimestamp).getTime();
  if (!Number.isFinite(quoteTime)) return null;
  const age = Math.floor((now.getTime() - quoteTime) / 60_000);
  return snapshot.candidateSource === "yahoo" ? Math.max(0, age) : Math.max(15, age);
}

export function candidatesFromSnapshot(snapshot: PrecomputedSnapshot, query: CandidateQuery, now = new Date()): CandidateResponse {
  const candidates = snapshot.candidates.map((candidate) => ({
    ...candidate,
    dte: dteFor(candidate.expiration, now.getTime()),
  }));
  return {
    candidates: selectCandidatesForQuery(candidates, query),
    quoteTimestamp: snapshot.quoteTimestamp,
    marketSession: "closed",
    delayedByMinutes: delayedByMinutes(snapshot, now),
    source: snapshot.candidateSource,
    isStale: servedSnapshotIsStale(snapshot, now),
    scannedSymbols: snapshot.scannedSymbols,
    scannedSymbolNames: snapshot.scannedSymbolNames,
    totalSymbols: snapshot.totalSymbols,
  };
}

export function expirationsFromSnapshot(snapshot: PrecomputedSnapshot, now = new Date()): ExpirationOption[] {
  return snapshot.expirations
    .map((expiration) => ({ ...expiration, dte: dteFor(expiration.date, now.getTime()) }))
    .filter((expiration) => expiration.dte > 0);
}

export function marketEnvironmentFromSnapshot(snapshot: PrecomputedSnapshot, now = new Date()): MarketEnvironmentResponse {
  return {
    ...snapshot.marketEnvironment,
    events: getUpcomingMarketEvents(60, now),
  };
}

export function fixtureCandidateResponse(query: CandidateQuery): CandidateResponse {
  const candidates = selectCandidatesForQuery(optionFixtures, query);
  return {
    candidates,
    quoteTimestamp: candidates[0]?.quoteTimestamp ?? new Date().toISOString(),
    marketSession: "closed",
    delayedByMinutes: null,
    source: "fixture",
    isStale: true,
    scannedSymbols: 0,
    totalSymbols: 0,
  };
}

export function fixtureExpirationResponse() {
  return { expirations: expiryOptions, source: "fixture" as const };
}

export function fixtureMarketEnvironment(now = new Date()): MarketEnvironmentResponse {
  return {
    snapshots: [],
    regime: "neutral",
    source: "fixture",
    quoteTimestamp: now.toISOString(),
    notes: ["大盘延迟行情暂时不可用，请稍后重试。"],
    indicators: [],
    events: getUpcomingMarketEvents(60, now),
  };
}

export function isPrecomputedSnapshot(value: unknown): value is PrecomputedSnapshot {
  if (!value || typeof value !== "object") return false;
  const snapshot = value as Partial<PrecomputedSnapshot>;
  return snapshot.version === 1 && Array.isArray(snapshot.candidates) && Array.isArray(snapshot.expirations);
}
