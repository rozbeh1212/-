import {
  checkRialTomanTypo,
  rialToToman,
  tomanToRial,
  TypoCheckResult,
} from './persianFormat';
import { AssetCategory } from './types';

export const NAV_BUBBLE_THRESHOLD_PCT = 1.5;
export const LEVERAGED_ORDER_BUBBLE_THRESHOLD_PCT = 15;

export function getBubbleThresholdForCategory(category?: AssetCategory): number {
  return category === 'LEVERAGED_ETF'
    ? LEVERAGED_ORDER_BUBBLE_THRESHOLD_PCT
    : NAV_BUBBLE_THRESHOLD_PCT;
}

export interface TsetmcTickCheckResult {
  isValidTick: boolean;
  enteredPriceToman: number;
  enteredPriceRial: number;
  roundedPriceToman: number;
  roundedPriceRial: number;
  message: string | null;
}

/**
 * In TSETMC, order prices must align to 10-Rial (1-Toman) integer ticks.
 * Detects fractional Toman inputs (e.g. 4348.5 T = 43485 R) that would be rejected by the brokerage.
 */
export function checkTsetmcTickSize(priceToman: number): TsetmcTickCheckResult {
  if (!Number.isFinite(priceToman) || priceToman <= 0) {
    return {
      isValidTick: true,
      enteredPriceToman: 0,
      enteredPriceRial: 0,
      roundedPriceToman: 0,
      roundedPriceRial: 0,
      message: null,
    };
  }
  const roundedToman = Math.max(1, Math.round(priceToman));
  const exactRial = priceToman * 10;
  const roundedRial = tomanToRial(roundedToman);
  const hasFractionalToman = Math.abs(priceToman - Math.round(priceToman)) > 1e-6;
  if (!hasFractionalToman) {
    return {
      isValidTick: true,
      enteredPriceToman: priceToman,
      enteredPriceRial: exactRial,
      roundedPriceToman: roundedToman,
      roundedPriceRial: roundedRial,
      message: null,
    };
  }
  return {
    isValidTick: false,
    enteredPriceToman: priceToman,
    enteredPriceRial: exactRial,
    roundedPriceToman: roundedToman,
    roundedPriceRial: roundedRial,
    message: `قیمت کارگزاری باید مضرب صحیح ۱۰ ریال (تومان رند) باشد؛ ${Math.round(
      exactRial
    ).toLocaleString('en-US')} ریال به پله مجاز ${roundedRial.toLocaleString('en-US')} ریال (${roundedToman.toLocaleString(
      'en-US'
    )} تومان) نزدیک شود.`,
  };
}

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

/**
 * Normalizes Persian/Arabic numerals and removes thousand separators (commas/spaces)
 * so brokerage copy-paste inputs parse reliably.
 */
export function parseNumericInput(raw: string | number | null | undefined): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let normalized = '';
  for (const ch of trimmed) {
    const pIdx = PERSIAN_DIGITS.indexOf(ch);
    if (pIdx >= 0) {
      normalized += String(pIdx);
      continue;
    }
    const aIdx = ARABIC_DIGITS.indexOf(ch);
    if (aIdx >= 0) {
      normalized += String(aIdx);
      continue;
    }
    if (ch === ',' || ch === '٬' || ch === '_' || ch === ' ') {
      continue;
    }
    if (ch === '٫') {
      normalized += '.';
      continue;
    }
    normalized += ch;
  }

  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

export type NavValidationStatus =
  | 'EMPTY'
  | 'INVALID_NAV'
  | 'MISSING_MARKET_PRICE'
  | 'BUBBLE_ALERT'
  | 'NORMAL'
  | 'DISCOUNT';

export interface NavValidationResult {
  hasNav: boolean;
  isValid: boolean;
  isInvalidNav: boolean;
  isBubbleWarning: boolean;
  status: NavValidationStatus;
  bubblePct: number;
  premiumRial: number;
  premiumToman: number;
  navRial: number;
  liveMarketPriceRial: number;
  thresholdPct: number;
  badgeLabel: string;
  message: string;
  unitMismatchWarning: string | null;
}

export interface ValidateNavParams {
  navInput: string | number;
  liveMarketPriceRial: number;
  side?: 'BUY' | 'SELL';
  thresholdPct?: number;
  category?: AssetCategory;
}

/**
 * Compares user-provided NAV (in Rials) against the live market price (in Rials)
 * and flags a red Bubble Warning whenever the market premium strictly exceeds the category threshold
 * (15% for LEVERAGED_ETF, 1.5% otherwise).
 */
export function validateNavVsMarketPrice({
  navInput,
  liveMarketPriceRial,
  side = 'BUY',
  thresholdPct,
  category,
}: ValidateNavParams): NavValidationResult {
  const effectiveThreshold = thresholdPct ?? getBubbleThresholdForCategory(category);
  const rawStr = typeof navInput === 'string' ? navInput.trim() : String(navInput ?? '');
  if (!rawStr) {
    return {
      hasNav: false,
      isValid: true,
      isInvalidNav: false,
      isBubbleWarning: false,
      status: 'EMPTY',
      bubblePct: 0,
      premiumRial: 0,
      premiumToman: 0,
      navRial: 0,
      liveMarketPriceRial: Math.max(0, liveMarketPriceRial || 0),
      thresholdPct: effectiveThreshold,
      badgeLabel: '',
      message: '',
      unitMismatchWarning: null,
    };
  }

  const navRial = parseNumericInput(rawStr);
  if (navRial === null || navRial <= 0) {
    return {
      hasNav: false,
      isValid: false,
      isInvalidNav: true,
      isBubbleWarning: false,
      status: 'INVALID_NAV',
      bubblePct: 0,
      premiumRial: 0,
      premiumToman: 0,
      navRial: 0,
      liveMarketPriceRial: Math.max(0, liveMarketPriceRial || 0),
      thresholdPct: effectiveThreshold,
      badgeLabel: 'مقدار NAV نامعتبر',
      message: 'مقدار NAV ابطال باید یک عدد مثبت معتبر (به ریال) باشد.',
      unitMismatchWarning: null,
    };
  }

  if (!Number.isFinite(liveMarketPriceRial) || liveMarketPriceRial <= 0) {
    return {
      hasNav: true,
      isValid: false,
      isInvalidNav: false,
      isBubbleWarning: false,
      status: 'MISSING_MARKET_PRICE',
      bubblePct: 0,
      premiumRial: 0,
      premiumToman: 0,
      navRial,
      liveMarketPriceRial: 0,
      thresholdPct: effectiveThreshold,
      badgeLabel: 'قیمت بازار نامشخص',
      message: 'برای محاسبه حباب، قیمت لحظه‌ای بازار (مظنه سفارش یا تابلو) باید بزرگ‌تر از صفر باشد.',
      unitMismatchWarning: null,
    };
  }

  const ratio = liveMarketPriceRial / navRial;
  let unitMismatchWarning: string | null = null;
  if (ratio >= 6 && ratio <= 15) {
    unitMismatchWarning =
      'احتمال خطای واحد: عدد NAV حدود یک‌دهم قیمت بازار است؛ لطفاً مطمئن شوید NAV را به ریال (نه تومان) وارد کرده‌اید.';
  } else if (ratio <= 0.16 && ratio >= 0.05) {
    unitMismatchWarning =
      'احتمال خطای واحد: عدد NAV حدود ۱۰ برابر قیمت بازار است؛ لطفاً صفرهای ریال و تومان را بررسی کنید.';
  }

  const premiumRial = liveMarketPriceRial - navRial;
  const premiumToman = rialToToman(premiumRial);
  const bubblePct = (premiumRial / navRial) * 100;

  if (bubblePct > effectiveThreshold) {
    const absRialText = Math.round(premiumRial).toLocaleString('en-US');
    const actionAdvice =
      side === 'BUY'
        ? 'در خرید روی این حباب احتیاط کنید؛ دست نگه دارید یا قیمت سفارش محدود را نزدیک‌تر به NAV بگذارید.'
        : 'مظنه بازار بالای NAV است (شرایط مساعد برای فروش با حباب مثبت).';

    return {
      hasNav: true,
      isValid: true,
      isInvalidNav: false,
      isBubbleWarning: true,
      status: 'BUBBLE_ALERT',
      bubblePct,
      premiumRial,
      premiumToman,
      navRial,
      liveMarketPriceRial,
      thresholdPct: effectiveThreshold,
      badgeLabel: `Bubble Warning · هشدار حباب (+${bubblePct.toFixed(2)}٪)`,
      message: `Bubble Warning — هشدار حباب! قیمت لحظه‌ای بازار (+${bubblePct.toFixed(2)}٪ معادل +${absRialText} ریال) بالاتر از NAV ابطال است و از سقف مجاز ${effectiveThreshold}٪ عبور کرده است. ${actionAdvice}`,
      unitMismatchWarning,
    };
  }

  if (bubblePct < -effectiveThreshold) {
    return {
      hasNav: true,
      isValid: true,
      isInvalidNav: false,
      isBubbleWarning: false,
      status: 'DISCOUNT',
      bubblePct,
      premiumRial,
      premiumToman,
      navRial,
      liveMarketPriceRial,
      thresholdPct: effectiveThreshold,
      badgeLabel: `تخفیف زیر NAV (${bubblePct.toFixed(2)}٪)`,
      message: `قیمت بازار ${Math.abs(bubblePct).toFixed(2)}٪ زیر NAV ابطال است (بدون حباب مثبت — تخفیف قیمتی).`,
      unitMismatchWarning,
    };
  }

  return {
    hasNav: true,
    isValid: true,
    isInvalidNav: false,
    isBubbleWarning: false,
    status: 'NORMAL',
    bubblePct,
    premiumRial,
    premiumToman,
    navRial,
    liveMarketPriceRial,
    thresholdPct: effectiveThreshold,
    badgeLabel: `حباب نرمال (${bubblePct >= 0 ? '+' : ''}${bubblePct.toFixed(2)}٪)`,
    message: `فاصله قیمت بازار از NAV برابر ${bubblePct >= 0 ? '+' : ''}${bubblePct.toFixed(2)}٪ و در محدوده مجاز (≤ ${effectiveThreshold}٪) است.`,
    unitMismatchWarning,
  };
}

export interface OrderEntryValidationInput {
  side: 'BUY' | 'SELL';
  shares: number;
  orderPriceToman: number;
  referencePriceToman: number;
  navInput: string;
  liveMarketPriceRial: number;
  category?: AssetCategory;
  thresholdPct?: number;
}

export interface OrderEntryValidationResult {
  hardError: string | null;
  typoCheck: TypoCheckResult;
  tickCheck: TsetmcTickCheckResult;
  navValidation: NavValidationResult;
  requiresTypoConfirm: boolean;
  requiresBubbleConfirm: boolean;
  canSubmitDirectly: boolean;
}

export function validateOrderEntry(
  input: OrderEntryValidationInput
): OrderEntryValidationResult {
  const typoCheck = checkRialTomanTypo(input.orderPriceToman, input.referencePriceToman);
  const tickCheck = checkTsetmcTickSize(input.orderPriceToman);
  const navValidation = validateNavVsMarketPrice({
    navInput: input.navInput,
    liveMarketPriceRial: input.liveMarketPriceRial,
    side: input.side,
    thresholdPct: input.thresholdPct,
    category: input.category,
  });

  let hardError: string | null = null;
  if (!Number.isFinite(input.shares) || input.shares <= 0) {
    hardError = 'تعداد واحد معامله باید یک عدد مثبت باشد.';
  } else if (!Number.isFinite(input.orderPriceToman) || input.orderPriceToman <= 0) {
    hardError = 'قیمت سفارش باید یک عدد مثبت (به تومان) باشد.';
  } else if (!tickCheck.isValidTick && tickCheck.message) {
    hardError = tickCheck.message;
  } else if (navValidation.isInvalidNav) {
    hardError = navValidation.message;
  }

  const requiresTypoConfirm = typoCheck.suspicious;
  const requiresBubbleConfirm = input.side === 'BUY' && navValidation.isBubbleWarning;

  return {
    hardError,
    typoCheck,
    tickCheck,
    navValidation,
    requiresTypoConfirm,
    requiresBubbleConfirm,
    canSubmitDirectly: !hardError && !requiresTypoConfirm && !requiresBubbleConfirm,
  };
}
