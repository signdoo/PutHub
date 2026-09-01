import type { Metadata } from "next";
import React from "react";
import { AppHeader } from "@/components/app-header";

export const metadata: Metadata = {
  title: "关于 PutHub",
  description: "PutHub 专注于 Sell Put 机会筛选，帮助你快速缩小候选并比较收益、下行缓冲与成交质量。",
};

export default function AboutPage() {
  return (
    <main className="app-shell about-shell">
      <AppHeader active="about" />

      <article className="about-page">
        <header className="about-intro">
          <p>PutHub 专注于卖出看跌期权（Sell Put）机会筛选，帮助你按到期日、目标 Delta、资产范围和流动性快速缩小候选，并集中比较收益、下行缓冲与成交质量。</p>
        </header>

        <section className="about-section about-contact">
          <h2>联系</h2>
          <p>如果有任何想法或建议，欢迎联系微信「<strong>sigdoo</strong>」。</p>
        </section>

        <section className="about-section">
          <h2>风险提示</h2>
          <p>PutHub 不构成投资建议。实际价格、保证金和成交结果请以券商数据为准。</p>
        </section>
      </article>
    </main>
  );
}
