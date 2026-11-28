import { LiveCommandSnapshot, LiveSignalItem } from './liveSignalEngine';
import { LeveragedEtfRow } from './leveragedAnalytics';
import {
  evaluateMarketDataFreshness,
  formatScaledCapital,
  MarketDataFreshnessResult,
} from './persianFormat';

export type CoachActionType =
  | 'SYNC_DATA'
  | 'WAIT_BUBBLE_ALERT'
  | 'COMPLETE_SETTLEMENT'
  | 'EXECUTE_SELL'
  | 'EXECUTE_BUY'
  | 'HOLD_SAFE';

export interface BankerCoachBrief {
  actionType: CoachActionType;
  tone: 'rose' | 'amber' | 'teal' | 'emerald';
  headlineFa: string;
  marketMoodFa: string;
  strategyPlainFa: string;
  bestActionNowFa: string;
  nextChecklistFa: [string, string, string];
  ctaLabelFa: string;
  bubbleSymbolsCount: number;
  leveragedLoadedCount: number;
  staleDataStatus?: MarketDataFreshnessResult;
}

function describeStrategySimply(strategyId: string, codeKey: string): string {
  switch (strategyId) {
    case 'v31_core':
      return `استراتژی فعال شما (${codeKey}) موتور یکپارچه بنکدار آنلاین V31 است: ۳۵٪ هسته شمش طلای کم‌حباب + اتاق انتظار اخزا (۲۰٪+) + چرخش صندوق‌های بخشی/زعفران + باکت ۵–۱۰٪ تک‌تیرانداز اهرمی فقط هنگام تخفیف NAV ≤ -۵٪ و ۵ آلارم مکانیکی.`;
    case 'v31_pessimistic_3pct_stress':
      return `استراتژی فعال شما (${codeKey}) نسخه محافظه‌کار V31 با فرض اصطکاک سخت‌گیرانه ۳٪ رفت‌وبرگشت (۱.۵٪ هر سر) و کنترل ظرفیت ADTV 10% است.`;
    case 'v31_brutal_5pct_stress':
      return `استراتژی فعال شما (${codeKey}) سخت‌ترین ممیزی استرس‌تست V31 با اصطکاک ۵٪ رفت‌وبرگشت (۲.۵٪ هر سر) است.`;
    case 'v31_no_leveraged_sniper':
      return `استراتژی فعال شما (${codeKey}) همان ساختار امن V31 بدون باکت صندوق‌های اهرمی است تا نوسان سبد پایین‌تر بماند.`;
    case 'v31_with_single_stocks':
      return `استراتژی فعال شما (${codeKey}) موتور V31 با فعال‌سازی تک‌سهم‌های صادراتی و پتروشیمی (با حفظ قفل ۱۵ روزه مجمع و فیلتر صف) است.`;
    default:
      return `استراتژی فعال (${codeKey}) بر مبنای موتور V31 سرمایه شما را بین هسته شمش طلا، اتاق انتظار اخزا و فرصت‌های تخفیف‌دار حفظ می‌کند.`;
  }
}

export function buildBankerCoachBrief({
  snapshot,
  pendingSettlementsCount,
  flaggedBubbleRows,
  leveragedLoadedCount,
  practiceMode,
  referenceNow,
}: {
  snapshot: LiveCommandSnapshot;
  pendingSettlementsCount: number;
  flaggedBubbleRows: LeveragedEtfRow[];
  leveragedLoadedCount: number;
  practiceMode: boolean;
  referenceNow?: Date;
}): BankerCoachBrief {
  const actionable: LiveSignalItem[] = snapshot.signals.filter((s) => s.actionable);
  const sellSignals = actionable.filter((s) => s.side === 'SELL');
  const buySignals = actionable.filter((s) => s.side === 'BUY');
  const scaleLabel = practiceMode ? 'تمرین ۶۶ میلیونی' : 'اصلی ۶۶ میلیاردی';
  const strategyPlainFa = describeStrategySimply(
    snapshot.strategy.id,
    snapshot.strategy.codeKey
  );
  const staleDataStatus = evaluateMarketDataFreshness(
    snapshot.latestDate,
    snapshot.latestJDate,
    referenceNow ?? new Date()
  );

  // 1. Blocked (missing real Gold data)
  if (snapshot.blockedByGuard) {
    return {
      actionType: 'SYNC_DATA',
      tone: 'rose',
      headlineFa: 'الان فقط نیاز است فایل‌های واقعی بازار را وارد کنید',
      marketMoodFa:
        'برنامه هنوز فایل قیمت طلا و نمادهای امروز را نگرفته است، به همین دلیل هیچ حدس یا عدد ساختگی نشان نمی‌دهد.',
      strategyPlainFa,
      bestActionNowFa:
        'اکنون روی دکمه «دریافت آخرین دیتابیس از تلگرام» بزنید یا فایل ZIP/CSV خودتان را بارگذاری کنید تا تصویر واقعی بازار روشن شود.',
      nextChecklistFa: [
        '۱) دکمه «دریافت آخرین دیتابیس از تلگرام» یا «انتخاب فایل ZIP» را بزنید.',
        '۲) مطمئن شوید وضعیت سلامت دیتا کنار عنوان صفحه سبز شود.',
        '۳) پس از سبز شدن، دوباره به همین باکس نگاه کنید تا تصمیم امروز را ببینید.',
      ],
      ctaLabelFa: 'دریافت آخرین دیتابیس از تلگرام',
      bubbleSymbolsCount: flaggedBubbleRows.length,
      leveragedLoadedCount,
      staleDataStatus,
    };
  }

  // Build plain market mood from real Gold breadth + USD / Fixed-Income context
  const breadth = snapshot.marketBreadthGoldPct;
  const fixedPct = snapshot.fixedIncomeYieldSummary.effectiveAnnualRatePct;
  const usdText = snapshot.usdMetadata?.freeMarketUsdToman
    ? ` (دلار آزاد ${Math.round(snapshot.usdMetadata.freeMarketUsdToman).toLocaleString('en-US')} تومان)`
    : '';

  let marketMoodFa = '';
  if (breadth <= 25) {
    marketMoodFa = `بازار سهام و صندوق‌ها الان نسبت به طلا خیلی افت‌کرده و در محدوده کفِ ارزانی قرار دارند (حدود ${breadth.toFixed(
      0
    )}٪ نمادها در کف طلا هستند${usdText}). این وضعیت معمولاً فرصت‌های خرید پله‌ای با ریسک کنترل‌شده ایجاد می‌کند.`;
  } else if (breadth >= 65) {
    marketMoodFa = `بازار الان رشد قابل‌توجهی نسبت به طلا کرده و بیشتر نمادها به محدوده‌های گران نزدیک شده‌اند (${breadth.toFixed(
      0
    )}٪ نمادها بالا هستند${usdText}). الان وقت خرید هیجانی نیست و بیشتر باید مراقب حفظ سود و پناهگاه طلا بود.`;
  } else {
    marketMoodFa = `بازار در وضعیت میانی و متعادل است (نه ریزش سنگین برای شکار جمعی، نه داغیِ قله؛ صندوق درآمد ثابت حدود ${fixedPct.toFixed(
      1
    )}٪ سود سالانه روزشمار می‌سازد${usdText}).`;
  }

  // 2. Priority alert: >15% bubble on leveraged ETFs while considering buy or monitoring
  if (flaggedBubbleRows.length > 0) {
    const bubbleNames = flaggedBubbleRows
      .map((r) => `${r.symbol} (+${r.navStatus.deviationPct.toFixed(1)}٪)`)
      .join('، ');
    return {
      actionType: 'WAIT_BUBBLE_ALERT',
      tone: 'rose',
      headlineFa: `هشدار حباب مثبت بالای ۱۵٪ در ${flaggedBubbleRows.length} صندوق اهرمی`,
      marketMoodFa,
      strategyPlainFa,
      bestActionNowFa: `الان قیمت تابلو در ${bubbleNames} بیش از ۱۵٪ گران‌تر از ارزش واقعی (NAV) معامله می‌شود. به هیچ وجه وارد خرید جدید اهرمی در این حباب نشوید و صبر کنید حباب تخلیه شود.`,
      nextChecklistFa: [
        '۱) از خرید صندوق‌های اهرمی دارای علامت قرمز حباب خودداری کنید.',
        '۲) در بخش «پنل شکارچی موج اهرمی» خط ۳۰ روزه و NAV جدید را چک کنید.',
        '۳) نقدتان را در درآمد ثابت و پارک طلا نگه دارید تا فرصت بدون حباب برسد.',
      ],
      ctaLabelFa: 'بررسی جدول صندوق‌های اهرمی',
      bubbleSymbolsCount: flaggedBubbleRows.length,
      leveragedLoadedCount,
      staleDataStatus,
    };
  }

  // 3. Pending brokerage settlement (T+1 / T+2)
  if (pendingSettlementsCount > 0) {
    return {
      actionType: 'COMPLETE_SETTLEMENT',
      tone: 'amber',
      headlineFa: `الان ${pendingSettlementsCount} فروش در صف تسویه کارگزاری دارید — دست نگه دارید`,
      marketMoodFa,
      strategyPlainFa,
      bestActionNowFa:
        'اکنون مناسب‌ترین کار این است که با پول آن فروش، خرید جدید نزنید تا پول در حساب کارگزاری آزاد شود و سپس دکمه «تکمیل تسویه T+1» را بزنید.',
      nextChecklistFa: [
        '۱) در کارگزاری چک کنید پول فروش آزاد شده یا هنوز بلوکه است.',
        '۲) پس از آزاد شدن، دکمه «تکمیل تسویه T+1» را در کارت ۴ کیف‌پول بزنید.',
        '۳) برنامه خودش ۵.۵٪ سود را در قلک می‌گذارد و پارک ۶۰/۴۰ طلا را پر می‌کند.',
      ],
      ctaLabelFa: 'تکمیل تسویه معلق T+1',
      bubbleSymbolsCount: 0,
      leveragedLoadedCount,
      staleDataStatus,
    };
  }

  // 4. Sell signals active
  if (sellSignals.length > 0) {
    const sellList = sellSignals.map((s) => s.symbol).join('، ');
    return {
      actionType: 'EXECUTE_SELL',
      tone: 'teal',
      headlineFa: `زمان ذخیره سود و فروش امن روی ${sellList} رسیده است`,
      marketMoodFa,
      strategyPlainFa,
      bestActionNowFa: `اقدام مناسب الان: برگه سفارش ${sellSignals[0].symbol} را باز کنید، تعداد و قیمت ریالی را کپی کنید و در کارگزاری فقط با حالت «قیمت مشخص (محدود)» بفروشید.`,
      nextChecklistFa: [
        `۱) در بخش «۱. سیگنال‌های فعال» روی برگه سفارش ${sellSignals[0].symbol} کلیک کنید.`,
        '۲) در کارگزاری سفارش فروش محدود بگذارید (هرگز گزینه قیمت بازار را نزنید).',
        '۳) بعد از معامله، عدد واقعی فیش را در برنامه ثبت کنید تا حساب سبد تراز بماند.',
      ],
      ctaLabelFa: `باز کردن برگه سفارش فروش ${sellSignals[0].symbol}`,
      bubbleSymbolsCount: 0,
      leveragedLoadedCount,
      staleDataStatus,
    };
  }

  // 5. Buy signals active
  if (buySignals.length > 0) {
    const top = buySignals[0];
    return {
      actionType: 'EXECUTE_BUY',
      tone: 'teal',
      headlineFa: `فرصت خرید مطمئن و پله‌ای روی ${top.symbol} فعال شده است`,
      marketMoodFa,
      strategyPlainFa,
      bestActionNowFa: `اقدام مناسب الان: اول NAV ابطال ${top.symbol} را از سایت TSETMC داخل برگه سفارش چک کنید؛ اگر حباب نداشت، پله اول را از موجودی درآمد ثابت (${formatScaledCapital(
        snapshot.portfolioBalance.fixedHunterCash
      )} تومان در حساب ${scaleLabel}) بخرید.`,
      nextChecklistFa: [
        `۱) از tsetmc.com عدد NAV ابطال ${top.symbol} را به ریال در برگه سفارش وارد کنید.`,
        '۲) با دکمه «کپی قیمت ریال»، سفارش خرید محدود بگذارید (نه قیمت بازار).',
        '۳) پس از پر شدن سفارش، دکمه سبز یا مشکی ثبت را بزنید تا در دفتر حساب ذخیره شود.',
      ],
      ctaLabelFa: `باز کردن برگه سفارش خرید ${top.symbol}`,
      bubbleSymbolsCount: 0,
      leveragedLoadedCount,
      staleDataStatus,
    };
  }

  // 6. Calm Hold (no trade needed today)
  return {
    actionType: 'HOLD_SAFE',
    tone: 'emerald',
    headlineFa: 'امروز هیچ خرید و فروشی لازم نیست — با خیال راحت در پناهگاه بمانید',
    marketMoodFa,
    strategyPlainFa,
    bestActionNowFa: `روی دیتای ${snapshot.latestJDate} بهترین اقدام همین «دست نزدن» است: سرمایه شما در ۶۰٪ صندوق طلا و ۴۰٪ درآمد ثابت (${formatScaledCapital(
      snapshot.portfolioBalance.fixedHunterCash
    )} تومان نقد شکار) هر روز بدون عجله سود می‌سازد.`,
    nextChecklistFa: [
      '۱) نیازی نیست امروز سفارشی در کارگزاری ثبت کنید.',
      '۲) اگر درباره قیمت یا خط ۳۰ روزه صندوق‌های اهرمی کنجکاوید، بخش رصد اهرمی پایین را ببینید.',
      '۳) پایان وقت بازار، دوباره دکمه تلگرام یا آپلود ZIP را بزنید تا دیتای جدید چک شود.',
    ],
    ctaLabelFa: 'باز کردن راهنمای کامل‌تر دفتر سفارش',
    bubbleSymbolsCount: 0,
    leveragedLoadedCount,
    staleDataStatus,
  };
}
