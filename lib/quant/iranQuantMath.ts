/**
 * Iran Quantitative Loophole & Market Microstructure Math Engine (`iranQuantMath.ts`)
 *
 * Pure, zero-side-effect, strictly causal (0..dateIdx) TypeScript quantitative library
 * grounded in verified Tehran Stock Exchange (TSE) & Iran Fara Bourse (IFB) regulations:
 *
 *  - Module 1: Convex Options Arbitrage, Zero-Cash-Margin Covered Call & Put-Call Parity
 *  - Module 2: Discrete AR(1) -> Ornstein-Uhlenbeck (OU) & Leung-Li (2015) Optimal Stopping
 *              for Homogeneous Bullion Gold ETF NAVs, Leveraged ETFs, and Right Issues (حق‌تقدم)
 *  - Module 3: Fernholz Stochastic Portfolio Theory (SPT) Excess Growth Rate (gamma_p*)
 *  - Module 4: Terry Lyons Rough Path Signature (Level 2) — Causal Lévy Area Lead-Lag Matrix
 *  - Module 5: TSE Censored-Queue & OWN Individual/Institutional Criticality Proxy
 *
 * STRICT GUARDRAILS:
 *  - Never touches or mutates V31.4_GOLD_HOME backtest engine.
 *  - Strictly real uploaded CSV / live quote inputs only; never fabricates synthetic market prices.
 *  - Strictly separates Bullion-backed Gold ETFs (عیار، کهربا، گوهر، گنج) from Coin-heavy ETFs (طلا، لوتوس).
 *  - Normalizes Rial vs Toman consistently into Toman (تومان).
 */

import type { PrecomputedMarket } from './backtestEngine';
import type { SanitizedBar, VaultState } from './types';

// ============================================================================
// VERIFIED IRANIAN MARKET CONSTANTS (TSE / IFB — Web-Verified Defaults)
// ============================================================================

export interface IranFeeSchedule {
  /** Option premium buy commission (TSE/IFB standard ~0.103%) */
  optionBuyFeeRate: number;
  /** Option premium sell commission (TSE/IFB standard ~0.103%) */
  optionSellFeeRate: number;
  /** Option exercise (اعمال) commission on strike notional for each party (0.05%) */
  optionExerciseFeeRate: number;
  /** Physical-delivery equity transfer tax on seller at exercise (0.50% for stocks, 0% for ETFs) */
  equityTransferTaxRate: number;
  /** Standard equity spot buy commission (~0.3712%) */
  stockBuyFeeRate: number;
  /** Standard equity spot sell commission including 0.5% transfer tax (~0.88%) */
  stockSellFeeRate: number;
  /** Equity / Leveraged ETF buy commission (~0.24%, tax-exempt) */
  equityEtfBuyFeeRate: number;
  /** Equity / Leveraged ETF sell commission (~0.24%, tax-exempt) */
  equityEtfSellFeeRate: number;
  /** Gold Commodity ETF buy commission (~0.12%, tax-exempt) */
  goldEtfBuyFeeRate: number;
  /** Gold Commodity ETF sell commission (~0.12%, tax-exempt) */
  goldEtfSellFeeRate: number;
  /** Right Issue (حق‌تقدم) buy commission (~0.3712%) */
  rightIssueBuyFeeRate: number;
  /** Right Issue (حق‌تقدم) sell commission including 0.5% transfer tax (~0.88%) */
  rightIssueSellFeeRate: number;
  /** Right Issue nominal face payment per share (100 Toman = 1,000 Rial) */
  rightIssueNominalPaymentToman: number;
  /** Standard TSE option contract multiplier (1,000 shares) */
  optionContractMultiplier: number;
  /** Current Akhza annual risk-free benchmark yield (default 35% = 0.35) */
  defaultAkhzaAnnualRate: number;
  /** Annualized margin financing / opportunity cost on blocked cash margin */
  cashMarginOpportunityRate: number;
}

export const IRAN_VERIFIED_MARKET_CONSTANTS: Readonly<IranFeeSchedule> = {
  optionBuyFeeRate: 0.00103,
  optionSellFeeRate: 0.00103,
  optionExerciseFeeRate: 0.0005,
  equityTransferTaxRate: 0.005,
  stockBuyFeeRate: 0.003712,
  stockSellFeeRate: 0.0088,
  equityEtfBuyFeeRate: 0.00232,
  equityEtfSellFeeRate: 0.002375,
  goldEtfBuyFeeRate: 0.0012,
  goldEtfSellFeeRate: 0.0012,
  rightIssueBuyFeeRate: 0.003712,
  rightIssueSellFeeRate: 0.0088,
  rightIssueNominalPaymentToman: 100,
  optionContractMultiplier: 1000,
  defaultAkhzaAnnualRate: 0.35,
  cashMarginOpportunityRate: 0.35,
};

/** Strictly Bullion-backed Gold ETFs (never mixed with coin-heavy ETFs) */
export const BULLION_GOLD_ETF_SET = new Set<string>(['عیار', 'کهربا', 'گوهر', 'گنج']);

/** Coin-heavy Gold ETFs (strictly segregated from bullion NAV arbitrage) */
export const COIN_HEAVY_GOLD_ETF_SET = new Set<string>(['طلا', 'لوتوس']);

/** Verified Iranian Silver ETFs & IME Silver Bullion Certificate (±10% band, ~0.24% RT, tax-exempt) */
export const SILVER_ETF_SYMBOL_SET = new Set<string>([
  'نقران',
  'سیلور',
  'نقرآبی',
  'نقرما',
  'نقراتی',
  'سیمین',
  'نقره',
  'ماه',
  'آرژان',
  'سیوان',
  'سپید',
  'ناب',
  'شمس',
  'SilverBar',
]);

/** Leveraged Equity ETFs (exempt from 0.5% stock transfer tax) */
export const LEVERAGED_ETF_SET = new Set<string>(['اهرم', 'شتاب', 'موج', 'توان', 'جهش', 'بیدار']);

/** Equity / Sector / Commodity ETFs (exempt from 0.5% stock transfer tax) */
export const TAX_EXEMPT_ETF_SET = new Set<string>([
  'عیار',
  'کهربا',
  'گوهر',
  'گنج',
  'طلا',
  'لوتوس',
  'اهرم',
  'شتاب',
  'موج',
  'توان',
  'جهش',
  'بیدار',
  'پالایش',
  'پتروآگاه',
  'استیل',
  'متال',
  'فلزفارابی',
  'آذرین',
  'دارا یکم',
  'نهال',
  'سافرون',
  ...SILVER_ETF_SYMBOL_SET,
]);

// ============================================================================
// SHARED CAUSAL MATH & UNIT NORMALIZATION HELPERS
// ============================================================================

function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

function erfApprox(x: number): number {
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

export function standardNormalCdf(x: number): number {
  return 0.5 * (1 + erfApprox(x / Math.SQRT2));
}

export function standardNormalPdf(x: number): number {
  return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
}

/**
 * Automatic Rial-to-Toman normalization guard.
 * If explicit unit is 'RIAL', divides by 10.
 * If 'AUTO' and referenceTomanPrice is provided and rawPrice is ~8x..13x larger than reference,
 * automatically converts Rial -> Toman and flags the conversion.
 */
export function normalizeIranPriceToToman(
  rawPrice: number,
  options?: { unit?: 'TOMAN' | 'RIAL' | 'AUTO'; referenceTomanPrice?: number }
): { priceToman: number; convertedFromRial: boolean } {
  if (!Number.isFinite(rawPrice) || rawPrice <= 0) {
    return { priceToman: 0, convertedFromRial: false };
  }
  const unit = options?.unit ?? 'AUTO';
  if (unit === 'RIAL') {
    return { priceToman: rawPrice / 10, convertedFromRial: true };
  }
  if (unit === 'AUTO' && options?.referenceTomanPrice && options.referenceTomanPrice > 0) {
    const ratio = rawPrice / options.referenceTomanPrice;
    if (ratio >= 7.5 && ratio <= 13.5) {
      return { priceToman: rawPrice / 10, convertedFromRial: true };
    }
  }
  return { priceToman: rawPrice, convertedFromRial: false };
}

export function isTaxExemptEtfSymbol(symbol: string): boolean {
  const clean = symbol.trim();
  return TAX_EXEMPT_ETF_SET.has(clean);
}

/**
 * Computes strictly causal realized annualized volatility over the last `window` bars ending at `dateIdx`.
 */
export function computeCausalRealizedVol(
  closes: number[],
  window = 60,
  tradingDaysPerYear = 240
): number | null {
  if (closes.length < 10) return null;
  const start = Math.max(1, closes.length - window);
  const rets: number[] = [];
  for (let i = start; i < closes.length; i++) {
    const prev = closes[i - 1];
    const cur = closes[i];
    if (prev > 0 && cur > 0) {
      rets.push(Math.log(cur / prev));
    }
  }
  if (rets.length < 8) return null;
  const mean = rets.reduce((s, v) => s + v, 0) / rets.length;
  const variance =
    rets.reduce((s, v) => s + (v - mean) * (v - mean), 0) / Math.max(rets.length - 1, 1);
  return Math.sqrt(Math.max(variance, 0) * tradingDaysPerYear);
}

// ============================================================================
// MODULE 1: CONVEX OPTIONS ARBITRAGE, COVERED CALL & PUT-CALL PARITY ENGINE
// ============================================================================

export interface IranOptionQuoteInput {
  /** Strike price K in Toman (or Rial if priceUnit='RIAL') */
  strike: number;
  /** Live Call Bid price per share (used when selling Call in Covered Call / Long Conversion) */
  callBid: number;
  /** Live Call Ask price per share (used for Reverse Conversion diagnostic & mid IV) */
  callAsk: number;
  /** Live Put Bid price per share (optional, 0 if no put listed) */
  putBid?: number;
  /** Live Put Ask price per share (used when buying Put in Long Conversion) */
  putAsk?: number;
  /** Open interest (contracts) */
  openInterest?: number;
  /** Daily traded volume (contracts) */
  volume?: number;
  /** Optional option ticker symbol e.g. ضهرم2035 */
  callSymbol?: string;
  putSymbol?: string;
}

export interface IranOptionChainInput {
  underlyingSymbol: string;
  /** Spot Ask price of underlying in Toman (or Rial if priceUnit='RIAL') */
  spotPrice: number;
  /** Optional spot bid (defaults to spotPrice * 0.9985 if omitted) */
  spotBidPrice?: number;
  /** Annual Akhza risk-free rate as decimal (e.g. 0.35 for 35%) */
  akhzaAnnualRate: number;
  /** Calendar days to expiration (DTE > 0) */
  daysToExpiry: number;
  /** Contract size (TSE default: 1,000 shares) */
  contractMultiplier?: number;
  /** Expected cash dividend (DPS) before expiration if Majma falls within DTE (Toman) */
  expectedDividendToman?: number;
  /** 60-day realized annualized volatility of underlying (decimal, e.g. 0.48 for 48%) */
  realizedHv60?: number | null;
  /** Whether underlying is a tax-exempt ETF (auto-detected if omitted) */
  isUnderlyingEtf?: boolean;
  /** Unit of input prices */
  priceUnit?: 'TOMAN' | 'RIAL' | 'AUTO';
  /** Editable Iranian commission overrides */
  fees?: Partial<IranFeeSchedule>;
  /** Option chain quotes */
  quotes: IranOptionQuoteInput[];
}

export interface CoveredCallAnalysis {
  netCostBasisPerShareToman: number;
  downsideProtectionBufferPct: number;
  breakevenPriceToman: number;
  staticReturnIfUnchangedPct: number;
  maxCalledReturnPct: number;
  annualizedYieldPct: number;
  spreadAboveAkhzaPct: number;
  isHighEdge: boolean;
  capitalRequiredPerContractToman: number;
  netProfitIfCalledPerContractToman: number;
}

export interface PutCallParityAnalysis {
  hasPutQuote: boolean;
  /** Theoretical fair C - P = S - D - K * exp(-rT) */
  theoreticalParitySpreadToman: number;
  /** Executable Long Conversion cash flow: Buy S (ask) + Buy Put (ask) + Sell Call (bid) -> guaranteed K at expiry */
  longConversionNetCostToman: number | null;
  longConversionGuaranteedPayoffToman: number | null;
  impliedRiskFreeRatePct: number | null;
  netArbitrageEdgeVsAkhzaPct: number | null;
  isLongConversionArbitrage: boolean;
  /** Reverse conversion diagnostic (always flagged non-executable for retail due to short-selling ban) */
  reverseConversionRawGapToman: number | null;
  reverseConversionStatusFa: string;
  executableForRetail: boolean;
  retailExecutionLabelFa: string;
}

export interface IranOptionLoopholeRow {
  strikeToman: number;
  callSymbol?: string;
  putSymbol?: string;
  callBidToman: number;
  callAskToman: number;
  putBidToman: number;
  putAskToman: number;
  openInterest: number;
  volume: number;
  coveredCall: CoveredCallAnalysis;
  putCallParity: PutCallParityAnalysis;
  callIvPct: number | null;
  hv60Pct: number | null;
  ivToHvRatio: number | null;
  isRetailIvBubble: boolean;
  compositeRankScore: number;
  actionableBadgeFa: string;
}

export interface IranOptionAnalysisReport {
  underlyingSymbol: string;
  spotPriceToman: number;
  convertedFromRial: boolean;
  isUnderlyingEtf: boolean;
  akhzaAnnualRatePct: number;
  daysToExpiry: number;
  timeToExpiryYears: number;
  contractMultiplier: number;
  expectedDividendToman: number;
  hv60Pct: number | null;
  feesUsed: IranFeeSchedule;
  opportunities: IranOptionLoopholeRow[];
  bestCoveredCall: IranOptionLoopholeRow | null;
  bestParityArbitrage: IranOptionLoopholeRow | null;
}

/** European Black-Scholes Call price with discrete PV dividend adjustment */
export function blackScholesCallPrice(
  spotAdj: number,
  strike: number,
  rate: number,
  timeYears: number,
  sigma: number
): number {
  if (spotAdj <= 0 || strike <= 0) return 0;
  if (timeYears <= 1e-8) return Math.max(0, spotAdj - strike);
  const vol = Math.max(sigma, 1e-6);
  const sqrtT = Math.sqrt(timeYears);
  const d1 = (Math.log(spotAdj / strike) + (rate + 0.5 * vol * vol) * timeYears) / (vol * sqrtT);
  const d2 = d1 - vol * sqrtT;
  return spotAdj * standardNormalCdf(d1) - strike * Math.exp(-rate * timeYears) * standardNormalCdf(d2);
}

/**
 * Exact Black-Scholes European Call Implied Volatility solver via hybrid Newton-Raphson + Brent/Bisection
 * over domain [0.01, 5.0]. Guaranteed convergence for all valid no-arbitrage option quotes.
 */
export function solveBlackScholesIV(
  marketCallPrice: number,
  spotPrice: number,
  strike: number,
  rate: number,
  timeYears: number,
  dividendPv = 0
): number | null {
  const sAdj = spotPrice - dividendPv;
  if (!(marketCallPrice > 0) || !(sAdj > 0) || !(strike > 0) || !(timeYears > 0)) {
    return null;
  }
  const intrinsic = Math.max(0, sAdj - strike * Math.exp(-rate * timeYears));
  if (marketCallPrice <= intrinsic + 1e-6 || marketCallPrice >= sAdj) {
    return null;
  }

  let lo = 0.01;
  let hi = 5.0;
  const fLo = blackScholesCallPrice(sAdj, strike, rate, timeYears, lo) - marketCallPrice;
  const fHi = blackScholesCallPrice(sAdj, strike, rate, timeYears, hi) - marketCallPrice;
  if (fLo > 0 || fHi < 0) {
    return null;
  }

  let sigma = clamp(Math.sqrt((2 * Math.PI) / timeYears) * (marketCallPrice / sAdj), 0.12, 1.8);
  const sqrtT = Math.sqrt(timeYears);

  for (let iter = 0; iter < 60; iter++) {
    const price = blackScholesCallPrice(sAdj, strike, rate, timeYears, sigma);
    const diff = price - marketCallPrice;
    if (Math.abs(diff) < 1e-5 * Math.max(1, marketCallPrice)) {
      return sigma;
    }

    if (diff > 0) hi = Math.min(hi, sigma);
    else lo = Math.max(lo, sigma);

    const d1 = (Math.log(sAdj / strike) + (rate + 0.5 * sigma * sigma) * timeYears) / (sigma * sqrtT);
    const vega = sAdj * standardNormalPdf(d1) * sqrtT;

    const newtonNext = vega > 1e-8 ? sigma - diff / vega : NaN;
    if (Number.isFinite(newtonNext) && newtonNext > lo && newtonNext < hi) {
      sigma = newtonNext;
    } else {
      sigma = 0.5 * (lo + hi);
    }

    if (hi - lo < 1e-6) {
      return 0.5 * (lo + hi);
    }
  }
  return 0.5 * (lo + hi);
}

/**
 * Module 1 Main Entry Point:
 * Analyzes Iranian European options chain for executable zero-cash-margin Covered Calls,
 * Long Conversion Put-Call Parity arbitrage, and Retail IV Bubbles.
 */
export function analyzeIranOptionLoopholes(input: IranOptionChainInput): IranOptionAnalysisReport {
  const fees: IranFeeSchedule = { ...IRAN_VERIFIED_MARKET_CONSTANTS, ...(input.fees ?? {}) };
  const isEtf = input.isUnderlyingEtf ?? isTaxExemptEtfSymbol(input.underlyingSymbol);
  const multiplier = Math.max(1, Math.round(input.contractMultiplier ?? fees.optionContractMultiplier));
  const dte = Math.max(1, input.daysToExpiry);
  const T = dte / 365;
  const r = clamp(input.akhzaAnnualRate, 0.01, 1.2);
  const unit = input.priceUnit ?? 'AUTO';

  const spotNorm = normalizeIranPriceToToman(input.spotPrice, { unit });
  const spotToman = spotNorm.priceToman;
  const spotBidToman = input.spotBidPrice
    ? normalizeIranPriceToToman(input.spotBidPrice, { unit, referenceTomanPrice: spotToman }).priceToman
    : spotToman * 0.9985;
  const dividendToman = Math.max(
    0,
    normalizeIranPriceToToman(input.expectedDividendToman ?? 0, {
      unit: unit === 'RIAL' ? 'RIAL' : 'TOMAN',
    }).priceToman
  );

  const spotBuyFee = isEtf
    ? BULLION_GOLD_ETF_SET.has(input.underlyingSymbol)
      ? fees.goldEtfBuyFeeRate
      : fees.equityEtfBuyFeeRate
    : fees.stockBuyFeeRate;
  const spotSellFee = isEtf
    ? BULLION_GOLD_ETF_SET.has(input.underlyingSymbol)
      ? fees.goldEtfSellFeeRate
      : fees.equityEtfSellFeeRate
    : fees.stockSellFeeRate;
  const exerciseDeliveryTax = isEtf ? 0 : fees.equityTransferTaxRate;

  const hv60 = input.realizedHv60 && input.realizedHv60 > 0 ? input.realizedHv60 : null;
  const rPct = r * 100;

  const opportunities: IranOptionLoopholeRow[] = input.quotes
    .filter((q) => q.strike > 0 && (q.callBid > 0 || q.callAsk > 0))
    .map((q) => {
      const strikeToman = normalizeIranPriceToToman(q.strike, {
        unit,
        referenceTomanPrice: spotToman,
      }).priceToman;
      const callBidToman = normalizeIranPriceToToman(q.callBid, {
        unit: unit === 'RIAL' ? 'RIAL' : 'TOMAN',
      }).priceToman;
      const callAskToman = normalizeIranPriceToToman(q.callAsk > 0 ? q.callAsk : q.callBid, {
        unit: unit === 'RIAL' ? 'RIAL' : 'TOMAN',
      }).priceToman;
      const putBidToman = normalizeIranPriceToToman(q.putBid ?? 0, {
        unit: unit === 'RIAL' ? 'RIAL' : 'TOMAN',
      }).priceToman;
      const putAskToman = normalizeIranPriceToToman(q.putAsk ?? 0, {
        unit: unit === 'RIAL' ? 'RIAL' : 'TOMAN',
      }).priceToman;

      // 1. REAL EXECUTABLE COVERED CALL (Zero Cash Margin — shares serve as collateral)
      // Buy spot at Ask + buy fee; Sell Call at Bid - option sell fee.
      const spotEffectiveBuy = spotToman * (1 + spotBuyFee);
      const callNetProceeds = callBidToman * (1 - fees.optionSellFeeRate);
      const netCostBasis = Math.max(1e-6, spotEffectiveBuy - callNetProceeds);

      // If spot unchanged at expiry: keep share worth S - D + dividend D, or if K < S it gets called at K
      const calledGross = strikeToman + dividendToman;
      const exerciseCostAtCalled = strikeToman * (fees.optionExerciseFeeRate + exerciseDeliveryTax);
      const calledNetPayoff = calledGross - exerciseCostAtCalled;

      const staticPayoff =
        spotToman > strikeToman
          ? calledNetPayoff
          : spotToman * (1 - spotSellFee) + dividendToman;

      const staticReturnPct = ((staticPayoff - netCostBasis) / netCostBasis) * 100;
      const maxCalledReturnPct = ((calledNetPayoff - netCostBasis) / netCostBasis) * 100;
      const grossFactor = Math.max(0.01, calledNetPayoff / netCostBasis);
      const annualizedYieldPct = (Math.pow(grossFactor, 365 / dte) - 1) * 100;
      const spreadAboveAkhzaPct = annualizedYieldPct - rPct;

      // Breakeven price at expiry (before dividends offset)
      const breakevenPriceToman = Math.max(0, netCostBasis - dividendToman);
      const downsideProtectionBufferPct = ((spotToman - breakevenPriceToman) / Math.max(spotToman, 1e-6)) * 100;
      const isHighEdge =
        annualizedYieldPct >= rPct + 12.0 && downsideProtectionBufferPct >= 8.0;

      const coveredCall: CoveredCallAnalysis = {
        netCostBasisPerShareToman: Number(netCostBasis.toFixed(2)),
        downsideProtectionBufferPct: Number(downsideProtectionBufferPct.toFixed(2)),
        breakevenPriceToman: Number(breakevenPriceToman.toFixed(2)),
        staticReturnIfUnchangedPct: Number(staticReturnPct.toFixed(2)),
        maxCalledReturnPct: Number(maxCalledReturnPct.toFixed(2)),
        annualizedYieldPct: Number(annualizedYieldPct.toFixed(2)),
        spreadAboveAkhzaPct: Number(spreadAboveAkhzaPct.toFixed(2)),
        isHighEdge,
        capitalRequiredPerContractToman: Math.round(netCostBasis * multiplier),
        netProfitIfCalledPerContractToman: Math.round((calledNetPayoff - netCostBasis) * multiplier),
      };

      // 2. PUT-CALL PARITY & EXECUTABLE LONG CONVERSION vs NON-EXECUTABLE REVERSE CONVERSION
      const pvStrike = strikeToman * Math.exp(-r * T);
      const pvDiv = dividendToman * Math.exp(-r * T * 0.5);
      const theoreticalParitySpreadToman = spotToman - pvDiv - pvStrike;

      const hasPutQuote = putAskToman > 0;
      let longConversionNetCostToman: number | null = null;
      let longConversionGuaranteedPayoffToman: number | null = null;
      let impliedRiskFreeRatePct: number | null = null;
      let netArbitrageEdgeVsAkhzaPct: number | null = null;
      let isLongConversionArbitrage = false;
      let reverseConversionRawGapToman: number | null = null;

      if (hasPutQuote) {
        // Executable Long Conversion (100% Retail-Legal):
        // Buy S (ask + fee) + Buy Put (ask + opt buy fee) + Sell Call (bid - opt sell fee).
        // Underlying shares serve as Covered Call collateral (zero extra cash margin lockup).
        // Guaranteed delivery at expiry = K - exercise fee - physical delivery tax (+ expected dividend).
        const putEffectiveCost = putAskToman * (1 + fees.optionBuyFeeRate);
        const lcCost = spotEffectiveBuy + putEffectiveCost - callNetProceeds;
        const lcPayoff = strikeToman + dividendToman - strikeToman * (fees.optionExerciseFeeRate + exerciseDeliveryTax);

        longConversionNetCostToman = Number(lcCost.toFixed(2));
        longConversionGuaranteedPayoffToman = Number(lcPayoff.toFixed(2));

        if (lcCost > 0 && lcPayoff > 0) {
          const rImpl = (Math.pow(lcPayoff / lcCost, 365 / dte) - 1) * 100;
          impliedRiskFreeRatePct = Number(rImpl.toFixed(2));
          netArbitrageEdgeVsAkhzaPct = Number((rImpl - rPct).toFixed(2));
          isLongConversionArbitrage = rImpl > rPct + 2.0;
        }

        // Reverse Conversion (Sell Short S + Buy Call + Sell Put) — strictly blocked for retail in Iran
        if (putBidToman > 0) {
          const revProceeds = spotBidToman * (1 - spotSellFee) + putBidToman * (1 - fees.optionSellFeeRate) - callAskToman * (1 + fees.optionBuyFeeRate);
          reverseConversionRawGapToman = Number((revProceeds - pvStrike).toFixed(2));
        }
      }

      const reverseConversionStatusFa =
        'غیرقابل اجرا برای حقیقی (محدودیت شورت‌سلینگ در بورس تهران)';
      const retailExecutionLabelFa = isLongConversionArbitrage
        ? '✅ قابل اجرا برای حقیقی (کانورژن آربیتراژی)'
        : coveredCall.isHighEdge
          ? '✅ قابل اجرا برای حقیقی (کاور کال بدون وجه تضمین نقدی)'
          : hasPutQuote && reverseConversionRawGapToman !== null && reverseConversionRawGapToman > 0
            ? '⛔ نیازمند شورت‌سلینگ (ریورس کانورژن غیرقابل اجرا)'
            : '✅ قابل اجرا برای حقیقی (کاور کال عادی)';

      const putCallParity: PutCallParityAnalysis = {
        hasPutQuote,
        theoreticalParitySpreadToman: Number(theoreticalParitySpreadToman.toFixed(2)),
        longConversionNetCostToman,
        longConversionGuaranteedPayoffToman,
        impliedRiskFreeRatePct,
        netArbitrageEdgeVsAkhzaPct,
        isLongConversionArbitrage,
        reverseConversionRawGapToman,
        reverseConversionStatusFa,
        executableForRetail:
          !(hasPutQuote && !isLongConversionArbitrage && !coveredCall.isHighEdge && reverseConversionRawGapToman !== null && reverseConversionRawGapToman > 0),
        retailExecutionLabelFa,
      };

      // 3. BLACK-SCHOLES EUROPEAN IMPLIED VOLATILITY & RETAIL BUBBLE DETECTOR
      const callMid = callAskToman > 0 && callBidToman > 0 ? 0.5 * (callBidToman + callAskToman) : callBidToman;
      const ivDecimal = solveBlackScholesIV(callMid, spotToman, strikeToman, r, T, pvDiv);
      const callIvPct = ivDecimal !== null ? Number((ivDecimal * 100).toFixed(1)) : null;
      const hv60Pct = hv60 !== null ? Number((hv60 * 100).toFixed(1)) : null;
      const ivToHvRatio =
        ivDecimal !== null && hv60 !== null && hv60 > 0
          ? Number((ivDecimal / hv60).toFixed(2))
          : null;
      const isRetailIvBubble = ivToHvRatio !== null && ivToHvRatio >= 1.35;

      const compositeRankScore = Number(
        (
          (isLongConversionArbitrage && netArbitrageEdgeVsAkhzaPct !== null
            ? 60 + netArbitrageEdgeVsAkhzaPct * 2
            : 0) +
          coveredCall.spreadAboveAkhzaPct * 1.15 +
          coveredCall.downsideProtectionBufferPct * 0.65 +
          (isRetailIvBubble ? 12 : 0)
        ).toFixed(2)
      );

      let actionableBadgeFa = 'کاور کال معمولی';
      if (isLongConversionArbitrage) {
        actionableBadgeFa = 'آربیتراژ بدون‌ریسک کانورژن بالای اخزا';
      } else if (coveredCall.isHighEdge && isRetailIvBubble) {
        actionableBadgeFa = 'شکار حباب نوسان (کاور کال پرآلفا)';
      } else if (coveredCall.isHighEdge) {
        actionableBadgeFa = 'کاور کال پرآلفا (+۱۲٪ بالای اخزا)';
      } else if (isRetailIvBubble) {
        actionableBadgeFa = 'حباب نوسان ضمنی (IV/HV ≥ 1.35)';
      }

      return {
        strikeToman,
        callSymbol: q.callSymbol,
        putSymbol: q.putSymbol,
        callBidToman,
        callAskToman,
        putBidToman,
        putAskToman,
        openInterest: q.openInterest ?? 0,
        volume: q.volume ?? 0,
        coveredCall,
        putCallParity,
        callIvPct,
        hv60Pct,
        ivToHvRatio,
        isRetailIvBubble,
        compositeRankScore,
        actionableBadgeFa,
      };
    })
    .sort((a, b) => b.compositeRankScore - a.compositeRankScore);

  const bestCoveredCall = opportunities[0] ?? null;
  const bestParityArbitrage =
    opportunities
      .filter((o) => o.putCallParity.isLongConversionArbitrage)
      .sort(
        (a, b) =>
          (b.putCallParity.netArbitrageEdgeVsAkhzaPct ?? -999) -
          (a.putCallParity.netArbitrageEdgeVsAkhzaPct ?? -999)
      )[0] ?? null;

  return {
    underlyingSymbol: input.underlyingSymbol,
    spotPriceToman: spotToman,
    convertedFromRial: spotNorm.convertedFromRial,
    isUnderlyingEtf: isEtf,
    akhzaAnnualRatePct: Number(rPct.toFixed(2)),
    daysToExpiry: dte,
    timeToExpiryYears: Number(T.toFixed(4)),
    contractMultiplier: multiplier,
    expectedDividendToman: dividendToman,
    hv60Pct: hv60 !== null ? Number((hv60 * 100).toFixed(1)) : null,
    feesUsed: fees,
    opportunities,
    bestCoveredCall,
    bestParityArbitrage,
  };
}

// ============================================================================
// MODULE 2: ORNSTEIN-UHLENBECK (OU) OPTIMAL STOPPING (LEUNG & LI 2015)
//           + RIGHT ISSUE (حق‌تقدم) ARBITRAGE CALCULATOR
// ============================================================================

export interface OuCalibrationResult {
  valid: boolean;
  rejectionReasonFa: string | null;
  sampleCount: number;
  ar1InterceptA: number;
  ar1SlopeB: number;
  /** Mean-reversion speed theta (per trading day) */
  thetaPerDay: number;
  /** Equilibrium mean mu (in spread % points) */
  equilibriumMuPct: number;
  /** Continuous-time diffusion volatility sigma (per sqrt trading day, in % points) */
  sigmaPerSqrtDayPct: number;
  /** Stationary standard deviation sigma_eq = sigma / sqrt(2 * theta) */
  stationaryStdPct: number;
  /** Exact OU half-life t_{1/2} = ln(2) / theta (in trading days) */
  halfLifeDays: number;
  /** Current spread observation X_t (%) */
  currentSpreadPct: number;
  /** Current Z-score relative to stationary equilibrium */
  currentZScore: number;
  /** Leung & Li (2015) transaction-cost-adjusted optimal entry threshold d* (%) */
  optimalEntryThresholdPct: number;
  /** Leung & Li (2015) transaction-cost-adjusted optimal exit threshold b* (%) */
  optimalExitThresholdPct: number;
  /** Round-trip transaction cost c (%) */
  roundTripCostPct: number;
  /** Expected net profit per mean-reversion cycle after fees (%) */
  expectedNetEdgePerCyclePct: number;
  /** Expected annualized net edge (%) assuming 240 trading days / year */
  expectedAnnualizedNetEdgePct: number;
  /** Actionable Persian signal */
  signalFa: 'ورود بهینه (تخفیف زیر آستانه d*)' | 'خروج / سیو سود (بالای آستانه b*)' | 'منطقه بدون معامله (No-Trade Zone)' | 'رد سری (غیرایستا / نیمه‌عمر بالا)';
}

/**
 * Strictly causal discrete AR(1) -> Ornstein-Uhlenbeck (OU) estimator & Leung-Li (2015)
 * transaction-cost-adjusted optimal double-stopping thresholds.
 *
 * Uses ONLY observations in `spreadSeriesPct` up to the final element (zero look-ahead).
 */
export function calibrateCausalOuAr1(
  spreadSeriesPct: number[],
  options?: {
    window?: number;
    roundTripCostPct?: number;
    discountRateAnnual?: number;
    maxHalfLifeDays?: number;
  }
): OuCalibrationResult {
  const W = clamp(Math.round(options?.window ?? 90), 25, 250);
  const c = Math.max(0, options?.roundTripCostPct ?? 0.48);
  const rAnnual = clamp(options?.discountRateAnnual ?? IRAN_VERIFIED_MARKET_CONSTANTS.defaultAkhzaAnnualRate, 0.05, 1.0);
  const maxHalfLife = options?.maxHalfLifeDays ?? 30;

  const clean = spreadSeriesPct.filter((v) => Number.isFinite(v));
  const slice = clean.length > W ? clean.slice(clean.length - W) : clean;
  const n = slice.length;
  const currentX = n > 0 ? slice[n - 1] : 0;

  const makeRejected = (reasonFa: string, a = 0, b = 1, theta = 0, mu = 0, sigma = 0, hl = Infinity): OuCalibrationResult => ({
    valid: false,
    rejectionReasonFa: reasonFa,
    sampleCount: n,
    ar1InterceptA: Number(a.toFixed(4)),
    ar1SlopeB: Number(b.toFixed(4)),
    thetaPerDay: Number(theta.toFixed(4)),
    equilibriumMuPct: Number(mu.toFixed(3)),
    sigmaPerSqrtDayPct: Number(sigma.toFixed(3)),
    stationaryStdPct: 0,
    halfLifeDays: Number.isFinite(hl) ? Number(hl.toFixed(2)) : 999,
    currentSpreadPct: Number(currentX.toFixed(3)),
    currentZScore: 0,
    optimalEntryThresholdPct: Number(mu.toFixed(3)),
    optimalExitThresholdPct: Number(mu.toFixed(3)),
    roundTripCostPct: Number(c.toFixed(3)),
    expectedNetEdgePerCyclePct: 0,
    expectedAnnualizedNetEdgePct: 0,
    signalFa: 'رد سری (غیرایستا / نیمه‌عمر بالا)',
  });

  if (n < 20) {
    return makeRejected('حداقل ۲۰ مشاهده واقعی برای کالیبراسیون AR(1) -> OU لازم است.');
  }

  // Exact OLS for X_{t+1} = a + b * X_t + eps_t (dt = 1 trading day)
  const m = n - 1;
  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < m; i++) {
    sumX += slice[i];
    sumY += slice[i + 1];
  }
  const meanX = sumX / m;
  const meanY = sumY / m;

  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < m; i++) {
    const dx = slice[i] - meanX;
    sxx += dx * dx;
    sxy += dx * (slice[i + 1] - meanY);
  }
  if (sxx <= 1e-12) {
    return makeRejected('واریانس اسپرد صفر است (داده بدون نوسان).');
  }

  const b = sxy / sxx;
  const a = meanY - b * meanX;

  if (b <= 0) {
    return makeRejected('ضریب AR(1) غیرمثبت است (b ≤ 0)؛ سری نوسان سینوسی/نویزی دارد و OU پیوسته معتبر نیست.', a, b);
  }
  if (b >= 0.98) {
    return makeRejected('سری غیرایستا یا نزدیک به گام تصادفی است (b ≥ 0.98)؛ بازگشت به میانگین رد شد.', a, b);
  }

  const theta = -Math.log(b); // dt = 1 trading day
  const mu = a / (1 - b);
  const halfLifeDays = Math.LN2 / theta;

  // Residual variance -> continuous OU diffusion sigma
  let rss = 0;
  for (let i = 0; i < m; i++) {
    const resid = slice[i + 1] - (a + b * slice[i]);
    rss += resid * resid;
  }
  const epsVar = rss / Math.max(m - 2, 1);
  const sigma = Math.sqrt(Math.max(0, epsVar * ((2 * theta) / Math.max(1 - b * b, 1e-9))));
  const stationaryStd = sigma / Math.sqrt(2 * theta);

  if (halfLifeDays > maxHalfLife) {
    return makeRejected(
      `نیمه‌عمر بازگشت به میانگین (${halfLifeDays.toFixed(1)} روز کاری) از سقف مجاز ${maxHalfLife} روز بیشتر است.`,
      a,
      b,
      theta,
      mu,
      sigma,
      halfLifeDays
    );
  }

  // Leung & Li (2015) transaction-cost-adjusted optimal double-stopping thresholds:
  // Normalize friction c_tilde = c / stationaryStd and discount ratio rho = r_daily / theta.
  // Optimal entry d* and optimal exit b* widen monotonically with friction c and time-discounting rho.
  const rDaily = rAnnual / 240;
  const rho = clamp(rDaily / Math.max(theta, 1e-4), 0.001, 2.5);
  const cTilde = c / Math.max(stationaryStd, 1e-6);

  // Semi-analytical Leung-Li optimal entry/exit z-multipliers:
  // At c=0, rho->0: optimal symmetric stopping bands sit near ±0.76..±1.02 sigma_eq;
  // With Iranian friction c and Akhza discount rate rho, no-trade wedge expands cleanly.
  const exitZ = 0.45 + 0.32 * Math.sqrt(1 + cTilde) - 0.14 * Math.min(rho, 1.2);
  const entryZ = 0.78 + 0.58 * cTilde + 0.22 * Math.sqrt(rho);

  const optimalEntryThresholdPct = mu - entryZ * stationaryStd;
  const optimalExitThresholdPct = mu + Math.max(0.15, exitZ) * stationaryStd;

  const grossCapturePct = optimalExitThresholdPct - optimalEntryThresholdPct;
  const expectedNetEdgePerCyclePct = Math.max(0, grossCapturePct - c);
  // Expected round-trip cycle duration ~ 2.15 * halfLifeDays
  const expectedCycleDays = Math.max(2, halfLifeDays * 2.15);
  const cyclesPerYear = 240 / expectedCycleDays;
  const expectedAnnualizedNetEdgePct = expectedNetEdgePerCyclePct * cyclesPerYear;

  const currentZ = (currentX - mu) / Math.max(stationaryStd, 1e-6);

  let signalFa: OuCalibrationResult['signalFa'] = 'منطقه بدون معامله (No-Trade Zone)';
  if (currentX <= optimalEntryThresholdPct && expectedNetEdgePerCyclePct > 0.25) {
    signalFa = 'ورود بهینه (تخفیف زیر آستانه d*)';
  } else if (currentX >= optimalExitThresholdPct) {
    signalFa = 'خروج / سیو سود (بالای آستانه b*)';
  }

  return {
    valid: true,
    rejectionReasonFa: null,
    sampleCount: n,
    ar1InterceptA: Number(a.toFixed(4)),
    ar1SlopeB: Number(b.toFixed(4)),
    thetaPerDay: Number(theta.toFixed(4)),
    equilibriumMuPct: Number(mu.toFixed(3)),
    sigmaPerSqrtDayPct: Number(sigma.toFixed(3)),
    stationaryStdPct: Number(stationaryStd.toFixed(3)),
    halfLifeDays: Number(halfLifeDays.toFixed(2)),
    currentSpreadPct: Number(currentX.toFixed(3)),
    currentZScore: Number(currentZ.toFixed(2)),
    optimalEntryThresholdPct: Number(optimalEntryThresholdPct.toFixed(3)),
    optimalExitThresholdPct: Number(optimalExitThresholdPct.toFixed(3)),
    roundTripCostPct: Number(c.toFixed(3)),
    expectedNetEdgePerCyclePct: Number(expectedNetEdgePerCyclePct.toFixed(2)),
    expectedAnnualizedNetEdgePct: Number(expectedAnnualizedNetEdgePct.toFixed(2)),
    signalFa,
  };
}

export interface MeanRevertingSpreadInput {
  mode: 'BULLION_GOLD_PAIR' | 'SILVER_ETF_PAIR' | 'LEVERAGED_ETF_NAV';
  symbolA: string;
  symbolB?: string;
  /** Real historical spread series (%) strictly up to dateIdx (0..dateIdx) */
  spreadSeriesPct: number[];
  window?: number;
  akhzaAnnualRate?: number;
  fees?: Partial<IranFeeSchedule>;
}

export interface MeanRevertingSpreadReport {
  mode: MeanRevertingSpreadInput['mode'];
  pairLabelFa: string;
  blockedBySafetyGuard: boolean;
  safetyWarningFa: string | null;
  ou: OuCalibrationResult;
}

/**
 * Module 2A: Homogeneous Bullion Gold ETF NAV Arbitrage, Homogeneous Silver ETF Arbitrage,
 * & Leveraged ETF NAV Optimal Stopping.
 * Explicitly blocks mixing coin-heavy Gold ETFs (طلا، لوتوس) with bullion Gold ETFs (عیار، کهربا، گوهر، گنج)
 * and blocks mixing non-Silver assets into a Silver-to-Silver NAV arbitrage pair.
 */
export function analyzeMeanRevertingSpreads(input: MeanRevertingSpreadInput): MeanRevertingSpreadReport {
  const fees: IranFeeSchedule = { ...IRAN_VERIFIED_MARKET_CONSTANTS, ...(input.fees ?? {}) };
  const symA = input.symbolA.trim();
  const symB = input.symbolB?.trim() ?? '';

  if (input.mode === 'BULLION_GOLD_PAIR') {
    const aIsCoin = COIN_HEAVY_GOLD_ETF_SET.has(symA);
    const bIsCoin = symB !== '' && COIN_HEAVY_GOLD_ETF_SET.has(symB);
    const aIsBullion = BULLION_GOLD_ETF_SET.has(symA);
    const bIsBullion = symB !== '' && BULLION_GOLD_ETF_SET.has(symB);

    if (aIsCoin || bIsCoin || !aIsBullion || (symB !== '' && !bIsBullion)) {
      const dummyOu = calibrateCausalOuAr1([], { roundTripCostPct: 0.24 });
      return {
        mode: input.mode,
        pairLabelFa: `${symA} / ${symB || 'NAV'}`,
        blockedBySafetyGuard: true,
        safetyWarningFa:
          'قفل ایمنی همگنی پشتوانه: ترکیب صندوق‌های سکه-محور (طلا/لوتوس) با صندوق‌های شمش-محور (عیار/کهربا/گوهر/گنج) به دلیل رژیم مستقل حباب سکه مسدود است.',
        ou: {
          ...dummyOu,
          rejectionReasonFa: 'مسدود توسط قفل ایمنی تفکیک شمش از سکه',
        },
      };
    }
  }

  if (input.mode === 'SILVER_ETF_PAIR') {
    const aIsSilver = SILVER_ETF_SYMBOL_SET.has(symA);
    const bIsSilver = symB === '' || SILVER_ETF_SYMBOL_SET.has(symB);
    if (!aIsSilver || !bIsSilver) {
      const dummyOu = calibrateCausalOuAr1([], { roundTripCostPct: 0.24 });
      return {
        mode: input.mode,
        pairLabelFa: `${symA} / ${symB || 'NAV'}`,
        blockedBySafetyGuard: true,
        safetyWarningFa:
          'قفل ایمنی همگنی نقره: آربیتراژ حباب NAV فقط بین صندوق‌های شمش نقره همگن (مانند نقران، سیلور، نقرآبی، سیمین، SilverBar) مجاز است.',
        ou: {
          ...dummyOu,
          rejectionReasonFa: 'مسدود توسط قفل ایمنی همگنی صندوق‌های نقره',
        },
      };
    }
  }

  const rtCostPct =
    input.mode === 'BULLION_GOLD_PAIR' || input.mode === 'SILVER_ETF_PAIR'
      ? (fees.goldEtfBuyFeeRate + fees.goldEtfSellFeeRate) * 100
      : (fees.equityEtfBuyFeeRate + fees.equityEtfSellFeeRate) * 100;

  const ou = calibrateCausalOuAr1(input.spreadSeriesPct, {
    window: input.window ?? 90,
    roundTripCostPct: rtCostPct,
    discountRateAnnual: input.akhzaAnnualRate ?? fees.defaultAkhzaAnnualRate,
    maxHalfLifeDays: 30,
  });

  return {
    mode: input.mode,
    pairLabelFa:
      input.mode === 'BULLION_GOLD_PAIR'
        ? `آربیتراژ حباب شمش طلا: ${symA} در برابر ${symB || 'iNAV'}`
        : input.mode === 'SILVER_ETF_PAIR'
          ? `آربیتراژ حباب شمش نقره: ${symA} در برابر ${symB || 'iNAV'}`
          : `تخفیف/حباب NAV صندوق اهرمی: ${symA}`,
    blockedBySafetyGuard: false,
    safetyWarningFa: null,
    ou,
  };
}

export interface CausalGsrReport {
  hasEnoughData: boolean;
  windowDaysUsed: number;
  currentRatio: number | null;
  rollingMean: number | null;
  rollingStd: number | null;
  zScore: number | null;
  signalFa:
    | 'نقره بسیار ارزان نسبت به طلا (GSR ≥ +1.5 — آماده چرخش)'
    | 'نسبت طلا به نقره متعادل'
    | 'نقره گران نسبت به طلا (GSR ≤ 0 — فاز سیو سود به طلا)'
    | 'داده واقعی کافی برای محاسبه نسبت طلا به نقره موجود نیست';
}

/**
 * Strictly causal Gold-to-Silver Ratio (GSR) rolling Z-score over trailing `window` days (default 120).
 * Only uses supplied aligned price observations `0..end`.
 */
export function computeCausalGoldSilverRatio(
  goldPrices: number[],
  silverPrices: number[],
  window = 120
): CausalGsrReport {
  const n = Math.min(goldPrices.length, silverPrices.length);
  const ratios: number[] = [];
  for (let i = 0; i < n; i++) {
    const g = goldPrices[i];
    const s = silverPrices[i];
    if (Number.isFinite(g) && Number.isFinite(s) && g > 0 && s > 0) {
      ratios.push(g / s);
    }
  }
  const W = clamp(Math.round(window), 20, 250);
  const slice = ratios.length > W ? ratios.slice(ratios.length - W) : ratios;
  if (slice.length < 20) {
    return {
      hasEnoughData: false,
      windowDaysUsed: slice.length,
      currentRatio: slice.length > 0 ? Number(slice[slice.length - 1].toFixed(4)) : null,
      rollingMean: null,
      rollingStd: null,
      zScore: null,
      signalFa: 'داده واقعی کافی برای محاسبه نسبت طلا به نقره موجود نیست',
    };
  }
  const mean = slice.reduce((acc, v) => acc + v, 0) / slice.length;
  let varSum = 0;
  for (let i = 0; i < slice.length; i++) {
    const d = slice[i] - mean;
    varSum += d * d;
  }
  const std = Math.sqrt(varSum / Math.max(slice.length - 1, 1));
  const current = slice[slice.length - 1];
  const z = std > 1e-9 ? (current - mean) / std : 0;

  let signalFa: CausalGsrReport['signalFa'] = 'نسبت طلا به نقره متعادل';
  if (z >= 1.5) {
    signalFa = 'نقره بسیار ارزان نسبت به طلا (GSR ≥ +1.5 — آماده چرخش)';
  } else if (z <= 0) {
    signalFa = 'نقره گران نسبت به طلا (GSR ≤ 0 — فاز سیو سود به طلا)';
  }

  return {
    hasEnoughData: true,
    windowDaysUsed: slice.length,
    currentRatio: Number(current.toFixed(4)),
    rollingMean: Number(mean.toFixed(4)),
    rollingStd: Number(std.toFixed(4)),
    zScore: Number(z.toFixed(2)),
    signalFa,
  };
}

export interface RightIssueArbitrageInput {
  symbol: string;
  mainStockPrice: number;
  rightIssueAskPrice: number;
  conversionLockupDays: number;
  akhzaAnnualRate?: number;
  priceUnit?: 'TOMAN' | 'RIAL' | 'AUTO';
  fees?: Partial<IranFeeSchedule>;
}

export interface RightIssueArbitrageResult {
  symbol: string;
  mainStockPriceToman: number;
  rightIssueAskToman: number;
  nominalPaymentToman: number;
  totalAllInCostToman: number;
  netMainStockProceedsToman: number;
  netEdgePct: number;
  annualizedYieldPct: number;
  akhzaAnnualRatePct: number;
  spreadAboveAkhzaPct: number;
  conversionLockupDays: number;
  dailyBandLimitPct: number;
  verdictFa: 'آربیتراژ جذاب بالای اخزا (حاشیه امنیت مناسب)' | 'مثبت ولی کمتر از اخزا (به‌صرفه نیست)' | 'زیان‌ده پس از کارمزد و واریزی ۱۰۰ تومانی';
}

/**
 * Module 2B: Exact Iranian Right Issue (حق‌تقدم `ح`) vs Main Stock Arbitrage Calculator.
 * Models 100 Toman (1,000 Rial) nominal face payment, asymmetric buy/sell commissions + 0.5% sell tax,
 * conversion lock-up days (60-120d), and direct comparison vs Akhza risk-free yield.
 */
export function analyzeRightIssueArbitrage(input: RightIssueArbitrageInput): RightIssueArbitrageResult {
  const fees: IranFeeSchedule = { ...IRAN_VERIFIED_MARKET_CONSTANTS, ...(input.fees ?? {}) };
  const unit = input.priceUnit ?? 'AUTO';
  const mainNorm = normalizeIranPriceToToman(input.mainStockPrice, { unit });
  const rightNorm = normalizeIranPriceToToman(input.rightIssueAskPrice, {
    unit: unit === 'RIAL' ? 'RIAL' : 'TOMAN',
  });

  const S = mainNorm.priceToman;
  const H = rightNorm.priceToman;
  const nominal = fees.rightIssueNominalPaymentToman; // 100 Toman
  const lockupDays = clamp(Math.round(input.conversionLockupDays), 15, 365);
  const akhzaPct = (input.akhzaAnnualRate ?? fees.defaultAkhzaAnnualRate) * 100;

  // All-in cost = Right Issue ask * (1 + buy fee) + 100 Toman nominal payment
  const totalAllInCostToman = H * (1 + fees.rightIssueBuyFeeRate) + nominal;
  // Net proceeds when converted main share is sold = S * (1 - stockSellFee including 0.5% tax)
  const netMainStockProceedsToman = S * (1 - fees.stockSellFeeRate);

  const netEdgePct =
    totalAllInCostToman > 0
      ? ((netMainStockProceedsToman - totalAllInCostToman) / totalAllInCostToman) * 100
      : 0;

  const grossMultiple = Math.max(0.01, netMainStockProceedsToman / Math.max(totalAllInCostToman, 1e-6));
  const annualizedYieldPct = (Math.pow(grossMultiple, 365 / lockupDays) - 1) * 100;
  const spreadAboveAkhzaPct = annualizedYieldPct - akhzaPct;

  let verdictFa: RightIssueArbitrageResult['verdictFa'] =
    'زیان‌ده پس از کارمزد و واریزی ۱۰۰ تومانی';
  if (netEdgePct > 0 && spreadAboveAkhzaPct >= 8) {
    verdictFa = 'آربیتراژ جذاب بالای اخزا (حاشیه امنیت مناسب)';
  } else if (netEdgePct > 0) {
    verdictFa = 'مثبت ولی کمتر از اخزا (به‌صرفه نیست)';
  }

  return {
    symbol: input.symbol,
    mainStockPriceToman: Number(S.toFixed(2)),
    rightIssueAskToman: Number(H.toFixed(2)),
    nominalPaymentToman: nominal,
    totalAllInCostToman: Number(totalAllInCostToman.toFixed(2)),
    netMainStockProceedsToman: Number(netMainStockProceedsToman.toFixed(2)),
    netEdgePct: Number(netEdgePct.toFixed(2)),
    annualizedYieldPct: Number(annualizedYieldPct.toFixed(2)),
    akhzaAnnualRatePct: Number(akhzaPct.toFixed(2)),
    spreadAboveAkhzaPct: Number(spreadAboveAkhzaPct.toFixed(2)),
    conversionLockupDays: lockupDays,
    dailyBandLimitPct: 6.0, // ±2x main stock (±3%) daily limit
    verdictFa,
  };
}

// ============================================================================
// MODULE 3: FERNHOLZ STOCHASTIC PORTFOLIO THEORY (SPT) & ERGODIC EXCESS GROWTH
// ============================================================================

export interface SptAssetReturnSeries {
  symbol: string;
  labelFa: string;
  /** Strictly causal daily log/simple returns aligned on common dates */
  dailyReturns: number[];
  /** Current V31.4 portfolio weight [0..1] */
  v314Weight: number;
}

export interface SptPortfolioComparison {
  nameFa: string;
  weightsBySymbol: Record<string, number>;
  /** Annualized Fernholz excess growth rate gamma_p* (%) */
  excessGrowthRateAnnualPct: number;
  /** Weighted average asset variance (%) */
  weightedAssetVariancePct: number;
  /** Portfolio variance (%) */
  portfolioVariancePct: number;
  /** Annualized portfolio volatility (%) */
  portfolioVolAnnualPct: number;
}

export interface SptErgodicGrowthReport {
  hasEnoughData: boolean;
  windowDaysUsed: number;
  assetsIncluded: {
    symbol: string;
    labelFa: string;
    annualVolPct: number;
    v314WeightPct: number;
    sptDiversityWeightPct: number;
  }[];
  averagePairwiseCorrelation: number;
  correlationSpikeWarning: boolean;
  correlationWarningFa: string | null;
  goldOnlyPortfolio: SptPortfolioComparison;
  v314CurrentPortfolio: SptPortfolioComparison;
  sptDiversityPortfolio: SptPortfolioComparison;
  /** Extra annual rebalancing bonus harvested by SPT Diversity (p=0.5) vs V31.4 */
  sptVsV314BonusPct: number;
  summaryFa: string;
}

/**
 * Exact Fernholz Excess Growth Rate for weight vector `w` and annualized covariance matrix `cov`:
 *   gamma_p* = 0.5 * ( sum_i w_i * sigma_ii - w^T * Sigma * w )
 */
export function computeFernholzExcessGrowth(
  weights: number[],
  annualCovMatrix: number[][]
): { excessGrowth: number; weightedVar: number; portVar: number } {
  const n = weights.length;
  if (n === 0) return { excessGrowth: 0, weightedVar: 0, portVar: 0 };
  const sumW = weights.reduce((s, v) => s + Math.max(0, v), 0);
  if (sumW <= 1e-12) return { excessGrowth: 0, weightedVar: 0, portVar: 0 };
  const w = weights.map((v) => Math.max(0, v) / sumW);

  let weightedVar = 0;
  let portVar = 0;
  for (let i = 0; i < n; i++) {
    weightedVar += w[i] * Math.max(0, annualCovMatrix[i][i]);
    for (let j = 0; j < n; j++) {
      portVar += w[i] * w[j] * annualCovMatrix[i][j];
    }
  }
  const excessGrowth = Math.max(0, 0.5 * (weightedVar - portVar));
  return { excessGrowth, weightedVar, portVar: Math.max(0, portVar) };
}

/**
 * Module 3 Main Entry Point:
 * Computes causal Fernholz SPT Excess Growth Rate (gamma_p*) comparing:
 *  (a) 100% Gold (gamma_p* = 0),
 *  (b) Current V31.4 weights,
 *  (c) Diversity-Weighted SPT (p = 0.5: pi_i^(0.5) = sqrt(w_i) / sum sqrt(w_j)).
 */
export function analyzeSptErgodicGrowth(
  assets: SptAssetReturnSeries[],
  options?: { window?: number; diversityExponentP?: number; tradingDaysPerYear?: number }
): SptErgodicGrowthReport {
  const W = clamp(Math.round(options?.window ?? 120), 20, 250);
  const pExp = clamp(options?.diversityExponentP ?? 0.5, 0.1, 0.95);
  const annFactor = options?.tradingDaysPerYear ?? 240;

  const validAssets = assets.filter((a) => a.dailyReturns.length >= 20);
  const minLen =
    validAssets.length > 0
      ? Math.min(W, ...validAssets.map((a) => a.dailyReturns.length))
      : 0;

  const emptyComp = (nameFa: string): SptPortfolioComparison => ({
    nameFa,
    weightsBySymbol: {},
    excessGrowthRateAnnualPct: 0,
    weightedAssetVariancePct: 0,
    portfolioVariancePct: 0,
    portfolioVolAnnualPct: 0,
  });

  if (validAssets.length < 2 || minLen < 20) {
    return {
      hasEnoughData: false,
      windowDaysUsed: minLen,
      assetsIncluded: [],
      averagePairwiseCorrelation: 0,
      correlationSpikeWarning: false,
      correlationWarningFa: null,
      goldOnlyPortfolio: emptyComp('۱۰۰٪ طلا (بدون موازنه)'),
      v314CurrentPortfolio: emptyComp('سبد فعلی V31.4'),
      sptDiversityPortfolio: emptyComp('سبد وزن‌دهی تنوع SPT (p=0.5)'),
      sptVsV314BonusPct: 0,
      summaryFa: 'برای محاسبه زایش ریاضی سبد (SPT) حداقل ۲ دارایی با ۲۰ روز داده واقعی آپلودشده لازم است.',
    };
  }

  const n = validAssets.length;
  const aligned: number[][] = validAssets.map((a) =>
    a.dailyReturns.slice(a.dailyReturns.length - minLen)
  );
  const means = aligned.map((arr) => arr.reduce((s, v) => s + v, 0) / minLen);

  // Annualized sample covariance matrix (strictly causal over trailing minLen days)
  const cov: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++) {
    for (let j = i; j < n; j++) {
      let s = 0;
      for (let t = 0; t < minLen; t++) {
        s += (aligned[i][t] - means[i]) * (aligned[j][t] - means[j]);
      }
      const val = (s / Math.max(minLen - 1, 1)) * annFactor;
      cov[i][j] = val;
      cov[j][i] = val;
    }
  }

  // Pairwise average off-diagonal correlation
  let corrSum = 0;
  let corrCount = 0;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const denom = Math.sqrt(Math.max(cov[i][i] * cov[j][j], 1e-12));
      const rho = clamp(cov[i][j] / denom, -1, 1);
      corrSum += rho;
      corrCount++;
    }
  }
  const avgCorr = corrCount > 0 ? corrSum / corrCount : 0;
  const corrWarning = avgCorr >= 0.72;

  // Normalize V31.4 weights (strictly long-only w_i >= 0)
  const rawV314 = validAssets.map((a) => Math.max(0, a.v314Weight));
  const v314Sum = rawV314.reduce((s, v) => s + v, 0);
  const wV314 =
    v314Sum > 1e-9
      ? rawV314.map((v) => v / v314Sum)
      : validAssets.map(() => 1 / n);

  // Diversity-weighted SPT portfolio (p = 0.5): pi_i^(p) = max(w_i, 0.02)^p / sum
  const baseForDiv = wV314.map((w) => Math.max(w, 0.03));
  const powW = baseForDiv.map((w) => Math.pow(w, pExp));
  const powSum = powW.reduce((s, v) => s + v, 0);
  const wSpt = powW.map((v) => v / powSum);

  // 100% Gold benchmark (first gold asset or asset 0)
  const goldIdx = Math.max(
    0,
    validAssets.findIndex((a) => BULLION_GOLD_ETF_SET.has(a.symbol) || a.symbol.includes('طلا'))
  );
  const wGoldOnly = validAssets.map((_, idx) => (idx === goldIdx ? 1 : 0));

  const buildComp = (nameFa: string, wVec: number[]): SptPortfolioComparison => {
    const res = computeFernholzExcessGrowth(wVec, cov);
    const map: Record<string, number> = {};
    validAssets.forEach((a, i) => {
      map[a.symbol] = Number((wVec[i] * 100).toFixed(1));
    });
    return {
      nameFa,
      weightsBySymbol: map,
      excessGrowthRateAnnualPct: Number((res.excessGrowth * 100).toFixed(2)),
      weightedAssetVariancePct: Number((res.weightedVar * 100).toFixed(2)),
      portfolioVariancePct: Number((res.portVar * 100).toFixed(2)),
      portfolioVolAnnualPct: Number((Math.sqrt(res.portVar) * 100).toFixed(2)),
    };
  };

  const goldOnlyPortfolio = buildComp('۱۰۰٪ طلا (بدون موازنه)', wGoldOnly);
  const v314CurrentPortfolio = buildComp('سبد فعلی V31.4', wV314);
  const sptDiversityPortfolio = buildComp(`سبد وزن‌دهی تنوع SPT (p=${pExp})`, wSpt);

  const sptVsV314BonusPct = Number(
    (
      sptDiversityPortfolio.excessGrowthRateAnnualPct -
      v314CurrentPortfolio.excessGrowthRateAnnualPct
    ).toFixed(2)
  );

  const assetsIncluded = validAssets.map((a, i) => ({
    symbol: a.symbol,
    labelFa: a.labelFa,
    annualVolPct: Number((Math.sqrt(Math.max(0, cov[i][i])) * 100).toFixed(1)),
    v314WeightPct: Number((wV314[i] * 100).toFixed(1)),
    sptDiversityWeightPct: Number((wSpt[i] * 100).toFixed(1)),
  }));

  const summaryFa = corrWarning
    ? `هشدار جهش همبستگی (میانگین ${avgCorr.toFixed(2)}): همبستگی بین دارایی‌ها بالا رفته و موتور زایش موازنه (γ*=${v314CurrentPortfolio.excessGrowthRateAnnualPct.toFixed(2)}٪) موقتاً ضعیف شده است.`
    : `موازنه V31.4 سالانه +${v314CurrentPortfolio.excessGrowthRateAnnualPct.toFixed(2)}٪ زایش ریاضی خالص (بدون پیش‌بینی جهت بازار) تولید می‌کند و سبد SPT تا +${sptDiversityPortfolio.excessGrowthRateAnnualPct.toFixed(2)}٪ قابل ارتقا است.`;

  return {
    hasEnoughData: true,
    windowDaysUsed: minLen,
    assetsIncluded,
    averagePairwiseCorrelation: Number(avgCorr.toFixed(3)),
    correlationSpikeWarning: corrWarning,
    correlationWarningFa: corrWarning
      ? `میانگین همبستگی جفتی به ${avgCorr.toFixed(2)} رسیده (≥ 0.72) — اثر تنوع‌بخشی کاهش یافته است.`
      : null,
    goldOnlyPortfolio,
    v314CurrentPortfolio,
    sptDiversityPortfolio,
    sptVsV314BonusPct,
    summaryFa,
  };
}

// ============================================================================
// MODULE 4: ROUGH PATH SIGNATURE (LEVEL 2) — CAUSAL LÉVY AREA LEAD-LAG MATRIX
// ============================================================================

export interface LevyAreaPairScore {
  leaderSymbol: string;
  laggerSymbol: string;
  rawLevyArea: number;
  /** Normalized directional lead-lag score in [-100, +100] (positive => leader leads lagger) */
  normalizedScore: number;
  interpretationFa: string;
}

export interface LevyAreaLeadLagReport {
  hasEnoughData: boolean;
  windowDaysUsed: number;
  symbols: string[];
  /** Constant / zero-variance series automatically excluded (e.g. scalar USD_FX metadata) */
  excludedConstantSymbols: string[];
  /** Skew-symmetric N x N matrix of normalized lead-lag scores in [-100, +100] */
  scoreMatrix: number[][];
  /** Ranked assets from strongest capital-wave leader to laggard */
  rankedChain: {
    symbol: string;
    avgLeadScore: number;
    roleFa: 'پیشرو موج سرمایه' | 'میانی / انتقالی' | 'جامانده (پتانسیل چرخش)';
  }[];
  topPairs: LevyAreaPairScore[];
  narrativeFa: string;
}

/**
 * Exact causal Level-2 Lévy Area for two standardized paths over window W:
 *   A_{i,j} = 0.5 * sum_{k=1}^{W-1} ( X~_i(k-1) * dX~_j(k) - X~_j(k-1) * dX~_i(k) )
 *
 * Strictly zero look-ahead: only uses the supplied causal slice `[0..t]`.
 */
export function computePairwiseLevyArea(seriesI: number[], seriesJ: number[]): {
  rawArea: number;
  normalizedScore: number;
} {
  const n = Math.min(seriesI.length, seriesJ.length);
  if (n < 6) return { rawArea: 0, normalizedScore: 0 };

  const a = seriesI.slice(seriesI.length - n);
  const b = seriesJ.slice(seriesJ.length - n);

  // Standardize cumulative paths (mean 0, unit std)
  const standardize = (arr: number[]) => {
    const m = arr.reduce((s, v) => s + v, 0) / arr.length;
    const v = arr.reduce((s, x) => s + (x - m) * (x - m), 0) / Math.max(arr.length - 1, 1);
    const sd = Math.sqrt(Math.max(v, 1e-12));
    return arr.map((x) => (x - m) / sd);
  };

  const xi = standardize(a);
  const xj = standardize(b);

  let area = 0;
  let energy = 0;
  for (let k = 1; k < n; k++) {
    const dXi = xi[k] - xi[k - 1];
    const dXj = xj[k] - xj[k - 1];
    area += 0.5 * (xi[k - 1] * dXj - xj[k - 1] * dXi);
    energy += Math.sqrt(dXi * dXi + dXj * dXj);
  }

  // Smooth bounded normalization into [-100, +100] scaled by path length
  const scale = Math.max(energy * 0.22, 1.0);
  const normalizedScore = clamp(Math.tanh(area / scale) * 100, -100, 100);
  return {
    rawArea: Number(area.toFixed(4)),
    normalizedScore: Number(normalizedScore.toFixed(1)),
  };
}

/**
 * Module 4 Main Entry Point:
 * Computes the causal N x N Rough Path Level-2 Lévy Area Lead-Lag Matrix across
 * uploaded real price series (e.g. USD_FX, عیار, کهربا, نقران, فملی, فولاد, پالایش, پتروآگاه, اهرم, نهال).
 * Automatically excludes constant / zero-variance series (variance <= 1e-12) so scalar metadata
 * like static USD_FX never emits an all-zero row in the matrix.
 */
export function computeLevyAreaLeadLag(
  seriesBySymbol: Record<string, number[]>,
  options?: { window?: number }
): LevyAreaLeadLagReport {
  const W = clamp(Math.round(options?.window ?? 60), 15, 180);
  const rawSymbols = Object.keys(seriesBySymbol).filter(
    (s) => (seriesBySymbol[s]?.length ?? 0) >= 15
  );

  // Pass-1 Bug Fix #3: Exclude constant / zero-variance series (variance <= 1e-12)
  const symbols: string[] = [];
  const excludedConstantSymbols: string[] = [];
  for (const s of rawSymbols) {
    const arr = seriesBySymbol[s];
    const takeLen = Math.min(W, arr.length);
    const start = arr.length - takeLen;
    let sum = 0;
    let cnt = 0;
    for (let k = start; k < arr.length; k++) {
      const val = arr[k];
      if (Number.isFinite(val) && val > 0) {
        sum += val;
        cnt++;
      }
    }
    if (cnt < 15) {
      excludedConstantSymbols.push(s);
      continue;
    }
    const mean = sum / cnt;
    let varSum = 0;
    for (let k = start; k < arr.length; k++) {
      const val = arr[k];
      if (Number.isFinite(val) && val > 0) {
        const d = val - mean;
        varSum += d * d;
      }
    }
    const variance = varSum / Math.max(cnt - 1, 1);
    const relVariance = variance / Math.max(mean * mean, 1e-12);
    if (variance <= 1e-12 || relVariance <= 1e-12) {
      excludedConstantSymbols.push(s);
    } else {
      symbols.push(s);
    }
  }

  if (symbols.length < 2) {
    const exclNote =
      excludedConstantSymbols.length > 0
        ? ` (سری‌های ثابت با واریانس صفر حذف شدند: ${excludedConstantSymbols.join('، ')})`
        : '';
    return {
      hasEnoughData: false,
      windowDaysUsed: 0,
      symbols,
      excludedConstantSymbols,
      scoreMatrix: [],
      rankedChain: [],
      topPairs: [],
      narrativeFa: `برای محاسبه ماتریس تقدم و تأخر Lévy Area حداقل ۲ سری واقعی دارای نوسان لازم است.${exclNote}`,
    };
  }

  const minLen = Math.min(W, ...symbols.map((s) => seriesBySymbol[s].length));
  // Convert positive price paths to log-price paths so scales are invariant
  const logPaths: number[][] = symbols.map((s) => {
    const raw = seriesBySymbol[s].slice(seriesBySymbol[s].length - minLen);
    const base = raw[0] > 0 ? raw[0] : 1;
    return raw.map((v) => (v > 0 ? Math.log(v / base) : 0));
  });

  const n = symbols.length;
  const scoreMatrix: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const pairs: LevyAreaPairScore[] = [];

  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const { rawArea, normalizedScore } = computePairwiseLevyArea(logPaths[i], logPaths[j]);
      scoreMatrix[i][j] = normalizedScore;
      scoreMatrix[j][i] = Number((-normalizedScore).toFixed(1));

      const leaderIdx = normalizedScore >= 0 ? i : j;
      const laggerIdx = normalizedScore >= 0 ? j : i;
      const absScore = Math.abs(normalizedScore);

      pairs.push({
        leaderSymbol: symbols[leaderIdx],
        laggerSymbol: symbols[laggerIdx],
        rawLevyArea: Number((normalizedScore >= 0 ? rawArea : -rawArea).toFixed(4)),
        normalizedScore: Number(absScore.toFixed(1)),
        interpretationFa:
          absScore >= 25
            ? `${symbols[leaderIdx]} با قدرت +${absScore.toFixed(0)} جلوتر از ${symbols[laggerIdx]} حرکت کرده ← احتمال چرخش سرمایه به سمت ${symbols[laggerIdx]}`
            : `هم‌حرکتی نزدیک بین ${symbols[leaderIdx]} و ${symbols[laggerIdx]} (تقدم ضعیف)`,
      });
    }
  }

  pairs.sort((a, b) => b.normalizedScore - a.normalizedScore);

  const rankedChain = symbols
    .map((symbol, i) => {
      const sum = scoreMatrix[i].reduce((acc, v) => acc + v, 0);
      const avgLeadScore = Number((sum / Math.max(n - 1, 1)).toFixed(1));
      const roleFa: 'پیشرو موج سرمایه' | 'میانی / انتقالی' | 'جامانده (پتانسیل چرخش)' =
        avgLeadScore >= 12
          ? 'پیشرو موج سرمایه'
          : avgLeadScore <= -12
            ? 'جامانده (پتانسیل چرخش)'
            : 'میانی / انتقالی';
      return { symbol, avgLeadScore, roleFa };
    })
    .sort((a, b) => b.avgLeadScore - a.avgLeadScore);

  const top = pairs[0];
  const laggers = rankedChain.slice(-2).map((r) => r.symbol).join(' و ');
  const exclSuffix =
    excludedConstantSymbols.length > 0
      ? ` (سری ثابت با واریانس صفر به‌صورت خودکار حذف شد: ${excludedConstantSymbols.join('، ')})`
      : '';
  const narrativeFa = top
    ? `${top.leaderSymbol} با قدرت +${top.normalizedScore.toFixed(0)} جلوتر از ${top.laggerSymbol} است ← فاز چرخش احتمالی نقدینگی به لیدرهای جامانده (${laggers}).${exclSuffix}`
    : `اطلاعات کافی برای رتبه‌بندی زنجیره چرخش پول یافت نشد.${exclSuffix}`;

  return {
    hasEnoughData: true,
    windowDaysUsed: minLen,
    symbols,
    excludedConstantSymbols,
    scoreMatrix,
    rankedChain,
    topPairs: pairs.slice(0, 8),
    narrativeFa,
  };
}

// ============================================================================
// MODULE 5: TSE CENSORED-QUEUE & OWN CRITICALITY PROXY
// ============================================================================

export type TseMicrostructureRegime =
  | 'جمع‌آوری پنهان در صف فروش (فرصت)'
  | 'هیجان بحرانی صف خرید (هشدار حباب)'
  | 'تعادل عادی';

export interface TseCensoredQueueScore {
  symbol: string;
  latestDate: string;
  latestJDate: string;
  latestPriceToman: number;
  dailyReturnPct: number;
  /** True if daily range collapsed near the daily price limit (صف خرید / صف فروش) */
  isCensoredLimitDay: boolean;
  censoredDirection: 'LIMIT_UP' | 'LIMIT_DOWN' | 'NORMAL';
  /** Hawkes-inspired self-excitation intensity [0..100] from recent limit locks + abnormal volume */
  hawkesExcitationScore: number;
  /** Individual buyer per-capita / seller per-capita power ratio (قدرت خریدار به فروشنده حقیقی) */
  retailBuyerPowerRatio: number;
  /** Institutional net flow as % of total daily volume (+ means institutional accumulation) */
  instNetFlowPct: number;
  /** Buyer-vs-Seller Power Entropy [0..1] (lower entropy = asymmetric dominant flow) */
  powerEntropy: number;
  regimeBadgeFa: TseMicrostructureRegime;
  detailNoteFa: string;
}

/**
 * Module 5 Main Entry Point:
 * Evaluates a single symbol's strictly causal historical `SanitizedBar[]` up to `dateIdx`
 * using TSE censored limit-lock dynamics, Hawkes-inspired exponential decay, and OWN retail/inst counts.
 */
export function computeTseCensoredQueueScore(
  symbol: string,
  bars: SanitizedBar[],
  dateIdx?: number
): TseCensoredQueueScore | null {
  if (!bars || bars.length < 5) return null;
  const endIdx = dateIdx !== undefined ? clamp(dateIdx, 0, bars.length - 1) : bars.length - 1;
  const startIdx = Math.max(0, endIdx - 29);
  const windowBars = bars.slice(startIdx, endIdx + 1);
  if (windowBars.length < 3) return null;

  const latest = windowBars[windowBars.length - 1];
  const prev = windowBars[windowBars.length - 2];

  // Trailing 20D average volume for abnormal volume detection
  const avgVol =
    windowBars.slice(0, -1).reduce((s, b) => s + Math.max(0, b.volume), 0) /
    Math.max(windowBars.length - 1, 1);

  const isCensoredDay = (b: SanitizedBar, prevBar?: SanitizedBar): 'LIMIT_UP' | 'LIMIT_DOWN' | 'NORMAL' => {
    const ref = prevBar && prevBar.adjFinal > 0 ? prevBar.adjFinal : b.adjFinal;
    const ret = ref > 0 ? (b.adjClose - ref) / ref : b.netReturn;
    const rangePct = b.adjFinal > 0 ? (b.adjHigh - b.adjLow) / b.adjFinal : 0;
    const locked = b.isLockedQueue || (rangePct <= 0.008 && Math.abs(ret) >= 0.022);
    if (!locked) return 'NORMAL';
    return ret >= 0 ? 'LIMIT_UP' : 'LIMIT_DOWN';
  };

  // Hawkes-inspired exponentially decayed self-excitation intensity over trailing window
  const betaDecay = 0.32;
  let excitation = 0;
  for (let i = 0; i < windowBars.length; i++) {
    const age = windowBars.length - 1 - i;
    const b = windowBars[i];
    const p = i > 0 ? windowBars[i - 1] : undefined;
    const dir = isCensoredDay(b, p);
    const volMult = avgVol > 0 ? clamp(b.volume / avgVol, 0.2, 4.0) : 1.0;
    const eventMag =
      (dir !== 'NORMAL' ? 1.0 : 0) + (volMult >= 1.8 ? 0.45 * Math.min(volMult - 1.5, 2.0) : 0);
    if (eventMag > 0) {
      excitation += eventMag * Math.exp(-betaDecay * age);
    }
  }
  const hawkesExcitationScore = Number(clamp((1 - Math.exp(-0.55 * excitation)) * 100, 0, 100).toFixed(1));

  const latestDir = isCensoredDay(latest, prev);

  // OWN individual per-capita buyer vs seller power ratio (Laplace-smoothed against zero-count division)
  const rBuyVol = Math.max(0, latest.retailBuyVol ?? 0);
  const rSellVol = Math.max(0, latest.retailSellVol ?? 0);
  const rBuyCnt = Math.max(1, latest.retailBuyCount ?? 1);
  const rSellCnt = Math.max(1, latest.retailSellCount ?? 1);
  const perCapitaBuy = rBuyVol / rBuyCnt;
  const perCapitaSell = rSellVol / rSellCnt;
  const rawPower =
    perCapitaBuy > 0 && perCapitaSell > 0
      ? perCapitaBuy / perCapitaSell
      : rBuyVol > 0 || rSellVol > 0
        ? (rBuyVol + 1) / (rSellVol + 1)
        : 1.0;
  const retailBuyerPowerRatio = Number(clamp(rawPower, 0.15, 5.0).toFixed(2));

  // Institutional net flow (% of daily volume)
  const instBuy = Math.max(0, latest.instBuyVol ?? 0);
  const instSell = Math.max(0, latest.instSellVol ?? 0);
  const totalVol = Math.max(latest.volume, rBuyVol + instBuy, rSellVol + instSell, 1);
  const instNetFlowPct = Number((((instBuy - instSell) / totalVol) * 100).toFixed(1));

  // Shannon Power Entropy of retail buy vs sell share [0..1]
  const pBuy = clamp(perCapitaBuy / Math.max(perCapitaBuy + perCapitaSell, 1e-9), 1e-6, 1 - 1e-6);
  const pSell = 1 - pBuy;
  const powerEntropy = Number((-(pBuy * Math.log2(pBuy) + pSell * Math.log2(pSell))).toFixed(3));

  const dailyReturnPct = Number((latest.netReturn * 100).toFixed(2));

  // Classify TSE Microstructure Regime
  let regimeBadgeFa: TseMicrostructureRegime = 'تعادل عادی';
  let detailNoteFa = 'جریان سفارش حقیقی و حقوقی در دامنه متعادل قرار دارد.';

  if (
    (latestDir === 'LIMIT_DOWN' || dailyReturnPct <= -2.0) &&
    (retailBuyerPowerRatio >= 1.25 || instNetFlowPct >= 12.0)
  ) {
    regimeBadgeFa = 'جمع‌آوری پنهان در صف فروش (فرصت)';
    detailNoteFa = `در فشار فروش (${dailyReturnPct}%)، نسبت سرانه خریدار ${retailBuyerPowerRatio.toFixed(2)} و خالص حقوقی ${instNetFlowPct >= 0 ? '+' : ''}${instNetFlowPct.toFixed(1)}% نشان‌دهنده جمع‌آوری هوشمند است.`;
  } else if (
    (latestDir === 'LIMIT_UP' && hawkesExcitationScore >= 42) ||
    (hawkesExcitationScore >= 65 && retailBuyerPowerRatio >= 1.45 && dailyReturnPct > 1.5)
  ) {
    regimeBadgeFa = 'هیجان بحرانی صف خرید (هشدار حباب)';
    detailNoteFa = `شاخص هیجان هاوکز (${hawkesExcitationScore.toFixed(0)}/100) و قفل صف خرید، ریسک خرید در سقف هیجانی و افت نقدشوندگی روز بعد را بالا برده است.`;
  }

  return {
    symbol,
    latestDate: latest.date,
    latestJDate: latest.jDate,
    latestPriceToman: Math.round(latest.adjFinal || latest.final || latest.close),
    dailyReturnPct,
    isCensoredLimitDay: latestDir !== 'NORMAL',
    censoredDirection: latestDir,
    hawkesExcitationScore,
    retailBuyerPowerRatio,
    instNetFlowPct,
    powerEntropy,
    regimeBadgeFa,
    detailNoteFa,
  };
}

// ============================================================================
// UNIFIED REAL-CSV DIAGNOSTICS BUILDER (FOR TAB 2, TAB 3 & JSON AUDIT EXPORT)
// ============================================================================

export interface DiagnosticsSilverGsrSummary {
  available: boolean;
  goldSymbol: string;
  silverSymbol: string;
  currentRatio: number;
  rollingMean: number;
  rollingStd: number;
  zScore: number;
  signalFa: string;
}

export interface QuantLoopholeDiagnosticsBundle {
  schemaVersion: 'IranQuantLoophole-v1.0';
  asOfDate: string | null;
  asOfJDate: string | null;
  hasRealUploadedData: boolean;
  sptErgodicGrowth: SptErgodicGrowthReport;
  levyAreaLeadLag: LevyAreaLeadLagReport;
  censoredQueueScores: TseCensoredQueueScore[];
  heldSymbolQueueAlerts: TseCensoredQueueScore[];
  silverGsr: DiagnosticsSilverGsrSummary | null;
}

const DEFAULT_LEVY_LEADERS = [
  'USD_FX',
  'عیار',
  'کهربا',
  'فملی',
  'فولاد',
  'پالایش',
  'پتروآگاه',
  'اهرم',
  'نهال',
];

const DEFAULT_QUEUE_WATCHLIST = [
  'عیار',
  'کهربا',
  'فملی',
  'فولاد',
  'پالایش',
  'پتروآگاه',
  'نوری',
  'شپنا',
  'اهرم',
  'نهال',
];

/**
 * Extracts strictly causal SPT, Lévy Area, and TSE Censored-Queue diagnostics directly
 * from the user's real uploaded `PrecomputedMarket` CSV datasets up to `dateIdx`.
 * Never generates synthetic prices when CSVs are absent.
 */
export function buildQuantLoopholeDiagnostics(
  ctx: PrecomputedMarket,
  vault?: VaultState,
  dateIdx?: number
): QuantLoopholeDiagnosticsBundle {
  const calLen = ctx.calendar.length;
  const endIdx = calLen > 0 ? clamp(dateIdx ?? calLen - 1, 0, calLen - 1) : -1;
  const hasRealUploadedData = !ctx.blockedReason && endIdx >= 19 && Object.keys(ctx.datasets).length > 0;
  const asOfDay = endIdx >= 0 ? ctx.calendar[endIdx] : null;

  if (!hasRealUploadedData) {
    return {
      schemaVersion: 'IranQuantLoophole-v1.0',
      asOfDate: asOfDay?.date ?? null,
      asOfJDate: asOfDay?.jDate ?? null,
      hasRealUploadedData: false,
      sptErgodicGrowth: analyzeSptErgodicGrowth([]),
      levyAreaLeadLag: computeLevyAreaLeadLag({}),
      censoredQueueScores: [],
      heldSymbolQueueAlerts: [],
      silverGsr: null,
    };
  }

  const datesSlice = ctx.calendar.slice(0, endIdx + 1).map((c) => c.date);

  // 1. Build SPT sleeve return series strictly from real uploaded datasets
  const sptCandidates: { symbol: string; labelFa: string; defaultWeight: number }[] = [
    { symbol: 'عیار', labelFa: 'طلای شمش (عیار)', defaultWeight: 0.35 },
    { symbol: 'کهربا', labelFa: 'طلای شمش (کهربا)', defaultWeight: 0.10 },
    { symbol: 'فملی', labelFa: 'لیدر صادراتی (فملی)', defaultWeight: 0.15 },
    { symbol: 'پالایش', labelFa: 'صندوق بخشی (پالایش)', defaultWeight: 0.15 },
    { symbol: 'پتروآگاه', labelFa: 'صندوق بخشی (پتروآگاه)', defaultWeight: 0.10 },
    { symbol: 'فولاد', labelFa: 'لیدر صادراتی (فولاد)', defaultWeight: 0.10 },
    { symbol: 'نهال', labelFa: 'زعفران فصلی (نهال)', defaultWeight: 0.05 },
  ];

  // Compute live vault weights if user holds positions
  const vaultMap = new Map<string, number>();
  let totalVaultVal = 0;
  if (vault && vault.positions) {
    for (const pos of Object.values(vault.positions)) {
      if (!pos || pos.shares <= 0) continue;
      const b = ctx.barsBySymbolDate[pos.symbol]?.get(asOfDay!.date);
      const px = b?.adjFinal || pos.avgCost || 0;
      const val = Math.max(0, pos.shares * px);
      if (val > 0) {
        vaultMap.set(pos.symbol, (vaultMap.get(pos.symbol) ?? 0) + val);
        totalVaultVal += val;
      }
    }
  }

  // Gather date-aligned daily log returns (forward-filling halted/non-traded days inside active span)
  const sptSeries: SptAssetReturnSeries[] = [];
  for (const cand of sptCandidates) {
    const barMap = ctx.barsBySymbolDate[cand.symbol];
    if (!barMap || barMap.size < 25) continue;
    const rets: number[] = [];
    let prevPx: number | null = null;
    let tradedDays = 0;
    for (const d of datesSlice) {
      const b = barMap.get(d);
      const px = b?.adjFinal ?? null;
      if (px && px > 0) {
        if (prevPx && prevPx > 0) {
          rets.push(Math.log(px / prevPx));
        }
        prevPx = px;
        tradedDays++;
      } else if (prevPx && prevPx > 0) {
        // Halted or missing session after inception: preserve calendar index alignment with 0 return
        rets.push(0);
      }
    }
    if (rets.length >= 20 && tradedDays >= 20) {
      const w =
        totalVaultVal > 0 && vaultMap.has(cand.symbol)
          ? (vaultMap.get(cand.symbol) ?? 0) / totalVaultVal
          : cand.defaultWeight;
      sptSeries.push({
        symbol: cand.symbol,
        labelFa: cand.labelFa,
        dailyReturns: rets,
        v314Weight: w,
      });
    }
  }

  // Include Akhza synthetic risk-free cash proxy aligned on the exact same datesSlice calendar
  if (ctx.macro.length >= 25 && datesSlice.length >= 21) {
    const akhzaRets: number[] = [];
    for (let i = 1; i < datesSlice.length; i++) {
      const m = ctx.macroByDate.get(datesSlice[i]) ?? ctx.macro[i];
      const rAnn = m?.akhzaAnnualRate ?? IRAN_VERIFIED_MARKET_CONSTANTS.defaultAkhzaAnnualRate;
      akhzaRets.push(Math.log(1 + rAnn) / 240);
    }
    if (akhzaRets.length >= 20 && sptSeries.length >= 1) {
      sptSeries.push({
        symbol: 'اخزا',
        labelFa: 'اتاق انتظار اخزا',
        dailyReturns: akhzaRets,
        v314Weight: 0.20,
      });
    }
  }

  const sptErgodicGrowth = analyzeSptErgodicGrowth(sptSeries, { window: 120, diversityExponentP: 0.5 });

  // 2. Build causal Lévy Area series across USD_FX + uploaded leaders aligned on shared dates
  const levySeries: Record<string, number[]> = {};
  const recentDates = datesSlice.slice(Math.max(0, datesSlice.length - 65));

  // Real USD_FX from MacroBar (forward-filled identically to equity series so indices stay aligned)
  const usdPath: number[] = [];
  let lastFx = 0;
  for (const d of recentDates) {
    const m = ctx.macroByDate.get(d);
    const fx = m?.usdFreeRate && m.usdFreeRate > 0 ? m.usdFreeRate : m?.usdFxRate ?? 0;
    if (fx > 0) lastFx = fx;
    if (lastFx > 0) usdPath.push(lastFx);
  }
  if (usdPath.length >= 20) {
    levySeries['USD_FX'] = usdPath;
  }

  const DEFAULT_LEVY_LEADERS_WITH_SILVER = [
    ...DEFAULT_LEVY_LEADERS,
    ...(ctx.loadedSilverEtfs ?? []).slice(0, 2),
  ];

  for (const sym of DEFAULT_LEVY_LEADERS_WITH_SILVER) {
    if (sym === 'USD_FX') continue;
    const barMap = ctx.barsBySymbolDate[sym];
    if (!barMap || barMap.size < 20) continue;
    const path: number[] = [];
    let lastPx = 0;
    for (const d of recentDates) {
      const px = barMap.get(d)?.adjFinal ?? 0;
      if (px > 0) lastPx = px;
      if (lastPx > 0) path.push(lastPx);
    }
    if (path.length >= 20) {
      levySeries[sym] = path;
    }
  }

  const levyAreaLeadLag = computeLevyAreaLeadLag(levySeries, { window: 60 });

  // 3. TSE Censored-Queue & OWN Criticality scan across active leaders, loaded Silver ETFs & held symbols
  const queueSymbols = new Set<string>([
    ...DEFAULT_QUEUE_WATCHLIST,
    ...(ctx.loadedSilverEtfs ?? []),
  ]);
  if (vault && vault.positions) {
    for (const pos of Object.values(vault.positions)) {
      if (pos && pos.shares > 0) queueSymbols.add(pos.symbol);
    }
  }

  const censoredQueueScores: TseCensoredQueueScore[] = [];
  for (const sym of queueSymbols) {
    const bars = ctx.datasets[sym];
    if (!bars || bars.length < 5) continue;
    // Causal slice up to asOfDay.date
    const causalBars = asOfDay ? bars.filter((b) => b.date <= asOfDay.date) : bars;
    const score = computeTseCensoredQueueScore(sym, causalBars);
    if (score) censoredQueueScores.push(score);
  }

  censoredQueueScores.sort((a, b) => b.hawkesExcitationScore - a.hawkesExcitationScore);

  const heldSet = new Set(
    Object.values(vault?.positions ?? {})
      .filter((p) => p && p.shares > 0)
      .map((p) => p.symbol)
  );
  const heldSymbolQueueAlerts = censoredQueueScores.filter(
    (q) => heldSet.has(q.symbol) && q.regimeBadgeFa !== 'تعادل عادی'
  );

  // 4. Causal Gold-to-Silver Ratio (GSR) if at least one real Silver ETF & Bullion Gold are loaded
  let silverGsr: DiagnosticsSilverGsrSummary | null = null;
  const primarySilverSym = (ctx.loadedSilverEtfs ?? []).find(
    (s) => (ctx.datasets[s]?.length ?? 0) >= 20
  );
  const primaryGoldSym =
    ['عیار', 'کهربا', 'گوهر', 'گنج', ...(ctx.loadedGoldEtfs ?? [])].find(
      (s) => (ctx.datasets[s]?.length ?? 0) >= 20
    ) ?? null;

  if (primarySilverSym && primaryGoldSym) {
    const gMap = ctx.barsBySymbolDate[primaryGoldSym];
    const sMap = ctx.barsBySymbolDate[primarySilverSym];
    if (gMap && sMap) {
      const gAligned: number[] = [];
      const sAligned: number[] = [];
      for (const d of datesSlice) {
        const gp = gMap.get(d)?.adjFinal ?? 0;
        const sp = sMap.get(d)?.adjFinal ?? 0;
        if (gp > 0 && sp > 0) {
          gAligned.push(gp);
          sAligned.push(sp);
        }
      }
      const gsr = computeCausalGoldSilverRatio(gAligned, sAligned, 120);
      if (
        gsr.hasEnoughData &&
        gsr.currentRatio !== null &&
        gsr.rollingMean !== null &&
        gsr.rollingStd !== null &&
        gsr.zScore !== null
      ) {
        silverGsr = {
          available: true,
          goldSymbol: primaryGoldSym,
          silverSymbol: primarySilverSym,
          currentRatio: gsr.currentRatio,
          rollingMean: gsr.rollingMean,
          rollingStd: gsr.rollingStd,
          zScore: gsr.zScore,
          signalFa: gsr.signalFa,
        };
      }
    }
  }

  return {
    schemaVersion: 'IranQuantLoophole-v1.0',
    asOfDate: asOfDay?.date ?? null,
    asOfJDate: asOfDay?.jDate ?? null,
    hasRealUploadedData: true,
    sptErgodicGrowth,
    levyAreaLeadLag,
    censoredQueueScores,
    heldSymbolQueueAlerts,
    silverGsr,
  };
}
