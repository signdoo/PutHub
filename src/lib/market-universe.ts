import type { InstrumentType } from "./types";

export type UniverseItem = {
  symbol: string;
  name: string;
  type: InstrumentType;
};

// Personal-use starter universe: liquid underlyings with actively traded options.
// Keep this explicit so scans remain predictable and Yahoo is not hammered.
export const MARKET_UNIVERSE: UniverseItem[] = [
  ["SPY", "SPDR S&P 500 ETF", "etf"],
  ["QQQ", "Invesco QQQ ETF", "etf"],
  ["IWM", "iShares Russell 2000 ETF", "etf"],
  ["DIA", "SPDR Dow Jones ETF", "etf"],
  ["SMH", "VanEck Semiconductor ETF", "etf"],
  ["GLD", "SPDR Gold Shares", "etf"],
  ["TLT", "iShares 20+ Year Treasury ETF", "etf"],
  ["IBIT", "iShares Bitcoin Trust ETF", "etf"],
  ["AAPL", "Apple", "stock"],
  ["MSFT", "Microsoft", "stock"],
  ["NVDA", "NVIDIA", "stock"],
  ["AMZN", "Amazon", "stock"],
  ["META", "Meta Platforms", "stock"],
  ["GOOGL", "Alphabet", "stock"],
  ["TSLA", "Tesla", "stock"],
  ["AMD", "Advanced Micro Devices", "stock"],
  ["AVGO", "Broadcom", "stock"],
  ["NFLX", "Netflix", "stock"],
  ["JPM", "JPMorgan Chase", "stock"],
  ["COST", "Costco Wholesale", "stock"],
  ["WMT", "Walmart", "stock"],
  ["KO", "Coca-Cola", "stock"],
  ["PLTR", "Palantir", "stock"],
  ["MU", "Micron Technology", "stock"],
  ["SPCX", "SpaceX", "stock"],
].map(([symbol, name, type]) => ({
  symbol,
  name,
  type,
})) as UniverseItem[];

// No longer scanned. Cleanup still matches their old Yahoo keys
// (`puthub:F-2026-12-18`). Full Cboe chains match `puthub:cboe-*` without this.
export const RETIRED_UNIVERSE_SYMBOLS = [
  "XLK", "XLF", "XLE", "XBI", "SLV", "HYG", "EEM", "TQQQ",
  "BAC", "XOM", "CVX", "HD", "DIS", "UNH", "COIN", "MSTR",
  "SOFI", "PYPL", "INTC", "F", "RIVN", "BA", "CAT", "CRM",
  "ORCL", "UBER", "PFE", "SOXL", "SNXX",
] as const;

export function redisCleanupSymbols() {
  return [...new Set([
    ...MARKET_UNIVERSE.map((item) => item.symbol),
    ...RETIRED_UNIVERSE_SYMBOLS,
  ])];
}
