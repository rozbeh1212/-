'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Database,
  Filter,
  Layers,
  Lock,
  Search,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  TrendingUp,
  XCircle,
} from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { PrecomputedMarket } from '@/lib/quant/backtestEngine';
import {
  DEFAULT_FOUR_LAYER_SWING_CONFIG,
  FourLayerSwingConfig,
  FourLayerSymbolAudit,
  FourLayerVerdictCode,
  IdleCapitalParkMode,
  runFourLayerSwingBacktest,
} from '@/lib/quant/fourLayerSwingBacktest';
import { TsetmcTickerQuote } from '@/lib/quant/tsetmcService';
import { IndustryGroup } from '@/lib/quant/types';

export interface FourLayerSwingBacktestPanelProps {
  ctx: PrecomputedMarket;
  liveQuotes?: readonly TsetmcTickerQuote[];
  activePortfolioEquityToman?: number;
  onGoToDataTab?: () => void;
  onSendToExecutionAdvisor?: (req: {
    symbol: string;
    side: 'BUY' | 'SELL';
    shares: number;
    reasonFa?: string;
  }) => void;
}

type StrategyPresetId = 'calibrated' | 'strict';
type AuditFilterId = 'all' | 'actionable' | 'exit' | 'veto';

const INDUSTRY_FA: Record<IndustryGroup, string> = {
  METALS: 'فلزات و معادن',
  PETROCHEM: 'پتروشیمی',
  REFINING: 'پالایشی',
  SAFFRON: 'زعفران',
  SILVER: 'نقره',
  LEVERAGED: 'اهرم / صندوق اهرمی',
  GOLD: 'صندوق طلا',
  FIXED_INCOME: 'درآمد ثابت',
};

const IDLE_PARK_LABELS: { id: IdleCapitalParkMode; label: string }[] = [
  { id: 'GOLD_80_FIXED_20', label: '۸۰٪ طلا / ۲۰٪ درآمد ثابت (پیشنهادی)' },
  { id: 'GOLD_100', label: '۱۰۰٪ طلا' },
  { id: 'GOLD_FIXED_50_50', label: '۵۰٪ طلا / ۵۰٪ درآمد ثابت' },
  { id: 'FIXED_INCOME_100', label: '۱۰۰٪ درآمد ثابت' },
];

function fmtNum(v: number, digits = 0): string {
  if (!Number.isFinite(v)) return '—';
  return v.toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function fmtSignedPct(v: number, digits = 1): string {
  if (!Number.isFinite(v)) return '—';
  const sign = v > 0 ? '+' : '';
  return `${sign}${v.toFixed(digits)}%`;
}

function fmtBillionToman(v: number): string {
  if (!Number.isFinite(v)) return '—';
  const abs = Math.abs(v);
  if (abs >= 1_000_000_000) {
    return `${(v / 1_000_000_000).toFixed(2)} میلیارد ت`;
  }
  if (abs >= 1_000_000) {
    return `${(v / 1_000_000).toFixed(1)} میلیون ت`;
  }
  return `${fmtNum(Math.round(v))} ت`;
}

function verdictTextColor(verdict: FourLayerVerdictCode): string {
  switch (verdict) {
    case 'BREAKOUT_ENTRY':
    case 'ACCUMULATE':
      return 'text-teal-700';
    case 'HOLD':
      return 'text-sky-700';
    case 'SCALE_OUT_EXIT':
      return 'text-rose-700';
    case 'VETO_PARK_GOLD_FIXED':
    default:
      return 'text-amber-700';
  }
}

interface ChartTooltipEntry {
  dataKey?: string;
  value?: number;
  payload?: {
    jDate: string;
    strategyReturnPct: number;
    realInflationAdjReturnPct: number;
    goldBenchmarkReturnPct: number;
    hamVaznReturnPct: number;
    inflationCpiReturnPct: number;
    activePositionsCount: number;
    idleParkWeightPct: number;
    envVetoActive: boolean;
  };
}

function EquityChartTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: ChartTooltipEntry[];
}) {
  if (!active || !payload || payload.length === 0 || !payload[0]?.payload) {
    return null;
  }
  const pt = payload[0].payload;
  return (
    <div
      dir="rtl"
      className="bg-white/95 backdrop-blur border border-slate-200 rounded-xl shadow-lg px-3.5 py-2.5 text-xs text-slate-800 space-y-1.5 min-w-[230px]"
    >
      <div className="flex items-center justify-between border-b border-slate-100 pb-1.5">
        <span className="font-semibold text-slate-900 tabular-nums" dir="ltr">
          {pt.jDate}
        </span>
        <span
          className={`text-[11px] font-semibold ${
            pt.envVetoActive ? 'text-amber-700' : 'text-teal-700'
          }`}
        >
          {pt.envVetoActive ? 'وتوی لایه ۳ فعال (پارک سرمایه)' : 'محیط کلان تاییدشده'}
        </span>
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-1">
        <span className="text-slate-500">استراتژی ۴ لایه:</span>
        <span className="font-mono tabular-nums font-bold text-teal-700 text-left" dir="ltr">
          {fmtSignedPct(pt.strategyReturnPct, 1)}
        </span>
        <span className="text-slate-500">بازده واقعی (تعدیل تورم):</span>
        <span
          className={`font-mono tabular-nums font-semibold text-left ${
            pt.realInflationAdjReturnPct >= 0 ? 'text-emerald-700' : 'text-rose-700'
          }`}
          dir="ltr"
        >
          {fmtSignedPct(pt.realInflationAdjReturnPct, 1)}
        </span>
        <span className="text-slate-500">بنچمارک طلا:</span>
        <span className="font-mono tabular-nums text-amber-700 text-left" dir="ltr">
          {fmtSignedPct(pt.goldBenchmarkReturnPct, 1)}
        </span>
        <span className="text-slate-500">شاخص هم‌وزن:</span>
        <span className="font-mono tabular-nums text-slate-700 text-left" dir="ltr">
          {fmtSignedPct(pt.hamVaznReturnPct, 1)}
        </span>
        <span className="text-slate-500">تورم تجمعی CPI:</span>
        <span className="font-mono tabular-nums text-rose-600 text-left" dir="ltr">
          {fmtSignedPct(pt.inflationCpiReturnPct, 1)}
        </span>
      </div>
      <div className="pt-1 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
        <span>پوزیشن فعال: {pt.activePositionsCount} نماد</span>
        <span className="tabular-nums" dir="ltr">
          پارک بیکار: {pt.idleParkWeightPct.toFixed(0)}%
        </span>
      </div>
    </div>
  );
}

export default function FourLayerSwingBacktestPanel({
  ctx,
  liveQuotes,
  activePortfolioEquityToman,
  onGoToDataTab,
  onSendToExecutionAdvisor,
}: FourLayerSwingBacktestPanelProps) {
  const [preset, setPreset] = useState<StrategyPresetId>('calibrated');
  const [idleParkMode, setIdleParkMode] = useState<IdleCapitalParkMode>(
    DEFAULT_FOUR_LAYER_SWING_CONFIG.idleParkMode
  );
  const [minBuyerPowerThreshold, setMinBuyerPowerThreshold] = useState<number>(
    DEFAULT_FOUR_LAYER_SWING_CONFIG.minBuyerPowerThreshold
  );
  const [volumeBucketAdvMultiple, setVolumeBucketAdvMultiple] = useState<number>(
    DEFAULT_FOUR_LAYER_SWING_CONFIG.volumeBucketAdvMultiple
  );
  const [timeStopTradingDays, setTimeStopTradingDays] = useState<number>(
    DEFAULT_FOUR_LAYER_SWING_CONFIG.timeStopTradingDays
  );
  const [includeSectorEtfs, setIncludeSectorEtfs] = useState<boolean>(
    DEFAULT_FOUR_LAYER_SWING_CONFIG.includeSectorEtfs
  );
  const [showControls, setShowControls] = useState<boolean>(false);

  const [auditFilter, setAuditFilter] = useState<AuditFilterId>('all');
  const [symbolQuery, setSymbolQuery] = useState<string>('');
  const [selectedSymbol, setSelectedSymbol] = useState<string>('');
  const [showAllTrades, setShowAllTrades] = useState<boolean>(false);

  const applyPreset = (nextPreset: StrategyPresetId) => {
    setPreset(nextPreset);
    if (nextPreset === 'strict') {
      setMinBuyerPowerThreshold(2.5);
      setVolumeBucketAdvMultiple(3.0);
      setTimeStopTradingDays(48);
    } else {
      setMinBuyerPowerThreshold(2.0);
      setVolumeBucketAdvMultiple(3.0);
      setTimeStopTradingDays(48);
      setIdleParkMode('GOLD_80_FIXED_20');
    }
  };

  const config: Partial<FourLayerSwingConfig> = useMemo(
    () => ({
      initialCapitalToman:
        activePortfolioEquityToman && activePortfolioEquityToman > 10_000_000
          ? activePortfolioEquityToman
          : DEFAULT_FOUR_LAYER_SWING_CONFIG.initialCapitalToman,
      idleParkMode,
      minBuyerPowerThreshold,
      minPowerConfirmDays: preset === 'strict' ? 3 : 2,
      minValueDiscountPct: preset === 'strict' ? 15 : 5,
      volumeBucketAdvMultiple,
      timeStopTradingDays,
      includeSectorEtfs,
    }),
    [
      activePortfolioEquityToman,
      idleParkMode,
      minBuyerPowerThreshold,
      preset,
      volumeBucketAdvMultiple,
      timeStopTradingDays,
      includeSectorEtfs,
    ]
  );

  const result = useMemo(
    () => runFourLayerSwingBacktest(ctx, config, liveQuotes),
    [ctx, config, liveQuotes]
  );

  // Downsample long equity curves slightly for ultra-smooth SVG rendering without losing turning points
  const chartData = useMemo(() => {
    const curve = result.equityCurve;
    if (curve.length <= 260) return curve;
    const step = Math.ceil(curve.length / 260);
    return curve.filter((_, idx) => idx === 0 || idx === curve.length - 1 || idx % step === 0);
  }, [result.equityCurve]);

  const filteredAudits = useMemo(() => {
    const q = symbolQuery.trim();
    return result.liveSymbolAudits.filter((item) => {
      if (q && !item.symbol.includes(q) && !item.nameFa.includes(q)) {
        return false;
      }
      if (auditFilter === 'actionable') {
        return (
          item.layer4.verdict === 'ACCUMULATE' ||
          item.layer4.verdict === 'BREAKOUT_ENTRY' ||
          item.layer4.verdict === 'HOLD'
        );
      }
      if (auditFilter === 'exit') {
        return item.layer4.verdict === 'SCALE_OUT_EXIT';
      }
      if (auditFilter === 'veto') {
        return item.layer4.verdict === 'VETO_PARK_GOLD_FIXED';
      }
      return true;
    });
  }, [result.liveSymbolAudits, auditFilter, symbolQuery]);

  const activeAudit: FourLayerSymbolAudit | null = useMemo(() => {
    if (result.liveSymbolAudits.length === 0) return null;
    if (selectedSymbol) {
      const exact = result.liveSymbolAudits.find((a) => a.symbol === selectedSymbol);
      if (exact) return exact;
    }
    return filteredAudits[0] ?? result.liveSymbolAudits[0] ?? null;
  }, [result.liveSymbolAudits, filteredAudits, selectedSymbol]);

  const visibleTrades = useMemo(() => {
    const rev = [...result.trades].reverse();
    return showAllTrades ? rev : rev.slice(0, 15);
  }, [result.trades, showAllTrades]);

  const handleDispatchOrder = (audit: FourLayerSymbolAudit, side: 'BUY' | 'SELL') => {
    if (!onSendToExecutionAdvisor) return;
    const baseEquity =
      activePortfolioEquityToman && activePortfolioEquityToman > 10_000_000
        ? activePortfolioEquityToman
        : result.finalEquityToman || DEFAULT_FOUR_LAYER_SWING_CONFIG.initialCapitalToman;
    const weightFrac =
      audit.layer4.recommendedWeightPct > 0 ? audit.layer4.recommendedWeightPct / 100 : 0.2;
    const targetToman = baseEquity * weightFrac;
    const refPx = audit.latestBoardPriceToman > 0 ? audit.latestBoardPriceToman : 1;
    const shares = side === 'BUY' ? Math.max(1, Math.floor(targetToman / refPx)) : 0;

    onSendToExecutionAdvisor({
      symbol: audit.symbol,
      side,
      shares,
      reasonFa:
        side === 'BUY'
          ? `پروتکل ۴ لایه (${audit.layer4.verdictLabelFa}) · وزن کلی ${audit.layer4.recommendedWeightPct}% · حد ضرر ۱.۵×ATR: ${fmtNum(
              audit.layer4.dynamicStopLossToman
            )} ت`
          : `هشدار خروج پیش‌دستانه استقرای معکوس در ${audit.symbol} (پروتکل ۴ لایه)`,
    });
  };

  if (!result.available) {
    return (
      <section
        dir="rtl"
        data-testid="four-layer-swing-blocked"
        className="bg-white border border-slate-200/90 rounded-2xl p-6 sm:p-8 space-y-5"
      >
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
          <div className="space-y-1.5">
            <h1 className="text-lg font-bold text-slate-900">
              بکتست و اسکرینر ۴ لایه نوسان‌گیری میا‌ن‌مدت (تئوری بازی و خردساختار TSETMC)
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed max-w-3xl">
              {result.blockedReasonFa}
            </p>
          </div>
          {onGoToDataTab && (
            <button
              type="button"
              data-testid="four-layer-go-data-btn"
              onClick={onGoToDataTab}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
            >
              <Database className="w-4 h-4" />
              <span>همگام‌سازی دیتای تلگرام / آپلود CSV</span>
            </button>
          )}
        </div>
        <div className="border-t border-slate-100 pt-4 text-xs text-slate-500 leading-relaxed">
          این موتور مستقیماً از آرشیو واقعی تلگرام (فایل‌های PRICE و OWN برای سرانه خریدار حقیقی) و
          قیمت زنده تابلوی TSETMC تغذیه می‌کند و هیچ داده ساختگی تزریق نمی‌کند.
        </div>
      </section>
    );
  }

  const env = result.latestGlobalEnvironment;
  const actionableCount = result.liveSymbolAudits.filter(
    (a) => a.layer4.verdict === 'ACCUMULATE' || a.layer4.verdict === 'BREAKOUT_ENTRY'
  ).length;
  const exitAlertCount = result.liveSymbolAudits.filter(
    (a) => a.layer4.verdict === 'SCALE_OUT_EXIT'
  ).length;

  return (
    <div dir="rtl" data-testid="four-layer-swing-panel" className="space-y-5">
      {/* HEADER & INTERACTIVE CONTROL BAR */}
      <section className="bg-white border border-slate-200/90 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Layers className="w-5 h-5 text-teal-700 shrink-0" />
              <h1 className="text-base sm:text-lg font-bold text-slate-900">
                بکتست و پروتکل ۴ لایه نوسان‌گیری میا‌ن‌مدت (TSETMC)
              </h1>
            </div>
            <p className="text-xs text-slate-500 leading-relaxed">
              داده واقعی تلگرام:{' '}
              <span className="font-mono tabular-nums text-slate-700" dir="ltr">
                {result.startJDate} → {result.endJDate}
              </span>{' '}
              · <span className="tabular-nums text-slate-700">{result.totalTradingDays}</span> روز
              معاملاتی ·{' '}
              <span className="tabular-nums text-slate-700">
                {result.eligibleUniverseSymbols.length}
              </span>{' '}
              نماد لیدر ({result.symbolsWithRealOwnCount} نماد با OWN واقعی) · دلار:{' '}
              <span className="font-mono tabular-nums font-semibold text-slate-800" dir="ltr">
                {fmtNum(result.latestUsdToman)} ت
              </span>{' '}
              ({result.usdSourceLabelFa}) · پارک سرمایه:{' '}
              <span className="font-semibold text-slate-700">
                {result.goldBenchmarkSymbol ?? 'طلا'}
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Preset Segmented Control */}
            <div
              role="group"
              aria-label="حالت فیلتر ۴ لایه"
              className="inline-flex items-center bg-slate-100 p-0.5 rounded-xl border border-slate-200/80"
            >
              <button
                type="button"
                data-testid="preset-balanced-btn"
                onClick={() => applyPreset('calibrated')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  preset === 'calibrated'
                    ? 'bg-white text-teal-800 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                کالیبره ایران (باربل طلا ۸۰/۲۰ · قدرت ۲.۰)
              </button>
              <button
                type="button"
                data-testid="preset-strict-btn"
                onClick={() => applyPreset('strict')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  preset === 'strict'
                    ? 'bg-white text-teal-800 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                سخت‌گیرانه (قدرت ۲.۵)
              </button>
            </div>

            <button
              type="button"
              data-testid="toggle-controls-btn"
              onClick={() => setShowControls((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 transition-colors"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-slate-500" />
              <span>تنظیمات پارامتر</span>
            </button>
          </div>
        </div>

        {/* Collapsible Parameter Controls */}
        {showControls && (
          <div
            data-testid="four-layer-controls-drawer"
            className="border-t border-slate-100 pt-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4"
          >
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="fl-power-range" className="text-slate-600 font-medium">
                  حداقل قدرت خریدار حقیقی
                </label>
                <span className="font-mono tabular-nums font-bold text-teal-800" dir="ltr">
                  {minBuyerPowerThreshold.toFixed(1)}x
                </span>
              </div>
              <input
                id="fl-power-range"
                type="range"
                min={1.4}
                max={3.0}
                step={0.1}
                value={minBuyerPowerThreshold}
                onChange={(e) => setMinBuyerPowerThreshold(Number(e.target.value))}
                className="w-full accent-teal-700"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="fl-bucket-range" className="text-slate-600 font-medium">
                  حجم سبد ساعت‌حجمی (ADV30)
                </label>
                <span className="font-mono tabular-nums font-bold text-teal-800" dir="ltr">
                  {volumeBucketAdvMultiple.toFixed(1)}×ADV
                </span>
              </div>
              <input
                id="fl-bucket-range"
                type="range"
                min={2.0}
                max={4.0}
                step={0.5}
                value={volumeBucketAdvMultiple}
                onChange={(e) => setVolumeBucketAdvMultiple(Number(e.target.value))}
                className="w-full accent-teal-700"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="fl-timestop-range" className="text-slate-600 font-medium">
                  حد زمان عمودی (کمتر از ۱۵٪)
                </label>
                <span className="font-mono tabular-nums font-bold text-teal-800" dir="ltr">
                  {timeStopTradingDays} روز
                </span>
              </div>
              <input
                id="fl-timestop-range"
                type="range"
                min={35}
                max={60}
                step={1}
                value={timeStopTradingDays}
                onChange={(e) => setTimeStopTradingDays(Number(e.target.value))}
                className="w-full accent-teal-700"
              />
            </div>

            <div className="space-y-2">
              <span className="block text-xs text-slate-600 font-medium">
                محل پارک سرمایه بیکار (زمان وتو)
              </span>
              <div className="flex flex-wrap gap-1.5">
                {IDLE_PARK_LABELS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setIdleParkMode(opt.id)}
                    className={`px-2 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                      idleParkMode === opt.id
                        ? 'border-teal-600 bg-teal-50 text-teal-900'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer pt-0.5">
                <input
                  type="checkbox"
                  checked={includeSectorEtfs}
                  onChange={(e) => setIncludeSectorEtfs(e.target.checked)}
                  className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                <span>شامل صندوق‌های بخشی صادراتی</span>
              </label>
            </div>
          </div>
        )}

        {/* LAYER 3 GLOBAL ENVIRONMENT STATUS LINE */}
        <div className="border-t border-slate-100 pt-3.5 flex flex-col md:flex-row md:items-center md:justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            {env.passed ? (
              <ShieldCheck className="w-4 h-4 text-teal-700 shrink-0" />
            ) : (
              <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
            )}
            <span className="font-semibold text-slate-900">
              وضعیت لایه ۳ (فیلتر محیطی Meta-Labeling در تاریخ {result.endJDate}):
            </span>
            <span className={env.passed ? 'text-teal-700 font-semibold' : 'text-amber-700 font-semibold'}>
              {env.passed
                ? 'محیط تاییدشده — مجاز به شکار سیگنال‌های لایه ۲'
                : 'وتوی محیطی فعال — پارک نقدینگی در طلا و درآمد ثابت'}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-600">
            <span>
              هم‌وزن ۲۰ روزه:{' '}
              <strong
                className={`font-mono tabular-nums ${
                  env.hamVaznCheckPassed ? 'text-teal-700' : 'text-rose-700'
                }`}
                dir="ltr"
              >
                {fmtSignedPct(env.hamVazn20dPct, 1)}
              </strong>
            </span>
            <span>
              دلار / کامودیتی ۲۰ روزه:{' '}
              <strong
                className={`font-mono tabular-nums ${
                  env.macroCheckPassed ? 'text-teal-700' : 'text-rose-700'
                }`}
                dir="ltr"
              >
                {fmtSignedPct(env.macroFxOrCommodity20dPct, 1)}
              </strong>
            </span>
            <span>
              آماده ورود:{' '}
              <strong className="font-mono tabular-nums text-teal-700">{actionableCount}</strong> ·
              هشدار خروج:{' '}
              <strong className="font-mono tabular-nums text-rose-700">{exitAlertCount}</strong>
            </span>
          </div>
        </div>
      </section>

      {/* CORE KPI METRICS STRIP (SINGLE ELEVATION, HAIRLINE DIVIDERS, ZERO PILLS) */}
      <section className="bg-white border border-slate-200/90 rounded-2xl grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-slate-100">
        <div className="p-5 space-y-1">
          <div className="text-xs text-slate-500">ارزش نهایی و بازده کل اسمی</div>
          <div className="text-xl font-bold text-slate-900 tabular-nums text-right" dir="ltr">
            {fmtSignedPct(result.totalReturnPct, 1)}
          </div>
          <div className="text-xs text-slate-600 flex items-center justify-between gap-2">
            <span>{fmtBillionToman(result.finalEquityToman)}</span>
            <span className="font-mono tabular-nums text-teal-700 font-semibold" dir="ltr">
              CAGR {fmtSignedPct(result.cagrPct, 1)}
            </span>
          </div>
        </div>

        <div className="p-5 space-y-1">
          <div className="text-xs text-slate-500">بازده واقعی (بالاتر از تورم) و آلفا مقابل طلا</div>
          <div
            className={`text-xl font-bold tabular-nums text-right ${
              result.realInflationAdjTotalReturnPct >= 0 ? 'text-teal-700' : 'text-rose-700'
            }`}
            dir="ltr"
          >
            {fmtSignedPct(result.realInflationAdjTotalReturnPct, 1)}
          </div>
          <div className="text-xs text-slate-600 flex items-center justify-between gap-2">
            <span>
              طلا:{' '}
              <span className="font-mono tabular-nums" dir="ltr">
                {fmtSignedPct(result.goldTotalReturnPct, 1)}
              </span>
            </span>
            <span
              className={`font-mono tabular-nums font-semibold ${
                result.alphaVsGoldCagrPct >= 0 ? 'text-teal-700' : 'text-amber-700'
              }`}
              dir="ltr"
            >
              آلفا {fmtSignedPct(result.alphaVsGoldCagrPct, 1)}
            </span>
          </div>
        </div>

        <div className="p-5 space-y-1">
          <div className="text-xs text-slate-500">حداکثر افت سرمایه و نسبت شارپ</div>
          <div className="text-xl font-bold text-rose-700 tabular-nums text-right" dir="ltr">
            -{result.maxDrawdownPct.toFixed(1)}%
          </div>
          <div className="text-xs text-slate-600 flex items-center justify-between gap-2">
            <span>
              شارپ:{' '}
              <strong className="font-mono tabular-nums text-slate-900" dir="ltr">
                {result.sharpeRatio.toFixed(2)}
              </strong>
            </span>
            <span>
              کالمار:{' '}
              <strong className="font-mono tabular-nums text-slate-900" dir="ltr">
                {result.calmarRatio.toFixed(2)}
              </strong>
            </span>
          </div>
        </div>

        <div className="p-5 space-y-1">
          <div className="text-xs text-slate-500">کیفیت معاملات و پارک سرمایه بیکار</div>
          <div className="text-xl font-bold text-slate-900 tabular-nums text-right" dir="ltr">
            {result.totalClosedTrades > 0
              ? `${result.winRatePct.toFixed(0)}%`
              : result.trades.length > 0
                ? `${result.trades.length} پوزیشن باز`
                : 'پارک کامل'}
          </div>
          <div className="text-xs text-slate-600 flex items-center justify-between gap-2">
            <span>
              {result.trades.length} معامله ·{' '}
              {result.avgHoldingDays > 0 ? `${result.avgHoldingDays.toFixed(0)} روز` : '—'}
            </span>
            <span className="font-mono tabular-nums text-amber-700 font-semibold" dir="ltr">
              پارک {result.idleCapitalAvgPct.toFixed(0)}%
            </span>
          </div>
        </div>
      </section>

      {/* EQUITY CURVE VS GOLD / HAM-VAZN / CPI INFLATION */}
      <section className="bg-white border border-slate-200/90 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-teal-700" />
              <span>منحنی بازده تجمعی ۴ لایه در برابر طلا، شاخص هم‌وزن و تورم CPI</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              شبیه‌سازی کاملاً علّی (ارزیابی پایان روز t و اجرا در روز t+1) با کارمزد و مالیات واقعی بورس و قفل صف خرید/فروش
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-medium text-slate-600">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-0.5 bg-teal-700 inline-block" />
              استراتژی ۴ لایه
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-0.5 bg-amber-600 inline-block" />
              طلا ({result.goldBenchmarkSymbol ?? 'مرجع'})
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-0.5 bg-slate-500 inline-block" />
              شاخص هم‌وزن
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-0.5 border-t-2 border-dashed border-rose-500 inline-block" />
              تورم CPI
            </span>
          </div>
        </div>

        <div className="h-[310px] w-full" dir="ltr">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={chartData} margin={{ top: 8, right: 12, left: 4, bottom: 4 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis
                dataKey="jDate"
                tick={{ fontSize: 11, fill: '#64748b' }}
                tickLine={false}
                axisLine={{ stroke: '#e2e8f0' }}
                minTickGap={36}
              />
              <YAxis
                tickFormatter={(v: number) => `${v > 0 ? '+' : ''}${Math.round(v)}%`}
                tick={{ fontSize: 11, fill: '#64748b' }}
                tickLine={false}
                axisLine={false}
                width={54}
              />
              <Tooltip content={<EquityChartTooltip />} />
              <Line
                type="monotone"
                dataKey="strategyReturnPct"
                name="استراتژی ۴ لایه"
                stroke="#0f766e"
                strokeWidth={2.4}
                dot={false}
                activeDot={{ r: 4, fill: '#0f766e' }}
              />
              <Line
                type="monotone"
                dataKey="goldBenchmarkReturnPct"
                name="طلا"
                stroke="#d97706"
                strokeWidth={1.7}
                dot={false}
              />
              <Line
                type="monotone"
                dataKey="hamVaznReturnPct"
                name="شاخص هم‌وزن"
                stroke="#64748b"
                strokeWidth={1.5}
                dot={false}
              />
              <Line
                type="monotone"
                dataKey="inflationCpiReturnPct"
                name="تورم CPI"
                stroke="#e11d48"
                strokeWidth={1.4}
                strokeDasharray="4 4"
                dot={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>

        {/* LAYER 3 META-LABELING VETO AUDIT & TRIPLE-BARRIER EXIT BREAKDOWN */}
        <div className="border-t border-slate-100 pt-4 grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="space-y-2">
            <div className="text-xs font-bold text-slate-900">
              قیف فیلتر وتوی لایه ۳ (Meta-Labeling &amp; Microstructure Guard)
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <div className="text-slate-500">تریگر لایه ۲</div>
                <div className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">
                  {result.vetoBreakdown.layer2TriggersTotal}
                </div>
              </div>
              <div>
                <div className="text-slate-500">وتوی هم‌وزن</div>
                <div className="font-mono tabular-nums font-semibold text-amber-700 mt-0.5">
                  {result.vetoBreakdown.vetoedByHamVaznDowntrend}
                </div>
              </div>
              <div>
                <div className="text-slate-500">وتوی دلار/کالا</div>
                <div className="font-mono tabular-nums font-semibold text-amber-700 mt-0.5">
                  {result.vetoBreakdown.vetoedByMacroCommodity}
                </div>
              </div>
              <div>
                <div className="text-slate-500">وتوی کدبه‌کد / رگولاتوری</div>
                <div className="font-mono tabular-nums font-semibold text-rose-700 mt-0.5">
                  {result.vetoBreakdown.vetoedBySpoofingGuard +
                    result.vetoBreakdown.vetoedByRegulatoryOrMajma}
                </div>
              </div>
              <div>
                <div className="text-slate-500">سقف تنوع صنعت</div>
                <div className="font-mono tabular-nums font-semibold text-slate-700 mt-0.5">
                  {result.vetoBreakdown.vetoedByIndustryCap}
                </div>
              </div>
              <div>
                <div className="text-slate-500">قفل صف خرید</div>
                <div className="font-mono tabular-nums font-semibold text-slate-700 mt-0.5">
                  {result.vetoBreakdown.vetoedByLockedBuyQueue}
                </div>
              </div>
              <div className="col-span-2">
                <div className="text-slate-500">ورودهای اجراشده تاییدشده</div>
                <div className="font-mono tabular-nums font-bold text-teal-700 mt-0.5">
                  {result.vetoBreakdown.entriesExecuted} موقعیت
                </div>
              </div>
            </div>
          </div>

          <div className="space-y-2 lg:border-r lg:border-slate-100 lg:pr-6">
            <div className="text-xs font-bold text-slate-900">
              موانع خروج سه‌گانه و استقرای معکوس (Triple-Barrier &amp; Backward Induction)
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <div className="text-slate-500">خروج پیش‌دستانه (پله/کامل)</div>
                <div className="font-mono tabular-nums font-bold text-teal-700 mt-0.5">
                  {result.exitBarrierCounts.BACKWARD_INDUCTION_SCALE_OUT +
                    result.exitBarrierCounts.BACKWARD_INDUCTION_FULL_EXIT}
                </div>
              </div>
              <div>
                <div className="text-slate-500">تریلینگ / سر‌به‌سر سود</div>
                <div className="font-mono tabular-nums font-semibold text-emerald-700 mt-0.5">
                  {result.exitBarrierCounts.TRAILING_UPPER_BARRIER +
                    result.exitBarrierCounts.BREAKEVEN_STOP}
                </div>
              </div>
              <div>
                <div className="text-slate-500">حد ضرر ۱.۵×ATR20</div>
                <div className="font-mono tabular-nums font-semibold text-rose-700 mt-0.5">
                  {result.exitBarrierCounts.ATR_LOWER_BARRIER}
                </div>
              </div>
              <div>
                <div className="text-slate-500">حد زمان عمودی ({timeStopTradingDays} روز)</div>
                <div className="font-mono tabular-nums font-semibold text-amber-700 mt-0.5">
                  {result.exitBarrierCounts.TIME_STOP_VERTICAL}
                </div>
              </div>
              <div>
                <div className="text-slate-500">ضریب سود (Profit Factor)</div>
                <div className="font-mono tabular-nums font-bold text-slate-900 mt-0.5 text-right" dir="ltr">
                  {result.profitFactor >= 99 ? '∞' : result.profitFactor.toFixed(2)}
                </div>
              </div>
              <div>
                <div className="text-slate-500">بازده شاخص هم‌وزن دوره</div>
                <div className="font-mono tabular-nums font-semibold text-slate-700 mt-0.5 text-right" dir="ltr">
                  {fmtSignedPct(result.hamVaznTotalReturnPct, 1)}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* LIVE 4-LAYER OUTPUT PROTOCOL SCREENER + STEP-BY-STEP SYMBOL INSPECTOR */}
      <section className="bg-white border border-slate-200/90 rounded-2xl overflow-hidden">
        <div className="p-5 sm:p-6 border-b border-slate-100 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-teal-700" />
              <span>اسکرینر زنده و پروتکل گام‌به‌گام ۴ لایه روی آخرین دیتای تلگرام و تابلو</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              روی هر نماد کلیک کنید تا محاسبات عددی لایه ۱ تا ۴، تشخیص کدبه‌کد/استاپ‌هانت، وزن نیم‌کلی و حد ضرر ۱.۵×ATR20 نمایش داده شود.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={symbolQuery}
                onChange={(e) => setSymbolQuery(e.target.value)}
                placeholder="جستجوی نماد..."
                className="pr-8 pl-3 py-1.5 rounded-xl border border-slate-200 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-teal-600 w-36 sm:w-44"
              />
            </div>

            <div className="inline-flex items-center bg-slate-100 p-0.5 rounded-xl border border-slate-200/80 text-xs">
              {(
                [
                  { id: 'all', label: `همه (${result.liveSymbolAudits.length})` },
                  { id: 'actionable', label: `ورود/نگهداری (${actionableCount})` },
                  { id: 'exit', label: `هشدار خروج (${exitAlertCount})` },
                  { id: 'veto', label: 'وتو/پارک' },
                ] as { id: AuditFilterId; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setAuditFilter(tab.id)}
                  className={`px-2.5 py-1 rounded-lg font-medium transition-colors whitespace-nowrap ${
                    auditFilter === tab.id
                      ? 'bg-white text-teal-800 shadow-xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-12 divide-y xl:divide-y-0 xl:divide-x xl:divide-x-reverse divide-slate-100">
          {/* LEFT/RIGHT TABLE OF LIVE AUDITS */}
          <div className="xl:col-span-7 overflow-x-auto max-h-[540px] overflow-y-auto">
            <table className="w-full text-xs text-right border-collapse">
              <thead className="sticky top-0 bg-slate-50/95 backdrop-blur border-b border-slate-200/80 text-slate-500">
                <tr>
                  <th className="py-2.5 px-3.5 font-semibold">نماد / صنعت</th>
                  <th className="py-2.5 px-2.5 font-semibold">قیمت تابلو</th>
                  <th className="py-2.5 px-2.5 font-semibold">لایه ۱ (P/E · تخفیف)</th>
                  <th className="py-2.5 px-2.5 font-semibold">لایه ۲ (قدرت · CLV · λ)</th>
                  <th className="py-2.5 px-3 font-semibold">حکم نهایی لایه ۴</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredAudits.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 px-4 text-center text-slate-500">
                      <Filter className="w-4 h-4 mx-auto mb-1.5 text-slate-400" />
                      نمادی با این فیلتر یافت نشد.
                    </td>
                  </tr>
                ) : (
                  filteredAudits.map((audit) => {
                    const isSelected = activeAudit?.symbol === audit.symbol;
                    const b = audit.layer2.bucket;
                    return (
                      <tr
                        key={audit.symbol}
                        data-testid={`audit-row-${audit.symbol}`}
                        onClick={() => setSelectedSymbol(audit.symbol)}
                        className={`cursor-pointer transition-colors ${
                          isSelected ? 'bg-teal-50/60' : 'hover:bg-slate-50/80'
                        }`}
                      >
                        <td className="py-2.5 px-3.5">
                          <div className="font-bold text-slate-900">{audit.symbol}</div>
                          <div className="text-[11px] text-slate-500">
                            {INDUSTRY_FA[audit.industry] ?? audit.industry}
                          </div>
                        </td>
                        <td className="py-2.5 px-2.5 font-mono tabular-nums" dir="ltr">
                          <div className="font-semibold text-slate-900">
                            {fmtNum(audit.latestBoardPriceToman)}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            {audit.priceSource === 'LIVE_TSETMC' ? 'زنده تابلو' : audit.latestJDate}
                          </div>
                        </td>
                        <td className="py-2.5 px-2.5">
                          <div className="flex items-center gap-1">
                            {audit.layer1.passed ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                            ) : (
                              <XCircle className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            )}
                            <span className="font-mono tabular-nums text-slate-800" dir="ltr">
                              P/E {audit.layer1.impliedForwardPe.toFixed(1)}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono tabular-nums" dir="ltr">
                            Disc {fmtSignedPct(audit.layer1.discountVs250dRealMedianPct, 0)}
                          </div>
                        </td>
                        <td className="py-2.5 px-2.5">
                          <div className="font-mono tabular-nums text-slate-800" dir="ltr">
                            <span
                              className={
                                b.bucketBuyerPower >= minBuyerPowerThreshold
                                  ? 'font-bold text-teal-700'
                                  : b.bucketBuyerPower < 0.85
                                    ? 'font-bold text-rose-700'
                                    : ''
                              }
                            >
                              Pwr {b.bucketBuyerPower.toFixed(2)}x
                            </span>{' '}
                            · CLV {b.clv >= 0 ? '+' : ''}
                            {b.clv.toFixed(2)}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            <span className="font-mono tabular-nums" dir="ltr">
                              λ {(b.kyleLambdaPctRank * 100).toFixed(0)}%
                            </span>
                            {b.spoofingDetected && (
                              <span className="text-rose-600 font-semibold"> · کدبه‌کد مشکوک</span>
                            )}
                            {b.stopHuntAbsorbed && (
                              <span className="text-teal-700 font-semibold"> · جذب استاپ‌هانت</span>
                            )}
                            {b.icebergDistribution && (
                              <span className="text-rose-600 font-semibold"> · کوهیخ فروش</span>
                            )}
                            {!b.spoofingDetected && b.icebergAccumulation && (
                              <span className="text-teal-700 font-semibold"> · کوهیخ خرید</span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className={`font-semibold ${verdictTextColor(audit.layer4.verdict)}`}>
                            {audit.layer4.verdictLabelFa}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono tabular-nums" dir="ltr">
                            {audit.layer4.recommendedWeightPct > 0
                              ? `Kelly ${audit.layer4.recommendedWeightPct.toFixed(0)}%`
                              : 'Park 0%'}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* STEP-BY-STEP 4-LAYER PROTOCOL INSPECTOR */}
          <div className="xl:col-span-5 p-5 space-y-4 bg-slate-50/40" data-testid="four-layer-inspector">
            {activeAudit ? (
              <>
                <div className="flex items-start justify-between gap-3 border-b border-slate-200/80 pb-3.5">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-base font-bold text-slate-900">{activeAudit.symbol}</h3>
                      <span className="text-xs text-slate-500">
                        {activeAudit.nameFa} ·{' '}
                        {INDUSTRY_FA[activeAudit.industry] ?? activeAudit.industry}
                      </span>
                    </div>
                    <div className={`text-xs font-bold mt-1 ${verdictTextColor(activeAudit.layer4.verdict)}`}>
                      حکم پروتکل ۴ لایه: {activeAudit.layer4.verdictLabelFa}
                    </div>
                  </div>
                  <div className="text-left" dir="ltr">
                    <div className="text-sm font-bold font-mono tabular-nums text-slate-900">
                      {fmtNum(activeAudit.latestBoardPriceToman)} ت
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {activeAudit.priceSource === 'LIVE_TSETMC'
                        ? 'قیمت زنده تابلو'
                        : `پایانی ${activeAudit.latestJDate}`}
                    </div>
                  </div>
                </div>

                {/* LAYER 1 */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs font-bold text-slate-900">
                    <span>۱. لنگر ارزشی و بنیادی (Layer 1 — Codal &amp; FX Value)</span>
                    <span className={activeAudit.layer1.passed ? 'text-teal-700' : 'text-rose-700'}>
                      {activeAudit.layer1.passed ? 'تایید شد' : 'رد شد'}
                    </span>
                  </div>
                  <div className="text-xs text-slate-600 leading-relaxed">
                    {activeAudit.layer1.reasonFa}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    محرک میان‌مدت: {activeAudit.layer1.catalystFa}
                    {activeAudit.layer1.codalMonthlyGrowthNoteFa
                      ? ` · ${activeAudit.layer1.codalMonthlyGrowthNoteFa}`
                      : ''}
                  </div>
                </div>

                {/* LAYER 2 */}
                <div className="border-t border-slate-200/70 pt-3 space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-bold text-slate-900">
                    <span>
                      ۲. خردساختار ساعت‌حجمی ({volumeBucketAdvMultiple.toFixed(1)}×ADV30) و تئوری بازی
                    </span>
                    <span
                      className={
                        activeAudit.layer2.signalType === 'DISTRIBUTION_EXIT'
                          ? 'text-rose-700'
                          : activeAudit.layer2.passed
                            ? 'text-teal-700'
                            : 'text-slate-500'
                      }
                    >
                      {activeAudit.layer2.signalType === 'DISTRIBUTION_EXIT'
                        ? 'هشدار توزیع/خروج'
                        : activeAudit.layer2.passed
                          ? 'انباشت/شکست تاییدشده'
                          : 'خنثی / ناکافی'}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] bg-white border border-slate-200/80 rounded-xl p-2.5">
                    <div>
                      <div className="text-slate-400">قدرت سبد</div>
                      <div className="font-mono tabular-nums font-bold text-slate-900 text-right" dir="ltr">
                        {activeAudit.layer2.bucket.bucketBuyerPower.toFixed(2)}x
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">رتبه لاندا (λ)</div>
                      <div className="font-mono tabular-nums font-bold text-slate-900 text-right" dir="ltr">
                        {(activeAudit.layer2.bucket.kyleLambdaPctRank * 100).toFixed(0)}%
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">CLV سبد</div>
                      <div className="font-mono tabular-nums font-bold text-slate-900 text-right" dir="ltr">
                        {activeAudit.layer2.bucket.clv >= 0 ? '+' : ''}
                        {activeAudit.layer2.bucket.clv.toFixed(2)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">نسبت ILLIQ</div>
                      <div className="font-mono tabular-nums font-bold text-slate-900 text-right" dir="ltr">
                        {activeAudit.layer2.bucket.amihudIlliqRatio.toFixed(2)}x
                      </div>
                    </div>
                  </div>
                  <div className="text-xs text-slate-600 leading-relaxed">
                    {activeAudit.layer2.reasonFa}
                  </div>
                  {(activeAudit.layer2.bucket.spoofingDetected ||
                    activeAudit.layer2.bucket.stopHuntAbsorbed ||
                    activeAudit.layer2.bucket.icebergDistribution) && (
                    <div className="flex items-start gap-1.5 text-[11px] text-amber-800 pt-0.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                      <span>
                        {activeAudit.layer2.bucket.spoofingDetected
                          ? 'هشدار کدبه‌کد یک‌روزه (Spoofing): جهش سرانه خریدار بدون تداوم در سبد حجمی رد شد. '
                          : ''}
                        {activeAudit.layer2.bucket.stopHuntAbsorbed
                          ? 'جذب استاپ‌هانت در کف حمایتی رصد شد (سایه پایینی + بازگشت پایانی قوی). '
                          : ''}
                        {activeAudit.layer2.bucket.icebergDistribution
                          ? 'سفارش کوهیخ فروش (Iceberg Ask) نزدیک مقاومت شناسایی شد — استقرای معکوس خروج پیش‌دستانه توصیه می‌کند.'
                          : ''}
                      </span>
                    </div>
                  )}
                </div>

                {/* LAYER 3 */}
                <div className="border-t border-slate-200/70 pt-3 space-y-1">
                  <div className="flex items-center justify-between text-xs font-bold text-slate-900">
                    <span>۳. فیلتر وتوی محیطی (Meta-Labeling Veto)</span>
                    <span className={activeAudit.layer3.passed ? 'text-teal-700' : 'text-amber-700'}>
                      {activeAudit.layer3.passed ? 'هر ۳ شرط برقرار' : 'وتو فعال'}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-600 space-y-0.5">
                    <div>
                      • هم‌وزن ۲۰ روزه:{' '}
                      <span className="font-mono tabular-nums" dir="ltr">
                        {fmtSignedPct(activeAudit.layer3.hamVazn20dPct, 1)}
                      </span>{' '}
                      ({activeAudit.layer3.hamVaznCheckPassed ? 'تایید' : 'وتو'})
                    </div>
                    <div>
                      • دلار آزاد / کامودیتی ۲۰ روزه:{' '}
                      <span className="font-mono tabular-nums" dir="ltr">
                        {fmtSignedPct(activeAudit.layer3.macroFxOrCommodity20dPct, 1)}
                      </span>{' '}
                      ({activeAudit.layer3.macroCheckPassed ? 'تایید' : 'وتو'})
                    </div>
                    <div>
                      • تقویم رگولاتوری / مجمع: {activeAudit.layer3.regulatoryNoteFa}
                    </div>
                  </div>
                </div>

                {/* LAYER 4 EXECUTION PLAN */}
                <div className="border-t border-slate-200/70 pt-3 space-y-2.5">
                  <div className="text-xs font-bold text-slate-900">
                    ۴. برنامه اجرا، حجم نیم‌کلی و موانع سه‌گانه (Layer 4 Action Plan)
                  </div>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs bg-white border border-slate-200/80 rounded-xl p-3">
                    <div>
                      <div className="text-[11px] text-slate-400">وزن پیشنهادی (Half-Kelly)</div>
                      <div className="font-mono tabular-nums font-bold text-teal-800 text-right" dir="ltr">
                        {activeAudit.layer4.recommendedWeightPct > 0
                          ? `${activeAudit.layer4.recommendedWeightPct.toFixed(0)}%`
                          : '0% (پارک طلا/درآمد ثابت)'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-400">حد ضرر ۱.۵×ATR20 زیر کف</div>
                      <div className="font-mono tabular-nums font-bold text-rose-700 text-right" dir="ltr">
                        {fmtNum(activeAudit.layer4.dynamicStopLossToman)} ت
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-400">نقطه سر‌به‌سر (+۱۲٪)</div>
                      <div className="font-mono tabular-nums font-semibold text-slate-800 text-right" dir="ltr">
                        {fmtNum(activeAudit.layer4.breakevenPriceToman)} ت
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-400">هدف شلینگ (پله اول خروج)</div>
                      <div className="font-mono tabular-nums font-semibold text-teal-700 text-right" dir="ltr">
                        {fmtNum(activeAudit.layer4.schellingTargetToman)} ت
                      </div>
                    </div>
                  </div>

                  <div className="text-[11px] text-slate-600 leading-relaxed">
                    <strong className="text-slate-800">شرط ابطال و حد زمان:</strong>{' '}
                    {activeAudit.layer4.invalidationNoteFa}
                  </div>

                  {onSendToExecutionAdvisor &&
                    (activeAudit.layer4.verdict === 'ACCUMULATE' ||
                      activeAudit.layer4.verdict === 'BREAKOUT_ENTRY' ||
                      activeAudit.layer4.verdict === 'SCALE_OUT_EXIT') && (
                      <button
                        type="button"
                        data-testid="four-layer-send-exec-btn"
                        onClick={() =>
                          handleDispatchOrder(
                            activeAudit,
                            activeAudit.layer4.verdict === 'SCALE_OUT_EXIT' ? 'SELL' : 'BUY'
                          )
                        }
                        className={`w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold text-white transition-colors ${
                          activeAudit.layer4.verdict === 'SCALE_OUT_EXIT'
                            ? 'bg-rose-700 hover:bg-rose-800'
                            : 'bg-teal-700 hover:bg-teal-800'
                        }`}
                      >
                        <ArrowUpRight className="w-4 h-4" />
                        <span>
                          {activeAudit.layer4.verdict === 'SCALE_OUT_EXIT'
                            ? `ارسال دستور فروش پله‌ای ${activeAudit.symbol} به میز اجرا`
                            : `ارسال سفارش خرید ${activeAudit.symbol} (وزن ${activeAudit.layer4.recommendedWeightPct}%) به میز اجرا`}
                        </span>
                      </button>
                    )}
                </div>
              </>
            ) : (
              <div className="text-xs text-slate-500 py-8 text-center">
                نمادی برای بررسی انتخاب نشده است.
              </div>
            )}
          </div>
        </div>
      </section>

      {/* HISTORICAL BACKTEST TRADE LEDGER */}
      <section className="bg-white border border-slate-200/90 rounded-2xl overflow-hidden">
        <div className="p-5 sm:p-6 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              دفتر معاملات تاریخی بکتست ۴ لایه ({result.trades.length} تراکنش)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              ثبت دقیق کارمزد و مالیات فروش ایران، تنوع حداکثر ۱ نماد در هر صنعت و خروجی‌های استقرای معکوس و حد زمان
            </p>
          </div>
          {result.trades.length > 15 && (
            <button
              type="button"
              onClick={() => setShowAllTrades((v) => !v)}
              className="text-xs font-semibold text-teal-700 hover:text-teal-900 whitespace-nowrap"
            >
              {showAllTrades
                ? 'نمایش ۱۵ معامله اخیر'
                : `نمایش تمام ${result.trades.length} معامله`}
            </button>
          )}
        </div>

        {result.trades.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 space-y-2">
            <Lock className="w-5 h-5 mx-auto text-amber-600" />
            <p className="font-medium text-slate-700">
              در این بازه با فیلتر سخت‌گیرانه فعلی هیچ معامله سهامی مجوز عبور از هر ۴ لایه را نگرفت و سرمایه ۱۰۰٪ در طلا/درآمد ثابت پارک ماند.
            </p>
            <p>
              برای مشاهده معاملات بیشتر روی این بازه، حالت «متعادل (قدرت ۱.۸)» را در بالای صفحه امتحان کنید.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right border-collapse">
              <thead className="bg-slate-50 border-b border-slate-200/80 text-slate-500">
                <tr>
                  <th className="py-2.5 px-3.5 font-semibold">نماد / صنعت</th>
                  <th className="py-2.5 px-3 font-semibold">ورود (تاریخ · قیمت)</th>
                  <th className="py-2.5 px-3 font-semibold">خروج (تاریخ · قیمت)</th>
                  <th className="py-2.5 px-2.5 font-semibold">وزن کلی</th>
                  <th className="py-2.5 px-2.5 font-semibold">نگهداری</th>
                  <th className="py-2.5 px-3 font-semibold">قدرت / CLV ورود</th>
                  <th className="py-2.5 px-3 font-semibold">مانع خروج</th>
                  <th className="py-2.5 px-3.5 font-semibold">بازده خالص</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleTrades.map((tr) => (
                  <tr key={tr.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-3.5">
                      <div className="font-bold text-slate-900">{tr.symbol}</div>
                      <div className="text-[11px] text-slate-500">
                        {INDUSTRY_FA[tr.industry] ?? tr.industry}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums" dir="ltr">
                      <div className="text-slate-800">{tr.entryJDate}</div>
                      <div className="text-[11px] text-slate-500">{fmtNum(tr.entryPriceToman)} ت</div>
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums" dir="ltr">
                      <div className="text-slate-800">{tr.exitJDate}</div>
                      <div className="text-[11px] text-slate-500">{fmtNum(tr.exitPriceToman)} ت</div>
                    </td>
                    <td className="py-2.5 px-2.5 font-mono tabular-nums text-slate-700" dir="ltr">
                      {tr.allocationPct.toFixed(0)}%
                    </td>
                    <td className="py-2.5 px-2.5 font-mono tabular-nums text-slate-700" dir="ltr">
                      {tr.holdingTradingDays} روز
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-slate-700" dir="ltr">
                      {tr.entryBuyerPower.toFixed(2)}x · {tr.entryClv >= 0 ? '+' : ''}
                      {tr.entryClv.toFixed(2)}
                    </td>
                    <td className="py-2.5 px-3 text-slate-700">{tr.exitBarrierLabelFa}</td>
                    <td className="py-2.5 px-3.5 font-mono tabular-nums" dir="ltr">
                      <div
                        className={`font-bold ${
                          tr.netReturnPct >= 0 ? 'text-teal-700' : 'text-rose-700'
                        }`}
                      >
                        {fmtSignedPct(tr.netReturnPct, 2)}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {fmtBillionToman(tr.netPnlToman)}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
