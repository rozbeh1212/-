'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { PrecomputedMarket } from '@/lib/quant/backtestEngine';
import {
  buildFixedIncomeComparisonRows,
  buildLiveEtfBubbleRankings,
  computeAkhzaDynamic6040Target,
  detectQueueAndBandStatus,
  evaluateFxGapMacroSignal,
  interpretTsetmcInstrumentState,
  LEVERAGED_BUBBLE_HARD_GUARD_PCT,
} from '@/lib/quant/iranMarketIntel';
import { TsetmcTickerQuote } from '@/lib/quant/tsetmcService';
import {
  Activity,
  AlertTriangle,
  ArrowUpLeft,
  Compass,
  Landmark,
  RotateCcw,
  Scale,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';

interface IranMarketIntelligencePanelProps {
  marketCtx: PrecomputedMarket;
  quotes: TsetmcTickerQuote[];
  onSelectSymbol?: (symbol: string) => void;
  onOpenExecutionForSymbol?: (symbol: string, side: 'BUY' | 'SELL') => void;
}

const FX_OVERRIDE_STORAGE_KEY = 'banker_online_fx_gap_override_v1';

interface FxManualOverride {
  usdFreeToman: string;
  usdTavafoqiToman: string;
}

function fmtPrice(val: number | undefined): string {
  if (!val || !Number.isFinite(val) || val <= 0) return '—';
  return Math.round(val).toLocaleString('en-US');
}

function fmtSignedPct(val: number | undefined): string {
  if (val === undefined || !Number.isFinite(val)) return '—';
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(2)}%`;
}

export default function IranMarketIntelligencePanel({
  marketCtx,
  quotes,
  onSelectSymbol,
  onOpenExecutionForSymbol,
}: IranMarketIntelligencePanelProps) {
  const [fxOverride, setFxOverride] = useState<FxManualOverride>({
    usdFreeToman: '',
    usdTavafoqiToman: '',
  });
  const [fxLoaded, setFxLoaded] = useState(false);

  // Hydration-safe localStorage load (deferred to avoid react-hooks/set-state-in-effect)
  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (!active) return;
      try {
        const raw = window.localStorage.getItem(FX_OVERRIDE_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as Partial<FxManualOverride>;
          if (parsed && typeof parsed === 'object') {
            setFxOverride({
              usdFreeToman: typeof parsed.usdFreeToman === 'string' ? parsed.usdFreeToman : '',
              usdTavafoqiToman:
                typeof parsed.usdTavafoqiToman === 'string' ? parsed.usdTavafoqiToman : '',
            });
          }
        }
      } catch {
        // Ignore storage read error
      } finally {
        setFxLoaded(true);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!fxLoaded) return;
    try {
      window.localStorage.setItem(FX_OVERRIDE_STORAGE_KEY, JSON.stringify(fxOverride));
    } catch {
      // Ignore storage quota error
    }
  }, [fxOverride, fxLoaded]);

  // 1. Live Gold + Leveraged NAV Bubble Rankings & Queue/Band Summary
  const bubbleIntel = useMemo(
    () => buildLiveEtfBubbleRankings(quotes, marketCtx.goldEtfComparisons),
    [quotes, marketCtx.goldEtfComparisons]
  );

  // 2. Symbol State / Queue-Lock / Daily Band table rows
  const queueBandRows = useMemo(() => {
    return quotes.map((q) => {
      const state = interpretTsetmcInstrumentState(q.instrumentState);
      const qb = detectQueueAndBandStatus({
        lastPriceRial: q.lastPriceRial,
        yesterdayPriceRial: q.yesterdayPriceRial,
        staticMinRial: q.staticMinRial,
        staticMaxRial: q.staticMaxRial,
        category: q.category,
      });
      return {
        symbol: q.symbol,
        nameFa: q.nameFa,
        isHalted: q.isHalted ?? state.isHalted,
        stateLabelFa: q.instrumentStateLabelFa ?? state.labelFa,
        queueStatus: q.queueStatus ?? qb.queueStatus,
        queueLabelFa: qb.queueLabelFa,
        dailyBandPct: q.dailyBandPct ?? qb.dailyBandPct,
        isNarrowBandCrisis: q.isNarrowBandCrisis ?? qb.isNarrowBandCrisis,
        valueBillionToman: Number(((q.valueRial || 0) / 10 / 1_000_000_000).toFixed(2)),
      };
    });
  }, [quotes]);

  // 3. Akhza Dynamic 60/40 Compass + Fixed-Income ETF Catalog (Accumulating vs Distributing)
  const latestMacro = useMemo(() => {
    if (marketCtx.macro.length === 0) return null;
    return marketCtx.macro[marketCtx.macro.length - 1];
  }, [marketCtx.macro]);

  const latestAkhzaDecimal = latestMacro?.akhzaAnnualRate ?? 0.355;

  const latestCpiYoYDecimal = useMemo(() => {
    const arr = marketCtx.macro;
    if (arr.length >= 2) {
      const latest = arr[arr.length - 1];
      const prevIdx = Math.max(0, arr.length - 251);
      const prev = arr[prevIdx];
      if (latest.cpiIndex > 0 && prev.cpiIndex > 0 && latest.date !== prev.date) {
        const spanDays = Math.max(
          30,
          (Date.parse(latest.date + 'T00:00:00Z') - Date.parse(prev.date + 'T00:00:00Z')) /
            86_400_000
        );
        const annualized = Math.pow(latest.cpiIndex / prev.cpiIndex, 365 / spanDays) - 1;
        if (Number.isFinite(annualized) && annualized > 0.05 && annualized < 0.9) {
          return annualized;
        }
      }
    }
    return 0.44;
  }, [marketCtx.macro]);

  const akhzaCompass = useMemo(
    () => computeAkhzaDynamic6040Target(latestAkhzaDecimal, latestCpiYoYDecimal, 80),
    [latestAkhzaDecimal, latestCpiYoYDecimal]
  );

  const akhzaCompassClassic = useMemo(
    () => computeAkhzaDynamic6040Target(latestAkhzaDecimal, latestCpiYoYDecimal, 60),
    [latestAkhzaDecimal, latestCpiYoYDecimal]
  );

  const fixedIncomeRows = useMemo(
    () =>
      buildFixedIncomeComparisonRows(
        marketCtx.fixedIncomeYieldSummary,
        quotes,
        latestAkhzaDecimal
      ),
    [marketCtx.fixedIncomeYieldSummary, quotes, latestAkhzaDecimal]
  );

  // 4. FX Gap Value-Trap Thermometer (macro baseline + optional live user override)
  const fxAssessment = useMemo(() => {
    const macroLen = marketCtx.macro.length;
    const latest = macroLen > 0 ? marketCtx.macro[macroLen - 1] : undefined;
    const prev = macroLen > 20 ? marketCtx.macro[macroLen - 21] : latest;

    const baseFree = latest?.usdFreeRate ?? 0;
    const baseTav = latest?.usdFxRate ?? 0;
    const prevFree = prev?.usdFreeRate ?? baseFree;
    const prevTav = prev?.usdFxRate ?? baseTav;
    const prevGapPct =
      prevFree > 0 && prevTav > 0 ? ((prevFree - prevTav) / prevTav) * 100 : undefined;

    const parsedFree = Number(fxOverride.usdFreeToman.replace(/[^\d.]/g, ''));
    const parsedTav = Number(fxOverride.usdTavafoqiToman.replace(/[^\d.]/g, ''));

    const effectiveFree =
      Number.isFinite(parsedFree) && parsedFree > 1000 ? parsedFree : baseFree;
    const effectiveTav =
      Number.isFinite(parsedTav) && parsedTav > 1000 ? parsedTav : baseTav;

    return {
      assessment: evaluateFxGapMacroSignal({
        usdFreeToman: effectiveFree,
        usdTavafoqiToman: effectiveTav,
        prevFxGapPct: prevGapPct,
      }),
      isManualOverride:
        (Number.isFinite(parsedFree) && parsedFree > 1000) ||
        (Number.isFinite(parsedTav) && parsedTav > 1000),
      baseFree,
      baseTav,
    };
  }, [marketCtx.macro, fxOverride]);

  // 5. Latest 5-Day Aggregate Market Flow & Liquidity Snapshot
  const latestFlow5D = useMemo(() => {
    const dates = marketCtx.masterDates;
    for (let i = dates.length - 1; i >= 0; i--) {
      const snap = marketCtx.marketFlow5DByDate.get(dates[i]);
      if (snap) return snap;
    }
    return null;
  }, [marketCtx.masterDates, marketCtx.marketFlow5DByDate]);

  const accumulatingFunds = fixedIncomeRows.filter((r) => r.payoutType === 'ACCUMULATING');
  const distributingFunds = fixedIncomeRows.filter((r) => r.payoutType === 'DISTRIBUTING');

  return (
    <section
      data-testid="iran-market-intelligence-panel"
      aria-label="هوش بازار سرمایه ایران"
      className="space-y-4"
    >
      {/* Section Header */}
      <div className="flex flex-wrap items-baseline justify-between gap-2 pt-2 border-t border-slate-200">
        <div>
          <h3 className="text-base font-bold text-slate-900">
            رادار هوشمند بازار ایران (حباب NAV، صف/دامنه، اخزا ۶۰/۴۰، شکاف ارزی و نقدینگی ۵ روزه)
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            تمامی ۶ فیلتر بومی زیر هم در تحلیل زنده تابلو و هم به‌صورت تیک‌های قابل آزمون در بک‌تست فعال هستند.
          </p>
        </div>
        <div className="text-xs text-slate-500 flex items-center gap-2 font-mono tabular-nums">
          <span>
            نمادهای متوقف:{' '}
            <strong className={bubbleIntel.haltedSymbols.length > 0 ? 'text-rose-700' : 'text-slate-800'}>
              {bubbleIntel.haltedSymbols.length}
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            قفل صف:{' '}
            <strong className={bubbleIntel.lockedQueueSymbols.length > 0 ? 'text-amber-700' : 'text-slate-800'}>
              {bubbleIntel.lockedQueueSymbols.length}
            </strong>
          </span>
        </div>
      </div>

      {/* Narrow-Band Crisis Alert Banner (only shown if TSETMC static band is actually narrowed) */}
      {bubbleIntel.narrowBandCrisisCount > 0 && (
        <div
          role="alert"
          data-testid="narrow-band-crisis-banner"
          className="bg-rose-50 border border-rose-200 rounded-xl px-4 py-3 flex items-start gap-2.5 text-xs text-rose-900"
        >
          <ShieldAlert className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
          <div>
            <span className="font-bold">هشدار بحران دامنه نوسان محدود سازمان بورس: </span>
            <span>
              در حال حاضر {bubbleIntel.narrowBandCrisisCount} نماد با دامنه نوسان غیرعادی (محدودشده) روی تابلو شناسایی شد. ورود جدید به سهام و اهرمی در روزهای دامنه محدود توسط گارد سیستم توصیه نمی‌شود.
            </span>
          </div>
        </div>
      )}

      {/* 2-Column Single-Elevation Intelligence Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {/* CARD 1: Gold & Leveraged NAV Bubble Radar */}
        <article
          data-testid="iran-intel-nav-bubble-card"
          className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col"
        >
          <div className="px-4 py-3.5 border-b border-slate-100 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Scale className="w-4 h-4 text-teal-700 shrink-0" />
              <div>
                <h4 className="text-sm font-bold text-slate-900">
                  ۱. رادار حباب لحظه‌ای طلا و صندوق‌های اهرمی (Price vs NAV)
                </h4>
                <p className="text-[11px] text-slate-500">
                  تشخیص حباب واقعی ابطال + تفکیک طلای شمش‌محور و سکه‌محور + گارد سخت +{LEVERAGED_BUBBLE_HARD_GUARD_PCT}% اهرمی
                </p>
              </div>
            </div>
            {bubbleIntel.bestGoldPick && (
              <div className="text-[11px] text-teal-800 font-semibold whitespace-nowrap">
                بهترین طلا: {bubbleIntel.bestGoldPick.symbol}
              </div>
            )}
          </div>

          <div className="p-4 space-y-4 flex-1">
            {/* Gold ETFs */}
            <div>
              <div className="text-xs font-semibold text-slate-700 mb-2 flex items-center justify-between">
                <span>صندوق‌های طلا (پارک ۶۰٪ سرمایه)</span>
                <span className="text-[11px] font-normal text-slate-500">
                  مرتب‌سازی بر اساس کمترین حباب و نقدشوندگی
                </span>
              </div>
              {bubbleIntel.goldItems.length === 0 ? (
                <p className="text-xs text-slate-500 py-2">
                  داده صندوق‌های طلا هنوز از تابلو دریافت نشده است.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 border border-slate-100 rounded-lg">
                  {bubbleIntel.goldItems.map((item) => (
                    <div
                      key={item.symbol}
                      className={`px-3 py-2.5 flex items-center justify-between gap-2 text-xs ${
                        item.isRecommendedPick ? 'bg-teal-50/40' : ''
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onSelectSymbol?.(item.symbol)}
                            className="font-bold text-slate-900 hover:text-teal-800"
                          >
                            {item.symbol}
                          </button>
                          {item.isRecommendedPick && (
                            <span className="text-[11px] font-semibold text-teal-800">
                              گزینه کم‌حباب‌تر
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate mt-0.5">
                          {item.backingLabelFa}
                        </div>
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        <div className="text-left" dir="ltr">
                          <div className="font-mono tabular-nums font-semibold text-slate-900">
                            {fmtPrice(item.lastPriceToman)} T
                          </div>
                          <div className="text-[10px] font-mono tabular-nums text-slate-500">
                            NAV: {fmtPrice(item.navToman)}
                          </div>
                        </div>

                        <div className="w-16 text-left" dir="ltr">
                          <span
                            className={`font-mono tabular-nums font-bold ${
                              item.guardStatus === 'BLOCKED'
                                ? 'text-rose-700'
                                : item.guardStatus === 'CAUTION'
                                ? 'text-amber-700'
                                : item.guardStatus === 'OPTIMAL'
                                ? 'text-teal-700'
                                : 'text-slate-700'
                            }`}
                          >
                            {fmtSignedPct(item.navBubblePct)}
                          </span>
                        </div>

                        {onOpenExecutionForSymbol && (
                          <button
                            type="button"
                            disabled={item.guardStatus === 'BLOCKED'}
                            onClick={() => onOpenExecutionForSymbol(item.symbol, 'BUY')}
                            title={`برنامه‌ریزی خرید ${item.symbol}`}
                            className="p-1.5 text-slate-500 hover:text-teal-800 hover:bg-teal-50 disabled:opacity-30 rounded-md transition-colors"
                          >
                            <ArrowUpLeft className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Leveraged ETFs */}
            <div>
              <div className="text-xs font-semibold text-slate-700 mb-2 flex items-center justify-between">
                <span>صندوق‌های اهرمی (گارد سخت حباب +{LEVERAGED_BUBBLE_HARD_GUARD_PCT}%)</span>
                <span className="text-[11px] font-normal text-slate-500">
                  خرید بالای سقف حباب مسدود می‌شود
                </span>
              </div>
              {bubbleIntel.leveragedItems.length === 0 ? (
                <p className="text-xs text-slate-500 py-2">
                  داده صندوق‌های اهرمی هنوز از تابلو دریافت نشده است.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 border border-slate-100 rounded-lg">
                  {bubbleIntel.leveragedItems.map((item) => (
                    <div
                      key={item.symbol}
                      className="px-3 py-2.5 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onSelectSymbol?.(item.symbol)}
                            className="font-bold text-slate-900 hover:text-teal-800"
                          >
                            {item.symbol}
                          </button>
                          <span
                            className={`text-[11px] font-semibold ${
                              item.guardStatus === 'BLOCKED'
                                ? 'text-rose-700'
                                : item.guardStatus === 'CAUTION'
                                ? 'text-amber-700'
                                : 'text-teal-700'
                            }`}
                          >
                            {item.guardStatus === 'BLOCKED'
                              ? 'مسدود (حباب/صف)'
                              : item.guardStatus === 'CAUTION'
                              ? 'احتیاط'
                              : 'مجاز'}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 truncate mt-0.5">
                          {item.guardReasonFa}
                        </div>
                      </div>

                      <div className="flex items-center gap-3 shrink-0" dir="ltr">
                        <div className="text-left">
                          <div className="font-mono tabular-nums font-semibold text-slate-900">
                            {fmtPrice(item.lastPriceToman)} T
                          </div>
                          <div className="text-[10px] font-mono tabular-nums text-slate-500">
                            NAV: {fmtPrice(item.navToman)}
                          </div>
                        </div>
                        <div className="w-16 text-left">
                          <span
                            className={`font-mono tabular-nums font-bold ${
                              item.guardStatus === 'BLOCKED'
                                ? 'text-rose-700'
                                : item.guardStatus === 'CAUTION'
                                ? 'text-amber-700'
                                : 'text-teal-700'
                            }`}
                          >
                            {fmtSignedPct(item.navBubblePct)}
                          </span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </article>

        {/* CARD 2: Symbol State, Queue Lock & Narrow-Band Detector */}
        <article
          data-testid="iran-intel-queue-band-card"
          className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col"
        >
          <div className="px-4 py-3.5 border-b border-slate-100 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-teal-700 shrink-0" />
              <div>
                <h4 className="text-sm font-bold text-slate-900">
                  ۲. پایش وضعیت نماد، قفل صف و دامنه نوسان (TSETMC)
                </h4>
                <p className="text-[11px] text-slate-500">
                  تشخیص مجاز/متوقف، صف خرید/فروش و محدودیت دامنه ±۱٪ تا ±۳٪ از آستانه‌های رسمی تابلو
                </p>
              </div>
            </div>
          </div>

          <div className="overflow-x-auto flex-1">
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-50 text-[11px] text-slate-600 border-b border-slate-100">
                <tr>
                  <th className="py-2 px-3 font-medium">نماد</th>
                  <th className="py-2 px-3 font-medium">وضعیت تابلو</th>
                  <th className="py-2 px-3 font-medium">صف خرید/فروش</th>
                  <th className="py-2 px-3 font-medium text-left">دامنه مجاز</th>
                  <th className="py-2 px-3 font-medium text-left">ارزش روز (B)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {queueBandRows.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-slate-500">
                      در انتظار دریافت داده زنده TSETMC...
                    </td>
                  </tr>
                ) : (
                  queueBandRows.map((row) => (
                    <tr
                      key={row.symbol}
                      onClick={() => onSelectSymbol?.(row.symbol)}
                      className="hover:bg-slate-50 cursor-pointer transition-colors"
                    >
                      <td className="py-2 px-3 font-bold text-slate-900">{row.symbol}</td>
                      <td
                        className={`py-2 px-3 font-medium ${
                          row.isHalted ? 'text-rose-700' : 'text-teal-700'
                        }`}
                      >
                        {row.stateLabelFa}
                      </td>
                      <td
                        className={`py-2 px-3 ${
                          row.queueStatus === 'BUY_LOCKED'
                            ? 'text-emerald-700 font-semibold'
                            : row.queueStatus === 'SELL_LOCKED'
                            ? 'text-rose-700 font-semibold'
                            : 'text-slate-600'
                        }`}
                      >
                        {row.queueLabelFa}
                      </td>
                      <td
                        className={`py-2 px-3 text-left font-mono tabular-nums ${
                          row.isNarrowBandCrisis
                            ? 'text-rose-700 font-bold'
                            : 'text-slate-700'
                        }`}
                        dir="ltr"
                      >
                        {row.dailyBandPct !== undefined ? `±${row.dailyBandPct.toFixed(1)}%` : '—'}
                      </td>
                      <td
                        className="py-2 px-3 text-left font-mono tabular-nums text-slate-600"
                        dir="ltr"
                      >
                        {row.valueBillionToman > 0 ? row.valueBillionToman.toFixed(1) : '—'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </article>

        {/* CARD 3: Fixed Income Accumulating vs Distributing + Akhza 60/40 Compass */}
        <article
          data-testid="iran-intel-akhza-fixed-card"
          className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col"
        >
          <div className="px-4 py-3.5 border-b border-slate-100 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Landmark className="w-4 h-4 text-teal-700 shrink-0" />
              <div>
                <h4 className="text-sm font-bold text-slate-900">
                  ۳. تفکیک صندوق‌های درآمد ثابت + قطب‌نمای نرخ حقیقی اخزا (۸۰/۲۰ و ۶۰/۴۰)
                </h4>
                <p className="text-[11px] text-slate-500">
                  جداسازی تجمیعی (شکار) از تقسیم‌سودی ماهانه (قلک مستمری ۶B) + تعدیل وزن بر مبنای نرخ حقیقی اخزا (اخزا − تورم)
                </p>
              </div>
            </div>
          </div>

          <div className="p-4 space-y-4 flex-1">
            {/* Real-Rate Akhza Dynamic Strip (Anti-Inflation-Illusion) */}
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200/80 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                  <Compass className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                  <span>{akhzaCompass.regimeLabelFa}</span>
                </div>
                <div className="font-mono tabular-nums text-xs text-slate-700 flex flex-wrap items-center gap-2">
                  <span>
                    اخزا اسمی:{' '}
                    <strong dir="ltr" className="text-slate-900">
                      {akhzaCompass.akhzaPct.toFixed(1)}%
                    </strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    تورم CPI:{' '}
                    <strong dir="ltr" className="text-slate-900">
                      {akhzaCompass.cpiPct.toFixed(1)}%
                    </strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    نرخ حقیقی:{' '}
                    <strong
                      dir="ltr"
                      className={
                        akhzaCompass.realAkhzaPct >= 2
                          ? 'text-teal-700'
                          : akhzaCompass.realAkhzaPct <= -5
                          ? 'text-rose-700'
                          : 'text-amber-700'
                      }
                    >
                      {akhzaCompass.realAkhzaPct >= 0 ? '+' : ''}
                      {akhzaCompass.realAkhzaPct.toFixed(1)}%
                    </strong>
                  </span>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-700 font-mono tabular-nums pt-0.5">
                <span>
                  دمبل ۸۰/۲۰ پیشنهادی:{' '}
                  <strong dir="ltr" className="text-teal-800">
                    {akhzaCompass.targetGrowthPct}/{akhzaCompass.targetFixedPct}
                  </strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  معادل کلاسیک ۶۰/۴۰:{' '}
                  <strong dir="ltr" className="text-slate-800">
                    {akhzaCompassClassic.targetGrowthPct}/{akhzaCompassClassic.targetFixedPct}
                  </strong>
                </span>
              </div>
              <p className="text-[11px] text-slate-600 leading-relaxed">
                {akhzaCompass.guidanceFa}
              </p>
            </div>

            {/* Two-group table: Accumulating vs Distributing */}
            <div className="space-y-3">
              <div>
                <div className="text-[11px] font-semibold text-teal-800 mb-1.5">
                  تجمیعی / بدون تقسیم سود — مناسب جیب شکار ۲۰ میلیارد (بدون قفل سود در سجام)
                </div>
                <div className="divide-y divide-slate-100 border border-slate-100 rounded-lg">
                  {accumulatingFunds.map((f) => (
                    <div
                      key={f.symbol}
                      className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <span className="font-bold text-slate-900">{f.symbol}</span>
                        <span className="text-[11px] text-slate-500 mr-2">{f.yieldSourceLabelFa}</span>
                      </div>
                      <div className="flex items-center gap-3 shrink-0 font-mono tabular-nums" dir="ltr">
                        <span className="font-bold text-teal-700">
                          {f.effectiveAnnualYieldPct.toFixed(1)}% APY
                        </span>
                        {f.liveValueBillionToman !== undefined && f.liveValueBillionToman > 0 && (
                          <span className="text-[11px] text-slate-500">
                            {f.liveValueBillionToman.toFixed(0)}B
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <div className="text-[11px] font-semibold text-slate-700 mb-1.5">
                  تقسیم‌سودی ماهانه — مناسب قلک مستمری ۶ میلیارد (قیمت تابلو ثابت ~۱۰۰۰T است، سود ماهانه واریز می‌شود)
                </div>
                <div className="divide-y divide-slate-100 border border-slate-100 rounded-lg">
                  {distributingFunds.map((f) => (
                    <div
                      key={f.symbol}
                      className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <span className="font-bold text-slate-900">{f.symbol}</span>
                        <span className="text-[11px] text-slate-500 mr-2">{f.payoutLabelFa}</span>
                      </div>
                      <div className="font-mono tabular-nums font-semibold text-slate-800 shrink-0" dir="ltr">
                        ~{f.effectiveAnnualYieldPct.toFixed(1)}% مؤثر
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </article>

        {/* CARD 4: FX Gap Anti-Value-Trap Thermometer + 5D Market Liquidity Flow */}
        <article
          data-testid="iran-intel-fx-flow-card"
          className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col"
        >
          <div className="px-4 py-3.5 border-b border-slate-100 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-teal-700 shrink-0" />
              <div>
                <h4 className="text-sm font-bold text-slate-900">
                  ۴. دماسنج شکاف دلار آزاد و توافقی + نقدینگی ۵ روزه بازار
                </h4>
                <p className="text-[11px] text-slate-500">
                  تشخیص تله ارزندگی صادراتی (شکاف ≥ ۴۰٪ رو به بازشدن) و پایش خشکسالی ارزش معاملات
                </p>
              </div>
            </div>
            {fxAssessment.isManualOverride && (
              <button
                type="button"
                onClick={() => setFxOverride({ usdFreeToman: '', usdTavafoqiToman: '' })}
                className="text-[11px] text-slate-600 hover:text-slate-900 inline-flex items-center gap-1"
              >
                <RotateCcw className="w-3 h-3" />
                <span>بازگشت به داده ماکرو</span>
              </button>
            )}
          </div>

          <div className="p-4 space-y-4 flex-1 flex flex-col justify-between">
            {/* FX Gap Regime Readout */}
            <div className="space-y-3">
              <div
                className={`p-3 rounded-lg border text-xs space-y-1.5 ${
                  fxAssessment.assessment.regime === 'VALUE_TRAP_WARNING'
                    ? 'bg-rose-50/70 border-rose-200 text-rose-950'
                    : fxAssessment.assessment.regime === 'CONVERGENCE_BULLISH'
                    ? 'bg-teal-50/70 border-teal-200 text-teal-950'
                    : 'bg-slate-50 border-slate-200 text-slate-900'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold flex items-center gap-1.5">
                    {fxAssessment.assessment.regime === 'VALUE_TRAP_WARNING' && (
                      <AlertTriangle className="w-3.5 h-3.5 text-rose-700 shrink-0" />
                    )}
                    <span>{fxAssessment.assessment.headlineFa}</span>
                  </div>
                  <span className="font-mono tabular-nums font-bold text-sm" dir="ltr">
                    {fxAssessment.assessment.fxGapPct.toFixed(1)}%
                  </span>
                </div>
                <p className="text-[11px] leading-relaxed opacity-90">
                  {fxAssessment.assessment.actionGuidanceFa}
                </p>
              </div>

              {/* Quick Live FX Inputs (persisted locally so user can test today's exact Free vs Tavafoqi USD) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <label className="block">
                  <span className="text-[11px] text-slate-600 block mb-1">
                    دلار بازار آزاد (تومان — اختیاری)
                  </span>
                  <input
                    type="text"
                    inputMode="numeric"
                    dir="ltr"
                    value={fxOverride.usdFreeToman}
                    onChange={(e) =>
                      setFxOverride((prev) => ({ ...prev, usdFreeToman: e.target.value }))
                    }
                    placeholder={
                      fxAssessment.baseFree > 0
                        ? `ماکرو: ${Math.round(fxAssessment.baseFree).toLocaleString('en-US')}`
                        : 'مثلاً 92000'
                    }
                    className="w-full px-3 py-1.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:border-teal-600 focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] text-slate-600 block mb-1">
                    دلار توافقی / نیما (تومان — اختیاری)
                  </span>
                  <input
                    type="text"
                    inputMode="numeric"
                    dir="ltr"
                    value={fxOverride.usdTavafoqiToman}
                    onChange={(e) =>
                      setFxOverride((prev) => ({ ...prev, usdTavafoqiToman: e.target.value }))
                    }
                    placeholder={
                      fxAssessment.baseTav > 0
                        ? `ماکرو: ${Math.round(fxAssessment.baseTav).toLocaleString('en-US')}`
                        : 'مثلاً 68500'
                    }
                    className="w-full px-3 py-1.5 text-xs font-mono tabular-nums bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:border-teal-600 focus:outline-none"
                  />
                </label>
              </div>
            </div>

            {/* 5D Market Liquidity & Retail Flow Footer */}
            <div className="pt-3 border-t border-slate-100 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-800">
                  جریان پول حقیقی و نقدینگی ۵ روزه بازار (برآورد از فایل‌های واقعی)
                </span>
                {latestFlow5D && (
                  <span className="text-[11px] font-mono tabular-nums text-slate-500" dir="ltr">
                    {latestFlow5D.jDate}
                  </span>
                )}
              </div>

              {latestFlow5D ? (
                <div className="grid grid-cols-3 gap-2 text-xs">
                  <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-100">
                    <div className="text-[10px] text-slate-500">نسبت ارزش ۵D به ۲۰D</div>
                    <div
                      dir="ltr"
                      className={`font-mono tabular-nums font-bold text-sm mt-0.5 ${
                        latestFlow5D.liquidityRatio5v20 < 0.65
                          ? 'text-rose-700'
                          : latestFlow5D.liquidityRatio5v20 >= 0.75
                          ? 'text-teal-700'
                          : 'text-amber-700'
                      }`}
                    >
                      {latestFlow5D.liquidityRatio5v20.toFixed(2)}x
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-100">
                    <div className="text-[10px] text-slate-500">خالص حقیقی ۵ روزه</div>
                    <div
                      dir="ltr"
                      className={`font-mono tabular-nums font-bold text-sm mt-0.5 ${
                        latestFlow5D.netRetailFlowRatio5D >= 0 ? 'text-teal-700' : 'text-rose-700'
                      }`}
                    >
                      {latestFlow5D.netRetailFlowRatio5D > 0 ? '+' : ''}
                      {(latestFlow5D.netRetailFlowRatio5D * 100).toFixed(1)}%
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-100">
                    <div className="text-[10px] text-slate-500">وضعیت فیلتر ۵ روزه</div>
                    <div
                      className={`font-semibold text-[11px] mt-1 ${
                        latestFlow5D.isLiquidityHealthy ? 'text-teal-800' : 'text-amber-800'
                      }`}
                    >
                      {latestFlow5D.statusLabelFa}
                    </div>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-500">
                  برای محاسبه روند ۵ روزه جریان حقیقی و ارزش معاملات، فایل CSV نمادها را در بخش «دیتای تلگرام و فایل‌ها» بارگذاری کنید.
                </p>
              )}
            </div>
          </div>
        </article>
      </div>
    </section>
  );
}
