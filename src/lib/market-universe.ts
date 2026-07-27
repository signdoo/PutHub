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
  ["GLD", "SPDR Gold Shares", "etf"],
  ["TLT", "iShares 20+ Year Treasury ETF", "etf"],
  ["XLF", "Financial Select Sector SPDR", "etf"],
  ["XLK", "Technology Select Sector SPDR", "etf"],
  ["AAPL", "Apple", "stock"],
  ["MSFT", "Microsoft", "stock"],
  ["NVDA", "NVIDIA", "stock"],
  ["AMZN", "Amazon", "stock"],
  ["META", "Meta Platforms", "stock"],
  ["GOOGL", "Alphabet", "stock"],
  ["TSLA", "Tesla", "stock"],
  ["AMD", "Advanced Micro Devices", "stock"],
  ["NFLX", "Netflix", "stock"],
  ["AVGO", "Broadcom", "stock"],
  ["PLTR", "Palantir", "stock"],
  ["COIN", "Coinbase", "stock"],
  ["MSTR", "Strategy", "stock"],
  ["SOFI", "SoFi Technologies", "stock"],
  ["F", "Ford", "stock"],
  ["INTC", "Intel", "stock"],
  ["RIVN", "Rivian", "stock"],
].map(([symbol, name, type]) => ({
  symbol,
  name,
  type,
})) as UniverseItem[];
