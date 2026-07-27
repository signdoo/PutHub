const normalPdf = (x: number) => Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);

function normalCdf(x: number) {
  const sign = x < 0 ? -1 : 1;
  const z = Math.abs(x) / Math.sqrt(2);
  const t = 1 / (1 + 0.3275911 * z);
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
  return 0.5 * (1 + sign * erf);
}

export function putGreeks(spot: number, strike: number, dte: number, iv: number, rate = 0.043) {
  const time = Math.max(dte, 1) / 365;
  if (spot <= 0 || strike <= 0 || iv <= 0) {
    return { delta: null, gamma: null, vega: null, theta: null, rho: null };
  }
  const rootTime = Math.sqrt(time);
  const d1 = (Math.log(spot / strike) + (rate + iv * iv / 2) * time) / (iv * rootTime);
  const d2 = d1 - iv * rootTime;
  return {
    delta: normalCdf(d1) - 1,
    gamma: normalPdf(d1) / (spot * iv * rootTime),
    vega: spot * normalPdf(d1) * rootTime / 100,
    theta: (-(spot * normalPdf(d1) * iv) / (2 * rootTime) + rate * strike * Math.exp(-rate * time) * normalCdf(-d2)) / 365,
    rho: -strike * time * Math.exp(-rate * time) * normalCdf(-d2) / 100,
  };
}
