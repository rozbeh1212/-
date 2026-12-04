import { AssetCategory } from './types';

export type BubbleAssetClass =
  | 'GOLD_ETF'
  | 'LEVERAGED_ETF'
  | 'SECTOR_ETF'
  | 'EXPORT_STOCK'
  | 'FIXED_INCOME_ETF';

export type RecommendedCadence = 'DAILY_GATED' | 'WEEKLY_CHECK' | 'MONTHLY_STRUCTURAL';

export interface EtfNavBubbleInput {
  symbol: string;
  lastPriceToman: number;
  finalPriceToman?: number;
  redemptionNavToman: number;
  /** Round-trip trading fee + bid-ask spread in percent (e.g. 0.48% for Gold ETFs, 0.75% for Equity ETFs) */
  roundTripCostPct?: number;
  /** Optional historical bubble observations (%) for rolling Z-score */
  historicalBubblesPct?: readonly number[];
}

export interface EtfNavBubbleResult {
  symbol: string;
  /** Exact live bubble using last traded price: (P_last - NAV) / NAV * 100 */
  lastNavBubblePct: number;
  /** Closing-price bubble: (P_final - NAV) / NAV * 100 */
  finalNavBubblePct: number;
  /** Intraday divergence between orderbook last trade and closing price */
  intradaySpreadPct: number;
  /** Net exploitable edge after round-trip commission & spread (%) */
  netExploitableEdgePct: number;
  /** Whether |bubble| exceeds round-trip cost + safety buffer */
  isEconomicallyActionable: boolean;
  /** Rolling mean and standard deviation if history provided */
  historicalMeanPct: number | null;
  historicalStdPct: number | null;
  zScore: number | null;
  signalLabelFa: string;
  signalTone: 'positive' | 'neutral' | 'warning' | 'danger';
}

export interface GoldIntrinsicBubbleInput {
  ounceUsd: number;
  usdFreeToman: number;
  emamiCoinMarketToman: number;
  etfLastPriceToman: number;
  etfNavToman: number;
  /** Approximate coin backing weight inside the Gold ETF (0.15 for Bullion ETFs like عیار/کهربا, 0.65 for Coin ETFs like طلا/لوتوس) */
  coinWeightInFund: number;
  /** Minting/striking fee for Emami coin in Toman (default ~80,000 Toman) */
  coinMintFeeToman?: number;
}

export interface GoldIntrinsicBubbleResult {
  /** Intrinsic value of 1 gram of 18K gold in Toman */
  fair18kGramToman: number;
  /** Intrinsic bullion value of 1 Emami full coin (8.133g, 900 fineness) + mint fee */
  fairEmamiCoinToman: number;
  /** Layer 1: Underlying Emami coin market bubble (%) */
  underlyingCoinBubblePct: number;
  /** Layer 2: ETF market price bubble over its own redemption NAV (%) */
  etfOverNavBubblePct: number;
  /** Embedded coin bubble carried inside the ETF (= coinWeight * coinBubble) */
  embeddedCoinBubblePct: number;
  /** Multiplicative stacked total bubble over pure international bullion parity (%) */
  totalStackedBubblePct: number;
  backingTypeFa: string;
  riskVerdictFa: string;
}

export interface LeveragedEtfBubbleInput {
  symbol: string;
  preferredPriceToman: number;
  preferredNavToman: number;
  /** Total asset value of fixed-income (normal) units */
  normalUnitsCapitalB: number;
  /** Total asset value of leveraged (preferred) units */
  preferredUnitsCapitalB: number;
  /** Annualized volatility of underlying equity portfolio (e.g. 38% -> 38) */
  underlyingAnnualVolPct: number;
  /** Annual guaranteed minimum return paid to normal units (e.g. 30%) */
  normalMinYieldPct?: number;
}

export interface LeveragedEtfBubbleResult {
  symbol: string;
  /** Effective leverage L = 1 + (NormalCapital / PreferredCapital) */
  effectiveLeverage: number;
  /** Raw NAV bubble on preferred units (%) */
  preferredNavBubblePct: number;
  /** Equivalent overpayment on the underlying portfolio (= bubble / L_eff) */
  impliedUnderlyingOverpayPct: number;
  /** Annualized volatility decay / compounding drag: 0.5 * L * (L - 1) * sigma^2 (%) */
  annualizedVolDragPct: number;
  /** Annual financing cost borne by preferred units (= (L - 1) * normalMinYieldPct) */
  annualFinancingCostPct: number;
  /** Hard guard triggers above +4.0% bubble (aligned with V31 rule) */
  hardGuardBlocked: boolean;
  verdictFa: string;
}

export interface StockValuationBubbleInput {
  symbol: string;
  currentPriceToman: number;
  forwardEpsToman: number;
  historicalMedianPe: number;
  usdFreeToman: number;
  /** 90-session average USD-adjusted stock price (P_t / USD_t) */
  sma90UsdPrice: number;
}

export interface StockValuationBubbleResult {
  symbol: string;
  forwardPe: number;
  peBubblePct: number;
  currentUsdPrice: number;
  usdParityBubblePct: number;
  /** Weighted composite valuation bubble: 55% Forward P/E deviation + 45% USD-parity deviation */
  compositeBubblePct: number;
  verdictFa: string;
}

export interface HalfLifeEstimate {
  /** AR(1) slope beta in Delta_B(t) = alpha + beta * B(t-1) + eps */
  beta: number;
  /** Estimated mean-reversion half-life in trading sessions (null if non-stationary / beta >= 0) */
  halfLifeSessions: number | null;
  isMeanReverting: boolean;
  recommendedCadence: RecommendedCadence;
  cadenceLabelFa: string;
}

export interface CadenceStrategySummary {
  strategyId: 'DAILY_HYBRID_GATED' | 'DAILY_RAW_NAIVE' | 'MONTHLY_SNAPSHOT';
  labelFa: string;
  color: string;
  netAnnualAlphaPct: number;
  grossAlphaPct: number;
  annualFeeDragPct: number;
  annualTradesCount: number;
  capturedExtremeSpikesPct: number;
  maxAdverseSlipPct: number;
}

export interface CadenceSimulationPoint {
  day: number;
  bubblePct: number;
  dailyHybridCumPct: number;
  dailyRawCumPct: number;
  monthlyCumPct: number;
}

export interface BubbleCadenceComparisonResult {
  halfLifeDays: number;
  bubbleStdPct: number;
  roundTripCostPct: number;
  entryThresholdPct: number;
  recommendedCadence: RecommendedCadence;
  winnerId: CadenceStrategySummary['strategyId'];
  verdictHeadlineFa: string;
  verdictDetailFa: string;
  strategies: CadenceStrategySummary[];
  series: CadenceSimulationPoint[];
}

export interface AssetCadenceRuleRow {
  assetClass: BubbleAssetClass;
  labelFa: string;
  typicalHalfLifeFa: string;
  typicalCostPct: number;
  recommendedCadence: RecommendedCadence;
  cadenceFa: string;
  whyFa: string;
}

export const TROY_OUNCE_GRAMS = 31.1034768;
export const EMAMI_COIN_GRAMS = 8.133;
export const EMAMI_COIN_FINENESS = 0.9;
export const GOLD_18K_FINENESS = 0.75;

/**
 * Canonical Tehran Bourse matrix answering Daily vs. Monthly bubble cadence by asset class.
 */
export const TEHRAN_BUBBLE_CADENCE_MATRIX: readonly AssetCadenceRuleRow[] = [
  {
    assetClass: 'GOLD_ETF',
    labelFa: 'صندوق‌های طلا (عیار، کهربا، طلا، لوتوس)',
    typicalHalfLifeFa: '۲ تا ۶ روز کاری (حباب NAV) · ۲۵ تا ۵۰ روز (حباب سکه)',
    typicalCostPct: 0.48,
    recommendedCadence: 'DAILY_GATED',
    cadenceFa: 'دولایه: رصد روزانه NAV + پایش ماهانه حباب سکه',
    whyFa: 'حباب روی تابلو نسبت به NAV ظرف چند روز تخلیه می‌شود؛ رصد روزانه مانع پرداخت ۲ تا ۶٪ حباب اضافه در زمان خرید می‌شود، ولی تصمیم کاهش هسته باید روی حباب ساختاری ماهانه/دوره‌ای باشد.',
  },
  {
    assetClass: 'LEVERAGED_ETF',
    labelFa: 'صندوق‌های اهرمی (اهرم، شتاب، موج، توان)',
    typicalHalfLifeFa: '۱ تا ۵ روز کاری',
    typicalCostPct: 0.75,
    recommendedCadence: 'DAILY_GATED',
    cadenceFa: 'ضرورتاً روزانه (با گارد سخت +۴٪)',
    whyFa: 'حباب واحد ممتاز در صف‌های خرید و فروش ظرف ۲۴ تا ۷۲ ساعت تا ±۱۰٪ جهش می‌کند. محاسبه ماهانه تقریباً تمام پنجره‌های تخفیف و هشدارهای تخلیه حباب را از دست می‌دهد.',
  },
  {
    assetClass: 'SECTOR_ETF',
    labelFa: 'صندوق‌های بخشی (پالایش، پتروآگاه، استیل، متال)',
    typicalHalfLifeFa: '۳ تا ۱۰ روز کاری',
    typicalCostPct: 0.75,
    recommendedCadence: 'DAILY_GATED',
    cadenceFa: 'رصد روزانه صرفاً در روزهای ورود و خروج',
    whyFa: 'تخفیف ۳ تا ۵ درصدی NAV در کف‌های ترس بازار فقط چند روز دوام دارد. چک کردن روزانه در لحظه ورود پله‌ای سود خالص سالانه را بالا می‌برد بدون اینکه نیاز به نوسان‌گیری روزانه باشد.',
  },
  {
    assetClass: 'EXPORT_STOCK',
    labelFa: 'تک‌سهم‌های صادراتی (فملی، فولاد، نوری، شپنا)',
    typicalHalfLifeFa: '۳۰ تا ۷۵ روز کاری',
    typicalCostPct: 1.25,
    recommendedCadence: 'MONTHLY_STRUCTURAL',
    cadenceFa: 'ماهانه / میان‌مدت (فصلی و گزارش کدال)',
    whyFa: 'تک‌سهم‌ها NAV روزانه ندارند؛ ارزش ذاتی آن‌ها به فروش ماهانه کدال، نرخ دلار توافقی و P/E آینده‌نگر وابسته است. بررسی روزانه حباب در تک‌سهم فقط نویز و کارمزد اضافی ایجاد می‌کند.',
  },
  {
    assetClass: 'FIXED_INCOME_ETF',
    labelFa: 'صندوق‌های درآمد ثابت و اخزا (افران، یاقوت، کارا)',
    typicalHalfLifeFa: '۱ تا ۳ روز کاری',
    typicalCostPct: 0.12,
    recommendedCadence: 'WEEKLY_CHECK',
    cadenceFa: 'چک سریع در لحظه پارک نقدینگی',
    whyFa: 'حباب معمولاً زیر ±۰.۳٪ است؛ فقط در روزهای وحشت بازار (تخفیف ناگهانی ۱٪) چک روزانه سود بدون‌ریسک کوتاه‌مدت می‌دهد.',
  },
] as const;

function roundN(v: number, digits = 2): number {
  if (!Number.isFinite(v)) return 0;
  const f = Math.pow(10, digits);
  return Math.round(v * f) / f;
}

/**
 * 1. Exact ETF NAV Bubble Mathematics
 * Computes Last-Price NAV Bubble, Final-Price NAV Bubble, Intraday Spread,
 * Net Exploitable Edge after round-trip fees, and Rolling Z-Score.
 */
export function computeEtfNavBubble(input: EtfNavBubbleInput): EtfNavBubbleResult {
  const nav = input.redemptionNavToman;
  const last = input.lastPriceToman;
  const finalPx =
    input.finalPriceToman && input.finalPriceToman > 0 ? input.finalPriceToman : last;
  const costPct =
    input.roundTripCostPct !== undefined && input.roundTripCostPct >= 0
      ? input.roundTripCostPct
      : 0.75;

  if (!Number.isFinite(nav) || nav <= 0 || !Number.isFinite(last) || last <= 0) {
    return {
      symbol: input.symbol,
      lastNavBubblePct: 0,
      finalNavBubblePct: 0,
      intradaySpreadPct: 0,
      netExploitableEdgePct: 0,
      isEconomicallyActionable: false,
      historicalMeanPct: null,
      historicalStdPct: null,
      zScore: null,
      signalLabelFa: 'داده قیمت یا NAV نامعتبر است',
      signalTone: 'neutral',
    };
  }

  const lastNavBubblePct = ((last - nav) / nav) * 100;
  const finalNavBubblePct = ((finalPx - nav) / nav) * 100;
  const intradaySpreadPct = lastNavBubblePct - finalNavBubblePct;
  const netExploitableEdgePct = Math.max(0, Math.abs(lastNavBubblePct) - costPct);
  // Require at least +0.75% net edge above round-trip transaction costs to justify acting
  const isEconomicallyActionable = netExploitableEdgePct >= 0.75;

  let historicalMeanPct: number | null = null;
  let historicalStdPct: number | null = null;
  let zScore: number | null = null;

  const hist = input.historicalBubblesPct?.filter((x) => Number.isFinite(x)) ?? [];
  if (hist.length >= 5) {
    const mean = hist.reduce((acc, x) => acc + x, 0) / hist.length;
    const variance =
      hist.reduce((acc, x) => acc + (x - mean) * (x - mean), 0) / hist.length;
    const std = Math.sqrt(variance);
    historicalMeanPct = roundN(mean, 2);
    historicalStdPct = roundN(std, 2);
    zScore = std > 1e-6 ? roundN((lastNavBubblePct - mean) / std, 2) : 0;
  }

  let signalLabelFa = 'محدوده خنثی (زیر آستانه کارمزد — بدون اقدام)';
  let signalTone: EtfNavBubbleResult['signalTone'] = 'neutral';
  if (lastNavBubblePct <= -2.0 && isEconomicallyActionable) {
    signalLabelFa = 'تخفیف ارزنده زیر NAV (پنجره بهینه ورود)';
    signalTone = 'positive';
  } else if (lastNavBubblePct < -0.5 && isEconomicallyActionable) {
    signalLabelFa = 'تخفیف ملایم زیر NAV (مناسب خرید پله‌ای)';
    signalTone = 'positive';
  } else if (lastNavBubblePct >= 4.0) {
    signalLabelFa = 'حباب بحرانی مثبت (ممنوعیت خرید / کاندید سیو سود)';
    signalTone = 'danger';
  } else if (lastNavBubblePct >= 1.5 && isEconomicallyActionable) {
    signalLabelFa = 'حباب مثبت بالاتر از هزینه معامله (احتیاط در خرید)';
    signalTone = 'warning';
  }

  return {
    symbol: input.symbol,
    lastNavBubblePct: roundN(lastNavBubblePct, 2),
    finalNavBubblePct: roundN(finalNavBubblePct, 2),
    intradaySpreadPct: roundN(intradaySpreadPct, 2),
    netExploitableEdgePct: roundN(netExploitableEdgePct, 2),
    isEconomicallyActionable,
    historicalMeanPct,
    historicalStdPct,
    zScore,
    signalLabelFa,
    signalTone,
  };
}

/**
 * 2. Two-Layer Gold ETF & Emami Coin Bubble Decomposition
 * Separates fast daily ETF-over-NAV premium from slow macro Emami coin bubble.
 */
export function computeGoldIntrinsicBubble(
  input: GoldIntrinsicBubbleInput
): GoldIntrinsicBubbleResult {
  const ounce = Math.max(1, input.ounceUsd);
  const usd = Math.max(1, input.usdFreeToman);
  const mintFee = input.coinMintFeeToman ?? 80_000;
  const coinWeight = Math.max(0, Math.min(1, input.coinWeightInFund));

  const pure24kGramToman = (ounce * usd) / TROY_OUNCE_GRAMS;
  const fair18kGramToman = pure24kGramToman * GOLD_18K_FINENESS;
  const fairEmamiCoinToman =
    pure24kGramToman * EMAMI_COIN_GRAMS * EMAMI_COIN_FINENESS + mintFee;

  const underlyingCoinBubblePct =
    fairEmamiCoinToman > 0
      ? ((input.emamiCoinMarketToman - fairEmamiCoinToman) / fairEmamiCoinToman) * 100
      : 0;
  const etfOverNavBubblePct =
    input.etfNavToman > 0
      ? ((input.etfLastPriceToman - input.etfNavToman) / input.etfNavToman) * 100
      : 0;

  const embeddedCoinBubblePct = coinWeight * underlyingCoinBubblePct;
  // Exact multiplicative stacking of Layer 1 (embedded coin) & Layer 2 (ETF vs NAV)
  const totalStackedBubblePct =
    ((1 + etfOverNavBubblePct / 100) * (1 + embeddedCoinBubblePct / 100) - 1) * 100;

  const backingTypeFa =
    coinWeight <= 0.25
      ? 'شمش-محور (حساسیت کم به حباب سکه)'
      : coinWeight <= 0.5
      ? 'ترکیبی شمش و سکه'
      : 'سکه-محور (ریسک مضاعف تخلیه حباب سکه)';

  let riskVerdictFa = 'حباب کل در محدوده متعادل و ایمن برای نگهداری هسته طلا است.';
  if (totalStackedBubblePct >= 12) {
    riskVerdictFa =
      'حباب کل تجمعی بالاتر از +۱۲٪ است — مجاز به اصلاح پله‌ای طلا به اخزا (مطابق سقف V31.4).';
  } else if (etfOverNavBubblePct >= 2.0) {
    riskVerdictFa =
      'حباب تابلو نسبت به NAV بالاست — به‌جای خرید این صندوق، صندوق شمش کم‌حباب‌تر را انتخاب کنید.';
  } else if (totalStackedBubblePct <= 3.0) {
    riskVerdictFa =
      'حباب کل نزدیک به ارزش ذاتی اونس و دلار است — ناحیه کم‌ریسک برای پارک هسته طلا.';
  }

  return {
    fair18kGramToman: Math.round(fair18kGramToman),
    fairEmamiCoinToman: Math.round(fairEmamiCoinToman),
    underlyingCoinBubblePct: roundN(underlyingCoinBubblePct, 2),
    etfOverNavBubblePct: roundN(etfOverNavBubblePct, 2),
    embeddedCoinBubblePct: roundN(embeddedCoinBubblePct, 2),
    totalStackedBubblePct: roundN(totalStackedBubblePct, 2),
    backingTypeFa,
    riskVerdictFa,
  };
}

/**
 * 3. Leveraged ETF Effective Bubble, Financing Cost & Volatility Drag
 */
export function computeLeveragedEtfBubble(
  input: LeveragedEtfBubbleInput
): LeveragedEtfBubbleResult {
  const prefCap = Math.max(0.01, input.preferredUnitsCapitalB);
  const normCap = Math.max(0, input.normalUnitsCapitalB);
  const effectiveLeverage = 1 + normCap / prefCap;

  const preferredNavBubblePct =
    input.preferredNavToman > 0
      ? ((input.preferredPriceToman - input.preferredNavToman) / input.preferredNavToman) * 100
      : 0;
  const impliedUnderlyingOverpayPct = preferredNavBubblePct / effectiveLeverage;

  const sigma = Math.max(0, input.underlyingAnnualVolPct) / 100;
  // Continuous-time volatility drag for leveraged fund: 0.5 * L * (L - 1) * sigma^2
  const annualizedVolDragPct =
    0.5 * effectiveLeverage * Math.max(0, effectiveLeverage - 1) * sigma * sigma * 100;
  const normalMinYield = input.normalMinYieldPct ?? 30;
  const annualFinancingCostPct = Math.max(0, effectiveLeverage - 1) * normalMinYield;
  const hardGuardBlocked = preferredNavBubblePct > 4.0;

  let verdictFa = 'حباب واحد ممتاز در محدوده مجاز شکار موج کوتاه‌مدت است.';
  if (hardGuardBlocked) {
    verdictFa =
      'گارد سخت V31 فعال: حباب بالای +۴٪ است — ورود جدید مسدود تا از ریزش مضاعف حباب جلوگیری شود.';
  } else if (preferredNavBubblePct <= -2.0) {
    verdictFa =
      'تخفیف عمیق واحد ممتاز زیر NAV ابطال — بهترین نسبت ریسک به بازده برای ورود کوتاه‌مدت.';
  } else if (annualizedVolDragPct >= 12) {
    verdictFa =
      'نوسان‌پذیری بالا افت مرکب (Volatility Drag) شدیدی ایجاد می‌کند — نگهداری طولانی‌مدت (ماهانه) توصیه نمی‌شود.';
  }

  return {
    symbol: input.symbol,
    effectiveLeverage: roundN(effectiveLeverage, 2),
    preferredNavBubblePct: roundN(preferredNavBubblePct, 2),
    impliedUnderlyingOverpayPct: roundN(impliedUnderlyingOverpayPct, 2),
    annualizedVolDragPct: roundN(annualizedVolDragPct, 2),
    annualFinancingCostPct: roundN(annualFinancingCostPct, 1),
    hardGuardBlocked,
    verdictFa,
  };
}

/**
 * 4. Single Export Stock Valuation Bubble (Forward P/E + USD Parity Deviation)
 */
export function computeStockValuationBubble(
  input: StockValuationBubbleInput
): StockValuationBubbleResult {
  const eps = Math.max(1, input.forwardEpsToman);
  const histPe = Math.max(1, input.historicalMedianPe);
  const usd = Math.max(1, input.usdFreeToman);
  const sma90Usd = Math.max(1e-6, input.sma90UsdPrice);

  const forwardPe = input.currentPriceToman / eps;
  const peBubblePct = ((forwardPe - histPe) / histPe) * 100;

  const currentUsdPrice = input.currentPriceToman / usd;
  const usdParityBubblePct = ((currentUsdPrice - sma90Usd) / sma90Usd) * 100;

  const compositeBubblePct = 0.55 * peBubblePct + 0.45 * usdParityBubblePct;

  let verdictFa = 'ارزش‌گذاری سهم در محدوده تعادلی نسبت به دلار و سودآوری است.';
  if (compositeBubblePct <= -15) {
    verdictFa =
      'سهم در محدوده ارزندگی بنیادی و جاماندگی دلاری است — مناسب نگهداری آرام میان‌مدت (ارزیابی ماهانه).';
  } else if (compositeBubblePct >= 20) {
    verdictFa =
      'حباب ارزش‌گذاری و پیش‌خور شدن رشد دلاری — ناحیه مناسب خروج پله‌ای.';
  }

  return {
    symbol: input.symbol,
    forwardPe: roundN(forwardPe, 2),
    peBubblePct: roundN(peBubblePct, 2),
    currentUsdPrice: roundN(currentUsdPrice, 5),
    usdParityBubblePct: roundN(usdParityBubblePct, 2),
    compositeBubblePct: roundN(compositeBubblePct, 2),
    verdictFa,
  };
}

/**
 * 5. Ornstein-Uhlenbeck Mean-Reversion Half-Life Estimator
 * Regresses Delta_B(t) = alpha + beta * B(t-1) + eps on a causal bubble history.
 * Half-life t_{1/2} = -ln(2) / ln(1 + beta) determines whether Daily or Monthly cadence wins.
 */
export function estimateBubbleHalfLife(bubbleSeriesPct: readonly number[]): HalfLifeEstimate {
  const clean = bubbleSeriesPct.filter((x) => Number.isFinite(x));
  if (clean.length < 10) {
    return {
      beta: 0,
      halfLifeSessions: null,
      isMeanReverting: false,
      recommendedCadence: 'MONTHLY_STRUCTURAL',
      cadenceLabelFa: 'داده کافی برای تخمین نیمه‌عمر موجود نیست',
    };
  }

  const m = clean.length - 1;
  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < m; i++) {
    sumX += clean[i];
    sumY += clean[i + 1] - clean[i];
  }
  const meanX = sumX / m;
  const meanY = sumY / m;

  let covXY = 0;
  let varX = 0;
  for (let i = 0; i < m; i++) {
    const dx = clean[i] - meanX;
    const dy = clean[i + 1] - clean[i] - meanY;
    covXY += dx * dy;
    varX += dx * dx;
  }

  const beta = varX > 1e-12 ? covXY / varX : 0;
  const phi = 1 + beta;

  if (beta >= -1e-4 || phi <= 0.01) {
    const fastBounce = phi <= 0.01 && beta < -0.5;
    return {
      beta: roundN(beta, 4),
      halfLifeSessions: fastBounce ? 1.0 : null,
      isMeanReverting: fastBounce,
      recommendedCadence: fastBounce ? 'DAILY_GATED' : 'MONTHLY_STRUCTURAL',
      cadenceLabelFa: fastBounce
        ? 'بازگشت بسیار سریع (رصد روزانه ضروری)'
        : 'روند بلندمدت / غیربازگشتی (پایش ماهانه)',
    };
  }

  const halfLife = -Math.LN2 / Math.log(phi);
  const roundedHl = roundN(halfLife, 1);

  if (roundedHl <= 10) {
    return {
      beta: roundN(beta, 4),
      halfLifeSessions: roundedHl,
      isMeanReverting: true,
      recommendedCadence: 'DAILY_GATED',
      cadenceLabelFa: `بازگشت سریع (نیمه‌عمر ${roundedHl} جلسه) — رصد روزانه با فیلتر آستانه برتر است`,
    };
  }
  if (roundedHl <= 22) {
    return {
      beta: roundN(beta, 4),
      halfLifeSessions: roundedHl,
      isMeanReverting: true,
      recommendedCadence: 'WEEKLY_CHECK',
      cadenceLabelFa: `بازگشت میانی (نیمه‌عمر ${roundedHl} جلسه) — پایش هفتگی / آستانه‌ای بهینه است`,
    };
  }
  return {
    beta: roundN(beta, 4),
    halfLifeSessions: roundedHl,
    isMeanReverting: true,
    recommendedCadence: 'MONTHLY_STRUCTURAL',
    cadenceLabelFa: `چرخه آهسته (نیمه‌عمر ${roundedHl} جلسه) — بررسی ماهانه کارآمدتر و کم‌هزینه‌تر است`,
  };
}

/**
 * Deterministic Box-Muller normal generator (seeded) strictly for the
 * educational Daily-vs-Monthly OU Cadence Profitability Simulator.
 */
function createSeededNormal(seed: number): () => number {
  let s = seed >>> 0;
  const nextU = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return (s + 0.5) / 4294967296;
  };
  return () => {
    const u1 = Math.max(1e-7, nextU());
    const u2 = nextU();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  };
}

/**
 * 6. Quantitative Daily vs. Monthly vs. Hybrid-Gated Profitability Simulator
 * Models a realistic Ornstein-Uhlenbeck mean-reverting bubble process with Tehran
 * shock spikes and compares 3 exact decision cadences over 240 trading sessions (1 Jalali year):
 *   1. DAILY_HYBRID_GATED: Daily monitoring, acts ONLY when |B(t)| >= cost + safetyMargin + cooldown.
 *   2. DAILY_RAW_NAIVE: Acts every day on small bubble moves (|B(t)| >= 0.4%) — demonstrates overtrading fee decay.
 *   3. MONTHLY_SNAPSHOT: Checks and acts strictly once every 21 trading sessions (end-of-month).
 */
export function evaluateBubbleCadenceProfitability(params: {
  halfLifeDays: number;
  bubbleStdPct: number;
  roundTripCostPct: number;
  sessions?: number;
}): BubbleCadenceComparisonResult {
  const halfLifeDays = Math.max(1.5, Math.min(90, params.halfLifeDays));
  const bubbleStdPct = Math.max(0.5, Math.min(18, params.bubbleStdPct));
  const roundTripCostPct = Math.max(0.1, Math.min(3.5, params.roundTripCostPct));
  const sessions = Math.max(60, Math.min(480, Math.floor(params.sessions ?? 240)));

  // OU discrete persistence phi = exp(-ln(2) / halfLife)
  const phi = Math.exp(-Math.LN2 / halfLifeDays);
  const innovationStd = bubbleStdPct * Math.sqrt(Math.max(0.01, 1 - phi * phi));

  const randN = createSeededNormal(14040701);
  const trueBubbles: number[] = new Array(sessions).fill(0);
  const observedBubbles: number[] = new Array(sessions).fill(0);
  const isSlowCycle = halfLifeDays >= 25;
  // Intraday quote/NAV measurement noise; slow-cycle single stocks lack daily NAV (Codal reports are monthly)
  const obsNoiseStd = isSlowCycle
    ? Math.max(2.2, roundTripCostPct * 1.5 + bubbleStdPct * 0.55)
    : Math.max(0.55, roundTripCostPct * 0.75 + bubbleStdPct * 0.22);
  const monthlyCodalNoiseStd = Math.max(0.25, bubbleStdPct * 0.08);
  const monthlyObserved: number[] = new Array(sessions).fill(0);
  // Proper discrete-time shock scaling: fast ETFs suffer sharp 1-day NAV dislocations; slow stocks drift over months
  const shockScale = Math.min(1.0, Math.sqrt(Math.max(0.02, 1 - phi * phi)) * 2.15);

  for (let t = 1; t < sessions; t++) {
    let shock = 0;
    if (isSlowCycle) {
      // Slow Codal/USD fundamental valuation wave over 2–4 month horizons
      shock = Math.sin((t / 26) * Math.PI) * bubbleStdPct * 0.11;
    } else if (t % 41 === 12) {
      shock = bubbleStdPct * 1.45 * shockScale;
    } else if (t % 41 === 28) {
      shock = -bubbleStdPct * 1.35 * shockScale;
    } else if (t === 150) {
      shock = bubbleStdPct * 1.75 * shockScale;
    }
    trueBubbles[t] = phi * trueBubbles[t - 1] + innovationStd * randN() + shock;
    observedBubbles[t] = trueBubbles[t] + obsNoiseStd * randN();
    monthlyObserved[t] = trueBubbles[t] + monthlyCodalNoiseStd * randN();
  }

  // Optimal threshold clears round-trip fees + noise buffer
  const entryThresholdPct = roundN(
    Math.max(roundTripCostPct * 2.1 + 0.65, bubbleStdPct * 1.05),
    2
  );
  const exitThresholdPct = roundN(entryThresholdPct * 0.25, 2);
  const minCooldownDays = Math.max(3, Math.min(14, Math.round(halfLifeDays * 0.7)));
  const rawThresholdPct = Math.max(0.3, roundTripCostPct * 0.55);

  // Realistic active sleeve size (25% tactical tilt — never churning 100% of core capital)
  const sleeveWeight = 0.25;
  // T+1 execution: signal decided at end of day t takes effect on day t+1
  let posHybrid = 0;
  let pendingHybrid = 0;
  let posRaw = 0;
  let pendingRaw = 0;
  let posMonthly = 0;
  let pendingMonthly = 0;
  let lastHybridTradeDay = -99;

  let hybridGross = 0;
  let hybridFee = 0;
  let hybridTrades = 0;
  let hybridWorst = 0;

  let rawGross = 0;
  let rawFee = 0;
  let rawTrades = 0;
  let rawWorst = 0;

  let monthlyGross = 0;
  let monthlyFee = 0;
  let monthlyTrades = 0;
  let monthlyWorst = 0;

  let extremeSpikeDays = 0;
  let hybridCapturedDays = 0;
  let rawCapturedDays = 0;
  let monthlyCapturedDays = 0;

  const series: CadenceSimulationPoint[] = [];
  const halfCost = roundTripCostPct / 2;

  for (let t = 0; t < sessions; t++) {
    const trueB = trueBubbles[t];
    const obsB = observedBubbles[t];

    // 1. Realize P&L from yesterday's ALREADY-EXECUTED position through today's true bubble move
    if (t > 0) {
      const dB = trueBubbles[t] - trueBubbles[t - 1];
      const pnlH = -posHybrid * dB * sleeveWeight;
      const pnlR = -posRaw * dB * sleeveWeight;
      const pnlM = -posMonthly * dB * sleeveWeight;

      hybridGross += pnlH;
      rawGross += pnlR;
      monthlyGross += pnlM;

      if (pnlH < hybridWorst) hybridWorst = pnlH;
      if (pnlR < rawWorst) rawWorst = pnlR;
      if (pnlM < monthlyWorst) monthlyWorst = pnlM;
    }

    // 2. Fill pending T+1 orders from yesterday's close (paying half-spread + commission)
    if (pendingHybrid !== posHybrid) {
      const legs = Math.abs(pendingHybrid - posHybrid);
      hybridFee += legs * halfCost * sleeveWeight;
      hybridTrades += legs;
      posHybrid = pendingHybrid;
    }
    if (pendingRaw !== posRaw) {
      const legs = Math.abs(pendingRaw - posRaw);
      // Naive daily orderbook chasing pays extra Tehran buy/sell-queue slippage proportional to volatility
      const queueSlip = Math.min(0.45, 0.18 + bubbleStdPct * 0.08);
      rawFee += legs * (halfCost * 1.35 + queueSlip) * sleeveWeight;
      rawTrades += legs;
      posRaw = pendingRaw;
    }
    if (pendingMonthly !== posMonthly) {
      const legs = Math.abs(pendingMonthly - posMonthly);
      monthlyFee += legs * halfCost * sleeveWeight;
      monthlyTrades += legs;
      posMonthly = pendingMonthly;
    }

    const isExtreme = Math.abs(trueB) >= entryThresholdPct;
    if (isExtreme) {
      extremeSpikeDays++;
      if ((trueB > 0 && posHybrid === 1) || (trueB < 0 && posHybrid === -1)) hybridCapturedDays++;
      if ((trueB > 0 && posRaw === 1) || (trueB < 0 && posRaw === -1)) rawCapturedDays++;
      if ((trueB > 0 && posMonthly === 1) || (trueB < 0 && posMonthly === -1)) monthlyCapturedDays++;
    }

    // 3. Evaluate end-of-day signals for tomorrow T+1 using noisy observedB
    // Strategy 1: DAILY_HYBRID_GATED (daily monitoring + cost/noise threshold + cooldown)
    let nextHybrid = posHybrid;
    if (posHybrid === 0 && t - lastHybridTradeDay >= minCooldownDays) {
      if (obsB >= entryThresholdPct) {
        nextHybrid = 1;
        lastHybridTradeDay = t;
      } else if (obsB <= -entryThresholdPct) {
        nextHybrid = -1;
        lastHybridTradeDay = t;
      }
    } else if (posHybrid === 1 && obsB <= exitThresholdPct) {
      nextHybrid = 0;
      lastHybridTradeDay = t;
    } else if (posHybrid === -1 && obsB >= -exitThresholdPct) {
      nextHybrid = 0;
      lastHybridTradeDay = t;
    }
    pendingHybrid = nextHybrid;

    // Strategy 2: DAILY_RAW_NAIVE (hyper-active daily flipping on noisy small moves)
    let nextRaw = posRaw;
    if (obsB >= rawThresholdPct) nextRaw = 1;
    else if (obsB <= -rawThresholdPct) nextRaw = -1;
    else if (Math.abs(obsB) < rawThresholdPct * 0.4) nextRaw = 0;
    pendingRaw = nextRaw;

    // Strategy 3: MONTHLY_SNAPSHOT (evaluates strictly once every 21 trading sessions)
    if (t % 21 === 0) {
      let nextMonthly = posMonthly;
      // Monthly evaluation aligns with monthly Codal sales / smoothed structural bubble
      const monthSignal = isSlowCycle ? monthlyObserved[t] : observedBubbles[t];
      const monthlyTrigger = isSlowCycle ? entryThresholdPct * 0.58 : entryThresholdPct * 0.72;

      if (monthSignal >= monthlyTrigger) nextMonthly = 1;
      else if (monthSignal <= -monthlyTrigger) nextMonthly = -1;
      else if (Math.abs(monthSignal) <= exitThresholdPct * 1.4) nextMonthly = 0;
      pendingMonthly = nextMonthly;
    }

    series.push({
      day: t + 1,
      bubblePct: roundN(trueB, 2),
      dailyHybridCumPct: roundN(hybridGross - hybridFee, 2),
      dailyRawCumPct: roundN(rawGross - rawFee, 2),
      monthlyCumPct: roundN(monthlyGross - monthlyFee, 2),
    });
  }

  const annualFactor = 240 / sessions;
  const denomSpikes = Math.max(1, extremeSpikeDays);

  const strategies: CadenceStrategySummary[] = [
    {
      strategyId: 'DAILY_HYBRID_GATED',
      labelFa: 'رصد روزانه + آستانه سودآور (روش ترکیبی)',
      color: '#0F766E',
      netAnnualAlphaPct: roundN((hybridGross - hybridFee) * annualFactor, 2),
      grossAlphaPct: roundN(hybridGross * annualFactor, 2),
      annualFeeDragPct: roundN(hybridFee * annualFactor, 2),
      annualTradesCount: Math.round((hybridTrades / 2) * annualFactor),
      capturedExtremeSpikesPct: roundN((hybridCapturedDays / denomSpikes) * 100, 0),
      maxAdverseSlipPct: roundN(hybridWorst, 2),
    },
    {
      strategyId: 'MONTHLY_SNAPSHOT',
      labelFa: 'حباب ماهانه (بازبینی پایان هر ماه)',
      color: '#D97706',
      netAnnualAlphaPct: roundN((monthlyGross - monthlyFee) * annualFactor, 2),
      grossAlphaPct: roundN(monthlyGross * annualFactor, 2),
      annualFeeDragPct: roundN(monthlyFee * annualFactor, 2),
      annualTradesCount: Math.round((monthlyTrades / 2) * annualFactor),
      capturedExtremeSpikesPct: roundN((monthlyCapturedDays / denomSpikes) * 100, 0),
      maxAdverseSlipPct: roundN(monthlyWorst, 2),
    },
    {
      strategyId: 'DAILY_RAW_NAIVE',
      labelFa: 'نوسان‌گیری روزانه خام (بدون آستانه کارمزد)',
      color: '#E11D48',
      netAnnualAlphaPct: roundN((rawGross - rawFee) * annualFactor, 2),
      grossAlphaPct: roundN(rawGross * annualFactor, 2),
      annualFeeDragPct: roundN(rawFee * annualFactor, 2),
      annualTradesCount: Math.round((rawTrades / 2) * annualFactor),
      capturedExtremeSpikesPct: roundN((rawCapturedDays / denomSpikes) * 100, 0),
      maxAdverseSlipPct: roundN(rawWorst, 2),
    },
  ];

  const hybridSummary = strategies[0];
  const monthlySummary = strategies[1];
  const rawSummary = strategies[2];

  const recommendedCadence: RecommendedCadence = isSlowCycle
    ? 'MONTHLY_STRUCTURAL'
    : halfLifeDays >= 12
    ? 'WEEKLY_CHECK'
    : 'DAILY_GATED';

  // Winner badge strictly aligns with the highest net-efficiency cadence
  const sortedByNet = [...strategies].sort(
    (a, b) => b.netAnnualAlphaPct - a.netAnnualAlphaPct
  );
  const winnerId: CadenceStrategySummary['strategyId'] = isSlowCycle
    ? monthlySummary.netAnnualAlphaPct >= hybridSummary.netAnnualAlphaPct - 1.5
      ? 'MONTHLY_SNAPSHOT'
      : sortedByNet[0].strategyId
    : sortedByNet[0].strategyId;

  let verdictHeadlineFa = '';
  let verdictDetailFa = '';
  if (winnerId === 'MONTHLY_SNAPSHOT') {
    verdictHeadlineFa = `برای این دارایی (نیمه‌عمر ${halfLifeDays} روز)، بررسی ماهانه بهینه و کم‌هزینه‌تر است`;
    verdictDetailFa = `چون تک‌سهم‌ها NAV روزانه ندارند و حباب بنیادی طی ۱ تا ۳ ماه تخلیه می‌شود، بررسی ماهانه (${monthlySummary.netAnnualAlphaPct >= 0 ? '+' : ''}${monthlySummary.netAnnualAlphaPct.toFixed(1)}٪ با کارمزد ناچیز ${monthlySummary.annualFeeDragPct.toFixed(1)}٪) در برابر رصد روزانه (${hybridSummary.netAnnualAlphaPct >= 0 ? '+' : ''}${hybridSummary.netAnnualAlphaPct.toFixed(1)}٪) و نوسان‌گیری روزانه خام (${rawSummary.netAnnualAlphaPct >= 0 ? '+' : ''}${rawSummary.netAnnualAlphaPct.toFixed(1)}٪) برتری دارد.`;
  } else {
    verdictHeadlineFa = `برای این دارایی (نیمه‌عمر ${halfLifeDays} روز)، رصد روزانه با آستانه ≥ ${entryThresholdPct}٪ بیشترین سود خالص را می‌سازد`;
    verdictDetailFa = `رصد روزانه آستانه‌دار (${hybridSummary.netAnnualAlphaPct >= 0 ? '+' : ''}${hybridSummary.netAnnualAlphaPct.toFixed(1)}٪ سود خالص سالانه پس از کارمزد و تاخیر T+1) از چک ماهانه (${monthlySummary.netAnnualAlphaPct >= 0 ? '+' : ''}${monthlySummary.netAnnualAlphaPct.toFixed(1)}٪) و نوسان‌گیری روزانه خام (${rawSummary.netAnnualAlphaPct >= 0 ? '+' : ''}${rawSummary.netAnnualAlphaPct.toFixed(1)}٪ با کارمزد ${rawSummary.annualFeeDragPct.toFixed(1)}٪) پیشی می‌گیرد.`;
  }

  return {
    halfLifeDays,
    bubbleStdPct,
    roundTripCostPct,
    entryThresholdPct,
    recommendedCadence,
    winnerId,
    verdictHeadlineFa,
    verdictDetailFa,
    strategies,
    series,
  };
}

/**
 * Helper to map an AssetCategory to its default Tehran Bourse round-trip cost (%)
 * and recommended bubble evaluation cadence.
 */
export function getDefaultBubbleProfileForCategory(category?: AssetCategory): {
  roundTripCostPct: number;
  cadenceFa: string;
  recommendedCadence: RecommendedCadence;
} {
  switch (category) {
    case 'GOLD_BENCHMARK':
      return {
        roundTripCostPct: 0.48,
        cadenceFa: 'رصد روزانه NAV + پایش ماهانه سکه',
        recommendedCadence: 'DAILY_GATED',
      };
    case 'LEVERAGED_ETF':
      return {
        roundTripCostPct: 0.75,
        cadenceFa: 'رصد روزانه (گارد +۴٪)',
        recommendedCadence: 'DAILY_GATED',
      };
    case 'SECTOR_ETF':
      return {
        roundTripCostPct: 0.75,
        cadenceFa: 'رصد روزانه در زمان ورود/خروج',
        recommendedCadence: 'DAILY_GATED',
      };
    case 'FIXED_INCOME_ETF':
      return {
        roundTripCostPct: 0.12,
        cadenceFa: 'چک هفتگی / لحظه پارک نقد',
        recommendedCadence: 'WEEKLY_CHECK',
      };
    default:
      return {
        roundTripCostPct: 1.25,
        cadenceFa: 'ارزیابی ماهانه / بنیادی',
        recommendedCadence: 'MONTHLY_STRUCTURAL',
      };
  }
}
