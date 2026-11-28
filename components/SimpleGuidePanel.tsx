'use client';

import React from 'react';
import {
  BookOpen,
  ChevronDown,
  ChevronUp,
  HelpCircle,
  Wallet,
  CheckCircle2,
  FileText,
} from 'lucide-react';
import {
  LiveCommandSnapshot,
  LiveSignalItem,
} from '@/lib/quant/liveSignalEngine';
import { formatScaledCapital, tomanToRial } from '@/lib/quant/persianFormat';
import { VaultState } from '@/lib/quant/types';

interface SimpleGuidePanelProps {
  snapshot: LiveCommandSnapshot;
  vault: VaultState;
  practiceMode: boolean;
  pendingSettlementsCount: number;
  selectedSignal?: LiveSignalItem | null;
  open: boolean;
  onToggleOpen: () => void;
  embedded?: boolean;
}

export default function SimpleGuidePanel({
  snapshot,
  vault,
  practiceMode,
  pendingSettlementsCount,
  selectedSignal,
  open,
  onToggleOpen,
  embedded = false,
}: SimpleGuidePanelProps) {
  const pb = snapshot.portfolioBalance;
  const actionableSignals = snapshot.signals.filter((s) => s.actionable);
  const sellSignals = actionableSignals.filter((s) => s.side === 'SELL');
  const buySignals = actionableSignals.filter((s) => s.side === 'BUY');

  // Dynamic plain-Persian step-by-step action guidance built strictly from real state
  let currentSituationTitle = '';
  let currentStep1 = '';
  let currentStep2 = '';
  let currentStep3 = '';

  if (snapshot.blockedByGuard) {
    currentSituationTitle =
      'برنامه هنوز فایل واقعی شاخص طلا (لوتوس یا عیار) را دریافت نکرده است؛ پس فعلاً هیچ خرید و فروشی محاسبه نمی‌شود.';
    currentStep1 =
      'روی دکمه «دریافت آخرین دیتابیس از تلگرام» بزنید، یا فایل ZIP/CSV خودتان را از بخش فایل‌ها انتخاب کنید.';
    currentStep2 =
      'صبر کنید چراغ سلامت دیتا در بالای کارت وضعیت سبز شود و تاریخ آخرین روز بازار نمایش داده شود.';
    currentStep3 =
      'بعد از سبز شدن دیتا، کارت «تصمیم امروز» به شما می‌گوید امروز باید بخرید، بفروشید یا دست نزنید.';
  } else if (pendingSettlementsCount > 0) {
    currentSituationTitle = `الان ${pendingSettlementsCount} فروشِ ثبت‌شده در صف تسویه کارگزاری (T+1) دارید؛ یعنی کارگزاری هنوز پولش را آزاد نکرده است.`;
    currentStep1 =
      'امروز با پولِ آن فروشِ معلق، سفارش خرید جدید در کارگزاری ثبت نکنید تا به جریمه یا اعتبار کارگزاری نخورید.';
    currentStep2 =
      'وقتی پول فروش در کارگزاری آزاد شد (فردای کاری برای طلا/ثابت یا دو روز کاری برای سهام)، روی دکمه «تکمیل تسویه T+1» کلیک کنید.';
    currentStep3 =
      'سیستم خودش ۵.۵٪ سود را در قلک مستمری می‌گذارد، ابتدا کسری پاکت طلا را پر می‌کند و بقیه را در درآمد ثابت می‌خواباند.';
  } else if (sellSignals.length > 0) {
    const names = sellSignals.map((s) => s.symbol).join('، ');
    currentSituationTitle = `امروز وقت خروج و نقد کردن ${names} است؛ چون قیمت به هدف سود در سقف کانال طلا رسیده یا شرط خروج فعال شده است.`;
    currentStep1 =
      `در بخش «برگه سفارش» روی ${sellSignals[0].symbol} بروید و دکمه «کپی تعداد» و «کپی قیمت ریال» را بزنید.`;
    currentStep2 =
      'در کارگزاری سفارش فروش را حتماً روی حالت [قیمت مشخص / محدود] بگذارید و هرگز فروش [به قیمت بازار] نزنید.';
    currentStep3 =
      'بعد از انجام معامله در کارگزاری، قیمت واقعی فیش را در برگه بنویسید و دکمه مشکی «ثبت با قیمت/تعداد واقعی کارگزاری» را بزنید.';
  } else if (buySignals.length > 0) {
    const top = buySignals[0];
    currentSituationTitle = `فرصت خرید واقعی پیدا شده: نماد ${top.symbol} الان نسبت به طلا ارزان شده و آماده خرید پله اول است.`;
    currentStep1 = `اول فقط با پولِ پاکت «درآمد ثابت شکار» (${formatScaledCapital(
      pb.fixedHunterCash
    )} تومان موجودی فعلی) می‌خریم و به سپر طلا دست نمی‌زنیم.`;
    currentStep2 =
      'قبل از خرید از سایت tsetmc.com عدد «NAV ابطال» را به ریال در کادر آبی برگه سفارش وارد کنید تا مطمئن شوید حباب منفی یا زیر حد مجاز است.';
    currentStep3 =
      'با «کپی قیمت ریال» سفارش محدود بگذارید؛ بعد از پر شدن، با دکمه سبز یا مشکی در برنامه ثبتش کنید تا حسابداری دقیق بماند.';
  } else {
    currentSituationTitle = `امروز هیچ معامله جدیدی لازم نیست! الان روی تاریخ ${snapshot.latestJDate} بهترین کار این است که پولتان در پناهگاه امنِ ۶۰٪ طلا و ۴۰٪ درآمد ثابت بماند.`;
    currentStep1 =
      'نیازی نیست سایت کارگزاری را باز کنید یا سفارشی بفرستید؛ درآمد ثابت شما هر روز سود روزشمار می‌گیرد و طلا ارزش پول را حفظ می‌کند.';
    currentStep2 =
      'فقط اگر معامله‌ای خارج از سیستم در کارگزاری انجام دادید (توصیه نمی‌شود)، برای هم‌تراز ماندن حساب، با «تغییر دستی» ثبتش کنید.';
    currentStep3 =
      'آخر روز کاری، دوباره دکمه تلگرام یا آپلود ZIP را بزنید تا دیتای جدید چک شود.';
  }

  const refSignal = selectedSignal ?? actionableSignals[0] ?? snapshot.signals[0] ?? null;
  const exampleToman = refSignal ? Math.round(refSignal.suggestedPrice) : 4_348;
  const exampleRial = tomanToRial(exampleToman);
  const exampleSymbol = refSignal ? refSignal.symbol : 'عیار';
  const exampleShares = refSignal ? refSignal.suggestedShares : practiceMode ? 500 : 500_000;

  const content = (
    <div
      data-testid="simple-guide-panel"
      className={`${embedded ? '' : 'border-t border-slate-200 '}p-5 space-y-6 bg-slate-50/40 text-xs leading-relaxed text-slate-700`}
    >
          {/* Part 1: What is happening right now & what should I do? */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
              <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
                <CheckCircle2 className="w-4 h-4 text-teal-700 shrink-0" />
                <span>۱. الان دقیقاً چی به چیه و چه کاری باید انجام دهم؟</span>
              </div>
              <span className="text-[11px] font-medium text-slate-500">
                مقیاس فعال:{' '}
                <strong className="text-slate-800">
                  {practiceMode ? 'تمرین ۱ به ۱۰۰۰ (۶۶ میلیون تومانی)' : 'اصلی (۶۶ میلیارد تومانی)'}
                </strong>
              </span>
            </div>

            <p className="font-semibold text-slate-900 text-xs sm:text-sm">
              {currentSituationTitle}
            </p>

            <ol className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
              <li className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                <div className="font-bold text-teal-800">قدم اول</div>
                <p className="text-slate-700">{currentStep1}</p>
              </li>
              <li className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                <div className="font-bold text-teal-800">قدم دوم</div>
                <p className="text-slate-700">{currentStep2}</p>
              </li>
              <li className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                <div className="font-bold text-teal-800">قدم سوم</div>
                <p className="text-slate-700">{currentStep3}</p>
              </li>
            </ol>
          </div>

          {/* Part 2: Plain-language 4 envelopes explanation */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex items-center gap-2 font-bold text-sm text-slate-900 pb-2 border-b border-slate-100">
              <Wallet className="w-4 h-4 text-teal-700 shrink-0" />
              <span>۲. پول من کجاست؟ (این ۴ کارت بالایی به زبان ساده یعنی چی؟)</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                <div className="flex items-center justify-between gap-1 font-bold text-amber-800">
                  <span>سپر طلا</span>
                  <span className="ltr-isolate font-mono" dir="ltr">
                    {formatScaledCapital(pb.goldShieldValue)}
                  </span>
                </div>
                <p className="text-[11px] text-slate-600">
                  ذخیره دائمی و غیرقابل‌فروش. هر چقدر هم سهام ارزان شود، به این پاکت دست نمی‌زنیم تا همیشه پشتوانه ضدتورم داشته باشید.
                </p>
              </div>

              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                <div className="flex items-center justify-between gap-1 font-bold text-amber-900">
                  <span>پارک طلا (۶۰٪)</span>
                  <span className="ltr-isolate font-mono" dir="ltr">
                    {formatScaledCapital(pb.goldParkValue)}
                  </span>
                </div>
                <p className="text-[11px] text-slate-600">
                  پولِ پارک‌شده در صندوق طلا (عیار/لوتوس). فقط وقتی نقدِ درآمد ثابت تمام شود و یک صندوق بخشی واقعاً از طلا جلو بزند، از این بخش برداشت می‌شود.
                </p>
              </div>

              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                <div className="flex items-center justify-between gap-1 font-bold text-teal-800">
                  <span>درآمد ثابت شکار (۴۰٪)</span>
                  <span className="ltr-isolate font-mono" dir="ltr">
                    {formatScaledCapital(pb.fixedHunterCash)}
                  </span>
                </div>
                <p className="text-[11px] text-slate-600">
                  نقدِ در کمینِ شما در صندوق درآمد ثابت (یاقوت/کارا) که هر روز سود بدون ریسک می‌گیرد (سود انباشته تا الان:{' '}
                  <span className="ltr-isolate font-mono font-semibold text-teal-800" dir="ltr">
                    {formatScaledCapital(vault.fixedIncomeInterestEarned)}
                  </span>
                  ). موقع خرید جدید، اول ۱۰۰٪ از همین پاکت خرج می‌شود.
                </p>
              </div>

              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                <div className="flex items-center justify-between gap-1 font-bold text-teal-700">
                  <span>قلک مستمری</span>
                  <span className="ltr-isolate font-mono" dir="ltr">
                    {formatScaledCapital(pb.safeSkimVault)}
                  </span>
                </div>
                <p className="text-[11px] text-slate-600">
                  قلک سود و حقوق ماهانه. از هر سودِ فروشی، ۵.۵٪ خودکار جدا می‌شود و می‌آید اینجا تا سودتان هیچ‌وقت دوباره به ریسک نرود.
                </p>
              </div>
            </div>
          </div>

          {/* Part 3: Line-by-line Order Ticket translator */}
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
              <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
                <FileText className="w-4 h-4 text-teal-700 shrink-0" />
                <span>۳. تک‌تک قسمت‌های «دفتر / برگه سفارش» برنامه یعنی چی؟</span>
              </div>
              <span className="text-[11px] text-slate-500">
                مثال زنده روی نماد{' '}
                <strong className="text-slate-800">{exampleSymbol}</strong>
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                <div className="font-bold text-slate-900">
                  ۱) چرا قیمت اینجا «تومان» است ولی کارگزاری «ریال» می‌خواهد؟
                </div>
                <p className="text-slate-600">
                  برای اینکه صفرها گیجتان نکند، داخل برنامه همه‌چیز به <strong>تومان</strong> نوشته شده (مثلاً{' '}
                  <span className="ltr-isolate font-mono font-semibold text-slate-900" dir="ltr">
                    {exampleToman.toLocaleString('en-US')} T
                  </span>
                  ). اما فرم کارگزاری (مفید، آگاه و...) <strong>ریال</strong> می‌خواهد (
                  <span className="ltr-isolate font-mono font-semibold text-teal-800" dir="ltr">
                    {exampleRial.toLocaleString('en-US')} R
                  </span>
                  ). کافی است دکمه <strong>«کپی قیمت ریال»</strong> و <strong>«کپی تعداد»</strong> (مثلاً{' '}
                  <span className="ltr-isolate font-mono" dir="ltr">
                    {exampleShares.toLocaleString('en-US')}
                  </span>
                  ) را بزنید و مستقیم در کارگزاری Paste کنید.
                </p>
              </div>

              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                <div className="font-bold text-slate-900">
                  ۲) «قیمت مشخص / محدود» و «دامنه مجاز کف و سقف» یعنی چی؟
                </div>
                <p className="text-slate-600">
                  در کارگزاری نوع سفارش باید حتماً روی <strong>«قیمت مشخص (محدود)»</strong> باشد، نه «به قیمت بازار»؛ تا در لحظه صف یا پرش قیمت، سهم گران در پاچه‌تان نرود. «کف و سقف مجاز» هم بازه‌ای است که سیستم می‌گوید تا این قیمت معامله به‌صرفه است و بالاتر از سقف نخرید.
                </p>
              </div>

              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                <div className="font-bold text-slate-900">
                  ۳) «پله ۱ از ۳» و «شکستن سفارش (Chunks)» یعنی چی؟
                </div>
                <p className="text-slate-600">
                  برنامه هیچ‌وقت کل پول را در یک روز خرج نمی‌کند؛ خرید یک سهم را به ۳ پله تقسیم می‌کند تا اگر باز هم ارزان‌تر شد نقدینگی داشته باشید. اگر سفارش خیلی بزرگ باشد، آن را به چند تکه (مثلاً پارت ۱ و ۲) می‌شکند تا توی تابلو صف خرید نسازد؛ تکه‌ها را با فاصله چند دقیقه بفرستید.
                </p>
              </div>

              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                <div className="font-bold text-slate-900">
                  ۴) کادر «NAV ابطال (ریال)» و «هشدار قرمز حباب» چیست؟
                </div>
                <p className="text-slate-600">
                  برای صندوق‌ها (طلا، بخشی و اهرمی)، عدد «NAV ابطال» یعنی ارزش واقعی دارایی‌های داخل صندوق که در سایت tsetmc.com نوشته شده (به ریال). اینجا واردش کنید؛ اگر قیمت بازار بالای <strong>۱.۵٪</strong> (در طلا/بخشی) یا بالای <strong>۱۵٪</strong> (در اهرمی) گران‌تر از ارزش واقعی باشد، برنامه هشدار قرمز حباب می‌دهد.
                </p>
              </div>

              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                <div className="font-bold text-slate-900">
                  ۵) دکمه سبز vs دکمه مشکی vs دکمه زرد (Safe Override) چه فرقی دارند؟
                </div>
                <p className="text-slate-600">
                  <strong>سبز (طبق پیشنهاد):</strong> وقتی دقیقاً با همان عدد پیشنهادی سیستم در کارگزاری معامله کردید.{' '}
                  <strong>مشکی (قیمت واقعی):</strong> وقتی در کارگزاری مثلاً ۱٪ ارزان‌تر یا کمی کمتر خریدید؛ قیمت واقعی فیش را در کادر بنویسید و دکمه مشکی را بزنید تا دفتر برنامه دقیقاً با حسابتان بخواند.{' '}
                  <strong>زرد (Override / رد):</strong> اگر کلاً نخواستید بخرید یا خلاف سیستم رفتید، با نوشتن دلیل کوتاه ثبتش کنید.
                </p>
              </div>

              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                <div className="font-bold text-slate-900">
                  ۶) «صدک طلا» و «IOFI» در خط بالای هر سیگنال یعنی چی؟
                </div>
                <p className="text-slate-600">
                  <strong>صدک طلا:</strong> نشان می‌دهد این سهم نسبت به قیمت طلا در گذشته در چند درصدی کف یا سقف است (زیر ۲۸٪ یعنی خیلی ارزان در مقایسه با طلا؛ بالای ۷۵٪ یعنی گران و وقت فروش).{' '}
                  <strong>IOFI:</strong> شدت ورود پول هوشمند (پول بزرگِ حقیقی/حقوقی نسبت به میانگین ۲۰ روز). عدد مثبتِ قوی یعنی خریداران جدی پشت این کف ایستاده‌اند.
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 text-[11px] text-slate-500 pt-1">
            <BookOpen className="w-3.5 h-3.5 text-teal-700 shrink-0" />
            <span>
              نکته مهم: این برنامه هیچ سفارشی را خودکار به کارگزاری نمی‌فرستد؛ نقشش این است که حسابدار و نقشه دقیق شما باشد و با «کپی قیمت ریال» جلوی اشتباه صفری یا خرید هیجانی در حباب را بگیرد.
            </span>
          </div>
        </div>
  );

  if (embedded) {
    return open ? content : null;
  }

  return (
    <section
      aria-label="راهنمای ساده به زبان روزمره"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden"
    >
      <button
        type="button"
        data-testid="simple-guide-toggle"
        aria-expanded={open}
        onClick={onToggleOpen}
        className="w-full px-5 py-3.5 flex items-center justify-between gap-3 text-right hover:bg-slate-50/80 transition-colors"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <HelpCircle className="w-4 h-4 text-teal-700 shrink-0" />
          <div className="min-w-0">
            <div className="text-xs sm:text-sm font-bold text-slate-900">
              راهنمای ساده به زبان روزمره (وضعیت سبد + معنی بخش‌های برگه سفارش)
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5 truncate">
              توضیح عملی و لحظه‌ای بر اساس عددهای واقعی الانِ سبد شما بدون اصطلاحات پیچیده
            </div>
          </div>
        </div>
        <span className="shrink-0 inline-flex items-center gap-1 text-xs font-semibold text-teal-800 whitespace-nowrap">
          {open ? (
            <>
              بستن راهنما
              <ChevronUp className="w-4 h-4" />
            </>
          ) : (
            <>
              باز کردن راهنما
              <ChevronDown className="w-4 h-4" />
            </>
          )}
        </span>
      </button>

      {open && content}
    </section>
  );
}
