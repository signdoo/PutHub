export type InstrumentType = "stock" | "etf";
export type LiquidityLevel = "medium" | "high";

export type OptionCandidate = {
  id: string;
  symbol: string;
  companyName: string;
  instrumentType: InstrumentType;
  spotPrice: number;
  expiration: string;
  dte: number;
  strike: number;
  bid: number;
  ask: number;
  delta: number;
  volume: number;
  openInterest: number;
  ivRank: number | null;
  impliedVolatility: number | null;
  historicalVolatility: number | null;
  gamma: number | null;
  vega: number | null;
  theta: number | null;
  rho: number | null;
  earningsDate: string | null;
  dividendDate?: string | null;
  quoteTimestamp: string;
};

export type MarketEvent = {
  id: string;
  date: string;
  timeEt: string;
  name: string;
  category: "fomc" | "inflation" | "employment" | "gdp";
  impact: "high" | "medium";
  description: string;
};

export type CandidateEventRisk = {
  id: string;
  date: string;
  label: string;
  type: "earnings" | "dividend" | "macro";
  impact: "high" | "medium";
};

export type CandidateQuery = {
  expiration: string;
  targetDelta: number;
  instrumentTypes: InstrumentType[];
  liquidityLevel: LiquidityLevel;
};

export type CandidateResponse = {
  candidates: OptionCandidate[];
  quoteTimestamp: string;
  marketSession: "pre" | "regular" | "post" | "closed";
  delayedByMinutes: number | null;
  source: "cboe" | "yahoo" | "cache" | "fixture";
  isStale: boolean;
  scannedSymbols?: number;
  scannedSymbolNames?: string[];
  totalSymbols?: number;
};

export type ExpirationOption = {
  date: string;
  dte: number;
  type: "weekly" | "monthly" | "quarterly";
  typeLabel: "W" | "M" | "Q";
};

export type MarketSnapshot = {
  symbol: string;
  name: string;
  price: number;
  changePercent: number;
  iv30: number | null;
  quoteTimestamp: string;
};

export type VixChanges = {
  daily: number | null;
  weekly: number | null;
  monthly: number | null;
};

export type MarketEnvironmentResponse = {
  snapshots: MarketSnapshot[];
  regime: "risk-on" | "neutral" | "risk-off";
  source: "cboe" | "yahoo" | "cache" | "fixture";
  quoteTimestamp: string;
  notes: string[];
  indicators: MarketIndicator[];
  events: MarketEvent[];
  vixChanges?: VixChanges;
};

export type MarketIndicator = {
  id: string;
  category: "risk" | "trend" | "liquidity" | "valuation";
  name: string;
  value: string;
  status: string;
  tone: "good" | "cool" | "warn" | "danger" | "muted";
  description: string;
  asOf: string;
};

export type ScoreBreakdown = {
  yieldEfficiency: number;
  downsideBuffer: number;
  liquidity: number;
  instrumentQuality: number;
  eventSafety: number;
  total: number;
};

export type EnrichedCandidate = OptionCandidate & {
  breakeven: number;
  collateral: number;
  downsideBuffer: number;
  annualizedReturn: number;
  relativeSpread: number;
  ivHvRatio: number | null;
  crossesEarnings: boolean;
  eventRisks: CandidateEventRisk[];
  score: ScoreBreakdown;
};
