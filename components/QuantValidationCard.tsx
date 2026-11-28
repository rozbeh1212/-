'use client';

import React, { useMemo } from 'react';
import { Activity, ShieldCheck, AlertTriangle, BarChart2 } from 'lucide-react';
import { computeQuantValidationReport } from '@/lib/quant/quantValidation';
import { BacktestResult } from '@/lib/quant/types';

interface QuantValidationCardProps {
  result: BacktestResult;
}

export default function QuantValidationCard({ result }: QuantValidationCardProps) {
  const report = useMemo(() => computeQuantValidationReport(result), [result]);

  if (!report.available || !report.inSample || !report.outOfSample || !report.dsr || !report.monteCarlo) {
    return (
      <section className="bg-white border border-slate-200 rounded-xl p-4 text-xs text-slate-600">
        {report.reasonFa}
      </section>
    );
  }

  const verdictStyle =
    report.dsr.verdict === 'ROBUST'
      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
      : report.dsr.verdict === 'CAUTION'
      ? 'bg-amber-50 border-amber-200 text-amber-950'
      : 'bg-rose-50 border-rose-200 text-rose-950';

  return (
    <section
      data-testid="quant-validation-card"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden"
    >
      <div className="px-4 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BarChart2 className="w-4 h-4 text-teal-700 shrink-0" />
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              آزمون علمی ضد بیش‌برازش (Walk-Forward · Deflated Sharpe · مونت‌کارلو)
            </h3>
            <p className="text-xs text-slate-600 mt-0.5">
              بر اساس روش‌شناسی Bailey &amp; López de Prado (2014) روی {report.sampleDays} روز واقعی با تصحیح {report.dsr.trialsCount} سناریوی آزموده‌شده
            </p>
          </div>
        </div>

        <div className={`px-3 py-1.5 text-xs font-bold border rounded-lg flex items-center gap-1.5 ${verdictStyle}`}>
          {report.dsr.verdict === 'ROBUST' ? (
            <ShieldCheck className="w-4 h-4 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          )}
          <span>{report.dsr.verdictLabelFa}</span>
        </div>
      </div>

      <div className="p-4 grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* 1. Walk-Forward IS vs OOS */}
        <div className="border border-slate-200 rounded-xl p-3.5 bg-slate-50/60 space-y-2.5">
          <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5 text-teal-700" />
            <span>۱. تفکیک درون‌نمونه (۶۵٪) در برابر خارج‌از‌نمونه (۳۵٪)</span>
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="bg-white border border-slate-200 rounded-lg p-2.5">
              <span className="block text-[11px] text-slate-600">دوره آموزش (IS)</span>
              <span className="block font-mono font-bold text-slate-900 mt-0.5" dir="ltr">
                CAGR: {report.inSample.cagrPct.toFixed(1)}%
              </span>
              <span className="block text-[11px] font-mono text-slate-600" dir="ltr">
                SR: {report.inSample.annualizedSharpe.toFixed(2)} | DD: -{report.inSample.maxDrawdownPct.toFixed(1)}%
              </span>
              <span className="block text-[11px] text-slate-500 mt-0.5 font-mono" dir="ltr">
                {report.inSample.startJDate} → {report.inSample.endJDate}
              </span>
            </div>

            <div className="bg-white border border-teal-200 rounded-lg p-2.5">
              <span className="block text-[11px] text-teal-800 font-semibold">دوره تست واقعی (OOS)</span>
              <span className="block font-mono font-bold text-teal-900 mt-0.5" dir="ltr">
                CAGR: {report.outOfSample.cagrPct.toFixed(1)}%
              </span>
              <span className="block text-[11px] font-mono text-slate-700" dir="ltr">
                SR: {report.outOfSample.annualizedSharpe.toFixed(2)} | DD: -{report.outOfSample.maxDrawdownPct.toFixed(1)}%
              </span>
              <span className="block text-[11px] text-slate-500 mt-0.5 font-mono" dir="ltr">
                {report.outOfSample.startJDate} → {report.outOfSample.endJDate}
              </span>
            </div>
          </div>
          {report.oosToIsSharpeRatio !== null && (
            <p className="text-[11px] text-slate-600">
              نسبت پایداری شارپ خارج‌از‌نمونه به درون‌نمونه:{' '}
              <strong className="font-mono text-slate-900" dir="ltr">
                {(report.oosToIsSharpeRatio * 100).toFixed(0)}%
              </strong>
            </p>
          )}
        </div>

        {/* 2. Deflated Sharpe Ratio */}
        <div className="border border-slate-200 rounded-xl p-3.5 bg-slate-50/60 space-y-2.5">
          <div className="text-xs font-bold text-slate-900">
            ۲. نسبت شارپ تعدیل‌شده (Deflated Sharpe Ratio)
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-3 space-y-1.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-slate-600">احتمال واقعی بودن آلفا (DSR):</span>
              <strong className="font-mono text-base text-teal-800" dir="ltr">
                {report.dsr.deflatedSharpeProbPct.toFixed(1)}%
              </strong>
            </div>
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-600">شارپ سالانه مشاهده‌شده:</span>
              <span className="font-mono font-semibold text-slate-900" dir="ltr">
                {report.dsr.observedSharpe.toFixed(2)}
              </span>
            </div>
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-600">حداقل شارپ تصادفی ({report.dsr.trialsCount} تست):</span>
              <span className="font-mono text-slate-700" dir="ltr">
                {report.dsr.expectedMaxSharpeNull.toFixed(2)}
              </span>
            </div>
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-600">چولگی / کشیدگی (Skew / Kurt):</span>
              <span className="font-mono text-slate-700" dir="ltr">
                {report.dsr.skewness.toFixed(2)} / {report.dsr.excessKurtosis.toFixed(2)}
              </span>
            </div>
          </div>
        </div>

        {/* 3. Block-Bootstrap Monte Carlo */}
        <div className="border border-slate-200 rounded-xl p-3.5 bg-slate-50/60 space-y-2.5">
          <div className="text-xs font-bold text-slate-900">
            ۳. شبیه‌سازی مونت‌کارلو بلوکی ({report.monteCarlo.simulations} مسیر · بلوک {report.monteCarlo.blockLengthDays} روزه)
          </div>
          <div className="bg-white border border-slate-200 rounded-lg p-3 space-y-1.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-slate-600">میانه بازده مرکب (Median CAGR):</span>
              <strong className="font-mono text-teal-800" dir="ltr">
                {report.monteCarlo.medianCagrPct.toFixed(1)}%
              </strong>
            </div>
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-600">بدترین ۵٪ سناریوها (P05 CAGR):</span>
              <strong className="font-mono text-amber-800" dir="ltr">
                {report.monteCarlo.p05WorstCagrPct.toFixed(1)}%
              </strong>
            </div>
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-600">میانه افت سرمایه (Median MaxDD):</span>
              <span className="font-mono font-semibold text-slate-800" dir="ltr">
                -{report.monteCarlo.medianMaxDdPct.toFixed(1)}%
              </span>
            </div>
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-600">بدترین ۵٪ افت سرمایه (P95 MaxDD):</span>
              <strong className="font-mono text-rose-700" dir="ltr">
                -{report.monteCarlo.p95WorstMaxDdPct.toFixed(1)}%
              </strong>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
