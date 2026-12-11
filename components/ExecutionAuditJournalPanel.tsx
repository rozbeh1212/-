'use client';

import React, { useMemo, useState } from 'react';
import {
  ClipboardCheck,
  FileSpreadsheet,
} from 'lucide-react';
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
  AuditRowComplianceStatus,
  ExecutionDisciplineAuditSummary,
  ExecutionShortfallChartItem,
} from '@/lib/quant/executionIntelAudit';

export interface ExecutionAuditJournalPanelProps {
  audit: ExecutionDisciplineAuditSummary;
  onGoToDeskTab?: () => void;
}

type AuditFilterTab = 'ALL' | 'SYSTEM' | 'MANUAL' | 'SKIPPED';

function fmtTomanCompact(val: number): string {
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';
  if (abs >= 1_000_000_000) {
    return `${sign}${(abs / 1_000_000_000).toFixed(2)} B`;
  }
  if (abs >= 1_000_000) {
    return `${sign}${(abs / 1_000_000).toFixed(1)} M`;
  }
  return `${sign}${Math.round(abs).toLocaleString('en-US')} T`;
}

function complianceColorClass(status: AuditRowComplianceStatus): string {
  if (status === 'SYSTEM_FOLLOWED') return 'text-emerald-700';
  if (status === 'MANUAL_EXECUTION') return 'text-teal-700';
  if (status === 'MANUAL_OVERRIDE') return 'text-amber-700';
  return 'text-rose-700';
}

function barFillColor(kind: ExecutionShortfallChartItem['kind']): string {
  if (kind === 'FEE_THEORETICAL') return '#0f766e';
  if (kind === 'FEE_VARIANCE') return '#d97706';
  if (kind === 'SLIPPAGE_IMPACT') return '#be123c';
  return '#1e293b';
}

interface ShortfallTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: ExecutionShortfallChartItem }>;
}

function ShortfallChartTooltip({ active, payload }: ShortfallTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const item = payload[0].payload;
  return (
    <div className="bg-white border border-slate-200 rounded-lg px-3 py-2 shadow-sm text-xs text-right space-y-0.5">
      <div className="font-bold text-slate-900">{item.labelFa}</div>
      <div dir="ltr" className="font-mono tabular-nums text-slate-700">
        {item.amountMillionToman >= 0 ? '+' : ''}
        {item.amountMillionToman.toLocaleString('en-US', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })}{' '}
        M Toman
      </div>
    </div>
  );
}

export default function ExecutionAuditJournalPanel({
  audit,
  onGoToDeskTab,
}: ExecutionAuditJournalPanelProps) {
  const [filterTab, setFilterTab] = useState<AuditFilterTab>('ALL');

  const filteredRows = useMemo(() => {
    switch (filterTab) {
      case 'SYSTEM':
        return audit.rows.filter((r) => r.complianceStatus === 'SYSTEM_FOLLOWED');
      case 'MANUAL':
        return audit.rows.filter(
          (r) =>
            r.complianceStatus === 'MANUAL_EXECUTION' ||
            r.complianceStatus === 'MANUAL_OVERRIDE'
        );
      case 'SKIPPED':
        return audit.rows.filter((r) => r.complianceStatus === 'SIGNAL_SKIPPED');
      default:
        return audit.rows;
    }
  }, [audit.rows, filterTab]);

  return (
    <section
      data-testid="v32-execution-audit-journal"
      className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <ClipboardCheck className="w-4 h-4 text-teal-700 shrink-0" />
            <h3 className="text-sm font-bold text-slate-900">
              ژورنال ممیزی اجرای واقعی در برابر بکتست تئوریک (Slippage & Discipline Audit)
            </h3>
          </div>
          <p className="text-xs text-slate-500">
            تجزیه دقیق کارمزد و مالیات مصوب، اسلیپیج قیمتی نسبت به نرخ پیشنهادی سیستم/تابلو و نرخ انضباط در معاملات واقعی ثبت‌شده
          </p>
        </div>

        {audit.hasTrades && (
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'ALL', label: `همه (${audit.totalAuditedActions})` },
                { id: 'SYSTEM', label: `سیستمی (${audit.systemFollowedCount})` },
                {
                  id: 'MANUAL',
                  label: `دستی (${audit.manualExecutionCount + audit.manualOverrideCount})`,
                },
                { id: 'SKIPPED', label: `رد‌شده (${audit.skippedSignalsCount})` },
              ] as { id: AuditFilterTab; label: string }[]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterTab(tab.id)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                  filterTab === tab.id
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200/70'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {!audit.hasTrades ? (
        <div className="bg-slate-50/80 rounded-lg p-5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-start gap-2.5 text-slate-600 max-w-2xl">
            <FileSpreadsheet className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-bold text-slate-900">
                هنوز معامله واقعی در دفتر حساب PMS برای مقایسه ثبت نشده است.
              </div>
              <div>
                هر معامله‌ای که از دکمه «ثبت معامله» در دستورات فردا (T+1) یا تب دفتر حساب کارگزاری ثبت کنید، به‌طور خودکار با قیمت پیشنهادی سیستم و کارمزد قانونی مقایسه می‌شود.
              </div>
            </div>
          </div>
          {onGoToDeskTab && (
            <button
              type="button"
              onClick={onGoToDeskTab}
              className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-800 font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              بازگشت به میز معاملات ←
            </button>
          )}
        </div>
      ) : (
        <>
          {/* 4-Metric Implementation Shortfall Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x lg:divide-x-reverse divide-slate-100 bg-slate-50/70 rounded-lg text-xs">
            <div className="p-3.5 space-y-0.5">
              <div className="text-[11px] text-slate-500">نرخ انضباط اجرایی با سیستم</div>
              <div
                dir="ltr"
                className={`font-mono tabular-nums text-lg font-bold ${
                  audit.adherenceRatePct >= 80
                    ? 'text-emerald-700'
                    : audit.adherenceRatePct >= 50
                      ? 'text-amber-700'
                      : 'text-rose-700'
                }`}
              >
                {audit.adherenceRatePct.toFixed(1)}%
              </div>
            </div>

            <div className="p-3.5 space-y-0.5">
              <div className="text-[11px] text-slate-500">جمع شکست اجرا (Shortfall)</div>
              <div dir="ltr" className="font-mono tabular-nums text-lg font-bold text-slate-900">
                {fmtTomanCompact(audit.totalImplementationShortfallToman)}
              </div>
            </div>

            <div className="p-3.5 space-y-0.5">
              <div className="text-[11px] text-slate-500">کارمزد و مالیات واقعی</div>
              <div dir="ltr" className="font-mono tabular-nums text-lg font-bold text-teal-800">
                {fmtTomanCompact(audit.totalCommissionAndTaxToman)}
              </div>
            </div>

            <div className="p-3.5 space-y-0.5">
              <div className="text-[11px] text-slate-500">اسلیپیج قیمتی میانگین (bps)</div>
              <div
                dir="ltr"
                className={`font-mono tabular-nums text-lg font-bold ${
                  audit.avgSlippageBps === null
                    ? 'text-slate-500'
                    : audit.avgSlippageBps <= 15
                      ? 'text-emerald-700'
                      : 'text-rose-700'
                }`}
              >
                {audit.avgSlippageBps !== null
                  ? `${audit.avgSlippageBps > 0 ? '+' : ''}${audit.avgSlippageBps.toFixed(1)} bps`
                  : '—'}
              </div>
            </div>
          </div>

          {/* Cost Decomposition Bar Visual */}
          {audit.chartBreakdown.length > 0 && (
            <div className="h-[175px] w-full pt-1" dir="ltr">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={audit.chartBreakdown}
                  margin={{ top: 10, right: 16, left: 0, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis
                    dataKey="labelFa"
                    tick={{ fontSize: 10, fill: '#475569' }}
                    axisLine={{ stroke: '#e2e8f0' }}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fontSize: 10, fill: '#64748b' }}
                    tickFormatter={(v: number) => `${v}M`}
                    axisLine={false}
                    tickLine={false}
                    width={46}
                  />
                  <Tooltip content={<ShortfallChartTooltip />} />
                  <Bar dataKey="amountMillionToman" radius={[4, 4, 0, 0]} isAnimationActive={false}>
                    {audit.chartBreakdown.map((entry) => (
                      <Cell key={entry.kind} fill={barFillColor(entry.kind)} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}

          {/* Trade-by-Trade Discipline & Slippage Ledger Table */}
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2.5 px-2 font-semibold">تاریخ</th>
                  <th className="py-2.5 px-2 font-semibold">نماد / جهت</th>
                  <th className="py-2.5 px-2 font-semibold">قیمت واقعی / معیار</th>
                  <th className="py-2.5 px-2 font-semibold">حجم / تطابق</th>
                  <th className="py-2.5 px-2 font-semibold">کارمزد (واقعی / مصوب)</th>
                  <th className="py-2.5 px-2 font-semibold">اسلیپیج</th>
                  <th className="py-2.5 px-2 font-semibold">وضعیت انضباط</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRows.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50/70">
                    <td dir="ltr" className="py-2.5 px-2 font-mono tabular-nums text-slate-600">
                      {row.jDate}
                    </td>
                    <td className="py-2.5 px-2">
                      <span className="font-bold text-slate-900">{row.symbol}</span>
                      <span className="text-slate-400 mx-1">·</span>
                      <span
                        className={`font-semibold ${
                          row.side === 'BUY'
                            ? 'text-emerald-700'
                            : row.side === 'SELL'
                              ? 'text-rose-700'
                              : 'text-amber-700'
                        }`}
                      >
                        {row.side === 'BUY'
                          ? 'خرید'
                          : row.side === 'SELL'
                            ? 'فروش'
                            : 'رد سیگنال'}
                      </span>
                    </td>
                    <td dir="ltr" className="py-2.5 px-2 font-mono tabular-nums text-slate-800">
                      {row.actualPriceToman.toLocaleString('en-US')}
                      {row.benchmarkPriceToman !== null && (
                        <span className="text-slate-400">
                          {' '}
                          / {Math.round(row.benchmarkPriceToman).toLocaleString('en-US')}
                        </span>
                      )}
                    </td>
                    <td dir="ltr" className="py-2.5 px-2 font-mono tabular-nums text-slate-800">
                      {row.shares.toLocaleString('en-US')}
                      {row.sizeAdherencePct !== null && (
                        <span className="text-slate-500"> ({row.sizeAdherencePct}%)</span>
                      )}
                    </td>
                    <td dir="ltr" className="py-2.5 px-2 font-mono tabular-nums text-slate-700">
                      {fmtTomanCompact(row.actualFeeToman)} / {fmtTomanCompact(row.theoreticalFeeToman)}
                    </td>
                    <td
                      dir="ltr"
                      className={`py-2.5 px-2 font-mono tabular-nums font-semibold ${
                        row.slippageBps === null
                          ? 'text-slate-400'
                          : row.slippageBps <= 0
                            ? 'text-emerald-700'
                            : 'text-rose-700'
                      }`}
                    >
                      {row.slippageBps !== null
                        ? `${row.slippageBps > 0 ? '+' : ''}${row.slippageBps.toFixed(1)} bps`
                        : '—'}
                    </td>
                    <td className="py-2.5 px-2">
                      <div className={`font-semibold ${complianceColorClass(row.complianceStatus)}`}>
                        {row.complianceLabelFa}
                      </div>
                      <div className="text-[11px] text-slate-500 max-w-[220px] truncate">
                        {row.noteFa}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
