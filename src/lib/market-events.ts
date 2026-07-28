import type { MarketEvent } from "./types";

// Curated from the official Federal Reserve, BLS, and BEA 2026 release
// calendars. Keep this schedule centralized so UI components never carry
// event dates directly.
const scheduledEvents: MarketEvent[] = [
  { id: "fomc-2026-07", date: "2026-07-29", timeEt: "14:00", name: "FOMC 利率决议", category: "fomc", impact: "high", description: "利率声明与主席新闻发布会，可能显著放大指数与波动率波动。" },
  { id: "gdp-2026-q2-advance", date: "2026-07-30", timeEt: "08:30", name: "美国二季度 GDP 初值", category: "gdp", impact: "high", description: "经济增长初值，可能影响利率预期和周期股表现。" },
  { id: "nfp-2026-07", date: "2026-08-07", timeEt: "08:30", name: "美国非农就业", category: "employment", impact: "high", description: "就业、失业率与薪资数据，通常会影响利率和风险偏好。" },
  { id: "cpi-2026-07", date: "2026-08-12", timeEt: "08:30", name: "美国 CPI", category: "inflation", impact: "high", description: "核心通胀与整体通胀数据，可能改变降息或加息预期。" },
  { id: "ppi-2026-07", date: "2026-08-13", timeEt: "08:30", name: "美国 PPI", category: "inflation", impact: "medium", description: "生产端通胀数据，用于补充判断价格压力。" },
  { id: "gdp-2026-q2-second", date: "2026-08-26", timeEt: "08:30", name: "美国二季度 GDP 修正值", category: "gdp", impact: "medium", description: "GDP 第二次估计及企业利润数据。" },
  { id: "pce-2026-07", date: "2026-08-26", timeEt: "08:30", name: "美国 PCE 通胀", category: "inflation", impact: "high", description: "美联储重点关注的通胀指标。" },
  { id: "nfp-2026-08", date: "2026-09-04", timeEt: "08:30", name: "美国非农就业", category: "employment", impact: "high", description: "就业、失业率与薪资数据，通常会影响利率和风险偏好。" },
  { id: "fomc-2026-09", date: "2026-09-16", timeEt: "14:00", name: "FOMC 利率决议", category: "fomc", impact: "high", description: "包含经济预测与点阵图，属于高影响政策事件。" },
  { id: "fomc-2026-10", date: "2026-10-28", timeEt: "14:00", name: "FOMC 利率决议", category: "fomc", impact: "high", description: "利率声明与主席新闻发布会。" },
  { id: "gdp-2026-q3-advance", date: "2026-10-29", timeEt: "08:30", name: "美国三季度 GDP 初值", category: "gdp", impact: "high", description: "经济增长初值，可能影响利率预期和周期股表现。" },
  { id: "fomc-2026-12", date: "2026-12-09", timeEt: "14:00", name: "FOMC 利率决议", category: "fomc", impact: "high", description: "包含经济预测与点阵图，属于高影响政策事件。" },
];

const dateOnly = (value: Date) => value.toISOString().slice(0, 10);

export function getUpcomingMarketEvents(days = 60, now = new Date()): MarketEvent[] {
  const start = dateOnly(now);
  const end = dateOnly(new Date(now.getTime() + days * 86_400_000));
  return scheduledEvents.filter((event) => event.date >= start && event.date <= end);
}

export function getMarketEventsBetween(start: string, end: string): MarketEvent[] {
  return scheduledEvents.filter((event) => event.date >= start && event.date <= end);
}

