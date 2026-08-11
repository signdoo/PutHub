import { NextResponse } from "next/server";
import { getCboeUnderlyingSnapshot } from "@/lib/cboe-provider";
import { getMarketIndicators, getVixChanges } from "@/lib/market-indicators";
import { getYahooUnderlyingSnapshot } from "@/lib/yahoo-provider";
import { getUpcomingMarketEvents } from "@/lib/market-events";
import type { MarketEnvironmentResponse, MarketSnapshot } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 45;

const cacheHeaders = {
  "Cache-Control": "public, max-age=60, s-maxage=300, stale-while-revalidate=900",
};

const names: Record<string, string> = {
  SPY: "标普 500",
  QQQ: "纳斯达克 100",
  IWM: "罗素 2000",
  VIX: "恐慌指数",
};

export async function GET() {
  try {
    const [settledSnapshots, indicators] = await Promise.all([
      Promise.allSettled(["SPY", "QQQ", "IWM", "VIX"].map(async (symbol) => {
        try {
          return { ...(await getCboeUnderlyingSnapshot(symbol)), provider: "cboe" as const };
        } catch (cboeError) {
          console.warn(`Cboe snapshot failed for ${symbol}; trying Yahoo`, cboeError);
          return { ...(await getYahooUnderlyingSnapshot(symbol)), provider: "yahoo" as const };
        }
      })),
      getMarketIndicators().catch((error) => {
        console.warn("Market indicators failed", error);
        return [];
      }),
    ]);
    const results = settledSnapshots.flatMap((result) => result.status === "fulfilled" ? [result.value] : []);
    if (!results.length) throw new Error("All market snapshot providers failed");
    const snapshots: MarketSnapshot[] = results.map((item) => ({ ...item, name: names[item.symbol] }));
    const vixSnapshot = snapshots.find((item) => item.symbol === "VIX");
    const vix = vixSnapshot?.price ?? 20;
    const vixChanges = vixSnapshot
      ? await getVixChanges(vixSnapshot.price, vixSnapshot.changePercent, vixSnapshot.quoteTimestamp).catch(() => undefined)
      : undefined;
    const positiveBreadth = snapshots.filter((item) => item.symbol !== "VIX" && item.changePercent > 0).length;
    const regime = vix >= 25 || positiveBreadth === 0 ? "risk-off" : vix < 18 && positiveBreadth >= 2 ? "risk-on" : "neutral";
    const notes = [
      vix >= 25 ? "VIX 处于高位，Sell Put 应提高缓冲并降低仓位。" : vix < 18 ? "VIX 偏低，权利金溢价可能有限。" : "VIX 处于中性区间。",
      positiveBreadth >= 2 ? "主要指数多数上涨，短期风险偏好较稳定。" : "主要指数表现偏弱，注意系统性回撤。",
    ];
    const response: MarketEnvironmentResponse = {
      snapshots,
      regime,
      source: results.some((item) => item.fromStaleCache) ? "cache" : results.some((item) => item.provider === "yahoo") ? "yahoo" : "cboe",
      quoteTimestamp: snapshots.map((item) => item.quoteTimestamp).sort().at(-1) ?? new Date().toISOString(),
      notes,
      indicators,
      events: getUpcomingMarketEvents(60),
      vixChanges,
    };
    return NextResponse.json(response, { headers: cacheHeaders });
  } catch (error) {
    console.error("Market environment providers failed", error);
    const response: MarketEnvironmentResponse = {
      snapshots: [],
      regime: "neutral",
      source: "fixture",
      quoteTimestamp: new Date().toISOString(),
      notes: ["大盘延迟行情暂时不可用，请稍后重试。"],
      indicators: [],
      events: getUpcomingMarketEvents(60),
    };
    return NextResponse.json(response, { headers: { "Cache-Control": "no-store" } });
  }
}
