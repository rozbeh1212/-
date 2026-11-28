'use client';

import React, { useMemo, useState, useSyncExternalStore } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { StrategyReturnsPayload } from '@/lib/quant/strategyChartData';

interface StrategyReturnsChartProps {
  payload: StrategyReturnsPayload;
  onGoToDataTab?: () => void;
}

type ReturnMetricMode = 'return_pct' | 'equity_b';

interface TooltipEntry {
  name?: string;
  value?: number | string | null;
  color?: string;
  dataKey?: string | number;
  payload?: {
    jDate?: string;
    loadedAssetPriceToman?: number | null;
  };
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: TooltipEntry[];
  label?: string | number;
  mode: ReturnMetricMode;
  isAssetPreview?: boolean;
}

const emptySubscribe = () => () => {};

function useIsClient(): boolean {
  return useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
}

function StrategyTooltip({
  active,
  payload,
  label,
  mode,
  isAssetPreview = false,
}: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const valid = payload.filter(
    (entry) =>
      entry.value !== null &&
      entry.value !== undefined &&
      Number.isFinite(Number(entry.value))
  );
  if (valid.length === 0) return null;

  const rowPrice = valid[0]?.payload?.loadedAssetPriceToman;

  return (
    <div
      dir="rtl"
      className="bg-white/95 border border-slate-200 rounded-lg px-3.5 py-2.5 shadow-sm text-xs text-slate-800 min-w-[220px]"
    >
      <div className="font-semibold text-slate-900 pb-1.5 mb-1.5 border-b border-slate-100 flex items-center justify-between gap-2">
        <span>تاریخ شمسی:</span>
        <span className="ltr-isolate font-mono" dir="ltr">
          {String(label ?? '')}
        </span>
      </div>

      <div className="space-y-1">
        {valid.map((item, idx) => {
          const val = Number(item.value);
          const formatted =
            isAssetPreview || mode === 'return_pct'
              ? `${val >= 0 ? '+' : ''}${val.toFixed(1)}%`
              : `${val.toFixed(2)} B`;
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
                className="ltr-isolate font-mono tabular-nums font-semibold text-slate-900"
              >
                {formatted}
              </span>
            </div>
          );
        })}

        {isAssetPreview && typeof rowPrice === 'number' && (
          <div className="pt-1 mt-1 border-t border-slate-100 flex items-center justify-between gap-4 text-[11px]">
            <span className="text-slate-500">قیمت تعدیل‌شده (تومان):</span>
            <span className="ltr-isolate font-mono font-semibold text-slate-900" dir="ltr">
              {rowPrice.toLocaleString('en-US')} T
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

export default function StrategyReturnsChart({
  payload,
  onGoToDataTab,
}: StrategyReturnsChartProps) {
  const isClient = useIsClient();
  const [mode, setMode] = useState<ReturnMetricMode>('return_pct');
  const [visibleKeys, setVisibleKeys] = useState({
    v31: true,
    stress3: true,
    stress5: true,
    noLev: true,
    gold: true,
  });

  const toggleSeries = (key: keyof typeof visibleKeys) => {
    setVisibleKeys((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      if (!Object.values(next).some(Boolean)) return prev;
      return next;
    });
  };

  const latestPoint = payload.points[payload.points.length - 1];
  const latestAssetReturn = latestPoint?.loadedAssetReturnPct ?? null;

  const seriesMeta = useMemo(
    () => [
      {
        key: 'v31' as const,
        dataKey: mode === 'return_pct' ? 'v31ReturnPct' : 'v31EquityB',
        name: 'بنکدار آنلاین V31',
        color: '#0f766e',
        dashed: false,
      },
      {
        key: 'stress3' as const,
        dataKey: mode === 'return_pct' ? 'v31Stress3ReturnPct' : 'v31Stress3EquityB',
        name: 'V31 استرس ۳٪',
        color: '#d97706',
        dashed: false,
      },
      {
        key: 'stress5' as const,
        dataKey: mode === 'return_pct' ? 'v31Stress5ReturnPct' : 'v31Stress5EquityB',
        name: 'V31 استرس ۵٪',
        color: '#be123c',
        dashed: false,
      },
      {
        key: 'noLev' as const,
        dataKey: mode === 'return_pct' ? 'v31NoLevReturnPct' : 'v31NoLevEquityB',
        name: 'V31 بدون اهرمی',
        color: '#2563eb',
        dashed: false,
      },
      {
        key: 'gold' as const,
        dataKey: mode === 'return_pct' ? 'goldReturnPct' : 'goldEquityB',
        name: `بنچمارک طلا (${payload.goldBenchmarkSymbol ?? 'طلا'})`,
        color: '#b45309',
        dashed: true,
      },
    ],
    [mode, payload.goldBenchmarkSymbol]
  );

  return (
    <section
      aria-label="نمودار بازدهی بنکدار آنلاین V31"
      className="w-full bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-4 pb-3 border-b border-slate-100">
        <div>
          <h3 className="text-sm sm:text-base font-bold text-slate-900">
            نمودار مقایسه بازدهی بنکدار آنلاین V31 و استرس‌تست‌ها
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            {payload.blocked
              ? payload.primaryLoadedSymbol
                ? `پیش‌نمایش سری واقعی نماد «${payload.primaryLoadedSymbol}» (${payload.startJDate} تا ${payload.endJDate}) — برای مقایسه V31 و استرس‌تست‌ها، فایل CSV طلا را بارگذاری کنید`
                : 'در انتظار بارگذاری فایل‌های واقعی TSETMC برای رسم نمودار بازدهی V31'
              : `مقایسه پیوسته V31 استاندارد، استرس ۳٪، استرس خشن ۵٪ و V31 بدون اهرمی در برابر طلا (${payload.goldBenchmarkSymbol}) از ${payload.startJDate} تا ${payload.endJDate}`}
          </p>
        </div>

        {!payload.blocked ? (
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setMode('return_pct')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                mode === 'return_pct'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              بازده تجمعی (%)
            </button>
            <button
              type="button"
              onClick={() => setMode('equity_b')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                mode === 'equity_b'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              ارزش سبد (میلیارد تومان)
            </button>
          </div>
        ) : (
          onGoToDataTab && (
            <button
              type="button"
              onClick={onGoToDataTab}
              className="px-3.5 py-2 text-xs font-medium bg-teal-700 hover:bg-teal-800 text-white rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              آپلود CSV طلا و اجرای مقایسه
            </button>
          )
        )}
      </div>

      {!payload.blocked && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {seriesMeta.map((s) => {
            const active = visibleKeys[s.key];
            const summary = payload.summaries.find((sum) =>
              s.key === 'v31'
                ? sum.id === 'v31_core'
                : s.key === 'stress3'
                ? sum.id === 'v31_pessimistic_3pct_stress'
                : s.key === 'stress5'
                ? sum.id === 'v31_brutal_5pct_stress'
                : s.key === 'noLev'
                ? sum.id === 'v31_no_leveraged_sniper'
                : false
            );
            const cagr = s.key === 'gold' ? payload.goldCagrPct : summary?.cagrPct;
            return (
              <button
                key={s.key}
                type="button"
                aria-pressed={active}
                onClick={() => toggleSeries(s.key)}
                className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors flex items-center gap-2 whitespace-nowrap ${
                  active
                    ? 'bg-white border-slate-300 text-slate-900'
                    : 'bg-slate-50 border-slate-200 text-slate-400'
                }`}
              >
                <span
                  className={`w-3.5 inline-block shrink-0 ${
                    s.dashed ? 'border-t-2 border-dashed' : 'h-0.5'
                  }`}
                  style={{
                    backgroundColor: s.dashed
                      ? 'transparent'
                      : active
                      ? s.color
                      : '#cbd5e1',
                    borderColor: s.dashed
                      ? active
                        ? s.color
                        : '#cbd5e1'
                      : undefined,
                  }}
                />
                <span>{s.name}</span>
                {typeof cagr === 'number' && (
                  <span className="ltr-isolate font-mono text-[11px] font-semibold" dir="ltr">
                    ({cagr >= 0 ? '+' : ''}
                    {cagr.toFixed(1)}%)
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {payload.blocked && payload.primaryLoadedSymbol && latestAssetReturn !== null && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs">
          <div className="text-slate-700">
            روند واقعی قیمت نماد بارگذاری‌شده ({payload.primaryLoadedSymbol}):{' '}
            <strong className="ltr-isolate font-mono text-teal-800" dir="ltr">
              {latestAssetReturn >= 0 ? '+' : ''}
              {latestAssetReturn.toFixed(1)}%
            </strong>{' '}
            از{' '}
            <span className="ltr-isolate font-mono" dir="ltr">
              {payload.startJDate}
            </span>
          </div>
          <div className="text-slate-500">
            مقایسه سناریوهای V31 پس از افزودن فایل طلا (عیار/کهربا/لوتوس) فعال می‌شود
          </div>
        </div>
      )}

      <div className="w-full flex-1 min-h-[310px]" dir="ltr">
        {!isClient ? (
          <div className="w-full h-full rounded-lg bg-slate-50 border border-slate-100 flex items-center justify-center text-xs text-slate-400">
            در حال بارگذاری نمودار...
          </div>
        ) : payload.points.length === 0 ? (
          <div className="w-full h-full rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-center text-xs text-slate-500">
            هیچ داده واقعی برای رسم نمودار بارگذاری نشده است.
          </div>
        ) : payload.blocked ? (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart
              data={payload.points}
              margin={{ top: 10, right: 16, left: 6, bottom: 4 }}
            >
              <defs>
                <linearGradient id="loadedAssetFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#0f766e" stopOpacity={0.22} />
                  <stop offset="95%" stopColor="#0f766e" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis
                dataKey="jDate"
                tick={{ fill: '#64748b', fontSize: 11 }}
                tickFormatter={(v: string) => (v ? v.slice(0, 7) : '')}
                minTickGap={28}
              />
              <YAxis
                tick={{ fill: '#64748b', fontSize: 11 }}
                tickFormatter={(v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(0)}%`}
                width={56}
              />
              <ReferenceLine y={0} stroke="#94a3b8" strokeDasharray="3 3" />
              <Tooltip content={<StrategyTooltip mode="return_pct" isAssetPreview />} />
              <Area
                type="monotone"
                dataKey="loadedAssetReturnPct"
                name={`بازده تجمعی واقعی ${payload.primaryLoadedSymbol ?? ''}`}
                stroke="#0f766e"
                strokeWidth={2.2}
                fill="url(#loadedAssetFill)"
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart
              data={payload.points}
              margin={{ top: 10, right: 16, left: 8, bottom: 4 }}
            >
              <defs>
                <linearGradient id="v31StratFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#0f766e" stopOpacity={0.2} />
                  <stop offset="95%" stopColor="#0f766e" stopOpacity={0.01} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis
                dataKey="jDate"
                tick={{ fill: '#64748b', fontSize: 11 }}
                tickFormatter={(v: string) => (v ? v.slice(0, 7) : '')}
                minTickGap={28}
              />
              <YAxis
                tick={{ fill: '#64748b', fontSize: 11 }}
                tickFormatter={(v: number) =>
                  mode === 'return_pct'
                    ? `${v >= 0 ? '+' : ''}${v.toFixed(0)}%`
                    : `${v.toFixed(0)}B`
                }
                width={58}
              />
              <ReferenceLine
                y={mode === 'return_pct' ? 0 : 66}
                stroke="#94a3b8"
                strokeDasharray="3 3"
              />
              <Tooltip content={<StrategyTooltip mode={mode} />} />

              {visibleKeys.v31 && (
                <Area
                  type="monotone"
                  dataKey={mode === 'return_pct' ? 'v31ReturnPct' : 'v31EquityB'}
                  name="بنکدار آنلاین V31"
                  stroke="#0f766e"
                  strokeWidth={2.7}
                  fill="url(#v31StratFill)"
                  isAnimationActive={false}
                />
              )}
              {visibleKeys.stress3 && (
                <Line
                  type="monotone"
                  dataKey={mode === 'return_pct' ? 'v31Stress3ReturnPct' : 'v31Stress3EquityB'}
                  name="V31 استرس ۳٪"
                  stroke="#d97706"
                  strokeWidth={2.1}
                  dot={false}
                  isAnimationActive={false}
                />
              )}
              {visibleKeys.stress5 && (
                <Line
                  type="monotone"
                  dataKey={mode === 'return_pct' ? 'v31Stress5ReturnPct' : 'v31Stress5EquityB'}
                  name="V31 استرس ۵٪"
                  stroke="#be123c"
                  strokeWidth={2.0}
                  dot={false}
                  isAnimationActive={false}
                />
              )}
              {visibleKeys.noLev && (
                <Line
                  type="monotone"
                  dataKey={mode === 'return_pct' ? 'v31NoLevReturnPct' : 'v31NoLevEquityB'}
                  name="V31 بدون اهرمی"
                  stroke="#2563eb"
                  strokeWidth={1.9}
                  dot={false}
                  isAnimationActive={false}
                />
              )}
              {visibleKeys.gold && (
                <Line
                  type="monotone"
                  dataKey={mode === 'return_pct' ? 'goldReturnPct' : 'goldEquityB'}
                  name={`بنچمارک طلا (${payload.goldBenchmarkSymbol ?? 'طلا'})`}
                  stroke="#b45309"
                  strokeWidth={2.0}
                  strokeDasharray="5 3"
                  dot={false}
                  isAnimationActive={false}
                />
              )}
            </ComposedChart>
          </ResponsiveContainer>
        )}
      </div>
    </section>
  );
}
