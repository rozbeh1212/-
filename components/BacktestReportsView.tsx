'use client';

import React, { useCallback, useMemo, useState } from 'react';
import { Download, Printer } from 'lucide-react';
import { exportBacktestTradesToSafeCsv } from '@/lib/quant/backtestEngine';
import { getDetailedBullionStatArbReport } from '@/lib/quant/bullionStatArbReport';
import { buildFourPillarQuantSnapshot } from '@/lib/quant/fourPillarQuantEngine';
import type { QuantLoopholeDiagnosticsBundle } from '@/lib/quant/iranQuantMath';
import { BacktestResult, FeatureFlags } from '@/lib/quant/types';
import type { AcademicBlindBacktestSummary } from '@/lib/quant/academicBlindBacktest';
import type {
  AcademicLiveSignalsBundle,
  AcademicOverlayConfig,
  UnifiedAcademicOverlayResult,
} from '@/lib/quant/unifiedAcademicOverlay';
import AcademicOverlayControlPanel from './AcademicOverlayControlPanel';
import DataCoverageAuditTable from './DataCoverageAuditTable';
import DrawdownRiskAttributionD3 from './DrawdownRiskAttributionD3';
import EquityChart from './EquityChart';
import MacroTrendsChart from './MacroTrendsChart';
import QuantValidationCard from './QuantValidationCard';
import RealYieldContractionChart from './RealYieldContractionChart';

interface BacktestReportsViewProps {
  result: BacktestResult;
  flags: FeatureFlags;
  quantLoopholeDiagnostics?: QuantLoopholeDiagnosticsBundle | null;
  academicBlindBacktest?: AcademicBlindBacktestSummary;
  overlayConfig?: AcademicOverlayConfig;
  onChangeOverlayConfig?: (next: AcademicOverlayConfig) => void;
  unifiedOverlay?: UnifiedAcademicOverlayResult;
  liveSignals?: AcademicLiveSignalsBundle;
  onSendToExecutionAdvisor?: (req: {
    symbol: string;
    side: 'BUY' | 'SELL';
    shares: number;
    reasonFa?: string;
  }) => void;
  onGoToDataTab?: () => void;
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

export default function BacktestReportsView({
  result,
  flags,
  quantLoopholeDiagnostics,
  academicBlindBacktest,
  overlayConfig,
  onChangeOverlayConfig,
  unifiedOverlay,
  liveSignals,
  onSendToExecutionAdvisor,
  onGoToDataTab,
}: BacktestReportsViewProps) {
  const [tradeFilter, setTradeFilter] = useState<'ALL' | 'BUY' | 'SELL'>('ALL');
  const [symbolQuery, setSymbolQuery] = useState('');

  const filteredTrades = useMemo(() => {
    return result.trades
      .filter((t) => {
        if (tradeFilter === 'BUY' && t.side !== 'BUY') return false;
        if (tradeFilter === 'SELL' && t.side !== 'SELL') return false;
        if (symbolQuery.trim() && !t.symbol.includes(symbolQuery.trim())) {
          return false;
        }
        return true;
      })
      .slice(-60)
      .reverse();
  }, [result.trades, tradeFilter, symbolQuery]);

  const handleExportSafeCsv = useCallback(() => {
    const csvContent = exportBacktestTradesToSafeCsv(result.trades);
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'banker_backtest_trades_safe.csv';
    a.click();
    URL.revokeObjectURL(url);
  }, [result.trades]);

  const handleExportFullReportJson = useCallback(() => {
    const payload = {
      exportedAtIso: new Date().toISOString(),
      v31Backtest: {
        blocked: Boolean(result.blocked),
        blockReason: result.blockReason ?? null,
        goldBenchmarkSymbol: result.goldBenchmarkSymbol ?? null,
        overlapRange: {
          startDate: result.overlapStartDate ?? null,
          startJDate: result.overlapStartJDate ?? null,
          endDate: result.overlapEndDate ?? null,
          endJDate: result.overlapEndJDate ?? null,
        },
        summary: result.blocked
          ? null
          : {
              cagrPct: result.cagrPct,
              realCagrPct: result.realCagrPct,
              goldCagrPct: result.goldCagrPct,
              winRatePct: result.winRatePct,
              maxDdPct: result.maxDdPct,
              sharpeRatio: result.sharpeRatio,
              finalEquityToman: result.finalEquity,
              totalTrades: result.totalTrades,
            },
        v31Audit: result.blocked ? null : (result.v31Audit ?? null),
        pnlAttribution: result.blocked ? [] : result.pnlAttribution,
        yearlyPerformance: result.blocked ? [] : result.yearlyPerformance,
        trades: result.blocked ? [] : result.trades,
      },
      bullionStatArbBacktest: getDetailedBullionStatArbReport(),
      fourPillarQuantSnapshot: buildFourPillarQuantSnapshot(),
      quantLoopholeDiagnostics: quantLoopholeDiagnostics ?? null,
      academic70BBlindBacktest: academicBlindBacktest ?? null,
      unifiedAcademicOverlay: unifiedOverlay ?? null,
      academicOverlayConfig: overlayConfig ?? null,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'banker_online_full_backtest_report.json';
    a.click();
    URL.revokeObjectURL(url);
  }, [result, quantLoopholeDiagnostics, academicBlindBacktest, unifiedOverlay, overlayConfig]);

  if (result.blocked) {
    return (
      <div className="space-y-6">
        <div className="bg-white border border-rose-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base font-bold text-rose-900">
              اجرای بک‌تست متوقف شد (Strict Real-Data Mode)
            </h2>
            <p className="text-xs sm:text-sm text-rose-800">{result.blockReason}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="reports-export-json-btn"
              onClick={handleExportFullReportJson}
              className="px-3.5 py-2 text-xs font-medium bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              <span>دانلود گزارش JSON کامل</span>
            </button>
            {onGoToDataTab && (
              <button
                type="button"
                onClick={onGoToDataTab}
                className="px-4 py-2 text-xs font-medium bg-teal-700 hover:bg-teal-800 text-white rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                آپلود فایل ZIP یا CSV طلا (لوتوس / عیار)
              </button>
            )}
          </div>
        </div>

        <DrawdownRiskAttributionD3
          result={result}
          onGoToDataTab={onGoToDataTab}
        />

        <RealYieldContractionChart
          result={result}
          flags={flags}
          onGoToDataTab={onGoToDataTab}
        />

        <MacroTrendsChart
          result={result}
          flags={flags}
          onGoToDataTab={onGoToDataTab}
        />

        <DataCoverageAuditTable
          rows={result.auditRows}
          goldBenchmarkSymbol={result.goldBenchmarkSymbol}
          overlapStartJDate={result.overlapStartJDate}
          overlapEndJDate={result.overlapEndJDate}
          blockReason={result.blockReason}
        />

        {overlayConfig && onChangeOverlayConfig && unifiedOverlay && liveSignals && (
          <AcademicOverlayControlPanel
            config={overlayConfig}
            onChangeConfig={onChangeOverlayConfig}
            overlayResult={unifiedOverlay}
            liveSignals={liveSignals}
            onSendSignalToExecution={onSendToExecutionAdvisor}
          />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-2 no-print">
        <span className="text-xs font-semibold text-slate-700">
          خروجی گزارش علمی بک‌تست و دفترچه معاملات واقعی
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="reports-export-json-btn"
            onClick={handleExportFullReportJson}
            className="px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors inline-flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            <span>دانلود گزارش JSON کامل</span>
          </button>
          <button
            type="button"
            data-testid="reports-export-csv-btn"
            onClick={handleExportSafeCsv}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors inline-flex items-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5" />
            <span>خروجی CSV امن معاملات</span>
          </button>
          <button
            type="button"
            data-testid="reports-print-btn"
            onClick={() => window.print()}
            className="px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors inline-flex items-center gap-1.5"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>چاپ / ذخیره PDF گزارش</span>
          </button>
        </div>
      </div>

      <DataCoverageAuditTable
        rows={result.auditRows}
        goldBenchmarkSymbol={result.goldBenchmarkSymbol}
        overlapStartJDate={result.overlapStartJDate}
        overlapEndJDate={result.overlapEndJDate}
      />

      {overlayConfig && onChangeOverlayConfig && unifiedOverlay && liveSignals && (
        <AcademicOverlayControlPanel
          config={overlayConfig}
          onChangeConfig={onChangeOverlayConfig}
          overlayResult={unifiedOverlay}
          liveSignals={liveSignals}
          onSendSignalToExecution={onSendToExecutionAdvisor}
        />
      )}

      {/* 4-Column Mandatory KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">بازده مرکب سالانه (CAGR)</div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span
              dir="ltr"
              className="inline-block text-2xl font-bold font-mono tabular-nums text-teal-800"
            >
              {fmtSignedPct(result.cagrPct)}
            </span>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              طلا ({result.goldBenchmarkSymbol}):{' '}
              <span dir="ltr" className="inline-block">
                {fmtSignedPct(result.goldCagrPct)}
              </span>
            </span>
          </div>
          <div className="mt-1.5 text-xs text-slate-600 font-mono tabular-nums">
            قدرت خرید واقعی (CPI):{' '}
            <span dir="ltr" className="inline-block">
              {fmtSignedPct(result.realCagrPct)}
            </span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">نرخ موفقیت معاملات (Win Rate)</div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span
              dir="ltr"
              className="inline-block text-2xl font-bold font-mono tabular-nums text-slate-900"
            >
              {result.winRatePct.toFixed(1)}%
            </span>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              {result.totalTrades} رویداد
            </span>
          </div>
          <div className="mt-1.5 text-xs text-slate-600 font-mono tabular-nums">
            نسبت شارپ:{' '}
            <span dir="ltr" className="inline-block">
              {result.sharpeRatio.toFixed(2)}
            </span>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">بیشینه افت سرمایه (Max DD)</div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span
              dir="ltr"
              className="inline-block text-2xl font-bold font-mono tabular-nums text-rose-700"
            >
              -{result.maxDdPct.toFixed(1)}%
            </span>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              طلا:{' '}
              <span dir="ltr" className="inline-block">
                -{result.goldMaxDdPct.toFixed(1)}%
              </span>
            </span>
          </div>
          <div className="mt-1.5 text-xs text-slate-600 font-mono tabular-nums">
            توقف ترمز Killswitch: {result.killSwitchTriggeredCount} روز
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">ارزش نهایی کل سبد (از ۶۶B پایه)</div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span
              dir="ltr"
              className="inline-block text-2xl font-bold font-mono tabular-nums text-slate-900"
            >
              {fmtBillions(result.finalEquity)} B
            </span>
            <span className="text-xs font-mono tabular-nums text-amber-700">
              طلا:{' '}
              <span dir="ltr" className="inline-block">
                {fmtBillions(result.finalGoldBenchmark)} B
              </span>
            </span>
          </div>
          <div className="mt-1.5 text-xs text-slate-600 font-mono tabular-nums">
            مستمری پرداخت‌شده:{' '}
            <span dir="ltr" className="inline-block">
              {fmtBillions(result.totalPensionPaid)} B
            </span>
          </div>
        </div>
      </div>

      {/* Statistical Anti-Overfitting Validation (Walk-Forward IS/OOS, DSR, Block-Bootstrap Monte Carlo) */}
      <QuantValidationCard result={result} />

      {/* Embedded 70B 4-Strategy Academic Blind Backtest Results */}
      {academicBlindBacktest && academicBlindBacktest.available && (
        <section
          data-testid="reports-academic-70b-section"
          className="bg-white border border-slate-200 rounded-xl overflow-hidden"
        >
          <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                نتیجه بک‌تست کور (۴ استراتژی آربیتراژ و حق‌تقدم با نرخ بدون ریسک ۳۴٪)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                دوره کور از <span className="font-mono" dir="ltr">{academicBlindBacktest.blindOosStartJDate}</span> تا{' '}
                <span className="font-mono" dir="ltr">{academicBlindBacktest.blindOosEndJDate}</span> ({academicBlindBacktest.blindOosDays} روز معاملاتی · تقسیم {100 - academicBlindBacktest.blindOosSplitRatioPct}٪ / {academicBlindBacktest.blindOosSplitRatioPct}٪)
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-slate-100 border-b border-slate-100">
            <div className="p-4">
              <div className="text-xs text-slate-500">بازده دوره کور (Blind OOS)</div>
              <div
                dir="ltr"
                className={`mt-1 text-lg font-bold font-mono tabular-nums ${
                  academicBlindBacktest.blindOosReturnPct >= 0 ? 'text-teal-800' : 'text-rose-700'
                }`}
              >
                {fmtSignedPct(academicBlindBacktest.blindOosReturnPct)}
              </div>
              <div className="text-[11px] text-slate-500 font-mono" dir="ltr">
                CAGR: {fmtSignedPct(academicBlindBacktest.blindOosCagrPct)}
              </div>
            </div>
            <div className="p-4">
              <div className="text-xs text-slate-500">ارزش نهایی سبد آربیتراژ</div>
              <div dir="ltr" className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900">
                {fmtBillions(academicBlindBacktest.finalCapitalToman)} B
              </div>
              <div className="text-[11px] text-slate-500 font-mono" dir="ltr">
                Full: {fmtSignedPct(academicBlindBacktest.fullPeriodReturnPct)}
              </div>
            </div>
            <div className="p-4">
              <div className="text-xs text-slate-500">آلفای OOS نسبت به اخزا ۳۴٪</div>
              <div dir="ltr" className="mt-1 text-lg font-bold font-mono tabular-nums text-teal-800">
                {fmtSignedPct(academicBlindBacktest.blindOosAlphaVsRfPct)}
              </div>
              <div className="text-[11px] text-slate-500 font-mono" dir="ltr">
                RF 34%: {fmtSignedPct(academicBlindBacktest.blindOosRiskFree34ReturnPct)}
              </div>
            </div>
            <div className="p-4">
              <div className="text-xs text-slate-500">Max DD (OOS) / Sharpe</div>
              <div dir="ltr" className="mt-1 text-lg font-bold font-mono tabular-nums text-rose-700">
                -{academicBlindBacktest.blindOosMaxDdPct.toFixed(2)}%{' '}
                <span className="text-slate-700 text-sm">
                  / {academicBlindBacktest.blindOosSharpeRatio.toFixed(2)}
                </span>
              </div>
              <div className="text-[11px] text-slate-500 font-mono">
                {academicBlindBacktest.blindOosTrades} معامله کور · {academicBlindBacktest.totalKillSwitchBlocks} Kill-Switch
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-4 font-medium">استراتژی آکادمیک</th>
                  <th className="py-2.5 px-3 font-medium text-left">بازده کور OOS</th>
                  <th className="py-2.5 px-3 font-medium text-left">CAGR کور</th>
                  <th className="py-2.5 px-3 font-medium text-left">Max DD OOS</th>
                  <th className="py-2.5 px-3 font-medium text-left">Win Rate</th>
                  <th className="py-2.5 px-3 font-medium text-left">معاملات (کور/کل)</th>
                  <th className="py-2.5 px-4 font-medium">Kill-Switch</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {academicBlindBacktest.strategies.map((st) => (
                  <tr key={st.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 font-semibold text-slate-900">{st.nameFa}</td>
                    <td
                      className={`py-2.5 px-3 text-left font-mono tabular-nums font-semibold ${
                        st.blindOosReturnPct >= 0 ? 'text-teal-700' : 'text-rose-700'
                      }`}
                      dir="ltr"
                    >
                      {fmtSignedPct(st.blindOosReturnPct)}
                    </td>
                    <td className="py-2.5 px-3 text-left font-mono tabular-nums text-slate-800" dir="ltr">
                      {fmtSignedPct(st.blindOosCagrPct)}
                    </td>
                    <td className="py-2.5 px-3 text-left font-mono tabular-nums text-rose-700" dir="ltr">
                      -{st.blindOosMaxDdPct.toFixed(2)}%
                    </td>
                    <td className="py-2.5 px-3 text-left font-mono tabular-nums text-slate-700" dir="ltr">
                      {st.totalTrades > 0 ? `${st.winRatePct.toFixed(1)}%` : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-left font-mono tabular-nums text-slate-700" dir="ltr">
                      {st.blindOosTrades} / {st.totalTrades}
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-amber-700">
                      {st.killSwitchTriggers} بار
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Equity & Gold Benchmark Chart */}
      <EquityChart
        curve={result.equityCurve}
        applesToApplesGold={flags.APPLES_TO_APPLES_GOLD}
        strategyLabel={
          flags.USE_V28_1_HYBRID_KISS
            ? 'سبد بنکدار V28.1'
            : flags.USE_RELATIVE_GOLD_ROTATION
            ? 'سبد بنکدار V28'
            : 'سبد بنکدار V27'
        }
      />

      {/* D3.js 4-Bucket Portfolio Drawdown Risk Attribution */}
      <DrawdownRiskAttributionD3
        result={result}
        onGoToDataTab={onGoToDataTab}
      />

      {/* Macro Real Yield Contraction AreaChart (CPI_Annual vs Akhza_YTM & Gold) */}
      <RealYieldContractionChart
        result={result}
        flags={flags}
        onGoToDataTab={onGoToDataTab}
      />

      {/* Macro-Economic Trends & Inflation-Adjusted Asset Performance (Recharts) */}
      <MacroTrendsChart
        result={result}
        flags={flags}
        onGoToDataTab={onGoToDataTab}
      />

      {/* PnL Attribution Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              تفکیک سود و زیان بر اساس منبع (PnL Attribution)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              سهم سهام منفرد، ETF بخشی، زعفران، سپر طلا و سود اخزا / درآمد ثابت ۳۶۵ روزه
            </p>
          </div>
          <span className="text-xs text-slate-500 font-mono tabular-nums">
            واحد: میلیارد تومان
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-right">
            <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-4 font-medium">منبع درآمد</th>
                <th className="py-2.5 px-4 font-medium text-left">سود/زیان خالص (B تومان)</th>
                <th className="py-2.5 px-4 font-medium text-left">سهم از کل سود</th>
                <th className="py-2.5 px-4 font-medium text-left">تعداد خروج</th>
                <th className="py-2.5 px-4 font-medium text-left">Win Rate</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {result.pnlAttribution.map((row) => (
                <tr key={row.sourceKey} className="hover:bg-slate-50/70">
                  <td className="py-2.5 px-4 font-medium text-slate-800">
                    {row.source}
                  </td>
                  <td
                    className={`py-2.5 px-4 text-left font-mono tabular-nums font-semibold ${
                      row.realizedAndUnrealizedPnl >= 0
                        ? 'text-teal-700'
                        : 'text-rose-700'
                    }`}
                    dir="ltr"
                  >
                    {fmtBillions(row.realizedAndUnrealizedPnl)} B
                  </td>
                  <td
                    className="py-2.5 px-4 text-left font-mono tabular-nums text-slate-700"
                    dir="ltr"
                  >
                    {row.contributionPct.toFixed(1)}%
                  </td>
                  <td
                    className="py-2.5 px-4 text-left font-mono tabular-nums text-slate-600"
                    dir="ltr"
                  >
                    {row.tradesCount}
                  </td>
                  <td
                    className="py-2.5 px-4 text-left font-mono tabular-nums text-slate-600"
                    dir="ltr"
                  >
                    {row.tradesCount > 0 ? `${row.winRatePct.toFixed(1)}%` : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Year-by-Year Performance (1399 - 1405) */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              جدول عملکرد سال‌به‌سال ({result.overlapStartJDate} تا {result.overlapEndJDate})
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              مقایسه بازده اسمی و واقعی تعدیل‌شده با تورم (CPI) در برابر بنچمارک طلا ({result.goldBenchmarkSymbol})
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
            {flags.USE_V28_1_HYBRID_KISS && (
              <span className="font-semibold text-teal-800">
                حالت V28.1 (هیبرید KISS + پارک ۶۰/۴۰ + ETF بخشی)
              </span>
            )}
            {flags.USE_RELATIVE_GOLD_ROTATION && !flags.USE_V28_1_HYBRID_KISS && (
              <span className="font-semibold text-teal-800">
                حالت V28 (چرخش نسبی طلا ۶۰/۴۰)
              </span>
            )}
            {flags.EXCLUDE_1399_RALLY && (
              <>
                <span aria-hidden="true" className="text-slate-300">·</span>
                <span data-testid="reports-exclude-1399-note" className="font-semibold text-amber-800">
                  شروع از ۱۴۰۰ (رالی ۱۳۹۹ حذف شده)
                </span>
              </>
            )}
            {flags.USE_BARBELL_80_20_GOLD && (
              <>
                <span aria-hidden="true" className="text-slate-300">·</span>
                <span data-testid="reports-barbell-8020-note" className="font-semibold text-teal-800">
                  ساختار دمبل ۸۰/۲۰ طلا (V28.2)
                </span>
              </>
            )}
            {(() => {
              const activeIranGuards = [
                flags.USE_GOLD_NAV_BUBBLE_GUARD,
                flags.USE_LEVERAGED_BUBBLE_GUARD,
                flags.USE_QUEUE_AND_BAND_GUARD,
                flags.USE_FX_GAP_TRAP_FILTER,
                flags.USE_AKHZA_DYNAMIC_6040,
                flags.USE_MARKET_FLOW_5D_CONFIRM,
              ].filter(Boolean).length;
              return (
                <>
                  <span aria-hidden="true" className="text-slate-300">·</span>
                  <span
                    data-testid="reports-iran-guards-count"
                    className={activeIranGuards > 0 ? 'font-semibold text-teal-800' : 'text-slate-500'}
                  >
                    گاردهای بومی ایران: {activeIranGuards} از ۶ فعال
                  </span>
                </>
              );
            })()}
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-right">
            <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-4 font-medium">سال شمسی</th>
                <th className="py-2.5 px-4 font-medium text-left">بازده اسمی سبد</th>
                <th className="py-2.5 px-4 font-medium text-left">بازده طلا</th>
                <th className="py-2.5 px-4 font-medium text-left">تورم CPI</th>
                <th className="py-2.5 px-4 font-medium text-left">بازده واقعی سبد</th>
                <th className="py-2.5 px-4 font-medium text-left">بازده واقعی طلا</th>
                <th className="py-2.5 px-4 font-medium text-left">Max DD سال</th>
                <th className="py-2.5 px-4 font-medium text-left">معاملات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {result.yearlyPerformance.map((yr) => (
                <tr key={yr.jalaliYear} className="hover:bg-slate-50/70">
                  <td className="py-2.5 px-4 font-mono tabular-nums font-semibold text-slate-900">
                    {yr.jalaliYear}
                  </td>
                  <td
                    className={`py-2.5 px-4 text-left font-mono tabular-nums font-semibold ${
                      yr.strategyReturnPct >= 0 ? 'text-teal-700' : 'text-rose-700'
                    }`}
                    dir="ltr"
                  >
                    {fmtSignedPct(yr.strategyReturnPct)}
                  </td>
                  <td
                    className="py-2.5 px-4 text-left font-mono tabular-nums text-amber-700"
                    dir="ltr"
                  >
                    {fmtSignedPct(yr.goldReturnPct)}
                  </td>
                  <td
                    className="py-2.5 px-4 text-left font-mono tabular-nums text-slate-600"
                    dir="ltr"
                  >
                    {fmtSignedPct(yr.cpiInflationPct)}
                  </td>
                  <td
                    className={`py-2.5 px-4 text-left font-mono tabular-nums font-medium ${
                      yr.realStrategyReturnPct >= 0 ? 'text-teal-700' : 'text-rose-700'
                    }`}
                    dir="ltr"
                  >
                    {fmtSignedPct(yr.realStrategyReturnPct)}
                  </td>
                  <td
                    className={`py-2.5 px-4 text-left font-mono tabular-nums ${
                      yr.realGoldReturnPct >= 0 ? 'text-slate-700' : 'text-rose-700'
                    }`}
                    dir="ltr"
                  >
                    {fmtSignedPct(yr.realGoldReturnPct)}
                  </td>
                  <td
                    className="py-2.5 px-4 text-left font-mono tabular-nums text-rose-700"
                    dir="ltr"
                  >
                    -{yr.maxDrawdownPct.toFixed(1)}%
                  </td>
                  <td
                    className="py-2.5 px-4 text-left font-mono tabular-nums text-slate-600"
                    dir="ltr"
                  >
                    {yr.tradesCount}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Parameter Sensitivity +-10% */}
      {result.sensitivity.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-100">
            <h3 className="text-base font-semibold text-slate-900">
              نتیجه آزمون حساسیت ±۱۰٪ آستانه‌ها (PARAM_SENSITIVITY_10PCT)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              بررسی پایداری استراتژی و عدم Overfitting هنگام جابه‌جایی آستانه‌های کولیس طلا، IOFI و خروج
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-right">
              <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-4 font-medium">سناریو</th>
                  <th className="py-2.5 px-4 font-medium text-left">CAGR اسمی</th>
                  <th className="py-2.5 px-4 font-medium text-left">انحراف از مبنا</th>
                  <th className="py-2.5 px-4 font-medium text-left">Max DD</th>
                  <th className="py-2.5 px-4 font-medium text-left">Win Rate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {result.sensitivity.map((s) => (
                  <tr key={s.label} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4 font-medium text-slate-900">
                      {s.label}
                    </td>
                    <td
                      className="py-2.5 px-4 text-left font-mono tabular-nums font-semibold text-teal-700"
                      dir="ltr"
                    >
                      {fmtSignedPct(s.cagrPct)}
                    </td>
                    <td
                      className="py-2.5 px-4 text-left font-mono tabular-nums text-slate-600"
                      dir="ltr"
                    >
                      {s.deltaCagrPct === 0 ? '0.0%' : fmtSignedPct(s.deltaCagrPct)}
                    </td>
                    <td
                      className="py-2.5 px-4 text-left font-mono tabular-nums text-rose-700"
                      dir="ltr"
                    >
                      -{s.maxDdPct.toFixed(1)}%
                    </td>
                    <td
                      className="py-2.5 px-4 text-left font-mono tabular-nums text-slate-700"
                      dir="ltr"
                    >
                      {s.winRatePct.toFixed(1)}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Trade Log */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              دفترکل معاملات بکتست (۶۰ رویداد اخیر)
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={symbolQuery}
              onChange={(e) => setSymbolQuery(e.target.value)}
              placeholder="فیلتر نماد (مثلاً متال)..."
              aria-label="فیلتر نماد در دفترکل معاملات"
              className="px-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-white text-slate-800 focus:outline-none focus:border-teal-600"
            />
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(['ALL', 'BUY', 'SELL'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setTradeFilter(f)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    tradeFilter === f
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {f === 'ALL' ? 'همه' : f === 'BUY' ? 'خرید' : 'فروش'}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-right">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-4 font-medium">تاریخ شمسی</th>
                <th className="py-2.5 px-4 font-medium">نماد</th>
                <th className="py-2.5 px-4 font-medium">عملیات</th>
                <th className="py-2.5 px-4 font-medium text-left">تعداد</th>
                <th className="py-2.5 px-4 font-medium text-left">قیمت (تومان)</th>
                <th className="py-2.5 px-4 font-medium text-left">سود/زیان تحقق‌یافته</th>
                <th className="py-2.5 px-4 font-medium">دلیل سیگنال</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredTrades.map((tr) => (
                <tr key={tr.id} className="hover:bg-slate-50/70">
                  <td className="py-2 px-4 font-mono tabular-nums text-slate-600">
                    {tr.jDate}
                  </td>
                  <td className="py-2 px-4 font-semibold text-slate-900">
                    {tr.symbol}
                  </td>
                  <td className="py-2 px-4">
                    <span
                      className={`font-medium ${
                        tr.side === 'BUY'
                          ? 'text-teal-700'
                          : tr.side === 'SELL'
                          ? 'text-rose-700'
                          : 'text-amber-700'
                      }`}
                    >
                      {tr.side === 'BUY'
                        ? `خرید پله ${tr.tranche ?? 1}`
                        : tr.side === 'SELL'
                        ? 'فروش'
                        : 'آزادسازی DPS'}
                    </span>
                  </td>
                  <td
                    className="py-2 px-4 text-left font-mono tabular-nums text-slate-700"
                    dir="ltr"
                  >
                    {tr.shares.toLocaleString('en-US')}
                  </td>
                  <td
                    className="py-2 px-4 text-left font-mono tabular-nums text-slate-700"
                    dir="ltr"
                  >
                    {tr.price.toLocaleString('en-US')}
                  </td>
                  <td
                    className={`py-2 px-4 text-left font-mono tabular-nums font-medium ${
                      tr.realizedPnl > 0
                        ? 'text-teal-700'
                        : tr.realizedPnl < 0
                        ? 'text-rose-700'
                        : 'text-slate-400'
                    }`}
                    dir="ltr"
                  >
                    {tr.realizedPnl !== 0
                      ? `${fmtBillions(tr.realizedPnl)} B`
                      : '—'}
                  </td>
                  <td className="py-2 px-4 text-slate-600">{tr.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
