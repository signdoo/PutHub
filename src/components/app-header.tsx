"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";

export function AppHeader({ active }: { active: "sell-put" | "market" | "about" }) {
  const [theme, setTheme] = useState<"dark" | "light">("dark");

  useEffect(() => {
    setTheme(document.documentElement.dataset.theme === "light" ? "light" : "dark");
  }, []);

  const toggleTheme = () => {
    const next = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    window.localStorage.setItem("puthub-theme", next);
    setTheme(next);
  };

  return (
    <header className="topbar">
      <Link className="brand" href="/" aria-label="PutHub 首页">
        <span className="brand-mark"><i /><i /><i /><i /></span>
        <span>Put<span>Hub</span></span>
      </Link>
      <nav aria-label="主导航">
        <Link className={`nav-item ${active === "sell-put" ? "active" : ""}`} href="/">机会筛选</Link>
        <Link className={`nav-item ${active === "market" ? "active" : ""}`} href="/market">市场环境</Link>
      </nav>
      <div className="topbar-actions">
        <Link className={`about-nav ${active === "about" ? "active" : ""}`} href="/about">关于</Link>
        <button className="theme-toggle" onClick={toggleTheme} aria-label={theme === "dark" ? "切换到亮色模式" : "切换到暗色模式"} title={theme === "dark" ? "亮色模式" : "暗色模式"}>
          {theme === "dark" ? (
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.42 1.42M17.65 17.65l1.42 1.42M2 12h2M20 12h2M4.93 19.07l1.42-1.42M17.65 6.35l1.42-1.42" /></svg>
          ) : (
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.2 15.4A8 8 0 0 1 8.6 3.8 8.5 8.5 0 1 0 20.2 15.4Z" /></svg>
          )}
        </button>
      </div>
    </header>
  );
}
