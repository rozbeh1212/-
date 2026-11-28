'use client';

import React, { useState, useSyncExternalStore } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Activity,
  AlertTriangle,
  Clock,
  Cpu,
  Gauge,
  ShieldAlert,
} from 'lucide-react';
import { StrategyDiagnosticsPayload } from '@/lib/quant/executionDiagnostics';
import { formatScaledCapital } from '@/lib/quant/persianFormat';
import { ScenarioRunRow } from '@/lib/quant/scenarioMatrix';

interface StrategyDiagnosticsPanelProps {
  payload: StrategyDiagnosticsPayload;
  scenarioRows?: ScenarioRunRow[];
  onSelectScenarioId?: (scenarioId: string) => void;
  onGoToDataTab?: () => void;
}

type LatencyViewMode = 'order_delay' | 'compute_ms';

const emptySubscribe = () => () => {};

function useIsClient(): boolean {
  return useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
}

interface HistogramTooltipEntry {
  value?: number | string | null;
  payload?: {
    rangeLabel?: string;
    pct?: number;
    shortLabelFa?: string;
    codeKey?: string;
    avgSlippageBps?: number;
    avgLatencyDays?: number;
    totalTrades?: number;
  };
}

function SlippageTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: HistogramTooltipEntry[];
}) {
  if (!active || !payload || payload.length === 0) return null;
  const item = payload[0];
  const row = item.payload;
  const count = Number(item.value ?? 0);
  return (
    <div
      dir="rtl"
      className="bg-white/95 border border-slate-200 rounded-lg px-3 py-2 shadow-sm text-xs text-slate-800 min-w-[185px]"
    >
      <div className="font-semibold text-slate-900 pb-1 mb-1 border-b border-slate-100 flex items-center justify-between gap-2">
        <span>بازه لغزش:</span>
        <span className="ltr-isolate font-mono" dir="ltr">
          {row?.rangeLabel ?? '—'}
        </span>
      </div>
      <div className="flex items-center justify-between gap-3">
        <span className="text-slate-600">تعداد معامله:</span>
        <span className="ltr-isolate font-mono font-semibold text-slate-900" dir="ltr">
          {count} ({(row?.pct ?? 0).toFixed(1)}%)
        </span>
      </div>
    </div>
  );
}

function LatencyTooltip({
  active,
  payload,
  mode,
}: {
  active?: boolean;
  payload?: HistogramTooltipEntry[];
  mode: LatencyViewMode;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const item = payload[0];
  const row = item.payload;
  const val = Number(item.value ?? 0);

  if (mode === 'compute_ms') {
    return (
      <div
        dir="rtl"
        className="bg-white/95 border border-slate-200 rounded-lg px-3 py-2 shadow-sm text-xs text-slate-800 min-w-[215px]"
      >
        <div className="font-semibold text-slate-900 pb-1 mb-1 border-b border-slate-100">
          {row?.shortLabelFa ?? '—'}
        </div>
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-3">
            <span className="text-slate-600">زمان اجرای موتور:</span>
            <span className="ltr-isolate font-mono font-semibold text-teal-800" dir="ltr">
              {val.toFixed(2)} ms
            </span>
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-slate-600">میانگین لغزش:</span>
            <span className="ltr-isolate font-mono font-medium text-slate-800" dir="ltr">
              {(row?.avgSlippageBps ?? 0).toFixed(1)} bps
            </span>
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-slate-600">معاملات / تاخیر:</span>
            <span className="ltr-isolate font-mono font-medium text-slate-700" dir="ltr">
              {row?.totalTrades ?? 0} tx · {(row?.avgLatencyDays ?? 0).toFixed(2)}D
            </span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      dir="rtl"
      className="bg-white/95 border border-slate-200 rounded-lg px-3 py-2 shadow-sm text-xs text-slate-800 min-w-[190px]"
    >
      <div className="font-semibold text-slate-900 pb-1 mb-1 border-b border-slate-100">
        {row?.rangeLabel ?? '—'}
      </div>
      <div className="flex items-center justify-between gap-3">
        <span className="text-slate-600">فراوانی اجرا:</span>
        <span className="ltr-isolate font-mono font-semibold text-slate-900" dir="ltr">
          {val} ({(row?.pct ?? 0).toFixed(1)}%)
        </span>
      </div>
    </div>
  );
}

export default function StrategyDiagnosticsPanel({
  payload,
  scenarioRows = [],
  onSelectScenarioId,
  onGoToDataTab,
}: StrategyDiagnosticsPanelProps) {
  const isClient = useIsClient();
  const [latencyMode, setLatencyMode] = useState<LatencyViewMode>('order_delay');
  const { summary } = payload;

  return (
    <section
      aria-label="پنل تشخیصی توزیع لغزش و تاخیر اجرای استراتژی"
      className="w-full bg-white border border-slate-200 rounded-xl p-5 space-y-4"
    >
      {/* Header + Scenario Selector */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-teal-700 shrink-0" />
            <h3 className="text-sm sm:text-base font-bold text-slate-900">
              پنل تشخیصی اجرای بک‌تست (توزیع لغزش و تاخیر)
            </h3>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            پایش واقعی هزینه اصطکاک بازار (
            <span className="ltr-isolate font-mono" dir="ltr">
              Almgren Impact + Gap bps
            </span>
            ) و تاخیر صف/پردازش موتور روی داده‌های TSETMC
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {scenarioRows.length > 0 && onSelectScenarioId && (
            <label className="block">
              <span className="sr-only">انتخاب سناریو برای تحلیل لغزش و تاخیر</span>
              <select
                value={payload.selectedScenarioId}
                onChange={(e) => onSelectScenarioId(e.target.value)}
                className="text-xs bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-800 font-medium focus:outline-none focus:border-teal-600 max-w-[260px]"
              >
                {scenarioRows.map((row) => (
                  <option key={row.spec.id} value={row.spec.id}>
                    {row.spec.codeKey}
                  </option>
                ))}
              </select>
            </label>
          )}
          <span
            dir="ltr"
            className={`ltr-isolate font-mono text-[10px] font-semibold border rounded px-2 py-0.5 ${
              payload.hasData
                ? 'text-teal-800 bg-teal-50 border-teal-200'
                : 'text-slate-600 bg-slate-100 border-slate-200'
            }`}
          >
            {payload.hasData ? `${summary.totalTradesAnalyzed} FILLS` : 'WAITING DATA'}
          </span>
        </div>
      </div>

      {/* 4 Diagnostic KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="border border-slate-200 bg-slate-50/70 rounded-lg p-3 space-y-1">
          <div className="flex items-center justify-between text-[11px] text-slate-600">
            <span className="font-semibold text-slate-800">میانگین / P95 لغزش</span>
            <Gauge className="w-3.5 h-3.5 text-teal-700 shrink-0" />
          </div>
          <div
            dir="ltr"
            className={`ltr-isolate text-lg font-bold font-mono leading-tight ${
              payload.hasData ? 'text-slate-900' : 'text-slate-400'
            }`}
          >
            {payload.hasData ? `${summary.avgSlippageBps.toFixed(1)} bps` : '—'}
          </div>
          <div className="text-[11px] text-slate-500 flex items-center justify-between">
            <span>صدک ۹۵٪ / سقف:</span>
            <span className="ltr-isolate font-mono font-medium text-slate-700" dir="ltr">
              {payload.hasData
                ? `${summary.p95SlippageBps.toFixed(1)} / ${summary.maxSlippageBps.toFixed(1)}`
                : '—'}
            </span>
          </div>
        </div>

        <div className="border border-slate-200 bg-slate-50/70 rounded-lg p-3 space-y-1">
          <div className="flex items-center justify-between text-[11px] text-slate-600">
            <span className="font-semibold text-slate-800">تاخیر اجرای سفارش</span>
            <Clock className="w-3.5 h-3.5 text-sky-700 shrink-0" />
          </div>
          <div
            dir="ltr"
            className={`ltr-isolate text-lg font-bold font-mono leading-tight ${
              payload.hasData ? 'text-slate-900' : 'text-slate-400'
            }`}
          >
            {payload.hasData ? `${summary.avgLatencyDays.toFixed(2)} D` : '—'}
          </div>
          <div className="text-[11px] text-slate-500 flex items-center justify-between">
            <span>بیشترین تاخیر صف:</span>
            <span className="ltr-isolate font-mono font-medium text-slate-700" dir="ltr">
              {payload.hasData ? `${summary.maxLatencyDays} روز کاری` : '—'}
            </span>
          </div>
        </div>

        <div className="border border-slate-200 bg-slate-50/70 rounded-lg p-3 space-y-1">
          <div className="flex items-center justify-between text-[11px] text-slate-600">
            <span className="font-semibold text-slate-800">تاخیر پردازش موتور</span>
            <Cpu className="w-3.5 h-3.5 text-slate-700 shrink-0" />
          </div>
          <div
            dir="ltr"
            className={`ltr-isolate text-lg font-bold font-mono leading-tight ${
              payload.hasData ? 'text-teal-800' : 'text-slate-400'
            }`}
          >
            {payload.hasData ? `${summary.engineComputeMs.toFixed(2)} ms` : '—'}
          </div>
          <div className="text-[11px] text-slate-500 flex items-center justify-between">
            <span>تعداد اجرا:</span>
            <span className="ltr-isolate font-mono font-medium text-slate-700" dir="ltr">
              {payload.hasData ? `${summary.totalTradesAnalyzed} سفارش` : '—'}
            </span>
          </div>
        </div>

        <div className="border border-slate-200 bg-slate-50/70 rounded-lg p-3 space-y-1">
          <div className="flex items-center justify-between text-[11px] text-slate-600">
            <span className="font-semibold text-slate-800">کل هزینه لغزش و لغو صف</span>
            <AlertTriangle
              className={`w-3.5 h-3.5 shrink-0 ${
                summary.abortedOrdersCount > 0 ? 'text-amber-600' : 'text-slate-500'
              }`}
            />
          </div>
          <div
            dir="ltr"
            className={`ltr-isolate text-lg font-bold font-mono leading-tight ${
              payload.hasData ? 'text-rose-700' : 'text-slate-400'
            }`}
          >
            {payload.hasData
              ? formatScaledCapital(summary.totalSlippageCostToman)
              : '—'}
          </div>
          <div className="text-[11px] text-slate-500 flex items-center justify-between">
            <span>سفارش‌های ناموفق T+1:</span>
            <span className="ltr-isolate font-mono font-semibold text-slate-800" dir="ltr">
              {payload.hasData ? `${summary.abortedOrdersCount} لغو` : '—'}
            </span>
          </div>
        </div>
      </div>

      {/* Main Content: Blocked State vs Dual Recharts Histograms */}
      {!payload.hasData ? (
        <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-start gap-2.5 text-slate-700">
            <ShieldAlert className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="font-semibold text-slate-900">
                دیتای واقعی برای رسم هیستوگرام لغزش و تاخیر هنوز کامل نیست
              </div>
              <p className="text-slate-600">
                {payload.blockReason ??
                  'لطفاً فایل ZIP یا CSV واقعی شاخص طلا (لوتوس/عیار) را بارگذاری کنید تا توزیع لغزش (bps) و تاخیر T+1 محاسبه شود.'}
              </p>
            </div>
          </div>
          {onGoToDataTab && (
            <button
              type="button"
              onClick={onGoToDataTab}
              className="px-3.5 py-2 text-xs font-medium bg-teal-700 hover:bg-teal-800 text-white rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              بارگذاری فایل‌های واقعی
            </button>
          )}
        </div>
      ) : summary.totalTradesAnalyzed === 0 ? (
        <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
          <span>
            موتور بک‌تست در{' '}
            <strong className="ltr-isolate font-mono text-slate-900" dir="ltr">
              {summary.engineComputeMs.toFixed(2)} ms
            </strong>{' '}
            اجرا شد، اما در بازه همپوشانی فعلی هیچ سفارش خرید/فروشی با شرط ورود استراتژی{' '}
            <span className="ltr-isolate font-mono text-slate-800" dir="ltr">
              {payload.selectedScenarioCodeKey}
            </span>{' '}
            ثبت نشد.
          </span>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Chart 1: Slippage Distribution Histogram (bps) */}
          <div className="border border-slate-200 rounded-lg p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h4 className="text-xs sm:text-sm font-bold text-slate-900">
                  توزیع فراوانی لغزش معاملات (Slippage bps)
                </h4>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  تفکیک بازه‌های ضربه نقدینگی، لغزش انسانی و شکاف بازگشایی T+1
                </p>
              </div>
              <span className="ltr-isolate font-mono text-[10px] text-slate-500" dir="ltr">
                1 bps = 0.01%
              </span>
            </div>

            <div className="w-full h-[230px]" dir="ltr">
              {!isClient ? (
                <div className="w-full h-full rounded bg-slate-50 flex items-center justify-center text-xs text-slate-400">
                  در حال رسم نمودار لغزش...
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={payload.slippageHistogram}
                    margin={{ top: 8, right: 12, left: 0, bottom: 4 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis
                      dataKey="rangeLabel"
                      tick={{ fill: '#475569', fontSize: 11 }}
                      axisLine={{ stroke: '#cbd5e1' }}
                      tickLine={false}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fill: '#64748b', fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                      width={36}
                    />
                    <Tooltip content={<SlippageTooltip />} />
                    <Bar dataKey="count" radius={[4, 4, 0, 0]} isAnimationActive={false}>
                      {payload.slippageHistogram.map((bucket) => (
                        <Cell key={bucket.rangeLabel} fill={bucket.color} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>

          {/* Chart 2: Latency Distribution (Order Delay Days OR Engine Scenario Compute ms) */}
          <div className="border border-slate-200 rounded-lg p-4 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-xs sm:text-sm font-bold text-slate-900">
                  {latencyMode === 'order_delay'
                    ? 'توزیع تاخیر اجرای سفارش‌ها (Trading Days)'
                    : 'زمان پردازش شبیه‌سازی به تفکیک سناریو (ms)'}
                </h4>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {latencyMode === 'order_delay'
                    ? 'فاصله روز صدور سیگنال تا پر شدن سفارش در صف‌های TSETMC'
                    : 'توزیع زمان اجرای واقعی موتور Quant در ۸ سناریوی اصلی'}
                </p>
              </div>

              <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
                <button
                  type="button"
                  onClick={() => setLatencyMode('order_delay')}
                  className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                    latencyMode === 'order_delay'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  تاخیر سفارش (روز)
                </button>
                <button
                  type="button"
                  onClick={() => setLatencyMode('compute_ms')}
                  className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                    latencyMode === 'compute_ms'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  پردازش (ms)
                </button>
              </div>
            </div>

            <div className="w-full h-[230px]" dir="ltr">
              {!isClient ? (
                <div className="w-full h-full rounded bg-slate-50 flex items-center justify-center text-xs text-slate-400">
                  در حال رسم نمودار تاخیر...
                </div>
              ) : latencyMode === 'order_delay' ? (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={payload.latencyHistogram}
                    margin={{ top: 8, right: 12, left: 0, bottom: 4 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis
                      dataKey="dayBucket"
                      tick={{ fill: '#475569', fontSize: 11 }}
                      axisLine={{ stroke: '#cbd5e1' }}
                      tickLine={false}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fill: '#64748b', fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                      width={36}
                    />
                    <Tooltip content={<LatencyTooltip mode="order_delay" />} />
                    <Bar dataKey="count" radius={[4, 4, 0, 0]} isAnimationActive={false}>
                      {payload.latencyHistogram.map((bucket) => (
                        <Cell key={bucket.dayBucket} fill={bucket.color} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={payload.scenarioLatencies}
                    margin={{ top: 8, right: 12, left: 4, bottom: 4 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis
                      dataKey="shortAxisLabel"
                      tick={{ fill: '#475569', fontSize: 11 }}
                      axisLine={{ stroke: '#cbd5e1' }}
                      tickLine={false}
                      interval={0}
                    />
                    <YAxis
                      tick={{ fill: '#64748b', fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                      width={42}
                      tickFormatter={(v: number) => `${v.toFixed(0)}ms`}
                    />
                    <Tooltip content={<LatencyTooltip mode="compute_ms" />} />
                    <Bar dataKey="computeMs" radius={[4, 4, 0, 0]} isAnimationActive={false}>
                      {payload.scenarioLatencies.map((sc) => (
                        <Cell
                          key={sc.id}
                          fill={sc.isSelected ? '#0f766e' : '#64748b'}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
