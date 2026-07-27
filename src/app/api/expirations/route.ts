import { NextResponse } from "next/server";
import { expiryOptions } from "@/lib/fixtures";
import { getCboeExpirations } from "@/lib/cboe-provider";
import { getYahooExpirations } from "@/lib/yahoo-provider";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const cacheHeaders = {
  "Cache-Control": "public, max-age=300, s-maxage=3600, stale-while-revalidate=21600",
};

export async function GET() {
  try {
    return NextResponse.json({ expirations: await getCboeExpirations(), source: "cboe" }, { headers: cacheHeaders });
  } catch (cboeError) {
    console.warn("Cboe expirations failed", cboeError);
    try {
      return NextResponse.json({ expirations: await getYahooExpirations(), source: "yahoo" }, { headers: cacheHeaders });
    } catch (yahooError) {
      console.error("All expiration providers failed", { cboeError, yahooError });
      return NextResponse.json(
        { expirations: expiryOptions, source: "fixture" },
        { headers: { "Cache-Control": "no-store" } },
      );
    }
  }
}
