import { numberToPersianWords } from './persianFormat';
import { splitOrderFeeComponents } from './registry';
import { AssetCategory } from './types';

export interface OrderCostInput {
  side: 'BUY' | 'SELL';
  category: AssetCategory;
  shares: number;
  priceToman: number;
  /** Estimated or user-chosen slippage percentage (e.g. 0.3 for 0.30%) */
  slippagePct: number;
  /** Optional price execution / limit error buffer percentage (e.g. 0.5 for 0.50%) */
  errorBufferPct: number;
  /** Optional Iran brokerage commission discount percentage (0..30%) */
  brokerDiscountPct?: number;
}

export interface OrderCostBreakdown {
  side: 'BUY' | 'SELL';
  category: AssetCategory;
  shares: number;
  priceToman: number;
  grossToman: number;
  commissionRatePct: number;
  commissionToman: number;
  brokerDiscountPct: number;
  rebateSavedToman: number;
  slippagePct: number;
  slippageToman: number;
  errorBufferPct: number;
  errorBufferToman: number;
  /** Total friction = commission + slippage (Toman) */
  expectedFrictionToman: number;
  /** Total friction percentage = commissionRatePct + slippagePct */
  expectedFrictionPct: number;
  /** Base amount including commission only (BUY: gross + fee, SELL: gross - fee) */
  baseWithFeeToman: number;
  /** Expected total payable (BUY) or expected net receivable (SELL) with commission + slippage */
  expectedNetToman: number;
  /** Conservative maximum buying power needed (BUY) or pessimistic net receivable (SELL) including error buffer */
  worstCaseNetToman: number;
  /** Real break-even / effective execution price per share after commission + slippage */
  effectivePricePerShareToman: number;
  /** Worst-case effective price per share including error buffer */
  worstCasePricePerShareToman: number;
  expectedNetWordsFa: string;
  worstCaseNetWordsFa: string;
}

/**
 * Suggests a realistic Iranian TSE/IME slippage percentage based on order size vs ADV20
 * and optional orderbook spread. Pure deterministic heuristic — always overridable by user.
 */
export function suggestSlippagePct(params: {
  category: AssetCategory;
  remainingAdvPct?: number;
  orderbookSpreadPct?: number | null;
  remainingValueToman?: number;
}): number {
  const { category, remainingAdvPct = 0, orderbookSpreadPct = null, remainingValueToman = 0 } =
    params;

  let base =
    category === 'FIXED_INCOME_ETF'
      ? 0.05
      : category === 'GOLD_BENCHMARK'
      ? 0.15
      : category === 'LEVERAGED_ETF'
      ? 0.35
      : category === 'STOCK'
      ? 0.3
      : 0.25;

  if (remainingAdvPct >= 8) {
    base += 0.55;
  } else if (remainingAdvPct >= 3) {
    base += 0.3;
  } else if (remainingAdvPct >= 1) {
    base += 0.15;
  } else if (remainingValueToman >= 5_000_000_000) {
    base += 0.15;
  }

  if (orderbookSpreadPct !== null && Number.isFinite(orderbookSpreadPct) && orderbookSpreadPct > 0) {
    base = Math.max(base, Number((orderbookSpreadPct * 0.65).toFixed(2)));
  }

  return Number(Math.min(2.5, Math.max(0.05, base)).toFixed(2));
}

/**
 * Pure deterministic brokerage All-In Cost & Net Settlement Calculator (Iran SEO 1404/1405).
 * Explicitly answers:
 *  - BUY:  How much total cash must sit in my brokerage buying power (with fee + slippage + error buffer)?
 *  - SELL: How much net cash will actually land in my account after fee/tax + slippage + pessimistic buffer?
 */
export function calculateOrderCostBreakdown(input: OrderCostInput): OrderCostBreakdown {
  const shares = Number.isFinite(input.shares) && input.shares > 0 ? Math.round(input.shares) : 0;
  const priceToman =
    Number.isFinite(input.priceToman) && input.priceToman > 0 ? input.priceToman : 0;
  const slippagePct =
    Number.isFinite(input.slippagePct) && input.slippagePct >= 0
      ? Math.min(10, input.slippagePct)
      : 0;
  const errorBufferPct =
    Number.isFinite(input.errorBufferPct) && input.errorBufferPct >= 0
      ? Math.min(10, input.errorBufferPct)
      : 0;

  const grossToman = Math.round(shares * priceToman);
  const feeSplit = splitOrderFeeComponents(
    grossToman,
    input.category,
    input.side,
    input.brokerDiscountPct ?? 0
  );
  const commissionRate = feeSplit.effectiveRate;
  const commissionRatePct = Number((commissionRate * 100).toFixed(4));
  const commissionToman = Math.round(feeSplit.totalFeeToman);
  const rebateSavedToman = Math.round(feeSplit.rebateSavedToman);
  const slippageToman = Math.round(grossToman * (slippagePct / 100));
  const errorBufferToman = Math.round(grossToman * (errorBufferPct / 100));
  const expectedFrictionToman = commissionToman + slippageToman;
  const expectedFrictionPct = Number((commissionRatePct + slippagePct).toFixed(3));

  const isBuy = input.side === 'BUY';
  const baseWithFeeToman = isBuy
    ? grossToman + commissionToman
    : Math.max(0, grossToman - commissionToman);
  const expectedNetToman = isBuy
    ? grossToman + commissionToman + slippageToman
    : Math.max(0, grossToman - commissionToman - slippageToman);
  const worstCaseNetToman = isBuy
    ? grossToman + commissionToman + slippageToman + errorBufferToman
    : Math.max(0, grossToman - commissionToman - slippageToman - errorBufferToman);

  const effectivePricePerShareToman =
    shares > 0 ? Number((expectedNetToman / shares).toFixed(1)) : 0;
  const worstCasePricePerShareToman =
    shares > 0 ? Number((worstCaseNetToman / shares).toFixed(1)) : 0;

  return {
    side: input.side,
    category: input.category,
    shares,
    priceToman,
    grossToman,
    commissionRatePct,
    commissionToman,
    brokerDiscountPct: feeSplit.brokerDiscountPct,
    rebateSavedToman,
    slippagePct,
    slippageToman,
    errorBufferPct,
    errorBufferToman,
    expectedFrictionToman,
    expectedFrictionPct,
    baseWithFeeToman,
    expectedNetToman,
    worstCaseNetToman,
    effectivePricePerShareToman,
    worstCasePricePerShareToman,
    expectedNetWordsFa: expectedNetToman > 0 ? `${numberToPersianWords(expectedNetToman)} تومان` : 'صفر تومان',
    worstCaseNetWordsFa:
      worstCaseNetToman > 0 ? `${numberToPersianWords(worstCaseNetToman)} تومان` : 'صفر تومان',
  };
}
