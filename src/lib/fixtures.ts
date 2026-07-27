import type { OptionCandidate } from "./types";

const quoteTimestamp = "2025-05-29T15:45:12-04:00";
const expirations = [
  { date: "2025-06-07", dte: 9, type: "weekly", typeLabel: "周" },
  { date: "2025-06-14", dte: 16, type: "weekly", typeLabel: "周" },
  { date: "2025-06-21", dte: 23, type: "monthly", typeLabel: "月" },
  { date: "2025-06-28", dte: 30, type: "quarterly", typeLabel: "季" },
  { date: "2025-07-05", dte: 37, type: "weekly", typeLabel: "周" },
] as const;

const stocks = [
  ["SPY", "SPDR S&P 500 ETF", "etf", 520.41, 520, 1.92, 1.96, 81245, 128743, 42, null],
  ["AAPL", "Apple", "stock", 182.5, 180, 2.15, 2.21, 65432, 112388, 44, null],
  ["SOFI", "SoFi", "stock", 7.32, 6, 0.2, 0.21, 12345, 45612, 55, "2025-06-15"],
  ["NVDA", "Nvidia", "stock", 680.75, 650, 8.5, 8.8, 156321, 234567, 63, "2025-06-18"],
  ["F", "Ford", "stock", 12.45, 11, 0.38, 0.39, 25678, 67891, 48, null],
  ["QQQ", "Invesco QQQ ETF", "etf", 455.21, 450, 1.48, 1.51, 93214, 210987, 38, null],
  ["PLTR", "Palantir", "stock", 25.8, 22, 0.58, 0.62, 18754, 76543, 71, "2025-06-10"],
  ["COIN", "Coinbase", "stock", 224.3, 195, 4.3, 4.55, 12543, 65432, 68, null],
  ["AMD", "AMD", "stock", 154.7, 140, 2.85, 2.95, 44321, 113402, 57, "2025-06-20"],
  ["MSTR", "MicroStrategy", "stock", 1460, 1260, 28.5, 30.2, 8965, 34122, 79, null],
  ["RIVN", "Rivian", "stock", 12.6, 10, 0.24, 0.26, 14021, 55431, 66, null],
  ["LCID", "Lucid", "stock", 3.1, 2.5, 0.08, 0.09, 6543, 32154, 72, null],
  ["X", "United States Steel", "stock", 36.8, 32, 0.62, 0.66, 4578, 12987, 46, "2025-06-12"],
  ["INTC", "Intel", "stock", 31.4, 28, 0.33, 0.35, 22134, 78432, 39, null],
  ["META", "Meta", "stock", 477.2, 430, 5.8, 6.0, 36543, 98765, 49, null],
  ["VZ", "Verizon", "stock", 40.8, 36, 0.48, 0.51, 15432, 67854, 33, "2025-06-16"],
  ["IWM", "iShares Russell 2000 ETF", "etf", 205.4, 185, 1.05, 1.09, 57432, 145876, 45, null],
  ["TLT", "iShares 20+ Year Treasury ETF", "etf", 92.6, 83, 0.41, 0.43, 43254, 201452, 29, null],
  ["GLD", "SPDR Gold Shares", "etf", 214.3, 190, 0.92, 0.96, 52345, 167843, 35, null],
  ["TSLA", "Tesla", "stock", 166.88, 150, 2.72, 2.84, 89765, 145334, 60, "2025-06-17"],
] as const;

export const optionFixtures: OptionCandidate[] = expirations.flatMap((expiration, expiryIndex) =>
  stocks.flatMap((stock, stockIndex) => {
    const [symbol, companyName, instrumentType, spot, baseStrike, baseBid, baseAsk, volume, oi, ivRank, earnings] = stock;
    return [-0.14, -0.16, -0.18].map((delta, deltaIndex) => {
      const timeFactor = 0.72 + expiryIndex * 0.14;
      const deltaFactor = 0.78 + deltaIndex * 0.22;
      const strikeStep = spot > 400 ? 5 : spot > 50 ? 2.5 : 0.5;
      const strike = Number((baseStrike + (deltaIndex - 1) * strikeStep).toFixed(2));
      const bid = Number((baseBid * timeFactor * deltaFactor).toFixed(2));
      const ask = Number((baseAsk * timeFactor * deltaFactor).toFixed(2));
      return {
        id: `${symbol}-${expiration.date}-${strike}`,
        symbol,
        companyName,
        instrumentType: instrumentType as "stock" | "etf",
        spotPrice: spot,
        expiration: expiration.date,
        dte: expiration.dte,
        strike,
        bid,
        ask,
        delta,
        volume: Math.round(volume * (0.8 + expiryIndex * 0.05)),
        openInterest: Math.round(oi * (0.9 + expiryIndex * 0.04)),
        ivRank,
        impliedVolatility: ivRank / 100 + 0.18,
        historicalVolatility: ivRank / 120 + 0.13,
        gamma: Number((0.003 + stockIndex * 0.0003).toFixed(4)),
        vega: Number((0.08 + stockIndex * 0.006).toFixed(3)),
        theta: Number((-0.025 - stockIndex * 0.002).toFixed(3)),
        rho: Number((-0.01 - stockIndex * 0.001).toFixed(3)),
        earningsDate: earnings,
        quoteTimestamp,
      };
    });
  })
);

export const expiryOptions = expirations;
