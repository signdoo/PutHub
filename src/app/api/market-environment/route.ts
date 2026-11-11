import { NextResponse } from "next/server";
import { cacheHeaders, marketCacheControl, uncachedHeaders } from "@/lib/http-cache";
import { fixtureMarketEnvironment, marketEnvironmentFromSnapshot } from "@/lib/precomputed-snapshot";
import { readPrecomputedSnapshot } from "@/lib/precomputed-store";

export const dynamic = "force-dynamic";
export const maxDuration = 10;

export async function GET() {
  try {
    const snapshot = await readPrecomputedSnapshot();
    if (snapshot) {
      return NextResponse.json(marketEnvironmentFromSnapshot(snapshot), { headers: cacheHeaders(marketCacheControl) });
    }
    if (process.env.PUTHUB_ALLOW_LIVE_SCAN === "1") {
      const { loadLiveMarketEnvironment } = await import("@/lib/live-market");
      const { getUpcomingMarketEvents } = await import("@/lib/market-events");
      const response = await loadLiveMarketEnvironment();
      return NextResponse.json(
        { ...response, events: getUpcomingMarketEvents(60) },
        { headers: cacheHeaders(marketCacheControl) },
      );
    }
    return NextResponse.json(fixtureMarketEnvironment(), { headers: uncachedHeaders });
  } catch (error) {
    console.error("Market environment request failed", error);
    return NextResponse.json(fixtureMarketEnvironment(), { headers: uncachedHeaders });
  }
}
