import { PrecomputedMarket } from './backtestEngine';
import { getGoldStartAndLatestPrices } from './accountingLedger';
import { isoDateToJalali } from './jalali';
import { interpolateRealMacro } from './macroLookup';
import {
  DEFAULT_GOLD_PRICE_TOMAN,
  getNextTehranBusinessDay,
  getTehranMarketStatus,
  getTrueBoardBarOhlcToman,
  getTrueBoardBarPriceToman,
  isLiveQuoteConsistentWithCsvBar,
} from './persianFormat';
import {
  GOLD_ETF_SYMBOLS,
  REGISTRY_MAP,
  splitOrderFeeComponents,
} from './registry';
import {
  applyTradeToSymbolTrancheState,
  PaperSignalTrancheState,
  resetSymbolTrancheState,
} from './paperSignalTrancheEngine';
import { isLiveOrFreshQuote, TsetmcTickerQuote } from './tsetmcService';
import {
  AssetCategory,
  IndustryGroup,
  PendingSettlement,
  SanitizedBar,
} from './types';

export type PaperAccountMode = 'PERSONAL' | 'BOT_SHADOW';

export type PaperOrderType = 'MARKET_INSTANT' | 'LIMIT' | 'MARKET_NEXT_DAY';

export type PaperOrderTimeInForce = 'GTC' | 'DAY' | 'GTD';

export type PaperOrderStatus = 'PENDING' | 'FILLED' | 'CANCELLED' | 'EXPIRED';

export const MAX_DAILY_VOLUME_PARTICIPATION = 0.2;
export const INSTANT_ORDER_MAX_BAND_DEVIATION = 0.15;

/**
 * Normalizes Persian (۰-۹), Arabic-Indic (٠-٩), commas/separators, and whitespace into a clean JS number.
 */
export function parseLocalizedNumber(input: string | number | null | undefined): number {
  if (typeof input === 'number') {
    return Number.isFinite(input) ? input : 0;
  }
  if (!input) return 0;
  const normalized = String(input)
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/٫/g, '.')
    .replace(/[٬،,\s_]/g, '')
    .trim();
  if (!normalized) return 0;
  const val = Number(normalized);
  return Number.isFinite(val) ? val : 0;
}

/**
 * Computes the exact board sell price (Toman) required to break even after TSE sell commission & 0.5% stock tax,
 * given an all-in `avgCostToman` (which already includes buy commission).
 */
export function calculateBreakEvenSellPriceToman(
  avgCostToman: number,
  category: AssetCategory,
  brokerDiscountPct = 0
): number {
  if (!Number.isFinite(avgCostToman) || avgCostToman <= 0) return 0;
  const sellRate = splitOrderFeeComponents(
    10_000_000,
    category,
    'SELL',
    brokerDiscountPct
  ).effectiveRate;
  const denom = Math.max(0.5, 1 - sellRate);
  return avgCostToman / denom;
}

/**
 * Unified TSE queue-lock & halt detector used identically in both live instant orders and historical catchup replay.
 */
export function detectBarQueueLock(
  bar: SanitizedBar | undefined,
  prevBar: SanitizedBar | undefined
): {
  isHalted: boolean;
  isLockedUp: boolean;
  isLockedDown: boolean;
  isLockedSinglePrice: boolean;
} {
  if (!bar || bar.volume <= 0 || getTrueBoardBarPriceToman(bar) <= 0) {
    return {
      isHalted: true,
      isLockedUp: false,
      isLockedDown: false,
      isLockedSinglePrice: false,
    };
  }
  const ohlc = getTrueBoardBarOhlcToman(bar);
  const barOpen = ohlc.open;
  const barLow = ohlc.low;
  const barHigh = ohlc.high;
  const prevOhlc = prevBar ? getTrueBoardBarOhlcToman(prevBar) : undefined;
  const prevRef = prevOhlc
    ? prevOhlc.final > 0
      ? prevOhlc.final
      : prevOhlc.close
    : barOpen;
  const rawVolume = Math.round(bar.volume * ohlc.scaleFactor);

  const isLockedSinglePrice =
    bar.isLockedQueue || (barHigh === barLow && rawVolume < 25_000);
  const isLockedUp = isLockedSinglePrice && ohlc.close >= prevRef;
  const isLockedDown = isLockedSinglePrice && ohlc.close < prevRef;

  return {
    isHalted: false,
    isLockedUp,
    isLockedDown,
    isLockedSinglePrice,
  };
}

export interface PaperPositionLot {
  id: string;
  date: string;
  jDate: string;
  shares: number;
  executionPriceToman: number;
  rawBoardPriceToman: number;
  noteFa?: string;
}

export interface PaperPosition {
  symbol: string;
  category: AssetCategory;
  industry: IndustryGroup;
  shares: number;
  /** All-in cost basis per share (including buy fees) in Toman */
  avgCostToman: number;
  /** Weighted raw unadjusted board price at purchase (immune to future CSV split rewrites) */
  rawEntryPriceToman: number;
  entryDate: string;
  entryJDate: string;
  lastTradeDate: string;
  peakPriceToman: number;
  stopLossToman?: number;
  takeProfitToman?: number;
  trailingStopPct?: number;
  lots?: PaperPositionLot[];
  noteFa?: string;
  /** True once a legacy forward-split-scaled position (e.g. 5:1 ETF split on عیار/اهرم) has been normalized to true board units */
  splitScaleNormalized?: boolean;
}

export interface PaperPendingOrder {
  id: string;
  symbol: string;
  category: AssetCategory;
  side: 'BUY' | 'SELL';
  orderType: Exclude<PaperOrderType, 'MARKET_INSTANT'>;
  timeInForce?: PaperOrderTimeInForce;
  shares: number;
  originalShares?: number;
  filledShares?: number;
  limitPriceToman: number;
  stopLossToman?: number;
  takeProfitToman?: number;
  trailingStopPct?: number;
  createdDate: string;
  createdJDate: string;
  expiresDate?: string;
  status: PaperOrderStatus;
  filledDate?: string;
  filledJDate?: string;
  filledPriceToman?: number;
  rejectionReasonFa?: string;
  lastCheckedDate?: string;
  lastCheckedNoteFa?: string;
  noteFa?: string;
  signalId?: string;
  trancheNumber?: 1 | 2 | 3;
  deviationWarningFa?: string;
}

export interface PaperTradeRecord {
  id: string;
  date: string;
  jDate: string;
  symbol: string;
  category: AssetCategory;
  side:
    | 'BUY'
    | 'SELL'
    | 'DEPOSIT'
    | 'WITHDRAWAL'
    | 'DPS_CASH'
    | 'BONUS_SHARES'
    | 'RIGHTS_ISSUE'
    | 'SETTLEMENT';
  shares: number;
  executionPriceToman: number;
  rawBoardPriceToman: number;
  grossAmountToman: number;
  commissionToman: number;
  taxToman: number;
  totalFeeToman: number;
  realizedPnlToman: number;
  avgCostAtTradeToman?: number;
  holdingDaysAtExit?: number;
  diaryNoteFa?: string;
  ruleDeviationWarningFa?: string;
  signalId?: string;
  trancheNumber?: 1 | 2 | 3;
  orderId?: string;
  settlementId?: string;
}

export interface PaperExternalFlow {
  id: string;
  date: string;
  jDate: string;
  type: 'DEPOSIT' | 'WITHDRAWAL';
  amountToman: number;
  navBeforeToman: number;
  unitsDelta: number;
  noteFa: string;
}

export interface PaperDailySnapshot {
  date: string;
  jDate: string;
  totalEquityToman: number;
  freeCashToman: number;
  positionsValueToman: number;
  pendingSettlementsToman: number;
  safeSkimVaultToman: number;
  realizedPnlToman: number;
  unrealizedPnlToman: number;
  twrIndex: number;
  cumulativeReturnPct: number;
  gold100EquityToman: number;
  gold100ReturnPct: number;
  passive6634EquityToman: number;
  passive6634ReturnPct: number;
  drawdownPct: number;
  akhzaAccruedTodayToman: number;
}

export interface PaperMajmaAlert {
  id: string;
  symbol: string;
  date: string;
  jDate: string;
  prevFinalToman: number;
  currFinalToman: number;
  rawDropPct: number;
  heldSharesAtDate: number;
  resolved: boolean;
  resolutionNoteFa?: string;
  messageFa: string;
}

export interface PaperCatchupEventItem {
  date: string;
  jDate: string;
  kind:
    | 'SETTLEMENT'
    | 'ORDER_FILLED'
    | 'ORDER_PARTIAL_FILL'
    | 'ORDER_PENDING'
    | 'ORDER_EXPIRED'
    | 'STOP_TRIGGERED'
    | 'MAJMA_ALERT'
    | 'AKHZA';
  symbol?: string;
  titleFa: string;
  detailFa: string;
}

export interface PaperCatchupReport {
  runAtIso: string;
  fromDate: string;
  fromJDate: string;
  toDate: string;
  toJDate: string;
  daysReplayed: number;
  settlementsUnlockedCount: number;
  settlementsUnlockedCashToman: number;
  akhzaInterestAccruedToman: number;
  ordersFilledCount: number;
  ordersPartiallyFilledCount: number;
  ordersExpiredCount: number;
  stopsTriggeredCount: number;
  ordersStillPendingCount: number;
  majmaAlertsTriggeredCount: number;
  equityBeforeToman: number;
  equityAfterToman: number;
  pnlDeltaToman: number;
  events: PaperCatchupEventItem[];
}

export interface PaperAccountState {
  id: string;
  nameFa: string;
  mode: PaperAccountMode;
  autoSyncBotSignals?: boolean;
  lastBotSignalDate?: string;
  createdAtIso: string;
  startDate: string;
  startJDate: string;
  lastProcessedDate: string;
  lastProcessedJDate: string;
  lastAccruedDate: string;
  initialCapitalToman: number;
  freeCashToman: number;
  safeSkimVaultToman: number;
  safeSkimEnabled: boolean;
  brokerDiscountPct: number;
  useFixedIncomeYield: boolean;
  fixedIncomeInterestEarnedToman: number;
  totalCommissionPaidToman: number;
  totalTaxPaidToman: number;
  realizedPnlCumulativeToman: number;
  unitSharesOutstanding: number;
  unitPriceToman: number;
  peakTwrIndex: number;
  goldBenchmarkEntryPriceToman: number;
  passiveGoldUnits: number;
  passiveAkhzaPrincipalToman: number;
  /** Causally compounded Akhza leg of the 66/34 passive benchmark (never retroactively rewritten) */
  passiveAkhzaBalanceToman?: number;
  positions: Record<string, PaperPosition>;
  pendingOrders: PaperPendingOrder[];
  pendingSettlements: PendingSettlement[];
  tradeHistory: PaperTradeRecord[];
  externalFlows: PaperExternalFlow[];
  dailySnapshots: PaperDailySnapshot[];
  majmaAlerts: PaperMajmaAlert[];
  signalTrancheStates?: Record<string, PaperSignalTrancheState>;
  lastCatchupReport?: PaperCatchupReport;
}

export interface PaperArchivedSeason {
  id: string;
  archivedAtIso: string;
  accountNameFa: string;
  startDate: string;
  startJDate: string;
  endDate: string;
  endJDate: string;
  initialCapitalToman: number;
  finalEquityToman: number;
  twrReturnPct: number;
  gold100ReturnPct: number;
  maxDrawdownPct: number;
  tradesCount: number;
  accountSnapshot: PaperAccountState;
}

export interface PaperTradingWorkspaceState {
  schemaVersion: 1;
  activeAccountId: string;
  accounts: PaperAccountState[];
  archivedSeasons: PaperArchivedSeason[];
  undoStackByAccount: Record<string, PaperAccountState[]>;
}

export interface PaperAccountLiveValuation {
  latestDate: string;
  latestJDate: string;
  freeCashToman: number;
  pendingSettlementsToman: number;
  safeSkimVaultToman: number;
  positionsMarketValueToman: number;
  positionsCostBasisToman: number;
  unrealizedPnlToman: number;
  realizedPnlToman: number;
  netInvestedCapitalToman: number;
  totalNetPnlToman: number;
  totalEquityToman: number;
  twrReturnPct: number;
  gold100ReturnPct: number;
  passive6634ReturnPct: number;
  alphaVsGoldPct: number;
  alphaVsPassive6634Pct: number;
  maxDrawdownPct: number;
  staleMarketDays: number;
  reservedBuyCashToman: number;
  spendableFreeCashToman: number;
  unresolvedMajmaAlertsCount: number;
  pendingOrdersCount: number;
  usingLiveTsetmcPrices: boolean;
  openPositionsDetailed: Array<{
    position: PaperPosition;
    latestPriceToman: number;
    csvPriceToman: number;
    liveQuotePriceToman?: number;
    priceSource: 'LIVE_TSETMC' | 'CSV_EOD' | 'ENTRY_FALLBACK';
    latestBarDate: string;
    latestBarJDate: string;
    marketValueToman: number;
    unrealizedPnlToman: number;
    unrealizedPct: number;
    breakEvenSellPriceToman: number;
    holdingDays: number;
    isLockedQueue: boolean;
    isHaltedOrMissing: boolean;
  }>;
}

export interface PaperJournalAnalytics {
  closedTradesCount: number;
  winCount: number;
  lossCount: number;
  winRatePct: number;
  profitFactor: number | null;
  avgWinToman: number;
  avgLossToman: number;
  avgHoldingDays: number;
  maxConsecutiveLosses: number;
  totalCommissionAndTaxToman: number;
  botAlignedTradesCount: number;
  botAlignedPnlToman: number;
  botAlignedWinRatePct: number;
  deviatedTradesCount: number;
  deviatedPnlToman: number;
  deviatedWinRatePct: number;
  personalTradesCount: number;
  personalPnlToman: number;
}

export interface PreTradeRiskGuardrailWarning {
  code: 'CONCENTRATION' | 'GOLD_FLOOR' | 'ADTV_LIQUIDITY';
  severity: 'warn' | 'info';
  messageFa: string;
}

export interface ShadowBotSignalInput {
  id: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  suggestedShares?: number;
  labelFa?: string;
  reasonFa?: string;
}

function makePaperId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function safeCalendarDaysBetween(startIso: string, endIso: string): number {
  const ta = Date.parse(`${startIso}T00:00:00Z`);
  const tb = Date.parse(`${endIso}T00:00:00Z`);
  if (!Number.isFinite(ta) || !Number.isFinite(tb)) return 0;
  return Math.max(0, Math.round((tb - ta) / 86_400_000));
}

export function computeReservedBuyCashToman(account: PaperAccountState): number {
  return (account.pendingOrders ?? [])
    .filter((o) => o.status === 'PENDING' && o.side === 'BUY' && o.shares > 0)
    .reduce((sum, o) => {
      const gross = o.shares * o.limitPriceToman;
      const fee = splitOrderFeeComponents(
        gross,
        o.category,
        'BUY',
        account.brokerDiscountPct ?? 0
      ).totalFeeToman;
      return sum + gross + fee;
    }, 0);
}

function resolveGoldPriceAtDate(
  ctx: PrecomputedMarket | undefined,
  dateIso: string
): number {
  if (!ctx) return DEFAULT_GOLD_PRICE_TOMAN;
  const goldSym = ctx.goldBenchmarkSymbol ?? 'عیار';
  const bars =
    ctx.datasets[goldSym] ?? ctx.datasets['عیار'] ?? ctx.datasets['لوتوس'];
  if (!bars || bars.length === 0) {
    return ctx.goldEtfComparisons?.[0]?.latestPriceToman ?? DEFAULT_GOLD_PRICE_TOMAN;
  }
  let candidate = bars[0];
  for (let i = 0; i < bars.length; i++) {
    if (bars[i].date <= dateIso) {
      candidate = bars[i];
    } else {
      break;
    }
  }
  // Gold100 benchmark compares continuous gold return ratios (adjFinal) so 5:1 Gold ETF unit splits stay seamless
  const px = candidate.adjFinal > 0 ? candidate.adjFinal : candidate.final;
  return px > 0 ? px : DEFAULT_GOLD_PRICE_TOMAN;
}

export function getSymbolBarOnOrBeforeDate(
  ctx: PrecomputedMarket,
  symbol: string,
  dateIso: string
): { bar?: SanitizedBar; prevBar?: SanitizedBar; isExactDate: boolean } {
  const bars = ctx.datasets[symbol];
  if (!bars || bars.length === 0) return { isExactDate: false };
  let idx = -1;
  for (let i = 0; i < bars.length; i++) {
    if (bars[i].date <= dateIso) idx = i;
    else break;
  }
  if (idx < 0) return { isExactDate: false };
  const bar = bars[idx];
  return {
    bar,
    prevBar: idx > 0 ? bars[idx - 1] : undefined,
    isExactDate: bar.date === dateIso,
  };
}

export function createPaperAccount(params: {
  id?: string;
  nameFa: string;
  mode?: PaperAccountMode;
  autoSyncBotSignals?: boolean;
  initialCapitalToman: number;
  startDate?: string;
  startJDate?: string;
  goldEntryPriceToman?: number;
  safeSkimEnabled?: boolean;
  brokerDiscountPct?: number;
  useFixedIncomeYield?: boolean;
}): PaperAccountState {
  const clock = getTehranMarketStatus();
  const startDate = params.startDate || clock.tehranIsoDate;
  const startJDate = params.startJDate || isoDateToJalali(startDate) || clock.tehranJDate;
  const initCap = Math.max(1_000_000, Math.round(params.initialCapitalToman));
  const safeGoldPx =
    params.goldEntryPriceToman &&
    Number.isFinite(params.goldEntryPriceToman) &&
    params.goldEntryPriceToman > 0
      ? params.goldEntryPriceToman
      : DEFAULT_GOLD_PRICE_TOMAN;

  const passiveGoldCap = initCap * 0.66;
  const passiveAkhzaCap = initCap * 0.34;
  const initialUnitPrice = initCap >= 1_000_000_000 ? 1_000_000 : 1_000;

  return {
    id: params.id || makePaperId('PA'),
    nameFa: params.nameFa,
    mode: params.mode ?? 'PERSONAL',
    autoSyncBotSignals: params.autoSyncBotSignals ?? params.mode === 'BOT_SHADOW',
    createdAtIso: new Date().toISOString(),
    startDate,
    startJDate,
    lastProcessedDate: startDate,
    lastProcessedJDate: startJDate,
    lastAccruedDate: startDate,
    initialCapitalToman: initCap,
    freeCashToman: initCap,
    safeSkimVaultToman: 0,
    safeSkimEnabled: params.safeSkimEnabled ?? false,
    brokerDiscountPct: Math.min(30, Math.max(0, params.brokerDiscountPct ?? 0)),
    useFixedIncomeYield: params.useFixedIncomeYield ?? true,
    fixedIncomeInterestEarnedToman: 0,
    totalCommissionPaidToman: 0,
    totalTaxPaidToman: 0,
    realizedPnlCumulativeToman: 0,
    unitSharesOutstanding: initCap / initialUnitPrice,
    unitPriceToman: initialUnitPrice,
    peakTwrIndex: 1,
    goldBenchmarkEntryPriceToman: safeGoldPx,
    passiveGoldUnits: passiveGoldCap / safeGoldPx,
    passiveAkhzaPrincipalToman: passiveAkhzaCap,
    passiveAkhzaBalanceToman: passiveAkhzaCap,
    positions: {},
    pendingOrders: [],
    pendingSettlements: [],
    tradeHistory: [],
    externalFlows: [],
    dailySnapshots: [
      {
        date: startDate,
        jDate: startJDate,
        totalEquityToman: initCap,
        freeCashToman: initCap,
        positionsValueToman: 0,
        pendingSettlementsToman: 0,
        safeSkimVaultToman: 0,
        realizedPnlToman: 0,
        unrealizedPnlToman: 0,
        twrIndex: 1,
        cumulativeReturnPct: 0,
        gold100EquityToman: initCap,
        gold100ReturnPct: 0,
        passive6634EquityToman: initCap,
        passive6634ReturnPct: 0,
        drawdownPct: 0,
        akhzaAccruedTodayToman: 0,
      },
    ],
    majmaAlerts: [],
    signalTrancheStates: {},
  };
}

export function createDefaultPaperWorkspace(
  ctx?: PrecomputedMarket
): PaperTradingWorkspaceState {
  const lastCal =
    ctx && ctx.calendar.length > 0 ? ctx.calendar[ctx.calendar.length - 1] : undefined;
  const clock = getTehranMarketStatus();
  const startDate = lastCal?.date ?? clock.tehranIsoDate;
  const startJDate = lastCal?.jDate ?? clock.tehranJDate;
  const goldPrice = ctx
    ? getGoldStartAndLatestPrices(ctx).latestGoldPrice
    : DEFAULT_GOLD_PRICE_TOMAN;

  const personal = createPaperAccount({
    id: 'paper-personal-default',
    nameFa: 'حساب پیپر شخصی (۶۶ میلیون تومانی)',
    mode: 'PERSONAL',
    initialCapitalToman: 66_000_000,
    startDate,
    startJDate,
    goldEntryPriceToman: goldPrice,
    safeSkimEnabled: false,
    useFixedIncomeYield: true,
  });

  const botShadow = createPaperAccount({
    id: 'paper-bot-v32',
    nameFa: 'حساب پیپر ربات V32.0 (۶۶ میلیاردی)',
    mode: 'BOT_SHADOW',
    autoSyncBotSignals: true,
    initialCapitalToman: 66_000_000_000,
    startDate,
    startJDate,
    goldEntryPriceToman: goldPrice,
    safeSkimEnabled: true,
    useFixedIncomeYield: true,
  });

  return {
    schemaVersion: 1,
    activeAccountId: personal.id,
    accounts: [personal, botShadow],
    archivedSeasons: [],
    undoStackByAccount: {},
  };
}

export function normalizePaperAccountState(
  raw: PaperAccountState
): PaperAccountState {
  const passivePrincipal =
    Number.isFinite(raw.passiveAkhzaPrincipalToman) && raw.passiveAkhzaPrincipalToman >= 0
      ? raw.passiveAkhzaPrincipalToman
      : raw.initialCapitalToman * 0.34;
  return {
    ...raw,
    autoSyncBotSignals: raw.autoSyncBotSignals ?? raw.mode === 'BOT_SHADOW',
    positions: raw.positions ?? {},
    pendingOrders: Array.isArray(raw.pendingOrders) ? raw.pendingOrders : [],
    pendingSettlements: Array.isArray(raw.pendingSettlements)
      ? raw.pendingSettlements
      : [],
    tradeHistory: Array.isArray(raw.tradeHistory) ? raw.tradeHistory : [],
    externalFlows: Array.isArray(raw.externalFlows) ? raw.externalFlows : [],
    dailySnapshots: Array.isArray(raw.dailySnapshots) ? raw.dailySnapshots : [],
    majmaAlerts: Array.isArray(raw.majmaAlerts) ? raw.majmaAlerts : [],
    signalTrancheStates:
      raw.signalTrancheStates && typeof raw.signalTrancheStates === 'object'
        ? raw.signalTrancheStates
        : {},
    brokerDiscountPct: Math.min(30, Math.max(0, raw.brokerDiscountPct ?? 0)),
    passiveAkhzaPrincipalToman: passivePrincipal,
    passiveAkhzaBalanceToman:
      Number.isFinite(raw.passiveAkhzaBalanceToman) &&
      (raw.passiveAkhzaBalanceToman ?? 0) > 0
        ? raw.passiveAkhzaBalanceToman
        : passivePrincipal,
    peakTwrIndex:
      Number.isFinite(raw.peakTwrIndex) && raw.peakTwrIndex > 0
        ? raw.peakTwrIndex
        : 1,
    unitSharesOutstanding:
      Number.isFinite(raw.unitSharesOutstanding) && raw.unitSharesOutstanding > 0
        ? raw.unitSharesOutstanding
        : Math.max(1, raw.initialCapitalToman / 1_000),
    unitPriceToman:
      Number.isFinite(raw.unitPriceToman) && raw.unitPriceToman > 0
        ? raw.unitPriceToman
        : 1_000,
  };
}

/**
 * Automatically detects and repairs legacy Paper Trading positions that were recorded at
 * `unadjGapScale`-inflated CSV prices (e.g. 5× after a 5:1 ETF unit split on عیار or اهرم)
 * before raw unscaled board prices were separated from backtest continuity scaling.
 *
 * Strictly preserves exact invested Toman cost basis (`newShares * newAvgCost === oldShares * oldAvgCost`),
 * updates lots, matching open BUY trade records, and tranche receipts, and marks `splitScaleNormalized = true`
 * so the repair is 100% idempotent and never triggers on real market drawdowns.
 */
export function healSplitScaledPaperPositions(
  account: PaperAccountState,
  ctx?: PrecomputedMarket,
  liveQuotes?: TsetmcTickerQuote[]
): { account: PaperAccountState; healedSymbols: string[] } {
  const norm = normalizePaperAccountState(account);
  if (!ctx) return { account: norm, healedSymbols: [] };

  const liveQuoteMap =
    liveQuotes && liveQuotes.length > 0
      ? new Map(liveQuotes.map((q) => [q.symbol, q]))
      : undefined;

  const healedSymbols: string[] = [];
  const nextPositions: Record<string, PaperPosition> = { ...norm.positions };
  let nextTradeHistory = norm.tradeHistory;
  let nextTrancheStates = norm.signalTrancheStates
    ? { ...norm.signalTrancheStates }
    : {};

  for (const [sym, pos] of Object.entries(norm.positions)) {
    if (!pos || pos.shares <= 0 || pos.splitScaleNormalized) continue;
    const bars = ctx.datasets[sym];
    if (!bars || bars.length === 0) continue;

    const lastBar = bars[bars.length - 1];
    const entryLookup = getSymbolBarOnOrBeforeDate(ctx, sym, pos.entryDate);
    const refBar = entryLookup.bar ?? lastBar;
    const scale =
      refBar.boardScaleFactor && refBar.boardScaleFactor > 1.35
        ? refBar.boardScaleFactor
        : lastBar.boardScaleFactor ?? 1;

    const liveQ = liveQuoteMap?.get(sym);
    const rawLivePx =
      liveQ && isLiveOrFreshQuote(liveQ)
        ? liveQ.lastPriceToman > 0
          ? liveQ.lastPriceToman
          : liveQ.finalPriceToman
        : 0;
    const csvTrueBoardPx = getTrueBoardBarPriceToman(lastBar);
    const entryCsvBoardPx = getTrueBoardBarPriceToman(refBar);
    const livePx =
      rawLivePx > 0 && isLiveQuoteConsistentWithCsvBar(rawLivePx, lastBar)
        ? rawLivePx
        : 0;
    const trueBoardPx = livePx > 0 ? livePx : csvTrueBoardPx;
    if (trueBoardPx <= 0) continue;

    const recordedPx =
      pos.rawEntryPriceToman > 0 ? pos.rawEntryPriceToman : pos.avgCostToman;
    if (recordedPx <= 0) continue;

    const exactCostTotal = pos.shares * pos.avgCostToman;

    // Repair Branch A: Legacy 5:1 split-scaled CSV entry (recordedPx ≈ scale × trueBoardPx)
    const ratio = recordedPx / trueBoardPx;
    const isSplitScaled =
      Number.isFinite(scale) &&
      scale > 1.35 &&
      ratio >= scale * 0.6 &&
      ratio <= scale * 1.55;

    // Repair Branch B: Poisoned wrong-insCode live-quote entry (e.g. کهربا bought at 430 T
    // when true entry-date CSV board price was ~24,000 T and live board is ~24,138 T).
    // Strictly requires trueBoardPx and entryCsvBoardPx to agree on scale [0.55..1.85],
    // while recordedPx contradicts entryCsvBoardPx by > 3× in either direction.
    const boardMatchesEntryScale =
      entryCsvBoardPx > 0 &&
      trueBoardPx / entryCsvBoardPx >= 0.55 &&
      trueBoardPx / entryCsvBoardPx <= 1.85;
    const entryRatio = entryCsvBoardPx > 0 ? recordedPx / entryCsvBoardPx : 1;
    const isPoisonedInsCodeEntry =
      !isSplitScaled &&
      boardMatchesEntryScale &&
      (entryRatio < 0.30 || entryRatio > 3.30);

    if (!isSplitScaled && !isPoisonedInsCodeEntry) continue;

    if (isSplitScaled) {
      const newShares = Math.max(1, Math.round(pos.shares * scale));
      const newAvgCostToman = exactCostTotal / newShares;
      const newRawEntryPriceToman = pos.rawEntryPriceToman / scale;
      const newPeakPriceToman = Math.max(
        newRawEntryPriceToman,
        pos.peakPriceToman / scale
      );

      const newLots = Array.isArray(pos.lots)
        ? pos.lots.map((lot) => {
            const lotRatio =
              (lot.rawBoardPriceToman > 0
                ? lot.rawBoardPriceToman
                : lot.executionPriceToman) / trueBoardPx;
            if (lotRatio >= scale * 0.6 && lotRatio <= scale * 1.55) {
              const lotNewShares = Math.max(1, Math.round(lot.shares * scale));
              return {
                ...lot,
                shares: lotNewShares,
                executionPriceToman: (lot.shares * lot.executionPriceToman) / lotNewShares,
                rawBoardPriceToman: lot.rawBoardPriceToman / scale,
              };
            }
            return lot;
          })
        : undefined;

      nextPositions[sym] = {
        ...pos,
        shares: newShares,
        avgCostToman: newAvgCostToman,
        rawEntryPriceToman: newRawEntryPriceToman,
        peakPriceToman: newPeakPriceToman,
        stopLossToman:
          pos.stopLossToman && pos.stopLossToman > 0
            ? Math.round(pos.stopLossToman / scale)
            : pos.stopLossToman,
        takeProfitToman:
          pos.takeProfitToman && pos.takeProfitToman > 0
            ? Math.round(pos.takeProfitToman / scale)
            : pos.takeProfitToman,
        lots: newLots,
        splitScaleNormalized: true,
      };

      nextTradeHistory = nextTradeHistory.map((tr) => {
        if (tr.symbol !== sym || tr.side !== 'BUY') return tr;
        const trRef = tr.rawBoardPriceToman > 0 ? tr.rawBoardPriceToman : tr.executionPriceToman;
        const trRatio = trRef / trueBoardPx;
        if (trRatio >= scale * 0.6 && trRatio <= scale * 1.55) {
          const nextTrShares = Math.max(1, Math.round(tr.shares * scale));
          return {
            ...tr,
            shares: nextTrShares,
            executionPriceToman: (tr.shares * tr.executionPriceToman) / nextTrShares,
            rawBoardPriceToman: tr.rawBoardPriceToman / scale,
          };
        }
        return tr;
      });

      const st = nextTrancheStates[sym];
      if (st && Array.isArray(st.executedTranches) && st.executedTranches.length > 0) {
        nextTrancheStates[sym] = {
          ...st,
          executedTranches: st.executedTranches.map((r) => {
            const rRatio = r.priceToman / trueBoardPx;
            if (rRatio >= scale * 0.6 && rRatio <= scale * 1.55) {
              const nextRShares = Math.max(1, Math.round(r.shares * scale));
              return {
                ...r,
                shares: nextRShares,
                priceToman: Math.round(r.priceToman / scale),
              };
            }
            return r;
          }),
        };
      }

      healedSymbols.push(sym);
      continue;
    }

    // Branch B: Re-denominate poisoned wrong-insCode live-quote entry onto entryCsvBoardPx
    // while strictly conserving exact invested Toman (`newShares * newAvgCostToman === exactCostTotal`).
    const repairedRawEntryPx = entryCsvBoardPx;
    const feeMultiplier =
      pos.rawEntryPriceToman > 0 && pos.avgCostToman > 0
        ? pos.avgCostToman / pos.rawEntryPriceToman
        : 1.00125;
    const priceAdjustFactor = repairedRawEntryPx / recordedPx;
    const newShares = Math.max(
      1,
      Math.round(exactCostTotal / (repairedRawEntryPx * feeMultiplier))
    );
    const newAvgCostToman = exactCostTotal / newShares;
    const newPeakPriceToman = Math.max(repairedRawEntryPx, trueBoardPx);

    const newLots = Array.isArray(pos.lots)
      ? pos.lots.map((lot) => {
          const lotRef =
            lot.rawBoardPriceToman > 0
              ? lot.rawBoardPriceToman
              : lot.executionPriceToman;
          const lotRatio = lotRef / entryCsvBoardPx;
          if (lotRatio < 0.30 || lotRatio > 3.30) {
            const lotCost = lot.shares * lot.executionPriceToman;
            const lotFeeMult =
              lot.rawBoardPriceToman > 0 && lot.executionPriceToman > 0
                ? lot.executionPriceToman / lot.rawBoardPriceToman
                : feeMultiplier;
            const lotNewShares = Math.max(
              1,
              Math.round(lotCost / (repairedRawEntryPx * lotFeeMult))
            );
            return {
              ...lot,
              shares: lotNewShares,
              executionPriceToman: lotCost / lotNewShares,
              rawBoardPriceToman: repairedRawEntryPx,
            };
          }
          return lot;
        })
      : undefined;

    nextPositions[sym] = {
      ...pos,
      shares: newShares,
      avgCostToman: newAvgCostToman,
      rawEntryPriceToman: repairedRawEntryPx,
      peakPriceToman: newPeakPriceToman,
      stopLossToman:
        pos.stopLossToman && pos.stopLossToman > 0
          ? Math.round(pos.stopLossToman * priceAdjustFactor)
          : pos.stopLossToman,
      takeProfitToman:
        pos.takeProfitToman && pos.takeProfitToman > 0
          ? Math.round(pos.takeProfitToman * priceAdjustFactor)
          : pos.takeProfitToman,
      lots: newLots,
      splitScaleNormalized: true,
    };

    nextTradeHistory = nextTradeHistory.map((tr) => {
      if (tr.symbol !== sym || tr.side !== 'BUY') return tr;
      const trRef =
        tr.rawBoardPriceToman > 0 ? tr.rawBoardPriceToman : tr.executionPriceToman;
      const trRatio = trRef / entryCsvBoardPx;
      if (trRatio < 0.30 || trRatio > 3.30) {
        const trCost = tr.shares * tr.executionPriceToman;
        const trFeeMult =
          tr.rawBoardPriceToman > 0 && tr.executionPriceToman > 0
            ? tr.executionPriceToman / tr.rawBoardPriceToman
            : feeMultiplier;
        const nextTrShares = Math.max(
          1,
          Math.round(trCost / (repairedRawEntryPx * trFeeMult))
        );
        return {
          ...tr,
          shares: nextTrShares,
          executionPriceToman: trCost / nextTrShares,
          rawBoardPriceToman: repairedRawEntryPx,
        };
      }
      return tr;
    });

    const st = nextTrancheStates[sym];
    if (st && Array.isArray(st.executedTranches) && st.executedTranches.length > 0) {
      nextTrancheStates[sym] = {
        ...st,
        executedTranches: st.executedTranches.map((r) => {
          const rRatio = r.priceToman / entryCsvBoardPx;
          if (rRatio < 0.30 || rRatio > 3.30) {
            const rCost = r.amountToman > 0 ? r.amountToman : r.shares * r.priceToman;
            const nextRShares = Math.max(1, Math.round(rCost / repairedRawEntryPx));
            return {
              ...r,
              shares: nextRShares,
              priceToman: Math.round(repairedRawEntryPx),
            };
          }
          return r;
        }),
      };
    }

    healedSymbols.push(sym);
  }

  if (healedSymbols.length === 0) {
    return { account: norm, healedSymbols: [] };
  }

  return {
    account: {
      ...norm,
      positions: nextPositions,
      tradeHistory: nextTradeHistory,
      signalTrancheStates: nextTrancheStates,
    },
    healedSymbols,
  };
}

export function healSplitScaledPaperWorkspace(
  workspace: PaperTradingWorkspaceState,
  ctx?: PrecomputedMarket,
  liveQuotes?: TsetmcTickerQuote[]
): { workspace: PaperTradingWorkspaceState; healedCount: number; healedSymbols: string[] } {
  if (!ctx) return { workspace, healedCount: 0, healedSymbols: [] };
  let healedCount = 0;
  const allSymbols = new Set<string>();
  const nextAccounts = workspace.accounts.map((acc) => {
    const res = healSplitScaledPaperPositions(acc, ctx, liveQuotes);
    if (res.healedSymbols.length > 0) {
      healedCount += res.healedSymbols.length;
      for (const s of res.healedSymbols) allSymbols.add(s);
    }
    return res.account;
  });

  if (healedCount === 0) {
    return { workspace, healedCount: 0, healedSymbols: [] };
  }

  return {
    workspace: {
      ...workspace,
      accounts: nextAccounts,
    },
    healedCount,
    healedSymbols: Array.from(allSymbols),
  };
}

export function normalizePaperWorkspace(
  raw: PaperTradingWorkspaceState | null | undefined,
  ctx?: PrecomputedMarket,
  liveQuotes?: TsetmcTickerQuote[]
): PaperTradingWorkspaceState {
  if (!raw || !Array.isArray(raw.accounts) || raw.accounts.length === 0) {
    return createDefaultPaperWorkspace(ctx);
  }
  const accounts = raw.accounts.map((acc) =>
    ctx
      ? healSplitScaledPaperPositions(normalizePaperAccountState(acc), ctx, liveQuotes).account
      : normalizePaperAccountState(acc)
  );
  const activeExists = accounts.some((a) => a.id === raw.activeAccountId);
  return {
    schemaVersion: 1,
    activeAccountId: activeExists ? raw.activeAccountId : accounts[0].id,
    accounts,
    archivedSeasons: Array.isArray(raw.archivedSeasons) ? raw.archivedSeasons : [],
    undoStackByAccount: raw.undoStackByAccount ?? {},
  };
}

export function updatePaperAccountSettings(
  account: PaperAccountState,
  patch: {
    nameFa?: string;
    brokerDiscountPct?: number;
    useFixedIncomeYield?: boolean;
    safeSkimEnabled?: boolean;
    autoSyncBotSignals?: boolean;
  }
): PaperAccountState {
  const norm = normalizePaperAccountState(account);
  return {
    ...norm,
    nameFa: patch.nameFa !== undefined && patch.nameFa.trim() ? patch.nameFa.trim() : norm.nameFa,
    brokerDiscountPct:
      patch.brokerDiscountPct !== undefined && Number.isFinite(patch.brokerDiscountPct)
        ? Math.min(30, Math.max(0, patch.brokerDiscountPct))
        : norm.brokerDiscountPct,
    useFixedIncomeYield:
      patch.useFixedIncomeYield !== undefined
        ? patch.useFixedIncomeYield
        : norm.useFixedIncomeYield,
    safeSkimEnabled:
      patch.safeSkimEnabled !== undefined ? patch.safeSkimEnabled : norm.safeSkimEnabled,
    autoSyncBotSignals:
      patch.autoSyncBotSignals !== undefined
        ? patch.autoSyncBotSignals
        : norm.autoSyncBotSignals,
  };
}

export function updatePaperPositionStops(
  account: PaperAccountState,
  symbol: string,
  stops: {
    stopLossToman?: number;
    takeProfitToman?: number;
    trailingStopPct?: number;
  }
): { account: PaperAccountState; error?: string } {
  const norm = normalizePaperAccountState(account);
  const existing = norm.positions[symbol];
  if (!existing) {
    return { account: norm, error: `پوزیشن فعالی روی «${symbol}» وجود ندارد.` };
  }
  const sl =
    stops.stopLossToman !== undefined && stops.stopLossToman > 0
      ? Math.round(stops.stopLossToman)
      : undefined;
  const tp =
    stops.takeProfitToman !== undefined && stops.takeProfitToman > 0
      ? Math.round(stops.takeProfitToman)
      : undefined;
  const tr =
    stops.trailingStopPct !== undefined && stops.trailingStopPct > 0
      ? Math.min(40, Math.max(1, stops.trailingStopPct))
      : undefined;

  if (sl && tp && sl >= tp) {
    return {
      account: norm,
      error: 'حد ضرر باید پایین‌تر از حد سود باشد.',
    };
  }

  return {
    account: {
      ...norm,
      positions: {
        ...norm.positions,
        [symbol]: {
          ...existing,
          stopLossToman: sl,
          takeProfitToman: tp,
          trailingStopPct: tr,
        },
      },
    },
  };
}

function getLatestBoardPrice(
  ctx: PrecomputedMarket | undefined,
  symbol: string,
  fallbackPrice: number,
  dateCapIso?: string,
  liveQuoteMap?: Map<string, TsetmcTickerQuote>
): {
  priceToman: number;
  csvPriceToman: number;
  liveQuotePriceToman?: number;
  priceSource: 'LIVE_TSETMC' | 'CSV_EOD' | 'ENTRY_FALLBACK';
  barDate: string;
  barJDate: string;
  isLockedQueue: boolean;
  isHaltedOrMissing: boolean;
} {
  let csvPrice = fallbackPrice;
  let barDate = '';
  let barJDate = '';
  let isLockedQueue = false;
  let isHaltedOrMissing = true;
  let hasCsvBar = false;

  if (ctx) {
    const bars = ctx.datasets[symbol];
    if (bars && bars.length > 0) {
      let idx = bars.length - 1;
      if (dateCapIso) {
        idx = -1;
        for (let i = 0; i < bars.length; i++) {
          if (bars[i].date <= dateCapIso) idx = i;
          else break;
        }
      }
      if (idx >= 0) {
        const chosen = bars[idx];
        const prev = idx > 0 ? bars[idx - 1] : undefined;
        const px = getTrueBoardBarPriceToman(chosen);
        if (px > 0) {
          csvPrice = px;
          hasCsvBar = true;
        }
        barDate = chosen.date;
        barJDate = chosen.jDate;
        const lock = detectBarQueueLock(chosen, prev);
        isLockedQueue = lock.isLockedSinglePrice;
        isHaltedOrMissing = lock.isHalted;
      }
    }
  }

  // Only overlay real-time TSETMC quotes during live UI evaluation (never when dateCapIso is set for historical ledger)
  if (!dateCapIso && liveQuoteMap) {
    const q = liveQuoteMap.get(symbol);
    if (q && isLiveOrFreshQuote(q)) {
      const livePx =
        q.lastPriceToman > 0 ? q.lastPriceToman : q.finalPriceToman;
      const latestCsvBar = ctx?.datasets[symbol]?.[ctx.datasets[symbol].length - 1];
      const liveConsistent =
        !hasCsvBar || isLiveQuoteConsistentWithCsvBar(livePx, latestCsvBar);
      if (livePx > 0 && liveConsistent) {
        return {
          priceToman: livePx,
          csvPriceToman: csvPrice,
          liveQuotePriceToman: livePx,
          priceSource: 'LIVE_TSETMC',
          barDate,
          barJDate,
          isLockedQueue:
            q.queueStatus === 'BUY_LOCKED' ||
            q.queueStatus === 'SELL_LOCKED' ||
            isLockedQueue,
          isHaltedOrMissing: Boolean(q.isHalted),
        };
      }
    }
  }

  return {
    priceToman: csvPrice,
    csvPriceToman: csvPrice,
    priceSource: hasCsvBar ? 'CSV_EOD' : 'ENTRY_FALLBACK',
    barDate,
    barJDate,
    isLockedQueue,
    isHaltedOrMissing,
  };
}

export function evaluatePaperAccountLive(
  account: PaperAccountState,
  ctx?: PrecomputedMarket,
  dateCapIso?: string,
  liveQuotes?: TsetmcTickerQuote[]
): PaperAccountLiveValuation {
  const norm = ctx
    ? healSplitScaledPaperPositions(account, ctx, !dateCapIso ? liveQuotes : undefined).account
    : normalizePaperAccountState(account);
  const lastCal =
    ctx && ctx.calendar.length > 0
      ? dateCapIso
        ? [...ctx.calendar].reverse().find((c) => c.date <= dateCapIso) ??
          ctx.calendar[ctx.calendar.length - 1]
        : ctx.calendar[ctx.calendar.length - 1]
      : undefined;
  const latestDate = lastCal?.date ?? norm.lastProcessedDate;
  const latestJDate = lastCal?.jDate ?? norm.lastProcessedJDate;

  const liveQuoteMap =
    !dateCapIso && liveQuotes && liveQuotes.length > 0
      ? new Map(liveQuotes.map((q) => [q.symbol, q]))
      : undefined;

  let positionsMarketValueToman = 0;
  let positionsCostBasisToman = 0;
  let usingLiveTsetmcPrices = false;
  const openPositionsDetailed: PaperAccountLiveValuation['openPositionsDetailed'] = [];

  for (const pos of Object.values(norm.positions)) {
    if (pos.shares <= 0) continue;
    const latest = getLatestBoardPrice(
      ctx,
      pos.symbol,
      pos.rawEntryPriceToman || pos.avgCostToman,
      dateCapIso,
      liveQuoteMap
    );
    if (latest.priceSource === 'LIVE_TSETMC') {
      usingLiveTsetmcPrices = true;
    }
    const mktVal = pos.shares * latest.priceToman;
    const costVal = pos.shares * pos.avgCostToman;
    const uPnl = mktVal - costVal;
    const uPct = costVal > 0 ? (uPnl / costVal) * 100 : 0;
    const breakEvenSellPriceToman = calculateBreakEvenSellPriceToman(
      pos.avgCostToman,
      pos.category,
      norm.brokerDiscountPct
    );
    positionsMarketValueToman += mktVal;
    positionsCostBasisToman += costVal;
    openPositionsDetailed.push({
      position: pos,
      latestPriceToman: latest.priceToman,
      csvPriceToman: latest.csvPriceToman,
      liveQuotePriceToman: latest.liveQuotePriceToman,
      priceSource: latest.priceSource,
      latestBarDate: latest.barDate || pos.entryDate,
      latestBarJDate: latest.barJDate || pos.entryJDate,
      marketValueToman: mktVal,
      unrealizedPnlToman: uPnl,
      unrealizedPct: uPct,
      breakEvenSellPriceToman,
      holdingDays: Math.max(
        0,
        safeCalendarDaysBetween(pos.entryDate, latestDate || pos.entryDate)
      ),
      isLockedQueue: latest.isLockedQueue,
      isHaltedOrMissing: latest.isHaltedOrMissing,
    });
  }

  openPositionsDetailed.sort((a, b) => b.marketValueToman - a.marketValueToman);

  const pendingSettlementsToman = norm.pendingSettlements
    .filter((s) => s.status === 'PENDING_T1')
    .reduce((sum, s) => sum + s.netToReallocate + s.skimAmount, 0);

  const unrealizedPnlToman = positionsMarketValueToman - positionsCostBasisToman;
  const totalEquityToman =
    norm.freeCashToman +
    positionsMarketValueToman +
    pendingSettlementsToman +
    norm.safeSkimVaultToman;

  const currentUnitPrice =
    norm.unitSharesOutstanding > 0
      ? totalEquityToman / norm.unitSharesOutstanding
      : norm.unitPriceToman;
  const baseUnitPrice =
    norm.initialCapitalToman >= 1_000_000_000 ? 1_000_000 : 1_000;
  const twrIndex = currentUnitPrice > 0 ? currentUnitPrice / baseUnitPrice : 1;
  const twrReturnPct = (twrIndex - 1) * 100;

  const netFlowsToman = norm.externalFlows.reduce(
    (sum, f) => sum + (f.type === 'DEPOSIT' ? f.amountToman : -f.amountToman),
    0
  );
  const netInvestedCapitalToman = norm.initialCapitalToman + netFlowsToman;
  const totalNetPnlToman = totalEquityToman - netInvestedCapitalToman;

  const goldNow = resolveGoldPriceAtDate(ctx, latestDate);
  const goldEntry =
    norm.goldBenchmarkEntryPriceToman > 0
      ? norm.goldBenchmarkEntryPriceToman
      : goldNow;
  const gold100ReturnPct = goldEntry > 0 ? (goldNow / goldEntry - 1) * 100 : 0;

  // Causal 66/34 benchmark: use compounded passiveAkhzaBalanceToman and only project un-reconciled tail days
  const passiveGoldVal = norm.passiveGoldUnits * goldNow;
  const unaccruedTailDays =
    latestDate > norm.lastAccruedDate
      ? safeCalendarDaysBetween(norm.lastAccruedDate, latestDate)
      : 0;
  const macroAtDate = ctx
    ? ctx.macroByDate.get(latestDate) ?? interpolateRealMacro(latestDate)
    : undefined;
  const tailAkhzaRate = Math.min(
    0.42,
    Math.max(0.18, macroAtDate?.akhzaAnnualRate ?? 0.34)
  );
  const basePassiveAkhza =
    norm.passiveAkhzaBalanceToman ?? norm.passiveAkhzaPrincipalToman;
  const passiveAkhzaVal =
    basePassiveAkhza * (1 + (tailAkhzaRate / 365) * unaccruedTailDays);
  const passiveTotal = passiveGoldVal + passiveAkhzaVal;
  const passive6634ReturnPct =
    norm.initialCapitalToman > 0
      ? (passiveTotal / norm.initialCapitalToman - 1) * 100
      : 0;

  let maxDrawdownPct = 0;
  for (const snap of norm.dailySnapshots) {
    if (snap.drawdownPct < maxDrawdownPct) maxDrawdownPct = snap.drawdownPct;
  }
  const currentDd =
    norm.peakTwrIndex > 0 ? Math.min(0, (twrIndex / norm.peakTwrIndex - 1) * 100) : 0;
  maxDrawdownPct = Math.min(maxDrawdownPct, currentDd);

  const reservedBuyCashToman = computeReservedBuyCashToman(norm);

  const staleMarketDays =
    lastCal && lastCal.date > norm.lastProcessedDate
      ? safeCalendarDaysBetween(norm.lastProcessedDate, lastCal.date)
      : 0;

  return {
    latestDate,
    latestJDate,
    freeCashToman: norm.freeCashToman,
    pendingSettlementsToman,
    safeSkimVaultToman: norm.safeSkimVaultToman,
    positionsMarketValueToman,
    positionsCostBasisToman,
    unrealizedPnlToman,
    realizedPnlToman: norm.realizedPnlCumulativeToman,
    netInvestedCapitalToman,
    totalNetPnlToman,
    totalEquityToman,
    twrReturnPct,
    gold100ReturnPct,
    passive6634ReturnPct,
    alphaVsGoldPct: twrReturnPct - gold100ReturnPct,
    alphaVsPassive6634Pct: twrReturnPct - passive6634ReturnPct,
    maxDrawdownPct,
    staleMarketDays,
    reservedBuyCashToman,
    spendableFreeCashToman: Math.max(0, norm.freeCashToman - reservedBuyCashToman),
    unresolvedMajmaAlertsCount: norm.majmaAlerts.filter((a) => !a.resolved).length,
    pendingOrdersCount: norm.pendingOrders.filter((o) => o.status === 'PENDING').length,
    usingLiveTsetmcPrices,
    openPositionsDetailed,
  };
}

/**
 * Pre-Trade Risk Guardrails (Non-blocking advisory checks):
 * 1) Single-symbol concentration > 25% (for non-Gold, non-Fixed-Income assets)
 * 2) Selling Gold ETF below the 45% Gold Core Floor
 * 3) Order size > 20% of trailing 20-day Average Daily Volume (ADTV liquidity warning)
 */
export function evaluatePreTradeRiskGuardrails(
  account: PaperAccountState,
  ctx: PrecomputedMarket | undefined,
  params: {
    symbol: string;
    side: 'BUY' | 'SELL';
    shares: number;
    priceToman: number;
  }
): PreTradeRiskGuardrailWarning[] {
  const warnings: PreTradeRiskGuardrailWarning[] = [];
  if (!params.symbol || params.shares <= 0 || params.priceToman <= 0) return warnings;

  const val = evaluatePaperAccountLive(account, ctx);
  const equity = Math.max(1, val.totalEquityToman);
  const spec = REGISTRY_MAP[params.symbol];
  const category = spec?.category ?? 'SECTOR_ETF';
  const isGold =
    category === 'GOLD_BENCHMARK' ||
    (GOLD_ETF_SYMBOLS as readonly string[]).includes(params.symbol);
  const isFixed = category === 'FIXED_INCOME_ETF';
  const orderGross = params.shares * params.priceToman;

  if (params.side === 'BUY' && !isGold && !isFixed) {
    const existingVal =
      val.openPositionsDetailed.find((r) => r.position.symbol === params.symbol)
        ?.marketValueToman ?? 0;
    const projectedWeightPct = ((existingVal + orderGross) / equity) * 100;
    if (projectedWeightPct > 25) {
      warnings.push({
        code: 'CONCENTRATION',
        severity: 'warn',
        messageFa: `هشدار تمرکز ریسک: پس از این خرید، وزن «${params.symbol}» به ${projectedWeightPct.toFixed(
          1
        )}٪ کل سبد می‌رسد (بالاتر از سقف پیشنهادی ۲۵٪ برای تک‌نماد غیرطلا).`,
      });
    }
  }

  if (params.side === 'SELL' && isGold) {
    const totalGoldVal = val.openPositionsDetailed
      .filter(
        (r) =>
          r.position.category === 'GOLD_BENCHMARK' ||
          (GOLD_ETF_SYMBOLS as readonly string[]).includes(r.position.symbol)
      )
      .reduce((sum, r) => sum + r.marketValueToman, 0);
    const currentGoldPct = (totalGoldVal / equity) * 100;
    const projectedGoldPct = (Math.max(0, totalGoldVal - orderGross) / equity) * 100;
    if (currentGoldPct >= 45 && projectedGoldPct < 45) {
      warnings.push({
        code: 'GOLD_FLOOR',
        severity: 'warn',
        messageFa: `هشدار کف طلا: این فروش سهم طلای سبد را از ${currentGoldPct.toFixed(
          1
        )}٪ به ${projectedGoldPct.toFixed(1)}٪ کاهش می‌دهد (زیر کف امن ۴۵٪).`,
      });
    }
  }

  if (ctx) {
    const bars = ctx.datasets[params.symbol];
    if (bars && bars.length > 0) {
      const recent = bars.slice(-20).filter((b) => b.volume > 0);
      if (recent.length > 0) {
        const avgVol =
          recent.reduce((s, b) => s + b.volume, 0) / recent.length;
        const participationPct = avgVol > 0 ? (params.shares / avgVol) * 100 : 0;
        if (participationPct > MAX_DAILY_VOLUME_PARTICIPATION * 100) {
          warnings.push({
            code: 'ADTV_LIQUIDITY',
            severity: 'info',
            messageFa: `هشدار نقدشوندگی (ADTV): حجم این سفارش معادل ${participationPct.toFixed(
              1
            )}٪ میانگین حجم ۲۰ روزه «${params.symbol}» است؛ در بازپخش واقعی ممکن است به‌صورت جزئی (Partial Fill) در چند روز پر شود.`,
          });
        }
      }
    }
  }

  return warnings;
}

function executePaperFillInternal(
  account: PaperAccountState,
  params: {
    symbol: string;
    side: 'BUY' | 'SELL';
    shares: number;
    executionPriceToman: number;
    rawBoardPriceToman: number;
    date: string;
    jDate: string;
    twoStepSettlement: boolean;
    stopLossToman?: number;
    takeProfitToman?: number;
    trailingStopPct?: number;
    diaryNoteFa?: string;
    ruleDeviationWarningFa?: string;
    signalId?: string;
    trancheNumber?: 1 | 2 | 3;
    orderId?: string;
    enforceSpendableReserve?: boolean;
  }
): { account: PaperAccountState; trade?: PaperTradeRecord; error?: string } {
  const { symbol, side, shares, executionPriceToman, rawBoardPriceToman, date, jDate } =
    params;
  if (
    !symbol ||
    !Number.isFinite(shares) ||
    shares <= 0 ||
    !Number.isFinite(executionPriceToman) ||
    executionPriceToman <= 0
  ) {
    return {
      account,
      error: 'نماد، تعداد سهم و قیمت سفارش باید معتبر و بزرگ‌تر از صفر باشند.',
    };
  }

  const integerShares = Math.floor(shares);
  if (integerShares <= 0) {
    return {
      account,
      error: 'تعداد سهم در بورس ایران باید عدد صحیح بزرگ‌تر از صفر باشد.',
    };
  }

  const spec = REGISTRY_MAP[symbol];
  const category: AssetCategory = spec?.category ?? 'SECTOR_ETF';
  const industry: IndustryGroup = spec?.industry ?? 'METALS';
  const gross = integerShares * executionPriceToman;
  const feeSplit = splitOrderFeeComponents(
    gross,
    category,
    side,
    account.brokerDiscountPct
  );

  const next: PaperAccountState = {
    ...account,
    positions: { ...account.positions },
    pendingSettlements: [...account.pendingSettlements],
    tradeHistory: [...account.tradeHistory],
    signalTrancheStates: { ...(account.signalTrancheStates ?? {}) },
  };

  if (side === 'BUY') {
    const totalCost = gross + feeSplit.totalFeeToman;
    const reserved = params.enforceSpendableReserve
      ? computeReservedBuyCashToman(next)
      : 0;
    const availableForThisFill = Math.max(0, next.freeCashToman - reserved);
    if (totalCost > availableForThisFill + 1) {
      return {
        account,
        error:
          reserved > 0
            ? `موجودی نقد قابل سفارش (${Math.round(
                availableForThisFill
              ).toLocaleString('en-US')} تومان پس از کسر ${Math.round(
                reserved
              ).toLocaleString('en-US')} تومان رزرو سفارش‌های صف) برای این خرید (${Math.round(
                totalCost
              ).toLocaleString('en-US')} تومان با کارمزد) کافی نیست.`
            : `موجودی نقد آزاد (${Math.round(next.freeCashToman).toLocaleString(
                'en-US'
              )} تومان) برای این خرید (${Math.round(totalCost).toLocaleString(
                'en-US'
              )} تومان با کارمزد) کافی نیست.`,
      };
    }

    next.freeCashToman = Math.max(0, next.freeCashToman - totalCost);
    next.totalCommissionPaidToman += feeSplit.commissionToman;
    next.totalTaxPaidToman += feeSplit.taxToman;

    const effectiveRawPx =
      rawBoardPriceToman > 0 ? rawBoardPriceToman : executionPriceToman;
    const newLot: PaperPositionLot = {
      id: makePaperId('LOT'),
      date,
      jDate,
      shares: integerShares,
      executionPriceToman,
      rawBoardPriceToman: effectiveRawPx,
      noteFa: params.diaryNoteFa?.trim() || undefined,
    };

    const existing = next.positions[symbol];
    if (existing) {
      const newShares = existing.shares + integerShares;
      const newAvgCost =
        (existing.shares * existing.avgCostToman + totalCost) / newShares;
      const weightedRawEntry =
        (existing.shares * existing.rawEntryPriceToman +
          integerShares * effectiveRawPx) /
        newShares;
      const prevLots: PaperPositionLot[] =
        existing.lots && existing.lots.length > 0
          ? existing.lots
          : [
              {
                id: makePaperId('LOT-INIT'),
                date: existing.entryDate,
                jDate: existing.entryJDate,
                shares: existing.shares,
                executionPriceToman: existing.avgCostToman,
                rawBoardPriceToman: existing.rawEntryPriceToman,
                noteFa: existing.noteFa,
              },
            ];
      next.positions[symbol] = {
        ...existing,
        shares: newShares,
        avgCostToman: newAvgCost,
        rawEntryPriceToman: weightedRawEntry,
        lastTradeDate: date,
        peakPriceToman: Math.max(existing.peakPriceToman, executionPriceToman),
        stopLossToman: params.stopLossToman ?? existing.stopLossToman,
        takeProfitToman: params.takeProfitToman ?? existing.takeProfitToman,
        trailingStopPct: params.trailingStopPct ?? existing.trailingStopPct,
        lots: [...prevLots, newLot],
        noteFa: params.diaryNoteFa?.trim() || existing.noteFa,
      };
    } else {
      next.positions[symbol] = {
        symbol,
        category,
        industry,
        shares: integerShares,
        avgCostToman: totalCost / integerShares,
        rawEntryPriceToman: effectiveRawPx,
        entryDate: date,
        entryJDate: jDate,
        lastTradeDate: date,
        peakPriceToman: executionPriceToman,
        stopLossToman: params.stopLossToman,
        takeProfitToman: params.takeProfitToman,
        trailingStopPct: params.trailingStopPct,
        lots: [newLot],
        noteFa: params.diaryNoteFa?.trim() || undefined,
      };
    }

    const trade: PaperTradeRecord = {
      id: makePaperId('PT'),
      date,
      jDate,
      symbol,
      category,
      side: 'BUY',
      shares: integerShares,
      executionPriceToman,
      rawBoardPriceToman: effectiveRawPx,
      grossAmountToman: gross,
      commissionToman: feeSplit.commissionToman,
      taxToman: feeSplit.taxToman,
      totalFeeToman: feeSplit.totalFeeToman,
      realizedPnlToman: 0,
      diaryNoteFa: params.diaryNoteFa?.trim() || undefined,
      ruleDeviationWarningFa: params.ruleDeviationWarningFa,
      signalId: params.signalId,
      trancheNumber: params.trancheNumber,
      orderId: params.orderId,
    };
    next.tradeHistory.unshift(trade);
    next.signalTrancheStates = {
      ...(next.signalTrancheStates ?? {}),
      [symbol]: applyTradeToSymbolTrancheState(next.signalTrancheStates?.[symbol], {
        symbol,
        side: 'BUY',
        shares: integerShares,
        executionPriceToman,
        remainingSharesAfterTrade: next.positions[symbol]?.shares ?? integerShares,
        date,
        jDate,
        signalId: params.signalId,
        trancheNumber: params.trancheNumber,
      }),
    };
    return { account: next, trade };
  }

  // SELL
  const existing = next.positions[symbol];
  if (!existing || existing.shares < integerShares) {
    return {
      account,
      error: `تعداد سهم موجود در «${symbol}» (${existing?.shares ?? 0}) برای فروش ${integerShares} سهم کافی نیست.`,
    };
  }

  const netProceeds = Math.max(0, gross - feeSplit.totalFeeToman);
  const costBasis = integerShares * existing.avgCostToman;
  const realizedPnl = netProceeds - costBasis;
  const skimAmount =
    next.safeSkimEnabled && realizedPnl > 0 ? realizedPnl * 0.055 : 0;
  const netToReallocate = Math.max(0, netProceeds - skimAmount);

  next.totalCommissionPaidToman += feeSplit.commissionToman;
  next.totalTaxPaidToman += feeSplit.taxToman;
  next.realizedPnlCumulativeToman += realizedPnl;

  let createdSettlement: PendingSettlement | undefined;
  const settlementDays = category === 'STOCK' ? 2 : 1;
  const cycleLabel: 'T+1' | 'T+2' = category === 'STOCK' ? 'T+2' : 'T+1';

  if (params.twoStepSettlement) {
    const nextBiz = getNextTehranBusinessDay(date, settlementDays);
    createdSettlement = {
      id: makePaperId('PSET'),
      symbol,
      category,
      sellDate: date,
      sellJDate: jDate,
      grossAmount: gross,
      netProceeds,
      skimAmount,
      netToReallocate,
      unlockBusinessDate: nextBiz.isoDate,
      unlockBusinessJDate: nextBiz.jDate,
      settlementCycleLabel: cycleLabel,
      status: 'PENDING_T1',
    };
    next.pendingSettlements.unshift(createdSettlement);
  } else {
    next.safeSkimVaultToman += skimAmount;
    next.freeCashToman += netToReallocate;
  }

  const holdingDaysAtExit = safeCalendarDaysBetween(existing.entryDate, date);
  const remShares = existing.shares - integerShares;
  if (remShares <= 0) {
    delete next.positions[symbol];
  } else {
    // FIFO lot reduction for pyramid tracking
    let toRemove = integerShares;
    const updatedLots: PaperPositionLot[] = [];
    for (const lot of existing.lots ?? []) {
      if (toRemove <= 0) {
        updatedLots.push(lot);
      } else if (lot.shares <= toRemove) {
        toRemove -= lot.shares;
      } else {
        updatedLots.push({ ...lot, shares: lot.shares - toRemove });
        toRemove = 0;
      }
    }
    next.positions[symbol] = {
      ...existing,
      shares: remShares,
      lastTradeDate: date,
      lots: updatedLots.length > 0 ? updatedLots : undefined,
    };
  }

  const trade: PaperTradeRecord = {
    id: makePaperId('PT'),
    date,
    jDate,
    symbol,
    category,
    side: 'SELL',
    shares: integerShares,
    executionPriceToman,
    rawBoardPriceToman,
    grossAmountToman: gross,
    commissionToman: feeSplit.commissionToman,
    taxToman: feeSplit.taxToman,
    totalFeeToman: feeSplit.totalFeeToman,
    realizedPnlToman: realizedPnl,
    avgCostAtTradeToman: existing.avgCostToman,
    holdingDaysAtExit,
    diaryNoteFa: params.diaryNoteFa?.trim() || undefined,
    ruleDeviationWarningFa: params.ruleDeviationWarningFa,
    signalId: params.signalId,
    trancheNumber: params.trancheNumber,
    orderId: params.orderId,
    settlementId: createdSettlement?.id,
  };
  next.tradeHistory.unshift(trade);
  next.signalTrancheStates = {
    ...(next.signalTrancheStates ?? {}),
    [symbol]: applyTradeToSymbolTrancheState(next.signalTrancheStates?.[symbol], {
      symbol,
      side: 'SELL',
      shares: integerShares,
      executionPriceToman,
      remainingSharesAfterTrade: Math.max(0, remShares),
      date,
      jDate,
      signalId: params.signalId,
    }),
  };
  return { account: next, trade };
}

export function resetPaperSymbolTrancheCycle(
  account: PaperAccountState,
  symbol: string
): PaperAccountState {
  const norm = normalizePaperAccountState(account);
  return {
    ...norm,
    signalTrancheStates: {
      ...(norm.signalTrancheStates ?? {}),
      [symbol]: resetSymbolTrancheState(symbol),
    },
  };
}

export function submitPaperOrder(
  account: PaperAccountState,
  params: {
    symbol: string;
    side: 'BUY' | 'SELL';
    orderType: PaperOrderType;
    timeInForce?: PaperOrderTimeInForce;
    expiresDate?: string;
    shares: number;
    limitPriceToman: number;
    liveQuotePriceToman?: number;
    stopLossToman?: number;
    takeProfitToman?: number;
    trailingStopPct?: number;
    date?: string;
    jDate?: string;
    twoStepSettlement?: boolean;
    diaryNoteFa?: string;
    ruleDeviationWarningFa?: string;
    signalId?: string;
    trancheNumber?: 1 | 2 | 3;
    ctx?: PrecomputedMarket;
  }
): {
  account: PaperAccountState;
  executedTrade?: PaperTradeRecord;
  createdPendingOrder?: PaperPendingOrder;
  error?: string;
} {
  const norm = normalizePaperAccountState(account);
  const clock = getTehranMarketStatus();
  const lastCal =
    params.ctx && params.ctx.calendar.length > 0
      ? params.ctx.calendar[params.ctx.calendar.length - 1]
      : undefined;
  const orderDate = params.date || lastCal?.date || clock.tehranIsoDate;
  const orderJDate =
    params.jDate || lastCal?.jDate || isoDateToJalali(orderDate) || clock.tehranJDate;

  const integerShares = Math.floor(params.shares);
  if (
    !params.symbol ||
    !Number.isFinite(integerShares) ||
    integerShares <= 0 ||
    !Number.isFinite(params.limitPriceToman) ||
    params.limitPriceToman <= 0
  ) {
    return {
      account: norm,
      error: 'لطفاً نماد، تعداد سهم صحیح و قیمت معتبر وارد کنید.',
    };
  }

  const cleanSl =
    params.stopLossToman && params.stopLossToman > 0
      ? Math.round(params.stopLossToman)
      : undefined;
  const cleanTp =
    params.takeProfitToman && params.takeProfitToman > 0
      ? Math.round(params.takeProfitToman)
      : undefined;
  const cleanTrail =
    params.trailingStopPct && params.trailingStopPct > 0
      ? Math.min(40, Math.max(1, params.trailingStopPct))
      : undefined;
  if (cleanSl && cleanTp && cleanSl >= cleanTp) {
    return {
      account: norm,
      error: 'حد ضرر باید پایین‌تر از حد سود باشد.',
    };
  }

  const spec = REGISTRY_MAP[params.symbol];
  const category: AssetCategory = spec?.category ?? 'SECTOR_ETF';
  const gross = integerShares * params.limitPriceToman;

  // Enforce TSE minimum order floor (500,000 Toman unless selling full remaining dust lot)
  const isFullDustExit =
    params.side === 'SELL' &&
    norm.positions[params.symbol] &&
    integerShares === norm.positions[params.symbol].shares;
  if (gross < 500_000 && !isFullDustExit) {
    return {
      account: norm,
      error:
        'طبق مقررات هسته معاملات بورس تهران، حداقل ارزش هر سفارش باید ۵۰۰,۰۰۰ تومان باشد.',
    };
  }

  if (params.orderType === 'MARKET_INSTANT') {
    const latestInfo = params.ctx
      ? getSymbolBarOnOrBeforeDate(params.ctx, params.symbol, orderDate)
      : undefined;

    // Unified queue-lock check (identical to historical replay)
    if (latestInfo?.bar) {
      const lock = detectBarQueueLock(latestInfo.bar, latestInfo.prevBar);
      if (params.side === 'BUY' && lock.isLockedUp) {
        return {
          account: norm,
          error: `نماد «${params.symbol}» در آخرین کندل (${latestInfo.bar.jDate}) در صف خرید قفل بوده است؛ برای واقع‌گرایی، سفارش را به‌صورت «سفارش محدود در صف» ثبت کنید تا در روزهای بعد با عرضه شدن سهم پر شود.`,
        };
      }
      if (params.side === 'SELL' && lock.isLockedDown) {
        return {
          account: norm,
          error: `نماد «${params.symbol}» در آخرین کندل (${latestInfo.bar.jDate}) در صف فروش قفل بوده است؛ سفارش فروش را به‌صورت «سفارش محدود در صف» ثبت کنید.`,
        };
      }
    }

    // Realistic TSE price band check on instant execution (prevent buying/selling 50% off board price)
    const refPx =
      params.liveQuotePriceToman && params.liveQuotePriceToman > 0
        ? params.liveQuotePriceToman
        : getTrueBoardBarPriceToman(latestInfo?.bar);
    if (refPx > 0) {
      const relDiff = Math.abs(params.limitPriceToman - refPx) / refPx;
      if (relDiff > INSTANT_ORDER_MAX_BAND_DEVIATION) {
        return {
          account: norm,
          error: `قیمت اجرای فوری (${Math.round(
            params.limitPriceToman
          ).toLocaleString('en-US')} تومان) بیش از ${(
            INSTANT_ORDER_MAX_BAND_DEVIATION * 100
          ).toFixed(0)}٪ با قیمت مرجع تابلو (${Math.round(refPx).toLocaleString(
            'en-US'
          )} تومان) اختلاف دارد. برای قیمت دلخواه از «سفارش محدود در صف» استفاده کنید.`,
        };
      }
    }

    const res = executePaperFillInternal(norm, {
      symbol: params.symbol,
      side: params.side,
      shares: integerShares,
      executionPriceToman: params.limitPriceToman,
      rawBoardPriceToman:
        refPx > 0 ? refPx : params.limitPriceToman,
      date: orderDate,
      jDate: orderJDate,
      twoStepSettlement: params.twoStepSettlement ?? true,
      stopLossToman: params.side === 'BUY' ? cleanSl : undefined,
      takeProfitToman: params.side === 'BUY' ? cleanTp : undefined,
      trailingStopPct: params.side === 'BUY' ? cleanTrail : undefined,
      diaryNoteFa: params.diaryNoteFa,
      ruleDeviationWarningFa: params.ruleDeviationWarningFa,
      signalId: params.signalId,
      trancheNumber: params.trancheNumber,
      enforceSpendableReserve: true,
    });
    if (res.error) return { account: norm, error: res.error };
    return { account: res.account, executedTrade: res.trade };
  }

  // LIMIT or MARKET_NEXT_DAY pending order
  if (params.side === 'SELL') {
    const held = norm.positions[params.symbol]?.shares ?? 0;
    const alreadyPendingSell = norm.pendingOrders
      .filter(
        (o) => o.status === 'PENDING' && o.side === 'SELL' && o.symbol === params.symbol
      )
      .reduce((sum, o) => sum + o.shares, 0);
    if (integerShares + alreadyPendingSell > held) {
      return {
        account: norm,
        error: `تعداد سهام قابل فروش در «${params.symbol}» (${Math.max(
          0,
          held - alreadyPendingSell
        )}) برای این سفارش صف کافی نیست.`,
      };
    }
  } else {
    const fee = splitOrderFeeComponents(
      gross,
      category,
      'BUY',
      norm.brokerDiscountPct
    ).totalFeeToman;
    const totalNeeded = gross + fee;
    const alreadyReservedBuyCash = computeReservedBuyCashToman(norm);
    const pendingSettling = norm.pendingSettlements
      .filter((s) => s.status === 'PENDING_T1')
      .reduce((s, item) => s + item.netToReallocate, 0);
    const availablePool = Math.max(
      0,
      norm.freeCashToman + pendingSettling - alreadyReservedBuyCash
    );
    if (totalNeeded > availablePool + 1) {
      return {
        account: norm,
        error: `نقد قابل اختصاص برای سفارش جدید (${Math.round(
          availablePool
        ).toLocaleString('en-US')} تومان پس از کسر ${Math.round(
          alreadyReservedBuyCash
        ).toLocaleString('en-US')} تومان رزرو سفارش‌های صف قبلی) برای این سفارش کافی نیست.`,
      };
    }
  }

  const order: PaperPendingOrder = {
    id: makePaperId('PORD'),
    symbol: params.symbol,
    category,
    side: params.side,
    orderType: params.orderType,
    timeInForce: params.timeInForce ?? 'GTC',
    shares: integerShares,
    originalShares: integerShares,
    filledShares: 0,
    limitPriceToman: params.limitPriceToman,
    stopLossToman: params.side === 'BUY' ? cleanSl : undefined,
    takeProfitToman: params.side === 'BUY' ? cleanTp : undefined,
    trailingStopPct: params.side === 'BUY' ? cleanTrail : undefined,
    createdDate: orderDate,
    createdJDate: orderJDate,
    expiresDate: params.timeInForce === 'GTD' ? params.expiresDate : undefined,
    status: 'PENDING',
    noteFa: params.diaryNoteFa?.trim() || undefined,
    signalId: params.signalId,
    trancheNumber: params.trancheNumber,
    deviationWarningFa: params.ruleDeviationWarningFa,
  };

  return {
    account: {
      ...norm,
      pendingOrders: [order, ...norm.pendingOrders],
    },
    createdPendingOrder: order,
  };
}

export function cancelPendingPaperOrder(
  account: PaperAccountState,
  orderId: string
): PaperAccountState {
  const norm = normalizePaperAccountState(account);
  return {
    ...norm,
    pendingOrders: norm.pendingOrders.map((o) =>
      o.id === orderId && o.status === 'PENDING'
        ? { ...o, status: 'CANCELLED', lastCheckedNoteFa: 'لغو توسط کاربر' }
        : o
    ),
  };
}

/**
 * Evaluates whether a pending limit/next-day order can realistically fill on a historical/live TSE bar.
 * Respects:
 * 1) Halted / zero-volume sessions -> remains PENDING
 * 2) Locked buy queues (صف خرید) block BUY orders; Locked sell queues (صف فروش) block SELL orders
 * 3) Limit price intersection with daily [low, high]
 * 4) Daily liquidity participation cap (max 20% of bar volume -> supports Partial Fill)
 */
export function evaluateOrderFillOnBar(
  order: PaperPendingOrder,
  bar: SanitizedBar | undefined,
  prevBar: SanitizedBar | undefined
): {
  canFill: boolean;
  fillPriceToman: number;
  fillableShares: number;
  isPartialFill: boolean;
  statusNoteFa: string;
} {
  const lock = detectBarQueueLock(bar, prevBar);
  if (!bar || lock.isHalted) {
    return {
      canFill: false,
      fillPriceToman: 0,
      fillableShares: 0,
      isPartialFill: false,
      statusNoteFa: 'نماد در این روز متوقف یا بدون حجم معامله بوده است.',
    };
  }

  const ohlc = getTrueBoardBarOhlcToman(bar);
  const barOpen = ohlc.open;
  const barLow = ohlc.low;
  const barHigh = ohlc.high;
  const rawVolume = Math.max(1, Math.round(bar.volume * ohlc.scaleFactor));

  const maxDailyVolumeShares = Math.max(
    1,
    Math.floor(rawVolume * MAX_DAILY_VOLUME_PARTICIPATION)
  );
  const fillableShares = Math.min(order.shares, maxDailyVolumeShares);
  const isPartialFill = fillableShares < order.shares;

  if (order.side === 'BUY') {
    if (lock.isLockedUp) {
      return {
        canFill: false,
        fillPriceToman: 0,
        fillableShares: 0,
        isPartialFill: false,
        statusNoteFa: `صف خرید قفل (${bar.jDate}) — فروشنده‌ای برای تکمیل خرید وجود نداشت.`,
      };
    }
    if (order.orderType === 'MARKET_NEXT_DAY') {
      const clampedOpen = Math.min(barHigh, Math.max(barLow, barOpen));
      return {
        canFill: true,
        fillPriceToman: clampedOpen,
        fillableShares,
        isPartialFill,
        statusNoteFa: isPartialFill
          ? `پرشدن جزئی (${fillableShares.toLocaleString('en-US')} از ${order.shares.toLocaleString('en-US')} سهم) به دلیل سقف ۲۰٪ حجم روز در ${Math.round(clampedOpen).toLocaleString('en-US')} تومان`
          : `اجرای بازگشایی روز بعد در ${Math.round(clampedOpen).toLocaleString('en-US')} تومان`,
      };
    }
    if (order.limitPriceToman >= barLow) {
      const rawFill = barOpen <= order.limitPriceToman ? barOpen : order.limitPriceToman;
      const clampedFill = Math.min(barHigh, Math.max(barLow, rawFill));
      return {
        canFill: true,
        fillPriceToman: clampedFill,
        fillableShares,
        isPartialFill,
        statusNoteFa: isPartialFill
          ? `پرشدن جزئی محدود (${fillableShares.toLocaleString('en-US')} سهم؛ سقف ۲۰٪ حجم روز) در ${Math.round(clampedFill).toLocaleString('en-US')} تومان`
          : `تطبیق سفارش محدود خرید در ${Math.round(clampedFill).toLocaleString('en-US')} تومان`,
      };
    }
    return {
      canFill: false,
      fillPriceToman: 0,
      fillableShares: 0,
      isPartialFill: false,
      statusNoteFa: `کف قیمت روز (${Math.round(barLow).toLocaleString('en-US')}) از قیمت سفارش (${Math.round(order.limitPriceToman).toLocaleString('en-US')}) بالاتر بود.`,
    };
  }

  // SELL
  if (lock.isLockedDown) {
    return {
      canFill: false,
      fillPriceToman: 0,
      fillableShares: 0,
      isPartialFill: false,
      statusNoteFa: `صف فروش قفل (${bar.jDate}) — خریداری برای تکمیل فروش وجود نداشت.`,
    };
  }
  if (order.orderType === 'MARKET_NEXT_DAY') {
    const clampedOpen = Math.min(barHigh, Math.max(barLow, barOpen));
    return {
      canFill: true,
      fillPriceToman: clampedOpen,
      fillableShares,
      isPartialFill,
      statusNoteFa: isPartialFill
        ? `فروش جزئی (${fillableShares.toLocaleString('en-US')} سهم؛ سقف ۲۰٪ حجم روز) در ${Math.round(clampedOpen).toLocaleString('en-US')} تومان`
        : `فروش در بازگشایی روز بعد با نرخ ${Math.round(clampedOpen).toLocaleString('en-US')} تومان`,
    };
  }
  if (order.limitPriceToman <= barHigh) {
    const rawFill = barOpen >= order.limitPriceToman ? barOpen : order.limitPriceToman;
    const clampedFill = Math.min(barHigh, Math.max(barLow, rawFill));
    return {
      canFill: true,
      fillPriceToman: clampedFill,
      fillableShares,
      isPartialFill,
      statusNoteFa: isPartialFill
        ? `فروش جزئی محدود (${fillableShares.toLocaleString('en-US')} سهم؛ سقف ۲۰٪ حجم روز) در ${Math.round(clampedFill).toLocaleString('en-US')} تومان`
        : `تطبیق سفارش محدود فروش در ${Math.round(clampedFill).toLocaleString('en-US')} تومان`,
    };
  }
  return {
    canFill: false,
    fillPriceToman: 0,
    fillableShares: 0,
    isPartialFill: false,
    statusNoteFa: `سقف قیمت روز (${Math.round(barHigh).toLocaleString('en-US')}) به قیمت سفارش (${Math.round(order.limitPriceToman).toLocaleString('en-US')}) نرسید.`,
  };
}

/**
 * Replays elapsed trading days strictly causally (0..T) whenever the user returns later
 * (tomorrow, next week, or 1 month later) with updated Telegram/CSV market data.
 *
 * Guarantees:
 * - Idempotent: running twice on the same data is a clean no-op after first pass.
 * - Strict chronology:
 *   1) Unlock matured T+1/T+2 settlements
 *   2) Accrue Akhza daily yield strictly on unreserved freeCash (excluding pending buy reserves) + compound 66/34 passive Akhza causally
 *   3) Evaluate Pending Orders (volume-capped with Partial Fills + DAY/GTD expiration)
 *   4) Evaluate Stop-Loss / Take-Profit / Trailing Stops (respecting Locked Sell Queues)
 *   5) Detect unadjusted Majma drops (>12%) and update peak prices
 *   6) Record official EOD Daily Snapshot & TWR/Drawdown
 */
export function reconcilePaperAccountWithMarket(
  account: PaperAccountState,
  ctx: PrecomputedMarket,
  options?: { upToDateIso?: string }
): {
  account: PaperAccountState;
  report: PaperCatchupReport;
} {
  const norm = healSplitScaledPaperPositions(account, ctx).account;
  const valBefore = evaluatePaperAccountLive(norm, ctx, norm.lastProcessedDate);

  const upToDate = options?.upToDateIso;
  const elapsedCalendar = ctx.calendar.filter(
    (day) =>
      day.date > norm.lastProcessedDate && (!upToDate || day.date <= upToDate)
  );

  const latestCal =
    elapsedCalendar[elapsedCalendar.length - 1] ??
    ctx.calendar[ctx.calendar.length - 1];
  const targetLatestDate = upToDate || latestCal?.date || norm.lastProcessedDate;
  const targetLatestJDate =
    latestCal?.jDate || isoDateToJalali(targetLatestDate) || norm.lastProcessedJDate;

  let working: PaperAccountState = {
    ...norm,
    positions: { ...norm.positions },
    pendingOrders: norm.pendingOrders.map((o) => ({ ...o })),
    pendingSettlements: norm.pendingSettlements.map((s) => ({ ...s })),
    tradeHistory: [...norm.tradeHistory],
    dailySnapshots: [...norm.dailySnapshots],
    majmaAlerts: [...norm.majmaAlerts],
  };

  const events: PaperCatchupEventItem[] = [];
  let settlementsUnlockedCount = 0;
  let settlementsUnlockedCashToman = 0;
  let akhzaInterestAccruedToman = 0;
  let ordersFilledCount = 0;
  let ordersPartiallyFilledCount = 0;
  let ordersExpiredCount = 0;
  let stopsTriggeredCount = 0;
  let majmaAlertsTriggeredCount = 0;

  const processSingleDate = (dayDate: string, dayJDate: string) => {
    // 1. Unlock T+1 / T+2 Settlements chronologically
    for (let i = 0; i < working.pendingSettlements.length; i++) {
      const s = working.pendingSettlements[i];
      if (s.status === 'PENDING_T1' && s.unlockBusinessDate <= dayDate) {
        working.freeCashToman += s.netToReallocate;
        working.safeSkimVaultToman += s.skimAmount;
        working.pendingSettlements[i] = {
          ...s,
          status: 'COMPLETED',
          completedAt: dayDate,
          completedAtJDate: dayJDate,
          settledToSkimToman: s.skimAmount,
          settledToFixedToman: s.netToReallocate,
        };
        settlementsUnlockedCount += 1;
        settlementsUnlockedCashToman += s.netToReallocate;
        working.tradeHistory.unshift({
          id: makePaperId('PSET-OK'),
          date: dayDate,
          jDate: dayJDate,
          symbol: s.symbol,
          category: s.category,
          side: 'SETTLEMENT',
          shares: 0,
          executionPriceToman: 0,
          rawBoardPriceToman: 0,
          grossAmountToman: s.netProceeds,
          commissionToman: 0,
          taxToman: 0,
          totalFeeToman: 0,
          realizedPnlToman: 0,
          diaryNoteFa: `آزادسازی تسویه ${s.settlementCycleLabel ?? 'T+1'} (${s.symbol}) به نقد آزاد: ${Math.round(
            s.netToReallocate
          ).toLocaleString('en-US')} تومان`,
          settlementId: s.id,
        });
        events.push({
          date: dayDate,
          jDate: dayJDate,
          kind: 'SETTLEMENT',
          symbol: s.symbol,
          titleFa: `آزادسازی تسویه ${s.settlementCycleLabel ?? 'T+1'} نماد ${s.symbol}`,
          detailFa: `${Math.round(s.netToReallocate).toLocaleString('en-US')} تومان به نقد آزاد واریز شد.`,
        });
      }
    }

    // 2. Accrue Akhza daily fixed-income yield ONLY on UNRESERVED freeCash + safeSkim,
    //    and compound the Passive 66/34 Akhza leg strictly causally day-by-day!
    let akhzaToday = 0;
    if (dayDate > working.lastAccruedDate) {
      const daysDelta = safeCalendarDaysBetween(working.lastAccruedDate, dayDate);
      if (daysDelta > 0) {
        const macro =
          ctx.macroByDate.get(dayDate) ?? interpolateRealMacro(dayDate);
        const annualRate = Math.min(0.42, Math.max(0.18, macro.akhzaAnnualRate));
        const factor = (annualRate / 365) * daysDelta;

        // Causal compounding for Passive 66/34 benchmark Akhza leg
        const prevPassiveAkhza =
          working.passiveAkhzaBalanceToman ?? working.passiveAkhzaPrincipalToman;
        working.passiveAkhzaBalanceToman = prevPassiveAkhza * (1 + factor);

        if (working.useFixedIncomeYield) {
          const reservedBuyCash = computeReservedBuyCashToman(working);
          const eligibleFreeCash = Math.max(
            0,
            working.freeCashToman - reservedBuyCash
          );
          const freeInt = eligibleFreeCash * factor;
          const skimInt = working.safeSkimVaultToman * factor * 0.85;
          akhzaToday = freeInt + skimInt;
          working.freeCashToman += freeInt;
          working.safeSkimVaultToman += skimInt;
          working.fixedIncomeInterestEarnedToman += akhzaToday;
          akhzaInterestAccruedToman += akhzaToday;
        }
        working.lastAccruedDate = dayDate;
      }
    }

    // 3. Evaluate Pending Orders chronologically (SELLs first so proceeds enter pipeline, then BUYs)
    const pendingIndexes = working.pendingOrders
      .map((o, idx) => ({ o, idx }))
      .filter(({ o }) => o.status === 'PENDING' && o.createdDate < dayDate)
      .sort((a, b) => (a.o.side === b.o.side ? 0 : a.o.side === 'SELL' ? -1 : 1));

    for (const { idx } of pendingIndexes) {
      const order = working.pendingOrders[idx];
      if (order.expiresDate && dayDate > order.expiresDate) {
        working.pendingOrders[idx] = {
          ...order,
          status: 'EXPIRED',
          lastCheckedDate: dayDate,
          lastCheckedNoteFa: 'انقضای اعتبار زمانی سفارش (GTD)',
        };
        ordersExpiredCount += 1;
        events.push({
          date: dayDate,
          jDate: dayJDate,
          kind: 'ORDER_EXPIRED',
          symbol: order.symbol,
          titleFa: `انقضای سفارش ${order.symbol}`,
          detailFa: 'مهلت زمانی سفارش به پایان رسید.',
        });
        continue;
      }

      const lookup = getSymbolBarOnOrBeforeDate(ctx, order.symbol, dayDate);
      if (!lookup.isExactDate || !lookup.bar) {
        working.pendingOrders[idx] = {
          ...order,
          lastCheckedDate: dayDate,
          lastCheckedNoteFa: 'در این روز کندل معاملاتی برای نماد ثبت نشده است.',
        };
        continue;
      }

      const evalRes = evaluateOrderFillOnBar(order, lookup.bar, lookup.prevBar);
      if (!evalRes.canFill || evalRes.fillableShares <= 0) {
        if (order.timeInForce === 'DAY') {
          working.pendingOrders[idx] = {
            ...order,
            status: 'EXPIRED',
            lastCheckedDate: dayDate,
            lastCheckedNoteFa: `انقضای سفارش روزانه (DAY) — ${evalRes.statusNoteFa}`,
          };
          ordersExpiredCount += 1;
          events.push({
            date: dayDate,
            jDate: dayJDate,
            kind: 'ORDER_EXPIRED',
            symbol: order.symbol,
            titleFa: `انقضای سفارش روزانه ${order.symbol}`,
            detailFa: evalRes.statusNoteFa,
          });
        } else {
          working.pendingOrders[idx] = {
            ...order,
            lastCheckedDate: dayDate,
            lastCheckedNoteFa: evalRes.statusNoteFa,
          };
        }
        continue;
      }

      const fillRes = executePaperFillInternal(working, {
        symbol: order.symbol,
        side: order.side,
        shares: evalRes.fillableShares,
        executionPriceToman: evalRes.fillPriceToman,
        rawBoardPriceToman:
          getTrueBoardBarPriceToman(lookup.bar) || evalRes.fillPriceToman,
        date: dayDate,
        jDate: dayJDate,
        twoStepSettlement: true,
        stopLossToman: order.stopLossToman,
        takeProfitToman: order.takeProfitToman,
        trailingStopPct: order.trailingStopPct,
        diaryNoteFa: order.noteFa,
        ruleDeviationWarningFa: order.deviationWarningFa,
        signalId: order.signalId,
        trancheNumber: order.trancheNumber,
        orderId: order.id,
        enforceSpendableReserve: false,
      });

      if (fillRes.error) {
        working.pendingOrders[idx] = {
          ...order,
          lastCheckedDate: dayDate,
          lastCheckedNoteFa: fillRes.error,
        };
      } else {
        working = {
          ...fillRes.account,
          pendingOrders: working.pendingOrders,
          majmaAlerts: working.majmaAlerts,
          dailySnapshots: working.dailySnapshots,
        };
        const remainingShares = order.shares - evalRes.fillableShares;
        const nextFilledTotal = (order.filledShares ?? 0) + evalRes.fillableShares;

        if (remainingShares > 0) {
          const expireRemainder = order.timeInForce === 'DAY';
          working.pendingOrders[idx] = {
            ...order,
            shares: remainingShares,
            originalShares: order.originalShares ?? order.shares,
            filledShares: nextFilledTotal,
            status: expireRemainder ? 'EXPIRED' : 'PENDING',
            filledDate: dayDate,
            filledJDate: dayJDate,
            filledPriceToman: evalRes.fillPriceToman,
            lastCheckedDate: dayDate,
            lastCheckedNoteFa: expireRemainder
              ? `${evalRes.statusNoteFa} — باقی‌مانده (${remainingShares.toLocaleString('en-US')} سهم) به دلیل اعتبار DAY منقضی شد.`
              : `${evalRes.statusNoteFa} — ${remainingShares.toLocaleString('en-US')} سهم در صف باقی ماند.`,
          };
          ordersPartiallyFilledCount += 1;
          if (expireRemainder) ordersExpiredCount += 1;
          events.push({
            date: dayDate,
            jDate: dayJDate,
            kind: 'ORDER_PARTIAL_FILL',
            symbol: order.symbol,
            titleFa: `پرشدن جزئی ${order.side === 'BUY' ? 'خرید' : 'فروش'} ${order.symbol}`,
            detailFa: `${evalRes.fillableShares.toLocaleString('en-US')} سهم در ${Math.round(
              evalRes.fillPriceToman
            ).toLocaleString('en-US')} تومان اجرا شد (${remainingShares.toLocaleString('en-US')} سهم باقی‌مانده).`,
          });
        } else {
          working.pendingOrders[idx] = {
            ...order,
            shares: order.originalShares ?? order.shares,
            filledShares: nextFilledTotal,
            status: 'FILLED',
            filledDate: dayDate,
            filledJDate: dayJDate,
            filledPriceToman: evalRes.fillPriceToman,
            lastCheckedDate: dayDate,
            lastCheckedNoteFa: evalRes.statusNoteFa,
          };
          ordersFilledCount += 1;
          events.push({
            date: dayDate,
            jDate: dayJDate,
            kind: 'ORDER_FILLED',
            symbol: order.symbol,
            titleFa: `اجرای سفارش ${order.side === 'BUY' ? 'خرید' : 'فروش'} ${order.symbol}`,
            detailFa: `${evalRes.fillableShares.toLocaleString('en-US')} سهم در قیمت ${Math.round(
              evalRes.fillPriceToman
            ).toLocaleString('en-US')} تومان (${evalRes.statusNoteFa})`,
          });
        }
      }
    }

    // 4. Evaluate Automatic Stop-Loss / Trailing-Stop / Take-Profit on Open Positions
    //    Strictly respects Locked Sell Queues (never escapes a locked sell queue magically!)
    for (const pos of Object.values({ ...working.positions })) {
      if (pos.shares <= 0) continue;
      if (!pos.stopLossToman && !pos.takeProfitToman && !pos.trailingStopPct) continue;
      // Don't trigger SL/TP on the exact entry date before a new bar arrives
      if (pos.entryDate >= dayDate) continue;

      const lookup = getSymbolBarOnOrBeforeDate(ctx, pos.symbol, dayDate);
      if (!lookup.isExactDate || !lookup.bar) continue;
      const bar = lookup.bar;
      const lock = detectBarQueueLock(bar, lookup.prevBar);
      if (lock.isHalted) continue;

      const ohlc = getTrueBoardBarOhlcToman(bar);
      const barOpen = ohlc.open;
      const barLow = ohlc.low;
      const barHigh = ohlc.high;

      const trailingLevel =
        pos.trailingStopPct && pos.trailingStopPct > 0
          ? pos.peakPriceToman * (1 - pos.trailingStopPct / 100)
          : 0;
      const effectiveStop = Math.max(pos.stopLossToman ?? 0, trailingLevel);

      // Guard against false stop-outs on unadjusted Majma (AGM) dividend/split gap-downs (<= -12%)
      let isSuspectedMajmaDrop = false;
      const prevTrueFinal = getTrueBoardBarPriceToman(lookup.prevBar);
      if (lookup.prevBar && prevTrueFinal > 0 && ohlc.final > 0) {
        const rawDropPct = (ohlc.final / prevTrueFinal - 1) * 100;
        const adjRetPct =
          lookup.prevBar.adjFinal > 0
            ? (bar.adjFinal / lookup.prevBar.adjFinal - 1) * 100
            : rawDropPct;
        if (rawDropPct <= -12 && Math.abs(adjRetPct - rawDropPct) < 5) {
          isSuspectedMajmaDrop = true;
        }
      }

      const hitStop = !isSuspectedMajmaDrop && effectiveStop > 0 && barLow <= effectiveStop;
      const hitTp =
        !hitStop &&
        pos.takeProfitToman !== undefined &&
        pos.takeProfitToman > 0 &&
        barHigh >= pos.takeProfitToman;

      if (!hitStop && !hitTp) continue;

      const triggerLabel = hitStop
        ? trailingLevel > (pos.stopLossToman ?? 0)
          ? `تریلینگ استاپ (${pos.trailingStopPct}٪ از قله)`
          : `حد ضرر (${Math.round(effectiveStop).toLocaleString('en-US')} تومان)`
        : `حد سود (${Math.round(pos.takeProfitToman!).toLocaleString('en-US')} تومان)`;

      if (lock.isLockedDown) {
        // Locked Sell Queue! Cannot fill today — queue a realistic pending LIMIT sell at today's floor if not already queued
        const alreadyQueued = working.pendingOrders.some(
          (o) =>
            o.status === 'PENDING' &&
            o.side === 'SELL' &&
            o.symbol === pos.symbol
        );
        if (!alreadyQueued) {
          working.pendingOrders.unshift({
            id: makePaperId('PORD-SL'),
            symbol: pos.symbol,
            category: pos.category,
            side: 'SELL',
            orderType: 'LIMIT',
            timeInForce: 'GTC',
            shares: pos.shares,
            originalShares: pos.shares,
            filledShares: 0,
            limitPriceToman: barLow,
            createdDate: dayDate,
            createdJDate: dayJDate,
            status: 'PENDING',
            noteFa: `ارسال خودکار به صف فروش پس از فعال‌شدن ${triggerLabel} در صف فروش قفل`,
            lastCheckedDate: dayDate,
            lastCheckedNoteFa: `صف فروش قفل (${dayJDate}) — در انتظار بازشدن صف برای خروج`,
          });
        }
        stopsTriggeredCount += 1;
        events.push({
          date: dayDate,
          jDate: dayJDate,
          kind: 'STOP_TRIGGERED',
          symbol: pos.symbol,
          titleFa: `${triggerLabel} روی ${pos.symbol} (صف فروش قفل)`,
          detailFa:
            'نماد در صف فروش قفل بود؛ به جای خروج غیرواقعی، سفارش فروش در صف انتظار ثبت شد.',
        });
        continue;
      }

      const targetExecPx = hitStop
        ? Math.min(barHigh, Math.max(barLow, Math.min(barOpen, effectiveStop)))
        : Math.min(barHigh, Math.max(barLow, Math.max(barOpen, pos.takeProfitToman!)));

      const maxDailyVolShares = Math.max(
        1,
        Math.floor(Math.round(bar.volume * ohlc.scaleFactor) * MAX_DAILY_VOLUME_PARTICIPATION)
      );
      const sellQty = Math.min(pos.shares, maxDailyVolShares);

      const stopFill = executePaperFillInternal(working, {
        symbol: pos.symbol,
        side: 'SELL',
        shares: sellQty,
        executionPriceToman: targetExecPx,
        rawBoardPriceToman: ohlc.final > 0 ? ohlc.final : targetExecPx,
        date: dayDate,
        jDate: dayJDate,
        twoStepSettlement: true,
        diaryNoteFa: `خروج خودکار با ${triggerLabel}`,
      });

      if (!stopFill.error) {
        working = {
          ...stopFill.account,
          pendingOrders: working.pendingOrders,
          majmaAlerts: working.majmaAlerts,
          dailySnapshots: working.dailySnapshots,
        };
        stopsTriggeredCount += 1;
        events.push({
          date: dayDate,
          jDate: dayJDate,
          kind: 'STOP_TRIGGERED',
          symbol: pos.symbol,
          titleFa: `اجرای خودکار ${triggerLabel} روی ${pos.symbol}`,
          detailFa: `${sellQty.toLocaleString('en-US')} سهم در ${Math.round(
            targetExecPx
          ).toLocaleString('en-US')} تومان فروخته شد.`,
        });
      }
    }

    // 5. Scan held positions for unadjusted Majma / Corporate Action drops (>12% drop without split adj) & update peakPrice
    for (const pos of Object.values(working.positions)) {
      const lookup = getSymbolBarOnOrBeforeDate(ctx, pos.symbol, dayDate);
      if (!lookup.isExactDate || !lookup.bar || !lookup.prevBar) continue;
      const prevBoardPx = getTrueBoardBarPriceToman(lookup.prevBar);
      const currBoardOhlc = getTrueBoardBarOhlcToman(lookup.bar);
      if (prevBoardPx > 0 && currBoardOhlc.final > 0) {
        const rawDropPct = (currBoardOhlc.final / prevBoardPx - 1) * 100;
        const adjRetPct =
          lookup.prevBar.adjFinal > 0
            ? (lookup.bar.adjFinal / lookup.prevBar.adjFinal - 1) * 100
            : rawDropPct;
        if (rawDropPct <= -12 && Math.abs(adjRetPct - rawDropPct) < 5) {
          const alreadyFlagged = working.majmaAlerts.some(
            (a) => a.symbol === pos.symbol && a.date === dayDate
          );
          if (!alreadyFlagged) {
            const alert: PaperMajmaAlert = {
              id: makePaperId('PMAJ'),
              symbol: pos.symbol,
              date: dayDate,
              jDate: dayJDate,
              prevFinalToman: prevBoardPx,
              currFinalToman: currBoardOhlc.final,
              rawDropPct,
              heldSharesAtDate: pos.shares,
              resolved: false,
              messageFa: `افت ناگهانی ${Math.abs(rawDropPct).toFixed(
                1
              )}٪ در «${pos.symbol}» تاریخ ${dayJDate} (احتمال مجمع سود نقدی، سهام جایزه یا افزایش سرمایه آورده نقدی). با ابزار تسویه مجمع پایین اقدام کنید.`,
            };
            working.majmaAlerts.unshift(alert);
            majmaAlertsTriggeredCount += 1;
            events.push({
              date: dayDate,
              jDate: dayJDate,
              kind: 'MAJMA_ALERT',
              symbol: pos.symbol,
              titleFa: `هشدار مجمع / تعدیل روی ${pos.symbol}`,
              detailFa: alert.messageFa,
            });
          }
        }
      }
      const curPx =
        currBoardOhlc.high > 0
          ? Math.max(currBoardOhlc.final, currBoardOhlc.high)
          : currBoardOhlc.final;
      if (curPx > pos.peakPriceToman) {
        working.positions[pos.symbol] = {
          ...pos,
          peakPriceToman: curPx,
        };
      }
    }

    // 6. Record Official EOD Mark-to-Market Snapshot & Benchmarks (strictly CSV EOD, no intraday noise)
    const valToday = evaluatePaperAccountLive(working, ctx, dayDate);
    const goldToday = resolveGoldPriceAtDate(ctx, dayDate);
    const goldEntry =
      working.goldBenchmarkEntryPriceToman > 0
        ? working.goldBenchmarkEntryPriceToman
        : goldToday;
    const gold100Equity =
      working.initialCapitalToman * (goldEntry > 0 ? goldToday / goldEntry : 1);
    const gold100Ret =
      working.initialCapitalToman > 0
        ? (gold100Equity / working.initialCapitalToman - 1) * 100
        : 0;

    const passiveGold = working.passiveGoldUnits * goldToday;
    const passiveAkhza =
      working.passiveAkhzaBalanceToman ?? working.passiveAkhzaPrincipalToman;
    const passiveTotal = passiveGold + passiveAkhza;
    const passiveRet =
      working.initialCapitalToman > 0
        ? (passiveTotal / working.initialCapitalToman - 1) * 100
        : 0;

    const baseUnitPrice =
      working.initialCapitalToman >= 1_000_000_000 ? 1_000_000 : 1_000;
    const currentUnitPrice =
      working.unitSharesOutstanding > 0
        ? valToday.totalEquityToman / working.unitSharesOutstanding
        : baseUnitPrice;
    const twrIndex = currentUnitPrice / baseUnitPrice;
    if (twrIndex > working.peakTwrIndex) {
      working.peakTwrIndex = twrIndex;
    }
    const ddPct =
      working.peakTwrIndex > 0
        ? Math.min(0, (twrIndex / working.peakTwrIndex - 1) * 100)
        : 0;

    working.unitPriceToman = currentUnitPrice;
    const snap: PaperDailySnapshot = {
      date: dayDate,
      jDate: dayJDate,
      totalEquityToman: valToday.totalEquityToman,
      freeCashToman: valToday.freeCashToman,
      positionsValueToman: valToday.positionsMarketValueToman,
      pendingSettlementsToman: valToday.pendingSettlementsToman,
      safeSkimVaultToman: valToday.safeSkimVaultToman,
      realizedPnlToman: working.realizedPnlCumulativeToman,
      unrealizedPnlToman: valToday.unrealizedPnlToman,
      twrIndex,
      cumulativeReturnPct: (twrIndex - 1) * 100,
      gold100EquityToman: gold100Equity,
      gold100ReturnPct: gold100Ret,
      passive6634EquityToman: passiveTotal,
      passive6634ReturnPct: passiveRet,
      drawdownPct: ddPct,
      akhzaAccruedTodayToman: akhzaToday,
    };

    const existingSnapIdx = working.dailySnapshots.findIndex((s) => s.date === dayDate);
    if (existingSnapIdx >= 0) {
      working.dailySnapshots[existingSnapIdx] = snap;
    } else {
      working.dailySnapshots.push(snap);
    }

    working.lastProcessedDate = dayDate;
    working.lastProcessedJDate = dayJDate;
  };

  if (elapsedCalendar.length > 0) {
    for (const day of elapsedCalendar) {
      processSingleDate(day.date, day.jDate);
    }
  } else if (targetLatestDate > working.lastProcessedDate) {
    processSingleDate(targetLatestDate, targetLatestJDate);
  }

  if (akhzaInterestAccruedToman > 0) {
    events.push({
      date: working.lastProcessedDate,
      jDate: working.lastProcessedJDate,
      kind: 'AKHZA',
      titleFa: 'تجمیع سود روزشمار درآمد ثابت / اخزا روی نقد آزاد غیرمسدود',
      detailFa: `${Math.round(akhzaInterestAccruedToman).toLocaleString('en-US')} تومان سود واقعی دوره غیبت به نقدینگی اضافه شد.`,
    });
  }

  const stillPending = working.pendingOrders.filter((o) => o.status === 'PENDING');
  if (stillPending.length > 0 && elapsedCalendar.length > 0) {
    for (const o of stillPending) {
      events.push({
        date: working.lastProcessedDate,
        jDate: working.lastProcessedJDate,
        kind: 'ORDER_PENDING',
        symbol: o.symbol,
        titleFa: `سفارش «${o.symbol}» همچنان در انتظار صف/قیمت`,
        detailFa: o.lastCheckedNoteFa || 'قیمت یا شرایط صف هنوز مهیا نشده است.',
      });
    }
  }

  const valAfter = evaluatePaperAccountLive(working, ctx, working.lastProcessedDate);

  const report: PaperCatchupReport = {
    runAtIso: new Date().toISOString(),
    fromDate: norm.lastProcessedDate,
    fromJDate: norm.lastProcessedJDate,
    toDate: working.lastProcessedDate,
    toJDate: working.lastProcessedJDate,
    daysReplayed: elapsedCalendar.length,
    settlementsUnlockedCount,
    settlementsUnlockedCashToman,
    akhzaInterestAccruedToman,
    ordersFilledCount,
    ordersPartiallyFilledCount,
    ordersExpiredCount,
    stopsTriggeredCount,
    ordersStillPendingCount: stillPending.length,
    majmaAlertsTriggeredCount,
    equityBeforeToman: valBefore.totalEquityToman,
    equityAfterToman: valAfter.totalEquityToman,
    pnlDeltaToman: valAfter.totalEquityToman - valBefore.totalEquityToman,
    events: events.slice(0, 40),
  };

  working.lastCatchupReport = report;
  return { account: working, report };
}

/**
 * Causally queues actionable V32.0 signals on a BOT_SHADOW paper account (strictly forward-only).
 * Never rewrites history; only queues MARKET_NEXT_DAY orders for dates strictly after `lastBotSignalDate`
 * (or same day when manually forced and no duplicate pending order already exists).
 */
export function syncShadowBotAccount(
  account: PaperAccountState,
  ctx: PrecomputedMarket,
  signals: ShadowBotSignalInput[],
  options?: { forceSameDay?: boolean }
): {
  account: PaperAccountState;
  ordersQueuedCount: number;
  summaryFa: string;
} {
  const norm = normalizePaperAccountState(account);
  const lastCal =
    ctx.calendar.length > 0 ? ctx.calendar[ctx.calendar.length - 1] : undefined;
  const latestDate = lastCal?.date ?? norm.lastProcessedDate;
  const latestJDate = lastCal?.jDate ?? norm.lastProcessedJDate;

  if (
    !options?.forceSameDay &&
    norm.lastBotSignalDate &&
    norm.lastBotSignalDate >= latestDate
  ) {
    return {
      account: norm,
      ordersQueuedCount: 0,
      summaryFa: 'سیگنال‌های آخرین روز معاملاتی قبلاً در حساب ربات ثبت شده‌اند.',
    };
  }

  const actionable = signals.filter(
    (s) => s.symbol && (s.side === 'BUY' || s.side === 'SELL')
  );
  if (actionable.length === 0) {
    return {
      account: { ...norm, lastBotSignalDate: latestDate },
      ordersQueuedCount: 0,
      summaryFa: 'در آخرین روز معاملاتی سیگنال قطعی خرید یا فروش از V32.0 صادر نشده است.',
    };
  }

  let working = norm;
  let queued = 0;

  // SELL signals first, then BUY signals
  const ordered = [...actionable].sort((a, b) =>
    a.side === b.side ? 0 : a.side === 'SELL' ? -1 : 1
  );

  for (const sig of ordered) {
    const alreadyPending = working.pendingOrders.some(
      (o) =>
        o.status === 'PENDING' &&
        o.symbol === sig.symbol &&
        o.side === sig.side &&
        o.createdDate === latestDate
    );
    if (alreadyPending) continue;

    const barLookup = getSymbolBarOnOrBeforeDate(ctx, sig.symbol, latestDate);
    const px = getTrueBoardBarPriceToman(barLookup.bar);
    if (px <= 0) continue;

    let shares = 0;
    if (sig.side === 'SELL') {
      const held = working.positions[sig.symbol]?.shares ?? 0;
      if (held <= 0) continue;
      shares =
        sig.suggestedShares && sig.suggestedShares > 0
          ? Math.min(held, Math.floor(sig.suggestedShares))
          : held;
    } else {
      const val = evaluatePaperAccountLive(working, ctx);
      const maxPerTradeBudget = Math.min(
        val.spendableFreeCashToman,
        val.totalEquityToman * 0.2
      );
      if (maxPerTradeBudget < 550_000) continue;
      const spec = REGISTRY_MAP[sig.symbol];
      const feeRate = splitOrderFeeComponents(
        10_000_000,
        spec?.category ?? 'SECTOR_ETF',
        'BUY',
        working.brokerDiscountPct
      ).effectiveRate;
      const maxAffordable = Math.floor(maxPerTradeBudget / (px * (1 + feeRate)));
      shares =
        sig.suggestedShares && sig.suggestedShares > 0
          ? Math.min(maxAffordable, Math.floor(sig.suggestedShares))
          : maxAffordable;
    }

    if (shares <= 0) continue;

    const sub = submitPaperOrder(working, {
      symbol: sig.symbol,
      side: sig.side,
      orderType: 'MARKET_NEXT_DAY',
      timeInForce: 'GTC',
      shares,
      limitPriceToman: px,
      date: latestDate,
      jDate: latestJDate,
      diaryNoteFa: `اجرای خودکار ربات سایه V32.0: ${sig.reasonFa || sig.labelFa || sig.symbol}`,
      signalId: sig.id,
      ctx,
    });
    if (!sub.error) {
      working = sub.account;
      queued += 1;
    }
  }

  working = { ...working, lastBotSignalDate: latestDate };
  return {
    account: working,
    ordersQueuedCount: queued,
    summaryFa:
      queued > 0
        ? `${queued} سفارش خودکار ربات V32.0 برای بازگشایی روز بعد (${latestJDate}) در صف حساب ربات ثبت شد.`
        : 'سفارش جدیدی با توجه به موجودی یا دارایی فعلی حساب ربات قابل ثبت نبود.',
  };
}

export function applyPaperCashFlow(
  account: PaperAccountState,
  params: {
    type: 'DEPOSIT' | 'WITHDRAWAL';
    amountToman: number;
    date?: string;
    jDate?: string;
    noteFa?: string;
    ctx?: PrecomputedMarket;
  }
): { account: PaperAccountState; error?: string } {
  const norm = normalizePaperAccountState(account);
  const amount = Math.round(params.amountToman);
  if (!Number.isFinite(amount) || amount <= 0) {
    return { account: norm, error: 'مبلغ باید بزرگ‌تر از صفر باشد.' };
  }

  const val = evaluatePaperAccountLive(norm, params.ctx);
  if (params.type === 'WITHDRAWAL' && amount > val.spendableFreeCashToman + 1) {
    return {
      account: norm,
      error: `نقد آزاد قابل برداشت (${Math.round(
        val.spendableFreeCashToman
      ).toLocaleString('en-US')} تومان پس از کسر رزرو سفارش‌های باز) برای این برداشت کافی نیست.`,
    };
  }

  const clock = getTehranMarketStatus();
  const flowDate = params.date || val.latestDate || clock.tehranIsoDate;
  const flowJDate =
    params.jDate || val.latestJDate || isoDateToJalali(flowDate) || clock.tehranJDate;

  const navBefore = Math.max(1, val.totalEquityToman);
  const unitPx =
    norm.unitSharesOutstanding > 0
      ? navBefore / norm.unitSharesOutstanding
      : norm.unitPriceToman;
  const signed = params.type === 'DEPOSIT' ? amount : -amount;
  const unitsDelta = unitPx > 0 ? signed / unitPx : 0;

  const nextFree =
    params.type === 'DEPOSIT'
      ? norm.freeCashToman + amount
      : Math.max(0, norm.freeCashToman - amount);

  const flow: PaperExternalFlow = {
    id: makePaperId('PCF'),
    date: flowDate,
    jDate: flowJDate,
    type: params.type,
    amountToman: amount,
    navBeforeToman: navBefore,
    unitsDelta,
    noteFa:
      params.noteFa?.trim() ||
      (params.type === 'DEPOSIT'
        ? 'افزایش سرمایه دستی در حساب پیپر (صدور واحد بدون خطای بازده)'
        : 'برداشت نقد از حساب پیپر (ابطال واحد بدون خطای بازده)'),
  };

  const tradeLog: PaperTradeRecord = {
    id: makePaperId('PT'),
    date: flowDate,
    jDate: flowJDate,
    symbol: 'نقد',
    category: 'FIXED_INCOME_ETF',
    side: params.type,
    shares: 0,
    executionPriceToman: 0,
    rawBoardPriceToman: 0,
    grossAmountToman: amount,
    commissionToman: 0,
    taxToman: 0,
    totalFeeToman: 0,
    realizedPnlToman: 0,
    diaryNoteFa: flow.noteFa,
  };

  return {
    account: {
      ...norm,
      freeCashToman: nextFree,
      unitSharesOutstanding: Math.max(0.0001, norm.unitSharesOutstanding + unitsDelta),
      unitPriceToman: unitPx,
      externalFlows: [flow, ...norm.externalFlows],
      tradeHistory: [tradeLog, ...norm.tradeHistory],
    },
  };
}

export function resolvePaperMajmaAlert(
  account: PaperAccountState,
  params: {
    alertId: string;
    action: 'DPS_CASH' | 'BONUS_SHARES' | 'RIGHTS_ISSUE' | 'DISMISS';
    dpsPerShareToman?: number;
    bonusPct?: number;
    rightsPct?: number;
    subscriptionPriceToman?: number;
  }
): { account: PaperAccountState; error?: string } {
  const norm = normalizePaperAccountState(account);
  const idx = norm.majmaAlerts.findIndex((a) => a.id === params.alertId);
  if (idx < 0) {
    return { account: norm, error: 'هشدار مجمع مورد نظر یافت نشد.' };
  }
  const alert = norm.majmaAlerts[idx];
  const next: PaperAccountState = {
    ...norm,
    positions: { ...norm.positions },
    tradeHistory: [...norm.tradeHistory],
    majmaAlerts: [...norm.majmaAlerts],
  };

  if (params.action === 'DISMISS') {
    next.majmaAlerts[idx] = {
      ...alert,
      resolved: true,
      resolutionNoteFa: 'بررسی و تایید عادی بودن قیمت توسط کاربر',
    };
    return { account: next };
  }

  const pos = next.positions[alert.symbol];
  if (!pos || pos.shares <= 0) {
    next.majmaAlerts[idx] = {
      ...alert,
      resolved: true,
      resolutionNoteFa: 'پوزیشن قبلاً بسته شده است',
    };
    return { account: next };
  }

  if (params.action === 'DPS_CASH') {
    const dps = Number(params.dpsPerShareToman ?? 0);
    if (!Number.isFinite(dps) || dps <= 0) {
      return { account: norm, error: 'مبلغ سود نقدی هر سهم باید بزرگ‌تر از صفر باشد.' };
    }
    const totalDpsCash = Math.round(pos.shares * dps);
    next.freeCashToman += totalDpsCash;
    next.realizedPnlCumulativeToman += totalDpsCash;
    next.tradeHistory.unshift({
      id: makePaperId('PDPS'),
      date: alert.date,
      jDate: alert.jDate,
      symbol: alert.symbol,
      category: pos.category,
      side: 'DPS_CASH',
      shares: pos.shares,
      executionPriceToman: dps,
      rawBoardPriceToman: alert.currFinalToman,
      grossAmountToman: totalDpsCash,
      commissionToman: 0,
      taxToman: 0,
      totalFeeToman: 0,
      realizedPnlToman: totalDpsCash,
      diaryNoteFa: `ثبت سود نقدی مجمع ${alert.symbol}: ${Math.round(dps).toLocaleString('en-US')} تومان به ازای هر سهم`,
    });
    next.majmaAlerts[idx] = {
      ...alert,
      resolved: true,
      resolutionNoteFa: `ثبت سود نقدی (${totalDpsCash.toLocaleString('en-US')} تومان)`,
    };
    return { account: next };
  }

  if (params.action === 'RIGHTS_ISSUE') {
    const pct = Number(params.rightsPct ?? 0);
    const subPrice = Number(params.subscriptionPriceToman ?? 100);
    if (!Number.isFinite(pct) || pct <= 0) {
      return {
        account: norm,
        error: 'درصد افزایش سرمایه از محل آورده نقدی باید بزرگ‌تر از صفر باشد.',
      };
    }
    if (!Number.isFinite(subPrice) || subPrice <= 0) {
      return {
        account: norm,
        error: 'مبلغ واریزی اسمی هر سهم حق‌تقدم (معمولاً ۱۰۰ تومان) باید معتبر باشد.',
      };
    }
    const newShares = Math.max(1, Math.floor((pos.shares * pct) / 100));
    const totalSubCost = Math.round(newShares * subPrice);
    if (totalSubCost > next.freeCashToman + 1) {
      return {
        account: norm,
        error: `نقد آزاد (${Math.round(next.freeCashToman).toLocaleString(
          'en-US'
        )} تومان) برای پرداخت مبلغ اسمی حق‌تقدم (${totalSubCost.toLocaleString(
          'en-US'
        )} تومان) کافی نیست.`,
      };
    }
    const totalShares = pos.shares + newShares;
    const newAvgCost = (pos.shares * pos.avgCostToman + totalSubCost) / totalShares;
    const newRawEntry = (pos.shares * pos.rawEntryPriceToman + totalSubCost) / totalShares;
    next.freeCashToman = Math.max(0, next.freeCashToman - totalSubCost);
    next.positions[alert.symbol] = {
      ...pos,
      shares: totalShares,
      avgCostToman: newAvgCost,
      rawEntryPriceToman: newRawEntry,
    };
    next.tradeHistory.unshift({
      id: makePaperId('PRGT'),
      date: alert.date,
      jDate: alert.jDate,
      symbol: alert.symbol,
      category: pos.category,
      side: 'RIGHTS_ISSUE',
      shares: newShares,
      executionPriceToman: subPrice,
      rawBoardPriceToman: alert.currFinalToman,
      grossAmountToman: totalSubCost,
      commissionToman: 0,
      taxToman: 0,
      totalFeeToman: 0,
      realizedPnlToman: 0,
      diaryNoteFa: `تبدیل حق‌تقدم +${pct}٪ (${newShares.toLocaleString(
        'en-US'
      )} سهم با واریز اسمی ${Math.round(subPrice).toLocaleString('en-US')} تومان)`,
    });
    next.majmaAlerts[idx] = {
      ...alert,
      resolved: true,
      resolutionNoteFa: `ثبت حق‌تقدم +${pct}٪ (${newShares.toLocaleString('en-US')} سهم، پرداخت ${totalSubCost.toLocaleString('en-US')} تومان)`,
    };
    return { account: next };
  }

  // BONUS_SHARES
  const pct = Number(params.bonusPct ?? 0);
  if (!Number.isFinite(pct) || pct <= 0) {
    return { account: norm, error: 'درصد سهام جایزه باید بزرگ‌تر از صفر باشد.' };
  }
  const bonusShares = Math.max(1, Math.floor((pos.shares * pct) / 100));
  const totalShares = pos.shares + bonusShares;
  const dilutedAvgCost = (pos.shares * pos.avgCostToman) / totalShares;
  next.positions[alert.symbol] = {
    ...pos,
    shares: totalShares,
    avgCostToman: dilutedAvgCost,
    rawEntryPriceToman: (pos.shares * pos.rawEntryPriceToman) / totalShares,
  };
  next.tradeHistory.unshift({
    id: makePaperId('PBON'),
    date: alert.date,
    jDate: alert.jDate,
    symbol: alert.symbol,
    category: pos.category,
    side: 'BONUS_SHARES',
    shares: bonusShares,
    executionPriceToman: 0,
    rawBoardPriceToman: alert.currFinalToman,
    grossAmountToman: 0,
    commissionToman: 0,
    taxToman: 0,
    totalFeeToman: 0,
    realizedPnlToman: 0,
    diaryNoteFa: `ثبت سهام جایزه +${pct}٪ (${bonusShares.toLocaleString('en-US')} سهم) و تعدیل بهای تمام‌شده`,
  });
  next.majmaAlerts[idx] = {
    ...alert,
    resolved: true,
    resolutionNoteFa: `ثبت +${pct}٪ سهام جایزه (${bonusShares.toLocaleString('en-US')} سهم جدید)`,
  };
  return { account: next };
}

/**
 * Computes trading performance & behavioral psychology metrics (Win Rate, Profit Factor,
 * Max Consecutive Losses, and Bot-Aligned vs FOMO-Deviated breakdown).
 */
export function computePaperJournalAnalytics(
  account: PaperAccountState
): PaperJournalAnalytics {
  const norm = normalizePaperAccountState(account);
  const closedSells = [...norm.tradeHistory]
    .filter((t) => t.side === 'SELL')
    .reverse(); // chronological order for consecutive loss streak

  let winCount = 0;
  let lossCount = 0;
  let grossWins = 0;
  let grossLossesAbs = 0;
  let holdingDaysSum = 0;
  let holdingDaysCount = 0;
  let currentLossStreak = 0;
  let maxConsecutiveLosses = 0;

  let botAlignedTradesCount = 0;
  let botAlignedWins = 0;
  let botAlignedPnlToman = 0;
  let deviatedTradesCount = 0;
  let deviatedWins = 0;
  let deviatedPnlToman = 0;
  let personalTradesCount = 0;
  let personalPnlToman = 0;

  for (const t of closedSells) {
    const pnl = t.realizedPnlToman;
    if (pnl > 0) {
      winCount += 1;
      grossWins += pnl;
      currentLossStreak = 0;
    } else if (pnl < 0) {
      lossCount += 1;
      grossLossesAbs += Math.abs(pnl);
      currentLossStreak += 1;
      if (currentLossStreak > maxConsecutiveLosses) {
        maxConsecutiveLosses = currentLossStreak;
      }
    }
    if (typeof t.holdingDaysAtExit === 'number' && Number.isFinite(t.holdingDaysAtExit)) {
      holdingDaysSum += t.holdingDaysAtExit;
      holdingDaysCount += 1;
    }

    if (t.ruleDeviationWarningFa) {
      deviatedTradesCount += 1;
      deviatedPnlToman += pnl;
      if (pnl > 0) deviatedWins += 1;
    } else if (t.signalId) {
      botAlignedTradesCount += 1;
      botAlignedPnlToman += pnl;
      if (pnl > 0) botAlignedWins += 1;
    } else {
      personalTradesCount += 1;
      personalPnlToman += pnl;
    }
  }

  const closedTradesCount = closedSells.length;
  const winRatePct = closedTradesCount > 0 ? (winCount / closedTradesCount) * 100 : 0;
  const profitFactor =
    grossLossesAbs > 0
      ? grossWins / grossLossesAbs
      : grossWins > 0
      ? 99.9
      : null;

  return {
    closedTradesCount,
    winCount,
    lossCount,
    winRatePct,
    profitFactor,
    avgWinToman: winCount > 0 ? grossWins / winCount : 0,
    avgLossToman: lossCount > 0 ? -grossLossesAbs / lossCount : 0,
    avgHoldingDays: holdingDaysCount > 0 ? holdingDaysSum / holdingDaysCount : 0,
    maxConsecutiveLosses,
    totalCommissionAndTaxToman: norm.totalCommissionPaidToman + norm.totalTaxPaidToman,
    botAlignedTradesCount,
    botAlignedPnlToman,
    botAlignedWinRatePct:
      botAlignedTradesCount > 0 ? (botAlignedWins / botAlignedTradesCount) * 100 : 0,
    deviatedTradesCount,
    deviatedPnlToman,
    deviatedWinRatePct:
      deviatedTradesCount > 0 ? (deviatedWins / deviatedTradesCount) * 100 : 0,
    personalTradesCount,
    personalPnlToman,
  };
}

/**
 * Generates an Excel-friendly UTF-8 BOM CSV export of the account's full paper trade journal.
 */
export function exportPaperTradeHistoryCsv(account: PaperAccountState): string {
  const norm = normalizePaperAccountState(account);
  const escapeCsv = (val: string | number | undefined): string => {
    const str = val === undefined || val === null ? '' : String(val);
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const headers = [
    'تاریخ میلادی',
    'تاریخ شمسی',
    'نوع تراکنش',
    'نماد',
    'تعداد',
    'قیمت اجرا (تومان)',
    'ارزش ناخالص (تومان)',
    'کارمزد (تومان)',
    'مالیات (تومان)',
    'سود/زیان تحقق‌یافته (تومان)',
    'یادداشت ژورنال',
    'هشدار انحراف از ربات',
  ];

  const rows = norm.tradeHistory.map((t) => [
    t.date,
    t.jDate,
    t.side,
    t.symbol,
    t.shares,
    Math.round(t.executionPriceToman),
    Math.round(t.grossAmountToman),
    Math.round(t.commissionToman),
    Math.round(t.taxToman),
    Math.round(t.realizedPnlToman),
    t.diaryNoteFa ?? '',
    t.ruleDeviationWarningFa ?? '',
  ]);

  const csvBody = [headers, ...rows]
    .map((r) => r.map(escapeCsv).join(','))
    .join('\n');
  return `\uFEFF${csvBody}`;
}

export function archiveAndResetPaperAccount(
  workspace: PaperTradingWorkspaceState,
  accountId: string,
  options?: { newInitialCapitalToman?: number; ctx?: PrecomputedMarket }
): PaperTradingWorkspaceState {
  const norm = normalizePaperWorkspace(workspace, options?.ctx);
  const target = norm.accounts.find((a) => a.id === accountId);
  if (!target) return norm;

  const val = evaluatePaperAccountLive(target, options?.ctx);
  const season: PaperArchivedSeason = {
    id: makePaperId('PSEASON'),
    archivedAtIso: new Date().toISOString(),
    accountNameFa: target.nameFa,
    startDate: target.startDate,
    startJDate: target.startJDate,
    endDate: val.latestDate,
    endJDate: val.latestJDate,
    initialCapitalToman: target.initialCapitalToman,
    finalEquityToman: val.totalEquityToman,
    twrReturnPct: val.twrReturnPct,
    gold100ReturnPct: val.gold100ReturnPct,
    maxDrawdownPct: val.maxDrawdownPct,
    tradesCount: target.tradeHistory.filter((t) => t.side === 'BUY' || t.side === 'SELL')
      .length,
    accountSnapshot: target,
  };

  const goldPrice = options?.ctx
    ? resolveGoldPriceAtDate(options.ctx, val.latestDate)
    : DEFAULT_GOLD_PRICE_TOMAN;

  const fresh = createPaperAccount({
    id: target.id,
    nameFa: target.nameFa,
    mode: target.mode,
    autoSyncBotSignals: target.autoSyncBotSignals,
    initialCapitalToman:
      options?.newInitialCapitalToman && options.newInitialCapitalToman > 0
        ? options.newInitialCapitalToman
        : target.initialCapitalToman,
    startDate: val.latestDate,
    startJDate: val.latestJDate,
    goldEntryPriceToman: goldPrice,
    safeSkimEnabled: target.safeSkimEnabled,
    brokerDiscountPct: target.brokerDiscountPct,
    useFixedIncomeYield: target.useFixedIncomeYield,
  });

  return {
    ...norm,
    accounts: norm.accounts.map((a) => (a.id === accountId ? fresh : a)),
    archivedSeasons: [season, ...norm.archivedSeasons].slice(0, 20),
    undoStackByAccount: {
      ...norm.undoStackByAccount,
      [accountId]: [target, ...(norm.undoStackByAccount[accountId] ?? [])].slice(0, 10),
    },
  };
}

export function exportPaperWorkspaceJson(
  workspace: PaperTradingWorkspaceState
): string {
  return JSON.stringify(workspace, null, 2);
}

export function importPaperWorkspaceJson(rawJson: string): {
  workspace?: PaperTradingWorkspaceState;
  error?: string;
} {
  try {
    const parsed = JSON.parse(rawJson) as Partial<PaperTradingWorkspaceState>;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      !Array.isArray(parsed.accounts) ||
      parsed.accounts.length === 0
    ) {
      return {
        error: 'ساختار فایل پشتیبان پیپر تریدینگ معتبر نیست.',
      };
    }
    for (const acc of parsed.accounts) {
      if (
        !acc ||
        typeof acc.id !== 'string' ||
        !Number.isFinite(acc.freeCashToman) ||
        !Number.isFinite(acc.initialCapitalToman)
      ) {
        return { error: 'اطلاعات حساب‌های داخل فایل پشتیبان ناقص یا مخدوش است.' };
      }
    }
    return {
      workspace: normalizePaperWorkspace(parsed as PaperTradingWorkspaceState),
    };
  } catch {
    return { error: 'فایل انتخاب‌شده JSON معتبر نیست.' };
  }
}

/**
 * Verifies strict causality (zero look-ahead) by comparing day-by-day incremental catch-up
 * against single-shot multi-day catch-up across real market bars.
 */
export function runPaperCausalityAudit(
  initialAccount: PaperAccountState,
  ctx: PrecomputedMarket,
  dateSlice: string[]
): {
  passed: boolean;
  stepByStepEquityToman: number;
  batchCatchupEquityToman: number;
  maxDiffToman: number;
} {
  if (dateSlice.length === 0) {
    return {
      passed: true,
      stepByStepEquityToman: initialAccount.freeCashToman,
      batchCatchupEquityToman: initialAccount.freeCashToman,
      maxDiffToman: 0,
    };
  }

  let stepAcc = normalizePaperAccountState(initialAccount);
  for (const d of dateSlice) {
    stepAcc = reconcilePaperAccountWithMarket(stepAcc, ctx, { upToDateIso: d }).account;
  }

  const endDate = dateSlice[dateSlice.length - 1];
  const batchAcc = reconcilePaperAccountWithMarket(
    normalizePaperAccountState(initialAccount),
    ctx,
    { upToDateIso: endDate }
  ).account;

  const stepVal = evaluatePaperAccountLive(stepAcc, ctx, endDate).totalEquityToman;
  const batchVal = evaluatePaperAccountLive(batchAcc, ctx, endDate).totalEquityToman;
  const diff = Math.abs(stepVal - batchVal);

  return {
    passed: diff < 1,
    stepByStepEquityToman: stepVal,
    batchCatchupEquityToman: batchVal,
    maxDiffToman: diff,
  };
}

/**
 * Builds a realistic multi-instrument probe (open position + T+1/T+2 settlement + pending LIMIT order + Akhza yield)
 * over the trailing real calendar window and verifies step-by-step === batch catch-up.
 */
export function runRealisticPaperCausalityAudit(
  ctx: PrecomputedMarket,
  initialCapitalToman = 66_000_000,
  windowDays = 15
): {
  passed: boolean;
  daysTested: number;
  probeSymbol: string | null;
  ordersTested: number;
  settlementsTested: number;
  maxDiffToman: number;
} {
  if (ctx.calendar.length < 3) {
    return {
      passed: true,
      daysTested: 0,
      probeSymbol: null,
      ordersTested: 0,
      settlementsTested: 0,
      maxDiffToman: 0,
    };
  }

  const sliceLen = Math.min(windowDays, ctx.calendar.length - 1);
  const startIdx = Math.max(0, ctx.calendar.length - 1 - sliceLen);
  const startCal = ctx.calendar[startIdx];
  const replayDates = ctx.calendar.slice(startIdx + 1).map((c) => c.date);

  const candidateSym = Object.keys(ctx.datasets).find(
    (s) =>
      s !== '__GOLD_COMPOSITE__' &&
      (ctx.datasets[s]?.some((b) => b.date === startCal.date && b.volume > 0 && b.final > 0) ??
        false)
  );

  let probe = createPaperAccount({
    nameFa: 'آزمون علیت جامع',
    initialCapitalToman: Math.max(10_000_000, initialCapitalToman),
    startDate: startCal.date,
    startJDate: startCal.jDate,
    goldEntryPriceToman: resolveGoldPriceAtDate(ctx, startCal.date),
    useFixedIncomeYield: true,
  });

  let ordersTested = 0;
  let settlementsTested = 0;

  if (candidateSym) {
    const startLookup = getSymbolBarOnOrBeforeDate(ctx, candidateSym, startCal.date);
    const px = getTrueBoardBarPriceToman(startLookup.bar);
    if (px > 0) {
      const buyShares = Math.max(100, Math.floor((probe.freeCashToman * 0.25) / px));
      const b1 = submitPaperOrder(probe, {
        symbol: candidateSym,
        side: 'BUY',
        orderType: 'MARKET_INSTANT',
        shares: buyShares,
        limitPriceToman: px,
        date: startCal.date,
        jDate: startCal.jDate,
        ctx,
      });
      if (!b1.error) {
        probe = b1.account;
        ordersTested += 1;
        // Sell half immediately to put real T+1/T+2 settlement into pipeline
        const sellHalf = Math.floor(buyShares / 2);
        if (sellHalf * px >= 500_000) {
          const s1 = submitPaperOrder(probe, {
            symbol: candidateSym,
            side: 'SELL',
            orderType: 'MARKET_INSTANT',
            shares: sellHalf,
            limitPriceToman: px,
            date: startCal.date,
            jDate: startCal.jDate,
            twoStepSettlement: true,
            ctx,
          });
          if (!s1.error) {
            probe = s1.account;
            settlementsTested += 1;
          }
        }
      }

      // Queue a realistic pending LIMIT BUY to test pending-order causality + reserved cash exclusion
      const limShares = Math.max(100, Math.floor((probe.freeCashToman * 0.15) / px));
      const lim = submitPaperOrder(probe, {
        symbol: candidateSym,
        side: 'BUY',
        orderType: 'LIMIT',
        timeInForce: 'GTC',
        shares: limShares,
        limitPriceToman: Math.round(px * 1.03),
        date: startCal.date,
        jDate: startCal.jDate,
        ctx,
      });
      if (!lim.error) {
        probe = lim.account;
        ordersTested += 1;
      }
    }
  }

  const audit = runPaperCausalityAudit(probe, ctx, replayDates);
  return {
    passed: audit.passed,
    daysTested: replayDates.length,
    probeSymbol: candidateSym ?? null,
    ordersTested,
    settlementsTested,
    maxDiffToman: audit.maxDiffToman,
  };
}
