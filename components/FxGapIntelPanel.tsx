'use client';

import React from 'react';
import {
  AlertTriangle,
  Database,
  Scale,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { FxGapIntelReport, FxGapTimelinePoint } from '@/lib/quant/executionIntelAudit';

export interface FxGapIntelPanelProps {
  report: FxGapIntelReport;
  onGoToDataTab: () => void;
}

interface FxGapTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: FxGapTimelinePoint }>;
}

function FxGapTooltipContent({ active, payload }: FxGapTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const pt = payload[0].payload;
  return (
    <div className="bg-white border border-slate-200 rounded-lg px-3 py-2 shadow-sm text-xs space-y-1 text-right">
      <div dir="ltr" className="font-mono tabular-nums font-bold text-slate-900">
        {pt.jDate}
      </div>
      <div className="text-slate-600 flex items-center justify-between gap-4">
        <span>شکاف ارزی:</span>
        <strong dir="ltr" className="font-mono tabular-nums text-teal-800">
          {pt.fxGapPct.toFixed(1)}%
        </strong>
      </div>
      <div className="text-slate-600 flex items-center justify-between gap-4">
        <span>دلار آزاد:</span>
        <span dir="ltr" className="font-mono tabular-nums text-slate-900">
          {pt.usdFreeToman.toLocaleString('en-US')} T
        </span>
      </div>
      <div className="text-slate-600 flex items-center justify-between gap-4">
        <span>دلار توافقی/نیما:</span>
        <span dir="ltr" className="font-mono tabular-nums text-slate-900">
          {pt.usdTavafoqiToman.toLocaleString('en-US')} T
        </span>
      </div>
    </div>
  );
}

export default function FxGapIntelPanel({
  report,
  onGoToDataTab,
}: FxGapIntelPanelProps) {
  const regimeToneClass =
    report.regime === 'SUPPRESSION_TRAP'
      ? 'text-rose-700'
      : report.regime === 'CONVERGENCE_RALLY'
        ? 'text-emerald-700'
        : 'text-slate-700';

  const chartStrokeColor =
    report.regime === 'SUPPRESSION_TRAP'
      ? '#be123c'
      : report.regime === 'CONVERGENCE_RALLY'
        ? '#047857'
        : '#0f766e';

  return (
    <section
      data-testid="v32-fx-gap-panel"
      className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {report.regime === 'SUPPRESSION_TRAP' ? (
              <ShieldAlert className="w-4 h-4 text-rose-700 shrink-0" />
            ) : report.regime === 'CONVERGENCE_RALLY' ? (
              <TrendingUp className="w-4 h-4 text-emerald-700 shrink-0" />
            ) : (
              <Scale className="w-4 h-4 text-teal-700 shrink-0" />
            )}
            <h3 className="text-sm font-bold text-slate-900">
              شاخص فاصله دلار توافقی از دلار آزاد (FX Gap) — ترمز هوشمند صنایع دلاری
            </h3>
            {report.available && (
              <>
                <span className="text-slate-300">·</span>
                <span className={`text-xs font-bold ${regimeToneClass}`}>
                  {report.regime === 'SUPPRESSION_TRAP'
                    ? 'ترمز سرکوب ارزی فعال'
                    : report.regime === 'CONVERGENCE_RALLY'
                      ? 'رالی همگرایی ارز'
                      : 'رژیم متعادل ارزی'}
                </span>
              </>
            )}
          </div>
          <p className="text-xs text-slate-500">{report.headlineFa}</p>
        </div>

        {report.available && report.latestJDate && (
          <div dir="ltr" className="font-mono tabular-nums text-xs text-slate-500 shrink-0">
            {report.latestJDate}
          </div>
        )}
      </div>

      {!report.available ? (
        <div className="bg-slate-50/80 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 text-slate-600">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>{report.emptyReasonFa ?? report.guidanceFa}</span>
          </div>
          <button
            type="button"
            onClick={onGoToDataTab}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-800 font-semibold whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Database className="w-3.5 h-3.5" />
            <span>بارگذاری MACRO.csv</span>
          </button>
        </div>
      ) : (
        <>
          {/* 4-Metric Flat Hairline KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x lg:divide-x-reverse divide-slate-100 bg-slate-50/70 rounded-lg text-xs">
            <div className="p-3.5 space-y-0.5">
              <div className="text-[11px] text-slate-500">شکاف فعلی (FX Gap)</div>
              <div
                dir="ltr"
                className={`font-mono tabular-nums text-lg font-bold ${
                  report.latestGapPct >= 30 ? 'text-amber-700' : 'text-teal-800'
                }`}
              >
                {report.latestGapPct.toFixed(1)}%
              </div>
            </div>

            <div className="p-3.5 space-y-0.5">
              <div className="text-[11px] text-slate-500">تغییر ۲۰ روزه شکاف</div>
              <div
                dir="ltr"
                className={`font-mono tabular-nums text-lg font-bold ${
                  report.delta20dPct <= -1
                    ? 'text-emerald-700'
                    : report.delta20dPct >= 1.5
                      ? 'text-rose-700'
                      : 'text-slate-900'
                }`}
              >
                {report.delta20dPct > 0 ? '+' : ''}
                {report.delta20dPct.toFixed(1)}%
              </div>
            </div>

            <div className="p-3.5 space-y-0.5">
              <div className="text-[11px] text-slate-500">دلار آزاد / توافقی (تومان)</div>
              <div dir="ltr" className="font-mono tabular-nums text-sm font-bold text-slate-900 pt-0.5">
                {report.usdFreeToman.toLocaleString('en-US')} / {report.usdTavafoqiToman.toLocaleString('en-US')}
              </div>
            </div>

            <div className="p-3.5 space-y-0.5">
              <div className="text-[11px] text-slate-500">سقف وزن مجاز صنایع دلاری</div>
              <div
                dir="ltr"
                className={`font-mono tabular-nums text-lg font-bold ${
                  report.exportExposureScalePct < 100 ? 'text-rose-700' : 'text-emerald-700'
                }`}
              >
                {report.exportExposureScalePct}%
              </div>
            </div>
          </div>

          {/* Interactive Historical FX Gap Chart (Only when real multi-day series is uploaded) */}
          {report.hasHistoricalSeries && report.series.length >= 2 && (
            <div className="h-[210px] w-full pt-1" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={report.series}
                  margin={{ top: 10, right: 16, left: 0, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis
                    dataKey="jDate"
                    tick={{ fontSize: 10, fill: '#64748b' }}
                    minTickGap={34}
                    axisLine={{ stroke: '#e2e8f0' }}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fontSize: 10, fill: '#64748b' }}
                    tickFormatter={(v: number) => `${v}%`}
                    axisLine={false}
                    tickLine={false}
                    width={42}
                  />
                  <Tooltip content={<FxGapTooltipContent />} />
                  <ReferenceLine
                    y={30}
                    stroke="#d97706"
                    strokeDasharray="4 4"
                    label={{
                      value: '30% Threshold',
                      position: 'insideTopLeft',
                      fill: '#b45309',
                      fontSize: 10,
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="fxGapPct"
                    stroke={chartStrokeColor}
                    strokeWidth={2}
                    fill={chartStrokeColor}
                    fillOpacity={0.12}
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}

          {/* Actionable Macro Guidance Strip */}
          <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <span className="leading-5">{report.guidanceFa}</span>
            <span className="text-[11px] text-slate-500 shrink-0">
              صنایع دلاری مرجع:{' '}
              <strong className="text-slate-900">
                {report.priorityExportSymbols.join(' · ')}
              </strong>
            </span>
          </div>
        </>
      )}
    </section>
  );
}
