import { NextResponse } from "next/server";
import { expiryOptions } from "@/lib/fixtures";
import { getCboeExpirations } from "@/lib/cboe-provider";
import { getYahooExpirations } from "@/lib/yahoo-provider";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json({ expirations: await getCboeExpirations(), source: "cboe" });
  } catch {
    try {
    return NextResponse.json({ expirations: await getYahooExpirations(), source: "yahoo" });
    } catch {
      return NextResponse.json({ expirations: expiryOptions, source: "fixture" });
    }
  }
}
