import { PrecomputedMarket } from './backtestEngine';
import { DEFAULT_GOLD_PRICE_TOMAN, tomanToRial } from './persianFormat';
import {
  normalizeVaultState,
  resolveVaultGoldValuesToman,
} from './pmsEngine';
export { resolveVaultGoldValuesToman };
import { REGISTRY_MAP } from './registry';
import {
  AccountingWalletTarget,
  AssetCategory,
  CorporateActionEvent,
  CorporateActionType,
  ExternalCashFlowEvent,
  ExternalCashFlowType,
  ReconciliationPositionDiff,
  ReconciliationSnapshot,
  VaultState,
} from './types';

/**
 * Iran-TSE Institutional Accounting Engine
 * Implements:
 * - Martin Fowler / Modern Treasury Immutable Double-Entry General Ledger (Integer Rial, 100% balanced)
 * - CFA Institute GIPS 2020 Internal Unitization (TWR%) & Daily Cash-Flow MWR / XIRR%
 * - IAS 29 Hyperinflationary Triple-Numeraire Accounting (Toman / Gold Units / CPI Real Purchasing Power)
 * - Iran TSE / CSDI Corporate Actions (4-month DPS Receivables, Locked Bonus Shares, 100-Toman Rights Issues)
 * - IBOR / ABOR Broker Reconciliation with Audit Trail & Commission Rebate Accounting
 */

export type LedgerAccountCode =
  | '1010' // نقد آزاد و صندوق درآمد ثابت
  | '1020' // ذخیره پلکانی (Locked Reserve)
  | '1030' // سپر و پارک طلا
  | '1040' // سرمایه‌گذاری در اوراق و صندوق‌های باز (بهای تمام‌شده)
  | '1050' // مطالبات تسویه کارگزاری (T+1 / T+2)
  | '1060' // سود نقدی مجمع دریافتنی (DPS Receivables)
  | '1070' // قلک مستمری (Safe Skim Vault)
  | '3010' // سرمایه اولیه و واریز/برداشت خالص مالک
  | '4010' // سود تحقق‌یافته، بهره درآمد ثابت و سود مجامع
  | '5010' // هزینه کارمزد کارگزاری و بورس
  | '5020' // مالیات مقطوع فروش سهام (۰.۵٪ بورس ایران)
  | '5030'; // تعدیلات مغایرت‌گیری کارگزاری

export interface LedgerAccountMeta {
  code: LedgerAccountCode;
  nameFa: string;
  normalSide: 'DEBIT' | 'CREDIT';
  categoryFa: 'دارایی' | 'حقوق مالکانه' | 'درآمد' | 'هزینه';
}

export const IRAN_CHART_OF_ACCOUNTS: Record<LedgerAccountCode, LedgerAccountMeta> = {
  '1010': {
    code: '1010',
    nameFa: 'نقد آزاد و صندوق درآمد ثابت',
    normalSide: 'DEBIT',
    categoryFa: 'دارایی',
  },
  '1020': {
    code: '1020',
    nameFa: 'ذخیره پلکانی (پله ۲ و ۳)',
    normalSide: 'DEBIT',
    categoryFa: 'دارایی',
  },
  '1030': {
    code: '1030',
    nameFa: 'سپر و پارک صندوق طلا',
    normalSide: 'DEBIT',
    categoryFa: 'دارایی',
  },
  '1040': {
    code: '1040',
    nameFa: 'اوراق و صندوق‌های باز (بهای تمام‌شده)',
    normalSide: 'DEBIT',
    categoryFa: 'دارایی',
  },
  '1050': {
    code: '1050',
    nameFa: 'مطالبات تسویه کارگزاری (T+1 / T+2)',
    normalSide: 'DEBIT',
    categoryFa: 'دارایی',
  },
  '1060': {
    code: '1060',
    nameFa: 'سود نقدی مجمع دریافتنی (DPS)',
    normalSide: 'DEBIT',
    categoryFa: 'دارایی',
  },
  '1070': {
    code: '1070',
    nameFa: 'قلک مستمری (Safe Skim)',
    normalSide: 'DEBIT',
    categoryFa: 'دارایی',
  },
  '3010': {
    code: '3010',
    nameFa: 'سرمایه و واریز/برداشت خالص مالک',
    normalSide: 'CREDIT',
    categoryFa: 'حقوق مالکانه',
  },
  '4010': {
    code: '4010',
    nameFa: 'سود تحقق‌یافته، بهره ۳۶۵ روزه و مجامع',
    normalSide: 'CREDIT',
    categoryFa: 'درآمد',
  },
  '5010': {
    code: '5010',
    nameFa: 'هزینه کارمزد کارگزاری و اسلیپیج',
    normalSide: 'DEBIT',
    categoryFa: 'هزینه',
  },
  '5020': {
    code: '5020',
    nameFa: 'مالیات مقطوع فروش سهام (۰.۵٪ ایران)',
    normalSide: 'DEBIT',
    categoryFa: 'هزینه',
  },
  '5030': {
    code: '5030',
    nameFa: 'تعدیلات مغایرت‌گیری با کارگزاری',
    normalSide: 'DEBIT',
    categoryFa: 'هزینه',
  },
};

export interface JournalPostingLine {
  accountCode: LedgerAccountCode;
  accountNameFa: string;
  debitRial: number;
  creditRial: number;
}

export interface JournalEntry {
  id: string;
  date: string;
  jDate: string;
  eventType:
    | 'OPENING_CAPITAL'
    | 'TRADE_BUY'
    | 'TRADE_SELL'
    | 'SETTLEMENT_COMPLETE'
    | 'EXTERNAL_FLOW'
    | 'FIXED_INCOME_ACCRUAL'
    | 'CORPORATE_ACTION'
    | 'RECONCILIATION';
  symbol?: string;
  descriptionFa: string;
  lines: JournalPostingLine[];
  totalDebitRial: number;
  totalCreditRial: number;
  isBalanced: boolean;
}

export interface TrialBalanceRow {
  accountCode: LedgerAccountCode;
  accountNameFa: string;
  categoryFa: LedgerAccountMeta['categoryFa'];
  totalDebitRial: number;
  totalCreditRial: number;
  netBalanceRial: number; // Debit - Credit for DEBIT-normal, Credit - Debit for CREDIT-normal
}

export interface DoubleEntryLedgerReport {
  entries: JournalEntry[];
  trialBalance: TrialBalanceRow[];
  totalDebitsRial: number;
  totalCreditsRial: number;
  isBalanced: boolean;
  imbalanceRial: number;
  entryCount: number;
}

export interface GipsTripleNumeraireSummary {
  /** Current total NAV (marked to market including DPS receivables & pending settlements) */
  totalNavToman: number;
  totalNavRial: number;
  /** Net invested capital (initial + deposits - withdrawals - pension payouts) */
  netInvestedCapitalToman: number;
  /** Total nominal profit/loss in Toman */
  totalNominalPnlToman: number;
  /** Internal Unitization GIPS 2020 Time-Weighted Return (immune to deposits/withdrawals) */
  twrPct: number;
  unitPriceNowToman: number;
  initialUnitPriceToman: number;
  unitsOutstanding: number;
  /** Money-Weighted Return / XIRR annualized % */
  mwrXirrAnnualPct: number;
  /** Simple cumulative return on net invested capital */
  simpleNetReturnPct: number;
  /** IAS 29 Iran Triple-Numeraire */
  goldPriceNowToman: number;
  goldPriceStartToman: number;
  initialGoldUnitsEquiv: number;
  currentGoldUnitsEquiv: number;
  goldReturnPct: number;
  goldAlphaPct: number; // TWR% - Gold Benchmark Return%
  cpiInflationPct: number;
  realPurchasingPowerReturnPct: number; // ((1 + TWR) / (1 + CPI)) - 1
  cashWeightPct: number;
  estimatedAnnualCashInflationDragToman: number;
  /** Iran-Specific Cost, Tax & Safe-Skim Breakdown */
  totalCommissionToman: number;
  totalSellTax05PctToman: number;
  estimatedRebateSavedToman: number;
  brokerDiscountPct: number;
  totalImplementationShortfallToman: number;
  safeSkimVaultToman: number;
  pendingDpsReceivablesToman: number;
  lockedBonusSharesCount: number;
  lockedBonusSharesValueToman: number;
  /** Number of external cash flows recorded */
  externalFlowsCount: number;
  totalDepositsToman: number;
  totalWithdrawalsToman: number;
}

/**
 * Helper: latest market price for a symbol from real uploaded market context
 */
export function getLatestMarketPrice(
  ctx: PrecomputedMarket,
  symbol: string,
  fallbackPrice: number = 0
): number {
  const bars = ctx.datasets[symbol];
  if (bars && bars.length > 0) {
    for (let i = bars.length - 1; i >= 0; i--) {
      const p = bars[i]?.adjFinal ?? bars[i]?.close ?? 0;
      if (Number.isFinite(p) && p > 0) return p;
    }
  }
  return fallbackPrice;
}

export function getGoldStartAndLatestPrices(ctx: PrecomputedMarket): {
  startGoldPrice: number;
  latestGoldPrice: number;
  goldSymbol: string;
} {
  const goldSym = ctx.goldBenchmarkSymbol ?? ctx.loadedGoldEtfs?.[0] ?? 'عیار';
  const bars =
    ctx.datasets[goldSym] ??
    ctx.datasets['عیار'] ??
    ctx.datasets['لوتوس'];

  let startGoldPrice = DEFAULT_GOLD_PRICE_TOMAN;
  let latestGoldPrice = DEFAULT_GOLD_PRICE_TOMAN;

  if (bars && bars.length > 0) {
    for (let i = 0; i < bars.length; i++) {
      const p = bars[i]?.adjFinal ?? 0;
      if (Number.isFinite(p) && p > 0) {
        startGoldPrice = p;
        break;
      }
    }
    for (let i = bars.length - 1; i >= 0; i--) {
      const p = bars[i]?.adjFinal ?? 0;
      if (Number.isFinite(p) && p > 0) {
        latestGoldPrice = p;
        break;
      }
    }
  }
  return { startGoldPrice, latestGoldPrice, goldSymbol: goldSym };
}

/**
 * Returns pending (locked, not-yet-sellable in CSDI) bonus shares per symbol
 */
export function getLockedBonusSharesBySymbol(vault: VaultState): Record<string, number> {
  const normalized = normalizeVaultState(vault);
  const out: Record<string, number> = {};
  for (const ca of normalized.corporateActions ?? []) {
    if (ca.type === 'BONUS_SHARES' && ca.status === 'PENDING' && (ca.bonusShares ?? 0) > 0) {
      out[ca.symbol] = (out[ca.symbol] ?? 0) + Math.round(ca.bonusShares ?? 0);
    }
  }
  return out;
}

/**
 * Computes live Total Mark-to-Market NAV in Toman (including pending T+1/T+2 settlements,
 * DPS receivables, locked bonus shares marked at market price, and all 4 firewall accounts).
 */
export function computeVaultTotalNavToman(
  vault: VaultState,
  ctx: PrecomputedMarket
): {
  totalNavToman: number;
  openHoldingsValueToman: number;
  lockedBonusValueToman: number;
  pendingSettlementsToman: number;
  pendingDpsToman: number;
  totalGoldToman: number;
} {
  const normalized = normalizeVaultState(vault);
  const { latestGoldPrice } = getGoldStartAndLatestPrices(ctx);

  const { totalGoldToman } = resolveVaultGoldValuesToman(normalized, latestGoldPrice);

  let openHoldingsValueToman = 0;
  for (const pos of Object.values(normalized.positions)) {
    if (pos.shares <= 0) continue;
    const mktPrice = getLatestMarketPrice(ctx, pos.symbol, pos.avgCost);
    openHoldingsValueToman += pos.shares * mktPrice;
  }

  const lockedBonusBySym = getLockedBonusSharesBySymbol(normalized);
  let lockedBonusValueToman = 0;
  for (const [sym, bonusQty] of Object.entries(lockedBonusBySym)) {
    const pos = normalized.positions[sym];
    const mktPrice = getLatestMarketPrice(ctx, sym, pos?.avgCost ?? 0);
    lockedBonusValueToman += bonusQty * mktPrice;
  }

  const pendingSettlementsToman = (normalized.pendingSettlements ?? [])
    .filter((s) => s.status === 'PENDING_T1')
    .reduce(
      (acc, s) => acc + Math.max(0, s.netToReallocate) + Math.max(0, s.skimAmount),
      0
    );

  // Combine legacy dpsReceivables and new pending corporate-action DPS receivables (avoid double count by checking IDs)
  const pendingCaDpsToman = (normalized.corporateActions ?? [])
    .filter((ca) => ca.type === 'DPS_DECLARED' && ca.status === 'PENDING')
    .reduce((acc, ca) => acc + Math.max(0, ca.expectedCashToman ?? 0), 0);

  const legacyDpsToman = (normalized.dpsReceivables ?? []).reduce(
    (acc, d) => acc + Math.max(0, d.amount),
    0
  );

  const pendingDpsToman = pendingCaDpsToman + legacyDpsToman;

  const totalNavToman =
    normalized.freeCash +
    normalized.lockedTrancheReserve +
    normalized.safeSkimVault +
    totalGoldToman +
    openHoldingsValueToman +
    lockedBonusValueToman +
    pendingSettlementsToman +
    pendingDpsToman;

  return {
    totalNavToman,
    openHoldingsValueToman,
    lockedBonusValueToman,
    pendingSettlementsToman,
    pendingDpsToman,
    totalGoldToman,
  };
}

/**
 * Estimates Iran TSE sell tax (0.5% flat transfer tax on equities, 0% on ETFs)
 * and broker commission with optional Iranian broker commission rebate (0..30%).
 */
export function splitIranFeeAndTax(params: {
  grossAmountToman: number;
  feeAndSlippageToman: number;
  side: 'BUY' | 'SELL';
  category: AssetCategory;
  brokerDiscountPct?: number;
}): {
  taxToman: number;
  commissionToman: number;
  rebateSavedToman: number;
} {
  const { grossAmountToman, feeAndSlippageToman, side, category, brokerDiscountPct = 0 } =
    params;
  const totalFee = Math.max(0, feeAndSlippageToman);
  // Iran TSE: 0.5% flat sell transfer tax applies to common stocks (STOCK); ETFs are tax-exempt or minimal
  const statutoryTax =
    side === 'SELL' && category === 'STOCK' ? Math.min(totalFee, grossAmountToman * 0.005) : 0;
  const rawCommission = Math.max(0, totalFee - statutoryTax);
  const clampedRebatePct = Math.min(30, Math.max(0, brokerDiscountPct));
  // In Iran TSE, broker fee is roughly 65% of non-tax trading fees (rest is SEO/TSE/CSDI)
  const brokerPortion = rawCommission * 0.65;
  const rebateSavedToman = brokerPortion * (clampedRebatePct / 100);
  return {
    taxToman: statutoryTax,
    commissionToman: Math.max(0, rawCommission - rebateSavedToman),
    rebateSavedToman,
  };
}

/**
 * Record an external cash flow (Deposit / Withdrawal / Pension Payout) using
 * GIPS 2020 Internal Unitization so TWR% and Sharpe Ratio are NEVER corrupted.
 */
export function recordExternalCashFlow(
  vault: VaultState,
  ctx: PrecomputedMarket,
  params: {
    type: ExternalCashFlowType;
    amountToman: number;
    walletTarget: AccountingWalletTarget;
    date: string;
    jDate: string;
    noteFa?: string;
    brokerTag?: string;
    importFingerprint?: string;
  }
): { vault: VaultState; event?: ExternalCashFlowEvent; error?: string } {
  const normalized = normalizeVaultState(vault);
  const amount = Math.round(params.amountToman);
  if (!Number.isFinite(amount) || amount <= 0) {
    return { vault: normalized, error: 'مبلغ واریز یا برداشت باید عددی بزرگ‌تر از صفر باشد.' };
  }

  const navSnapshot = computeVaultTotalNavToman(normalized, ctx);
  const navBefore = Math.max(1, navSnapshot.totalNavToman);
  const unitLedger = normalized.unitLedger!;
  const unitPrice =
    unitLedger.unitsOutstanding > 0
      ? navBefore / unitLedger.unitsOutstanding
      : unitLedger.initialUnitPriceToman;

  const { latestGoldPrice } = getGoldStartAndLatestPrices(ctx);
  const safeGoldPrice = latestGoldPrice > 0 ? latestGoldPrice : DEFAULT_GOLD_PRICE_TOMAN;

  let nextFreeCash = normalized.freeCash;
  let nextGoldParkValue = normalized.goldParkValue ?? 0;
  let nextGoldParkUnits = normalized.goldParkUnits ?? 0;
  let nextGoldShieldValue = normalized.goldShieldValue;
  let nextGoldShieldUnits = normalized.goldShieldUnits;
  let nextSafeSkimVault = normalized.safeSkimVault;
  let nextTotalPensionWithdrawn = normalized.totalPensionWithdrawn;

  if (params.type === 'DEPOSIT') {
    if (params.walletTarget === 'FREE_CASH') {
      nextFreeCash += amount;
    } else if (params.walletTarget === 'GOLD_PARK') {
      nextGoldParkValue += amount;
      nextGoldParkUnits += amount / safeGoldPrice;
    } else if (params.walletTarget === 'GOLD_SHIELD') {
      nextGoldShieldValue += amount;
      nextGoldShieldUnits += amount / safeGoldPrice;
    } else if (params.walletTarget === 'SAFE_SKIM') {
      nextSafeSkimVault += amount;
    }
  } else {
    // WITHDRAWAL or PENSION_PAYOUT
    const walletTarget: AccountingWalletTarget =
      params.type === 'PENSION_PAYOUT' ? 'SAFE_SKIM' : params.walletTarget;
    if (walletTarget === 'FREE_CASH') {
      if (amount > nextFreeCash + 1) {
        return {
          vault: normalized,
          error: 'موجودی نقد آزاد (درآمد ثابت) برای این مبلغ برداشت کافی نیست.',
        };
      }
      nextFreeCash = Math.max(0, nextFreeCash - amount);
    } else if (walletTarget === 'GOLD_PARK') {
      const currentGoldPark =
        nextGoldParkUnits > 0 ? nextGoldParkUnits * safeGoldPrice : nextGoldParkValue;
      if (amount > currentGoldPark + 1) {
        return {
          vault: normalized,
          error: 'موجودی پارک طلا برای این مبلغ برداشت کافی نیست.',
        };
      }
      nextGoldParkValue = Math.max(0, currentGoldPark - amount);
      nextGoldParkUnits = nextGoldParkValue / safeGoldPrice;
    } else if (walletTarget === 'GOLD_SHIELD') {
      const currentShield =
        nextGoldShieldUnits > 0 ? nextGoldShieldUnits * safeGoldPrice : nextGoldShieldValue;
      if (amount > currentShield + 1) {
        return {
          vault: normalized,
          error: 'موجودی سپر طلا برای این مبلغ برداشت کافی نیست.',
        };
      }
      nextGoldShieldValue = Math.max(0, currentShield - amount);
      nextGoldShieldUnits = nextGoldShieldValue / safeGoldPrice;
    } else if (walletTarget === 'SAFE_SKIM') {
      if (amount > nextSafeSkimVault + 1) {
        return {
          vault: normalized,
          error: 'موجودی قلک مستمری (Safe Skim) برای این مبلغ برداشت کافی نیست.',
        };
      }
      nextSafeSkimVault = Math.max(0, nextSafeSkimVault - amount);
      if (params.type === 'PENSION_PAYOUT') {
        nextTotalPensionWithdrawn += amount;
      }
    }
  }

  const signedFlow = params.type === 'DEPOSIT' ? amount : -amount;
  const unitsDelta = unitPrice > 0 ? signedFlow / unitPrice : 0;
  const nextUnitsOutstanding = Math.max(0.0001, unitLedger.unitsOutstanding + unitsDelta);

  const effectiveTarget: AccountingWalletTarget =
    params.type === 'PENSION_PAYOUT' ? 'SAFE_SKIM' : params.walletTarget;

  const event: ExternalCashFlowEvent = {
    id: `CF-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    date: params.date,
    jDate: params.jDate,
    type: params.type,
    amountToman: amount,
    walletTarget: effectiveTarget,
    navBeforeToman: navBefore,
    unitPriceAtFlowToman: unitPrice,
    unitsDelta,
    noteFa:
      params.noteFa?.trim() ||
      (params.type === 'DEPOSIT'
        ? 'واریز سرمایه جدید (صدور واحد NAV بدون خطای TWR)'
        : params.type === 'PENSION_PAYOUT'
        ? 'برداشت مستمری ماهانه از قلک Safe Skim'
        : 'برداشت سرمایه از حساب کارگزاری (ابطال واحد NAV)'),
    brokerTag: params.brokerTag || normalized.defaultBrokerTag,
    importFingerprint: params.importFingerprint,
  };

  const updatedVault: VaultState = {
    ...normalized,
    freeCash: nextFreeCash,
    goldParkValue: nextGoldParkValue,
    goldParkUnits: nextGoldParkUnits,
    goldShieldValue: nextGoldShieldValue,
    goldShieldUnits: nextGoldShieldUnits,
    safeSkimVault: nextSafeSkimVault,
    totalPensionWithdrawn: nextTotalPensionWithdrawn,
    externalCashFlows: [event, ...(normalized.externalCashFlows ?? [])],
    unitLedger: {
      ...unitLedger,
      unitsOutstanding: nextUnitsOutstanding,
      lastUpdatedDate: params.date,
    },
  };

  return { vault: updatedVault, event };
}

/**
 * Record an Iran TSE Corporate Action:
 * - DPS_DECLARED: Dividend declared at AGM -> booked to DPS Receivables (locked up to 4 months in Iran)
 * - BONUS_SHARES: Capital increase from retained earnings -> locked until CSDI registration (IFRS 9 avg-cost dilution upon settle)
 * - RIGHTS_ISSUE_SELL: Selling preemptive rights -> cash proceeds credited to Free Cash upon settle (or immediately if settled)
 * - RIGHTS_ISSUE_EXERCISE: Exercising rights at 100 Toman (1,000 Rial) nominal per share -> debits Free Cash and adds locked shares until settle
 */
export function recordCorporateAction(
  vault: VaultState,
  params: {
    symbol: string;
    type: CorporateActionType;
    date: string;
    jDate: string;
    dpsPerShareToman?: number;
    bonusPct?: number;
    rightsShares?: number;
    rightsCashAmountToman?: number;
    rightsNominalCostPerShareToman?: number;
    noteFa?: string;
  }
): { vault: VaultState; action?: CorporateActionEvent; error?: string } {
  const normalized = normalizeVaultState(vault);
  const pos = normalized.positions[params.symbol];
  const baseShares = pos?.shares ?? 0;

  if (baseShares <= 0 && params.type !== 'RIGHTS_ISSUE_SELL') {
    return {
      vault: normalized,
      error: `برای ثبت رویداد شرکتی روی نماد «${params.symbol}» باید پوزیشن باز در سبد داشته باشید.`,
    };
  }

  let expectedCashToman: number | undefined;
  let bonusShares: number | undefined;
  let rightsCashAmountToman: number | undefined;
  let rightsShares: number | undefined;
  let nextFreeCash = normalized.freeCash;
  const nominalCost =
    typeof params.rightsNominalCostPerShareToman === 'number' &&
    params.rightsNominalCostPerShareToman > 0
      ? params.rightsNominalCostPerShareToman
      : 100; // Standard Iran TSE nominal par value: 1,000 Rial = 100 Toman

  if (params.type === 'DPS_DECLARED') {
    const dps = Number(params.dpsPerShareToman ?? 0);
    if (!Number.isFinite(dps) || dps <= 0) {
      return { vault: normalized, error: 'مبلغ سود نقدی هر سهم (تومان) باید بزرگ‌تر از صفر باشد.' };
    }
    expectedCashToman = Math.round(baseShares * dps);
  } else if (params.type === 'BONUS_SHARES') {
    const pct = Number(params.bonusPct ?? 0);
    if (!Number.isFinite(pct) || pct <= 0) {
      return { vault: normalized, error: 'درصد افزایش سرمایه از سهام جایزه باید بزرگ‌تر از صفر باشد.' };
    }
    bonusShares = Math.max(1, Math.floor((baseShares * pct) / 100));
  } else if (params.type === 'RIGHTS_ISSUE_SELL') {
    const proceeds = Math.round(Number(params.rightsCashAmountToman ?? 0));
    if (!Number.isFinite(proceeds) || proceeds <= 0) {
      return { vault: normalized, error: 'مبلغ خالص فروش حق‌تقدم (تومان) باید بزرگ‌تر از صفر باشد.' };
    }
    rightsShares = Math.max(0, Math.round(Number(params.rightsShares ?? 0)));
    rightsCashAmountToman = proceeds;
  } else if (params.type === 'RIGHTS_ISSUE_EXERCISE') {
    const rShares = Math.round(Number(params.rightsShares ?? 0));
    if (!Number.isFinite(rShares) || rShares <= 0) {
      return { vault: normalized, error: 'تعداد حق‌تقدم شرکت‌داده‌شده باید بزرگ‌تر از صفر باشد.' };
    }
    const totalNominalCost = Math.round(rShares * nominalCost);
    if (totalNominalCost > nextFreeCash + 1) {
      return {
        vault: normalized,
        error: `موجودی نقد آزاد برای پرداخت ارزش اسمی حق‌تقدم (${totalNominalCost.toLocaleString('en-US')} تومان) کافی نیست.`,
      };
    }
    nextFreeCash = Math.max(0, nextFreeCash - totalNominalCost);
    rightsShares = rShares;
    rightsCashAmountToman = totalNominalCost;
  }

  const action: CorporateActionEvent = {
    id: `CA-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    date: params.date,
    jDate: params.jDate,
    symbol: params.symbol,
    type: params.type,
    status: 'PENDING',
    dpsPerShareToman: params.type === 'DPS_DECLARED' ? params.dpsPerShareToman : undefined,
    expectedCashToman,
    bonusPct: params.type === 'BONUS_SHARES' ? params.bonusPct : undefined,
    bonusShares,
    rightsShares,
    rightsNominalCostPerShareToman:
      params.type === 'RIGHTS_ISSUE_EXERCISE' ? nominalCost : undefined,
    rightsCashAmountToman,
    baseSharesAtExDate: baseShares,
    noteFa:
      params.noteFa?.trim() ||
      (params.type === 'DPS_DECLARED'
        ? `مصوبه مجمع سود نقدی ${params.symbol} (در انتظار واریز تا ۴ ماه)`
        : params.type === 'BONUS_SHARES'
        ? `سهام جایزه ${params.bonusPct}٪ نماد ${params.symbol} (قفل تا ثبت در سپرده‌گذاری)`
        : params.type === 'RIGHTS_ISSUE_SELL'
        ? `فروش حق‌تقدم ${params.symbol} (در انتظار تسویه)`
        : `تبدیل حق‌تقدم ${params.symbol} با ارزش اسمی ${nominalCost} تومان`),
  };

  return {
    vault: {
      ...normalized,
      freeCash: nextFreeCash,
      corporateActions: [action, ...(normalized.corporateActions ?? [])],
    },
    action,
  };
}

/**
 * Settle a pending Iran TSE Corporate Action:
 * - DPS_DECLARED: credits Free Cash with expectedCashToman
 * - BONUS_SHARES: unlocks bonusShares into position.shares and dilutes position.avgCost (total cost basis invariant!)
 * - RIGHTS_ISSUE_SELL: credits Free Cash with rightsCashAmountToman
 * - RIGHTS_ISSUE_EXERCISE: adds rightsShares into position.shares and updates weighted avgCost with nominal 100T cost
 */
export function settleCorporateAction(
  vault: VaultState,
  actionId: string,
  settleDate: string,
  settleJDate: string
): { vault: VaultState; error?: string } {
  const normalized = normalizeVaultState(vault);
  const actions = normalized.corporateActions ?? [];
  const idx = actions.findIndex((a) => a.id === actionId);
  if (idx === -1) {
    return { vault: normalized, error: 'رویداد شرکتی موردنظر یافت نشد.' };
  }
  const target = actions[idx];
  if (target.status === 'SETTLED') {
    return { vault: normalized, error: 'این رویداد شرکتی قبلاً تسویه و ثبت نهایی شده است.' };
  }

  let nextFreeCash = normalized.freeCash;
  const nextPositions = { ...normalized.positions };

  if (target.type === 'DPS_DECLARED') {
    nextFreeCash += Math.max(0, target.expectedCashToman ?? 0);
  } else if (target.type === 'BONUS_SHARES') {
    const addShares = Math.max(0, target.bonusShares ?? 0);
    const existing = nextPositions[target.symbol];
    if (existing && addShares > 0) {
      // IFRS 9 / TSE Cost-Basis Invariance: totalCost stays unchanged, avgCost dilutes
      const totalCost = existing.shares * existing.avgCost;
      const newShares = existing.shares + addShares;
      nextPositions[target.symbol] = {
        ...existing,
        shares: newShares,
        avgCost: newShares > 0 ? totalCost / newShares : existing.avgCost,
      };
    } else if (addShares > 0) {
      const asset = REGISTRY_MAP[target.symbol];
      nextPositions[target.symbol] = {
        symbol: target.symbol,
        category: asset?.category ?? 'STOCK',
        industry: asset?.industry ?? 'METALS',
        shares: addShares,
        avgCost: 0,
        tranchesBought: 1,
        nextTrancheDueIdx: 0,
        lastTradeDate: settleDate,
        entryDate: settleDate,
        entryIdx: 0,
        peakPrice: 0,
        partialExited: false,
        pendingSplitsRemaining: 0,
      };
    }
  } else if (target.type === 'RIGHTS_ISSUE_SELL') {
    nextFreeCash += Math.max(0, target.rightsCashAmountToman ?? 0);
  } else if (target.type === 'RIGHTS_ISSUE_EXERCISE') {
    const addShares = Math.max(0, target.rightsShares ?? 0);
    const totalCostAdded = Math.max(0, target.rightsCashAmountToman ?? 0);
    const existing = nextPositions[target.symbol];
    if (existing && addShares > 0) {
      const oldCost = existing.shares * existing.avgCost;
      const newShares = existing.shares + addShares;
      nextPositions[target.symbol] = {
        ...existing,
        shares: newShares,
        avgCost: newShares > 0 ? (oldCost + totalCostAdded) / newShares : existing.avgCost,
      };
    } else if (addShares > 0) {
      const asset = REGISTRY_MAP[target.symbol];
      const unitCost = addShares > 0 ? totalCostAdded / addShares : 100;
      nextPositions[target.symbol] = {
        symbol: target.symbol,
        category: asset?.category ?? 'STOCK',
        industry: asset?.industry ?? 'METALS',
        shares: addShares,
        avgCost: unitCost,
        tranchesBought: 1,
        nextTrancheDueIdx: 0,
        lastTradeDate: settleDate,
        entryDate: settleDate,
        entryIdx: 0,
        peakPrice: unitCost,
        partialExited: false,
        pendingSplitsRemaining: 0,
      };
    }
  }

  const nextActions = actions.map((a) =>
    a.id === actionId
      ? {
          ...a,
          status: 'SETTLED' as const,
          settledDate: settleDate,
          settledJDate: settleJDate,
        }
      : a
  );

  return {
    vault: {
      ...normalized,
      freeCash: nextFreeCash,
      positions: nextPositions,
      corporateActions: nextActions,
    },
  };
}

/**
 * IBOR/ABOR Broker Statement Reconciliation (Diff Preview)
 */
export function computeBrokerReconciliation(
  vault: VaultState,
  ctx: PrecomputedMarket,
  input: {
    brokerTag: string;
    brokerCashToman: number;
    brokerSharesBySymbol: Record<string, number>;
    date: string;
    jDate: string;
    noteFa?: string;
  }
): ReconciliationSnapshot {
  const normalized = normalizeVaultState(vault);
  const ledgerCashToman = Math.round(normalized.freeCash);
  const brokerCashToman = Math.round(Math.max(0, input.brokerCashToman));
  const cashDiffToman = brokerCashToman - ledgerCashToman;

  const symbols = new Set<string>([
    ...Object.keys(normalized.positions),
    ...Object.keys(input.brokerSharesBySymbol),
  ]);

  const positionDiffs: ReconciliationPositionDiff[] = [];
  let absPositionDiscrepancy = 0;

  for (const sym of symbols) {
    const ledgerShares = Math.round(normalized.positions[sym]?.shares ?? 0);
    const brokerShares = Math.round(
      input.brokerSharesBySymbol[sym] !== undefined
        ? Math.max(0, input.brokerSharesBySymbol[sym])
        : ledgerShares
    );
    const diffShares = brokerShares - ledgerShares;
    if (diffShares !== 0) {
      const refPrice = getLatestMarketPrice(
        ctx,
        sym,
        normalized.positions[sym]?.avgCost ?? 0
      );
      const diffValueToman = Math.round(diffShares * refPrice);
      absPositionDiscrepancy += Math.abs(diffValueToman);
      positionDiffs.push({
        symbol: sym,
        ledgerShares,
        brokerShares,
        diffShares,
        refPriceToman: refPrice,
        diffValueToman,
      });
    }
  }

  const totalDiscrepancyToman = Math.abs(cashDiffToman) + absPositionDiscrepancy;
  const isMatched = Math.abs(cashDiffToman) < 100 && positionDiffs.length === 0;

  return {
    id: `REC-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    date: input.date,
    jDate: input.jDate,
    brokerTag: input.brokerTag.trim() || normalized.defaultBrokerTag || 'کارگزاری اصلی',
    ledgerCashToman,
    brokerCashToman,
    cashDiffToman,
    positionDiffs,
    totalDiscrepancyToman,
    status: isMatched ? 'MATCHED' : 'DISCREPANCY',
    noteFa:
      input.noteFa?.trim() ||
      (isMatched
        ? 'مانده دفترکل با گزارش کارگزاری ۱۰۰٪ منطبق است.'
        : 'مغایرت بین دفترکل و صورت‌حساب کارگزاری شناسایی شد.'),
  };
}

/**
 * Applies a broker reconciliation adjustment WITHOUT mutating historical trade logs.
 * Posts an auditable ReconciliationSnapshot with status='ADJUSTED' (or 'MATCHED').
 */
export function applyBrokerReconciliation(
  vault: VaultState,
  ctx: PrecomputedMarket,
  input: {
    brokerTag: string;
    brokerCashToman: number;
    brokerSharesBySymbol: Record<string, number>;
    date: string;
    jDate: string;
    noteFa?: string;
  }
): { vault: VaultState; snapshot: ReconciliationSnapshot } {
  const normalized = normalizeVaultState(vault);
  const preview = computeBrokerReconciliation(normalized, ctx, input);

  const nextPositions = { ...normalized.positions };
  for (const diff of preview.positionDiffs) {
    if (diff.brokerShares <= 0) {
      delete nextPositions[diff.symbol];
    } else if (nextPositions[diff.symbol]) {
      nextPositions[diff.symbol] = {
        ...nextPositions[diff.symbol],
        shares: diff.brokerShares,
      };
    } else {
      const asset = REGISTRY_MAP[diff.symbol];
      nextPositions[diff.symbol] = {
        symbol: diff.symbol,
        category: asset?.category ?? 'STOCK',
        industry: asset?.industry ?? 'METALS',
        shares: diff.brokerShares,
        avgCost: diff.refPriceToman,
        tranchesBought: 1,
        nextTrancheDueIdx: 0,
        lastTradeDate: input.date,
        entryDate: input.date,
        entryIdx: 0,
        peakPrice: diff.refPriceToman,
        partialExited: false,
        pendingSplitsRemaining: 0,
      };
    }
  }

  const finalSnapshot: ReconciliationSnapshot = {
    ...preview,
    status: preview.status === 'MATCHED' ? 'MATCHED' : 'ADJUSTED',
    noteFa:
      preview.status === 'MATCHED'
        ? preview.noteFa
        : input.noteFa?.trim() || 'سند تعدیل مغایرت کارگزاری بدون دستکاری تاریخچه ثبت شد.',
  };

  return {
    vault: {
      ...normalized,
      freeCash: preview.brokerCashToman,
      positions: nextPositions,
      reconciliationHistory: [finalSnapshot, ...(normalized.reconciliationHistory ?? [])],
    },
    snapshot: finalSnapshot,
  };
}

/**
 * Compute Annualized Money-Weighted Return (XIRR) via bounded Newton-Raphson + bisection fallback.
 */
function solveXirrAnnualPct(
  cashFlows: { date: string; amount: number }[]
): number {
  if (cashFlows.length < 2) return 0;
  const parsed = cashFlows
    .map((cf) => ({
      tMs: Date.parse(cf.date + 'T00:00:00Z'),
      amount: cf.amount,
    }))
    .filter((cf) => Number.isFinite(cf.tMs) && Math.abs(cf.amount) > 0)
    .sort((a, b) => a.tMs - b.tMs);

  if (parsed.length < 2) return 0;
  const hasPos = parsed.some((p) => p.amount > 0);
  const hasNeg = parsed.some((p) => p.amount < 0);
  if (!hasPos || !hasNeg) return 0;

  const t0 = parsed[0].tMs;
  const spanDays = Math.max(1, (parsed[parsed.length - 1].tMs - t0) / 86_400_000);
  const years = parsed.map((p) => Math.max(0, (p.tMs - t0) / (365 * 86_400_000)));

  // For ultra-short horizons (< 14 days), return non-annualized simple return to prevent noisy blow-up
  if (spanDays < 14) {
    const outflows = parsed
      .filter((p) => p.amount < 0)
      .reduce((acc, p) => acc + Math.abs(p.amount), 0);
    const inflows = parsed
      .filter((p) => p.amount > 0)
      .reduce((acc, p) => acc + p.amount, 0);
    if (outflows <= 0) return 0;
    return ((inflows - outflows) / outflows) * 100;
  }

  const npv = (rate: number) => {
    let sum = 0;
    for (let i = 0; i < parsed.length; i++) {
      sum += parsed[i].amount / Math.pow(1 + rate, years[i]);
    }
    return sum;
  };

  let low = -0.95;
  let high = 10.0; // +1000% cap
  let fLow = npv(low);
  const fHigh = npv(high);
  if (fLow * fHigh > 0) {
    const outflows = parsed
      .filter((p) => p.amount < 0)
      .reduce((acc, p) => acc + Math.abs(p.amount), 0);
    const inflows = parsed
      .filter((p) => p.amount > 0)
      .reduce((acc, p) => acc + p.amount, 0);
    return outflows > 0 ? ((inflows - outflows) / outflows) * 100 : 0;
  }

  for (let iter = 0; iter < 60; iter++) {
    const mid = (low + high) / 2;
    const fMid = npv(mid);
    if (Math.abs(fMid) < 1e-3 || Math.abs(high - low) < 1e-6) {
      return mid * 100;
    }
    if (fLow * fMid <= 0) {
      high = mid;
    } else {
      low = mid;
      fLow = fMid;
    }
  }
  return ((low + high) / 2) * 100;
}

/**
 * Computes the complete GIPS 2020 + IAS 29 Iran Triple-Numeraire performance & cost report.
 */
export function computeGipsPerformanceSummary(
  vault: VaultState,
  ctx: PrecomputedMarket
): GipsTripleNumeraireSummary {
  const normalized = normalizeVaultState(vault);
  const navInfo = computeVaultTotalNavToman(normalized, ctx);
  const { startGoldPrice, latestGoldPrice } = getGoldStartAndLatestPrices(ctx);

  const flows = normalized.externalCashFlows ?? [];
  const totalDepositsToman = flows
    .filter((f) => f.type === 'DEPOSIT')
    .reduce((acc, f) => acc + f.amountToman, 0);
  const totalWithdrawalsToman = flows
    .filter((f) => f.type === 'WITHDRAWAL' || f.type === 'PENSION_PAYOUT')
    .reduce((acc, f) => acc + f.amountToman, 0);

  const netInvestedCapitalToman = Math.max(
    1,
    normalized.initialCapital + totalDepositsToman - totalWithdrawalsToman
  );
  const totalNominalPnlToman = navInfo.totalNavToman - netInvestedCapitalToman;

  const unitLedger = normalized.unitLedger!;
  const unitsOutstanding = Math.max(0.0001, unitLedger.unitsOutstanding);
  const unitPriceNowToman = navInfo.totalNavToman / unitsOutstanding;
  const initialUnitPriceToman = Math.max(1, unitLedger.initialUnitPriceToman);

  // GIPS 2020 Internal Unitization TWR%
  const twrPct = ((unitPriceNowToman / initialUnitPriceToman) - 1) * 100;
  const simpleNetReturnPct = (totalNominalPnlToman / netInvestedCapitalToman) * 100;

  // XIRR Cash Flow Series (investor perspective: deposits = negative, withdrawals/final NAV = positive)
  const startIso =
    ctx.calendar[0]?.date ?? normalized.lastAccrualDate ?? '2026-01-01';
  const endIso =
    ctx.calendar[ctx.calendar.length - 1]?.date ??
    normalized.lastAccrualDate ??
    '2026-10-28';

  const xirrFlows: { date: string; amount: number }[] = [
    { date: startIso, amount: -normalized.initialCapital },
  ];
  for (const cf of flows) {
    xirrFlows.push({
      date: cf.date,
      amount: cf.type === 'DEPOSIT' ? -cf.amountToman : cf.amountToman,
    });
  }
  xirrFlows.push({ date: endIso, amount: navInfo.totalNavToman });
  const mwrXirrAnnualPct = solveXirrAnnualPct(xirrFlows);

  // IAS 29 Triple-Numeraire (Gold & CPI Real Purchasing Power anchored to vault inception date)
  const tradeDates = normalized.tradeHistory
    .map((tr) => tr.date)
    .filter((d): d is string => Boolean(d) && /^\d{4}-\d{2}-\d{2}$/.test(d));
  const flowDates = flows
    .map((cf) => cf.date)
    .filter((d): d is string => Boolean(d) && /^\d{4}-\d{2}-\d{2}$/.test(d));
  const earliestTradeDate = tradeDates.length > 0 ? [...tradeDates].sort()[0] : null;
  const earliestFlowDate = flowDates.length > 0 ? [...flowDates].sort()[0] : null;
  const vaultInceptionDate =
    [earliestTradeDate, earliestFlowDate, normalized.lastAccrualDate]
      .filter((d): d is string => Boolean(d))
      .sort()[0] ?? endIso;

  let cpiStart = ctx.macro[ctx.macro.length - 1]?.cpiIndex ?? 100;
  const cpiEnd = ctx.macro[ctx.macro.length - 1]?.cpiIndex ?? cpiStart;
  if (ctx.calendar.length > 0 && ctx.macro.length === ctx.calendar.length) {
    const startIdx = ctx.calendar.findIndex((c) => c.date >= vaultInceptionDate);
    if (startIdx >= 0) {
      cpiStart = ctx.macro[startIdx]?.cpiIndex ?? cpiEnd;
    }
  }
  const cpiInflationPct = cpiStart > 0 ? ((cpiEnd / cpiStart) - 1) * 100 : 0;

  // Also anchor gold benchmark return to vault inception date when bars exist
  const goldSymBars =
    ctx.datasets[ctx.goldBenchmarkSymbol ?? ctx.loadedGoldEtfs?.[0] ?? 'عیار'] ??
    ctx.datasets['عیار'] ??
    ctx.datasets['لوتوس'];
  let inceptionGoldPrice = latestGoldPrice;
  if (goldSymBars && goldSymBars.length > 0) {
    const gMatch = goldSymBars.find((b) => b.date >= vaultInceptionDate && b.adjFinal > 0);
    inceptionGoldPrice = gMatch?.adjFinal ?? latestGoldPrice;
  }
  const effectiveGoldStart =
    inceptionGoldPrice > 0 ? inceptionGoldPrice : startGoldPrice;

  const initialGoldUnitsEquiv =
    effectiveGoldStart > 0 ? netInvestedCapitalToman / effectiveGoldStart : 0;
  const currentGoldUnitsEquiv =
    latestGoldPrice > 0 ? navInfo.totalNavToman / latestGoldPrice : 0;
  const goldReturnPct =
    effectiveGoldStart > 0 ? ((latestGoldPrice / effectiveGoldStart) - 1) * 100 : 0;
  const goldAlphaPct = twrPct - goldReturnPct;
  const realPurchasingPowerReturnPct =
    ((1 + twrPct / 100) / Math.max(0.01, 1 + cpiInflationPct / 100) - 1) * 100;

  // Annualized CPI rate estimate (Iran ~35-42% if macro span is short)
  const latestAkhza = ctx.macro[ctx.macro.length - 1]?.akhzaAnnualRate ?? 0.38;
  const cashTotal = normalized.freeCash + normalized.lockedTrancheReserve;
  const cashWeightPct =
    navInfo.totalNavToman > 0 ? (cashTotal / navInfo.totalNavToman) * 100 : 0;
  const estimatedAnnualCashInflationDragToman = Math.round(cashTotal * latestAkhza);

  // Cost, Tax & Implementation Shortfall Breakdown
  const brokerDiscountPct = normalized.brokerDiscountPct ?? 0;
  let totalCommissionToman = 0;
  let totalSellTax05PctToman = 0;
  let estimatedRebateSavedToman = 0;
  let totalImplementationShortfallToman = 0;

  for (const tr of normalized.tradeHistory) {
    if (tr.side !== 'BUY' && tr.side !== 'SELL') continue;
    if (typeof tr.commissionToman === 'number') {
      // Exact discounted commission, tax, and rebate were already recorded at execution time
      totalCommissionToman += tr.commissionToman;
      totalSellTax05PctToman += tr.taxToman ?? 0;
      estimatedRebateSavedToman += tr.rebateSavedToman ?? 0;
    } else {
      const split = splitIranFeeAndTax({
        grossAmountToman: tr.grossAmount,
        feeAndSlippageToman: tr.feeAndSlippage,
        side: tr.side,
        category: tr.category,
        brokerDiscountPct,
      });
      totalCommissionToman += split.commissionToman;
      totalSellTax05PctToman += split.taxToman;
      estimatedRebateSavedToman += split.rebateSavedToman;
    }

    if (
      typeof tr.systemSuggestedPrice === 'number' &&
      tr.systemSuggestedPrice > 0 &&
      tr.shares > 0
    ) {
      const priceDelta =
        tr.side === 'BUY'
          ? tr.price - tr.systemSuggestedPrice
          : tr.systemSuggestedPrice - tr.price;
      totalImplementationShortfallToman += priceDelta * tr.shares;
    }
  }

  const lockedBonusMap = getLockedBonusSharesBySymbol(normalized);
  const lockedBonusSharesCount = Object.values(lockedBonusMap).reduce(
    (acc, q) => acc + q,
    0
  );

  return {
    totalNavToman: navInfo.totalNavToman,
    totalNavRial: tomanToRial(navInfo.totalNavToman),
    netInvestedCapitalToman,
    totalNominalPnlToman,
    twrPct,
    unitPriceNowToman,
    initialUnitPriceToman,
    unitsOutstanding,
    mwrXirrAnnualPct,
    simpleNetReturnPct,
    goldPriceNowToman: latestGoldPrice,
    goldPriceStartToman: startGoldPrice,
    initialGoldUnitsEquiv,
    currentGoldUnitsEquiv,
    goldReturnPct,
    goldAlphaPct,
    cpiInflationPct,
    realPurchasingPowerReturnPct,
    cashWeightPct,
    estimatedAnnualCashInflationDragToman,
    totalCommissionToman,
    totalSellTax05PctToman,
    estimatedRebateSavedToman,
    brokerDiscountPct,
    totalImplementationShortfallToman,
    safeSkimVaultToman: normalized.safeSkimVault,
    pendingDpsReceivablesToman: navInfo.pendingDpsToman,
    lockedBonusSharesCount,
    lockedBonusSharesValueToman: navInfo.lockedBonusValueToman,
    externalFlowsCount: flows.length,
    totalDepositsToman,
    totalWithdrawalsToman,
  };
}

function makeLine(
  code: LedgerAccountCode,
  debitRial: number,
  creditRial: number
): JournalPostingLine {
  return {
    accountCode: code,
    accountNameFa: IRAN_CHART_OF_ACCOUNTS[code].nameFa,
    debitRial: Math.max(0, Math.round(debitRial)),
    creditRial: Math.max(0, Math.round(creditRial)),
  };
}

function finalizeEntry(
  partial: Omit<JournalEntry, 'totalDebitRial' | 'totalCreditRial' | 'isBalanced'>
): JournalEntry {
  const cleanLines = partial.lines.filter((l) => l.debitRial > 0 || l.creditRial > 0);
  const totalDebitRial = cleanLines.reduce((acc, l) => acc + l.debitRial, 0);
  const totalCreditRial = cleanLines.reduce((acc, l) => acc + l.creditRial, 0);
  return {
    ...partial,
    lines: cleanLines,
    totalDebitRial,
    totalCreditRial,
    isBalanced: totalDebitRial === totalCreditRial,
  };
}

/**
 * Generates an Immutable Integer-Rial Double-Entry General Ledger & Trial Balance
 * strictly satisfying SUM(Debits) === SUM(Credits) across every journal entry.
 */
export function buildDoubleEntryJournal(
  vault: VaultState,
  ctx: PrecomputedMarket
): DoubleEntryLedgerReport {
  const normalized = normalizeVaultState(vault);
  const entries: JournalEntry[] = [];

  const startIso = ctx.calendar[0]?.date ?? normalized.lastAccrualDate ?? '2026-10-28';
  const startJDate = ctx.calendar[0]?.jDate ?? '1405/08/06';

  // 1. Opening Capital Entry (V28.1 4-Wallet Breakdown in Integer Rial)
  const initCapRial = tomanToRial(normalized.initialCapital);
  const goldShieldRial = Math.round(initCapRial * (10 / 66));
  const safeSkimRial = Math.round(initCapRial * (6 / 66));
  const hadOpeningGoldPark =
    (normalized.goldParkValue ?? 0) > 0 ||
    (normalized.goldParkUnits ?? 0) > 0 ||
    normalized.tradeHistory.some((tr) => (tr.fundingFromGoldPark ?? 0) > 0) ||
    (normalized.externalCashFlows ?? []).some(
      (cf) => cf.walletTarget === 'GOLD_PARK' && cf.type !== 'DEPOSIT'
    );
  const goldParkRial = hadOpeningGoldPark ? Math.round(initCapRial * (30 / 66)) : 0;
  const freeCashOpenRial = Math.max(
    0,
    initCapRial - goldShieldRial - safeSkimRial - goldParkRial
  );

  entries.push(
    finalizeEntry({
      id: 'JE-OPEN-001',
      date: startIso,
      jDate: startJDate,
      eventType: 'OPENING_CAPITAL',
      descriptionFa: 'سند افتتاحیه سرمایه پایه و تفکیک ۴ کیف‌پول (فایروال V28.1)',
      lines: [
        makeLine('1010', freeCashOpenRial, 0),
        makeLine('1030', goldShieldRial + goldParkRial, 0),
        makeLine('1070', safeSkimRial, 0),
        makeLine('3010', 0, initCapRial),
      ],
    })
  );

  // 2. Trade History Entries (chronological order)
  const chronologicalTrades = [...normalized.tradeHistory].reverse();
  const discountPct = normalized.brokerDiscountPct ?? 0;
  const settlementReceivableRialById = new Map<string, number>();

  for (const tr of chronologicalTrades) {
    if (tr.side === 'BUY') {
      const grossRial = tomanToRial(tr.grossAmount);
      const commToman =
        typeof tr.commissionToman === 'number'
          ? tr.commissionToman
          : splitIranFeeAndTax({
              grossAmountToman: tr.grossAmount,
              feeAndSlippageToman: tr.feeAndSlippage,
              side: 'BUY',
              category: tr.category,
              brokerDiscountPct: discountPct,
            }).commissionToman;
      const commRial = tomanToRial(commToman);
      const totalOutRial = grossRial + commRial;

      const fromGoldRial = Math.min(
        totalOutRial,
        tomanToRial(tr.fundingFromGoldPark ?? 0)
      );
      const fromLockRial = Math.min(
        totalOutRial - fromGoldRial,
        tomanToRial(tr.fundingFromLockedReserve ?? 0)
      );
      const fromFreeRial = Math.max(0, totalOutRial - fromGoldRial - fromLockRial);

      entries.push(
        finalizeEntry({
          id: `JE-${tr.id}`,
          date: tr.date,
          jDate: tr.jDate,
          eventType: 'TRADE_BUY',
          symbol: tr.symbol,
          descriptionFa: `خرید ${tr.shares.toLocaleString('en-US')} سهم ${tr.symbol} به نرخ ${Math.round(tr.price).toLocaleString('en-US')} تومان`,
          lines: [
            makeLine('1040', grossRial, 0),
            makeLine('5010', commRial, 0),
            makeLine('1010', 0, fromFreeRial),
            makeLine('1020', 0, fromLockRial),
            makeLine('1030', 0, fromGoldRial),
          ],
        })
      );
    } else if (tr.side === 'SELL') {
      const grossRial = tomanToRial(tr.grossAmount);
      const fallbackSplit =
        typeof tr.commissionToman === 'number'
          ? null
          : splitIranFeeAndTax({
              grossAmountToman: tr.grossAmount,
              feeAndSlippageToman: tr.feeAndSlippage,
              side: 'SELL',
              category: tr.category,
              brokerDiscountPct: discountPct,
            });
      const commRial = tomanToRial(tr.commissionToman ?? fallbackSplit?.commissionToman ?? 0);
      const taxRial = tomanToRial(tr.taxToman ?? fallbackSplit?.taxToman ?? 0);
      const netProceedsRial = Math.max(0, grossRial - commRial - taxRial);
      const isDeferredSettlement = Boolean(tr.settlementId);
      const skimRial = isDeferredSettlement
        ? 0
        : Math.min(netProceedsRial, tomanToRial(tr.skimAmount ?? 0));
      const cashOrReceivableRial = Math.max(0, netProceedsRial - skimRial);
      if (isDeferredSettlement && tr.settlementId) {
        settlementReceivableRialById.set(tr.settlementId, cashOrReceivableRial);
      }
      const costBasisToman =
        typeof tr.avgCostAtTrade === 'number' && tr.avgCostAtTrade > 0
          ? tr.avgCostAtTrade * tr.shares
          : Math.max(0, tr.grossAmount - tr.feeAndSlippage - tr.realizedPnl);
      const costBasisRial = tomanToRial(costBasisToman);

      // Accounting identity: cashOrReceivable + skim + comm + tax = gross
      // Realized PnL (before fees/tax so ledger balances exactly with 5010/5020):
      // Gross - CostBasis = PnL_gross (if positive -> Credit 4010, if negative -> Debit 4010)
      const grossPnlRial = grossRial - costBasisRial;
      const proceedsAccount: LedgerAccountCode = isDeferredSettlement ? '1050' : '1010';

      const lines: JournalPostingLine[] = [
        makeLine(proceedsAccount, cashOrReceivableRial, 0),
        makeLine('1070', skimRial, 0),
        makeLine('5010', commRial, 0),
        makeLine('5020', taxRial, 0),
        makeLine('1040', 0, costBasisRial),
      ];
      if (grossPnlRial >= 0) {
        lines.push(makeLine('4010', 0, grossPnlRial));
      } else {
        lines.push(makeLine('4010', Math.abs(grossPnlRial), 0));
      }

      entries.push(
        finalizeEntry({
          id: `JE-${tr.id}`,
          date: tr.date,
          jDate: tr.jDate,
          eventType: 'TRADE_SELL',
          symbol: tr.symbol,
          descriptionFa: isDeferredSettlement
            ? `فروش ${tr.shares.toLocaleString('en-US')} سهم ${tr.symbol} (ثبت مطالبه در صف تسویه کارگزاری)`
            : `فروش ${tr.shares.toLocaleString('en-US')} سهم ${tr.symbol} (کارمزد و مالیات ۰.۵٪ تفکیک‌شده)`,
          lines,
        })
      );
    }
  }

  // 2b. Completed T+1 / T+2 Settlements: Clear Broker Receivable (1050) -> Skim (1070) + Gold (1030) + Gold Fee (5010) + Fixed Cash (1010)
  const completedSettlements = [...(normalized.pendingSettlements ?? [])]
    .filter((ps) => ps.status === 'COMPLETED')
    .reverse();
  for (const ps of completedSettlements) {
    const netProceedsRial =
      settlementReceivableRialById.get(ps.id) ?? tomanToRial(ps.netProceeds);
    if (netProceedsRial <= 0) continue;
    const toSkimRial = Math.min(
      netProceedsRial,
      tomanToRial(ps.settledToSkimToman ?? ps.skimAmount)
    );
    const toGoldNetRial = tomanToRial(ps.settledToGoldNetToman ?? 0);
    const goldFeeRial = tomanToRial(ps.settledGoldFeeToman ?? 0);
    const rawToFixedRial =
      ps.settledToFixedToman !== undefined
        ? tomanToRial(ps.settledToFixedToman)
        : Math.max(0, netProceedsRial - toSkimRial - toGoldNetRial - goldFeeRial);
    const debitSum = toSkimRial + toGoldNetRial + goldFeeRial + rawToFixedRial;
    // Absorb any sub-Toman rounding difference onto 1010 so every journal entry balances to the exact Rial
    const adjustedFixedRial = Math.max(0, rawToFixedRial + (netProceedsRial - debitSum));

    entries.push(
      finalizeEntry({
        id: `JE-SET-${ps.id}`,
        date: ps.completedAt ?? ps.unlockBusinessDate,
        jDate: ps.completedAtJDate ?? ps.unlockBusinessJDate,
        eventType: 'SETTLEMENT_COMPLETE',
        symbol: ps.symbol,
        descriptionFa: `تکمیل تسویه ${ps.settlementCycleLabel ?? 'T+1'} فروش ${ps.symbol} (بستن مطالبه کارگزاری و انتقال به کیف‌پول‌ها)`,
        lines: [
          makeLine('1070', toSkimRial, 0),
          makeLine('1030', toGoldNetRial, 0),
          makeLine('5010', goldFeeRial, 0),
          makeLine('1010', adjustedFixedRial, 0),
          makeLine('1050', 0, netProceedsRial),
        ],
      })
    );
  }

  // 3. Accrued 365-Day Fixed-Income Interest
  if (normalized.fixedIncomeInterestEarned > 0) {
    const intRial = tomanToRial(normalized.fixedIncomeInterestEarned);
    entries.push(
      finalizeEntry({
        id: 'JE-ACCRUAL-365',
        date: normalized.lastAccrualDate,
        jDate: ctx.calendar[ctx.calendar.length - 1]?.jDate ?? startJDate,
        eventType: 'FIXED_INCOME_ACCRUAL',
        descriptionFa: 'سود روزشمار ۳۶۵ روزه صندوق‌های درآمد ثابت',
        lines: [makeLine('1010', intRial, 0), makeLine('4010', 0, intRial)],
      })
    );
  }

  // 4. External Cash Flows (Deposits / Withdrawals / Pension Payouts)
  const chronologicalFlows = [...(normalized.externalCashFlows ?? [])].reverse();
  for (const cf of chronologicalFlows) {
    const amtRial = tomanToRial(cf.amountToman);
    const walletAcc: LedgerAccountCode =
      cf.walletTarget === 'GOLD_PARK' || cf.walletTarget === 'GOLD_SHIELD'
        ? '1030'
        : cf.walletTarget === 'SAFE_SKIM'
        ? '1070'
        : '1010';

    if (cf.type === 'DEPOSIT') {
      entries.push(
        finalizeEntry({
          id: `JE-${cf.id}`,
          date: cf.date,
          jDate: cf.jDate,
          eventType: 'EXTERNAL_FLOW',
          descriptionFa: `واریز سرمایه (${cf.noteFa})`,
          lines: [makeLine(walletAcc, amtRial, 0), makeLine('3010', 0, amtRial)],
        })
      );
    } else {
      entries.push(
        finalizeEntry({
          id: `JE-${cf.id}`,
          date: cf.date,
          jDate: cf.jDate,
          eventType: 'EXTERNAL_FLOW',
          descriptionFa:
            cf.type === 'PENSION_PAYOUT'
              ? `پرداخت مستمری (${cf.noteFa})`
              : `برداشت سرمایه (${cf.noteFa})`,
          lines: [makeLine('3010', amtRial, 0), makeLine(walletAcc, 0, amtRial)],
        })
      );
    }
  }

  // 5. Iran TSE Corporate Actions (DPS, Rights Sale, Rights Exercise)
  const chronologicalCa = [...(normalized.corporateActions ?? [])].reverse();
  for (const ca of chronologicalCa) {
    if (ca.type === 'DPS_DECLARED' && (ca.expectedCashToman ?? 0) > 0) {
      const dpsRial = tomanToRial(ca.expectedCashToman ?? 0);
      const debitAcc: LedgerAccountCode = ca.status === 'SETTLED' ? '1010' : '1060';
      entries.push(
        finalizeEntry({
          id: `JE-${ca.id}`,
          date: ca.settledDate ?? ca.date,
          jDate: ca.settledJDate ?? ca.jDate,
          eventType: 'CORPORATE_ACTION',
          symbol: ca.symbol,
          descriptionFa:
            ca.status === 'SETTLED'
              ? `دریافت نقدی سود مجمع ${ca.symbol}`
              : `ثبت سود نقدی مجمع دریافتنی ${ca.symbol} (در انتظار واریز)`,
          lines: [makeLine(debitAcc, dpsRial, 0), makeLine('4010', 0, dpsRial)],
        })
      );
    } else if (ca.type === 'RIGHTS_ISSUE_SELL' && (ca.rightsCashAmountToman ?? 0) > 0) {
      const procRial = tomanToRial(ca.rightsCashAmountToman ?? 0);
      const debitAcc: LedgerAccountCode = ca.status === 'SETTLED' ? '1010' : '1050';
      entries.push(
        finalizeEntry({
          id: `JE-${ca.id}`,
          date: ca.settledDate ?? ca.date,
          jDate: ca.settledJDate ?? ca.jDate,
          eventType: 'CORPORATE_ACTION',
          symbol: ca.symbol,
          descriptionFa: `فروش حق‌تقدم ${ca.symbol}`,
          lines: [makeLine(debitAcc, procRial, 0), makeLine('4010', 0, procRial)],
        })
      );
    } else if (ca.type === 'RIGHTS_ISSUE_EXERCISE' && (ca.rightsCashAmountToman ?? 0) > 0) {
      const costRial = tomanToRial(ca.rightsCashAmountToman ?? 0);
      entries.push(
        finalizeEntry({
          id: `JE-${ca.id}`,
          date: ca.date,
          jDate: ca.jDate,
          eventType: 'CORPORATE_ACTION',
          symbol: ca.symbol,
          descriptionFa: `پرداخت مبلغ اسمی حق‌تقدم ${ca.symbol} (${ca.rightsShares ?? 0} سهم)`,
          lines: [makeLine('1040', costRial, 0), makeLine('1010', 0, costRial)],
        })
      );
    }
  }

  // 6. Broker Reconciliation Adjustments (Cash + Position Share Differences)
  const chronologicalRec = [...(normalized.reconciliationHistory ?? [])].reverse();
  for (const rec of chronologicalRec) {
    if (rec.status !== 'ADJUSTED') continue;
    if (rec.cashDiffToman !== 0) {
      const diffRial = tomanToRial(Math.abs(rec.cashDiffToman));
      entries.push(
        finalizeEntry({
          id: `JE-${rec.id}`,
          date: rec.date,
          jDate: rec.jDate,
          eventType: 'RECONCILIATION',
          descriptionFa: `تعدیل مغایرت نقدی با ${rec.brokerTag}`,
          lines:
            rec.cashDiffToman > 0
              ? [makeLine('1010', diffRial, 0), makeLine('5030', 0, diffRial)]
              : [makeLine('5030', diffRial, 0), makeLine('1010', 0, diffRial)],
        })
      );
    }
    for (const posDiff of rec.positionDiffs ?? []) {
      if (posDiff.diffValueToman === 0) continue;
      const diffRial = tomanToRial(Math.abs(posDiff.diffValueToman));
      entries.push(
        finalizeEntry({
          id: `JE-${rec.id}-${posDiff.symbol}`,
          date: rec.date,
          jDate: rec.jDate,
          eventType: 'RECONCILIATION',
          symbol: posDiff.symbol,
          descriptionFa: `تعدیل مغایرت تعداد سهم ${posDiff.symbol} (${posDiff.diffShares > 0 ? '+' : ''}${posDiff.diffShares.toLocaleString('en-US')} سهم) با ${rec.brokerTag}`,
          lines:
            posDiff.diffValueToman > 0
              ? [makeLine('1040', diffRial, 0), makeLine('5030', 0, diffRial)]
              : [makeLine('5030', diffRial, 0), makeLine('1040', 0, diffRial)],
        })
      );
    }
  }

  // Aggregate Trial Balance
  const accountTotals = new Map<
    LedgerAccountCode,
    { debitRial: number; creditRial: number }
  >();
  for (const code of Object.keys(IRAN_CHART_OF_ACCOUNTS) as LedgerAccountCode[]) {
    accountTotals.set(code, { debitRial: 0, creditRial: 0 });
  }

  let totalDebitsRial = 0;
  let totalCreditsRial = 0;

  for (const entry of entries) {
    for (const line of entry.lines) {
      const cur = accountTotals.get(line.accountCode)!;
      cur.debitRial += line.debitRial;
      cur.creditRial += line.creditRial;
      totalDebitsRial += line.debitRial;
      totalCreditsRial += line.creditRial;
    }
  }

  const trialBalance: TrialBalanceRow[] = [];
  for (const code of Object.keys(IRAN_CHART_OF_ACCOUNTS) as LedgerAccountCode[]) {
    const meta = IRAN_CHART_OF_ACCOUNTS[code];
    const totals = accountTotals.get(code)!;
    if (totals.debitRial === 0 && totals.creditRial === 0) continue;
    const netBalanceRial =
      meta.normalSide === 'DEBIT'
        ? totals.debitRial - totals.creditRial
        : totals.creditRial - totals.debitRial;
    trialBalance.push({
      accountCode: code,
      accountNameFa: meta.nameFa,
      categoryFa: meta.categoryFa,
      totalDebitRial: totals.debitRial,
      totalCreditRial: totals.creditRial,
      netBalanceRial,
    });
  }

  const imbalanceRial = Math.abs(totalDebitsRial - totalCreditsRial);

  return {
    entries: [...entries].reverse(), // newest first for UI readability
    trialBalance,
    totalDebitsRial,
    totalCreditsRial,
    isBalanced: imbalanceRial === 0 && entries.every((e) => e.isBalanced),
    imbalanceRial,
    entryCount: entries.length,
  };
}

/**
 * Exports the Double-Entry General Ledger as a UTF-8 BOM Persian CSV ready for Microsoft Excel.
 */
export function exportAccountingJournalCsv(report: DoubleEntryLedgerReport): string {
  const bom = '\uFEFF';
  const headers = [
    'شماره سند',
    'تاریخ شمسی',
    'تاریخ میلادی',
    'نوع رویداد',
    'نماد',
    'کد حساب',
    'نام حساب',
    'بدهکار (ریال)',
    'بستانکار (ریال)',
    'شرح سند',
  ];

  const escapeCsv = (val: string | number) => {
    const str = String(val ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const rows: string[] = [headers.map(escapeCsv).join(',')];

  for (const entry of report.entries) {
    for (const line of entry.lines) {
      rows.push(
        [
          entry.id,
          entry.jDate,
          entry.date,
          entry.eventType,
          entry.symbol ?? '-',
          line.accountCode,
          line.accountNameFa,
          line.debitRial,
          line.creditRial,
          entry.descriptionFa,
        ]
          .map(escapeCsv)
          .join(',')
      );
    }
  }

  return bom + rows.join('\n');
}
