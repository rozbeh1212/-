'use client';

import React, { useMemo, useState, useSyncExternalStore } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { buildAnnualMacroSeries } from '@/lib/quant/macroChartData';
import { BacktestResult, FeatureFlags } from '@/lib/quant/types';

interface RealYieldContractionChartProps {
  result: BacktestResult;
  flags: FeatureFlags;
  onGoToDataTab?: () => void;
}

type ContractionViewMode = 'nominal_rates' | 'real_spread';

interface TooltipEntry {
  name?: string;
  value?: number | string | null;
  color?: string;
  dataKey?: string | number;
  payload?: {
    yearLabel?: string;
    cpiAnnualPct?: number;
    akhzaYtmPct?: number;
    realAkhzaSpreadPct?: number;
    goldReturnPct?: number | null;
    realGoldReturnPct?: number | null;
    isContractionPeriod?: boolean;
  };
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: TooltipEntry[];
  label?: string | number;
  viewMode: ContractionViewMode;
}

const emptySubscribe = () => () => {};

function useIsClient(): boolean {
  return useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
}

function ContractionTooltip({ active, payload, label, viewMode }: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const valid = payload.filter(
    (item) => item.value !== null && item.value !== undefined && Number.isFinite(Number(item.value))
  );
  if (valid.length === 0) return null;

  const row = valid[0]?.payload;
  const contractionVal = row?.realAkhzaSpreadPct;

  return (
    <div
      dir="rtl"
      className="bg-white/95 border border-slate-200 rounded-lg px-3.5 py-2.5 shadow-sm text-xs text-slate-800 min-w-[235px]"
    >
      <div className="flex items-center justify-between gap-3 pb-1.5 mb-1.5 border-b border-slate-100">
        <span className="font-semibold text-slate-900 font-mono tabular-nums">
          سال {String(label ?? '')}
        </span>
        {row?.isContractionPeriod && (
          <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-rose-50 text-rose-800 border border-rose-200">
            انقباض بازده واقعی
          </span>
        )}
      </div>

      <div className="space-y-1">
        {valid.map((item, idx) => {
          const val = Number(item.value);
          const sign = val > 0 && viewMode === 'real_spread' ? '+' : '';
          return (
            <div
              key={`${String(item.dataKey ?? idx)}-${idx}`}
              className="flex items-center justify-between gap-4"
            >
              <span className="flex items-center gap-1.5 text-slate-600">
                <span
                  className="w-2.5 h-2.5 rounded-xs inline-block shrink-0"
                  style={{ backgroundColor: item.color ?? '#0f766e' }}
                />
                <span>{item.name}</span>
              </span>
              <span dir="ltr" className="font-mono tabular-nums font-semibold text-slate-900">
                {sign}
                {val.toFixed(1)}%
              </span>
            </div>
          );
        })}
      </div>

      {viewMode === 'nominal_rates' && typeof contractionVal === 'number' && (
        <div className="mt-2 pt-1.5 border-t border-slate-100 flex items-center justify-between gap-3 text-[11px]">
          <span className="text-slate-500">بازده واقعی اخزا (فیشر):</span>
          <span
            dir="ltr"
            className={`font-mono tabular-nums font-semibold ${
              contractionVal < 0 ? 'text-rose-700' : 'text-teal-700'
            }`}
          >
            {contractionVal > 0 ? '+' : ''}
            {contractionVal.toFixed(1)}%
          </span>
        </div>
      )}
    </div>
  );
}

export default function RealYieldContractionChart({
  result,
  flags,
  onGoToDataTab,
}: RealYieldContractionChartProps) {
  const isClient = useIsClient();
  const [viewMode, setViewMode] = useState<ContractionViewMode>('nominal_rates');
  const [showCpi, setShowCpi] = useState(true);
  const [showAkhza, setShowAkhza] = useState(true);
  const [showGold, setShowGold] = useState(true);

  const annualData = useMemo(
    () => buildAnnualMacroSeries(result.blocked ? [] : result.yearlyPerformance),
    [result.blocked, result.yearlyPerformance]
  );

  const hasGoldAnnualData = useMemo(
    () => annualData.some((d) => d.goldReturnPct !== null && Number.isFinite(d.goldReturnPct)),
    [annualData]
  );

  const contractionStats = useMemo(() => {
    const contractionYears = annualData.filter((d) => d.isContractionPeriod);
    const deepest = annualData.reduce(
      (minRow, cur) => (cur.realAkhzaSpreadPct < minRow.realAkhzaSpreadPct ? cur : minRow),
      annualData[0]
    );
    const mildest = annualData.reduce(
      (maxRow, cur) => (cur.realAkhzaSpreadPct > maxRow.realAkhzaSpreadPct ? cur : maxRow),
      annualData[0]
    );
    const goldRows = annualData.filter(
      (d) => d.realGoldReturnPct !== null && Number.isFinite(d.realGoldReturnPct)
    );
    const avgRealGold =
      goldRows.length > 0
        ? goldRows.reduce((s, r) => s + (r.realGoldReturnPct ?? 0), 0) / goldRows.length
        : null;

    return {
      contractionCount: contractionYears.length,
      totalCount: annualData.length,
      deepest,
      mildest,
      avgRealGold,
    };
  }, [annualData]);

  const strategyLabel = flags.USE_V28_1_HYBRID_KISS
    ? 'V28.1'
    : flags.USE_RELATIVE_GOLD_ROTATION
    ? 'V28'
    : 'V27';

  return (
    <section
      aria-label="نمودار تحلیلی انقباض بازده واقعی: CPI_Annual در برابر Akhza_YTM و طلا"
      className="bg-white border border-slate-200 rounded-xl p-5"
    >
      {/* Header & View Mode Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-100">
        <div>
          <h3 className="text-base font-semibold text-slate-900">
            تحلیل دوره‌های انقباض بازده واقعی (CPI_Annual در برابر Akhza_YTM و طلا | ۱۳۹۹–۱۴۰۵)
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            {hasGoldAnnualData
              ? `مقایسه تورم سالانه مرکز آمار (CPI) با نرخ اخزا (Akhza_YTM) و بازده واقعی طلا (${result.goldBenchmarkSymbol}) در استراتژی ${strategyLabel}`
              : 'شناسایی دوره‌هایی که نرخ تورم رسمی (CPI_Annual) بالاتر از بازده بدون ریسک اخزا (Akhza_YTM) قرار گرفته و قدرت خرید ریال منقبض شده است'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
          <button
            type="button"
            onClick={() => setViewMode('nominal_rates')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              viewMode === 'nominal_rates'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            روند CPI در برابر اخزا و طلا (%)
          </button>
          <button
            type="button"
            onClick={() => setViewMode('real_spread')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              viewMode === 'real_spread'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            شدت انقباض بازده واقعی (Real Yield %)
          </button>
        </div>
      </div>

      {/* KPI Strip: Contraction Diagnostic Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 py-3.5 border-b border-slate-100">
        <div className="border border-slate-100 bg-slate-50/70 rounded-lg px-3 py-2">
          <div className="text-[11px] text-slate-500">تعداد سال‌های انقباض بازده واقعی</div>
          <div
            dir="ltr"
            className="mt-1 text-base font-bold font-mono tabular-nums text-rose-700"
          >
            {contractionStats.contractionCount} / {contractionStats.totalCount} Years
          </div>
        </div>

        <div className="border border-slate-100 bg-slate-50/70 rounded-lg px-3 py-2">
          <div className="text-[11px] text-slate-500">
            شدیدترین انقباض (سال {contractionStats.deepest.yearLabel})
          </div>
          <div
            dir="ltr"
            className="mt-1 text-base font-bold font-mono tabular-nums text-rose-700"
          >
            {contractionStats.deepest.realAkhzaSpreadPct.toFixed(1)}%
          </div>
        </div>

        <div className="border border-slate-100 bg-slate-50/70 rounded-lg px-3 py-2">
          <div className="text-[11px] text-slate-500">
            کم‌ترین انقباض (سال {contractionStats.mildest.yearLabel})
          </div>
          <div
            dir="ltr"
            className="mt-1 text-base font-bold font-mono tabular-nums text-amber-700"
          >
            {contractionStats.mildest.realAkhzaSpreadPct.toFixed(1)}%
          </div>
        </div>

        <div className="border border-slate-100 bg-slate-50/70 rounded-lg px-3 py-2">
          <div className="text-[11px] text-slate-500">
            {hasGoldAnnualData
              ? `میانگین بازده واقعی سالانه طلا (${result.goldBenchmarkSymbol})`
              : 'نرخ تورم در برابر اخزا (۱۴۰۵)'}
          </div>
          <div
            dir="ltr"
            className={`mt-1 text-base font-bold font-mono tabular-nums ${
              hasGoldAnnualData && (contractionStats.avgRealGold ?? 0) >= 0
                ? 'text-teal-700'
                : 'text-slate-900'
            }`}
          >
            {hasGoldAnnualData && contractionStats.avgRealGold !== null
              ? `${contractionStats.avgRealGold > 0 ? '+' : ''}${contractionStats.avgRealGold.toFixed(1)}%`
              : `${annualData[annualData.length - 1].cpiAnnualPct.toFixed(1)}% vs ${annualData[annualData.length - 1].akhzaYtmPct.toFixed(1)}%`}
          </div>
        </div>
      </div>

      {/* Series Filter Bar + Real Gold Upload Hint */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-3 pb-1">
        <div className="flex flex-wrap items-center gap-4 text-xs">
          <label className="inline-flex items-center gap-1.5 cursor-pointer text-rose-800 font-medium">
            <input
              type="checkbox"
              checked={showCpi}
              onChange={() => {
                if (showCpi && !showAkhza && !(showGold && hasGoldAnnualData)) return;
                setShowCpi((v) => !v);
              }}
              className="h-3.5 w-3.5 rounded border-slate-300 text-rose-700"
            />
            <span>تورم سالانه (CPI_Annual)</span>
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer text-teal-800 font-medium">
            <input
              type="checkbox"
              checked={showAkhza}
              onChange={() => {
                if (showAkhza && !showCpi && !(showGold && hasGoldAnnualData)) return;
                setShowAkhza((v) => !v);
              }}
              className="h-3.5 w-3.5 rounded border-slate-300 text-teal-700"
            />
            <span>بازده اخزا (Akhza_YTM)</span>
          </label>
          <label
            className={`inline-flex items-center gap-1.5 font-medium ${
              hasGoldAnnualData
                ? 'cursor-pointer text-amber-800'
                : 'cursor-not-allowed text-slate-400'
            }`}
          >
            <input
              type="checkbox"
              checked={hasGoldAnnualData && showGold}
              disabled={!hasGoldAnnualData}
              onChange={() => {
                if (showGold && !showCpi && !showAkhza) return;
                setShowGold((v) => !v);
              }}
              className="h-3.5 w-3.5 rounded border-slate-300 text-amber-700"
            />
            <span>
              بازده طلا ({hasGoldAnnualData ? result.goldBenchmarkSymbol : 'نیازمند آپلود CSV طلا'})
            </span>
          </label>
        </div>

        {!hasGoldAnnualData && onGoToDataTab && (
          <button
            type="button"
            onClick={onGoToDataTab}
            className="px-2.5 py-1 text-[11px] font-medium bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            افزودن CSV طلا برای مقایسه سه‌گانه روی نمودار
          </button>
        )}
      </div>

      {/* Explicit Recharts AreaChart Canvas */}
      <div dir="ltr" className="mt-2.5 w-full h-[330px] min-w-0">
        {!isClient ? (
          <div className="w-full h-full rounded-lg bg-slate-50 border border-slate-100" />
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart
              data={annualData}
              margin={{ top: 14, right: 16, left: 4, bottom: 8 }}
            >
              <defs>
                <linearGradient id="contractionCpiFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#be123c" stopOpacity={0.26} />
                  <stop offset="95%" stopColor="#be123c" stopOpacity={0.02} />
                </linearGradient>
                <linearGradient id="contractionAkhzaFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#0f766e" stopOpacity={0.24} />
                  <stop offset="95%" stopColor="#0f766e" stopOpacity={0.03} />
                </linearGradient>
                <linearGradient id="contractionGoldFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#d97706" stopOpacity={0.2} />
                  <stop offset="95%" stopColor="#d97706" stopOpacity={0.02} />
                </linearGradient>
              </defs>

              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis
                dataKey="yearLabel"
                tick={{ fontSize: 11, fill: '#64748b' }}
                tickLine={false}
                axisLine={{ stroke: '#e2e8f0' }}
              />
              <YAxis
                width={52}
                domain={viewMode === 'real_spread' ? ['auto', 'auto'] : [0, 'auto']}
                tick={{ fontSize: 11, fill: '#64748b' }}
                tickLine={false}
                axisLine={false}
                tickFormatter={(val: number) => `${Math.round(val)}%`}
              />
              <Tooltip content={<ContractionTooltip viewMode={viewMode} />} />
              <Legend
                wrapperStyle={{
                  fontSize: '12px',
                  paddingTop: '10px',
                  direction: 'rtl',
                }}
              />
              <ReferenceLine
                y={0}
                stroke="#64748b"
                strokeDasharray="4 4"
                label={
                  viewMode === 'real_spread'
                    ? {
                        value: 'مرز انقباض واقعی (۰٪)',
                        position: 'insideTopLeft',
                        fill: '#64748b',
                        fontSize: 11,
                      }
                    : undefined
                }
              />

              {viewMode === 'nominal_rates' ? (
                <>
                  {showCpi && (
                    <Area
                      type="monotone"
                      dataKey="cpiAnnualPct"
                      name="تورم سالانه (CPI_Annual %)"
                      stroke="#be123c"
                      strokeWidth={2.5}
                      fill="url(#contractionCpiFill)"
                      dot={{ r: 3.5, fill: '#be123c' }}
                      isAnimationActive={false}
                    />
                  )}
                  {showAkhza && (
                    <Area
                      type="monotone"
                      dataKey="akhzaYtmPct"
                      name="بازده موثر اخزا (Akhza_YTM %)"
                      stroke="#0f766e"
                      strokeWidth={2.4}
                      fill="url(#contractionAkhzaFill)"
                      dot={{ r: 3.5, fill: '#0f766e' }}
                      isAnimationActive={false}
                    />
                  )}
                  {showGold && hasGoldAnnualData && (
                    <Area
                      type="monotone"
                      dataKey="goldReturnPct"
                      name={`بازده سالانه طلا (${result.goldBenchmarkSymbol} %)`}
                      stroke="#d97706"
                      strokeWidth={2.4}
                      fill="url(#contractionGoldFill)"
                      dot={{ r: 3.5, fill: '#d97706' }}
                      connectNulls={false}
                      isAnimationActive={false}
                    />
                  )}
                </>
              ) : (
                <>
                  {showAkhza && (
                    <Area
                      type="monotone"
                      dataKey="realAkhzaSpreadPct"
                      name="بازده واقعی اخزا تعدیل‌شده با CPI (%)"
                      stroke="#be123c"
                      strokeWidth={2.5}
                      baseValue={0}
                      fill="url(#contractionCpiFill)"
                      dot={{ r: 3.5, fill: '#be123c' }}
                      isAnimationActive={false}
                    />
                  )}
                  {showGold && hasGoldAnnualData && (
                    <Area
                      type="monotone"
                      dataKey="realGoldReturnPct"
                      name={`بازده واقعی طلا (${result.goldBenchmarkSymbol} %)`}
                      stroke="#d97706"
                      strokeWidth={2.4}
                      baseValue={0}
                      fill="url(#contractionGoldFill)"
                      dot={{ r: 3.5, fill: '#d97706' }}
                      connectNulls={false}
                      isAnimationActive={false}
                    />
                  )}
                </>
              )}
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>
    </section>
  );
}
