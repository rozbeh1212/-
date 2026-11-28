import {
  computeVaultTotalNavToman,
  getGoldStartAndLatestPrices,
  resolveVaultGoldValuesToman,
} from './accountingLedger';
import { PrecomputedMarket } from './backtestEngine';
import { DEFAULT_GOLD_PRICE_TOMAN } from './persianFormat';
import { normalizeVaultState } from './pmsEngine';
import { VaultState } from './types';

export type AllocationScopeMode = 'ACTIVE_60_40' | 'FULL_PORTFOLIO';

export interface AllocationSlice {
  id: 'EQUITY' | 'FIXED_INCOME' | 'GOLD' | 'PENSION';
  labelFa: string;
  shortLabelFa: string;
  valueToman: number;
  actualPct: number;
  targetPct: number;
  driftPct: number;
  rebalanceDeltaToman: number; // positive = need to BUY/ADD, negative = need to REDUCE/SELL
  color: string;
}

export interface AllocationPreset {
  id: string;
  labelFa: string;
  equityPct: number;
  fixedIncomePct: number;
  riskTagFa: string;
}

export const ALLOCATION_PRESETS: AllocationPreset[] = [
  {
    id: 'conservative',
    labelFa: 'محافظه‌کارانه (۳۰/۷۰)',
    equityPct: 30,
    fixedIncomePct: 70,
    riskTagFa: 'نوسان کم · تمرکز بر سود پایدار درآمد ثابت',
  },
  {
    id: 'balanced_60_40',
    labelFa: 'متعادل کلاسیک (۶۰/۴۰)',
    equityPct: 60,
    fixedIncomePct: 40,
    riskTagFa: 'توازن رشد سهام و سپر نقدینگی شکار',
  },
  {
    id: 'growth_75_25',
    labelFa: 'رشدی (۷۵/۲۵)',
    equityPct: 75,
    fixedIncomePct: 25,
    riskTagFa: 'بیشترین پتانسیل سود در روند صعودی بورس',
  },
  {
    id: 'defensive_20_80',
    labelFa: 'تدافعی (۲۰/۸۰)',
    equityPct: 20,
    fixedIncomePct: 80,
    riskTagFa: 'حفاظت حداکثری در رکود یا تنش بازار',
  },
];

export interface PortfolioAllocationSnapshot {
  scopeMode: AllocationScopeMode;
  totalNavToman: number;
  managedPoolToman: number;
  /** Live Toman amounts */
  equityToman: number;
  fixedIncomeToman: number;
  goldTotalToman: number;
  goldShieldToman: number;
  goldParkToman: number;
  pensionToman: number;
  /** Target split for the slider (always sums to 100%) */
  targetEquityPct: number;
  targetFixedPct: number;
  /** Actual split within the active Equity + Fixed pool (sums to 100% when pool > 0) */
  actualEquityInPoolPct: number;
  actualFixedInPoolPct: number;
  /** Exact rebalance transfer needed between Fixed Income and Equity */
  equityTransferToman: number; // + => move from Fixed to Equity (BUY Equity), - => move from Equity to Fixed (SELL Equity)
  driftAbsPct: number;
  isBalanced: boolean;
  rebalanceActionFa: string;
  /** Donut & Comparison chart slices */
  slices: AllocationSlice[];
  /** Estimated Iran annualized risk/return profile for chosen slider ratio */
  estimatedAnnualYieldPct: number;
  estimatedAnnualVolPct: number;
  profileLabelFa: string;
}

/**
 * Pure real-time computation of the 60/40 Portfolio Allocation & Rebalance Drift
 * directly grounded in canonical VaultState + PrecomputedMarket values.
 */
export function computePortfolioAllocationSnapshot(params: {
  vault: VaultState;
  ctx: PrecomputedMarket;
  targetEquityPct: number;
  scopeMode?: AllocationScopeMode;
  includeGoldParkInRiskSide?: boolean;
}): PortfolioAllocationSnapshot {
  const {
    ctx,
    scopeMode = 'ACTIVE_60_40',
    includeGoldParkInRiskSide = false,
  } = params;
  const vault = normalizeVaultState(params.vault);
  const clampedEquityTarget = Math.min(
    100,
    Math.max(0, Math.round(Number.isFinite(params.targetEquityPct) ? params.targetEquityPct : 60))
  );
  const clampedFixedTarget = 100 - clampedEquityTarget;

  const navInfo = computeVaultTotalNavToman(vault, ctx);
  const { latestGoldPrice } = getGoldStartAndLatestPrices(ctx);
  const goldBreakdown = resolveVaultGoldValuesToman(vault, latestGoldPrice);

  const rawEquityToman = Math.max(
    0,
    navInfo.openHoldingsValueToman + navInfo.lockedBonusValueToman
  );
  const fixedIncomeToman = Math.max(
    0,
    vault.freeCash +
      vault.lockedTrancheReserve +
      navInfo.pendingSettlementsToman +
      navInfo.pendingDpsToman
  );
  const goldShieldToman = Math.max(0, goldBreakdown.goldShieldValueToman);
  const goldParkToman = Math.max(0, goldBreakdown.goldParkValueToman);
  const goldTotalToman = goldShieldToman + goldParkToman;
  const pensionToman = Math.max(0, vault.safeSkimVault);

  const effectiveEquityToman = includeGoldParkInRiskSide
    ? rawEquityToman + goldParkToman
    : rawEquityToman;
  const remainingGoldToman = includeGoldParkInRiskSide
    ? goldShieldToman
    : goldTotalToman;

  const managedPoolToman = effectiveEquityToman + fixedIncomeToman;
  const totalNavToman = Math.max(0, navInfo.totalNavToman);

  const actualEquityInPoolPct =
    managedPoolToman > 0 ? (effectiveEquityToman / managedPoolToman) * 100 : 0;
  const actualFixedInPoolPct =
    managedPoolToman > 0 ? (fixedIncomeToman / managedPoolToman) * 100 : 0;

  const targetEquityPoolToman = managedPoolToman * (clampedEquityTarget / 100);
  const targetFixedPoolToman = managedPoolToman * (clampedFixedTarget / 100);

  const equityTransferToman = Math.round(targetEquityPoolToman - effectiveEquityToman);
  const driftAbsPct = Math.abs(actualEquityInPoolPct - clampedEquityTarget);
  const isBalanced = managedPoolToman > 0 && driftAbsPct <= 2.5;

  let rebalanceActionFa = '';
  if (managedPoolToman <= 0) {
    rebalanceActionFa = 'سرمایه فعالی در بخش سهام و درآمد ثابت برای محاسبه تراز وجود ندارد.';
  } else if (isBalanced) {
    rebalanceActionFa = `سبد شما با نسبت هدف ${clampedEquityTarget}٪ سهام / ${clampedFixedTarget}٪ درآمد ثابت کاملاً متعادل است (انحراف کمتر از ۲.۵٪).`;
  } else if (equityTransferToman > 0) {
    rebalanceActionFa = `برای رسیدن به وزن ${clampedEquityTarget}٪ سهام، لازم است معادل ${formatCompactTomanSimple(
      equityTransferToman
    )} از درآمد ثابت به سهام منتقل شود.`;
  } else {
    rebalanceActionFa = `وزن سهام بیش از هدف شماست؛ برای رسیدن به ${clampedFixedTarget}٪ درآمد ثابت، معادل ${formatCompactTomanSimple(
      Math.abs(equityTransferToman)
    )} از سهام به درآمد ثابت جابه‌جا کنید.`;
  }

  // Build slices according to scope mode
  const slices: AllocationSlice[] = [];
  if (scopeMode === 'ACTIVE_60_40') {
    slices.push(
      {
        id: 'EQUITY',
        labelFa: includeGoldParkInRiskSide
          ? 'بخش رشدی (سهام + پارک طلا)'
          : 'بخش سهام و صندوق‌های سهامی',
        shortLabelFa: includeGoldParkInRiskSide ? 'سهام و پارک طلا' : 'سهام',
        valueToman: effectiveEquityToman,
        actualPct: actualEquityInPoolPct,
        targetPct: clampedEquityTarget,
        driftPct: actualEquityInPoolPct - clampedEquityTarget,
        rebalanceDeltaToman: equityTransferToman,
        color: '#0f766e', // Deep teal
      },
      {
        id: 'FIXED_INCOME',
        labelFa: 'بخش درآمد ثابت و نقدینگی',
        shortLabelFa: 'درآمد ثابت',
        valueToman: fixedIncomeToman,
        actualPct: actualFixedInPoolPct,
        targetPct: clampedFixedTarget,
        driftPct: actualFixedInPoolPct - clampedFixedTarget,
        rebalanceDeltaToman: -equityTransferToman,
        color: '#0284c7', // Slate-sky blue
      }
    );
  } else {
    const denom = totalNavToman > 0 ? totalNavToman : 1;
    const poolWeightOfTotal = (managedPoolToman / denom) * 100;
    const eqTargetTotalPct = poolWeightOfTotal * (clampedEquityTarget / 100);
    const fxTargetTotalPct = poolWeightOfTotal * (clampedFixedTarget / 100);
    const goldPct = (remainingGoldToman / denom) * 100;
    const pensionPct = (pensionToman / denom) * 100;

    slices.push(
      {
        id: 'EQUITY',
        labelFa: includeGoldParkInRiskSide
          ? 'سهام + پارک طلا'
          : 'سهام و صندوق‌های سهامی',
        shortLabelFa: 'سهام',
        valueToman: effectiveEquityToman,
        actualPct: (effectiveEquityToman / denom) * 100,
        targetPct: eqTargetTotalPct,
        driftPct: (effectiveEquityToman / denom) * 100 - eqTargetTotalPct,
        rebalanceDeltaToman: Math.round(targetEquityPoolToman - effectiveEquityToman),
        color: '#0f766e',
      },
      {
        id: 'FIXED_INCOME',
        labelFa: 'درآمد ثابت و نقدینگی',
        shortLabelFa: 'درآمد ثابت',
        valueToman: fixedIncomeToman,
        actualPct: (fixedIncomeToman / denom) * 100,
        targetPct: fxTargetTotalPct,
        driftPct: (fixedIncomeToman / denom) * 100 - fxTargetTotalPct,
        rebalanceDeltaToman: Math.round(targetFixedPoolToman - fixedIncomeToman),
        color: '#0284c7',
      },
      {
        id: 'GOLD',
        labelFa: includeGoldParkInRiskSide ? 'سپر طلا (دائمی)' : 'سپر و پارک طلا',
        shortLabelFa: 'طلا',
        valueToman: remainingGoldToman,
        actualPct: goldPct,
        targetPct: goldPct,
        driftPct: 0,
        rebalanceDeltaToman: 0,
        color: '#d97706', // Warm amber
      },
      {
        id: 'PENSION',
        labelFa: 'قلک مستمری (Safe Skim)',
        shortLabelFa: 'مستمری',
        valueToman: pensionToman,
        actualPct: pensionPct,
        targetPct: pensionPct,
        driftPct: 0,
        rebalanceDeltaToman: 0,
        color: '#475569', // Neutral slate
      }
    );
  }

  // Iran macro-calibrated expected yield & volatility model (Akhza/Fixed-Income ~38% vs Equity ~52% with ~28% vol)
  const latestAkhzaPct =
    ((ctx.macro[ctx.macro.length - 1]?.akhzaAnnualRate ?? 0.38) * 100);
  const wEq = clampedEquityTarget / 100;
  const wFx = clampedFixedTarget / 100;
  const eqReturnPct = latestAkhzaPct + 14; // historical Iran equity risk premium over fixed-income
  const estimatedAnnualYieldPct = wEq * eqReturnPct + wFx * latestAkhzaPct;
  const estimatedAnnualVolPct = Math.sqrt(
    Math.pow(wEq * 28, 2) + Math.pow(wFx * 2.5, 2) + 2 * wEq * wFx * 0.1 * 28 * 2.5
  );

  const profileLabelFa =
    clampedEquityTarget <= 25
      ? 'تدافعی (ریسک بسیار پایین)'
      : clampedEquityTarget <= 45
      ? 'محافظه‌کارانه'
      : clampedEquityTarget <= 65
      ? 'متعادل کلاسیک (۶۰/۴۰)'
      : clampedEquityTarget <= 80
      ? 'رشدی (جسورانه)'
      : 'تهاجمی تمام‌سهام';

  return {
    scopeMode,
    totalNavToman,
    managedPoolToman,
    equityToman: effectiveEquityToman,
    fixedIncomeToman,
    goldTotalToman,
    goldShieldToman,
    goldParkToman,
    pensionToman,
    targetEquityPct: clampedEquityTarget,
    targetFixedPct: clampedFixedTarget,
    actualEquityInPoolPct,
    actualFixedInPoolPct,
    equityTransferToman,
    driftAbsPct,
    isBalanced,
    rebalanceActionFa,
    slices,
    estimatedAnnualYieldPct,
    estimatedAnnualVolPct,
    profileLabelFa,
  };
}

function formatCompactTomanSimple(val: number): string {
  const abs = Math.abs(val);
  if (abs >= 1_000_000_000) return `${(abs / 1_000_000_000).toFixed(2)} میلیارد تومان`;
  if (abs >= 1_000_000) return `${(abs / 1_000_000).toFixed(1)} میلیون تومان`;
  return `${Math.round(abs).toLocaleString('en-US')} تومان`;
}

/**
 * Persists the user's chosen Equity / Fixed-Income target split onto VaultState.
 * Optionally rebalances the idle Gold Park / Fixed-Income Hunter split to match when requested.
 */
export function saveTargetAllocationToVault(
  vault: VaultState,
  ctx: PrecomputedMarket,
  params: {
    targetEquityPct: number;
    alsoRebalanceGoldParkVsFixed?: boolean;
    nowIso?: string;
  }
): VaultState {
  const normalized = normalizeVaultState(vault);
  const eqPct = Math.min(100, Math.max(0, Math.round(params.targetEquityPct)));
  const fxPct = 100 - eqPct;
  const updatedAtIso = params.nowIso ?? new Date().toISOString();

  let nextFreeCash = normalized.freeCash;
  let nextGoldParkValue = normalized.goldParkValue ?? 0;
  let nextGoldParkUnits = normalized.goldParkUnits ?? 0;

  if (params.alsoRebalanceGoldParkVsFixed) {
    const { latestGoldPrice } = getGoldStartAndLatestPrices(ctx);
    const safeGoldPx = latestGoldPrice > 0 ? latestGoldPrice : DEFAULT_GOLD_PRICE_TOMAN;
    const currentGoldPark = resolveVaultGoldValuesToman(normalized, safeGoldPx).goldParkValueToman;
    const liquidArmy = normalized.freeCash + currentGoldPark;
    if (liquidArmy > 0) {
      nextGoldParkValue = liquidArmy * (eqPct / 100);
      nextGoldParkUnits = nextGoldParkValue / safeGoldPx;
      nextFreeCash = liquidArmy * (fxPct / 100);
    }
  }

  return {
    ...normalized,
    freeCash: nextFreeCash,
    goldParkValue: nextGoldParkValue,
    goldParkUnits: nextGoldParkUnits,
    targetAllocation: {
      equityPct: eqPct,
      fixedIncomePct: fxPct,
      updatedAtIso,
    },
  };
}
