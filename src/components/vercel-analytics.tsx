"use client";

import { useEffect, useState } from "react";

type AnalyticsComponent = typeof import("@vercel/analytics/next").Analytics;

export function VercelAnalytics() {
  const [Analytics, setAnalytics] = useState<AnalyticsComponent | null>(null);

  useEffect(() => {
    if (!process.env.NEXT_PUBLIC_VERCEL_ENV) return;
    let active = true;
    void import("@vercel/analytics/next").then((mod) => {
      if (active) setAnalytics(() => mod.Analytics);
    });
    return () => {
      active = false;
    };
  }, []);

  if (!Analytics) return null;
  return <Analytics />;
}
