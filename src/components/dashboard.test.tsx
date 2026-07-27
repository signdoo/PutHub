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
    { date: "2026-08-07", dte: 11, type: "weekly", typeLabel: "周" },
    { date: "2026-08-21", dte: 25, type: "monthly", typeLabel: "月" },
    { date: "2026-09-18", dte: 53, type: "quarterly", typeLabel: "季" },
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
    expect(screen.getByText("Gamma")).toBeInTheDocument();
    expect(screen.getByText("IV / HV")).toBeInTheDocument();
  });

});
