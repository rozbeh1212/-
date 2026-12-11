'use client';

import React, { useMemo, useState } from 'react';
import { PrecomputedMarket } from '@/lib/quant/backtestEngine';
import {
  formatAiAnalysisMarkdown,
  ScenarioRunRow,
} from '@/lib/quant/scenarioMatrix';
import { BacktestResult } from '@/lib/quant/types';
import { getDetailedBullionStatArbReport } from '@/lib/quant/bullionStatArbReport';
import { buildFourPillarQuantSnapshot } from '@/lib/quant/fourPillarQuantEngine';
import { buildQuantLoopholeDiagnostics } from '@/lib/quant/iranQuantMath';
import { Check, Copy, Download, ShieldCheck, Sparkles } from 'lucide-react';
import DataCoverageAuditTable from './DataCoverageAuditTable';

interface ScenarioComparisonViewProps {
  ctx: PrecomputedMarket;
  rows: ScenarioRunRow[];
  baselineWithSens: BacktestResult;
  onSelectFlags?: (flags: ScenarioRunRow['spec']['flags']) => void;
}

function fmtBillions(val: number): string {
  return (val / 1_000_000_000).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function fmtSignedPct(val: number): string {
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(1)}%`;
}

export default function ScenarioComparisonView({
  ctx,
  rows,
  baselineWithSens,
  onSelectFlags,
}: ScenarioComparisonViewProps) {
  const [copiedMode, setCopiedMode] = useState<'md' | 'json' | null>(null);
  const [groupFilter, setGroupFilter] = useState<'all' | 'core' | 'ablation' | 'audit'>('all');

  const isBlocked = Boolean(ctx.blockedReason || baselineWithSens.blocked);

  const filteredRows = useMemo(() => {
    if (groupFilter === 'all') return rows;
    return rows.filter((r) => r.spec.group === groupFilter);
  }, [rows, groupFilter]);

  const markdownReport = useMemo(
    () => formatAiAnalysisMarkdown(rows, baselineWithSens, ctx),
    [rows, baselineWithSens, ctx]
  );

  const jsonReport = useMemo(() => {
    const primaryAudit = !isBlocked ? baselineWithSens.v31Audit ?? null : null;
    return JSON.stringify(
      {
        engine: 'Banker Online V32.0 Unified Signal Arbiter (Strict Real-Data Mode)',
        engineVersion: 'V32.0_UNIFIED_ARBITER',
        onlyRealUploadedData: true,
        macroEngine: 'Real-Time USD_FX vs Akhza Yield (Zero Lagged CPI in Live Rules)',
        blocked: isBlocked,
        blockReason: ctx.blockedReason ?? baselineWithSens.blockReason ?? null,
        goldBenchmarkSymbol: ctx.goldBenchmarkSymbol,
        loadedSilverEtfs: ctx.loadedSilverEtfs,
        overlapRange: {
          startDate: ctx.overlapStartDate || null,
          startJDate: ctx.overlapStartJDate || null,
          endDate: ctx.overlapEndDate || null,
          endJDate: ctx.overlapEndJDate || null,
        },
        campaignAuditSummary: primaryAudit
          ? {
              medianCampaignHoldDays: primaryAudit.medianCampaignHoldDays,
              annualizedCampaignReturnPct: primaryAudit.annualizedCampaignReturnPct,
              totalClosedCampaigns: primaryAudit.totalClosedCampaigns,
              leveragedBucketStandalonePnlToman: primaryAudit.leveragedBucketStandalonePnlToman,
              leveragedTimeStopExitsCount: primaryAudit.leveragedTimeStopExitsCount,
              dustOrdersEliminatedCount: primaryAudit.dustOrdersEliminatedCount,
              duplicateSpilloverPreventedCount: primaryAudit.duplicateSpilloverPreventedCount,
              smartStockFallbackTradesCount: primaryAudit.smartStockFallbackTradesCount,
              silverStats: primaryAudit.silverStats ?? null,
              unifiedArbiterSummary: primaryAudit.unifiedArbiterSummary ?? null,
              blindOos14041405VsPassive6634: primaryAudit.oosValidation ?? null,
            }
          : null,
        dataCoverageAudit: ctx.auditRows,
        baseCapitalToman: 66_000_000_000,
        scenarios: isBlocked
          ? []
          : rows.map((r) => ({
              id: r.spec.id,
              nameFa: r.spec.nameFa,
              codeKey: r.spec.codeKey,
              group: r.spec.group,
              cagrPct: r.result.cagrPct,
              realCagrPct: r.result.realCagrPct,
              goldCagrPct: r.result.goldCagrPct,
              winRatePct: r.result.winRatePct,
              maxDdPct: r.result.maxDdPct,
              trueAkhzaSharpe: r.result.v31Audit?.trueAkhzaSharpeRatio ?? r.result.sharpeRatio,
              finalEquityBillions: Number((r.result.finalEquity / 1e9).toFixed(2)),
              totalPensionBillions: Number((r.result.totalPensionPaid / 1e9).toFixed(2)),
              totalTrades: r.result.totalTrades,
              deltaCagrVsBase: r.deltaCagrVsBase,
              v31Audit: r.result.v31Audit ?? null,
              pnlAttribution: r.result.pnlAttribution,
              yearlyPerformance: r.result.yearlyPerformance,
            })),
        sensitivity10Pct: isBlocked ? [] : baselineWithSens.sensitivity,
        bullionStatArbBacktest: getDetailedBullionStatArbReport(),
        fourPillarQuantSnapshot: buildFourPillarQuantSnapshot(),
        quantLoopholeDiagnostics: buildQuantLoopholeDiagnostics(ctx),
      },
      null,
      2
    );
  }, [ctx, rows, baselineWithSens, isBlocked]);

  const handleCopy = async (mode: 'md' | 'json') => {
    try {
      await navigator.clipboard.writeText(mode === 'md' ? markdownReport : jsonReport);
      setCopiedMode(mode);
      window.setTimeout(() => setCopiedMode(null), 2200);
    } catch {
      setCopiedMode(null);
    }
  };

  const handleDownload = (mode: 'md' | 'json') => {
    const content = mode === 'md' ? markdownReport : jsonReport;
    const blob = new Blob([content], {
      type: mode === 'md' ? 'text/markdown;charset=utf-8' : 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download =
      mode === 'md'
        ? 'banker_online_v31_audit_report.md'
        : 'banker_online_v31_audit_report.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const v31Core = rows.find((r) => r.spec.id === 'v31_core');
  const v31Stress3 = rows.find((r) => r.spec.id === 'v31_pessimistic_3pct_stress');
  const v31Stress5 = rows.find((r) => r.spec.id === 'v31_brutal_5pct_stress');
  const v31NoLev = rows.find((r) => r.spec.id === 'v31_no_leveraged_sniper');
  const primaryRes =
    !baselineWithSens.blocked && baselineWithSens.v31Audit
      ? baselineWithSens
      : v31Core?.result;
  const va = primaryRes?.v31Audit;

  return (
    <div className="space-y-6">
      {/* Top Executive Export Header */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-teal-700" />
            ماتریس مقایسه سناریوها و ممیزی بنکدار آنلاین V32.0
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            مقایسه V32.0 استاندارد، استرس ۳٪ و ۵٪، حذف باکت اهرمی، تک‌سهم‌ها و آزمون کور ۱۴۰۴–۱۴۰۵ در برابر سبد ۶۶/۳۴ و ۱۰۰٪ طلا ({rows.length} سناریو)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleCopy('md')}
            className="px-3.5 py-2 text-xs font-medium bg-teal-700 hover:bg-teal-800 text-white rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
          >
            {copiedMode === 'md' ? (
              <>
                <Check className="w-3.5 h-3.5" />
                گزارش Markdown کپی شد
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                کپی گزارش ممیزی Markdown
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => handleCopy('json')}
            className="px-3.5 py-2 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
          >
            {copiedMode === 'json' ? (
              <>
                <Check className="w-3.5 h-3.5 text-teal-700" />
                JSON کپی شد
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                کپی JSON
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => handleDownload('md')}
            className="px-3 py-2 text-xs font-medium bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            دانلود .md
          </button>
          <button
            type="button"
            onClick={() => handleDownload('json')}
            className="px-3 py-2 text-xs font-medium bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            دانلود .json
          </button>
        </div>
      </div>

      {/* Data Coverage Audit Table */}
      <DataCoverageAuditTable
        rows={ctx.auditRows}
        goldBenchmarkSymbol={ctx.goldBenchmarkSymbol}
        overlapStartJDate={ctx.overlapStartJDate}
        overlapEndJDate={ctx.overlapEndJDate}
        blockReason={ctx.blockedReason ?? baselineWithSens.blockReason}
      />

      {/* 4 V31 Executive Cards */}
      {!isBlocked && v31Core && !v31Core.result.blocked && va && (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <div className="bg-white border border-teal-300 rounded-xl p-4">
            <div className="text-xs font-bold text-teal-900">
              ۱. بنکدار آنلاین V32.0 (موتور واحد)
            </div>
            <div className="mt-2 flex items-baseline justify-between">
              <span dir="ltr" className="text-xl font-bold font-mono tabular-nums text-teal-800">
                {fmtSignedPct(v31Core.result.cagrPct)}
              </span>
              <span dir="ltr" className="text-xs font-mono tabular-nums text-slate-800 font-semibold">
                {fmtBillions(v31Core.result.finalEquity)} B
              </span>
            </div>
            <div className="mt-1 text-xs text-slate-600 font-mono tabular-nums" dir="ltr">
              MaxDD -{v31Core.result.maxDdPct.toFixed(1)}% · Sharpe{' '}
              {(v31Core.result.v31Audit?.trueAkhzaSharpeRatio ?? v31Core.result.sharpeRatio).toFixed(2)}
            </div>
          </div>

          {v31Stress5 && !v31Stress5.result.blocked && (
            <div className="bg-white border border-rose-300 rounded-xl p-4">
              <div className="text-xs font-bold text-rose-900">
                ۲. V32.0 استرس خشن ۵٪ (۲.۵٪ هر سر)
              </div>
              <div className="mt-2 flex items-baseline justify-between">
                <span dir="ltr" className="text-xl font-bold font-mono tabular-nums text-rose-800">
                  {fmtSignedPct(v31Stress5.result.cagrPct)}
                </span>
                <span dir="ltr" className="text-xs font-mono tabular-nums text-slate-800 font-semibold">
                  {fmtBillions(v31Stress5.result.finalEquity)} B
                </span>
              </div>
              <div className="mt-1 text-xs text-slate-600 font-mono tabular-nums" dir="ltr">
                MaxDD -{v31Stress5.result.maxDdPct.toFixed(1)}% · MAE -
                {(v31Stress5.result.v31Audit?.maxOpenDrawdownMaePct ?? 0).toFixed(1)}%
              </div>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-xs font-bold text-slate-800">
              ۳. سبد غیرفعال ۶۶/۳۴ طلا-اخزا
            </div>
            <div className="mt-2 flex items-baseline justify-between">
              <span dir="ltr" className="text-xl font-bold font-mono tabular-nums text-slate-900">
                {fmtSignedPct(va.passive6634CagrPct)}
              </span>
              <span dir="ltr" className="text-xs font-mono tabular-nums text-slate-700 font-semibold">
                {fmtBillions(va.passive6634FinalEquity)} B
              </span>
            </div>
            <div className="mt-1 text-xs text-slate-500">
              معیار خنثی بدون جابه‌جایی فعال
            </div>
          </div>

          <div className="bg-white border border-amber-300 rounded-xl p-4">
            <div className="text-xs font-bold text-amber-900">
              ۴. بنچمارک ۱۰۰٪ طلا ({ctx.goldBenchmarkSymbol ?? 'طلا'})
            </div>
            <div className="mt-2 flex items-baseline justify-between">
              <span dir="ltr" className="text-xl font-bold font-mono tabular-nums text-amber-800">
                {fmtSignedPct(v31Core.result.goldCagrPct)}
              </span>
              <span dir="ltr" className="text-xs font-mono tabular-nums text-slate-800 font-semibold">
                {fmtBillions(v31Core.result.finalGoldBenchmark)} B
              </span>
            </div>
            <div className="mt-1 text-xs text-slate-600 font-mono tabular-nums" dir="ltr">
              MaxDD -{v31Core.result.goldMaxDdPct.toFixed(1)}%
            </div>
          </div>
        </div>
      )}

      {/* Out-of-Sample Blind Validation 1404–1405 + V31 PnL Attribution */}
      {!isBlocked && primaryRes && va && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          <section className="xl:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100">
              <h3 className="text-sm sm:text-base font-bold text-slate-900 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-teal-700" />
                مقایسه تخصصی V32.0، استرس ۳٪ و ۵٪، بدون اهرمی، ۶۶/۳۴ و ۱۰۰٪ طلا
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {va.oosValidation?.available
                  ? `آزمون کور (${va.oosValidation.windowStartJDate} تا ${va.oosValidation.windowEndJDate}): V32.0 ${fmtSignedPct(va.oosValidation.v31CagrPct)} · استرس ۵٪ ${fmtSignedPct(va.oosValidation.v31Stress5CagrPct)} · سبد ۶۶/۳۴ ${fmtSignedPct(va.oosValidation.passive6634CagrPct)} · طلا ${fmtSignedPct(va.oosValidation.gold100CagrPct)}`
                  : 'اجرای قطعی T+1 برای همه سفارش‌ها · شارپ واقعی منهای اخزا · Fixed MAE تعدیل‌شده'}
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-3 font-medium">شاخص ممیزی</th>
                    <th className="py-2.5 px-3 font-semibold text-left text-teal-800">V32.0 اصلی</th>
                    <th className="py-2.5 px-3 font-medium text-left text-amber-800">استرس ۳٪</th>
                    <th className="py-2.5 px-3 font-medium text-left text-rose-800">استرس ۵٪</th>
                    <th className="py-2.5 px-3 font-medium text-left text-blue-800">بدون اهرمی</th>
                    <th className="py-2.5 px-3 font-medium text-left">۱۰۰٪ طلا</th>
                    <th className="py-2.5 px-3 font-medium text-left">۶۶/۳۴</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  <tr>
                    <td className="py-2 px-3 font-medium text-slate-800">CAGR اسمی (%)</td>
                    <td dir="ltr" className="py-2 px-3 text-left font-mono tabular-nums font-bold text-teal-800">
                      {fmtSignedPct(primaryRes.cagrPct)}
                    </td>
                    <td dir="ltr" className="py-2 px-3 text-left font-mono tabular-nums text-amber-800">
                      {v31Stress3 ? fmtSignedPct(v31Stress3.result.cagrPct) : '—'}
                    </td>
                    <td dir="ltr" className="py-2 px-3 text-left font-mono tabular-nums text-rose-800">
                      {v31Stress5 ? fmtSignedPct(v31Stress5.result.cagrPct) : '—'}
                    </td>
                    <td dir="ltr" className="py-2 px-3 text-left font-mono tabular-nums text-blue-800">
                      {v31NoLev ? fmtSignedPct(v31NoLev.result.cagrPct) : '—'}
                    </td>
                    <td dir="ltr" className="py-2 px-3 text-left font-mono tabular-nums text-slate-700">
                      {fmtSignedPct(primaryRes.goldCagrPct)}
                    </td>
                    <td dir="ltr" className="py-2 px-3 text-left font-mono tabular-nums text-slate-700">
                      {fmtSignedPct(va.passive6634CagrPct)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 px-3 font-medium text-slate-800">ارزش نهایی (B تومان)</td>
                    <td dir="ltr" className="py-2 px-3 text-left font-mono tabular-nums font-bold text-slate-900">
                      {fmtBillions(primaryRes.finalEquity)} B
                    </td>
                    <td dir="ltr" className="py-2 px-3 text-left font-mono tabular-nums text-slate-800">
                      {v31Stress3 ? `${fmtBillions(v31Stress3.result.finalEquity)} B` : '—'}
                    </td>
                    <td dir="ltr" className="py-2 px-3 text-left font-mono tabular-nums text-slate-800">
                      {v31Stress5 ? `${fmtBillions(v31Stress5.result.finalEquity)} B` : '—'}
                    </td>
                    <td dir="ltr" className="py-2 px-3 text-left font-mono tabular-nums text-slate-800">
                      {v31NoLev ? `${fmtBillions(v31NoLev.result.finalEquity)} B` : '—'}
                    </td>
                    <td dir="ltr" className="py-2 px-3 text-left font-mono tabular-nums text-slate-700">
                      {fmtBillions(primaryRes.finalGoldBenchmark)} B
                    </td>
                    <td dir="ltr" className="py-2 px-3 text-left font-mono tabular-nums text-slate-700">
                      {fmtBillions(va.passive6634FinalEquity)} B
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 px-3 font-medium text-slate-800">حداکثر افت (Max DD)</td>
                    <td dir="ltr" className="py-2 px-3 text-left font-mono tabular-nums font-semibold text-rose-700">
                      -{primaryRes.maxDdPct.toFixed(1)}%
                    </td>
                    <td dir="ltr" className="py-2 px-3 text-left font-mono tabular-nums text-rose-700">
                      {v31Stress3 ? `-${v31Stress3.result.maxDdPct.toFixed(1)}%` : '—'}
                    </td>
                    <td dir="ltr" className="py-2 px-3 text-left font-mono tabular-nums text-rose-700">
                      {v31Stress5 ? `-${v31Stress5.result.maxDdPct.toFixed(1)}%` : '—'}
                    </td>
                    <td dir="ltr" className="py-2 px-3 text-left font-mono tabular-nums text-rose-700">
                      {v31NoLev ? `-${v31NoLev.result.maxDdPct.toFixed(1)}%` : '—'}
                    </td>
                    <td dir="ltr" className="py-2 px-3 text-left font-mono tabular-nums text-rose-700">
                      -{primaryRes.goldMaxDdPct.toFixed(1)}%
                    </td>
                    <td dir="ltr" className="py-2 px-3 text-left font-mono text-slate-400">—</td>
                  </tr>
                  <tr>
                    <td className="py-2 px-3 font-medium text-slate-800">شارپ واقعی (منهای اخزا)</td>
                    <td dir="ltr" className="py-2 px-3 text-left font-mono tabular-nums font-semibold text-teal-800">
                      {va.trueAkhzaSharpeRatio.toFixed(2)}
                    </td>
                    <td dir="ltr" className="py-2 px-3 text-left font-mono tabular-nums text-slate-700">
                      {v31Stress3?.result.v31Audit ? v31Stress3.result.v31Audit.trueAkhzaSharpeRatio.toFixed(2) : '—'}
                    </td>
                    <td dir="ltr" className="py-2 px-3 text-left font-mono tabular-nums text-slate-700">
                      {v31Stress5?.result.v31Audit ? v31Stress5.result.v31Audit.trueAkhzaSharpeRatio.toFixed(2) : '—'}
                    </td>
                    <td dir="ltr" className="py-2 px-3 text-left font-mono tabular-nums text-slate-700">
                      {v31NoLev?.result.v31Audit ? v31NoLev.result.v31Audit.trueAkhzaSharpeRatio.toFixed(2) : '—'}
                    </td>
                    <td dir="ltr" className="py-2 px-3 text-left font-mono text-slate-400">—</td>
                    <td dir="ltr" className="py-2 px-3 text-left font-mono text-slate-400">—</td>
                  </tr>
                  <tr>
                    <td className="py-2 px-3 font-medium text-slate-800">Fixed MAE (بدترین نماد)</td>
                    <td dir="ltr" className="py-2 px-3 text-left font-mono tabular-nums text-slate-800">
                      -{va.maxOpenDrawdownMaePct.toFixed(1)}% {va.maeWorstTicker ? `(${va.maeWorstTicker})` : ''}
                    </td>
                    <td dir="ltr" className="py-2 px-3 text-left font-mono tabular-nums text-slate-700">
                      {v31Stress3?.result.v31Audit ? `-${v31Stress3.result.v31Audit.maxOpenDrawdownMaePct.toFixed(1)}%` : '—'}
                    </td>
                    <td dir="ltr" className="py-2 px-3 text-left font-mono tabular-nums text-slate-700">
                      {v31Stress5?.result.v31Audit ? `-${v31Stress5.result.v31Audit.maxOpenDrawdownMaePct.toFixed(1)}%` : '—'}
                    </td>
                    <td dir="ltr" className="py-2 px-3 text-left font-mono tabular-nums text-slate-700">
                      {v31NoLev?.result.v31Audit ? `-${v31NoLev.result.v31Audit.maxOpenDrawdownMaePct.toFixed(1)}%` : '—'}
                    </td>
                    <td dir="ltr" className="py-2 px-3 text-left font-mono text-slate-400">—</td>
                    <td dir="ltr" className="py-2 px-3 text-left font-mono text-slate-400">—</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          <section className="xl:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100">
              <h3 className="text-sm sm:text-base font-bold text-slate-900">
                تفکیک دقیق سود و زیان V32.0 (PnL Attribution)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                جمع سهم‌ها دقیقاً{' '}
                <span dir="ltr" className="font-mono font-semibold text-teal-800">
                  {va.pnlAttributionSumPct.toFixed(1)}%
                </span>{' '}
                پس از کسر کامل کارمزد، لغزش و جریمه صف
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-3 font-medium">منبع سود/زیان</th>
                    <th className="py-2.5 px-3 font-medium text-left">خالص (B)</th>
                    <th className="py-2.5 px-3 font-medium text-left">سهم</th>
                    <th className="py-2.5 px-3 font-medium text-left">معامله</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {primaryRes.pnlAttribution.map((p) => (
                    <tr key={p.sourceKey} className="hover:bg-slate-50/70">
                      <td className="py-2 px-3 font-medium text-slate-800">{p.source}</td>
                      <td
                        dir="ltr"
                        className={`py-2 px-3 text-left font-mono tabular-nums font-semibold ${
                          p.realizedAndUnrealizedPnl >= 0 ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {fmtBillions(p.realizedAndUnrealizedPnl)} B
                      </td>
                      <td dir="ltr" className="py-2 px-3 text-left font-mono tabular-nums text-slate-700">
                        {p.contributionPct.toFixed(1)}%
                      </td>
                      <td dir="ltr" className="py-2 px-3 text-left font-mono tabular-nums text-slate-600">
                        {p.tradesCount}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* Full V31 Scenarios Matrix */}
      {!isBlocked && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm sm:text-base font-bold text-slate-900">
              جدول مقایسه‌ای {rows.length} سناریوی بنکدار آنلاین V32.0
            </h3>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  ['all', `همه (${rows.length})`],
                  ['core', 'هسته V32.0'],
                  ['ablation', 'آزمون اثر ماژول‌ها'],
                  ['audit', 'استرس‌تست اصطکاک'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setGroupFilter(id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    groupFilter === id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3 font-medium">سناریو و کلید</th>
                  <th className="py-2.5 px-3 font-medium text-left">CAGR</th>
                  <th className="py-2.5 px-3 font-medium text-left">Real CAGR</th>
                  <th className="py-2.5 px-3 font-medium text-left">Δ vs V32.0</th>
                  <th className="py-2.5 px-3 font-medium text-left">Win Rate</th>
                  <th className="py-2.5 px-3 font-medium text-left">Max DD</th>
                  <th className="py-2.5 px-3 font-medium text-left">شارپ اخزا</th>
                  <th className="py-2.5 px-3 font-medium text-left">ارزش نهایی</th>
                  <th className="py-2.5 px-3 font-medium text-left">معاملات</th>
                  {onSelectFlags && <th className="py-2.5 px-3 font-medium">اعمال</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRows.map((row) => {
                  const r = row.result;
                  const sharpe = r.v31Audit?.trueAkhzaSharpeRatio ?? r.sharpeRatio;
                  return (
                    <tr key={row.spec.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-slate-900">{row.spec.nameFa}</div>
                        <div className="text-[11px] font-mono text-slate-500 mt-0.5" dir="ltr">
                          {row.spec.codeKey}
                        </div>
                      </td>
                      <td dir="ltr" className="py-2.5 px-3 text-left font-mono tabular-nums font-semibold text-teal-800">
                        {fmtSignedPct(r.cagrPct)}
                      </td>
                      <td
                        dir="ltr"
                        className={`py-2.5 px-3 text-left font-mono tabular-nums ${
                          r.realCagrPct >= 0 ? 'text-teal-700' : 'text-rose-700'
                        }`}
                      >
                        {fmtSignedPct(r.realCagrPct)}
                      </td>
                      <td
                        dir="ltr"
                        className={`py-2.5 px-3 text-left font-mono tabular-nums font-medium ${
                          row.deltaCagrVsBase >= 0 ? 'text-teal-700' : 'text-rose-700'
                        }`}
                      >
                        {row.deltaCagrVsBase === 0 ? '0.0%' : fmtSignedPct(row.deltaCagrVsBase)}
                      </td>
                      <td dir="ltr" className="py-2.5 px-3 text-left font-mono tabular-nums text-slate-800">
                        {r.winRatePct.toFixed(1)}%
                      </td>
                      <td dir="ltr" className="py-2.5 px-3 text-left font-mono tabular-nums text-rose-700">
                        -{r.maxDdPct.toFixed(1)}%
                      </td>
                      <td dir="ltr" className="py-2.5 px-3 text-left font-mono tabular-nums text-slate-700">
                        {sharpe.toFixed(2)}
                      </td>
                      <td dir="ltr" className="py-2.5 px-3 text-left font-mono tabular-nums font-medium text-slate-900">
                        {fmtBillions(r.finalEquity)} B
                      </td>
                      <td dir="ltr" className="py-2.5 px-3 text-left font-mono tabular-nums text-slate-600">
                        {r.totalTrades}
                      </td>
                      {onSelectFlags && (
                        <td className="py-2.5 px-3">
                          <button
                            type="button"
                            onClick={() => onSelectFlags(row.spec.flags)}
                            className="px-2.5 py-1 text-[11px] font-medium bg-slate-100 hover:bg-teal-50 hover:text-teal-800 text-slate-700 rounded-md transition-colors whitespace-nowrap"
                          >
                            اعمال در گزارش
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* ±10% Parameter Sensitivity Table */}
      {!isBlocked && baselineWithSens.sensitivity.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100">
            <h3 className="text-sm sm:text-base font-bold text-slate-900">
              آزمون حساسیت ±۱۰٪ آستانه‌های V32.0 (sensitivity10Pct)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              سنجش پایداری موتور در برابر تغییر ±۱۰٪ آستانه‌های دماسنج و تخفیف NAV برای اثبات عدم بیش‌برازش (Overfitting)
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-4 font-medium">حالت حساسیت</th>
                  <th className="py-2.5 px-4 font-medium text-left">CAGR اسمی</th>
                  <th className="py-2.5 px-4 font-medium text-left">انحراف از مبنا</th>
                  <th className="py-2.5 px-4 font-medium text-left">Max DD</th>
                  <th className="py-2.5 px-4 font-medium text-left">Win Rate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {baselineWithSens.sensitivity.map((s) => (
                  <tr key={s.label} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 font-semibold text-slate-800">{s.label}</td>
                    <td dir="ltr" className="py-2.5 px-4 text-left font-mono tabular-nums font-bold text-teal-800">
                      {fmtSignedPct(s.cagrPct)}
                    </td>
                    <td dir="ltr" className="py-2.5 px-4 text-left font-mono tabular-nums text-slate-700">
                      {fmtSignedPct(s.deltaCagrPct)}
                    </td>
                    <td dir="ltr" className="py-2.5 px-4 text-left font-mono tabular-nums text-rose-700">
                      -{s.maxDdPct.toFixed(1)}%
                    </td>
                    <td dir="ltr" className="py-2.5 px-4 text-left font-mono tabular-nums text-slate-700">
                      {s.winRatePct.toFixed(1)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
