import {
  ENGINE_CONFIG,
  getEffectiveCommissionRateForCategory,
  REGISTRY_MAP,
  splitOrderFeeComponents,
} from './registry';
import { PrecomputedMarket } from './backtestEngine';
import { runPreExecutionSanityGuard } from './csvParser';
import { DEFAULT_GOLD_PRICE_TOMAN, getNextTehranBusinessDay } from './persianFormat';
import { computeScientificPositionSizing } from './positionSizing';
import {
  ExecutionSource,
  FeatureFlags,
  LiquiditySplitConfig,
  PendingSettlement,
  SanityCheckResult,
  TradeRecord,
  VaultState,
} from './types';

export interface PmsOrderRecommendation {
  symbol: string;
  nameFa: string;
  action: 'BUY' | 'SELL' | 'HOLD';
  tranche: number;
  suggestedShares: number;
  estimatedPrice: number;
  estimatedValue: number;
  goldPct: number;
  iofi: number;
  reason: string;
}

export function createDefaultLiquiditySplit(): LiquiditySplitConfig {
  return {
    goldPair: [
      { symbol: 'عیار', label: 'صندوق طلای عیار', targetPct: 50, units: 0 },
      { symbol: 'لوتوس / کهربا', label: 'صندوق طلای لوتوس / کهربا', targetPct: 50, units: 0 },
    ],
    fixedPair: [
      { symbol: 'یاقوت', label: 'درآمد ثابت یاقوت', targetPct: 50, units: 0 },
      { symbol: 'کارا / افران', label: 'درآمد ثابت کارا / افران', targetPct: 50, units: 0 },
    ],
  };
}

export function normalizeVaultState(vault: VaultState): VaultState {
  const safeInitCap =
    typeof vault.initialCapital === 'number' &&
    Number.isFinite(vault.initialCapital) &&
    vault.initialCapital > 0
      ? vault.initialCapital
      : ENGINE_CONFIG.BASE_CAPITAL_TOMAN;
  const defaultUnitPrice = vault.practiceMode ? 1_000 : 1_000_000;
  const defaultUnitLedger = {
    unitsOutstanding: safeInitCap / defaultUnitPrice,
    initialUnitPriceToman: defaultUnitPrice,
    lastUpdatedDate: vault.lastAccrualDate || '2026-10-28',
  };

  return {
    ...vault,
    goldParkValue:
      typeof vault.goldParkValue === 'number' && Number.isFinite(vault.goldParkValue)
        ? vault.goldParkValue
        : 0,
    goldParkUnits:
      typeof vault.goldParkUnits === 'number' && Number.isFinite(vault.goldParkUnits)
        ? vault.goldParkUnits
        : 0,
    pendingSettlements: Array.isArray(vault.pendingSettlements)
      ? vault.pendingSettlements
      : [],
    liquiditySplit: vault.liquiditySplit ?? createDefaultLiquiditySplit(),
    practiceMode: Boolean(vault.practiceMode),
    externalCashFlows: Array.isArray(vault.externalCashFlows)
      ? vault.externalCashFlows
      : [],
    corporateActions: Array.isArray(vault.corporateActions)
      ? vault.corporateActions
      : [],
    reconciliationHistory: Array.isArray(vault.reconciliationHistory)
      ? vault.reconciliationHistory
      : [],
    brokerDiscountPct:
      typeof vault.brokerDiscountPct === 'number' &&
      Number.isFinite(vault.brokerDiscountPct)
        ? Math.min(30, Math.max(0, vault.brokerDiscountPct))
        : 0,
    defaultBrokerTag:
      typeof vault.defaultBrokerTag === 'string' && vault.defaultBrokerTag.trim().length > 0
        ? vault.defaultBrokerTag.trim()
        : 'کارگزاری اصلی',
    unitLedger:
      vault.unitLedger &&
      Number.isFinite(vault.unitLedger.unitsOutstanding) &&
      vault.unitLedger.unitsOutstanding > 0 &&
      Number.isFinite(vault.unitLedger.initialUnitPriceToman) &&
      vault.unitLedger.initialUnitPriceToman > 0
        ? vault.unitLedger
        : defaultUnitLedger,
  };
}

export function createInitialVault(
  initialCapitalToman: number = ENGINE_CONFIG.BASE_CAPITAL_TOMAN,
  startDate: string = '2026-10-28',
  goldPrice: number = DEFAULT_GOLD_PRICE_TOMAN,
  practiceMode: boolean = false
): VaultState {
  const ratio = initialCapitalToman / ENGINE_CONFIG.BASE_CAPITAL_TOMAN;
  const goldShieldValue = ENGINE_CONFIG.GOLD_SHIELD_TOMAN * ratio;
  return {
    initialCapital: initialCapitalToman,
    freeCash: ENGINE_CONFIG.ARMY_CAPITAL_TOMAN * ratio,
    lockedTrancheReserve: 0,
    safeSkimVault: ENGINE_CONFIG.PENSION_VAULT_TOMAN * ratio,
    goldShieldValue,
    goldShieldUnits: goldPrice > 0 ? goldShieldValue / goldPrice : 0,
    goldParkValue: 0,
    goldParkUnits: 0,
    lastAccrualDate: startDate,
    totalPensionWithdrawn: 0,
    fixedIncomeInterestEarned: 0,
    positions: {},
    dpsReceivables: [],
    cooldownUntilIdx: {},
    tradeHistory: [],
    pendingSettlements: [],
    liquiditySplit: createDefaultLiquiditySplit(),
    practiceMode,
  };
}

/**
 * V28.1 4-Wallet Structure (per 66B base):
 * - 10B Gold Shield (سپر طلا)
 * - 30B Gold Park (۶۰٪ پارک طلا از ۵۰B لشکر)
 * - 20B Fixed-Income Hunter (۴۰٪ صندوق درآمد ثابت شکار از ۵۰B لشکر)
 * -  6B Safe Skim Pension Vault (قلک مستمری)
 */
export function createV281InitialVault(
  initialCapitalToman: number = ENGINE_CONFIG.BASE_CAPITAL_TOMAN,
  startDate: string = '2026-10-28',
  goldPrice: number = DEFAULT_GOLD_PRICE_TOMAN,
  practiceMode: boolean = false
): VaultState {
  const ratio = initialCapitalToman / ENGINE_CONFIG.BASE_CAPITAL_TOMAN;
  const goldShieldValue = ENGINE_CONFIG.GOLD_SHIELD_TOMAN * ratio; // 10B
  const armyTotal = ENGINE_CONFIG.ARMY_CAPITAL_TOMAN * ratio; // 50B
  const goldParkValue = armyTotal * 0.6; // 30B
  const fixedHunterCash = armyTotal * 0.4; // 20B
  const safeGoldPrice = Number.isFinite(goldPrice) && goldPrice > 0 ? goldPrice : DEFAULT_GOLD_PRICE_TOMAN;

  return {
    initialCapital: initialCapitalToman,
    freeCash: fixedHunterCash,
    lockedTrancheReserve: 0,
    safeSkimVault: ENGINE_CONFIG.PENSION_VAULT_TOMAN * ratio, // 6B
    goldShieldValue,
    goldShieldUnits: goldShieldValue / safeGoldPrice,
    goldParkValue,
    goldParkUnits: goldParkValue / safeGoldPrice,
    lastAccrualDate: startDate,
    totalPensionWithdrawn: 0,
    fixedIncomeInterestEarned: 0,
    positions: {},
    dpsReceivables: [],
    cooldownUntilIdx: {},
    tradeHistory: [],
    pendingSettlements: [],
    liquiditySplit: createDefaultLiquiditySplit(),
    practiceMode,
  };
}

export function updateLiquiditySplit(
  vault: VaultState,
  nextSplit: LiquiditySplitConfig
): VaultState {
  return {
    ...normalizeVaultState(vault),
    liquiditySplit: nextSplit,
  };
}

/**
 * Canonical Gold Shield + Gold Park valuation shared across Today, PMS, Accounting, and Portfolio Risk.
 * Uses live mark-to-market (`units * latestGoldPrice`) unless the vault is an untouched fresh vault
 * whose units were seeded only from the placeholder `DEFAULT_GOLD_PRICE_TOMAN` before real gold data loaded.
 */
export function resolveVaultGoldValuesToman(
  vault: VaultState,
  latestGoldPrice: number
): {
  goldShieldValueToman: number;
  goldParkValueToman: number;
  totalGoldToman: number;
} {
  const safeGoldPx =
    Number.isFinite(latestGoldPrice) && latestGoldPrice > 0 ? latestGoldPrice : 0;
  const impliedInitGoldPx =
    vault.goldShieldUnits > 0 ? vault.goldShieldValue / vault.goldShieldUnits : 0;
  const isUntouchedVault =
    vault.tradeHistory.length === 0 && (vault.externalCashFlows ?? []).length === 0;
  const isPlaceholderPrice =
    Math.abs(impliedInitGoldPx - DEFAULT_GOLD_PRICE_TOMAN) < 1 ||
    Math.abs(impliedInitGoldPx - DEFAULT_GOLD_PRICE_TOMAN * 10) < 1;
  const priceScaleRatio =
    impliedInitGoldPx > 0 && safeGoldPx > 0
      ? Math.max(impliedInitGoldPx / safeGoldPx, safeGoldPx / impliedInitGoldPx)
      : 1;
  const isUntouchedPlaceholderSeed =
    isUntouchedVault &&
    safeGoldPx > 0 &&
    ((isPlaceholderPrice && Math.abs(safeGoldPx - impliedInitGoldPx) > 1) ||
      priceScaleRatio > 2.5);

  const goldShieldValueToman =
    !isUntouchedPlaceholderSeed && vault.goldShieldUnits > 0 && safeGoldPx > 0
      ? vault.goldShieldUnits * safeGoldPx
      : vault.goldShieldValue;
  const goldParkValueToman =
    !isUntouchedPlaceholderSeed && (vault.goldParkUnits ?? 0) > 0 && safeGoldPx > 0
      ? (vault.goldParkUnits ?? 0) * safeGoldPx
      : vault.goldParkValue ?? 0;

  return {
    goldShieldValueToman,
    goldParkValueToman,
    totalGoldToman: goldShieldValueToman + goldParkValueToman,
  };
}

export function accruePmsFixedIncome(
  vault: VaultState,
  targetDate: string,
  annualRate: number = 0.402,
  useFixedIncomeEtf: boolean = true
): { updatedVault: VaultState; accruedAmount: number; daysAccrued: number } {
  const normalized = normalizeVaultState(vault);
  const ta = Date.parse(normalized.lastAccrualDate + 'T00:00:00Z');
  const tb = Date.parse(targetDate + 'T00:00:00Z');
  const daysAccrued =
    Number.isFinite(ta) && Number.isFinite(tb)
      ? Math.max(0, Math.round((tb - ta) / 86_400_000))
      : 0;

  if (daysAccrued <= 0) {
    return { updatedVault: normalized, accruedAmount: 0, daysAccrued: 0 };
  }

  const rate = useFixedIncomeEtf ? Math.min(0.42, annualRate + 0.015) : annualRate;
  const factor = (rate / 365) * daysAccrued;
  const freeInt = normalized.freeCash * factor;
  const lockInt = normalized.lockedTrancheReserve * factor;
  const skimInt = normalized.safeSkimVault * factor * 0.85;
  const accruedAmount = freeInt + lockInt + skimInt;

  return {
    updatedVault: {
      ...normalized,
      freeCash: normalized.freeCash + freeInt,
      lockedTrancheReserve: normalized.lockedTrancheReserve + lockInt,
      safeSkimVault: normalized.safeSkimVault + skimInt,
      fixedIncomeInterestEarned: normalized.fixedIncomeInterestEarned + accruedAmount,
      lastAccrualDate: targetDate,
    },
    accruedAmount,
    daysAccrued,
  };
}

export function recordPmsTrade(
  vault: VaultState,
  params: {
    symbol: string;
    side: 'BUY' | 'SELL';
    shares: number;
    price: number;
    date: string;
    jDate: string;
    safeSkimEnabled: boolean;
    currentBarIdx: number;
    twoStepSettlement?: boolean;
    executionSource?: ExecutionSource;
    overrideReason?: string;
    strategyId?: string;
    systemSuggestedPrice?: number;
    systemSuggestedShares?: number;
    allowGoldParkDraw?: boolean;
    goldRefPrice?: number;
    importFingerprint?: string;
    brokerRefId?: string;
    actualFeeTomanOverride?: number;
    brokerTagOverride?: string;
    reasonOverride?: string;
  }
): { vault: VaultState; error?: string; createdSettlement?: PendingSettlement } {
  const {
    symbol,
    side,
    shares,
    price,
    date,
    jDate,
    safeSkimEnabled,
    currentBarIdx,
    twoStepSettlement = false,
    executionSource = 'MANUAL_REAL_PRICE',
    overrideReason,
    strategyId,
    systemSuggestedPrice,
    systemSuggestedShares,
    allowGoldParkDraw = false,
    goldRefPrice = DEFAULT_GOLD_PRICE_TOMAN,
    importFingerprint,
    brokerRefId,
    actualFeeTomanOverride,
    brokerTagOverride,
    reasonOverride,
  } = params;
  const baseVault = normalizeVaultState(vault);
  if (
    !symbol ||
    !Number.isFinite(shares) ||
    !Number.isFinite(price) ||
    shares <= 0 ||
    price <= 0
  ) {
    return { vault: baseVault, error: 'لطفاً نماد، تعداد سهام و قیمت معتبر وارد کنید.' };
  }
  if (executionSource === 'MANUAL_OVERRIDE' && !overrideReason?.trim()) {
    return {
      vault: baseVault,
      error: 'برای ثبت تغییر دستی (Manual Override)، درج دلیل کوتاه الزامی است.',
    };
  }

  const spec = REGISTRY_MAP[symbol];
  const category = spec?.category ?? 'SECTOR_ETF';
  const industry = spec?.industry ?? 'METALS';
  const gross = shares * price;
  const brokerDiscountPct = baseVault.brokerDiscountPct ?? 0;
  const feeSplit = splitOrderFeeComponents(gross, category, side, brokerDiscountPct);
  const hasActualFeeOverride =
    typeof actualFeeTomanOverride === 'number' &&
    Number.isFinite(actualFeeTomanOverride) &&
    actualFeeTomanOverride >= 0;
  const fee = hasActualFeeOverride ? actualFeeTomanOverride : feeSplit.totalFeeToman;
  const appliedTaxToman = hasActualFeeOverride
    ? side === 'SELL' && category === 'STOCK'
      ? Math.min(fee, gross * 0.005)
      : 0
    : feeSplit.taxToman;
  const appliedCommissionToman = hasActualFeeOverride
    ? Math.max(0, fee - appliedTaxToman)
    : feeSplit.commissionToman;
  const appliedRebateSavedToman = hasActualFeeOverride
    ? Math.max(0, feeSplit.totalFeeToman - fee)
    : feeSplit.rebateSavedToman;
  const effectiveBrokerTag = brokerTagOverride?.trim() || baseVault.defaultBrokerTag;
  const safeGoldP =
    Number.isFinite(goldRefPrice) && goldRefPrice > 0
      ? goldRefPrice
      : DEFAULT_GOLD_PRICE_TOMAN;

  const nextVault: VaultState = {
    ...baseVault,
    positions: { ...baseVault.positions },
    cooldownUntilIdx: { ...baseVault.cooldownUntilIdx },
    tradeHistory: [...baseVault.tradeHistory],
    pendingSettlements: [...(baseVault.pendingSettlements ?? [])],
  };

  if (side === 'BUY') {
    const cooldownEnd = nextVault.cooldownUntilIdx[symbol] ?? 0;
    if (currentBarIdx < cooldownEnd && executionSource !== 'MANUAL_OVERRIDE') {
      return {
        vault: baseVault,
        error: `نماد ${symbol} در دوره کولداون ۱۵ روزه پس از خروج قرار دارد.`,
      };
    }
    const totalCost = gross + fee;
    const currentGoldParkMtm = resolveVaultGoldValuesToman(nextVault, safeGoldP).goldParkValueToman;
    const goldParkAvail = allowGoldParkDraw ? currentGoldParkMtm : 0;
    const totalAvailable =
      nextVault.freeCash + nextVault.lockedTrancheReserve + goldParkAvail;
    if (totalCost > totalAvailable) {
      return {
        vault: baseVault,
        error: allowGoldParkDraw
          ? 'مجموع نقد درآمد ثابت، ذخیره پلکانی و پارک طلا برای این خرید کافی نیست.'
          : 'موجودی نقد درآمد ثابت شکار و ذخیره پلکانی (free_cash + locked_tranche_reserve) کافی نیست.',
      };
    }
    // Pecking order: 100% Fixed-Income (freeCash) first -> lockedReserve -> Gold Park (if allowed)
    let remaining = totalCost;
    const fromFree = Math.min(nextVault.freeCash, remaining);
    nextVault.freeCash -= fromFree;
    remaining -= fromFree;

    const fromLocked = Math.min(nextVault.lockedTrancheReserve, remaining);
    nextVault.lockedTrancheReserve -= fromLocked;
    remaining -= fromLocked;

    let fromGoldPark = 0;
    if (remaining > 0 && allowGoldParkDraw) {
      fromGoldPark = Math.min(currentGoldParkMtm, remaining);
      nextVault.goldParkValue = Math.max(0, currentGoldParkMtm - fromGoldPark);
      nextVault.goldParkUnits = nextVault.goldParkValue / safeGoldP;
    }

    const existing = nextVault.positions[symbol];
    if (existing) {
      const newShares = existing.shares + shares;
      nextVault.positions[symbol] = {
        ...existing,
        shares: newShares,
        avgCost: (existing.shares * existing.avgCost + totalCost) / newShares,
        tranchesBought: Math.min(3, existing.tranchesBought + 1),
        lastTradeDate: date,
        peakPrice: Math.max(existing.peakPrice, price),
      };
    } else {
      nextVault.positions[symbol] = {
        symbol,
        category,
        industry,
        shares,
        avgCost: totalCost / shares,
        tranchesBought: 1,
        nextTrancheDueIdx: currentBarIdx + 10,
        lastTradeDate: date,
        entryDate: date,
        entryIdx: currentBarIdx,
        peakPrice: price,
        partialExited: false,
        pendingSplitsRemaining: 2,
      };
    }

    const reasonText =
      reasonOverride?.trim() ||
      (executionSource === 'SYSTEM_RECOMMENDED'
        ? 'ثبت سریع خرید طبق پیشنهاد سیستم (قیمت مشخص / محدود)'
        : executionSource === 'MANUAL_OVERRIDE'
        ? `Manual Override خرید: ${overrideReason?.trim()}`
        : 'ثبت دستی سفارش خرید با قیمت واقعی کارگزاری (قیمت مشخص / محدود)');

    const tr: TradeRecord = {
      id: `PMS-${Date.now().toString().slice(-6)}-${Math.random().toString(36).slice(2, 5)}`,
      date,
      jDate,
      symbol,
      category,
      side: 'BUY',
      tranche: nextVault.positions[symbol].tranchesBought,
      shares,
      price,
      grossAmount: gross,
      feeAndSlippage: fee,
      realizedPnl: 0,
      reason: reasonText,
      executionSource,
      overrideReason: overrideReason?.trim() || undefined,
      strategyId,
      systemSuggestedPrice,
      systemSuggestedShares,
      fundingFromFreeCash: fromFree,
      fundingFromLockedReserve: fromLocked,
      fundingFromGoldPark: fromGoldPark,
      fundingGoldRefPrice: fromGoldPark > 0 ? safeGoldP : undefined,
      brokerTag: effectiveBrokerTag,
      commissionToman: appliedCommissionToman,
      taxToman: appliedTaxToman,
      rebateSavedToman: appliedRebateSavedToman,
      brokerDiscountPctApplied: feeSplit.brokerDiscountPct,
      goldPriceAtTrade: safeGoldP,
      importFingerprint,
      brokerRefId: brokerRefId?.trim() || undefined,
    };
    nextVault.tradeHistory.unshift(tr);
    return { vault: nextVault };
  }

  // SELL
  const existing = nextVault.positions[symbol];
  if (!existing || existing.shares < shares) {
    return {
      vault: baseVault,
      error: `تعداد سهام موجود برای فروش در نماد ${symbol} کافی نیست.`,
    };
  }
  const netProceeds = gross - fee;
  const costBasis = shares * existing.avgCost;
  const realizedPnl = netProceeds - costBasis;
  const skim =
    safeSkimEnabled && realizedPnl > 0
      ? realizedPnl * ENGINE_CONFIG.SAFE_SKIM_PCT
      : 0;
  const netToReallocate = Math.max(0, netProceeds - skim);

  let createdSettlement: PendingSettlement | undefined;
  const useDeferredQueue =
    twoStepSettlement &&
    (category === 'SECTOR_ETF' ||
      category === 'STOCK' ||
      category === 'COMMODITY_ETF' ||
      category === 'LEVERAGED_ETF');

  const settlementDays = category === 'STOCK' ? 2 : 1;
  const settlementCycleLabel: 'T+1' | 'T+2' = category === 'STOCK' ? 'T+2' : 'T+1';

  if (useDeferredQueue) {
    const nextBiz = getNextTehranBusinessDay(date, settlementDays);
    createdSettlement = {
      id: `SET-${Date.now().toString().slice(-6)}-${Math.random().toString(36).slice(2, 5)}`,
      symbol,
      category,
      sellDate: date,
      sellJDate: jDate,
      grossAmount: gross,
      netProceeds,
      skimAmount: skim,
      netToReallocate,
      unlockBusinessDate: nextBiz.isoDate,
      unlockBusinessJDate: nextBiz.jDate,
      settlementCycleLabel,
      status: 'PENDING_T1',
    };
    nextVault.pendingSettlements = [
      createdSettlement,
      ...(nextVault.pendingSettlements ?? []),
    ];
  } else {
    if (skim > 0) {
      nextVault.safeSkimVault += skim;
    }
    nextVault.freeCash += netToReallocate;
  }

  const remShares = existing.shares - shares;
  if (remShares <= 0) {
    delete nextVault.positions[symbol];
    nextVault.cooldownUntilIdx[symbol] = currentBarIdx + ENGINE_CONFIG.REENTRY_COOLDOWN_DAYS;
  } else {
    nextVault.positions[symbol] = {
      ...existing,
      shares: remShares,
      lastTradeDate: date,
      partialExited: true,
    };
  }

  const tr: TradeRecord = {
    id: `PMS-${Date.now().toString().slice(-6)}-${Math.random().toString(36).slice(2, 5)}`,
    date,
    jDate,
    symbol,
    category,
    side: 'SELL',
    shares,
    price,
    grossAmount: gross,
    feeAndSlippage: fee,
    realizedPnl,
    reason:
      reasonOverride?.trim() ||
      (useDeferredQueue
        ? `گام ۱ فروش (${symbol}) — قفل تسویه ${settlementCycleLabel} کارگزاری تا ${createdSettlement?.unlockBusinessJDate}`
        : executionSource === 'MANUAL_OVERRIDE'
        ? `Manual Override فروش (${symbol}): ${overrideReason?.trim()}`
        : skim > 0
        ? `فروش PMS + تزریق ۵.۵٪ سود (${Math.round(skim).toLocaleString()} ت) به قلک مستمری`
        : 'ثبت فروش در پنل PMS'),
    executionSource,
    overrideReason: overrideReason?.trim() || undefined,
    strategyId,
    systemSuggestedPrice,
    systemSuggestedShares,
    settlementId: createdSettlement?.id,
    skimAmount: skim,
    avgCostAtTrade: existing.avgCost,
    settledDirectlyToFreeCash: useDeferredQueue ? 0 : netToReallocate,
    brokerTag: effectiveBrokerTag,
    commissionToman: appliedCommissionToman,
    taxToman: appliedTaxToman,
    rebateSavedToman: appliedRebateSavedToman,
    brokerDiscountPctApplied: feeSplit.brokerDiscountPct,
    goldPriceAtTrade: safeGoldP,
    importFingerprint,
    brokerRefId: brokerRefId?.trim() || undefined,
  };
  nextVault.tradeHistory.unshift(tr);
  return { vault: nextVault, createdSettlement };
}

export function recordManualOverrideSkip(
  vault: VaultState,
  params: {
    symbol: string;
    suggestedAction: 'BUY' | 'SELL' | 'HOLD';
    suggestedShares: number;
    suggestedPrice: number;
    date: string;
    jDate: string;
    overrideReason: string;
    strategyId?: string;
  }
): { vault: VaultState; error?: string } {
  const baseVault = normalizeVaultState(vault);
  if (!params.overrideReason.trim()) {
    return {
      vault: baseVault,
      error: 'برای رد کردن سیگنال سیستم، ثبت دلیل کوتاه الزامی است.',
    };
  }
  const spec = REGISTRY_MAP[params.symbol];
  const tr: TradeRecord = {
    id: `OVR-${Date.now().toString().slice(-6)}-${Math.random().toString(36).slice(2, 5)}`,
    date: params.date,
    jDate: params.jDate,
    symbol: params.symbol,
    category: spec?.category ?? 'SECTOR_ETF',
    side: 'OVERRIDE_SKIP',
    shares: params.suggestedShares,
    price: params.suggestedPrice,
    grossAmount: params.suggestedShares * params.suggestedPrice,
    feeAndSlippage: 0,
    realizedPnl: 0,
    reason: `رد سیگنال ${params.suggestedAction} سیستم (${params.symbol}): ${params.overrideReason.trim()}`,
    executionSource: 'MANUAL_OVERRIDE',
    overrideReason: params.overrideReason.trim(),
    strategyId: params.strategyId,
    systemSuggestedPrice: params.suggestedPrice,
    systemSuggestedShares: params.suggestedShares,
  };
  return {
    vault: {
      ...baseVault,
      tradeHistory: [tr, ...baseVault.tradeHistory],
    },
  };
}

export function completePendingSettlement(
  vault: VaultState,
  settlementId: string,
  options?: {
    goldRefPrice?: number;
    v281PeckingOrder?: boolean;
    completedAtDate?: string;
    completedAtJDate?: string;
  }
): {
  vault: VaultState;
  toSkim: number;
  toGold: number;
  toFixed: number;
  error?: string;
} {
  const baseVault = normalizeVaultState(vault);
  const queue = [...(baseVault.pendingSettlements ?? [])];
  const idx = queue.findIndex((s) => s.id === settlementId && s.status === 'PENDING_T1');
  if (idx < 0) {
    return {
      vault: baseVault,
      toSkim: 0,
      toGold: 0,
      toFixed: 0,
      error: 'ردیف تسویه در انتظار یافت نشد یا قبلاً تکمیل شده است.',
    };
  }

  const item = queue[idx];
  const goldRefPrice =
    Number.isFinite(options?.goldRefPrice) && (options?.goldRefPrice ?? 0) > 0
      ? (options?.goldRefPrice as number)
      : DEFAULT_GOLD_PRICE_TOMAN;
  const useV281 = options?.v281PeckingOrder ?? true;
  const toSkim = item.skimAmount;
  let toGold = 0;
  let settledGoldFee = 0;
  let settledGoldNet = 0;
  let toFixed = item.netToReallocate;
  const goldBuyFeeRate = getEffectiveCommissionRateForCategory(
    'GOLD_BENCHMARK',
    'BUY',
    baseVault.brokerDiscountPct ?? 0
  );

  const nextVault: VaultState = {
    ...baseVault,
    safeSkimVault: baseVault.safeSkimVault + toSkim,
    tradeHistory: [...baseVault.tradeHistory],
  };

  if (useV281) {
    const remainingPositionsVal = Object.values(baseVault.positions).reduce(
      (acc, p) => acc + p.shares * p.avgCost,
      0
    );
    const {
      goldParkValueToman: currentGoldParkMtm,
      goldShieldValueToman: currentGoldShieldMtm,
    } = resolveVaultGoldValuesToman(baseVault, goldRefPrice);
    const hasDedicatedGoldPark =
      currentGoldParkMtm > 0 ||
      Math.abs(baseVault.goldShieldValue - baseVault.initialCapital * (10 / 66)) <
        baseVault.initialCapital * 0.05;

    if (hasDedicatedGoldPark) {
      const armyEstimate =
        baseVault.freeCash +
        currentGoldParkMtm +
        remainingPositionsVal +
        item.netToReallocate;
      const goldParkCeiling = armyEstimate * 0.6;
      const deficit = Math.max(0, goldParkCeiling - currentGoldParkMtm);
      toGold = Math.min(item.netToReallocate, deficit);
      toFixed = Math.max(0, item.netToReallocate - toGold);
      if (toGold > 0) {
        settledGoldFee = toGold * goldBuyFeeRate;
        settledGoldNet = Math.max(0, toGold - settledGoldFee);
        nextVault.goldParkValue = currentGoldParkMtm + settledGoldNet;
        nextVault.goldParkUnits = nextVault.goldParkValue / goldRefPrice;
      }
    } else {
      const armyTotalEstimate =
        baseVault.freeCash +
        currentGoldShieldMtm +
        remainingPositionsVal +
        item.netToReallocate;
      const goldTargetCeiling = armyTotalEstimate * 0.6;
      const deficit = Math.max(0, goldTargetCeiling - currentGoldShieldMtm);
      toGold = Math.min(item.netToReallocate, deficit);
      toFixed = Math.max(0, item.netToReallocate - toGold);
      if (toGold > 0) {
        settledGoldFee = toGold * goldBuyFeeRate;
        settledGoldNet = Math.max(0, toGold - settledGoldFee);
        nextVault.goldShieldValue = currentGoldShieldMtm + settledGoldNet;
        nextVault.goldShieldUnits = nextVault.goldShieldValue / goldRefPrice;
      }
    }
  }

  const completedAtDate = options?.completedAtDate ?? item.unlockBusinessDate;
  const completedAtJDate = options?.completedAtJDate ?? item.unlockBusinessJDate;

  nextVault.freeCash += toFixed;
  queue[idx] = {
    ...item,
    status: 'COMPLETED',
    completedAt: completedAtDate,
    completedAtJDate,
    settledToSkimToman: toSkim,
    settledToGoldNetToman: settledGoldNet,
    settledGoldFeeToman: settledGoldFee,
    settledToFixedToman: toFixed,
  };
  nextVault.pendingSettlements = queue;

  nextVault.tradeHistory.unshift({
    id: `SET-OK-${Date.now().toString().slice(-5)}`,
    date: completedAtDate,
    jDate: completedAtJDate,
    symbol: item.symbol,
    category: item.category,
    side: 'SKIM',
    shares: 0,
    price: 0,
    grossAmount: item.netProceeds,
    feeAndSlippage: settledGoldFee,
    realizedPnl: toSkim,
    executionSource: 'SETTLEMENT_AUTO',
    brokerTag: baseVault.defaultBrokerTag,
    commissionToman: settledGoldFee,
    taxToman: 0,
    goldPriceAtTrade: goldRefPrice,
    reason: `گام ۲ تکمیل تسویه T+1 (${item.symbol}): مستمری ${Math.round(toSkim).toLocaleString()} ت · پارک طلا ${Math.round(toGold).toLocaleString()} ت · درآمد ثابت ${Math.round(toFixed).toLocaleString()} ت`,
  });

  return { vault: nextVault, toSkim, toGold, toFixed };
}

export function importVaultFromJson(rawJson: string): {
  vault?: VaultState;
  error?: string;
} {
  try {
    const parsed = JSON.parse(rawJson) as Partial<VaultState>;
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      !Number.isFinite(parsed.initialCapital) ||
      !Number.isFinite(parsed.freeCash) ||
      !Number.isFinite(parsed.goldShieldValue) ||
      !Number.isFinite(parsed.safeSkimVault) ||
      (parsed.initialCapital as number) <= 0
    ) {
      return {
        error: 'ساختار فایل vault_main_v28.json / vault_practice_v28.json معتبر نیست (فیلدهای مالی پایه یافت نشد).',
      };
    }
    const clean = normalizeVaultState({
      initialCapital: Number(parsed.initialCapital),
      freeCash: Number(parsed.freeCash),
      lockedTrancheReserve: parsed.lockedTrancheReserve ?? 0,
      safeSkimVault: Number(parsed.safeSkimVault),
      goldShieldValue: Number(parsed.goldShieldValue),
      goldShieldUnits: parsed.goldShieldUnits ?? 0,
      goldParkValue: parsed.goldParkValue ?? 0,
      goldParkUnits: parsed.goldParkUnits ?? 0,
      lastAccrualDate: parsed.lastAccrualDate ?? '2026-10-28',
      totalPensionWithdrawn: parsed.totalPensionWithdrawn ?? 0,
      fixedIncomeInterestEarned: parsed.fixedIncomeInterestEarned ?? 0,
      positions: parsed.positions ?? {},
      dpsReceivables: Array.isArray(parsed.dpsReceivables) ? parsed.dpsReceivables : [],
      cooldownUntilIdx: parsed.cooldownUntilIdx ?? {},
      tradeHistory: Array.isArray(parsed.tradeHistory) ? parsed.tradeHistory : [],
      pendingSettlements: Array.isArray(parsed.pendingSettlements)
        ? parsed.pendingSettlements
        : [],
      liquiditySplit: parsed.liquiditySplit,
      practiceMode: Boolean(parsed.practiceMode),
      externalCashFlows: Array.isArray(parsed.externalCashFlows)
        ? parsed.externalCashFlows
        : [],
      corporateActions: Array.isArray(parsed.corporateActions)
        ? parsed.corporateActions
        : [],
      reconciliationHistory: Array.isArray(parsed.reconciliationHistory)
        ? parsed.reconciliationHistory
        : [],
      brokerDiscountPct:
        typeof parsed.brokerDiscountPct === 'number' &&
        Number.isFinite(parsed.brokerDiscountPct)
          ? Math.min(30, Math.max(0, parsed.brokerDiscountPct))
          : 0,
      defaultBrokerTag:
        typeof parsed.defaultBrokerTag === 'string' && parsed.defaultBrokerTag.trim()
          ? parsed.defaultBrokerTag
          : 'کارگزاری اصلی',
      unitLedger: parsed.unitLedger,
      lastBrokerImportMeta: parsed.lastBrokerImportMeta,
      targetAllocation:
        parsed.targetAllocation &&
        Number.isFinite(parsed.targetAllocation.equityPct) &&
        Number.isFinite(parsed.targetAllocation.fixedIncomePct)
          ? {
              equityPct: Math.min(100, Math.max(0, Math.round(parsed.targetAllocation.equityPct))),
              fixedIncomePct: Math.min(
                100,
                Math.max(0, Math.round(parsed.targetAllocation.fixedIncomePct))
              ),
              updatedAtIso: parsed.targetAllocation.updatedAtIso,
            }
          : undefined,
    });
    return { vault: clean };
  } catch {
    return { error: 'فایل انتخاب‌شده JSON معتبر نیست.' };
  }
}

export function generateLiveOrderSheet(
  ctx: PrecomputedMarket,
  vault: VaultState,
  flags: FeatureFlags
): {
  sanity: SanityCheckResult;
  orders: PmsOrderRecommendation[];
  blockedByGuard: boolean;
} {
  const sanity = runPreExecutionSanityGuard(ctx.datasets);
  if (!sanity.passed) {
    return { sanity, orders: [], blockedByGuard: true };
  }

  if (ctx.calendar.length === 0 || !ctx.goldBenchmarkSymbol) {
    return {
      sanity: {
        ...sanity,
        passed: false,
        errors: [
          ctx.blockedReason ??
            'شاخص واقعی طلا (لوتوس یا عیار) یا دیتای واقعی برای اسکن سفارش‌های زنده موجود نیست.',
          ...sanity.errors,
        ],
      },
      orders: [],
      blockedByGuard: true,
    };
  }

  const lastCalendar = ctx.calendar[ctx.calendar.length - 1];
  const lastIdx = ctx.calendar.length - 1;
  const orders: PmsOrderRecommendation[] = [];

  // Check exits for current positions
  for (const pos of Object.values(vault.positions)) {
    const bars = ctx.datasets[pos.symbol];
    const lastBar = bars?.[bars.length - 1];
    const snap = lastBar
      ? ctx.indicatorsBySymbol[pos.symbol]?.get(lastBar.date)
      : undefined;
    if (!lastBar || !snap) continue;

    const profitPct = pos.avgCost > 0 ? lastBar.adjFinal / pos.avgCost - 1 : 0;
    if (
      snap.goldCompositePct >= 0.75 ||
      (flags.IOFI_Radar &&
        snap.iofi <= ENGINE_CONFIG.IOFI_CEILING_TRAP &&
        snap.apathyRatio >= ENGINE_CONFIG.APATHY_MIN_RATIO)
    ) {
      const suggestedShares =
        snap.goldCompositePct >= 0.85 ? pos.shares : Math.floor(pos.shares * 0.5);
      orders.push({
        symbol: pos.symbol,
        nameFa: REGISTRY_MAP[pos.symbol]?.nameFa ?? pos.symbol,
        action: 'SELL',
        tranche: snap.goldCompositePct >= 0.85 ? 2 : 1,
        suggestedShares,
        estimatedPrice: lastBar.adjFinal,
        estimatedValue: lastBar.adjFinal * suggestedShares,
        goldPct: snap.goldCompositePct * 100,
        iofi: snap.iofi,
        reason: `سیگنال خروج (صدک طلا ${(snap.goldCompositePct * 100).toFixed(1)}٪، سود ${(profitPct * 100).toFixed(1)}٪)`,
      });
    }
  }

  // Compute live mark-to-market total equity (matching Accounting NAV: Gold MTM + DPS + Locked Bonus)
  const goldSym = ctx.goldBenchmarkSymbol ?? 'عیار';
  const goldBars = ctx.datasets[goldSym] ?? ctx.datasets['عیار'] ?? ctx.datasets['لوتوس'];
  const latestGoldPrice =
    goldBars && goldBars.length > 0 && goldBars[goldBars.length - 1].adjFinal > 0
      ? goldBars[goldBars.length - 1].adjFinal
      : ctx.goldEtfComparisons?.[0]?.latestPriceToman ?? DEFAULT_GOLD_PRICE_TOMAN;

  const {
    goldShieldValueToman: goldShieldMtm,
    goldParkValueToman: goldParkMtm,
  } = resolveVaultGoldValuesToman(vault, latestGoldPrice);

  const positionsMarketVal = Object.values(vault.positions).reduce((sum, p) => {
    const pBars = ctx.datasets[p.symbol];
    const lastPx = pBars?.[pBars.length - 1]?.adjFinal ?? p.avgCost;
    return sum + p.shares * lastPx;
  }, 0);
  const lockedBonusVal = (vault.corporateActions ?? [])
    .filter((ca) => ca.type === 'BONUS_SHARES' && ca.status === 'PENDING' && (ca.bonusShares ?? 0) > 0)
    .reduce((sum, ca) => {
      const pBars = ctx.datasets[ca.symbol];
      const lastPx = pBars?.[pBars.length - 1]?.adjFinal ?? vault.positions[ca.symbol]?.avgCost ?? 0;
      return sum + (ca.bonusShares ?? 0) * lastPx;
    }, 0);
  const pendingDpsVal =
    (vault.corporateActions ?? [])
      .filter((ca) => ca.type === 'DPS_DECLARED' && ca.status === 'PENDING')
      .reduce((sum, ca) => sum + Math.max(0, ca.expectedCashToman ?? 0), 0) +
    (vault.dpsReceivables ?? []).reduce((sum, d) => sum + Math.max(0, d.amount), 0);
  const pendingSettlementVal = (vault.pendingSettlements ?? [])
    .filter((s) => s.status === 'PENDING_T1')
    .reduce((sum, s) => sum + Math.max(0, s.netToReallocate) + Math.max(0, s.skimAmount), 0);
  const liveTotalEquityToman =
    vault.freeCash +
    vault.lockedTrancheReserve +
    goldShieldMtm +
    goldParkMtm +
    vault.safeSkimVault +
    positionsMarketVal +
    lockedBonusVal +
    pendingDpsVal +
    pendingSettlementVal;

  // Scan top buy candidates from latest available real bars
  const heldCount = Object.keys(vault.positions).length;
  const minCashThreshold = vault.practiceMode ? 100_000 : 100_000_000;
  if (heldCount < ENGINE_CONFIG.MAX_SLOTS && vault.freeCash > minCashThreshold) {
    const candidates: PmsOrderRecommendation[] = [];
    for (const sym of Object.keys(ctx.datasets)) {
      const spec = REGISTRY_MAP[sym];
      if (
        sym === '__GOLD_COMPOSITE__' ||
        spec?.category === 'GOLD_BENCHMARK' ||
        spec?.category === 'FIXED_INCOME_ETF' ||
        vault.positions[sym]
      ) {
        continue;
      }
      if ((vault.cooldownUntilIdx[sym] ?? 0) > lastIdx) continue;
      const bars = ctx.datasets[sym];
      const lastBar = bars?.[bars.length - 1];
      const snap = lastBar
        ? ctx.indicatorsBySymbol[sym]?.get(lastBar.date)
        : undefined;
      if (!lastBar || !snap || lastBar.isLockedQueue) continue;

      const maxGold = spec?.category === 'COMMODITY_ETF' ? 0.36 : 0.28;
      if (snap.goldCompositePct <= maxGold && lastBar.adjFinal >= snap.vwma20 * 0.98) {
        const sizing = computeScientificPositionSizing({
          category: spec?.category ?? 'SECTOR_ETF',
          liveTotalEquityToman: Math.max(liveTotalEquityToman, vault.initialCapital),
          maxTranches: 3,
          availableFundingToman: vault.freeCash,
          bars,
        });
        const shares = Math.floor(sizing.trancheBudgetToman / lastBar.adjFinal);
        if (shares > 0) {
          candidates.push({
            symbol: sym,
            nameFa: spec?.nameFa ?? sym,
            action: 'BUY',
            tranche: 1,
            suggestedShares: shares,
            estimatedPrice: lastBar.adjFinal,
            estimatedValue: shares * lastBar.adjFinal,
            goldPct: snap.goldCompositePct * 100,
            iofi: snap.iofi,
            reason: `صدک طلا ${(snap.goldCompositePct * 100).toFixed(1)}٪ < آستانه، بالای VWMA_20 (${lastCalendar.jDate}) · ${sizing.bindingConstraintFa}`,
          });
        }
      }
    }
    candidates.sort((a, b) => a.goldPct - b.goldPct);
    orders.push(...candidates.slice(0, 3));
  }

  return { sanity, orders, blockedByGuard: false };
}

/**
 * Atomically deletes/reverses a single BUY or SELL trade from tradeHistory
 * and accurately restores cash/gold-park, open position avgCost/shares/tranches,
 * pending T+1/T+2 settlements, and safeSkimVault.
 */
export function deletePmsTrade(
  vault: VaultState,
  tradeId: string
): { vault: VaultState; messageFa?: string; error?: string } {
  const baseVault = normalizeVaultState(vault);
  const idx = baseVault.tradeHistory.findIndex((t) => t.id === tradeId);
  if (idx < 0) {
    return { vault: baseVault, error: 'تراکنش مورد نظر در تاریخچه یافت نشد.' };
  }
  const target = baseVault.tradeHistory[idx];
  if (target.side !== 'BUY' && target.side !== 'SELL') {
    const nextHistory = baseVault.tradeHistory.filter((t) => t.id !== tradeId);
    return {
      vault: { ...baseVault, tradeHistory: nextHistory },
      messageFa: `رکورد «${target.symbol}» از تاریخچه حذف شد.`,
    };
  }

  const pendingQueue = [...(baseVault.pendingSettlements ?? [])];
  const nextVault: VaultState = {
    ...baseVault,
    positions: { ...baseVault.positions },
    cooldownUntilIdx: { ...baseVault.cooldownUntilIdx },
    tradeHistory: baseVault.tradeHistory.filter((t) => t.id !== tradeId),
    pendingSettlements: pendingQueue,
  };

  if (target.side === 'BUY') {
    const totalPaid = target.grossAmount + target.feeAndSlippage;
    const hasExactSplit =
      target.fundingFromFreeCash !== undefined ||
      target.fundingFromLockedReserve !== undefined ||
      target.fundingFromGoldPark !== undefined;

    if (hasExactSplit) {
      nextVault.freeCash += target.fundingFromFreeCash ?? 0;
      nextVault.lockedTrancheReserve += target.fundingFromLockedReserve ?? 0;
      if (target.fundingFromGoldPark && target.fundingFromGoldPark > 0) {
        const refG =
          target.fundingGoldRefPrice && target.fundingGoldRefPrice > 0
            ? target.fundingGoldRefPrice
            : DEFAULT_GOLD_PRICE_TOMAN;
        nextVault.goldParkValue = (nextVault.goldParkValue ?? 0) + target.fundingFromGoldPark;
        nextVault.goldParkUnits = nextVault.goldParkValue / refG;
      }
    } else {
      nextVault.freeCash += totalPaid;
    }

    const pos = nextVault.positions[target.symbol];
    if (pos) {
      const remainingShares = pos.shares - target.shares;
      if (remainingShares <= 0) {
        delete nextVault.positions[target.symbol];
      } else {
        const prevTotalCost = pos.shares * pos.avgCost;
        const remainingCost = Math.max(0, prevTotalCost - totalPaid);
        const nextAvgCost =
          remainingCost > 0 ? remainingCost / remainingShares : pos.avgCost;
        nextVault.positions[target.symbol] = {
          ...pos,
          shares: remainingShares,
          avgCost: nextAvgCost,
          tranchesBought: Math.max(1, pos.tranchesBought - 1),
        };
      }
    }

    return {
      vault: nextVault,
      messageFa: `خرید ${Math.round(target.shares).toLocaleString('en-US')} سهم ${target.symbol} حذف شد و کل مبلغ با کارمزد (${Math.round(
        totalPaid
      ).toLocaleString('en-US')} تومان) به نقدینگی سبد برگشت.`,
    };
  }

  // Reversing a SELL trade
  const matchedPendingIdx = pendingQueue.findIndex(
    (s) =>
      (target.settlementId && s.id === target.settlementId) ||
      (s.symbol === target.symbol &&
        s.status === 'PENDING_T1' &&
        Math.abs(s.grossAmount - target.grossAmount) < 5)
  );

  if (matchedPendingIdx >= 0) {
    pendingQueue.splice(matchedPendingIdx, 1);
  } else {
    const skimToReverse = target.skimAmount ?? 0;
    const directFreeToReverse =
      target.settledDirectlyToFreeCash ??
      Math.max(0, target.grossAmount - target.feeAndSlippage - skimToReverse);
    nextVault.freeCash = Math.max(0, nextVault.freeCash - directFreeToReverse);
    if (skimToReverse > 0) {
      nextVault.safeSkimVault = Math.max(0, nextVault.safeSkimVault - skimToReverse);
    }
  }

  const existingPos = nextVault.positions[target.symbol];
  const restoreCostBasis = target.avgCostAtTrade ?? target.price;
  if (existingPos) {
    const newShares = existingPos.shares + target.shares;
    nextVault.positions[target.symbol] = {
      ...existingPos,
      shares: newShares,
      avgCost:
        (existingPos.shares * existingPos.avgCost + target.shares * restoreCostBasis) /
        newShares,
    };
  } else {
    const spec = REGISTRY_MAP[target.symbol];
    nextVault.positions[target.symbol] = {
      symbol: target.symbol,
      category: target.category ?? spec?.category ?? 'SECTOR_ETF',
      industry: spec?.industry ?? 'METALS',
      shares: target.shares,
      avgCost: restoreCostBasis,
      tranchesBought: 1,
      nextTrancheDueIdx: 0,
      lastTradeDate: target.date,
      entryDate: target.date,
      entryIdx: 0,
      peakPrice: Math.max(restoreCostBasis, target.price),
      partialExited: false,
      pendingSplitsRemaining: 2,
    };
  }
  delete nextVault.cooldownUntilIdx[target.symbol];

  return {
    vault: nextVault,
    messageFa: `فروش ${Math.round(target.shares).toLocaleString('en-US')} سهم ${target.symbol} حذف شد و دارایی به پورتفو بازگردانده شد.`,
  };
}

/**
 * Atomically edits an existing BUY/SELL trade's shares and/or execution price.
 * Reverses the original trade first and applies the edited trade; if validation fails,
 * returns the untouched original vault with a clear Persian error message.
 */
export function editPmsTrade(
  vault: VaultState,
  tradeId: string,
  updates: {
    shares: number;
    price: number;
    safeSkimEnabled: boolean;
    currentBarIdx: number;
    twoStepSettlement?: boolean;
  }
): { vault: VaultState; messageFa?: string; error?: string } {
  const baseVault = normalizeVaultState(vault);
  const original = baseVault.tradeHistory.find((t) => t.id === tradeId);
  if (!original || (original.side !== 'BUY' && original.side !== 'SELL')) {
    return { vault: baseVault, error: 'فقط معاملات خرید و فروش قابل ویرایش هستند.' };
  }
  if (
    !Number.isFinite(updates.shares) ||
    updates.shares <= 0 ||
    !Number.isFinite(updates.price) ||
    updates.price <= 0
  ) {
    return { vault: baseVault, error: 'تعداد سهم و قیمت ویرایش‌شده باید بزرگ‌تر از صفر باشند.' };
  }

  const deleted = deletePmsTrade(baseVault, tradeId);
  if (deleted.error) return { vault: baseVault, error: deleted.error };

  const hadGoldParkDraw = Boolean(
    original.fundingFromGoldPark && original.fundingFromGoldPark > 0
  );
  const reapplied = recordPmsTrade(deleted.vault, {
    symbol: original.symbol,
    side: original.side,
    shares: updates.shares,
    price: updates.price,
    date: original.date,
    jDate: original.jDate,
    safeSkimEnabled: updates.safeSkimEnabled,
    currentBarIdx: updates.currentBarIdx,
    twoStepSettlement: updates.twoStepSettlement ?? Boolean(original.settlementId),
    executionSource: original.executionSource ?? 'MANUAL_REAL_PRICE',
    overrideReason: original.overrideReason,
    strategyId: original.strategyId,
    systemSuggestedPrice: original.systemSuggestedPrice,
    systemSuggestedShares: original.systemSuggestedShares,
    allowGoldParkDraw: hadGoldParkDraw,
    goldRefPrice: original.fundingGoldRefPrice,
  });

  if (reapplied.error) {
    return { vault: baseVault, error: reapplied.error };
  }

  return {
    vault: reapplied.vault,
    messageFa: `معامله ${original.side === 'BUY' ? 'خرید' : 'فروش'} ${original.symbol} به ${Math.round(
      updates.shares
    ).toLocaleString('en-US')} سهم در نرخ ${Math.round(updates.price).toLocaleString(
      'en-US'
    )} تومان ویرایش و مانده سبد به‌روزرسانی شد.`,
  };
}

/**
 * Completely removes an accidentally entered open position for a symbol
 * and atomically refunds all associated buy capital + fees back to the portfolio wallets.
 */
export function removePmsPositionCompletely(
  vault: VaultState,
  symbol: string
): {
  vault: VaultState;
  refundedToman: number;
  removedTradesCount: number;
  messageFa?: string;
  error?: string;
} {
  const baseVault = normalizeVaultState(vault);
  const pos = baseVault.positions[symbol];
  if (!pos) {
    return {
      vault: baseVault,
      refundedToman: 0,
      removedTradesCount: 0,
      error: `دارایی بازی با نماد ${symbol} یافت نشد.`,
    };
  }

  const symbolTradeIds = baseVault.tradeHistory
    .filter((t) => t.symbol === symbol && (t.side === 'BUY' || t.side === 'SELL'))
    .map((t) => t.id);

  let workingVault = baseVault;
  let removedTradesCount = 0;

  if (symbolTradeIds.length > 0) {
    const startCashTotal =
      baseVault.freeCash +
      baseVault.lockedTrancheReserve +
      (baseVault.goldParkValue ?? 0);

    for (const id of symbolTradeIds) {
      const res = deletePmsTrade(workingVault, id);
      if (!res.error) {
        workingVault = res.vault;
        removedTradesCount += 1;
      }
      if (!workingVault.positions[symbol]) break;
    }

    const residual = workingVault.positions[symbol];
    if (residual && residual.shares > 0) {
      const residualRefund = residual.shares * residual.avgCost;
      const nextPositions = { ...workingVault.positions };
      delete nextPositions[symbol];
      workingVault = {
        ...workingVault,
        freeCash: workingVault.freeCash + residualRefund,
        positions: nextPositions,
      };
    }

    const endCashTotal =
      workingVault.freeCash +
      workingVault.lockedTrancheReserve +
      (workingVault.goldParkValue ?? 0);
    const refundedToman = Math.max(0, endCashTotal - startCashTotal);

    return {
      vault: workingVault,
      refundedToman,
      removedTradesCount,
      messageFa: `نماد ${symbol} به‌طور کامل از پورتفو حذف شد و ${Math.round(
        refundedToman
      ).toLocaleString('en-US')} تومان به موجودی نقد/پارک سبد بازگردانده شد.`,
    };
  }

  const refundedToman = Math.round(pos.shares * pos.avgCost);
  const nextPositions = { ...baseVault.positions };
  delete nextPositions[symbol];
  const nextCooldown = { ...baseVault.cooldownUntilIdx };
  delete nextCooldown[symbol];

  const nextVault: VaultState = {
    ...baseVault,
    freeCash: baseVault.freeCash + refundedToman,
    positions: nextPositions,
    cooldownUntilIdx: nextCooldown,
    pendingSettlements: (baseVault.pendingSettlements ?? []).filter(
      (s) => s.symbol !== symbol
    ),
  };

  return {
    vault: nextVault,
    refundedToman,
    removedTradesCount: 0,
    messageFa: `نماد ${symbol} به‌طور کامل حذف شد و بهای تمام‌شده آن (${refundedToman.toLocaleString(
      'en-US'
    )} تومان) به نقد آزاد سبد برگشت.`,
  };
}
