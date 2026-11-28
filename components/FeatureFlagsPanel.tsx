'use client';

import React from 'react';
import { DEFAULT_FEATURE_FLAGS, FeatureFlags } from '@/lib/quant/types';
import { Play, RotateCcw } from 'lucide-react';

interface FeatureFlagsPanelProps {
  flags: FeatureFlags;
  onChange: (next: FeatureFlags) => void;
  onRunBacktest: () => void;
  isRunning: boolean;
}

interface FlagMeta {
  key: keyof FeatureFlags;
  codeName: string;
  labelFa: string;
  descriptionFa: string;
  group: 'strategy' | 'iran' | 'audit';
  locked?: boolean;
  alwaysRecommended?: boolean;
}

const FLAG_ITEMS: FlagMeta[] = [
  {
    key: 'USE_V28_1_HYBRID_KISS',
    codeName: 'V28.1_HYBRID_KISS_GOLD_BASE',
    labelFa: 'حالت V28.1: هیبرید برنده (پارک ۶۰/۴۰ + هسته KISS + ۱۰۰٪ ETF)',
    descriptionFa:
      'پارک نقدینگی ۶۰٪ طلا + ۴۰٪ ETF درآمد ثابت واقعی، حذف استاپ تنگ ۸٪، ورود ۳ پله‌ای + خروج صدک ۷۵/۸۵٪ و ضد رسوب KISS، اولویت ۱۰۰٪ ETF بخشی از ۱۴۰۲+ و ماشه <28% + R_t > SMA_20',
    group: 'strategy',
  },
  {
    key: 'USE_LEVERAGED_WAVE_SNIPER',
    codeName: 'USE_LEVERAGED_WAVE_SNIPER',
    labelFa: 'شکارچی موج سالانه صندوق‌های اهرمی (اهرم، شتاب، موج، توان، جهش، بیدار)',
    descriptionFa:
      'ورود صرفاً وقتی پهنای صدک طلای کل بازار < ۲۵٪، افت اهرمی از سقف ≥ ۳۰٪ و برگشت R_t > SMA_20 و VWMA_20 باشد (سقف ۲۵٪ لشکر شکار، سیو سود ۷۰/۸۰٪ و استاپ سریع ۱۰٪)',
    group: 'strategy',
  },
  {
    key: 'USE_RELATIVE_GOLD_ROTATION',
    codeName: 'V28_RELATIVE_GOLD_ROTATION',
    labelFa: 'حالت V28: چرخش نسبی با مبنای طلا (Z-Score)',
    descriptionFa:
      'پارک نقدینگی در ۶۰٪ طلا + ۴۰٪ ETF درآمد ثابت واقعی، چرخش روی Z-Score(250D) ≤ -1.2، اولویت ۱.۵x ETF بخشی، ۲ پله (+10D) و حدضرر نسبی ۸٪',
    group: 'strategy',
  },
  {
    key: 'KISS_CORE_ONLY',
    codeName: 'KISS_CORE_ONLY',
    labelFa: 'فقط هسته ۴ قانونی (KISS)',
    descriptionFa:
      'خاموش کردن تمام لایه‌های پیچیده (هاوکس، آولاندا، ۴همبستگی، هیتمپ، زعفران) برای تست اصالت',
    group: 'strategy',
  },
  {
    key: 'Microstructure_Hawkes_AS',
    codeName: 'Microstructure_Hawkes_AS',
    labelFa: 'ریزساختار TSETMC + هاوکس + آولاندا',
    descriptionFa:
      'حجم مبنا α_t، شکاف پایانی، OBI_5Tick، شدت هاوکس، نوسان صف قفل و قیمت رزرو AS',
    group: 'strategy',
  },
  {
    key: 'IOFI_Radar',
    codeName: 'IOFI_Radar',
    labelFa: 'رادار جریان نقدینگی حقوقی (IOFI)',
    descriptionFa: 'جاروی کف (≥+0.16) و شناسایی تله سقف حقوقی (≤-0.18 با Apathy ≥ 1.4x)',
    group: 'strategy',
  },
  {
    key: 'FourCorr_Suite',
    codeName: '4Corr_Suite',
    labelFa: 'مجموعه ۴ همبستگی',
    descriptionFa:
      'همبستگی متقاطع وقفه‌دار ۸–۲۲ روزه برای Optimal_Lag_Days، جزئی (حذف طلا)، اسپیرمن و پیرسون',
    group: 'strategy',
  },
  {
    key: 'Macro_3Phase',
    codeName: 'Macro_3Phase',
    labelFa: 'فیلتر ۳ فازی ماکرو',
    descriptionFa: 'پایش نرخ گاز خوراک پتروشیمی، کرک‌اسپرد پالایشی و دلار توافقی پیوسته',
    group: 'strategy',
  },
  {
    key: 'Seasonal_Heatmap',
    codeName: 'Seasonal_Heatmap',
    labelFa: 'هیتمپ فصلی سال‌های قبل',
    descriptionFa: 'ضریب وزن‌دهی 1.25x / 0.55x صرفاً با حداقل ۳ سال سابقه تاریخی قبلی',
    group: 'strategy',
  },
  {
    key: 'Saffron_Module',
    codeName: 'Saffron_Module',
    labelFa: 'ماژول کالایی زعفران',
    descriptionFa: 'قفل پاییزه زعفران، ورود زیر صدک ۳۶٪ طلا و خروج بهمن–تیر با سود ≥۱۵٪',
    group: 'strategy',
  },
  {
    key: 'Twin_Swap',
    codeName: 'Twin_Swap',
    labelFa: 'آربیتراژ Twin Swap',
    descriptionFa: 'جایگزینی سهام با ETF بخشی هم‌خانواده صرفاً پس از تاریخ واقعی عرضه صندوق',
    group: 'strategy',
  },
  {
    key: 'Pre_Majma_Exit',
    codeName: 'Pre_Majma_Exit',
    labelFa: 'خروج پیش از مجمع (۱۰D)',
    descriptionFa: 'خروج در سود ≥ ۵٪ یا صدک طلا > ۴۰٪؛ در غیر این صورت وصول DPS',
    group: 'strategy',
  },
  {
    key: 'Anti_Zombie_185D',
    codeName: 'Anti_Zombie_185D',
    labelFa: 'ضد رسوب Anti-Zombie 185D',
    descriptionFa: 'خروج از نماد راکد بالای ۱۸۵ روز زیر VWMA_20 با بازده < ۶۵٪ اخزا + ۱۵ روز کولداون',
    group: 'strategy',
  },
  {
    key: 'Safe_Skim',
    codeName: 'Safe_Skim',
    labelFa: 'تزریق قلک مستمری (۵.۵٪)',
    descriptionFa: 'انتقال ۵.۵٪ از سود خالص معاملات برنده به قلک مستمری تعدیل‌شده با تورم',
    group: 'strategy',
  },
  // Iran Market Intelligence, Barbell & V30 Flags (Toggleable for A/B backtesting)
  {
    key: 'USE_V30_ZONE_THERMOMETER',
    codeName: 'USE_V30_ZONE_THERMOMETER',
    labelFa: 'موتور بنکدار آنلاین V30 (دماسنج ۰ تا ۱۰۰ + ۵ خوشه رفتاری + اتاق اخزا)',
    descriptionFa:
      'فعال‌سازی معماری تمیز V30 به جای V28/V27: شکار بازه کف (<۳۰) و سقف (>۷۵) با ۴۵٪ ارزش دلاری + ۳۵٪ حقیقی/حقوقی OWN + ۲۰٪ حباب، ورود/خروج ۳ پله‌ای، قفل خودکار مجمع، گارد ظرفیت ADTV 10% و نسبت شارپ واقعی منهای اخزا',
    group: 'iran',
  },
  {
    key: 'USE_BARBELL_80_20_GOLD',
    codeName: 'USE_BARBELL_80_20_GOLD',
    labelFa: 'دمبل تورمی ۸۰/۲۰ طلا / درآمد ثابت (ساختار پیشنهادی V28.2)',
    descriptionFa:
      'تغییر پایه پارک لشکر از ۶۰/۴۰ به ۸۰٪ طلای کم‌حباب + ۲۰٪ درآمد ثابت تجمیعی، با اجازه چرخش مستقیم از پارک طلا به ETFهای بخشی/اهرمی ارزان (با حفظ کف ایمنی ۲۵٪ طلا) و بازگشت سود به طلا',
    group: 'iran',
    alwaysRecommended: true,
  },
  {
    key: 'USE_GOLD_NAV_BUBBLE_GUARD',
    codeName: 'USE_GOLD_NAV_BUBBLE_GUARD',
    labelFa: 'حباب‌سنج NAV طلا + اولویت طلای شمش‌محور (کهربا/عیار، بدون فرار به ریال)',
    descriptionFa:
      'در بک‌تست: نگهداری سبد طلای شمش‌محور کم‌حباب (کهربا/عیار به جای صندوق‌های سکه‌محور طلا/لوتوس) بدون چرخش مکرر کارمزدسوز؛ در معاملات زنده: حباب‌سنج دقیق قیمت به NAV برای هدایت خرید جدید به کم‌حباب‌ترین صندوق طلا',
    group: 'iran',
    alwaysRecommended: true,
  },
  {
    key: 'USE_LEVERAGED_BUBBLE_GUARD',
    codeName: 'USE_LEVERAGED_BUBBLE_GUARD',
    labelFa: 'گارد سخت حباب +۴٪ صندوق‌های اهرمی (اهرم، شتاب، موج...)',
    descriptionFa:
      'مسدودسازی ورود به واحد ممتاز اهرمی هنگام حباب بالای +۴٪ (تابلو/صف خرید) یا تعقیب هیجانی میان‌رالی؛ همراه با ماشه ریزش حقیقی نسبت به طلا (Gold-Adjusted Drawdown)',
    group: 'iran',
    alwaysRecommended: true,
  },
  {
    key: 'USE_QUEUE_AND_BAND_GUARD',
    codeName: 'USE_QUEUE_AND_BAND_GUARD',
    labelFa: 'گارد بحران دامنه نوسان محدود (±۱٪/±۳٪) و قفل صف TSETMC',
    descriptionFa:
      'تشخیص روزهای بحرانی محدودیت دامنه نوسان سازمان بورس و قفل صف سراسری بازار و مسدودسازی خرید جدید در روزهای بی‌نقدشوندگی',
    group: 'iran',
    alwaysRecommended: true,
  },
  {
    key: 'USE_FX_GAP_TRAP_FILTER',
    codeName: 'USE_FX_GAP_TRAP_FILTER',
    labelFa: 'فیلتر ضد تله ارزندگی شکاف دلار آزاد و توافقی (نیما)',
    descriptionFa:
      'کاهش حجم پله ورود به ۶۵٪ و الزام مومنتوم قوی‌تر هنگام شکاف ارزی ≥ ۴۰٪ رو به افزایش؛ و تقویت امتیاز ورود هنگام همگرایی دلار توافقی با آزاد',
    group: 'iran',
    alwaysRecommended: true,
  },
  {
    key: 'USE_AKHZA_DYNAMIC_6040',
    codeName: 'USE_AKHZA_DYNAMIC_6040',
    labelFa: 'قطب‌نمای نرخ حقیقی اخزا (اخزا منهای تورم — ضد توهم ریالی)',
    descriptionFa:
      'تعدیل وزن صرفاً با نرخ بهره حقیقی (اخزا − تورم CPI): فقط در نرخ حقیقی مثبت ≥ +۲٪ سهم درآمد ثابت زیاد می‌شود؛ در نرخ حقیقی عمیقاً منفی (≤ -۵٪) هرگز از طلا به ریال خارج نمی‌شود',
    group: 'iran',
    alwaysRecommended: true,
  },
  {
    key: 'USE_MARKET_FLOW_5D_CONFIRM',
    codeName: 'USE_MARKET_FLOW_5D_CONFIRM',
    labelFa: 'تاییدیه روند ۵ روزه نقدینگی بازار و جریان پول حقیقی',
    descriptionFa:
      'مسدودسازی ورود جدید در خشکسالی شدید ارزش معاملات (۵D/۲۰D < ۰.۶۵) و الزام سلامت نقدینگی ۵ روزه (≥ ۰.۷۵) و عدم خروج شدید حقیقی برای شکار موج اهرمی',
    group: 'iran',
    alwaysRecommended: true,
  },
  // Audit & Stress Flags
  {
    key: 'ONLY_REAL_UPLOADED_DATA',
    codeName: 'ONLY_REAL_UPLOADED_DATA',
    labelFa: 'فقط دیتای واقعی آپلودشده (بدون شبیه‌سازی)',
    descriptionFa:
      'مسدودسازی کامل دیتای مصنوعی و mulberry32؛ حذف نمادهای بدون CSV و توقف در صورت نبود شاخص طلا',
    group: 'audit',
    locked: true,
    alwaysRecommended: true,
  },
  {
    key: 'EXCLUDE_1399_RALLY',
    codeName: 'EXCLUDE_1399_RALLY',
    labelFa: 'حذف رالی ۱۳۹۹ (شروع از ۱۴۰۰ — پیش‌فرض روشن)',
    descriptionFa:
      'شروع بکتست از فروردین ۱۴۰۰ تا ۱۴۰۵ برای آزمون واقعی و بدون سوگیری بدون جهش تاریخی سال ۱۳۹۹',
    group: 'audit',
    alwaysRecommended: true,
  },
  {
    key: 'STRICT_T_PLUS_1',
    codeName: 'STRICT_T_PLUS_1',
    labelFa: 'اجرای سخت‌گیرانه T+1',
    descriptionFa: 'اجبار اجرای سیگنال روز t روی قیمت بازگشایی و عمق بازار روز t+1 بدون نگاه به آینده',
    group: 'audit',
    alwaysRecommended: true,
  },
  {
    key: 'STRICT_DPS_120D_CASH_LOCK',
    codeName: 'STRICT_DPS_120D_CASH_LOCK',
    labelFa: 'قفل ۱۲۰ روزه سود نقدی مجمع',
    descriptionFa: 'جلوگیری از ترکیب مجدد زودهنگام DPS تا واریز واقعی پس از ۱۲۰ روز کاری',
    group: 'audit',
    alwaysRecommended: true,
  },
  {
    key: 'USE_FIXED_INCOME_ETF',
    codeName: 'USE_FIXED_INCOME_ETF',
    labelFa: 'ETF درآمد ثابت (مبنای ۳۶۵ روزه)',
    descriptionFa: 'محاسبه سود روزشمار ۳۶۵ روز تقویمی (last_accrual_date) روی free_cash و ذخیره پلکانی',
    group: 'audit',
    alwaysRecommended: true,
  },
  {
    key: 'PORTFOLIO_KILLSWITCH',
    codeName: 'PORTFOLIO_KILLSWITCH',
    labelFa: 'ترمز اضطراری سبد (Killswitch)',
    descriptionFa: 'توقف خرید جدید هنگام افت سبد > ۱۸٪ یا قفل‌شدگی شدید نقدشوندگی بازار',
    group: 'audit',
    alwaysRecommended: true,
  },
  {
    key: 'APPLES_TO_APPLES_GOLD',
    codeName: 'APPLES_TO_APPLES_GOLD',
    labelFa: 'مقایسه هم‌تراز طلا و CPI',
    descriptionFa: 'کسر مستمری ماهانه تعدیل‌شده از بنچمارک طلای ۶۶B و محاسبه قدرت خرید واقعی',
    group: 'audit',
    alwaysRecommended: true,
  },
  {
    key: 'PARAM_SENSITIVITY_10PCT',
    codeName: 'PARAM_SENSITIVITY_10PCT',
    labelFa: 'آزمون حساسیت ±۱۰٪ پارامترها',
    descriptionFa: 'تست خودکار تغییر ±۱۰٪ آستانه‌ها برای سنجش Overfitting و پایداری استراتژی',
    group: 'audit',
  },
  {
    key: 'STRESS_PESSIMISTIC_3PCT_RT',
    codeName: 'STRESS_PESSIMISTIC_3PCT_RT',
    labelFa: 'استرس‌تست بدبینانه ۳٪ رفت‌وبرگشت (۱.۵٪ هر سر)',
    descriptionFa:
      'کسر قطعی ۱.۵٪ در ورود و ۱.۵٪ در خروج (کارمزد سوییچ طلا/ثابت، لغزش ۱۰B، حباب عیار و تاخیر دستی) + اجبار سود موردانتظار تا سقف کانال طلا ≥ ۹٪',
    group: 'audit',
  },
  {
    key: 'STRESS_BRUTAL_5PCT_RT',
    codeName: 'STRESS_BRUTAL_5PCT_RT',
    labelFa: 'استرس‌تست بی‌رحمانه ۵٪ رفت‌وبرگشت (۲.۵٪ هر سر)',
    descriptionFa:
      'کسر قطعی ۲.۵٪ در ورود و ۲.۵٪ در خروج (۵٪ رفت‌وبرگشت) + فیلتر ورود سخت‌گیرانه سود موردانتظار تا سقف کانال طلا ≥ ۱۵٪',
    group: 'audit',
  },
  {
    key: 'USE_MARKOWITZ_AUTO_REBALANCE',
    codeName: 'USE_MARKOWITZ_AUTO_REBALANCE',
    labelFa: 'تخصیص وزن خودکار مارکویتز (Markowitz Auto-Rebalance)',
    descriptionFa:
      'بازتوزیع دوره‌ای (هر ۲۰ روز کاری) وزن دارایی‌های سبد بر اساس بهینه‌ساز کلاسیک میانگین-واریانس (حداکثر شارپ با کوواریانس منقبض) با کسر کامل کارمزد و لغزش واقعی',
    group: 'strategy',
  },
  {
    key: 'USE_ADTV_SLIPPAGE_GUARD',
    codeName: 'USE_ADTV_SLIPPAGE_GUARD',
    labelFa: 'گارد هشدار لغزش حجم روزانه (ADTV 10% Guard)',
    descriptionFa:
      'محدودسازی هر خرید روزانه به حداکثر ۱۰٪ میانگین حجم معاملات ۲۰ روزه (ADTV) و شکستن خودکار مازاد سفارش به روزهای بعدی جهت جلوگیری از لغزش قیمت',
    group: 'audit',
  },
];

export default function FeatureFlagsPanel({
  flags,
  onChange,
  onRunBacktest,
  isRunning,
}: FeatureFlagsPanelProps) {
  const toggleFlag = (key: keyof FeatureFlags, locked?: boolean) => {
    if (locked) return;
    const nextVal = !flags[key];
    const next: FeatureFlags = { ...flags, [key]: nextVal };
    if (key === 'STRESS_PESSIMISTIC_3PCT_RT' && nextVal) {
      next.STRESS_BRUTAL_5PCT_RT = false;
    } else if (key === 'STRESS_BRUTAL_5PCT_RT' && nextVal) {
      next.STRESS_PESSIMISTIC_3PCT_RT = false;
    } else if (key === 'USE_V28_1_HYBRID_KISS' && nextVal) {
      next.USE_RELATIVE_GOLD_ROTATION = false;
      next.USE_V30_ZONE_THERMOMETER = false;
    } else if (key === 'USE_RELATIVE_GOLD_ROTATION' && nextVal) {
      next.USE_V28_1_HYBRID_KISS = false;
      next.USE_V30_ZONE_THERMOMETER = false;
    } else if (key === 'USE_V30_ZONE_THERMOMETER' && nextVal) {
      next.USE_V28_1_HYBRID_KISS = false;
      next.USE_RELATIVE_GOLD_ROTATION = false;
    }
    onChange(next);
  };

  const strategyFlags = FLAG_ITEMS.filter((f) => f.group === 'strategy');
  const iranFlags = FLAG_ITEMS.filter((f) => f.group === 'iran');
  const auditFlags = FLAG_ITEMS.filter((f) => f.group === 'audit');

  const activeIranCount = iranFlags.filter((f) => flags[f.key]).length;

  return (
    <div className="space-y-6">
      {/* Preset Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="preset-v30-thermometer"
            onClick={() =>
              onChange({
                ...DEFAULT_FEATURE_FLAGS,
                USE_V30_ZONE_THERMOMETER: true,
                USE_V28_1_HYBRID_KISS: false,
                USE_RELATIVE_GOLD_ROTATION: false,
                USE_FIXED_INCOME_ETF: true,
                STRICT_T_PLUS_1: true,
                EXCLUDE_1399_RALLY: true,
                STRESS_PESSIMISTIC_3PCT_RT: false,
                STRESS_BRUTAL_5PCT_RT: false,
              })
            }
            className="px-3 py-2 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            بنکدار آنلاین V30: دماسنج کف‌وسقف + ۵ خوشه + اتاق اخزا
          </button>
          <button
            type="button"
            data-testid="preset-v282-barbell"
            onClick={() =>
              onChange({
                ...DEFAULT_FEATURE_FLAGS,
                USE_V28_1_HYBRID_KISS: true,
                USE_RELATIVE_GOLD_ROTATION: false,
                KISS_CORE_ONLY: true,
                USE_FIXED_INCOME_ETF: true,
                USE_BARBELL_80_20_GOLD: true,
                USE_LEVERAGED_WAVE_SNIPER: false,
                EXCLUDE_1399_RALLY: true,
                STRESS_PESSIMISTIC_3PCT_RT: false,
                STRESS_BRUTAL_5PCT_RT: false,
              })
            }
            className="px-3 py-2 text-xs font-semibold bg-teal-700 hover:bg-teal-800 text-white rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            پیشنهاد V28.2: دمبل ۸۰/۲۰ + حباب‌سنج + اخزا حقیقی
          </button>
          <button
            type="button"
            data-testid="preset-v282-barbell-lev"
            onClick={() =>
              onChange({
                ...DEFAULT_FEATURE_FLAGS,
                USE_V28_1_HYBRID_KISS: true,
                USE_RELATIVE_GOLD_ROTATION: false,
                KISS_CORE_ONLY: true,
                USE_FIXED_INCOME_ETF: true,
                USE_BARBELL_80_20_GOLD: true,
                USE_LEVERAGED_WAVE_SNIPER: true,
                EXCLUDE_1399_RALLY: true,
                STRESS_PESSIMISTIC_3PCT_RT: false,
                STRESS_BRUTAL_5PCT_RT: false,
              })
            }
            className="px-3 py-2 text-xs font-semibold bg-sky-700 hover:bg-sky-800 text-white rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            V28.2 دمبل ۸۰/۲۰ + اهرمی طلا-محور
          </button>
          <button
            type="button"
            data-testid="preset-v281-recommended"
            onClick={() =>
              onChange({
                ...DEFAULT_FEATURE_FLAGS,
                USE_V28_1_HYBRID_KISS: true,
                USE_RELATIVE_GOLD_ROTATION: false,
                KISS_CORE_ONLY: true,
                USE_FIXED_INCOME_ETF: true,
                USE_BARBELL_80_20_GOLD: false,
                EXCLUDE_1399_RALLY: true,
                STRESS_PESSIMISTIC_3PCT_RT: false,
                STRESS_BRUTAL_5PCT_RT: false,
              })
            }
            className="px-3 py-2 text-xs font-semibold bg-slate-800 hover:bg-slate-900 text-white rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            V28.1 کلاسیک (۶۰/۴۰ + گاردهای ایران)
          </button>
          <button
            type="button"
            data-testid="preset-v281-markowitz-adtv"
            onClick={() =>
              onChange({
                ...DEFAULT_FEATURE_FLAGS,
                USE_V28_1_HYBRID_KISS: true,
                USE_RELATIVE_GOLD_ROTATION: false,
                KISS_CORE_ONLY: true,
                USE_FIXED_INCOME_ETF: true,
                EXCLUDE_1399_RALLY: true,
                USE_MARKOWITZ_AUTO_REBALANCE: true,
                USE_ADTV_SLIPPAGE_GUARD: true,
                STRESS_PESSIMISTIC_3PCT_RT: false,
                STRESS_BRUTAL_5PCT_RT: false,
              })
            }
            className="px-3 py-2 text-xs font-semibold bg-indigo-700 hover:bg-indigo-800 text-white rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            V28.1 + مارکویتز + گارد ADTV
          </button>
          <button
            type="button"
            data-testid="preset-v281-no-iran-guards"
            onClick={() =>
              onChange({
                ...DEFAULT_FEATURE_FLAGS,
                USE_V28_1_HYBRID_KISS: true,
                USE_RELATIVE_GOLD_ROTATION: false,
                KISS_CORE_ONLY: true,
                EXCLUDE_1399_RALLY: true,
                USE_GOLD_NAV_BUBBLE_GUARD: false,
                USE_LEVERAGED_BUBBLE_GUARD: false,
                USE_QUEUE_AND_BAND_GUARD: false,
                USE_FX_GAP_TRAP_FILTER: false,
                USE_AKHZA_DYNAMIC_6040: false,
                USE_MARKET_FLOW_5D_CONFIRM: false,
              })
            }
            className="px-3 py-2 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            آزمون V28.1 بدون گاردهای ایران
          </button>
          <button
            type="button"
            data-testid="preset-include-1399"
            onClick={() =>
              onChange({
                ...flags,
                EXCLUDE_1399_RALLY: false,
              })
            }
            className="px-3 py-2 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            آزمون شامل سال ۱۳۹۹
          </button>
          <button
            type="button"
            onClick={() =>
              onChange({
                ...DEFAULT_FEATURE_FLAGS,
                USE_V28_1_HYBRID_KISS: true,
                USE_RELATIVE_GOLD_ROTATION: false,
                KISS_CORE_ONLY: true,
                USE_FIXED_INCOME_ETF: true,
                EXCLUDE_1399_RALLY: true,
                STRESS_PESSIMISTIC_3PCT_RT: true,
                STRESS_BRUTAL_5PCT_RT: false,
              })
            }
            className="px-3 py-2 text-xs font-medium bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            استرس‌تست V28.1 (۳٪ RT)
          </button>
          <button
            type="button"
            onClick={() =>
              onChange({
                ...DEFAULT_FEATURE_FLAGS,
                USE_V28_1_HYBRID_KISS: true,
                USE_RELATIVE_GOLD_ROTATION: false,
                KISS_CORE_ONLY: true,
                USE_FIXED_INCOME_ETF: true,
                EXCLUDE_1399_RALLY: true,
                STRESS_PESSIMISTIC_3PCT_RT: false,
                STRESS_BRUTAL_5PCT_RT: true,
              })
            }
            className="px-3 py-2 text-xs font-medium bg-rose-50 hover:bg-rose-100 text-rose-900 border border-rose-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            استرس‌تست V28.1 (۵٪ RT)
          </button>
          <button
            type="button"
            onClick={() => onChange({ ...DEFAULT_FEATURE_FLAGS })}
            className="px-3 py-2 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            تنظیمات کامل V27
          </button>
        </div>

        <button
          type="button"
          data-testid="run-backtest-with-flags-btn"
          onClick={onRunBacktest}
          disabled={isRunning}
          className="px-5 py-2.5 text-sm font-medium bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-2"
        >
          <Play className="w-4 h-4" />
          {isRunning ? 'در حال محاسبه بکتست...' : 'اجرای بکتست با تیک‌های فعلی'}
        </button>
      </div>

      {/* Iran Market Intelligence Flags Section (6 Dedicated Toggles, ON by default) */}
      <section
        data-testid="iran-intel-flags-section"
        className="bg-white border border-slate-200 rounded-xl p-5"
      >
        <div className="pb-3 mb-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              تیک‌های هوشمند بازار ایران و دمبل ۸۰/۲۰ (حباب‌سنج طلا/اهرم، صف/دامنه، شکاف ارزی، اخزا حقیقی و نقدینگی ۵ روزه)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              تمامی {iranFlags.length} تیک بومی به‌صورت علّی (بدون نگاه به آینده) روی بک‌تست اعمال می‌شوند — می‌توانید دمبل ۸۰/۲۰ و هر کدام از گاردها را برای مقایسه A/B خاموش و روشن کنید.
            </p>
          </div>
          <div className="flex items-center gap-3 text-xs">
            <span className="font-mono tabular-nums font-semibold text-teal-800">
              {activeIranCount} از {iranFlags.length} فعال
            </span>
            <button
              type="button"
              onClick={() => {
                const enableAll = activeIranCount < iranFlags.length;
                onChange({
                  ...flags,
                  USE_BARBELL_80_20_GOLD: enableAll,
                  USE_GOLD_NAV_BUBBLE_GUARD: enableAll,
                  USE_LEVERAGED_BUBBLE_GUARD: enableAll,
                  USE_QUEUE_AND_BAND_GUARD: enableAll,
                  USE_FX_GAP_TRAP_FILTER: enableAll,
                  USE_AKHZA_DYNAMIC_6040: enableAll,
                  USE_MARKET_FLOW_5D_CONFIRM: enableAll,
                });
              }}
              className="text-xs font-medium text-teal-700 hover:text-teal-900 underline underline-offset-4 whitespace-nowrap"
            >
              {activeIranCount < iranFlags.length ? `روشن کردن همه ${iranFlags.length} تیک` : `خاموش کردن همه ${iranFlags.length} تیک`}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {iranFlags.map((item) => {
            const checked = Boolean(flags[item.key]);
            return (
              <label
                key={item.key}
                data-testid={`flag-card-${item.key}`}
                className={`flex items-start gap-3 p-3.5 rounded-lg border cursor-pointer transition-colors ${
                  checked
                    ? 'bg-teal-50/40 border-teal-200'
                    : 'bg-white border-slate-200 hover:bg-slate-50'
                }`}
              >
                <input
                  type="checkbox"
                  data-testid={`flag-checkbox-${item.key}`}
                  checked={checked}
                  onChange={() => toggleFlag(item.key)}
                  className="mt-1 h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600 shrink-0"
                />
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span>{item.labelFa}</span>
                    {item.alwaysRecommended && (
                      <span className="text-[11px] font-medium text-teal-700">
                        · پیش‌فرض روشن
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 mt-0.5 truncate" dir="ltr">
                    {item.codeName}
                  </div>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                    {item.descriptionFa}
                  </p>
                </div>
              </label>
            );
          })}
        </div>
      </section>

      {/* Strategy Modules Section */}
      <section className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="pb-3 mb-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              تیک‌های ماژول‌های استراتژی (معادل ipywidgets Feature Flags)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              قطع و وصل آنی لایه‌های ۷گانه ورود، آربیتراژ و خروج ۵گانه — مقداردهی مستقیم به موتور بکتست و کد Colab
            </p>
          </div>
          <div className="flex items-center gap-3 text-xs">
            {flags.USE_V28_1_HYBRID_KISS && (
              <span className="font-semibold text-teal-800 whitespace-nowrap">
                حالت V28.1 (هیبرید برنده) فعال است
              </span>
            )}
            {flags.USE_RELATIVE_GOLD_ROTATION && !flags.USE_V28_1_HYBRID_KISS && (
              <span className="font-semibold text-teal-800 whitespace-nowrap">
                حالت V28 چرخش طلا فعال است
              </span>
            )}
            {flags.KISS_CORE_ONLY && (
              <span className="font-semibold text-amber-800 whitespace-nowrap">
                · KISS_CORE_ONLY
              </span>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {strategyFlags.map((item) => {
            const checked = Boolean(flags[item.key]);
            const overriddenByKiss =
              (flags.KISS_CORE_ONLY &&
                [
                  'Microstructure_Hawkes_AS',
                  'FourCorr_Suite',
                  'Macro_3Phase',
                  'Seasonal_Heatmap',
                  'Saffron_Module',
                  'Twin_Swap',
                ].includes(item.key)) ||
              (flags.USE_V28_1_HYBRID_KISS &&
                [
                  'USE_RELATIVE_GOLD_ROTATION',
                  'IOFI_Radar',
                  'Microstructure_Hawkes_AS',
                  'FourCorr_Suite',
                  'Macro_3Phase',
                  'Seasonal_Heatmap',
                  'Twin_Swap',
                ].includes(item.key)) ||
              (flags.USE_RELATIVE_GOLD_ROTATION &&
                !flags.USE_V28_1_HYBRID_KISS &&
                [
                  'IOFI_Radar',
                  'Microstructure_Hawkes_AS',
                  'FourCorr_Suite',
                  'Macro_3Phase',
                  'Seasonal_Heatmap',
                ].includes(item.key));

            return (
              <label
                key={item.key}
                className={`flex items-start gap-3 p-3.5 rounded-lg border cursor-pointer transition-colors ${
                  overriddenByKiss
                    ? 'bg-slate-50 border-slate-200 opacity-60'
                    : checked
                    ? 'bg-teal-50/40 border-teal-200'
                    : 'bg-white border-slate-200 hover:bg-slate-50'
                }`}
              >
                <input
                  type="checkbox"
                  data-testid={`flag-checkbox-${item.key}`}
                  checked={checked}
                  onChange={() => toggleFlag(item.key)}
                  className="mt-1 h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600 shrink-0"
                />
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900">
                    {item.labelFa}
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 mt-0.5 truncate" dir="ltr">
                    {item.codeName}
                  </div>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                    {item.descriptionFa}
                  </p>
                </div>
              </label>
            );
          })}
        </div>
      </section>

      {/* Audit & Anti-Bug Switches */}
      <section
        data-testid="audit-flags-section"
        className="bg-white border border-slate-200 rounded-xl p-5"
      >
        <div className="pb-3 mb-4 border-b border-slate-100">
          <h3 className="text-base font-semibold text-slate-900">
            تیک‌های ضد باگ ممیزی و استرس‌تست حیاتی
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            تیک‌های کلیدی از جمله حذف رالی ۱۳۹۹ (EXCLUDE_1399_RALLY)، اجرای T+1، قفل ۱۲۰ روزه DPS، سود ۳۶۵ روزه و Killswitch به‌طور پیش‌فرض همیشه روشن هستند.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {auditFlags.map((item) => {
            const checked = Boolean(flags[item.key]);
            return (
              <label
                key={item.key}
                className={`flex items-start gap-3 p-3.5 rounded-lg border transition-colors ${
                  item.locked ? 'cursor-not-allowed bg-teal-50/40 border-teal-200' : 'cursor-pointer'
                } ${
                  !item.locked && checked
                    ? 'bg-slate-900/5 border-slate-400'
                    : !item.locked
                    ? 'bg-white border-slate-200 hover:bg-slate-50'
                    : ''
                }`}
              >
                <input
                  type="checkbox"
                  data-testid={`flag-checkbox-${item.key}`}
                  checked={checked}
                  disabled={item.locked}
                  onChange={() => toggleFlag(item.key, item.locked)}
                  className="mt-1 h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-slate-700 shrink-0"
                />
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span>{item.labelFa}</span>
                    {item.locked ? (
                      <span className="text-[11px] font-medium text-teal-800">
                        · قفل‌شده
                      </span>
                    ) : item.alwaysRecommended ? (
                      <span className="text-[11px] font-medium text-amber-800">
                        · ضروری (پیش‌فرض روشن)
                      </span>
                    ) : null}
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 mt-0.5 truncate" dir="ltr">
                    {item.codeName}
                  </div>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                    {item.descriptionFa}
                  </p>
                </div>
              </label>
            );
          })}
        </div>
      </section>
    </div>
  );
}
