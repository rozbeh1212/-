'use client';

import React, { useMemo, useState } from 'react';
import {
  Activity,
  ArrowRightLeft,
  BarChart3,
  Check,
  Copy,
  Download,
  Scale,
  ShieldAlert,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  getDetailedBullionStatArbReport,
  serializeBullionStatArbReportJson,
} from '@/lib/quant/bullionStatArbReport';

type EquityUnit = 'grams' | 'irr';
type BubbleMode = 'zscore' | 'silverHalt';

interface StatArbPoint {
  day: number;
  stratGrams: number;
  bhGrams: number;
  stratGramsPct: number;
  bhGramsPct: number;
  stratIrrB: number;
  bhIrrB: number;
  ayarZ: number;
  ayarPremiumPct: number;
  noghrehPremiumPct: number;
  pShock: number;
  fxPremPct: number;
  deltaGsrPct: number;
  tradeMarkerZ: number | null;
  tradePair: string | null;
}

interface StatArbTrade {
  day: number;
  time: string;
  from_asset: string;
  to_asset: string;
  expected_net_alpha_pct: number;
  realized_leg_grams_pct: number;
  s_arb: number;
  p_shock: number;
  hold_days: number;
  fee_irr: number;
  halt_escape: boolean;
}

const ASSET_LABELS: Record<string, string> = {
  Ayar: 'عیار (Ayar)',
  Kahroba: 'کهربا (Kahroba)',
  Noghreh: 'نقران (Noghreh)',
  Simin: 'سیمین (Simin)',
  Gold_Bullion: 'شمش طلا IME',
  Silver_Bullion: 'شمش نقره IME',
};

function fmtSigned(n: number, suffix = '%'): string {
  const sign = n > 0 ? '+' : '';
  return `${sign}${n.toFixed(2)}${suffix}`;
}

const BACKTEST_DATA = getDetailedBullionStatArbReport();
const CHART_SERIES = BACKTEST_DATA.chartSeries as StatArbPoint[];
const RECENT_TRADES = (BACKTEST_DATA.recentTrades as StatArbTrade[]).slice(-6).reverse();

export default function BullionStatArbBacktestPanel() {
  const [equityUnit, setEquityUnit] = useState<EquityUnit>('grams');
  const [bubbleMode, setBubbleMode] = useState<BubbleMode>('zscore');
  const [copiedJson, setCopiedJson] = useState(false);

  const meta = BACKTEST_DATA.meta;
  const strategy = BACKTEST_DATA.strategy;
  const benchmark = BACKTEST_DATA.benchmark;
  const summary = BACKTEST_DATA.summary;
  const chartSeries = CHART_SERIES;
  const recentTrades = RECENT_TRADES;

  const handleCopyDetailedJson = async () => {
    try {
      await navigator.clipboard.writeText(serializeBullionStatArbReportJson());
      setCopiedJson(true);
      window.setTimeout(() => setCopiedJson(false), 2200);
    } catch {
      setCopiedJson(false);
    }
  };

  const handleDownloadDetailedJson = () => {
    const content = serializeBullionStatArbReportJson();
    const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'bullion_stat_arb_detailed_backtest_report.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const comparisonRows = useMemo(
    () => [
      {
        label: 'آلفای خالص فلز (Excess Metal Alpha · گرم طلا)',
        strat: fmtSigned(BACKTEST_DATA.summary.excessMetalAlphaPct),
        bh: '0.00%',
        highlight: true,
      },
      {
        label: 'بازه اطمینان ۹۵٪ بوت‌استرپ (Excess Gold Grams)',
        strat: `[${fmtSigned(BACKTEST_DATA.summary.excessMetalAlphaCi95Pct[0])}, ${fmtSigned(BACKTEST_DATA.summary.excessMetalAlphaCi95Pct[1])}]`,
        bh: '—',
        highlight: false,
      },
      {
        label: 'بازده کل ریالی (Total Return IRR %)',
        strat: fmtSigned(BACKTEST_DATA.strategy.total_return_irr_pct),
        bh: fmtSigned(BACKTEST_DATA.benchmark.total_return_irr_pct),
        highlight: false,
      },
      {
        label: 'بازده کل بر حسب گرم طلا (Total Return Grams %)',
        strat: fmtSigned(BACKTEST_DATA.strategy.total_return_grams_pct),
        bh: fmtSigned(BACKTEST_DATA.benchmark.total_return_grams_pct),
        highlight: false,
      },
      {
        label: 'ثروت نهایی به گرم طلای ۲۴ عیار (از ۱۵.۰۰ گرم)',
        strat: `${BACKTEST_DATA.strategy.final_grams.toFixed(2)} g`,
        bh: `${BACKTEST_DATA.benchmark.final_grams.toFixed(2)} g`,
        highlight: false,
      },
      {
        label: 'نسبت شارپ سالانه (IRR / Gold Grams)',
        strat: `${BACKTEST_DATA.strategy.sharpe_irr.toFixed(2)} / ${BACKTEST_DATA.strategy.sharpe_grams.toFixed(2)}`,
        bh: `${BACKTEST_DATA.benchmark.sharpe_irr.toFixed(2)} / ${BACKTEST_DATA.benchmark.sharpe_grams.toFixed(2)}`,
        highlight: false,
      },
      {
        label: 'نسبت سورتینو سالانه (IRR / Gold Grams)',
        strat: `${BACKTEST_DATA.strategy.sortino_irr.toFixed(2)} / ${BACKTEST_DATA.strategy.sortino_grams.toFixed(2)}`,
        bh: `${BACKTEST_DATA.benchmark.sortino_irr.toFixed(2)} / ${BACKTEST_DATA.benchmark.sortino_grams.toFixed(2)}`,
        highlight: false,
      },
      {
        label: 'حداکثر افت سرمایه ریالی / گرم طلا (Max DD)',
        strat: `${BACKTEST_DATA.strategy.max_dd_irr_pct.toFixed(2)}% / ${BACKTEST_DATA.strategy.max_dd_grams_pct.toFixed(2)}%`,
        bh: `${BACKTEST_DATA.benchmark.max_dd_irr_pct.toFixed(2)}% / ${BACKTEST_DATA.benchmark.max_dd_grams_pct.toFixed(2)}%`,
        highlight: false,
      },
      {
        label: 'تعداد سوئیچ دوطرفه / نرخ برد / ضریب سود',
        strat: `${BACKTEST_DATA.summary.totalTrades} معامله · ${BACKTEST_DATA.summary.winRatePct.toFixed(1)}% · PF ${BACKTEST_DATA.summary.profitFactor.toFixed(2)}`,
        bh: '1 خرید و نگهداری (250 روز)',
        highlight: false,
      },
      {
        label: 'میانگین دوره نگهداری / هزینه کارمزد و انبارداری',
        strat: `${BACKTEST_DATA.summary.avgHoldDays.toFixed(2)} روز · ${BACKTEST_DATA.summary.totalFeeDragPct.toFixed(2)}%`,
        bh: '250.00 روز · 0.12%',
        highlight: false,
      },
    ],
    []
  );

  return (
    <section
      aria-label="نتایج اجرای بکتست آربیتراژ آماری طلا و نقره بورس تهران و بورس کالا"
      data-testid="bullion-stat-arb-backtest-panel"
      className="bg-white border border-slate-200 rounded-xl p-5 space-y-6"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-100">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2">
            <Scale className="w-4 h-4 text-teal-700 shrink-0" />
            <h2 className="text-sm sm:text-base font-bold text-slate-900">
              نتایج بکتست آربیتراژ آماری رژیم-سوئیچینگ طلا و نقره (TSE / IME)
            </h2>
          </div>
          <p className="text-xs text-slate-600">
            اجرای واقعی ۲۵۰ روز معاملاتی ({meta.intradayBars.toLocaleString('en-US')} کندل ۱۵ دقیقه‌ای · اجرا در کندل{' '}
            <span className="font-mono">t+1</span> با VWAP پنج‌سطحه{' '}
            <span className="font-mono">V = 1B IRR</span> · فیلتر همیلتون ۲ حالته HMM و توقف ناظر{' '}
            <span className="font-mono">+6.0%</span>)
          </p>
        </div>

        <div className="flex flex-col items-start sm:items-end gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleCopyDetailedJson}
              data-testid="stat-arb-copy-json-btn"
              className="px-3 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg transition-colors whitespace-nowrap inline-flex items-center gap-1.5"
            >
              {copiedJson ? (
                <>
                  <Check className="w-3.5 h-3.5 text-teal-700" />
                  JSON کامل کپی شد
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  کپی JSON با جزئیات
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handleDownloadDetailedJson}
              data-testid="stat-arb-download-json-btn"
              className="px-3 py-1.5 text-xs font-semibold bg-teal-700 hover:bg-teal-800 text-white rounded-lg transition-colors whitespace-nowrap inline-flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              دانلود فایل .json
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 tabular-nums">
            <span>
              تورم سالانه دلار:{' '}
              <strong dir="ltr" className="inline-block font-mono text-slate-900">
                +{meta.annualUsdInflationPct.toFixed(2)}%
              </strong>
            </span>
            <span>
              رژیم شوک HMM:{' '}
              <strong dir="ltr" className="inline-block font-mono text-amber-700">
                {meta.hmmShockRegimeDaysPct.toFixed(1)}%
              </strong>
            </span>
            <span>
              فیلتر توقف ناظر:{' '}
              <strong dir="ltr" className="inline-block font-mono text-rose-700">
                {meta.supervisoryHaltFlagsCount}
              </strong>{' '}
              کندل
            </span>
            <span>
              رد عمق ۵‌سطحه:{' '}
              <strong dir="ltr" className="inline-block font-mono text-slate-900">
                {meta.depthRejectionsCount.toLocaleString('en-US')}
              </strong>
            </span>
          </div>
        </div>
      </div>

      {/* Top 4 KPI Summary Strip (Flat hairline dividers, no nested cards) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-slate-100 border-b border-slate-100 pb-5">
        <div className="py-2 sm:py-0 sm:px-4 first:sm:pr-0">
          <div className="text-[11px] font-medium text-slate-500">آلفای خالص گرم طلا (Excess Metal Alpha)</div>
          <div dir="ltr" className="mt-1 inline-block text-2xl font-bold font-mono tabular-nums text-emerald-700">
            {fmtSigned(summary.excessMetalAlphaPct)}
          </div>
          <div dir="ltr" className="mt-0.5 text-[11px] text-slate-500 font-mono tabular-nums text-right">
            95% CI: [{fmtSigned(summary.excessMetalAlphaCi95Pct[0])}, {fmtSigned(summary.excessMetalAlphaCi95Pct[1])}]
          </div>
        </div>

        <div className="py-2 sm:py-0 sm:px-4">
          <div className="text-[11px] font-medium text-slate-500">تبدیل ثروت به طلای ۲۴ عیار</div>
          <div dir="ltr" className="mt-1 inline-block text-2xl font-bold font-mono tabular-nums text-slate-900">
            {strategy.final_grams.toFixed(2)} g
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
            در برابر خرید و نگهداری:{' '}
            <span dir="ltr" className="inline-block font-mono">
              {benchmark.final_grams.toFixed(2)} g
            </span>{' '}
            (آغاز:{' '}
            <span dir="ltr" className="inline-block font-mono">
              {meta.initialGoldGrams.toFixed(2)} g
            </span>
            )
          </div>
        </div>

        <div className="py-2 sm:py-0 sm:px-4">
          <div className="text-[11px] font-medium text-slate-500">شارپ و سورتینو سالانه (گرم طلا)</div>
          <div dir="ltr" className="mt-1 inline-block text-2xl font-bold font-mono tabular-nums text-teal-800">
            {strategy.sharpe_grams.toFixed(2)}{' '}
            <span className="text-sm font-semibold text-slate-500">/ {strategy.sortino_grams.toFixed(2)}</span>
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
            شارپ ریالی:{' '}
            <span dir="ltr" className="inline-block font-mono">
              {strategy.sharpe_irr.toFixed(2)}
            </span>{' '}
            (در برابر B&amp;H:{' '}
            <span dir="ltr" className="inline-block font-mono">
              {benchmark.sharpe_irr.toFixed(2)}
            </span>
            )
          </div>
        </div>

        <div className="py-2 sm:py-0 sm:px-4 last:sm:pl-0">
          <div className="text-[11px] font-medium text-slate-500">حداکثر افت سرمایه (گرم طلا / ریال)</div>
          <div dir="ltr" className="mt-1 inline-block text-2xl font-bold font-mono tabular-nums text-slate-900">
            {strategy.max_dd_grams_pct.toFixed(2)}%
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
            افت ریالی:{' '}
            <span dir="ltr" className="inline-block font-mono">
              {strategy.max_dd_irr_pct.toFixed(2)}%
            </span>{' '}
            · کارمزد و انبارداری:{' '}
            <span dir="ltr" className="inline-block font-mono">
              {summary.totalFeeDragPct.toFixed(2)}%
            </span>
          </div>
        </div>
      </div>

      {/* Chart 1: Cumulative Gold-Grams Equity Curve vs Passive Gold Buy & Hold */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <div className="flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-teal-700" />
              <h3 className="text-xs sm:text-sm font-bold text-slate-900">
                نمودار ۱ — منحنی تجمعی ثروت: استراتژی آربیتراژ در برابر نگهداری منفعل طلا (Buy &amp; Hold)
              </h3>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-slate-600">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-0.5 bg-teal-700 inline-block" />
                استراتژی Stat-Arb HMM
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-0.5 border-t-2 border-dashed border-slate-400 inline-block" />
                نگهداری منفعل طلا (عیار)
              </span>
            </div>
          </div>
          <div className="inline-flex items-center rounded-lg border border-slate-200 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setEquityUnit('grams')}
              data-testid="stat-arb-unit-grams"
              className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                equityUnit === 'grams'
                  ? 'bg-teal-700 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              گرم طلای ۲۴ عیار (g)
            </button>
            <button
              type="button"
              onClick={() => setEquityUnit('irr')}
              data-testid="stat-arb-unit-irr"
              className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                equityUnit === 'irr'
                  ? 'bg-teal-700 text-white'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              میلیارد ریال (IRR B)
            </button>
          </div>
        </div>

        <div className="h-[260px] w-full" dir="ltr" data-testid="stat-arb-equity-chart">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={chartSeries} margin={{ top: 10, right: 16, left: 4, bottom: 4 }}>
              <defs>
                <linearGradient id="statArbStratGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#0f766e" stopOpacity={0.22} />
                  <stop offset="95%" stopColor="#0f766e" stopOpacity={0.01} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis
                dataKey="day"
                tick={{ fontSize: 11, fill: '#64748b' }}
                tickLine={false}
                axisLine={{ stroke: '#cbd5e1' }}
                tickFormatter={(v) => `D${v}`}
              />
              <YAxis
                tick={{ fontSize: 11, fill: '#64748b' }}
                tickLine={false}
                axisLine={false}
                width={52}
                domain={equityUnit === 'grams' ? [14, 'auto'] : [0.85, 'auto']}
                tickFormatter={(v) => (equityUnit === 'grams' ? `${Number(v).toFixed(1)}g` : `${Number(v).toFixed(1)}B`)}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#ffffff',
                  borderColor: '#cbd5e1',
                  borderRadius: '8px',
                  fontSize: '12px',
                  fontFamily: 'monospace',
                }}
                labelFormatter={(d) => `Trading Day ${d} / 250`}
                formatter={(value: unknown, name: unknown) => {
                  const num = Number(value);
                  const lbl =
                    name === 'stratGrams' || name === 'stratIrrB'
                      ? 'Regime-Switching Stat-Arb'
                      : 'Passive Gold B&H (Ayar)';
                  return [
                    equityUnit === 'grams' ? `${num.toFixed(2)} g` : `${num.toFixed(3)} B IRR`,
                    lbl,
                  ];
                }}
              />
              <Area
                type="monotone"
                dataKey={equityUnit === 'grams' ? 'stratGrams' : 'stratIrrB'}
                stroke="#0f766e"
                strokeWidth={2.2}
                fill="url(#statArbStratGrad)"
                isAnimationActive={false}
              />
              <Line
                type="monotone"
                dataKey={equityUnit === 'grams' ? 'bhGrams' : 'bhIrrB'}
                stroke="#94a3b8"
                strokeWidth={1.8}
                strokeDasharray="5 4"
                dot={false}
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Charts 2 & 3 side-by-side: Bubble Z-Score + Trade Markers & 2-State HMM Regime Probability */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6 pt-5 border-t border-slate-100">
        {/* Chart 2: Bubble Z-Score with Trade Entry/Exit Markers & Supervisory Halt toggle */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-700" />
              <h3 className="text-xs sm:text-sm font-bold text-slate-900">
                نمودار ۲ — حباب Z-Score، نقاط سوئیچ و فیلتر توقف ناظر (+۶٪)
              </h3>
            </div>
            <div className="inline-flex items-center rounded-lg border border-slate-200 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setBubbleMode('zscore')}
                className={`px-2 py-0.5 rounded font-medium ${
                  bubbleMode === 'zscore'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Z-Score عیار + سوئیچ‌ها
              </button>
              <button
                type="button"
                onClick={() => setBubbleMode('silverHalt')}
                className={`px-2 py-0.5 rounded font-medium ${
                  bubbleMode === 'silverHalt'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                حباب نقران vs توقف +6%
              </button>
            </div>
          </div>

          <div className="h-[240px] w-full" dir="ltr" data-testid="stat-arb-zscore-chart">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={chartSeries} margin={{ top: 10, right: 12, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis
                  dataKey="day"
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  tickLine={false}
                  axisLine={{ stroke: '#cbd5e1' }}
                  tickFormatter={(v) => `D${v}`}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  tickLine={false}
                  axisLine={false}
                  width={44}
                  domain={bubbleMode === 'zscore' ? [-4, 4] : [-3, 9.5]}
                  ticks={bubbleMode === 'zscore' ? [-4, -2, 0, 2, 4] : [-2, 0, 2, 4, 6, 8]}
                  tickFormatter={(v) => (bubbleMode === 'zscore' ? `${v}σ` : `${v}%`)}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#ffffff',
                    borderColor: '#cbd5e1',
                    borderRadius: '8px',
                    fontSize: '12px',
                    fontFamily: 'monospace',
                  }}
                  labelFormatter={(d) => `Day ${d}`}
                />
                {bubbleMode === 'zscore' ? (
                  <>
                    <ReferenceLine y={2} stroke="#dc2626" strokeDasharray="4 4" />
                    <ReferenceLine y={0} stroke="#94a3b8" />
                    <ReferenceLine y={-2} stroke="#059669" strokeDasharray="4 4" />
                    <Line
                      type="monotone"
                      dataKey="ayarZ"
                      name="Ayar Bubble Z-Score"
                      stroke="#1e293b"
                      strokeWidth={1.6}
                      dot={false}
                      isAnimationActive={false}
                    />
                    <Scatter
                      dataKey="tradeMarkerZ"
                      name="Executed Two-Leg Switch"
                      fill="#d97706"
                      isAnimationActive={false}
                    />
                  </>
                ) : (
                  <>
                    <ReferenceLine
                      y={6.0}
                      stroke="#dc2626"
                      strokeWidth={1.5}
                      strokeDasharray="4 4"
                      label={{ value: '+6% Halt Filter', position: 'insideTopRight', fill: '#dc2626', fontSize: 10 }}
                    />
                    <ReferenceLine y={0} stroke="#94a3b8" />
                    <Line
                      type="monotone"
                      dataKey="noghrehPremiumPct"
                      name="Noghreh Silver ETF Premium %"
                      stroke="#7c3aed"
                      strokeWidth={1.7}
                      dot={false}
                      isAnimationActive={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="ayarPremiumPct"
                      name="Ayar Gold ETF Premium %"
                      stroke="#0f766e"
                      strokeWidth={1.4}
                      dot={false}
                      isAnimationActive={false}
                    />
                  </>
                )}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Chart 3: 2-State Gaussian HMM Regime Probability Shading */}
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-rose-700" />
              <h3 className="text-xs sm:text-sm font-bold text-slate-900">
                نمودار ۳ — احتمال پسین رژیم شوک ارزی همیلتون HMM (State 1)
              </h3>
            </div>
            <span dir="ltr" className="text-[11px] font-mono tabular-nums text-slate-500">
              P(Shock | F_t) ≥ 0.50 ({meta.hmmShockRegimeDaysPct.toFixed(1)}%)
            </span>
          </div>

          <div className="h-[240px] w-full" dir="ltr" data-testid="stat-arb-hmm-chart">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartSeries} margin={{ top: 10, right: 12, left: 0, bottom: 4 }}>
                <defs>
                  <linearGradient id="hmmShockGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#e11d48" stopOpacity={0.34} />
                    <stop offset="95%" stopColor="#e11d48" stopOpacity={0.03} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis
                  dataKey="day"
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  tickLine={false}
                  axisLine={{ stroke: '#cbd5e1' }}
                  tickFormatter={(v) => `D${v}`}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  tickLine={false}
                  axisLine={false}
                  width={42}
                  domain={[0, 1]}
                  tickFormatter={(v) => `${Math.round(Number(v) * 100)}%`}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#ffffff',
                    borderColor: '#cbd5e1',
                    borderRadius: '8px',
                    fontSize: '12px',
                    fontFamily: 'monospace',
                  }}
                  labelFormatter={(d) => `Day ${d}`}
                  formatter={(v: unknown) => [`${(Number(v) * 100).toFixed(1)}%`, 'HMM Shock Prob']}
                />
                <ReferenceLine y={0.5} stroke="#94a3b8" strokeDasharray="4 4" />
                <Area
                  type="stepAfter"
                  dataKey="pShock"
                  stroke="#be123c"
                  strokeWidth={1.6}
                  fill="url(#hmmShockGrad)"
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Bottom Row: Full Comparison Table + Last 6 Executed Switches */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 pt-5 border-t border-slate-100">
        {/* Comparison Table */}
        <div className="xl:col-span-7 space-y-2.5 overflow-x-auto">
          <h3 className="text-xs sm:text-sm font-bold text-slate-900">
            جدول مقایسه عملکرد (استراتژی آربیتراژ در برابر نگهداری منفعل طلا)
          </h3>
          <table className="w-full text-xs text-right border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 pr-1 font-semibold">شاخص کلیدی</th>
                <th className="py-2 px-2 font-semibold text-left font-mono">Stat-Arb HMM</th>
                <th className="py-2 pl-1 font-semibold text-left font-mono">Passive Gold B&amp;H</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {comparisonRows.map((row) => (
                <tr key={row.label} className={row.highlight ? 'bg-emerald-50/50' : ''}>
                  <td className="py-2 pr-1 text-slate-700 font-medium">{row.label}</td>
                  <td
                    dir="ltr"
                    className={`py-2 px-2 text-left font-mono tabular-nums whitespace-nowrap ${
                      row.highlight ? 'font-bold text-emerald-700' : 'font-semibold text-slate-900'
                    }`}
                  >
                    {row.strat}
                  </td>
                  <td
                    dir="ltr"
                    className="py-2 pl-1 text-left font-mono tabular-nums text-slate-500 whitespace-nowrap"
                  >
                    {row.bh}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Last 6 Executed Two-Legged Switches */}
        <div className="xl:col-span-5 space-y-2.5 overflow-x-auto">
          <div className="flex items-center gap-2">
            <ArrowRightLeft className="w-4 h-4 text-teal-700" />
            <h3 className="text-xs sm:text-sm font-bold text-slate-900">
              آخرین سوئیچ‌های دوطرفه اجراشده (VWAP کندل t+1)
            </h3>
          </div>
          <table className="w-full text-xs text-right border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 pr-1 font-semibold">روز / ساعت</th>
                <th className="py-2 px-2 font-semibold">مسیر سوئیچ</th>
                <th className="py-2 px-2 font-semibold text-left font-mono">آلفای موردانتظار</th>
                <th className="py-2 pl-1 font-semibold text-left font-mono">بازده لگ (گرم)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {recentTrades.map((tr, idx) => (
                <tr key={`${tr.day}-${tr.time}-${idx}`}>
                  <td dir="ltr" className="py-2 pr-1 font-mono tabular-nums text-slate-600 whitespace-nowrap text-right">
                    D{tr.day} · {tr.time}
                  </td>
                  <td className="py-2 px-2 text-slate-800 whitespace-nowrap">
                    {ASSET_LABELS[tr.from_asset] ?? tr.from_asset} ←{' '}
                    <span className="font-semibold text-teal-800">
                      {ASSET_LABELS[tr.to_asset] ?? tr.to_asset}
                    </span>
                  </td>
                  <td dir="ltr" className="py-2 px-2 text-left font-mono tabular-nums text-slate-700 whitespace-nowrap">
                    {fmtSigned(tr.expected_net_alpha_pct)}
                  </td>
                  <td
                    dir="ltr"
                    className={`py-2 pl-1 text-left font-mono tabular-nums font-semibold whitespace-nowrap ${
                      tr.realized_leg_grams_pct >= 0 ? 'text-emerald-700' : 'text-rose-700'
                    }`}
                  >
                    {fmtSigned(tr.realized_leg_grams_pct)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-[11px] text-slate-500 pt-1">
            تمامی جابه‌جایی‌های ETF ↔ گواهی شمش IME منحصراً در بازه هم‌پوشانی نقدشوندگی{' '}
            <span dir="ltr" className="inline-block font-mono">12:05–14:50 IRST</span> و پس از عبور از فیلتر نیمه‌عمر OU (≤۵ روز) و عمق ۵‌سطحه انجام شده‌اند.
          </p>
        </div>
      </div>
    </section>
  );
}
