import { NextRequest, NextResponse } from "next/server";
import { cacheHeaders, candidateCacheControl, uncachedHeaders } from "@/lib/http-cache";
import { candidatesFromSnapshot, fixtureCandidateResponse, parseCandidateQuery } from "@/lib/precomputed-snapshot";
import { readPrecomputedSnapshot } from "@/lib/precomputed-store";

export const dynamic = "force-dynamic";
export const maxDuration = 10;

export async function GET(request: NextRequest) {
  const query = parseCandidateQuery(request.nextUrl.searchParams);
  try {
    const snapshot = await readPrecomputedSnapshot();
    if (snapshot) {
      return NextResponse.json(candidatesFromSnapshot(snapshot, query), { headers: cacheHeaders(candidateCacheControl) });
    }
    if (process.env.PUTHUB_ALLOW_LIVE_SCAN === "1") {
      const { scanLiveCandidates } = await import("@/lib/live-market");
      const { selectCandidatesForQuery } = await import("@/lib/calculations");
      const response = await scanLiveCandidates(query);
      return NextResponse.json(
        { ...response, candidates: selectCandidatesForQuery(response.candidates, query) },
        { headers: cacheHeaders(candidateCacheControl) },
      );
    }
    return NextResponse.json(fixtureCandidateResponse(query), { headers: uncachedHeaders });
  } catch (error) {
    console.error("Candidate request failed", { query, error });
    return NextResponse.json(fixtureCandidateResponse(query), { headers: uncachedHeaders });
  }
}
