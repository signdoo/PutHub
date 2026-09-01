import React from "react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import AboutPage from "./page";

describe("AboutPage", () => {
  it("presents the content maintained in docs/about.md", () => {
    render(<AboutPage />);

    expect(screen.queryByRole("heading", { level: 1 })).not.toBeInTheDocument();
    expect(screen.getByText(/专注于卖出看跌期权（Sell Put）机会筛选/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "联系" })).toBeInTheDocument();
    expect(screen.getByText(/欢迎联系微信/)).toHaveTextContent("sigdoo");
    expect(screen.getByRole("heading", { name: "风险提示" })).toBeInTheDocument();
    expect(screen.getByText(/PutHub 不构成投资建议/)).toBeInTheDocument();
    expect(screen.queryByText("前往 GitHub Issues ↗")).not.toBeInTheDocument();
  });
});
