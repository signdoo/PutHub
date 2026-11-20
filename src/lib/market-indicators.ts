import "server-only";

import { cboeFetch } from "./cboe-provider";
import { memoizeProviderCall } from "./provider-memo";
import { readCache, writeCache, type CacheAccessOptions } from "./server-cache";
import type { MarketIndicator, VixChanges } from "./types";

type Point = { date: string; value: number };

function parseCsv(text: string): Point[] {
  return text.trim().split(/\r?\n/).slice(1).flatMap((line) => {
    const [date, raw] = line.split(",");
    const value = Number(raw);
    return date && Number.isFinite(value) ? [{ date, value }] : [];
  });
}

const FILE_CACHE: CacheAccessOptions = { backend: "file" };

async function fetchTextCached(key: string, load: () => Promise<Response>, maxAgeMs = 6 * 60 * 60_000) {
  return memoizeProviderCall(`text:${key}`, () => loadTextCached(key, load, maxAgeMs));
}

async function loadTextCached(key: string, load: () => Promise<Response>, maxAgeMs: number) {
  const cached = await readCache<string>(key, maxAgeMs, FILE_CACHE);
  if (cached && !cached.stale) return cached.value;
  try {
    const response = await load();
    if (!response.ok) throw new Error(`${response.status}`);
    const text = await response.text();
    if (!text.includes(",")) throw new Error("Invalid CSV");
    await writeCache(key, text, FILE_CACHE);
    return text;
  } catch (error) {
    if (cached) return cached.value;
    throw error;
  }
}

async function fred(id: string) {
  return parseCsv(await fetchTextCached(`fred-${id}`, () => fetch(
    `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}`,
    { signal: AbortSignal.timeout(15_000), headers: { "User-Agent": "PutHub/0.1 personal-use" } },
  )));
}

async function cboeIndex(id: string) {
  const text = await fetchTextCached(
    `cboe-history-${id}`,
    () => cboeFetch(`/api/global/us_indices/daily_prices/${encodeURIComponent(id)}_History.csv`),
  );
  return text.trim().split(/\r?\n/).slice(1).flatMap((line) => {
    const values = line.split(",");
    const value = Number(values[4]);
    return values[0] && Number.isFinite(value) ? [{ date: values[0], value }] : [];
  });
}

const latest = (points: Point[]) => points.at(-1);
const average = (points: Point[], length: number) => {
  const values = points.slice(-length);
  return values.reduce((sum, point) => sum + point.value, 0) / Math.max(1, values.length);
};

function trendIndicator(id: string, name: string, points: Point[]): MarketIndicator {
  const current = latest(points)!;
  const ma20 = average(points, 20);
  const ma50 = average(points, 50);
  const ma200 = average(points, 200);
  const above = [ma20, ma50, ma200].filter((value) => current.value >= value).length;
  return {
    id,
    category: "trend",
    name,
    value: `${current.value.toFixed(2)} · 高于 ${above}/3 条均线`,
    status: above === 3 ? "多头" : above === 0 ? "空头" : "震荡",
    tone: above === 3 ? "good" : above === 0 ? "danger" : "warn",
    description: `MA20 ${ma20.toFixed(0)} · MA50 ${ma50.toFixed(0)} · MA200 ${ma200.toFixed(0)}`,
    asOf: current.date,
  };
}

export async function getVixChanges(current: number, daily: number, asOf: string): Promise<VixChanges> {
  const points = await cboeIndex("VIX");
  const asOfTime = new Date(asOf).getTime();
  const comparison = (days: number) => {
    const target = asOfTime - days * 86_400_000;
    const base = [...points].reverse().find((point) => new Date(point.date).getTime() <= target);
    return base ? ((current / base.value) - 1) * 100 : null;
  };
  return { daily, weekly: comparison(7), monthly: comparison(30) };
}

export async function getMarketIndicators(): Promise<MarketIndicator[]> {
  const [vix9d, vix, vix3m, sp500, nasdaq, highYield, dgs10, dgs2, nfci, marketValue, gdp] = await Promise.all([
    cboeIndex("VIX9D").catch(() => []), cboeIndex("VIX").catch(() => []), cboeIndex("VIX3M").catch(() => []),
    fred("SP500").catch(() => []), fred("NASDAQ100").catch(() => []), fred("BAMLH0A0HYM2").catch(() => []),
    fred("DGS10").catch(() => []), fred("DGS2").catch(() => []), fred("NFCI").catch(() => []),
    fred("NCBEILQ027S").catch(() => []), fred("GDP").catch(() => []),
  ]);
  const indicators: MarketIndicator[] = [];
  const short = latest(vix9d);
  const middle = latest(vix);
  const long = latest(vix3m);
  if (short && middle && long) {
    const backwardation = short.value > middle.value || middle.value > long.value;
    indicators.push({
      id: "vix-term",
      category: "risk",
      name: "VIX 期限结构",
      value: `${short.value.toFixed(1)} / ${middle.value.toFixed(1)} / ${long.value.toFixed(1)}`,
      status: backwardation ? "短端压力" : "正常升水",
      tone: backwardation ? "danger" : "good",
      description: "VIX9D / VIX / VIX3M；短端高于长端意味着近期风险更集中。",
      asOf: middle.date,
    });
  }
  if (latest(sp500)) indicators.push(trendIndicator("sp500-trend", "标普500趋势", sp500));
  if (latest(nasdaq)) indicators.push(trendIndicator("nasdaq-trend", "纳指100趋势", nasdaq));

  const hy = latest(highYield);
  if (hy) {
    indicators.push({
      id: "hy-spread",
      category: "liquidity",
      name: "高收益债利差",
      value: `${hy.value.toFixed(2)}%`,
      status: hy.value < 3 ? "宽松" : hy.value < 5 ? "观察" : "压力",
      tone: hy.value < 3 ? "good" : hy.value < 5 ? "warn" : "danger",
      description: "ICE BofA 美国高收益债期权调整利差；快速扩大通常代表信用风险上升。",
      asOf: hy.date,
    });
  }
  const ten = latest(dgs10);
  const two = latest(dgs2);
  if (ten && two) {
    const curve = ten.value - two.value;
    indicators.push({
      id: "yield-curve",
      category: "liquidity",
      name: "10年－2年国债利差",
      value: `${curve >= 0 ? "+" : ""}${curve.toFixed(2)}%`,
      status: curve < 0 ? "倒挂" : curve < 0.5 ? "偏平" : "正常",
      tone: curve < 0 ? "danger" : curve < 0.5 ? "warn" : "good",
      description: `10年 ${ten.value.toFixed(2)}% · 2年 ${two.value.toFixed(2)}%`,
      asOf: ten.date < two.date ? ten.date : two.date,
    });
  }
  const financial = latest(nfci);
  if (financial) {
    indicators.push({
      id: "nfci",
      category: "liquidity",
      name: "金融条件指数 NFCI",
      value: financial.value.toFixed(3),
      status: financial.value > 0 ? "偏紧" : "宽松",
      tone: financial.value > 0 ? "danger" : financial.value > -0.25 ? "warn" : "good",
      description: "零以上代表金融条件相对历史均值偏紧，零以下代表相对宽松。",
      asOf: financial.date,
    });
  }
  const equity = latest(marketValue);
  const latestGdp = latest(gdp);
  if (equity && latestGdp) {
    const matchingGdp = [...gdp].reverse().find((point) => point.date <= equity.date) ?? latestGdp;
    const buffett = (equity.value / 1000 / matchingGdp.value) * 100;
    indicators.push({
      id: "buffett",
      category: "valuation",
      name: "巴菲特指标（近似）",
      value: `${buffett.toFixed(0)}%`,
      status: buffett < 120 ? "合理" : buffett < 170 ? "偏贵" : "高估值",
      tone: buffett < 120 ? "good" : buffett < 170 ? "warn" : "danger",
      description: "美国非金融企业股票市值/GDP；季度慢指标，只用于长期估值背景。",
      asOf: equity.date,
    });
  }
  return indicators;
}
