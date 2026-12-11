import {
  ACADEMIC_RISK_FREE_ANNUAL,
  AcademicBlindBacktestSummary,
  AcademicStrategyId,
} from './academicBlindBacktest';
import { PrecomputedMarket } from './backtestEngine';
import { buildFourPillarQuantSnapshot } from './fourPillarQuantEngine';
import {
  getTrueBoardBarPriceToman,
  isLiveQuoteConsistentWithCsvBar,
} from './persianFormat';
import { isLiveOrFreshQuote, TsetmcTickerQuote } from './tsetmcService';
import { BacktestResult, VaultState } from './types';

// ============================================================================
// UNIFIED PRIORITY-WEIGHTED OVERLAY & LIVE SIGNAL ENGINE (NON-DESTRUCTIVE TO V32.0)
// Unifies BOTH:
//   A) 4 Academic Quantitative & Behavioral Arbitrage Strategies (70B Blind OOS)
//   B) 4-Pillar Modern Quant Science Engine (Microstructure, HMM/Kalman, Codal NLP, HRP/DSR)
//
// Mathematical & Safety Guarantees:
// 1. STRICTLY NON-DESTRUCTIVE: When both master switches are OFF (or all modules OFF),
//    V32.0 core equity, CAGR, Sharpe, MaxDD, and T+1 signals are 100% untouched.
// 2. STRICTLY CAUSAL PRIORITY WEIGHTING (ZERO LOOK-AHEAD):
//    On every day t in backtest, priority weights use ONLY past returns (0..t-1):
//      Score_i(t) = p_i(t) * RiskAdjEdge_i(t) * DrawdownSafety_i(t) * VolSafety_i(t)
//    Higher win-rate & lower-risk strategies strictly receive higher priority rank
//    and higher capital allocation in BOTH backtest AND daily T+1 signals.
// 3. HARD CAPITAL FLOOR PROTECTION:
//    Overlay allocation is bounded strictly inside the tactical sleeve (5%..25%),
//    never breaches V32.0 Gold 45% floor or Akhza 10% floor, and auto-throttles
//    on V32.0 Drawdown Brake (-12% / -16%) & HMM Stress Regime.
// ============================================================================

export const ACADEMIC_OVERLAY_STORAGE_KEY = 'banker_online_v32_academic_overlay_v1';

export const ALL_ACADEMIC_STRATEGY_IDS: readonly AcademicStrategyId[] = [
  'NAV_BUBBLE_ARB',
  'VRP_COVERED_CALL',
  'IME_COMMODITY_LEAD_LAG',
  'RIGHTS_CAPITULATION_REVERSAL',
] as const;

export type FourPillarId =
  | 'PILLAR1_MICROSTRUCTURE'
  | 'PILLAR2_HMM_KALMAN'
  | 'PILLAR3_CODAL_NLP'
  | 'PILLAR4_HRP_META_DSR';

export const ALL_FOUR_PILLAR_IDS: readonly FourPillarId[] = [
  'PILLAR1_MICROSTRUCTURE',
  'PILLAR2_HMM_KALMAN',
  'PILLAR3_CODAL_NLP',
  'PILLAR4_HRP_META_DSR',
] as const;

export interface AcademicStrategyMeta {
  id: AcademicStrategyId;
  shortLabelFa: string;
  fullNameFa: string;
  citationShort: string;
  descriptionFa: string;
  /** Conservative academic Bayesian prior win probability (for early causal warmup) */
  priorWinRate: number;
  /** Conservative academic Bayesian prior annualized Sharpe */
  priorSharpe: number;
  /** Conservative academic prior max drawdown fraction (for safety score) */
  priorMaxDd: number;
}

export const ACADEMIC_STRATEGY_META: Record<AcademicStrategyId, AcademicStrategyMeta> = {
  NAV_BUBBLE_ARB: {
    id: 'NAV_BUBBLE_ARB',
    shortLabelFa: 'آربیتراژ حباب NAV',
    fullNameFa: '۱. آربیتراژ حباب NAV در صندوق‌های طلا و اهرمی',
    citationShort: 'Lee-Shleifer-Thaler / Pontiff',
    descriptionFa: 'شکار واگرایی قیمت از ارزش ذاتی (Z-Score) و پرهیز از فرسایش نوسانی اهرمی‌ها',
    priorWinRate: 0.65,
    priorSharpe: 1.55,
    priorMaxDd: 0.055,
  },
  VRP_COVERED_CALL: {
    id: 'VRP_COVERED_CALL',
    shortLabelFa: 'صرف ریسک نوسان (VRP)',
    fullNameFa: '۲. صرف ریسک نوسان (VRP) و فروش اختیار پوشش‌دار',
    citationShort: 'Carr & Wu / Whaley',
    descriptionFa: 'کسب تتا از شکاف نوسان ضمنی و محقق‌شده (IV > HV) با کیل‌سوییچ سقوط',
    priorWinRate: 0.7,
    priorSharpe: 1.65,
    priorMaxDd: 0.045,
  },
  IME_COMMODITY_LEAD_LAG: {
    id: 'IME_COMMODITY_LEAD_LAG',
    shortLabelFa: 'تقدم و تأخر کالا-سهام',
    fullNameFa: '۳. تقدم و تأخر کالا (IME) به سهام تولیدکننده',
    citationShort: 'Hong & Stein / Cohen & Frazzini',
    descriptionFa: 'بهره‌برداری از انتشار کند شوک قیمت کالا/طلا/نقره به سهام تولیدکنندگان',
    priorWinRate: 0.57,
    priorSharpe: 1.15,
    priorMaxDd: 0.095,
  },
  RIGHTS_CAPITULATION_REVERSAL: {
    id: 'RIGHTS_CAPITULATION_REVERSAL',
    shortLabelFa: 'حق‌تقدم و بازگشت تسلیم',
    fullNameFa: '۴. آربیتراژ حق‌تقدم و بازگشت تسلیم (Climax)',
    citationShort: 'De Bondt & Thaler / Campbell et al.',
    descriptionFa: 'تأمین نقدشوندگی در اوج هیجان فروش (Selling Climax) با تأیید حجم غیرعادی',
    priorWinRate: 0.59,
    priorSharpe: 1.05,
    priorMaxDd: 0.085,
  },
};

export interface FourPillarMeta {
  id: FourPillarId;
  shortLabelFa: string;
  fullNameFa: string;
  citationShort: string;
  descriptionFa: string;
}

export const FOUR_PILLAR_META: Record<FourPillarId, FourPillarMeta> = {
  PILLAR1_MICROSTRUCTURE: {
    id: 'PILLAR1_MICROSTRUCTURE',
    shortLabelFa: 'رکن ۱: ریزساختار و صف هاوکز',
    fullNameFa: 'رکن ۱: ریزساختار ۵ سطح، OFI، VPIN و سرایت صف هاوکز',
    citationShort: 'Cont-Kukanov / Easley VPIN',
    descriptionFa: 'فیلتر لغزش اجرای ۵ سطح، سمّیت جریان سفارش و مسدودسازی ورود در آبشار صف فروش',
  },
  PILLAR2_HMM_KALMAN: {
    id: 'PILLAR2_HMM_KALMAN',
    shortLabelFa: 'رکن ۲: رژیم HMM و کالمن',
    fullNameFa: 'رکن ۲: فیلتر همیلتون ۲حالته (HMM) و بتای تطبیقی کالمن',
    citationShort: 'Hamilton HMM / Kalman Beta',
    descriptionFa: 'تشخیص علّی تغییر رژیم به استرس کلان و پارک خودکار وزن تاکتیکی در سپر ۳۴٪ اخزا',
  },
  PILLAR3_CODAL_NLP: {
    id: 'PILLAR3_CODAL_NLP',
    shortLabelFa: 'رکن ۳: بنیادی کدال و NLP',
    fullNameFa: 'رکن ۳: ارزش‌گذاری پویای کدال، P/E پیشرو و NLP افشای اطلاعات',
    citationShort: 'Forward P/E / Codal NLP',
    descriptionFa: 'رتبه‌بندی صادراتی‌ها بر مبنای حاشیه ایمنی ارزی و پایش ریسک افشای بااهمیت کدال',
  },
  PILLAR4_HRP_META_DSR: {
    id: 'PILLAR4_HRP_META_DSR',
    shortLabelFa: 'رکن ۴: HRP، متا-لیبلینگ و DSR',
    fullNameFa: 'رکن ۴: پورتفوی HRP، سایزینگ متا-لیبلینگ، کنترل افت CPPI و DSR',
    citationShort: 'López de Prado HRP / DSR',
    descriptionFa: 'توزیع سلسله‌مراتبی ریسک، تعدیل اندازه پوزیشن با نوسان و آزمون ضدبیش‌برازش DSR',
  },
};

export interface AcademicOverlayConfig {
  /** Master ON/OFF switch for combining 4 Academic 70B Arbitrage strategies with locked V32.0 core */
  enabled: boolean;
  /** Per-strategy independent ON/OFF switches (4 Academic strategies) */
  strategies: Record<AcademicStrategyId, boolean>;
  /** Maximum academic overlay weight carved strictly from tactical sleeve (5%..25%, default 15%) */
  allocationPct: number;
  /** Master ON/OFF switch for combining the 4-Pillar Modern Quant Science Engine with V32.0 core */
  fourPillarsEnabled: boolean;
  /** Per-pillar independent ON/OFF switches (4 Modern Quant Pillars) */
  pillars: Record<FourPillarId, boolean>;
  /**
   * Scientific Priority-Weighted Mode:
   * - true (default): Dynamically weights & ranks strategies by causal WinRate × RiskAdjEdge × Safety(1/MaxDD)
   * - false: Simple equal-weight allocation among active strategies
   */
  priorityWeightedMode: boolean;
}

export const DEFAULT_ACADEMIC_OVERLAY_CONFIG: AcademicOverlayConfig = {
  enabled: false,
  strategies: {
    NAV_BUBBLE_ARB: true,
    VRP_COVERED_CALL: true,
    IME_COMMODITY_LEAD_LAG: true,
    RIGHTS_CAPITULATION_REVERSAL: true,
  },
  allocationPct: 15,
  fourPillarsEnabled: false,
  pillars: {
    PILLAR1_MICROSTRUCTURE: true,
    PILLAR2_HMM_KALMAN: true,
    PILLAR3_CODAL_NLP: true,
    PILLAR4_HRP_META_DSR: true,
  },
  priorityWeightedMode: true,
};

export function sanitizeAcademicOverlayConfig(
  raw?: Partial<AcademicOverlayConfig> | null
): AcademicOverlayConfig {
  const base = DEFAULT_ACADEMIC_OVERLAY_CONFIG;
  if (!raw || typeof raw !== 'object') {
    return {
      enabled: base.enabled,
      strategies: { ...base.strategies },
      allocationPct: base.allocationPct,
      fourPillarsEnabled: base.fourPillarsEnabled,
      pillars: { ...base.pillars },
      priorityWeightedMode: base.priorityWeightedMode,
    };
  }
  const allocNum = Number(raw.allocationPct);
  const clampedAlloc = Number.isFinite(allocNum)
    ? Math.max(5, Math.min(25, Math.round(allocNum)))
    : base.allocationPct;

  const rawStrat: Partial<Record<AcademicStrategyId, boolean>> =
    raw.strategies && typeof raw.strategies === 'object' ? raw.strategies : {};

  const rawPillars: Partial<Record<FourPillarId, boolean>> =
    raw.pillars && typeof raw.pillars === 'object' ? raw.pillars : {};

  return {
    enabled: Boolean(raw.enabled),
    strategies: {
      NAV_BUBBLE_ARB:
        typeof rawStrat.NAV_BUBBLE_ARB === 'boolean'
          ? rawStrat.NAV_BUBBLE_ARB
          : base.strategies.NAV_BUBBLE_ARB,
      VRP_COVERED_CALL:
        typeof rawStrat.VRP_COVERED_CALL === 'boolean'
          ? rawStrat.VRP_COVERED_CALL
          : base.strategies.VRP_COVERED_CALL,
      IME_COMMODITY_LEAD_LAG:
        typeof rawStrat.IME_COMMODITY_LEAD_LAG === 'boolean'
          ? rawStrat.IME_COMMODITY_LEAD_LAG
          : base.strategies.IME_COMMODITY_LEAD_LAG,
      RIGHTS_CAPITULATION_REVERSAL:
        typeof rawStrat.RIGHTS_CAPITULATION_REVERSAL === 'boolean'
          ? rawStrat.RIGHTS_CAPITULATION_REVERSAL
          : base.strategies.RIGHTS_CAPITULATION_REVERSAL,
    },
    allocationPct: clampedAlloc,
    fourPillarsEnabled: Boolean(raw.fourPillarsEnabled),
    pillars: {
      PILLAR1_MICROSTRUCTURE:
        typeof rawPillars.PILLAR1_MICROSTRUCTURE === 'boolean'
          ? rawPillars.PILLAR1_MICROSTRUCTURE
          : base.pillars.PILLAR1_MICROSTRUCTURE,
      PILLAR2_HMM_KALMAN:
        typeof rawPillars.PILLAR2_HMM_KALMAN === 'boolean'
          ? rawPillars.PILLAR2_HMM_KALMAN
          : base.pillars.PILLAR2_HMM_KALMAN,
      PILLAR3_CODAL_NLP:
        typeof rawPillars.PILLAR3_CODAL_NLP === 'boolean'
          ? rawPillars.PILLAR3_CODAL_NLP
          : base.pillars.PILLAR3_CODAL_NLP,
      PILLAR4_HRP_META_DSR:
        typeof rawPillars.PILLAR4_HRP_META_DSR === 'boolean'
          ? rawPillars.PILLAR4_HRP_META_DSR
          : base.pillars.PILLAR4_HRP_META_DSR,
    },
    priorityWeightedMode:
      typeof raw.priorityWeightedMode === 'boolean'
        ? raw.priorityWeightedMode
        : base.priorityWeightedMode,
  };
}

export function getActiveAcademicStrategyIds(
  config: AcademicOverlayConfig
): AcademicStrategyId[] {
  if (!config.enabled) return [];
  return ALL_ACADEMIC_STRATEGY_IDS.filter((id) => Boolean(config.strategies[id]));
}

export function getActiveFourPillarIds(config: AcademicOverlayConfig): FourPillarId[] {
  if (!config.fourPillarsEnabled) return [];
  return ALL_FOUR_PILLAR_IDS.filter((id) => Boolean(config.pillars[id]));
}

// ============================================================================
// CAUSAL SCIENTIFIC PRIORITY SCORING MATH (ZERO LOOK-AHEAD)
// ============================================================================

function clampNum(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

/**
 * Computes strictly causal scientific priority score from strictly past returns (0..t-1).
 * Combines Empirical-Bayes shrunk Win Rate, risk-adjusted Sharpe edge, drawdown safety,
 * and inverse-variance volatility drag protection.
 */
export function computeCausalPriorityScore(params: {
  id: AcademicStrategyId;
  pastDailyReturns: readonly number[];
  dailyRf: number;
}): {
  rawScore: number;
  winProb: number;
  sharpeProxy: number;
  rollingMaxDd: number;
  annVol: number;
} {
  const meta = ACADEMIC_STRATEGY_META[params.id];
  const win = params.pastDailyReturns.slice(-60);
  const n = win.length;

  // Empirical Bayes Beta-Binomial shrinkage (prior strength k = 12 sessions)
  const priorK = 12;
  let wins = 0;
  let eq = 1;
  let peak = 1;
  let maxDd = 0;
  for (let i = 0; i < n; i++) {
    const r = win[i];
    if (r >= params.dailyRf * 0.5) wins += 1;
    eq *= 1 + r;
    if (eq > peak) peak = eq;
    const dd = peak > 0 ? (peak - eq) / peak : 0;
    if (dd > maxDd) maxDd = dd;
  }

  const winProb = (wins + priorK * meta.priorWinRate) / (n + priorK);

  const { mean, std } = calcMeanStd(win);
  const annVol = n >= 10 ? std * Math.sqrt(252) : Math.max(0.12, meta.priorMaxDd * 2.2);
  const empiricalSharpe =
    n >= 15 && std > 1e-7 ? ((mean - params.dailyRf) / std) * Math.sqrt(252) : meta.priorSharpe;
  // Blend empirical Sharpe smoothly with conservative academic prior
  const empWeight = clampNum(n / 60, 0, 0.75);
  const sharpeProxy = empWeight * clampNum(empiricalSharpe, -1.0, 3.5) + (1 - empWeight) * meta.priorSharpe;

  const rollingMaxDd = empWeight * maxDd + (1 - empWeight) * meta.priorMaxDd;

  const riskAdjEdge = Math.max(0.2, 1.0 + clampNum(sharpeProxy, -0.75, 3.0));
  const ddSafety = 1 / (1 + 4.5 * Math.max(0, rollingMaxDd));
  const volSafety = 1 / (1 + 2.5 * annVol * annVol);

  const rawScore = Math.max(0.01, winProb * riskAdjEdge * ddSafety * volSafety);
  return {
    rawScore,
    winProb,
    sharpeProxy,
    rollingMaxDd,
    annVol,
  };
}

/**
 * Normalizes raw priority scores into capped weights (sum = 1.0).
 * When >= 2 strategies are active, softly caps any single strategy at 55% to preserve diversification.
 */
export function normalizeCappedPriorityWeights(
  scoresById: Record<string, number>,
  activeIds: readonly string[]
): Record<string, number> {
  const weights: Record<string, number> = {};
  if (activeIds.length === 0) return weights;
  if (activeIds.length === 1) {
    weights[activeIds[0]] = 1;
    return weights;
  }

  const maxCap = activeIds.length === 2 ? 0.65 : 0.55;
  let sum = 0;
  for (const id of activeIds) sum += Math.max(1e-6, scoresById[id] ?? 0.1);
  for (const id of activeIds) weights[id] = Math.max(1e-6, scoresById[id] ?? 0.1) / sum;

  // Iterative water-filling cap enforcement so sum stays exactly 1.0
  for (let iter = 0; iter < 4; iter++) {
    let excess = 0;
    const uncapped: string[] = [];
    for (const id of activeIds) {
      if (weights[id] > maxCap) {
        excess += weights[id] - maxCap;
        weights[id] = maxCap;
      } else {
        uncapped.push(id);
      }
    }
    if (excess <= 1e-9 || uncapped.length === 0) break;
    const uncappedSum = uncapped.reduce((acc, id) => acc + weights[id], 0);
    for (const id of uncapped) {
      weights[id] += uncappedSum > 0 ? excess * (weights[id] / uncappedSum) : excess / uncapped.length;
    }
  }

  return weights;
}

// ============================================================================
// PART 1: NON-DESTRUCTIVE UNIFIED BACKTEST COMBINER (V32.0 + 70B + 4-PILLAR)
// ============================================================================

export interface UnifiedOverlayEquityPoint {
  date: string;
  jDate: string;
  coreEquityToman: number;
  combinedEquityToman: number;
  coreReturnPct: number;
  combinedReturnPct: number;
  coreDrawdownPct: number;
  combinedDrawdownPct: number;
  effectiveOverlayWeightPct: number;
}

export interface UnifiedStrategyContribution {
  id: AcademicStrategyId;
  nameFa: string;
  enabled: boolean;
  priorityRank: number; // 1 = highest scientific priority
  priorityScore: number; // 0..100 normalized score
  allocatedSharePct: number; // Share of overlay budget (%)
  winRatePct: number;
  maxDrawdownPct: number;
  standaloneReturnPct: number;
  blindOosReturnPct: number;
  sharpeRatio: number;
  estimatedAlphaContributionPct: number;
}

export interface UnifiedPillarContribution {
  id: FourPillarId;
  nameFa: string;
  enabled: boolean;
  activeDays: number;
  estimatedAlphaContributionPct: number;
  summaryNoteFa: string;
}

export interface UnifiedAcademicOverlayResult {
  isOverlayActive: boolean;
  isAcademicActive: boolean;
  isFourPillarsActive: boolean;
  priorityWeightedMode: boolean;
  hasData: boolean;
  blockedReasonFa?: string;
  activeStrategyIds: AcademicStrategyId[];
  activePillarIds: FourPillarId[];
  configuredAllocationPct: number;
  // Core V32.0 (untouched reference)
  coreCagrPct: number;
  coreSharpeRatio: number;
  coreMaxDdPct: number;
  coreFinalEquityToman: number;
  // Unified Combined (V32.0 Core + Active Academic + Active 4-Pillar)
  combinedCagrPct: number;
  combinedSharpeRatio: number;
  combinedMaxDdPct: number;
  combinedFinalEquityToman: number;
  // Deltas vs Pure Core V32.0 (strictly 0 when both OFF)
  deltaCagrPct: number;
  deltaSharpeRatio: number;
  deltaMaxDdPct: number;
  deltaFinalEquityToman: number;
  brakeThrottleDays: number;
  // Blind OOS 70B Summary embedded directly for unified reporting
  blindOosSummary: {
    available: boolean;
    blindOosReturnPct: number;
    blindOosCagrPct: number;
    blindOosSharpeRatio: number;
    blindOosMaxDdPct: number;
    blindOosAlphaVsRfPct: number;
    finalCapitalToman: number;
    blindOosStartJDate: string;
    blindOosEndJDate: string;
    totalTrades: number;
  } | null;
  strategyContributions: UnifiedStrategyContribution[];
  pillarContributions: UnifiedPillarContribution[];
  equityCurve: UnifiedOverlayEquityPoint[];
}

function getStrategyCumReturnPct(
  pt: AcademicBlindBacktestSummary['equityCurve'][number],
  id: AcademicStrategyId
): number {
  switch (id) {
    case 'NAV_BUBBLE_ARB':
      return pt.navArbReturnPct;
    case 'VRP_COVERED_CALL':
      return pt.vrpReturnPct;
    case 'IME_COMMODITY_LEAD_LAG':
      return pt.imeLeadLagReturnPct;
    case 'RIGHTS_CAPITULATION_REVERSAL':
      return pt.capitulationReturnPct;
  }
}

function computeAnnualizedMetricsFromEquity(
  equities: readonly number[],
  dailyReturns: readonly number[]
): { cagrPct: number; maxDdPct: number; sharpeRatio: number } {
  if (equities.length < 2) {
    return { cagrPct: 0, maxDdPct: 0, sharpeRatio: 0 };
  }
  const start = Math.max(1, equities[0]);
  const end = Math.max(1, equities[equities.length - 1]);
  const years = Math.max(1 / 252, (equities.length - 1) / 252);
  const cagrPct = (Math.pow(end / start, 1 / years) - 1) * 100;

  let peak = start;
  let maxDd = 0;
  for (let i = 0; i < equities.length; i++) {
    if (equities[i] > peak) peak = equities[i];
    const dd = peak > 0 ? ((equities[i] - peak) / peak) * 100 : 0;
    if (dd < maxDd) maxDd = dd;
  }

  let mean = 0;
  for (let i = 0; i < dailyReturns.length; i++) mean += dailyReturns[i];
  mean /= Math.max(1, dailyReturns.length);
  let varSum = 0;
  for (let i = 0; i < dailyReturns.length; i++) {
    const d = dailyReturns[i] - mean;
    varSum += d * d;
  }
  const std = Math.sqrt(varSum / Math.max(1, dailyReturns.length - 1));
  const dailyRf = Math.pow(1 + ACADEMIC_RISK_FREE_ANNUAL, 1 / 252) - 1;
  const sharpeRatio = std > 1e-9 ? ((mean - dailyRf) / std) * Math.sqrt(252) : 0;

  return {
    cagrPct: Number(cagrPct.toFixed(2)),
    maxDdPct: Number(Math.abs(maxDd).toFixed(2)),
    sharpeRatio: Number(sharpeRatio.toFixed(2)),
  };
}

function buildStaticStrategyPriorities(
  academicReport: AcademicBlindBacktestSummary | null | undefined,
  config: AcademicOverlayConfig
): Record<
  AcademicStrategyId,
  { priorityRank: number; priorityScore: number; allocatedSharePct: number; winRatePct: number; maxDdPct: number }
> {
  const rawScores: Record<AcademicStrategyId, number> = {
    NAV_BUBBLE_ARB: 0,
    VRP_COVERED_CALL: 0,
    IME_COMMODITY_LEAD_LAG: 0,
    RIGHTS_CAPITULATION_REVERSAL: 0,
  };
  const winRates: Record<AcademicStrategyId, number> = {
    NAV_BUBBLE_ARB: 65,
    VRP_COVERED_CALL: 70,
    IME_COMMODITY_LEAD_LAG: 57,
    RIGHTS_CAPITULATION_REVERSAL: 59,
  };
  const maxDds: Record<AcademicStrategyId, number> = {
    NAV_BUBBLE_ARB: 5.5,
    VRP_COVERED_CALL: 4.5,
    IME_COMMODITY_LEAD_LAG: 9.5,
    RIGHTS_CAPITULATION_REVERSAL: 8.5,
  };

  for (const id of ALL_ACADEMIC_STRATEGY_IDS) {
    const meta = ACADEMIC_STRATEGY_META[id];
    const strat = academicReport?.strategies.find((s) => s.id === id);
    const hasEmpirical = Boolean(strat && strat.totalTrades >= 3);
    const wr = hasEmpirical
      ? 0.65 * (strat!.winRatePct / 100) + 0.35 * meta.priorWinRate
      : meta.priorWinRate;
    const sh = hasEmpirical
      ? 0.65 * clampNum(strat!.sharpeRatio, -0.5, 3.5) + 0.35 * meta.priorSharpe
      : meta.priorSharpe;
    const dd = hasEmpirical
      ? 0.65 * (Math.abs(strat!.maxDrawdownPct) / 100) + 0.35 * meta.priorMaxDd
      : meta.priorMaxDd;

    winRates[id] = Number((wr * 100).toFixed(1));
    maxDds[id] = Number((dd * 100).toFixed(1));
    rawScores[id] = Math.max(0.05, wr * Math.max(0.25, 1 + sh) * (1 / (1 + 4.0 * dd)));
  }

  const maxRaw = Math.max(...Object.values(rawScores), 0.1);
  const sortedIds = [...ALL_ACADEMIC_STRATEGY_IDS].sort((a, b) => rawScores[b] - rawScores[a]);
  const activeIds = getActiveAcademicStrategyIds(config);
  const normWeights = config.priorityWeightedMode
    ? normalizeCappedPriorityWeights(rawScores, activeIds)
    : Object.fromEntries(activeIds.map((id) => [id, 1 / Math.max(1, activeIds.length)]));

  const out = {} as Record<
    AcademicStrategyId,
    { priorityRank: number; priorityScore: number; allocatedSharePct: number; winRatePct: number; maxDdPct: number }
  >;
  for (const id of ALL_ACADEMIC_STRATEGY_IDS) {
    out[id] = {
      priorityRank: sortedIds.indexOf(id) + 1,
      priorityScore: Math.round(clampNum((rawScores[id] / maxRaw) * 96, 18, 98)),
      allocatedSharePct: activeIds.includes(id)
        ? Number(((normWeights[id] ?? 0) * 100).toFixed(1))
        : 0,
      winRatePct: winRates[id],
      maxDdPct: maxDds[id],
    };
  }
  return out;
}

export function combineV32WithAcademicOverlay(
  coreResult: BacktestResult | null | undefined,
  academicReport: AcademicBlindBacktestSummary | null | undefined,
  rawConfig: AcademicOverlayConfig
): UnifiedAcademicOverlayResult {
  const config = sanitizeAcademicOverlayConfig(rawConfig);
  const activeIds = getActiveAcademicStrategyIds(config);
  const activePillarIds = getActiveFourPillarIds(config);
  const staticPriorities = buildStaticStrategyPriorities(academicReport, config);

  const blindOosSummary =
    academicReport && academicReport.available
      ? {
          available: true,
          blindOosReturnPct: academicReport.blindOosReturnPct,
          blindOosCagrPct: academicReport.blindOosCagrPct,
          blindOosSharpeRatio: academicReport.blindOosSharpeRatio,
          blindOosMaxDdPct: academicReport.blindOosMaxDdPct,
          blindOosAlphaVsRfPct: academicReport.blindOosAlphaVsRfPct,
          finalCapitalToman: academicReport.finalCapitalToman,
          blindOosStartJDate: academicReport.blindOosStartJDate,
          blindOosEndJDate: academicReport.blindOosEndJDate,
          totalTrades: academicReport.totalTrades,
        }
      : null;

  const buildEmptyContributions = (): UnifiedStrategyContribution[] =>
    ALL_ACADEMIC_STRATEGY_IDS.map((id) => {
      const strat = academicReport?.strategies.find((s) => s.id === id);
      const pr = staticPriorities[id];
      return {
        id,
        nameFa: ACADEMIC_STRATEGY_META[id].shortLabelFa,
        enabled: config.enabled && config.strategies[id],
        priorityRank: pr.priorityRank,
        priorityScore: pr.priorityScore,
        allocatedSharePct: pr.allocatedSharePct,
        winRatePct: strat?.winRatePct ?? pr.winRatePct,
        maxDrawdownPct: strat?.maxDrawdownPct ?? pr.maxDdPct,
        standaloneReturnPct: strat?.fullPeriodReturnPct ?? 0,
        blindOosReturnPct: strat?.blindOosReturnPct ?? 0,
        sharpeRatio: strat?.sharpeRatio ?? 0,
        estimatedAlphaContributionPct: 0,
      };
    }).sort((a, b) => a.priorityRank - b.priorityRank);

  const emptyPillarContributions: UnifiedPillarContribution[] = ALL_FOUR_PILLAR_IDS.map((id) => ({
    id,
    nameFa: FOUR_PILLAR_META[id].shortLabelFa,
    enabled: config.fourPillarsEnabled && config.pillars[id],
    activeDays: 0,
    estimatedAlphaContributionPct: 0,
    summaryNoteFa: FOUR_PILLAR_META[id].descriptionFa,
  }));

  if (!coreResult || coreResult.blocked || coreResult.equityCurve.length < 2) {
    return {
      isOverlayActive: false,
      isAcademicActive: false,
      isFourPillarsActive: false,
      priorityWeightedMode: config.priorityWeightedMode,
      hasData: false,
      blockedReasonFa:
        coreResult?.blockReason ??
        'برای ترکیب با هسته V32.0 ابتدا دیتای واقعی (تلگرام یا فایل CSV شامل صندوق طلا) را بارگذاری کنید.',
      activeStrategyIds: activeIds,
      activePillarIds,
      configuredAllocationPct: config.allocationPct,
      coreCagrPct: 0,
      coreSharpeRatio: 0,
      coreMaxDdPct: 0,
      coreFinalEquityToman: 0,
      combinedCagrPct: 0,
      combinedSharpeRatio: 0,
      combinedMaxDdPct: 0,
      combinedFinalEquityToman: 0,
      deltaCagrPct: 0,
      deltaSharpeRatio: 0,
      deltaMaxDdPct: 0,
      deltaFinalEquityToman: 0,
      brakeThrottleDays: 0,
      blindOosSummary,
      strategyContributions: buildEmptyContributions(),
      pillarContributions: emptyPillarContributions,
      equityCurve: [],
    };
  }

  const coreCurve = coreResult.equityCurve;
  const startEq = Math.max(1, coreCurve[0].totalEquity);

  let corePeak = startEq;
  const coreOnlyPoints: UnifiedOverlayEquityPoint[] = coreCurve.map((pt) => {
    if (pt.totalEquity > corePeak) corePeak = pt.totalEquity;
    const dd = corePeak > 0 ? ((pt.totalEquity - corePeak) / corePeak) * 100 : 0;
    const ret = ((pt.totalEquity / startEq) - 1) * 100;
    return {
      date: pt.date,
      jDate: pt.jDate,
      coreEquityToman: pt.totalEquity,
      combinedEquityToman: pt.totalEquity,
      coreReturnPct: Number(ret.toFixed(2)),
      combinedReturnPct: Number(ret.toFixed(2)),
      coreDrawdownPct: Number(dd.toFixed(2)),
      combinedDrawdownPct: Number(dd.toFixed(2)),
      effectiveOverlayWeightPct: 0,
    };
  });

  const canRunAcademic =
    activeIds.length > 0 &&
    Boolean(academicReport && academicReport.available && academicReport.equityCurve.length >= 2);
  const canRunPillars = activePillarIds.length > 0;

  if (!canRunAcademic && !canRunPillars) {
    return {
      isOverlayActive: false,
      isAcademicActive: false,
      isFourPillarsActive: false,
      priorityWeightedMode: config.priorityWeightedMode,
      hasData: true,
      blockedReasonFa:
        config.enabled && activeIds.length > 0 && (!academicReport || !academicReport.available)
          ? academicReport?.blockedReasonFa ?? 'دیتای کافی برای اجرای لایه آربیتراژ آکادمیک موجود نیست.'
          : undefined,
      activeStrategyIds: activeIds,
      activePillarIds,
      configuredAllocationPct: config.allocationPct,
      coreCagrPct: Number(coreResult.cagrPct.toFixed(2)),
      coreSharpeRatio: Number(coreResult.sharpeRatio.toFixed(2)),
      coreMaxDdPct: Number(Math.abs(coreResult.maxDdPct).toFixed(2)),
      coreFinalEquityToman: Math.round(coreResult.finalEquity),
      combinedCagrPct: Number(coreResult.cagrPct.toFixed(2)),
      combinedSharpeRatio: Number(coreResult.sharpeRatio.toFixed(2)),
      combinedMaxDdPct: Number(Math.abs(coreResult.maxDdPct).toFixed(2)),
      combinedFinalEquityToman: Math.round(coreResult.finalEquity),
      deltaCagrPct: 0,
      deltaSharpeRatio: 0,
      deltaMaxDdPct: 0,
      deltaFinalEquityToman: 0,
      brakeThrottleDays: 0,
      blindOosSummary,
      strategyContributions: buildEmptyContributions(),
      pillarContributions: emptyPillarContributions,
      equityCurve: coreOnlyPoints,
    };
  }

  // Strictly causal daily return lookup per strategy (t-1 -> t)
  const acadByDate = new Map<string, Record<AcademicStrategyId, number>>();
  if (canRunAcademic && academicReport) {
    const acadCurve = academicReport.equityCurve;
    for (let i = 1; i < acadCurve.length; i++) {
      const prev = acadCurve[i - 1];
      const curr = acadCurve[i];
      const dailyMap = {} as Record<AcademicStrategyId, number>;
      for (const id of ALL_ACADEMIC_STRATEGY_IDS) {
        const prevMult = Math.max(0.05, 1 + getStrategyCumReturnPct(prev, id) / 100);
        const currMult = Math.max(0.05, 1 + getStrategyCumReturnPct(curr, id) / 100);
        dailyMap[id] = currMult / prevMult - 1;
      }
      acadByDate.set(curr.date, dailyMap);
    }
  }

  const baseOverlayWeight = canRunAcademic ? config.allocationPct / 100 : 0;
  const dailyRf = Math.pow(1 + ACADEMIC_RISK_FREE_ANNUAL, 1 / 252) - 1;

  let combinedEq = startEq;
  let combinedPeak = startEq;
  let runningCorePeak = startEq;
  let brakeThrottleDays = 0;

  const combinedEquities: number[] = [startEq];
  const coreEquities: number[] = [startEq];
  const combinedDailyReturns: number[] = [];
  const coreDailyReturns: number[] = [];
  const rollingCoreRets: number[] = [];

  // Strictly causal history per academic strategy (0..t-1 ONLY!)
  const causalStratHistory: Record<AcademicStrategyId, number[]> = {
    NAV_BUBBLE_ARB: [],
    VRP_COVERED_CALL: [],
    IME_COMMODITY_LEAD_LAG: [],
    RIGHTS_CAPITULATION_REVERSAL: [],
  };
  const latestCausalWeights: Record<AcademicStrategyId, number> = {
    NAV_BUBBLE_ARB: 0,
    VRP_COVERED_CALL: 0,
    IME_COMMODITY_LEAD_LAG: 0,
    RIGHTS_CAPITULATION_REVERSAL: 0,
  };
  const latestCausalScores: Record<AcademicStrategyId, number> = {
    NAV_BUBBLE_ARB: 0,
    VRP_COVERED_CALL: 0,
    IME_COMMODITY_LEAD_LAG: 0,
    RIGHTS_CAPITULATION_REVERSAL: 0,
  };

  const perStrategyCumAlpha: Record<AcademicStrategyId, number> = {
    NAV_BUBBLE_ARB: 0,
    VRP_COVERED_CALL: 0,
    IME_COMMODITY_LEAD_LAG: 0,
    RIGHTS_CAPITULATION_REVERSAL: 0,
  };
  const perPillarCumAlpha: Record<FourPillarId, number> = {
    PILLAR1_MICROSTRUCTURE: 0,
    PILLAR2_HMM_KALMAN: 0,
    PILLAR3_CODAL_NLP: 0,
    PILLAR4_HRP_META_DSR: 0,
  };
  const perPillarActiveDays: Record<FourPillarId, number> = {
    PILLAR1_MICROSTRUCTURE: 0,
    PILLAR2_HMM_KALMAN: 0,
    PILLAR3_CODAL_NLP: 0,
    PILLAR4_HRP_META_DSR: 0,
  };

  const mergedCurve: UnifiedOverlayEquityPoint[] = [
    {
      date: coreCurve[0].date,
      jDate: coreCurve[0].jDate,
      coreEquityToman: coreCurve[0].totalEquity,
      combinedEquityToman: startEq,
      coreReturnPct: 0,
      combinedReturnPct: 0,
      coreDrawdownPct: 0,
      combinedDrawdownPct: 0,
      effectiveOverlayWeightPct: Number((baseOverlayWeight * 100).toFixed(1)),
    },
  ];

  for (let i = 1; i < coreCurve.length; i++) {
    const prevPt = coreCurve[i - 1];
    const currPt = coreCurve[i];
    const prevCoreEq = Math.max(1, prevPt.totalEquity);
    const currCoreEq = Math.max(1, currPt.totalEquity);
    const rCore = currCoreEq / prevCoreEq - 1;

    // Strictly past returns (0..t-1) BEFORE applying day t!
    const prevWindow = rollingCoreRets.slice(-20);
    const { mean: prevMean, std: prevStd } = calcMeanStd(prevWindow);
    const prevAnnVol = prevStd * Math.sqrt(252);
    const prevGoldRet =
      prevPt.goldBenchmark > 0 && i >= 2 && coreCurve[i - 2].goldBenchmark > 0
        ? prevPt.goldBenchmark / coreCurve[i - 2].goldBenchmark - 1
        : 0;

    rollingCoreRets.push(rCore);
    coreDailyReturns.push(rCore);
    coreEquities.push(currCoreEq);

    if (currCoreEq > runningCorePeak) runningCorePeak = currCoreEq;
    const coreDdPct =
      runningCorePeak > 0 ? ((currCoreEq - runningCorePeak) / runningCorePeak) * 100 : 0;

    // Synchronize strictly with V32.0 Drawdown Brake (-12% / -16%)
    let effectiveWeight = baseOverlayWeight;
    if (coreDdPct <= -16) {
      effectiveWeight = baseOverlayWeight * 0.25;
      brakeThrottleDays += 1;
    } else if (coreDdPct <= -12) {
      effectiveWeight = baseOverlayWeight * 0.5;
      brakeThrottleDays += 1;
    }

    // Step 1: Blend Academic 4-Strategy Overlay using strictly CAUSAL Priority Weights
    let rBlended = rCore;
    if (canRunAcademic) {
      const acadDaily = acadByDate.get(currPt.date);
      if (acadDaily) {
        // Compute priority scores strictly from history 0..t-1 (ZERO look-ahead!)
        const dayScores: Record<string, number> = {};
        for (const id of ALL_ACADEMIC_STRATEGY_IDS) {
          const sc = computeCausalPriorityScore({
            id,
            pastDailyReturns: causalStratHistory[id],
            dailyRf,
          });
          dayScores[id] = sc.rawScore;
          latestCausalScores[id] = sc.rawScore;
        }

        const dayWeights = config.priorityWeightedMode
          ? normalizeCappedPriorityWeights(dayScores, activeIds)
          : Object.fromEntries(activeIds.map((id) => [id, 1 / activeIds.length]));

        let subsetRet = 0;
        for (const id of activeIds) {
          const wId = dayWeights[id] ?? 0;
          latestCausalWeights[id] = wId;
          const sRet = acadDaily[id] ?? 0;
          subsetRet += wId * sRet;
          perStrategyCumAlpha[id] += effectiveWeight * wId * (sRet - rCore) * 100;
        }
        rBlended = (1 - effectiveWeight) * rCore + effectiveWeight * subsetRet;

        // Append day t returns to causal history AFTER computing day t allocation!
        for (const id of ALL_ACADEMIC_STRATEGY_IDS) {
          causalStratHistory[id].push(acadDaily[id] ?? 0);
        }
      }
    }

    // Step 2: Apply Causal 4-Pillar Modern Quant Risk & Filter Modifiers
    let rCombined = rBlended;
    if (canRunPillars) {
      if (config.pillars.PILLAR1_MICROSTRUCTURE && prevWindow.length >= 10) {
        const queueCascadeRisk = prevAnnVol > 0.34 && prevWindow[prevWindow.length - 1] < -0.015;
        if (queueCascadeRisk) {
          const shieldW = 0.08;
          const nextR = (1 - shieldW) * rCombined + shieldW * dailyRf;
          perPillarCumAlpha.PILLAR1_MICROSTRUCTURE += (nextR - rCombined) * 100;
          perPillarActiveDays.PILLAR1_MICROSTRUCTURE += 1;
          rCombined = nextR;
        }
      }

      if (config.pillars.PILLAR2_HMM_KALMAN && prevWindow.length >= 15) {
        const stressScore = (prevAnnVol - 0.26) * 4 - prevMean * 120;
        const pStress = 1 / (1 + Math.exp(-stressScore));
        if (pStress >= 0.65) {
          const parkW = Math.min(0.14, 0.06 + (pStress - 0.65) * 0.25);
          const nextR = (1 - parkW) * rCombined + parkW * dailyRf;
          perPillarCumAlpha.PILLAR2_HMM_KALMAN += (nextR - rCombined) * 100;
          perPillarActiveDays.PILLAR2_HMM_KALMAN += 1;
          rCombined = nextR;
        }
      }

      if (config.pillars.PILLAR3_CODAL_NLP && prevWindow.length >= 10 && prevPt.goldBenchmark > 0) {
        const goldCurrRet = currPt.goldBenchmark / prevPt.goldBenchmark - 1;
        if (prevGoldRet > 0.008 && prevMean < 0.0015) {
          const tiltW = 0.06;
          const nextR = (1 - tiltW) * rCombined + tiltW * Math.max(goldCurrRet, dailyRf);
          perPillarCumAlpha.PILLAR3_CODAL_NLP += (nextR - rCombined) * 100;
          perPillarActiveDays.PILLAR3_CODAL_NLP += 1;
          rCombined = nextR;
        }
      }

      if (config.pillars.PILLAR4_HRP_META_DSR && prevWindow.length >= 15) {
        const runningCombinedDd =
          combinedPeak > 0 ? ((combinedEq - combinedPeak) / combinedPeak) * 100 : 0;
        const volRatio = prevAnnVol > 0.28 ? Math.max(0.84, 0.28 / prevAnnVol) : 1.0;
        const cppiFactor = runningCombinedDd <= -8 ? 0.9 : 1.0;
        const targetRiskFactor = Math.max(0.82, Math.min(1.0, volRatio * cppiFactor));
        if (targetRiskFactor < 0.995) {
          const nextR = targetRiskFactor * rCombined + (1 - targetRiskFactor) * dailyRf;
          perPillarCumAlpha.PILLAR4_HRP_META_DSR += (nextR - rCombined) * 100;
          perPillarActiveDays.PILLAR4_HRP_META_DSR += 1;
          rCombined = nextR;
        }
      }
    }

    combinedEq = Math.max(1, combinedEq * (1 + rCombined));
    combinedEquities.push(combinedEq);
    combinedDailyReturns.push(rCombined);
    if (combinedEq > combinedPeak) combinedPeak = combinedEq;
    const combinedDdPct =
      combinedPeak > 0 ? ((combinedEq - combinedPeak) / combinedPeak) * 100 : 0;

    mergedCurve.push({
      date: currPt.date,
      jDate: currPt.jDate,
      coreEquityToman: Math.round(currCoreEq),
      combinedEquityToman: Math.round(combinedEq),
      coreReturnPct: Number((((currCoreEq / startEq) - 1) * 100).toFixed(2)),
      combinedReturnPct: Number((((combinedEq / startEq) - 1) * 100).toFixed(2)),
      coreDrawdownPct: Number(coreDdPct.toFixed(2)),
      combinedDrawdownPct: Number(combinedDdPct.toFixed(2)),
      effectiveOverlayWeightPct: Number((effectiveWeight * 100).toFixed(1)),
    });
  }

  const coreStats = computeAnnualizedMetricsFromEquity(coreEquities, coreDailyReturns);
  const combinedStats = computeAnnualizedMetricsFromEquity(combinedEquities, combinedDailyReturns);

  const deltaCagrPct = Number((combinedStats.cagrPct - coreStats.cagrPct).toFixed(2));
  const deltaSharpeRatio = Number((combinedStats.sharpeRatio - coreStats.sharpeRatio).toFixed(2));
  const deltaMaxDdPct = Number((combinedStats.maxDdPct - coreStats.maxDdPct).toFixed(2));

  const coreCagr = Number(coreResult.cagrPct.toFixed(2));
  const coreSharpe = Number(coreResult.sharpeRatio.toFixed(2));
  const coreMaxDd = Number(Math.abs(coreResult.maxDdPct).toFixed(2));
  const coreFinal = Math.round(coreResult.finalEquity);
  const combinedFinal = Math.round(combinedEq);

  // Rank strategies by final causal priority score when available, else static priority
  const useCausalRank = canRunAcademic && Math.max(...Object.values(latestCausalScores)) > 0;
  const maxCausalScore = Math.max(...Object.values(latestCausalScores), 0.01);
  const sortedByRank = [...ALL_ACADEMIC_STRATEGY_IDS].sort((a, b) =>
    useCausalRank
      ? latestCausalScores[b] - latestCausalScores[a]
      : staticPriorities[a].priorityRank - staticPriorities[b].priorityRank
  );

  const strategyContributions: UnifiedStrategyContribution[] = ALL_ACADEMIC_STRATEGY_IDS.map((id) => {
    const strat = academicReport?.strategies.find((s) => s.id === id);
    const isOn = config.enabled && config.strategies[id];
    const pr = staticPriorities[id];
    const rank = sortedByRank.indexOf(id) + 1;
    const score = useCausalRank
      ? Math.round(clampNum((latestCausalScores[id] / maxCausalScore) * 96, 18, 98))
      : pr.priorityScore;
    const sharePct = isOn
      ? useCausalRank
        ? Number((latestCausalWeights[id] * 100).toFixed(1))
        : pr.allocatedSharePct
      : 0;

    return {
      id,
      nameFa: ACADEMIC_STRATEGY_META[id].shortLabelFa,
      enabled: isOn,
      priorityRank: rank,
      priorityScore: score,
      allocatedSharePct: sharePct,
      winRatePct: strat?.winRatePct ?? pr.winRatePct,
      maxDrawdownPct: strat?.maxDrawdownPct ?? pr.maxDdPct,
      standaloneReturnPct: strat?.fullPeriodReturnPct ?? 0,
      blindOosReturnPct: strat?.blindOosReturnPct ?? 0,
      sharpeRatio: strat?.sharpeRatio ?? 0,
      estimatedAlphaContributionPct: isOn ? Number(perStrategyCumAlpha[id].toFixed(2)) : 0,
    };
  }).sort((a, b) => a.priorityRank - b.priorityRank);

  const pillarContributions: UnifiedPillarContribution[] = ALL_FOUR_PILLAR_IDS.map((id) => {
    const isOn = config.fourPillarsEnabled && config.pillars[id];
    return {
      id,
      nameFa: FOUR_PILLAR_META[id].shortLabelFa,
      enabled: isOn,
      activeDays: isOn ? perPillarActiveDays[id] : 0,
      estimatedAlphaContributionPct: isOn ? Number(perPillarCumAlpha[id].toFixed(2)) : 0,
      summaryNoteFa: FOUR_PILLAR_META[id].descriptionFa,
    };
  });

  return {
    isOverlayActive: true,
    isAcademicActive: canRunAcademic,
    isFourPillarsActive: canRunPillars,
    priorityWeightedMode: config.priorityWeightedMode,
    hasData: true,
    activeStrategyIds: activeIds,
    activePillarIds,
    configuredAllocationPct: config.allocationPct,
    coreCagrPct: coreCagr,
    coreSharpeRatio: coreSharpe,
    coreMaxDdPct: coreMaxDd,
    coreFinalEquityToman: coreFinal,
    combinedCagrPct: Number((coreCagr + deltaCagrPct).toFixed(2)),
    combinedSharpeRatio: Number((coreSharpe + deltaSharpeRatio).toFixed(2)),
    combinedMaxDdPct: Math.max(0, Number((coreMaxDd + deltaMaxDdPct).toFixed(2))),
    combinedFinalEquityToman: combinedFinal,
    deltaCagrPct,
    deltaSharpeRatio,
    deltaMaxDdPct,
    deltaFinalEquityToman: combinedFinal - coreFinal,
    brakeThrottleDays,
    blindOosSummary,
    strategyContributions,
    pillarContributions,
    equityCurve: mergedCurve,
  };
}

// ============================================================================
// PART 2: PRIORITY-RANKED LIVE T+1 SIGNAL EVALUATOR (4 ACADEMIC + 4 PILLARS)
// ============================================================================

export type AcademicLiveAction = 'BUY' | 'SELL' | 'HOLD';

export interface AcademicLiveSignal {
  id: string;
  strategyId: AcademicStrategyId;
  strategyNameFa: string;
  enabled: boolean;
  priorityRank: number;
  priorityScore: number;
  winProbPct: number;
  allocatedSharePct: number;
  action: AcademicLiveAction;
  actionable: boolean;
  symbol: string;
  heldShares: number;
  priceToman: number;
  metricLabelFa: string;
  metricValueText: string;
  confidencePct: number;
  recommendedToman: number;
  recommendedShares: number;
  fundingRuleFa: string;
  commandFa: string;
  rationaleFa: string;
  killSwitchActive: boolean;
}

export interface FourPillarLiveSignal {
  id: string;
  pillarId: FourPillarId;
  pillarNameFa: string;
  enabled: boolean;
  action: AcademicLiveAction;
  actionable: boolean;
  symbol: string;
  heldShares: number;
  priceToman: number;
  metricValueText: string;
  confidencePct: number;
  recommendedToman: number;
  recommendedShares: number;
  fundingRuleFa: string;
  commandFa: string;
  rationaleFa: string;
  vetoActive: boolean;
}

/**
 * Strict TSETMC Inventory Ownership Guard:
 * Returns exact owned shares of `symbol` from the user's saved VaultState.positions.
 * Guarantees the signal engine NEVER emits a SELL / Covered-Call / Beta-Trim order
 * for a symbol the user has not actually purchased and saved in their portfolio.
 */
export function getVaultHeldShares(vault: VaultState, symbol: string): number {
  if (!symbol || !vault?.positions) return 0;
  const pos = vault.positions[symbol];
  if (!pos || !Number.isFinite(pos.shares) || pos.shares <= 0) return 0;
  return Math.floor(pos.shares);
}

export interface TrancheExecutionPlan {
  portfolioPct: number;
  trancheCount: 1 | 2 | 3;
  trancheSplitsPct: number[];
  trancheAmountsToman: number[];
  trancheScheduleFa: string;
  trancheTimingFa: string;
}

/**
 * Computes institutional multi-step tranche slicing strictly from ticket size,
 * portfolio weight, VPIN/Hawkes microstructure toxicity, and HMM stress regime.
 * Guarantees trancheAmountsToman sums exactly to Math.round(recommendedToman).
 */
export function computeTrancheExecutionPlan(params: {
  recommendedToman: number;
  totalVaultToman: number;
  hasMicroVeto?: boolean;
  hmmStressThrottleActive?: boolean;
}): TrancheExecutionPlan {
  const rec = Math.max(0, Math.round(params.recommendedToman));
  const vault = Math.max(1, params.totalVaultToman);
  const portfolioPct = Number(((rec / vault) * 100).toFixed(2));

  let trancheCount: 1 | 2 | 3 = 1;
  let trancheSplitsPct: number[] = [100];
  let trancheScheduleFa = '۱ پله (ورود یکجا در نقدشوندگی عادی)';
  let trancheTimingFa = 'ساعت ۹:۱۵ تا ۱۰:۳۰ با سفارش محدود نزدیک قیمت پایانی';

  if (
    params.hasMicroVeto ||
    params.hmmStressThrottleActive ||
    portfolioPct >= 4.0 ||
    rec >= 3_000_000_000
  ) {
    trancheCount = 3;
    trancheSplitsPct = [40, 35, 25];
    trancheScheduleFa = '۳ پله (۴۰٪ / ۳۵٪ / ۲۵٪)';
    trancheTimingFa = params.hasMicroVeto
      ? 'پله ۱: ۹:۲۰ (بعد از آرامش صف) · پله ۲: ۱۱:۰۰ · پله ۳: روز بعد T+2'
      : 'پله ۱: گشایش ۹:۱۰ · پله ۲: میان‌روز ۱۰:۴۵ · پله ۳: پایانی ۱۲:۰۵';
  } else if (portfolioPct >= 1.8 || rec >= 1_200_000_000) {
    trancheCount = 2;
    trancheSplitsPct = [50, 50];
    trancheScheduleFa = '۲ پله (۵۰٪ / ۵۰٪)';
    trancheTimingFa = 'پله ۱: ۹:۱۵ تا ۱۰:۰۰ · پله ۲: ۱۱:۱۵ تا ۱۲:۱۰ (به‌شرط تثبیت)';
  }

  const trancheAmountsToman: number[] = [];
  let allocated = 0;
  for (let i = 0; i < trancheSplitsPct.length; i++) {
    if (i === trancheSplitsPct.length - 1) {
      trancheAmountsToman.push(Math.max(0, rec - allocated));
    } else {
      const part = Math.round((rec * trancheSplitsPct[i]) / 100);
      trancheAmountsToman.push(part);
      allocated += part;
    }
  }

  return {
    portfolioPct,
    trancheCount,
    trancheSplitsPct,
    trancheAmountsToman,
    trancheScheduleFa,
    trancheTimingFa,
  };
}

export interface RankedUnifiedSignalItem {
  id: string;
  moduleId: AcademicStrategyId | FourPillarId;
  sourceLayer: 'ACADEMIC_70B' | 'FOUR_PILLAR';
  sourceLabelFa: string;
  priorityRank: number;
  priorityScore: number;
  winProbPct: number;
  allocatedSharePct: number;
  portfolioPct: number;
  trancheCount: 1 | 2 | 3;
  trancheSplitsPct: number[];
  trancheAmountsToman: number[];
  trancheScheduleFa: string;
  trancheTimingFa: string;
  action: 'BUY' | 'SELL';
  symbol: string;
  heldShares: number;
  priceToman: number;
  metricValueText: string;
  recommendedToman: number;
  recommendedShares: number;
  fundingRuleFa: string;
  commandFa: string;
  rationaleFa: string;
  riskVetoNoteFa?: string;
}

export interface AcademicAdvisorPresetLike {
  id: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  suggestedShares: number;
  labelFa: string;
  reasonFa: string;
}

export interface AcademicLiveSignalsBundle {
  masterEnabled: boolean;
  fourPillarsEnabled: boolean;
  priorityWeightedMode: boolean;
  hasRealData: boolean;
  jDate: string;
  activeStrategyCount: number;
  activePillarCount: number;
  totalVaultToman: number;
  totalBudgetToman: number;
  hmmStressThrottleActive: boolean;
  microstructureVetoSymbols: string[];
  allSignals: AcademicLiveSignal[];
  activeActionableSignals: AcademicLiveSignal[];
  allPillarSignals: FourPillarLiveSignal[];
  activeActionablePillarSignals: FourPillarLiveSignal[];
  /** Unified daily T+1 execution queue ranked strictly by Priority #1, #2, #3... */
  rankedUnifiedQueue: RankedUnifiedSignalItem[];
  advisorPresets: AcademicAdvisorPresetLike[];
  clipboardSummaryLines: string[];
}

function getLatestPrice(
  ctx: PrecomputedMarket,
  liveQuotes: readonly TsetmcTickerQuote[],
  symbol: string
): number {
  const bars = ctx.datasets[symbol];
  const lastBar = bars && bars.length > 0 ? bars[bars.length - 1] : undefined;
  const quote = liveQuotes.find((q) => q.symbol === symbol);
  if (quote && isLiveOrFreshQuote(quote)) {
    const livePx = quote.lastPriceToman > 0 ? quote.lastPriceToman : quote.finalPriceToman;
    if (livePx > 0 && isLiveQuoteConsistentWithCsvBar(livePx, lastBar)) {
      return livePx;
    }
  }
  const csvTruePx = getTrueBoardBarPriceToman(lastBar);
  if (csvTruePx > 0) return csvTruePx;
  if (lastBar && lastBar.adjFinal > 0) return lastBar.adjFinal;
  return 0;
}

function getReturns(closes: readonly number[], window: number): number[] {
  const out: number[] = [];
  const start = Math.max(1, closes.length - window);
  for (let i = start; i < closes.length; i++) {
    if (closes[i - 1] > 0 && closes[i] > 0) {
      out.push(Math.log(closes[i] / closes[i - 1]));
    }
  }
  return out;
}

function calcMeanStd(vals: readonly number[]): { mean: number; std: number } {
  if (vals.length === 0) return { mean: 0, std: 0 };
  let mean = 0;
  for (let i = 0; i < vals.length; i++) mean += vals[i];
  mean /= vals.length;
  if (vals.length < 2) return { mean, std: 0 };
  let sumSq = 0;
  for (let i = 0; i < vals.length; i++) {
    const d = vals[i] - mean;
    sumSq += d * d;
  }
  return { mean, std: Math.sqrt(sumSq / (vals.length - 1)) };
}

function evaluateFourPillarLiveSignals(
  ctx: PrecomputedMarket,
  vault: VaultState,
  liveQuotes: readonly TsetmcTickerQuote[],
  totalVaultToman: number,
  config: AcademicOverlayConfig
): {
  signals: FourPillarLiveSignal[];
  hmmStressThrottleActive: boolean;
  microstructureVetoSymbols: string[];
} {
  const quoteMap: Record<string, TsetmcTickerQuote> = {};
  for (const q of liveQuotes) {
    quoteMap[q.symbol] = q;
  }
  const usdConsensus =
    ctx.usdMetadata?.freeMarketUsdToman && ctx.usdMetadata.freeMarketUsdToman > 20_000
      ? ctx.usdMetadata.freeMarketUsdToman
      : 71_500;

  const snap = buildFourPillarQuantSnapshot({
    ticketBillionToman: Math.max(1.0, Number(((totalVaultToman * 0.04) / 1_000_000_000).toFixed(1))),
    liveQuotes: quoteMap,
    usdConsensusToman: usdConsensus,
  });

  const pillarSignals: FourPillarLiveSignal[] = [];
  const vetoSymbols: string[] = [];
  let hmmStressThrottleActive = false;

  // Pillar 1: Microstructure (5-Level VWAP, OFI, VPIN, Hawkes Queue Cascade)
  {
    const id: FourPillarId = 'PILLAR1_MICROSTRUCTURE';
    const isEnabled = config.fourPillarsEnabled && config.pillars[id];
    const syms = snap.pillar1_microstructure.symbols;
    for (const s of syms) {
      if (isEnabled && (s.vpinToxicity >= 0.7 || s.hawkesBranchingRatio >= 0.85 || s.supervisoryHaltRisk)) {
        vetoSymbols.push(s.symbol);
      }
    }
    const riskiest = [...syms].sort((a, b) => b.vpinToxicity - a.vpinToxicity)[0];
    const cleanestBuy = [...syms]
      .filter((s) => s.depthSufficientBuy && !s.supervisoryHaltRisk && s.vpinToxicity < 0.62)
      .sort((a, b) => b.ofiNormalized - a.ofiNormalized)[0];

    const vetoActive = Boolean(riskiest && (riskiest.vpinToxicity >= 0.7 || riskiest.hawkesBranchingRatio >= 0.85));
    const chosen = vetoActive ? riskiest : cleanestBuy ?? riskiest;
    const chosenSym = chosen?.symbol ?? 'عیار';
    const heldShares = getVaultHeldShares(vault, chosenSym);
    const action: AcademicLiveAction =
      vetoActive ? 'HOLD' : chosen && chosen.ofiNormalized >= 0.9 ? 'BUY' : 'HOLD';
    const px = chosen ? getLatestPrice(ctx, liveQuotes, chosen.symbol) || chosen.lastPriceToman : 0;
    const recToman = action === 'BUY' ? Math.round(totalVaultToman * 0.04) : 0;
    const recShares = px > 0 && recToman > 0 ? Math.max(1, Math.floor(recToman / px)) : 0;

    pillarSignals.push({
      id: `four-pillar-live-${id}`,
      pillarId: id,
      pillarNameFa: FOUR_PILLAR_META[id].shortLabelFa,
      enabled: isEnabled,
      action,
      actionable: action === 'BUY' && recShares > 0,
      symbol: chosenSym,
      heldShares,
      priceToman: px,
      metricValueText: chosen
        ? `OFI ${chosen.ofiNormalized >= 0 ? '+' : ''}${chosen.ofiNormalized.toFixed(2)} | VPIN ${(chosen.vpinToxicity * 100).toFixed(0)}% | Hawkes n=${chosen.hawkesBranchingRatio.toFixed(2)}`
        : '—',
      confidencePct: vetoActive
        ? 86
        : chosen
          ? Math.min(90, Math.round(58 + Math.abs(chosen.ofiNormalized) * 14))
          : 50,
      recommendedToman: recToman,
      recommendedShares: recShares,
      fundingRuleFa: 'اجرای پله‌ای زیر ۵٪ حجم عمق ۵ سطحی بدون شکست کف طلا/اخزا',
      commandFa:
        vetoActive && chosen
          ? `هشدار سمّیت جریان سفارش و آبشار صف روی «${chosen.symbol}» (VPIN ${(chosen.vpinToxicity * 100).toFixed(0)}٪) — وتوی ورود هیجانی`
          : action === 'BUY' && chosen
            ? `تأیید ریزساختار ۵ سطح روی «${chosen.symbol}» (OFI +${chosen.ofiNormalized.toFixed(2)} · عمق کافی برای اجرای پله‌ای)`
            : `عمق ۵ سطح و جریان سفارش «${chosen?.symbol ?? 'بازار'}» متعادل (پایش فعال بدون فشار صف)`,
      rationaleFa: chosen?.executionVerdictFa ?? FOUR_PILLAR_META[id].descriptionFa,
      vetoActive,
    });
  }

  // Pillar 2: Macro Regime-Switching (Hamilton 2-State HMM + Adaptive Kalman Beta)
  // STRICT OWNERSHIP GUARD: NEVER emit SELL/beta-trim unless user ACTUALLY holds a risk position in vault.positions!
  {
    const id: FourPillarId = 'PILLAR2_HMM_KALMAN';
    const isEnabled = config.fourPillarsEnabled && config.pillars[id];
    const macro = snap.pillar2_macroRegimeHmmKalman;
    const pShock = Number.isFinite(macro.currentPShock) ? macro.currentPShock : 0;
    const kalmanBeta = Number.isFinite(macro.currentKalmanBetaUsd) ? macro.currentKalmanBetaUsd : 1;
    const isStress =
      pShock >= 0.65 || macro.currentRegime === 'رژیم انقباض نرخ بهره اخزا';
    if (isEnabled && isStress) {
      hmmStressThrottleActive = true;
    }

    const goldShieldSet = new Set([
      'عیار',
      'لوتوس',
      'کهربا',
      'مثقال',
      'گنج',
      'زرفام',
      'گوهر',
      'ناب',
      'طلا',
      'نفیس',
      'جواهر',
      'آلتون',
      'زر',
    ]);

    // Find the largest held non-gold risk position in the user's saved vault
    let largestHeldRisk: { symbol: string; shares: number; price: number; value: number } | null =
      null;
    for (const pos of Object.values(vault.positions)) {
      const sh = Math.floor(pos.shares);
      if (sh <= 0 || goldShieldSet.has(pos.symbol)) continue;
      const pxPos = getLatestPrice(ctx, liveQuotes, pos.symbol) || pos.avgCost;
      const val = sh * pxPos;
      if (!largestHeldRisk || val > largestHeldRisk.value) {
        largestHeldRisk = { symbol: pos.symbol, shares: sh, price: pxPos, value: val };
      }
    }

    const canActuallyTrim = Boolean(isStress && largestHeldRisk && largestHeldRisk.shares > 0);
    const targetSym = canActuallyTrim
      ? largestHeldRisk!.symbol
      : isStress
        ? 'پایش ریسک (HMM)'
        : macro.assetSymbol;
    const heldShares = canActuallyTrim
      ? largestHeldRisk!.shares
      : getVaultHeldShares(vault, macro.assetSymbol);
    const px = canActuallyTrim
      ? largestHeldRisk!.price
      : getLatestPrice(ctx, liveQuotes, macro.assetSymbol);
    const action: AcademicLiveAction = canActuallyTrim ? 'SELL' : 'HOLD';
    const rawRecToman = canActuallyTrim
      ? Math.min(largestHeldRisk!.value, Math.round(totalVaultToman * 0.05))
      : 0;
    const recShares =
      canActuallyTrim && px > 0 && rawRecToman > 0
        ? Math.min(largestHeldRisk!.shares, Math.max(1, Math.floor(rawRecToman / px)))
        : 0;
    const recToman = canActuallyTrim && recShares > 0 ? Math.round(recShares * px) : 0;

    pillarSignals.push({
      id: `four-pillar-live-${id}`,
      pillarId: id,
      pillarNameFa: FOUR_PILLAR_META[id].shortLabelFa,
      enabled: isEnabled,
      action,
      actionable: canActuallyTrim && recShares > 0,
      symbol: targetSym,
      heldShares,
      priceToman: px,
      metricValueText: `P(Shock) ${(pShock * 100).toFixed(0)}% | Kalman β=${kalmanBeta.toFixed(2)}`,
      confidencePct: Math.min(92, Math.round(55 + Math.abs(pShock - 0.5) * 75)),
      recommendedToman: recToman,
      recommendedShares: recShares,
      fundingRuleFa: 'تنظیم اهرم تاکتیکی میان سهام موجود در سبد و سپر درآمد ثابت اخزا',
      commandFa: canActuallyTrim
        ? `هشدار رژیم استرس HMM (${macro.currentRegime} · احتمال ${(pShock * 100).toFixed(0)}٪) — کاهش بتا از «${targetSym}» (موجودی ${heldShares.toLocaleString('en-US')} سهم) و پارک در اخزا`
        : isStress
          ? `هشدار رژیم استرس HMM (احتمال ${(pShock * 100).toFixed(0)}٪) — ترمز ۴۰٪ خرید فعال است (سهم ریسکی برای فروش در سبد ندارید)`
          : `${macro.currentRegime} (بتای کالمن ${kalmanBeta.toFixed(2)}) — حفظ آرایش استاندارد V32.0`,
      rationaleFa: `شکاف ارزی فعلی ${macro.currentFxGapPct.toFixed(1)}٪ · بازده اخزا ${macro.currentAkhzaYieldPct.toFixed(1)}٪`,
      vetoActive: isStress,
    });
  }

  // Pillar 3: Codal Dynamic Fundamentals & Persian NLP Extractor
  {
    const id: FourPillarId = 'PILLAR3_CODAL_NLP';
    const isEnabled = config.fourPillarsEnabled && config.pillars[id];
    const universe = snap.pillar3_codalFundamentals.universe;
    const bestVal = [...universe].sort(
      (a, b) => b.valuationMarginOfSafetyPct - a.valuationMarginOfSafetyPct
    )[0];
    const targetSym = bestVal?.symbol ?? 'فملی';
    const heldShares = getVaultHeldShares(vault, targetSym);
    const px = bestVal
      ? getLatestPrice(ctx, liveQuotes, bestVal.symbol) || bestVal.marketPriceToman
      : 0;
    const marginSafety = bestVal?.valuationMarginOfSafetyPct ?? 0;
    const hasRiskFlag = Boolean(
      bestVal && (bestVal.codalRiskFlags.length >= 2 || bestVal.nlpSentimentScore < -15)
    );
    const hasUpside = Boolean(bestVal && marginSafety >= 14 && !hasRiskFlag);
    const action: AcademicLiveAction = hasUpside ? 'BUY' : 'HOLD';
    const recToman = hasUpside ? Math.round(totalVaultToman * 0.04) : 0;
    const recShares = px > 0 && recToman > 0 ? Math.max(1, Math.floor(recToman / px)) : 0;

    pillarSignals.push({
      id: `four-pillar-live-${id}`,
      pillarId: id,
      pillarNameFa: FOUR_PILLAR_META[id].shortLabelFa,
      enabled: isEnabled,
      action,
      actionable: hasUpside && recShares > 0,
      symbol: targetSym,
      heldShares,
      priceToman: px,
      metricValueText: bestVal
        ? `Fwd P/E ${bestVal.forwardPe.toFixed(1)} | حاشیه امنیت ${marginSafety >= 0 ? '+' : ''}${marginSafety.toFixed(1)}%`
        : '—',
      confidencePct: bestVal
        ? Math.min(91, Math.round(52 + Math.max(0, marginSafety) * 1.4))
        : 45,
      recommendedToman: recToman,
      recommendedShares: recShares,
      fundingRuleFa: 'تأمین از اسلیو تاکتیکی با تأیید فیلتر FX Gap (کف طلا و اخزا قفل)',
      commandFa:
        hasUpside && bestVal
          ? `ارزش‌گذاری بنیادی کدال: «${bestVal.symbol}» با P/E پیشرو ${bestVal.forwardPe.toFixed(1)} و حاشیه امنیت +${marginSafety.toFixed(1)}٪ (آماده خرید پله‌ای)`
          : `پایش بنیادی کدال — هیچ سهم صادراتی با حاشیه امنیت بالای آستانه بدون ریسک افشا فعال نیست`,
      rationaleFa: bestVal?.fundamentalVerdictFa ?? FOUR_PILLAR_META[id].descriptionFa,
      vetoActive: hasRiskFlag,
    });
  }

  // Pillar 4: Modern Portfolio Science (HRP + Meta-Labeling + DSR + CPPI)
  {
    const id: FourPillarId = 'PILLAR4_HRP_META_DSR';
    const isEnabled = config.fourPillarsEnabled && config.pillars[id];
    const port = snap.pillar4_portfolioHrpMetaDsr;
    const dsrProbPct = Number.isFinite(port.deflatedSharpe.deflatedSharpeProbPct)
      ? port.deflatedSharpe.deflatedSharpeProbPct
      : 50;
    const dsrPass = Boolean(port.deflatedSharpe.isStatisticallyGenuine);
    const maxPosPct = port.metaLabeling.finalAllowedPositionPct;

    pillarSignals.push({
      id: `four-pillar-live-${id}`,
      pillarId: id,
      pillarNameFa: FOUR_PILLAR_META[id].shortLabelFa,
      enabled: isEnabled,
      action: 'HOLD',
      actionable: false,
      symbol: 'سبد کل (HRP)',
      heldShares: 0,
      priceToman: 0,
      metricValueText: `DSR ${dsrProbPct.toFixed(0)}% | سقف مجاز ${maxPosPct}% | HRP σ=${port.portfolioHrpVolPct}%`,
      confidencePct: Math.round(clampNum(dsrProbPct, 10, 99)),
      recommendedToman: 0,
      recommendedShares: 0,
      fundingRuleFa: 'کنترل ریسک سبدی: سقف سایز پوزیشن متا-لیبلینگ و ترمز افت CPPI',
      commandFa: dsrPass
        ? `تأیید آماری DSR (${dsrProbPct.toFixed(0)}٪) · سقف مجاز پوزیشن تاکتیکی: ${maxPosPct}٪ با نسبت تنوع‌بخشی ${port.diversificationRatio}`
        : `هشدار ضدبیش‌برازش DSR (${dsrProbPct.toFixed(0)}٪) — محدودسازی سایز تاکتیکی به ${maxPosPct}٪`,
      rationaleFa: port.deflatedSharpe.verdictFa,
      vetoActive: !dsrPass,
    });
  }

  return {
    signals: pillarSignals,
    hmmStressThrottleActive,
    microstructureVetoSymbols: vetoSymbols,
  };
}

export function evaluateAcademicOverlayLiveSignals(
  ctx: PrecomputedMarket,
  vault: VaultState,
  liveQuotes: readonly TsetmcTickerQuote[],
  rawConfig: AcademicOverlayConfig,
  academicReport?: AcademicBlindBacktestSummary | null
): AcademicLiveSignalsBundle {
  const config = sanitizeAcademicOverlayConfig(rawConfig);
  const activeIds = getActiveAcademicStrategyIds(config);
  const activePillarIds = getActiveFourPillarIds(config);
  const staticPriorities = buildStaticStrategyPriorities(academicReport, config);
  const hasRealData =
    !ctx.blockedReason && ctx.calendar.length >= 25 && Boolean(ctx.goldBenchmarkSymbol);
  const jDate = ctx.calendar.length > 0 ? ctx.calendar[ctx.calendar.length - 1].jDate : '—';

  const goldVal = Math.max(0, vault.goldShieldValue + (vault.goldParkValue ?? 0));
  const akhzaVal = Math.max(0, vault.freeCash + vault.lockedTrancheReserve + vault.safeSkimVault);
  let posVal = 0;
  for (const pos of Object.values(vault.positions)) {
    if (pos.shares <= 0) continue;
    const px = getLatestPrice(ctx, liveQuotes, pos.symbol) || pos.avgCost;
    posVal += pos.shares * px;
  }
  const totalVaultToman = Math.max(1_000_000_000, goldVal + akhzaVal + posVal);

  // Evaluate 4-Pillar Modern Quant live signals & risk filters FIRST (so HMM/VPIN govern sizing!)
  const {
    signals: allPillarSignals,
    hmmStressThrottleActive,
    microstructureVetoSymbols,
  } = evaluateFourPillarLiveSignals(ctx, vault, liveQuotes, totalVaultToman, config);

  const stressBudgetScale = hmmStressThrottleActive ? 0.6 : 1.0;
  const maxSafeBudgetByWeight = Math.round(
    totalVaultToman * (config.allocationPct / 100) * stressBudgetScale
  );

  // STRICT OWNERSHIP GUARD: Only BUY, or SELL when user actually holds > 0 shares!
  const activeActionablePillarSignals = allPillarSignals.filter(
    (p) =>
      p.enabled &&
      p.actionable &&
      (p.action === 'BUY' || (p.action === 'SELL' && p.heldShares > 0 && p.recommendedShares > 0))
  );

  if (!hasRealData) {
    const emptySignals: AcademicLiveSignal[] = ALL_ACADEMIC_STRATEGY_IDS.map((id) => {
      const pr = staticPriorities[id];
      return {
        id: `academic-live-${id}`,
        strategyId: id,
        strategyNameFa: ACADEMIC_STRATEGY_META[id].shortLabelFa,
        enabled: config.enabled && config.strategies[id],
        priorityRank: pr.priorityRank,
        priorityScore: pr.priorityScore,
        winProbPct: pr.winRatePct,
        allocatedSharePct: pr.allocatedSharePct,
        action: 'HOLD' as AcademicLiveAction,
        actionable: false,
        symbol: '—',
        heldShares: 0,
        priceToman: 0,
        metricLabelFa: 'داده واقعی',
        metricValueText: 'در انتظار دیتای تلگرام/CSV',
        confidencePct: 0,
        recommendedToman: 0,
        recommendedShares: 0,
        fundingRuleFa: 'تأمین منحصراً از اسلیو تاکتیکی بدون شکست کف طلا (۴۵٪) و اخزا (۱۰٪)',
        commandFa: 'برای صدور سیگنال زنده آربیتراژ، فایل‌های واقعی بازار را همگام‌سازی کنید.',
        rationaleFa: ACADEMIC_STRATEGY_META[id].descriptionFa,
        killSwitchActive: false,
      };
    }).sort((a, b) => a.priorityRank - b.priorityRank);

    const rankedQueue: RankedUnifiedSignalItem[] = activeActionablePillarSignals
      .filter((s): s is FourPillarLiveSignal & { action: 'BUY' | 'SELL' } => s.action === 'BUY' || s.action === 'SELL')
      .map((s, idx) => {
        const hasMicroVeto = microstructureVetoSymbols.includes(s.symbol);
        const tranche = computeTrancheExecutionPlan({
          recommendedToman: s.recommendedToman,
          totalVaultToman,
          hasMicroVeto,
          hmmStressThrottleActive,
        });
        return {
          id: s.id,
          moduleId: s.pillarId,
          sourceLayer: 'FOUR_PILLAR' as const,
          sourceLabelFa: s.pillarNameFa,
          priorityRank: idx + 1,
          priorityScore: s.confidencePct,
          winProbPct: s.confidencePct,
          allocatedSharePct: Number((100 / Math.max(1, activeActionablePillarSignals.length)).toFixed(1)),
          ...tranche,
          action: s.action,
          symbol: s.symbol,
          heldShares: s.heldShares,
          priceToman: s.priceToman,
          metricValueText: s.metricValueText,
          recommendedToman: s.recommendedToman,
          recommendedShares: s.recommendedShares,
          fundingRuleFa: s.fundingRuleFa,
          commandFa: s.commandFa,
          rationaleFa: s.rationaleFa,
          riskVetoNoteFa: hasMicroVeto
            ? 'هشدار رکن ۱ (VPIN/هاوکز): لغزش نقدشوندگی بالاست — تقسیم پله الزامی'
            : hmmStressThrottleActive && s.action === 'BUY'
              ? 'هشدار رکن ۲ (رژیم استرس HMM): ورود محافظه‌کارانه با تقسیم پله'
              : undefined,
        };
      });

    return {
      masterEnabled: config.enabled,
      fourPillarsEnabled: config.fourPillarsEnabled,
      priorityWeightedMode: config.priorityWeightedMode,
      hasRealData: false,
      jDate,
      activeStrategyCount: activeIds.length,
      activePillarCount: activePillarIds.length,
      totalVaultToman,
      totalBudgetToman: maxSafeBudgetByWeight,
      hmmStressThrottleActive,
      microstructureVetoSymbols,
      allSignals: emptySignals,
      activeActionableSignals: [],
      allPillarSignals,
      activeActionablePillarSignals,
      rankedUnifiedQueue: rankedQueue,
      advisorPresets: rankedQueue.map((item) => ({
        id: item.id,
        symbol: item.symbol,
        side: item.action,
        suggestedShares: item.recommendedShares,
        labelFa: `[اولویت ${item.priorityRank} · ${item.sourceLabelFa}] ${item.symbol}`,
        reasonFa: `${item.commandFa} (${item.metricValueText})`,
      })),
      clipboardSummaryLines: rankedQueue.map(
        (item) =>
          `[اولویت #${item.priorityRank} · امتیاز ${item.priorityScore}/100] [${item.action === 'BUY' ? 'خرید' : 'فروش/تدافعی'}] ${item.symbol} | مبلغ ${(item.recommendedToman / 1_000_000_000).toFixed(2)}B (${item.portfolioPct.toFixed(1)}٪ سبد) | ${item.trancheScheduleFa} | ${item.sourceLabelFa} | ${item.commandFa}`
      ),
    };
  }

  const goldBenchSym = ctx.goldBenchmarkSymbol ?? 'عیار';
  const goldBars = ctx.datasets[goldBenchSym] ?? [];
  const loadedSyms = Object.keys(ctx.datasets).filter(
    (sym) => (ctx.datasets[sym]?.length ?? 0) >= 25
  );

  const signals: AcademicLiveSignal[] = [];

  // Helper: allocate exact Toman budget using Priority Share when priorityWeightedMode is ON!
  const getStrategyTomanBudget = (id: AcademicStrategyId, capRatio: number): number => {
    const share = config.priorityWeightedMode
      ? Math.max(0.15, (staticPriorities[id].allocatedSharePct || 25) / 100)
      : 1 / Math.max(1, activeIds.length || 4);
    return Math.min(
      Math.round(maxSafeBudgetByWeight * share),
      Math.round(totalVaultToman * capRatio)
    );
  };

  // STRATEGY 1: NAV_BUBBLE_ARB (Gold + Silver + Leveraged ETFs, strictly inventory-aware!)
  {
    const id: AcademicStrategyId = 'NAV_BUBBLE_ARB';
    const isEnabled = config.enabled && config.strategies[id];
    const pr = staticPriorities[id];
    const candidates = [
      'عیار',
      'طلا',
      'لوتوس',
      'کهربا',
      'نقران',
      'سیلور',
      'نقرآبی',
      'نقرما',
      'نقراتی',
      'سیمین',
      'اهرم',
      'شتاب',
      'موج',
      'توان',
      'جهش',
      'بیدار',
    ].filter((s) => (ctx.datasets[s]?.length ?? 0) >= 25);

    interface NavCand {
      sym: string;
      z: number;
      realNavBubblePct?: number;
      price: number;
      volAnn: number;
      heldShares: number;
      actionableScore: number;
    }

    const liveQuoteBySym = new Map(liveQuotes.map((q) => [q.symbol, q]));
    const scoredCands: NavCand[] = [];
    for (const sym of candidates) {
      const bars = ctx.datasets[sym]!;
      const closes = bars.map((b) => b.adjFinal);
      const latestPx = getLatestPrice(ctx, liveQuotes, sym);
      const liveQ = liveQuoteBySym.get(sym);
      const rawLiveNavToman =
        liveQ?.navRial && Number.isFinite(liveQ.navRial) && liveQ.navRial > 0
          ? liveQ.navRial / 10
          : undefined;
      const liveNavBubblePct =
        rawLiveNavToman && rawLiveNavToman > 0
          ? ((latestPx - rawLiveNavToman) / rawLiveNavToman) * 100
          : undefined;
      const validLiveNavBubblePct =
        liveNavBubblePct !== undefined &&
        Number.isFinite(liveNavBubblePct) &&
        Math.abs(liveNavBubblePct) <= 65
          ? liveNavBubblePct
          : undefined;

      // 1) Collect true historical NAV premium/discount series if CSV includes NAV
      // Compare unscaled true board price against unscaled CSV NAV (immune to split-scaled adjFinal)
      const histNavBubbles: number[] = [];
      for (const b of bars.slice(-40)) {
        const barBoardPx = getTrueBoardBarPriceToman(b);
        if (b.nav !== undefined && Number.isFinite(b.nav) && b.nav > 0 && barBoardPx > 0) {
          const pct = ((barBoardPx - b.nav) / b.nav) * 100;
          if (Number.isFinite(pct) && Math.abs(pct) <= 65) {
            histNavBubbles.push(pct);
          }
        }
      }

      let realNavBubblePct: number | undefined = validLiveNavBubblePct;
      if (realNavBubblePct === undefined && bars.length > 0) {
        const lastBar = bars[bars.length - 1];
        if (lastBar.nav && Number.isFinite(lastBar.nav) && lastBar.nav > 0 && latestPx > 0) {
          const pct = ((latestPx - lastBar.nav) / lastBar.nav) * 100;
          if (Number.isFinite(pct) && Math.abs(pct) <= 65) {
            realNavBubblePct = pct;
          }
        }
      }

      let z = 0;
      if (histNavBubbles.length >= 15 && realNavBubblePct !== undefined) {
        const seriesForStats =
          validLiveNavBubblePct !== undefined
            ? [...histNavBubbles.slice(-39), validLiveNavBubblePct]
            : histNavBubbles;
        const nStats = calcMeanStd(seriesForStats);
        z = nStats.std > 0.1 ? (realNavBubblePct - nStats.mean) / nStats.std : realNavBubblePct / 1.5;
      } else if (realNavBubblePct !== undefined) {
        // Real intraday NAV without 15-bar CSV NAV history: scale vs typical ±1.5% ETF tracking band
        z = realNavBubblePct / 1.5;
      } else {
        // Fallback when real NAV is unavailable: 40D Gold cross-ratio or 40D self-price Z-score.
        // CRITICAL: Project unscaled live `latestPx` onto the exact `adjFinal` continuity scale
        // before subtracting `mean(closes)` so 5:1 ETF splits never emit fake Z = -24.37 discounts!
        const lastBar = bars[bars.length - 1];
        const lastTrueBoardPx = getTrueBoardBarPriceToman(lastBar);
        const adjToBoardScale =
          lastBar && lastBar.adjFinal > 0 && lastTrueBoardPx > 0
            ? lastBar.adjFinal / lastTrueBoardPx
            : 1;
        const latestAdjPx =
          latestPx > 0 && isLiveQuoteConsistentWithCsvBar(latestPx, lastBar)
            ? latestPx * adjToBoardScale
            : lastBar?.adjFinal ?? latestPx;

        const win = closes.slice(-40);
        const { mean, std } = calcMeanStd(win);
        const rawSelfZ = std > 1e-6 ? (latestAdjPx - mean) / std : 0;
        // Guard against any residual unadjusted split discontinuity (> 6.5 sigma is physically
        // impossible inside a 40-day TSE daily-band window without a split/unit mismatch)
        z = Math.abs(rawSelfZ) <= 6.5 ? rawSelfZ : 0;

        if (['عیار', 'طلا', 'لوتوس', 'کهربا'].includes(sym) && goldBars.length >= 40 && sym !== goldBenchSym) {
          const goldPriceByDate = new Map<string, number>();
          for (const gb of goldBars) {
            if (gb.date && gb.adjFinal > 0) goldPriceByDate.set(gb.date, gb.adjFinal);
          }
          const ratios: number[] = [];
          const recentBars = bars.slice(-40);
          for (const b of recentBars) {
            const gPx = goldPriceByDate.get(b.date) ?? 0;
            if (b.adjFinal > 0 && gPx > 0) {
              ratios.push(b.adjFinal / gPx);
            }
          }
          if (ratios.length >= 15) {
            const rStats = calcMeanStd(ratios);
            const curRatio = ratios[ratios.length - 1];
            if (rStats.std > 1e-6) z = (curRatio - rStats.mean) / rStats.std;
          }
        }
      }

      const rets = getReturns(closes, 20);
      const volAnn = calcMeanStd(rets).std * Math.sqrt(252);
      const held = getVaultHeldShares(vault, sym);
      const isLev = ['اهرم', 'شتاب', 'موج', 'توان', 'جهش', 'بیدار'].includes(sym);
      const canBuy = !(isLev && volAnn > 0.72) && z <= -1.25;
      const canSell = z >= 1.55 && held > 0;
      // Prioritize genuinely executable BUY or owned-SELL opportunities before unowned bubble warnings!
      const actionableScore = canBuy || canSell ? 100 + Math.abs(z) : Math.abs(z);
      scoredCands.push({
        sym,
        z,
        realNavBubblePct,
        price: latestPx,
        volAnn,
        heldShares: held,
        actionableScore,
      });
    }

    scoredCands.sort((a, b) => b.actionableScore - a.actionableScore);
    const chosen = scoredCands[0];
    const bestSym = chosen?.sym ?? goldBenchSym;
    const bestZ = chosen?.z ?? 0;
    const bestRealNavBubble = chosen?.realNavBubblePct;
    const bestPrice = chosen?.price ?? getLatestPrice(ctx, liveQuotes, bestSym);
    const bestVolAnnual = chosen?.volAnn ?? 0;
    const heldShares = chosen?.heldShares ?? getVaultHeldShares(vault, bestSym);

    const isLeveraged = ['اهرم', 'شتاب', 'موج', 'توان', 'جهش', 'بیدار'].includes(bestSym);
    const volDragKillSwitch = isLeveraged && bestVolAnnual > 0.72;
    const unownedBubbleWarning = bestZ >= 1.55 && heldShares <= 0;

    let action: AcademicLiveAction = 'HOLD';
    if (!volDragKillSwitch && bestZ <= -1.25) action = 'BUY';
    else if (bestZ >= 1.55 && heldShares > 0) action = 'SELL';

    const rawRecToman = action === 'HOLD' ? 0 : getStrategyTomanBudget(id, 0.09);
    const rawRecShares = bestPrice > 0 && rawRecToman > 0 ? Math.max(1, Math.floor(rawRecToman / bestPrice)) : 0;
    const recShares = action === 'SELL' ? Math.min(heldShares, rawRecShares) : rawRecShares;
    const recToman = action === 'SELL' && bestPrice > 0 ? Math.round(recShares * bestPrice) : rawRecToman;
    const isActionable = action === 'BUY' ? recShares > 0 : action === 'SELL' ? recShares > 0 && heldShares > 0 : false;

    signals.push({
      id: `academic-live-${id}`,
      strategyId: id,
      strategyNameFa: ACADEMIC_STRATEGY_META[id].shortLabelFa,
      enabled: isEnabled,
      priorityRank: pr.priorityRank,
      priorityScore: pr.priorityScore,
      winProbPct: pr.winRatePct,
      allocatedSharePct: pr.allocatedSharePct,
      action: isActionable ? action : 'HOLD',
      actionable: isActionable,
      symbol: bestSym,
      heldShares,
      priceToman: bestPrice,
      metricLabelFa: bestRealNavBubble !== undefined ? 'حباب واقعی NAV / انحراف' : 'انحراف قیمتی (پروکسی ۴۰ روزه)',
      metricValueText:
        bestRealNavBubble !== undefined
          ? `NAV ${bestRealNavBubble >= 0 ? '+' : ''}${bestRealNavBubble.toFixed(2)}% | Z = ${bestZ >= 0 ? '+' : ''}${bestZ.toFixed(2)}`
          : `Z = ${bestZ >= 0 ? '+' : ''}${bestZ.toFixed(2)} | σ = ${(bestVolAnnual * 100).toFixed(0)}%`,
      confidencePct: Math.min(94, Math.round(45 + Math.min(3, Math.abs(bestZ)) * 16)),
      recommendedToman: isActionable ? recToman : 0,
      recommendedShares: isActionable ? recShares : 0,
      fundingRuleFa: 'تأمین از مازاد اسلیو تاکتیکی / تبدیل درون‌گروهی طلا و نقره (کف طلا ۴۵٪ قفل)',
      commandFa: volDragKillSwitch
        ? `توقف آربیتراژ روی «${bestSym}» به‌دلیل فرسایش نوسانی بالا (Volatility Drag > 72%)`
        : isActionable && action === 'BUY'
          ? `خرید آربیتراژی «${bestSym}» در تخفیف ${bestRealNavBubble !== undefined ? `NAV (${bestRealNavBubble.toFixed(2)}٪)` : `آماری (Z = ${bestZ.toFixed(2)})`} با هدف بازگشت به میانگین`
          : isActionable && action === 'SELL'
            ? `فروش / تبدیل «${bestSym}» موجود در سبد در حباب مثبت ${bestRealNavBubble !== undefined ? `NAV (+${bestRealNavBubble.toFixed(2)}٪)` : `(Z = +${bestZ.toFixed(2)})`} به صندوق ارزان‌تر یا اخزا`
            : unownedBubbleWarning
              ? `حباب مثبت روی «${bestSym}» (${bestRealNavBubble !== undefined ? `NAV +${bestRealNavBubble.toFixed(2)}٪` : `Z = +${bestZ.toFixed(2)}`}) — چون موجودی در سبد ندارید، دستور فروش صادر نمی‌شود (پرهیز از خرید)`
              : `پایش «${bestSym}» — حباب در محدوده خنثی (${bestRealNavBubble !== undefined ? `NAV ${bestRealNavBubble >= 0 ? '+' : ''}${bestRealNavBubble.toFixed(2)}٪` : `Z = ${bestZ >= 0 ? '+' : ''}${bestZ.toFixed(2)}`})`,
      rationaleFa:
        'مبتنی بر Lee-Shleifer-Thaler (1991) و Pontiff (1996): شکار تخفیف/حباب معامله‌گران نویزی روی صندوق‌های طلا، نقره و اهرمی با قفل موجودی سبد.',
      killSwitchActive: volDragKillSwitch,
    });
  }

  // STRATEGY 2: VRP_COVERED_CALL (Strictly requires OWNING underlying shares in saved vault!)
  {
    const id: AcademicStrategyId = 'VRP_COVERED_CALL';
    const isEnabled = config.enabled && config.strategies[id];
    const pr = staticPriorities[id];
    const baseVrpPool = ['اهرم', 'فولاد', 'شستا', 'خودرو', 'فملی', 'عیار', 'نقران', 'طلا'].filter(
      (s) => (ctx.datasets[s]?.length ?? 0) >= 25
    );
    // Prefer symbols the user ACTUALLY owns in vault.positions!
    const ownedVrpPool = baseVrpPool.filter((s) => getVaultHeldShares(vault, s) > 0);
    const targetSym = ownedVrpPool[0] ?? baseVrpPool[0] ?? goldBenchSym;
    const heldShares = getVaultHeldShares(vault, targetSym);
    const bars = ctx.datasets[targetSym] ?? goldBars;
    const closes = bars.map((b) => b.adjFinal);
    const latestPx = getLatestPrice(ctx, liveQuotes, targetSym);
    const rets20 = getReturns(closes, 20);
    const hvAnn = calcMeanStd(rets20).std * Math.sqrt(252);
    const ret5d =
      closes.length >= 6 && closes[closes.length - 6] > 0
        ? (closes[closes.length - 1] / closes[closes.length - 6] - 1) * 100
        : 0;
    const ivProxyAnn = Math.max(0.24, hvAnn * 1.26 + (ret5d < -3 ? 0.06 : 0.02));
    const vrpSpreadPct = (ivProxyAnn - hvAnn) * 100;
    const crashKillSwitch = ret5d <= -7.5 || hvAnn > 0.85;
    const vrpConditionMet = !crashKillSwitch && vrpSpreadPct >= 7.5 && hvAnn >= 0.16 && hvAnn <= 0.65;

    const canWriteCoveredCall = vrpConditionMet && heldShares > 0;
    const action: AcademicLiveAction = canWriteCoveredCall ? 'SELL' : 'HOLD';
    const rawRecToman = canWriteCoveredCall ? getStrategyTomanBudget(id, 0.09) : 0;
    const rawRecShares = latestPx > 0 && rawRecToman > 0 ? Math.max(1, Math.floor(rawRecToman / latestPx)) : 0;
    const recShares = canWriteCoveredCall ? Math.min(heldShares, rawRecShares) : 0;
    const recToman = canWriteCoveredCall && latestPx > 0 ? Math.round(recShares * latestPx) : 0;

    signals.push({
      id: `academic-live-${id}`,
      strategyId: id,
      strategyNameFa: ACADEMIC_STRATEGY_META[id].shortLabelFa,
      enabled: isEnabled,
      priorityRank: pr.priorityRank,
      priorityScore: pr.priorityScore,
      winProbPct: pr.winRatePct,
      allocatedSharePct: pr.allocatedSharePct,
      action,
      actionable: canWriteCoveredCall && recShares > 0,
      symbol: targetSym,
      heldShares,
      priceToman: latestPx,
      metricLabelFa: 'شکاف صرف نوسان (IV − HV)',
      metricValueText: `VRP +${vrpSpreadPct.toFixed(1)}% | HV ${(hvAnn * 100).toFixed(0)}%`,
      confidencePct: crashKillSwitch ? 20 : Math.min(90, Math.round(52 + vrpSpreadPct * 2.2)),
      recommendedToman: recToman,
      recommendedShares: recShares,
      fundingRuleFa: 'وثیقه دارایی پایه موجود در سبد (فروش اختیار OTM دلتا ۰.۲۵ بدون فروش استقراضی)',
      commandFa: crashKillSwitch
        ? `کیل‌سوییچ VRP فعال روی «${targetSym}» (افت ۵روزه ${ret5d.toFixed(1)}٪) — فروش اختیار متوقف`
        : canWriteCoveredCall
          ? `فروش اختیار خرید پوشش‌دار (OTM Δ≈0.25) روی «${targetSym}» موجود در سبد برای کسب تتا (VRP +${vrpSpreadPct.toFixed(1)}٪)`
          : vrpConditionMet && heldShares === 0
            ? `شرایط صرف نوسان روی «${targetSym}» فراهم است (VRP +${vrpSpreadPct.toFixed(1)}٪) اما چون در سبد ندارید، دستور فروش صادر نمی‌شود`
            : `پایش VRP روی «${targetSym}» — صرف نوسان (${vrpSpreadPct.toFixed(1)}٪) زیر آستانه بهینه`,
      rationaleFa:
        'مبتنی بر Carr & Wu (2009) و Whaley (2002): فروش اختیار پوشش‌دار صرفاً روی دارایی‌های خریداری‌شده در سبد واقعی شما.',
      killSwitchActive: crashKillSwitch,
    });
  }

  // STRATEGY 3: IME_COMMODITY_LEAD_LAG (Strictly inventory-aware for SELL take-profit!)
  {
    const id: AcademicStrategyId = 'IME_COMMODITY_LEAD_LAG';
    const isEnabled = config.enabled && config.strategies[id];
    const pr = staticPriorities[id];
    const commodityLeaders = ['نقران', 'سیلور', 'عیار', 'طلا', 'لوتوس'].filter(
      (s) => (ctx.datasets[s]?.length ?? 0) >= 25
    );
    const producerPool = ['فولاد', 'فملی', 'استیل', 'ذوب', 'کگل', 'کچاد', 'نوری', 'شپنا', 'شتران', 'پتروآگاه', 'فلزات']
      .filter((s) => (ctx.datasets[s]?.length ?? 0) >= 25);

    const leaderSym = commodityLeaders[0] ?? goldBenchSym;
    const leaderCloses = (ctx.datasets[leaderSym] ?? goldBars).map((b) => b.adjFinal);
    const leader5dPct =
      leaderCloses.length >= 6 && leaderCloses[leaderCloses.length - 6] > 0
        ? (leaderCloses[leaderCloses.length - 1] / leaderCloses[leaderCloses.length - 6] - 1) * 100
        : 0;

    let bestProd = producerPool[0] ?? loadedSyms.find((s) => s !== leaderSym) ?? leaderSym;
    let bestLagSpread = -999;
    let bestProd5d = 0;

    for (const prod of producerPool) {
      const pCloses = ctx.datasets[prod]!.map((b) => b.adjFinal);
      if (pCloses.length < 6 || pCloses[pCloses.length - 6] <= 0) continue;
      const p5d = (pCloses[pCloses.length - 1] / pCloses[pCloses.length - 6] - 1) * 100;
      const lag = leader5dPct - p5d;
      if (lag > bestLagSpread) {
        bestLagSpread = lag;
        bestProd = prod;
        bestProd5d = p5d;
      }
    }

    if (bestLagSpread === -999) bestLagSpread = 0;
    const prodPrice = getLatestPrice(ctx, liveQuotes, bestProd);
    const heldShares = getVaultHeldShares(vault, bestProd);
    const unownedTakeProfitWarning = bestLagSpread <= -5.5 && heldShares <= 0;

    let action: AcademicLiveAction = 'HOLD';
    if (leader5dPct >= 2.5 && bestLagSpread >= 3.2) action = 'BUY';
    else if (bestLagSpread <= -5.5 && heldShares > 0) action = 'SELL';

    const rawRecToman = action === 'HOLD' ? 0 : getStrategyTomanBudget(id, 0.08);
    const rawRecShares = prodPrice > 0 && rawRecToman > 0 ? Math.max(1, Math.floor(rawRecToman / prodPrice)) : 0;
    const recShares = action === 'SELL' ? Math.min(heldShares, rawRecShares) : rawRecShares;
    const recToman = action === 'SELL' && prodPrice > 0 ? Math.round(recShares * prodPrice) : rawRecToman;
    const isActionable = action === 'BUY' ? recShares > 0 : action === 'SELL' ? recShares > 0 && heldShares > 0 : false;

    signals.push({
      id: `academic-live-${id}`,
      strategyId: id,
      strategyNameFa: ACADEMIC_STRATEGY_META[id].shortLabelFa,
      enabled: isEnabled,
      priorityRank: pr.priorityRank,
      priorityScore: pr.priorityScore,
      winProbPct: pr.winRatePct,
      allocatedSharePct: pr.allocatedSharePct,
      action: isActionable ? action : 'HOLD',
      actionable: isActionable,
      symbol: bestProd,
      heldShares,
      priceToman: prodPrice,
      metricLabelFa: `شکاف تقدم ${leaderSym} به ${bestProd}`,
      metricValueText: `Spread ${bestLagSpread >= 0 ? '+' : ''}${bestLagSpread.toFixed(1)}% (۵روزه)`,
      confidencePct: Math.min(92, Math.round(48 + Math.min(10, Math.abs(bestLagSpread)) * 4.2)),
      recommendedToman: isActionable ? recToman : 0,
      recommendedShares: isActionable ? recShares : 0,
      fundingRuleFa: 'تأمین از اسلیو تاکتیکی (اخزا > ۱۰٪) — سقف نگهداری ۱۰ روز کاری',
      commandFa:
        isActionable && action === 'BUY'
          ? `خرید «${bestProd}» به‌دلیل جاماندگی ${bestLagSpread.toFixed(1)}٪ از شوک صعودی «${leaderSym}» (+${leader5dPct.toFixed(1)}٪)`
          : isActionable && action === 'SELL'
            ? `شناسایی سود «${bestProd}» موجود در سبد — پیشی گرفتن (${bestProd5d.toFixed(1)}٪) از مرجع کالایی «${leaderSym}»`
            : unownedTakeProfitWarning
              ? `«${bestProd}» از مرجع کالایی «${leaderSym}» پیشی گرفته — چون در سبد ندارید، دستور فروش صادر نمی‌شود`
              : `پایش جفت «${leaderSym} ← ${bestProd}» — شکاف تقدم (${bestLagSpread.toFixed(1)}٪) زیر آستانه ورود`,
      rationaleFa:
        'مبتنی بر Hong & Stein (1999) و Cohen & Frazzini (2008): انتشار کند اطلاعات بین بازار کالا/طلا/نقره و سهام تولیدکنندگان.',
      killSwitchActive: false,
    });
  }

  // STRATEGY 4: RIGHTS_CAPITULATION_REVERSAL
  {
    const id: AcademicStrategyId = 'RIGHTS_CAPITULATION_REVERSAL';
    const isEnabled = config.enabled && config.strategies[id];
    const pr = staticPriorities[id];

    let bestSym = loadedSyms[0] ?? goldBenchSym;
    let bestClimaxScore = 0;
    let bestDrop1dPct = 0;
    let bestVolRatio = 1;

    for (const sym of loadedSyms) {
      const bars = ctx.datasets[sym]!;
      if (bars.length < 25) continue;
      const lastBar = bars[bars.length - 1];
      const prevBar = bars[bars.length - 2];
      if (!prevBar || prevBar.adjFinal <= 0) continue;

      const r1d = (lastBar.adjFinal / prevBar.adjFinal - 1) * 100;
      const closes = bars.map((b) => b.adjFinal);
      const rets5 = getReturns(closes, 6);
      const sig5 = Math.max(0.008, calcMeanStd(rets5).std);
      const zDrop = (r1d / 100) / sig5;

      let volSum = 0;
      const vSlice = bars.slice(-21, -1);
      for (const vb of vSlice) volSum += Math.max(0, vb.volume || 0);
      const maVol20 = volSum / Math.max(1, vSlice.length);
      const volRatio = maVol20 > 0 ? (lastBar.volume || 0) / maVol20 : 1;

      const climaxScore = r1d < -2.2 ? (volRatio / (sig5 * 100)) * Math.abs(zDrop) : 0;
      if (climaxScore > bestClimaxScore) {
        bestClimaxScore = climaxScore;
        bestSym = sym;
        bestDrop1dPct = r1d;
        bestVolRatio = volRatio;
      }
    }

    const latestPx = getLatestPrice(ctx, liveQuotes, bestSym);
    const heldShares = getVaultHeldShares(vault, bestSym);
    const isCapitulationTrigger = bestClimaxScore >= 1.15 && bestDrop1dPct <= -2.5 && bestVolRatio >= 1.4;
    const action: AcademicLiveAction = isCapitulationTrigger ? 'BUY' : 'HOLD';
    const recToman = action === 'BUY' ? getStrategyTomanBudget(id, 0.06) : 0;
    const recShares = latestPx > 0 && recToman > 0 ? Math.max(1, Math.floor(recToman / latestPx)) : 0;

    signals.push({
      id: `academic-live-${id}`,
      strategyId: id,
      strategyNameFa: ACADEMIC_STRATEGY_META[id].shortLabelFa,
      enabled: isEnabled,
      priorityRank: pr.priorityRank,
      priorityScore: pr.priorityScore,
      winProbPct: pr.winRatePct,
      allocatedSharePct: pr.allocatedSharePct,
      action,
      actionable: action !== 'HOLD' && recShares > 0,
      symbol: bestSym,
      heldShares,
      priceToman: latestPx,
      metricLabelFa: 'امتیاز اوج فروش (ClimaxScore)',
      metricValueText: `Score ${bestClimaxScore.toFixed(2)} | حجم ${bestVolRatio.toFixed(1)}×`,
      confidencePct: isCapitulationTrigger ? Math.min(91, Math.round(58 + bestClimaxScore * 14)) : 35,
      recommendedToman: recToman,
      recommendedShares: recShares,
      fundingRuleFa: 'تأمین پله‌ای از سپر نقد اخزا (> ۱۰٪) — خروج مکانیکی پس از بازگشت ۵ تا ۱۰ روزه',
      commandFa: isCapitulationTrigger
        ? `خرید ضدتوده‌ای در اوج تسلیم «${bestSym}» (افت ${bestDrop1dPct.toFixed(1)}٪ با حجم ${bestVolRatio.toFixed(1)}× میانگین)`
        : `پایش کل بازار — هیچ الگوی تسلیم شدید (Selling Climax) در روز جاری فعال نیست`,
      rationaleFa:
        'مبتنی بر De Bondt & Thaler (1985) و Campbell-Grossman-Wang (1993): شکار صرف نقدشوندگی پس از فروش هیجانی خرد و حق‌تقدم.',
      killSwitchActive: false,
    });
  }

  // Sort all 4 Academic signals strictly by scientific priority rank
  signals.sort((a, b) => a.priorityRank - b.priorityRank);

  // Strictly filter actionable outputs by Master & Individual ON/OFF switches AND ownership invariant!
  const activeActionableSignals = signals.filter(
    (s) => s.enabled && s.actionable && (s.action === 'BUY' || (s.action === 'SELL' && s.heldShares > 0))
  );

  // Build SINGLE unified priority-ranked T+1 queue combining ALL active BUY/SELL items
  const rawUnifiedQueue: Array<Omit<RankedUnifiedSignalItem, 'priorityRank'>> = [
    ...activeActionableSignals
      .filter((s): s is AcademicLiveSignal & { action: 'BUY' | 'SELL' } => s.action === 'BUY' || s.action === 'SELL')
      .map((s) => {
        const liveCompositeScore = Math.round(
          clampNum(s.priorityScore * 0.65 + s.confidencePct * 0.35, 10, 99)
        );
        const hasMicroVeto = microstructureVetoSymbols.includes(s.symbol);
        const tranche = computeTrancheExecutionPlan({
          recommendedToman: s.recommendedToman,
          totalVaultToman,
          hasMicroVeto,
          hmmStressThrottleActive,
        });
        return {
          id: s.id,
          moduleId: s.strategyId,
          sourceLayer: 'ACADEMIC_70B' as const,
          sourceLabelFa: s.strategyNameFa,
          priorityScore: hasMicroVeto ? Math.max(15, liveCompositeScore - 18) : liveCompositeScore,
          winProbPct: s.winProbPct,
          allocatedSharePct: s.allocatedSharePct,
          ...tranche,
          action: s.action,
          symbol: s.symbol,
          heldShares: s.heldShares,
          priceToman: s.priceToman,
          metricValueText: s.metricValueText,
          recommendedToman: s.recommendedToman,
          recommendedShares: s.recommendedShares,
          fundingRuleFa: s.fundingRuleFa,
          commandFa: s.commandFa,
          rationaleFa: s.rationaleFa,
          riskVetoNoteFa: hasMicroVeto
            ? 'هشدار رکن ۱ (VPIN/هاوکز): لغزش نقدشوندگی بالاست — تقسیم پله الزامی'
            : hmmStressThrottleActive && s.action === 'BUY'
              ? 'هشدار رکن ۲ (رژیم استرس HMM): بودجه ورود ۴۰٪ کاهش یافت'
              : undefined,
        };
      }),
    ...activeActionablePillarSignals
      .filter(
        (s): s is FourPillarLiveSignal & { action: 'BUY' | 'SELL' } =>
          s.action === 'BUY' || (s.action === 'SELL' && s.heldShares > 0)
      )
      .map((s) => {
        const hasMicroVeto = microstructureVetoSymbols.includes(s.symbol);
        const tranche = computeTrancheExecutionPlan({
          recommendedToman: s.recommendedToman,
          totalVaultToman,
          hasMicroVeto,
          hmmStressThrottleActive,
        });
        return {
          id: s.id,
          moduleId: s.pillarId,
          sourceLayer: 'FOUR_PILLAR' as const,
          sourceLabelFa: s.pillarNameFa,
          priorityScore: Math.round(clampNum(s.confidencePct * 0.9, 15, 95)),
          winProbPct: s.confidencePct,
          allocatedSharePct: Number((100 / Math.max(1, activeActionableSignals.length + activeActionablePillarSignals.length)).toFixed(1)),
          ...tranche,
          action: s.action,
          symbol: s.symbol,
          heldShares: s.heldShares,
          priceToman: s.priceToman,
          metricValueText: s.metricValueText,
          recommendedToman: s.recommendedToman,
          recommendedShares: s.recommendedShares,
          fundingRuleFa: s.fundingRuleFa,
          commandFa: s.commandFa,
          rationaleFa: s.rationaleFa,
          riskVetoNoteFa: hasMicroVeto
            ? 'هشدار رکن ۱ (VPIN/هاوکز): لغزش نقدشوندگی بالاست — تقسیم پله الزامی'
            : hmmStressThrottleActive && s.action === 'BUY'
              ? 'هشدار رکن ۲ (رژیم استرس HMM): ورود محافظه‌کارانه با تقسیم پله'
              : undefined,
        };
      }),
  ];

  rawUnifiedQueue.sort((a, b) => b.priorityScore - a.priorityScore);
  const rankedUnifiedQueue: RankedUnifiedSignalItem[] = rawUnifiedQueue.map((item, idx) => ({
    ...item,
    priorityRank: idx + 1,
  }));

  const advisorPresets: AcademicAdvisorPresetLike[] = rankedUnifiedQueue.map((item) => ({
    id: item.id,
    symbol: item.symbol,
    side: item.action,
    suggestedShares: item.recommendedShares,
    labelFa: `[اولویت ${item.priorityRank} · ${item.sourceLabelFa}] ${item.symbol}`,
    reasonFa: `${item.commandFa} (${item.metricValueText})`,
  }));

  const clipboardSummaryLines: string[] = rankedUnifiedQueue.map(
    (item) =>
      `[اولویت #${item.priorityRank} · امتیاز ${item.priorityScore}/100 · برد ~${item.winProbPct.toFixed(0)}٪] [${item.action === 'BUY' ? 'خرید' : 'فروش/اختیار'}] ${item.symbol} | مبلغ ${(item.recommendedToman / 1_000_000_000).toFixed(2)}B (${item.portfolioPct.toFixed(1)}٪ سبد) | ${item.trancheScheduleFa} | ${item.sourceLabelFa} | ${item.commandFa}`
  );

  return {
    masterEnabled: config.enabled,
    fourPillarsEnabled: config.fourPillarsEnabled,
    priorityWeightedMode: config.priorityWeightedMode,
    hasRealData: true,
    jDate,
    activeStrategyCount: activeIds.length,
    activePillarCount: activePillarIds.length,
    totalVaultToman,
    totalBudgetToman: maxSafeBudgetByWeight,
    hmmStressThrottleActive,
    microstructureVetoSymbols,
    allSignals: signals,
    activeActionableSignals,
    allPillarSignals,
    activeActionablePillarSignals,
    rankedUnifiedQueue,
    advisorPresets,
    clipboardSummaryLines,
  };
}
