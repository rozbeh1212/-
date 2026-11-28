'use client';

import React from 'react';
import { ScenarioRunRow } from '@/lib/quant/scenarioMatrix';
import { PortfolioRiskSnapshot } from '@/lib/quant/strategyChartData';
import { Activity, Gauge, ShieldAlert, TrendingDown } from 'lucide-react';

interface PortfolioRiskMetricsCardProps {
  risk: PortfolioRiskSnapshot;
  scenarioRows?: ScenarioRunRow[];
  selectedScenarioId?: string;
  onSelectScenarioId?: (scenarioId: string) => void;
  onGoToDataTab?: () => void;
}

export default function PortfolioRiskMetricsCard({
  risk,
  scenarioRows = [],
  selectedScenarioId,
  onSelectScenarioId,
  onGoToDataTab,
}: PortfolioRiskMetricsCardProps) {
  const sharpePctFill =
    risk.sharpeRatio !== null
      ? Math.max(0, Math.min(100, (risk.sharpeRatio / 2.5) * 100))
      : 0;

  const ddPctFill =
    risk.maxDdPct !== null
      ? Math.max(0, Math.min(100, (risk.maxDdPct / 45) * 100))
      : 0;

  const currentSelectValue = selectedScenarioId || risk.selectedScenarioId;

  return (
    <section
      aria-label="شاخص‌های ریسک سبد (نسبت شارپ و حداکثر افت سرمایه)"
      className="w-full bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-3.5"
    >
      {/* Compact Header + Live scenarioMatrix.ts Selector */}
      <div className="space-y-2 pb-2.5 border-b border-slate-100">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-slate-900 truncate">
              کارت‌های ریسک لحظه‌ای سبد
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5 truncate">
              بروزرسانی زنده از <span className="ltr-isolate font-mono" dir="ltr">scenarioMatrix.ts</span>
            </p>
          </div>
          <span
            dir="ltr"
            className="ltr-isolate font-mono text-[10px] font-semibold text-teal-800 bg-teal-50 border border-teal-200 rounded px-1.5 py-0.5 shrink-0"
          >
            {risk.hasData ? 'LIVE' : 'WAIT'}
          </span>
        </div>

        {scenarioRows.length > 0 && onSelectScenarioId && (
          <label className="block">
            <span className="sr-only">انتخاب سناریوی ماتریس برای شاخص‌های ریسک</span>
            <select
              value={currentSelectValue}
              onChange={(e) => onSelectScenarioId(e.target.value)}
              className="w-full text-xs bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 text-slate-800 font-medium focus:outline-none focus:border-teal-600"
            >
              {scenarioRows.map((row) => (
                <option key={row.spec.id} value={row.spec.id}>
                  {row.spec.codeKey} — {row.spec.nameFa.slice(0, 36)}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {/* 2x2 Small Risk Metric Cards */}
      <div className="grid grid-cols-2 gap-2.5">
        {/* Card 1: Sharpe Ratio */}
        <div className="border border-slate-200 bg-slate-50/70 rounded-lg p-3 flex flex-col justify-between gap-1.5">
          <div className="flex items-center justify-between gap-1 text-[11px] text-slate-600">
            <span className="font-semibold text-slate-800 truncate">
              شارپ واقعی (منهای اخزا)
            </span>
            <Gauge className="w-3.5 h-3.5 text-teal-700 shrink-0" />
          </div>
          <div
            dir="ltr"
            className={`ltr-isolate text-xl font-bold font-mono leading-tight ${
              !risk.hasData
                ? 'text-slate-400'
                : (risk.sharpeRatio ?? 0) >= 1
                ? 'text-teal-800'
                : (risk.sharpeRatio ?? 0) >= 0.5
                ? 'text-amber-700'
                : 'text-rose-700'
            }`}
          >
            {risk.hasData && risk.sharpeRatio !== null
              ? risk.sharpeRatio.toFixed(2)
              : '—'}
          </div>
          <div className="space-y-1">
            <div className="h-1 w-full bg-slate-200 rounded-full overflow-hidden">
              <div
                style={{ width: `${sharpePctFill}%` }}
                className={`h-full transition-all ${
                  (risk.sharpeRatio ?? 0) >= 1
                    ? 'bg-teal-600'
                    : (risk.sharpeRatio ?? 0) >= 0.5
                    ? 'bg-amber-500'
                    : 'bg-rose-600'
                }`}
              />
            </div>
            <div className="text-[10px] text-slate-500 truncate">
              {risk.hasData ? risk.sharpeGradeFa : 'نیاز به دیتای طلا'}
            </div>
          </div>
        </div>

        {/* Card 2: Maximum Drawdown */}
        <div className="border border-slate-200 bg-slate-50/70 rounded-lg p-3 flex flex-col justify-between gap-1.5">
          <div className="flex items-center justify-between gap-1 text-[11px] text-slate-600">
            <span className="font-semibold text-slate-800 truncate">حداکثر افت</span>
            <TrendingDown className="w-3.5 h-3.5 text-rose-700 shrink-0" />
          </div>
          <div
            dir="ltr"
            className={`ltr-isolate text-xl font-bold font-mono leading-tight ${
              risk.hasData ? 'text-rose-700' : 'text-slate-400'
            }`}
          >
            {risk.hasData && risk.maxDdPct !== null
              ? `-${risk.maxDdPct.toFixed(1)}%`
              : '—'}
          </div>
          <div className="space-y-1">
            <div className="h-1 w-full bg-slate-200 rounded-full overflow-hidden">
              <div
                style={{ width: `${ddPctFill}%` }}
                className="h-full bg-rose-600 transition-all"
              />
            </div>
            <div className="text-[10px] text-slate-500 flex items-center justify-between gap-1">
              <span>طلا:</span>
              <span className="ltr-isolate font-mono font-medium text-amber-800" dir="ltr">
                {risk.hasData && risk.goldMaxDdPct !== null
                  ? `-${risk.goldMaxDdPct.toFixed(1)}%`
                  : '—'}
              </span>
            </div>
          </div>
        </div>

        {/* Card 3: Calmar Ratio & CAGR */}
        <div className="border border-slate-200 bg-slate-50/70 rounded-lg p-3 flex flex-col justify-between gap-1">
          <div className="flex items-center justify-between gap-1 text-[11px] text-slate-600">
            <span className="font-semibold text-slate-800 truncate">نسبت کالمار</span>
            <Activity className="w-3.5 h-3.5 text-slate-600 shrink-0" />
          </div>
          <div
            dir="ltr"
            className={`ltr-isolate text-lg font-bold font-mono leading-tight ${
              risk.hasData ? 'text-slate-900' : 'text-slate-400'
            }`}
          >
            {risk.hasData && risk.calmarRatio !== null
              ? risk.calmarRatio.toFixed(2)
              : '—'}
          </div>
          <div className="text-[10px] text-slate-500 flex items-center justify-between gap-1">
            <span>CAGR:</span>
            <span className="ltr-isolate font-mono font-semibold text-teal-800" dir="ltr">
              {risk.hasData && risk.cagrPct !== null
                ? `${risk.cagrPct >= 0 ? '+' : ''}${risk.cagrPct.toFixed(1)}%`
                : '—'}
            </span>
          </div>
        </div>

        {/* Card 4: Annualized Volatility & Win Rate */}
        <div className="border border-slate-200 bg-slate-50/70 rounded-lg p-3 flex flex-col justify-between gap-1">
          <div className="flex items-center justify-between gap-1 text-[11px] text-slate-600">
            <span className="font-semibold text-slate-800 truncate">نوسان سالانه</span>
            <span className="ltr-isolate font-mono text-[10px] text-slate-500" dir="ltr">
              σ·245D
            </span>
          </div>
          <div
            dir="ltr"
            className={`ltr-isolate text-lg font-bold font-mono leading-tight ${
              risk.hasData ? 'text-slate-900' : 'text-slate-400'
            }`}
          >
            {risk.hasData && risk.annualizedVolPct !== null
              ? `${risk.annualizedVolPct.toFixed(1)}%`
              : '—'}
          </div>
          <div className="text-[10px] text-slate-500 flex items-center justify-between gap-1">
            <span>نرخ برد:</span>
            <span className="ltr-isolate font-mono font-semibold text-slate-800" dir="ltr">
              {risk.hasData && risk.winRatePct !== null
                ? `${risk.winRatePct.toFixed(1)}%`
                : '—'}
            </span>
          </div>
        </div>
      </div>

      {risk.hasData && risk.v31Audit && (
        <div className="px-3 py-2 rounded-lg bg-emerald-50/60 border border-emerald-200 text-[11px] text-slate-700 flex flex-wrap items-center justify-between gap-2">
          <span>
            حداکثر افت باز واقعی (MAE):{' '}
            <strong dir="ltr" className="ltr-isolate font-mono text-rose-700">
              -{risk.v31Audit.maxOpenDrawdownMaePct.toFixed(1)}%
              {risk.v31Audit.maeWorstTicker ? ` (${risk.v31Audit.maeWorstTicker})` : ''}
            </strong>
          </span>
          <span>
            ترمز افت (م۱/م۲):{' '}
            <strong dir="ltr" className="ltr-isolate font-mono text-emerald-900">
              {risk.v31Audit.drawdownBrakeStage1Triggers} /{' '}
              {risk.v31Audit.drawdownBrakeStage2Triggers}
            </strong>
          </span>
        </div>
      )}

      {/* Bottom: Either Strict Real-Data Mode Prompt OR Compact Scenario Matrix Quick Cards */}
      {!risk.hasData ? (
        <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5 text-[11px]">
          <div className="flex items-start gap-2 text-slate-700">
            <ShieldAlert className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
            <p className="leading-relaxed text-slate-600">
              در حالت داده‌های واقعی، اعداد{' '}
              <span className="ltr-isolate font-mono" dir="ltr">Sharpe</span> و{' '}
              <span className="ltr-isolate font-mono" dir="ltr">Max DD</span>{' '}
              بلافاصله پس از بارگذاری CSV طلا از{' '}
              <span className="ltr-isolate font-mono" dir="ltr">scenarioMatrix</span>{' '}
              محاسبه می‌شوند.
            </p>
          </div>
          {onGoToDataTab && (
            <button
              type="button"
              onClick={onGoToDataTab}
              className="w-full py-2 px-3 text-xs font-medium bg-teal-700 hover:bg-teal-800 text-white rounded-lg transition-colors"
            >
              بارگذاری فایل طلا برای محاسبه زنده
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-1.5 pt-1 border-t border-slate-100">
          <div className="flex items-center justify-between text-[11px] text-slate-500">
            <span>مقایسه سریع ماتریس سناریوها</span>
            <span className="ltr-isolate font-mono text-[10px]" dir="ltr">
              Sharpe / MaxDD
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-1 gap-1.5">
            {risk.quickScenarioRisks.map((item) => {
              const isSelected = item.id === risk.selectedScenarioId;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectScenarioId?.(item.id)}
                  aria-pressed={isSelected}
                  className={`w-full px-2.5 py-1.5 rounded-lg border text-[11px] flex items-center justify-between gap-2 transition-colors text-right ${
                    isSelected
                      ? 'bg-teal-50/70 border-teal-400 text-slate-900'
                      : 'bg-white border-slate-200 hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5 min-w-0">
                    <span
                      className="w-2 h-2 rounded-xs shrink-0 inline-block"
                      style={{ backgroundColor: item.color }}
                    />
                    <span className={`truncate ${isSelected ? 'font-bold text-teal-900' : 'font-medium'}`}>
                      {item.shortLabelFa}
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-2 shrink-0 ltr-isolate font-mono" dir="ltr">
                    <span className={`font-semibold ${item.sharpeRatio >= 1 ? 'text-teal-800' : 'text-slate-700'}`}>
                      {item.sharpeRatio.toFixed(2)}
                    </span>
                    <span className="text-slate-300">/</span>
                    <span className="text-rose-700 font-medium">
                      -{item.maxDdPct.toFixed(1)}%
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
