import { PrecomputedMarket } from './backtestEngine';
import {
  computeVaultTotalNavToman,
  getLockedBonusSharesBySymbol,
} from './accountingLedger';
import { GOLD_ETF_BACKING_STYLE } from './iranMarketIntel';
import { DEFAULT_GOLD_PRICE_TOMAN } from './persianFormat';
import {
  normalizeVaultState,
  resolveVaultGoldValuesToman,
} from './pmsEngine';
import { REGISTRY_MAP, REGISTRY_V11 } from './registry';
import type { TsetmcTickerQuote } from './tsetmcService';
import type { AssetCategory, VaultState } from './types';

export type ReconciliationFlowKind =
  | 'ALLOCATION'
  | 'BUY'
  | 'SELL'
  | 'FEE_TAX'
  | 'WITHDRAWAL'
  | 'DEPOSIT'
  | 'INTEREST'
  | 'SETTLEMENT_PENDING'
  | 'VALUATION_DELTA';

export interface ReconciliationFlowItem {
  id: string;
  date: string;
  jDate: string;
  kind: ReconciliationFlowKind;
  titleFa: string;
  symbol?: string;
  fromBucketFa: string;
  toBucketFa: string;
  /** Positive magnitude in Toman */
  amountToman: number;
  /** Signed impact on Free Cash (negative = cash outflow/conversion, positive = cash inflow) */
  signedCashImpactToman: number;
  detailFa: string;
}

export interface SankeyNodeItem {
  name: string;
  key: string;
  color: string;
  amountToman: number;
  column: 0 | 1 | 2;
}

export interface SankeyLinkItem {
  source: number;
  target: number;
  value: number;
  labelFa: string;
  color?: string;
}

export interface PmsReconciliationReport {
  initialCapitalToman: number;
  currentFreeCashToman: number;
  currentTotalNavToman: number;
  cashGapFromInitialToman: number; // initialCapital - currentFreeCash
  navDeltaFromInitialToman: number; // currentTotalNav - initialCapital
  navDeltaPct: number;

  // Component breakdown (Toman)
  goldNominalBasisToman: number;
  goldLiveMarketToman: number;
  goldMtmDeltaToman: number;
  positionsNominalCostToman: number;
  positionsLiveMarketToman: number;
  positionsMtmDeltaToman: number;
  safeSkimVaultToman: number;
  lockedReserveToman: number;
  pendingSettlementsToman: number;
  pendingDpsAndBonusToman: number;

  totalDepositsToman: number;
  totalWithdrawalsAndPensionsToman: number;
  totalFeesAndTaxesToman: number;
  fixedIncomeInterestToman: number;
  realizedPnlNetToman: number;
  totalUnrealizedMtmDeltaToman: number;
  /** Captures manual edits/reconciliations or gold-unit price-basis discrepancy so bridge always closes to 0 */
  residualAdjustmentToman: number;

  /** Plain-Persian diagnostic summary answering "where did the rest of my initial capital go?" */
  diagnosticSummaryFa: string;
  hasGoldPriceScaleDrift: boolean;

  events: ReconciliationFlowItem[];
  sankeyData: {
    nodes: SankeyNodeItem[];
    links: SankeyLinkItem[];
  };
}

export type ValuationPriceSource = 'LIVE_TSETMC' | 'CSV_EOD' | 'BOOK_COST' | 'CASH';

export interface NominalVsLiveItem {
  id: string;
  symbol: string;
  labelFa: string;
  bucketFa: string;
  category: AssetCategory | 'CASH' | 'PENSION' | 'RECEIVABLE';
  units: number;
  nominalUnitPriceToman: number;
  liveUnitPriceToman: number;
  nominalValueToman: number;
  liveMarketValueToman: number;
  varianceToman: number;
  variancePct: number;
  liveWeightPct: number;
  priceSource: ValuationPriceSource;
}

export interface NominalVsLiveValuationReport {
  items: NominalVsLiveItem[];
  totalNominalToman: number;
  totalLiveMarketToman: number;
  totalVarianceToman: number;
  totalVariancePct: number;
  liveQuoteHitsCount: number;
  goldPriceUsedToman: number;
  goldPriceSource: ValuationPriceSource;
}

export interface GoldEtfQuoteSnapshot {
  symbol: string;
  nameFa: string;
  backingType: 'BULLION' | 'COIN';
  priceToman: number;
  navToman?: number;
  navBubblePct?: number;
  dailyChangePct: number;
  source: 'LIVE_TSETMC' | 'CSV_EOD';
  isHalted: boolean;
  updatedAtStr: string;
}

export interface GoldSpreadAnomalyAlert {
  id: string;
  severity: 'CRITICAL' | 'WARNING';
  metricType: 'NAV_BUBBLE_SPREAD' | 'INTRADAY_RETURN_SPREAD';
  expensiveSymbol: string;
  cheapSymbol: string;
  expensiveMetricPct: number;
  cheapMetricPct: number;
  spreadPct: number;
  thresholdPct: number;
  titleFa: string;
  detailFa: string;
  actionHintFa: string;
}

export interface GoldSpreadMonitorReport {
  thresholdPct: number;
  monitoredEtfs: GoldEtfQuoteSnapshot[];
  maxBubbleSpreadPct: number | null;
  maxReturnSpreadPct: number | null;
  alerts: GoldSpreadAnomalyAlert[];
  status: 'NORMAL' | 'WARNING' | 'CRITICAL' | 'INSUFFICIENT_DATA';
  sourceLabelFa: string;
}

function buildQuoteMap(liveQuotes?: TsetmcTickerQuote[]): Map<string, TsetmcTickerQuote> {
  const map = new Map<string, TsetmcTickerQuote>();
  if (!liveQuotes) return map;
  for (const q of liveQuotes) {
    if (q && q.symbol) {
      map.set(q.symbol.trim(), q);
    }
  }
  return map;
}

function getLatestCsvBarPrice(
  ctx: PrecomputedMarket | undefined,
  symbol: string
): { priceToman: number; changePct: number; jDate: string } | null {
  if (!ctx) return null;
  const bars = ctx.datasets[symbol];
  if (!bars || bars.length === 0) return null;
  for (let i = bars.length - 1; i >= 0; i--) {
    const b = bars[i];
    const px = b.final > 0 ? b.final : b.adjFinal;
    if (Number.isFinite(px) && px > 0) {
      let changePct = 0;
      if (i > 0) {
        const prev = bars[i - 1];
        const prevPx = prev.final > 0 ? prev.final : prev.adjFinal;
        if (prevPx > 0) {
          changePct = ((px - prevPx) / prevPx) * 100;
        }
      }
      return { priceToman: px, changePct, jDate: b.jDate };
    }
  }
  return null;
}

function resolveLiveGoldPrice(
  ctx: PrecomputedMarket | undefined,
  quoteMap: Map<string, TsetmcTickerQuote>
): { priceToman: number; source: ValuationPriceSource; symbol: string } {
  const preferredSymbols = [
    ctx?.goldBenchmarkSymbol,
    ...(ctx?.loadedGoldEtfs ?? []),
    'عیار',
    'کهربا',
    'لوتوس',
    'طلا',
    'گوهر',
  ].filter((s): s is string => Boolean(s));

  for (const sym of preferredSymbols) {
    const q = quoteMap.get(sym);
    if (q && Number.isFinite(q.lastPriceToman) && q.lastPriceToman > 0) {
      return { priceToman: q.lastPriceToman, source: 'LIVE_TSETMC', symbol: sym };
    }
  }

  for (const sym of preferredSymbols) {
    const csv = getLatestCsvBarPrice(ctx, sym);
    if (csv && csv.priceToman > 0) {
      return { priceToman: csv.priceToman, source: 'CSV_EOD', symbol: sym };
    }
  }

  const compPx = ctx?.goldEtfComparisons?.[0]?.latestPriceToman;
  if (compPx && compPx > 0) {
    return {
      priceToman: compPx,
      source: 'CSV_EOD',
      symbol: ctx?.goldEtfComparisons?.[0]?.symbol ?? 'عیار',
    };
  }

  return { priceToman: DEFAULT_GOLD_PRICE_TOMAN, source: 'BOOK_COST', symbol: 'عیار' };
}

/**
 * Builds the detailed Nominal (Book/Cost Basis) vs Live Market Value breakdown across all PMS buckets and holdings.
 */
export function buildNominalVsLiveValuation(
  vault: VaultState,
  ctx?: PrecomputedMarket,
  liveQuotes?: TsetmcTickerQuote[]
): NominalVsLiveValuationReport {
  const safeVault = normalizeVaultState(vault);
  const quoteMap = buildQuoteMap(liveQuotes);
  const goldRef = resolveLiveGoldPrice(ctx, quoteMap);
  const goldResolved = resolveVaultGoldValuesToman(safeVault, goldRef.priceToman);

  let liveQuoteHitsCount = 0;
  if (goldRef.source === 'LIVE_TSETMC') {
    liveQuoteHitsCount += 1;
  }

  const rawItems: Omit<NominalVsLiveItem, 'liveWeightPct'>[] = [];

  // 1. Gold Shield (permanent)
  const shieldNominal = Math.max(0, safeVault.goldShieldValue);
  const shieldLive = Math.max(0, goldResolved.goldShieldValueToman);
  if (shieldNominal > 0 || shieldLive > 0) {
    const units = Math.max(0, safeVault.goldShieldUnits);
    const nomPx = units > 0 ? shieldNominal / units : goldRef.priceToman;
    const livePx = units > 0 ? shieldLive / units : goldRef.priceToman;
    const diff = shieldLive - shieldNominal;
    rawItems.push({
      id: 'bucket-gold-shield',
      symbol: goldRef.symbol,
      labelFa: 'سپر طلا (دائمی)',
      bucketFa: 'طلای شمش و امن',
      category: 'GOLD_BENCHMARK',
      units,
      nominalUnitPriceToman: nomPx,
      liveUnitPriceToman: livePx,
      nominalValueToman: shieldNominal,
      liveMarketValueToman: shieldLive,
      varianceToman: diff,
      variancePct: shieldNominal > 0 ? (diff / shieldNominal) * 100 : 0,
      priceSource: Math.abs(diff) < 1 && goldRef.source === 'BOOK_COST' ? 'BOOK_COST' : goldRef.source,
    });
  }

  // 2. Gold Park (60% of army)
  const parkNominal = Math.max(0, safeVault.goldParkValue ?? 0);
  const parkLive = Math.max(0, goldResolved.goldParkValueToman);
  if (parkNominal > 0 || parkLive > 0) {
    const units = Math.max(0, safeVault.goldParkUnits ?? 0);
    const nomPx = units > 0 ? parkNominal / units : goldRef.priceToman;
    const livePx = units > 0 ? parkLive / units : goldRef.priceToman;
    const diff = parkLive - parkNominal;
    rawItems.push({
      id: 'bucket-gold-park',
      symbol: goldRef.symbol,
      labelFa: 'پارک طلا (تخصیص لشکر)',
      bucketFa: 'طلای شمش و امن',
      category: 'GOLD_BENCHMARK',
      units,
      nominalUnitPriceToman: nomPx,
      liveUnitPriceToman: livePx,
      nominalValueToman: parkNominal,
      liveMarketValueToman: parkLive,
      varianceToman: diff,
      variancePct: parkNominal > 0 ? (diff / parkNominal) * 100 : 0,
      priceSource: Math.abs(diff) < 1 && goldRef.source === 'BOOK_COST' ? 'BOOK_COST' : goldRef.source,
    });
  }

  // 3. Individual Open Positions (Stocks, Sector ETFs, Silver, Saffron, Leveraged)
  const lockedBonusBySym = getLockedBonusSharesBySymbol(safeVault);
  for (const pos of Object.values(safeVault.positions)) {
    if (pos.shares <= 0) continue;
    const q = quoteMap.get(pos.symbol);
    const csv = getLatestCsvBarPrice(ctx, pos.symbol);

    let livePx = pos.avgCost;
    let source: ValuationPriceSource = 'BOOK_COST';
    if (q && Number.isFinite(q.lastPriceToman) && q.lastPriceToman > 0) {
      livePx = q.lastPriceToman;
      source = 'LIVE_TSETMC';
      liveQuoteHitsCount += 1;
    } else if (csv && csv.priceToman > 0) {
      livePx = csv.priceToman;
      source = 'CSV_EOD';
    }

    const bonusQty = lockedBonusBySym[pos.symbol] ?? 0;
    const nominalVal = pos.shares * pos.avgCost;
    const liveVal = (pos.shares + bonusQty) * livePx;
    const diff = liveVal - nominalVal;

    rawItems.push({
      id: `pos-${pos.symbol}`,
      symbol: pos.symbol,
      labelFa: `${pos.symbol}${REGISTRY_MAP[pos.symbol]?.nameFa ? ` (${REGISTRY_MAP[pos.symbol].nameFa})` : ''}`,
      bucketFa: 'اوراق و صندوق‌های باز',
      category: pos.category,
      units: pos.shares + bonusQty,
      nominalUnitPriceToman: pos.avgCost,
      liveUnitPriceToman: livePx,
      nominalValueToman: nominalVal,
      liveMarketValueToman: liveVal,
      varianceToman: diff,
      variancePct: nominalVal > 0 ? (diff / nominalVal) * 100 : 0,
      priceSource: source,
    });
  }

  // 4. Free Cash / Fixed Income
  const freeCash = Math.max(0, safeVault.freeCash);
  rawItems.push({
    id: 'bucket-free-cash',
    symbol: 'نقد/اخزا',
    labelFa: 'نقد آزاد و صندوق درآمد ثابت',
    bucketFa: 'نقدینگی و اخزا',
    category: 'CASH',
    units: 1,
    nominalUnitPriceToman: freeCash,
    liveUnitPriceToman: freeCash,
    nominalValueToman: freeCash,
    liveMarketValueToman: freeCash,
    varianceToman: 0,
    variancePct: 0,
    priceSource: 'CASH',
  });

  // 5. Safe Skim Pension Vault
  const safeSkim = Math.max(0, safeVault.safeSkimVault);
  if (safeSkim > 0) {
    rawItems.push({
      id: 'bucket-safe-skim',
      symbol: 'قلک مستمری',
      labelFa: 'قلک مستمری (Safe Skim)',
      bucketFa: 'سپر مستمری',
      category: 'PENSION',
      units: 1,
      nominalUnitPriceToman: safeSkim,
      liveUnitPriceToman: safeSkim,
      nominalValueToman: safeSkim,
      liveMarketValueToman: safeSkim,
      varianceToman: 0,
      variancePct: 0,
      priceSource: 'CASH',
    });
  }

  // 6. Pending Settlements + Locked Tranche + DPS Receivables
  const pendingSettlementsToman = (safeVault.pendingSettlements ?? [])
    .filter((s) => s.status === 'PENDING_T1')
    .reduce(
      (acc, s) => acc + Math.max(0, s.netToReallocate) + Math.max(0, s.skimAmount),
      0
    );
  const pendingCaDps = (safeVault.corporateActions ?? [])
    .filter((ca) => ca.type === 'DPS_DECLARED' && ca.status === 'PENDING')
    .reduce((acc, ca) => acc + Math.max(0, ca.expectedCashToman ?? 0), 0);
  const legacyDps = (safeVault.dpsReceivables ?? []).reduce(
    (acc, d) => acc + Math.max(0, d.amount),
    0
  );
  const receivablesTotal =
    Math.max(0, safeVault.lockedTrancheReserve) +
    pendingSettlementsToman +
    pendingCaDps +
    legacyDps;

  if (receivablesTotal > 0) {
    rawItems.push({
      id: 'bucket-receivables',
      symbol: 'تسویه/مجمع',
      labelFa: 'در صف تسویه T+1/T+2، ذخیره پلکانی و سود مجمع',
      bucketFa: 'مطالبات در راه',
      category: 'RECEIVABLE',
      units: 1,
      nominalUnitPriceToman: receivablesTotal,
      liveUnitPriceToman: receivablesTotal,
      nominalValueToman: receivablesTotal,
      liveMarketValueToman: receivablesTotal,
      varianceToman: 0,
      variancePct: 0,
      priceSource: 'CASH',
    });
  }

  const totalNominalToman = rawItems.reduce((acc, item) => acc + item.nominalValueToman, 0);
  const totalLiveMarketToman = rawItems.reduce(
    (acc, item) => acc + item.liveMarketValueToman,
    0
  );
  const totalVarianceToman = totalLiveMarketToman - totalNominalToman;
  const totalVariancePct =
    totalNominalToman > 0 ? (totalVarianceToman / totalNominalToman) * 100 : 0;

  const items: NominalVsLiveItem[] = rawItems.map((item) => ({
    ...item,
    liveWeightPct:
      totalLiveMarketToman > 0
        ? (item.liveMarketValueToman / totalLiveMarketToman) * 100
        : 0,
  }));

  return {
    items,
    totalNominalToman,
    totalLiveMarketToman,
    totalVarianceToman,
    totalVariancePct,
    liveQuoteHitsCount,
    goldPriceUsedToman: goldRef.priceToman,
    goldPriceSource: goldRef.source,
  };
}

/**
 * Full Transaction Reconciliation engine explaining the exact journey from Initial Capital (e.g., 66B)
 * to Current Free Cash & Current Total NAV, with itemized outflows/conversions and a valid Recharts Sankey DAG.
 */
export function buildPmsTransactionReconciliation(
  vault: VaultState,
  ctx?: PrecomputedMarket,
  liveQuotes?: TsetmcTickerQuote[]
): PmsReconciliationReport {
  const safeVault = normalizeVaultState(vault);
  const valReport = buildNominalVsLiveValuation(safeVault, ctx, liveQuotes);

  const initialCapitalToman = Math.max(0, safeVault.initialCapital);
  const currentFreeCashToman = Math.max(0, safeVault.freeCash);

  // Use live-quote enhanced NAV when live quotes are present, otherwise canonical accounting NAV
  const canonicalNav = ctx
    ? computeVaultTotalNavToman(safeVault, ctx).totalNavToman
    : valReport.totalLiveMarketToman;
  const currentTotalNavToman =
    valReport.liveQuoteHitsCount > 0 ? valReport.totalLiveMarketToman : canonicalNav;

  const goldNominalBasisToman =
    Math.max(0, safeVault.goldShieldValue) + Math.max(0, safeVault.goldParkValue ?? 0);
  const goldLiveMarketToman = valReport.items
    .filter((i) => i.id === 'bucket-gold-shield' || i.id === 'bucket-gold-park')
    .reduce((acc, i) => acc + i.liveMarketValueToman, 0);
  const goldMtmDeltaToman = goldLiveMarketToman - goldNominalBasisToman;

  const positionsNominalCostToman = valReport.items
    .filter((i) => i.id.startsWith('pos-'))
    .reduce((acc, i) => acc + i.nominalValueToman, 0);
  const positionsLiveMarketToman = valReport.items
    .filter((i) => i.id.startsWith('pos-'))
    .reduce((acc, i) => acc + i.liveMarketValueToman, 0);
  const positionsMtmDeltaToman = positionsLiveMarketToman - positionsNominalCostToman;

  const safeSkimVaultToman = Math.max(0, safeVault.safeSkimVault);
  const lockedReserveToman = Math.max(0, safeVault.lockedTrancheReserve);
  const pendingSettlementsToman = (safeVault.pendingSettlements ?? [])
    .filter((s) => s.status === 'PENDING_T1')
    .reduce(
      (acc, s) => acc + Math.max(0, s.netToReallocate) + Math.max(0, s.skimAmount),
      0
    );
  const pendingDpsAndBonusToman =
    (safeVault.corporateActions ?? [])
      .filter((ca) => ca.type === 'DPS_DECLARED' && ca.status === 'PENDING')
      .reduce((acc, ca) => acc + Math.max(0, ca.expectedCashToman ?? 0), 0) +
    (safeVault.dpsReceivables ?? []).reduce((acc, d) => acc + Math.max(0, d.amount), 0);

  const externalFlows = safeVault.externalCashFlows ?? [];
  const totalDepositsToman = externalFlows
    .filter((f) => f.type === 'DEPOSIT')
    .reduce((acc, f) => acc + Math.max(0, f.amountToman), 0);
  const externalWithdrawalsToman = externalFlows
    .filter((f) => f.type === 'WITHDRAWAL' || f.type === 'PENSION_PAYOUT')
    .reduce((acc, f) => acc + Math.max(0, f.amountToman), 0);
  const totalWithdrawalsAndPensionsToman = Math.max(
    externalWithdrawalsToman,
    Math.max(0, safeVault.totalPensionWithdrawn) +
      externalFlows
        .filter((f) => f.type === 'WITHDRAWAL')
        .reduce((acc, f) => acc + Math.max(0, f.amountToman), 0)
  );

  let totalFeesAndTaxesToman = 0;
  let realizedPnlNetToman = 0;
  for (const t of safeVault.tradeHistory) {
    if (t.side === 'BUY' || t.side === 'SELL') {
      totalFeesAndTaxesToman += Math.max(0, t.feeAndSlippage || 0);
    }
    if (t.side === 'SELL') {
      realizedPnlNetToman += Number.isFinite(t.realizedPnl) ? t.realizedPnl : 0;
    }
  }

  const fixedIncomeInterestToman = Math.max(0, safeVault.fixedIncomeInterestEarned);
  const totalUnrealizedMtmDeltaToman = goldMtmDeltaToman + positionsMtmDeltaToman;

  // Accounting bridge check:
  // Expected NAV = Initial + Deposits - Withdrawals + Interest + RealizedPnL - BuyFees(already in avgCost/realized) + UnrealizedMTM
  // Compare against actual currentTotalNavToman to surface any manual adjustment or gold-unit scale discrepancy
  const expectedBookValueToman =
    initialCapitalToman +
    totalDepositsToman -
    totalWithdrawalsAndPensionsToman +
    fixedIncomeInterestToman +
    realizedPnlNetToman;
  const residualAdjustmentToman =
    currentTotalNavToman - (expectedBookValueToman + totalUnrealizedMtmDeltaToman);

  // Detect gold placeholder price-scale drift (e.g. units seeded at 4,348 T vs live 30,000+ T)
  const impliedGoldInitPx =
    safeVault.goldShieldUnits > 0
      ? safeVault.goldShieldValue / safeVault.goldShieldUnits
      : 0;
  const hasGoldPriceScaleDrift =
    Math.abs(goldMtmDeltaToman) > 1_000_000 &&
    impliedGoldInitPx > 0 &&
    valReport.goldPriceUsedToman > 0 &&
    Math.max(
      impliedGoldInitPx / valReport.goldPriceUsedToman,
      valReport.goldPriceUsedToman / impliedGoldInitPx
    ) > 1.8;

  // Build chronological reconciliation event list
  const events: ReconciliationFlowItem[] = [];

  // A. Opening Structural Split (Initial Capital -> Gold Shield / Gold Park / Safe Skim / Free Cash)
  if (goldNominalBasisToman > 0) {
    events.push({
      id: 'init-alloc-gold',
      date: safeVault.lastAccrualDate || '2026-10-28',
      jDate: 'تخصیص اولیه',
      kind: 'ALLOCATION',
      titleFa: 'تخصیص سپر و پارک طلا (ساختار ۴ کیف‌پول)',
      symbol: valReport.items[0]?.symbol ?? 'عیار',
      fromBucketFa: 'سرمایه ورودی اولیه',
      toBucketFa: 'سپر و پارک طلا',
      amountToman: goldNominalBasisToman,
      signedCashImpactToman: -goldNominalBasisToman,
      detailFa: `تخصیص ${Math.round(safeVault.goldShieldValue).toLocaleString('en-US')} تومان سپر دائمی + ${Math.round(
        safeVault.goldParkValue ?? 0
      ).toLocaleString('en-US')} تومان پارک طلا از سرمایه اولیه.`,
    });
  }

  if (safeSkimVaultToman > 0) {
    events.push({
      id: 'init-alloc-skim',
      date: safeVault.lastAccrualDate || '2026-10-28',
      jDate: 'تخصیص اولیه',
      kind: 'ALLOCATION',
      titleFa: 'ذخیره قلک مستمری (Safe Skim)',
      fromBucketFa: 'سرمایه ورودی اولیه',
      toBucketFa: 'قلک مستمری',
      amountToman: safeSkimVaultToman,
      signedCashImpactToman: -safeSkimVaultToman,
      detailFa:
        'مبلغ تفکیک‌شده در قلک مستمری (جدا از نقد قابل سفارش در حساب ۱).',
    });
  }

  // B. Trades (BUY outflows, SELL inflows, SKIM, PENSION, DPS_UNLOCK)
  for (const t of safeVault.tradeHistory) {
    if (t.side === 'BUY') {
      const totalOut = Math.max(0, t.grossAmount) + Math.max(0, t.feeAndSlippage);
      events.push({
        id: `trade-${t.id}`,
        date: t.date,
        jDate: t.jDate,
        kind: 'BUY',
        titleFa: `خرید ${Math.round(t.shares).toLocaleString('en-US')} واحد ${t.symbol}`,
        symbol: t.symbol,
        fromBucketFa:
          (t.fundingFromGoldPark ?? 0) > 0
            ? 'نقد آزاد + پارک طلا'
            : 'نقد آزاد (حساب ۱)',
        toBucketFa: `دارایی باز (${t.symbol})`,
        amountToman: totalOut,
        signedCashImpactToman: -(t.fundingFromFreeCash ?? totalOut),
        detailFa: `قیمت ${Math.round(t.price).toLocaleString('en-US')} تومان · کارمزد ${Math.round(
          t.feeAndSlippage
        ).toLocaleString('en-US')} تومان${t.reason ? ` · ${t.reason}` : ''}`,
      });
    } else if (t.side === 'SELL') {
      const netIn = Math.max(0, t.grossAmount - Math.max(0, t.feeAndSlippage));
      events.push({
        id: `trade-${t.id}`,
        date: t.date,
        jDate: t.jDate,
        kind: 'SELL',
        titleFa: `فروش ${Math.round(t.shares).toLocaleString('en-US')} واحد ${t.symbol}`,
        symbol: t.symbol,
        fromBucketFa: `دارایی باز (${t.symbol})`,
        toBucketFa: t.settlementId ? 'صف تسویه T+1/T+2' : 'نقد آزاد (حساب ۱)',
        amountToman: netIn,
        signedCashImpactToman: t.settledDirectlyToFreeCash ?? (t.settlementId ? 0 : netIn),
        detailFa: `خالص فروش پس از کارمزد و مالیات (${Math.round(
          t.feeAndSlippage
        ).toLocaleString('en-US')} ت) · سود تحقق‌یافته: ${Math.round(
          t.realizedPnl
        ).toLocaleString('en-US')} تومان`,
      });
    } else if (t.side === 'PENSION') {
      events.push({
        id: `trade-${t.id}`,
        date: t.date,
        jDate: t.jDate,
        kind: 'WITHDRAWAL',
        titleFa: 'برداشت مستمری از حساب',
        fromBucketFa: 'قلک مستمری',
        toBucketFa: 'برداشت بانکی مالک',
        amountToman: Math.abs(t.grossAmount),
        signedCashImpactToman: -Math.abs(t.grossAmount),
        detailFa: t.reason || 'برداشت مستمری ثبت‌شده در دفترکل',
      });
    } else if (t.side === 'DPS_UNLOCK') {
      events.push({
        id: `trade-${t.id}`,
        date: t.date,
        jDate: t.jDate,
        kind: 'DEPOSIT',
        titleFa: `واریز سود نقدی مجمع (${t.symbol})`,
        symbol: t.symbol,
        fromBucketFa: 'مطالبات مجمع (DPS)',
        toBucketFa: 'نقد آزاد (حساب ۱)',
        amountToman: Math.abs(t.grossAmount),
        signedCashImpactToman: Math.abs(t.grossAmount),
        detailFa: t.reason || 'واریز سود نقدی شرکت به مانده نقد',
      });
    }
  }

  // C. External Cash Flows (Deposits / Withdrawals / Pensions)
  for (const flow of externalFlows) {
    const isDeposit = flow.type === 'DEPOSIT';
    events.push({
      id: `flow-${flow.id}`,
      date: flow.date,
      jDate: flow.jDate,
      kind: isDeposit ? 'DEPOSIT' : 'WITHDRAWAL',
      titleFa:
        flow.type === 'DEPOSIT'
          ? 'واریز نقد جدید به حساب'
          : flow.type === 'PENSION_PAYOUT'
          ? 'پرداخت مستمری (خروجی از سبد)'
          : 'برداشت وجه نقد از حساب',
      fromBucketFa: isDeposit ? 'حساب بانکی مالک' : 'حساب کارگزاری',
      toBucketFa: isDeposit ? 'حساب کارگزاری' : 'حساب بانکی مالک',
      amountToman: Math.max(0, flow.amountToman),
      signedCashImpactToman: isDeposit
        ? Math.max(0, flow.amountToman)
        : -Math.max(0, flow.amountToman),
      detailFa: flow.noteFa || 'تراکنش واریز/برداشت ثبت‌شده در دفتر حسابداری',
    });
  }

  // D. Pending Settlements in transit
  for (const s of (safeVault.pendingSettlements ?? []).filter(
    (x) => x.status === 'PENDING_T1'
  )) {
    events.push({
      id: `settle-${s.id}`,
      date: s.sellDate,
      jDate: s.sellJDate,
      kind: 'SETTLEMENT_PENDING',
      titleFa: `وجه در راه تسویه ${s.settlementCycleLabel ?? 'T+1'} (${s.symbol})`,
      symbol: s.symbol,
      fromBucketFa: `فروش ${s.symbol}`,
      toBucketFa: 'صف تسویه کارگزاری (قفل موقت)',
      amountToman: Math.max(0, s.netProceeds),
      signedCashImpactToman: 0,
      detailFa: `آزادسازی در تاریخ کاری ${s.unlockBusinessJDate} — تا زمان تایید گام دوم به نقد آزاد اضافه نمی‌شود.`,
    });
  }

  // E. Fixed Income 365-day Interest Accrued
  if (fixedIncomeInterestToman > 0) {
    events.push({
      id: 'accrued-fixed-income',
      date: safeVault.lastAccrualDate,
      jDate: 'بهره اخزا',
      kind: 'INTEREST',
      titleFa: 'سود روزشمار ۳۶۵ روزه درآمد ثابت / اخزا',
      fromBucketFa: 'بازده صندوق درآمد ثابت',
      toBucketFa: 'نقد آزاد و قلک مستمری',
      amountToman: fixedIncomeInterestToman,
      signedCashImpactToman: fixedIncomeInterestToman,
      detailFa: 'بهره تجمعی شناسایی‌شده روی نقد آزاد و ذخایر.',
    });
  }

  // F. Cumulative Fees & Taxes summary row (if any)
  if (totalFeesAndTaxesToman > 0) {
    events.push({
      id: 'summary-fees-taxes',
      date: safeVault.lastAccrualDate,
      jDate: 'جمع کارمزد',
      kind: 'FEE_TAX',
      titleFa: 'جمع کارمزد کارگزاری و مالیات فروش بورس',
      fromBucketFa: 'نقد آزاد',
      toBucketFa: 'هزینه معاملات و مالیات',
      amountToman: totalFeesAndTaxesToman,
      signedCashImpactToman: -totalFeesAndTaxesToman,
      detailFa: 'کسرشده خودکار در تمام معاملات خرید و فروش ثبت‌شده.',
    });
  }

  // G. Mark-to-Market Valuation Delta
  if (Math.abs(totalUnrealizedMtmDeltaToman) >= 1_000) {
    events.push({
      id: 'summary-mtm-delta',
      date: safeVault.lastAccrualDate,
      jDate: 'ارزیابی زنده',
      kind: 'VALUATION_DELTA',
      titleFa:
        totalUnrealizedMtmDeltaToman >= 0
          ? 'تفاوت مثبت ارزش بازار لحظه‌ای نسبت به بهای اسمی'
          : 'افت ارزش بازار لحظه‌ای نسبت به بهای اسمی',
      fromBucketFa: 'ارزش اسمی (بهای تمام‌شده)',
      toBucketFa: 'ارزش بازار لحظه‌ای',
      amountToman: Math.abs(totalUnrealizedMtmDeltaToman),
      signedCashImpactToman: 0,
      detailFa: `طلا: ${Math.round(goldMtmDeltaToman).toLocaleString(
        'en-US'
      )} تومان · پوزیشن‌های باز: ${Math.round(positionsMtmDeltaToman).toLocaleString(
        'en-US'
      )} تومان`,
    });
  }

  // Build Recharts Sankey DAG (guaranteed acyclic, strictly positive link weights)
  const sankeyData = buildRechartsSankeyDag({
    initialCapitalToman,
    totalDepositsToman,
    fixedIncomeInterestToman,
    realizedGainToman: Math.max(0, realizedPnlNetToman),
    goldNominalBasisToman,
    goldLiveMarketToman,
    positionsNominalCostToman,
    positionsLiveMarketToman,
    safeSkimVaultToman,
    lockedAndPendingToman: lockedReserveToman + pendingSettlementsToman + pendingDpsAndBonusToman,
    currentFreeCashToman,
    totalWithdrawalsAndPensionsToman,
    totalFeesAndTaxesToman,
    realizedLossToman: Math.max(0, -realizedPnlNetToman),
  });

  // Plain-Persian explanation directly answering why free cash != initial capital
  const cashGapFromInitialToman = initialCapitalToman - currentFreeCashToman;
  const navDeltaFromInitialToman = currentTotalNavToman - initialCapitalToman;
  const navDeltaPct =
    initialCapitalToman > 0
      ? (navDeltaFromInitialToman / initialCapitalToman) * 100
      : 0;

  const diagnosticParts: string[] = [];
  if (goldLiveMarketToman > 0) {
    diagnosticParts.push(
      `${formatShortBillion(goldLiveMarketToman)} در سپر و پارک طلا`
    );
  }
  if (positionsLiveMarketToman > 0) {
    diagnosticParts.push(
      `${formatShortBillion(positionsLiveMarketToman)} در پوزیشن‌های باز سهام/صندوق`
    );
  }
  if (safeSkimVaultToman > 0) {
    diagnosticParts.push(`${formatShortBillion(safeSkimVaultToman)} در قلک مستمری`);
  }
  if (pendingSettlementsToman + lockedReserveToman > 0) {
    diagnosticParts.push(
      `${formatShortBillion(pendingSettlementsToman + lockedReserveToman)} در صف تسویه T+1/T+2`
    );
  }
  if (totalWithdrawalsAndPensionsToman > 0) {
    diagnosticParts.push(
      `${formatShortBillion(totalWithdrawalsAndPensionsToman)} برداشت/مستمری خروجی`
    );
  }

  const diagnosticSummaryFa =
    cashGapFromInitialToman > 0
      ? `از ${formatShortBillion(initialCapitalToman)} سرمایه ورودی، هم‌اکنون ${formatShortBillion(
          currentFreeCashToman
        )} به‌صورت نقد آزاد در حساب ۱ باقی مانده و مابقی (${formatShortBillion(
          cashGapFromInitialToman
        )}) تبدیل یا تخصیص یافته است: ${
          diagnosticParts.length > 0 ? diagnosticParts.join(' · ') : 'بدون تخصیص باز'
        }. جمع کل ارزش بازار لحظه‌ای حساب ${formatShortBillion(
          currentTotalNavToman
        )} است.`
      : `نقد آزاد فعلی (${formatShortBillion(
          currentFreeCashToman
        )}) برابر یا بیشتر از سرمایه ورودی اولیه (${formatShortBillion(
          initialCapitalToman
        )}) است و کل ارزش بازار لحظه‌ای سبد ${formatShortBillion(
          currentTotalNavToman
        )} می‌باشد.`;

  return {
    initialCapitalToman,
    currentFreeCashToman,
    currentTotalNavToman,
    cashGapFromInitialToman,
    navDeltaFromInitialToman,
    navDeltaPct,
    goldNominalBasisToman,
    goldLiveMarketToman,
    goldMtmDeltaToman,
    positionsNominalCostToman,
    positionsLiveMarketToman,
    positionsMtmDeltaToman,
    safeSkimVaultToman,
    lockedReserveToman,
    pendingSettlementsToman,
    pendingDpsAndBonusToman,
    totalDepositsToman,
    totalWithdrawalsAndPensionsToman,
    totalFeesAndTaxesToman,
    fixedIncomeInterestToman,
    realizedPnlNetToman,
    totalUnrealizedMtmDeltaToman,
    residualAdjustmentToman,
    diagnosticSummaryFa,
    hasGoldPriceScaleDrift,
    events,
    sankeyData,
  };
}

function formatShortBillion(toman: number): string {
  const abs = Math.abs(toman);
  const sign = toman < 0 ? '-' : '';
  if (abs >= 1_000_000_000) {
    return `${sign}${(abs / 1_000_000_000).toFixed(2)} میلیارد تومان`;
  }
  if (abs >= 1_000_000) {
    return `${sign}${(abs / 1_000_000).toFixed(1)} میلیون تومان`;
  }
  return `${sign}${Math.round(abs).toLocaleString('en-US')} تومان`;
}

function buildRechartsSankeyDag(params: {
  initialCapitalToman: number;
  totalDepositsToman: number;
  fixedIncomeInterestToman: number;
  realizedGainToman: number;
  goldNominalBasisToman: number;
  goldLiveMarketToman: number;
  positionsNominalCostToman: number;
  positionsLiveMarketToman: number;
  safeSkimVaultToman: number;
  lockedAndPendingToman: number;
  currentFreeCashToman: number;
  totalWithdrawalsAndPensionsToman: number;
  totalFeesAndTaxesToman: number;
  realizedLossToman: number;
}): { nodes: SankeyNodeItem[]; links: SankeyLinkItem[] } {
  const nodes: SankeyNodeItem[] = [];
  const links: SankeyLinkItem[] = [];

  const addNode = (node: SankeyNodeItem): number => {
    nodes.push(node);
    return nodes.length - 1;
  };

  // Minimum visible threshold (0.05% of capital or 100k Toman) to avoid 0-weight Recharts Sankey NaN bugs
  const minFlow = Math.max(100_000, params.initialCapitalToman * 0.0005);

  const totalSourceCapital = Math.max(
    minFlow,
    params.initialCapitalToman +
      params.totalDepositsToman +
      params.fixedIncomeInterestToman +
      params.realizedGainToman
  );

  // Column 0: Sources
  const srcInitIdx = addNode({
    key: 'src_initial',
    name: 'سرمایه ورودی اولیه',
    color: '#0f172a',
    amountToman: Math.max(minFlow, params.initialCapitalToman),
    column: 0,
  });

  const extraInflows =
    params.totalDepositsToman + params.fixedIncomeInterestToman + params.realizedGainToman;
  const srcExtraIdx =
    extraInflows >= minFlow
      ? addNode({
          key: 'src_inflows',
          name: 'واریز، بهره اخزا و سود تحقق‌یافته',
          color: '#0d9488',
          amountToman: extraInflows,
          column: 0,
        })
      : -1;

  // Column 1: Central Pool (Hub) so all sources cleanly route to all destinations without crossing chaos
  const hubIdx = addNode({
    key: 'hub_pool',
    name: 'خزانه کل قابل تخصیص',
    color: '#334155',
    amountToman: totalSourceCapital,
    column: 1,
  });

  links.push({
    source: srcInitIdx,
    target: hubIdx,
    value: Math.max(minFlow, params.initialCapitalToman),
    labelFa: 'ورود سرمایه اولیه به خزانه',
    color: '#94a3b8',
  });
  if (srcExtraIdx >= 0) {
    links.push({
      source: srcExtraIdx,
      target: hubIdx,
      value: Math.max(minFlow, extraInflows),
      labelFa: 'ورودی جدید، سود اخزا و سود معاملات',
      color: '#5eead4',
    });
  }

  // Column 2: Destinations (Where the 66B went -> Gold, Open Positions, Safe Skim, Pending Settlements, Withdrawals/Fees, and Remaining Free Cash)
  const destinations: Array<{
    key: string;
    name: string;
    amount: number;
    color: string;
    linkColor: string;
    labelFa: string;
  }> = [
    {
      key: 'dst_free_cash',
      name: 'نقد آزاد باقیمانده در حساب ۱',
      amount: params.currentFreeCashToman,
      color: '#0f766e',
      linkColor: '#14b8a6',
      labelFa: 'مانده نقد آزاد فعلی (حساب ۱)',
    },
    {
      key: 'dst_gold',
      name: 'سپر و پارک طلا (ارزش بازار)',
      amount: Math.max(params.goldLiveMarketToman, params.goldNominalBasisToman),
      color: '#d97706',
      linkColor: '#fbbf24',
      labelFa: 'تخصیص و تبدیل به صندوق‌های طلا',
    },
    {
      key: 'dst_positions',
      name: 'پوزیشن‌های باز سهام و صندوق‌ها',
      amount: Math.max(params.positionsLiveMarketToman, params.positionsNominalCostToman),
      color: '#2563eb',
      linkColor: '#60a5fa',
      labelFa: 'خروج نقد برای خرید سهام و ETF',
    },
    {
      key: 'dst_skim',
      name: 'قلک مستمری (Safe Skim)',
      amount: params.safeSkimVaultToman,
      color: '#047857',
      linkColor: '#34d399',
      labelFa: 'تفکیک به قلک مستمری',
    },
    {
      key: 'dst_pending',
      name: 'صف تسویه T+1/T+2 و ذخیره پلکانی',
      amount: params.lockedAndPendingToman,
      color: '#7c3aed',
      linkColor: '#a78bfa',
      labelFa: 'قفل موقت در تسویه کارگزاری / مطالبات',
    },
    {
      key: 'dst_withdrawals',
      name: 'برداشت وجه و مستمری خروجی',
      amount: params.totalWithdrawalsAndPensionsToman,
      color: '#dc2626',
      linkColor: '#f87171',
      labelFa: 'خروج قطعی وجه از حساب',
    },
    {
      key: 'dst_fees_loss',
      name: 'کارمزد، مالیات و زیان تحقق‌یافته',
      amount: params.totalFeesAndTaxesToman + params.realizedLossToman,
      color: '#be123c',
      linkColor: '#fda4af',
      labelFa: 'هزینه‌های معاملاتی، مالیات و زیان',
    },
  ];

  let addedAnyDestination = false;
  for (const dst of destinations) {
    if (dst.amount >= minFlow) {
      const dstIdx = addNode({
        key: dst.key,
        name: dst.name,
        color: dst.color,
        amountToman: dst.amount,
        column: 2,
      });
      links.push({
        source: hubIdx,
        target: dstIdx,
        value: Math.round(dst.amount),
        labelFa: dst.labelFa,
        color: dst.linkColor,
      });
      addedAnyDestination = true;
    }
  }

  if (!addedAnyDestination) {
    const fallbackIdx = addNode({
      key: 'dst_free_cash_fallback',
      name: 'موجودی نقد فعلی',
      color: '#0f766e',
      amountToman: Math.max(minFlow, params.currentFreeCashToman),
      column: 2,
    });
    links.push({
      source: hubIdx,
      target: fallbackIdx,
      value: Math.round(Math.max(minFlow, params.currentFreeCashToman)),
      labelFa: 'مانده نقد فعلی',
      color: '#14b8a6',
    });
  }

  return { nodes, links };
}

/**
 * Live Gold ETF Spread Anomaly Monitor for PMS notifications.
 * Detects abnormal NAV bubble divergence or intraday return spread across Iranian Gold ETFs.
 */
export function evaluateGoldEtfSpreadAnomalies(
  ctx?: PrecomputedMarket,
  liveQuotes?: TsetmcTickerQuote[],
  thresholdPct: number = 2.0
): GoldSpreadMonitorReport {
  const safeThreshold = Number.isFinite(thresholdPct)
    ? Math.max(0.5, Math.min(10, thresholdPct))
    : 2.0;

  const quoteMap = buildQuoteMap(liveQuotes);
  const goldRegistry = REGISTRY_V11.filter(
    (item) => item.category === 'GOLD_BENCHMARK'
  );
  const seen = new Set<string>();
  const monitoredEtfs: GoldEtfQuoteSnapshot[] = [];

  // Map ctx.goldEtfComparisons for CSV NAV reference if available
  const compMap = new Map<
    string,
    { latestPriceToman: number; navBubblePct?: number }
  >();
  for (const c of ctx?.goldEtfComparisons ?? []) {
    compMap.set(c.symbol, { latestPriceToman: c.latestPriceToman });
  }

  // Collect from live TSETMC quotes & registry / loaded CSV datasets
  const candidateSymbols = Array.from(
    new Set([
      ...goldRegistry.map((g) => g.symbol),
      ...Object.keys(GOLD_ETF_BACKING_STYLE),
      ...(ctx?.loadedGoldEtfs ?? []),
      ...(liveQuotes ?? [])
        .filter(
          (q) =>
            q.category === 'GOLD_BENCHMARK' ||
            REGISTRY_MAP[q.symbol]?.category === 'GOLD_BENCHMARK' ||
            Boolean(GOLD_ETF_BACKING_STYLE[q.symbol])
        )
        .map((q) => q.symbol),
    ])
  );

  for (const sym of candidateSymbols) {
    if (seen.has(sym)) continue;
    seen.add(sym);

    const q = quoteMap.get(sym);
    const csv = getLatestCsvBarPrice(ctx, sym);
    const meta = REGISTRY_MAP[sym];

    if (q && Number.isFinite(q.lastPriceToman) && q.lastPriceToman > 0) {
      const navToman =
        q.navRial && q.navRial > 0 ? q.navRial / 10 : undefined;
      const computedBubble =
        typeof q.navBubblePct === 'number' && Number.isFinite(q.navBubblePct)
          ? q.navBubblePct
          : navToman && navToman > 0
          ? ((q.lastPriceToman - navToman) / navToman) * 100
          : undefined;

      monitoredEtfs.push({
        symbol: sym,
        nameFa: q.nameFa || meta?.nameFa || sym,
        backingType: GOLD_ETF_BACKING_STYLE[sym]?.style ?? 'BULLION',
        priceToman: q.lastPriceToman,
        navToman,
        navBubblePct: computedBubble,
        dailyChangePct: Number.isFinite(q.changePct) ? q.changePct : 0,
        source: 'LIVE_TSETMC',
        isHalted: Boolean(q.isHalted),
        updatedAtStr: q.hEvenStr || 'زنده',
      });
    } else if (csv && csv.priceToman > 0) {
      monitoredEtfs.push({
        symbol: sym,
        nameFa: meta?.nameFa || sym,
        backingType: GOLD_ETF_BACKING_STYLE[sym]?.style ?? 'BULLION',
        priceToman: csv.priceToman,
        dailyChangePct: csv.changePct,
        source: 'CSV_EOD',
        isHalted: false,
        updatedAtStr: csv.jDate,
      });
    }
  }

  const activeEtfs = monitoredEtfs.filter((e) => !e.isHalted && e.priceToman > 0);
  if (activeEtfs.length < 2) {
    return {
      thresholdPct: safeThreshold,
      monitoredEtfs,
      maxBubbleSpreadPct: null,
      maxReturnSpreadPct: null,
      alerts: [],
      status: 'INSUFFICIENT_DATA',
      sourceLabelFa:
        monitoredEtfs.some((e) => e.source === 'LIVE_TSETMC')
          ? 'دیتای زنده TSETMC (کمتر از ۲ صندوق طلا فعال)'
          : 'در انتظار حداقل ۲ صندوق طلا (زنده یا CSV)',
    };
  }

  const alerts: GoldSpreadAnomalyAlert[] = [];

  // 1. NAV Bubble Spread check (strongest arbitrage/risk signal)
  const withNav = activeEtfs.filter(
    (e): e is GoldEtfQuoteSnapshot & { navBubblePct: number } =>
      typeof e.navBubblePct === 'number' && Number.isFinite(e.navBubblePct)
  );

  let maxBubbleSpreadPct: number | null = null;
  if (withNav.length >= 2) {
    const sortedByBubble = [...withNav].sort(
      (a, b) => b.navBubblePct - a.navBubblePct
    );
    const highest = sortedByBubble[0];
    const lowest = sortedByBubble[sortedByBubble.length - 1];
    const spread = highest.navBubblePct - lowest.navBubblePct;
    maxBubbleSpreadPct = Number(spread.toFixed(2));

    if (spread >= safeThreshold) {
      const severity: 'CRITICAL' | 'WARNING' =
        spread >= safeThreshold * 1.5 ? 'CRITICAL' : 'WARNING';
      alerts.push({
        id: `gold-bubble-spread-${highest.symbol}-${lowest.symbol}-${Math.round(spread * 10)}`,
        severity,
        metricType: 'NAV_BUBBLE_SPREAD',
        expensiveSymbol: highest.symbol,
        cheapSymbol: lowest.symbol,
        expensiveMetricPct: Number(highest.navBubblePct.toFixed(2)),
        cheapMetricPct: Number(lowest.navBubblePct.toFixed(2)),
        spreadPct: Number(spread.toFixed(2)),
        thresholdPct: safeThreshold,
        titleFa: `اختلاف غیرعادی حباب NAV طلا (${spread.toFixed(1)}٪): ${highest.symbol} گران‌تر از ${lowest.symbol}`,
        detailFa: `حباب «${highest.symbol}» برابر ${highest.navBubblePct >= 0 ? '+' : ''}${highest.navBubblePct.toFixed(
          1
        )}٪ در برابر حباب «${lowest.symbol}» برابر ${lowest.navBubblePct >= 0 ? '+' : ''}${lowest.navBubblePct.toFixed(
          1
        )}٪ است (آستانه هشدار: ${safeThreshold.toFixed(1)}٪).`,
        actionHintFa: `فرصت/هشدار آربیتراژ: در صورت داشتن «${highest.symbol}» می‌توانید روی جابه‌جایی به «${lowest.symbol}» بررسی انجام دهید.`,
      });
    }
  }

  // 2. Intraday / Daily Return Divergence Spread across active Gold ETFs
  const sortedByRet = [...activeEtfs].sort(
    (a, b) => b.dailyChangePct - a.dailyChangePct
  );
  const topRet = sortedByRet[0];
  const botRet = sortedByRet[sortedByRet.length - 1];
  const returnSpread = topRet.dailyChangePct - botRet.dailyChangePct;
  const maxReturnSpreadPct = Number(returnSpread.toFixed(2));

  if (returnSpread >= safeThreshold) {
    // Avoid duplicating exact same pair if already emitted as NAV bubble alert
    const samePairAlreadyFlagged = alerts.some(
      (a) =>
        a.expensiveSymbol === topRet.symbol && a.cheapSymbol === botRet.symbol
    );
    if (!samePairAlreadyFlagged) {
      const severity: 'CRITICAL' | 'WARNING' =
        returnSpread >= safeThreshold * 1.5 ? 'CRITICAL' : 'WARNING';
      alerts.push({
        id: `gold-ret-spread-${topRet.symbol}-${botRet.symbol}-${Math.round(returnSpread * 10)}`,
        severity,
        metricType: 'INTRADAY_RETURN_SPREAD',
        expensiveSymbol: topRet.symbol,
        cheapSymbol: botRet.symbol,
        expensiveMetricPct: Number(topRet.dailyChangePct.toFixed(2)),
        cheapMetricPct: Number(botRet.dailyChangePct.toFixed(2)),
        spreadPct: Number(returnSpread.toFixed(2)),
        thresholdPct: safeThreshold,
        titleFa: `واگرایی غیرعادی قیمت روزانه طلا (${returnSpread.toFixed(1)}٪): ${topRet.symbol} vs ${botRet.symbol}`,
        detailFa: `تغییر روزانه «${topRet.symbol}» (${topRet.dailyChangePct >= 0 ? '+' : ''}${topRet.dailyChangePct.toFixed(
          1
        )}٪) با «${botRet.symbol}» (${botRet.dailyChangePct >= 0 ? '+' : ''}${botRet.dailyChangePct.toFixed(
          1
        )}٪) فاصله غیرعادی دارد.`,
        actionHintFa: `پیش از خرید یا فروش جدید در طلا، حباب NAV لحظه‌ای «${topRet.symbol}» و «${botRet.symbol}» را کنترل کنید.`,
      });
    }
  }

  const hasLive = activeEtfs.some((e) => e.source === 'LIVE_TSETMC');
  const status: GoldSpreadMonitorReport['status'] = alerts.some(
    (a) => a.severity === 'CRITICAL'
  )
    ? 'CRITICAL'
    : alerts.length > 0
    ? 'WARNING'
    : 'NORMAL';

  return {
    thresholdPct: safeThreshold,
    monitoredEtfs: activeEtfs.sort(
      (a, b) => (b.navBubblePct ?? b.dailyChangePct) - (a.navBubblePct ?? a.dailyChangePct)
    ),
    maxBubbleSpreadPct,
    maxReturnSpreadPct,
    alerts,
    status,
    sourceLabelFa: hasLive
      ? `پایش زنده TSETMC (${activeEtfs.length} صندوق طلا)`
      : `پایش بر اساس آخرین کندل CSV (${activeEtfs.length} صندوق طلا)`,
  };
}
