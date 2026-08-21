import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Dashboard, resolveInitialExpiration } from "./dashboard";

class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}
global.ResizeObserver = ResizeObserverMock;

describe("Dashboard", () => {
  const expirations = [
    { date: "2026-08-07", dte: 11, type: "weekly", typeLabel: "W" },
    { date: "2026-08-21", dte: 25, type: "monthly", typeLabel: "M" },
    { date: "2026-09-18", dte: 53, type: "quarterly", typeLabel: "Q" },
  ] as const;

  it("defaults to the nearest monthly expiration", () => {
    expect(resolveInitialExpiration([...expirations], null, null, null)).toEqual({
      expiryType: "all",
      expiration: "2026-08-21",
    });
  });

  it("prefers a valid URL expiration over the saved preference", () => {
    expect(resolveInitialExpiration([...expirations], "2026-09-18", "all", {
      expiration: "2026-08-07",
      expiryType: "weekly",
    })).toEqual({ expiryType: "all", expiration: "2026-09-18" });
  });

  it("restores a valid saved expiration and ignores an expired one", () => {
    expect(resolveInitialExpiration([...expirations], null, null, {
      expiration: "2026-08-07",
      expiryType: "weekly",
    })).toEqual({ expiryType: "weekly", expiration: "2026-08-07" });
    expect(resolveInitialExpiration([...expirations], null, null, {
      expiration: "2026-07-17",
      expiryType: "weekly",
    })).toEqual({ expiryType: "all", expiration: "2026-08-21" });
  });

  it("renders candidates and professional metrics in the table", async () => {
    render(<Dashboard />);
    await waitFor(() => expect(screen.getAllByText("SPY").length).toBeGreaterThan(0));
    expect(screen.getByText("机会分布")).toBeInTheDocument();
    expect(screen.getByText("候选合约")).toBeInTheDocument();
    expect(screen.getAllByText("Gamma")).toHaveLength(2);
    expect(screen.getAllByText("IV")).toHaveLength(2);
    expect(screen.getAllByText("HV")).toHaveLength(2);
    expect(screen.getByRole("group", { name: "到期类型" })).toHaveTextContent("全部WMQ");
    expect(screen.getByRole("group", { name: "目标 Delta" })).toHaveTextContent("0.120.160.20");
    expect(screen.getByTitle("接受 |Delta| 0.11–0.21")).toHaveTextContent("0.16");
    expect(screen.getByRole("group", { name: "资产范围" })).toHaveTextContent("全部个股ETF");
    expect(screen.getByRole("group", { name: "流动性要求" })).toHaveTextContent("标准严格");
    expect(screen.getByRole("button", { name: /^标准：/ })).toHaveAttribute("aria-pressed", "true");
  });

});
