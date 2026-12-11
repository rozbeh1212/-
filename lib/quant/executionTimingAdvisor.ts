import { parseNumericInput, getBubbleThresholdForCategory } from './orderValidation';
import {
  getTehranMarketStatus,
  numberToPersianWords,
  rialToToman,
} from './persianFormat';
import {
  ENGINE_CONFIG,
  getEffectiveCommissionRateForCategory,
  resolveAssetSpec,
} from './registry';
import { TsetmcClientTypeStats, TsetmcExecutionSnapshot } from './tsetmcService';
import { AssetCategory } from './types';

export type OrderSide = 'BUY' | 'SELL';

export type CapitalDestination =
  | 'SAME_BROKER_FIXED_INCOME'
  | 'SAME_BROKER_GOLD'
  | 'EQUITY_ROTATION'
  | 'BANK_WITHDRAWAL';

export type ExecutionRigourLevel =
  | 'NONE_COMPLETED'
  | 'SIMPLE_ONE_SHOT'
  | 'LIGHT_SLICING'
  | 'STRICT_INSTITUTIONAL';

export type ExecutionActionVerdict =
  | 'COMPLETED'
  | 'EMERGENCY_EXIT'
  | 'OPPORTUNITY_NOW'
  | 'EXECUTE_NOW'
  | 'EXECUTE_SLICED_NOW'
  | 'WAIT_FOR_WINDOW';

export interface ParsedOrderbookLevel {
  level: number;
  bidCount: number;
  bidVolume: number;
  bidPriceRial: number;
  askPriceRial: number;
  askVolume: number;
  askCount: number;
}

export interface ParsedOrderbookSummary {
  levels: ParsedOrderbookLevel[];
  bestBidRial: number;
  bestAskRial: number;
  spreadPct: number;
  totalBidVolume: number;
  totalAskVolume: number;
  totalBidValueToman: number;
  totalAskValueToman: number;
  imbalanceRatio: number;
  isLockedBuyQueue: boolean;
  isLockedSellQueue: boolean;
  unitAutoConvertedFromToman: boolean;
  detectedColumns: number;
}

export interface ExecutionSliceStep {
  index: number;
  timeLabelTehran: string;
  shares: number;
  valueToman: number;
  limitPriceRial: number;
  limitPriceToman: number;
  noteFa: string;
}

export interface ExecutionAdvisorInput {
  symbol: string;
  side: OrderSide;
  totalTargetShares: number;
  alreadyExecutedShares: number;
  category?: AssetCategory;
  referencePriceRial?: number;
  brokerDiscountPct?: number;
  liveSnapshot?: Partial<TsetmcExecutionSnapshot> | null;
  fallbackAdv20Shares?: number;
  fallbackAdv20ValueToman?: number;
  pastedOrderbookText?: string;
  capitalDestination?: CapitalDestination;
  practiceMode?: boolean;
  now?: Date;
  /** Optional deterministic Tehran time override ("HH:MM") for simulation/tests */
  overrideTehranTime?: string;
  /** Optional deterministic Tehran weekday override ("Sat".."Fri") for simulation/tests */
  overrideWeekday?: 'Sat' | 'Sun' | 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri';
}

export interface ExecutionAdvisorPlan {
  symbol: string;
  nameFa: string;
  category: AssetCategory;
  side: OrderSide;
  tehranTimeStr: string;
  weekdayFa: string;
  holidayNameFa?: string;
  isTradingDay: boolean;
  isMarketOpenForAsset: boolean;
  effectivePriceRial: number;
  effectivePriceToman: number;
  recommendedLimitPriceRial: number;
  recommendedLimitPriceToman: number;
  staticThresholdMinRial?: number;
  staticThresholdMaxRial?: number;
  baseVolume?: number;
  underSupervision?: boolean;

  // Volume & Progress
  totalTargetShares: number;
  alreadyExecutedShares: number;
  remainingShares: number;
  progressPct: number;
  totalTargetValueToman: number;
  remainingValueToman: number;
  remainingValueWordsFa: string;
  commissionRatePct: number;
  estimatedCommissionToman: number;
  adv20Shares: number;
  adv20ValueToman: number;
  remainingAdvPct: number;
  totalAdvPct: number;

  // Nitpick Necessity Verdict
  rigourLevel: ExecutionRigourLevel;
  rigourTitleFa: string;
  rigourExplanationFa: string;
  recommendedDays: number;
  todayTargetShares: number;
  carryoverShares: number;

  // Action Timing Verdict
  actionVerdict: ExecutionActionVerdict;
  actionTitleFa: string;
  actionSummaryFa: string;
  nextOptimalWindowFa: string;

  // Diagnostics & Signals
  navBubblePct: number | null;
  navThresholdPct: number;
  dayChangePct: number;
  magnetRiskDetected: boolean;
  clientType?: TsetmcClientTypeStats;
  orderbook: ParsedOrderbookSummary | null;
  visibleDepthRatio: number | null;
  levelsConsumed: number | null;
  slices: ExecutionSliceStep[];
  reasons: string[];
  warnings: string[];
  orderbookBlindSpotNote: string | null;
}

const PERSIAN_TO_EN: Record<string, string> = {
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
};

const WEEKDAY_FA: Record<string, { fa: string; isTradingDay: boolean }> = {
  Sat: { fa: 'شنبه', isTradingDay: true },
  Sun: { fa: 'یکشنبه', isTradingDay: true },
  Mon: { fa: 'دوشنبه', isTradingDay: true },
  Tue: { fa: 'سه‌شنبه', isTradingDay: true },
  Wed: { fa: 'چهارشنبه', isTradingDay: true },
  Thu: { fa: 'پنج‌شنبه', isTradingDay: false },
  Fri: { fa: 'جمعه', isTradingDay: false },
};

export function roundToTsetmcTickRial(priceRial: number): number {
  if (!Number.isFinite(priceRial) || priceRial <= 0) return 0;
  return Math.max(10, Math.round(priceRial / 10) * 10);
}

function normalizeDigits(raw: string): string {
  return raw
    .replace(/[۰-۹٠-٩]/g, (ch) => PERSIAN_TO_EN[ch] ?? ch)
    .replace(/[٬،]/g, ',');
}

function parseTokenNumber(token: string): number | null {
  const clean = normalizeDigits(token).trim().replace(/,/g, '');
  if (!clean) return null;
  const suffixMatch = clean.match(/^(-?\d+(?:\.\d+)?)([kKmMbB])?$/);
  if (!suffixMatch) return parseNumericInput(clean);
  const base = Number(suffixMatch[1]);
  if (!Number.isFinite(base)) return null;
  const mult = suffixMatch[2]?.toUpperCase();
  if (mult === 'K') return Math.round(base * 1_000);
  if (mult === 'M') return Math.round(base * 1_000_000);
  if (mult === 'B') return Math.round(base * 1_000_000_000);
  return base;
}

/**
 * Parses an optional copy-pasted 5-level TSETMC / Iranian broker orderbook.
 * Supports 6-column TSETMC tables (Count, Vol, BidPrice, AskPrice, Vol, Count)
 * and 4-column broker tables (BidVol, BidPrice, AskPrice, AskVol) in either
 * LTR or RTL selection order, with Persian or English numerals.
 */
export function parsePastedOrderbookText(
  rawText: string | undefined,
  referencePriceRial?: number
): ParsedOrderbookSummary | null {
  if (!rawText || !rawText.trim()) return null;

  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const rawRows: {
    bidCount: number;
    bidVolume: number;
    bidPrice: number;
    askPrice: number;
    askVolume: number;
    askCount: number;
    cols: number;
  }[] = [];

  for (const line of lines) {
    const normalized = normalizeDigits(line);
    // Extract numeric tokens (preserving commas inside numbers and optional K/M suffixes)
    const matches = normalized.match(/\d[\d,]*(?:\.\d+)?[kKmMbB]?/g);
    if (!matches || matches.length < 4) continue;

    const nums = matches
      .map(parseTokenNumber)
      .filter((n): n is number => n !== null && Number.isFinite(n) && n >= 0);

    if (nums.length >= 6) {
      let [c1, v1, p1, p2, v2, c2] = nums.slice(0, 6);
      // If user copied RTL-reversed so Ask is on left (p1 > p2 > 0), swap cleanly
      if (p1 > 0 && p2 > 0 && p1 > p2) {
        [c1, v1, p1, p2, v2, c2] = [c2, v2, p2, p1, v1, c1];
      }
      rawRows.push({
        bidCount: Math.round(c1),
        bidVolume: Math.round(v1),
        bidPrice: p1,
        askPrice: p2,
        askVolume: Math.round(v2),
        askCount: Math.round(c2),
        cols: 6,
      });
    } else if (nums.length >= 4) {
      let [v1, p1, p2, v2] = nums.slice(0, 4);
      if (p1 > 0 && p2 > 0 && p1 > p2) {
        [v1, p1, p2, v2] = [v2, p2, p1, v1];
      }
      rawRows.push({
        bidCount: 0,
        bidVolume: Math.round(v1),
        bidPrice: p1,
        askPrice: p2,
        askVolume: Math.round(v2),
        askCount: 0,
        cols: 4,
      });
    }
    if (rawRows.length >= 5) break;
  }

  if (rawRows.length === 0) return null;

  // Detect if user pasted prices in Tomans instead of Rials using live reference price
  const nonZeroPrices = rawRows
    .flatMap((r) => [r.bidPrice, r.askPrice])
    .filter((p) => p > 0);
  if (nonZeroPrices.length === 0) return null;

  const sortedPrices = [...nonZeroPrices].sort((a, b) => a - b);
  const medianPrice = sortedPrices[Math.floor(sortedPrices.length / 2)];
  let unitAutoConvertedFromToman = false;
  let priceScale = 1;
  if (
    referencePriceRial &&
    referencePriceRial > 0 &&
    medianPrice / referencePriceRial >= 0.06 &&
    medianPrice / referencePriceRial <= 0.16
  ) {
    unitAutoConvertedFromToman = true;
    priceScale = 10;
  }

  const levels: ParsedOrderbookLevel[] = rawRows.map((r, idx) => ({
    level: idx + 1,
    bidCount: r.bidCount,
    bidVolume: r.bidVolume,
    bidPriceRial: Math.round(r.bidPrice * priceScale),
    askPriceRial: Math.round(r.askPrice * priceScale),
    askVolume: r.askVolume,
    askCount: r.askCount,
  }));

  const validBids = levels.filter((l) => l.bidPriceRial > 0 && l.bidVolume > 0);
  const validAsks = levels.filter((l) => l.askPriceRial > 0 && l.askVolume > 0);

  const bestBidRial =
    validBids.length > 0 ? Math.max(...validBids.map((l) => l.bidPriceRial)) : 0;
  const bestAskRial =
    validAsks.length > 0 ? Math.min(...validAsks.map((l) => l.askPriceRial)) : 0;

  const spreadPct =
    bestBidRial > 0 && bestAskRial > 0 && bestAskRial >= bestBidRial
      ? ((bestAskRial - bestBidRial) / bestBidRial) * 100
      : 0;

  const totalBidVolume = levels.reduce((acc, l) => acc + l.bidVolume, 0);
  const totalAskVolume = levels.reduce((acc, l) => acc + l.askVolume, 0);
  const totalBidValueToman = Math.round(
    levels.reduce((acc, l) => acc + l.bidVolume * rialToToman(l.bidPriceRial), 0)
  );
  const totalAskValueToman = Math.round(
    levels.reduce((acc, l) => acc + l.askVolume * rialToToman(l.askPriceRial), 0)
  );

  const isLockedBuyQueue = totalBidVolume > 0 && totalAskVolume === 0;
  const isLockedSellQueue = totalAskVolume > 0 && totalBidVolume === 0;
  const imbalanceRatio =
    totalAskVolume > 0
      ? totalBidVolume / totalAskVolume
      : totalBidVolume > 0
      ? 99
      : 1;

  return {
    levels,
    bestBidRial,
    bestAskRial,
    spreadPct,
    totalBidVolume,
    totalAskVolume,
    totalBidValueToman,
    totalAskValueToman,
    imbalanceRatio,
    isLockedBuyQueue,
    isLockedSellQueue,
    unitAutoConvertedFromToman,
    detectedColumns: rawRows[0].cols,
  };
}

function formatMinutesAsClock(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMinutes)));
  const hh = Math.floor(clamped / 60);
  const mm = clamped % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function parseClockToMinutes(clock: string): number | null {
  const m = clock.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

function extractTehranClock(
  now: Date,
  overrideTime?: string,
  overrideWeekday?: ExecutionAdvisorInput['overrideWeekday']
): {
  minutes: number;
  timeStr: string;
  weekdayShort: string;
  weekdayFa: string;
  holidayNameFa?: string;
  isTradingDay: boolean;
} {
  const status = getTehranMarketStatus(now);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Tehran',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const detectedShort = get('weekday') || 'Sat';
  const weekdayShort = overrideWeekday ?? detectedShort;
  const wkInfo = WEEKDAY_FA[weekdayShort] ?? { fa: status.weekdayFa, isTradingDay: status.isTradingDay };
  const holidayNameFa = overrideWeekday ? undefined : status.holidayNameFa;
  const isTradingDay = wkInfo.isTradingDay && !holidayNameFa;

  const parsedOverride = overrideTime ? parseClockToMinutes(overrideTime) : null;
  const minutes =
    parsedOverride !== null
      ? parsedOverride
      : (Number(get('hour')) % 24) * 60 + Number(get('minute'));

  return {
    minutes,
    timeStr: formatMinutesAsClock(minutes),
    weekdayShort,
    weekdayFa: wkInfo.fa,
    holidayNameFa,
    isTradingDay,
  };
}

function computeLevelsConsumed(
  orderbook: ParsedOrderbookSummary,
  side: OrderSide,
  shares: number
): number {
  if (shares <= 0) return 0;
  let rem = shares;
  let count = 0;
  for (const lvl of orderbook.levels) {
    const vol = side === 'SELL' ? lvl.bidVolume : lvl.askVolume;
    if (vol <= 0) continue;
    count += 1;
    rem -= vol;
    if (rem <= 0) return count;
  }
  return count + 1; // Exceeds all visible 5 levels
}

function buildSliceSchedule(params: {
  sharesToExecuteToday: number;
  sliceCount: number;
  limitPriceRial: number;
  startMinutes: number;
  endMinutes: number;
  side: OrderSide;
  isEmergency: boolean;
}): ExecutionSliceStep[] {
  const {
    sharesToExecuteToday,
    sliceCount,
    limitPriceRial,
    startMinutes,
    endMinutes,
    side,
    isEmergency,
  } = params;

  if (sharesToExecuteToday <= 0) return [];
  const count = Math.max(1, Math.min(6, sliceCount));
  const limitPriceToman = rialToToman(limitPriceRial);

  if (count === 1) {
    return [
      {
        index: 1,
        timeLabelTehran: formatMinutesAsClock(startMinutes),
        shares: sharesToExecuteToday,
        valueToman: Math.round(sharesToExecuteToday * limitPriceToman),
        limitPriceRial,
        limitPriceToman,
        noteFa: isEmergency
          ? 'ارسال فوری با سفارش محدود روی بهترین مظنه'
          : 'اجرای یکجا با سفارش محدود (بدون نیاز به خرد کردن)',
      },
    ];
  }

  const windowSpan = Math.max(count * 5, endMinutes - startMinutes);
  const stepMin = Math.max(5, Math.floor(windowSpan / count));
  const baseShares = Math.floor(sharesToExecuteToday / count);
  let distributed = 0;
  const slices: ExecutionSliceStep[] = [];

  for (let i = 0; i < count; i += 1) {
    const isLast = i === count - 1;
    const qty = isLast ? sharesToExecuteToday - distributed : baseShares;
    distributed += qty;
    const sliceMin = Math.min(endMinutes, startMinutes + i * stepMin);
    slices.push({
      index: i + 1,
      timeLabelTehran: formatMinutesAsClock(sliceMin),
      shares: qty,
      valueToman: Math.round(qty * limitPriceToman),
      limitPriceRial,
      limitPriceToman,
      noteFa: isEmergency
        ? `پله اضطراری ${i + 1} — بررسی سریع پر شدن صف`
        : i === 0
        ? `پله تست عمق (${side === 'SELL' ? 'بررسی واکنش خریداران' : 'بررسی واکنش فروشندگان'})`
        : isLast
        ? 'پله نهایی تکمیل ظرفیت امروز (سفارش محدود)'
        : `پله میانی ${i + 1} با فاصله زمانی منظم (Stealth/TWAP)`,
    });
  }

  return slices;
}

export function evaluateExecutionPlan(
  input: ExecutionAdvisorInput
): ExecutionAdvisorPlan {
  const spec = resolveAssetSpec(input.symbol);
  const category: AssetCategory = input.category ?? spec?.category ?? 'SECTOR_ETF';
  const nameFa = input.liveSnapshot?.nameFa ?? spec?.nameFa ?? input.symbol;
  const isGoldAsset = category === 'GOLD_BENCHMARK';

  const clock = extractTehranClock(
    input.now ?? new Date(),
    input.overrideTehranTime,
    input.overrideWeekday
  );

  // Resolve real price in Rials (never synthetic)
  const rawPriceRial =
    (input.liveSnapshot?.lastPriceRial && input.liveSnapshot.lastPriceRial > 0
      ? input.liveSnapshot.lastPriceRial
      : 0) ||
    (input.liveSnapshot?.finalPriceRial && input.liveSnapshot.finalPriceRial > 0
      ? input.liveSnapshot.finalPriceRial
      : 0) ||
    (input.referencePriceRial && input.referencePriceRial > 0
      ? input.referencePriceRial
      : 0);

  const orderbook = parsePastedOrderbookText(
    input.pastedOrderbookText,
    rawPriceRial > 0 ? rawPriceRial : undefined
  );

  const effectivePriceRial =
    rawPriceRial > 0
      ? rawPriceRial
      : orderbook && orderbook.bestBidRial > 0
      ? orderbook.bestBidRial
      : orderbook && orderbook.bestAskRial > 0
      ? orderbook.bestAskRial
      : 0;
  const effectivePriceToman = rialToToman(effectivePriceRial);

  // Recommended 10-Rial limit price anchored to orderbook when available
  let anchorLimitRial = effectivePriceRial;
  if (orderbook) {
    if (input.side === 'SELL' && orderbook.bestBidRial > 0) {
      anchorLimitRial = orderbook.bestBidRial;
    } else if (input.side === 'BUY' && orderbook.bestAskRial > 0) {
      anchorLimitRial = orderbook.bestAskRial;
    }
  }
  const staticThresholdMinRial = input.liveSnapshot?.staticThresholdMinRial;
  const staticThresholdMaxRial = input.liveSnapshot?.staticThresholdMaxRial;
  const baseVolume = input.liveSnapshot?.baseVolume;
  const underSupervision = Boolean(input.liveSnapshot?.underSupervision);

  let recommendedLimitPriceRial = roundToTsetmcTickRial(anchorLimitRial);
  if (
    staticThresholdMinRial &&
    staticThresholdMinRial > 0 &&
    recommendedLimitPriceRial > 0 &&
    recommendedLimitPriceRial < staticThresholdMinRial
  ) {
    recommendedLimitPriceRial = Math.ceil(staticThresholdMinRial / 10) * 10;
    if (staticThresholdMaxRial && recommendedLimitPriceRial > staticThresholdMaxRial) {
      recommendedLimitPriceRial = staticThresholdMinRial;
    }
  }
  if (
    staticThresholdMaxRial &&
    staticThresholdMaxRial > 0 &&
    recommendedLimitPriceRial > staticThresholdMaxRial
  ) {
    recommendedLimitPriceRial = Math.floor(staticThresholdMaxRial / 10) * 10;
    if (staticThresholdMinRial && recommendedLimitPriceRial < staticThresholdMinRial) {
      recommendedLimitPriceRial = staticThresholdMaxRial;
    }
  }
  const recommendedLimitPriceToman = rialToToman(recommendedLimitPriceRial);

  // Volume progress calculations
  const totalTargetShares = Math.max(0, Math.round(input.totalTargetShares));
  const alreadyExecutedShares = Math.max(
    0,
    Math.min(totalTargetShares, Math.round(input.alreadyExecutedShares))
  );
  const remainingShares = Math.max(0, totalTargetShares - alreadyExecutedShares);
  const progressPct =
    totalTargetShares > 0 ? (alreadyExecutedShares / totalTargetShares) * 100 : 0;

  const totalTargetValueToman = Math.round(totalTargetShares * effectivePriceToman);
  const remainingValueToman = Math.round(remainingShares * effectivePriceToman);
  const remainingValueWordsFa =
    remainingValueToman > 0
      ? `${numberToPersianWords(remainingValueToman)} تومان`
      : 'صفر تومان';
  const commissionRate = getEffectiveCommissionRateForCategory(
    category,
    input.side,
    input.brokerDiscountPct ?? 0
  );
  const commissionRatePct = commissionRate * 100;
  const estimatedCommissionToman = Math.round(remainingValueToman * commissionRate);

  // Real ADV20 from TSETMC DailyList, live 5-day average fallback, or real loaded local market bars
  const adv20Shares = Math.max(
    0,
    Math.round(
      input.liveSnapshot?.adv20Shares ||
        input.fallbackAdv20Shares ||
        input.liveSnapshot?.fiveDayAvgVolume ||
        0
    )
  );
  const adv20ValueToman = Math.max(
    0,
    Math.round(
      input.liveSnapshot?.adv20ValueToman ||
        input.fallbackAdv20ValueToman ||
        adv20Shares * effectivePriceToman
    )
  );

  const remainingAdvPct = adv20Shares > 0 ? (remainingShares / adv20Shares) * 100 : 0;
  const totalAdvPct = adv20Shares > 0 ? (totalTargetShares / adv20Shares) * 100 : 0;

  // Orderbook depth metrics for remaining shares
  let visibleDepthRatio: number | null = null;
  let levelsConsumed: number | null = null;
  if (orderbook && remainingShares > 0) {
    const counterpartyVol =
      input.side === 'SELL' ? orderbook.totalBidVolume : orderbook.totalAskVolume;
    visibleDepthRatio = counterpartyVol > 0 ? remainingShares / counterpartyVol : 99;
    levelsConsumed = computeLevelsConsumed(orderbook, input.side, remainingShares);
  }

  // NAV Bubble calculation
  const navThresholdPct = getBubbleThresholdForCategory(category);
  let navBubblePct: number | null = null;
  if (
    input.liveSnapshot?.navRial &&
    input.liveSnapshot.navRial > 0 &&
    effectivePriceRial > 0
  ) {
    const rawBubble =
      ((effectivePriceRial - input.liveSnapshot.navRial) / input.liveSnapshot.navRial) * 100;
    if (Number.isFinite(rawBubble) && Math.abs(rawBubble) <= 65) {
      navBubblePct = rawBubble;
    }
  }

  // Day change & Magnet Effect detection (preferring live TSETMC psGelStaMin static threshold!)
  const yestRial = input.liveSnapshot?.yesterdayPriceRial ?? 0;
  const dayLowRial = input.liveSnapshot?.dayLowRial ?? 0;
  const dayChangePct =
    yestRial > 0 && effectivePriceRial > 0
      ? ((effectivePriceRial - yestRial) / yestRial) * 100
      : 0;

  const lowerLimitTriggerPct = category === 'STOCK' ? -2.6 : -4.4;
  const nearLiveStaticFloor =
    staticThresholdMinRial !== undefined &&
    staticThresholdMinRial > 0 &&
    effectivePriceRial > 0 &&
    effectivePriceRial <= staticThresholdMinRial * 1.008;
  const nearLowerLimit =
    nearLiveStaticFloor ||
    (yestRial > 0 &&
      dayChangePct <= lowerLimitTriggerPct &&
      (dayLowRial <= 0 || effectivePriceRial <= dayLowRial * 1.004));

  const orderbookSellCollapse =
    orderbook !== null &&
    (orderbook.isLockedSellQueue ||
      (orderbook.totalAskVolume > 0 && orderbook.imbalanceRatio < 0.18));

  const magnetRiskDetected =
    input.side === 'SELL' && (nearLowerLimit || orderbookSellCollapse);

  // Market session hours by asset type
  const openMin = isGoldAsset ? 12 * 60 : 9 * 60;
  const closeMin = isGoldAsset ? 18 * 60 : 12 * 60 + 30;
  const noisyOpenEndMin = isGoldAsset ? 12 * 60 + 25 : 9 * 60 + 30;
  const optimalStartMin = isGoldAsset ? 13 * 60 : 10 * 60 + 45;
  const optimalEndMin = isGoldAsset ? 16 * 60 : 12 * 60;
  const scrambleStartMin = isGoldAsset ? 17 * 60 + 35 : 12 * 60 + 20;

  const isMarketOpenForAsset =
    clock.isTradingDay && clock.minutes >= openMin && clock.minutes <= closeMin;

  // 1. Determine Nitpick / Slicing Necessity (آیا مته به خشخاش لازم است؟)
  const maxDailyCapPct = ENGINE_CONFIG.MAX_DAILY_ADV_PARTICIPATION * 100; // 15%
  let rigourLevel: ExecutionRigourLevel;
  let rigourTitleFa: string;
  let rigourExplanationFa: string;
  let recommendedDays = 1;
  let todayTargetShares = remainingShares;
  let carryoverShares = 0;

  if (remainingShares === 0) {
    rigourLevel = 'NONE_COMPLETED';
    rigourTitleFa = 'سفارش به طور کامل اجرا شده است';
    rigourExplanationFa =
      'حجم هدف شما ۱۰۰٪ تکمیل شده و مانده‌ای برای اجرا یا پله‌بندی باقی نمانده است.';
  } else {
    const isTinyByAdv = adv20Shares > 0 ? remainingAdvPct < 1.0 : true;
    const isTinyByDepth = visibleDepthRatio === null || visibleDepthRatio < 0.25;
    const tinyCutoffToman = input.practiceMode ? 1_500_000 : 1_500_000_000;
    const heavyCutoffToman = input.practiceMode ? 6_000_000 : 6_000_000_000;
    const isTinyByValue = remainingValueToman < tinyCutoffToman;

    const isHeavyByAdv = adv20Shares > 0 && remainingAdvPct >= 5.0;
    const isHeavyByDepth = visibleDepthRatio !== null && visibleDepthRatio >= 0.7;
    const isHeavyByValue = remainingValueToman >= heavyCutoffToman;
    const formatOrderValueFa = (val: number) =>
      input.practiceMode || val < 1_000_000_000
        ? `${(val / 1_000_000).toFixed(1)} میلیون تومان`
        : `${(val / 1_000_000_000).toFixed(2)} میلیارد تومان`;

    if (isTinyByAdv && isTinyByDepth && isTinyByValue) {
      rigourLevel = 'SIMPLE_ONE_SHOT';
      rigourTitleFa = 'نیازی به مته به خشخاش گذاشتن نیست — یکجا اجرا کن';
      rigourExplanationFa =
        adv20Shares > 0
          ? `مانده سفارش (${remainingShares.toLocaleString('en-US')} سهم / ${(
              remainingValueToman / 1_000_000
            ).toFixed(1)} میلیون تومان) فقط ${remainingAdvPct.toFixed(
              2
            )}٪ میانگین حجم روزانه (ADV20) است. خرد کردن این حجم سودی ندارد و فقط وقت‌گیر است؛ در پنجره امن ساعت با سفارش محدود یکجا اجرا کنید.`
          : `ارزش مانده سفارش (${(remainingValueToman / 1_000_000).toFixed(
              1
            )} میلیون تومان) کوچک است و نیازی به پله‌بندی پیچیده ندارد؛ فقط با سفارش محدود اجرا کنید.`;
    } else if (isHeavyByAdv || isHeavyByDepth || isHeavyByValue) {
      rigourLevel = 'STRICT_INSTITUTIONAL';
      rigourTitleFa = 'حجم سنگین است — پله‌بندی دقیق و کنترل ساعت حیاتی است';
      if (adv20Shares > 0 && remainingAdvPct > maxDailyCapPct) {
        recommendedDays = Math.min(5, Math.ceil(remainingAdvPct / maxDailyCapPct));
        todayTargetShares = Math.max(1, Math.floor(adv20Shares * ENGINE_CONFIG.MAX_DAILY_ADV_PARTICIPATION));
        carryoverShares = Math.max(0, remainingShares - todayTargetShares);
        rigourExplanationFa = `مانده سفارش معادل ${remainingAdvPct.toFixed(
          1
        )}٪ کل میانگین حجم روزانه است (بیشتر از سقف امن ۱۵٪ روزانه در قانون Almgren-Chriss). ریختن یکجای این حجم بازار را تکان می‌دهد؛ حداکثر ${todayTargetShares.toLocaleString(
          'en-US'
        )} سهم امروز در چند پله و ${carryoverShares.toLocaleString(
          'en-US'
        )} سهم در ${recommendedDays - 1} روز کاری بعد اجرا شود.`;
      } else {
        const depthNote =
          visibleDepthRatio !== null
            ? ` و معادل ${(visibleDepthRatio * 100).toFixed(0)}٪ کل حجم ۵ مظنه فعلی تابلو`
            : '';
        rigourExplanationFa = `مانده سفارش (${formatOrderValueFa(remainingValueToman)}${
          adv20Shares > 0 ? ` · ${remainingAdvPct.toFixed(1)}٪ میانگین حجم روزانه` : ''
        }${depthNote}) اثر قیمتی محسوس دارد. حتماً در چند پله زمانی با سفارش محدود اجرا کنید تا لغزش (Slippage) کم شود.`;
      }
    } else {
      rigourLevel = 'LIGHT_SLICING';
      rigourTitleFa = 'پله‌بندی سبک (۲ تا ۳ پله) کافی است';
      rigourExplanationFa = `حجم مانده (${formatOrderValueFa(remainingValueToman)}${
        adv20Shares > 0 ? ` · ${remainingAdvPct.toFixed(2)}٪ از ADV20` : ''
      }) متوسط است؛ نیازی به حساسیت افراطی نیست، تقسیم به ۲ تا ۳ پله با فاصله ۱۵ تا ۲۰ دقیقه بهترین تعادل بین سرعت و کاهش لغزش است.`;
    }
  }

  // 2. Reasons, Warnings & Action Timing Verdict
  const reasons: string[] = [];
  const warnings: string[] = [];
  const nextOptimalWindowFa = isGoldAsset ? '۱۳:۰۰ تا ۱۶:۰۰ (طلا)' : '۱۰:۴۵ تا ۱۲:۰۰';

  if (underSupervision) {
    warnings.push(
      'هشدار ناظر بازار: این نماد در وضعیت «تحت احتیاط» (Under Supervision) قرار دارد — ریسک محدودیت نقدشوندگی یا توقف نماد را پیش از ثبت سفارش جدی بگیرید.'
    );
  }

  if (orderbook) {
    if (orderbook.unitAutoConvertedFromToman) {
      reasons.push('مظنه‌های پیست‌شده به تومان تشخیص داده شد و خودکار به ریال تبدیل گردید.');
    }
    reasons.push(
      `عمق ۵ مظنه پیست‌شده: شکاف بهترین مظنه ${orderbook.spreadPct.toFixed(
        2
      )}٪ | نسبت فشار خرید به فروش ${orderbook.imbalanceRatio.toFixed(2)} برابر.`
    );
    if (orderbook.spreadPct > 0.8) {
      warnings.push(
        `شکاف خرید و فروش فعلی (${orderbook.spreadPct.toFixed(
          2
        )}٪) عریض است؛ سفارش محدود را بین بهترین خرید و فروش بگذارید و هرگز Market نزنید.`
      );
    }
    if (levelsConsumed !== null && levelsConsumed > 5 && remainingShares > 0) {
      warnings.push(
        `حجم مانده شما از کل ۵ ردیف فعلی تابلو بیشتر است (${(
          (visibleDepthRatio ?? 1) * 100
        ).toFixed(0)}٪ عمق صف)؛ ارسال یکجا قیمت را بیش از ۵ پله جابه‌جا می‌کند!`
      );
    }
  }

  if (navBubblePct !== null) {
    reasons.push(
      `فاصله زنده قیمت از NAV ابطال: ${navBubblePct >= 0 ? '+' : ''}${navBubblePct.toFixed(
        2
      )}٪ (آستانه مجاز خرید: ${navThresholdPct.toFixed(1)}٪).`
    );
  }

  const ct = input.liveSnapshot?.clientType;
  if (ct) {
    const powerLabel =
      ct.buyerPowerRatio >= 1.25
        ? 'برتری خریدار حقیقی'
        : ct.buyerPowerRatio <= 0.8
        ? 'برتری فروشنده حقیقی'
        : 'متعادل';
    reasons.push(
      `قدرت خریدار به فروشنده حقیقی${ct.isFromHistoryFallback ? ' (آخرین روز کاری)' : ' (امروز)'}: ${ct.buyerPowerRatio.toFixed(
        2
      )} (${powerLabel}).`
    );
  }

  // Settlement & Wednesday / Rotation rules
  const destination = input.capitalDestination ?? 'SAME_BROKER_FIXED_INCOME';
  if (input.side === 'SELL') {
    if (destination === 'BANK_WITHDRAWAL') {
      if (clock.weekdayShort === 'Wed' || (category === 'STOCK' && clock.weekdayShort === 'Tue')) {
        warnings.push(
          `هشدار تسویه بانکی (${category === 'STOCK' ? 'T+2' : 'T+1'}): فروش امروز در ${
            clock.weekdayFa
          } باعث خواب پول در تعطیلات آخر هفته بدون سود روزشمار می‌شود.`
        );
      }
    } else if (destination === 'SAME_BROKER_FIXED_INCOME' && !isGoldAsset) {
      if (clock.weekdayShort === 'Wed') {
        warnings.push(
          'امروز چهارشنبه است: فروش را حداکثر تا ۱۲:۰۰ تمام کنید و با قدرت خرید آزادشده تا ۱۲:۱۵ صندوق درآمد ثابت (یاقوت/کارا) بخرید تا سود پنجشنبه و جمعه حفظ شود.'
        );
      } else {
        reasons.push(
          'انتقال داخلی کارگزاری (T+0 قدرت خرید): پس از فروش تا ۱۲:۰۰، همان روز پیش از ۱۲:۱۵ درآمد ثابت بخرید تا خواب پول صفر شود.'
        );
      }
    } else if (destination === 'SAME_BROKER_GOLD' && !isGoldAsset) {
      reasons.push(
        'چرخش هم‌روز به طلا: فروش را تا ۱۲:۰۰ تکمیل کنید و خرید صندوق طلا را به جای ۱۲:۰۰ (پرحباب)، در بازه ۱۳:۰۰ تا ۱۶:۰۰ انجام دهید.'
      );
    }
  } else if (input.side === 'BUY' && isGoldAsset && clock.minutes >= 12 * 60 && clock.minutes < 12 * 60 + 25) {
    warnings.push(
      'نیم‌ساعت اول معاملات طلا (۱۲:۰۰–۱۲:۲۵) بیشترین نوسان حباب NAV را دارد؛ برای خرید تا آرام شدن حباب صبر کنید.'
    );
  }

  // Decide Action Verdict
  let actionVerdict: ExecutionActionVerdict;
  let actionTitleFa: string;
  let actionSummaryFa: string;

  const isNavBubbleHighForSell =
    input.side === 'SELL' &&
    navBubblePct !== null &&
    navBubblePct >= Math.max(1.5, navThresholdPct * 0.5);
  const isNavBubbleTooHighForBuy =
    input.side === 'BUY' && navBubblePct !== null && navBubblePct > navThresholdPct;
  const isNavDiscountGoodForBuy =
    input.side === 'BUY' && navBubblePct !== null && navBubblePct <= -1.5;

  if (remainingShares === 0) {
    actionVerdict = 'COMPLETED';
    actionTitleFa = 'اجرای سفارش تکمیل شد';
    actionSummaryFa =
      'تمام حجم هدف ثبت شده است. در صورت فروش، انتقال قدرت خرید به صندوق درآمد ثابت یا طلا را فراموش نکنید.';
  } else if (!isMarketOpenForAsset) {
    actionVerdict = 'WAIT_FOR_WINDOW';
    actionTitleFa = clock.holidayNameFa
      ? `بورس تهران امروز تعطیل رسمی است (${clock.holidayNameFa})`
      : clock.isTradingDay
      ? `بازار این نماد بسته است — آماده برای پنجره ${nextOptimalWindowFa}`
      : `بورس تهران امروز (${clock.weekdayFa}) تعطیل است`;
    actionSummaryFa = `برنامه پله‌بندی برای جلسه کاری بعدی آماده شده است. در شروع جلسه (${
      isGoldAsset ? '۱۲:۰۰ تا ۱۲:۲۵' : '۰۹:۰۰ تا ۰۹:۳۰'
    }) عجله نکنید مگر در صورت خطر قفل صف فروش.`;
  } else if (magnetRiskDetected) {
    actionVerdict = 'EMERGENCY_EXIT';
    actionTitleFa = 'خروج فوری پله‌ای — خطر قفل صف فروش (Magnet Effect)';
    actionSummaryFa =
      'قیمت به کف دامنه نوسان نزدیک شده یا تقاضای صف خرید تخلیه شده است. منتظر ساعت ۱۰:۴۵ نمانید و مانده را سریع‌تر با سفارش محدود روی بهترین مظنه خرید خارج کنید.';
  } else if (input.side === 'BUY' && orderbook?.isLockedBuyQueue) {
    actionVerdict = 'WAIT_FOR_WINDOW';
    actionTitleFa = 'صف خرید قفل است — از ثبت سفارش هیجانی پرهیز کنید';
    actionSummaryFa =
      'سمت فروش تابلو خالی است. در صورت لزوم فقط روی قیمت محدود مجاز و پس از بررسی حباب NAV تصمیم بگیرید.';
  } else if (isNavBubbleHighForSell) {
    actionVerdict = 'OPPORTUNITY_NOW';
    actionTitleFa = `فرصت طلایی فروش همین الان (حباب مثبت +${navBubblePct!.toFixed(2)}٪ NAV)`;
    actionSummaryFa =
      'قیمت تابلو بالاتر از ارزش ذاتی است؛ فروش در این لحظه به نفع شماست. طبق جدول پله‌ها با سفارش محدود اجرا کنید.';
  } else if (isNavBubbleTooHighForBuy) {
    actionVerdict = 'WAIT_FOR_WINDOW';
    actionTitleFa = `دست نگه دارید — حباب خرید (+${navBubblePct!.toFixed(2)}٪) بالای سقف مجاز است`;
    actionSummaryFa = `قیمت تابلو از سقف مجاز حباب (${navThresholdPct.toFixed(
      1
    )}٪) بالاتر است. تا نزدیک شدن قیمت به NAV ابطال صبر کنید یا قیمت محدود پایین‌تر بگذارید.`;
  } else if (isNavDiscountGoodForBuy) {
    actionVerdict = 'OPPORTUNITY_NOW';
    actionTitleFa = `فرصت مناسب خرید (${Math.abs(navBubblePct!).toFixed(2)}٪ زیر NAV ابطال)`;
    actionSummaryFa =
      'صندوق با تخفیف واقعی نسبت به ارزش ذاتی معامله می‌شود؛ می‌توانید پله اول را همین الان با سفارش محدود اجرا کنید.';
  } else if (clock.minutes < noisyOpenEndMin) {
    actionVerdict = 'WAIT_FOR_WINDOW';
    actionTitleFa = `صبر کنید تا ${formatMinutesAsClock(noisyOpenEndMin)} (تله نیم‌ساعت اول بازار)`;
    actionSummaryFa = `الان ساعت ${clock.timeStr} تهران است و شکاف خرید/فروش و هیجان معامله‌گران خرد در اوج است. برای کمترین لغزش، پنجره بهینه ${nextOptimalWindowFa} را هدف بگیرید.`;
  } else if (clock.minutes >= scrambleStartMin) {
    if (input.side === 'SELL' && clock.weekdayShort === 'Wed' && !isGoldAsset) {
      actionVerdict = 'EXECUTE_NOW';
      actionTitleFa = 'آخرین دقایق چهارشنبه — سریع و با سفارش محدود تمام کنید';
      actionSummaryFa =
        'فقط چند دقیقه تا پایان بازار سهام باقی است؛ اگر قصد انتقال به درآمد ثابت پیش از تعطیلات دارید، معطل نکنید.';
    } else {
      actionVerdict = 'WAIT_FOR_WINDOW';
      actionTitleFa = 'تله دقایق پایانی بازار — در صورت نبود اضطرار صبر کنید';
      actionSummaryFa = `در دقایق پایانی (${clock.timeStr}) نوسان هیجانی و کدبه‌کد زیاد است. اگر اضطراری ندارید، اجرای مانده را به پنجره ${nextOptimalWindowFa} روز کاری بعد موکول کنید.`;
    }
  } else if (rigourLevel === 'SIMPLE_ONE_SHOT') {
    actionVerdict = 'EXECUTE_NOW';
    actionTitleFa =
      clock.minutes >= optimalStartMin && clock.minutes <= optimalEndMin
        ? 'پنجره طلایی فعال است — یکجا با سفارش محدود اجرا کنید'
        : 'شرایط اجرا مناسب است — یکجا با سفارش محدود اجرا کنید';
    actionSummaryFa = `ساعت ${clock.timeStr} تهران مناسب است و حجم شما نیازی به پله‌بندی ندارد؛ قیمت محدود ${recommendedLimitPriceRial.toLocaleString(
      'en-US'
    )} ریال را بررسی و یکجا ثبت کنید.`;
  } else {
    actionVerdict = 'EXECUTE_SLICED_NOW';
    actionTitleFa =
      clock.minutes >= optimalStartMin && clock.minutes <= optimalEndMin
        ? 'پنجره طلایی فعال است — اجرای پله‌ای طبق جدول زیر'
        : 'پنجره قابل اجرا — شروع پله‌بندی آرام تا ساعت بهینه';
    actionSummaryFa = `ساعت ${clock.timeStr} تهران برای شروع پله‌بندی مناسب است. مانده امروز را مطابق برنامه پله‌بندی زیر با سفارش محدود اجرا کنید تا اثر قیمتی کمینه شود.`;
  }

  // Negative NAV warning on normal sell
  if (
    input.side === 'SELL' &&
    navBubblePct !== null &&
    navBubblePct <= -1.5 &&
    actionVerdict !== 'EMERGENCY_EXIT'
  ) {
    warnings.push(
      `توجه: صندوق الان ${Math.abs(navBubblePct).toFixed(
        2
      )}٪ زیر NAV ابطال (تخفیف منفی) است؛ اگر اضطرار ندارید روی قیمت بالاتر سفارش محدود بگذارید.`
    );
  }

  // Build Slice Schedule
  let sliceCount = 1;
  if (rigourLevel === 'LIGHT_SLICING') {
    sliceCount = remainingAdvPct >= 2.5 || (visibleDepthRatio !== null && visibleDepthRatio >= 0.45) ? 3 : 2;
  } else if (rigourLevel === 'STRICT_INSTITUTIONAL') {
    if (visibleDepthRatio !== null && visibleDepthRatio >= 1.5) {
      sliceCount = Math.min(6, Math.max(4, Math.ceil(visibleDepthRatio * 2)));
    } else if (remainingAdvPct >= 10 || remainingValueToman >= 12_000_000_000) {
      sliceCount = 5;
    } else {
      sliceCount = 4;
    }
  }
  if (actionVerdict === 'EMERGENCY_EXIT' && sliceCount > 3) {
    sliceCount = 2; // Compress slices on emergency exit
  }

  const schedStart =
    isMarketOpenForAsset &&
    (actionVerdict === 'EXECUTE_NOW' ||
      actionVerdict === 'EXECUTE_SLICED_NOW' ||
      actionVerdict === 'OPPORTUNITY_NOW' ||
      actionVerdict === 'EMERGENCY_EXIT')
      ? clock.minutes
      : optimalStartMin;
  const schedEnd = Math.max(
    schedStart + 15,
    actionVerdict === 'EMERGENCY_EXIT'
      ? Math.min(closeMin - 2, schedStart + 15)
      : Math.min(scrambleStartMin - 5, optimalEndMin)
  );

  const slices =
    remainingShares > 0
      ? buildSliceSchedule({
          sharesToExecuteToday: todayTargetShares,
          sliceCount,
          limitPriceRial: recommendedLimitPriceRial,
          startMinutes: schedStart,
          endMinutes: schedEnd,
          side: input.side,
          isEmergency: actionVerdict === 'EMERGENCY_EXIT',
        })
      : [];

  const orderbookBlindSpotNote = orderbook
    ? null
    : 'عمق ۵ مظنه فعلی پیست نشده است (در سرور TSETMC این اندپوینت ۴۰۴ است). محاسبه بر پایه قیمت زنده، NAV، حجم ۲۰ روزه و حقیقی/حقوقی انجام شد؛ برای دقت ۱۰۰٪ روی شکاف و عمق صف، ۵ مظنه را از تابلو کپی و در کادر اختیاری زیر پیست کنید.';

  return {
    symbol: input.symbol,
    nameFa,
    category,
    side: input.side,
    tehranTimeStr: clock.timeStr,
    weekdayFa: clock.weekdayFa,
    holidayNameFa: clock.holidayNameFa,
    isTradingDay: clock.isTradingDay,
    isMarketOpenForAsset,
    effectivePriceRial,
    effectivePriceToman,
    recommendedLimitPriceRial,
    recommendedLimitPriceToman,
    staticThresholdMinRial,
    staticThresholdMaxRial,
    baseVolume,
    underSupervision,
    totalTargetShares,
    alreadyExecutedShares,
    remainingShares,
    progressPct,
    totalTargetValueToman,
    remainingValueToman,
    remainingValueWordsFa,
    commissionRatePct,
    estimatedCommissionToman,
    adv20Shares,
    adv20ValueToman,
    remainingAdvPct,
    totalAdvPct,
    rigourLevel,
    rigourTitleFa,
    rigourExplanationFa,
    recommendedDays,
    todayTargetShares,
    carryoverShares,
    actionVerdict,
    actionTitleFa,
    actionSummaryFa,
    nextOptimalWindowFa,
    navBubblePct,
    navThresholdPct,
    dayChangePct,
    magnetRiskDetected,
    clientType: ct,
    orderbook,
    visibleDepthRatio,
    levelsConsumed,
    slices,
    reasons,
    warnings,
    orderbookBlindSpotNote,
  };
}
