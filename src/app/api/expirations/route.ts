import { NextResponse } from "next/server";
import { cacheHeaders, expirationCacheControl, uncachedHeaders } from "@/lib/http-cache";
import { expirationsFromSnapshot, fixtureExpirationResponse } from "@/lib/precomputed-snapshot";
import { readPrecomputedSnapshot } from "@/lib/precomputed-store";

export const dynamic = "force-dynamic";
export const maxDuration = 10;

export async function GET() {
  try {
    const snapshot = await readPrecomputedSnapshot();
    if (snapshot) {
      return NextResponse.json(
        { expirations: expirationsFromSnapshot(snapshot), source: snapshot.expirationSource },
        { headers: cacheHeaders(expirationCacheControl) },
      );
    }
    if (process.env.PUTHUB_ALLOW_LIVE_SCAN === "1") {
      const { loadLiveExpirations } = await import("@/lib/live-market");
      const result = await loadLiveExpirations();
      return NextResponse.json(result, { headers: cacheHeaders(expirationCacheControl) });
    }
    return NextResponse.json(fixtureExpirationResponse(), { headers: uncachedHeaders });
  } catch (error) {
    console.error("Expiration request failed", error);
    return NextResponse.json(fixtureExpirationResponse(), { headers: uncachedHeaders });
  }
}
