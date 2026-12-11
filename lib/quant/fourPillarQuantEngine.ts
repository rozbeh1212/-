/**
 * Four-Pillar Modern Quantitative & Computational Finance Engine for TSE / IME
 *
 * Pillar 1: Market Microstructure & Liquidity (5-Level VWAP, Multi-Level OFI, BVC VPIN, Hawkes Queue Contagion)
 * Pillar 2: Macro Regime-Switching (Causal 2-State Gaussian HMM Hamilton Filter + Adaptive Kalman Dynamic Beta)
 * Pillar 3: Codal Dynamic Fundamental & Persian Financial NLP Extractor (Revenue, Forward P/E, Intrinsic Parity, Disclosure Risk)
 * Pillar 4: Modern Portfolio & Anti-Overfitting Science (Hierarchical Risk Parity HRP, Meta-Labeling Bet Sizing, Deflated Sharpe Ratio DSR, CPPI Drawdown Control)
 *
 * 100% pure TypeScript, zero external math dependencies, strictly causal & deterministic.
 */

import type { TsetmcTickerQuote } from './tsetmcService';

// ============================================================================
// SHARED MATH UTILITIES
// ============================================================================

export function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

/** Abramowitz & Stegun 7.1.26 error function approximation (max error 1.5e-7) */
export function erf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t) *
      Math.exp(-ax * ax);
  return sign * y;
}

export function normCdf(x: number): number {
  return 0.5 * (1 + erf(x / Math.SQRT2));
}

/** Rational approximation to standard normal inverse CDF (Acklam's algorithm) */
export function normInv(p: number): number {
  const pp = clamp(p, 1e-12, 1 - 1e-12);
  const a = [
    -3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2,
    1.38357751867269e2, -3.066479806614716e1, 2.506628277459239,
  ];
  const b = [
    -5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2,
    6.680131188771972e1, -1.328068155288572e1,
  ];
  const c = [
    -7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838,
    -2.549732539343734, 4.374664141464968, 2.938163982698783,
  ];
  const d = [
    7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996,
    3.754408661907416,
  ];
  const pLow = 0.02425;
  const pHigh = 1 - pLow;
  if (pp < pLow) {
    const q = Math.sqrt(-2 * Math.log(pp));
    return (
      (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
    );
  }
  if (pp <= pHigh) {
    const q = pp - 0.5;
    const r = q * q;
    return (
      ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) /
      (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
    );
  }
  const q = Math.sqrt(-2 * Math.log(1 - pp));
  return -(
    (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
    ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
  );
}

/** Converts Persian/Arabic digits to ASCII digits */
export function normalizePersianDigits(raw: string): string {
  const map: Record<string, string> = {
    '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
    '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
    '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
    '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
    '٬': ',', '،': ',', '٫': '.',
  };
  return raw.replace(/[۰-۹٠-٩٬،٫]/g, (ch) => map[ch] ?? ch);
}

// ============================================================================
// PILLAR 1: MARKET MICROSTRUCTURE, 5-LEVEL ORDER BOOK, OFI, VPIN & HAWKES
// ============================================================================

export interface OrderBookLevel {
  level: number;
  bidPriceToman: number;
  bidQty: number;
  askPriceToman: number;
  askQty: number;
  bidValueBillionToman: number;
  askValueBillionToman: number;
}

export interface MicrostructureSymbolSnapshot {
  symbol: string;
  nameFa: string;
  assetGroup: 'طلای شمش' | 'بخشی' | 'اهرمی' | 'صادراتی' | 'نقره';
  lastPriceToman: number;
  inavToman: number;
  bubblePct: number;
  supervisoryHaltRisk: boolean;
  ticketBillionToman: number;
  levels: OrderBookLevel[];
  buyVwapToman: number | null;
  sellVwapToman: number | null;
  buySlippageBps: number | null;
  sellSlippageBps: number | null;
  totalBidDepthBillionToman: number;
  totalAskDepthBillionToman: number;
  depthSufficientBuy: boolean;
  depthSufficientSell: boolean;
  ofiNormalized: number; // [-3, +3] Cont-Kukanov-Stoikov exponential depth-weighted OFI
  vpinToxicity: number; // [0, 1] Bulk Volume Classification VPIN
  hawkesIntensity: number; // lambda_t events/min
  hawkesBranchingRatio: number; // n = alpha / beta (<1 subcritical, >=0.85 queue cascade warning)
  queueLockProbPct: number; // Probability of buy/sell queue lock in next 15 min
  queueDirection: 'فشار خرید (سمت صف خرید)' | 'متعادل' | 'فشار فروش (سمت صف فروش)';
  executionVerdictFa: string;
}

export interface MicrostructureOrderBookInput {
  bidPrices: number[];
  bidQtys: number[];
  askPrices: number[];
  askQtys: number[];
}

/**
 * Exact 5-level VWAP execution price & slippage in basis points for target ticket value (Toman).
 */
export function computeFiveLevelVwap(
  prices: number[],
  qtys: number[],
  targetValueToman: number
): { vwap: number | null; cumulativeDepthToman: number; levelsConsumed: number } {
  let cumVal = 0;
  let cumQty = 0;
  let levelsConsumed = 0;

  for (let i = 0; i < Math.min(prices.length, qtys.length, 5); i++) {
    const p = prices[i];
    const q = qtys[i];
    if (!(p > 0) || !(q > 0)) continue;
    const lvlVal = p * q;
    levelsConsumed++;
    if (cumVal + lvlVal >= targetValueToman) {
      const remVal = targetValueToman - cumVal;
      const remQty = remVal / p;
      cumVal += remVal;
      cumQty += remQty;
      return {
        vwap: cumVal / cumQty,
        cumulativeDepthToman: cumVal + (lvlVal - remVal),
        levelsConsumed,
      };
    }
    cumVal += lvlVal;
    cumQty += q;
  }

  return { vwap: null, cumulativeDepthToman: cumVal, levelsConsumed };
}

/**
 * Cont, Kukanov, Stoikov (2014) Multi-Level Exponentially-Weighted Order Flow Imbalance (OFI).
 */
export function computeMultiLevelOfi(
  prev: MicrostructureOrderBookInput,
  cur: MicrostructureOrderBookInput
): number {
  let raw = 0;
  let normScale = 0;
  for (let k = 0; k < 5; k++) {
    const w = Math.exp(-0.5 * k);
    const dvBid =
      cur.bidPrices[k] > prev.bidPrices[k]
        ? cur.bidQtys[k]
        : Math.abs(cur.bidPrices[k] - prev.bidPrices[k]) < 1e-6
          ? cur.bidQtys[k] - prev.bidQtys[k]
          : -prev.bidQtys[k];
    const dvAsk =
      cur.askPrices[k] < prev.askPrices[k]
        ? cur.askQtys[k]
        : Math.abs(cur.askPrices[k] - prev.askPrices[k]) < 1e-6
          ? cur.askQtys[k] - prev.askQtys[k]
          : -prev.askQtys[k];
    raw += w * (dvBid - dvAsk);
    normScale += w * (cur.bidQtys[k] + cur.askQtys[k] + 1e-6);
  }
  return Number(clamp(raw / Math.max(normScale * 0.25, 1e-6), -3, 3).toFixed(3));
}

/**
 * Bulk Volume Classification VPIN over recent intraday return-volume bars.
 */
export function computeBvcVpin(
  bars: { deltaPrice: number; volume: number }[],
  bucketCount = 10
): number {
  if (bars.length < 3) return 0.25;
  const deltas = bars.map((b) => b.deltaPrice);
  const mean = deltas.reduce((s, v) => s + v, 0) / deltas.length;
  const variance =
    deltas.reduce((s, v) => s + (v - mean) * (v - mean), 0) / Math.max(deltas.length - 1, 1);
  const sigma = Math.max(Math.sqrt(variance), 1e-6);

  const totalVol = bars.reduce((s, b) => s + Math.max(b.volume, 0), 0);
  if (totalVol <= 0) return 0.25;
  const bucketSize = totalVol / Math.max(bucketCount, 1);

  const imbalances: number[] = [];
  let curVol = 0;
  let curBuy = 0;

  for (const b of bars) {
    const v = Math.max(b.volume, 0);
    const buyProb = normCdf(b.deltaPrice / sigma);
    curVol += v;
    curBuy += v * buyProb;
    while (curVol >= bucketSize - 1e-9) {
      const frac = bucketSize / Math.max(curVol, 1e-9);
      const vb = curBuy * frac;
      const vs = bucketSize - vb;
      imbalances.push(Math.abs(vb - vs));
      curVol -= bucketSize;
      curBuy -= vb;
    }
  }
  if (imbalances.length === 0) return 0.25;
  const vpin = imbalances.reduce((s, v) => s + v, 0) / (imbalances.length * bucketSize);
  return Number(clamp(vpin, 0.05, 0.99).toFixed(3));
}

/**
 * Univariate Exponential Hawkes Process intensity at evaluation time T:
 *   lambda(T) = mu + sum_{t_i < T} alpha * exp(-beta * (T - t_i))
 * Branching ratio n = alpha / beta measures self-exciting queue contagion stability.
 */
export function computeHawkesIntensity(
  eventTimesMin: number[],
  evalTimeMin: number,
  mu = 1.2,
  alpha = 0.62,
  beta = 0.85
): { intensity: number; branchingRatio: number; queueLockProbPct: number } {
  let excitation = 0;
  for (const ti of eventTimesMin) {
    if (ti <= evalTimeMin) {
      excitation += alpha * Math.exp(-beta * (evalTimeMin - ti));
    }
  }
  const intensity = mu + excitation;
  const branchingRatio = alpha / Math.max(beta, 1e-6);
  // Map intensity & branching criticality into 15-min queue lock probability
  const logit = -1.95 + 1.15 * (intensity - mu) + 3.2 * Math.max(0, branchingRatio - 0.55);
  const queueLockProbPct = clamp((1 / (1 + Math.exp(-logit))) * 100, 2, 98);
  return {
    intensity: Number(intensity.toFixed(2)),
    branchingRatio: Number(branchingRatio.toFixed(3)),
    queueLockProbPct: Number(queueLockProbPct.toFixed(1)),
  };
}

interface SeedSymbolProfile {
  symbol: string;
  nameFa: string;
  assetGroup: MicrostructureSymbolSnapshot['assetGroup'];
  basePrice: number;
  baseInav: number;
  halfSpreadPct: number;
  stepPct: number;
  baseLevelBillionToman: number;
  ofiBias: number;
  hawkesAlpha: number;
  hawkesEvents: number[];
  vpinDeltas: number[];
}

const MICROSTRUCTURE_PROFILES: SeedSymbolProfile[] = [
  {
    symbol: 'عیار',
    nameFa: 'صندوق طلای عیار مفید',
    assetGroup: 'طلای شمش',
    basePrice: 3185,
    baseInav: 3142,
    halfSpreadPct: 0.08,
    stepPct: 0.06,
    baseLevelBillionToman: 4.8,
    ofiBias: 0.24,
    hawkesAlpha: 0.46,
    hawkesEvents: [4, 9, 14, 18, 22, 26, 28.5],
    vpinDeltas: [0.002, 0.003, -0.001, 0.002, 0.004, 0.001, -0.002, 0.003, 0.002, 0.001],
  },
  {
    symbol: 'کهربا',
    nameFa: 'صندوق طلای کهربا کاریزما',
    assetGroup: 'طلای شمش',
    basePrice: 2940,
    baseInav: 2958,
    halfSpreadPct: 0.09,
    stepPct: 0.07,
    baseLevelBillionToman: 3.4,
    ofiBias: 0.48,
    hawkesAlpha: 0.52,
    hawkesEvents: [6, 12, 19, 23, 25, 27.5, 29.2],
    vpinDeltas: [0.003, 0.004, 0.002, 0.005, 0.001, 0.003, 0.004, 0.002, 0.003, 0.004],
  },
  {
    symbol: 'نقران',
    nameFa: 'صندوق نقره نقران',
    assetGroup: 'نقره',
    basePrice: 1420,
    baseInav: 1326,
    halfSpreadPct: 0.22,
    stepPct: 0.16,
    baseLevelBillionToman: 0.45,
    ofiBias: 0.82,
    hawkesAlpha: 0.78,
    hawkesEvents: [15, 20, 23, 25, 26.5, 27.4, 28.1, 28.7, 29.3, 29.8],
    vpinDeltas: [0.008, 0.011, 0.009, 0.014, 0.006, 0.012, 0.015, 0.009, 0.013, 0.011],
  },
  {
    symbol: 'پالایش',
    nameFa: 'صندوق بخشی پالایش یکم',
    assetGroup: 'بخشی',
    basePrice: 16450,
    baseInav: 17120,
    halfSpreadPct: 0.14,
    stepPct: 0.11,
    baseLevelBillionToman: 2.1,
    ofiBias: 0.36,
    hawkesAlpha: 0.54,
    hawkesEvents: [5, 11, 17, 21, 24.5, 27, 28.8],
    vpinDeltas: [-0.004, -0.002, 0.003, 0.005, 0.006, 0.002, 0.004, 0.005, 0.003, 0.004],
  },
  {
    symbol: 'فملی',
    nameFa: 'ملی صنایع مس ایران',
    assetGroup: 'صادراتی',
    basePrice: 985,
    baseInav: 1060,
    halfSpreadPct: 0.11,
    stepPct: 0.09,
    baseLevelBillionToman: 5.6,
    ofiBias: 0.42,
    hawkesAlpha: 0.58,
    hawkesEvents: [3, 8, 13, 18, 22, 25.5, 27.8, 29.4],
    vpinDeltas: [0.004, 0.003, 0.005, -0.001, 0.004, 0.006, 0.003, 0.004, 0.005, 0.003],
  },
  {
    symbol: 'اهرم',
    nameFa: 'صندوق اهرمی کاریزما',
    assetGroup: 'اهرمی',
    basePrice: 2810,
    baseInav: 2685,
    halfSpreadPct: 0.19,
    stepPct: 0.14,
    baseLevelBillionToman: 1.65,
    ofiBias: -0.56,
    hawkesAlpha: 0.74,
    hawkesEvents: [12, 18, 21, 24, 26, 27.2, 28.3, 29.1, 29.6],
    vpinDeltas: [-0.009, -0.012, -0.007, -0.015, 0.003, -0.011, -0.014, -0.008, -0.012, -0.010],
  },
];

export function evaluateMicrostructureUniverse(
  ticketBillionToman: number,
  stressMode: boolean,
  liveQuotes?: Record<string, TsetmcTickerQuote>
): MicrostructureSymbolSnapshot[] {
  const ticketToman = Math.max(ticketBillionToman, 0.05) * 1_000_000_000;

  return MICROSTRUCTURE_PROFILES.map((prof) => {
    const liveQ = liveQuotes?.[prof.symbol];
    const hasLivePrice = Boolean(liveQ && liveQ.lastPriceToman > 0);
    const lastPrice = hasLivePrice ? liveQ!.lastPriceToman : prof.basePrice;
    const rawLiveNavToman =
      liveQ && liveQ.navRial && liveQ.navRial > 0 ? liveQ.navRial / 10 : undefined;
    const validLiveNavToman =
      rawLiveNavToman &&
      rawLiveNavToman > 0 &&
      Math.abs(((lastPrice - rawLiveNavToman) / rawLiveNavToman) * 100) <= 65
        ? rawLiveNavToman
        : undefined;
    const inav = validLiveNavToman
      ? validLiveNavToman
      : hasLivePrice
        ? lastPrice
        : lastPrice * (prof.baseInav / prof.basePrice);

    const stressBubbleBump = stressMode ? (prof.assetGroup === 'نقره' ? 0.022 : 0.012) : 0;
    const effectivePrice = lastPrice * (1 + stressBubbleBump);
    const bubblePct = ((effectivePrice - inav) / Math.max(inav, 1)) * 100;
    const supervisoryHaltRisk = bubblePct >= 6.0;

    const halfSp = (prof.halfSpreadPct / 100) * (stressMode ? 1.65 : 1.0);
    const step = (prof.stepPct / 100) * (stressMode ? 1.45 : 1.0);
    const depthScale = stressMode ? 0.58 : 1.0;

    const bidPrices: number[] = [];
    const bidQtys: number[] = [];
    const askPrices: number[] = [];
    const askQtys: number[] = [];
    const prevBidPrices: number[] = [];
    const prevBidQtys: number[] = [];
    const prevAskPrices: number[] = [];
    const prevAskQtys: number[] = [];
    const levels: OrderBookLevel[] = [];

    const bidBias = clamp(1 + prof.ofiBias * (stressMode ? 1.35 : 0.9), 0.35, 2.2);
    const askBias = clamp(1 - prof.ofiBias * (stressMode ? 1.35 : 0.9), 0.35, 2.2);

    for (let k = 0; k < 5; k++) {
      const bp = Math.round(effectivePrice * (1 - halfSp - k * step));
      const ap = Math.round(effectivePrice * (1 + halfSp + k * step));
      const lvlFactor = 1 + 0.18 * k;
      const bValToman = prof.baseLevelBillionToman * 1e9 * depthScale * bidBias * lvlFactor;
      const aValToman = prof.baseLevelBillionToman * 1e9 * depthScale * askBias * lvlFactor;
      const bq = Math.round(bValToman / Math.max(bp, 1));
      const aq = Math.round(aValToman / Math.max(ap, 1));

      bidPrices.push(bp);
      bidQtys.push(bq);
      askPrices.push(ap);
      askQtys.push(aq);

      // Previous tick 15s earlier for exact OFI delta scaled by symbol flow bias
      const prevShift = clamp(
        1 - prof.ofiBias * (stressMode ? 0.42 : 0.30) * (1 - 0.08 * k),
        0.52,
        1.48
      );
      prevBidPrices.push(bp);
      prevBidQtys.push(Math.round(bq * prevShift));
      prevAskPrices.push(ap);
      prevAskQtys.push(Math.round(aq * (2 - prevShift)));

      levels.push({
        level: k + 1,
        bidPriceToman: bp,
        bidQty: bq,
        askPriceToman: ap,
        askQty: aq,
        bidValueBillionToman: Number((bValToman / 1e9).toFixed(2)),
        askValueBillionToman: Number((aValToman / 1e9).toFixed(2)),
      });
    }

    const buyRes = computeFiveLevelVwap(askPrices, askQtys, ticketToman);
    const sellRes = computeFiveLevelVwap(bidPrices, bidQtys, ticketToman);

    const mid = 0.5 * (bidPrices[0] + askPrices[0]);
    const buySlippageBps =
      buyRes.vwap !== null ? Number((((buyRes.vwap - mid) / mid) * 10_000).toFixed(1)) : null;
    const sellSlippageBps =
      sellRes.vwap !== null ? Number((((mid - sellRes.vwap) / mid) * 10_000).toFixed(1)) : null;

    const ofiNormalized = computeMultiLevelOfi(
      { bidPrices: prevBidPrices, bidQtys: prevBidQtys, askPrices: prevAskPrices, askQtys: prevAskQtys },
      { bidPrices, bidQtys, askPrices, askQtys }
    );

    const vpinBars = prof.vpinDeltas.map((d, idx) => ({
      deltaPrice: d * (stressMode ? 1.55 : 1.0),
      volume: (100_000 + idx * 14_000) * (stressMode ? 1.4 : 1.0),
    }));
    const vpinToxicity = computeBvcVpin(vpinBars, 8);

    const hawkes = computeHawkesIntensity(
      prof.hawkesEvents,
      30,
      1.1,
      prof.hawkesAlpha * (stressMode ? 1.15 : 1.0),
      0.86
    );

    const queueDirection: MicrostructureSymbolSnapshot['queueDirection'] =
      ofiNormalized >= 0.35
        ? 'فشار خرید (سمت صف خرید)'
        : ofiNormalized <= -0.35
          ? 'فشار فروش (سمت صف فروش)'
          : 'متعادل';

    let executionVerdictFa = 'نقدشوندگی سالم · مجاز به اجرای یکجا';
    if (supervisoryHaltRisk) {
      executionVerdictFa = 'هشدار توقف ناظر (+6% NAV) · ورود مسدود';
    } else if (buyRes.vwap === null || sellRes.vwap === null) {
      executionVerdictFa = 'عمق ۵ سطح ناکافی · خرد کردن سفارش (TWAP)';
    } else if (hawkes.branchingRatio >= 0.85 || vpinToxicity >= 0.7) {
      executionVerdictFa = 'سمیت جریان بالا / سرایت صف · احتیاط اجرا';
    }

    return {
      symbol: prof.symbol,
      nameFa: prof.nameFa,
      assetGroup: prof.assetGroup,
      lastPriceToman: Math.round(effectivePrice),
      inavToman: Math.round(inav),
      bubblePct: Number(bubblePct.toFixed(2)),
      supervisoryHaltRisk,
      ticketBillionToman,
      levels,
      buyVwapToman: buyRes.vwap !== null ? Math.round(buyRes.vwap) : null,
      sellVwapToman: sellRes.vwap !== null ? Math.round(sellRes.vwap) : null,
      buySlippageBps,
      sellSlippageBps,
      totalBidDepthBillionToman: Number((sellRes.cumulativeDepthToman / 1e9).toFixed(2)),
      totalAskDepthBillionToman: Number((buyRes.cumulativeDepthToman / 1e9).toFixed(2)),
      depthSufficientBuy: buyRes.vwap !== null,
      depthSufficientSell: sellRes.vwap !== null,
      ofiNormalized,
      vpinToxicity,
      hawkesIntensity: hawkes.intensity,
      hawkesBranchingRatio: hawkes.branchingRatio,
      queueLockProbPct: hawkes.queueLockProbPct,
      queueDirection,
      executionVerdictFa,
    };
  });
}

// ============================================================================
// PILLAR 2: MACRO REGIME-SWITCHING (HAMILTON 2-STATE HMM + ADAPTIVE KALMAN)
// ============================================================================

export interface MacroRegimeDayPoint {
  day: number;
  usdFreeToman: number;
  akhzaYieldPct: number;
  fxGapPct: number; // Free USD vs NIMA/Consensus gap %
  pShockHmm: number; // Causal Hamilton filter P(Shock | F_t)
  pCalmHmm: number;
  changepointScore: number; // [0, 1] Online Bayesian changepoint indicator
  kalmanBetaUsd: number; // Time-varying dynamic sensitivity to USD
  staticOlsBetaUsd: number;
  kalmanAlphaSpreadPct: number;
  regimeLabel: 'رژیم آرام (بازگشت به میانگین)' | 'رژیم شوک ارزی / تورمی' | 'رژیم انقباض نرخ بهره اخزا';
}

export interface MacroRegimeAnalysis {
  assetSymbol: string;
  assetNameFa: string;
  currentRegime: MacroRegimeDayPoint['regimeLabel'];
  currentPShock: number;
  currentKalmanBetaUsd: number;
  staticOlsBetaUsd: number;
  betaAdaptationGainPct: number;
  shockDaysPct: number;
  currentFxGapPct: number;
  currentAkhzaYieldPct: number;
  hmmDynamicWeights: {
    bubbleZScore: number;
    orderBookOfi: number;
    ouHalfLifeSafety: number;
    macroGsrParity: number;
    fxToxicFlowBrake: number;
  };
  series: MacroRegimeDayPoint[];
}

/**
 * 2-Parameter Recursive Kalman Filter for time-varying linear relationship:
 *   r_asset,t = alpha_t + beta_t * r_usd,t + eps_t
 */
export function runAdaptiveKalmanBeta(
  usdReturns: number[],
  assetReturns: number[],
  processNoiseQ = 0.0025,
  measurementNoiseR = 0.00035
): { alphas: number[]; betas: number[]; innovations: number[] } {
  let x0 = 0.0; // alpha_t
  let x1 = 0.85; // beta_t
  // 2x2 State covariance P
  let p00 = 0.05;
  let p01 = 0.0;
  let p10 = 0.0;
  let p11 = 0.25;

  const alphas: number[] = [];
  const betas: number[] = [];
  const innovations: number[] = [];

  for (let t = 0; t < usdReturns.length; t++) {
    const u = usdReturns[t];
    const y = assetReturns[t];

    // Predict covariance P_{t|t-1} = P_{t-1|t-1} + Q
    const pp00 = p00 + processNoiseQ * 0.15;
    const pp01 = p01;
    const pp10 = p10;
    const pp11 = p11 + processNoiseQ;

    // Observation H = [1, u]
    const yHat = x0 + x1 * u;
    const innov = y - yHat;

    // S = H P H' + R
    const S = pp00 + u * (pp10 + pp01) + u * u * pp11 + measurementNoiseR;
    const k0 = (pp00 + pp01 * u) / Math.max(S, 1e-12);
    const k1 = (pp10 + pp11 * u) / Math.max(S, 1e-12);

    // Update state
    x0 = clamp(x0 + k0 * innov, -0.05, 0.05);
    x1 = clamp(x1 + k1 * innov, 0.1, 2.2);

    // Update covariance P = (I - K H) P_{t|t-1}
    p00 = (1 - k0) * pp00 - k0 * u * pp10;
    p01 = (1 - k0) * pp01 - k0 * u * pp11;
    p10 = -k1 * pp00 + (1 - k1 * u) * pp10;
    p11 = -k1 * pp01 + (1 - k1 * u) * pp11;

    alphas.push(x0);
    betas.push(x1);
    innovations.push(innov);
  }

  return { alphas, betas, innovations };
}

/**
 * Strictly causal 2-State Gaussian Hamilton Forward Filter on macro shock vector [|dUSD|, vol, fxGap].
 */
export function runHamiltonMacroHmm(
  obs: [number, number, number][]
): { pCalm: number[]; pShock: number[] } {
  const A = [
    [0.955, 0.045],
    [0.095, 0.905],
  ];
  const muCalm: [number, number, number] = [0.0045, 0.009, 0.19];
  const varCalm: [number, number, number] = [0.00004, 0.00008, 0.0045];
  const muShock: [number, number, number] = [0.022, 0.027, 0.37];
  const varShock: [number, number, number] = [0.00022, 0.00025, 0.009];

  const pdfDiag = (x: [number, number, number], m: [number, number, number], v: [number, number, number]) => {
    let lp = 0;
    for (let j = 0; j < 3; j++) {
      lp += -0.5 * (Math.log(2 * Math.PI * v[j]) + ((x[j] - m[j]) ** 2) / v[j]);
    }
    return Math.exp(Math.max(lp, -55));
  };

  let post0 = 0.88;
  let post1 = 0.12;
  const pCalm: number[] = [];
  const pShock: number[] = [];

  for (const x of obs) {
    const pred0 = post0 * A[0][0] + post1 * A[1][0];
    const pred1 = post0 * A[0][1] + post1 * A[1][1];
    const u0 = pred0 * pdfDiag(x, muCalm, varCalm);
    const u1 = pred1 * pdfDiag(x, muShock, varShock);
    const s = Math.max(u0 + u1, 1e-30);
    post0 = u0 / s;
    post1 = u1 / s;
    pCalm.push(Number(post0.toFixed(3)));
    pShock.push(Number(post1.toFixed(3)));
  }

  return { pCalm, pShock };
}

export function evaluateMacroRegimeEngine(params: {
  assetSymbol: 'عیار' | 'فملی' | 'فولاد' | 'اهرم';
  akhzaYieldPct: number;
  fxShockMultiplier: number;
}): MacroRegimeAnalysis {
  const assetMeta: Record<
    'عیار' | 'فملی' | 'فولاد' | 'اهرم',
    { nameFa: string; calmBeta: number; shockBeta: number }
  > = {
    عیار: { nameFa: 'صندوق طلای عیار (همبستگی مستقیم دلار)', calmBeta: 0.96, shockBeta: 1.18 },
    فملی: { nameFa: 'ملی مس (صادراتی حساس به دلار توافقی)', calmBeta: 0.62, shockBeta: 1.08 },
    فولاد: { nameFa: 'فولاد مبارکه (لیدر فلزی صادراتی)', calmBeta: 0.56, shockBeta: 0.98 },
    اهرم: { nameFa: 'صندوق اهرمی (حساس به نرخ بهره اخزا)', calmBeta: 0.48, shockBeta: 1.42 },
  };

  const info = assetMeta[params.assetSymbol];
  const DAYS = 120;
  const usdReturns: number[] = [];
  const assetReturns: number[] = [];
  const usdPath: number[] = [];
  const akhzaPath: number[] = [];
  const fxGapPath: number[] = [];
  const hmmObs: [number, number, number][] = [];

  let usd = 78_000; // Toman
  for (let d = 0; d < DAYS; d++) {
    const inShock1 = d >= 28 && d <= 44;
    const inShock2 = d >= 82 && d <= 100;
    const inShock = inShock1 || inShock2;

    // Deterministic pseudo-noise using harmonic series (zero Math.random)
    const wave1 = Math.sin(d * 0.73 + 0.4) * 0.5 + Math.cos(d * 1.91) * 0.5;
    const wave2 = Math.cos(d * 1.17 + 1.1) * 0.6 + Math.sin(d * 2.41) * 0.4;

    const rUsd = inShock
      ? (0.0155 + 0.0115 * wave1) * params.fxShockMultiplier
      : 0.0018 + 0.0042 * wave1;

    const trueBeta = inShock ? info.shockBeta : info.calmBeta;
    const rateDrag = params.assetSymbol === 'اهرم' ? -Math.max(0, params.akhzaYieldPct - 32) * 0.0004 : 0;
    const rAsset = trueBeta * rUsd + rateDrag + 0.0055 * wave2;

    usd *= Math.exp(rUsd);
    const fxGap = clamp(
      (inShock ? 35.5 : 19.5) + 4.5 * Math.sin(d * 0.25) + (params.fxShockMultiplier - 1) * 14,
      8,
      58
    );
    const akhza = clamp(params.akhzaYieldPct + 1.2 * Math.sin(d * 0.14), 22, 48);

    usdReturns.push(rUsd);
    assetReturns.push(rAsset);
    usdPath.push(usd);
    akhzaPath.push(akhza);
    fxGapPath.push(fxGap);
    hmmObs.push([Math.abs(rUsd), Math.abs(rAsset) + 0.004, fxGap / 100]);
  }

  const { pCalm, pShock } = runHamiltonMacroHmm(hmmObs);
  const { alphas, betas } = runAdaptiveKalmanBeta(usdReturns, assetReturns);

  // Static OLS beta over entire sample for comparison
  const meanU = usdReturns.reduce((s, v) => s + v, 0) / DAYS;
  const meanA = assetReturns.reduce((s, v) => s + v, 0) / DAYS;
  let cov = 0;
  let varU = 0;
  for (let i = 0; i < DAYS; i++) {
    cov += (usdReturns[i] - meanU) * (assetReturns[i] - meanA);
    varU += (usdReturns[i] - meanU) ** 2;
  }
  const staticOlsBeta = Number((cov / Math.max(varU, 1e-12)).toFixed(3));

  const series: MacroRegimeDayPoint[] = [];
  for (let i = 0; i < DAYS; i++) {
    const prevPs = i > 0 ? pShock[i - 1] : pShock[0];
    const cpScore = Number(clamp(Math.abs(pShock[i] - prevPs) * 2.4 + (pShock[i] > 0.65 ? 0.25 : 0), 0, 1).toFixed(3));
    const regimeLabel: MacroRegimeDayPoint['regimeLabel'] =
      pShock[i] >= 0.5
        ? 'رژیم شوک ارزی / تورمی'
        : akhzaPath[i] >= 36
          ? 'رژیم انقباض نرخ بهره اخزا'
          : 'رژیم آرام (بازگشت به میانگین)';

    series.push({
      day: i + 1,
      usdFreeToman: Math.round(usdPath[i]),
      akhzaYieldPct: Number(akhzaPath[i].toFixed(2)),
      fxGapPct: Number(fxGapPath[i].toFixed(1)),
      pShockHmm: pShock[i],
      pCalmHmm: pCalm[i],
      changepointScore: cpScore,
      kalmanBetaUsd: Number(betas[i].toFixed(3)),
      staticOlsBetaUsd: staticOlsBeta,
      kalmanAlphaSpreadPct: Number((alphas[i] * 100).toFixed(2)),
      regimeLabel,
    });
  }

  const last = series[series.length - 1];
  const shockDaysPct = Number(
    ((series.filter((p) => p.pShockHmm >= 0.5).length / series.length) * 100).toFixed(1)
  );
  const ps = last.pShockHmm;
  const pc = 1 - ps;

  return {
    assetSymbol: params.assetSymbol,
    assetNameFa: info.nameFa,
    currentRegime: last.regimeLabel,
    currentPShock: ps,
    currentKalmanBetaUsd: last.kalmanBetaUsd,
    staticOlsBetaUsd: staticOlsBeta,
    betaAdaptationGainPct: Number(
      (((Math.abs(last.kalmanBetaUsd - staticOlsBeta)) / Math.max(staticOlsBeta, 0.1)) * 100).toFixed(1)
    ),
    shockDaysPct,
    currentFxGapPct: last.fxGapPct,
    currentAkhzaYieldPct: last.akhzaYieldPct,
    hmmDynamicWeights: {
      bubbleZScore: Number((pc * 0.45 + ps * 0.20).toFixed(3)),
      orderBookOfi: Number((pc * 0.25 + ps * 0.35).toFixed(3)),
      ouHalfLifeSafety: Number((pc * 0.15 + ps * 0.10).toFixed(3)),
      macroGsrParity: 0.15,
      fxToxicFlowBrake: Number((pc * 0.00 + ps * 0.20).toFixed(3)),
    },
    series,
  };
}

// ============================================================================
// PILLAR 3: CODAL DYNAMIC FUNDAMENTAL & PERSIAN NLP EXTRACTOR
// ============================================================================

export interface CodalSymbolFundamental {
  symbol: string;
  companyFa: string;
  disclosureType: 'گزارش فعالیت ماهانه' | 'افشای الف (بااهمیت)' | 'افشای ب' | 'صورت مالی میاندوره‌ای';
  monthlyRevenueBillionToman: number;
  trailingAvgMonthlyRevBillionToman: number;
  revenueSurprisePct: number; // MoM / trailing average surprise
  grossMarginPct: number;
  inventoryDays: number;
  impliedUsdToman: number;
  marketPriceToman: number;
  forwardEpsToman: number;
  forwardPe: number;
  sectorBenchmarkPe: number;
  intrinsicValueToman: number;
  valuationMarginOfSafetyPct: number; // > 0 undervalued, < 0 bubble
  codalRiskFlags: string[];
  nlpSentimentScore: number; // [-100, +100]
  fundamentalVerdictFa: 'ارزنده بنیادی (حاشیه امنیت مثبت)' | 'قیمت منصفانه' | 'حباب بنیادی / ریسک افشا';
}

export interface CodalParsedDisclosure {
  detectedSymbol: string;
  disclosureType: CodalSymbolFundamental['disclosureType'];
  extractedMonthlyRevenueBillionToman: number | null;
  extractedGrossMarginPct: number | null;
  extractedSalePriceGrowthPct: number | null;
  extractedUsdRateToman: number | null;
  positiveTriggers: string[];
  riskFlags: string[];
  nlpSentimentScore: number;
  estimatedFairValueImpactPct: number;
  actionableSummaryFa: string;
}

export const CODAL_SAMPLE_DISCLOSURES: {
  id: string;
  titleFa: string;
  symbol: string;
  rawText: string;
}[] = [
  {
    id: 'femeli_alpha',
    titleFa: 'افشای الف فملی (جهش نرخ کاتد و فروش ماهانه)',
    symbol: 'فملی',
    rawText:
      'افشای اطلاعات بااهمیت (گروه الف) — نماد فملی: درآمد فروش ماهانه معادل ۲۴,۸۰۰ میلیارد تومان با رشد ۳۱٪ نسبت به میانگین فصلی ثبت شد. نرخ فروش کاتد مس صادراتی بر مبنای دلار توافقی ۷۱,۵۰۰ تومان تسعیر گردید و حاشیه سود ناخالص به ۵۴٪ افزایش یافت. افزایش ظرفیت تولید و کاهش موجودی انبار تایید شد.',
  },
  {
    id: 'nouri_monthly',
    titleFa: 'گزارش ماهانه نوری (تسعیر ارز و حاشیه سود)',
    symbol: 'نوری',
    rawText:
      'گزارش فعالیت ماهانه — نماد نوری: مجموع فروش ماهانه ۱۸,۶۰۰ میلیارد تومان و نرخ فروش محصولات برش سنگین و پارازایلین با رشد ۱۷٪ همراه بود. حاشیه سود ناخالص ۳۸٪ و نرخ دلار تسعیر ۶۹,۰۰۰ تومان گزارش شد. روند صادرات پایدار است.',
  },
  {
    id: 'foolad_beta_halt',
    titleFa: 'افشای ب فولاد (محدودیت برق و کاهش موقت تولید)',
    symbol: 'فولاد',
    rawText:
      'افشای اطلاعات بااهمیت (گروه ب) — نماد فولاد: به دلیل محدودیت برق و قطعی گاز، توقف موقت خط تولید نورد گرم رخ داد و فروش ماهانه به ۲۱,۲۰۰ میلیارد تومان رسید. حاشیه سود ناخالص به ۲۷٪ کاهش یافت و افزایش نرخ خوراک و ریسک قیمت‌گذاری دستوری وجود دارد.',
  },
];

/**
 * Pure Persian Codal NLP & Numeric Entity Extractor.
 * Parses Persian/Arabic digits, revenue in میلیارد تومان / میلیون ریال, gross margin %,
 * price growth %, FX conversion rate, and Group A/B risk & catalyst keywords.
 */
export function parseCodalDisclosureText(rawText: string): CodalParsedDisclosure {
  const norm = normalizePersianDigits(rawText);

  // Detect symbol
  const knownSymbols = ['فملی', 'فولاد', 'نوری', 'شپدیس', 'شپنا', 'شبندر', 'عیار', 'کهربا'];
  const detectedSymbol = knownSymbols.find((s) => norm.includes(s)) ?? 'نامشخص';

  // Disclosure type
  let disclosureType: CodalSymbolFundamental['disclosureType'] = 'گزارش فعالیت ماهانه';
  if (/گروه\s*الف|افشای\s*الف/.test(norm)) {
    disclosureType = 'افشای الف (بااهمیت)';
  } else if (/گروه\s*ب|افشای\s*ب/.test(norm)) {
    disclosureType = 'افشای ب';
  } else if (/صورت\s*مالی|میاندوره/.test(norm)) {
    disclosureType = 'صورت مالی میاندوره‌ای';
  }

  // Extract revenue in Billion Toman
  let extractedMonthlyRevenueBillionToman: number | null = null;
  const revBillionMatch = norm.match(/([\d,]+(?:\.\d+)?)\s*میلیارد\s*تومان/);
  const revMillionRialMatch = norm.match(/([\d,]+(?:\.\d+)?)\s*میلیون\s*ریال/);
  if (revBillionMatch) {
    extractedMonthlyRevenueBillionToman = Number(revBillionMatch[1].replace(/,/g, ''));
  } else if (revMillionRialMatch) {
    // 1 Billion Toman = 10,000 Million Rial
    extractedMonthlyRevenueBillionToman = Number(
      (Number(revMillionRialMatch[1].replace(/,/g, '')) / 10_000).toFixed(2)
    );
  }

  // Extract gross margin %
  let extractedGrossMarginPct: number | null = null;
  const marginMatch = norm.match(/حاشیه\s*سود\s*(?:ناخالص)?[^\d]{0,18}(\d+(?:\.\d+)?)\s*[%٪]/);
  if (marginMatch) {
    extractedGrossMarginPct = Number(marginMatch[1]);
  }

  // Extract sale price / revenue growth %
  let extractedSalePriceGrowthPct: number | null = null;
  const growthMatch = norm.match(/رشد[^\d]{0,15}(\d+(?:\.\d+)?)\s*[%٪]/);
  if (growthMatch) {
    extractedSalePriceGrowthPct = Number(growthMatch[1]);
  }

  // Extract USD rate (Toman)
  let extractedUsdRateToman: number | null = null;
  const usdMatch = norm.match(/دلار[^\d]{0,20}([\d,]{5,7})\s*تومان/);
  if (usdMatch) {
    extractedUsdRateToman = Number(usdMatch[1].replace(/,/g, ''));
  }

  const positivePatterns: [RegExp, string, number][] = [
    [/افزایش\s*ظرفیت|طرح\s*توسعه/, 'افزایش ظرفیت تولید / طرح توسعه', 18],
    [/رشد\s*\d+|جهش\s*نرخ|رکورد\s*فروش/, 'جهش درآمد و نرخ فروش ماهانه', 24],
    [/دلار\s*توافقی|تسعیر\s*ارز|صادرات/, 'پشتوانه درآمد ارزی و صادراتی', 16],
    [/کاهش\s*موجودی\s*انبار/, 'تخلیه سریع موجودی انبار (تقاضای بالا)', 12],
    [/افزایش\s*نرخ\s*فروش|تعدیل\s*مثبت/, 'تعدیل مثبت نرخ فروش محصولات', 20],
  ];

  const riskPatterns: [RegExp, string, number][] = [
    [/توقف\s*(?:موقت\s*)?خط\s*تولید|تعمیرات\s*اساسی/, 'توقف خط تولید / کاهش تیراژ', -26],
    [/محدودیت\s*برق|قطعی\s*گاز|ناترازی\s*انرژی/, 'ریسک ناترازی برق و گاز', -20],
    [/قیمت‌گذاری\s*دستوری|قیمت\s*گذاری\s*دستوری/, 'ریسک قیمت‌گذاری دستوری', -22],
    [/افزایش\s*نرخ\s*خوراک|افزایش\s*هزینه/, 'فشار افزایش نرخ خوراک و بهای تمام‌شده', -16],
    [/کاهش\s*حاشیه\s*سود|حاشیه\s*سود.*کاهش/, 'افت حاشیه سود ناخالص', -18],
  ];

  const positiveTriggers: string[] = [];
  const riskFlags: string[] = [];
  let score = 0;

  for (const [rx, label, pts] of positivePatterns) {
    if (rx.test(norm)) {
      positiveTriggers.push(label);
      score += pts;
    }
  }
  for (const [rx, label, pts] of riskPatterns) {
    if (rx.test(norm)) {
      riskFlags.push(label);
      score += pts;
    }
  }

  if (extractedSalePriceGrowthPct !== null) {
    score += clamp(extractedSalePriceGrowthPct * 0.7, -15, 25);
  }
  if (extractedGrossMarginPct !== null) {
    score += extractedGrossMarginPct >= 40 ? 12 : extractedGrossMarginPct < 28 ? -12 : 0;
  }

  const nlpSentimentScore = Math.round(clamp(score, -100, 100));
  const estimatedFairValueImpactPct = Number((nlpSentimentScore * 0.22).toFixed(1));

  let actionableSummaryFa = 'گزارش خنثی · حفظ وزن فعلی بدون تغییر هیجانی';
  if (nlpSentimentScore >= 30) {
    actionableSummaryFa = 'کاتالیزور بنیادی قوی کدال · مجاز به افزایش وزن پله‌ای با تایید تابلو';
  } else if (nlpSentimentScore <= -20) {
    actionableSummaryFa = 'هشدار ریسک عملیاتی/افشای کدال · تعویق ورود و کنترل ریسک';
  }

  return {
    detectedSymbol,
    disclosureType,
    extractedMonthlyRevenueBillionToman,
    extractedGrossMarginPct,
    extractedSalePriceGrowthPct,
    extractedUsdRateToman,
    positiveTriggers,
    riskFlags,
    nlpSentimentScore,
    estimatedFairValueImpactPct,
    actionableSummaryFa,
  };
}

export function evaluateCodalExportUniverse(usdConsensusToman: number): CodalSymbolFundamental[] {
  const baseUsd = 68_500;
  const usdRatio = clamp(usdConsensusToman / baseUsd, 0.7, 1.8);

  const specs = [
    {
      symbol: 'فملی',
      companyFa: 'ملی صنایع مس ایران',
      disclosureType: 'افشای الف (بااهمیت)' as const,
      monthlyRev: 24_800,
      avgRev: 19_400,
      margin: 54.0,
      invDays: 42,
      price: 985,
      baseEps: 192,
      sectorPe: 6.2,
      flags: ['پتانسیل تجدیدارزیابی نرخ کاتد'],
      sent: 68,
    },
    {
      symbol: 'نوری',
      companyFa: 'پتروشیمی نوری',
      disclosureType: 'گزارش فعالیت ماهانه' as const,
      monthlyRev: 18_600,
      avgRev: 15_900,
      margin: 38.5,
      invDays: 29,
      price: 17_400,
      baseEps: 3_650,
      sectorPe: 5.8,
      flags: ['وابستگی به نرخ خوراک میعانات'],
      sent: 44,
    },
    {
      symbol: 'شپدیس',
      companyFa: 'پتروشیمی پردیس',
      disclosureType: 'صورت مالی میاندوره‌ای' as const,
      monthlyRev: 9_800,
      avgRev: 8_400,
      margin: 46.2,
      invDays: 34,
      price: 15_200,
      baseEps: 3_120,
      sectorPe: 5.9,
      flags: ['ریسک فصلی قطعی گاز زمستان'],
      sent: 36,
    },
    {
      symbol: 'شپنا',
      companyFa: 'پالایش نفت اصفهان',
      disclosureType: 'گزارش فعالیت ماهانه' as const,
      monthlyRev: 41_200,
      avgRev: 37_500,
      margin: 16.4,
      invDays: 25,
      price: 760,
      baseEps: 155,
      sectorPe: 5.5,
      flags: ['حساسیت بالا به کرک‌اسپرد جهانی'],
      sent: 24,
    },
    {
      symbol: 'فولاد',
      companyFa: 'فولاد مبارکه اصفهان',
      disclosureType: 'افشای ب' as const,
      monthlyRev: 21_200,
      avgRev: 23_800,
      margin: 27.0,
      invDays: 58,
      price: 540,
      baseEps: 76,
      sectorPe: 6.0,
      flags: ['محدودیت برق و قطعی گاز', 'توقف موقت خط تولید'],
      sent: -32,
    },
  ];

  return specs.map((s) => {
    const revScaled = s.monthlyRev * usdRatio;
    const revSurprisePct = ((s.monthlyRev - s.avgRev) / s.avgRev) * 100;
    const forwardEps = s.baseEps * usdRatio * (1 + revSurprisePct * 0.004);
    const forwardPe = s.price / Math.max(forwardEps, 1);
    const intrinsicValue = forwardEps * s.sectorPe;
    const mosPct = ((intrinsicValue - s.price) / Math.max(s.price, 1)) * 100;

    const verdict: CodalSymbolFundamental['fundamentalVerdictFa'] =
      mosPct >= 10 && s.sent >= 0
        ? 'ارزنده بنیادی (حاشیه امنیت مثبت)'
        : mosPct <= -8 || s.sent <= -25
          ? 'حباب بنیادی / ریسک افشا'
          : 'قیمت منصفانه';

    return {
      symbol: s.symbol,
      companyFa: s.companyFa,
      disclosureType: s.disclosureType,
      monthlyRevenueBillionToman: Math.round(revScaled),
      trailingAvgMonthlyRevBillionToman: Math.round(s.avgRev * usdRatio),
      revenueSurprisePct: Number(revSurprisePct.toFixed(1)),
      grossMarginPct: s.margin,
      inventoryDays: s.invDays,
      impliedUsdToman: Math.round(usdConsensusToman),
      marketPriceToman: s.price,
      forwardEpsToman: Math.round(forwardEps),
      forwardPe: Number(forwardPe.toFixed(2)),
      sectorBenchmarkPe: s.sectorPe,
      intrinsicValueToman: Math.round(intrinsicValue),
      valuationMarginOfSafetyPct: Number(mosPct.toFixed(1)),
      codalRiskFlags: s.flags,
      nlpSentimentScore: s.sent,
      fundamentalVerdictFa: verdict,
    };
  });
}

// ============================================================================
// PILLAR 4: HIERARCHICAL RISK PARITY (HRP), META-LABELING, DSR & DRAWDOWN BRAKE
// ============================================================================

export interface HrpAssetAllocation {
  asset: string;
  bucketFa: string;
  annualVolPct: number;
  hrpWeightPct: number;
  equalWeightPct: number;
  markowitzNaivePct: number;
  drawdownAdjustedWeightPct: number;
  riskContributionPct: number;
}

export interface DeflatedSharpeResult {
  observedSharpe: number;
  expectedMaxSharpeNull: number;
  deflatedSharpeProbPct: number; // P(SR* > 0 | N trials, skewness, kurtosis)
  isStatisticallyGenuine: boolean;
  verdictFa: string;
}

export interface MetaLabelingSizingResult {
  signalProbP: number;
  betSizeMultiplier: number; // [0, 1] Lopez de Prado 2*Phi(z) - 1
  halfKellyFractionPct: number;
  drawdownBrakeStage: 'عادی (ضریب ۱۰۰٪)' | 'مرحله ۱ ترمز (-۱۲٪ · ضریب ۵۰٪)' | 'مرحله ۲ ترمز (-۱۶٪ · حالت تدافعی)';
  drawdownMultiplier: number;
  finalAllowedPositionPct: number;
}

export interface PortfolioScienceReport {
  allocations: HrpAssetAllocation[];
  clusterOrder: string[];
  portfolioHrpVolPct: number;
  portfolioEqualVolPct: number;
  diversificationRatio: number;
  deflatedSharpe: DeflatedSharpeResult;
  metaLabeling: MetaLabelingSizingResult;
}

/**
 * Exact Hierarchical Risk Parity (López de Prado 2016):
 * 1. Correlation distance d_ij = sqrt(0.5 * (1 - rho_ij))
 * 2. Single-linkage agglomerative clustering
 * 3. Quasi-diagonal leaf seriation
 * 4. Recursive bisection inverse-variance weighting
 */
export function computeHierarchicalRiskParity(
  assetNames: string[],
  volsAnnual: number[],
  corrMatrix: number[][]
): { weights: number[]; clusterOrder: string[]; portfolioVol: number } {
  const n = assetNames.length;
  const cov: number[][] = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => volsAnnual[i] * volsAnnual[j] * corrMatrix[i][j])
  );

  // Distance matrix
  const dist: number[][] = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) =>
      i === j ? 0 : Math.sqrt(Math.max(0, 0.5 * (1 - clamp(corrMatrix[i][j], -1, 1))))
    )
  );

  // Agglomerative single-linkage clustering -> leaf order
  interface ClusterNode {
    members: number[];
    order: number[];
  }
  const active: ClusterNode[] = Array.from({ length: n }, (_, i) => ({
    members: [i],
    order: [i],
  }));

  while (active.length > 1) {
    let bestI = 0;
    let bestJ = 1;
    let bestD = Infinity;
    for (let i = 0; i < active.length; i++) {
      for (let j = i + 1; j < active.length; j++) {
        // Single-linkage distance between clusters
        let minPair = Infinity;
        for (const a of active[i].members) {
          for (const b of active[j].members) {
            if (dist[a][b] < minPair) minPair = dist[a][b];
          }
        }
        if (minPair < bestD) {
          bestD = minPair;
          bestI = i;
          bestJ = j;
        }
      }
    }
    const merged: ClusterNode = {
      members: [...active[bestI].members, ...active[bestJ].members],
      order: [...active[bestI].order, ...active[bestJ].order],
    };
    active.splice(bestJ, 1);
    active.splice(bestI, 1, merged);
  }

  const orderedIdx = active[0].order;
  const weights = new Array<number>(n).fill(1);

  const getClusterVar = (indices: number[]): number => {
    const ivp = indices.map((idx) => 1 / Math.max(cov[idx][idx], 1e-10));
    const sumIvp = ivp.reduce((s, v) => s + v, 0);
    const wSub = ivp.map((v) => v / sumIvp);
    let vCluster = 0;
    for (let a = 0; a < indices.length; a++) {
      for (let b = 0; b < indices.length; b++) {
        vCluster += wSub[a] * wSub[b] * cov[indices[a]][indices[b]];
      }
    }
    return Math.max(vCluster, 1e-10);
  };

  // Recursive bisection
  const queue: number[][] = [orderedIdx];
  while (queue.length > 0) {
    const cluster = queue.shift()!;
    if (cluster.length <= 1) continue;
    const mid = Math.floor(cluster.length / 2);
    const left = cluster.slice(0, mid);
    const right = cluster.slice(mid);

    const varL = getClusterVar(left);
    const varR = getClusterVar(right);
    const alpha = 1 - varL / (varL + varR);

    for (const idx of left) weights[idx] *= alpha;
    for (const idx of right) weights[idx] *= 1 - alpha;

    if (left.length > 1) queue.push(left);
    if (right.length > 1) queue.push(right);
  }

  const wSum = weights.reduce((s, v) => s + v, 0);
  const normW = weights.map((w) => w / Math.max(wSum, 1e-12));

  let portVar = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      portVar += normW[i] * normW[j] * cov[i][j];
    }
  }

  return {
    weights: normW,
    clusterOrder: orderedIdx.map((idx) => assetNames[idx]),
    portfolioVol: Math.sqrt(Math.max(portVar, 0)),
  };
}

/**
 * Bailey & López de Prado (2014) Deflated Sharpe Ratio (DSR):
 * Evaluates P(true SR > 0) correcting for multiple-testing selection bias (N trials),
 * sample length T, skewness gamma_3, and kurtosis gamma_4.
 */
export function computeDeflatedSharpeRatio(params: {
  observedAnnualSharpe: number;
  numTrialsN: number;
  numObservationsT: number;
  skewness?: number;
  kurtosis?: number;
}): DeflatedSharpeResult {
  const sr = params.observedAnnualSharpe;
  const N = Math.max(Math.round(params.numTrialsN), 1);
  const T = Math.max(Math.round(params.numObservationsT), 30);
  const skew = params.skewness ?? -0.25;
  const kurt = params.kurtosis ?? 4.2;

  // Non-annualized per-period Sharpe for variance formula
  const srPerBar = sr / Math.sqrt(250);
  const eulerGamma = 0.5772156649;

  // Expected maximum Sharpe under null of N independent trials (False Strategy Theorem)
  const srStdCross = 0.35 / Math.sqrt(250);
  const expMaxNullPerBar =
    N <= 1
      ? 0
      : srStdCross *
        ((1 - eulerGamma) * normInv(1 - 1 / N) + eulerGamma * normInv(1 - 1 / (N * Math.E)));

  const denom = Math.sqrt(
    Math.max(
      (1 - skew * srPerBar + ((kurt - 1) / 4) * srPerBar * srPerBar) / Math.max(T - 1, 1),
      1e-9
    )
  );
  const zStat = (srPerBar - expMaxNullPerBar) / denom;
  const probPct = Number((normCdf(zStat) * 100).toFixed(1));
  const expMaxAnnual = Number((expMaxNullPerBar * Math.sqrt(250)).toFixed(2));
  const isGenuine = probPct >= 95.0;

  let verdictFa = 'هشدار بیش‌برازش (Overfitting) — تعداد آزمون‌ها زیاد یا شارپ ناکافی';
  if (probPct >= 95) {
    verdictFa = 'آلفای معتبر آماری (DSR ≥ 95%) — مقاوم در برابر سوگیری انتخاب';
  } else if (probPct >= 80) {
    verdictFa = 'مرزی (80–95%) — نیازمند آزمون خارج از نمونه (OOS) بیشتر';
  }

  return {
    observedSharpe: Number(sr.toFixed(2)),
    expectedMaxSharpeNull: expMaxAnnual,
    deflatedSharpeProbPct: probPct,
    isStatisticallyGenuine: isGenuine,
    verdictFa,
  };
}

/**
 * Meta-Labeling Bet Sizing (López de Prado) + V31.4 2-Stage Portfolio Drawdown Brake (-12% / -16%).
 */
export function computeMetaLabelingBetSize(params: {
  signalProbP: number; // Calibrated probability of profit from meta-model [0.5, 0.99]
  currentDrawdownPct: number; // Negative number e.g. -6.5 or -13.0
  baseBucketCapPct: number; // e.g. 25% for tactical bucket
  payoffRatio?: number; // avg win / avg loss
}): MetaLabelingSizingResult {
  const p = clamp(params.signalProbP, 0.5, 0.99);
  const b = params.payoffRatio ?? 1.65;

  // López de Prado bet size from probability p (2-class): z = (p - 0.5) / sqrt(p*(1-p))
  const z = (p - 0.5) / Math.sqrt(Math.max(p * (1 - p), 1e-6));
  const betSizeMultiplier = Number(clamp(2 * normCdf(z) - 1, 0, 1).toFixed(3));

  // Half-Kelly fraction for sanity comparison
  const fullKelly = Math.max(0, (p * b - (1 - p)) / b);
  const halfKellyFractionPct = Number(clamp(fullKelly * 0.5 * 100, 0, 50).toFixed(1));

  // V31.4 2-Stage Drawdown Brake
  const dd = params.currentDrawdownPct; // negative
  let drawdownBrakeStage: MetaLabelingSizingResult['drawdownBrakeStage'] = 'عادی (ضریب ۱۰۰٪)';
  let drawdownMultiplier = 1.0;
  if (dd <= -16) {
    drawdownBrakeStage = 'مرحله ۲ ترمز (-۱۶٪ · حالت تدافعی)';
    drawdownMultiplier = 0.0;
  } else if (dd <= -12) {
    drawdownBrakeStage = 'مرحله ۱ ترمز (-۱۲٪ · ضریب ۵۰٪)';
    drawdownMultiplier = 0.5;
  }

  const finalAllowedPositionPct = Number(
    (params.baseBucketCapPct * betSizeMultiplier * drawdownMultiplier).toFixed(1)
  );

  return {
    signalProbP: Number((p * 100).toFixed(1)),
    betSizeMultiplier,
    halfKellyFractionPct,
    drawdownBrakeStage,
    drawdownMultiplier,
    finalAllowedPositionPct,
  };
}

export function evaluatePortfolioScience(params: {
  currentDrawdownPct: number;
  metaSignalProb: number;
  observedSharpe: number;
  numBacktestTrials: number;
}): PortfolioScienceReport {
  const assets = [
    { name: 'طلای شمش (عیار/کهربا)', bucketFa: 'باکت ۱ · هسته', vol: 0.24, naiveMvo: 0.44 },
    { name: 'اوراق اخزا / درآمد ثابت', bucketFa: 'باکت ۲ · سپر نقد (نوسان واقعی)', vol: 0.135, naiveMvo: 0.12 },
    { name: 'صندوق بخشی (پالایش/پترو)', bucketFa: 'باکت ۳ · چرخش', vol: 0.34, naiveMvo: 0.21 },
    { name: 'لیدر صادراتی (فملی/نوری)', bucketFa: 'باکت ۳ · صادراتی', vol: 0.37, naiveMvo: 0.18 },
    { name: 'زعفران فصلی (نهال)', bucketFa: 'باکت ۴ · فصلی', vol: 0.29, naiveMvo: 0.05 },
  ];

  // Realistic TSE cross-asset correlation matrix
  const corr: number[][] = [
    [1.00, 0.06, 0.38, 0.42, 0.21],
    [0.06, 1.00, -0.14, -0.11, 0.04],
    [0.38, -0.14, 1.00, 0.81, 0.16],
    [0.42, -0.11, 0.81, 1.00, 0.19],
    [0.21, 0.04, 0.16, 0.19, 1.00],
  ];

  const vols = assets.map((a) => a.vol);
  const hrp = computeHierarchicalRiskParity(
    assets.map((a) => a.name),
    vols,
    corr
  );

  // Equal weight volatility
  const eqW = 1 / assets.length;
  let eqVar = 0;
  for (let i = 0; i < assets.length; i++) {
    for (let j = 0; j < assets.length; j++) {
      eqVar += eqW * eqW * vols[i] * vols[j] * corr[i][j];
    }
  }
  const eqVol = Math.sqrt(eqVar);

  // Diversification ratio = (sum w_i * sigma_i) / sigma_p
  const weightedVolSum = hrp.weights.reduce((s, w, i) => s + w * vols[i], 0);
  const divRatio = weightedVolSum / Math.max(hrp.portfolioVol, 1e-6);

  const metaLabeling = computeMetaLabelingBetSize({
    signalProbP: params.metaSignalProb,
    currentDrawdownPct: params.currentDrawdownPct,
    baseBucketCapPct: 25,
  });

  // Apply drawdown brake to risky assets (indices 2, 3, 4) and route excess to Gold/Akhza
  const riskyFactor = metaLabeling.drawdownMultiplier;
  const rawAdj = hrp.weights.map((w, idx) => (idx >= 2 ? w * riskyFactor : w));
  const freed = 1 - rawAdj.reduce((s, v) => s + v, 0);
  rawAdj[0] += freed * 0.45;
  rawAdj[1] += freed * 0.55;

  // Marginal risk contribution approximation for HRP weights
  const riskContribs = hrp.weights.map((w, i) => {
    let covWi = 0;
    for (let j = 0; j < assets.length; j++) {
      covWi += hrp.weights[j] * vols[i] * vols[j] * corr[i][j];
    }
    return (w * covWi) / Math.max(hrp.portfolioVol * hrp.portfolioVol, 1e-9);
  });

  const allocations: HrpAssetAllocation[] = assets.map((a, i) => ({
    asset: a.name,
    bucketFa: a.bucketFa,
    annualVolPct: Number((a.vol * 100).toFixed(1)),
    hrpWeightPct: Number((hrp.weights[i] * 100).toFixed(1)),
    equalWeightPct: Number((eqW * 100).toFixed(1)),
    markowitzNaivePct: Number((a.naiveMvo * 100).toFixed(1)),
    drawdownAdjustedWeightPct: Number((rawAdj[i] * 100).toFixed(1)),
    riskContributionPct: Number((riskContribs[i] * 100).toFixed(1)),
  }));

  const deflatedSharpe = computeDeflatedSharpeRatio({
    observedAnnualSharpe: params.observedSharpe,
    numTrialsN: params.numBacktestTrials,
    numObservationsT: 250,
  });

  return {
    allocations,
    clusterOrder: hrp.clusterOrder,
    portfolioHrpVolPct: Number((hrp.portfolioVol * 100).toFixed(2)),
    portfolioEqualVolPct: Number((eqVol * 100).toFixed(2)),
    diversificationRatio: Number(divRatio.toFixed(2)),
    deflatedSharpe,
    metaLabeling,
  };
}

// ============================================================================
// UNIFIED 4-PILLAR JSON SNAPSHOT FOR REPORTS & EXPORTS
// ============================================================================

export function buildFourPillarQuantSnapshot(options?: {
  ticketBillionToman?: number;
  stressMode?: boolean;
  liveQuotes?: Record<string, TsetmcTickerQuote>;
  macroAsset?: 'عیار' | 'فملی' | 'فولاد' | 'اهرم';
  akhzaYieldPct?: number;
  fxShockMultiplier?: number;
  usdConsensusToman?: number;
  currentDrawdownPct?: number;
  metaSignalProb?: number;
  observedSharpe?: number;
  numBacktestTrials?: number;
}) {
  const microstructure = evaluateMicrostructureUniverse(
    options?.ticketBillionToman ?? 2.5,
    options?.stressMode ?? false,
    options?.liveQuotes
  );
  const macroRegime = evaluateMacroRegimeEngine({
    assetSymbol: options?.macroAsset ?? 'فملی',
    akhzaYieldPct: options?.akhzaYieldPct ?? 35.0,
    fxShockMultiplier: options?.fxShockMultiplier ?? 1.0,
  });
  const codalFundamentals = evaluateCodalExportUniverse(options?.usdConsensusToman ?? 71_500);
  const portfolioScience = evaluatePortfolioScience({
    currentDrawdownPct: options?.currentDrawdownPct ?? -3.2,
    metaSignalProb: options?.metaSignalProb ?? 0.68,
    observedSharpe: options?.observedSharpe ?? 2.02,
    numBacktestTrials: options?.numBacktestTrials ?? 12,
  });

  return {
    schemaVersion: '4PillarQuant-v1.0',
    generatedAtIso: new Date().toISOString(),
    pillar1_microstructure: {
      ticketBillionToman: options?.ticketBillionToman ?? 2.5,
      stressMode: options?.stressMode ?? false,
      symbols: microstructure,
    },
    pillar2_macroRegimeHmmKalman: macroRegime,
    pillar3_codalFundamentals: {
      usdConsensusToman: options?.usdConsensusToman ?? 71_500,
      universe: codalFundamentals,
    },
    pillar4_portfolioHrpMetaDsr: portfolioScience,
  };
}
