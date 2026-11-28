'use client';

import React, { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { PrecomputedMarket } from '@/lib/quant/backtestEngine';
import { formatScaledCapital } from '@/lib/quant/persianFormat';
import {
  computeLivePortfolioRiskMetrics,
  computeMarkowitzRebalancePlan,
  LiveRiskControlSettings,
  RebalanceMethod,
} from '@/lib/quant/portfolioOptimization';
import { VaultState } from '@/lib/quant/types';
import ConceptHint from '@/components/ConceptHint';
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  Scale,
  Send,
  ShieldAlert,
  SlidersHorizontal,
  TrendingDown,
} from 'lucide-react';

interface LivePortfolioRiskAndRebalancePanelProps {
  ctx: PrecomputedMarket;
  vault: VaultState;
  settings: LiveRiskControlSettings;
  onUpdateSettings: (next: LiveRiskControlSettings) => void;
  onSendToExecutionAdvisor?: (req: {
    symbol: string;
    side: 'BUY' | 'SELL';
    shares: number;
    reasonFa?: string;
  }) => void;
  onOpenBacktestComparison?: () => void;
}

const METHOD_OPTIONS: { id: RebalanceMethod; labelFa: string; shortFa: string }[] = [
  { id: 'MARKOWITZ_MAX_SHARPE', labelFa: 'مارکویتز (حداکثر شارپ)', shortFa: 'Max Sharpe' },
  { id: 'MIN_VARIANCE', labelFa: 'حداقل واریانس (GMV)', shortFa: 'Min Var' },
  { id: 'RISK_PARITY', labelFa: 'توازن ریسک (Risk Parity)', shortFa: 'Risk Parity' },
];

export default function LivePortfolioRiskAndRebalancePanel({
  ctx,
  vault,
  settings,
  onUpdateSettings,
  onSendToExecutionAdvisor,
  onOpenBacktestComparison,
}: LivePortfolioRiskAndRebalancePanelProps) {
  const [chartTab, setChartTab] = useState<'equity' | 'drawdown'>('drawdown');

  const riskReport = useMemo(() => {
    if (!settings.enableLiveRiskMetrics) return null;
    return computeLivePortfolioRiskMetrics(vault, ctx, { lookbackDays: 250 });
  }, [vault, ctx, settings.enableLiveRiskMetrics]);

  const rebalancePlan = useMemo(() => {
    if (!settings.enableMarkowitzAutoRebalance) return null;
    return computeMarkowitzRebalancePlan(vault, ctx, {
      method: settings.rebalanceMethod,
      maxSingleAssetWeightPct: settings.maxSingleAssetWeightPct,
      includeGoldAndFixedSleeve: settings.includeGoldAndFixedSleeve,
      lookbackDays: 120,
    });
  }, [
    vault,
    ctx,
    settings.enableMarkowitzAutoRebalance,
    settings.rebalanceMethod,
    settings.maxSingleAssetWeightPct,
    settings.includeGoldAndFixedSleeve,
  ]);

  const sharpeBarPct = riskReport
    ? Math.min(100, Math.max(4, ((riskReport.sharpeRatio + 1) / 4) * 100))
    : 0;
  const ddBarPct = riskReport ? Math.min(100, Math.max(2, riskReport.maxDrawdownPct * 2.5)) : 0;

  return (
    <section
      aria-label="ماژول مدیریت ریسک، شارپ سبد فعلی و بازتوزیع خودکار مارکویتز"
      data-testid="live-risk-rebalance-panel"
      className="space-y-4"
    >
      {/* Unified Live On/Off Toggle Bar (Active Trading Control) */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4 text-teal-700 shrink-0" />
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                کنترل ماژول‌های ریسک و بهینه‌سازی در معاملات فعال
              </h3>
              <p className="text-xs text-slate-500">
                هر یک از ۳ ابزار زیر را می‌توانید به‌صورت دلخواه در معاملات زنده روشن یا خاموش کنید (ذخیره خودکار در مرورگر)
              </p>
            </div>
          </div>

          {onOpenBacktestComparison && (
            <button
              type="button"
              data-testid="open-markowitz-backtest-btn"
              onClick={onOpenBacktestComparison}
              className="px-3 py-1.5 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span>مقایسه مارکویتز و ADTV در بکتست</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 pt-1">
          <label className="flex items-start justify-between gap-3 p-3 rounded-lg border border-slate-200 bg-slate-50/70 hover:bg-slate-50 cursor-pointer">
            <div className="space-y-0.5">
              <div className="text-xs font-semibold text-slate-900">
                ۱. ماژول شارپ و افت سرمایه سبد فعلی
              </div>
              <div className="text-[11px] text-slate-500">
                محاسبه زنده Sharpe و Max Drawdown دارایی‌های فعلی
              </div>
            </div>
            <input
              type="checkbox"
              data-testid="toggle-live-risk-metrics"
              checked={settings.enableLiveRiskMetrics}
              onChange={(e) =>
                onUpdateSettings({ ...settings, enableLiveRiskMetrics: e.target.checked })
              }
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-700 shrink-0"
            />
          </label>

          <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/70 space-y-2">
            <label className="flex items-start justify-between gap-3 cursor-pointer">
              <div className="space-y-0.5">
                <div className="text-xs font-semibold text-slate-900">
                  ۲. هشدار لغزش قیمت (ADTV)
                </div>
                <div className="text-[11px] text-slate-500">
                  اخطار هنگام عبور حجم خرید از درصد حجم روزانه سهم
                </div>
              </div>
              <input
                type="checkbox"
                data-testid="toggle-adtv-slippage-alert"
                checked={settings.enableAdtvSlippageAlert}
                onChange={(e) =>
                  onUpdateSettings({ ...settings, enableAdtvSlippageAlert: e.target.checked })
                }
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-700 shrink-0"
              />
            </label>
            {settings.enableAdtvSlippageAlert && (
              <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/70 text-[11px] text-slate-600">
                <span>آستانه هشدار ADTV:</span>
                <select
                  aria-label="آستانه درصد ADTV"
                  data-testid="adtv-threshold-select"
                  value={settings.adtvWarningThresholdPct}
                  onChange={(e) => {
                    const warn = Number(e.target.value);
                    onUpdateSettings({
                      ...settings,
                      adtvWarningThresholdPct: warn,
                      adtvCriticalThresholdPct: Math.max(warn * 2, warn + 3),
                    });
                  }}
                  className="px-2 py-0.5 bg-white border border-slate-200 rounded font-mono text-[11px] text-slate-900"
                  dir="ltr"
                >
                  <option value={3}>3% / 6%</option>
                  <option value={5}>5% / 10%</option>
                  <option value={8}>8% / 16%</option>
                  <option value={10}>10% / 20%</option>
                </select>
              </div>
            )}
          </div>

          <label className="flex items-start justify-between gap-3 p-3 rounded-lg border border-slate-200 bg-slate-50/70 hover:bg-slate-50 cursor-pointer">
            <div className="space-y-0.5">
              <div className="text-xs font-semibold text-slate-900">
                ۳. تخصیص وزن خودکار مارکویتز
              </div>
              <div className="text-[11px] text-slate-500">
                پیشنهاد بازتوزیع وزن (Markowitz / GMV / Risk Parity)
              </div>
            </div>
            <input
              type="checkbox"
              data-testid="toggle-markowitz-rebalance"
              checked={settings.enableMarkowitzAutoRebalance}
              onChange={(e) =>
                onUpdateSettings({ ...settings, enableMarkowitzAutoRebalance: e.target.checked })
              }
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-700 shrink-0"
            />
          </label>
        </div>
      </div>

      {/* SECTION A: Live Holdings Sharpe Ratio & Maximum Drawdown Visual Module */}
      {settings.enableLiveRiskMetrics && riskReport && (
        <div
          data-testid="live-sharpe-dd-module"
          className="bg-white border border-slate-200 rounded-xl p-5 space-y-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <Activity className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" />
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-base font-bold text-slate-900">
                    سنجش زنده نسبت شارپ (Sharpe Ratio) و حداکثر افت سرمایه (Max Drawdown) سبد فعلی
                  </h3>
                  <ConceptHint
                    titleFa="نسبت شارپ (Sharpe) و حداکثر افت سرمایه (Max DD) یعنی چی؟"
                    plainFa="شارپ نشان می‌دهد به ازای هر واحد استرس و نوسان، چقدر سودِ بیشتر از اوراق بدون‌ریسک گرفته‌اید (بالاتر = آرام‌تر). حداکثر افت یعنی بدترین ریزش سبد شما از بالاترین قله تا کف."
                    iranContextFa="در بورس ایران نرخ بدون‌ریسک (درآمد ثابت/اخزا حدود ۳۵ تا ۴۰٪) بالاست؛ بنابراین شارپ مازادِ واقعی دقیقاً می‌سنجد آیا پذیرفتن ریسک سهم ارزش داشته یا نه."
                    connectedToFa="از دارایی‌های باز «دفتر حساب» و قیمت‌های واقعی «دیتای بازار» تغذیه می‌شود؛ و با ثبت درست واریزها در «حسابداری ایران» بدون خطا می‌ماند."
                    glossaryTermId="sharpe_maxdd"
                    testId="hint-live-sharpe"
                  />
                </div>
                <p className="text-xs text-slate-500 mt-0.5">{riskReport.riskSummaryFa}</p>
              </div>
            </div>

            {riskReport.hasRealHistory && (
              <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-lg text-xs shrink-0">
                <button
                  type="button"
                  onClick={() => setChartTab('drawdown')}
                  className={`px-3 py-1 rounded-md font-medium transition-colors ${
                    chartTab === 'drawdown'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  نمودار افت سرمایه (DD)
                </button>
                <button
                  type="button"
                  onClick={() => setChartTab('equity')}
                  className={`px-3 py-1 rounded-md font-medium transition-colors ${
                    chartTab === 'equity'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  شاخص رشد سبد (۱۰۰)
                </button>
              </div>
            )}
          </div>

          {!riskReport.hasRealHistory ? (
            <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700 flex items-start gap-2.5">
              <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="font-semibold text-slate-900">{riskReport.sharpeGradeFa}</div>
                <p>{riskReport.riskSummaryFa}</p>
              </div>
            </div>
          ) : (
            <>
              {/* 4 Clean Visual Risk KPI Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                <div className="border border-slate-200 rounded-lg p-3.5 space-y-2">
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>نسبت شارپ مازاد (Sharpe)</span>
                    <span className="font-mono text-[11px]" dir="ltr">
                      Rf={riskReport.riskFreeAnnualPct.toFixed(0)}%
                    </span>
                  </div>
                  <div
                    dir="ltr"
                    data-testid="live-sharpe-value"
                    className={`text-2xl font-bold font-mono tabular-nums text-right ${
                      riskReport.sharpeRatio >= 0.8
                        ? 'text-teal-700'
                        : riskReport.sharpeRatio >= 0.2
                        ? 'text-amber-700'
                        : 'text-rose-700'
                    }`}
                  >
                    {riskReport.sharpeRatio.toFixed(2)}
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className={`h-full transition-all ${
                        riskReport.sharpeRatio >= 0.8
                          ? 'bg-teal-600'
                          : riskReport.sharpeRatio >= 0.2
                          ? 'bg-amber-500'
                          : 'bg-rose-500'
                      }`}
                      style={{ width: `${sharpeBarPct}%` }}
                    />
                  </div>
                  <div className="text-[11px] text-slate-600">{riskReport.sharpeGradeFa}</div>
                </div>

                <div className="border border-slate-200 rounded-lg p-3.5 space-y-2">
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>حداکثر افت سرمایه (Max DD)</span>
                    <TrendingDown className="w-3.5 h-3.5 text-rose-600" />
                  </div>
                  <div
                    dir="ltr"
                    data-testid="live-maxdd-value"
                    className={`text-2xl font-bold font-mono tabular-nums text-right ${
                      riskReport.maxDrawdownPct <= 12
                        ? 'text-teal-700'
                        : riskReport.maxDrawdownPct <= 22
                        ? 'text-amber-700'
                        : 'text-rose-700'
                    }`}
                  >
                    -{riskReport.maxDrawdownPct.toFixed(1)}%
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className={`h-full transition-all ${
                        riskReport.maxDrawdownPct <= 12
                          ? 'bg-teal-600'
                          : riskReport.maxDrawdownPct <= 22
                          ? 'bg-amber-500'
                          : 'bg-rose-600'
                      }`}
                      style={{ width: `${ddBarPct}%` }}
                    />
                  </div>
                  <div className="text-[11px] text-slate-600">
                    افت فعلی از سقف:{' '}
                    <strong className="font-mono tabular-nums" dir="ltr">
                      -{riskReport.currentDrawdownPct.toFixed(1)}%
                    </strong>
                    {riskReport.troughJDate ? ` · کف: ${riskReport.troughJDate}` : ''}
                  </div>
                </div>

                <div className="border border-slate-200 rounded-lg p-3.5 space-y-2">
                  <div className="text-xs text-slate-500">نوسان سالانه و نسبت سورتینو</div>
                  <div
                    dir="ltr"
                    className="text-2xl font-bold font-mono tabular-nums text-right text-slate-900"
                  >
                    {riskReport.annualizedVolPct.toFixed(1)}%
                  </div>
                  <div className="text-[11px] text-slate-600 pt-1">
                    Sortino:{' '}
                    <strong className="font-mono tabular-nums text-slate-900" dir="ltr">
                      {riskReport.sortinoRatio.toFixed(2)}
                    </strong>{' '}
                    · شارپ خام:{' '}
                    <strong className="font-mono tabular-nums text-slate-900" dir="ltr">
                      {riskReport.rawReturnToVolRatio.toFixed(2)}
                    </strong>
                  </div>
                </div>

                <div className="border border-slate-200 rounded-lg p-3.5 space-y-2">
                  <div className="text-xs text-slate-500">بازده سالانه‌شده و کالمار</div>
                  <div
                    dir="ltr"
                    className={`text-2xl font-bold font-mono tabular-nums text-right ${
                      riskReport.annualizedReturnPct >= 0 ? 'text-teal-700' : 'text-rose-700'
                    }`}
                  >
                    {riskReport.annualizedReturnPct >= 0 ? '+' : ''}
                    {riskReport.annualizedReturnPct.toFixed(1)}%
                  </div>
                  <div className="text-[11px] text-slate-600 pt-1">
                    Calmar:{' '}
                    <strong className="font-mono tabular-nums text-slate-900" dir="ltr">
                      {riskReport.calmarRatio.toFixed(2)}
                    </strong>{' '}
                    · بازه: {riskReport.observationsCount} روز واقعی
                  </div>
                </div>
              </div>

              {/* Equity / Drawdown Recharts Visual */}
              {riskReport.equitySeries.length >= 5 && (
                <div className="h-56 w-full pt-1" dir="ltr">
                  <ResponsiveContainer width="100%" height="100%">
                    {chartTab === 'drawdown' ? (
                      <AreaChart
                        data={riskReport.equitySeries}
                        margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
                      >
                        <defs>
                          <linearGradient id="liveDdGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#e11d48" stopOpacity={0.28} />
                            <stop offset="95%" stopColor="#e11d48" stopOpacity={0.03} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis
                          dataKey="jDate"
                          tick={{ fontSize: 10, fill: '#64748b' }}
                          minTickGap={28}
                        />
                        <YAxis
                          tick={{ fontSize: 10, fill: '#64748b' }}
                          tickFormatter={(v) => `${v}%`}
                          width={46}
                        />
                        <Tooltip
                          formatter={(val) => [`${Number(val).toFixed(2)}%`, 'افت از سقف (Drawdown)']}
                          labelFormatter={(l) => `تاریخ: ${l}`}
                          contentStyle={{
                            fontSize: 11,
                            borderRadius: 8,
                            borderColor: '#e2e8f0',
                            direction: 'rtl',
                          }}
                        />
                        <Area
                          type="monotone"
                          dataKey="drawdownPct"
                          stroke="#e11d48"
                          strokeWidth={2}
                          fill="url(#liveDdGrad)"
                          isAnimationActive={false}
                        />
                      </AreaChart>
                    ) : (
                      <AreaChart
                        data={riskReport.equitySeries}
                        margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
                      >
                        <defs>
                          <linearGradient id="liveEqGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#0f766e" stopOpacity={0.26} />
                            <stop offset="95%" stopColor="#0f766e" stopOpacity={0.03} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis
                          dataKey="jDate"
                          tick={{ fontSize: 10, fill: '#64748b' }}
                          minTickGap={28}
                        />
                        <YAxis
                          tick={{ fontSize: 10, fill: '#64748b' }}
                          domain={['auto', 'auto']}
                          width={46}
                        />
                        <Tooltip
                          formatter={(val) => [Number(val).toFixed(1), 'شاخص سبد (مبنا ۱۰۰)']}
                          labelFormatter={(l) => `تاریخ: ${l}`}
                          contentStyle={{
                            fontSize: 11,
                            borderRadius: 8,
                            borderColor: '#e2e8f0',
                            direction: 'rtl',
                          }}
                        />
                        <Area
                          type="monotone"
                          dataKey="equityIndex"
                          stroke="#0f766e"
                          strokeWidth={2}
                          fill="url(#liveEqGrad)"
                          isAnimationActive={false}
                        />
                      </AreaChart>
                    )}
                  </ResponsiveContainer>
                </div>
              )}

              {/* Current Holdings Weight & Standalone Risk Strip */}
              <div className="pt-3 border-t border-slate-100">
                <div className="text-xs font-semibold text-slate-700 mb-2">
                  سهم و ریسک هر دارایی در ترکیب فعلی سبد
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {riskReport.assetRisks.map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-slate-50 border border-slate-200/80 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 truncate">{item.labelFa}</div>
                        <div className="text-[11px] text-slate-500 font-mono tabular-nums" dir="ltr">
                          Vol {item.annualizedVolPct.toFixed(1)}% · DD -{item.standaloneMaxDdPct.toFixed(1)}%
                        </div>
                      </div>
                      <div className="text-left shrink-0">
                        <div className="font-mono tabular-nums font-bold text-slate-900" dir="ltr">
                          {item.weightPct.toFixed(1)}%
                        </div>
                        <div className="text-[10px] text-slate-500 font-mono tabular-nums" dir="ltr">
                          {formatScaledCapital(item.valueToman)}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* SECTION B: Classical Markowitz / Min-Variance / Risk-Parity Auto-Rebalancing Module */}
      {settings.enableMarkowitzAutoRebalance && rebalancePlan && (
        <div
          data-testid="markowitz-rebalance-module"
          className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <Scale className="w-5 h-5 text-indigo-700 shrink-0 mt-0.5" />
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-base font-bold text-slate-900">
                    تخصیص وزن خودکار سبد (Auto-Rebalancing) بر اساس مدیریت ریسک کلاسیک
                  </h3>
                  <ConceptHint
                    titleFa="مارکویتز، حداقل واریانس (GMV) و توازن ریسک چه فرقی دارند؟"
                    plainFa="حداکثر شارپ بهترین ترکیب سود به نوسان را می‌سازد؛ حداقل واریانس (GMV) کم‌نوسان‌ترین ترکیب ممکن را می‌سازد (مناسب بازار ریزشی)؛ توازن ریسک سهم هر دارایی در کل نوسان سبد را برابر می‌کند."
                    iranContextFa="به دلیل نوسان شدید تک‌سهم‌ها و نرخ سود بالای ایران، از ماتریس کوواریانس منقبض (Ledoit-Wolf) و سقف وزن تک‌نماد استفاده شده تا سبد دچار تمرکز خطرناک نشود."
                    connectedToFa="دکمه «ارسال به میز اجرا» سفارش را با چک حباب و ADTV آماده می‌کند؛ و در «مقایسه بکتست ۲۴ سناریو» اثر تاریخی آن را می‌بینید."
                    glossaryTermId="markowitz_rebalance"
                    testId="hint-markowitz-rebalance"
                  />
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  محاسبه وزن‌های بهینه با ماتریس کوواریانس منقبض (Ledoit-Wolf) و پیشنهاد دقیق خرید/فروش برای تعادل سبد
                </p>
              </div>
            </div>

            {/* Strategy Selector */}
            <div
              role="group"
              aria-label="انتخاب روش بهینه‌سازی سبد"
              className="inline-flex items-center p-0.5 bg-slate-100 rounded-lg text-xs"
            >
              {METHOD_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  data-testid={`rebalance-method-${opt.id}`}
                  aria-pressed={settings.rebalanceMethod === opt.id}
                  onClick={() =>
                    onUpdateSettings({ ...settings, rebalanceMethod: opt.id })
                  }
                  className={`px-2.5 py-1.5 rounded-md font-medium transition-colors whitespace-nowrap ${
                    settings.rebalanceMethod === opt.id
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.labelFa}
                </button>
              ))}
            </div>
          </div>

          {/* Constraints Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs">
            <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.includeGoldAndFixedSleeve}
                onChange={(e) =>
                  onUpdateSettings({
                    ...settings,
                    includeGoldAndFixedSleeve: e.target.checked,
                  })
                }
                className="h-3.5 w-3.5 rounded border-slate-300 text-teal-700"
              />
              <span>لحاظ کردن بخش طلا و درآمد ثابت در بهینه‌سازی وزن</span>
            </label>

            <div className="flex items-center gap-2">
              <span className="text-slate-600">سقف وزن هر دارایی:</span>
              <select
                aria-label="سقف وزن تک دارایی"
                value={settings.maxSingleAssetWeightPct}
                onChange={(e) =>
                  onUpdateSettings({
                    ...settings,
                    maxSingleAssetWeightPct: Number(e.target.value),
                  })
                }
                className="px-2 py-1 bg-white border border-slate-200 rounded font-mono text-xs text-slate-900"
                dir="ltr"
              >
                <option value={35}>35%</option>
                <option value={45}>45%</option>
                <option value={60}>60%</option>
                <option value={75}>75%</option>
              </select>
            </div>
          </div>

          {!rebalancePlan.hasEnoughData ? (
            <div className="p-4 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700">
              {rebalancePlan.reasonIfUnavailableFa}
            </div>
          ) : (
            <>
              {/* Before vs After Quantitative Comparison */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/50 text-xs space-y-1">
                  <div className="text-slate-500">نسبت شارپ موردانتظار (فعلی ← بهینه)</div>
                  <div className="flex items-center gap-2 font-mono tabular-nums text-base font-bold" dir="ltr">
                    <span className="text-slate-600">
                      {rebalancePlan.currentExpectedSharpe.toFixed(2)}
                    </span>
                    <span className="text-slate-400">→</span>
                    <span
                      className={
                        rebalancePlan.targetExpectedSharpe >= rebalancePlan.currentExpectedSharpe
                          ? 'text-teal-700'
                          : 'text-slate-900'
                      }
                    >
                      {rebalancePlan.targetExpectedSharpe.toFixed(2)}
                    </span>
                  </div>
                </div>

                <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/50 text-xs space-y-1">
                  <div className="text-slate-500">نوسان سالانه سبد (فعلی ← بهینه)</div>
                  <div className="flex items-center gap-2 font-mono tabular-nums text-base font-bold" dir="ltr">
                    <span className="text-slate-600">
                      {rebalancePlan.currentExpectedVolPct.toFixed(1)}%
                    </span>
                    <span className="text-slate-400">→</span>
                    <span
                      className={
                        rebalancePlan.targetExpectedVolPct <= rebalancePlan.currentExpectedVolPct
                          ? 'text-teal-700'
                          : 'text-slate-900'
                      }
                    >
                      {rebalancePlan.targetExpectedVolPct.toFixed(1)}%
                    </span>
                  </div>
                </div>

                <div className="p-3 rounded-lg border border-slate-200 bg-slate-50/50 text-xs space-y-1">
                  <div className="text-slate-500">بیشترین انحراف وزن از بهینه</div>
                  <div className="flex items-center justify-between gap-2">
                    <span
                      dir="ltr"
                      className={`font-mono tabular-nums text-base font-bold ${
                        rebalancePlan.needsRebalance ? 'text-amber-700' : 'text-teal-700'
                      }`}
                    >
                      {rebalancePlan.maxWeightDriftPct.toFixed(1)}%
                    </span>
                    <span className="text-[11px] font-medium text-slate-600">
                      {rebalancePlan.needsRebalance ? 'نیازمند بازتوزیع' : 'نزدیک به بهینه'}
                    </span>
                  </div>
                </div>
              </div>

              {rebalancePlan.usedFallbackMinVar && (
                <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                  توجه دفاعی: در بازه اخیر میانگین بازده دارایی‌ها پایین‌تر از نرخ بدون‌ریسک بوده است؛ بنابراین بهینه‌ساز به‌طور خودکار به حالت حداقل واریانس (Global Min-Variance) تغییر وضعیت داد تا از تمرکز پرریسک جلوگیری شود.
                </div>
              )}

              {/* Rebalance Action Table */}
              <div className="overflow-x-auto border border-slate-200 rounded-lg">
                <table className="w-full text-xs text-right border-collapse">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="py-2.5 px-3 font-semibold">دارایی</th>
                      <th className="py-2.5 px-3 font-semibold">وزن فعلی</th>
                      <th className="py-2.5 px-3 font-semibold">وزن بهینه</th>
                      <th className="py-2.5 px-3 font-semibold">مقایسه وزنی</th>
                      <th className="py-2.5 px-3 font-semibold">اقدام بازتوزیع</th>
                      <th className="py-2.5 px-3 font-semibold">اجرا</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rebalancePlan.actions.map((row) => {
                      const canSendToDesk =
                        onSendToExecutionAdvisor &&
                        row.action !== 'HOLD' &&
                        row.kind !== 'FIXED_INCOME' &&
                        row.suggestedShares > 0;
                      return (
                        <tr key={row.id} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-3">
                            <div className="font-semibold text-slate-900">{row.labelFa}</div>
                            <div className="text-[11px] text-slate-500 font-mono tabular-nums" dir="ltr">
                              {formatScaledCapital(row.currentValueToman)}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-mono tabular-nums text-slate-700" dir="ltr">
                            {row.currentWeightPct.toFixed(1)}%
                          </td>
                          <td className="py-2.5 px-3 font-mono tabular-nums font-bold text-indigo-800" dir="ltr">
                            {row.targetWeightPct.toFixed(1)}%
                          </td>
                          <td className="py-2.5 px-3 min-w-[130px]">
                            <div className="space-y-1">
                              <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                                <div
                                  className="h-full bg-slate-400"
                                  style={{ width: `${Math.min(100, row.currentWeightPct)}%` }}
                                />
                              </div>
                              <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                                <div
                                  className="h-full bg-indigo-600"
                                  style={{ width: `${Math.min(100, row.targetWeightPct)}%` }}
                                />
                              </div>
                            </div>
                          </td>
                          <td className="py-2.5 px-3">
                            {row.action === 'HOLD' ? (
                              <span className="text-slate-500 font-medium">نگهداری (متعادل)</span>
                            ) : (
                              <div className="space-y-0.5">
                                <div
                                  className={`font-semibold flex items-center gap-1 ${
                                    row.action === 'BUY' ? 'text-teal-700' : 'text-rose-700'
                                  }`}
                                >
                                  {row.action === 'BUY' ? (
                                    <ArrowUpRight className="w-3.5 h-3.5" />
                                  ) : (
                                    <ArrowDownRight className="w-3.5 h-3.5" />
                                  )}
                                  <span>
                                    {row.action === 'BUY' ? 'افزایش وزن (خرید)' : 'کاهش وزن (فروش)'}{' '}
                                    <span className="font-mono tabular-nums" dir="ltr">
                                      ({row.deltaWeightPct >= 0 ? '+' : ''}
                                      {row.deltaWeightPct.toFixed(1)}%)
                                    </span>
                                  </span>
                                </div>
                                <div className="text-[11px] text-slate-600 font-mono tabular-nums" dir="ltr">
                                  {formatScaledCapital(Math.abs(row.deltaToman))}
                                  {row.kind !== 'FIXED_INCOME' && row.suggestedShares > 0
                                    ? ` · ${row.suggestedShares.toLocaleString('en-US')} واحد`
                                    : ''}
                                </div>
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3">
                            {canSendToDesk ? (
                              <button
                                type="button"
                                onClick={() =>
                                  onSendToExecutionAdvisor({
                                    symbol: row.symbol,
                                    side: row.action === 'BUY' ? 'BUY' : 'SELL',
                                    shares: row.suggestedShares,
                                    reasonFa: `بازتوزیع خودکار ${rebalancePlan.methodLabelFa} (${row.currentWeightPct.toFixed(0)}٪ → ${row.targetWeightPct.toFixed(0)}٪)`,
                                  })
                                }
                                className="px-2.5 py-1.5 text-[11px] font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-md transition-colors flex items-center gap-1 whitespace-nowrap"
                              >
                                <Send className="w-3 h-3" />
                                <span>میز اجرا</span>
                              </button>
                            ) : (
                              <span className="text-[11px] text-slate-400">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
