import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MarketEnvironment } from "./market-environment";

describe("MarketEnvironment", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("renders index snapshots and the sell put regime", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      json: async () => ({
        snapshots: [
          { symbol: "SPY", name: "标普 500", price: 600, changePercent: 0.5, iv30: 18, quoteTimestamp: "2026-07-24T00:00:00Z" },
          { symbol: "VIX", name: "恐慌指数", price: 18.6, changePercent: 7.2, iv30: null, quoteTimestamp: "2026-07-24T00:00:00Z" },
        ],
        vixChanges: { daily: 7.2, weekly: -3.1, monthly: 5.4 },
        regime: "risk-on",
        source: "cboe",
        quoteTimestamp: "2026-07-24T00:00:00Z",
        notes: ["主要指数多数上涨。"],
        indicators: [],
        events: [{
          id: "fomc-test",
          date: "2026-07-29",
          timeEt: "14:00",
          name: "FOMC 利率决议",
          category: "fomc",
          impact: "high",
          description: "测试事件",
        }],
      }),
    }));
    render(<MarketEnvironment />);
    await waitFor(() => expect(screen.getByText("600.00")).toBeInTheDocument());
    expect(screen.getByLabelText("VIX 当前区间：常态")).toBeInTheDocument();
    expect(screen.getByText("↑ 7.2%")).toBeInTheDocument();
    expect(screen.getByText("市场趋势")).toBeInTheDocument();
    expect(screen.getByText("重要事件")).toBeInTheDocument();
    expect(screen.getAllByText("FOMC 利率决议")).toHaveLength(2);
  });
});
