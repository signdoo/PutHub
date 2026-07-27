import { NextRequest, NextResponse } from "next/server";
import { closestDeltaPerSymbol, filterLiquidCandidates } from "@/lib/calculations";
import { scanCboeCandidates } from "@/lib/cboe-provider";
import { optionFixtures } from "@/lib/fixtures";
import { scanYahooCandidates } from "@/lib/yahoo-provider";
import type { CandidateQuery, InstrumentType } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const cacheHeaders = {
  "Cache-Control": "public, max-age=60, s-maxage=600, stale-while-revalidate=1800",
};

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const assets = params.get("assets") ?? "all";
  const query: CandidateQuery = {
    expiration: params.get("expiration") ?? "",
    targetDelta: Number(params.get("delta")) || 0.16,
    instrumentTypes: (assets === "all" ? ["stock", "etf"] : [assets]) as InstrumentType[],
    liquidityLevel: params.get("liquidity") === "high" ? "high" : "medium",
  };

  try {
    let response;
    try {
      response = await scanCboeCandidates(query);
    } catch (cboeError) {
      console.warn("Cboe candidate scan failed", cboeError);
      response = await scanYahooCandidates(query);
    }
    const liquid = filterLiquidCandidates(response.candidates, query.liquidityLevel);
    return NextResponse.json(
      { ...response, candidates: closestDeltaPerSymbol(liquid, query.targetDelta) },
      { headers: cacheHeaders },
    );
  } catch (error) {
    console.error("All candidate providers failed", { query, error });
    const scoped = optionFixtures.filter((candidate) =>
      candidate.expiration === query.expiration &&
      query.instrumentTypes.includes(candidate.instrumentType)
    );
    const liquid = filterLiquidCandidates(scoped, query.liquidityLevel);
    return NextResponse.json({
      candidates: closestDeltaPerSymbol(liquid, query.targetDelta),
      quoteTimestamp: liquid[0]?.quoteTimestamp ?? new Date().toISOString(),
      marketSession: "closed",
      delayedByMinutes: null,
      source: "fixture",
      isStale: true,
      scannedSymbols: 0,
      totalSymbols: 0,
    }, {
      headers: { "Cache-Control": "no-store" },
    });
  }
}
