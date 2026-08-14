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
  ["XLK", "Technology Select Sector SPDR", "etf"],
  ["XLF", "Financial Select Sector SPDR", "etf"],
  ["XLE", "Energy Select Sector SPDR", "etf"],
  ["SMH", "VanEck Semiconductor ETF", "etf"],
  ["XBI", "SPDR S&P Biotech ETF", "etf"],
  ["GLD", "SPDR Gold Shares", "etf"],
  ["SLV", "iShares Silver Trust", "etf"],
  ["TLT", "iShares 20+ Year Treasury ETF", "etf"],
  ["HYG", "iShares iBoxx High Yield Corporate Bond ETF", "etf"],
  ["EEM", "iShares MSCI Emerging Markets ETF", "etf"],
  ["IBIT", "iShares Bitcoin Trust ETF", "etf"],
  ["TQQQ", "ProShares UltraPro QQQ", "etf"],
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
  ["BAC", "Bank of America", "stock"],
  ["XOM", "Exxon Mobil", "stock"],
  ["CVX", "Chevron", "stock"],
  ["WMT", "Walmart", "stock"],
  ["COST", "Costco Wholesale", "stock"],
  ["HD", "Home Depot", "stock"],
  ["DIS", "Walt Disney", "stock"],
  ["KO", "Coca-Cola", "stock"],
  ["UNH", "UnitedHealth Group", "stock"],
  ["PLTR", "Palantir", "stock"],
  ["COIN", "Coinbase", "stock"],
  ["MSTR", "Strategy", "stock"],
  ["SOFI", "SoFi Technologies", "stock"],
  ["PYPL", "PayPal", "stock"],
  ["INTC", "Intel", "stock"],
  ["MU", "Micron Technology", "stock"],
  ["F", "Ford", "stock"],
  ["RIVN", "Rivian", "stock"],
  ["BA", "Boeing", "stock"],
  ["CAT", "Caterpillar", "stock"],
  ["CRM", "Salesforce", "stock"],
  ["ORCL", "Oracle", "stock"],
  ["UBER", "Uber Technologies", "stock"],
  ["PFE", "Pfizer", "stock"],
  ["SPCX", "SpaceX", "stock"],
].map(([symbol, name, type]) => ({
  symbol,
  name,
  type,
})) as UniverseItem[];
