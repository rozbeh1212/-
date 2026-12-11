import { computeBubbleRemovedGold, computeCausalIndicators } from './indicators';
import {
  backfillBoardScaleMetadata,
  resolveCanonicalSymbol,
  runPreExecutionSanityGuard,
} from './csvParser';
import {
  buildChainLinkedGoldBenchmarkSeries,
  computeAkhzaDynamic6040Target,
  evaluateFxGapMacroSignal,
  evaluateGoldBubbleArbitrageOpportunity,
  GOLD_ETF_BACKING_STYLE,
  LEVERAGED_BUBBLE_HARD_GUARD_PCT,
  MarketFlow5DSnapshot,
} from './iranMarketIntel';
export {
  buildChainLinkedGoldBenchmarkSeries,
  computeAssetVsGoldSma90Lag,
  computeCausalGoldEtfBubbleMatrix,
  computeLaplaceBpr3D,
  computeLaplaceBpr3DFromDays,
  evaluateGoldBubbleArbitrageOpportunity,
  isV314CuratedBourseSymbol,
  V314_CURATED_EXPORT_LEADERS,
  V314_ELITE_SECTOR_ETFS,
  V314_EXCLUDED_LAGGARDS,
  V315_GOLD_ARB_COOLDOWN_DAYS,
  V315_GOLD_ARB_MIN_SPREAD_PCT,
  V315_GOLD_ARB_SYMBOL_SET,
  V315_GOLD_ARB_SYMBOLS,
  V315_GOLD_EXTREME_BLOWOFF_PCT,
} from './iranMarketIntel';
export type {
  CausalGoldBubbleMatrix,
  CausalGoldEtfSeriesInput,
  GoldArbCandidateSnapshot,
  GoldBubbleArbitrageRecommendation,
  LaplaceBpr3DInputDay,
  LaplaceBpr3DResult,
} from './iranMarketIntel';
import type { GoldBubbleArbitrageRecommendation } from './iranMarketIntel';
import { isoDateToJalali, TradingCalendarDay } from './jalali';
import {
  buildRealMacroDataset,
  calculatePreciseRealCagr,
  interpolateRealMacro,
} from './macroLookup';
import { convertCsvBarsRialToToman } from './persianFormat';
import { solveMarkowitzWeights } from './portfolioOptimization';
import { runV30Backtest, V30MajmaStatus } from './v30Engine';
import { TsetmcTickerQuote } from './tsetmcService';
import { detectLoadedSilverSymbols } from './unifiedArbiter';
export {
  computeCausalGsrAtIndex,
  computeCausalLevyLagVsLeaderAtIndex,
  computeUnifiedSignalScore,
  detectLoadedSilverSymbols,
  evaluateSilverNavArbitrageSwitch,
  isSilverSymbol,
  rankUnifiedBuyCandidates,
  SILVER_NAV_ARB_COOLDOWN_DAYS,
  SILVER_NAV_ARB_MIN_SPREAD_PCT,
  SILVER_SLEEVE_MAX_WEIGHT,
  SILVER_SLEEVE_SINGLE_WEIGHT,
  VERIFIED_SILVER_SYMBOL_SET,
} from './unifiedArbiter';
export type {
  CausalGsrPoint,
  SilverNavArbitrageDecision,
  SilverPeerQuoteSnapshot,
  UnifiedSignalScoreBreakdown,
  UnifiedSignalScoreInput,
  UnifiedSignalScoreResult,
} from './unifiedArbiter';
import {
  evaluateBankerV31Signals,
  runV31Backtest,
  runV31BlindOosValidation,
  V31_MIN_ORDER_FLOOR_TOMAN,
  V31BucketId,
  V31DaySignalEvaluation,
  V31SignalRecord,
} from './v31Engine';
export {
  V31_MIN_ORDER_FLOOR_TOMAN,
  computeV313Gates,
  computeV314Gates,
  computeV31Thermometer,
  createV31DrawdownBrakeState,
  deduplicateDailyTrades,
  evaluateBankerV31Signals,
  evaluateV313RealityCheck,
  evaluateV314RealityCheck,
  exportBacktestTradesToSafeCsv,
  isSaffronHarvestSeason,
  runV31Backtest,
  runV31BlindOosValidation,
  stepDrawdownBrake,
} from './v31Engine';
export type {
  V313GateEvaluationOptions,
  V31AlarmTag,
  V31BucketId,
  V31DaySignalEvaluation,
  V31DrawdownBrakeInput,
  V31DrawdownBrakeState,
  V31DrawdownBrakeStepResult,
  V31DrawdownWaterfallDirectives,
  V31EvaluateOptions,
  V31MacroSnapshot,
  V31QueueStatus,
  V31SignalRecord,
  V31ThermometerBarInput,
  V31ThermometerOwnInput,
  V31ThermometerResult,
} from './v31Engine';
export { DEFAULT_V31_CHECKBOXES } from './types';
export type {
  V313GatesSummary,
  V313RealityCheckGate,
  V313RealityCheckVerdict,
  V314GatesSummary,
  V31Checkboxes,
} from './types';
import {
  ENGINE_CONFIG,
  FIXED_INCOME_ETF_SYMBOLS,
  GOLD_ETF_SYMBOLS,
  REGISTRY_V11,
  resolveAssetSpec,
} from './registry';
import {
  AssetCategory,
  BacktestResult,
  DataCoverageAuditRow,
  DEFAULT_V31_CHECKBOXES,
  EquityPoint,
  ExecutionDiagnostics,
  FeatureFlags,
  FixedIncomeYieldItem,
  FixedIncomeYieldSummary,
  GoldEtfComparisonItem,
  IndicatorSnapshot,
  MacroBar,
  PnLAttributionRow,
  QuantPackageMetadata,
  RealMacroDataset,
  RealUploadedSymbolEntry,
  SanitizedBar,
  SensitivityResult,
  UsdMetadata,
  V31Checkboxes,
  VaultState,
  YearlyPerformanceRow,
} from './types';

function daysBetweenCalendar(dateA: string, dateB: string): number {
  const ta = Date.parse(dateA + 'T00:00:00Z');
  const tb = Date.parse(dateB + 'T00:00:00Z');
  if (!Number.isFinite(ta) || !Number.isFinite(tb)) return 1;
  return Math.max(0, Math.round((tb - ta) / 86_400_000));
}

function daysUntilTypicalMajma(jMonth: number, jDay: number, majmaMonth?: number): number {
  if (!majmaMonth) return 999;
  const targetDayOfYear = (majmaMonth - 1) * 30 + 25;
  const currentDayOfYear = (jMonth - 1) * 30 + jDay;
  let diff = targetDayOfYear - currentDayOfYear;
  if (diff < -10) diff += 365;
  return diff;
}

function getBaseCommissionRate(
  category: AssetCategory,
  side: 'BUY' | 'SELL'
): number {
  const isEtf = category !== 'STOCK';
  return side === 'BUY'
    ? isEtf
      ? ENGINE_CONFIG.ETF_COMMISSION_BUY
      : ENGINE_CONFIG.STOCK_COMMISSION_BUY
    : isEtf
    ? ENGINE_CONFIG.ETF_COMMISSION_SELL
    : ENGINE_CONFIG.STOCK_COMMISSION_SELL;
}

function computeFrictionRate(
  category: AssetCategory,
  side: 'BUY' | 'SELL',
  orderValue: number,
  advValue: number
): number {
  const baseCommission = getBaseCommissionRate(category, side);
  const participation = advValue > 0 ? Math.min(1, orderValue / advValue) : 0.05;
  const almgrenImpact = 0.0018 * Math.sqrt(participation);
  const whalePenalty = orderValue > 40_000_000_000 ? 0.0025 : 0;
  return baseCommission + almgrenImpact + whalePenalty + ENGINE_CONFIG.HUMAN_SLIPPAGE_BPS;
}

export interface MarketContextOptions {
  goldBenchmarkMode?: 'AUTO' | 'AVERAGE' | string;
  quantMetadata?: QuantPackageMetadata;
  usdMetadata?: UsdMetadata;
}

export interface PrecomputedMarket {
  calendar: TradingCalendarDay[];
  macro: MacroBar[];
  macroByDate: Map<string, MacroBar>;
  macroAvailability: RealMacroDataset['availability'];
  datasets: Record<string, SanitizedBar[]>;
  barsBySymbolDate: Record<string, Map<string, SanitizedBar>>;
  indicatorsBySymbol: Record<string, Map<string, IndicatorSnapshot>>;
  marketBreadthGoldPctByDate: Map<string, number>;
  marketFlow5DByDate: Map<string, MarketFlow5DSnapshot>;
  narrowBandCrisisByDate: Map<string, boolean>;
  goldBubbleStressByDate: Map<string, number>;
  /** Causal Low-Bubble Gold ETF routed price index (switches T+1 among real Gold ETFs when bubble spread >= 2.2%, paying real ETF commission, never fleeing to Rial) */
  lowBubbleGoldIndexByDate: Map<string, number>;
  masterDates: string[];
  goldBenchmarkSymbol: string | null;
  goldBenchmarkMode: string;
  loadedGoldEtfs: string[];
  loadedSilverEtfs: string[];
  goldEtfComparisons: GoldEtfComparisonItem[];
  fixedIncomeYieldSummary: FixedIncomeYieldSummary;
  quantMetadata?: QuantPackageMetadata;
  usdMetadata?: UsdMetadata;
  overlapStartDate: string;
  overlapStartJDate: string;
  overlapEndDate: string;
  overlapEndJDate: string;
  auditRows: DataCoverageAuditRow[];
  blockedReason?: string;
}

function makeTradingDay(date: string, jDateHint?: string): TradingCalendarDay {
  const jDate = jDateHint && /^\d{4}-\d{2}-\d{2}$/.test(jDateHint) ? jDateHint : isoDateToJalali(date);
  const [jy, jm, jd] = jDate.split('-').map(Number);
  return {
    date,
    jDate,
    jYear: Number.isFinite(jy) ? jy : 1402,
    jMonth: Number.isFinite(jm) ? jm : 1,
    jDay: Number.isFinite(jd) ? jd : 1,
  };
}

function buildCompositeGoldBars(
  goldSymbols: string[],
  datasets: Record<string, SanitizedBar[]>
): SanitizedBar[] {
  if (goldSymbols.length === 0) return [];
  if (goldSymbols.length === 1) return datasets[goldSymbols[0]] ?? [];

  const dateMap = new Map<string, string>();
  const barsBySymDate = new Map<string, Map<string, SanitizedBar>>();
  for (const sym of goldSymbols) {
    const m = new Map<string, SanitizedBar>();
    for (const b of datasets[sym] ?? []) {
      if (Number.isFinite(b.adjFinal) && b.adjFinal > 0) {
        m.set(b.date, b);
        if (!dateMap.has(b.date)) dateMap.set(b.date, b.jDate);
      }
    }
    barsBySymDate.set(sym, m);
  }
  const allDates = Array.from(dateMap.keys()).sort();
  if (allDates.length === 0) return [];

  // V31.3 Bug Fix 2: Prioritize bullion-backed عیار + کهربا (+ گوهر), falling back to لوتوس / طلا / peers,
  // strictly guarded against NaN / 0 on day 0 via buildChainLinkedGoldBenchmarkSeries.
  const preferredBullion = goldSymbols.filter(
    (s) => GOLD_ETF_BACKING_STYLE[s]?.style === 'BULLION'
  );
  const { series, dailyReturns } = buildChainLinkedGoldBenchmarkSeries(
    allDates,
    (sym, date) => barsBySymDate.get(sym)?.get(date)?.adjFinal,
    preferredBullion,
    goldSymbols
  );

  const out: SanitizedBar[] = [];
  for (let i = 0; i < allDates.length; i++) {
    const d = allDates[i];
    let volSum = 0;
    let valSum = 0;
    let jDate = dateMap.get(d) ?? isoDateToJalali(d);

    for (const sym of goldSymbols) {
      const b = barsBySymDate.get(sym)?.get(d);
      if (b && b.adjFinal > 0) {
        jDate = b.jDate || jDate;
        volSum += b.volume;
        valSum += b.value;
      }
    }

    const px = Number.isFinite(series[i]) && series[i] > 0 ? series[i] : 10_000;
    out.push({
      jDate,
      date: d,
      open: px,
      high: px,
      low: px,
      close: px,
      final: px,
      adjFinal: px,
      volume: volSum,
      value: valSum,
      retailBuyVol: 0,
      instBuyVol: 0,
      retailSellVol: 0,
      instSellVol: 0,
      adjClose: px,
      adjHigh: px,
      adjLow: px,
      adjFactor: 1,
      netReturn: Number.isFinite(dailyReturns[i]) ? dailyReturns[i] : 0,
      isLockedQueue: false,
      isMajmaEvent: false,
      dpsAmount: 0,
      unadjustedJumpFlag: false,
    });
  }
  return out;
}

function computeFixedIncomeDailyRates(
  loadedFixedSymbols: string[],
  datasets: Record<string, SanitizedBar[]>
): {
  annualRateByDate: Map<string, number>;
  summary: FixedIncomeYieldSummary;
} {
  const annualRateByDate = new Map<string, number>();
  const items: FixedIncomeYieldItem[] = [];
  const ratesByDateBuckets = new Map<string, number[]>();

  for (const sym of loadedFixedSymbols) {
    const bars = datasets[sym] ?? [];
    if (bars.length < 2) continue;
    const spec = resolveAssetSpec(sym);

    // Overall annualized yield for summary display
    const first = bars[0];
    const last = bars[bars.length - 1];
    const totalDays = Math.max(1, daysBetweenCalendar(first.date, last.date));
    const totalGrowth = first.adjFinal > 0 ? last.adjFinal / first.adjFinal : 1;
    const overallAnnualized =
      totalGrowth > 0 ? (Math.pow(totalGrowth, 365 / totalDays) - 1) * 100 : 0;

    items.push({
      symbol: sym,
      nameFa: spec?.nameFa ?? sym,
      rowsCount: bars.length,
      annualizedYieldPct: Number(Math.max(0, Math.min(80, overallAnnualized)).toFixed(2)),
      latestNavPriceToman: Math.round(last.adjFinal),
      latestJDate: last.jDate,
    });

    // Causal 20-bar rolling annualized yield on each trading date
    for (let i = 1; i < bars.length; i++) {
      const lookbackIdx = Math.max(0, i - 20);
      const b0 = bars[lookbackIdx];
      const b1 = bars[i];
      const cDays = Math.max(1, daysBetweenCalendar(b0.date, b1.date));
      if (b0.adjFinal > 0 && b1.adjFinal > 0) {
        const g = b1.adjFinal / b0.adjFinal;
        const ann = Math.pow(Math.max(0.5, g), 365 / cDays) - 1;
        if (Number.isFinite(ann) && ann >= 0.05 && ann <= 0.75) {
          if (!ratesByDateBuckets.has(b1.date)) ratesByDateBuckets.set(b1.date, []);
          ratesByDateBuckets.get(b1.date)!.push(ann);
        }
      }
    }
  }

  for (const [d, vals] of ratesByDateBuckets.entries()) {
    const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
    annualRateByDate.set(d, avg);
  }

  const latestRates = items.map((x) => x.annualizedYieldPct).filter((x) => x > 0);
  const avgEffective =
    latestRates.length > 0
      ? latestRates.reduce((a, b) => a + b, 0) / latestRates.length
      : 35.5;

  return {
    annualRateByDate,
    summary: {
      source: items.length > 0 ? 'REAL_ETF_CSV' : 'REAL_MACRO_LOOKUP',
      effectiveAnnualRatePct: Number(avgEffective.toFixed(2)),
      loadedSymbols: loadedFixedSymbols,
      items,
    },
  };
}

function computeGoldEtfComparisons(
  loadedGoldEtfs: string[],
  datasets: Record<string, SanitizedBar[]>
): GoldEtfComparisonItem[] {
  if (loadedGoldEtfs.length === 0) return [];
  const rawList: Omit<GoldEtfComparisonItem, 'isBestBuyCandidate' | 'statusLabelFa'>[] = [];

  // Normalized 20D anchor across loaded Gold ETFs to spot relative bubble vs peers
  const normDevBySym: Record<string, number> = {};
  const peerDevs: number[] = [];

  for (const sym of loadedGoldEtfs) {
    const bars = datasets[sym] ?? [];
    if (bars.length === 0) continue;
    const latest = bars[bars.length - 1];
    const prev = bars.length > 1 ? bars[bars.length - 2] : latest;
    const dailyReturnPct = prev.adjFinal > 0 ? (latest.adjFinal / prev.adjFinal - 1) * 100 : 0;

    let num20 = 0;
    let den20 = 0;
    const start20 = Math.max(0, bars.length - 20);
    for (let k = start20; k < bars.length; k++) {
      const w = Math.max(1, bars[k].volume);
      num20 += bars[k].adjFinal * w;
      den20 += w;
    }
    const vwma20 = den20 > 0 ? num20 / den20 : latest.adjFinal;
    const trendVsVwma20Pct = vwma20 > 0 ? (latest.adjFinal / vwma20 - 1) * 100 : 0;

    const start5 = Math.max(0, bars.length - 5);
    let sum5 = 0;
    for (let k = start5; k < bars.length; k++) sum5 += bars[k].adjFinal;
    const sma5 = bars.length - start5 > 0 ? sum5 / (bars.length - start5) : latest.adjFinal;
    const dev5 = sma5 > 0 ? (latest.adjFinal / sma5 - 1) * 100 : 0;
    normDevBySym[sym] = dev5;
    peerDevs.push(dev5);

    const ownTotal =
      latest.retailBuyVol + latest.instBuyVol + latest.retailSellVol + latest.instSellVol;
    const iofi = ownTotal > 0 ? (latest.instBuyVol - latest.instSellVol) / ownTotal : 0;

    const spec = resolveAssetSpec(sym);
    rawList.push({
      symbol: sym,
      nameFa: spec?.nameFa ?? sym,
      latestPriceToman: Math.round(latest.adjFinal),
      latestJDate: latest.jDate,
      dailyReturnPct: Number(dailyReturnPct.toFixed(2)),
      trendVsVwma20Pct: Number(trendVsVwma20Pct.toFixed(2)),
      relativePremiumPct: 0,
      iofi: Number(iofi.toFixed(2)),
    });
  }

  const meanPeerDev =
    peerDevs.length > 0 ? peerDevs.reduce((a, b) => a + b, 0) / peerDevs.length : 0;

  let bestSym = rawList[0]?.symbol ?? '';
  let bestScore = -Infinity;

  for (const item of rawList) {
    const relPrem = normDevBySym[item.symbol] - meanPeerDev;
    item.relativePremiumPct = Number(relPrem.toFixed(2));
    // Best buy candidate: low/negative relative bubble + healthy trend + positive IOFI
    const score = -relPrem * 2.0 + Math.min(4, item.trendVsVwma20Pct) * 0.6 + item.iofi * 2.5;
    if (score > bestScore) {
      bestScore = score;
      bestSym = item.symbol;
    }
  }

  return rawList.map((item) => {
    const isBest = item.symbol === bestSym;
    const statusLabelFa =
      item.relativePremiumPct >= 1.5
        ? 'حباب مثبت نسبی (پرهیز از خرید)'
        : item.trendVsVwma20Pct >= 0 && item.relativePremiumPct <= 0.3
        ? 'کم‌حباب + روند صعودی (مناسب خرید)'
        : item.relativePremiumPct < -0.5
        ? 'تخفیف نسبی نسبت به هم‌گروهی‌ها'
        : 'متعادل';
    return {
      ...item,
      statusLabelFa,
      isBestBuyCandidate: isBest,
    };
  });
}

export function prepareMarketContext(
  realSymbols: Record<string, RealUploadedSymbolEntry> = {},
  realMacro?: RealMacroDataset,
  options: MarketContextOptions = {}
): PrecomputedMarket {
  // Canonicalize & deduplicate symbols (e.g. شپردیس/پردیس -> شپدیس, سحرخیز/سافران -> سافرون)
  const normalizedEntries: Record<string, RealUploadedSymbolEntry> = {};
  for (const [rawSym, entry] of Object.entries(realSymbols)) {
    const sym = resolveCanonicalSymbol(rawSym);
    if (entry.bars && entry.bars.length > 0) {
      const prev = normalizedEntries[sym];
      if (!prev || entry.bars.length > prev.bars.length) {
        normalizedEntries[sym] = entry;
      }
    }
  }

  // Enforce birthDate Point-in-Time cutoff and canonical Rial->Toman conversion on all real uploaded symbols
  const datasets: Record<string, SanitizedBar[]> = {};
  for (const [sym, entry] of Object.entries(normalizedEntries)) {
    const spec = resolveAssetSpec(sym);
    // Reconstruct boardScaleFactor on full history before birthDate cutoff so legacy persisted IndexedDB archives are exact
    const withBoardMeta = backfillBoardScaleMetadata(entry.bars);
    const filtered = spec ? withBoardMeta.filter((b) => b.date >= spec.birthDate) : withBoardMeta;
    if (filtered.length > 0) {
      datasets[sym] = convertCsvBarsRialToToman(filtered);
    }
  }

  const loadedGoldEtfs = GOLD_ETF_SYMBOLS.filter((s) => (datasets[s]?.length ?? 0) > 0);
  const loadedSilverEtfs = detectLoadedSilverSymbols(datasets);
  const requestedMode = options.goldBenchmarkMode ?? 'AUTO';
  let goldBenchmarkSymbol: string | null = null;
  let effectiveGoldBars: SanitizedBar[] = [];

  if (requestedMode === 'AVERAGE' && loadedGoldEtfs.length >= 2) {
    goldBenchmarkSymbol = 'شاخص ترکیبی طلا';
    effectiveGoldBars = buildCompositeGoldBars(loadedGoldEtfs, datasets);
  } else if (
    requestedMode !== 'AUTO' &&
    requestedMode !== 'AVERAGE' &&
    datasets[requestedMode]?.length
  ) {
    goldBenchmarkSymbol = requestedMode;
    effectiveGoldBars = datasets[requestedMode];
  } else {
    const autoSym =
      (['عیار', 'لوتوس', 'طلا', 'کهربا'] as const).find(
        (s) => (datasets[s]?.length ?? 0) > 0
      ) ?? null;
    goldBenchmarkSymbol = autoSym;
    effectiveGoldBars = autoSym ? datasets[autoSym] : [];
  }

  const loadedFixedSymbols = FIXED_INCOME_ETF_SYMBOLS.filter(
    (s) => (datasets[s]?.length ?? 0) > 0
  );
  const { annualRateByDate: realFixedRateByDate, summary: fixedIncomeYieldSummary } =
    computeFixedIncomeDailyRates(loadedFixedSymbols, datasets);
  const goldEtfComparisons = computeGoldEtfComparisons(loadedGoldEtfs, datasets);

  let macroAvailability: RealMacroDataset['availability'] = {
    cpi: true,
    akhza: true,
    fx: true,
    gas: Boolean(realMacro?.availability.gas),
    crack: Boolean(realMacro?.availability.crack),
  };

  // Build Data Coverage Audit table for ALL 35 RegistryV11 symbols + 5 Macro series
  const auditRows: DataCoverageAuditRow[] = [];
  const auditedSet = new Set<string>();

  for (const spec of REGISTRY_V11) {
    auditedSet.add(spec.symbol);
    const bars = datasets[spec.symbol];
    const entry = normalizedEntries[spec.symbol];
    const isGoldSlot = spec.category === 'GOLD_BENCHMARK';
    if (bars && bars.length > 0 && entry) {
      const jumps = bars.filter((b) => b.unadjustedJumpFlag).length;
      auditRows.push({
        symbolOrSeries: spec.symbol,
        kind: isGoldSlot ? 'GOLD_BENCHMARK' : 'SYMBOL',
        status: 'REAL',
        exactFileName: entry.priceFileName,
        ownFileName: entry.ownFileName,
        rowCount: bars.length,
        startDate: bars[0].date,
        startJDate: bars[0].jDate,
        endDate: bars[bars.length - 1].date,
        endJDate: bars[bars.length - 1].jDate,
        unadjustedJumps: jumps,
      });
    } else {
      auditRows.push({
        symbolOrSeries: spec.symbol,
        kind: isGoldSlot ? 'GOLD_BENCHMARK' : 'SYMBOL',
        status: 'MISSING - EXCLUDED',
        exactFileName: '—',
        rowCount: 0,
        startDate: '—',
        startJDate: '—',
        endDate: '—',
        endJDate: '—',
        unadjustedJumps: 0,
      });
    }
  }

  // Any extra real symbols uploaded beyond RegistryV11
  for (const [sym, bars] of Object.entries(datasets)) {
    if (auditedSet.has(sym)) continue;
    const entry = normalizedEntries[sym];
    auditRows.push({
      symbolOrSeries: sym,
      kind: 'SYMBOL',
      status: 'REAL',
      exactFileName: entry?.priceFileName ?? sym,
      ownFileName: entry?.ownFileName,
      rowCount: bars.length,
      startDate: bars[0].date,
      startJDate: bars[0].jDate,
      endDate: bars[bars.length - 1].date,
      endJDate: bars[bars.length - 1].jDate,
      unadjustedJumps: bars.filter((b) => b.unadjustedJumpFlag).length,
    });
  }

  // Tradeable symbols exclude GOLD_BENCHMARK and FIXED_INCOME_ETF
  const tradeableRealSymbols = Object.keys(datasets).filter((s) => {
    const spec = resolveAssetSpec(s);
    return (
      spec?.category !== 'GOLD_BENCHMARK' &&
      spec?.category !== 'FIXED_INCOME_ETF' &&
      s !== goldBenchmarkSymbol
    );
  });

  let blockedReason: string | undefined;
  let overlapStartDate = '';
  let overlapStartJDate = '';
  let overlapEndDate = '';
  let overlapEndJDate = '';
  const dateToJDate = new Map<string, string>();

  for (const bars of Object.values(datasets)) {
    for (const b of bars) {
      if (!dateToJDate.has(b.date) && b.jDate) {
        dateToJDate.set(b.date, b.jDate);
      }
    }
  }

  let calendar: TradingCalendarDay[] = [];

  if (!goldBenchmarkSymbol || effectiveGoldBars.length === 0) {
    blockedReason =
      'توقف ممیزی (Strict Real-Data Mode): فایل واقعی شاخص مرجع طلا (عیار، لوتوس، طلا یا کهربا) بارگذاری نشده است. تولید دیتای مصنوعی (sampleData / mulberry32) کاملاً مسدود است.';
    const unionDates = Array.from(dateToJDate.keys()).sort();
    calendar = unionDates.map((d) => makeTradingDay(d, dateToJDate.get(d)));
  } else if (tradeableRealSymbols.length === 0) {
    blockedReason = `شاخص طلا (${goldBenchmarkSymbol}) بارگذاری شد، اما هیچ نماد معاملاتی واقعی برای اجرا وجود ندارد. حداقل یک نماد معاملاتی واقعی از زیپ یا CSV آپلود کنید.`;
    calendar = effectiveGoldBars.map((b) => makeTradingDay(b.date, b.jDate));
  } else {
    const commonDates: string[] = [];
    const tradeableDateSet = new Set<string>();
    for (const sym of tradeableRealSymbols) {
      for (const b of datasets[sym]) {
        tradeableDateSet.add(b.date);
      }
    }
    for (const b of effectiveGoldBars) {
      if (tradeableDateSet.has(b.date)) {
        commonDates.push(b.date);
      }
    }
    commonDates.sort();

    if (commonDates.length < 2) {
      blockedReason = `بازه تاریخی فایل شاخص طلا (${goldBenchmarkSymbol}) با نمادهای واقعی بارگذاری‌شده همپوشانی کافی ندارد.`;
      calendar = effectiveGoldBars.map((b) => makeTradingDay(b.date, b.jDate));
    } else {
      overlapStartDate = commonDates[0];
      overlapEndDate = commonDates[commonDates.length - 1];
      overlapStartJDate = dateToJDate.get(overlapStartDate) ?? isoDateToJalali(overlapStartDate);
      overlapEndJDate = dateToJDate.get(overlapEndDate) ?? isoDateToJalali(overlapEndDate);

      calendar = effectiveGoldBars
        .filter((b) => b.date >= overlapStartDate && b.date <= overlapEndDate)
        .map((b) => makeTradingDay(b.date, b.jDate));
    }
  }

  // Merge REAL_MACRO_LOOKUP (1399..1405) with custom uploaded Macro CSV + real Fixed-Income ETF CSV daily yields
  const mergedMacro = buildRealMacroDataset(calendar, realMacro);
  const macroBars = mergedMacro.bars.map((m) => {
    const realEtfRate = realFixedRateByDate.get(m.date);
    const usdFree = options.usdMetadata?.freeMarketUsdToman ?? m.usdFreeRate;
    return {
      ...m,
      fixedIncomeEtfRate: realEtfRate !== undefined ? realEtfRate : m.fixedIncomeEtfRate,
      usdFreeRate: usdFree,
    };
  });
  macroAvailability = mergedMacro.availability;

  const macroSeriesDefs: {
    key: keyof RealMacroDataset['availability'];
    label: string;
    file?: string;
    extract: (b: MacroBar) => number;
  }[] = [
    { key: 'cpi', label: 'ماکرو: CPI (شاخص تورم)', file: mergedMacro.fileNames.cpi, extract: (b) => b.cpiIndex },
    {
      key: 'akhza',
      label: 'ماکرو: Akhza / ETF (نرخ اخزا و درآمد ثابت)',
      file:
        loadedFixedSymbols.length > 0
          ? `CSV واقعی درآمد ثابت (${loadedFixedSymbols.join('، ')})`
          : mergedMacro.fileNames.akhza,
      extract: (b) => b.akhzaAnnualRate,
    },
    {
      key: 'fx',
      label: 'ماکرو: USD_FX (دلار نیما/تجاری/آزاد)',
      file: options.usdMetadata?.freeMarketUsdToman
        ? `USD_METADATA.txt (${options.usdMetadata.freeMarketUsdToman.toLocaleString('en-US')} T)`
        : mergedMacro.fileNames.fx,
      extract: (b) => b.usdFxRate,
    },
    { key: 'gas', label: 'ماکرو: Gas_Feedstock (گاز خوراک)', file: mergedMacro.fileNames.gas, extract: (b) => b.gasFeedstockUsd },
    { key: 'crack', label: 'ماکرو: Crack_Spread (کرک‌اسپرد)', file: mergedMacro.fileNames.crack, extract: (b) => b.crackSpreadUsd },
  ];

  for (const ms of macroSeriesDefs) {
    const validBars = macroAvailability[ms.key]
      ? macroBars.filter((b) => Number.isFinite(ms.extract(b)) && ms.extract(b) > 0)
      : [];
    if (validBars.length > 0) {
      auditRows.push({
        symbolOrSeries: ms.label,
        kind: 'MACRO',
        status: 'REAL',
        exactFileName: ms.file ?? 'REAL_MACRO_LOOKUP (۱۳۹۹–۱۴۰۵)',
        rowCount: validBars.length,
        startDate: validBars[0].date,
        startJDate: validBars[0].jDate,
        endDate: validBars[validBars.length - 1].date,
        endJDate: validBars[validBars.length - 1].jDate,
        unadjustedJumps: 0,
      });
    } else if (macroAvailability[ms.key]) {
      auditRows.push({
        symbolOrSeries: ms.label,
        kind: 'MACRO',
        status: 'REAL',
        exactFileName: ms.file ?? 'REAL_MACRO_LOOKUP (۱۳۹۹–۱۴۰۵)',
        rowCount: 7,
        startDate: '2020-03-20',
        startJDate: '1399-01-01',
        endDate: '2026-10-28',
        endJDate: '1405-08-06',
        unadjustedJumps: 0,
      });
    } else {
      auditRows.push({
        symbolOrSeries: ms.label,
        kind: 'MACRO',
        status: 'MISSING - EXCLUDED',
        exactFileName: '—',
        rowCount: 0,
        startDate: '—',
        startJDate: '—',
        endDate: '—',
        endJDate: '—',
        unadjustedJumps: 0,
      });
    }
  }

  const masterDates = calendar.map((c) => c.date);
  const macroByDate = new Map<string, MacroBar>();
  for (const m of macroBars) macroByDate.set(m.date, m);

  const barsBySymbolDate: Record<string, Map<string, SanitizedBar>> = {};
  for (const [sym, bars] of Object.entries(datasets)) {
    const m = new Map<string, SanitizedBar>();
    for (const b of bars) m.set(b.date, b);
    barsBySymbolDate[sym] = m;
  }

  // Register synthetic composite gold series cleanly if AVERAGE mode active
  if (goldBenchmarkSymbol === 'شاخص ترکیبی طلا' && effectiveGoldBars.length > 0) {
    const gm = new Map<string, SanitizedBar>();
    for (const b of effectiveGoldBars) gm.set(b.date, b);
    barsBySymbolDate[goldBenchmarkSymbol] = gm;
  }

  const goldSmoothedArr =
    effectiveGoldBars.length > 0 ? computeBubbleRemovedGold(effectiveGoldBars) : [];
  const goldSmoothedByDate = new Map<string, number>();
  for (let i = 0; i < effectiveGoldBars.length; i++) {
    goldSmoothedByDate.set(effectiveGoldBars[i].date, goldSmoothedArr[i]);
  }
  const goldMap = goldBenchmarkSymbol
    ? barsBySymbolDate[goldBenchmarkSymbol] ?? new Map()
    : new Map();

  const indicatorsBySymbol: Record<string, Map<string, IndicatorSnapshot>> = {};
  if (effectiveGoldBars.length > 0 && masterDates.length > 0) {
    for (const sym of Object.keys(datasets)) {
      if (sym === goldBenchmarkSymbol) continue;
      const spec = resolveAssetSpec(sym);
      const industry = spec?.industry ?? 'METALS';
      const baseVol = spec?.baseVolume ?? 6_000_000;
      indicatorsBySymbol[sym] = computeCausalIndicators(
        sym,
        industry,
        baseVol,
        barsBySymbolDate[sym],
        goldMap,
        goldSmoothedByDate,
        macroByDate,
        masterDates,
        {
          fx: macroAvailability.fx,
          gas: macroAvailability.gas,
          crack: macroAvailability.crack,
        }
      );
    }
  }

  // Causal market breadth percentile vs Gold across Sector ETFs and Export Leaders (STOCK)
  const marketBreadthGoldPctByDate = new Map<string, number>();
  const breadthSymbols = Object.keys(datasets).filter((s) => {
    const cat = resolveAssetSpec(s)?.category;
    return cat === 'SECTOR_ETF' || cat === 'STOCK';
  });
  for (const d of masterDates) {
    let sumPct = 0;
    let cnt = 0;
    for (const s of breadthSymbols) {
      const snap = indicatorsBySymbol[s]?.get(d);
      if (snap) {
        sumPct += snap.goldCompositePct;
        cnt++;
      }
    }
    marketBreadthGoldPctByDate.set(d, cnt > 0 ? sumPct / cnt : 0.5);
  }

  // Causal 5-Day Market Liquidity & Retail Net Flow + Narrow-Band Crisis + Gold Bubble Stress
  const marketFlow5DByDate = new Map<string, MarketFlow5DSnapshot>();
  const narrowBandCrisisByDate = new Map<string, boolean>();
  const goldBubbleStressByDate = new Map<string, number>();

  const dailyMarketValSeries: number[] = [];
  const dailyNetFlowRatioSeries: number[] = [];
  const dailyGoldPriceSeries: number[] = [];

  for (let dIdx = 0; dIdx < masterDates.length; dIdx++) {
    const d = masterDates[dIdx];
    const jDateStr = calendar[dIdx]?.jDate ?? isoDateToJalali(d);
    let totalVal = 0;
    let retailNetVol = 0;
    let totalOwnVol = 0;
    let activeSymCount = 0;
    let constrainedSymCount = 0;

    for (const s of tradeableRealSymbols) {
      const b = barsBySymbolDate[s]?.get(d);
      if (!b) continue;
      activeSymCount += 1;
      totalVal += Math.max(0, b.value || b.volume * b.adjFinal);
      const ownVol = b.retailBuyVol + b.retailSellVol + b.instBuyVol + b.instSellVol;
      if (ownVol > 0) {
        retailNetVol += b.retailBuyVol - b.retailSellVol;
        totalOwnVol += ownVol;
      }
      const intradayRangePct = b.adjFinal > 0 ? (b.high - b.low) / b.adjFinal : 0;
      if (b.isLockedQueue || (b.volume > 0 && intradayRangePct <= 0.018)) {
        constrainedSymCount += 1;
      }
    }

    narrowBandCrisisByDate.set(
      d,
      activeSymCount >= 2 && constrainedSymCount / activeSymCount >= 0.5
    );

    dailyMarketValSeries.push(totalVal);
    dailyNetFlowRatioSeries.push(totalOwnVol > 0 ? retailNetVol / totalOwnVol : 0);

    const w5Start = Math.max(0, dIdx - 4);
    const w20Start = Math.max(0, dIdx - 19);
    let sumVal5 = 0;
    let sumFlow5 = 0;
    const cnt5 = dIdx - w5Start + 1;
    for (let k = w5Start; k <= dIdx; k++) {
      sumVal5 += dailyMarketValSeries[k];
      sumFlow5 += dailyNetFlowRatioSeries[k];
    }
    let sumVal20 = 0;
    const cnt20 = dIdx - w20Start + 1;
    for (let k = w20Start; k <= dIdx; k++) {
      sumVal20 += dailyMarketValSeries[k];
    }
    const avg5 = cnt5 > 0 ? sumVal5 / cnt5 : 0;
    const avg20 = cnt20 > 0 ? sumVal20 / cnt20 : 0;
    const liquidityRatio5v20 =
      cnt20 >= 5 && avg20 > 0 ? Number((avg5 / avg20).toFixed(2)) : 1.0;
    const netRetailFlowRatio5D = Number((cnt5 > 0 ? sumFlow5 / cnt5 : 0).toFixed(3));
    const isLiquidityHealthy = liquidityRatio5v20 >= 0.75;
    const statusLabelFa =
      liquidityRatio5v20 < 0.75
        ? 'رکود نقدینگی ۵ روزه بازار (احتیاط در ورود)'
        : netRetailFlowRatio5D >= 0.03
        ? 'ورود پول حقیقی ۵ روزه مثبت + نقدینگی سالم'
        : netRetailFlowRatio5D <= -0.08
        ? 'خروج پول حقیقی ۵ روزه (فشار فروش بازار)'
        : 'نقدینگی ۵ روزه متعادل';

    marketFlow5DByDate.set(d, {
      date: d,
      jDate: jDateStr,
      liquidityRatio5v20,
      netRetailFlowRatio5D,
      isLiquidityHealthy,
      statusLabelFa,
    });

    const gBar = goldMap.get(d);
    const gPx =
      gBar && gBar.adjFinal > 0
        ? gBar.adjFinal
        : dailyGoldPriceSeries[dailyGoldPriceSeries.length - 1] ?? 0;
    dailyGoldPriceSeries.push(gPx);
    let sumG20 = 0;
    let cntG20 = 0;
    for (let k = w20Start; k <= dIdx; k++) {
      if (dailyGoldPriceSeries[k] > 0) {
        sumG20 += dailyGoldPriceSeries[k];
        cntG20 += 1;
      }
    }
    const gSma20 = cntG20 > 0 ? sumG20 / cntG20 : gPx;
    const goldStretchPct = gSma20 > 0 && gPx > 0 ? ((gPx - gSma20) / gSma20) * 100 : 0;
    goldBubbleStressByDate.set(d, Number(goldStretchPct.toFixed(2)));
  }

  // Zero-Churn Bullion-First Low-Bubble Gold Index (عیار / کهربا / گوهر):
  // In live trading, USE_GOLD_NAV_BUBBLE_GUARD uses exact TSETMC pRedTran NAV to route fresh buys to the lowest-bubble Bullion ETF.
  // In historical OHLCV backtests (which lack daily NAV), avoid high-frequency switching whipsaw and instead hold
  // an equal-weighted zero-churn index of uploaded Bullion-backed Gold ETFs (lower coin-bubble noise than طلا/لوتوس),
  // chained strictly via daily returns so mid-history IPOs (e.g., کهربا in 1400-08) introduce zero jumps.
  const lowBubbleGoldIndexByDate = new Map<string, number>();
  const bullionGoldEtfs = loadedGoldEtfs.filter(
    (gs) => GOLD_ETF_BACKING_STYLE[gs]?.style === 'BULLION'
  );
  if (loadedGoldEtfs.length >= 1 && masterDates.length > 0) {
    const { series: lowBubbleSeries } = buildChainLinkedGoldBenchmarkSeries(
      masterDates,
      (sym, date) => barsBySymbolDate[sym]?.get(date)?.adjFinal,
      bullionGoldEtfs,
      loadedGoldEtfs,
      goldBenchmarkSymbol ?? undefined
    );
    for (let dIdx = 0; dIdx < masterDates.length; dIdx++) {
      lowBubbleGoldIndexByDate.set(masterDates[dIdx], Math.max(1, lowBubbleSeries[dIdx]));
    }
  }

  return {
    calendar,
    macro: macroBars,
    macroByDate,
    macroAvailability,
    datasets,
    barsBySymbolDate,
    indicatorsBySymbol,
    marketBreadthGoldPctByDate,
    marketFlow5DByDate,
    narrowBandCrisisByDate,
    goldBubbleStressByDate,
    lowBubbleGoldIndexByDate,
    masterDates,
    goldBenchmarkSymbol,
    goldBenchmarkMode: requestedMode,
    loadedGoldEtfs: [...loadedGoldEtfs],
    loadedSilverEtfs: [...loadedSilverEtfs],
    goldEtfComparisons,
    fixedIncomeYieldSummary,
    quantMetadata: options.quantMetadata,
    usdMetadata: options.usdMetadata,
    overlapStartDate,
    overlapStartJDate,
    overlapEndDate,
    overlapEndJDate,
    auditRows,
    blockedReason,
  };
}

function buildBlockedBacktestResult(
  ctx: PrecomputedMarket,
  reason: string
): BacktestResult {
  const sanity = runPreExecutionSanityGuard(ctx.datasets);
  const lastDate = ctx.calendar[ctx.calendar.length - 1]?.date ?? '-';
  return {
    blocked: true,
    blockReason: reason,
    goldBenchmarkSymbol: ctx.goldBenchmarkSymbol,
    overlapStartDate: ctx.overlapStartDate || '—',
    overlapStartJDate: ctx.overlapStartJDate || '—',
    overlapEndDate: ctx.overlapEndDate || '—',
    overlapEndJDate: ctx.overlapEndJDate || '—',
    auditRows: ctx.auditRows,
    cagrPct: 0,
    realCagrPct: 0,
    goldCagrPct: 0,
    realGoldCagrPct: 0,
    winRatePct: 0,
    maxDdPct: 0,
    goldMaxDdPct: 0,
    sharpeRatio: 0,
    totalTrades: 0,
    finalEquity: 0,
    finalRealEquity: 0,
    finalGoldBenchmark: 0,
    totalPensionPaid: 0,
    killSwitchTriggeredCount: 0,
    equityCurve: [],
    pnlAttribution: [],
    yearlyPerformance: [],
    trades: [],
    sensitivity: [],
    sanityReport: {
      ...sanity,
      passed: false,
      errors: [reason, ...sanity.errors],
    },
    finalVault: {
      initialCapital: ENGINE_CONFIG.BASE_CAPITAL_TOMAN,
      freeCash: ENGINE_CONFIG.ARMY_CAPITAL_TOMAN,
      lockedTrancheReserve: 0,
      safeSkimVault: ENGINE_CONFIG.PENSION_VAULT_TOMAN,
      goldShieldValue: ENGINE_CONFIG.GOLD_SHIELD_TOMAN,
      goldShieldUnits: 0,
      lastAccrualDate: lastDate,
      totalPensionWithdrawn: 0,
      fixedIncomeInterestEarned: 0,
      positions: {},
      dpsReceivables: [],
      cooldownUntilIdx: {},
      tradeHistory: [],
    },
    executionDiagnostics: {
      engineComputeMs: 0,
      totalTradesAnalyzed: 0,
      avgSlippageBps: 0,
      p95SlippageBps: 0,
      maxSlippageBps: 0,
      totalSlippageCostToman: 0,
      avgLatencyDays: 0,
      maxLatencyDays: 0,
      abortedOrdersCount: 0,
    },
  };
}

interface CoreRunOptions {
  thresholdScale?: number;
  skipSensitivity?: boolean;
}

function runSingleSimulation(
  ctx: PrecomputedMarket,
  flags: FeatureFlags,
  opts: CoreRunOptions = {}
): Omit<BacktestResult, 'sensitivity' | 'sanityReport'> {
  const simStartTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const scale = opts.thresholdScale ?? 1.0;
  const goldSym = ctx.goldBenchmarkSymbol!;
  const isV28_1 = Boolean(flags.USE_V28_1_HYBRID_KISS);
  const isV28 = !isV28_1 && Boolean(flags.USE_RELATIVE_GOLD_ROTATION);
  const usesGoldParking = isV28 || isV28_1;
  const stressOneWayFriction = flags.STRESS_BRUTAL_5PCT_RT
    ? 0.025
    : flags.STRESS_PESSIMISTIC_3PCT_RT
    ? 0.015
    : 0;

  const active = {
    v28: isV28,
    v28_1: isV28_1,
    micro: !usesGoldParking && !flags.KISS_CORE_ONLY && flags.Microstructure_Hawkes_AS,
    iofi: usesGoldParking ? false : flags.KISS_CORE_ONLY ? true : flags.IOFI_Radar,
    corr: !usesGoldParking && !flags.KISS_CORE_ONLY && flags.FourCorr_Suite && ctx.macroAvailability.fx,
    macro:
      !usesGoldParking &&
      !flags.KISS_CORE_ONLY &&
      flags.Macro_3Phase &&
      (ctx.macroAvailability.gas || ctx.macroAvailability.crack),
    seasonal: !usesGoldParking && !flags.KISS_CORE_ONLY && flags.Seasonal_Heatmap,
    saffron: usesGoldParking ? true : !flags.KISS_CORE_ONLY && flags.Saffron_Module,
    twinSwap: !usesGoldParking && !flags.KISS_CORE_ONLY && flags.Twin_Swap,
    preMajma: flags.Pre_Majma_Exit,
    antiZombie: isV28 ? false : flags.Anti_Zombie_185D,
    safeSkim: flags.Safe_Skim,
  };

  const effectiveStartDate = flags.EXCLUDE_1399_RALLY
    ? ctx.overlapStartDate > '2021-03-25'
      ? ctx.overlapStartDate
      : '2021-03-25'
    : ctx.overlapStartDate;

  const startIdx = ctx.calendar.findIndex((c) => c.date >= effectiveStartDate);
  if (startIdx < 0) {
    return buildBlockedBacktestResult(
      ctx,
      'بازه داده‌های واقعی آپلودشده پیش از تاریخ شروع فیلتر ۱۴۰۰ به پایان رسیده است.'
    );
  }

  const startDay = ctx.calendar[startIdx];
  const endDay = ctx.calendar[ctx.calendar.length - 1];
  const initialGoldBar = ctx.barsBySymbolDate[goldSym]?.get(startDay.date);
  if (!initialGoldBar || initialGoldBar.adjFinal <= 0) {
    return buildBlockedBacktestResult(
      ctx,
      `قیمت معتبر شاخص طلا (${goldSym}) در تاریخ شروع همپوشانی (${startDay.jDate}) یافت نشد.`
    );
  }
  const initialGoldPrice = initialGoldBar.adjFinal;
  const useLowBubbleGoldRouting =
    flags.USE_GOLD_NAV_BUBBLE_GUARD && ctx.lowBubbleGoldIndexByDate.size > 0;
  const initialPortfolioGoldPrice =
    (useLowBubbleGoldRouting ? ctx.lowBubbleGoldIndexByDate.get(startDay.date) : undefined) ??
    initialGoldPrice;

  const getMacroForDate = (date: string, jDate: string): MacroBar =>
    ctx.macroByDate.get(date) ?? interpolateRealMacro(date, jDate);
  const getCausalCpiAnnualRate = (date: string, jDate: string, currentCpi: number): number => {
    const ms = Date.parse(date + 'T00:00:00Z');
    if (!Number.isFinite(ms) || currentCpi <= 0) return 0.42;
    const prevDate = new Date(ms - 365 * 86_400_000).toISOString().slice(0, 10);
    const prevJDate = isoDateToJalali(prevDate);
    const prevMacro = getMacroForDate(prevDate, prevJDate);
    if (prevMacro.cpiIndex > 0) {
      return Math.max(0.05, Math.min(0.85, currentCpi / prevMacro.cpiIndex - 1));
    }
    return 0.42;
  };
  const startMacro = getMacroForDate(startDay.date, startDay.jDate);
  const startCpi = startMacro.cpiIndex > 0 ? startMacro.cpiIndex : 100;
  const startCpiAnnualRate = getCausalCpiAnnualRate(startDay.date, startDay.jDate, startCpi);
  const baseGoldParkPct: 60 | 80 = flags.USE_BARBELL_80_20_GOLD ? 80 : 60;

  // 4-Account Firewall Initialization (66B Total: 50B Army + 6B Skim Vault + 10B Gold Shield)
  // Supports both classic 60/40 and Inflation-Proof 80/20 Gold Barbell + Real-Rate Akhza adjustment
  const initialGoldParkFrac = flags.USE_AKHZA_DYNAMIC_6040
    ? computeAkhzaDynamic6040Target(
        startMacro.akhzaAnnualRate,
        startCpiAnnualRate,
        baseGoldParkPct
      ).targetGrowthPct / 100
    : baseGoldParkPct / 100;
  let armyGoldUnits = usesGoldParking
    ? (ENGINE_CONFIG.ARMY_CAPITAL_TOMAN * initialGoldParkFrac) / initialPortfolioGoldPrice
    : 0;
  const initialFreeCash = usesGoldParking
    ? ENGINE_CONFIG.ARMY_CAPITAL_TOMAN * (1 - initialGoldParkFrac)
    : ENGINE_CONFIG.ARMY_CAPITAL_TOMAN;

  const vault: VaultState = {
    initialCapital: ENGINE_CONFIG.BASE_CAPITAL_TOMAN,
    freeCash: initialFreeCash,
    lockedTrancheReserve: 0,
    safeSkimVault: ENGINE_CONFIG.PENSION_VAULT_TOMAN,
    goldShieldValue: ENGINE_CONFIG.GOLD_SHIELD_TOMAN,
    goldShieldUnits: ENGINE_CONFIG.GOLD_SHIELD_TOMAN / initialPortfolioGoldPrice,
    lastAccrualDate: startDay.date,
    totalPensionWithdrawn: 0,
    fixedIncomeInterestEarned: 0,
    positions: {},
    dpsReceivables: [],
    cooldownUntilIdx: {},
    tradeHistory: [],
  };

  let goldBenchUnits = ENGINE_CONFIG.BASE_CAPITAL_TOMAN / initialGoldPrice;

  const equityCurve: EquityPoint[] = [];
  const attributionMap: Record<
    'STOCK' | 'SECTOR_ETF' | 'LEVERAGED_ETF' | 'COMMODITY_ETF' | 'GOLD_SHIELD' | 'FIXED_INCOME',
    { pnl: number; trades: number; wins: number }
  > = {
    STOCK: { pnl: 0, trades: 0, wins: 0 },
    SECTOR_ETF: { pnl: 0, trades: 0, wins: 0 },
    LEVERAGED_ETF: { pnl: 0, trades: 0, wins: 0 },
    COMMODITY_ETF: { pnl: 0, trades: 0, wins: 0 },
    GOLD_SHIELD: { pnl: 0, trades: 0, wins: 0 },
    FIXED_INCOME: { pnl: 0, trades: 0, wins: 0 },
  };

  let peakEquity: number = ENGINE_CONFIG.BASE_CAPITAL_TOMAN;
  let maxDd = 0;
  let peakGold: number = ENGINE_CONFIG.BASE_CAPITAL_TOMAN;
  let goldMaxDd = 0;
  let killSwitchTriggeredCount = 0;
  let closedTrades = 0;
  let winningTrades = 0;
  let tradeSeq = 1;
  let abortedOrdersCount = 0;
  const slippageSamplesBps: number[] = [];
  const latencySamplesDays: number[] = [];
  let totalSlippageCostToman = 0;

  interface PendingOrder {
    symbol: string;
    side: 'BUY' | 'SELL';
    tranche: number;
    targetCapital: number;
    signalPrice: number;
    reason: string;
    attemptsLeft: number;
    signalIdx?: number;
  }
  let pendingOrders: PendingOrder[] = [];

  const tradeableSymbols = Object.keys(ctx.datasets).filter((s) => {
    const spec = resolveAssetSpec(s);
    return (
      s !== goldSym &&
      spec?.category !== 'GOLD_BENCHMARK' &&
      spec?.category !== 'FIXED_INCOME_ETF'
    );
  });

  const getPrice = (sym: string, date: string): number => {
    const b = ctx.barsBySymbolDate[sym]?.get(date);
    return b ? b.adjFinal : 0;
  };

  let lastKnownGoldPrice = initialGoldPrice;
  let lastKnownPortfolioGoldPrice = initialPortfolioGoldPrice;
  let prevDayPortfolioGoldPrice = initialPortfolioGoldPrice;
  const lastKnownPriceBySymbol: Record<string, number> = {};
  let lastKnownCpi = startCpi;
  let lastKnownAkhza = startMacro.akhzaAnnualRate;
  let lastKnownFixedEtf = startMacro.fixedIncomeEtfRate;

  for (let i = startIdx; i < ctx.calendar.length; i++) {
    const day = ctx.calendar[i];
    const macro = getMacroForDate(day.date, day.jDate);
    if (macro.cpiIndex > 0) lastKnownCpi = macro.cpiIndex;
    if (macro.akhzaAnnualRate > 0) lastKnownAkhza = macro.akhzaAnnualRate;
    if (macro.fixedIncomeEtfRate > 0) lastKnownFixedEtf = macro.fixedIncomeEtfRate;

    const goldBar = ctx.barsBySymbolDate[goldSym]?.get(day.date);
    const goldPrice = goldBar && goldBar.adjFinal > 0 ? goldBar.adjFinal : lastKnownGoldPrice;
    lastKnownGoldPrice = goldPrice;
    const routedGoldToday = useLowBubbleGoldRouting
      ? ctx.lowBubbleGoldIndexByDate.get(day.date)
      : undefined;
    const goldPortfolioPrice =
      routedGoldToday && routedGoldToday > 0
        ? routedGoldToday
        : useLowBubbleGoldRouting
        ? lastKnownPortfolioGoldPrice
        : goldPrice;
    lastKnownPortfolioGoldPrice = goldPortfolioPrice;

    for (const sym of tradeableSymbols) {
      const symBar = ctx.barsBySymbolDate[sym]?.get(day.date);
      if (symBar && symBar.adjFinal > 0) {
        lastKnownPriceBySymbol[sym] = symBar.adjFinal;
      }
    }

    // 1. Accrue Real Fixed Income / Akhza Interest (365-calendar-day basis from REAL_MACRO_LOOKUP)
    const calDays = daysBetweenCalendar(vault.lastAccrualDate, day.date);
    if (calDays > 0 && ctx.macroAvailability.akhza) {
      const annualRate = flags.USE_FIXED_INCOME_ETF ? lastKnownFixedEtf : lastKnownAkhza;
      if (annualRate > 0) {
        const dailyFactor = (annualRate / 365) * calDays;
        const freeInterest = vault.freeCash * dailyFactor;
        const reserveInterest = vault.lockedTrancheReserve * dailyFactor;
        const skimInterest = vault.safeSkimVault * dailyFactor * 0.85;
        const totalInterest = freeInterest + reserveInterest + skimInterest;

        vault.freeCash += freeInterest;
        vault.lockedTrancheReserve += reserveInterest;
        vault.safeSkimVault += skimInterest;
        vault.fixedIncomeInterestEarned += totalInterest;
        attributionMap.FIXED_INCOME.pnl += totalInterest;
      }
    }
    vault.lastAccrualDate = day.date;

    const getHeldPositionsValue = (): number => {
      let sum = 0;
      for (const p of Object.values(vault.positions)) {
        const px = getPrice(p.symbol, day.date) || lastKnownPriceBySymbol[p.symbol] || p.avgCost;
        sum += p.shares * px;
      }
      return sum;
    };

    const causalCpiAnnualRate = getCausalCpiAnnualRate(day.date, day.jDate, lastKnownCpi);
    const dynamicGoldParkFrac = flags.USE_AKHZA_DYNAMIC_6040
      ? computeAkhzaDynamic6040Target(lastKnownAkhza, causalCpiAnnualRate, baseGoldParkPct)
          .targetGrowthPct / 100
      : baseGoldParkPct / 100;

    const parkIntoV28Numeraire = (cashAmount: number, excludePositionVal = 0) => {
      if (!usesGoldParking) {
        vault.freeCash += cashAmount;
        return;
      }
      if (cashAmount <= 0) return;
      const goldBuyFeeRate = stressOneWayFriction > 0 ? 0 : ENGINE_CONFIG.ETF_COMMISSION_BUY;

      if (isV28_1) {
        // Refill any deficit below the Gold parking ceiling first (60% classic or 80-85% Barbell); surplus to Fixed-Income
        const remainingHoldings = Math.max(0, getHeldPositionsValue() - excludePositionVal);
        const currentGoldVal = armyGoldUnits * goldPortfolioPrice;
        const armyTotalNow = vault.freeCash + currentGoldVal + remainingHoldings + cashAmount;
        const goldCeiling = armyTotalNow * dynamicGoldParkFrac;
        const goldDeficit = Math.max(0, goldCeiling - currentGoldVal);
        const toGoldCash = Math.min(cashAmount, goldDeficit);
        const toFixedSurplus = cashAmount - toGoldCash;
        if (toGoldCash > 0) {
          armyGoldUnits += Math.max(0, toGoldCash * (1 - goldBuyFeeRate)) / goldPortfolioPrice;
        }
        vault.freeCash += toFixedSurplus;
        return;
      }

      const goldPart = cashAmount * dynamicGoldParkFrac;
      const fixedPart = cashAmount - goldPart;
      const goldBuyFee = goldPart * goldBuyFeeRate;
      armyGoldUnits += Math.max(0, goldPart - goldBuyFee) / goldPortfolioPrice;
      vault.freeCash += fixedPart;
    };

    const withdrawFromV28Park = (neededCash: number, allowGoldFallback = true): boolean => {
      if (!usesGoldParking) return vault.freeCash >= neededCash;
      const goldSellFeeRate = stressOneWayFriction > 0 ? 0 : ENGINE_CONFIG.ETF_COMMISSION_SELL;

      if (isV28_1) {
        // Draw 100% from Fixed-Income (vault.freeCash) first; touch Gold Park ONLY if allowGoldFallback is true
        const fixedDraw = Math.min(vault.freeCash, neededCash);
        const goldCashNeeded = neededCash - fixedDraw;

        if (goldCashNeeded > 1) {
          if (!allowGoldFallback) return false;
          const currentGoldVal = armyGoldUnits * goldPortfolioPrice;
          const armyTotalNow = vault.freeCash + currentGoldVal + getHeldPositionsValue();
          // Preserve a 25% tactical Gold Park floor in 80/20 Barbell mode so we never empty Gold Shield/Park
          const minGoldFloor = flags.USE_BARBELL_80_20_GOLD ? armyTotalNow * 0.25 : 0;
          const withdrawableGoldGross = Math.max(0, currentGoldVal - minGoldFloor);
          const maxGoldNet = withdrawableGoldGross * (1 - goldSellFeeRate);
          if (goldCashNeeded > maxGoldNet + 1) return false;
          const grossGoldToSell = Math.min(
            withdrawableGoldGross,
            goldCashNeeded / Math.max(1e-6, 1 - goldSellFeeRate)
          );
          const unitsSold = grossGoldToSell / goldPortfolioPrice;
          armyGoldUnits = Math.max(0, armyGoldUnits - unitsSold);
        }

        vault.freeCash = Math.max(0, vault.freeCash - fixedDraw);
        return true;
      }

      const totalParked = vault.freeCash + armyGoldUnits * goldPortfolioPrice;
      if (neededCash > totalParked * 1.0001) return false;

      // V28: Withdraw proportionally (fixed share + gold share), then cover any shortfall
      let fixedDraw = Math.min(vault.freeCash, neededCash * (1 - dynamicGoldParkFrac));
      let goldCashNeeded = neededCash - fixedDraw;

      const maxGoldNet = armyGoldUnits * goldPortfolioPrice * (1 - goldSellFeeRate);
      if (goldCashNeeded > maxGoldNet) {
        const extraFixed = Math.min(vault.freeCash - fixedDraw, goldCashNeeded - maxGoldNet);
        fixedDraw += extraFixed;
        goldCashNeeded = neededCash - fixedDraw;
      }

      if (goldCashNeeded > 1) {
        const grossGoldToSell = Math.min(
          armyGoldUnits * goldPortfolioPrice,
          goldCashNeeded / Math.max(1e-6, 1 - goldSellFeeRate)
        );
        const unitsSold = grossGoldToSell / goldPortfolioPrice;
        armyGoldUnits = Math.max(0, armyGoldUnits - unitsSold);
      }

      vault.freeCash = Math.max(0, vault.freeCash - fixedDraw);
      return true;
    };

    // 2. Unlock any 120-day DPS cash receivables
    if (vault.dpsReceivables.length > 0) {
      const remaining = [];
      for (const rec of vault.dpsReceivables) {
        if (i >= rec.unlockIdx) {
          parkIntoV28Numeraire(rec.amount);
          const recSpec = resolveAssetSpec(rec.symbol);
          vault.tradeHistory.push({
            id: `T-${tradeSeq++}`,
            date: day.date,
            jDate: day.jDate,
            symbol: rec.symbol,
            category: recSpec?.category ?? 'STOCK',
            side: 'DPS_UNLOCK',
            shares: 0,
            price: 0,
            grossAmount: rec.amount,
            feeAndSlippage: 0,
            realizedPnl: rec.amount,
            reason: 'آزادسازی سود نقدی مجمع (۱۲۰ روز کاری)',
          });
        } else {
          remaining.push(rec);
        }
      }
      vault.dpsReceivables = remaining;
    }

    // 3. Process Majma DPS event on held positions
    for (const pos of Object.values(vault.positions)) {
      const bar = ctx.barsBySymbolDate[pos.symbol]?.get(day.date);
      if (bar && bar.isMajmaEvent && bar.dpsAmount > 0) {
        const cashDiv = pos.shares * bar.dpsAmount;
        if (flags.STRICT_DPS_120D_CASH_LOCK) {
          vault.dpsReceivables.push({
            symbol: pos.symbol,
            amount: cashDiv,
            exDate: day.date,
            unlockIdx: i + ENGINE_CONFIG.DPS_LOCK_TRADING_DAYS,
          });
        } else {
          vault.freeCash += cashDiv;
        }
      }
    }

    // 4. Monthly CPI-adjusted Pension Withdrawal (every 21 trading days)
    const elapsedDays = i - startIdx;
    if (elapsedDays > 0 && elapsedDays % ENGINE_CONFIG.PENSION_CYCLE_DAYS === 0) {
      const cpiRatio = ctx.macroAvailability.cpi && startCpi > 0 ? lastKnownCpi / startCpi : 1;
      const pensionAmount = ENGINE_CONFIG.PENSION_MONTHLY_BASE_TOMAN * cpiRatio;
      const paid = Math.min(vault.safeSkimVault, pensionAmount);
      vault.safeSkimVault -= paid;
      vault.totalPensionWithdrawn += paid;

      if (flags.APPLES_TO_APPLES_GOLD && goldPrice > 0) {
        goldBenchUnits = Math.max(0, goldBenchUnits - paid / goldPrice);
      }
    }

    // Update Gold Shield & Parked Gold mark-to-market (uses Low-Bubble Gold ETF router when enabled)
    const prevGoldShieldVal = vault.goldShieldValue;
    vault.goldShieldValue = vault.goldShieldUnits * goldPortfolioPrice;
    const shieldDelta = vault.goldShieldValue - prevGoldShieldVal;
    const parkGoldDelta = usesGoldParking
      ? armyGoldUnits * (goldPortfolioPrice - prevDayPortfolioGoldPrice)
      : 0;
    attributionMap.GOLD_SHIELD.pnl += shieldDelta + parkGoldDelta;
    prevDayPortfolioGoldPrice = goldPortfolioPrice;

    // Rebalance V28 idle park if drift exceeds 5% (uses Real-Rate Akhza target when enabled)
    if (isV28 && !isV28_1) {
      const idleTotal = vault.freeCash + armyGoldUnits * goldPortfolioPrice;
      if (idleTotal > 1_000_000) {
        const gVal = armyGoldUnits * goldPortfolioPrice;
        if (Math.abs(gVal / idleTotal - dynamicGoldParkFrac) > 0.05) {
          const deltaVal = Math.abs(dynamicGoldParkFrac * idleTotal - gVal);
          const rebalFee = deltaVal * ENGINE_CONFIG.ETF_COMMISSION_BUY;
          const adjIdle = Math.max(0, idleTotal - rebalFee);
          armyGoldUnits = (dynamicGoldParkFrac * adjIdle) / goldPortfolioPrice;
          vault.freeCash = (1 - dynamicGoldParkFrac) * adjIdle;
        }
      }
    }

    const executeSell = (
      sym: string,
      fraction: number,
      reason: string,
      latencyDays = 0,
      signalPrice?: number
    ) => {
      const pos = vault.positions[sym];
      const bar = ctx.barsBySymbolDate[sym]?.get(day.date);
      if (!pos || !bar || bar.isLockedQueue) return false;

      const sellShares = Math.floor(pos.shares * fraction);
      if (sellShares <= 0) return false;

      const execPrice = bar.adjFinal;
      const gross = sellShares * execPrice;
      const advVal =
        (ctx.indicatorsBySymbol[sym]?.get(day.date)?.adv20 ?? bar.volume) * execPrice;
      const friction =
        stressOneWayFriction > 0
          ? stressOneWayFriction
          : computeFrictionRate(pos.category, 'SELL', gross, advVal);
      const fee = gross * friction;
      const baseCommission = getBaseCommissionRate(pos.category, 'SELL');
      const slippageRate = Math.max(0, friction - baseCommission);
      const gapSlippageBps =
        signalPrice && signalPrice > 0
          ? Math.max(0, (signalPrice - execPrice) / signalPrice) * 10_000
          : 0;
      const slippageBps = Number((slippageRate * 10_000 + gapSlippageBps).toFixed(2));
      const execLatencyDays = Math.max(0, latencyDays);
      const netProceeds = gross - fee;
      const costBasis = sellShares * pos.avgCost;
      const realizedPnl = netProceeds - costBasis;

      let skimAmount = 0;
      if (active.safeSkim && realizedPnl > 0) {
        skimAmount = realizedPnl * ENGINE_CONFIG.SAFE_SKIM_PCT;
        vault.safeSkimVault += skimAmount;
      }

      parkIntoV28Numeraire(netProceeds - skimAmount, gross);

      const attrKey =
        pos.category === 'STOCK'
          ? 'STOCK'
          : pos.category === 'SECTOR_ETF'
          ? 'SECTOR_ETF'
          : pos.category === 'LEVERAGED_ETF'
          ? 'LEVERAGED_ETF'
          : 'COMMODITY_ETF';
      attributionMap[attrKey].pnl += realizedPnl;
      attributionMap[attrKey].trades += 1;
      if (realizedPnl > 0) attributionMap[attrKey].wins += 1;

      closedTrades++;
      if (realizedPnl > 0) winningTrades++;

      slippageSamplesBps.push(slippageBps);
      latencySamplesDays.push(execLatencyDays);
      totalSlippageCostToman += gross * slippageRate;

      vault.tradeHistory.push({
        id: `T-${tradeSeq++}`,
        date: day.date,
        jDate: day.jDate,
        symbol: sym,
        category: pos.category,
        side: 'SELL',
        shares: sellShares,
        price: execPrice,
        grossAmount: gross,
        feeAndSlippage: fee,
        realizedPnl,
        reason,
        slippageBps,
        latencyDays: execLatencyDays,
      });

      pos.shares -= sellShares;
      if (pos.shares <= 10 || fraction >= 0.99) {
        if (!usesGoldParking && pos.tranchesBought < 3) {
          const unusedFrac = (3 - pos.tranchesBought) * 0.33;
          const release = Math.min(vault.lockedTrancheReserve, gross * unusedFrac);
          vault.lockedTrancheReserve -= release;
          vault.freeCash += release;
        }
        delete vault.positions[sym];
        vault.cooldownUntilIdx[sym] = i + ENGINE_CONFIG.REENTRY_COOLDOWN_DAYS;
      } else {
        pos.partialExited = true;
      }
      return true;
    };

    const executeBuy = (order: PendingOrder, latencyDays = 0): boolean => {
      const bar = ctx.barsBySymbolDate[order.symbol]?.get(day.date);
      const snap = ctx.indicatorsBySymbol[order.symbol]?.get(day.date);
      const spec = resolveAssetSpec(order.symbol);
      if (!bar || !snap || bar.isLockedQueue) return false;

      const execPrice = flags.STRICT_T_PLUS_1 ? bar.open || bar.adjFinal : bar.adjFinal;
      if (execPrice <= 0) return false;

      if (
        order.signalPrice > 0 &&
        (execPrice - order.signalPrice) / order.signalPrice >
          ENGINE_CONFIG.PRICE_RUNAWAY_ABORT_PCT
      ) {
        return false;
      }

      const cat: AssetCategory = spec?.category ?? 'SECTOR_ETF';
      if (cat === 'LEVERAGED_ETF' && !flags.USE_LEVERAGED_WAVE_SNIPER) return false;
      const allowGoldFallback =
        isV28_1 &&
        ((cat === 'SECTOR_ETF' &&
          (flags.USE_BARBELL_80_20_GOLD
            ? snap.goldRatio > snap.goldRatioSma20
            : snap.goldRatioSma5 > snap.goldRatioSma20 * 1.02)) ||
          (cat === 'LEVERAGED_ETF' &&
            flags.USE_BARBELL_80_20_GOLD &&
            flags.USE_LEVERAGED_WAVE_SNIPER));
      const goldSellFeeRate = stressOneWayFriction > 0 ? 0 : ENGINE_CONFIG.ETF_COMMISSION_SELL;
      const advShares = Math.max(snap.adv20, bar.volume, 100_000);
      const effectiveAdvCapPct = flags.USE_ADTV_SLIPPAGE_GUARD
        ? Math.min(ENGINE_CONFIG.MAX_DAILY_ADV_PARTICIPATION, 0.1)
        : ENGINE_CONFIG.MAX_DAILY_ADV_PARTICIPATION;
      const maxDailyCapValue = advShares * effectiveAdvCapPct * execPrice;
      const currentGoldParkVal = armyGoldUnits * goldPortfolioPrice;
      const armyTotalValNow = vault.freeCash + currentGoldParkVal + getHeldPositionsValue();
      const withdrawableGoldParkVal = flags.USE_BARBELL_80_20_GOLD
        ? Math.max(0, currentGoldParkVal - armyTotalValNow * 0.25)
        : currentGoldParkVal;
      const availableCash = isV28_1
        ? vault.freeCash + (allowGoldFallback ? withdrawableGoldParkVal * (1 - goldSellFeeRate) : 0)
        : usesGoldParking
        ? vault.freeCash + currentGoldParkVal
        : order.tranche === 1
        ? vault.freeCash
        : vault.lockedTrancheReserve + vault.freeCash;

      let leveragedRoomCap = Infinity;
      if (cat === 'LEVERAGED_ETF') {
        let currentLevExposure = 0;
        for (const lp of Object.values(vault.positions)) {
          if (lp.category === 'LEVERAGED_ETF') {
            const lPx = getPrice(lp.symbol, day.date) || lastKnownPriceBySymbol[lp.symbol] || lp.avgCost;
            currentLevExposure += lp.shares * lPx;
          }
        }
        const maxLevGroupCap = ENGINE_CONFIG.ARMY_CAPITAL_TOMAN * ENGINE_CONFIG.LEVERAGED_GROUP_MAX_WEIGHT;
        leveragedRoomCap = Math.max(0, maxLevGroupCap - currentLevExposure);
      }

      const desiredCap = Math.min(
        order.targetCapital,
        availableCash * 0.95,
        leveragedRoomCap
      );
      const fillCapital = Math.min(desiredCap, maxDailyCapValue);
      if (fillCapital < 50_000_000) return false;

      // When ADTV Slippage Guard is enabled and order exceeds 10% ADTV, slice remaining safely to T+1
      if (
        flags.USE_ADTV_SLIPPAGE_GUARD &&
        desiredCap > maxDailyCapValue + 50_000_000 &&
        order.attemptsLeft > 1
      ) {
        pendingOrders.push({
          ...order,
          targetCapital: desiredCap - maxDailyCapValue,
          attemptsLeft: order.attemptsLeft - 1,
          reason: `${order.reason} [پله ADTV برای مهار لغزش]`,
          signalIdx: i,
        });
      }

      const friction =
        stressOneWayFriction > 0
          ? stressOneWayFriction
          : computeFrictionRate(cat, 'BUY', fillCapital, advShares * execPrice);
      const fee = fillCapital * friction;
      const netInvest = fillCapital - fee;
      const shares = Math.floor(netInvest / execPrice);
      if (shares <= 0) return false;

      const totalSpent = shares * execPrice + fee;
      if (usesGoldParking) {
        if (!withdrawFromV28Park(totalSpent, isV28_1 ? allowGoldFallback : true)) return false;
      } else if (order.tranche === 1) {
        if (vault.freeCash < totalSpent) return false;
        vault.freeCash -= totalSpent;
        const reserveNeed = Math.min(vault.freeCash, totalSpent * 1.9);
        vault.freeCash -= reserveNeed;
        vault.lockedTrancheReserve += reserveNeed;
      } else {
        const fromLock = Math.min(vault.lockedTrancheReserve, totalSpent);
        vault.lockedTrancheReserve -= fromLock;
        vault.freeCash -= totalSpent - fromLock;
      }

      const baseCommission = getBaseCommissionRate(cat, 'BUY');
      const slippageRate = Math.max(0, friction - baseCommission);
      const gapSlippageBps =
        order.signalPrice > 0
          ? Math.max(0, (execPrice - order.signalPrice) / order.signalPrice) * 10_000
          : 0;
      const slippageBps = Number((slippageRate * 10_000 + gapSlippageBps).toFixed(2));
      const execLatencyDays = Math.max(0, latencyDays);
      slippageSamplesBps.push(slippageBps);
      latencySamplesDays.push(execLatencyDays);
      totalSlippageCostToman += shares * execPrice * slippageRate;

      const nextDueDelta = isV28 ? 10 : Math.max(8, snap.optimalLagDays);
      const maxTranches = isV28 ? 2 : 3;

      const existing = vault.positions[order.symbol];
      if (existing) {
        const newShares = existing.shares + shares;
        existing.avgCost =
          (existing.shares * existing.avgCost + shares * execPrice) / newShares;
        existing.shares = newShares;
        existing.tranchesBought = Math.min(maxTranches, existing.tranchesBought + 1);
        existing.nextTrancheDueIdx = i + nextDueDelta;
        existing.lastTradeDate = day.date;
      } else {
        vault.positions[order.symbol] = {
          symbol: order.symbol,
          category: cat,
          industry: spec?.industry ?? 'METALS',
          shares,
          avgCost: execPrice,
          tranchesBought: 1,
          nextTrancheDueIdx: i + nextDueDelta,
          lastTradeDate: day.date,
          entryDate: day.date,
          entryIdx: i,
          peakPrice: execPrice,
          partialExited: false,
          pendingSplitsRemaining: isV28 ? 1 : 2,
          entryGoldRatio: snap.goldRatio,
          peakGoldRatio: snap.goldRatio,
        };
      }

      vault.tradeHistory.push({
        id: `T-${tradeSeq++}`,
        date: day.date,
        jDate: day.jDate,
        symbol: order.symbol,
        category: cat,
        side: 'BUY',
        tranche: order.tranche,
        shares,
        price: execPrice,
        grossAmount: shares * execPrice,
        feeAndSlippage: fee,
        realizedPnl: 0,
        reason: order.reason,
        slippageBps,
        latencyDays: execLatencyDays,
      });

      return true;
    };

    // 5. Execute T+1 Pending Orders
    if (flags.STRICT_T_PLUS_1 && pendingOrders.length > 0) {
      const nextQueue: PendingOrder[] = [];
      for (const ord of pendingOrders) {
        const queuedLatency = Math.max(0, i - (ord.signalIdx ?? i));
        if (ord.side === 'SELL') {
          const sold = executeSell(
            ord.symbol,
            ord.tranche >= 2 ? 0.5 : 1.0,
            ord.reason,
            queuedLatency,
            ord.signalPrice
          );
          if (!sold) abortedOrdersCount++;
        } else {
          const ok = executeBuy(ord, queuedLatency);
          if (!ok) {
            if (ord.attemptsLeft > 1) {
              nextQueue.push({ ...ord, attemptsLeft: ord.attemptsLeft - 1 });
            } else {
              abortedOrdersCount++;
            }
          }
        }
      }
      pendingOrders = nextQueue;
    }

    // 6. Portfolio Valuation & Killswitch
    let holdingsVal = 0;
    let lockedCount = 0;
    let activeSyms = 0;
    for (const sym of tradeableSymbols) {
      const b = ctx.barsBySymbolDate[sym]?.get(day.date);
      if (b) {
        activeSyms++;
        if (b.isLockedQueue) lockedCount++;
      }
    }
    for (const pos of Object.values(vault.positions)) {
      const p = getPrice(pos.symbol, day.date) || lastKnownPriceBySymbol[pos.symbol] || pos.avgCost;
      if (p > pos.peakPrice) pos.peakPrice = p;
      const snap = ctx.indicatorsBySymbol[pos.symbol]?.get(day.date);
      if (snap && snap.goldRatio > (pos.peakGoldRatio ?? 0)) {
        pos.peakGoldRatio = snap.goldRatio;
      }
      holdingsVal += pos.shares * p;
    }

    const armyGoldValue = usesGoldParking ? armyGoldUnits * goldPortfolioPrice : 0;
    const totalReceivables = vault.dpsReceivables.reduce((s, r) => s + r.amount, 0);
    const totalEquity =
      vault.freeCash +
      vault.lockedTrancheReserve +
      armyGoldValue +
      vault.safeSkimVault +
      vault.goldShieldValue +
      holdingsVal +
      totalReceivables;

    if (totalEquity > peakEquity) peakEquity = totalEquity;
    const currentDd = peakEquity > 0 ? (peakEquity - totalEquity) / peakEquity : 0;
    if (currentDd > maxDd) maxDd = currentDd;

    const goldBenchVal = goldBenchUnits * goldPrice;
    if (goldBenchVal > peakGold) peakGold = goldBenchVal;
    const gDd = peakGold > 0 ? (peakGold - goldBenchVal) / peakGold : 0;
    if (gDd > goldMaxDd) goldMaxDd = gDd;

    const liquidityShock = activeSyms > 0 && lockedCount / activeSyms > 0.55;
    const killSwitchActive =
      flags.PORTFOLIO_KILLSWITCH &&
      (currentDd >= ENGINE_CONFIG.KILLSWITCH_DD_THRESHOLD || liquidityShock);
    if (killSwitchActive) killSwitchTriggeredCount++;

    // 7. Twin Swap Arbitrage (only if twin ETF also has real uploaded data!)
    if (active.twinSwap) {
      for (const pos of Object.values(vault.positions)) {
        if (pos.category !== 'STOCK') continue;
        const twinEtf = REGISTRY_V11.find(
          (a) =>
            a.category === 'SECTOR_ETF' &&
            a.twinStock === pos.symbol &&
            day.date >= a.birthDate &&
            Boolean(ctx.datasets[a.symbol]?.length)
        );
        if (twinEtf && !vault.positions[twinEtf.symbol]) {
          const etfSnap = ctx.indicatorsBySymbol[twinEtf.symbol]?.get(day.date);
          const stockSnap = ctx.indicatorsBySymbol[pos.symbol]?.get(day.date);
          if (etfSnap && stockSnap && etfSnap.iofi > stockSnap.iofi + 0.08) {
            const sold = executeSell(
              pos.symbol,
              1.0,
              `آربیتراژ Twin Swap به صندوق بخشی ${twinEtf.symbol}`
            );
            if (sold) {
              const etfPrice = getPrice(twinEtf.symbol, day.date);
              if (etfPrice > 0) {
                const targetCap = Math.min(vault.freeCash * 0.4, totalEquity * 0.16);
                executeBuy({
                  symbol: twinEtf.symbol,
                  side: 'BUY',
                  tranche: 1,
                  targetCapital: targetCap,
                  signalPrice: etfPrice,
                  reason: `جایگزینی Twin Swap از ${pos.symbol}`,
                  attemptsLeft: 2,
                });
              }
            }
          }
        }
      }
    }

    // 8. Exit Evaluation (V28 Relative Gold Rotation vs V27 5-Layer Exit)
    for (const pos of Object.values(vault.positions)) {
      const bar = ctx.barsBySymbolDate[pos.symbol]?.get(day.date);
      const snap = ctx.indicatorsBySymbol[pos.symbol]?.get(day.date);
      const spec = resolveAssetSpec(pos.symbol);
      if (!bar || !snap) continue;

      const curPrice = bar.adjFinal;
      const profitPct = pos.avgCost > 0 ? curPrice / pos.avgCost - 1 : 0;
      const dropFromPeak = pos.peakPrice > 0 ? (pos.peakPrice - curPrice) / pos.peakPrice : 0;
      const daysHeld = i - pos.entryIdx;

      let exitFraction = 0;
      let exitReason = '';
      const dMajma = daysUntilTypicalMajma(day.jMonth, day.jDay, spec?.majmaMonth);

      if (pos.category === 'LEVERAGED_ETF') {
        // Leveraged Wave Sniper dedicated exits: TP at 70%/80% Gold percentiles or faster -10% trailing stop
        if (snap.goldCompositePct >= ENGINE_CONFIG.LEVERAGED_TAKE_PROFIT_2_PCT * scale) {
          exitFraction = 1.0;
          exitReason = 'تخلیه کامل شکارچی اهرمی (صدک ۸۰٪ طلا)';
        } else if (
          !pos.partialExited &&
          snap.goldCompositePct >= ENGINE_CONFIG.LEVERAGED_TAKE_PROFIT_1_PCT * scale
        ) {
          exitFraction = 0.5;
          exitReason = 'سیو سود پله اول شکارچی اهرمی (صدک ۷۰٪ طلا)';
        } else if (
          daysHeld >= 1 &&
          dropFromPeak >= ENGINE_CONFIG.LEVERAGED_TRAILING_STOP_PCT * scale &&
          (curPrice < snap.vwma10 || dropFromPeak >= 0.12 * scale)
        ) {
          exitFraction = 1.0;
          exitReason = 'تریلینگ استاپ سریع اهرمی (-۱۰٪ افت از قله برای کنترل فرسایش اهرم)';
        }
      } else if (isV28) {
        const entryR = pos.entryGoldRatio ?? snap.goldRatio;
        const peakR = pos.peakGoldRatio ?? snap.goldRatio;
        const stopMult = 1 - 0.08 * scale;

        if (
          active.preMajma &&
          pos.category === 'STOCK' &&
          dMajma <= ENGINE_CONFIG.PRE_MAJMA_EXIT_DAYS &&
          dMajma >= 0 &&
          (profitPct >= 0.05 || snap.goldCompositePct > 0.4 * scale)
        ) {
          exitFraction = 1.0;
          exitReason = 'خروج پیش از مجمع (V28)';
        } else if (entryR > 0 && snap.goldRatio <= entryR * stopMult) {
          exitFraction = 1.0;
          exitReason = 'حد ضرر نسبی سریع ۸٪ عقب‌ماندگی از طلا (V28)';
        } else if (snap.goldRatioZValid && snap.goldRatioZ250 >= 1.4 * scale) {
          exitFraction = 1.0;
          exitReason = `حد سود ۲: اشباع نسبی طلا Z_250=${snap.goldRatioZ250.toFixed(2)} ≥ +1.40 (V28)`;
        } else if (
          peakR > 0 &&
          snap.goldRatio <= peakR * stopMult &&
          snap.goldRatio < snap.goldRatioSma10
        ) {
          exitFraction = 1.0;
          exitReason = 'حد سود ۲: افت ۸٪ نسبت R_t از قله و شکست SMA_10 (V28)';
        } else if (!pos.partialExited && snap.goldRatioZValid && snap.goldRatioZ250 >= 0.8 * scale) {
          exitFraction = 0.5;
          exitReason = `حد سود ۱ (۵۰٪ حجم): Z_250=${snap.goldRatioZ250.toFixed(2)} ≥ +0.80 (V28)`;
        }
      } else {
        if (
          active.preMajma &&
          pos.category === 'STOCK' &&
          dMajma <= ENGINE_CONFIG.PRE_MAJMA_EXIT_DAYS &&
          dMajma >= 0 &&
          (profitPct >= 0.05 || snap.goldCompositePct > 0.4 * scale)
        ) {
          exitFraction = 1.0;
          exitReason = 'خروج پیش از مجمع (سود ≥ ۵٪ یا صدک طلا > ۴۰٪)';
        } else if (
          active.saffron &&
          pos.category === 'COMMODITY_ETF' &&
          (day.jMonth >= 11 || day.jMonth <= 4) &&
          profitPct >= 0.15 * scale
        ) {
          exitFraction = 1.0;
          exitReason = 'خروج فصلی زعفران (بهمن–تیر با سود ≥ ۱۵٪)';
        } else if (
          snap.goldCompositePct >= 0.85 * scale ||
          (active.iofi &&
            snap.iofi <= ENGINE_CONFIG.IOFI_CEILING_TRAP * scale &&
            snap.apathyRatio >= ENGINE_CONFIG.APATHY_MIN_RATIO)
        ) {
          exitFraction = 1.0;
          exitReason =
            snap.goldCompositePct >= 0.85 * scale
              ? 'تخلیه پله دوم (اشباع صدک ۸۵٪ طلا)'
              : 'تله سقف حقوقی (IOFI ≤ -0.18 & Apathy ≥ 1.4x)';
        } else if (!pos.partialExited && snap.goldCompositePct >= 0.75 * scale) {
          exitFraction = 0.5;
          exitReason = 'تخلیه پله اول در صدک ۷۵٪ طلا';
        } else if (
          pos.peakPrice >= pos.avgCost * (1 + 0.4 * scale) &&
          dropFromPeak >= 0.1 * scale &&
          curPrice < snap.vwma10
        ) {
          exitFraction = 1.0;
          exitReason = 'تریلینگ استاپ کلان (+۴۰٪ رشد، افت ۱۰٪ و شکست VWMA_10)';
        } else if (
          active.antiZombie &&
          daysHeld >= Math.round(185 * scale) &&
          curPrice < snap.vwma20 &&
          profitPct < (lastKnownAkhza > 0 ? lastKnownAkhza * (daysHeld / 242) * 0.65 : 0.05)
        ) {
          exitFraction = 1.0;
          exitReason = 'ضد رسوب Anti-Zombie (۱۸۵+ روز، زیر VWMA_20)';
        }
      }

      if (exitFraction > 0) {
        if (flags.STRICT_T_PLUS_1) {
          pendingOrders.push({
            symbol: pos.symbol,
            side: 'SELL',
            tranche: exitFraction < 1 ? 2 : 1,
            targetCapital: 0,
            signalPrice: curPrice,
            reason: exitReason,
            attemptsLeft: 1,
            signalIdx: i,
          });
        } else {
          executeSell(pos.symbol, exitFraction, exitReason, 0, curPrice);
        }
      }
    }

    // 9. Follow-Up Tranches (V28: 2 tranches; V28.1 & V27/KISS: 3 tranches)
    if (!killSwitchActive) {
      for (const pos of Object.values(vault.positions)) {
        const maxTranches = isV28 ? 2 : 3;
        if (pos.tranchesBought >= maxTranches || i < pos.nextTrancheDueIdx) continue;
        const snap = ctx.indicatorsBySymbol[pos.symbol]?.get(day.date);
        const bar = ctx.barsBySymbolDate[pos.symbol]?.get(day.date);
        if (!snap || !bar || bar.isLockedQueue) continue;

        if (isV28) {
          if (snap.goldRatio > snap.goldRatioSma20) {
            const trancheCap = totalEquity * ENGINE_CONFIG.MAX_SYMBOL_WEIGHT * 0.5;
            const ord: PendingOrder = {
              symbol: pos.symbol,
              side: 'BUY',
              tranche: 2,
              targetCapital: trancheCap,
              signalPrice: bar.adjFinal,
              reason: 'تکمیل پله ۲ V28 (+۵۰٪ پس از ۱۰ روز کاری با حفظ R_t > SMA_20)',
              attemptsLeft: 3,
              signalIdx: i,
            };
            if (flags.STRICT_T_PLUS_1) pendingOrders.push(ord);
            else executeBuy(ord, 0);
          }
        } else {
          const maxAllowedGold =
            pos.category === 'COMMODITY_ETF'
              ? ENGINE_CONFIG.GOLD_ENTRY_MAX_PCT_SAFFRON * scale
              : ENGINE_CONFIG.GOLD_ENTRY_MAX_PCT_STOCK * scale;

          const ratioConfirm = isV28_1 || pos.category === 'LEVERAGED_ETF' ? snap.goldRatio > snap.goldRatioSma20 : true;
          const v281FundingPool = isV28_1
            ? vault.freeCash +
              ((pos.category === 'SECTOR_ETF' &&
                (flags.USE_BARBELL_80_20_GOLD
                  ? snap.goldRatio > snap.goldRatioSma20
                  : snap.goldRatioSma5 > snap.goldRatioSma20 * 1.02)) ||
              (pos.category === 'LEVERAGED_ETF' && flags.USE_BARBELL_80_20_GOLD)
                ? armyGoldUnits * goldPortfolioPrice
                : 0)
            : Infinity;
          if (
            v281FundingPool >= 60_000_000 &&
            snap.goldCompositePct <= maxAllowedGold &&
            bar.adjFinal >= snap.vwma20 * 0.98 &&
            ratioConfirm
          ) {
            const nextTranche = pos.tranchesBought + 1;
            const trancheWeightBase =
              pos.category === 'LEVERAGED_ETF'
                ? ENGINE_CONFIG.LEVERAGED_MAX_PER_SYMBOL_WEIGHT
                : 0.16;
            const trancheCap =
              totalEquity * trancheWeightBase * ENGINE_CONFIG.TRANCHE_WEIGHTS[nextTranche - 1];
            const ord: PendingOrder = {
              symbol: pos.symbol,
              side: 'BUY',
              tranche: nextTranche,
              targetCapital: trancheCap,
              signalPrice: bar.adjFinal,
              reason:
                pos.category === 'LEVERAGED_ETF'
                  ? `تکمیل پله ${nextTranche} شکارچی اهرمی (R_t > SMA_20)`
                  : isV28_1
                  ? `تکمیل پله ${nextTranche} V28.1 (KISS + R_t > SMA_20)`
                  : `تکمیل پله ${nextTranche} (فاصله وقفه ${snap.optimalLagDays} روز)`,
              attemptsLeft: 3,
              signalIdx: i,
            };
            if (flags.STRICT_T_PLUS_1) pendingOrders.push(ord);
            else executeBuy(ord, 0);
          }
        }
      }
    }

    // 10. Entry Scan on REAL symbols only (V28.1 Hybrid KISS / Leveraged Wave Sniper / V28 / V27)
    const heldCount = Object.keys(vault.positions).length;
    const idleArmyAvailable = usesGoldParking
      ? vault.freeCash + armyGoldUnits * goldPortfolioPrice
      : vault.freeCash;
    const isNarrowBandCrisisToday = Boolean(
      flags.USE_QUEUE_AND_BAND_GUARD && ctx.narrowBandCrisisByDate.get(day.date)
    );
    const marketFlow5D = ctx.marketFlow5DByDate.get(day.date);
    const prev20MacroDay = ctx.calendar[Math.max(startIdx, i - 20)];
    const prev20Macro = prev20MacroDay
      ? getMacroForDate(prev20MacroDay.date, prev20MacroDay.jDate)
      : macro;
    const prevFxGapPct =
      prev20Macro.usdFreeRate && prev20Macro.usdFxRate > 0
        ? ((prev20Macro.usdFreeRate - prev20Macro.usdFxRate) / prev20Macro.usdFxRate) * 100
        : undefined;
    const fxGapAssessment = flags.USE_FX_GAP_TRAP_FILTER
      ? evaluateFxGapMacroSignal({
          usdFreeToman: macro.usdFreeRate ?? 0,
          usdTavafoqiToman: macro.usdFxRate ?? 0,
          prevFxGapPct,
        })
      : null;

    if (
      !killSwitchActive &&
      !isNarrowBandCrisisToday &&
      heldCount < ENGINE_CONFIG.MAX_SLOTS &&
      idleArmyAvailable > 60_000_000
    ) {
      const industryCounts: Record<string, number> = {};
      let saffronCount = 0;
      let currentLevExposure = 0;
      for (const p of Object.values(vault.positions)) {
        industryCounts[p.industry] = (industryCounts[p.industry] ?? 0) + 1;
        if (p.category === 'COMMODITY_ETF') saffronCount++;
        if (p.category === 'LEVERAGED_ETF') {
          const lp = getPrice(p.symbol, day.date) || lastKnownPriceBySymbol[p.symbol] || p.avgCost;
          currentLevExposure += p.shares * lp;
        }
      }
      const maxLevGroupBudget =
        ENGINE_CONFIG.ARMY_CAPITAL_TOMAN * ENGINE_CONFIG.LEVERAGED_GROUP_MAX_WEIGHT;
      const marketBreadthPct = ctx.marketBreadthGoldPctByDate.get(day.date) ?? 0.5;

      const candidates: {
        sym: string;
        cat: AssetCategory;
        score: number;
        reason: string;
        price: number;
        fundingPool: number;
        maxCapOverride?: number;
      }[] = [];

      for (const sym of tradeableSymbols) {
        if (vault.positions[sym]) continue;
        if ((vault.cooldownUntilIdx[sym] ?? 0) > i) continue;

        const spec = resolveAssetSpec(sym);
        const cat = spec?.category ?? 'SECTOR_ETF';
        const ind = spec?.industry ?? 'METALS';

        if (cat === 'LEVERAGED_ETF' && !flags.USE_LEVERAGED_WAVE_SNIPER) {
          continue;
        }
        if (cat === 'COMMODITY_ETF' && (!active.saffron || saffronCount >= ENGINE_CONFIG.MAX_SAFFRON_SLOTS)) {
          continue;
        }
        if ((industryCounts[ind] ?? 0) >= ENGINE_CONFIG.MAX_PER_INDUSTRY) continue;

        const bar = ctx.barsBySymbolDate[sym]?.get(day.date);
        const snap = ctx.indicatorsBySymbol[sym]?.get(day.date);
        if (!bar || !snap || bar.isLockedQueue) continue;

        // Iran Market Intelligence: 5-Day Liquidity Freeze Guard
        if (
          flags.USE_MARKET_FLOW_5D_CONFIRM &&
          marketFlow5D &&
          cat !== 'COMMODITY_ETF' &&
          marketFlow5D.liquidityRatio5v20 < 0.65
        ) {
          continue;
        }

        // Dedicated Leveraged Wave Sniper Entry Check (uses Gold-Adjusted Drawdown to catch real crashes under 45% inflation)
        if (cat === 'LEVERAGED_ETF' && flags.USE_LEVERAGED_WAVE_SNIPER) {
          const remainingLevRoom = Math.max(0, maxLevGroupBudget - currentLevExposure);
          if (remainingLevRoom < 60_000_000) continue;
          const effectiveLevDrawdown = Math.min(
            snap.drawdownFromPeak,
            snap.goldRatioDrawdownFromPeak
          );
          if (effectiveLevDrawdown > -ENGINE_CONFIG.LEVERAGED_MIN_DRAWDOWN_FROM_PEAK) continue;
          const levBreadthCeiling =
            effectiveLevDrawdown <= -0.38
              ? Math.max(ENGINE_CONFIG.LEVERAGED_BREADTH_MAX_PCT, 0.35)
              : ENGINE_CONFIG.LEVERAGED_BREADTH_MAX_PCT;
          if (marketBreadthPct >= levBreadthCeiling * scale) continue;
          if (snap.goldCompositePct > ENGINE_CONFIG.GOLD_ENTRY_MAX_PCT_STOCK * scale) continue;
          if (snap.goldRatio <= snap.goldRatioSma20 || bar.adjFinal < snap.vwma20) continue;

          // Leveraged NAV Bubble / Froth Guard: live mode enforces exact +4% Price-vs-NAV;
          // historical OHLCV backtest (without daily NAV) blocks TSE buyer-queue intraday premium
          // (close > final + 4%), mid-rally froth chasing (> +18% vs VWMA10 once out of deep bottom),
          // and extreme parabolic blow-offs (> +35% vs VWMA10), without choking valid 2x crash-bottom rebounds.
          let levDiscountBoost = 1.0;
          if (flags.USE_LEVERAGED_BUBBLE_GUARD) {
            const intradayPremiumPct =
              bar.final > 0 ? ((bar.close - bar.final) / bar.final) * 100 : 0;
            const levStretch10Pct =
              snap.vwma10 > 0 ? ((bar.adjFinal - snap.vwma10) / snap.vwma10) * 100 : 0;
            const isMidRallyFroth = snap.goldCompositePct > 0.2 && levStretch10Pct > 18.0;
            if (
              intradayPremiumPct > LEVERAGED_BUBBLE_HARD_GUARD_PCT ||
              isMidRallyFroth ||
              levStretch10Pct > 35.0
            ) {
              continue;
            }
            if (intradayPremiumPct <= 0 && levStretch10Pct <= 8.0) {
              levDiscountBoost = 1.12;
            }
          }

          // 5-Day Market Flow Confirmation for Leveraged entries:
          // Require healthy 5D/20D liquidity (>= 0.75) and block only extreme retail panic stampedes (< -0.22),
          // because institutional bottom-sweeping naturally creates moderate negative retail net flow at crash troughs.
          if (
            flags.USE_MARKET_FLOW_5D_CONFIRM &&
            marketFlow5D &&
            (!marketFlow5D.isLiquidityHealthy || marketFlow5D.netRetailFlowRatio5D < -0.22)
          ) {
            continue;
          }

          const levPool =
            isV28_1 && !flags.USE_BARBELL_80_20_GOLD ? vault.freeCash : idleArmyAvailable;
          if (levPool < 60_000_000) continue;

          const targetGroupBudget =
            ENGINE_CONFIG.ARMY_CAPITAL_TOMAN * ENGINE_CONFIG.LEVERAGED_GROUP_TARGET_WEIGHT;
          const capPerPos = Math.min(
            remainingLevRoom,
            targetGroupBudget * ENGINE_CONFIG.TRANCHE_WEIGHTS[0]
          );
          const ddDepth = Math.abs(effectiveLevDrawdown);
          const relMom = snap.goldRatio / Math.max(1e-9, snap.goldRatioSma20) - 1;
          const score =
            ((1 - snap.goldCompositePct) * 2.5 + ddDepth * 3.0 + relMom * 6.0) *
            1.15 *
            levDiscountBoost;

          candidates.push({
            sym,
            cat,
            score,
            price: bar.adjFinal,
            fundingPool: levPool,
            maxCapOverride: capPerPos,
            reason: `شکارچی اهرمی پله ۱ (پهنای بازار ${(marketBreadthPct * 100).toFixed(0)}٪، ریزش حقیقی به طلا ${(Math.abs(snap.goldRatioDrawdownFromPeak) * 100).toFixed(0)}٪ / اسمی ${(Math.abs(snap.drawdownFromPeak) * 100).toFixed(0)}٪، R_t > SMA_20 و VWMA_20)`,
          });
          continue;
        }

        if (isV28_1) {
          // Rule 3: 100% Tax-Free Sector ETF Priority (Single stocks ONLY allowed before 1402 when Sector ETFs did not exist)
          if (cat === 'STOCK') {
            if (day.jYear >= 1402) continue;
            const hasBornSameIndustryEtf = tradeableSymbols.some((s2) => {
              const s2Spec = resolveAssetSpec(s2);
              return (
                s2Spec?.category === 'SECTOR_ETF' &&
                s2Spec.industry === ind &&
                day.date >= s2Spec.birthDate &&
                Boolean(ctx.barsBySymbolDate[s2]?.get(day.date))
              );
            });
            if (hasBornSameIndustryEtf) continue;

            const dMajma = daysUntilTypicalMajma(day.jMonth, day.jDay, spec?.majmaMonth);
            if (dMajma >= 0 && dMajma <= ENGINE_CONFIG.MAJMA_LOCK_DAYS_BEFORE) {
              continue;
            }
          }

          // Rule 4: KISS Entry Trigger (Gold percentile < 28% for equity/ETF or <= 36% for Saffron + R_t > SMA_20(R_t))
          if (cat === 'COMMODITY_ETF') {
            if (snap.goldCompositePct > ENGINE_CONFIG.GOLD_ENTRY_MAX_PCT_SAFFRON * scale) continue;
          } else {
            if (snap.goldCompositePct >= ENGINE_CONFIG.GOLD_ENTRY_MAX_PCT_STOCK * scale) continue;
          }
          if (snap.goldRatio <= snap.goldRatioSma20) continue;
          if (bar.adjFinal < snap.vwma20) continue;

          // Funding Pecking Order Rules 1 & 2:
          // Fixed-Income (vault.freeCash) funds 100% first; in 80/20 Barbell mode SECTOR_ETF rotates smoothly from Gold Park on R_t > SMA_20
          const canDrawGold =
            cat === 'SECTOR_ETF' &&
            (flags.USE_BARBELL_80_20_GOLD
              ? snap.goldRatio > snap.goldRatioSma20
              : snap.goldRatioSma5 > snap.goldRatioSma20 * 1.02);
          const symFundingPool =
            vault.freeCash + (canDrawGold ? armyGoldUnits * goldPortfolioPrice : 0);
          if (symFundingPool < 60_000_000) continue;

          // 3x Round-Trip Friction Entry Filter: expected upside to Gold channel ceiling >= 3 * total round-trip friction
          const advValEst = Math.max(snap.adv20, bar.volume, 100_000) * bar.adjFinal;
          const sampleCap = Math.min(
            totalEquity * ENGINE_CONFIG.MAX_SYMBOL_WEIGHT * ENGINE_CONFIG.TRANCHE_WEIGHTS[0],
            symFundingPool * 0.9
          );
          const estRtFriction =
            stressOneWayFriction > 0
              ? stressOneWayFriction * 2
              : computeFrictionRate(cat, 'BUY', sampleCap, advValEst) +
                computeFrictionRate(cat, 'SELL', sampleCap, advValEst);
          if (snap.expectedProfitToGoldCeiling < 3 * estRtFriction) continue;

          // Iran FX Gap Anti-Value-Trap Filter (export Sector ETFs / Stocks)
          const fxTrapActive =
            cat !== 'COMMODITY_ETF' && fxGapAssessment?.regime === 'VALUE_TRAP_WARNING';
          if (fxTrapActive && snap.goldRatio <= snap.goldRatioSma20 * 1.012) {
            continue;
          }
          const fxScoreBoost =
            cat !== 'COMMODITY_ETF' && fxGapAssessment?.regime === 'CONVERGENCE_BULLISH'
              ? 1.15
              : 1.0;

          const relMomentum = snap.goldRatio / Math.max(1e-9, snap.goldRatioSma20) - 1;
          const etfBoost = cat === 'SECTOR_ETF' ? 1.25 : 1.0;
          const score =
            ((1 - snap.goldCompositePct) * 2.5 + relMomentum * 6 + Math.max(0, snap.iofi) * 1.5) *
            etfBoost *
            fxScoreBoost;

          candidates.push({
            sym,
            cat,
            score,
            price: bar.adjFinal,
            fundingPool: symFundingPool,
            maxCapOverride: fxTrapActive
              ? Math.min(
                  totalEquity * ENGINE_CONFIG.MAX_SYMBOL_WEIGHT * ENGINE_CONFIG.TRANCHE_WEIGHTS[0] * 0.65,
                  symFundingPool * 0.9
                )
              : undefined,
            reason: `ورود پله ۱ V28.1 (${cat === 'SECTOR_ETF' ? 'ETF بخشی، ' : cat === 'COMMODITY_ETF' ? 'زعفران، ' : 'پیش از ۱۴۰۲، '}سود موردانتظار ${(snap.expectedProfitToGoldCeiling * 100).toFixed(1)}٪ ≥ 3x اصطکاک ${(estRtFriction * 300).toFixed(1)}٪${fxTrapActive ? ' · تعدیل شکاف ارزی ۶۵٪' : ''})`,
          });
        } else if (isV28) {
          if (!snap.goldRatioZValid) continue;
          const zMax = -1.2 * scale;
          if (snap.goldRatioZ250 > zMax) continue;
          if (snap.goldRatio <= snap.goldRatioSma20) continue;
          if (bar.adjFinal <= snap.vwma20) continue;

          const baseScore =
            Math.abs(snap.goldRatioZ250) *
            (1 + Math.max(0, snap.goldRatio / Math.max(1e-9, snap.goldRatioSma20) - 1) * 4);
          const priorityMult = cat === 'SECTOR_ETF' ? 1.5 : 1.0;
          const score = baseScore * priorityMult;

          candidates.push({
            sym,
            cat,
            score,
            price: bar.adjFinal,
            fundingPool: idleArmyAvailable,
            reason: `ورود پله ۱ V28 (${cat === 'SECTOR_ETF' ? 'اولویت 1.5x SECTOR_ETF، ' : ''}Z_250=${snap.goldRatioZ250.toFixed(2)})`,
          });
        } else {
          const goldCap =
            cat === 'COMMODITY_ETF'
              ? ENGINE_CONFIG.GOLD_ENTRY_MAX_PCT_SAFFRON * scale
              : ENGINE_CONFIG.GOLD_ENTRY_MAX_PCT_STOCK * scale;
          if (snap.goldCompositePct > goldCap) continue;

          if (bar.adjFinal < snap.vwma20 || snap.vwma10 < snap.vwma20 * 0.985) continue;

          if (active.micro) {
            if (snap.alphaT < 0.15 || snap.closingGap < -0.025 || snap.obi5Tick < -0.35) continue;
          }

          if (active.iofi) {
            const minIofi = flags.KISS_CORE_ONLY
              ? 0.04
              : ENGINE_CONFIG.IOFI_FLOOR_SWEEP * scale;
            if (snap.iofi < minIofi) continue;
          }

          if (active.corr && snap.spearmanCorr < -0.25) continue;

          if (active.macro && snap.macroScore < 0.7) continue;

          const dMajma = daysUntilTypicalMajma(day.jMonth, day.jDay, spec?.majmaMonth);
          if (cat === 'STOCK' && dMajma >= 0 && dMajma <= ENGINE_CONFIG.MAJMA_LOCK_DAYS_BEFORE) {
            continue;
          }
          if (cat === 'COMMODITY_ETF' && day.jMonth >= 7 && day.jMonth <= 9) {
            continue;
          }

          const seasonalBoost = active.seasonal ? snap.seasonalMultiplier : 1.0;
          const score =
            (1 - snap.goldCompositePct) * 2 +
            snap.iofi * 3 +
            (active.macro ? snap.macroScore : 1) * seasonalBoost;

          candidates.push({
            sym,
            cat,
            score,
            price: bar.adjFinal,
            fundingPool: vault.freeCash,
            reason: `ورود پله ۱ (صدک طلا ${(snap.goldCompositePct * 100).toFixed(0)}٪، IOFI=${snap.iofi.toFixed(2)})`,
          });
        }
      }

      candidates.sort((a, b) => b.score - a.score);
      if (candidates.length > 0) {
        const pick = candidates[0];
        const seasonalMult =
          !usesGoldParking && active.seasonal
            ? ctx.indicatorsBySymbol[pick.sym]?.get(day.date)?.seasonalMultiplier ?? 1.0
            : 1.0;
        const maxSymbolCap = totalEquity * ENGINE_CONFIG.MAX_SYMBOL_WEIGHT;
        const baseFirstTranche = isV28_1
          ? Math.min(maxSymbolCap * ENGINE_CONFIG.TRANCHE_WEIGHTS[0], pick.fundingPool * 0.95)
          : isV28
          ? Math.min(maxSymbolCap * 0.5, idleArmyAvailable * 0.45)
          : Math.min(
              maxSymbolCap * ENGINE_CONFIG.TRANCHE_WEIGHTS[0] * seasonalMult,
              vault.freeCash * 0.35
            );
        const firstTrancheCap =
          pick.maxCapOverride !== undefined
            ? Math.min(pick.maxCapOverride, pick.fundingPool * 0.95)
            : baseFirstTranche;
        const ord: PendingOrder = {
          symbol: pick.sym,
          side: 'BUY',
          tranche: 1,
          targetCapital: firstTrancheCap,
          signalPrice: pick.price,
          reason: pick.reason,
          attemptsLeft: 3,
          signalIdx: i,
        };
        if (flags.STRICT_T_PLUS_1) pendingOrders.push(ord);
        else executeBuy(ord, 0);
      }
    }

    // 11. Periodic Classical Markowitz Mean-Variance Auto-Rebalancing (Strictly Causal, every 20 trading days)
    if (
      flags.USE_MARKOWITZ_AUTO_REBALANCE &&
      !killSwitchActive &&
      elapsedDays > 0 &&
      elapsedDays % 20 === 0 &&
      i >= 60
    ) {
      const heldPositions = Object.values(vault.positions).filter((p) => p.shares > 0);
      if (heldPositions.length >= 2) {
        const lookbackStart = Math.max(0, i - 60);
        const assetSymbols = heldPositions.map((p) => p.symbol);
        const returnsMatrix: number[][] = assetSymbols.map(() => []);
        const prevPrices = new Map<string, number>();

        for (let k = lookbackStart; k <= i; k++) {
          const dStr = ctx.calendar[k].date;
          if (k === lookbackStart) {
            for (const sym of assetSymbols) {
              const p0 = getPrice(sym, dStr) || lastKnownPriceBySymbol[sym] || vault.positions[sym].avgCost;
              prevPrices.set(sym, Math.max(1, p0));
            }
            continue;
          }
          for (let aIdx = 0; aIdx < assetSymbols.length; aIdx++) {
            const sym = assetSymbols[aIdx];
            const prevP = prevPrices.get(sym) ?? 1;
            const curP = getPrice(sym, dStr) || prevP;
            returnsMatrix[aIdx].push(prevP > 0 ? curP / prevP - 1 : 0);
            prevPrices.set(sym, curP);
          }
        }

        if ((returnsMatrix[0]?.length ?? 0) >= 20) {
          const rfAnnual =
            ctx.fixedIncomeYieldSummary?.effectiveAnnualRatePct
              ? ctx.fixedIncomeYieldSummary.effectiveAnnualRatePct / 100
              : 0.3;
          const solved = solveMarkowitzWeights(returnsMatrix, {
            method: 'MARKOWITZ_MAX_SHARPE',
            riskFreeAnnualRate: rfAnnual,
            maxWeight: Math.max(0.45, 1 / assetSymbols.length),
            shrinkage: 0.3,
          });

          const curValues = heldPositions.map((p) => {
            const px = getPrice(p.symbol, day.date) || lastKnownPriceBySymbol[p.symbol] || p.avgCost;
            return p.shares * px;
          });
          const sleeveTotal = curValues.reduce((a, b) => a + b, 0);

          if (sleeveTotal > 200_000_000) {
            // First trim overweight holdings (> +8% drift)
            for (let idx = 0; idx < heldPositions.length; idx++) {
              const pos = heldPositions[idx];
              const curW = curValues[idx] / sleeveTotal;
              const targetW = solved.weights[idx] ?? curW;
              if (curW - targetW > 0.08) {
                const trimFrac = Math.min(0.65, (curW - targetW) / curW);
                if (trimFrac >= 0.1) {
                  executeSell(
                    pos.symbol,
                    trimFrac,
                    `بازتوزیع خودکار مارکویتز (کاهش وزن از ${(curW * 100).toFixed(0)}٪ به ${(targetW * 100).toFixed(0)}٪)`,
                    0
                  );
                }
              }
            }
            // Then add to underweight holdings (< -8% drift) using available cash
            for (let idx = 0; idx < heldPositions.length; idx++) {
              const pos = heldPositions[idx];
              if (!vault.positions[pos.symbol]) continue;
              const curW = curValues[idx] / sleeveTotal;
              const targetW = solved.weights[idx] ?? curW;
              if (targetW - curW > 0.08) {
                const addCap = (targetW - curW) * sleeveTotal;
                const px = getPrice(pos.symbol, day.date) || lastKnownPriceBySymbol[pos.symbol] || pos.avgCost;
                if (addCap >= 80_000_000 && px > 0) {
                  executeBuy(
                    {
                      symbol: pos.symbol,
                      side: 'BUY',
                      tranche: pos.tranchesBought,
                      targetCapital: addCap,
                      signalPrice: px,
                      reason: `بازتوزیع خودکار مارکویتز (افزایش وزن از ${(curW * 100).toFixed(0)}٪ به ${(targetW * 100).toFixed(0)}٪)`,
                      attemptsLeft: 2,
                      signalIdx: i,
                    },
                    0
                  );
                }
              }
            }
          }
        }
      }
    }

    const realFactor = startCpi > 0 ? lastKnownCpi / startCpi : 1;
    equityCurve.push({
      date: day.date,
      jDate: day.jDate,
      totalEquity,
      realEquity: totalEquity / realFactor,
      goldBenchmark: goldBenchVal,
      realGoldBenchmark: goldBenchVal / realFactor,
      drawdownPct: currentDd * 100,
      freeCash: vault.freeCash,
      lockedReserve: vault.lockedTrancheReserve,
      safeSkimVault: vault.safeSkimVault,
      goldShield: vault.goldShieldValue + armyGoldValue,
      cpiIndex: lastKnownCpi,
    });
  }

  const lastDay = ctx.calendar[ctx.calendar.length - 1];
  for (const pos of Object.values(vault.positions)) {
    const lastPrice =
      getPrice(pos.symbol, lastDay.date) || lastKnownPriceBySymbol[pos.symbol] || pos.avgCost;
    const unreal = (lastPrice - pos.avgCost) * pos.shares;
    const key =
      pos.category === 'STOCK'
        ? 'STOCK'
        : pos.category === 'SECTOR_ETF'
        ? 'SECTOR_ETF'
        : pos.category === 'LEVERAGED_ETF'
        ? 'LEVERAGED_ETF'
        : 'COMMODITY_ETF';
    attributionMap[key].pnl += unreal;
  }

  const finalPoint = equityCurve[equityCurve.length - 1];
  const realStratMetrics = calculatePreciseRealCagr(
    ENGINE_CONFIG.BASE_CAPITAL_TOMAN,
    finalPoint.totalEquity,
    startDay.date,
    endDay.date,
    undefined,
    startCpi,
    lastKnownCpi
  );
  const realGoldMetrics = calculatePreciseRealCagr(
    ENGINE_CONFIG.BASE_CAPITAL_TOMAN,
    finalPoint.goldBenchmark,
    startDay.date,
    endDay.date,
    undefined,
    startCpi,
    lastKnownCpi
  );
  const cagrPct = realStratMetrics.nominalCagrPct;
  const realCagrPct = realStratMetrics.realCagrPct;
  const goldCagrPct = realGoldMetrics.nominalCagrPct;
  const realGoldCagrPct = realGoldMetrics.realCagrPct;

  const dailyRets: number[] = [];
  for (let i = 1; i < equityCurve.length; i++) {
    dailyRets.push(equityCurve[i].totalEquity / equityCurve[i - 1].totalEquity - 1);
  }
  const meanRet = dailyRets.reduce((a, b) => a + b, 0) / Math.max(1, dailyRets.length);
  const stdRet = Math.sqrt(
    dailyRets.reduce((s, r) => s + Math.pow(r - meanRet, 2), 0) / Math.max(1, dailyRets.length)
  );
  const sharpeRatio = stdRet > 0 ? (meanRet / stdRet) * Math.sqrt(242) : 0;

  const totalNetPnl = finalPoint.totalEquity - ENGINE_CONFIG.BASE_CAPITAL_TOMAN;
  const labels: Record<keyof typeof attributionMap, string> = {
    STOCK: 'سهام منفرد (نمادهای واقعی بارگذاری‌شده)',
    SECTOR_ETF: 'صندوق‌های بخشی (SECTOR_ETF)',
    LEVERAGED_ETF: 'صندوق‌های اهرمی (اهرم، شتاب، موج، توان، جهش، بیدار)',
    COMMODITY_ETF: 'صندوق‌های کالایی زعفران (سافرون، نهال، سحرخیز، سافران)',
    GOLD_SHIELD: isV28_1
      ? `سپر طلا + پارک ۶۰٪ نقدینگی V28.1 (${goldSym})`
      : isV28
      ? `سپر طلا + پارک ۶۰٪ نقدینگی V28 (${goldSym})`
      : `سپر طلا (۱۰B پایه — ${goldSym})`,
    FIXED_INCOME:
      ctx.fixedIncomeYieldSummary.source === 'REAL_ETF_CSV'
        ? `سود ETF درآمد ثابت واقعی (${ctx.fixedIncomeYieldSummary.loadedSymbols.join('، ')})`
        : flags.USE_FIXED_INCOME_ETF
        ? 'سود ETF درآمد ثابت (جدول واقعی ۱۳۹۹–۱۴۰۵)'
        : 'سود اخزا (جدول واقعی YTM ۱۳۹۹–۱۴۰۵)',
  };

  const pnlAttribution: PnLAttributionRow[] = (
    Object.keys(attributionMap) as Array<keyof typeof attributionMap>
  ).map((k) => {
    const row = attributionMap[k];
    return {
      source: labels[k],
      sourceKey: k,
      realizedAndUnrealizedPnl: row.pnl,
      contributionPct:
        Math.abs(totalNetPnl) > 1 ? (row.pnl / Math.abs(totalNetPnl)) * 100 : 0,
      tradesCount: row.trades,
      winRatePct: row.trades > 0 ? (row.wins / row.trades) * 100 : 0,
    };
  });

  const byYear = new Map<number, EquityPoint[]>();
  for (const pt of equityCurve) {
    const jy = Number(pt.jDate.split('-')[0]);
    if (!byYear.has(jy)) byYear.set(jy, []);
    byYear.get(jy)!.push(pt);
  }

  const tradesByYear = new Map<number, number>();
  for (const tr of vault.tradeHistory) {
    const jy = Number(tr.jDate.split('-')[0]);
    tradesByYear.set(jy, (tradesByYear.get(jy) ?? 0) + 1);
  }

  const yearlyPerformance: YearlyPerformanceRow[] = [];
  for (const [jy, pts] of Array.from(byYear.entries()).sort((a, b) => a[0] - b[0])) {
    const first = pts[0];
    const last = pts[pts.length - 1];
    const strategyReturnPct = (last.totalEquity / first.totalEquity - 1) * 100;
    const goldReturnPct = (last.goldBenchmark / first.goldBenchmark - 1) * 100;
    const cpiInflationPct = (last.cpiIndex / first.cpiIndex - 1) * 100;
    const realStrategyReturnPct = (last.realEquity / first.realEquity - 1) * 100;
    const realGoldReturnPct = (last.realGoldBenchmark / first.realGoldBenchmark - 1) * 100;

    let yPeak = first.totalEquity;
    let yMaxDd = 0;
    for (const p of pts) {
      if (p.totalEquity > yPeak) yPeak = p.totalEquity;
      const d = ((yPeak - p.totalEquity) / yPeak) * 100;
      if (d > yMaxDd) yMaxDd = d;
    }

    yearlyPerformance.push({
      jalaliYear: jy,
      startEquity: first.totalEquity,
      endEquity: last.totalEquity,
      strategyReturnPct,
      goldReturnPct,
      cpiInflationPct,
      realStrategyReturnPct,
      realGoldReturnPct,
      maxDrawdownPct: yMaxDd,
      tradesCount: tradesByYear.get(jy) ?? 0,
    });
  }

  const simEndTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const sortedSlippage = [...slippageSamplesBps].sort((a, b) => a - b);
  const totalAnalyzed = slippageSamplesBps.length;
  const p95Idx =
    totalAnalyzed > 0
      ? Math.min(totalAnalyzed - 1, Math.max(0, Math.ceil(totalAnalyzed * 0.95) - 1))
      : 0;
  const executionDiagnostics: ExecutionDiagnostics = {
    engineComputeMs: Number(Math.max(0.01, simEndTime - simStartTime).toFixed(2)),
    totalTradesAnalyzed: totalAnalyzed,
    avgSlippageBps:
      totalAnalyzed > 0
        ? Number((slippageSamplesBps.reduce((s, v) => s + v, 0) / totalAnalyzed).toFixed(2))
        : 0,
    p95SlippageBps: totalAnalyzed > 0 ? Number(sortedSlippage[p95Idx].toFixed(2)) : 0,
    maxSlippageBps:
      totalAnalyzed > 0 ? Number(sortedSlippage[totalAnalyzed - 1].toFixed(2)) : 0,
    totalSlippageCostToman: Math.round(totalSlippageCostToman),
    avgLatencyDays:
      latencySamplesDays.length > 0
        ? Number(
            (
              latencySamplesDays.reduce((s, v) => s + v, 0) / latencySamplesDays.length
            ).toFixed(2)
          )
        : 0,
    maxLatencyDays:
      latencySamplesDays.length > 0 ? Math.max(...latencySamplesDays) : 0,
    abortedOrdersCount,
  };

  return {
    blocked: false,
    goldBenchmarkSymbol: goldSym,
    overlapStartDate: startDay.date,
    overlapStartJDate: startDay.jDate,
    overlapEndDate: endDay.date,
    overlapEndJDate: endDay.jDate,
    auditRows: ctx.auditRows,
    cagrPct,
    realCagrPct,
    goldCagrPct,
    realGoldCagrPct,
    winRatePct: closedTrades > 0 ? (winningTrades / closedTrades) * 100 : 0,
    maxDdPct: maxDd * 100,
    goldMaxDdPct: goldMaxDd * 100,
    sharpeRatio,
    totalTrades: vault.tradeHistory.length,
    finalEquity: finalPoint.totalEquity,
    finalRealEquity: finalPoint.realEquity,
    finalGoldBenchmark: finalPoint.goldBenchmark,
    totalPensionPaid: vault.totalPensionWithdrawn,
    killSwitchTriggeredCount,
    equityCurve,
    pnlAttribution,
    yearlyPerformance,
    trades: vault.tradeHistory,
    finalVault: vault,
    executionDiagnostics,
  };
}

export function runBacktest(
  ctx: PrecomputedMarket,
  flags: FeatureFlags
): BacktestResult {
  // Always block if real-data guard triggered (synthetic sampleData / mulberry32 is permanently disabled)
  if (ctx.blockedReason) {
    return buildBlockedBacktestResult(ctx, ctx.blockedReason);
  }

  const sanityReport = runPreExecutionSanityGuard(ctx.datasets);
  const missingMacros = ctx.auditRows
    .filter((r) => r.kind === 'MACRO' && r.status !== 'REAL')
    .map((r) => r.symbolOrSeries.replace('ماکرو: ', ''));
  if (missingMacros.length > 0) {
    sanityReport.warnings = [
      `سری‌های ماکروی MISSING - EXCLUDED (بدون شبیه‌سازی): ${missingMacros.join('، ')}`,
      ...sanityReport.warnings,
    ].slice(0, 8);
  }

  // Banker Online V31: Structural Leveraged-ETF NAV-Discount Sniper + 5-Variable Mechanical Engine (Default)
  if (
    flags.USE_V31_MECHANICAL_ENGINE &&
    !flags.USE_V30_ZONE_THERMOMETER &&
    !flags.USE_V28_1_HYBRID_KISS &&
    !flags.USE_RELATIVE_GOLD_ROTATION &&
    !flags.KISS_CORE_ONLY
  ) {
    const v31Res = runV31Backtest(ctx, flags);
    return {
      ...v31Res,
      sanityReport,
    };
  }

  // Legacy V30 explicit fallback (only if explicitly requested with USE_V30_ZONE_THERMOMETER: true)
  if (flags.USE_V30_ZONE_THERMOMETER) {
    const v30Res = runV30Backtest(ctx, flags);
    return {
      ...v30Res,
      sanityReport,
    };
  }

  const baseline = runSingleSimulation(ctx, flags, { thresholdScale: 1.0 });
  if (baseline.blocked) {
    return {
      ...baseline,
      sensitivity: [],
      sanityReport: {
        ...sanityReport,
        passed: false,
        errors: [baseline.blockReason ?? 'اجرای بکتست متوقف شد.', ...sanityReport.errors],
      },
    };
  }

  const sensitivity: SensitivityResult[] = [];
  if (flags.PARAM_SENSITIVITY_10PCT) {
    const low = runSingleSimulation(ctx, flags, { thresholdScale: 0.9, skipSensitivity: true });
    const high = runSingleSimulation(ctx, flags, { thresholdScale: 1.1, skipSensitivity: true });
    sensitivity.push(
      {
        label: 'حساسیت -۱۰٪ آستانه‌ها',
        cagrPct: low.cagrPct,
        maxDdPct: low.maxDdPct,
        winRatePct: low.winRatePct,
        deltaCagrPct: low.cagrPct - baseline.cagrPct,
      },
      {
        label: 'مبنای اصلی (۱۰۰٪)',
        cagrPct: baseline.cagrPct,
        maxDdPct: baseline.maxDdPct,
        winRatePct: baseline.winRatePct,
        deltaCagrPct: 0,
      },
      {
        label: 'حساسیت +۱۰٪ آستانه‌ها',
        cagrPct: high.cagrPct,
        maxDdPct: high.maxDdPct,
        winRatePct: high.winRatePct,
        deltaCagrPct: high.cagrPct - baseline.cagrPct,
      }
    );
  }

  return {
    ...baseline,
    sensitivity,
    sanityReport,
  };
}

// ============================================================================
// BANKER ONLINE V31.5 — LIVE BROKERAGE PLANNER (100% BACKTEST-TO-LIVE PARITY)
// ============================================================================

export interface RealOpenPositionInput {
  symbol: string;
  shares: number;
  avgBuyPrice: number; // Toman per share
  entryDate: string; // Gregorian 'YYYY-MM-DD' or Jalali '1404/08/10' / '1404-08-10'
  step1Sold: boolean;
  /** Optional peak price since entry (used strictly for Bucket 5 Leveraged ETF 10% hard trailing stop) */
  peakPrice?: number;
}

export interface RealPortfolioInput {
  goldHoldingsToman: number; // current real value in عیار/کهربا/لوتوس/طلا
  /** Optional currently held Gold ETF symbol for V31.5 Cross-Gold NAV Bubble Arbitrage */
  heldGoldSymbol?: string;
  akhzaHoldingsToman: number; // current real value in افران/یاقوت/کارا
  openPositions: RealOpenPositionInput[];
}

export interface LiveBrokeragePlanOptions {
  liveQuotes?: TsetmcTickerQuote[];
  explicitNavBySymbol?: Record<string, number>;
}

export type LivePositionStatusCode =
  | 'CALM_HOLD'
  | 'READY_SELL_STEP1'
  | 'READY_SELL_STEP2'
  | 'PRE_MAJMA_WARNING'
  | 'LEVERAGED_HOLD'
  | 'LEVERAGED_EXIT';

export interface LiveBrokeragePositionStatus {
  symbol: string;
  nameFa: string;
  bucket: V31BucketId;
  shares: number;
  avgBuyPrice: number;
  currentPriceToman: number;
  marketValueToman: number;
  weightPct: number;
  entryDate: string;
  step1Sold: boolean;
  holdingDays: number;
  holdingMonths: number;
  holdingSessions: number;
  pnlToman: number;
  pnlPct: number;
  thermometer: number;
  ema20: number;
  ema20Status: 'ABOVE_EMA20' | 'BELOW_EMA20' | 'UNAVAILABLE';
  ema20StatusFa: string;
  majmaStatus: V30MajmaStatus;
  hasStopLoss: boolean;
  statusCode: LivePositionStatusCode;
  statusBadgeFa: string;
  rationaleFa: string;
  warningsFa: string[];
}

export interface LiveBrokerageOrder {
  id: string;
  side: 'BUY' | 'SELL' | 'REBALANCE_BUY' | 'REBALANCE_SELL';
  sideLabelFa: string;
  symbol: string;
  nameFa: string;
  bucket: V31BucketId;
  tranche: number;
  amountToman: number;
  estimatedShares: number;
  referencePriceToman: number;
  fundingSourceFa: string; // 'تأمین از اخزا' | 'چرخش مستقیم از طلای مازاد' | '—'
  returnDestinationFa: string; // 'بازگشت مستقیم به طلای شمش' | 'تکمیل اخزا تا ۱۵٪' | '—'
  pairedGoldFundingToman?: number;
  confidencePct: number;
  thermometer: number;
  warningsFa: string[];
  rationaleFa: string;
}

export interface LiveBrokeragePlan {
  blocked: boolean;
  blockReasonFa?: string;
  asOfDate: string;
  asOfJDate: string;
  totalRealEquityToman: number;
  goldHoldingsToman: number;
  akhzaHoldingsToman: number;
  bourseAndSaffronHoldingsToman: number;
  effectiveOrderFloorToman: number;
  goldPct: number;
  akhzaPct: number;
  bourseAndSaffronPct: number;
  currentWeights: {
    goldPct: number;
    akhzaPct: number;
    bourseAndSaffronPct: number;
  };
  targetWeights: {
    goldPct: 65;
    akhzaPct: 10;
    bourseAndSaffronPct: 25;
    goldHardFloorPct: 50;
    akhzaHardFloorPct: 5;
    akhzaSoftCapPct: 15;
    goldUpperBandPct: 80;
  };
  /** V31.5 Cross-Gold-ETF NAV Bubble Arbitrage recommendation (عیار / کهربا / لوتوس / طلا) */
  goldBubbleArbitrageRecommendation: GoldBubbleArbitrageRecommendation | null;
  heldGoldSymbol: string;
  positionStatuses: LiveBrokeragePositionStatus[];
  tomorrowOrders: LiveBrokerageOrder[];
  blockedWarningsFa: string[];
  dayEval: V31DaySignalEvaluation;
  copyableSummaryFa: string;
}

function normalizeDateDigitsToAscii(raw: string): string {
  const persian = '۰۱۲۳۴۵۶۷۸۹';
  const arabic = '٠١٢٣٤٥٦٧٨٩';
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    const pIdx = persian.indexOf(ch);
    if (pIdx >= 0) {
      out += String(pIdx);
    } else {
      const aIdx = arabic.indexOf(ch);
      out += aIdx >= 0 ? String(aIdx) : ch;
    }
  }
  return out.trim().replace(/\//g, '-');
}

function padTwoDigits(val: string): string {
  return val.length === 1 ? `0${val}` : val;
}

function canonicalizeDashDate(raw: string): string {
  const clean = normalizeDateDigitsToAscii(raw);
  const parts = clean.split('-');
  if (parts.length !== 3) return clean;
  return `${parts[0]}-${padTwoDigits(parts[1])}-${padTwoDigits(parts[2])}`;
}

function resolveEntryDateOnCalendar(
  calendar: TradingCalendarDay[],
  entryDateRaw: string,
  asOfIdx: number
): { entryIdx: number; entryIsoDate: string } {
  const safeAsOf = Math.max(0, Math.min(calendar.length - 1, asOfIdx));
  const asOfIso = calendar[safeAsOf]?.date ?? '';
  const norm = canonicalizeDashDate(entryDateRaw || '');
  if (!norm || calendar.length === 0) {
    return { entryIdx: safeAsOf, entryIsoDate: asOfIso };
  }

  const isJalali = /^1[34]\d\d-\d{2}-\d{2}$/.test(norm);
  if (isJalali) {
    let bestIdx = 0;
    for (let i = 0; i <= safeAsOf; i++) {
      const jNorm = canonicalizeDashDate(calendar[i].jDate);
      if (jNorm <= norm) bestIdx = i;
      else break;
    }
    return { entryIdx: bestIdx, entryIsoDate: calendar[bestIdx].date };
  }

  const isGregorian = /^(19|20)\d\d-\d{2}-\d{2}$/.test(norm);
  if (isGregorian) {
    let bestIdx = 0;
    for (let i = 0; i <= safeAsOf; i++) {
      if (calendar[i].date <= norm) bestIdx = i;
      else break;
    }
    return { entryIdx: bestIdx, entryIsoDate: norm };
  }

  return { entryIdx: safeAsOf, entryIsoDate: asOfIso };
}

function findLatestPriceTomanUpTo(
  bars: SanitizedBar[] | undefined,
  asOfIso: string
): number {
  if (!bars || bars.length === 0) return 0;
  let lo = 0;
  let hi = bars.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid].date <= asOfIso) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (found < 0) return 0;
  const b = bars[found];
  return b.adjFinal > 0 ? b.adjFinal : b.adjClose > 0 ? b.adjClose : b.close;
}

/**
 * Causal peak price scan strictly within [startIso, endIso] (zero look-ahead).
 * Used for Bucket 5 Leveraged ETF 10% hard trailing stop when user omits peakPrice.
 */
function findPeakPriceTomanInRange(
  bars: SanitizedBar[] | undefined,
  startIso: string,
  endIso: string
): number {
  if (!bars || bars.length === 0) return 0;
  let peak = 0;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    if (b.date < startIso) continue;
    if (b.date > endIso) break;
    const px = b.adjFinal > 0 ? b.adjFinal : b.adjClose > 0 ? b.adjClose : b.close;
    if (px > peak) peak = px;
  }
  return peak;
}

function formatTomanCompactFa(amountToman: number): string {
  const abs = Math.abs(amountToman);
  const sign = amountToman < 0 ? '-' : '';
  if (abs >= 1_000_000_000) {
    return `${sign}${(abs / 1_000_000_000).toFixed(2)} میلیارد تومان`;
  }
  return `${sign}${Math.round(abs / 1_000_000).toLocaleString('en-US')} میلیون تومان`;
}

function buildSignalWarningsFa(sig: V31SignalRecord | undefined): string[] {
  if (!sig) return ['داده CSV این نماد در بسته فعلی یافت نشد — بررسی دستی قیمت توصیه می‌شود.'];
  const warnings: string[] = [];
  if (sig.majmaStatus === 'PRE_MAJMA_BLACKOUT') {
    warnings.push(`هشدار قفل ۵ روز پیش از مجمع (${sig.majmaLabelFa})`);
  } else if (sig.majmaStatus === 'POST_MAJMA_LOCK') {
    warnings.push(`قفل ۴ روز پس از مجمع (${sig.majmaLabelFa})`);
  }
  if (sig.queueStatus === 'LIMIT_UP_LOCK') {
    warnings.push('هشدار قفل صف خرید (احتمال عدم اجرا در T+1)');
  } else if (sig.queueStatus === 'LIMIT_DOWN_LOCK') {
    warnings.push('هشدار قفل صف فروش (احتمال تعویق خروج تا باز شدن صف)');
  }
  if (sig.eodPumpTrap) {
    warnings.push('هشدار تله پامپ آخر وقت (+۲.۵٪ پایانی — ورود به T+2 موکول شود)');
  }
  return warnings;
}

/**
 * PURE LIVE BROKERAGE EXECUTION PLANNER — BANKER ONLINE V31.5 GOLD-ARB
 * Runs the exact causal `evaluateBankerV31Signals(ctx, lastDateIdx, activeCheckboxes, ...)`
 * on the user's real brokerage holdings to guarantee 100% Backtest-to-Live Parity.
 */
export function generateLiveBrokeragePlan(
  ctx: PrecomputedMarket | null,
  realPortfolio: RealPortfolioInput,
  lastDateIdx?: number,
  activeCheckboxes: Partial<V31Checkboxes> = DEFAULT_V31_CHECKBOXES,
  options: LiveBrokeragePlanOptions = {}
): LiveBrokeragePlan {
  const checkboxes: V31Checkboxes = { ...DEFAULT_V31_CHECKBOXES, ...activeCheckboxes };
  const goldHoldingsToman = Math.max(
    0,
    Number.isFinite(realPortfolio?.goldHoldingsToman) ? realPortfolio.goldHoldingsToman : 0
  );
  const heldGoldSymbolInput = realPortfolio?.heldGoldSymbol
    ? resolveCanonicalSymbol(realPortfolio.heldGoldSymbol)
    : undefined;
  const akhzaHoldingsToman = Math.max(
    0,
    Number.isFinite(realPortfolio?.akhzaHoldingsToman) ? realPortfolio.akhzaHoldingsToman : 0
  );
  const rawPositions = Array.isArray(realPortfolio?.openPositions)
    ? realPortfolio.openPositions.filter((p) => p && p.symbol && p.shares > 0)
    : [];

  const targetWeights = {
    goldPct: 65 as const,
    akhzaPct: 10 as const,
    bourseAndSaffronPct: 25 as const,
    goldHardFloorPct: 50 as const,
    akhzaHardFloorPct: 5 as const,
    akhzaSoftCapPct: 15 as const,
    goldUpperBandPct: 80 as const,
  };

  // Strict Real-Data Gate (ONLY_REAL_UPLOADED_DATA = True)
  if (!ctx || ctx.blockedReason || ctx.calendar.length === 0 || !ctx.goldBenchmarkSymbol) {
    const blockedEval = evaluateBankerV31Signals(ctx, 0, checkboxes);
    const estOpenVal = rawPositions.reduce(
      (sum, p) => sum + Math.max(0, p.shares) * Math.max(0, p.avgBuyPrice),
      0
    );
    const totalEq = goldHoldingsToman + akhzaHoldingsToman + estOpenVal;
    const gPct = totalEq > 0 ? Number(((goldHoldingsToman / totalEq) * 100).toFixed(1)) : 0;
    const aPct = totalEq > 0 ? Number(((akhzaHoldingsToman / totalEq) * 100).toFixed(1)) : 0;
    const bPct = totalEq > 0 ? Number(((estOpenVal / totalEq) * 100).toFixed(1)) : 0;
    const floorToman =
      totalEq > 0 && totalEq < 1_000_000_000
        ? Math.max(5_000_000, Math.round(totalEq * 0.025))
        : V31_MIN_ORDER_FLOOR_TOMAN;

    return {
      blocked: true,
      blockReasonFa:
        blockedEval.blockReasonFa ??
        'فایل‌های واقعی بازار (PRICE / OWN) بارگذاری نشده‌اند؛ برنامه معاملاتی فردا متوقف است.',
      asOfDate: '',
      asOfJDate: '—',
      totalRealEquityToman: Math.round(totalEq),
      goldHoldingsToman: Math.round(goldHoldingsToman),
      akhzaHoldingsToman: Math.round(akhzaHoldingsToman),
      bourseAndSaffronHoldingsToman: Math.round(estOpenVal),
      effectiveOrderFloorToman: floorToman,
      goldPct: gPct,
      akhzaPct: aPct,
      bourseAndSaffronPct: bPct,
      currentWeights: { goldPct: gPct, akhzaPct: aPct, bourseAndSaffronPct: bPct },
      targetWeights,
      goldBubbleArbitrageRecommendation: null,
      heldGoldSymbol: heldGoldSymbolInput ?? 'عیار',
      positionStatuses: [],
      tomorrowOrders: [],
      blockedWarningsFa: [],
      dayEval: blockedEval,
      copyableSummaryFa:
        '⛔ برنامه معاملاتی فردا (T+1) غیرفعال است — ابتدا فایل‌های واقعی PRICE و OWN (حداقل طلای شمش + اخزا + صندوق‌های بخشی) را بارگذاری کنید.',
    };
  }

  const resolvedIdx =
    typeof lastDateIdx === 'number' && Number.isFinite(lastDateIdx)
      ? Math.max(0, Math.min(ctx.calendar.length - 1, Math.floor(lastDateIdx)))
      : ctx.calendar.length - 1;
  const asOfDay = ctx.calendar[resolvedIdx];
  const asOfDate = asOfDay.date;
  const asOfJDate = asOfDay.jDate;

  const liveQuoteBySym = new Map<string, TsetmcTickerQuote>();
  if (options.liveQuotes && resolvedIdx === ctx.calendar.length - 1) {
    for (const q of options.liveQuotes) {
      liveQuoteBySym.set(resolveCanonicalSymbol(q.symbol), q);
    }
  }

  // Resolve real prices, durations, and equity for all open brokerage positions
  const resolvedPositions = rawPositions.map((pos) => {
    const canonicalSym = resolveCanonicalSymbol(pos.symbol);
    const liveQ = liveQuoteBySym.get(canonicalSym);
    const csvPx = findLatestPriceTomanUpTo(ctx.datasets[canonicalSym], asOfDate);
    const currentPriceToman =
      liveQ?.lastPriceToman && liveQ.lastPriceToman > 0
        ? liveQ.lastPriceToman
        : csvPx > 0
          ? csvPx
          : Math.max(0, pos.avgBuyPrice);
    const shares = Math.max(0, Math.round(pos.shares));
    const avgBuyPrice = Math.max(0, pos.avgBuyPrice);
    const marketValueToman = Math.round(shares * currentPriceToman);
    const { entryIdx, entryIsoDate } = resolveEntryDateOnCalendar(
      ctx.calendar,
      pos.entryDate,
      resolvedIdx
    );
    const holdingDays = Math.max(0, daysBetweenCalendar(entryIsoDate, asOfDate));
    const holdingMonths = Number((holdingDays / 30.4375).toFixed(1));
    const holdingSessions = Math.max(0, resolvedIdx - entryIdx);
    const historicalPeakToman = findPeakPriceTomanInRange(
      ctx.datasets[canonicalSym],
      entryIsoDate,
      asOfDate
    );
    const spec = resolveAssetSpec(canonicalSym);

    return {
      raw: pos,
      symbol: canonicalSym,
      nameFa: spec?.nameFa ?? canonicalSym,
      category: spec?.category ?? ('EQUITY_PROXY' as AssetCategory),
      shares,
      avgBuyPrice,
      currentPriceToman,
      historicalPeakToman,
      marketValueToman,
      entryIdx,
      holdingDays,
      holdingMonths,
      holdingSessions,
    };
  });

  const bourseAndSaffronHoldingsToman = resolvedPositions.reduce(
    (sum, p) => sum + p.marketValueToman,
    0
  );
  const totalRealEquityToman = Math.round(
    goldHoldingsToman + akhzaHoldingsToman + bourseAndSaffronHoldingsToman
  );

  // Strictly honor >= 100M Toman floor on >= 1B accounts; scale proportionally (2.5% of equity, min 5M) if real equity < 1B Toman
  const effectiveOrderFloorToman =
    totalRealEquityToman > 0 && totalRealEquityToman < 1_000_000_000
      ? Math.max(5_000_000, Math.round(totalRealEquityToman * 0.025))
      : V31_MIN_ORDER_FLOOR_TOMAN;

  const goldPct =
    totalRealEquityToman > 0
      ? Number(((goldHoldingsToman / totalRealEquityToman) * 100).toFixed(1))
      : 0;
  const akhzaPct =
    totalRealEquityToman > 0
      ? Number(((akhzaHoldingsToman / totalRealEquityToman) * 100).toFixed(1))
      : 0;
  const bourseAndSaffronPct =
    totalRealEquityToman > 0
      ? Number(((bourseAndSaffronHoldingsToman / totalRealEquityToman) * 100).toFixed(1))
      : 0;

  // Build heldPositionsMap for SINGLE SOURCE OF TRUTH evaluateBankerV31Signals
  const heldPositionsMap: NonNullable<
    Parameters<typeof evaluateBankerV31Signals>[3]
  >['heldPositionsMap'] = {};

  for (const rp of resolvedPositions) {
    const isSaffron = rp.category === 'COMMODITY_ETF';
    const isLev = rp.category === 'LEVERAGED_ETF';
    const singlePosCap = isSaffron
      ? totalRealEquityToman * 0.1
      : isLev
        ? totalRealEquityToman * 0.05
        : totalRealEquityToman * 0.125;
    const tranchesBought =
      rp.raw.step1Sold || (singlePosCap > 0 && rp.marketValueToman >= singlePosCap * 0.75)
        ? 2
        : 1;
    const prev = heldPositionsMap[rp.symbol];
    if (prev) {
      const mergedShares = prev.shares + rp.shares;
      const weightedCost =
        mergedShares > 0
          ? (prev.shares * prev.avgCost + rp.shares * rp.avgBuyPrice) / mergedShares
          : rp.avgBuyPrice;
      heldPositionsMap[rp.symbol] = {
        shares: mergedShares,
        tranchesBought: Math.max(prev.tranchesBought, tranchesBought),
        tranchesSold: Math.max(prev.tranchesSold, rp.raw.step1Sold ? 1 : 0),
        avgCost: weightedCost,
        peakPrice: Math.max(
          prev.peakPrice,
          rp.raw.peakPrice ?? 0,
          rp.historicalPeakToman,
          rp.avgBuyPrice,
          rp.currentPriceToman
        ),
        entryIdx: Math.min(prev.entryIdx ?? rp.entryIdx, rp.entryIdx),
        lastBuyIdx: Math.max(prev.lastBuyIdx, rp.entryIdx),
        initialPeakShares:
          (prev.initialPeakShares ?? prev.shares) +
          (rp.raw.step1Sold ? rp.shares * 2 : rp.shares),
        partialBubbleExited: Boolean(prev.partialBubbleExited || rp.raw.step1Sold),
      };
    } else {
      heldPositionsMap[rp.symbol] = {
        shares: rp.shares,
        tranchesBought,
        tranchesSold: rp.raw.step1Sold ? 1 : 0,
        avgCost: rp.avgBuyPrice,
        peakPrice: Math.max(
          rp.raw.peakPrice ?? 0,
          rp.historicalPeakToman,
          rp.avgBuyPrice,
          rp.currentPriceToman
        ),
        entryIdx: rp.entryIdx,
        lastBuyIdx: rp.entryIdx,
        initialPeakShares: rp.raw.step1Sold ? rp.shares * 2 : rp.shares,
        partialBubbleExited: rp.raw.step1Sold,
      };
    }
  }

  // Call the EXACT SAME causal signal function used by historical backtests (100% Backtest-to-Live Parity)
  const resolvedHeldGoldSym = heldGoldSymbolInput ?? ctx.goldBenchmarkSymbol;
  const dayEval = evaluateBankerV31Signals(ctx, resolvedIdx, checkboxes, {
    totalEquityOverride: Math.max(1_000_000, totalRealEquityToman),
    minOrderFloorOverride: effectiveOrderFloorToman,
    heldPositionsMap,
    liveQuotes: options.liveQuotes,
    explicitNavBySymbol: options.explicitNavBySymbol,
  });

  const signalBySym = new Map<string, V31SignalRecord>();
  for (const sig of dayEval.signals) {
    signalBySym.set(sig.symbol, sig);
  }

  // Preferred lowest-bubble liquid Gold ETF for buys, and user's held Gold ETF for sells
  const coreGoldSignals = dayEval.signals
    .filter((s) => s.bucket === 'CORE_GOLD_SHIELD')
    .sort((a, b) => a.navDiscountPct - b.navDiscountPct);
  const lowestBubbleGoldSig =
    coreGoldSignals.find((s) => s.queueStatus !== 'LIMIT_UP_LOCK') ??
    coreGoldSignals[0] ??
    signalBySym.get(ctx.goldBenchmarkSymbol);
  const heldGoldSig =
    signalBySym.get(resolvedHeldGoldSym) ??
    coreGoldSignals.find((s) => s.symbol === 'عیار' || s.symbol === 'کهربا') ??
    lowestBubbleGoldSig;
  const preferredGoldSig = lowestBubbleGoldSig ?? heldGoldSig;
  const preferredGoldSym = preferredGoldSig?.symbol ?? ctx.goldBenchmarkSymbol;
  const preferredGoldPrice = preferredGoldSig?.priceToman ?? 0;
  const heldGoldSym = heldGoldSig?.symbol ?? resolvedHeldGoldSym;
  const heldGoldPrice = heldGoldSig?.priceToman ?? preferredGoldPrice;
  const goldBubblePct = preferredGoldSig?.navDiscountPct ?? dayEval.macro.goldNavBubblePct ?? 0;
  const allActiveGoldBlowoff18 = goldBubblePct >= 18;
  const heldGoldBacking = GOLD_ETF_BACKING_STYLE[heldGoldSym]?.style;
  const goldArbCandidates = coreGoldSignals
    .filter((s) => {
      if (!heldGoldBacking) return true;
      const peerBacking = GOLD_ETF_BACKING_STYLE[s.symbol]?.style;
      return !peerBacking || peerBacking === heldGoldBacking;
    })
    .map((s) => ({
      symbol: s.symbol,
      priceToman: s.priceToman,
      relBubblePct: s.navDiscountPct,
      absBubblePct: s.navDiscountPct,
      adtv20Toman: s.adtv20Toman,
      isLimitUpLocked: s.queueStatus === 'LIMIT_UP_LOCK',
      isLimitDownLocked: s.queueStatus === 'LIMIT_DOWN_LOCK',
      isHalted: false,
    }));
  const goldArbRec = evaluateGoldBubbleArbitrageOpportunity({
    heldSymbol: heldGoldSym,
    candidates: goldArbCandidates,
    minOrderFloorToman: effectiveOrderFloorToman,
  });

  // 1. Evaluate every open real position -> positionStatuses
  const positionStatuses: LiveBrokeragePositionStatus[] = resolvedPositions.map((rp) => {
    const sig = signalBySym.get(rp.symbol);
    const bucket: V31BucketId =
      sig?.bucket ??
      (rp.category === 'LEVERAGED_ETF'
        ? 'LEVERAGED_SNIPER'
        : rp.category === 'GOLD_BENCHMARK'
          ? 'CORE_GOLD_SHIELD'
          : rp.category === 'FIXED_INCOME_ETF'
            ? 'AKHZA_HUB'
            : 'TACTICAL_ROTATION');
    const isLeveraged = bucket === 'LEVERAGED_SNIPER' || rp.category === 'LEVERAGED_ETF';
    const currentPriceToman = sig && sig.priceToman > 0 ? sig.priceToman : rp.currentPriceToman;
    const marketValueToman = Math.round(rp.shares * currentPriceToman);
    const weightPct =
      totalRealEquityToman > 0
        ? Number(((marketValueToman / totalRealEquityToman) * 100).toFixed(1))
        : 0;
    const pnlToman = Math.round((currentPriceToman - rp.avgBuyPrice) * rp.shares);
    const pnlPct =
      rp.avgBuyPrice > 0
        ? Number((((currentPriceToman - rp.avgBuyPrice) / rp.avgBuyPrice) * 100).toFixed(1))
        : 0;
    const thermo = sig?.thermometer ?? 50;
    const ema20 = sig?.ema20 ?? 0;
    const ema20Status: LiveBrokeragePositionStatus['ema20Status'] =
      ema20 <= 0
        ? 'UNAVAILABLE'
        : currentPriceToman >= ema20
          ? 'ABOVE_EMA20'
          : 'BELOW_EMA20';
    const ema20StatusFa =
      ema20Status === 'ABOVE_EMA20'
        ? `بالای EMA-20 (${Math.round(ema20).toLocaleString('en-US')}) — روند سالم`
        : ema20Status === 'BELOW_EMA20'
          ? `زیر EMA-20 (${Math.round(ema20).toLocaleString('en-US')}) — شکست روند`
          : 'داده EMA-20 ناکافی';
    const majmaStatus: V30MajmaStatus = sig?.majmaStatus ?? 'CLEAR';
    const warningsFa = buildSignalWarningsFa(sig);

    let statusCode: LivePositionStatusCode = isLeveraged ? 'LEVERAGED_HOLD' : 'CALM_HOLD';
    let statusBadgeFa = isLeveraged
      ? 'نگهداری اهرمی (استاپ ۱۰٪ و حد زمان ۳۰ روز)'
      : 'نگهداری آرام میان‌مدت (بدون استاپ‌لاس)';

    if (majmaStatus === 'PRE_MAJMA_BLACKOUT') {
      statusCode = 'PRE_MAJMA_WARNING';
      statusBadgeFa = 'هشدار ۵ روز تا مجمع';
    } else if (
      sig &&
      (sig.actionType === 'SELL_TRANCHE' || sig.actionType === 'SNIPER_BUBBLE_EXIT')
    ) {
      const isStep2 =
        sig.recommendedTranche === 2 || sig.recommendedPctOfTarget >= 100 || rp.raw.step1Sold;
      if (isLeveraged) {
        statusCode = 'LEVERAGED_EXIT';
        statusBadgeFa = isStep2
          ? 'آماده فروش پله ۲ (تخلیه کامل)'
          : 'آماده فروش پله ۱ (۵۰٪)';
      } else {
        statusCode = isStep2 ? 'READY_SELL_STEP2' : 'READY_SELL_STEP1';
        statusBadgeFa = isStep2
          ? 'آماده فروش پله ۲ (تخلیه کامل)'
          : 'آماده فروش پله ۱ (۵۰٪)';
      }
    } else if (
      sig &&
      sig.actionType === 'BLOCKED' &&
      sig.queueStatus === 'LIMIT_DOWN_LOCK' &&
      sig.commandFa.includes('خروج')
    ) {
      const isStep2 = rp.raw.step1Sold || thermo >= 85;
      statusCode = isStep2 ? 'READY_SELL_STEP2' : 'READY_SELL_STEP1';
      statusBadgeFa = isStep2
        ? 'آماده فروش پله ۲ (تخلیه کامل)'
        : 'آماده فروش پله ۱ (۵۰٪)';
    }

    const rationaleFa =
      sig?.rationaleFa ??
      (isLeveraged
        ? 'باکت اهرمی با استاپ متحرک سخت ۱۰٪ و حد زمان ۳۰ روز کاری پایش می‌شود.'
        : 'نگهداری آرام میان‌مدت بدون استاپ‌لاس؛ خروج فقط در سقف دماسنج (۷۵/۸۵ یا زعفران ۷۰/۸۵)، شکست EMA-20 پس از پله ۱ یا ۵ روز پیش از مجمع.');

    return {
      symbol: rp.symbol,
      nameFa: sig?.nameFa ?? rp.nameFa,
      bucket,
      shares: rp.shares,
      avgBuyPrice: rp.avgBuyPrice,
      currentPriceToman,
      marketValueToman,
      weightPct,
      entryDate: rp.raw.entryDate,
      step1Sold: rp.raw.step1Sold,
      holdingDays: rp.holdingDays,
      holdingMonths: rp.holdingMonths,
      holdingSessions: rp.holdingSessions,
      pnlToman,
      pnlPct,
      thermometer: thermo,
      ema20,
      ema20Status,
      ema20StatusFa,
      majmaStatus,
      hasStopLoss: isLeveraged,
      statusCode,
      statusBadgeFa,
      rationaleFa,
      warningsFa,
    };
  });

  // 2. Generate concrete T+1 tomorrowOrders (SELLS first -> Gold Rebalance/Return -> BUYS)
  const tomorrowOrders: LiveBrokerageOrder[] = [];
  let orderSeq = 1;
  let projectedAkhza = akhzaHoldingsToman;
  let projectedGold = goldHoldingsToman;
  let projectedGoldReturnPool = 0;

  let currentBourseVal = 0;
  let currentSaffronVal = 0;
  let currentLevVal = 0;
  const fullExitSymbols = new Set<string>();

  for (const ps of positionStatuses) {
    const sig = signalBySym.get(ps.symbol);
    if (ps.bucket === 'LEVERAGED_SNIPER') currentLevVal += ps.marketValueToman;
    else if (sig?.cluster === 'SAFFRON_ETF') currentSaffronVal += ps.marketValueToman;
    else if (ps.bucket === 'TACTICAL_ROTATION') currentBourseVal += ps.marketValueToman;
  }

  // Group A: SELL orders on open positions (Step 1 50%, Step 2 100%, Pre-Majma 100%, or Leveraged exits)
  for (const ps of positionStatuses) {
    const sig = signalBySym.get(ps.symbol);
    if (!sig) continue;
    const isExitAction =
      sig.actionType === 'SELL_TRANCHE' ||
      sig.actionType === 'SNIPER_BUBBLE_EXIT' ||
      ps.statusCode === 'PRE_MAJMA_WARNING' ||
      ps.statusCode === 'READY_SELL_STEP1' ||
      ps.statusCode === 'READY_SELL_STEP2' ||
      ps.statusCode === 'LEVERAGED_EXIT';

    if (!isExitAction || ps.shares <= 0 || ps.currentPriceToman <= 0) continue;

    const isFullExit =
      ps.statusCode === 'PRE_MAJMA_WARNING' ||
      ps.statusCode === 'READY_SELL_STEP2' ||
      sig.recommendedTranche === 2 ||
      sig.recommendedPctOfTarget >= 100 ||
      ps.step1Sold;

    let sharesToSell = isFullExit ? ps.shares : Math.floor(ps.shares * 0.5);
    const sellVal = sharesToSell * ps.currentPriceToman;
    const remVal = Math.max(0, ps.shares - sharesToSell) * ps.currentPriceToman;
    if (
      !isFullExit &&
      (sellVal < effectiveOrderFloorToman || remVal < effectiveOrderFloorToman)
    ) {
      sharesToSell = ps.shares;
    }

    const finalIsFull = sharesToSell >= ps.shares;
    const amountToman = Math.round(sharesToSell * ps.currentPriceToman);
    if (sharesToSell <= 0 || amountToman <= 0) continue;

    if (finalIsFull) {
      fullExitSymbols.add(ps.symbol);
      if (ps.bucket === 'LEVERAGED_SNIPER') currentLevVal = Math.max(0, currentLevVal - amountToman);
      else if (sig.cluster === 'SAFFRON_ETF') currentSaffronVal = Math.max(0, currentSaffronVal - amountToman);
      else currentBourseVal = Math.max(0, currentBourseVal - amountToman);
    }

    const akhzaShortfall = Math.max(0, totalRealEquityToman * 0.1 - projectedAkhza);
    const toAkhza = Math.min(amountToman, akhzaShortfall);
    const toGold = Math.max(0, amountToman - toAkhza);
    projectedAkhza += toAkhza;

    let returnDestinationFa = 'تکمیل اخزا تا ۱۰٪';
    if (toGold > 0 && checkboxes.enableCoreBullionGold && !allActiveGoldBlowoff18) {
      projectedGoldReturnPool += toGold;
      returnDestinationFa = `بازگشت مستقیم به کم‌حباب‌ترین طلا (${preferredGoldSym})`;
    } else {
      projectedAkhza += toGold;
      returnDestinationFa = 'تکمیل اخزا تا ۱۰٪';
    }

    tomorrowOrders.push({
      id: `T1_ORD_${orderSeq++}`,
      side: 'SELL',
      sideLabelFa: finalIsFull ? 'فروش کامل (پله ۲ · ۱۰۰٪)' : 'فروش پله ۱ (۵۰٪)',
      symbol: ps.symbol,
      nameFa: ps.nameFa,
      bucket: ps.bucket,
      tranche: finalIsFull ? 2 : 1,
      amountToman,
      estimatedShares: sharesToSell,
      referencePriceToman: ps.currentPriceToman,
      fundingSourceFa: '—',
      returnDestinationFa,
      confidencePct: sig.confidencePct,
      thermometer: sig.thermometer,
      warningsFa: buildSignalWarningsFa(sig),
      rationaleFa: `${ps.statusBadgeFa} — ${sig.commandFa}`,
    });
  }

  // Group B: BUY orders from evaluateBankerV31Signals entrySignals (Buckets 3, 4, and optional Bucket 5)
  // Evaluated before net Gold rebalance so incoming SELL proceeds fund same-day BUY entries with zero Gold buy+sell churn,
  // and Akhza-at-5%-floor BUY entries tap surplus Gold directly above the 50% hard floor.
  const maxCombinedBourseSaffronCap = totalRealEquityToman * 0.25;
  const maxSaffronCap = totalRealEquityToman * 0.1;
  const maxLevCap = totalRealEquityToman * 0.05;
  let remainingAkhzaAbove5 = Math.max(0, projectedAkhza - totalRealEquityToman * 0.05);
  let remainingGoldAbove50 = checkboxes.enableCoreBullionGold
    ? Math.max(0, projectedGold - totalRealEquityToman * 0.5)
    : 0;

  for (const sig of dayEval.entrySignals) {
    if (sig.bucket === 'CORE_GOLD_SHIELD' || sig.bucket === 'AKHZA_HUB') continue;
    if (fullExitSymbols.has(sig.symbol) || sig.priceToman <= 0) continue;

    let bucketRoom = 0;
    if (sig.bucket === 'LEVERAGED_SNIPER') {
      bucketRoom = Math.max(0, maxLevCap - currentLevVal);
    } else if (sig.cluster === 'SAFFRON_ETF') {
      const combinedRoom = Math.max(
        0,
        maxCombinedBourseSaffronCap - (currentBourseVal + currentSaffronVal)
      );
      bucketRoom = Math.min(Math.max(0, maxSaffronCap - currentSaffronVal), combinedRoom);
    } else {
      bucketRoom = Math.max(
        0,
        maxCombinedBourseSaffronCap - (currentBourseVal + currentSaffronVal)
      );
    }
    if (bucketRoom < effectiveOrderFloorToman) continue;

    const canTapExcessGold = Boolean(checkboxes.enableCoreBullionGold && sig.isLaggingGoldSma90);
    const totalAvailableFunding =
      remainingAkhzaAbove5 +
      projectedGoldReturnPool +
      (canTapExcessGold ? remainingGoldAbove50 : 0);
    if (totalAvailableFunding < effectiveOrderFloorToman) continue;

    const rawAmt = Math.min(sig.recommendedToman, bucketRoom, totalAvailableFunding);
    const estShares = Math.floor(rawAmt / sig.priceToman);
    const execAmt = Math.round(estShares * sig.priceToman);
    if (estShares <= 0 || execAmt < effectiveOrderFloorToman) continue;

    const fromAkhza = Math.min(remainingAkhzaAbove5, execAmt);
    const afterAkhza = Math.max(0, execAmt - fromAkhza);
    const fromReturnPool = Math.min(projectedGoldReturnPool, afterAkhza);
    const fromGold = Math.max(0, afterAkhza - fromReturnPool);

    remainingAkhzaAbove5 = Math.max(0, remainingAkhzaAbove5 - fromAkhza);
    projectedAkhza = Math.max(0, projectedAkhza - fromAkhza);
    projectedGoldReturnPool = Math.max(0, projectedGoldReturnPool - fromReturnPool);
    remainingGoldAbove50 = Math.max(0, remainingGoldAbove50 - fromGold);
    projectedGold = Math.max(0, projectedGold - fromGold);

    if (sig.bucket === 'LEVERAGED_SNIPER') currentLevVal += execAmt;
    else if (sig.cluster === 'SAFFRON_ETF') currentSaffronVal += execAmt;
    else currentBourseVal += execAmt;

    const fundingSourceFa =
      fromGold > 0 ? 'چرخش مستقیم از طلای مازاد' : 'تأمین از اخزا';

    tomorrowOrders.push({
      id: `T1_ORD_${orderSeq++}`,
      side: 'BUY',
      sideLabelFa: `خرید پله ${sig.recommendedTranche || 1} (${sig.recommendedPctOfTarget}٪ سهمیه)`,
      symbol: sig.symbol,
      nameFa: sig.nameFa,
      bucket: sig.bucket,
      tranche: sig.recommendedTranche || 1,
      amountToman: execAmt,
      estimatedShares: estShares,
      referencePriceToman: sig.priceToman,
      fundingSourceFa,
      returnDestinationFa: '—',
      pairedGoldFundingToman: fromGold > 0 ? Math.round(fromGold) : undefined,
      confidencePct: sig.confidencePct,
      thermometer: sig.thermometer,
      warningsFa: buildSignalWarningsFa(sig),
      rationaleFa:
        fromGold > 0
          ? `${sig.commandFa} | تأمین ${formatTomanCompactFa(fromGold)} از مازاد طلای بالای کف ۵۰٪ (${heldGoldSym}) به‌علت جاماندگی زیر SMA-90 نسبت به طلا.`
          : `${sig.commandFa} | ${sig.rationaleFa}`,
    });
  }

  // Group C: V31.5 Core Bullion Gold — (1) Universal >= +18% Blow-Off Trim, (2) Gold-to-Gold NAV Bubble Arbitrage Switch, (3) Direct Return / Replenish / Soft 15% Akhza Sweeper
  if (checkboxes.enableCoreBullionGold && preferredGoldSig && preferredGoldPrice > 0 && totalRealEquityToman > 0) {
    const projectedGoldPct = Number(((projectedGold / totalRealEquityToman) * 100).toFixed(1));
    const projectedAkhzaPct = Number(((projectedAkhza / totalRealEquityToman) * 100).toFixed(1));
    const maxAllowedGoldTrim = Math.max(0, projectedGold - totalRealEquityToman * 0.5);

    if (allActiveGoldBlowoff18 && maxAllowedGoldTrim >= effectiveOrderFloorToman && heldGoldPrice > 0) {
      const trimAmt = Math.round(Math.min(projectedGold * 0.15, maxAllowedGoldTrim));
      const estShares = Math.floor(trimAmt / heldGoldPrice);
      const execAmt = Math.round(estShares * heldGoldPrice);
      if (estShares > 0 && execAmt >= effectiveOrderFloorToman) {
        projectedGold -= execAmt;
        projectedAkhza += execAmt;
        tomorrowOrders.push({
          id: `T1_ORD_${orderSeq++}`,
          side: 'REBALANCE_SELL',
          sideLabelFa: 'اصلاح اضطراری ۱۵٪ طلا در حباب همگانی ≥ +۱۸٪ (کف ۵۰٪)',
          symbol: heldGoldSym,
          nameFa: heldGoldSig?.nameFa ?? heldGoldSym,
          bucket: 'CORE_GOLD_SHIELD',
          tranche: 1,
          amountToman: execAmt,
          estimatedShares: estShares,
          referencePriceToman: heldGoldPrice,
          fundingSourceFa: '—',
          returnDestinationFa: 'تکمیل اخزا تا ۱۰٪',
          confidencePct: heldGoldSig?.confidencePct ?? preferredGoldSig.confidencePct,
          thermometer: heldGoldSig?.thermometer ?? preferredGoldSig.thermometer,
          warningsFa: buildSignalWarningsFa(heldGoldSig ?? preferredGoldSig),
          rationaleFa: `حباب همه صندوق‌های فعال طلا هم‌زمان ≥ +۱۸٪ است — اصلاح ۱۵٪ در «${heldGoldSym}» به اخزا با حفظ کف سخت ۵۰٪.`,
        });
      }
    } else if (
      goldArbRec &&
      goldArbRec.shouldSwitch &&
      projectedGold >= effectiveOrderFloorToman
    ) {
      // V31.5 Direct Gold-to-Gold NAV Bubble Arbitrage Switch (paired REBALANCE_SELL + REBALANCE_BUY)
      const fromSig = signalBySym.get(goldArbRec.fromSymbol) ?? heldGoldSig;
      const toSig = signalBySym.get(goldArbRec.toSymbol) ?? preferredGoldSig;
      const fromPx = fromSig?.priceToman ?? heldGoldPrice;
      const toPx = toSig?.priceToman ?? preferredGoldPrice;
      const fromAdtvCap =
        fromSig && fromSig.adtv20Toman > 0 ? fromSig.adtv20Toman * 0.1 : projectedGold;
      const toAdtvCap =
        toSig && toSig.adtv20Toman > 0 ? toSig.adtv20Toman * 0.1 : projectedGold;
      const switchBudget = Math.min(projectedGold, fromAdtvCap, toAdtvCap);
      const sellShares = fromPx > 0 ? Math.floor(switchBudget / fromPx) : 0;
      const sellAmt = Math.round(sellShares * fromPx);
      const buyShares = toPx > 0 ? Math.floor((sellAmt * 0.995) / toPx) : 0;
      const buyAmt = Math.round(buyShares * toPx);

      if (
        sellShares > 0 &&
        buyShares > 0 &&
        sellAmt >= effectiveOrderFloorToman &&
        buyAmt >= effectiveOrderFloorToman
      ) {
        tomorrowOrders.push({
          id: `T1_ORD_${orderSeq++}`,
          side: 'REBALANCE_SELL',
          sideLabelFa: `آربیتراژ حباب طلا: فروش «${goldArbRec.fromSymbol}» (شکاف +${goldArbRec.spreadPct.toFixed(1)}٪)`,
          symbol: goldArbRec.fromSymbol,
          nameFa: fromSig?.nameFa ?? goldArbRec.fromSymbol,
          bucket: 'CORE_GOLD_SHIELD',
          tranche: 1,
          amountToman: sellAmt,
          estimatedShares: sellShares,
          referencePriceToman: fromPx,
          fundingSourceFa: '—',
          returnDestinationFa: `تعویض مستقیم به «${goldArbRec.toSymbol}» (بدون خروج به ریال)`,
          confidencePct: fromSig?.confidencePct ?? 80,
          thermometer: fromSig?.thermometer ?? 50,
          warningsFa: buildSignalWarningsFa(fromSig),
          rationaleFa: goldArbRec.summaryFa,
        });
        tomorrowOrders.push({
          id: `T1_ORD_${orderSeq++}`,
          side: 'REBALANCE_BUY',
          sideLabelFa: `آربیتراژ حباب طلا: خرید جایگزین «${goldArbRec.toSymbol}»`,
          symbol: goldArbRec.toSymbol,
          nameFa: toSig?.nameFa ?? goldArbRec.toSymbol,
          bucket: 'CORE_GOLD_SHIELD',
          tranche: 1,
          amountToman: buyAmt,
          estimatedShares: buyShares,
          referencePriceToman: toPx,
          fundingSourceFa: `تعویض مستقیم از «${goldArbRec.fromSymbol}»`,
          returnDestinationFa: `افزایش ~${goldArbRec.estimatedExtraGoldUnitsPct.toFixed(1)}٪ واحد طلای خالص`,
          confidencePct: toSig?.confidencePct ?? 80,
          thermometer: toSig?.thermometer ?? 50,
          warningsFa: buildSignalWarningsFa(toSig),
          rationaleFa: `ورود فوری با وجه فروش «${goldArbRec.fromSymbol}» به کم‌حباب‌ترین صندوق طلا («${goldArbRec.toSymbol}» با حباب نسبی +${goldArbRec.toRelBubblePct.toFixed(1)}٪) در T+1.`,
        });
      }
    } else if (
      projectedGoldReturnPool >= effectiveOrderFloorToman &&
      !allActiveGoldBlowoff18 &&
      projectedGold < totalRealEquityToman * 0.79
    ) {
      const roomBelow79 = Math.max(0, totalRealEquityToman * 0.79 - projectedGold);
      const buyAmt = Math.round(Math.min(projectedGoldReturnPool, roomBelow79));
      const estShares = Math.floor(buyAmt / preferredGoldPrice);
      const execAmt = Math.round(estShares * preferredGoldPrice);
      if (estShares > 0 && execAmt >= effectiveOrderFloorToman) {
        projectedGold += execAmt;
        tomorrowOrders.push({
          id: `T1_ORD_${orderSeq++}`,
          side: 'REBALANCE_BUY',
          sideLabelFa: `بازگشت مستقیم وجه فروش به کم‌حباب‌ترین طلا (${preferredGoldSym})`,
          symbol: preferredGoldSym,
          nameFa: preferredGoldSig.nameFa,
          bucket: 'CORE_GOLD_SHIELD',
          tranche: 1,
          amountToman: execAmt,
          estimatedShares: estShares,
          referencePriceToman: preferredGoldPrice,
          fundingSourceFa: 'تأمین از اخزا',
          returnDestinationFa: 'بازگشت مستقیم به طلای شمش',
          confidencePct: preferredGoldSig.confidencePct,
          thermometer: preferredGoldSig.thermometer,
          warningsFa: buildSignalWarningsFa(preferredGoldSig),
          rationaleFa: `پس از تکمیل سپر اخزا تا ۱۰٪ و تأمین خریدهای روز، مابقی وجه فروش بورس/زعفران مستقیماً به کم‌حباب‌ترین صندوق طلا («${preferredGoldSym}») بازمی‌گردد.`,
        });
      }
    } else if (
      projectedGoldPct < 65.0 &&
      preferredGoldSig.thermometer <= 55 &&
      !allActiveGoldBlowoff18 &&
      projectedAkhza > totalRealEquityToman * 0.1
    ) {
      const needGold = Math.max(0, totalRealEquityToman * 0.65 - projectedGold);
      const excessAkhza = Math.max(0, projectedAkhza - totalRealEquityToman * 0.1);
      const buyAmt = Math.round(Math.min(needGold, excessAkhza));
      const estShares = Math.floor(buyAmt / preferredGoldPrice);
      const execAmt = Math.round(estShares * preferredGoldPrice);
      if (estShares > 0 && execAmt >= effectiveOrderFloorToman) {
        projectedGold += execAmt;
        projectedAkhza -= execAmt;
        tomorrowOrders.push({
          id: `T1_ORD_${orderSeq++}`,
          side: 'REBALANCE_BUY',
          sideLabelFa: `بازتکمیل هسته طلای شمش به سمت ۶۵٪ (${preferredGoldSym})`,
          symbol: preferredGoldSym,
          nameFa: preferredGoldSig.nameFa,
          bucket: 'CORE_GOLD_SHIELD',
          tranche: 1,
          amountToman: execAmt,
          estimatedShares: estShares,
          referencePriceToman: preferredGoldPrice,
          fundingSourceFa: 'تأمین از اخزا',
          returnDestinationFa: 'بازگشت مستقیم به طلای شمش',
          confidencePct: preferredGoldSig.confidencePct,
          thermometer: preferredGoldSig.thermometer,
          warningsFa: buildSignalWarningsFa(preferredGoldSig),
          rationaleFa: `وزن طلا (${projectedGoldPct}٪ < ۶۵٪) با دماسنج ${preferredGoldSig.thermometer.toFixed(1)} ≤ ۵۵ — بازتکمیل از مازاد اخزا (> ۱۰٪) در کم‌حباب‌ترین طلا.`,
        });
      }
    } else if (
      projectedAkhzaPct > 15.0 &&
      projectedGoldPct < 78.0 &&
      !allActiveGoldBlowoff18 &&
      projectedAkhza > totalRealEquityToman * 0.1
    ) {
      const excessAkhza = Math.max(0, projectedAkhza - totalRealEquityToman * 0.1);
      const roomBelow78 = Math.max(0, totalRealEquityToman * 0.78 - projectedGold);
      const buyAmt = Math.round(Math.min(excessAkhza, roomBelow78));
      const estShares = Math.floor(buyAmt / preferredGoldPrice);
      const execAmt = Math.round(estShares * preferredGoldPrice);
      if (estShares > 0 && execAmt >= effectiveOrderFloorToman) {
        projectedGold += execAmt;
        projectedAkhza -= execAmt;
        tomorrowOrders.push({
          id: `T1_ORD_${orderSeq++}`,
          side: 'REBALANCE_BUY',
          sideLabelFa: `انتقال نقد مازاد اخزا (> ۱۵٪) به کم‌حباب‌ترین طلا (${preferredGoldSym})`,
          symbol: preferredGoldSym,
          nameFa: preferredGoldSig.nameFa,
          bucket: 'CORE_GOLD_SHIELD',
          tranche: 1,
          amountToman: execAmt,
          estimatedShares: estShares,
          referencePriceToman: preferredGoldPrice,
          fundingSourceFa: 'تأمین از اخزا',
          returnDestinationFa: 'بازگشت مستقیم به طلای شمش',
          confidencePct: preferredGoldSig.confidencePct,
          thermometer: preferredGoldSig.thermometer,
          warningsFa: buildSignalWarningsFa(preferredGoldSig),
          rationaleFa: `سپر اخزا (${projectedAkhzaPct}٪) از سقف نرم ۱۵٪ عبور کرده است؛ انتقال مازاد بالای ۱۰٪ به کم‌حباب‌ترین طلا («${preferredGoldSym}») برای حفظ قدرت خرید.`,
        });
      }
    }
  }

  // Collect queue / EOD pump trap / Pre-Majma warnings from blocked signals
  const blockedWarningsFa: string[] = [];
  for (const sig of dayEval.signals) {
    if (sig.actionType !== 'BLOCKED') continue;
    if (
      sig.queueStatus === 'LIMIT_UP_LOCK' ||
      sig.queueStatus === 'LIMIT_DOWN_LOCK' ||
      sig.eodPumpTrap ||
      sig.majmaStatus === 'PRE_MAJMA_BLACKOUT'
    ) {
      blockedWarningsFa.push(
        `${sig.symbol} (${sig.nameFa}): ${sig.blockReasonFa ?? sig.commandFa}`
      );
    }
  }

  // 3. Build clean copyable Persian text block for tomorrow morning's brokerage session
  const summaryLines: string[] = [];
  summaryLines.push('📋 برنامه معاملاتی فردا (T+1) — بنکدار آنلاین V32.0 (داور سیگنال یکپارچه)');
  summaryLines.push(`📅 تاریخ مبنای آخرین داده واقعی: ${asOfJDate} (${asOfDate})`);
  summaryLines.push(
    `💰 کل دارایی واقعی سبد: ${formatTomanCompactFa(totalRealEquityToman)} (کف سفارش مجاز: ${formatTomanCompactFa(effectiveOrderFloorToman)})`
  );
  summaryLines.push('⚖️ ترکیب فعلی در برابر هدف V32.0 (هسته V31.4):');
  summaryLines.push(
    `  • طلای شمش (${heldGoldSym}): ${goldPct.toFixed(1)}٪ (هدف ۶۰٪ · کف سخت ۴۵٪) — ${formatTomanCompactFa(goldHoldingsToman)}`
  );
  summaryLines.push(
    `  • سپر چابک اخزا (افران/یاقوت/کارا): ${akhzaPct.toFixed(1)}٪ (هدف ۱۵٪ · کف ۵٪) — ${formatTomanCompactFa(akhzaHoldingsToman)}`
  );
  summaryLines.push(
    `  • لیدرهای بورس، نقره و زعفران: ${bourseAndSaffronPct.toFixed(1)}٪ (سقف ترکیبی ۲۵٪) — ${formatTomanCompactFa(bourseAndSaffronHoldingsToman)}`
  );

  if (goldArbRec?.shouldSwitch) {
    summaryLines.push('');
    summaryLines.push(`⚡ هشدار آربیتراژ حباب بین صندوق‌های طلا: ${goldArbRec.summaryFa}`);
  }

  if (positionStatuses.length > 0) {
    summaryLines.push('');
    summaryLines.push(`📌 وضعیت موقعیت‌های باز کارگزاری (${positionStatuses.length} نماد):`);
    for (const ps of positionStatuses) {
      const pnlSign = ps.pnlPct >= 0 ? '+' : '';
      summaryLines.push(
        `  • ${ps.symbol}: ${ps.shares.toLocaleString('en-US')} سهم | مدت نگهداری: ${ps.holdingDays} روز (${ps.holdingMonths} ماه) | سود/زیان: ${pnlSign}${ps.pnlPct.toFixed(1)}٪ | دماسنج: ${ps.thermometer.toFixed(0)} | ${ps.ema20StatusFa} | وضعیت: [${ps.statusBadgeFa}]`
      );
    }
  }

  summaryLines.push('');
  if (tomorrowOrders.length === 0) {
    summaryLines.push(
      '✅ سفارش معاملاتی فردا (T+1): هیچ اقدام خرید یا فروشی لازم نیست؛ نگهداری آرام سبد فعلی طبق قواعد V32.0.'
    );
  } else {
    summaryLines.push(`⚡ فهرست سفارش‌های قطعی فردا صبح (T+1 — ${tomorrowOrders.length} سفارش):`);
    tomorrowOrders.forEach((ord, i) => {
      const flowNote =
        ord.side === 'SELL' || ord.side === 'REBALANCE_SELL'
          ? `مقصد وجه: ${ord.returnDestinationFa}`
          : `منبع تأمین: ${ord.fundingSourceFa}${
              ord.pairedGoldFundingToman
                ? ` (فروش ${formatTomanCompactFa(ord.pairedGoldFundingToman)} از مازاد طلای بالای ۴۵٪)`
                : ''
            }`;
      const warnNote = ord.warningsFa.length > 0 ? ` | ⚠️ ${ord.warningsFa.join(' / ')}` : '';
      summaryLines.push(
        `  ${i + 1}. [${ord.sideLabelFa}] نماد ${ord.symbol} — مبلغ: ${formatTomanCompactFa(ord.amountToman)} (حدود ${ord.estimatedShares.toLocaleString('en-US')} سهم) | ${flowNote} | اطمینان: ${ord.confidencePct}٪${warnNote}`
      );
    });
  }

  if (blockedWarningsFa.length > 0) {
    summaryLines.push('');
    summaryLines.push('⚠️ هشدارهای صف / تله پامپ آخر وقت / مجمع (ممنوعیت ورود عجولانه):');
    for (const w of blockedWarningsFa.slice(0, 6)) {
      summaryLines.push(`  • ${w}`);
    }
  }

  summaryLines.push('');
  summaryLines.push(
    '🛡️ یادآور V32.0: روی لیدرهای منتخب بورس، نقره و زعفران استاپ‌لاس ابتدایی فعال نیست؛ آربیتراژ حباب همگن طلا/نقره (≥ +۲.۵٪) بدون خروج به ریال و فقط با NAV واقعی انجام می‌شود.'
  );

  return {
    blocked: false,
    asOfDate,
    asOfJDate,
    totalRealEquityToman,
    goldHoldingsToman: Math.round(goldHoldingsToman),
    akhzaHoldingsToman: Math.round(akhzaHoldingsToman),
    bourseAndSaffronHoldingsToman: Math.round(bourseAndSaffronHoldingsToman),
    effectiveOrderFloorToman,
    goldPct,
    akhzaPct,
    bourseAndSaffronPct,
    currentWeights: {
      goldPct,
      akhzaPct,
      bourseAndSaffronPct,
    },
    targetWeights,
    goldBubbleArbitrageRecommendation: goldArbRec,
    heldGoldSymbol: heldGoldSym,
    positionStatuses,
    tomorrowOrders,
    blockedWarningsFa,
    dayEval,
    copyableSummaryFa: summaryLines.join('\n'),
  };
}


