import { NextRequest, NextResponse } from "next/server";
import { selectCandidatesForQuery } from "@/lib/calculations";
import { scanCboeCandidates } from "@/lib/cboe-provider";
import { optionFixtures } from "@/lib/fixtures";
import { MARKET_UNIVERSE } from "@/lib/market-universe";
import { scanYahooCandidates } from "@/lib/yahoo-provider";
import type { CandidateQuery, CandidateResponse, InstrumentType } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const cacheHeaders = {
  "Cache-Control": "public, max-age=60, s-maxage=300, stale-while-revalidate=900",
};

function mergeCandidateResponses(primary: CandidateResponse, secondary: CandidateResponse): CandidateResponse {
  const candidates = new Map(secondary.candidates.map((candidate) => [candidate.id, candidate]));
  primary.candidates.forEach((candidate) => candidates.set(candidate.id, candidate));
  const scannedSymbolNames = [...new Set([
    ...(primary.scannedSymbolNames ?? []),
    ...(secondary.scannedSymbolNames ?? []),
  ])];
  return {
    ...primary,
    candidates: [...candidates.values()],
    quoteTimestamp: [primary.quoteTimestamp, secondary.quoteTimestamp].filter(Boolean).sort().at(-1) ?? "",
    delayedByMinutes: Math.max(primary.delayedByMinutes ?? 0, secondary.delayedByMinutes ?? 0),
    isStale: primary.isStale || secondary.isStale,
    scannedSymbols: scannedSymbolNames.length,
    scannedSymbolNames,
    totalSymbols: Math.max(primary.totalSymbols ?? 0, scannedSymbolNames.length),
  };
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const requestedAssets = params.get("assets") ?? "all";
  const assets = requestedAssets === "stock" || requestedAssets === "etf" ? requestedAssets : "all";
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
      const expectedSymbols = MARKET_UNIVERSE
        .filter((item) => query.instrumentTypes.includes(item.type))
        .map((item) => item.symbol);
      const completed = new Set(response.scannedSymbolNames ?? []);
      const missingSymbols = expectedSymbols.filter((symbol) => !completed.has(symbol));
      if (missingSymbols.length) {
        try {
          response = mergeCandidateResponses(response, await scanYahooCandidates(query, missingSymbols));
          response.totalSymbols = expectedSymbols.length;
        } catch (supplementError) {
          console.warn("Yahoo candidate supplement failed", { missingSymbols, supplementError });
        }
      }
    } catch (cboeError) {
      console.warn("Cboe candidate scan failed", cboeError);
      response = await scanYahooCandidates(query);
    }
    return NextResponse.json(
      { ...response, candidates: selectCandidatesForQuery(response.candidates, query) },
      { headers: cacheHeaders },
    );
  } catch (error) {
    console.error("All candidate providers failed", { query, error });
    const candidates = selectCandidatesForQuery(optionFixtures, query);
    return NextResponse.json({
      candidates,
      quoteTimestamp: candidates[0]?.quoteTimestamp ?? new Date().toISOString(),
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
