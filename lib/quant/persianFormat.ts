import { backfillBoardScaleMetadata } from './csvParser';
import { getIranOfficialHoliday, isIranOfficialHoliday } from './iranHolidays';
import type { SanitizedBar } from './types';

export const RIALS_PER_TOMAN = 10;
export const DEFAULT_GOLD_PRICE_TOMAN = 4_348; // 43,480 Rials in TSETMC CSVs

export function tomanToRial(toman: number): number {
  if (!Number.isFinite(toman)) return 0;
  return Math.round(toman * RIALS_PER_TOMAN);
}

export function rialToToman(rial: number): number {
  if (!Number.isFinite(rial)) return 0;
  return rial / RIALS_PER_TOMAN;
}

/**
 * Single canonical converter for TSETMC CSV bars (whose Open/High/Low/Close/Final/Adj Final/Value/dpsAmount are in Rials)
 * into internal portfolio engine Tomans.
 */
export function tsetmcBarRialToToman(bar: SanitizedBar): SanitizedBar {
  const safeValue =
    Number.isFinite(bar.value) && bar.value > 0
      ? rialToToman(bar.value)
      : Math.max(0, bar.volume * rialToToman(bar.final));
  return {
    ...bar,
    open: rialToToman(bar.open),
    high: rialToToman(bar.high),
    low: rialToToman(bar.low),
    close: rialToToman(bar.close),
    final: rialToToman(bar.final),
    adjFinal: rialToToman(bar.adjFinal),
    adjClose: rialToToman(bar.adjClose),
    adjHigh: rialToToman(bar.adjHigh),
    adjLow: rialToToman(bar.adjLow),
    dpsAmount: rialToToman(bar.dpsAmount),
    value: safeValue,
    ...(bar.nav !== undefined && Number.isFinite(bar.nav) && bar.nav > 0
      ? { nav: rialToToman(bar.nav) }
      : {}),
    ...(bar.rawBoardOpen !== undefined && Number.isFinite(bar.rawBoardOpen) && bar.rawBoardOpen > 0
      ? { rawBoardOpen: rialToToman(bar.rawBoardOpen) }
      : {}),
    ...(bar.rawBoardHigh !== undefined && Number.isFinite(bar.rawBoardHigh) && bar.rawBoardHigh > 0
      ? { rawBoardHigh: rialToToman(bar.rawBoardHigh) }
      : {}),
    ...(bar.rawBoardLow !== undefined && Number.isFinite(bar.rawBoardLow) && bar.rawBoardLow > 0
      ? { rawBoardLow: rialToToman(bar.rawBoardLow) }
      : {}),
    ...(bar.rawBoardClose !== undefined && Number.isFinite(bar.rawBoardClose) && bar.rawBoardClose > 0
      ? { rawBoardClose: rialToToman(bar.rawBoardClose) }
      : {}),
    ...(bar.rawBoardFinal !== undefined && Number.isFinite(bar.rawBoardFinal) && bar.rawBoardFinal > 0
      ? { rawBoardFinal: rialToToman(bar.rawBoardFinal) }
      : {}),
  };
}

export function convertCsvBarsRialToToman(bars: SanitizedBar[]): SanitizedBar[] {
  return backfillBoardScaleMetadata(bars).map(tsetmcBarRialToToman);
}

/**
 * Returns the TRUE unscaled Tehran Stock Exchange board price (in Toman) for a bar,
 * immune to forward split-gap continuity scaling (`unadjGapScale` after 5:1 ETF splits like عیار & اهرم).
 */
export function getTrueBoardBarPriceToman(bar: SanitizedBar | undefined): number {
  if (!bar) return 0;
  if (Number.isFinite(bar.rawBoardFinal) && (bar.rawBoardFinal ?? 0) > 0) {
    return bar.rawBoardFinal!;
  }
  const scale =
    Number.isFinite(bar.boardScaleFactor) && (bar.boardScaleFactor ?? 1) > 1.02
      ? bar.boardScaleFactor!
      : 1;
  const fallback = bar.final > 0 ? bar.final : bar.close > 0 ? bar.close : bar.adjFinal;
  return Number.isFinite(fallback) && fallback > 0 ? fallback / scale : 0;
}

/**
 * Returns the TRUE unscaled Tehran board OHLC + Final + split scale factor for a bar.
 */
export function getTrueBoardBarOhlcToman(bar: SanitizedBar): {
  open: number;
  high: number;
  low: number;
  close: number;
  final: number;
  scaleFactor: number;
} {
  const scaleFactor =
    Number.isFinite(bar.boardScaleFactor) && (bar.boardScaleFactor ?? 0) > 0.05
      ? bar.boardScaleFactor!
      : 1;
  const final = getTrueBoardBarPriceToman(bar);
  const open =
    Number.isFinite(bar.rawBoardOpen) && (bar.rawBoardOpen ?? 0) > 0
      ? bar.rawBoardOpen!
      : bar.open > 0
        ? bar.open / scaleFactor
        : final;
  const close =
    Number.isFinite(bar.rawBoardClose) && (bar.rawBoardClose ?? 0) > 0
      ? bar.rawBoardClose!
      : bar.close > 0
        ? bar.close / scaleFactor
        : final;
  const high =
    Number.isFinite(bar.rawBoardHigh) && (bar.rawBoardHigh ?? 0) > 0
      ? bar.rawBoardHigh!
      : bar.high > 0
        ? bar.high / scaleFactor
        : Math.max(open, final, close);
  const low =
    Number.isFinite(bar.rawBoardLow) && (bar.rawBoardLow ?? 0) > 0
      ? bar.rawBoardLow!
      : bar.low > 0
        ? bar.low / scaleFactor
        : Math.min(open, final, close);

  return { open, high, low, close, final, scaleFactor };
}

/**
 * Checks whether a live TSETMC quote price is on the same unit/split scale as a symbol's
 * recent true CSV board price (within ±45% when the latest CSV bar is <= 20 calendar days old).
 * Protects Paper Trading, Signal Pricing, and NAV Arbitrage Z-Scores from upstream TSETMC
 * insCode swaps, unadjusted unit splits, or Rial/Toman mismatches.
 */
export function isLiveQuoteConsistentWithCsvBar(
  livePriceToman: number,
  bar: SanitizedBar | undefined,
  referenceIsoDate?: string
): boolean {
  if (!Number.isFinite(livePriceToman) || livePriceToman <= 0) return false;
  if (!bar) return true;
  const csvPx = getTrueBoardBarPriceToman(bar);
  if (!Number.isFinite(csvPx) || csvPx <= 0 || !bar.date) return true;

  const refIso = referenceIsoDate ?? getTehranMarketStatus().tehranIsoDate;
  const t1 = Date.parse(`${bar.date}T00:00:00Z`);
  const t2 = Date.parse(`${refIso}T00:00:00Z`);
  if (!Number.isFinite(t1) || !Number.isFinite(t2)) return true;
  const daysGap = Math.abs(Math.round((t2 - t1) / 86_400_000));
  if (daysGap > 20) return true;

  const relRatio = livePriceToman / csvPx;
  return relRatio >= 0.55 && relRatio <= 1.85;
}


export function computeShareQtyFromTomanBudget(
  budgetToman: number,
  priceToman: number
): number {
  if (
    !Number.isFinite(budgetToman) ||
    !Number.isFinite(priceToman) ||
    budgetToman <= 0 ||
    priceToman <= 0
  ) {
    return 0;
  }
  return Math.max(0, Math.floor(budgetToman / priceToman));
}

export function computePositionValueToman(
  shares: number,
  priceToman: number
): number {
  if (
    !Number.isFinite(shares) ||
    !Number.isFinite(priceToman) ||
    shares <= 0 ||
    priceToman <= 0
  ) {
    return 0;
  }
  return shares * priceToman;
}

const ONES = [
  '',
  'یک',
  'دو',
  'سه',
  'چهار',
  'پنج',
  'شش',
  'هفت',
  'هشت',
  'نه',
  'ده',
  'یازده',
  'دوازده',
  'سیزده',
  'چهارده',
  'پانزده',
  'شانزده',
  'هفده',
  'هجده',
  'نوزده',
];

const TENS = [
  '',
  '',
  'بیست',
  'سی',
  'چهل',
  'پنجاه',
  'شصت',
  'هفتاد',
  'هشتاد',
  'نود',
];

const HUNDREDS = [
  '',
  'صد',
  'دویست',
  'سیصد',
  'چهارصد',
  'پانصد',
  'ششصد',
  'هفتصد',
  'هشتصد',
  'نهصد',
];

const SCALES = ['', 'هزار', 'میلیون', 'میلیارد', 'تریلیون'];

function threeDigitsToPersian(n: number): string {
  const parts: string[] = [];
  const h = Math.floor(n / 100);
  const rem = n % 100;
  if (h > 0) parts.push(HUNDREDS[h]);
  if (rem > 0) {
    if (rem < 20) {
      parts.push(ONES[rem]);
    } else {
      const t = Math.floor(rem / 10);
      const o = rem % 10;
      parts.push(TENS[t]);
      if (o > 0) parts.push(ONES[o]);
    }
  }
  return parts.join(' و ');
}

export function numberToPersianWords(value: number): string {
  if (!Number.isFinite(value)) return 'نامعتبر';
  const rounded = Math.round(Math.abs(value));
  if (rounded === 0) return 'صفر';

  const groups: number[] = [];
  let n = rounded;
  while (n > 0) {
    groups.push(n % 1000);
    n = Math.floor(n / 1000);
  }

  const parts: string[] = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    const g = groups[i];
    if (g === 0) continue;
    const words = threeDigitsToPersian(g);
    const scale = SCALES[i] ?? '';
    parts.push(scale ? `${words} ${scale}` : words);
  }

  const joined = parts.join(' و ');
  return value < 0 ? `منفی ${joined}` : joined;
}

export function formatScaledCapital(amountToman: number): string {
  if (!Number.isFinite(amountToman)) return '0';
  if (Math.abs(amountToman) >= 1_000_000_000) {
    return `${(amountToman / 1_000_000_000).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })} B`;
  }
  return `${(amountToman / 1_000_000).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} M`;
}

export interface RialTomanDisplay {
  toman: number;
  rial: number;
  tomanFormatted: string;
  rialFormatted: string;
  tomanWords: string;
  rialWords: string;
}

export function formatTomanAndRial(toman: number): RialTomanDisplay {
  const cleanToman = Math.round(Number.isFinite(toman) ? toman : 0);
  const rial = tomanToRial(cleanToman);
  return {
    toman: cleanToman,
    rial,
    tomanFormatted: cleanToman.toLocaleString('en-US'),
    rialFormatted: rial.toLocaleString('en-US'),
    tomanWords: `${numberToPersianWords(cleanToman)} تومان`,
    rialWords: `${numberToPersianWords(rial)} ریال`,
  };
}

export interface TypoCheckResult {
  suspicious: boolean;
  deviationPct: number;
  likelyZeroError: 'EXTRA_ZERO_RIAL' | 'MISSING_ZERO' | 'LARGE_DEVIATION' | null;
  message: string;
}

export function checkRialTomanTypo(
  enteredPriceToman: number,
  referencePriceToman: number
): TypoCheckResult {
  if (
    !Number.isFinite(enteredPriceToman) ||
    !Number.isFinite(referencePriceToman) ||
    enteredPriceToman <= 0 ||
    referencePriceToman <= 0
  ) {
    return { suspicious: false, deviationPct: 0, likelyZeroError: null, message: '' };
  }

  const ratio = enteredPriceToman / referencePriceToman;
  const deviationPct = Math.abs(ratio - 1) * 100;
  if (deviationPct <= 10) {
    return { suspicious: false, deviationPct, likelyZeroError: null, message: '' };
  }

  if (ratio >= 6 && ratio <= 15) {
    return {
      suspicious: true,
      deviationPct,
      likelyZeroError: 'EXTRA_ZERO_RIAL',
      message: `خطای احتمالی ریال/تومان! عدد واردشده (${deviationPct.toFixed(1)}٪ اختلاف) حدود ۱۰ برابر آخرین قیمت نماد است — احتمالاً قیمت ریال را به جای تومان یا با یک صفر اضافه وارد کرده‌اید.`,
    };
  }
  if (ratio <= 0.16 && ratio >= 0.05) {
    return {
      suspicious: true,
      deviationPct,
      likelyZeroError: 'MISSING_ZERO',
      message: `خطای احتمالی ریال/تومان! عدد واردشده (${deviationPct.toFixed(1)}٪ اختلاف) حدود یک‌دهم آخرین قیمت نماد است — احتمالاً یک صفر کمتر وارد کرده‌اید.`,
    };
  }
  return {
    suspicious: true,
    deviationPct,
    likelyZeroError: 'LARGE_DEVIATION',
    message: `خطای احتمالی ریال/تومان! قیمت واردشده ${deviationPct.toFixed(1)}٪ با آخرین قیمت مرجع نماد (${referencePriceToman.toLocaleString('en-US')} تومان) اختلاف دارد. لطفاً پیش از ثبت دوباره بررسی کنید.`,
  };
}

export interface NavBubbleResult {
  hasNav: boolean;
  bubblePct: number;
  status: 'NONE' | 'BUBBLE_ALERT' | 'NORMAL' | 'DISCOUNT';
  message: string;
}

export function evaluateNavBubble(
  orderPriceRial: number,
  navRial: number
): NavBubbleResult {
  if (
    !Number.isFinite(orderPriceRial) ||
    !Number.isFinite(navRial) ||
    orderPriceRial <= 0 ||
    navRial <= 0
  ) {
    return { hasNav: false, bubblePct: 0, status: 'NONE', message: '' };
  }

  const bubblePct = ((orderPriceRial - navRial) / navRial) * 100;
  if (bubblePct > 1.5) {
    return {
      hasNav: true,
      bubblePct,
      status: 'BUBBLE_ALERT',
      message: `هشدار حباب لحظه‌ای! الان قیمت تابلو ${bubblePct.toFixed(2)}٪ بالاتر از ارزش ذاتی (NAV) است؛ امروز دست نگه دارید یا مظنه را پایین‌تر بگذارید.`,
    };
  }
  if (bubblePct < -1.5) {
    return {
      hasNav: true,
      bubblePct,
      status: 'DISCOUNT',
      message: `مظنه ${Math.abs(bubblePct).toFixed(2)}٪ زیر ارزش ذاتی (NAV) است (بدون حباب مثبت).`,
    };
  }
  return {
    hasNav: true,
    bubblePct,
    status: 'NORMAL',
    message: `فاصله از ارزش ذاتی (NAV): ${bubblePct >= 0 ? '+' : ''}${bubblePct.toFixed(2)}٪ (در محدوده مجاز زیر ۱.۵٪).`,
  };
}

const WEEKDAY_FA_MAP: Record<string, { fa: string; isTradingDay: boolean }> = {
  Sat: { fa: 'شنبه', isTradingDay: true },
  Sun: { fa: 'یکشنبه', isTradingDay: true },
  Mon: { fa: 'دوشنبه', isTradingDay: true },
  Tue: { fa: 'سه‌شنبه', isTradingDay: true },
  Wed: { fa: 'چهارشنبه', isTradingDay: true },
  Thu: { fa: 'پنج‌شنبه', isTradingDay: false },
  Fri: { fa: 'جمعه', isTradingDay: false },
};

export interface TehranMarketStatus {
  tehranIsoDate: string;
  tehranJDate: string;
  tehranTimeStr: string;
  weekdayFa: string;
  isTradingDay: boolean;
  holidayNameFa?: string;
  sectorAndFixedState: 'OPEN' | 'PRE_OPEN' | 'CLOSED';
  sectorAndFixedLabel: string;
  goldState: 'OPEN' | 'PRE_OPEN' | 'CLOSED';
  goldLabel: string;
}

export function getTehranMarketStatus(now: Date = new Date()): TehranMarketStatus {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Tehran',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    weekday: 'short',
  }).formatToParts(now);

  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const year = get('year');
  const month = get('month');
  const day = get('day');
  const hourNum = Number(get('hour')) % 24;
  const minNum = Number(get('minute'));
  const wkShort = get('weekday');
  const wkInfo = WEEKDAY_FA_MAP[wkShort] ?? { fa: 'روز کاری', isTradingDay: true };
  const mins = hourNum * 60 + minNum;

  const tehranIsoDate = `${year}-${month}-${day}`;
  const tehranTimeStr = `${String(hourNum).padStart(2, '0')}:${String(minNum).padStart(2, '0')}`;
  let tehranJDate = tehranIsoDate;
  try {
    tehranJDate = new Intl.DateTimeFormat('fa-IR-u-ca-persian-nu-latn', {
      timeZone: 'Asia/Tehran',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    })
      .format(now)
      .replace(/\//g, '-');
  } catch {
    // Fallback cleanly
  }

  const officialHoliday = getIranOfficialHoliday(tehranIsoDate);
  const isTradingDay = wkInfo.isTradingDay && !officialHoliday;

  let sectorAndFixedState: TehranMarketStatus['sectorAndFixedState'] = 'CLOSED';
  let sectorAndFixedLabel = 'بسته (خارج از ساعت ۹:۰۰ تا ۱۲:۳۰)';
  let goldState: TehranMarketStatus['goldState'] = 'CLOSED';
  let goldLabel = 'بسته (خارج از ساعت ۱۱:۴۵ تا ۱۸:۰۰)';

  if (!wkInfo.isTradingDay) {
    sectorAndFixedLabel = `تعطیل رسمی بورس (${wkInfo.fa})`;
    goldLabel = `تعطیل رسمی بورس (${wkInfo.fa})`;
  } else if (officialHoliday) {
    sectorAndFixedLabel = `تعطیل رسمی بورس (${officialHoliday.nameFa})`;
    goldLabel = `تعطیل رسمی بورس (${officialHoliday.nameFa})`;
  } else {
    if (mins >= 8 * 60 + 45 && mins < 9 * 60) {
      sectorAndFixedState = 'PRE_OPEN';
      sectorAndFixedLabel = 'پیش‌گشایش (۰۸:۴۵ تا ۰۹:۰۰)';
    } else if (mins >= 9 * 60 && mins <= 12 * 60 + 30) {
      sectorAndFixedState = 'OPEN';
      sectorAndFixedLabel = 'باز — معاملات پیوسته (تا ۱۲:۳۰)';
    }

    if (mins >= 11 * 60 + 45 && mins < 12 * 60) {
      goldState = 'PRE_OPEN';
      goldLabel = 'پیش‌گشایش طلا (۱۱:۴۵ تا ۱۲:۰۰)';
    } else if (mins >= 12 * 60 && mins <= 18 * 60) {
      goldState = 'OPEN';
      goldLabel = 'باز — معاملات پیوسته طلا (تا ۱۸:۰۰)';
    }
  }

  return {
    tehranIsoDate,
    tehranJDate,
    tehranTimeStr,
    weekdayFa: wkInfo.fa,
    isTradingDay,
    holidayNameFa: officialHoliday?.nameFa,
    sectorAndFixedState,
    sectorAndFixedLabel,
    goldState,
    goldLabel,
  };
}

export function getNextTehranBusinessDay(
  isoDate: string,
  businessDays: number = 1
): {
  isoDate: string;
  jDate: string;
} {
  const base = new Date(`${isoDate}T12:00:00Z`);
  if (Number.isNaN(base.getTime())) {
    return { isoDate, jDate: isoDate };
  }
  const stepsNeeded = Math.max(1, Math.floor(businessDays));
  const cursor = new Date(base.getTime());
  let counted = 0;
  for (let guard = 0; guard < 30 && counted < stepsNeeded; guard++) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    const utcDay = cursor.getUTCDay(); // 0=Sun .. 4=Thu, 5=Fri, 6=Sat
    const candIso = cursor.toISOString().slice(0, 10);
    if (utcDay !== 4 && utcDay !== 5 && !isIranOfficialHoliday(candIso)) {
      counted += 1;
    }
  }
  const nextIso = cursor.toISOString().slice(0, 10);
  let nextJ = nextIso;
  try {
    nextJ = new Intl.DateTimeFormat('fa-IR-u-ca-persian-nu-latn', {
      timeZone: 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    })
      .format(cursor)
      .replace(/\//g, '-');
  } catch {
    // Fallback
  }
  return { isoDate: nextIso, jDate: nextJ };
}

export function getPreviousTehranBusinessDay(isoDate: string): {
  isoDate: string;
  jDate: string;
} {
  const base = new Date(`${isoDate}T12:00:00Z`);
  if (Number.isNaN(base.getTime())) {
    return { isoDate, jDate: isoDate };
  }
  const cursor = new Date(base.getTime());
  for (let guard = 0; guard < 30; guard++) {
    cursor.setUTCDate(cursor.getUTCDate() - 1);
    const utcDay = cursor.getUTCDay();
    const candIso = cursor.toISOString().slice(0, 10);
    if (utcDay !== 4 && utcDay !== 5 && !isIranOfficialHoliday(candIso)) {
      break;
    }
  }
  const prevIso = cursor.toISOString().slice(0, 10);
  let prevJ = prevIso;
  try {
    prevJ = new Intl.DateTimeFormat('fa-IR-u-ca-persian-nu-latn', {
      timeZone: 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    })
      .format(cursor)
      .replace(/\//g, '-');
  } catch {
    // Fallback
  }
  return { isoDate: prevIso, jDate: prevJ };
}

export interface MarketDataFreshnessResult {
  hasData: boolean;
  isStale: boolean;
  latestDataDate: string;
  latestDataJDate: string;
  expectedLatestDate: string;
  expectedLatestJDate: string;
  lagBusinessDays: number;
  statusLabelFa: string;
  messageFa: string;
}

/**
 * Evaluates whether loaded market data matches the latest closed Tehran Stock Exchange trading day
 * (Sat-Wed, expecting today's full daily CSV after 13:00 Tehran time, or previous trading day before 13:00 / on Thu-Fri).
 */
export function evaluateMarketDataFreshness(
  latestDataDate: string,
  latestDataJDate: string,
  now: Date = new Date()
): MarketDataFreshnessResult {
  if (!latestDataDate || !/^\d{4}-\d{2}-\d{2}$/.test(latestDataDate)) {
    return {
      hasData: false,
      isStale: true,
      latestDataDate: '',
      latestDataJDate: '',
      expectedLatestDate: '',
      expectedLatestJDate: '',
      lagBusinessDays: 0,
      statusLabelFa: 'دیتای قیمت بارگذاری نشده',
      messageFa: 'هنوز دیتابیس واقعی بارگذاری نشده است؛ روی دکمه دریافت از تلگرام یا آپلود ZIP بزنید.',
    };
  }

  const tehran = getTehranMarketStatus(now);
  const [hh, mm] = tehran.tehranTimeStr.split(':').map(Number);
  const mins = (hh || 0) * 60 + (mm || 0);

  let expectedIso = tehran.tehranIsoDate;
  let expectedJ = tehran.tehranJDate;
  if (!tehran.isTradingDay || mins < 13 * 60) {
    const prev = getPreviousTehranBusinessDay(tehran.tehranIsoDate);
    expectedIso = prev.isoDate;
    expectedJ = prev.jDate;
  }

  if (latestDataDate >= expectedIso) {
    return {
      hasData: true,
      isStale: false,
      latestDataDate,
      latestDataJDate,
      expectedLatestDate: expectedIso,
      expectedLatestJDate: expectedJ,
      lagBusinessDays: 0,
      statusLabelFa: 'دیتا به‌روز است',
      messageFa: `آخرین کندل واقعی (${latestDataJDate}) با آخرین روز کاری بسته بورس تهران منطبق است.`,
    };
  }

  // Count missed Tehran trading days (Sat-Wed) between latestDataDate and expectedIso
  let lagBusinessDays = 0;
  const start = new Date(`${latestDataDate}T12:00:00Z`);
  const end = new Date(`${expectedIso}T12:00:00Z`);
  if (!Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime())) {
    const cursor = new Date(start.getTime());
    for (let guard = 0; guard < 180 && cursor < end; guard++) {
      cursor.setUTCDate(cursor.getUTCDate() + 1);
      const utcDay = cursor.getUTCDay();
      const candIso = cursor.toISOString().slice(0, 10);
      if (utcDay !== 4 && utcDay !== 5 && !isIranOfficialHoliday(candIso)) {
        lagBusinessDays += 1;
      }
    }
  }

  return {
    hasData: true,
    isStale: lagBusinessDays > 0,
    latestDataDate,
    latestDataJDate,
    expectedLatestDate: expectedIso,
    expectedLatestJDate: expectedJ,
    lagBusinessDays,
    statusLabelFa: `دیتا ${lagBusinessDays} روز کاری عقب است`,
    messageFa: `هشدار دیتای قدیمی (Stale Data): آخرین تاریخ فایل‌های شما ${latestDataJDate} است و ${lagBusinessDays} روز کاری از آخرین بازار بسته‌شده (${expectedJ}) عقب‌تر است. برای جلوگیری از تصمیم‌گیری روی قیمت قدیمی، دکمه همگام‌سازی تلگرام یا آپلود ZIP جدید را بزنید.`,
  };
}
