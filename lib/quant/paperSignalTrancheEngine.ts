import { PrecomputedMarket } from './backtestEngine';
import {
  ACADEMIC_STRATEGY_META,
  AcademicLiveSignal,
  AcademicLiveSignalsBundle,
  AcademicOverlayConfig,
  ALL_ACADEMIC_STRATEGY_IDS,
  ALL_FOUR_PILLAR_IDS,
  computeTrancheExecutionPlan,
  FOUR_PILLAR_META,
  FourPillarLiveSignal,
  RankedUnifiedSignalItem,
  UnifiedAcademicOverlayResult,
} from './unifiedAcademicOverlay';
import {
  ArbitrableSignalRow,
  ArbiterLayer,
  arbitrateCrossEngineSignals,
} from './crossEngineArbiter';
import { isoDateToJalali } from './jalali';
import {
  getTrueBoardBarPriceToman,
  isLiveQuoteConsistentWithCsvBar,
} from './persianFormat';
import { isLiveOrFreshQuote, TsetmcTickerQuote } from './tsetmcService';
import { V31Checkboxes, VaultState } from './types';
import {
  evaluateBankerV31Signals,
  V31SignalRecord,
} from './v31Engine';

/**
 * 15 Tehran trading days ≈ 21 calendar days causal re-entry cooldown after a full exit.
 */
export const FULL_EXIT_COOLDOWN_CALENDAR_DAYS = 21;

export type TrancheCycleStatus =
  | 'READY_T1'
  | 'READY_T2'
  | 'READY_T3'
  | 'ALL_3_COMPLETED'
  | 'POST_PARTIAL_SELL_LOCKED'
  | 'POST_FULL_EXIT_COOLDOWN';

export interface ExecutedTrancheReceipt {
  trancheNumber: 1 | 2 | 3;
  date: string;
  jDate: string;
  shares: number;
  priceToman: number;
  amountToman: number;
  signalId?: string;
  executedAtIso: string;
}

export interface PaperSignalTrancheState {
  symbol: string;
  tranchesCompleted: 0 | 1 | 2 | 3;
  cycleStatus: TrancheCycleStatus;
  executedSignalIds: string[];
  executedTranches: ExecutedTrancheReceipt[];
  lastBuyDate?: string;
  lastBuyJDate?: string;
  lastSellDate?: string;
  lastSellJDate?: string;
  lastSellType?: 'PARTIAL' | 'FULL';
  lastSellShares?: number;
  cooldownUntilDate?: string;
  cooldownUntilJDate?: string;
  lastResetAtIso?: string;
  statusNoteFa?: string;
}

export interface UnifiedPaperSignal extends ArbitrableSignalRow {
  id: string;
  layerLabelFa: string;
  priorityLabelFa: string;
  priceToman: number;
  trancheSplitsPct: [number, number, number];
  trancheAmountsToman: [number, number, number];
  trancheShares: [number, number, number];
  commandFa: string;
  rationaleFa: string;
  metricValueText: string;
  fundingRuleFa: string;
  confirmedByModulesFa: string[];
  resolutionStatus: 'WINNER' | 'CONFLUENCE' | 'OUTRANKED' | 'PASSIVE';
  supersededNoteFa?: string;
  isLiveQuotePrice: boolean;
}

export interface ResolvedSignalTrancheView {
  symbol: string;
  side: 'BUY' | 'SELL';
  cycleStatus: TrancheCycleStatus;
  tranchesCompleted: 0 | 1 | 2 | 3;
  /** Which tranche button is currently available to execute (1, 2, or 3), or null if none */
  nextTrancheNumber: 1 | 2 | 3 | null;
  /** True when the user can click to execute right now */
  canExecuteNow: boolean;
  /** True when the exact signal / tranche has already been purchased/executed */
  isAlreadyExecuted: boolean;
  /** True when a manual reset button should be shown (after partial sell lock or full-exit cooldown) */
  canManualReset: boolean;
  /** Number of shares currently held in the paper account */
  paperHeldShares: number;
  /** Recommended shares for the next tranche (or sell) scaled to paper account */
  nextActionShares: number;
  /** Recommended amount in Toman for the next tranche (or sell) scaled to paper account */
  nextActionToman: number;
  /** Clear Persian badge text describing purchase/tranche/lock status */
  statusBadgeFa: string;
  /** Tone for badge styling */
  statusTone: 'emerald' | 'teal' | 'amber' | 'rose' | 'slate';
  /** Clear Persian helper text explaining post-sell lock / cooldown / tranche rule */
  helperNoteFa: string;
  /** Executed receipts for Tranches 1, 2, 3 */
  executedTranches: ExecutedTrancheReceipt[];
  /** Cooldown end Jalali date if in full-exit cooldown */
  cooldownUntilJDate?: string;
}

export function formatPriorityLabelFa(rank: number | null): string {
  if (!rank || rank <= 0) return 'پایش زنده';
  if (rank === 1) return 'اولویت اول';
  if (rank === 2) return 'اولویت دوم';
  if (rank === 3) return 'اولویت سوم';
  return `اولویت ${rank}`;
}

function addCalendarDaysIso(isoDate: string, days: number): string {
  const ts = Date.parse(`${isoDate}T00:00:00Z`);
  if (!Number.isFinite(ts)) return isoDate;
  const next = new Date(ts + days * 86_400_000);
  return next.toISOString().slice(0, 10);
}

function coreClusterTitleFa(sig: V31SignalRecord): string {
  if (sig.cluster === 'GOLD_FUNDS') return `طلا (${sig.symbol})`;
  if (sig.cluster === 'SILVER_ETF') return `نقره (${sig.symbol})`;
  if (sig.cluster === 'SAFFRON_ETF') return `زعفران (${sig.symbol})`;
  if (sig.cluster === 'LEVERAGED_ETF') return `اهرم (${sig.symbol})`;
  if (sig.cluster === 'EXPORT_METALS') return `فلزات دلاری (${sig.symbol})`;
  if (sig.cluster === 'PETRO_REFINERY') return `پالایش و پترو (${sig.symbol})`;
  return `صندوق بخشی (${sig.symbol})`;
}

export function createInitialTrancheState(symbol: string): PaperSignalTrancheState {
  return {
    symbol,
    tranchesCompleted: 0,
    cycleStatus: 'READY_T1',
    executedSignalIds: [],
    executedTranches: [],
  };
}

/**
 * Pure state transition applied after EVERY filled BUY or SELL trade in a Paper Account.
 *
 * Design:
 * - BUY advances Tranche 1 -> Tranche 2 -> Tranche 3 cleanly and records receipt + signalId
 *   so the bought button disappears immediately and can never be double-clicked accidentally.
 * - PARTIAL SELL (remainingShares > 0, e.g., selling Tranche 2 or taking profit) enters
 *   `POST_PARTIAL_SELL_LOCKED`: prevents auto-rebuying the sold tranche immediately on the
 *   same live signal until either a fresh user reset or full exit occurs.
 * - FULL EXIT (remainingShares === 0) resets the tranche ladder back to Tranche 1
 *   (`tranchesCompleted = 0`) and enters `POST_FULL_EXIT_COOLDOWN` (15 trading days / ~21
 *   calendar days) so live signals do not immediately trigger a whipsaw re-entry on the same day,
 *   while offering an explicit manual "شروع مجدد از پله ۱" override button if desired.
 */
export function applyTradeToSymbolTrancheState(
  prevState: PaperSignalTrancheState | undefined,
  params: {
    symbol: string;
    side: 'BUY' | 'SELL';
    shares: number;
    executionPriceToman: number;
    remainingSharesAfterTrade: number;
    date: string;
    jDate: string;
    signalId?: string;
    trancheNumber?: 1 | 2 | 3;
    nowIso?: string;
  }
): PaperSignalTrancheState {
  const prev = prevState ?? createInitialTrancheState(params.symbol);
  const nowIso = params.nowIso ?? new Date().toISOString();
  const nextSignalIds = params.signalId
    ? Array.from(new Set([...prev.executedSignalIds, params.signalId]))
    : [...prev.executedSignalIds];

  if (params.side === 'BUY') {
    const inferredNext = Math.min(3, (prev.tranchesCompleted || 0) + 1) as 1 | 2 | 3;
    const boughtTranche: 1 | 2 | 3 =
      params.trancheNumber && params.trancheNumber >= 1 && params.trancheNumber <= 3
        ? params.trancheNumber
        : inferredNext;

    const newCompleted = Math.min(
      3,
      Math.max(prev.tranchesCompleted, boughtTranche)
    ) as 0 | 1 | 2 | 3;

    const receipt: ExecutedTrancheReceipt = {
      trancheNumber: boughtTranche,
      date: params.date,
      jDate: params.jDate,
      shares: Math.floor(params.shares),
      priceToman: Math.round(params.executionPriceToman),
      amountToman: Math.round(params.shares * params.executionPriceToman),
      signalId: params.signalId,
      executedAtIso: nowIso,
    };

    const filteredPrevReceipts = prev.executedTranches.filter(
      (r) => r.trancheNumber !== boughtTranche
    );

    const nextStatus: TrancheCycleStatus =
      newCompleted >= 3
        ? 'ALL_3_COMPLETED'
        : newCompleted === 2
          ? 'READY_T3'
          : 'READY_T2';

    const noteFa =
      newCompleted >= 3
        ? `هر ۳ پله خرید «${params.symbol}» تکمیل شد. دکمه خرید غیرفعال است.`
        : `پله ${boughtTranche} با موفقیت ثبت شد (${Math.floor(params.shares).toLocaleString(
            'en-US'
          )} سهم). آماده سیگنال پله ${newCompleted + 1}.`;

    return {
      symbol: params.symbol,
      tranchesCompleted: newCompleted,
      cycleStatus: nextStatus,
      executedSignalIds: nextSignalIds,
      executedTranches: [...filteredPrevReceipts, receipt].sort(
        (a, b) => a.trancheNumber - b.trancheNumber
      ),
      lastBuyDate: params.date,
      lastBuyJDate: params.jDate,
      lastSellDate: prev.lastSellDate,
      lastSellJDate: prev.lastSellJDate,
      lastSellType: prev.lastSellType,
      lastSellShares: prev.lastSellShares,
      cooldownUntilDate: undefined,
      cooldownUntilJDate: undefined,
      statusNoteFa: noteFa,
    };
  }

  // SELL
  if (params.remainingSharesAfterTrade > 0) {
    // Partial Sell (e.g., selling Tranche 2 or trimming profit) -> LOCK further buys on same cycle
    return {
      ...prev,
      symbol: params.symbol,
      cycleStatus: 'POST_PARTIAL_SELL_LOCKED',
      executedSignalIds: nextSignalIds,
      lastSellDate: params.date,
      lastSellJDate: params.jDate,
      lastSellType: 'PARTIAL',
      lastSellShares: Math.floor(params.shares),
      cooldownUntilDate: undefined,
      cooldownUntilJDate: undefined,
      statusNoteFa:
        'فروش جزئی (سیو سود / خروج پله‌ای) ثبت شد؛ برای جلوگیری از خرید هیجانی همان پله فروخته‌شده، خرید مجدد قفل شده است. در صورت نیاز می‌توانید چرخه پله‌ها را دستی ریست کنید.',
    };
  }

  // Full Exit -> Reset tranche ladder cleanly to Tranche 1 + Causal Cooldown
  const cooldownUntilDate = addCalendarDaysIso(
    params.date,
    FULL_EXIT_COOLDOWN_CALENDAR_DAYS
  );
  const cooldownUntilJDate =
    isoDateToJalali(cooldownUntilDate) || cooldownUntilDate;

  return {
    symbol: params.symbol,
    tranchesCompleted: 0,
    cycleStatus: 'POST_FULL_EXIT_COOLDOWN',
    executedSignalIds: nextSignalIds,
    executedTranches: [],
    lastBuyDate: prev.lastBuyDate,
    lastBuyJDate: prev.lastBuyJDate,
    lastSellDate: params.date,
    lastSellJDate: params.jDate,
    lastSellType: 'FULL',
    lastSellShares: Math.floor(params.shares),
    cooldownUntilDate,
    cooldownUntilJDate,
    statusNoteFa: `خروج کامل ثبت شد؛ پله‌ها به پله ۱ ریست شدند و نماد تا تاریخ ${cooldownUntilJDate} در دوره کول‌داون (۱۵ روز معاملاتی) قرار دارد تا ورود تکراری ناخواسته رخ ندهد.`,
  };
}

export function resetSymbolTrancheState(
  symbol: string,
  nowIso = new Date().toISOString()
): PaperSignalTrancheState {
  return {
    symbol,
    tranchesCompleted: 0,
    cycleStatus: 'READY_T1',
    executedSignalIds: [],
    executedTranches: [],
    lastResetAtIso: nowIso,
    statusNoteFa: 'چرخه پله‌بندی به پله ۱ بازنشانی شد — آماده اجرای سیگنال جدید.',
  };
}

/**
 * Computes exact 3-tranche split [33%, 33%, 34%] scaled cleanly to the active Paper Account's capital.
 */
function computeThreeTrancheAllocation(params: {
  totalToman: number;
  priceToman: number;
  paperEquityToman: number;
  portfolioPct: number;
  spendableCashToman: number;
}): {
  splits: [number, number, number];
  amounts: [number, number, number];
  shares: [number, number, number];
} {
  const splits: [number, number, number] = [33, 33, 34];
  const baseTotal =
    params.portfolioPct > 0 && params.paperEquityToman > 0
      ? Math.round((params.paperEquityToman * Math.min(35, params.portfolioPct)) / 100)
      : params.totalToman > 0
        ? Math.round(params.totalToman)
        : Math.round(params.paperEquityToman * 0.15);

  const safeTotal = Math.max(
    params.spendableCashToman >= 1_500_000 ? 1_500_000 : params.spendableCashToman,
    Math.min(
      baseTotal,
      Math.max(baseTotal, params.paperEquityToman * 0.35)
    )
  );

  const a1 = Math.round((safeTotal * 33) / 100);
  const a2 = Math.round((safeTotal * 33) / 100);
  const a3 = Math.max(0, safeTotal - a1 - a2);

  const px = params.priceToman > 0 ? params.priceToman : 0;
  const s1 = px > 0 ? Math.max(1, Math.floor(a1 / px)) : 0;
  const s2 = px > 0 ? Math.max(1, Math.floor(a2 / px)) : 0;
  const s3 = px > 0 ? Math.max(1, Math.floor(a3 / px)) : 0;

  return {
    splits,
    amounts: [a1, a2, a3],
    shares: [s1, s2, s3],
  };
}

export interface ExtraLegacySignalInput {
  id: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  suggestedShares?: number;
  labelFa?: string;
  reasonFa?: string;
}

/**
 * Builds the COMPLETE, UNTRUNCATED list of unified live signals (Core V32.0 + Arbitrage + 4 Pillars
 * + any extra strategy signals) with EXACT Priority 1 / Priority 2 / Priority 3 ranking matching
 * the Live Signals Command Center.
 */
export function buildUnifiedLivePaperSignals(params: {
  ctx: PrecomputedMarket;
  vault: VaultState;
  v31Checkboxes: V31Checkboxes;
  liveQuotes: TsetmcTickerQuote[];
  academicOverlayConfig: AcademicOverlayConfig;
  academicLiveSignals: AcademicLiveSignalsBundle;
  unifiedAcademicOverlay: UnifiedAcademicOverlayResult;
  paperPositions: Record<string, { shares: number }>;
  paperEquityToman: number;
  paperSpendableCashToman: number;
  extraLegacySignals?: ExtraLegacySignalInput[];
}): UnifiedPaperSignal[] {
  const {
    ctx,
    vault,
    v31Checkboxes,
    liveQuotes,
    academicOverlayConfig,
    academicLiveSignals,
    unifiedAcademicOverlay,
    paperPositions,
    paperEquityToman,
    paperSpendableCashToman,
    extraLegacySignals = [],
  } = params;

  const liveQuoteMap = new Map(liveQuotes.map((q) => [q.symbol, q]));
  const lastIdx = Math.max(0, ctx.calendar.length - 1);
  const vaultTotal = Math.max(1, academicLiveSignals.totalVaultToman || 66_000_000_000);

  const resolvePrice = (symbol: string, fallbackPx: number): { px: number; isLive: boolean } => {
    const bars = ctx.datasets[symbol];
    const lastBar = bars?.[bars.length - 1];
    const q = liveQuoteMap.get(symbol);
    if (q && isLiveOrFreshQuote(q)) {
      const livePx = q.lastPriceToman > 0 ? q.lastPriceToman : q.finalPriceToman;
      if (livePx > 0 && isLiveQuoteConsistentWithCsvBar(livePx, lastBar)) {
        return { px: livePx, isLive: true };
      }
    }
    const csvPx = getTrueBoardBarPriceToman(lastBar);
    if (csvPx > 0) return { px: csvPx, isLive: false };
    if (fallbackPx > 0) return { px: fallbackPx, isLive: false };
    return { px: 0, isLive: false };
  };

  type PreRow = ArbitrableSignalRow & {
    layerLabelFa: string;
    priceToman: number;
    commandFa: string;
    rationaleFa: string;
    metricValueText: string;
    fundingRuleFa: string;
    isLiveQuotePrice: boolean;
  };

  const rows: PreRow[] = [];

  // --- LAYER A: Core V32.0 Live Signals (Gold, Silver, Saffron, Sector ETFs, Bourse Leaders, Leveraged) ---
  const coreEval = evaluateBankerV31Signals(ctx, lastIdx, v31Checkboxes, {
    vault,
    liveQuotes,
  });

  if (!coreEval.blocked) {
    const coreVisible = coreEval.signals.filter((s) => s.bucket !== 'AKHZA_HUB');
    for (const sig of coreVisible) {
      const paperHeld = Math.max(0, Math.floor(paperPositions[sig.symbol]?.shares ?? 0));
      const vaultHeld = Math.max(0, Math.floor(sig.heldShares ?? 0));
      const effectiveHeld = Math.max(paperHeld, vaultHeld);

      const rawIsBuy =
        sig.actionType === 'BUY_TRANCHE' || sig.actionType === 'SNIPER_BUY';
      const rawIsSell =
        sig.actionType === 'SELL_TRANCHE' ||
        sig.actionType === 'SNIPER_BUBBLE_EXIT' ||
        sig.actionType === 'TRIM_BUBBLE' ||
        Boolean(sig.silverNavSwitchTarget);

      const isBuy = rawIsBuy && !sig.antiTrapVetoed && sig.enabledByCheckbox;
      const isSell = rawIsSell && effectiveHeld > 0;
      const action: 'BUY' | 'SELL' | 'HOLD' = isBuy ? 'BUY' : isSell ? 'SELL' : 'HOLD';

      const { px, isLive } = resolvePrice(sig.symbol, sig.priceToman || 0);
      const rawToman = isBuy
        ? Math.max(0, Math.round(sig.recommendedToman || 0))
        : isSell
          ? Math.max(
              0,
              Math.round(sig.recommendedToman || sig.heldValueToman || effectiveHeld * px)
            )
          : 0;
      let recShares = px > 0 && rawToman > 0 ? Math.floor(rawToman / px) : 0;
      if (isSell) {
        recShares = Math.min(effectiveHeld, Math.max(1, recShares));
      }
      const recToman =
        action !== 'HOLD' && recShares > 0 && px > 0
          ? Math.round(recShares * px)
          : isBuy && rawToman > 0
            ? rawToman
            : 0;

      const actionable =
        (action === 'BUY' && recToman > 0) ||
        (action === 'SELL' && effectiveHeld > 0 && recShares > 0);
      const portfolioPct =
        recToman > 0 ? Number(((recToman / vaultTotal) * 100).toFixed(2)) : 0;

      const metricParts: string[] = [`T=${sig.thermometer.toFixed(0)}`];
      if (sig.silverGsrZScore !== null && sig.silverGsrZScore !== undefined) {
        metricParts.push(
          `GSR Z=${sig.silverGsrZScore >= 0 ? '+' : ''}${sig.silverGsrZScore.toFixed(1)}`
        );
      } else if (sig.isLaggingGoldSma90) {
        metricParts.push('Lag Gold');
      }
      if (Number.isFinite(sig.navDiscountPct) && Math.abs(sig.navDiscountPct) >= 0.3) {
        metricParts.push(
          `NAV ${sig.navDiscountPct >= 0 ? '+' : ''}${sig.navDiscountPct.toFixed(1)}%`
        );
      }
      metricParts.push(`BPR ${sig.bpr3d.toFixed(2)}`);

      rows.push({
        rowKey: `core-${sig.symbol}`,
        layer: 'CORE_V32',
        moduleId: sig.symbol,
        moduleNameFa: coreClusterTitleFa(sig),
        layerLabelFa: 'هسته V32.0',
        symbol: sig.symbol,
        isOn: sig.enabledByCheckbox || effectiveHeld > 0,
        actionable,
        action,
        heldShares: effectiveHeld,
        score: Math.round(sig.unifiedScore ?? sig.confidencePct ?? 0),
        recommendedToman: recToman,
        recommendedShares: recShares,
        portfolioPct,
        priorityRank: null,
        priceToman: px,
        commandFa:
          sig.silverNavSwitchTarget && effectiveHeld > 0
            ? `تبدیل همگن نقره «${sig.symbol}» به «${sig.silverNavSwitchTarget}»`
            : sig.commandFa,
        rationaleFa: sig.rationaleFa,
        metricValueText: metricParts.join(' · '),
        fundingRuleFa: isBuy
          ? 'ورود ۳ پله‌ای (۳۳٪ / ۳۳٪ / ۳۴٪) از نقد آزاد پیپر'
          : 'خروج پله‌ای یا کامل و ثبت در سابقه معاملات',
        isLiveQuotePrice: isLive,
      });
    }
  }

  // --- LAYER B: 4 Arbitrage & Rights Strategies ---
  const signalById = {} as Record<string, AcademicLiveSignal>;
  for (const s of academicLiveSignals.allSignals) signalById[s.strategyId] = s;
  const pillarById = {} as Record<string, FourPillarLiveSignal>;
  for (const p of academicLiveSignals.allPillarSignals) pillarById[p.pillarId] = p;
  const rankedByModuleId = new Map<string, RankedUnifiedSignalItem>();
  for (const item of academicLiveSignals.rankedUnifiedQueue) {
    rankedByModuleId.set(item.moduleId, item);
  }

  for (const id of ALL_ACADEMIC_STRATEGY_IDS) {
    const meta = ACADEMIC_STRATEGY_META[id];
    const isOn = academicOverlayConfig.enabled && academicOverlayConfig.strategies[id];
    const sig = signalById[id];
    const contrib = unifiedAcademicOverlay.strategyContributions.find((c) => c.id === id);
    const ranked = rankedByModuleId.get(id);
    const sym = ranked?.symbol ?? sig?.symbol ?? '—';
    const paperHeld = sym !== '—' ? Math.max(0, Math.floor(paperPositions[sym]?.shares ?? 0)) : 0;
    const heldShares = Math.max(
      paperHeld,
      Math.max(0, Math.floor(ranked?.heldShares ?? sig?.heldShares ?? 0))
    );
    const rawAction = ranked?.action ?? (isOn && sig ? sig.action : 'HOLD');
    const action: 'BUY' | 'SELL' | 'HOLD' =
      rawAction === 'SELL' && heldShares <= 0 ? 'HOLD' : rawAction;
    const actionable = Boolean(
      isOn &&
        sym !== '—' &&
        ranked &&
        (action === 'BUY' || (action === 'SELL' && heldShares > 0))
    );
    const { px, isLive } = resolvePrice(sym, ranked?.priceToman ?? sig?.priceToman ?? 0);
    const recToman = actionable ? (ranked?.recommendedToman ?? sig?.recommendedToman ?? 0) : 0;
    const recShares = actionable
      ? action === 'SELL'
        ? Math.min(heldShares, ranked?.recommendedShares ?? sig?.recommendedShares ?? 0)
        : (ranked?.recommendedShares ?? sig?.recommendedShares ?? 0)
      : 0;
    const fallbackTranche = computeTrancheExecutionPlan({
      recommendedToman: recToman,
      totalVaultToman: vaultTotal,
      hasMicroVeto: sig ? academicLiveSignals.microstructureVetoSymbols.includes(sig.symbol) : false,
      hmmStressThrottleActive: academicLiveSignals.hmmStressThrottleActive,
    });

    rows.push({
      rowKey: id,
      layer: 'ACADEMIC_70B',
      moduleId: id,
      moduleNameFa: meta.shortLabelFa,
      layerLabelFa: 'آربیتراژ',
      symbol: sym,
      isOn,
      actionable,
      action,
      heldShares,
      score: ranked?.priorityScore ?? contrib?.priorityScore ?? sig?.priorityScore ?? 50,
      recommendedToman: recToman,
      recommendedShares: recShares,
      portfolioPct: actionable ? (ranked?.portfolioPct ?? fallbackTranche.portfolioPct) : 0,
      priorityRank: null,
      priceToman: px,
      commandFa: ranked?.commandFa ?? sig?.commandFa ?? meta.descriptionFa,
      rationaleFa: ranked?.rationaleFa ?? sig?.rationaleFa ?? meta.descriptionFa,
      metricValueText: ranked?.metricValueText ?? sig?.metricValueText ?? '—',
      fundingRuleFa:
        ranked?.fundingRuleFa ?? sig?.fundingRuleFa ?? 'تأمین از اسلیو تاکتیکی',
      isLiveQuotePrice: isLive,
    });
  }

  // --- LAYER C: 4 Modern Quant Pillars ---
  for (const id of ALL_FOUR_PILLAR_IDS) {
    const meta = FOUR_PILLAR_META[id];
    const isOn = academicOverlayConfig.fourPillarsEnabled && academicOverlayConfig.pillars[id];
    const sig = pillarById[id];
    const ranked = rankedByModuleId.get(id);
    const sym = ranked?.symbol ?? sig?.symbol ?? '—';
    const paperHeld = sym !== '—' ? Math.max(0, Math.floor(paperPositions[sym]?.shares ?? 0)) : 0;
    const heldShares = Math.max(
      paperHeld,
      Math.max(0, Math.floor(ranked?.heldShares ?? sig?.heldShares ?? 0))
    );
    const rawAction = ranked?.action ?? (isOn && sig ? sig.action : 'HOLD');
    const action: 'BUY' | 'SELL' | 'HOLD' =
      rawAction === 'SELL' && heldShares <= 0 ? 'HOLD' : rawAction;
    const actionable = Boolean(
      isOn &&
        sym !== '—' &&
        ranked &&
        (action === 'BUY' || (action === 'SELL' && heldShares > 0))
    );
    const { px, isLive } = resolvePrice(sym, ranked?.priceToman ?? sig?.priceToman ?? 0);
    const recToman = actionable ? (ranked?.recommendedToman ?? sig?.recommendedToman ?? 0) : 0;
    const recShares = actionable
      ? action === 'SELL'
        ? Math.min(heldShares, ranked?.recommendedShares ?? sig?.recommendedShares ?? 0)
        : (ranked?.recommendedShares ?? sig?.recommendedShares ?? 0)
      : 0;
    const fallbackTranche = computeTrancheExecutionPlan({
      recommendedToman: recToman,
      totalVaultToman: vaultTotal,
      hasMicroVeto: Boolean(sig?.vetoActive),
      hmmStressThrottleActive: academicLiveSignals.hmmStressThrottleActive,
    });

    rows.push({
      rowKey: id,
      layer: 'FOUR_PILLAR',
      moduleId: id,
      moduleNameFa: meta.shortLabelFa,
      layerLabelFa: 'موتور ۴ رکن',
      symbol: sym,
      isOn,
      actionable,
      action,
      heldShares,
      score: ranked?.priorityScore ?? (sig?.confidencePct ?? 60),
      recommendedToman: recToman,
      recommendedShares: recShares,
      portfolioPct: actionable ? (ranked?.portfolioPct ?? fallbackTranche.portfolioPct) : 0,
      priorityRank: null,
      priceToman: px,
      commandFa: ranked?.commandFa ?? sig?.commandFa ?? meta.descriptionFa,
      rationaleFa: ranked?.rationaleFa ?? sig?.rationaleFa ?? meta.descriptionFa,
      metricValueText: ranked?.metricValueText ?? sig?.metricValueText ?? '—',
      fundingRuleFa:
        ranked?.fundingRuleFa ?? sig?.fundingRuleFa ?? 'فیلتر علّی ۴ رکن',
      isLiveQuotePrice: isLive,
    });
  }

  // --- LAYER D: Any extra actionable legacy signals not already present ---
  const coveredSymbols = new Set(
    rows.filter((r) => r.actionable && r.symbol !== '—').map((r) => r.symbol)
  );
  for (const extra of extraLegacySignals) {
    if (!extra.symbol || extra.symbol === '—' || coveredSymbols.has(extra.symbol)) continue;
    const { px, isLive } = resolvePrice(extra.symbol, 0);
    const paperHeld = Math.max(0, Math.floor(paperPositions[extra.symbol]?.shares ?? 0));
    if (extra.side === 'SELL' && paperHeld <= 0) continue;
    const recShares =
      extra.suggestedShares && extra.suggestedShares > 0
        ? Math.round(extra.suggestedShares)
        : px > 0
          ? Math.max(1, Math.floor((paperEquityToman * 0.1) / px))
          : 0;
    const recToman = px > 0 ? Math.round(recShares * px) : 0;

    rows.push({
      rowKey: `extra-${extra.id}`,
      layer: 'CORE_V32' as ArbiterLayer,
      moduleId: extra.id,
      moduleNameFa: extra.labelFa || `سیگنال ${extra.symbol}`,
      layerLabelFa: 'سیگنال زنده',
      symbol: extra.symbol,
      isOn: true,
      actionable: true,
      action: extra.side,
      heldShares: paperHeld,
      score: 55,
      recommendedToman: recToman,
      recommendedShares: recShares,
      portfolioPct: paperEquityToman > 0 ? Number(((recToman / paperEquityToman) * 100).toFixed(1)) : 10,
      priorityRank: null,
      priceToman: px,
      commandFa: extra.labelFa || `${extra.side === 'BUY' ? 'خرید' : 'فروش'} ${extra.symbol}`,
      rationaleFa: extra.reasonFa || 'سیگنال فعال موتور معاملاتی',
      metricValueText: 'سیگنال زنده استراتژی',
      fundingRuleFa: 'ورود پله‌ای با کنترل نقدینگی',
      isLiveQuotePrice: isLive,
    });
  }

  // Run the exact same cross-engine arbitration as Live Signals Command Center
  const arbitrated = arbitrateCrossEngineSignals(rows);

  // Return ALL actionable WINNER signals (Priority 1, Priority 2, Priority 3, ...) WITHOUT truncation!
  const winners = arbitrated.filter(
    (r) =>
      r.resolutionStatus === 'WINNER' &&
      r.symbol &&
      r.symbol !== '—' &&
      (r.action === 'BUY' || r.action === 'SELL')
  );

  return winners.map((r) => {
    const plan = computeThreeTrancheAllocation({
      totalToman: r.recommendedToman,
      priceToman: r.priceToman,
      paperEquityToman,
      portfolioPct: r.portfolioPct,
      spendableCashToman: paperSpendableCashToman,
    });

    return {
      ...r,
      id: `live-p${r.priorityRank ?? 0}-${r.rowKey}-${r.action}`,
      priorityLabelFa: formatPriorityLabelFa(r.priorityRank),
      trancheSplitsPct: plan.splits,
      trancheAmountsToman: plan.amounts,
      trancheShares: plan.shares,
    };
  });
}

/**
 * Resolves the exact visual & interactive state of a UnifiedPaperSignal for the active Paper Account:
 * - Shows unmistakably which tranches (1, 2, 3) have already been bought
 * - Hides the buy button for already-purchased tranches (or when all 3 are complete / locked / in cooldown)
 * - Prevents accidental duplicate clicks
 * - Enforces post-sell partial lock & full-exit cooldown with transparent Persian status
 */
export function resolveSignalTrancheView(params: {
  signal: UnifiedPaperSignal;
  trancheState?: PaperSignalTrancheState;
  paperHeldShares: number;
  paperLotsCount: number;
  currentIsoDate: string;
  spendableCashToman: number;
}): ResolvedSignalTrancheView {
  const {
    signal,
    trancheState,
    paperHeldShares,
    paperLotsCount,
    currentIsoDate,
    spendableCashToman,
  } = params;

  const side: 'BUY' | 'SELL' = signal.action === 'SELL' ? 'SELL' : 'BUY';

  // SELL signal resolution
  if (side === 'SELL') {
    const alreadySoldThisSignal = Boolean(
      trancheState?.executedSignalIds?.includes(signal.id)
    );
    if (paperHeldShares <= 0) {
      return {
        symbol: signal.symbol,
        side: 'SELL',
        cycleStatus: trancheState?.cycleStatus ?? 'POST_FULL_EXIT_COOLDOWN',
        tranchesCompleted: 0,
        nextTrancheNumber: null,
        canExecuteNow: false,
        isAlreadyExecuted: alreadySoldThisSignal,
        canManualReset: false,
        paperHeldShares: 0,
        nextActionShares: 0,
        nextActionToman: 0,
        statusBadgeFa: alreadySoldThisSignal
          ? 'فروش ثبت شد ✓ (خروج کامل)'
          : 'موجودی این نماد در حساب پیپر صفر است',
        statusTone: alreadySoldThisSignal ? 'emerald' : 'slate',
        helperNoteFa: alreadySoldThisSignal
          ? 'این سیگنال فروش قبلاً اجرا شده و دکمه آن برای جلوگیری از تکرار حذف شده است.'
          : 'این سیگنال مربوط به سبد اصلی است و در حساب پیپر فعلی سهمی از این نماد ندارید.',
        executedTranches: trancheState?.executedTranches ?? [],
      };
    }

    if (alreadySoldThisSignal) {
      return {
        symbol: signal.symbol,
        side: 'SELL',
        cycleStatus: trancheState?.cycleStatus ?? 'POST_PARTIAL_SELL_LOCKED',
        tranchesCompleted: trancheState?.tranchesCompleted ?? 0,
        nextTrancheNumber: null,
        canExecuteNow: false,
        isAlreadyExecuted: true,
        canManualReset: true,
        paperHeldShares,
        nextActionShares: 0,
        nextActionToman: 0,
        statusBadgeFa: 'فروش این سیگنال ثبت شد ✓',
        statusTone: 'emerald',
        helperNoteFa:
          'سفارش فروش این سیگنال ثبت شده است و دکمه تکرار برای جلوگیری از فروش مضاعف پنهان شده است.',
        executedTranches: trancheState?.executedTranches ?? [],
      };
    }

    const sellShares = Math.min(
      paperHeldShares,
      signal.recommendedShares > 0 ? signal.recommendedShares : paperHeldShares
    );
    return {
      symbol: signal.symbol,
      side: 'SELL',
      cycleStatus: trancheState?.cycleStatus ?? 'READY_T1',
      tranchesCompleted: trancheState?.tranchesCompleted ?? 0,
      nextTrancheNumber: null,
      canExecuteNow: true,
      isAlreadyExecuted: false,
      canManualReset: false,
      paperHeldShares,
      nextActionShares: sellShares,
      nextActionToman: Math.round(sellShares * signal.priceToman),
      statusBadgeFa: `آماده فروش (${sellShares.toLocaleString('en-US')} سهم)`,
      statusTone: 'rose',
      helperNoteFa:
        'فروش جزئی چرخه خرید را قفل می‌کند؛ خروج کامل پله‌ها را با دوره کول‌داون ۱۵ روز معاملاتی به پله ۱ ریست می‌کند.',
      executedTranches: trancheState?.executedTranches ?? [],
    };
  }

  // BUY signal resolution
  // Infer completed tranches if account already holds shares from before trancheState existed
  const inferredCompleted =
    trancheState !== undefined
      ? trancheState.tranchesCompleted
      : paperHeldShares > 0
        ? (Math.min(3, Math.max(1, paperLotsCount || 1)) as 1 | 2 | 3)
        : 0;

  const rawCycleStatus: TrancheCycleStatus =
    trancheState?.cycleStatus ??
    (inferredCompleted >= 3
      ? 'ALL_3_COMPLETED'
      : inferredCompleted === 2
        ? 'READY_T3'
        : inferredCompleted === 1
          ? 'READY_T2'
          : 'READY_T1');

  const executedTranches = trancheState?.executedTranches ?? [];

  // Case 1: Post-Full-Exit Cooldown
  if (rawCycleStatus === 'POST_FULL_EXIT_COOLDOWN') {
    const cooldownEnd = trancheState?.cooldownUntilDate;
    const stillCooling = Boolean(cooldownEnd && currentIsoDate < cooldownEnd);
    if (stillCooling) {
      return {
        symbol: signal.symbol,
        side: 'BUY',
        cycleStatus: 'POST_FULL_EXIT_COOLDOWN',
        tranchesCompleted: 0,
        nextTrancheNumber: null,
        canExecuteNow: false,
        isAlreadyExecuted: false,
        canManualReset: true,
        paperHeldShares,
        nextActionShares: 0,
        nextActionToman: 0,
        statusBadgeFa: `خروج کامل · کول‌داون تا ${trancheState?.cooldownUntilJDate ?? cooldownEnd}`,
        statusTone: 'amber',
        helperNoteFa:
          trancheState?.statusNoteFa ??
          'پس از خروج کامل، پله‌ها به پله ۱ ریست شده و نماد در دوره انتظار (کول‌داون) است. در صورت تمایل می‌توانید چرخه را دستی بازگشایی کنید.',
        executedTranches: [],
        cooldownUntilJDate: trancheState?.cooldownUntilJDate,
      };
    }
    // Cooldown elapsed automatically -> open Tranche 1!
    const t1Shares = computeAffordableTrancheShares(
      signal.trancheShares[0],
      signal.trancheAmountsToman[0],
      signal.priceToman,
      spendableCashToman
    );
    return {
      symbol: signal.symbol,
      side: 'BUY',
      cycleStatus: 'READY_T1',
      tranchesCompleted: 0,
      nextTrancheNumber: 1,
      canExecuteNow: t1Shares > 0,
      isAlreadyExecuted: false,
      canManualReset: false,
      paperHeldShares,
      nextActionShares: t1Shares,
      nextActionToman: Math.round(t1Shares * signal.priceToman),
      statusBadgeFa: 'کول‌داون تمام شد · آماده خرید پله ۱',
      statusTone: 'teal',
      helperNoteFa:
        'دوره کول‌داون خروج قبلی به پایان رسید و چرخه خرید جدید از پله ۱ (۳۳٪) باز شده است.',
      executedTranches: [],
    };
  }

  // Case 2: Post-Partial-Sell Lock (e.g., user sold Tranche 2 -> lock re-buying same tranche)
  if (rawCycleStatus === 'POST_PARTIAL_SELL_LOCKED') {
    return {
      symbol: signal.symbol,
      side: 'BUY',
      cycleStatus: 'POST_PARTIAL_SELL_LOCKED',
      tranchesCompleted: inferredCompleted,
      nextTrancheNumber: null,
      canExecuteNow: false,
      isAlreadyExecuted: true,
      canManualReset: true,
      paperHeldShares,
      nextActionShares: 0,
      nextActionToman: 0,
      statusBadgeFa: 'فروش جزئی ثبت شد · قفل خرید مجدد',
      statusTone: 'amber',
      helperNoteFa:
        trancheState?.statusNoteFa ??
        'چون بخشی از موقعیت (مثل پله ۲) فروخته شده، دکمه خرید مجدد قفل شده است تا دچار معامله تکراری نشوید. با دکمه «شروع مجدد چرخه» می‌توانید دوباره از پله ۱ باز کنید.',
      executedTranches,
    };
  }

  // Case 3: All 3 Tranches Completed
  if (inferredCompleted >= 3 || rawCycleStatus === 'ALL_3_COMPLETED') {
    return {
      symbol: signal.symbol,
      side: 'BUY',
      cycleStatus: 'ALL_3_COMPLETED',
      tranchesCompleted: 3,
      nextTrancheNumber: null,
      canExecuteNow: false,
      isAlreadyExecuted: true,
      canManualReset: false,
      paperHeldShares,
      nextActionShares: 0,
      nextActionToman: 0,
      statusBadgeFa: 'هر ۳ پله خریداری شد ✓ (تکمیل موقعیت)',
      statusTone: 'emerald',
      helperNoteFa:
        'سقف ۳ پله این سیگنال خریداری و در حساب ثبت شده است؛ دکمه خرید حذف شد تا خرید تکراری انجام نشود.',
      executedTranches,
    };
  }

  // Case 4: Active Tranche 1, 2, or 3 ready
  const nextTranche = (inferredCompleted + 1) as 1 | 2 | 3;
  const idx = nextTranche - 1;
  const nextShares = computeAffordableTrancheShares(
    signal.trancheShares[idx],
    signal.trancheAmountsToman[idx],
    signal.priceToman,
    spendableCashToman
  );
  const nextToman = Math.round(nextShares * signal.priceToman);

  const badgeFa =
    inferredCompleted === 0
      ? 'آماده خرید پله ۱ (۳۳٪)'
      : inferredCompleted === 1
        ? 'پله ۱ خریداری شد ✓ · آماده پله ۲ (۳۳٪)'
        : 'پله ۱ و ۲ خریداری شد ✓ · آماده پله ۳ (۳۴٪)';

  const helperFa =
    inferredCompleted === 0
      ? 'با ثبت پله ۱، دکمه پله ۱ حذف شده و وضعیت به «پله ۱ خریداری شد ✓» تغییر می‌کند.'
      : `پله${inferredCompleted === 2 ? '‌های ۱ و ۲' : ' ۱'} با موفقیت ثبت شده و دکمه آن حذف شده است. در صورت تأیید، پله ${nextTranche} را اجرا کنید.`;

  return {
    symbol: signal.symbol,
    side: 'BUY',
    cycleStatus: nextTranche === 1 ? 'READY_T1' : nextTranche === 2 ? 'READY_T2' : 'READY_T3',
    tranchesCompleted: inferredCompleted,
    nextTrancheNumber: nextTranche,
    canExecuteNow: nextShares > 0 && signal.priceToman > 0,
    isAlreadyExecuted: inferredCompleted > 0,
    canManualReset: false,
    paperHeldShares,
    nextActionShares: nextShares,
    nextActionToman: nextToman,
    statusBadgeFa: badgeFa,
    statusTone: inferredCompleted > 0 ? 'emerald' : 'teal',
    helperNoteFa: helperFa,
    executedTranches,
  };
}

function computeAffordableTrancheShares(
  plannedShares: number,
  plannedToman: number,
  priceToman: number,
  spendableCashToman: number
): number {
  if (priceToman <= 0) return 0;
  // Leave ~0.5% margin for buy commission
  const maxAffordableShares = Math.floor((spendableCashToman * 0.994) / priceToman);
  if (maxAffordableShares <= 0) return 0;
  const target =
    plannedShares > 0
      ? plannedShares
      : plannedToman > 0
        ? Math.floor(plannedToman / priceToman)
        : maxAffordableShares;
  const minFloorShares = Math.ceil(505_000 / priceToman);
  const desired = Math.max(target, minFloorShares);
  return Math.max(0, Math.min(desired, maxAffordableShares));
}
