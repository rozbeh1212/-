'use client';

import React, { useMemo, useState, useSyncExternalStore } from 'react';
import {
  Area,
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  buildAnnualMacroSeries,
  buildInflationAdjustedAssetSeries,
} from '@/lib/quant/macroChartData';
import { BacktestResult, FeatureFlags } from '@/lib/quant/types';

interface MacroTrendsChartProps {
  result: BacktestResult;
  flags: FeatureFlags;
  onGoToDataTab?: () => void;
}

type ChartViewTab = 'real_assets' | 'macro_rates' | 'fx_gap';

interface TooltipPayloadItem {
  name?: string;
  value?: number | string | null;
  color?: string;
  dataKey?: string | number;
}

interface MacroTooltipProps {
  active?: boolean;
  payload?: TooltipPayloadItem[];
  label?: string | number;
  mode: 'index' | 'pct' | 'fx';
}

const emptySubscribe = () => () => {};

function useIsClient(): boolean {
  return useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
}

function formatTooltipNumber(val: number, dataKey: string | number | undefined, mode: 'index' | 'pct' | 'fx'): string {
  if (mode === 'fx') {
    if (dataKey === 'fxGapPct') return `${val.toFixed(1)}%`;
    return `${Math.round(val).toLocaleString('en-US')} تومان`;
  }
  if (mode === 'pct') {
    const sign = val > 0 ? '+' : '';
    return `${sign}${val.toFixed(1)}%`;
  }
  return val.toFixed(1);
}

function MacroCustomTooltip({ active, payload, label, mode }: MacroTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const validItems = payload.filter(
    (entry) => entry.value !== null && entry.value !== undefined && Number.isFinite(Number(entry.value))
  );
  if (validItems.length === 0) return null;

  return (
    <div
      dir="rtl"
      className="bg-white/95 border border-slate-200 rounded-lg px-3.5 py-2.5 shadow-sm text-xs text-slate-800 min-w-[210px]"
    >
      <div className="font-semibold text-slate-900 pb-1.5 mb-1.5 border-b border-slate-100 font-mono tabular-nums">
        {String(label ?? '')}
      </div>
      <div className="space-y-1">
        {validItems.map((item, idx) => {
          const num = Number(item.value);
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
              <span
                dir="ltr"
                className="font-mono tabular-nums font-semibold text-slate-900"
              >
                {formatTooltipNumber(num, item.dataKey, mode)}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function MacroTrendsChart({
  result,
  flags,
  onGoToDataTab,
}: MacroTrendsChartProps) {
  const isClient = useIsClient();
  const [activeView, setActiveView] = useState<ChartViewTab>('real_assets');
  const [inflationMode, setInflationMode] = useState<'real' | 'nominal'>('real');

  const annualSeries = useMemo(
    () => buildAnnualMacroSeries(result.blocked ? [] : result.yearlyPerformance),
    [result.blocked, result.yearlyPerformance]
  );

  const assetSeries = useMemo(
    () =>
      buildInflationAdjustedAssetSeries(
        result.blocked ? [] : result.equityCurve,
        140
      ),
    [result.blocked, result.equityCurve]
  );

  const { summary, points } = assetSeries;
  const strategyTitle = flags.USE_V28_1_HYBRID_KISS
    ? 'سبد بنکدار V28.1'
    : flags.USE_RELATIVE_GOLD_ROTATION
    ? 'سبد بنکدار V28'
    : 'سبد بنکدار V27';
  const latestAnnual = annualSeries[annualSeries.length - 1];

  return (
    <section
      aria-label="نمودار روند کلان اقتصاد و عملکرد تعدیل‌شده با تورم"
      className="bg-white border border-slate-200 rounded-xl p-5"
    >
      {/* Header & Primary Mode Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-100">
        <div>
          <h3 className="text-base font-semibold text-slate-900">
            روندهای کلان اقتصاد (CPI، اخزا، دلار) و بازده واقعی تعدیل‌شده با تورم
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            {summary.hasBacktestData
              ? `مقایسه قدرت خرید واقعی ${strategyTitle}، بنچمارک طلا (${result.goldBenchmarkSymbol}) و اوراق اخزا از ${summary.startJDate} تا ${summary.endJDate}`
              : 'سری تاریخی واقعی مرکز آمار، بانک مرکزی و بازار بدهی (۱۳۹۹ تا آبان ۱۴۰۵)'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
          <button
            type="button"
            onClick={() => setActiveView('real_assets')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              activeView === 'real_assets'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            عملکرد واقعی در برابر تورم
          </button>
          <button
            type="button"
            onClick={() => setActiveView('macro_rates')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              activeView === 'macro_rates'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            CPI در برابر اخزا و طلا (۱۳۹۹–۱۴۰۵)
          </button>
          <button
            type="button"
            onClick={() => setActiveView('fx_gap')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              activeView === 'fx_gap'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            دلار نیما / آزاد و شکاف ارزی
          </button>
        </div>
      </div>

      {/* KPI Context Strip (Real Macro Summary) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 py-3.5 border-b border-slate-100">
        {summary.hasBacktestData ? (
          <>
            <div className="border border-slate-100 bg-slate-50/70 rounded-lg px-3 py-2">
              <div className="text-[11px] text-slate-500">
                شاخص قدرت خرید {strategyTitle} (پایه ۱۰۰)
              </div>
              <div
                dir="ltr"
                className={`mt-1 text-base font-bold font-mono tabular-nums ${
                  summary.latestStrategyRealIndex >= 100
                    ? 'text-teal-700'
                    : 'text-rose-700'
                }`}
              >
                {summary.latestStrategyRealIndex.toFixed(1)}
              </div>
            </div>
            <div className="border border-slate-100 bg-slate-50/70 rounded-lg px-3 py-2">
              <div className="text-[11px] text-slate-500">
                شاخص قدرت خرید طلا ({result.goldBenchmarkSymbol})
              </div>
              <div
                dir="ltr"
                className="mt-1 text-base font-bold font-mono tabular-nums text-amber-700"
              >
                {summary.latestGoldRealIndex.toFixed(1)}
              </div>
            </div>
            <div className="border border-slate-100 bg-slate-50/70 rounded-lg px-3 py-2">
              <div className="text-[11px] text-slate-500">
                قدرت خرید نگهداری اخزا (پایه ۱۰۰)
              </div>
              <div
                dir="ltr"
                className={`mt-1 text-base font-bold font-mono tabular-nums ${
                  summary.latestAkhzaRealIndex >= 100
                    ? 'text-slate-800'
                    : 'text-rose-700'
                }`}
              >
                {summary.latestAkhzaRealIndex.toFixed(1)}
              </div>
            </div>
            <div className="border border-slate-100 bg-slate-50/70 rounded-lg px-3 py-2">
              <div className="text-[11px] text-slate-500">
                تورم تجمعی CPI در بازه همپوشانی
              </div>
              <div
                dir="ltr"
                className="mt-1 text-base font-bold font-mono tabular-nums text-slate-900"
              >
                +{summary.cpiCumulativePct.toFixed(1)}%
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="border border-slate-100 bg-slate-50/70 rounded-lg px-3 py-2">
              <div className="text-[11px] text-slate-500">نرخ تورم سال ۱۴۰۵ (CPI)</div>
              <div
                dir="ltr"
                className="mt-1 text-base font-bold font-mono tabular-nums text-rose-700"
              >
                {latestAnnual.cpiAnnualPct.toFixed(1)}%
              </div>
            </div>
            <div className="border border-slate-100 bg-slate-50/70 rounded-lg px-3 py-2">
              <div className="text-[11px] text-slate-500">بازده موثر اخزا ۱۴۰۵</div>
              <div
                dir="ltr"
                className="mt-1 text-base font-bold font-mono tabular-nums text-teal-700"
              >
                {latestAnnual.akhzaYtmPct.toFixed(1)}%
              </div>
            </div>
            <div className="border border-slate-100 bg-slate-50/70 rounded-lg px-3 py-2">
              <div className="text-[11px] text-slate-500">
                قدرت خرید واقعی اخزا (۱۳۹۹=۱۰۰ تا ۱۴۰۵)
              </div>
              <div
                dir="ltr"
                className="mt-1 text-base font-bold font-mono tabular-nums text-rose-700"
              >
                {latestAnnual.akhzaRealIndex.toFixed(1)}
              </div>
            </div>
            <div className="border border-slate-100 bg-slate-50/70 rounded-lg px-3 py-2">
              <div className="text-[11px] text-slate-500">
                دلار آزاد / شکاف ارزی ۱۴۰۵
              </div>
              <div
                dir="ltr"
                className="mt-1 text-base font-bold font-mono tabular-nums text-slate-900"
              >
                {latestAnnual.usdFree.toLocaleString('en-US')} ({latestAnnual.fxGapPct.toFixed(1)}%)
              </div>
            </div>
          </>
        )}
      </div>

      {/* Sub-control bar for Real vs Nominal when in Real Assets view with backtest */}
      {activeView === 'real_assets' && (
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 pb-1">
          {summary.hasBacktestData ? (
            <>
              <span className="text-xs text-slate-600">
                {inflationMode === 'real'
                  ? 'تمامی منحنی‌ها به شاخص ۱۰۰ در روز شروع همپوشانی نرمال‌سازی و بر شاخص تورم CPI تقسیم شده‌اند (ارزش بالای ۱۰۰ = رشد قدرت خرید واقعی).'
                  : 'مقایسه شاخص رشد اسمی سبد، بنچمارک طلا و اخزا در برابر رشد شاخص تجمعی تورم CPI (پایه ۱۰۰).'}
              </span>
              <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
                <button
                  type="button"
                  onClick={() => setInflationMode('real')}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    inflationMode === 'real'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  تعدیل‌شده با تورم (Real)
                </button>
                <button
                  type="button"
                  onClick={() => setInflationMode('nominal')}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    inflationMode === 'nominal'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  اسمی در برابر CPI
                </button>
              </div>
            </>
          ) : (
            <div className="w-full flex flex-wrap items-center justify-between gap-3 bg-amber-50/70 border border-amber-200 rounded-lg px-3.5 py-2">
              <span className="text-xs text-amber-900">
                نمودار زیر فرسایش قدرت خرید واقعی نگهداری اوراق اخزا در برابر تورم CPI (۱۳۹۹–۱۴۰۵) را نمایش می‌دهد. برای رسم مسیر سبد و طلا، فایل طلا (لوتوس یا عیار) را بارگذاری کنید.
              </span>
              {onGoToDataTab && (
                <button
                  type="button"
                  onClick={onGoToDataTab}
                  className="px-3 py-1 text-xs font-medium bg-teal-700 hover:bg-teal-800 text-white rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  آپلود CSV طلا
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Recharts Canvas Container (LTR axis progression + fixed pixel height) */}
      <div dir="ltr" className="mt-3 w-full h-[340px] min-w-0">
        {!isClient ? (
          <div className="w-full h-full rounded-lg bg-slate-50 border border-slate-100" />
        ) : activeView === 'real_assets' && summary.hasBacktestData ? (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart
              data={points}
              margin={{ top: 12, right: 16, left: 4, bottom: 8 }}
            >
              <defs>
                <linearGradient id="bankerRealFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#0f766e" stopOpacity={0.18} />
                  <stop offset="95%" stopColor="#0f766e" stopOpacity={0.01} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis
                dataKey="jDate"
                tick={{ fontSize: 11, fill: '#64748b' }}
                tickLine={false}
                axisLine={{ stroke: '#e2e8f0' }}
                minTickGap={34}
                tickFormatter={(val: string) => val.slice(0, 7)}
              />
              <YAxis
                width={54}
                domain={['auto', 'auto']}
                padding={{ top: 14, bottom: 10 }}
                tick={{ fontSize: 11, fill: '#64748b' }}
                tickLine={false}
                axisLine={false}
                tickFormatter={(val: number) => `${Math.round(val)}`}
              />
              <Tooltip content={<MacroCustomTooltip mode="index" />} />
              <Legend
                wrapperStyle={{
                  fontSize: '12px',
                  paddingTop: '10px',
                  direction: 'rtl',
                }}
              />
              <ReferenceLine
                y={100}
                stroke="#94a3b8"
                strokeDasharray="4 4"
                label={{
                  value: 'پایه ۱۰۰',
                  position: 'insideTopLeft',
                  fill: '#64748b',
                  fontSize: 11,
                }}
              />

              {inflationMode === 'real' ? (
                <>
                  <Area
                    type="monotone"
                    dataKey="strategyRealIndex"
                    name={`${strategyTitle} (واقعی)`}
                    stroke="#0f766e"
                    strokeWidth={2.4}
                    baseValue="dataMin"
                    fill="url(#bankerRealFill)"
                    dot={false}
                    isAnimationActive={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="goldRealIndex"
                    name={`بنچمارک طلا ${result.goldBenchmarkSymbol} (واقعی)`}
                    stroke="#d97706"
                    strokeWidth={2}
                    dot={false}
                    isAnimationActive={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="akhzaRealIndex"
                    name="اخزا مرکب (واقعی)"
                    stroke="#475569"
                    strokeWidth={1.8}
                    strokeDasharray="5 4"
                    dot={false}
                    isAnimationActive={false}
                  />
                </>
              ) : (
                <>
                  <Area
                    type="monotone"
                    dataKey="strategyNominalIndex"
                    name={`${strategyTitle} (اسمی)`}
                    stroke="#0f766e"
                    strokeWidth={2.4}
                    baseValue="dataMin"
                    fill="url(#bankerRealFill)"
                    dot={false}
                    isAnimationActive={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="goldNominalIndex"
                    name={`بنچمارک طلا ${result.goldBenchmarkSymbol} (اسمی)`}
                    stroke="#d97706"
                    strokeWidth={2}
                    dot={false}
                    isAnimationActive={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="akhzaNominalIndex"
                    name="اخزا مرکب (اسمی)"
                    stroke="#475569"
                    strokeWidth={1.8}
                    dot={false}
                    isAnimationActive={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="cpiIndexScaled"
                    name="شاخص تجمعی تورم CPI"
                    stroke="#be123c"
                    strokeWidth={2}
                    strokeDasharray="5 4"
                    dot={false}
                    isAnimationActive={false}
                  />
                </>
              )}
            </ComposedChart>
          </ResponsiveContainer>
        ) : activeView === 'real_assets' ? (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart
              data={annualSeries}
              margin={{ top: 12, right: 16, left: 4, bottom: 8 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis
                dataKey="yearLabel"
                tick={{ fontSize: 11, fill: '#64748b' }}
                tickLine={false}
                axisLine={{ stroke: '#e2e8f0' }}
              />
              <YAxis
                width={56}
                tick={{ fontSize: 11, fill: '#64748b' }}
                tickLine={false}
                axisLine={false}
              />
              <Tooltip content={<MacroCustomTooltip mode="index" />} />
              <Legend
                wrapperStyle={{
                  fontSize: '12px',
                  paddingTop: '10px',
                  direction: 'rtl',
                }}
              />
              <ReferenceLine y={100} stroke="#94a3b8" strokeDasharray="4 4" />
              <Line
                type="monotone"
                dataKey="cpiCompoundIndex"
                name="شاخص تجمعی تورم CPI (۱۳۹۹=۱۰۰)"
                stroke="#be123c"
                strokeWidth={2.4}
                dot={{ r: 3 }}
                isAnimationActive={false}
              />
              <Line
                type="monotone"
                dataKey="akhzaCompoundIndex"
                name="رشد اسمی تجمعی اخزا"
                stroke="#0f766e"
                strokeWidth={2.2}
                dot={{ r: 3 }}
                isAnimationActive={false}
              />
              <Line
                type="monotone"
                dataKey="akhzaRealIndex"
                name="قدرت خرید واقعی اخزا (اخزا / CPI)"
                stroke="#d97706"
                strokeWidth={2.2}
                strokeDasharray="5 4"
                dot={{ r: 3 }}
                isAnimationActive={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
        ) : activeView === 'macro_rates' ? (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart
              data={annualSeries}
              margin={{ top: 12, right: 16, left: 4, bottom: 8 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis
                dataKey="yearLabel"
                tick={{ fontSize: 11, fill: '#64748b' }}
                tickLine={false}
                axisLine={{ stroke: '#e2e8f0' }}
              />
              <YAxis
                width={52}
                tick={{ fontSize: 11, fill: '#64748b' }}
                tickLine={false}
                axisLine={false}
                tickFormatter={(val: number) => `${val}%`}
              />
              <Tooltip content={<MacroCustomTooltip mode="pct" />} />
              <Legend
                wrapperStyle={{
                  fontSize: '12px',
                  paddingTop: '10px',
                  direction: 'rtl',
                }}
              />
              <ReferenceLine y={0} stroke="#cbd5e1" />
              <Bar
                dataKey="cpiAnnualPct"
                name="تورم سالانه CPI (%)"
                fill="#e11d48"
                radius={[4, 4, 0, 0]}
                maxBarSize={32}
                isAnimationActive={false}
              />
              <Bar
                dataKey="akhzaYtmPct"
                name="بازده موثر اخزا (%)"
                fill="#0f766e"
                radius={[4, 4, 0, 0]}
                maxBarSize={32}
                isAnimationActive={false}
              />
              <Line
                type="monotone"
                dataKey="fixedIncomeEtfPct"
                name="سود ETF درآمد ثابت (%)"
                stroke="#0284c7"
                strokeWidth={2}
                strokeDasharray="4 4"
                dot={{ r: 3 }}
                isAnimationActive={false}
              />
              {summary.hasBacktestData && (
                <>
                  <Line
                    type="monotone"
                    dataKey="goldReturnPct"
                    name={`بازده سالانه طلا (${result.goldBenchmarkSymbol}) %`}
                    stroke="#d97706"
                    strokeWidth={2.4}
                    dot={{ r: 3.5 }}
                    connectNulls={false}
                    isAnimationActive={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="strategyReturnPct"
                    name={`بازده سالانه ${strategyTitle} %`}
                    stroke="#059669"
                    strokeWidth={2.4}
                    dot={{ r: 3.5 }}
                    connectNulls={false}
                    isAnimationActive={false}
                  />
                </>
              )}
            </ComposedChart>
          </ResponsiveContainer>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart
              data={annualSeries}
              margin={{ top: 12, right: 12, left: 10, bottom: 8 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis
                dataKey="yearLabel"
                tick={{ fontSize: 11, fill: '#64748b' }}
                tickLine={false}
                axisLine={{ stroke: '#e2e8f0' }}
              />
              <YAxis
                yAxisId="fx"
                width={64}
                tick={{ fontSize: 11, fill: '#64748b' }}
                tickLine={false}
                axisLine={false}
                tickFormatter={(val: number) => `${Math.round(val / 1000)}k`}
              />
              <YAxis
                yAxisId="pct"
                orientation="right"
                width={48}
                tick={{ fontSize: 11, fill: '#be123c' }}
                tickLine={false}
                axisLine={false}
                tickFormatter={(val: number) => `${val}%`}
              />
              <Tooltip content={<MacroCustomTooltip mode="fx" />} />
              <Legend
                wrapperStyle={{
                  fontSize: '12px',
                  paddingTop: '10px',
                  direction: 'rtl',
                }}
              />
              <Bar
                yAxisId="fx"
                dataKey="usdOfficialNima"
                name="دلار نیما / تجاری (تومان)"
                fill="#475569"
                radius={[4, 4, 0, 0]}
                maxBarSize={32}
                isAnimationActive={false}
              />
              <Bar
                yAxisId="fx"
                dataKey="usdFree"
                name="دلار آزاد (تومان)"
                fill="#d97706"
                radius={[4, 4, 0, 0]}
                maxBarSize={32}
                isAnimationActive={false}
              />
              <Line
                yAxisId="pct"
                type="monotone"
                dataKey="fxGapPct"
                name="شکاف ارزی (%)"
                stroke="#be123c"
                strokeWidth={2.4}
                dot={{ r: 3.5 }}
                isAnimationActive={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
        )}
      </div>
    </section>
  );
}
