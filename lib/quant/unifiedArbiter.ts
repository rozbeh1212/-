/**
 * Banker Online V32.0 — Unified Signal Arbiter & Silver Arbitrage Engine (`unifiedArbiter.ts`)
 *
 * Pure, zero-side-effect, strictly causal (`0..dateIdx`) scoring, ranking, and Silver Arbitrage
 * module shared identically by BOTH the historical backtester (`runV31Backtest`) AND the Live
 * Trading Desk (`evaluateBankerV31Signals`) to guarantee 100% Backtest + Live Parity.
 *
 * Architecture:
 *  1. Verified Iranian Silver ETF & IME Silver Bullion Certificate auto-detection (strictly real CSVs).
 *  2. Strictly causal Gold-to-Silver Ratio (`GSR`) 120-day rolling Z-score (`GSR >= +1.5` & Silver
 *     `Thermometer <= 40` entry; 50% exit at `GSR <= 0.0` or `Therm >= 75`; 100% exit at `GSR <= -1.0`,
 *     `Therm >= 85`, or post-Step-1 `adjFinal < EMA20`; ZERO initial stop-loss).
 *  3. Homogeneous Silver-to-Silver NAV Bubble Arbitrage (`>= +2.5%` spread when real NAV is present,
 *     10-day cooldown, verified ~0.24% round-trip fee, never mixing Silver with Gold or Coin).
 *  4. Unified Signal Strength Score (`0..100` composite):
 *       - Core Valuation Depth (`0..50 pts`): causal V31 Thermometer depth
 *       - Relative Lag vs. Bullion Gold (`0..20 pts`): `(asset/gold) < SMA90` or Silver GSR cheapness
 *       - Rough Path Lévy Area Confirmation (`0..15 pts`): causal 60-day capital-wave laggard check
 *       - OWN Microstructure & Censored-Queue Guard (`0..15 pts` + Hard Anti-Trap Veto)
 */

import { SILVER_ETF_SYMBOLS } from './registry';
import type { SanitizedBar } from './types';

export const VERIFIED_SILVER_SYMBOL_SET = new Set<string>(SILVER_ETF_SYMBOLS);

/** Minimum net NAV spread (%) required to execute a homogeneous Silver-to-Silver arbitrage switch */
export const SILVER_NAV_ARB_MIN_SPREAD_PCT = 2.5;

/** Minimum trading-day cooldown between Silver-to-Silver NAV switches */
export const SILVER_NAV_ARB_COOLDOWN_DAYS = 10;

/** Default Silver sleeve cap (10%–15% of total portfolio equity, inside 25% active opportunity budget) */
export const SILVER_SLEEVE_MAX_WEIGHT = 0.15;
export const SILVER_SLEEVE_SINGLE_WEIGHT = 0.12;

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Recognizes any verified Iranian Silver ETF or IME Silver Bullion Certificate ticker.
 */
export function isSilverSymbol(symbol: string): boolean {
  const s = symbol.trim().replace(/\u064a/g, '\u06cc').replace(/\u0643/g, '\u06a9');
  if (VERIFIED_SILVER_SYMBOL_SET.has(s)) return true;
  const lower = s.toLowerCase();
  return (
    lower === 'silverbar' ||
    lower.includes('cd1sib') ||
    s.includes('نقره') ||
    s.includes('نقران') ||
    s.includes('نقرآبی') ||
    s.includes('نقرما') ||
    s.includes('نقراتی') ||
    s.includes('سیمین') ||
    s.includes('سیلور') ||
    s.includes('شمش نقره')
  );
}

/**
 * Auto-detects all real uploaded Silver ETF / Certificate symbols in `datasets` (zero synthetic data).
 */
export function detectLoadedSilverSymbols(datasets: Record<string, SanitizedBar[]>): string[] {
  const found: string[] = [];
  for (const [sym, bars] of Object.entries(datasets)) {
    if (bars && bars.length > 0 && isSilverSymbol(sym)) {
      found.push(sym);
    }
  }
  return found;
}

export interface CausalGsrPoint {
  ratio: number;
  mean: number;
  std: number;
  zScore: number;
  valid: boolean;
}

/**
 * Strictly causal O(W) Gold-to-Silver Ratio (`GSR`) & rolling Z-score at index `idx` (`0..idx`).
 * Zero array slicing, zero look-ahead.
 */
export function computeCausalGsrAtIndex(
  goldSeries: ArrayLike<number>,
  silverSeries: ArrayLike<number>,
  idx: number,
  window = 120
): CausalGsrPoint {
  const gNow = goldSeries[idx] ?? 0;
  const sNow = silverSeries[idx] ?? 0;
  if (!(gNow > 0 && sNow > 0)) {
    return { ratio: 0, mean: 0, std: 0, zScore: 0, valid: false };
  }
  const start = Math.max(0, idx - window + 1);
  let sum = 0;
  let cnt = 0;
  for (let k = start; k <= idx; k++) {
    const g = goldSeries[k] ?? 0;
    const s = silverSeries[k] ?? 0;
    if (g > 0 && s > 0) {
      sum += g / s;
      cnt++;
    }
  }
  const ratioNow = gNow / sNow;
  if (cnt < 20) {
    return {
      ratio: Number(ratioNow.toFixed(4)),
      mean: Number((cnt > 0 ? sum / cnt : ratioNow).toFixed(4)),
      std: 0,
      zScore: 0,
      valid: false,
    };
  }
  const mean = sum / cnt;
  let varSum = 0;
  for (let k = start; k <= idx; k++) {
    const g = goldSeries[k] ?? 0;
    const s = silverSeries[k] ?? 0;
    if (g > 0 && s > 0) {
      const d = g / s - mean;
      varSum += d * d;
    }
  }
  const std = Math.sqrt(varSum / Math.max(cnt - 1, 1));
  const zScore = std > 1e-9 ? (ratioNow - mean) / std : 0;
  return {
    ratio: Number(ratioNow.toFixed(4)),
    mean: Number(mean.toFixed(4)),
    std: Number(std.toFixed(4)),
    zScore: Number(clamp(zScore, -6, 6).toFixed(2)),
    valid: true,
  };
}

/**
 * Strictly causal O(W) pairwise Lévy Area lead-lag score of `leaderSeries` vs `targetSeries` at `idx`.
 * Positive score => `leaderSeries` (e.g., Bullion Gold) led `targetSeries` (target is a lagging recipient!).
 * Zero array slicing, zero look-ahead.
 */
export function computeCausalLevyLagVsLeaderAtIndex(
  leaderSeries: ArrayLike<number>,
  targetSeries: ArrayLike<number>,
  idx: number,
  window = 60
): number {
  const start = Math.max(0, idx - window + 1);
  let count = 0;
  let baseL = 0;
  let baseT = 0;

  // First pass: find valid starting anchors and mean of log paths
  let sumL = 0;
  let sumT = 0;
  for (let k = start; k <= idx; k++) {
    const lv = leaderSeries[k] ?? 0;
    const tv = targetSeries[k] ?? 0;
    if (lv > 0 && tv > 0) {
      if (count === 0) {
        baseL = lv;
        baseT = tv;
      }
      sumL += Math.log(lv / baseL);
      sumT += Math.log(tv / baseT);
      count++;
    }
  }
  if (count < 15) return 0;

  const meanL = sumL / count;
  const meanT = sumT / count;

  // Second pass: sample variances
  let varL = 0;
  let varT = 0;
  for (let k = start; k <= idx; k++) {
    const lv = leaderSeries[k] ?? 0;
    const tv = targetSeries[k] ?? 0;
    if (lv > 0 && tv > 0) {
      const dl = Math.log(lv / baseL) - meanL;
      const dt = Math.log(tv / baseT) - meanT;
      varL += dl * dl;
      varT += dt * dt;
    }
  }
  const sdL = Math.sqrt(varL / Math.max(count - 1, 1));
  const sdT = Math.sqrt(varT / Math.max(count - 1, 1));
  if (sdL <= 1e-8 || sdT <= 1e-8) return 0;

  // Third pass: signed Lévy Area A(leader, target)
  let area = 0;
  let energy = 0;
  let hasPrev = false;
  let prevL = 0;
  let prevT = 0;
  for (let k = start; k <= idx; k++) {
    const lv = leaderSeries[k] ?? 0;
    const tv = targetSeries[k] ?? 0;
    if (lv > 0 && tv > 0) {
      const xl = (Math.log(lv / baseL) - meanL) / sdL;
      const xt = (Math.log(tv / baseT) - meanT) / sdT;
      if (hasPrev) {
        const dxl = xl - prevL;
        const dxt = xt - prevT;
        area += 0.5 * (prevL * dxt - prevT * dxl);
        energy += Math.sqrt(dxl * dxl + dxt * dxt);
      }
      prevL = xl;
      prevT = xt;
      hasPrev = true;
    }
  }
  const scale = Math.max(energy * 0.22, 1.0);
  return Number(clamp(Math.tanh(area / scale) * 100, -100, 100).toFixed(1));
}

export interface SilverPeerQuoteSnapshot {
  symbol: string;
  priceToman: number;
  navDiscountPct: number;
  hasRealNav: boolean;
  adtv20Toman: number;
  isLimitUpLocked: boolean;
  isLimitDownLocked: boolean;
}

export interface SilverNavArbitrageDecision {
  shouldSwitch: boolean;
  fromSymbol: string;
  toSymbol: string | null;
  spreadPct: number;
  netSpreadAfterFeesPct: number;
  reasonFa: string;
}

/**
 * Homogeneous Silver-to-Silver NAV Bubble Arbitrage Evaluator.
 * Triggers ONLY when:
 *  1) Both held Silver ETF and target Silver ETF have real uploaded/live `NAV` (`hasRealNav === true`),
 *  2) Net spread after verified ~0.24% round-trip commission is `>= +2.5%`,
 *  3) Held ETF is not limit-down locked, target ETF is not limit-up locked,
 *  4) Target ETF has real liquidity (`adtv20Toman >= 1_500_000_000` or best peer),
 *  5) 10-day cooldown since last Silver switch has elapsed.
 */
export function evaluateSilverNavArbitrageSwitch(
  heldSymbol: string,
  silverPeers: SilverPeerQuoteSnapshot[],
  daysSinceLastSilverSwitch: number,
  roundTripCostPct = 0.24
): SilverNavArbitrageDecision {
  const noSwitch = (reasonFa: string): SilverNavArbitrageDecision => ({
    shouldSwitch: false,
    fromSymbol: heldSymbol,
    toSymbol: null,
    spreadPct: 0,
    netSpreadAfterFeesPct: 0,
    reasonFa,
  });

  if (!isSilverSymbol(heldSymbol)) {
    return noSwitch('قفل ایمنی همگنی: نماد فعلی از خانواده صندوق‌های نقره نیست.');
  }
  if (daysSinceLastSilverSwitch < SILVER_NAV_ARB_COOLDOWN_DAYS) {
    return noSwitch(
      `کول‌داون ۱۰ روزه آربیتراژ نقره فعال است (${SILVER_NAV_ARB_COOLDOWN_DAYS - daysSinceLastSilverSwitch} روز باقی‌مانده).`
    );
  }
  const held = silverPeers.find((p) => p.symbol === heldSymbol);
  if (!held || !held.hasRealNav) {
    return noSwitch('داده واقعی NAV برای صندوق نقره فعلی موجود نیست؛ آربیتراژ حباب غیرفعال است.');
  }
  if (held.isLimitDownLocked) {
    return noSwitch(`صندوق «${heldSymbol}» در قفل صف فروش است؛ تبدیل به جلسه بعد موکول شد.`);
  }

  const eligibleTargets = silverPeers
    .filter(
      (p) =>
        p.symbol !== heldSymbol &&
        isSilverSymbol(p.symbol) &&
        p.hasRealNav &&
        p.priceToman > 0 &&
        !p.isLimitUpLocked &&
        p.adtv20Toman >= 1_500_000_000
    )
    .sort((a, b) => a.navDiscountPct - b.navDiscountPct);

  const bestTarget = eligibleTargets[0];
  if (!bestTarget) {
    return noSwitch('صندوق نقره همگن با NAV واقعی و نقدشوندگی کافی برای تبدیل یافت نشد.');
  }

  const grossSpreadPct = Number((held.navDiscountPct - bestTarget.navDiscountPct).toFixed(2));
  const netSpreadPct = Number((grossSpreadPct - roundTripCostPct).toFixed(2));

  if (netSpreadPct >= SILVER_NAV_ARB_MIN_SPREAD_PCT) {
    return {
      shouldSwitch: true,
      fromSymbol: heldSymbol,
      toSymbol: bestTarget.symbol,
      spreadPct: grossSpreadPct,
      netSpreadAfterFeesPct: netSpreadPct,
      reasonFa: `آربیتراژ همگن نقره: حباب «${heldSymbol}» (${held.navDiscountPct >= 0 ? '+' : ''}${held.navDiscountPct.toFixed(1)}٪) در برابر «${bestTarget.symbol}» (${bestTarget.navDiscountPct >= 0 ? '+' : ''}${bestTarget.navDiscountPct.toFixed(1)}٪) — اسپرد خالص +${netSpreadPct.toFixed(2)}٪ ≥ +۲.۵٪`,
    };
  }

  return {
    shouldSwitch: false,
    fromSymbol: heldSymbol,
    toSymbol: bestTarget.symbol,
    spreadPct: grossSpreadPct,
    netSpreadAfterFeesPct: netSpreadPct,
    reasonFa: `اسپرد خالص نقره (+${netSpreadPct.toFixed(2)}٪) کمتر از آستانه +۲.۵٪ است؛ نگهداری آرام.`,
  };
}

export interface UnifiedSignalScoreBreakdown {
  /** 0..50 points from causal V31 Thermometer valuation depth */
  thermometerDepthPts: number;
  /** 0..20 points from relative lag vs. Bullion Gold SMA90 (or Silver GSR Z-score) */
  goldRelativeLagPts: number;
  /** 0..15 points from causal 60-day Rough Path Lévy Area laggard confirmation */
  levyAreaConfirmPts: number;
  /** 0..15 points from OWN Microstructure & Censored-Queue accumulation quality */
  ownMicrostructurePts: number;
  /** True when Hard Anti-Trap Veto blocks T+1 BUY on Limit-Up Euphoria + institutional dumping */
  antiTrapVetoed: boolean;
  antiTrapReasonFa: string | null;
}

export interface UnifiedSignalScoreResult {
  /** Composite 0..100 Unified Signal Strength Score */
  unifiedScore: number;
  breakdown: UnifiedSignalScoreBreakdown;
  /** Concise human-friendly Persian verdict for Executive Leaderboard */
  verdictBadgeFa: string;
}

export interface UnifiedSignalScoreInput {
  symbol: string;
  thermometer: number;
  /** Effective entry threshold for this asset class (35 for Bourse Leaders/ETFs, 40 for Saffron/Silver, 30 for Lev, 55 for Gold) */
  entryThreshold: number;
  isLaggingGoldSma90: boolean;
  isSilver?: boolean;
  silverGsrZScore?: number | null;
  /** Causal 60D Lévy Area score where Gold leads this asset (> 0 means asset is a laggard recipient) */
  levyGoldLeadScore: number;
  hasValidOwn: boolean;
  bpr3d: number;
  iofi5dPct: number;
  sellerExhaustion: boolean;
  /** Institutional net flow as % of daily volume (-100..+100; <= -25% indicates heavy institutional dumping) */
  instNetFlowPct: number;
  /** Causal Hawkes-inspired queue excitation [0..100] */
  hawkesExcitationScore: number;
  queueStatus: 'NORMAL' | 'LIMIT_UP_LOCK' | 'LIMIT_DOWN_LOCK' | 'EOD_PUMP_TRAP';
  navDiscountPct: number;
  actionType: string;
  isDeepLeader?: boolean;
}

/**
 * Pure, strictly causal Unified Signal Strength Scorer (0..100) + Hard Anti-Trap Veto.
 *
 * Weights (total 100 pts):
 *  - Core Valuation Depth (Thermometer): 50 pts
 *  - Relative Lag vs. Bullion Gold / GSR: 20 pts
 *  - Rough Path Lévy Area Confirmation: 15 pts
 *  - OWN Microstructure & Censored-Queue Guard: 15 pts (+ Hard Anti-Trap Veto)
 */
export function computeUnifiedSignalScore(
  input: UnifiedSignalScoreInput
): UnifiedSignalScoreResult {
  const thermo = clamp(input.thermometer, 0, 100);
  const entryRef = clamp(input.entryThreshold, 20, 60);

  // 1. Core Valuation Depth (0..50 pts)
  // Deep bottom (thermo <= 15) -> 50 pts; right at entryRef (e.g. 35) -> 34 pts; neutral 50 -> 20 pts; top 85 -> 2 pts
  let thermometerDepthPts = 0;
  if (thermo <= entryRef) {
    const depthFrac = clamp((entryRef - thermo) / Math.max(entryRef - 10, 10), 0, 1);
    thermometerDepthPts = 34 + depthFrac * 16;
  } else {
    const aboveFrac = clamp((thermo - entryRef) / Math.max(90 - entryRef, 10), 0, 1);
    thermometerDepthPts = Math.max(0, 34 * (1 - aboveFrac));
  }
  thermometerDepthPts = Number(clamp(thermometerDepthPts, 0, 50).toFixed(1));

  // 2. Relative Lag vs. Bullion Gold or Silver GSR Cheapness (0..20 pts)
  let goldRelativeLagPts = 4;
  if (input.isSilver && input.silverGsrZScore !== null && input.silverGsrZScore !== undefined) {
    if (input.silverGsrZScore >= 2.0) goldRelativeLagPts = 20;
    else if (input.silverGsrZScore >= 1.5) goldRelativeLagPts = 17;
    else if (input.silverGsrZScore >= 0.8) goldRelativeLagPts = 11;
    else if (input.silverGsrZScore > 0) goldRelativeLagPts = 6;
    else goldRelativeLagPts = 0;
  } else if (input.isLaggingGoldSma90) {
    goldRelativeLagPts = input.navDiscountPct <= -3.0 ? 20 : 16;
  } else {
    goldRelativeLagPts = input.navDiscountPct <= -3.0 ? 10 : 4;
  }
  goldRelativeLagPts = Number(clamp(goldRelativeLagPts, 0, 20).toFixed(1));

  // 3. Rough Path Lévy Area Capital-Wave Confirmation (0..15 pts)
  // levyGoldLeadScore > 0 => Gold moved first and this asset is a lagging recipient of the capital wave
  let levyAreaConfirmPts = 6;
  const levy = clamp(input.levyGoldLeadScore, -100, 100);
  if (levy >= 30) levyAreaConfirmPts = 15;
  else if (levy >= 12) levyAreaConfirmPts = 12;
  else if (levy >= 0) levyAreaConfirmPts = 8;
  else if (levy >= -20) levyAreaConfirmPts = 4;
  else levyAreaConfirmPts = 1;
  levyAreaConfirmPts = Number(clamp(levyAreaConfirmPts, 0, 15).toFixed(1));

  // 4. OWN Microstructure & Censored-Queue Guard (0..15 pts + Hard Anti-Trap Veto)
  const isLimitUpTrap =
    input.queueStatus === 'LIMIT_UP_LOCK' &&
    input.instNetFlowPct <= -25.0;
  const isEuphoricDumpTrap =
    (input.queueStatus === 'LIMIT_UP_LOCK' || input.queueStatus === 'EOD_PUMP_TRAP') &&
    input.instNetFlowPct <= -25.0 &&
    input.hawkesExcitationScore >= 40;
  const antiTrapVetoed = isLimitUpTrap || isEuphoricDumpTrap;
  const antiTrapReasonFa = antiTrapVetoed
    ? `تله صف خرید و تخلیه سنگین حقوقی (خالص حقوقی ${input.instNetFlowPct.toFixed(1)}٪ · هاوکز ${input.hawkesExcitationScore.toFixed(0)}/100) — ورود T+1 مسدود شد`
    : null;

  let ownMicrostructurePts = 6;
  if (antiTrapVetoed) {
    ownMicrostructurePts = 0;
  } else if (input.hasValidOwn) {
    let pts = 5;
    if (input.bpr3d >= 1.35) pts += 4;
    else if (input.bpr3d >= 1.15) pts += 2.5;
    else if (input.bpr3d < 0.8) pts -= 2;

    if (input.sellerExhaustion) pts += 3.5;
    if (input.queueStatus === 'LIMIT_DOWN_LOCK' && (input.bpr3d >= 1.2 || input.instNetFlowPct >= 10)) {
      pts += 2.5; // Hidden accumulation in limit-down queue
    }
    if (input.iofi5dPct >= 8) pts += 1.5;
    else if (input.iofi5dPct <= -15) pts -= 2;

    if (input.isDeepLeader) pts += 0.5;
    ownMicrostructurePts = pts;
  } else if (input.isDeepLeader) {
    ownMicrostructurePts = 7;
  }
  ownMicrostructurePts = Number(clamp(ownMicrostructurePts, 0, 15).toFixed(1));

  const rawSum =
    thermometerDepthPts + goldRelativeLagPts + levyAreaConfirmPts + ownMicrostructurePts;
  // Cap score severely when Hard Anti-Trap Veto fires so it can never rank as a top buy
  const unifiedScore = antiTrapVetoed
    ? Math.min(18, Math.round(rawSum * 0.25))
    : Math.round(clamp(rawSum, 0, 100));

  let verdictBadgeFa = 'نگهداری آرام';
  if (antiTrapVetoed) {
    verdictBadgeFa = 'تله صف خرید — نخر';
  } else if (input.actionType === 'BUY_TRANCHE' || input.actionType === 'SNIPER_BUY') {
    verdictBadgeFa = unifiedScore >= 75 ? 'فرصت ممتاز خرید' : 'آماده خرید پله‌ای';
  } else if (
    input.actionType === 'SELL_TRANCHE' ||
    input.actionType === 'SNIPER_BUBBLE_EXIT' ||
    input.actionType === 'TRIM_BUBBLE'
  ) {
    verdictBadgeFa = 'آماده فروش / سیو سود';
  } else if (input.actionType === 'BLOCKED') {
    verdictBadgeFa = 'ورود مسدود (حفاظ ایمنی)';
  } else if (thermo <= entryRef + 5) {
    verdictBadgeFa = 'زیر ذره‌بین خرید';
  }

  return {
    unifiedScore,
    breakdown: {
      thermometerDepthPts,
      goldRelativeLagPts,
      levyAreaConfirmPts,
      ownMicrostructurePts,
      antiTrapVetoed,
      antiTrapReasonFa,
    },
    verdictBadgeFa,
  };
}

/**
 * Pure deterministic comparator for scarce capital competition across ALL eligible Buy candidates.
 * Used identically inside `runV31Backtest` and `evaluateBankerV31Signals`.
 */
export function rankUnifiedBuyCandidates<
  T extends {
    unifiedScore?: number;
    confidencePct: number;
    thermometer: number;
    symbol: string;
    antiTrapVetoed?: boolean;
  },
>(candidates: T[]): T[] {
  return [...candidates]
    .filter((c) => !c.antiTrapVetoed)
    .sort((a, b) => {
      const sa = a.unifiedScore ?? a.confidencePct;
      const sb = b.unifiedScore ?? b.confidencePct;
      if (sb !== sa) return sb - sa;
      if (b.confidencePct !== a.confidencePct) return b.confidencePct - a.confidencePct;
      if (a.thermometer !== b.thermometer) return a.thermometer - b.thermometer;
      return a.symbol.localeCompare(b.symbol, 'fa');
    });
}
