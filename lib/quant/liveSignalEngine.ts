import { PrecomputedMarket } from './backtestEngine';
import { runPreExecutionSanityGuard } from './csvParser';
import { DEFAULT_GOLD_PRICE_TOMAN } from './persianFormat';
import { resolveVaultGoldValuesToman } from './pmsEngine';
import {
  calculateOrderCostBreakdown,
  OrderCostBreakdown,
  suggestSlippagePct,
} from './orderCostCalculator';
import {
  computeScientificPositionSizing,
  SizingBreakdown,
} from './positionSizing';
import { ENGINE_CONFIG, resolveAssetSpec } from './registry';
import { ALL_BACKTEST_SCENARIOS, ScenarioSpec } from './scenarioMatrix';
import {
  AssetCategory,
  DEFAULT_V31_CHECKBOXES,
  FeatureFlags,
  FixedIncomeYieldSummary,
  GoldEtfComparisonItem,
  QuantPackageMetadata,
  SanitizedBar,
  SanityCheckResult,
  UsdMetadata,
  V31Checkboxes,
  VaultState,
} from './types';
import { evaluateBankerV31Signals, V31SignalRecord } from './v31Engine';

function getLatestValidPrice(
  bars: SanitizedBar[] | undefined,
  fallback: number
): number {
  if (bars && bars.length > 0) {
    for (let i = bars.length - 1; i >= 0; i--) {
      const p = bars[i]?.adjFinal;
      if (Number.isFinite(p) && p > 0) return p;
    }
  }
  return Number.isFinite(fallback) && fallback > 0 ? fallback : 0;
}

export type LiveStrategyId =
  | 'v31_core'
  | 'v31_pessimistic_3pct_stress'
  | 'v31_brutal_5pct_stress'
  | 'v31_no_leveraged_sniper'
  | 'v31_with_single_stocks';

export interface StrategyCatalogItem {
  id: LiveStrategyId;
  codeKey: string;
  labelFa: string;
  isDefaultRecommended: boolean;
  descriptionFa: string;
  flags: FeatureFlags;
}

const DEFAULT_FALLBACK_FLAGS = ALL_BACKTEST_SCENARIOS[0].flags;

function findScenarioFlags(id: string): FeatureFlags {
  return ALL_BACKTEST_SCENARIOS.find((s) => s.id === id)?.flags ?? DEFAULT_FALLBACK_FLAGS;
}

export const EXECUTION_STRATEGY_CATALOG: StrategyCatalogItem[] = [
  {
    id: 'v31_core',
    codeKey: 'V31_CORE',
    labelFa: 'بنکدار آنلاین V31 استاندارد (۴ باکت ایزوله + تک‌تیرانداز اهرمی + ۵ آلارم مکانیکی)',
    isDefaultRecommended: true,
    descriptionFa:
      'استراتژی واحد و تاییدشده V31: هسته ۳۵٪ شمش طلای کم‌حباب + اتاق انتظار اخزا ۲۰٪+ + چرخش صندوق‌های بخشی/زعفران + باکت ۵–۱۰٪ تک‌تیرانداز اهرمی با گیت ۳گانه تخفیف NAV و اجرای قطعی T+1.',
    flags: findScenarioFlags('v31_core'),
  },
  {
    id: 'v31_pessimistic_3pct_stress',
    codeKey: 'V31_PESSIMISTIC_3PCT_STRESS',
    labelFa: 'V31 محافظه‌کار (استرس ۳٪ رفت‌وبرگشت + حاشیه ایمنی بالاتر)',
    isDefaultRecommended: false,
    descriptionFa:
      'اجرای همان موتور مکانیکی V31 تحت فرض سخت‌گیرانه ۱.۵٪ اصطکاک در هر سر معامله و کنترل ظرفیت ADTV 10%.',
    flags: findScenarioFlags('v31_pessimistic_3pct_stress'),
  },
  {
    id: 'v31_brutal_5pct_stress',
    codeKey: 'V31_BRUTAL_5PCT_STRESS',
    labelFa: 'V31 استرس خشن ۵٪ (سخت‌گیرانه‌ترین ممیزی اصطکاک)',
    isDefaultRecommended: false,
    descriptionFa:
      'ممیزی موتور V31 با ۲.۵٪ اصطکاک در هر سر معامله (۵٪ رفت‌وبرگشت روی همه سفارش‌ها و چرخش‌های طلا).',
    flags: findScenarioFlags('v31_brutal_5pct_stress'),
  },
  {
    id: 'v31_no_leveraged_sniper',
    codeKey: 'V31_NO_LEVERAGED_SNIPER',
    labelFa: 'V31 بدون باکت اهرمی (طلا + اخزا + صندوق‌های بخشی و زعفران)',
    isDefaultRecommended: false,
    descriptionFa:
      'حذف باکت ۵–۱۰٪ صندوق‌های اهرمی برای سرمایه‌گذاران با نوسان‌پذیری کمتر.',
    flags: findScenarioFlags('v31_no_leveraged_sniper'),
  },
  {
    id: 'v31_with_single_stocks',
    codeKey: 'V31_WITH_SINGLE_STOCKS',
    labelFa: 'V31 با تک‌سهم‌های صادراتی و پتروشیمی',
    isDefaultRecommended: false,
    descriptionFa:
      'فعال‌سازی تک‌سهم‌های دلاری و صادراتی در کنار صندوق‌های بخشی با حفظ قفل ۱۵ روزه مجمع و فیلتر صف.',
    flags: findScenarioFlags('v31_with_single_stocks'),
  },
];

export function getStrategyCatalogItem(id: string): StrategyCatalogItem {
  return (
    EXECUTION_STRATEGY_CATALOG.find((s) => s.id === id) ?? EXECUTION_STRATEGY_CATALOG[0]
  );
}

export type LiveSignalKind =
  | 'BUY'
  | 'SELL'
  | 'TAKE_PROFIT'
  | 'ANTI_ZOMBIE'
  | 'REBALANCE_60_40'
  | 'HOLD';

export interface OrderChunkPlan {
  chunkIndex: number;
  shares: number;
  estimatedValueToman: number;
}

export interface StrategicTrancheStep {
  stepNumber: number;
  kind: 'ENTRY' | 'EXIT';
  weightPct: number;
  status: 'DONE' | 'READY_NOW' | 'WAITING';
  labelFa: string;
  triggerConditionFa: string;
  estimatedValueToman: number;
}

export interface LiveSignalItem {
  id: string;
  symbol: string;
  nameFa: string;
  category: AssetCategory;
  signalType: LiveSignalKind;
  signalLabelFa: string;
  actionable: boolean;
  side: 'BUY' | 'SELL';
  tranche: number;
  maxTranches?: number;
  completedTranches?: number;
  nextTrancheTriggerFa?: string;
  tranchePlan?: StrategicTrancheStep[];
  costReceipt?: OrderCostBreakdown;
  sizingBreakdown?: SizingBreakdown;
  suggestedShares: number;
  suggestedPrice: number;
  suggestedValueToman: number;
  goldPct: number;
  vwma20: number;
  distanceToVwma20Pct: number;
  distanceToCeilingPct: number;
  iofi: number;
  goldRatioZ250: number;
  sma5AboveSma20By2Pct: boolean;
  limitFloorToman: number;
  limitCeilingToman: number;
  estimatedFeeToman: number;
  estimatedSlippageToman: number;
  orderChunks: OrderChunkPlan[];
  fundingSourceNote: string;
  reason: string;
  heldShares: number;
  unrealizedPnlPct: number;
  // Optional V31 enrichments
  v31ConfidencePct?: number;
  v31NavDiscountPct?: number;
  v31Tranche1Boosted?: boolean;
}

export interface LivePortfolioBalanceSummary {
  totalEquityToman: number;
  liveGoldPriceToman: number;
  totalGoldEquivalentUnits: number;
  goldShieldValue: number;
  goldParkValue: number;
  fixedHunterCash: number;
  lockedTrancheReserve: number;
  safeSkimVault: number;
  positionsMarketValue: number;
  pendingSettlementTotal: number;
  pendingDpsToman?: number;
  lockedBonusValueToman?: number;
  actualGoldParkPct: number;
  actualFixedPct: number;
  targetGoldPct: number;
  targetFixedPct: number;
  rebalanceDeltaToman: number;
}

export interface ShadowCompareRow {
  strategyId: LiveStrategyId;
  codeKey: string;
  labelFa: string;
  actionableCount: number;
  primarySignalsSummary: string;
  topSymbols: { symbol: string; signalType: LiveSignalKind; price: number }[];
}

export interface LiveCommandSnapshot {
  strategy: StrategyCatalogItem;
  sanity: SanityCheckResult;
  blockedByGuard: boolean;
  latestDate: string;
  latestJDate: string;
  portfolioBalance: LivePortfolioBalanceSummary;
  signals: LiveSignalItem[];
  shadowRows: ShadowCompareRow[];
  marketBreadthGoldPct: number;
  goldEtfComparisons: GoldEtfComparisonItem[];
  fixedIncomeYieldSummary: FixedIncomeYieldSummary;
  quantMetadata?: QuantPackageMetadata;
  usdMetadata?: UsdMetadata;
}

function buildOrderChunks(
  totalShares: number,
  priceToman: number,
  initialCapital: number
): OrderChunkPlan[] {
  if (totalShares <= 0 || priceToman <= 0) return [];
  const maxChunkValue = Math.max(priceToman, initialCapital * 0.08);
  const maxSharesPerChunk = Math.max(1, Math.floor(maxChunkValue / priceToman));
  const numChunks = Math.min(5, Math.max(1, Math.ceil(totalShares / maxSharesPerChunk)));
  if (numChunks <= 1) {
    return [
      {
        chunkIndex: 1,
        shares: totalShares,
        estimatedValueToman: Math.round(totalShares * priceToman),
      },
    ];
  }
  const chunks: OrderChunkPlan[] = [];
  let remaining = totalShares;
  const baseShares = Math.floor(totalShares / numChunks);
  for (let i = 0; i < numChunks; i++) {
    const qty = i === numChunks - 1 ? remaining : baseShares;
    remaining -= qty;
    if (qty > 0) {
      chunks.push({
        chunkIndex: i + 1,
        shares: qty,
        estimatedValueToman: Math.round(qty * priceToman),
      });
    }
  }
  return chunks;
}

function mapV31SignalToLiveItem(
  sig: V31SignalRecord,
  ctx: PrecomputedMarket,
  vault: VaultState,
  totalEquityToman: number
): LiveSignalItem {
  const bars = ctx.datasets[sig.symbol];
  const lastBar = bars?.[bars.length - 1];
  const snap = lastBar ? ctx.indicatorsBySymbol[sig.symbol]?.get(lastBar.date) : undefined;
  const pos = vault.positions[sig.symbol];
  const price = sig.priceToman > 0 ? sig.priceToman : lastBar?.adjFinal ?? 0;
  const vwma20 = snap?.vwma20 && snap.vwma20 > 0 ? snap.vwma20 : sig.ema8 > 0 ? sig.ema8 : price;
  const distVwmaPct = vwma20 > 0 ? ((price - vwma20) / vwma20) * 100 : 0;
  const distCeilingPct = snap ? snap.expectedProfitToGoldCeiling * 100 : Math.max(0, 85 - sig.thermometer);

  const isBuy = sig.actionType === 'BUY_TRANCHE' || sig.actionType === 'SNIPER_BUY';
  const isSell =
    sig.actionType === 'SELL_TRANCHE' ||
    sig.actionType === 'SNIPER_BUBBLE_EXIT' ||
    sig.actionType === 'TRIM_BUBBLE';
  const side: 'BUY' | 'SELL' = isSell ? 'SELL' : 'BUY';

  const signalType: LiveSignalKind = isBuy
    ? 'BUY'
    : sig.actionType === 'SNIPER_BUBBLE_EXIT' || sig.actionType === 'TRIM_BUBBLE'
    ? 'TAKE_PROFIT'
    : isSell
    ? 'SELL'
    : 'HOLD';

  const actionable = isBuy || isSell;
  const maxTranches = sig.bucket === 'LEVERAGED_SNIPER' ? 2 : 3;
  const completedTranches = Math.max(0, Math.min(maxTranches, sig.heldTranches));

  let suggestedShares = 0;
  if (isSell && pos && pos.shares > 0) {
    const sellFrac = sig.recommendedPctOfTarget > 0 ? Math.min(1, sig.recommendedPctOfTarget / 100) : 0.5;
    suggestedShares = Math.max(1, Math.min(pos.shares, Math.round(pos.shares * sellFrac)));
  } else if (price > 0) {
    suggestedShares = Math.max(0, Math.floor(sig.recommendedToman / price));
  }

  const gross = suggestedShares * price;
  const suggestedSlip = suggestSlippagePct({
    category: sig.category,
    remainingValueToman: gross,
  });
  const costReceipt = calculateOrderCostBreakdown({
    side,
    category: sig.category,
    shares: suggestedShares,
    priceToman: price,
    slippagePct: suggestedSlip,
    errorBufferPct: 0.5,
    brokerDiscountPct: vault.brokerDiscountPct ?? 0,
  });

  const sizingBreakdown = isBuy
    ? computeScientificPositionSizing({
        category: sig.category,
        liveTotalEquityToman: Math.max(totalEquityToman, vault.initialCapital),
        maxTranches,
        availableFundingToman: Math.max(vault.freeCash, sig.recommendedToman),
        bars,
      })
    : undefined;

  const limitBand = sig.category === 'STOCK' ? 0.05 : 0.1;
  const limitFloorToman = Math.max(1, Math.round(price * (1 - limitBand)));
  const limitCeilingToman = Math.max(1, Math.round(price * (1 + limitBand)));

  const t1Weight = sig.tranche1BoostApplied ? 45 : 35;
  const entryWeights = maxTranches === 2 ? [60, 40] : [t1Weight, 35, 100 - t1Weight - 35];
  const tranchePlan: StrategicTrancheStep[] = entryWeights.map((w, idx) => {
    const stepNo = idx + 1;
    const isDone = stepNo <= completedTranches;
    const isReady = isBuy && stepNo === sig.recommendedTranche;
    return {
      stepNumber: stepNo,
      kind: 'ENTRY',
      weightPct: w,
      status: isDone ? 'DONE' : isReady ? 'READY_NOW' : 'WAITING',
      labelFa: `پله ${stepNo} خرید (${w}٪${stepNo === 1 && sig.tranche1BoostApplied ? ' · تقویت اطمینان ≥۸۰٪' : ''})`,
      triggerConditionFa: isDone
        ? `اجرا شده · میانگین ${Math.round(pos?.avgCost ?? price).toLocaleString('en-US')} تومان`
        : isReady
        ? sig.commandFa
        : `تایمر ۳ تا ۵ روز معاملاتی و تایید دماسنج V31`,
      estimatedValueToman: Math.round(sig.recommendedToman || (totalEquityToman * 0.05)),
    };
  });

  if (pos && pos.shares > 0) {
    tranchePlan.push(
      {
        stepNumber: 1,
        kind: 'EXIT',
        weightPct: sig.bucket === 'LEVERAGED_SNIPER' ? 60 : 50,
        status: isSell ? 'READY_NOW' : 'WAITING',
        labelFa:
          sig.bucket === 'LEVERAGED_SNIPER'
            ? 'خروج نامتقارن ۱ (۶۰٪ در حباب +۷.۵٪)'
            : 'خروج پله ۱ (۵۰٪ در دماسنج سقف)',
        triggerConditionFa:
          sig.bucket === 'LEVERAGED_SNIPER'
            ? 'حباب P/NAV اهرمی ≥ +۷.۵٪'
            : 'دماسنج > ۸۰ یا هشدار حباب NAV',
        estimatedValueToman: Math.round(pos.shares * (sig.bucket === 'LEVERAGED_SNIPER' ? 0.6 : 0.5) * price),
      },
      {
        stepNumber: 2,
        kind: 'EXIT',
        weightPct: sig.bucket === 'LEVERAGED_SNIPER' ? 40 : 50,
        status: 'WAITING',
        labelFa:
          sig.bucket === 'LEVERAGED_SNIPER'
            ? 'خروج نامتقارن ۲ (۴۰٪ در حباب +۱۱٪ یا استاپ ۷٪)'
            : 'خروج پله ۲ (تخلیه کامل به اتاق انتظار اخزا)',
        triggerConditionFa:
          sig.bucket === 'LEVERAGED_SNIPER'
            ? 'حباب P/NAV ≥ +۱۱٪ یا افت ۷٪ از قله / شکست EMA-8'
            : 'دماسنج > ۸۵ و افت مومنتوم',
        estimatedValueToman: Math.round(pos.shares * (sig.bucket === 'LEVERAGED_SNIPER' ? 0.4 : 0.5) * price),
      }
    );
  }

  const unrealizedPnlPct =
    pos && pos.avgCost > 0 && price > 0 ? (price / pos.avgCost - 1) * 100 : 0;

  return {
    id: `V31-SIG-${sig.symbol}`,
    symbol: sig.symbol,
    nameFa: sig.nameFa,
    category: sig.category,
    signalType,
    signalLabelFa: sig.commandFa,
    actionable,
    side,
    tranche: Math.max(1, sig.recommendedTranche),
    maxTranches,
    completedTranches,
    nextTrancheTriggerFa: sig.blockReasonFa ?? sig.rationaleFa,
    tranchePlan,
    costReceipt,
    sizingBreakdown,
    suggestedShares,
    suggestedPrice: price,
    suggestedValueToman: Math.round(gross),
    goldPct: sig.thermometer,
    vwma20,
    distanceToVwma20Pct: distVwmaPct,
    distanceToCeilingPct: distCeilingPct,
    iofi: sig.iofi5dPct / 100,
    goldRatioZ250: snap?.goldRatioZ250 ?? 0,
    sma5AboveSma20By2Pct: Boolean(snap && snap.goldRatioSma5 > snap.goldRatioSma20 * 1.02),
    limitFloorToman,
    limitCeilingToman,
    estimatedFeeToman: costReceipt.commissionToman,
    estimatedSlippageToman: costReceipt.slippageToman,
    orderChunks: buildOrderChunks(suggestedShares, price, vault.initialCapital),
    fundingSourceNote: isSell
      ? 'خروج پله‌ای و انتقال وجه پس از تسویه T+1/T+2 به اتاق انتظار اخزا (باکت ۲)'
      : vault.freeCash >= costReceipt.worstCaseNetToman
      ? `تأمین از اتاق انتظار اخزا (باکت ۲) · اطمینان مکانیکی ${sig.confidencePct.toFixed(0)}٪`
      : 'موجودی نقد اخزا برای کل سفارش محدود است؛ اندازه پله را در میز اجرا تطبیق دهید.',
    reason: sig.blockReasonFa ? `${sig.blockReasonFa} · ${sig.rationaleFa}` : sig.rationaleFa,
    heldShares: sig.heldShares,
    unrealizedPnlPct,
    v31ConfidencePct: sig.confidencePct,
    v31NavDiscountPct: sig.navDiscountPct,
    v31Tranche1Boosted: sig.tranche1BoostApplied,
  };
}

/**
 * Pure, stateless calculation of live portfolio summary & V31 signals.
 * Calls the SINGLE SOURCE OF TRUTH `evaluateBankerV31Signals` at `dateIdx = lastAvailableIdx`.
 */
export function evaluateLiveStrategySignals(
  ctx: PrecomputedMarket,
  vaultReadOnly: VaultState,
  strategyId: LiveStrategyId = 'v31_core',
  checkboxOverride?: V31Checkboxes
): {
  strategy: StrategyCatalogItem;
  sanity: SanityCheckResult;
  blockedByGuard: boolean;
  latestDate: string;
  latestJDate: string;
  marketBreadthGoldPct: number;
  portfolioBalance: LivePortfolioBalanceSummary;
  signals: LiveSignalItem[];
} {
  const strategy = getStrategyCatalogItem(strategyId);
  const sanity = runPreExecutionSanityGuard(ctx.datasets);

  const goldSym = ctx.goldBenchmarkSymbol ?? 'عیار';
  const primaryLoadedGold = ctx.loadedGoldEtfs?.[0] ?? 'عیار';
  const goldBars =
    ctx.datasets[goldSym] ??
    ctx.datasets[primaryLoadedGold] ??
    ctx.datasets['عیار'] ??
    ctx.datasets['کهربا'] ??
    ctx.datasets['لوتوس'];
  const fallbackGoldPrice = ctx.goldEtfComparisons?.[0]?.latestPriceToman ?? DEFAULT_GOLD_PRICE_TOMAN;
  const liveGoldPriceToman = getLatestValidPrice(goldBars, fallbackGoldPrice);

  const pendingSettlementTotal = (vaultReadOnly.pendingSettlements ?? [])
    .filter((s) => s.status === 'PENDING_T1')
    .reduce((acc, s) => acc + Math.max(0, s.netToReallocate) + Math.max(0, s.skimAmount), 0);

  let positionsMarketValue = 0;
  for (const pos of Object.values(vaultReadOnly.positions)) {
    const bars = ctx.datasets[pos.symbol];
    const lastP = getLatestValidPrice(bars, pos.avgCost);
    positionsMarketValue += pos.shares * lastP;
  }

  let lockedBonusValueToman = 0;
  for (const ca of vaultReadOnly.corporateActions ?? []) {
    if (ca.type === 'BONUS_SHARES' && ca.status === 'PENDING' && (ca.bonusShares ?? 0) > 0) {
      const bars = ctx.datasets[ca.symbol];
      const lastP = getLatestValidPrice(bars, vaultReadOnly.positions[ca.symbol]?.avgCost ?? 0);
      lockedBonusValueToman += (ca.bonusShares ?? 0) * lastP;
    }
  }
  const pendingDpsToman =
    (vaultReadOnly.corporateActions ?? [])
      .filter((ca) => ca.type === 'DPS_DECLARED' && ca.status === 'PENDING')
      .reduce((acc, ca) => acc + Math.max(0, ca.expectedCashToman ?? 0), 0) +
    (vaultReadOnly.dpsReceivables ?? []).reduce((acc, d) => acc + Math.max(0, d.amount), 0);

  const {
    goldShieldValueToman: goldShieldValue,
    goldParkValueToman: goldParkValue,
  } = resolveVaultGoldValuesToman(vaultReadOnly, liveGoldPriceToman);

  const totalEquityToman =
    vaultReadOnly.freeCash +
    vaultReadOnly.lockedTrancheReserve +
    vaultReadOnly.safeSkimVault +
    goldShieldValue +
    goldParkValue +
    positionsMarketValue +
    lockedBonusValueToman +
    pendingDpsToman +
    pendingSettlementTotal;

  const activeGoldBucket =
    goldParkValue > 0 ? goldParkValue : Math.max(0, goldShieldValue);
  const parkTotal = activeGoldBucket + vaultReadOnly.freeCash + vaultReadOnly.lockedTrancheReserve;
  const actualGoldParkPct = parkTotal > 0 ? (activeGoldBucket / parkTotal) * 100 : 60;
  const actualFixedPct = parkTotal > 0 ? 100 - actualGoldParkPct : 40;
  // V31 Core Gold Anchor target is 35% of total equity (or 60% of defensive park)
  const targetGoldValue = parkTotal * 0.6;
  const rebalanceDeltaToman = targetGoldValue - activeGoldBucket;

  const portfolioBalance: LivePortfolioBalanceSummary = {
    totalEquityToman,
    liveGoldPriceToman,
    totalGoldEquivalentUnits:
      liveGoldPriceToman > 0 ? totalEquityToman / liveGoldPriceToman : 0,
    goldShieldValue,
    goldParkValue,
    fixedHunterCash: vaultReadOnly.freeCash,
    lockedTrancheReserve: vaultReadOnly.lockedTrancheReserve,
    safeSkimVault: vaultReadOnly.safeSkimVault,
    positionsMarketValue,
    pendingSettlementTotal,
    pendingDpsToman,
    lockedBonusValueToman,
    actualGoldParkPct,
    actualFixedPct,
    targetGoldPct: 60,
    targetFixedPct: 40,
    rebalanceDeltaToman,
  };

  const lastCalendar = ctx.calendar[ctx.calendar.length - 1] ?? {
    date: vaultReadOnly.lastAccrualDate,
    jDate: '—',
    jYear: 1405,
    jMonth: 1,
    jDay: 1,
  };
  const lastDateBreadth = ctx.marketBreadthGoldPctByDate?.get(lastCalendar.date) ?? 0.5;

  if (!sanity.passed || ctx.calendar.length === 0 || !ctx.goldBenchmarkSymbol) {
    return {
      strategy,
      sanity: !sanity.passed
        ? sanity
        : {
            ...sanity,
            passed: false,
            errors: [
              ctx.blockedReason ??
                'فایل واقعی شاخص طلا (عیار، کهربا، لوتوس یا طلا) برای صدور سیگنال V31 بارگذاری نشده است.',
              ...sanity.errors,
            ],
          },
      blockedByGuard: true,
      latestDate: lastCalendar.date,
      latestJDate: lastCalendar.jDate,
      marketBreadthGoldPct: lastDateBreadth * 100,
      portfolioBalance,
      signals: [],
    };
  }

  const effectiveCheckboxes: V31Checkboxes = {
    ...DEFAULT_V31_CHECKBOXES,
    ...(strategy.flags.v31Checkboxes ?? {}),
    ...(checkboxOverride ?? {}),
  };

  const v31Eval = evaluateBankerV31Signals(
    ctx,
    ctx.calendar.length - 1,
    effectiveCheckboxes,
    {
      vault: vaultReadOnly,
      totalEquityOverride: Math.max(totalEquityToman, ENGINE_CONFIG.BASE_CAPITAL_TOMAN),
    }
  );

  const signals: LiveSignalItem[] = v31Eval.signals.map((s) =>
    mapV31SignalToLiveItem(s, ctx, vaultReadOnly, totalEquityToman)
  );

  const priorityWeight: Record<LiveSignalKind, number> = {
    ANTI_ZOMBIE: 0,
    TAKE_PROFIT: 1,
    SELL: 2,
    BUY: 3,
    REBALANCE_60_40: 4,
    HOLD: 5,
  };
  signals.sort((a, b) => {
    const pDiff = priorityWeight[a.signalType] - priorityWeight[b.signalType];
    if (pDiff !== 0) return pDiff;
    return (b.v31ConfidencePct ?? 0) - (a.v31ConfidencePct ?? 0);
  });

  return {
    strategy,
    sanity,
    blockedByGuard: v31Eval.blocked,
    latestDate: v31Eval.date || lastCalendar.date,
    latestJDate: v31Eval.jDate || lastCalendar.jDate,
    marketBreadthGoldPct: lastDateBreadth * 100,
    portfolioBalance,
    signals,
  };
}

export function buildLiveCommandSnapshot(
  ctx: PrecomputedMarket,
  vaultReadOnly: VaultState,
  activeStrategyId: LiveStrategyId = 'v31_core',
  checkboxOverride?: V31Checkboxes
): LiveCommandSnapshot {
  const mainEval = evaluateLiveStrategySignals(
    ctx,
    vaultReadOnly,
    activeStrategyId,
    checkboxOverride
  );

  const shadowCandidateIds: LiveStrategyId[] = EXECUTION_STRATEGY_CATALOG.filter(
    (s) => s.id !== activeStrategyId
  )
    .slice(0, 4)
    .map((s) => s.id);

  const shadowRows: ShadowCompareRow[] = shadowCandidateIds.map((id) => {
    const item = getStrategyCatalogItem(id);
    const res = evaluateLiveStrategySignals(ctx, vaultReadOnly, id);
    const actionable = res.signals.filter((s) => s.actionable);
    const topSymbols = actionable.slice(0, 3).map((s) => ({
      symbol: s.symbol,
      signalType: s.signalType,
      price: s.suggestedPrice,
    }));
    const summary = res.blockedByGuard
      ? 'در انتظار دیتای واقعی طلا برای ارزیابی V31'
      : actionable.length === 0
      ? 'بدون سیگنال فعال (حفظ هسته طلا و اتاق انتظار اخزا)'
      : actionable
          .slice(0, 3)
          .map((s) => `${s.side === 'BUY' ? 'خرید' : 'فروش'} ${s.symbol}`)
          .join(' · ');

    return {
      strategyId: item.id,
      codeKey: item.codeKey,
      labelFa: item.labelFa,
      actionableCount: actionable.length,
      primarySignalsSummary: summary,
      topSymbols,
    };
  });

  return {
    ...mainEval,
    shadowRows,
    goldEtfComparisons: ctx.goldEtfComparisons ?? [],
    fixedIncomeYieldSummary: ctx.fixedIncomeYieldSummary ?? {
      source: 'REAL_MACRO_LOOKUP',
      effectiveAnnualRatePct: 35.5,
      loadedSymbols: [],
      items: [],
    },
    quantMetadata: ctx.quantMetadata,
    usdMetadata: ctx.usdMetadata,
  };
}

export function getScenarioSpecForStrategy(id: LiveStrategyId): ScenarioSpec | undefined {
  return ALL_BACKTEST_SCENARIOS.find((s) => s.id === id);
}
