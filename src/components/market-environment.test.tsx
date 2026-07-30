import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MarketEnvironment } from "./market-environment";

describe("MarketEnvironment", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("renders index snapshots and the sell put regime", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      json: async () => ({
        snapshots: [{ symbol: "SPY", name: "标普 500", price: 600, changePercent: 0.5, iv30: 18, quoteTimestamp: "2026-07-24T00:00:00Z" }],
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
    expect(screen.getByText("主要指数与波动率支持较正常的风险偏好。")).toBeInTheDocument();
    expect(screen.getByText("大盘趋势")).toBeInTheDocument();
    expect(screen.getByText("重要事件日历")).toBeInTheDocument();
    expect(screen.getByText("FOMC 利率决议")).toBeInTheDocument();
  });
});
