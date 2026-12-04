import { AssetCategory, FixedIncomeYieldSummary, GoldEtfComparisonItem } from './types';

export type GoldBackingStyle = 'BULLION' | 'COIN';
export type QueueLockStatus = 'BUY_LOCKED' | 'SELL_LOCKED' | 'NORMAL';
export type FixedIncomePayoutType = 'ACCUMULATING' | 'DISTRIBUTING';
export type FxGapRegime = 'VALUE_TRAP_WARNING' | 'CONVERGENCE_BULLISH' | 'NEUTRAL';

/**
 * Classification of major Iranian Gold ETFs by underlying backing structure:
 * - BULLION (شمش-محور): Lower intrinsic coin bubble (e.g. کهربا، عیار، گوهر)
 * - COIN (سکه-محور): Higher sensitivity to Emami coin bubble (e.g. طلا، لوتوس)
 */
export const GOLD_ETF_BACKING_STYLE: Record<string, { style: GoldBackingStyle; labelFa: string }> = {
  کهربا: { style: 'BULLION', labelFa: 'شمش-محور (حباب ذاتی کمتر)' },
  عیار: { style: 'BULLION', labelFa: 'ترکیبی/شمش-محور (نقدشوندگی بالا)' },
  گوهر: { style: 'BULLION', labelFa: 'شمش-محور' },
  طلا: { style: 'COIN', labelFa: 'سکه-محور (حساس به حباب سکه)' },
  لوتوس: { style: 'COIN', labelFa: 'سکه-محور (قدیمی‌ترین بنچمارک)' },
};

/**
 * Classification of major Iranian Fixed-Income ETFs by payout structure:
 * - ACCUMULATING (تجمیعی / بدون تقسیم سود): Ideal for 20B Hunting Cash (zero Sejam dividend lockup)
 * - DISTRIBUTING (تقسیم‌سودی ماهانه): Ideal for 6B Pension Piggy Bank (monthly cashflow)
 */
export interface FixedIncomeFundProfile {
  symbol: string;
  nameFa: string;
  payoutType: FixedIncomePayoutType;
  payoutLabelFa: string;
  recommendedBucketFa: string;
  /** Baseline effective annual yield (%) when no uploaded ETF CSV overrides it */
  referenceApyPct: number;
}

export const IRAN_FIXED_INCOME_CATALOG: readonly FixedIncomeFundProfile[] = [
  {
    symbol: 'یاقوت',
    nameFa: 'درآمد ثابت یاقوت آگاه',
    payoutType: 'ACCUMULATING',
    payoutLabelFa: 'تجمیعی (سود درون قیمت)',
    recommendedBucketFa: 'درآمد ثابت شکار (۲۰B)',
    referenceApyPct: 35.8,
  },
  {
    symbol: 'کارا',
    nameFa: 'درآمد ثابت کارا کاریزما',
    payoutType: 'ACCUMULATING',
    payoutLabelFa: 'تجمیعی (سود درون قیمت)',
    recommendedBucketFa: 'درآمد ثابت شکار (۲۰B)',
    referenceApyPct: 35.4,
  },
  {
    symbol: 'افران',
    nameFa: 'درآمد ثابت افران',
    payoutType: 'ACCUMULATING',
    payoutLabelFa: 'تجمیعی (سود درون قیمت)',
    recommendedBucketFa: 'درآمد ثابت شکار (۲۰B)',
    referenceApyPct: 35.2,
  },
  {
    symbol: 'کمند',
    nameFa: 'درآمد ثابت کمند کاردان',
    payoutType: 'DISTRIBUTING',
    payoutLabelFa: 'تقسیم‌سودی ماهانه (واریز سجام)',
    recommendedBucketFa: 'قلک مستمری (۶B)',
    referenceApyPct: 34.8,
  },
  {
    symbol: 'فیروزا',
    nameFa: 'درآمد ثابت فیروزه (فیروزا)',
    payoutType: 'DISTRIBUTING',
    payoutLabelFa: 'تقسیم‌سودی ماهانه (واریز سجام)',
    recommendedBucketFa: 'قلک مستمری (۶B)',
    referenceApyPct: 34.5,
  },
  {
    symbol: 'همای',
    nameFa: 'درآمد ثابت همای آگاه',
    payoutType: 'DISTRIBUTING',
    payoutLabelFa: 'تقسیم‌سودی ماهانه (واریز سجام)',
    recommendedBucketFa: 'قلک مستمری (۶B)',
    referenceApyPct: 34.6,
  },
] as const;

export const LEVERAGED_BUBBLE_HARD_GUARD_PCT = 4.0;
export const GOLD_BUBBLE_CAUTION_PCT = 1.5;

/**
 * Computes exact market price bubble vs ETF redemption NAV (%).
 * Positive = trading above NAV (premium/bubble); Negative = discount.
 */
export function computeNavBubblePct(
  lastPriceRial: number | undefined,
  navRial: number | undefined
): number | undefined {
  if (
    !lastPriceRial ||
    !navRial ||
    !Number.isFinite(lastPriceRial) ||
    !Number.isFinite(navRial) ||
    lastPriceRial <= 0 ||
    navRial <= 0
  ) {
    return undefined;
  }
  const pct = ((lastPriceRial - navRial) / navRial) * 100;
  if (!Number.isFinite(pct) || Math.abs(pct) > 65) return undefined;
  return Number(pct.toFixed(2));
}

/**
 * Interprets official TSETMC instrument state codes (`cGrValCot` / `lSecVal` / `instrumentState`).
 */
export function interpretTsetmcInstrumentState(rawCode: string | undefined): {
  code: string;
  labelFa: string;
  isHalted: boolean;
} {
  const code = (rawCode ?? '').trim().toUpperCase();
  if (!code || code === 'A') {
    return { code: code || 'A', labelFa: 'مجاز', isHalted: false };
  }
  if (code === 'AG') {
    return { code, labelFa: 'مجاز-مسدود', isHalted: true };
  }
  if (code === 'AS') {
    return { code, labelFa: 'مجاز-متوقف', isHalted: true };
  }
  if (code === 'AR') {
    return { code, labelFa: 'مجاز-محفوظ', isHalted: false };
  }
  if (code === 'I') {
    return { code, labelFa: 'ممنوع', isHalted: true };
  }
  if (code === 'IG') {
    return { code, labelFa: 'ممنوع-مسدود', isHalted: true };
  }
  if (code === 'IS') {
    return { code, labelFa: 'ممنوع-متوقف', isHalted: true };
  }
  if (code === 'IR') {
    return { code, labelFa: 'ممنوع-محفوظ', isHalted: true };
  }
  return { code, labelFa: `وضعیت ${code}`, isHalted: code.startsWith('I') };
}

/**
 * Detects buy/sell queue lock AND SEO narrow-band crisis restrictions purely from
 * static price thresholds (`staticMinRial` / `staticMaxRial`) without requiring paid 5-level orderbook feeds.
 */
export function detectQueueAndBandStatus(params: {
  lastPriceRial: number;
  yesterdayPriceRial: number;
  staticMinRial?: number;
  staticMaxRial?: number;
  category?: AssetCategory;
}): {
  queueStatus: QueueLockStatus;
  queueLabelFa: string;
  dailyBandPct?: number;
  isNarrowBandCrisis: boolean;
} {
  const { lastPriceRial, yesterdayPriceRial, staticMinRial, staticMaxRial, category } = params;
  let queueStatus: QueueLockStatus = 'NORMAL';
  let queueLabelFa = 'عادی (متعادل)';
  let dailyBandPct: number | undefined;
  let isNarrowBandCrisis = false;

  if (
    staticMinRial &&
    staticMaxRial &&
    staticMaxRial > staticMinRial &&
    yesterdayPriceRial > 0
  ) {
    const rawBandPct = ((staticMaxRial - staticMinRial) / (2 * yesterdayPriceRial)) * 100;
    if (Number.isFinite(rawBandPct) && rawBandPct > 0 && rawBandPct <= 30) {
      dailyBandPct = Number(rawBandPct.toFixed(1));
      // Fixed-income ETFs naturally have tight bands (~1-5%), so never flag Fixed Income as crisis
      if (category !== 'FIXED_INCOME_ETF') {
        const expectedNormalBand =
          category === 'STOCK' ? 3.5 : category === 'GOLD_BENCHMARK' ? 5.0 : 5.5;
        if (dailyBandPct < expectedNormalBand) {
          isNarrowBandCrisis = true;
        }
      }
    }

    if (lastPriceRial > 0) {
      if (lastPriceRial >= staticMaxRial * 0.9985) {
        queueStatus = 'BUY_LOCKED';
        queueLabelFa = 'قفل صف خرید (سقف دامنه)';
      } else if (lastPriceRial <= staticMinRial * 1.0015) {
        queueStatus = 'SELL_LOCKED';
        queueLabelFa = 'قفل صف فروش (کف دامنه)';
      }
    }
  }

  return {
    queueStatus,
    queueLabelFa,
    dailyBandPct,
    isNarrowBandCrisis,
  };
}

export interface LiveBubbleRankItem {
  symbol: string;
  nameFa: string;
  category: AssetCategory;
  lastPriceToman: number;
  navToman?: number;
  navBubblePct?: number;
  valueBillionToman: number;
  backingLabelFa?: string;
  isHalted: boolean;
  stateLabelFa: string;
  queueStatus: QueueLockStatus;
  queueLabelFa: string;
  dailyBandPct?: number;
  isNarrowBandCrisis: boolean;
  guardStatus: 'OPTIMAL' | 'OK' | 'CAUTION' | 'BLOCKED';
  guardReasonFa: string;
  isRecommendedPick: boolean;
}

export interface MinimalQuoteForIntel {
  symbol: string;
  nameFa: string;
  category?: AssetCategory;
  lastPriceToman: number;
  lastPriceRial: number;
  yesterdayPriceRial: number;
  valueRial: number;
  navRial?: number;
  navBubblePct?: number;
  instrumentState?: string;
  instrumentStateLabelFa?: string;
  isHalted?: boolean;
  staticMinRial?: number;
  staticMaxRial?: number;
  queueStatus?: QueueLockStatus;
  dailyBandPct?: number;
  isNarrowBandCrisis?: boolean;
}

/**
 * Ranks Gold ETFs and Leveraged ETFs by live NAV bubble, liquidity, and symbol safety
 * so the user avoids paying 2–12% unnecessary premium when rotating large capital.
 */
export function buildLiveEtfBubbleRankings(
  quotes: MinimalQuoteForIntel[],
  goldFallbackComparisons: GoldEtfComparisonItem[] = []
): {
  goldItems: LiveBubbleRankItem[];
  leveragedItems: LiveBubbleRankItem[];
  bestGoldPick?: LiveBubbleRankItem;
  bestLeveragedPick?: LiveBubbleRankItem;
  narrowBandCrisisCount: number;
  haltedSymbols: string[];
  lockedQueueSymbols: string[];
} {
  const goldItems: LiveBubbleRankItem[] = [];
  const leveragedItems: LiveBubbleRankItem[] = [];
  const haltedSymbols: string[] = [];
  const lockedQueueSymbols: string[] = [];
  let narrowBandCrisisCount = 0;

  for (const q of quotes) {
    const state = interpretTsetmcInstrumentState(q.instrumentState);
    const isHalted = q.isHalted ?? state.isHalted;
    const stateLabelFa = q.instrumentStateLabelFa ?? state.labelFa;
    const qb = detectQueueAndBandStatus({
      lastPriceRial: q.lastPriceRial,
      yesterdayPriceRial: q.yesterdayPriceRial,
      staticMinRial: q.staticMinRial,
      staticMaxRial: q.staticMaxRial,
      category: q.category,
    });
    const queueStatus = q.queueStatus ?? qb.queueStatus;
    const isNarrowBandCrisis = q.isNarrowBandCrisis ?? qb.isNarrowBandCrisis;
    const dailyBandPct = q.dailyBandPct ?? qb.dailyBandPct;

    if (isHalted) haltedSymbols.push(q.symbol);
    if (queueStatus !== 'NORMAL') lockedQueueSymbols.push(q.symbol);
    if (isNarrowBandCrisis) narrowBandCrisisCount += 1;

    const navBubblePct = q.navBubblePct ?? computeNavBubblePct(q.lastPriceRial, q.navRial);
    const navToman = q.navRial && q.navRial > 0 ? Math.round(q.navRial / 10) : undefined;
    const valueBillionToman = Number(((q.valueRial || 0) / 10 / 1_000_000_000).toFixed(2));

    if (q.category === 'GOLD_BENCHMARK') {
      const backing = GOLD_ETF_BACKING_STYLE[q.symbol];
      const fallbackComp = goldFallbackComparisons.find((c) => c.symbol === q.symbol);
      const effectiveBubble = navBubblePct ?? fallbackComp?.relativePremiumPct;

      let guardStatus: LiveBubbleRankItem['guardStatus'] = 'OK';
      let guardReasonFa = 'حباب تابلو در محدوده متعادل است.';
      if (isHalted || queueStatus === 'BUY_LOCKED') {
        guardStatus = 'BLOCKED';
        guardReasonFa = isHalted ? 'نماد متوقف/ممنوع است.' : 'قفل صف خرید — از خرید عجولانه پرهیز کنید.';
      } else if (effectiveBubble !== undefined && effectiveBubble > GOLD_BUBBLE_CAUTION_PCT) {
        guardStatus = 'CAUTION';
        guardReasonFa = `حباب مثبت +${effectiveBubble.toFixed(2)}٪ بالاتر از NAV — گزینه کم‌حباب‌تر را ترجیح دهید.`;
      } else if (effectiveBubble !== undefined && effectiveBubble <= 0.35) {
        guardStatus = 'OPTIMAL';
        guardReasonFa =
          effectiveBubble < 0
            ? `تخفیف ${effectiveBubble.toFixed(2)}٪ زیر NAV (مناسب پارک سرمایه).`
            : `کم‌حباب (+${effectiveBubble.toFixed(2)}٪) و مناسب خرید/پارک.`;
      }

      goldItems.push({
        symbol: q.symbol,
        nameFa: q.nameFa,
        category: 'GOLD_BENCHMARK',
        lastPriceToman: q.lastPriceToman,
        navToman,
        navBubblePct: effectiveBubble,
        valueBillionToman,
        backingLabelFa: backing?.labelFa ?? 'صندوق طلای بورسی',
        isHalted,
        stateLabelFa,
        queueStatus,
        queueLabelFa: qb.queueLabelFa,
        dailyBandPct,
        isNarrowBandCrisis,
        guardStatus,
        guardReasonFa,
        isRecommendedPick: false,
      });
    } else if (q.category === 'LEVERAGED_ETF') {
      let guardStatus: LiveBubbleRankItem['guardStatus'] = 'OK';
      let guardReasonFa = 'حباب واحد ممتاز در محدوده مجاز شکار موج است.';
      if (isHalted || queueStatus === 'BUY_LOCKED') {
        guardStatus = 'BLOCKED';
        guardReasonFa = isHalted ? 'نماد متوقف است.' : 'قفل صف خرید اهرمی — خرید مسدود.';
      } else if (navBubblePct !== undefined && navBubblePct > LEVERAGED_BUBBLE_HARD_GUARD_PCT) {
        guardStatus = 'BLOCKED';
        guardReasonFa = `گارد سخت فعال: حباب +${navBubblePct.toFixed(2)}٪ > سقف +${LEVERAGED_BUBBLE_HARD_GUARD_PCT}٪ (خطر ریزش حباب).`;
      } else if (navBubblePct !== undefined && navBubblePct > 2.0) {
        guardStatus = 'CAUTION';
        guardReasonFa = `حباب متوسط +${navBubblePct.toFixed(2)}٪ — ورود پله‌ای با احتیاط.`;
      } else if (navBubblePct !== undefined && navBubblePct <= 0.5) {
        guardStatus = 'OPTIMAL';
        guardReasonFa =
          navBubblePct < 0
            ? `تخفیف ${navBubblePct.toFixed(2)}٪ زیر NAV ابطال (بهترین گزینه اهرمی).`
            : `حباب نزدیک به صفر (+${navBubblePct.toFixed(2)}٪).`;
      }

      leveragedItems.push({
        symbol: q.symbol,
        nameFa: q.nameFa,
        category: 'LEVERAGED_ETF',
        lastPriceToman: q.lastPriceToman,
        navToman,
        navBubblePct,
        valueBillionToman,
        isHalted,
        stateLabelFa,
        queueStatus,
        queueLabelFa: qb.queueLabelFa,
        dailyBandPct,
        isNarrowBandCrisis,
        guardStatus,
        guardReasonFa,
        isRecommendedPick: false,
      });
    }
  }

  // Pick lowest-bubble liquid non-blocked Gold ETF (slight preference for bullion-backed when bubble tied)
  const scoreGold = (it: LiveBubbleRankItem): number => {
    if (it.guardStatus === 'BLOCKED') return -999;
    const bubblePenalty = (it.navBubblePct ?? 1.0) * 3.0;
    const bullionBonus = GOLD_ETF_BACKING_STYLE[it.symbol]?.style === 'BULLION' ? 0.45 : 0;
    const liqBonus = Math.min(1.0, Math.log10(Math.max(1, it.valueBillionToman + 1)) * 0.35);
    return -bubblePenalty + bullionBonus + liqBonus;
  };
  goldItems.sort((a, b) => scoreGold(b) - scoreGold(a));
  const bestGoldPick = goldItems.find((it) => it.guardStatus !== 'BLOCKED');
  if (bestGoldPick) bestGoldPick.isRecommendedPick = true;

  // Pick lowest-bubble liquid non-blocked Leveraged ETF
  const scoreLev = (it: LiveBubbleRankItem): number => {
    if (it.guardStatus === 'BLOCKED') return -999;
    const bubblePenalty = (it.navBubblePct ?? 2.0) * 2.5;
    const liqBonus = Math.min(1.0, Math.log10(Math.max(1, it.valueBillionToman + 1)) * 0.3);
    return -bubblePenalty + liqBonus;
  };
  leveragedItems.sort((a, b) => scoreLev(b) - scoreLev(a));
  const bestLeveragedPick = leveragedItems.find((it) => it.guardStatus !== 'BLOCKED');
  if (bestLeveragedPick) bestLeveragedPick.isRecommendedPick = true;

  return {
    goldItems,
    leveragedItems,
    bestGoldPick,
    bestLeveragedPick,
    narrowBandCrisisCount,
    haltedSymbols,
    lockedQueueSymbols,
  };
}

export interface FxGapAssessment {
  usdFreeToman: number;
  usdTavafoqiToman: number;
  fxGapPct: number;
  prevFxGapPct?: number;
  deltaGapPct: number;
  regime: FxGapRegime;
  headlineFa: string;
  actionGuidanceFa: string;
}

/**
 * Evaluates Iran's Free-Market USD vs NIMA/Tavafoqi USD gap to guard against
 * export-stock Value Traps (high & widening FX gap) vs Convergence Rallies (closing FX gap).
 */
export function evaluateFxGapMacroSignal(params: {
  usdFreeToman: number;
  usdTavafoqiToman: number;
  prevFxGapPct?: number;
}): FxGapAssessment {
  const free = Number.isFinite(params.usdFreeToman) && params.usdFreeToman > 0 ? params.usdFreeToman : 0;
  const tav =
    Number.isFinite(params.usdTavafoqiToman) && params.usdTavafoqiToman > 0
      ? params.usdTavafoqiToman
      : 0;
  const fxGapPct = free > 0 && tav > 0 ? Number((((free - tav) / tav) * 100).toFixed(1)) : 0;
  const prevGap =
    params.prevFxGapPct !== undefined && Number.isFinite(params.prevFxGapPct)
      ? params.prevFxGapPct
      : fxGapPct;
  const deltaGapPct = Number((fxGapPct - prevGap).toFixed(1));

  if (fxGapPct >= 40 && deltaGapPct >= 1.5) {
    return {
      usdFreeToman: free,
      usdTavafoqiToman: tav,
      fxGapPct,
      prevFxGapPct: prevGap,
      deltaGapPct,
      regime: 'VALUE_TRAP_WARNING',
      headlineFa: `هشدار تله ارزندگی ارزی (شکاف ${fxGapPct.toFixed(1)}٪ و رو به افزایش)`,
      actionGuidanceFa:
        'شکاف دلار آزاد و توافقی بالاست و هنوز در حال باز شدن است؛ خرید پله‌ای ETFهای صادراتی را آهسته‌تر (۶۵٪ حجم پله) و فقط پس از تثبیت مومنتوم قوی انجام دهید.',
    };
  }
  if (fxGapPct >= 25 && deltaGapPct <= -1.0) {
    return {
      usdFreeToman: free,
      usdTavafoqiToman: tav,
      fxGapPct,
      prevFxGapPct: prevGap,
      deltaGapPct,
      regime: 'CONVERGENCE_BULLISH',
      headlineFa: `واگرایی مثبت همگرایی ارز (شکاف ${fxGapPct.toFixed(1)}٪ در حال کاهش)`,
      actionGuidanceFa:
        'دلار توافقی در حال نزدیک شدن به دلار آزاد است؛ قوی‌ترین تاییدیه بنیادی برای رالی صندوق‌های بخشی صادراتی در برابر طلا.',
    };
  }
  return {
    usdFreeToman: free,
    usdTavafoqiToman: tav,
    fxGapPct,
    prevFxGapPct: prevGap,
    deltaGapPct,
    regime: 'NEUTRAL',
    headlineFa: `شکاف ارزی ${fxGapPct.toFixed(1)}٪ (وضعیت متعادل)`,
    actionGuidanceFa:
      'روند شکاف ارزی در محدوده عادی است؛ سیگنال‌های نسبت طلا طبق قوانین استاندارد V28.1 اجرا می‌شوند.',
  };
}

export type RealRateRegime = 'POSITIVE_REAL_RATE' | 'NEUTRAL_REAL_RATE' | 'DEEP_NEGATIVE_REAL_RATE';

/**
 * Real-Rate Akhza Compass (Modigliani-Cohn Inflation-Illusion Corrected):
 * Evaluates REAL Akhza Yield = Nominal Akhza YTM - Annual CPI Inflation.
 * - Real Akhza >= +2.0% (positive real rate, e.g. stabilization eras): shift +15% into Fixed Income (60/40 -> 45/55, 80/20 -> 65/35).
 * - Real Akhza between -5.0% and +2.0% (neutral): hold base target (60/40 or 80/20).
 * - Real Akhza < -5.0% (deeply negative real rate, e.g. 35% Akhza vs 45% CPI): NEVER flee Gold into Rial;
 *   shift toward hard assets (60/40 -> 70/30, 80/20 -> 85/15).
 */
export function computeAkhzaDynamic6040Target(
  akhzaAnnualRateDecimal: number,
  cpiAnnualRateDecimal = 0.42,
  baseGoldPct: 60 | 80 = 60
): {
  akhzaPct: number;
  cpiPct: number;
  realAkhzaPct: number;
  realRateRegime: RealRateRegime;
  targetGrowthPct: number;
  targetFixedPct: number;
  regimeLabelFa: string;
  guidanceFa: string;
} {
  const safeRate =
    Number.isFinite(akhzaAnnualRateDecimal) && akhzaAnnualRateDecimal > 0
      ? akhzaAnnualRateDecimal
      : 0.35;
  const safeCpi =
    Number.isFinite(cpiAnnualRateDecimal) && cpiAnnualRateDecimal >= 0
      ? cpiAnnualRateDecimal
      : 0.42;

  const akhzaPct = Number((safeRate * 100).toFixed(1));
  const cpiPct = Number((safeCpi * 100).toFixed(1));
  const realAkhzaPct = Number((akhzaPct - cpiPct).toFixed(1));

  if (realAkhzaPct >= 2.0) {
    const targetGrowthPct = Math.max(45, baseGoldPct - 15);
    const targetFixedPct = 100 - targetGrowthPct;
    return {
      akhzaPct,
      cpiPct,
      realAkhzaPct,
      realRateRegime: 'POSITIVE_REAL_RATE',
      targetGrowthPct,
      targetFixedPct,
      regimeLabelFa: `نرخ حقیقی مثبت اخزا (+${realAkhzaPct.toFixed(1)}٪) — حالت دفاعی ${targetGrowthPct}/${targetFixedPct}`,
      guidanceFa:
        `اخزا (${akhzaPct.toFixed(1)}٪) واقعاً بالاتر از تورم (${cpiPct.toFixed(1)}٪) است؛ افزایش سهم درآمد ثابت به ${targetFixedPct}٪ قدرت خرید واقعی شما را بدون ریسک حفظ می‌کند.`,
    };
  }

  if (realAkhzaPct <= -5.0) {
    const targetGrowthPct = Math.min(85, baseGoldPct + (baseGoldPct >= 80 ? 5 : 10));
    const targetFixedPct = 100 - targetGrowthPct;
    return {
      akhzaPct,
      cpiPct,
      realAkhzaPct,
      realRateRegime: 'DEEP_NEGATIVE_REAL_RATE',
      targetGrowthPct,
      targetFixedPct,
      regimeLabelFa: `نرخ حقیقی عمیقاً منفی (${realAkhzaPct.toFixed(1)}٪) — ضد توهم ریالی ${targetGrowthPct}/${targetFixedPct}`,
      guidanceFa:
        `با وجود اخزای اسمی ${akhzaPct.toFixed(1)}٪، نرخ حقیقی پس از کسر تورم (${cpiPct.toFixed(1)}٪) منفی است؛ خروج از طلا به سمت ریال اشتباه است و سقف دارایی حقیقی روی ${targetGrowthPct}٪ تنظیم می‌شود.`,
    };
  }

  const targetGrowthPct = baseGoldPct;
  const targetFixedPct = 100 - targetGrowthPct;
  return {
    akhzaPct,
    cpiPct,
    realAkhzaPct,
    realRateRegime: 'NEUTRAL_REAL_RATE',
    targetGrowthPct,
    targetFixedPct,
    regimeLabelFa: `نرخ حقیقی نزدیک صفر (${realAkhzaPct >= 0 ? '+' : ''}${realAkhzaPct.toFixed(1)}٪) — استاندارد ${targetGrowthPct}/${targetFixedPct}`,
    guidanceFa:
      `اختلاف اخزا (${akhzaPct.toFixed(1)}٪) و تورم (${cpiPct.toFixed(1)}٪) در محدوده متعادل است؛ ساختار پایه ${targetGrowthPct}٪ طلا/رشدی و ${targetFixedPct}٪ درآمد ثابت حفظ می‌شود.`,
  };
}

/**
 * V30 Zero-Lookahead Live-Parity Allocation Compass:
 * Replaces lagged SCI CPI (20-30 day publication lag) with real-time observable
 * Free-Market USD Momentum (60D/90D annualized return) compared directly against Akhza yield.
 */
export function computeAkhzaDynamicUsdTarget(
  akhzaAnnualRateDecimal: number,
  usdAnnualizedMomentumDecimal: number,
  baseGoldPct: 60 | 80 = 80
): {
  akhzaPct: number;
  usdAnnualizedMomPct: number;
  spreadAkhzaMinusUsdPct: number;
  realRateRegime: RealRateRegime;
  targetGrowthPct: number;
  targetFixedPct: number;
  regimeLabelFa: string;
  guidanceFa: string;
} {
  const safeAkhza =
    Number.isFinite(akhzaAnnualRateDecimal) && akhzaAnnualRateDecimal > 0
      ? akhzaAnnualRateDecimal
      : 0.35;
  const safeUsdMom = Number.isFinite(usdAnnualizedMomentumDecimal)
    ? Math.max(-0.5, Math.min(2.5, usdAnnualizedMomentumDecimal))
    : 0.35;

  const akhzaPct = Number((safeAkhza * 100).toFixed(1));
  const usdAnnualizedMomPct = Number((safeUsdMom * 100).toFixed(1));
  const spreadAkhzaMinusUsdPct = Number((akhzaPct - usdAnnualizedMomPct).toFixed(1));

  if (spreadAkhzaMinusUsdPct >= 6.0) {
    const targetGrowthPct = Math.max(45, baseGoldPct - 15);
    const targetFixedPct = 100 - targetGrowthPct;
    return {
      akhzaPct,
      usdAnnualizedMomPct,
      spreadAkhzaMinusUsdPct,
      realRateRegime: 'POSITIVE_REAL_RATE',
      targetGrowthPct,
      targetFixedPct,
      regimeLabelFa: `برتری اخزا بر مومنتوم دلار (+${spreadAkhzaMinusUsdPct.toFixed(1)}٪) — حالت تدافعی ${targetGrowthPct}/${targetFixedPct}`,
      guidanceFa: `نرخ اخزا (${akhzaPct.toFixed(1)}٪) بالاتر از شتاب سالانه‌شده دلار آزاد (${usdAnnualizedMomPct.toFixed(1)}٪) است؛ پارک نقدینگی در اتاق انتظار اخزا بدون تاخیر آماری CPI انجام می‌شود.`,
    };
  }

  if (spreadAkhzaMinusUsdPct <= -8.0) {
    const targetGrowthPct = Math.min(85, baseGoldPct + (baseGoldPct >= 80 ? 5 : 10));
    const targetFixedPct = 100 - targetGrowthPct;
    return {
      akhzaPct,
      usdAnnualizedMomPct,
      spreadAkhzaMinusUsdPct,
      realRateRegime: 'DEEP_NEGATIVE_REAL_RATE',
      targetGrowthPct,
      targetFixedPct,
      regimeLabelFa: `رژیم تورمی دلاری (${spreadAkhzaMinusUsdPct.toFixed(1)}٪) — سپر دارایی حقیقی ${targetGrowthPct}/${targetFixedPct}`,
      guidanceFa: `شتاب سالانه‌شده دلار آزاد (${usdAnnualizedMomPct.toFixed(1)}٪) از نرخ اخزا (${akhzaPct.toFixed(1)}٪) پیشی گرفته است؛ اولویت با دارایی‌های دلاری و شمش طلا با وزن ${targetGrowthPct}٪ است.`,
    };
  }

  const targetGrowthPct = baseGoldPct;
  const targetFixedPct = 100 - targetGrowthPct;
  return {
    akhzaPct,
    usdAnnualizedMomPct,
    spreadAkhzaMinusUsdPct,
    realRateRegime: 'NEUTRAL_REAL_RATE',
    targetGrowthPct,
    targetFixedPct,
    regimeLabelFa: `تعادل اخزا و مومنتوم دلار (${spreadAkhzaMinusUsdPct >= 0 ? '+' : ''}${spreadAkhzaMinusUsdPct.toFixed(1)}٪) — استاندارد ${targetGrowthPct}/${targetFixedPct}`,
    guidanceFa: `نرخ اخزا (${akhzaPct.toFixed(1)}٪) و شتاب دلار آزاد (${usdAnnualizedMomPct.toFixed(1)}٪) در محدوده متعادل هستند؛ ترکیب پایه ${targetGrowthPct}/${targetFixedPct} حفظ می‌شود.`,
  };
}

export interface FixedIncomeComparisonRow extends FixedIncomeFundProfile {
  effectiveAnnualYieldPct: number;
  yieldSourceLabelFa: string;
  livePriceToman?: number;
  liveValueBillionToman?: number;
}

/**
 * Merges real CSV fixed-income yields (when uploaded) + live TSETMC liquidity + payout-type classification
 * so accumulating vs monthly-distributing Iranian fixed-income ETFs are never conflated.
 */
export function buildFixedIncomeComparisonRows(
  summary: FixedIncomeYieldSummary | undefined,
  quotes: MinimalQuoteForIntel[] = [],
  latestAkhzaDecimal = 0.385
): FixedIncomeComparisonRow[] {
  const baseMacroEtfPct = Math.max(20, Number(((latestAkhzaDecimal - 0.025) * 100).toFixed(1)));
  return IRAN_FIXED_INCOME_CATALOG.map((profile) => {
    const csvItem = summary?.items.find((x) => x.symbol === profile.symbol);
    const liveQ = quotes.find((q) => q.symbol === profile.symbol);
    // Important Iran anti-hallucination rule:
    // Only trust price-slope CSV yield for ACCUMULATING funds (distributing funds keep flat price ~1000 Toman!)
    const useCsvYield =
      profile.payoutType === 'ACCUMULATING' &&
      csvItem &&
      csvItem.annualizedYieldPct >= 15;
    const effectiveAnnualYieldPct = useCsvYield
      ? csvItem.annualizedYieldPct
      : Number(Math.max(profile.referenceApyPct, baseMacroEtfPct - (profile.payoutType === 'DISTRIBUTING' ? 0.7 : 0)).toFixed(1));
    const yieldSourceLabelFa = useCsvYield
      ? 'محاسبه‌شده از فایل واقعی قیمت'
      : profile.payoutType === 'DISTRIBUTING'
      ? 'برآورد سود مؤثر ماهانه (تعدیل‌شده تقسیم سود)'
      : 'مبنای نرخ بازار بدهی / اخزا';

    return {
      ...profile,
      effectiveAnnualYieldPct,
      yieldSourceLabelFa,
      livePriceToman: liveQ?.lastPriceToman,
      liveValueBillionToman: liveQ
        ? Number(((liveQ.valueRial || 0) / 10 / 1_000_000_000).toFixed(2))
        : undefined,
    };
  });
}

export interface MarketFlow5DSnapshot {
  date: string;
  jDate: string;
  /** Ratio of 5D avg traded value to 20D avg traded value (1.0 = normal, < 0.75 = liquidity drought) */
  liquidityRatio5v20: number;
  /** Normalized 5D aggregate retail net flow (-1 .. +1) across loaded tradeable symbols */
  netRetailFlowRatio5D: number;
  isLiquidityHealthy: boolean;
  statusLabelFa: string;
}

export interface LaplaceBpr3DInputDay {
  retailBuyVal: number;
  retailBuyCount: number;
  retailSellVal: number;
  retailSellCount: number;
}

export interface LaplaceBpr3DResult {
  /** Strictly positive 3-day Laplace-smoothed Buyer Power Ratio centered at 1.0, clamped to [0.2, 5.0] */
  rawBpr3D: number;
  /** Natural log of rawBpr3D — strictly for display/telemetry, NEVER used in entry gates */
  logBpr3D: number;
  hasValidOwn: boolean;
}

/**
 * V31.3 Laplace-Smoothed 3-Day Raw Buyer Power Ratio (`rawBpr3D`):
 * - Centered at 1.0 with `priorCnt = 3`, `priorVal = 3 * avgValPerHead`
 *   so zero-seller limit-up bars NEVER divide by raw `1` and explode to infinity.
 * - Strictly clamped to `[0.2, 5.0]`.
 * - Returns `logBpr3D = Math.log(rawBpr3D)` strictly for display/telemetry.
 */
export function computeLaplaceBpr3D(
  sumBuyVal3D: number,
  sumBuyCnt3D: number,
  sumSellVal3D: number,
  sumSellCnt3D: number,
  priorCnt = 3
): LaplaceBpr3DResult {
  const bVal = Number.isFinite(sumBuyVal3D) && sumBuyVal3D > 0 ? sumBuyVal3D : 0;
  const bCnt = Number.isFinite(sumBuyCnt3D) && sumBuyCnt3D > 0 ? sumBuyCnt3D : 0;
  const sVal = Number.isFinite(sumSellVal3D) && sumSellVal3D > 0 ? sumSellVal3D : 0;
  const sCnt = Number.isFinite(sumSellCnt3D) && sumSellCnt3D > 0 ? sumSellCnt3D : 0;

  const totalVal = bVal + sVal;
  const totalCnt = bCnt + sCnt;
  if (totalVal <= 0 || totalCnt <= 0) {
    return { rawBpr3D: 1.0, logBpr3D: 0.0, hasValidOwn: false };
  }

  const safePriorCnt = Number.isFinite(priorCnt) && priorCnt > 0 ? priorCnt : 3;
  const avgValPerHead = totalVal / totalCnt;
  const priorVal = safePriorCnt * avgValPerHead;

  const smoothBuyPerHead = (bVal + priorVal) / (bCnt + safePriorCnt);
  const smoothSellPerHead = (sVal + priorVal) / (sCnt + safePriorCnt);

  const rawRatio = smoothSellPerHead > 1e-9 ? smoothBuyPerHead / smoothSellPerHead : 1.0;
  const clampedRaw = Math.max(0.2, Math.min(5.0, Number.isFinite(rawRatio) ? rawRatio : 1.0));
  const rawBpr3D = Number(clampedRaw.toFixed(3));
  const logBpr3D = Number(Math.log(clampedRaw).toFixed(4));
  return { rawBpr3D, logBpr3D, hasValidOwn: true };
}

/**
 * Convenience overload for computing Laplace-smoothed `rawBpr3D` from up to 3 daily OWN records.
 */
export function computeLaplaceBpr3DFromDays(
  days: readonly LaplaceBpr3DInputDay[],
  priorCnt = 3
): LaplaceBpr3DResult {
  let sumBuyVal = 0;
  let sumBuyCnt = 0;
  let sumSellVal = 0;
  let sumSellCnt = 0;
  const start = Math.max(0, days.length - 3);
  for (let i = start; i < days.length; i++) {
    const d = days[i];
    if (!d) continue;
    sumBuyVal += Math.max(0, Number.isFinite(d.retailBuyVal) ? d.retailBuyVal : 0);
    sumBuyCnt += Math.max(0, Number.isFinite(d.retailBuyCount) ? d.retailBuyCount : 0);
    sumSellVal += Math.max(0, Number.isFinite(d.retailSellVal) ? d.retailSellVal : 0);
    sumSellCnt += Math.max(0, Number.isFinite(d.retailSellCount) ? d.retailSellCount : 0);
  }
  return computeLaplaceBpr3D(sumBuyVal, sumBuyCnt, sumSellVal, sumSellCnt, priorCnt);
}

/**
 * V31.3 Bug Fix 2 — Causal Chain-Linked Gold Benchmark Series Builder:
 * - Wires directly to valid daily `adjFinal` ratios of uploaded Gold ETFs
 *   (`عیار`, `کهربا`, `لوتوس`, `طلا`, etc.), prioritizing bullion-backed `عیار` + `کهربا`.
 * - Strictly guards against `NaN` / `0` on day 0 and mid-history IPOs so
 *   `goldCagrPct`, `gold100FinalEquity`, and `Passive 66/34` NEVER collapse to 0%.
 */
export function buildChainLinkedGoldBenchmarkSeries(
  dates: readonly string[],
  getAdjFinal: (symbol: string, date: string) => number | undefined,
  preferredBullionSymbols: readonly string[],
  fallbackGoldSymbols: readonly string[],
  compositeFallbackSymbol?: string
): {
  series: Float64Array;
  dailyReturns: Float64Array;
  initialPrice: number;
} {
  const n = dates.length;
  const series = new Float64Array(n);
  const dailyReturns = new Float64Array(n);
  if (n === 0) {
    return { series, dailyReturns, initialPrice: 10_000 };
  }

  const bullionSet = new Set(preferredBullionSymbols);
  const allFallback = Array.from(new Set([...preferredBullionSymbols, ...fallbackGoldSymbols]));
  const prevPxBySym: Record<string, number> = {};

  // Find a strictly positive, finite seed price on day 0 (or earliest available date if day 0 has missing quotes)
  let seedPrice = 0;
  for (let i = 0; i < n && seedPrice <= 0; i++) {
    const d = dates[i];
    for (const sym of allFallback) {
      const px = getAdjFinal(sym, d);
      if (px !== undefined && Number.isFinite(px) && px > 0) {
        seedPrice = px;
        break;
      }
    }
    if (seedPrice <= 0 && compositeFallbackSymbol) {
      const compPx = getAdjFinal(compositeFallbackSymbol, d);
      if (compPx !== undefined && Number.isFinite(compPx) && compPx > 0) {
        seedPrice = compPx;
      }
    }
  }
  let level = seedPrice > 0 ? seedPrice : 10_000;
  const initialPrice = level;

  for (let i = 0; i < n; i++) {
    const d = dates[i];
    if (i === 0) {
      for (const sym of allFallback) {
        const px = getAdjFinal(sym, d);
        if (px !== undefined && Number.isFinite(px) && px > 0) {
          prevPxBySym[sym] = px;
        }
      }
      if (compositeFallbackSymbol) {
        const compPx = getAdjFinal(compositeFallbackSymbol, d);
        if (compPx !== undefined && Number.isFinite(compPx) && compPx > 0) {
          prevPxBySym['__COMPOSITE__'] = compPx;
        }
      }
      series[0] = level;
      dailyReturns[0] = 0;
      continue;
    }

    let sumRet = 0;
    let cntRet = 0;

    // 1) Prioritize bullion-backed Gold ETFs (عیار + کهربا + گوهر)
    for (const sym of preferredBullionSymbols) {
      const px = getAdjFinal(sym, d);
      if (px !== undefined && Number.isFinite(px) && px > 0) {
        const prev = prevPxBySym[sym];
        if (prev && prev > 0) {
          const r = px / prev - 1;
          if (Number.isFinite(r) && Math.abs(r) < 0.25) {
            sumRet += r;
            cntRet++;
          }
        }
        prevPxBySym[sym] = px;
      }
    }

    // 2) Fallback to other uploaded Gold ETFs (لوتوس / طلا / ...) when bullion returns unavailable
    for (const sym of allFallback) {
      if (bullionSet.has(sym)) continue;
      const px = getAdjFinal(sym, d);
      if (px !== undefined && Number.isFinite(px) && px > 0) {
        const prev = prevPxBySym[sym];
        if (cntRet === 0 && prev && prev > 0) {
          const r = px / prev - 1;
          if (Number.isFinite(r) && Math.abs(r) < 0.25) {
            sumRet += r;
            cntRet++;
          }
        }
        prevPxBySym[sym] = px;
      }
    }

    // 3) Final fallback to composite symbol if provided
    if (compositeFallbackSymbol) {
      const compPx = getAdjFinal(compositeFallbackSymbol, d);
      if (compPx !== undefined && Number.isFinite(compPx) && compPx > 0) {
        const prevComp = prevPxBySym['__COMPOSITE__'];
        if (cntRet === 0 && prevComp && prevComp > 0) {
          const r = compPx / prevComp - 1;
          if (Number.isFinite(r) && Math.abs(r) < 0.25) {
            sumRet += r;
            cntRet++;
          }
        }
        prevPxBySym['__COMPOSITE__'] = compPx;
      }
    }

    const avgRet = cntRet > 0 ? sumRet / cntRet : 0;
    level = Math.max(1, level * (1 + avgRet));
    series[i] = level;
    dailyReturns[i] = avgRet;
  }

  return { series, dailyReturns, initialPrice };
}

/**
 * V31.4 Gold-Home Curated Quality Whitelist & Chronic Laggard Exclusion:
 * - 4 Deep Sector ETFs: پالایش, پتروآگاه, استیل, متال
 * - 5 Curated Export Leaders (ON by default when enableIndividualStocks = true): فملی, فولاد, نوری, شپدیس, شپنا
 * - Excluded Chronic Laggards: کگل, فخوز, زاگرس, مارون, شاراک, پتروداریوش
 */
export const V314_ELITE_SECTOR_ETFS: ReadonlySet<string> = new Set([
  'پالایش',
  'پتروآگاه',
  'استیل',
  'متال',
]);

export const V314_CURATED_EXPORT_LEADERS: ReadonlySet<string> = new Set([
  'فملی',
  'فولاد',
  'نوری',
  'شپدیس',
  'شپنا',
]);

export const V314_EXCLUDED_LAGGARDS: ReadonlySet<string> = new Set([
  'کگل',
  'فخوز',
  'زاگرس',
  'مارون',
  'شاراک',
  'پتروداریوش',
]);

export function isV314CuratedBourseSymbol(symbol: string): boolean {
  if (V314_EXCLUDED_LAGGARDS.has(symbol)) return false;
  return V314_ELITE_SECTOR_ETFS.has(symbol) || V314_CURATED_EXPORT_LEADERS.has(symbol);
}

/**
 * V31.4 Gold-Home Strictly Causal Relative-to-Gold Gate (`(assetPrice / goldPrice) < SMA90(assetPrice / goldPrice)`):
 * Uses ONLY observations `0..i` (zero look-ahead, zero `.slice()` allocations).
 * Returns a Uint8Array mask (`1` when asset is lagging Gold below its 90-session ratio SMA, `0` otherwise)
 * plus the causal ratio and SMA90 arrays for diagnostics/unit tests.
 */
export function computeAssetVsGoldSma90Lag(
  assetPrices: ArrayLike<number>,
  goldPrices: ArrayLike<number>,
  window = 90
): {
  ratio: Float64Array;
  sma90: Float64Array;
  isLagging: Uint8Array;
} {
  const n = Math.min(assetPrices.length, goldPrices.length);
  const ratio = new Float64Array(n);
  const sma90 = new Float64Array(n);
  const isLagging = new Uint8Array(n);
  if (n === 0) return { ratio, sma90, isLagging };

  const safeWindow = Math.max(2, Math.floor(window));
  const validRing = new Float64Array(n);
  let validCount = 0;
  let rollingSum = 0;
  let lastRatio = 0;
  let lastSma = 0;
  let lastLag = 0;

  for (let i = 0; i < n; i++) {
    const aPx = assetPrices[i];
    const gPx = goldPrices[i];
    if (Number.isFinite(aPx) && aPx > 0 && Number.isFinite(gPx) && gPx > 0) {
      const r = aPx / gPx;
      validRing[validCount] = r;
      rollingSum += r;
      if (validCount >= safeWindow) {
        rollingSum -= validRing[validCount - safeWindow];
      }
      validCount++;
      const denom = Math.min(validCount, safeWindow);
      const mean = rollingSum / denom;
      // Require at least 2 valid observations so day 0 never trivially lags its own ratio
      const lagging = validCount >= 2 && r < mean ? 1 : 0;
      ratio[i] = r;
      sma90[i] = mean;
      isLagging[i] = lagging;
      lastRatio = r;
      lastSma = mean;
      lastLag = lagging;
    } else if (validCount > 0) {
      ratio[i] = lastRatio;
      sma90[i] = lastSma;
      isLagging[i] = lastLag;
    }
  }

  return { ratio, sma90, isLagging };
}

/**
 * Banker Online V31.5 Gold-Arb Constants (Strictly Round & Locked, Zero Curve-Fitting)
 */
export const V315_GOLD_ARB_SYMBOLS: readonly string[] = [
  'عیار',
  'کهربا',
  'لوتوس',
  'طلا',
] as const;
export const V315_GOLD_ARB_SYMBOL_SET: ReadonlySet<string> = new Set(V315_GOLD_ARB_SYMBOLS);
export const V315_GOLD_ARB_MIN_SPREAD_PCT = 2.5;
export const V315_GOLD_ARB_COOLDOWN_DAYS = 10;
export const V315_GOLD_EXTREME_BLOWOFF_PCT = 18.0;

export interface CausalGoldEtfSeriesInput {
  symbol: string;
  adjFinal: ArrayLike<number>;
  /** Optional official redemption NAV series (in Toman) when NAV_*.csv is uploaded */
  nav?: ArrayLike<number>;
  /** Optional causal intrinsic USD-parity bubble proxy (%) used when NAV_*.csv is absent */
  intrinsicBubblePct?: ArrayLike<number>;
}

export interface CausalGoldBubbleMatrix {
  n: number;
  symbols: string[];
  /** Relative bubble spread >= 0 (%) for each Gold ETF on day i (strictly causal 0..i) */
  relBubblePctBySymbol: Record<string, Float64Array>;
  /** Absolute bubble (%) = exact (adjFinal/nav - 1)*100 if NAV available, else intrinsic proxy */
  absBubblePctBySymbol: Record<string, Float64Array>;
  /** 1 if exact NAV was available for symbol on day i, else 0 */
  hasExactNavBySymbol: Record<string, Uint8Array>;
  /** 1 ONLY when ALL active Gold ETFs simultaneously have absBubblePct >= +18.0% */
  allActiveGoldBlowoff18: Uint8Array;
}

/**
 * Computes exact median of the first `len` items in `src` using `scratch` (in-place insertion sort).
 * Strictly zero heap allocations and zero `.slice()` calls inside hot loops.
 */
function causalMedianInPlace(src: Float64Array, len: number, scratch: Float64Array): number {
  if (len <= 0) return 0;
  for (let k = 0; k < len; k++) {
    const val = src[k];
    let j = k - 1;
    while (j >= 0 && scratch[j] > val) {
      scratch[j + 1] = scratch[j];
      j--;
    }
    scratch[j + 1] = val;
  }
  const mid = len >> 1;
  return (len & 1) === 1 ? scratch[mid] : 0.5 * (scratch[mid - 1] + scratch[mid]);
}

/**
 * V31.5 Causal Relative Gold Bubble Estimator (`0..dateIdx`, Zero Look-Ahead, Zero `.slice()`):
 * - For each uploaded Gold ETF in `['عیار', 'کهربا', 'لوتوس', 'طلا']`:
 *   - If `NAV` is available on `dateIdx`: exact `bubblePct = (adjFinal / nav - 1) * 100`.
 *   - If `NAV` is not uploaded: causal normalized price `normP(t) = adjFinal(t) / anchor` (aligned on common start / active floor on IPO),
 *     daily bullion floor proxy = `min normP(t)` across active Gold ETFs on `dateIdx`,
 *     adjusted by rolling 120-day causal median spread (`0..dateIdx`) to yield `relBubblePct >= 0`.
 * - Flags `allActiveGoldBlowoff18[i] = 1` ONLY when ALL active Gold ETFs simultaneously have `bubblePct >= +18%`.
 */
export function computeCausalGoldEtfBubbleMatrix(
  n: number,
  inputs: readonly CausalGoldEtfSeriesInput[],
  medianWindow = 120
): CausalGoldBubbleMatrix {
  const filtered = inputs.filter((inp) => V315_GOLD_ARB_SYMBOL_SET.has(inp.symbol));
  const m = filtered.length;
  const symbols = filtered.map((inp) => inp.symbol);
  const relBubblePctBySymbol: Record<string, Float64Array> = {};
  const absBubblePctBySymbol: Record<string, Float64Array> = {};
  const hasExactNavBySymbol: Record<string, Uint8Array> = {};
  const allActiveGoldBlowoff18 = new Uint8Array(n);

  for (let s = 0; s < m; s++) {
    const sym = symbols[s];
    relBubblePctBySymbol[sym] = new Float64Array(n);
    absBubblePctBySymbol[sym] = new Float64Array(n);
    hasExactNavBySymbol[sym] = new Uint8Array(n);
  }
  if (n <= 0 || m === 0) {
    return {
      n,
      symbols,
      relBubblePctBySymbol,
      absBubblePctBySymbol,
      hasExactNavBySymbol,
      allActiveGoldBlowoff18,
    };
  }

  const safeWin = Math.max(20, Math.min(250, Math.floor(medianWindow)));
  const firstAnchor = new Float64Array(m);
  const spreadRings: Float64Array[] = [];
  const ringCounts = new Int32Array(m);
  const ringWriteIdx = new Int32Array(m);
  for (let s = 0; s < m; s++) {
    spreadRings.push(new Float64Array(safeWin));
  }

  const scratchSort = new Float64Array(safeWin);
  const dayNormP = new Float64Array(m);
  const dayActive = new Uint8Array(m);
  const dayExactNavBubble = new Float64Array(m);
  const dayHasNav = new Uint8Array(m);

  for (let i = 0; i < n; i++) {
    let activeCount = 0;
    let exactNavCount = 0;
    let minExistingNorm = Infinity;
    let minExactNavBubble = Infinity;

    // Pass 1: find active Gold ETFs & existing anchored floor
    for (let s = 0; s < m; s++) {
      const inp = filtered[s];
      const px = i < inp.adjFinal.length ? inp.adjFinal[i] : 0;
      if (Number.isFinite(px) && px > 0) {
        dayActive[s] = 1;
        activeCount++;
        if (firstAnchor[s] > 0) {
          const np = px / firstAnchor[s];
          dayNormP[s] = np;
          if (np < minExistingNorm) minExistingNorm = np;
        } else {
          dayNormP[s] = 0;
        }

        const navVal = inp.nav && i < inp.nav.length ? inp.nav[i] : 0;
        if (Number.isFinite(navVal) && navVal > 0) {
          const eb = ((px / navVal) - 1) * 100;
          if (Number.isFinite(eb) && Math.abs(eb) < 80) {
            dayHasNav[s] = 1;
            dayExactNavBubble[s] = eb;
            exactNavCount++;
            if (eb < minExactNavBubble) minExactNavBubble = eb;
          } else {
            dayHasNav[s] = 0;
            dayExactNavBubble[s] = 0;
          }
        } else {
          dayHasNav[s] = 0;
          dayExactNavBubble[s] = 0;
        }
      } else {
        dayActive[s] = 0;
        dayHasNav[s] = 0;
        dayNormP[s] = 0;
        dayExactNavBubble[s] = 0;
      }
    }

    if (activeCount === 0) continue;

    // Anchor newly active Gold ETFs seamlessly onto current causal floor (zero look-ahead)
    const alignFloor = Number.isFinite(minExistingNorm) && minExistingNorm > 0 ? minExistingNorm : 1.0;
    let floorNormP = Infinity;
    for (let s = 0; s < m; s++) {
      if (dayActive[s] === 0) continue;
      const px = filtered[s].adjFinal[i];
      if (firstAnchor[s] <= 0) {
        firstAnchor[s] = px / alignFloor;
        dayNormP[s] = alignFloor;
      }
      if (dayNormP[s] < floorNormP) floorNormP = dayNormP[s];
    }

    const allHaveExactNav = exactNavCount === activeCount;
    let allBlowoff18 = 1;

    // Pass 2: compute causal relBubblePct >= 0 & absBubblePct & universal >= +18% blow-off flag
    for (let s = 0; s < m; s++) {
      const sym = symbols[s];
      if (dayActive[s] === 0) continue;

      const rawSpreadPct =
        floorNormP > 0 ? Math.max(0, ((dayNormP[s] / floorNormP) - 1) * 100) : 0;

      // Update causal rolling 120-day ring buffer strictly using 0..i
      const priorCount = ringCounts[s];
      const baselineMedian =
        priorCount >= 20
          ? causalMedianInPlace(spreadRings[s], priorCount, scratchSort)
          : 0;

      spreadRings[s][ringWriteIdx[s]] = rawSpreadPct;
      ringWriteIdx[s] = (ringWriteIdx[s] + 1) % safeWin;
      if (ringCounts[s] < safeWin) ringCounts[s]++;

      const proxyRelBubble = Math.max(0, rawSpreadPct - baselineMedian);

      let relBubble: number;
      let absBubble: number;
      if (dayHasNav[s] === 1) {
        hasExactNavBySymbol[sym][i] = 1;
        absBubble = dayExactNavBubble[s];
        relBubble = allHaveExactNav
          ? Math.max(0, dayExactNavBubble[s] - minExactNavBubble)
          : proxyRelBubble;
      } else {
        hasExactNavBySymbol[sym][i] = 0;
        relBubble = proxyRelBubble;
        const intr =
          filtered[s].intrinsicBubblePct && i < filtered[s].intrinsicBubblePct!.length
            ? filtered[s].intrinsicBubblePct![i]
            : NaN;
        absBubble = Number.isFinite(intr) ? intr : proxyRelBubble;
      }

      relBubblePctBySymbol[sym][i] = Number(relBubble.toFixed(2));
      absBubblePctBySymbol[sym][i] = Number(absBubble.toFixed(2));
      if (absBubble < V315_GOLD_EXTREME_BLOWOFF_PCT) {
        allBlowoff18 = 0;
      }
    }

    allActiveGoldBlowoff18[i] = allBlowoff18;
  }

  return {
    n,
    symbols,
    relBubblePctBySymbol,
    absBubblePctBySymbol,
    hasExactNavBySymbol,
    allActiveGoldBlowoff18,
  };
}

export interface GoldArbCandidateSnapshot {
  symbol: string;
  priceToman: number;
  relBubblePct: number;
  absBubblePct: number;
  adtv20Toman: number;
  isLimitUpLocked: boolean;
  isLimitDownLocked: boolean;
  isHalted?: boolean;
}

export interface GoldBubbleArbitrageRecommendation {
  shouldSwitch: boolean;
  fromSymbol: string;
  toSymbol: string;
  fromRelBubblePct: number;
  toRelBubblePct: number;
  bubbleSpreadPct: number;
  /** Alias for bubbleSpreadPct for UI & Live Brokerage Planner ergonomics */
  spreadPct: number;
  fromAbsBubblePct: number;
  toAbsBubblePct: number;
  /** Estimated extra bullion-equivalent units gained (%) after ~0.50% round-trip Gold ETF commission */
  estimatedExtraGoldUnitsPct: number;
  maxCapacityToman: number;
  reasonFa: string;
  /** Alias for reasonFa */
  summaryFa: string;
  blockReasonFa?: string;
  /** Live peer bubble snapshot across all active Gold ETFs */
  candidates: GoldArbCandidateSnapshot[];
}

/**
 * Single Source of Truth Gold-to-Gold Arbitrage Switch Evaluator (100% Backtest-to-Live Parity):
 * Triggers a direct Gold-to-Gold switch whenever the held Gold ETF has `relBubblePct` at least
 * `+2.5%` higher than the lowest-bubble liquid non-limit-up Gold ETF in `['عیار', 'کهربا', 'لوتوس', 'طلا']`.
 */
export function evaluateGoldBubbleArbitrageOpportunity(params: {
  heldSymbol: string;
  candidates: readonly GoldArbCandidateSnapshot[];
  minSpreadPct?: number;
  minOrderFloorToman?: number;
  cooldownDaysRemaining?: number;
}): GoldBubbleArbitrageRecommendation | null {
  const minSpread = params.minSpreadPct ?? V315_GOLD_ARB_MIN_SPREAD_PCT;
  const minFloor = params.minOrderFloorToman ?? 100_000_000;
  const cooldownRem = Math.max(0, params.cooldownDaysRemaining ?? 0);

  const valid = params.candidates.filter(
    (c) => V315_GOLD_ARB_SYMBOL_SET.has(c.symbol) && c.priceToman > 0
  );
  if (valid.length < 2) return null;

  const held = valid.find((c) => c.symbol === params.heldSymbol);
  if (!held) return null;

  // Pick lowest-bubble liquid non-limit-up target (tie-break: bullion preference, then higher ADTV)
  const eligibleTargets = valid
    .filter(
      (c) =>
        c.symbol !== held.symbol &&
        !c.isLimitUpLocked &&
        !c.isHalted &&
        (c.adtv20Toman <= 0 || c.adtv20Toman * 0.1 >= minFloor)
    )
    .sort((a, b) => {
      if (Math.abs(a.relBubblePct - b.relBubblePct) > 0.05) {
        return a.relBubblePct - b.relBubblePct;
      }
      const aBull = GOLD_ETF_BACKING_STYLE[a.symbol]?.style === 'BULLION' ? 1 : 0;
      const bBull = GOLD_ETF_BACKING_STYLE[b.symbol]?.style === 'BULLION' ? 1 : 0;
      if (bBull !== aBull) return bBull - aBull;
      return b.adtv20Toman - a.adtv20Toman;
    });

  const target = eligibleTargets[0];
  if (!target) return null;

  const spreadPct = Number((held.relBubblePct - target.relBubblePct).toFixed(2));
  const estExtraUnitsPct = Number(Math.max(0, spreadPct - 0.5).toFixed(2));
  const sortedCandidates = [...valid].sort((a, b) => a.relBubblePct - b.relBubblePct);

  const heldCap = held.adtv20Toman > 0 ? held.adtv20Toman * 0.1 : Infinity;
  const targetCap = target.adtv20Toman > 0 ? target.adtv20Toman * 0.1 : Infinity;
  const maxCapacityToman = Number.isFinite(Math.min(heldCap, targetCap))
    ? Math.round(Math.min(heldCap, targetCap))
    : 0;

  if (spreadPct < minSpread) {
    const calmReason = `صندوق طلای فعلی («${held.symbol}») با شکاف حباب ${spreadPct.toFixed(1)}٪ (< +${minSpread.toFixed(1)}٪) نسبت به «${target.symbol}» در تعادل است — بدون نیاز به تعویض.`;
    return {
      shouldSwitch: false,
      fromSymbol: held.symbol,
      toSymbol: sortedCandidates[0]?.symbol ?? target.symbol,
      fromRelBubblePct: held.relBubblePct,
      toRelBubblePct: target.relBubblePct,
      bubbleSpreadPct: spreadPct,
      spreadPct,
      fromAbsBubblePct: held.absBubblePct,
      toAbsBubblePct: target.absBubblePct,
      estimatedExtraGoldUnitsPct: 0,
      maxCapacityToman,
      reasonFa: calmReason,
      summaryFa: calmReason,
      candidates: sortedCandidates,
    };
  }

  if (held.isLimitDownLocked || held.isHalted) {
    const lockedReason = `اختلاف حباب +${spreadPct.toFixed(1)}٪ میان «${held.symbol}» و «${target.symbol}» شناسایی شد اما نماد فعلی در صف فروش/متوقف است.`;
    return {
      shouldSwitch: false,
      fromSymbol: held.symbol,
      toSymbol: target.symbol,
      fromRelBubblePct: held.relBubblePct,
      toRelBubblePct: target.relBubblePct,
      bubbleSpreadPct: spreadPct,
      spreadPct,
      fromAbsBubblePct: held.absBubblePct,
      toAbsBubblePct: target.absBubblePct,
      estimatedExtraGoldUnitsPct: estExtraUnitsPct,
      maxCapacityToman,
      reasonFa: lockedReason,
      summaryFa: lockedReason,
      blockReasonFa: 'نماد طلای فعلی قفل صف فروش یا متوقف است.',
      candidates: sortedCandidates,
    };
  }

  if (cooldownRem > 0) {
    const cdReason = `اختلاف حباب +${spreadPct.toFixed(1)}٪ میان «${held.symbol}» و «${target.symbol}» در دوره کول‌داون ۱۰ روزه (${cooldownRem} روز باقی‌مانده).`;
    return {
      shouldSwitch: false,
      fromSymbol: held.symbol,
      toSymbol: target.symbol,
      fromRelBubblePct: held.relBubblePct,
      toRelBubblePct: target.relBubblePct,
      bubbleSpreadPct: spreadPct,
      spreadPct,
      fromAbsBubblePct: held.absBubblePct,
      toAbsBubblePct: target.absBubblePct,
      estimatedExtraGoldUnitsPct: estExtraUnitsPct,
      maxCapacityToman,
      reasonFa: cdReason,
      summaryFa: cdReason,
      blockReasonFa: `کول‌داون ۱۰ روزه آربیتراژ طلا فعال (${cooldownRem} روز باقی‌مانده).`,
      candidates: sortedCandidates,
    };
  }

  const switchReason = `آربیتراژ حباب طلا به طلا (V31.5): فروش «${held.symbol}» (حباب نسبی +${held.relBubblePct.toFixed(1)}٪) و خرید مستقیم «${target.symbol}» (حباب نسبی +${target.relBubblePct.toFixed(1)}٪ | اختلاف +${spreadPct.toFixed(1)}٪ ≥ +۲.۵٪) در T+1 بدون خروج به ریال.`;
  return {
    shouldSwitch: true,
    fromSymbol: held.symbol,
    toSymbol: target.symbol,
    fromRelBubblePct: held.relBubblePct,
    toRelBubblePct: target.relBubblePct,
    bubbleSpreadPct: spreadPct,
    spreadPct,
    fromAbsBubblePct: held.absBubblePct,
    toAbsBubblePct: target.absBubblePct,
    estimatedExtraGoldUnitsPct: estExtraUnitsPct,
    maxCapacityToman,
    reasonFa: switchReason,
    summaryFa: switchReason,
    candidates: sortedCandidates,
  };
}




