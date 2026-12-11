'use client';

import React, { useMemo } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { PrecomputedMarket } from '@/lib/quant/backtestEngine';
import { formatScaledCapital } from '@/lib/quant/persianFormat';
import {
  buildNominalVsLiveValuation,
  ValuationPriceSource,
} from '@/lib/quant/pmsReconciliation';
import type { TsetmcTickerQuote } from '@/lib/quant/tsetmcService';
import type { VaultState } from '@/lib/quant/types';
import { BarChart3 } from 'lucide-react';

interface PmsNominalVsMarketChartProps {
  vault: VaultState;
  ctx: PrecomputedMarket;
  liveQuotes?: TsetmcTickerQuote[];
}

function sourceLabelFa(source: ValuationPriceSource): string {
  switch (source) {
    case 'LIVE_TSETMC':
      return 'تابلوی زنده TSETMC';
    case 'CSV_EOD':
      return 'آخرین کندل CSV';
    case 'BOOK_COST':
      return 'بهای دفتری (اسمی)';
    case 'CASH':
      return 'نقد / ریالی ثابت';
  }
}

function fmtPctClean(val: number): string {
  if (!Number.isFinite(val)) return '0.0%';
  const clean = Math.abs(val) < 0.05 ? 0 : val;
  return `${clean > 0 ? '+' : ''}${clean.toFixed(1)}%`;
}

interface CustomBarTooltipProps {
  active?: boolean;
  payload?: Array<{
    dataKey?: string;
    value?: number;
    payload?: {
      name: string;
      nominal: number;
      live: number;
      variance: number;
      variancePct: number;
      sourceFa: string;
    };
  }>;
}

function CustomBarTooltip({ active, payload }: CustomBarTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0]?.payload;
  if (!row) return null;

  return (
    <div className="bg-slate-900 text-white px-3.5 py-2.5 rounded-lg text-xs shadow-lg space-y-1.5">
      <div className="font-bold text-white border-b border-slate-700 pb-1">
        {row.name}
      </div>
      <div className="flex items-center justify-between gap-5">
        <span className="text-slate-300">ارزش اسمی (بهای تمام‌شده):</span>
        <span className="font-mono tabular-nums font-semibold" dir="ltr">
          {formatScaledCapital(row.nominal)} T
        </span>
      </div>
      <div className="flex items-center justify-between gap-5">
        <span className="text-teal-300">ارزش بازار لحظه‌ای:</span>
        <span className="font-mono tabular-nums font-semibold text-teal-300" dir="ltr">
          {formatScaledCapital(row.live)} T
        </span>
      </div>
      <div className="flex items-center justify-between gap-5 pt-1 border-t border-slate-800">
        <span className="text-slate-300">اختلاف (سود/زیان باز):</span>
        <span
          className={`font-mono tabular-nums font-bold ${
            row.variance >= 0 ? 'text-emerald-400' : 'text-rose-400'
          }`}
          dir="ltr"
        >
          {row.variance >= 0 ? '+' : ''}
          {formatScaledCapital(row.variance)} ({fmtPctClean(row.variancePct)})
        </span>
      </div>
      <div className="text-[10px] text-slate-400">منبع قیمت: {row.sourceFa}</div>
    </div>
  );
}

export default function PmsNominalVsMarketChart({
  vault,
  ctx,
  liveQuotes,
}: PmsNominalVsMarketChartProps) {
  const report = useMemo(
    () => buildNominalVsLiveValuation(vault, ctx, liveQuotes),
    [vault, ctx, liveQuotes]
  );

  const chartData = useMemo(
    () =>
      report.items.map((item) => ({
        name:
          item.labelFa.length > 22
            ? `${item.symbol} (${item.bucketFa.split(' ')[0]})`
            : item.labelFa,
        nominal: Math.round(item.nominalValueToman),
        live: Math.round(item.liveMarketValueToman),
        variance: Math.round(item.varianceToman),
        variancePct: item.variancePct,
        sourceFa: sourceLabelFa(item.priceSource),
      })),
    [report.items]
  );

  return (
    <section
      aria-label="نمودار تفکیکی ارزش اسمی در برابر ارزش بازار لحظه‌ای دارایی‌ها"
      data-testid="pms-nominal-vs-market-chart"
      className="bg-white border border-slate-200 rounded-xl p-5 space-y-5"
    >
      {/* Header + Summary Metrics */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <BarChart3 className="w-5 h-5 text-teal-700 shrink-0" />
            <h2 className="text-base font-bold text-slate-900">
              توزیع ارزش کل: مقایسه «ارزش اسمی» و «ارزش بازار لحظه‌ای» به تفکیک دارایی
            </h2>
          </div>
          <p className="text-xs text-slate-500">
            تفاوت بهای تمام‌شده ثبت‌شده در حسابداری (ارزش اسمی) با ارزش روز دارایی‌ها بر اساس تابلوی زنده TSETMC یا آخرین کندل رسمی
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs">
          <div>
            <div className="text-slate-500">جمع ارزش اسمی</div>
            <div
              className="font-mono tabular-nums font-bold text-slate-900 text-sm mt-0.5"
              dir="ltr"
              data-testid="nominal-total-value"
            >
              {formatScaledCapital(report.totalNominalToman)}
            </div>
          </div>
          <div className="h-8 w-px bg-slate-200" aria-hidden="true" />
          <div>
            <div className="text-slate-500">جمع ارزش بازار لحظه‌ای</div>
            <div
              className="font-mono tabular-nums font-bold text-teal-800 text-sm mt-0.5"
              dir="ltr"
              data-testid="live-market-total-value"
            >
              {formatScaledCapital(report.totalLiveMarketToman)}
            </div>
          </div>
          <div className="h-8 w-px bg-slate-200" aria-hidden="true" />
          <div>
            <div className="text-slate-500">اختلاف خالص (ارزیابی بازار)</div>
            <div
              className={`font-mono tabular-nums font-bold text-sm mt-0.5 ${
                report.totalVarianceToman >= 0 ? 'text-emerald-700' : 'text-rose-700'
              }`}
              dir="ltr"
              data-testid="nominal-vs-live-variance"
            >
              {report.totalVarianceToman >= 0 ? '+' : ''}
              {formatScaledCapital(report.totalVarianceToman)} (
              {fmtPctClean(report.totalVariancePct)})
            </div>
          </div>
        </div>
      </div>

      {/* Grouped Bar Chart (Nominal vs Live Market Value) */}
      <div
        dir="ltr"
        className="w-full h-[310px] rounded-xl bg-slate-50/50 border border-slate-200 p-3"
      >
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={chartData}
            margin={{ top: 14, right: 20, left: 14, bottom: 26 }}
            barGap={6}
          >
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
            <XAxis
              dataKey="name"
              tick={{ fontSize: 11, fill: '#334155' }}
              interval={0}
              angle={chartData.length > 5 ? -15 : 0}
              textAnchor={chartData.length > 5 ? 'end' : 'middle'}
              height={42}
            />
            <YAxis
              tick={{ fontSize: 11, fill: '#475569' }}
              tickFormatter={(val: number) => formatScaledCapital(val)}
              width={72}
            />
            <RechartsTooltip content={<CustomBarTooltip />} />
            <Legend
              wrapperStyle={{ fontSize: '12px', paddingTop: '6px' }}
              formatter={(value: string) =>
                value === 'nominal'
                  ? 'ارزش اسمی (بهای تمام‌شده)'
                  : 'ارزش بازار لحظه‌ای'
              }
            />
            <Bar
              dataKey="nominal"
              name="nominal"
              fill="#94a3b8"
              radius={[4, 4, 0, 0]}
              maxBarSize={44}
            />
            <Bar
              dataKey="live"
              name="live"
              fill="#0f766e"
              radius={[4, 4, 0, 0]}
              maxBarSize={44}
            />
          </BarChart>
        </ResponsiveContainer>
      </div>

      {/* Detailed Asset-by-Asset Comparison Table */}
      <div className="overflow-x-auto -mx-1 px-1">
        <table className="w-full min-w-[680px] text-xs">
          <thead>
            <tr className="border-b border-slate-200 text-slate-500">
              <th className="py-2 px-2.5 text-right font-medium">دارایی / کیف‌پول</th>
              <th className="py-2 px-2.5 text-left font-medium">ارزش اسمی (بهای تمام‌شده)</th>
              <th className="py-2 px-2.5 text-left font-medium">ارزش بازار لحظه‌ای</th>
              <th className="py-2 px-2.5 text-left font-medium">اختلاف (تومان)</th>
              <th className="py-2 px-2.5 text-left font-medium">درصد تفاوت</th>
              <th className="py-2 px-2.5 text-left font-medium">وزن فعلی</th>
              <th className="py-2 px-2.5 text-right font-medium">منبع قیمت</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {report.items.map((item) => (
              <tr key={item.id} className="hover:bg-slate-50/70">
                <td className="py-2.5 px-2.5">
                  <div className="font-semibold text-slate-900">{item.labelFa}</div>
                  <div className="text-[11px] text-slate-500">{item.bucketFa}</div>
                </td>
                <td
                  className="py-2.5 px-2.5 text-left font-mono tabular-nums text-slate-700"
                  dir="ltr"
                >
                  {formatScaledCapital(item.nominalValueToman)}
                </td>
                <td
                  className="py-2.5 px-2.5 text-left font-mono tabular-nums font-semibold text-slate-900"
                  dir="ltr"
                >
                  {formatScaledCapital(item.liveMarketValueToman)}
                </td>
                <td
                  className={`py-2.5 px-2.5 text-left font-mono tabular-nums font-semibold ${
                    item.varianceToman > 0
                      ? 'text-emerald-700'
                      : item.varianceToman < 0
                      ? 'text-rose-700'
                      : 'text-slate-400'
                  }`}
                  dir="ltr"
                >
                  {item.varianceToman !== 0
                    ? `${item.varianceToman > 0 ? '+' : ''}${formatScaledCapital(
                        item.varianceToman
                      )}`
                    : '0'}
                </td>
                <td
                  className={`py-2.5 px-2.5 text-left font-mono tabular-nums font-semibold ${
                    item.variancePct > 0.05
                      ? 'text-emerald-700'
                      : item.variancePct < -0.05
                      ? 'text-rose-700'
                      : 'text-slate-400'
                  }`}
                  dir="ltr"
                >
                  {fmtPctClean(item.variancePct)}
                </td>
                <td
                  className="py-2.5 px-2.5 text-left font-mono tabular-nums text-slate-700"
                  dir="ltr"
                >
                  {item.liveWeightPct.toFixed(1)}%
                </td>
                <td className="py-2.5 px-2.5 text-right text-[11px]">
                  <span
                    className={
                      item.priceSource === 'LIVE_TSETMC'
                        ? 'font-semibold text-emerald-700'
                        : 'text-slate-500'
                    }
                  >
                    {sourceLabelFa(item.priceSource)}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
