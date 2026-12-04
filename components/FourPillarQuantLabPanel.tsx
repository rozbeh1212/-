'use client';

import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Check,
  Copy,
  Download,
  FileText,
  Layers,
  ShieldCheck,
  Sliders,
} from 'lucide-react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  buildFourPillarQuantSnapshot,
  CODAL_SAMPLE_DISCLOSURES,
  evaluateCodalExportUniverse,
  evaluateMacroRegimeEngine,
  evaluateMicrostructureUniverse,
  evaluatePortfolioScience,
  parseCodalDisclosureText,
} from '@/lib/quant/fourPillarQuantEngine';
import type { TsetmcTickerQuote } from '@/lib/quant/tsetmcService';

export interface FourPillarQuantLabPanelProps {
  liveQuotes?: TsetmcTickerQuote[];
}

type PillarTab = 'microstructure' | 'macro' | 'codal' | 'portfolio';
type MacroSymbol = 'عیار' | 'فملی' | 'فولاد' | 'اهرم';

const PILLAR_TABS: {
  id: PillarTab;
  labelFa: string;
  subFa: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  {
    id: 'microstructure',
    labelFa: '۱. ریزساختار تابلو و هاوکز',
    subFa: '۵ سطح · OFI · VPIN',
    icon: Layers,
  },
  {
    id: 'macro',
    labelFa: '۲. رژیم ماکرو HMM و کالمن',
    subFa: 'بتای پویا دلار · اخزا',
    icon: Activity,
  },
  {
    id: 'codal',
    labelFa: '۳. بنیادی پویا و NLP کدال',
    subFa: 'استخراج خودکار افشا',
    icon: FileText,
  },
  {
    id: 'portfolio',
    labelFa: '۴. پورتفوی HRP، متالیبل و DSR',
    subFa: 'ضدبیش‌برازش · ترمز افت',
    icon: ShieldCheck,
  },
];

const MACRO_SYMBOLS: MacroSymbol[] = ['فملی', 'فولاد', 'عیار', 'اهرم'];

function fmtSigned(val: number, digits = 1, suffix = '%'): string {
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(digits)}${suffix}`;
}

export default function FourPillarQuantLabPanel({
  liveQuotes,
}: FourPillarQuantLabPanelProps) {
  const [activeTab, setActiveTab] = useState<PillarTab>('microstructure');
  const [copiedJson, setCopiedJson] = useState(false);

  // Pillar 1 state
  const [ticketBillionToman, setTicketBillionToman] = useState<number>(2.5);
  const [stressMode, setStressMode] = useState<boolean>(false);
  const [selectedMicroSymbol, setSelectedMicroSymbol] = useState<string>('عیار');

  // Pillar 2 state
  const [macroAsset, setMacroAsset] = useState<MacroSymbol>('فملی');
  const [akhzaYieldPct, setAkhzaYieldPct] = useState<number>(35.0);
  const [fxShockMultiplier, setFxShockMultiplier] = useState<number>(1.0);

  // Pillar 3 state
  const [usdConsensusToman, setUsdConsensusToman] = useState<number>(71_500);
  const [codalRawText, setCodalRawText] = useState<string>(
    CODAL_SAMPLE_DISCLOSURES[0].rawText
  );

  // Pillar 4 state
  const [currentDrawdownPct, setCurrentDrawdownPct] = useState<number>(-4.5);
  const [metaSignalProbPct, setMetaSignalProbPct] = useState<number>(70);
  const [observedSharpe, setObservedSharpe] = useState<number>(2.02);
  const [numBacktestTrials, setNumBacktestTrials] = useState<number>(12);

  // Convert liveQuotes array -> symbol map for Pillar 1
  const liveQuotesMap = useMemo(() => {
    if (!liveQuotes || liveQuotes.length === 0) return undefined;
    const map: Record<string, TsetmcTickerQuote> = {};
    for (const q of liveQuotes) {
      if (q && q.symbol) {
        map[q.symbol] = q;
      }
    }
    return map;
  }, [liveQuotes]);

  // Pillar 1 computations
  const microUniverse = useMemo(
    () => evaluateMicrostructureUniverse(ticketBillionToman, stressMode, liveQuotesMap),
    [ticketBillionToman, stressMode, liveQuotesMap]
  );

  const activeMicro = useMemo(
    () => microUniverse.find((m) => m.symbol === selectedMicroSymbol) ?? microUniverse[0],
    [microUniverse, selectedMicroSymbol]
  );

  const depthChartData = useMemo(
    () =>
      activeMicro.levels.map((lvl) => ({
        level: `L${lvl.level}`,
        bidB: lvl.bidValueBillionToman,
        askB: lvl.askValueBillionToman,
      })),
    [activeMicro]
  );

  // Pillar 2 computations
  const macroAnalysis = useMemo(
    () =>
      evaluateMacroRegimeEngine({
        assetSymbol: macroAsset,
        akhzaYieldPct,
        fxShockMultiplier,
      }),
    [macroAsset, akhzaYieldPct, fxShockMultiplier]
  );

  // Pillar 3 computations
  const codalUniverse = useMemo(
    () => evaluateCodalExportUniverse(usdConsensusToman),
    [usdConsensusToman]
  );

  const parsedDisclosure = useMemo(
    () => parseCodalDisclosureText(codalRawText),
    [codalRawText]
  );

  // Pillar 4 computations
  const portfolioReport = useMemo(
    () =>
      evaluatePortfolioScience({
        currentDrawdownPct,
        metaSignalProb: metaSignalProbPct / 100,
        observedSharpe,
        numBacktestTrials,
      }),
    [currentDrawdownPct, metaSignalProbPct, observedSharpe, numBacktestTrials]
  );

  const hrpChartData = useMemo(() => {
    const shortLabels = ['طلای شمش', 'اخزا', 'بخشی', 'صادراتی', 'زعفران'];
    return portfolioReport.allocations.map((a, idx) => ({
      shortName: shortLabels[idx] ?? a.asset.split(' ')[0],
      fullName: a.asset,
      HRP: a.hrpWeightPct,
      'برابر 1/N': a.equalWeightPct,
      'پس از ترمز افت': a.drawdownAdjustedWeightPct,
    }));
  }, [portfolioReport]);

  // Unified synthesis KPIs
  const haltRiskCount = microUniverse.filter((m) => m.supervisoryHaltRisk).length;
  const topCodalUndervalued = useMemo(() => {
    let best = codalUniverse[0];
    for (const row of codalUniverse) {
      if (row.valuationMarginOfSafetyPct > best.valuationMarginOfSafetyPct) {
        best = row;
      }
    }
    return best;
  }, [codalUniverse]);

  // Unified JSON export payload reflecting exact live parameters
  const buildLiveJsonString = () => {
    const snapshot = buildFourPillarQuantSnapshot({
      ticketBillionToman,
      stressMode,
      liveQuotes: liveQuotesMap,
      macroAsset,
      akhzaYieldPct,
      fxShockMultiplier,
      usdConsensusToman,
      currentDrawdownPct,
      metaSignalProb: metaSignalProbPct / 100,
      observedSharpe,
      numBacktestTrials,
    });
    return JSON.stringify(
      {
        ...snapshot,
        pillar3_codalFundamentals: {
          ...snapshot.pillar3_codalFundamentals,
          activeParsedDisclosure: parsedDisclosure,
        },
      },
      null,
      2
    );
  };

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(buildLiveJsonString());
      setCopiedJson(true);
      window.setTimeout(() => setCopiedJson(false), 2200);
    } catch {
      setCopiedJson(false);
    }
  };

  const handleDownloadJson = () => {
    const content = buildLiveJsonString();
    const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'four_pillar_quant_report.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section
      aria-label="موتور ۴ رکن علم جدید محاسبات بورس ایران"
      data-testid="four-pillar-quant-panel"
      className="scroll-mt-20 bg-white border border-slate-200 rounded-xl p-5 space-y-6"
    >
      {/* Header & JSON Export Controls */}
      <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-100">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-teal-700 shrink-0" />
            <h2 className="text-sm sm:text-base font-bold text-slate-900">
              موتور ۴ رکن علم جدید محاسبات بورس ایران (Microstructure · HMM/Kalman · Codal NLP · HRP/DSR)
            </h2>
          </div>
          <p className="text-xs text-slate-500">
            پیاده‌سازی کامل، علی (Causal) و بومی‌سازی‌شده برای قوانین بورس تهران (TSETMC) و بورس کالا (IME) — بدون نگاه به آینده
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            data-testid="four-pillar-copy-json"
            onClick={handleCopyJson}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
          >
            {copiedJson ? (
              <Check className="w-3.5 h-3.5 text-emerald-600" />
            ) : (
              <Copy className="w-3.5 h-3.5 text-slate-500" />
            )}
            <span>{copiedJson ? 'کپی شد' : 'کپی JSON ۴ رکن'}</span>
          </button>

          <button
            type="button"
            data-testid="four-pillar-download-json"
            onClick={handleDownloadJson}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-xs font-semibold text-white whitespace-nowrap shrink-0 transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>دانلود فایل .json</span>
          </button>
        </div>
      </div>

      {/* Unified 4-Pillar Synthesis KPI Strip (Single Surface Hairline Grid) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x lg:divide-x-reverse divide-slate-200 bg-slate-50/70 rounded-lg border border-slate-100">
        <div className="p-3.5 space-y-1">
          <div className="text-[11px] font-medium text-slate-500">
            رکن ۱ · نقدشوندگی ۵ سطح ({activeMicro.symbol})
          </div>
          <div className="text-base font-bold font-mono tabular-nums text-slate-900">
            <span dir="ltr" className="inline-block">
              {activeMicro.buySlippageBps !== null
                ? `${activeMicro.buySlippageBps.toFixed(1)} bps`
                : 'عمق ناکافی'}
            </span>
          </div>
          <div className="text-[11px] text-slate-600">
            قفل صف ۱۵دقیقه:{' '}
            <span dir="ltr" className="font-mono tabular-nums font-semibold inline-block">
              {activeMicro.queueLockProbPct.toFixed(1)}%
            </span>{' '}
            · هشدار ناظر:{' '}
            <span dir="ltr" className="font-mono tabular-nums font-semibold inline-block">
              {haltRiskCount}/6
            </span>
          </div>
        </div>

        <div className="p-3.5 space-y-1">
          <div className="text-[11px] font-medium text-slate-500">
            رکن ۲ · بتای کالمن ({macroAnalysis.assetSymbol}) و HMM
          </div>
          <div className="text-base font-bold font-mono tabular-nums text-slate-900">
            <span dir="ltr" className="inline-block">
              β={macroAnalysis.currentKalmanBetaUsd.toFixed(2)}
            </span>{' '}
            <span className="text-xs font-normal text-slate-500">
              (OLS:{' '}
              <span dir="ltr" className="inline-block">
                {macroAnalysis.staticOlsBetaUsd.toFixed(2)}
              </span>
              )
            </span>
          </div>
          <div className="text-[11px] text-slate-600">
            احتمال شوک ارزی:{' '}
            <span dir="ltr" className="font-mono tabular-nums font-semibold inline-block">
              {(macroAnalysis.currentPShock * 100).toFixed(1)}%
            </span>
          </div>
        </div>

        <div className="p-3.5 space-y-1">
          <div className="text-[11px] font-medium text-slate-500">
            رکن ۳ · برترین ارزندگی کدال
          </div>
          <div className="text-base font-bold font-mono tabular-nums text-emerald-700">
            {topCodalUndervalued.symbol}{' '}
            <span dir="ltr" className="inline-block">
              {fmtSigned(topCodalUndervalued.valuationMarginOfSafetyPct)}
            </span>
          </div>
          <div className="text-[11px] text-slate-600">
            P/E تحلیلی:{' '}
            <span dir="ltr" className="font-mono tabular-nums font-semibold inline-block">
              {topCodalUndervalued.forwardPe.toFixed(2)}x
            </span>{' '}
            · حس افشا:{' '}
            <span dir="ltr" className="font-mono tabular-nums font-semibold inline-block">
              {fmtSigned(parsedDisclosure.nlpSentimentScore, 0, '')}
            </span>
          </div>
        </div>

        <div className="p-3.5 space-y-1">
          <div className="text-[11px] font-medium text-slate-500">
            رکن ۴ · نوسان HRP و شارپ تورم‌زدایی‌شده (DSR)
          </div>
          <div className="text-base font-bold font-mono tabular-nums text-slate-900">
            <span dir="ltr" className="inline-block">
              σ={portfolioReport.portfolioHrpVolPct.toFixed(1)}%
            </span>{' '}
            <span className="text-xs font-normal text-teal-700">
              (DSR:{' '}
              <span dir="ltr" className="inline-block">
                {portfolioReport.deflatedSharpe.deflatedSharpeProbPct.toFixed(1)}%
              </span>
              )
            </span>
          </div>
          <div className="text-[11px] text-slate-600">
            سقف مجاز پوزیشن:{' '}
            <span dir="ltr" className="font-mono tabular-nums font-semibold inline-block">
              {portfolioReport.metaLabeling.finalAllowedPositionPct.toFixed(1)}%
            </span>
          </div>
        </div>
      </div>

      {/* 4-Pillar Tab Bar */}
      <div
        role="tablist"
        aria-label="انتخاب رکن محاسباتی"
        className="flex items-center gap-1.5 overflow-x-auto pb-1 border-b border-slate-200"
      >
        {PILLAR_TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              data-testid={`four-pillar-tab-${tab.id}`}
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-t-lg border-b-2 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                isActive
                  ? 'border-teal-700 text-teal-900 bg-teal-50/50'
                  : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              <Icon className={`w-3.5 h-3.5 ${isActive ? 'text-teal-700' : 'text-slate-400'}`} />
              <span>{tab.labelFa}</span>
              <span className="hidden xl:inline text-[10px] font-normal text-slate-400">
                ({tab.subFa})
              </span>
            </button>
          );
        })}
      </div>

      {/* ===================================================================== */}
      {/* TAB 1: PILLAR 1 — MICROSTRUCTURE, 5-LEVEL ORDER BOOK, OFI, VPIN, HAWKES */}
      {/* ===================================================================== */}
      {activeTab === 'microstructure' && (
        <div className="space-y-6" data-testid="pillar1-view">
          {/* Controls */}
          <div className="flex flex-wrap items-center justify-between gap-4 bg-slate-50/70 rounded-lg p-3.5">
            <div className="flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-2.5 text-xs text-slate-700">
                <Sliders className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                <span className="font-semibold whitespace-nowrap">اندازه سفارش (میلیارد تومان):</span>
                <input
                  type="range"
                  min={0.5}
                  max={15}
                  step={0.5}
                  value={ticketBillionToman}
                  onChange={(e) => setTicketBillionToman(Number(e.target.value))}
                  aria-label="اندازه سفارش به میلیارد تومان"
                  className="w-32 accent-teal-700"
                />
                <span
                  dir="ltr"
                  className="font-mono tabular-nums font-bold text-slate-900 min-w-[4.5rem] text-left"
                >
                  {ticketBillionToman.toFixed(1)} B
                </span>
              </label>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setStressMode(false)}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                    !stressMode
                      ? 'bg-slate-900 text-white'
                      : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  بازار عادی
                </button>
                <button
                  type="button"
                  onClick={() => setStressMode(true)}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                    stressMode
                      ? 'bg-rose-700 text-white'
                      : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  استرس نقدشوندگی (عمق ۵۸٪)
                </button>
              </div>
            </div>

            <div className="flex items-center gap-1 overflow-x-auto">
              {microUniverse.map((m) => (
                <button
                  key={m.symbol}
                  type="button"
                  onClick={() => setSelectedMicroSymbol(m.symbol)}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                    activeMicro.symbol === m.symbol
                      ? 'bg-teal-700 text-white'
                      : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {m.symbol}
                </button>
              ))}
            </div>
          </div>

          {/* Selected Symbol 5-Level Chart + Diagnostics */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-7 space-y-2 min-w-0">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-slate-900">
                  توزیع عمق ۵ سطح مظنه (میلیارد تومان) — {activeMicro.symbol} ({activeMicro.nameFa})
                </span>
                <span dir="ltr" className="font-mono tabular-nums text-slate-500">
                  Bid {activeMicro.totalBidDepthBillionToman.toFixed(2)}B / Ask{' '}
                  {activeMicro.totalAskDepthBillionToman.toFixed(2)}B
                </span>
              </div>
              <div dir="ltr" className="w-full h-[260px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={depthChartData} margin={{ top: 10, right: 12, left: 0, bottom: 5 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="level" tick={{ fontSize: 11, fill: '#475569' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#475569' }} unit="B" />
                    <Tooltip
                      formatter={(val: unknown, name: unknown) => [
                        `${Number(val).toFixed(2)} B Toman`,
                        String(name) === 'bidB' ? 'عمق خرید (Bid)' : 'عمق فروش (Ask)',
                      ]}
                    />
                    <Legend
                      formatter={(value) =>
                        value === 'bidB' ? 'عمق صف خرید (Bid)' : 'عمق صف فروش (Ask)'
                      }
                    />
                    <Bar dataKey="bidB" fill="#0d9488" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="askB" fill="#e11d48" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="lg:col-span-5 divide-y divide-slate-100 border-t lg:border-t-0 lg:border-r border-slate-200 lg:pr-5 space-y-0">
              <div className="pb-3 flex items-center justify-between">
                <span className="text-xs font-bold text-slate-900">
                  عیارسنجی اجرای لحظه‌ای ({activeMicro.symbol})
                </span>
                {activeMicro.supervisoryHaltRisk && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-rose-700">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    ریسک توقف ناظر (+۶٪ iNAV)
                  </span>
                )}
              </div>

              <div className="py-2.5 flex items-center justify-between text-xs">
                <span className="text-slate-600">حباب نسبت به iNAV لحظه‌ای</span>
                <span
                  dir="ltr"
                  className={`font-mono tabular-nums font-bold ${
                    activeMicro.bubblePct >= 6
                      ? 'text-rose-700'
                      : activeMicro.bubblePct < 0
                        ? 'text-emerald-700'
                        : 'text-slate-900'
                  }`}
                >
                  {fmtSigned(activeMicro.bubblePct, 2)}
                </span>
              </div>

              <div className="py-2.5 flex items-center justify-between text-xs">
                <span className="text-slate-600">قیمت موثر خرید (VWAP ۵ سطح)</span>
                <span dir="ltr" className="font-mono tabular-nums font-semibold text-slate-900">
                  {activeMicro.buyVwapToman !== null
                    ? `${activeMicro.buyVwapToman.toLocaleString('en-US')} T (${activeMicro.buySlippageBps?.toFixed(1)} bps)`
                    : 'رد سفارش (عمق ناکافی)'}
                </span>
              </div>

              <div className="py-2.5 flex items-center justify-between text-xs">
                <span className="text-slate-600">قیمت موثر فروش (VWAP ۵ سطح)</span>
                <span dir="ltr" className="font-mono tabular-nums font-semibold text-slate-900">
                  {activeMicro.sellVwapToman !== null
                    ? `${activeMicro.sellVwapToman.toLocaleString('en-US')} T (${activeMicro.sellSlippageBps?.toFixed(1)} bps)`
                    : 'رد سفارش (عمق ناکافی)'}
                </span>
              </div>

              <div className="py-2.5 flex items-center justify-between text-xs">
                <span className="text-slate-600">عدم‌تعادل جریان سفارش ۵ سطح (OFI)</span>
                <span
                  dir="ltr"
                  className={`font-mono tabular-nums font-bold ${
                    activeMicro.ofiNormalized > 0.25
                      ? 'text-emerald-700'
                      : activeMicro.ofiNormalized < -0.25
                        ? 'text-rose-700'
                        : 'text-slate-800'
                  }`}
                >
                  {fmtSigned(activeMicro.ofiNormalized, 3, '')}
                </span>
              </div>

              <div className="py-2.5 flex items-center justify-between text-xs">
                <span className="text-slate-600">سمیت جریان سفارش (BVC VPIN)</span>
                <span dir="ltr" className="font-mono tabular-nums font-semibold text-slate-900">
                  {activeMicro.vpinToxicity.toFixed(3)}
                </span>
              </div>

              <div className="py-2.5 flex items-center justify-between text-xs">
                <span className="text-slate-600">شدت سرایت هاوکز (λt / نسبت شاخه n)</span>
                <span dir="ltr" className="font-mono tabular-nums font-semibold text-slate-900">
                  λ={activeMicro.hawkesIntensity.toFixed(2)} · n={activeMicro.hawkesBranchingRatio.toFixed(2)}
                </span>
              </div>

              <div className="pt-3 text-xs">
                <div className="font-semibold text-slate-800">{activeMicro.queueDirection}</div>
                <div className="text-slate-600 mt-0.5">{activeMicro.executionVerdictFa}</div>
              </div>
            </div>
          </div>

          {/* 6-Symbol Microstructure Comparison Table */}
          <div className="overflow-x-auto border-t border-slate-200 pt-4">
            <table className="w-full text-xs text-right border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 px-2 font-semibold">نماد</th>
                  <th className="py-2 px-2 font-semibold">گروه</th>
                  <th className="py-2 px-2 font-semibold">حباب iNAV</th>
                  <th className="py-2 px-2 font-semibold">لغزش خرید</th>
                  <th className="py-2 px-2 font-semibold">OFI</th>
                  <th className="py-2 px-2 font-semibold">VPIN</th>
                  <th className="py-2 px-2 font-semibold">احتمال قفل صف</th>
                  <th className="py-2 px-2 font-semibold">حکم اجرایی</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {microUniverse.map((row) => (
                  <tr
                    key={row.symbol}
                    onClick={() => setSelectedMicroSymbol(row.symbol)}
                    className={`cursor-pointer transition-colors ${
                      row.symbol === activeMicro.symbol ? 'bg-teal-50/50' : 'hover:bg-slate-50'
                    }`}
                  >
                    <td className="py-2.5 px-2 font-bold text-slate-900">{row.symbol}</td>
                    <td className="py-2.5 px-2 text-slate-600">{row.assetGroup}</td>
                    <td className="py-2.5 px-2 font-mono tabular-nums">
                      <span
                        dir="ltr"
                        className={`inline-block font-semibold ${
                          row.supervisoryHaltRisk
                            ? 'text-rose-700'
                            : row.bubblePct < 0
                              ? 'text-emerald-700'
                              : 'text-slate-800'
                        }`}
                      >
                        {fmtSigned(row.bubblePct, 2)}
                      </span>
                    </td>
                    <td className="py-2.5 px-2 font-mono tabular-nums">
                      <span dir="ltr" className="inline-block">
                        {row.buySlippageBps !== null ? `${row.buySlippageBps.toFixed(1)} bps` : 'عمق ناکافی'}
                      </span>
                    </td>
                    <td className="py-2.5 px-2 font-mono tabular-nums">
                      <span dir="ltr" className="inline-block">
                        {fmtSigned(row.ofiNormalized, 2, '')}
                      </span>
                    </td>
                    <td className="py-2.5 px-2 font-mono tabular-nums">
                      <span dir="ltr" className="inline-block">
                        {row.vpinToxicity.toFixed(2)}
                      </span>
                    </td>
                    <td className="py-2.5 px-2 font-mono tabular-nums">
                      <span
                        dir="ltr"
                        className={`inline-block font-semibold ${
                          row.queueLockProbPct >= 55 ? 'text-rose-700' : 'text-slate-800'
                        }`}
                      >
                        {row.queueLockProbPct.toFixed(1)}%
                      </span>
                    </td>
                    <td className="py-2.5 px-2 text-slate-700">{row.executionVerdictFa}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: PILLAR 2 — CAUSAL HAMILTON HMM & ADAPTIVE KALMAN DYNAMIC BETA  */}
      {/* ===================================================================== */}
      {activeTab === 'macro' && (
        <div className="space-y-6" data-testid="pillar2-view">
          {/* Macro Controls */}
          <div className="flex flex-wrap items-center justify-between gap-4 bg-slate-50/70 rounded-lg p-3.5">
            <div className="flex items-center gap-1.5">
              {MACRO_SYMBOLS.map((sym) => (
                <button
                  key={sym}
                  type="button"
                  onClick={() => setMacroAsset(sym)}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                    macroAsset === sym
                      ? 'bg-teal-700 text-white'
                      : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {sym}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-2 text-xs text-slate-700">
                <span className="font-semibold whitespace-nowrap">نرخ بازده اخزا:</span>
                <input
                  type="range"
                  min={25}
                  max={45}
                  step={0.5}
                  value={akhzaYieldPct}
                  onChange={(e) => setAkhzaYieldPct(Number(e.target.value))}
                  aria-label="نرخ بازده اخزا"
                  className="w-28 accent-teal-700"
                />
                <span dir="ltr" className="font-mono tabular-nums font-bold text-slate-900 min-w-[3.5rem]">
                  {akhzaYieldPct.toFixed(1)}%
                </span>
              </label>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setFxShockMultiplier(1.0)}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                    fxShockMultiplier === 1.0
                      ? 'bg-slate-900 text-white'
                      : 'bg-white border border-slate-200 text-slate-600'
                  }`}
                >
                  تلاطم عادی (1.0x)
                </button>
                <button
                  type="button"
                  onClick={() => setFxShockMultiplier(1.45)}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                    fxShockMultiplier > 1.0
                      ? 'bg-rose-700 text-white'
                      : 'bg-white border border-slate-200 text-slate-600'
                  }`}
                >
                  شوک ارزی شدید (1.45x)
                </button>
              </div>
            </div>
          </div>

          {/* Two Side-by-Side Recharts Charts */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="space-y-2 min-w-0">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-slate-900">
                  بتای پویای دلاری (فیلتر کالمن) در مقابل OLS ایستا — {macroAnalysis.assetSymbol}
                </span>
                <span dir="ltr" className="font-mono tabular-nums text-teal-800 font-semibold">
                  Δ={macroAnalysis.betaAdaptationGainPct.toFixed(1)}%
                </span>
              </div>
              <div dir="ltr" className="w-full h-[260px]">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={macroAnalysis.series}
                    margin={{ top: 10, right: 12, left: 0, bottom: 5 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="day" tick={{ fontSize: 11, fill: '#475569' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#475569' }} domain={['auto', 'auto']} />
                    <Tooltip
                      formatter={(val: unknown, name: unknown) => [
                        Number(val).toFixed(3),
                        String(name) === 'kalmanBetaUsd' ? 'بتای کالمن (پویا)' : 'بتای OLS ایستا',
                      ]}
                    />
                    <Legend
                      formatter={(v) =>
                        v === 'kalmanBetaUsd' ? 'بتای پویا (Kalman)' : 'بتای ایستا (OLS)'
                      }
                    />
                    <Line
                      type="monotone"
                      dataKey="kalmanBetaUsd"
                      stroke="#0f766e"
                      strokeWidth={2.2}
                      dot={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="staticOlsBetaUsd"
                      stroke="#94a3b8"
                      strokeWidth={1.6}
                      strokeDasharray="5 5"
                      dot={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="space-y-2 min-w-0">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-slate-900">
                  احتمال رژیم شوک ارزی (Hamilton HMM) و امتیاز نقطه شکست بیزی
                </span>
                <span className="text-slate-600">{macroAnalysis.currentRegime}</span>
              </div>
              <div dir="ltr" className="w-full h-[260px]">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={macroAnalysis.series}
                    margin={{ top: 10, right: 12, left: 0, bottom: 5 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="day" tick={{ fontSize: 11, fill: '#475569' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#475569' }} domain={[0, 1]} />
                    <Tooltip
                      formatter={(val: unknown, name: unknown) => [
                        `${(Number(val) * 100).toFixed(1)}%`,
                        String(name) === 'pShockHmm'
                          ? 'احتمال شوک HMM'
                          : 'امتیاز تغییر رژیم بیزی',
                      ]}
                    />
                    <Legend
                      formatter={(v) =>
                        v === 'pShockHmm' ? 'احتمال شوک HMM' : 'نقطه شکست بیزی'
                      }
                    />
                    <ReferenceLine y={0.5} stroke="#64748b" strokeDasharray="4 4" />
                    <Area
                      type="monotone"
                      dataKey="pShockHmm"
                      fill="#fda4af"
                      fillOpacity={0.45}
                      stroke="#be123c"
                      strokeWidth={2}
                    />
                    <Line
                      type="monotone"
                      dataKey="changepointScore"
                      stroke="#1d4ed8"
                      strokeWidth={1.6}
                      dot={false}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Live HMM Dynamic Weight Vector */}
          <div className="border-t border-slate-200 pt-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-bold text-slate-900">
                بردار وزن پویای سیگنال‌ها بر اساس احتمال پسین HMM ({macroAnalysis.assetNameFa})
              </span>
              <span className="text-slate-500">
                سهم روزهای شوک:{' '}
                <span dir="ltr" className="font-mono tabular-nums font-semibold text-slate-800 inline-block">
                  {macroAnalysis.shockDaysPct.toFixed(1)}%
                </span>{' '}
                · شکاف دلار آزاد/نیما:{' '}
                <span dir="ltr" className="font-mono tabular-nums font-semibold text-slate-800 inline-block">
                  {macroAnalysis.currentFxGapPct.toFixed(1)}%
                </span>
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-slate-200 bg-slate-50/70 rounded-lg border border-slate-100">
              {[
                { label: 'Z-Score حباب', val: macroAnalysis.hmmDynamicWeights.bubbleZScore },
                { label: 'عمق و OFI تابلو', val: macroAnalysis.hmmDynamicWeights.orderBookOfi },
                { label: 'نیمه‌عمر OU و توقف', val: macroAnalysis.hmmDynamicWeights.ouHalfLifeSafety },
                { label: 'برابری ماکرو GSR', val: macroAnalysis.hmmDynamicWeights.macroGsrParity },
                { label: 'ترمز جریان سمی ارز', val: macroAnalysis.hmmDynamicWeights.fxToxicFlowBrake },
              ].map((item) => (
                <div key={item.label} className="p-3 space-y-1">
                  <div className="text-[11px] text-slate-500">{item.label}</div>
                  <div dir="ltr" className="text-sm font-bold font-mono tabular-nums text-slate-900">
                    {(item.val * 100).toFixed(1)}%
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: PILLAR 3 — CODAL DYNAMIC FUNDAMENTALS & PERSIAN NLP EXTRACTOR  */}
      {/* ===================================================================== */}
      {activeTab === 'codal' && (
        <div className="space-y-6" data-testid="pillar3-view">
          {/* Consensus USD Slider */}
          <div className="flex flex-wrap items-center justify-between gap-4 bg-slate-50/70 rounded-lg p-3.5">
            <label className="flex items-center gap-3 text-xs text-slate-700">
              <span className="font-semibold whitespace-nowrap">
                نرخ دلار توافقی/اجماع تحلیل بنیادی (تومان):
              </span>
              <input
                type="range"
                min={60_000}
                max={95_000}
                step={500}
                value={usdConsensusToman}
                onChange={(e) => setUsdConsensusToman(Number(e.target.value))}
                aria-label="نرخ دلار اجماع تحلیل بنیادی"
                className="w-40 accent-teal-700"
              />
              <span dir="ltr" className="font-mono tabular-nums font-bold text-slate-900">
                {usdConsensusToman.toLocaleString('en-US')} T
              </span>
            </label>
            <div className="text-xs text-slate-500">
              به‌روزرسانی آنی EPS تحلیلی، P/E آینده‌نگر و حاشیه امنیت ۵ لیدر صادراتی بورس
            </div>
          </div>

          {/* 5-Symbol Export Leaders Fundamental Valuation Table */}
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 px-2 font-semibold">نماد</th>
                  <th className="py-2 px-2 font-semibold">نوع گزارش کدال</th>
                  <th className="py-2 px-2 font-semibold">فروش ماهانه</th>
                  <th className="py-2 px-2 font-semibold">سورپرایز فروش</th>
                  <th className="py-2 px-2 font-semibold">حاشیه ناخالص</th>
                  <th className="py-2 px-2 font-semibold">Forward P/E</th>
                  <th className="py-2 px-2 font-semibold">ارزش ذاتی</th>
                  <th className="py-2 px-2 font-semibold">حاشیه امنیت</th>
                  <th className="py-2 px-2 font-semibold">حکم بنیادی</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {codalUniverse.map((row) => (
                  <tr key={row.symbol} className="hover:bg-slate-50">
                    <td className="py-2.5 px-2">
                      <div className="font-bold text-slate-900">{row.symbol}</div>
                      <div className="text-[11px] text-slate-500">{row.companyFa}</div>
                    </td>
                    <td className="py-2.5 px-2 text-slate-700">{row.disclosureType}</td>
                    <td className="py-2.5 px-2 font-mono tabular-nums">
                      <span dir="ltr" className="inline-block">
                        {row.monthlyRevenueBillionToman.toLocaleString('en-US')} B
                      </span>
                    </td>
                    <td className="py-2.5 px-2 font-mono tabular-nums">
                      <span
                        dir="ltr"
                        className={`inline-block font-semibold ${
                          row.revenueSurprisePct >= 0 ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {fmtSigned(row.revenueSurprisePct)}
                      </span>
                    </td>
                    <td className="py-2.5 px-2 font-mono tabular-nums">
                      <span dir="ltr" className="inline-block">
                        {row.grossMarginPct.toFixed(1)}%
                      </span>
                    </td>
                    <td className="py-2.5 px-2 font-mono tabular-nums">
                      <span dir="ltr" className="inline-block font-semibold text-slate-900">
                        {row.forwardPe.toFixed(2)}x
                      </span>
                    </td>
                    <td className="py-2.5 px-2 font-mono tabular-nums">
                      <span dir="ltr" className="inline-block">
                        {row.intrinsicValueToman.toLocaleString('en-US')} T
                      </span>
                    </td>
                    <td className="py-2.5 px-2 font-mono tabular-nums">
                      <span
                        dir="ltr"
                        className={`inline-block font-bold ${
                          row.valuationMarginOfSafetyPct >= 10
                            ? 'text-emerald-700'
                            : row.valuationMarginOfSafetyPct < 0
                              ? 'text-rose-700'
                              : 'text-slate-800'
                        }`}
                      >
                        {fmtSigned(row.valuationMarginOfSafetyPct)}
                      </span>
                    </td>
                    <td className="py-2.5 px-2 text-slate-700">{row.fundamentalVerdictFa}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Interactive Persian Codal NLP Disclosure Analyzer */}
          <div className="border-t border-slate-200 pt-5 grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-6 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-bold text-slate-900">
                  استخراج‌گر هوشمند متن افشای کدال (Persian Financial NLP محلی)
                </h3>
                <div className="flex flex-wrap items-center gap-1.5">
                  {CODAL_SAMPLE_DISCLOSURES.map((sample) => (
                    <button
                      key={sample.id}
                      type="button"
                      data-testid={`codal-sample-${sample.id}`}
                      onClick={() => setCodalRawText(sample.rawText)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                        codalRawText === sample.rawText
                          ? 'bg-teal-700 text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      نمونه {sample.symbol}
                    </button>
                  ))}
                </div>
              </div>

              <textarea
                data-testid="codal-nlp-textarea"
                rows={5}
                value={codalRawText}
                onChange={(e) => setCodalRawText(e.target.value)}
                placeholder="متن گزارش فعالیت ماهانه یا افشای الف/ب کدال را اینجا قرار دهید..."
                className="w-full rounded-lg border border-slate-200 p-3 text-xs leading-6 text-slate-800 focus:outline-none focus:border-teal-600"
              />
            </div>

            <div className="lg:col-span-6 divide-y divide-slate-100 bg-slate-50/70 rounded-lg border border-slate-100 p-4">
              <div className="pb-2.5 flex items-center justify-between text-xs">
                <span className="font-bold text-slate-900">
                  خروجی ساخت‌یافته کدال — {parsedDisclosure.detectedSymbol} ({parsedDisclosure.disclosureType})
                </span>
                <span
                  dir="ltr"
                  className={`font-mono tabular-nums font-bold ${
                    parsedDisclosure.nlpSentimentScore >= 20
                      ? 'text-emerald-700'
                      : parsedDisclosure.nlpSentimentScore <= -15
                        ? 'text-rose-700'
                        : 'text-slate-700'
                  }`}
                >
                  Score: {fmtSigned(parsedDisclosure.nlpSentimentScore, 0, '')}
                </span>
              </div>

              <div className="py-2.5 grid grid-cols-2 gap-3 text-xs">
                <div>
                  <span className="text-slate-500">فروش ماهانه استخراج‌شده: </span>
                  <span dir="ltr" className="font-mono tabular-nums font-semibold text-slate-900 inline-block">
                    {parsedDisclosure.extractedMonthlyRevenueBillionToman !== null
                      ? `${parsedDisclosure.extractedMonthlyRevenueBillionToman.toLocaleString('en-US')} B`
                      : '—'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">حاشیه سود ناخالص: </span>
                  <span dir="ltr" className="font-mono tabular-nums font-semibold text-slate-900 inline-block">
                    {parsedDisclosure.extractedGrossMarginPct !== null
                      ? `${parsedDisclosure.extractedGrossMarginPct}%`
                      : '—'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">رشد نرخ/درآمد: </span>
                  <span dir="ltr" className="font-mono tabular-nums font-semibold text-slate-900 inline-block">
                    {parsedDisclosure.extractedSalePriceGrowthPct !== null
                      ? `+${parsedDisclosure.extractedSalePriceGrowthPct}%`
                      : '—'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">نرخ دلار تسعیر: </span>
                  <span dir="ltr" className="font-mono tabular-nums font-semibold text-slate-900 inline-block">
                    {parsedDisclosure.extractedUsdRateToman !== null
                      ? `${parsedDisclosure.extractedUsdRateToman.toLocaleString('en-US')} T`
                      : '—'}
                  </span>
                </div>
              </div>

              <div className="py-2.5 space-y-1.5 text-xs">
                <div>
                  <span className="font-semibold text-emerald-800">کاتالیزورهای مثبت: </span>
                  <span className="text-slate-700">
                    {parsedDisclosure.positiveTriggers.length > 0
                      ? parsedDisclosure.positiveTriggers.join(' · ')
                      : 'موردی یافت نشد'}
                  </span>
                </div>
                <div>
                  <span className="font-semibold text-rose-800">پرچم‌های ریسک: </span>
                  <span className="text-slate-700">
                    {parsedDisclosure.riskFlags.length > 0
                      ? parsedDisclosure.riskFlags.join(' · ')
                      : 'بدون ریسک عملیاتی صریح'}
                  </span>
                </div>
              </div>

              <div className="pt-2.5 flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-800">
                  {parsedDisclosure.actionableSummaryFa}
                </span>
                <span dir="ltr" className="font-mono tabular-nums text-slate-600 shrink-0">
                  FV Δ {fmtSigned(parsedDisclosure.estimatedFairValueImpactPct)}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 4: PILLAR 4 — HRP, META-LABELING BET SIZING, DSR & DRAWDOWN BRAKE */}
      {/* ===================================================================== */}
      {activeTab === 'portfolio' && (
        <div className="space-y-6" data-testid="pillar4-view">
          {/* Interactive Controls */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 bg-slate-50/70 rounded-lg p-3.5 text-xs">
            <label className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-700">افت فعلی سبد (Drawdown)</span>
                <span dir="ltr" className="font-mono tabular-nums font-bold text-slate-900">
                  {currentDrawdownPct.toFixed(1)}%
                </span>
              </div>
              <input
                type="range"
                data-testid="pillar4-dd-slider"
                min={-18}
                max={0}
                step={0.5}
                value={currentDrawdownPct}
                onChange={(e) => setCurrentDrawdownPct(Number(e.target.value))}
                className="w-full accent-rose-700"
              />
            </label>

            <label className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-700">احتمال موفقیت متا-مدل (p)</span>
                <span dir="ltr" className="font-mono tabular-nums font-bold text-slate-900">
                  {metaSignalProbPct}%
                </span>
              </div>
              <input
                type="range"
                min={55}
                max={88}
                step={1}
                value={metaSignalProbPct}
                onChange={(e) => setMetaSignalProbPct(Number(e.target.value))}
                className="w-full accent-teal-700"
              />
            </label>

            <label className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-700">نسبت شارپ مشاهده‌شده</span>
                <span dir="ltr" className="font-mono tabular-nums font-bold text-slate-900">
                  {observedSharpe.toFixed(2)}
                </span>
              </div>
              <input
                type="range"
                min={0.8}
                max={3.0}
                step={0.05}
                value={observedSharpe}
                onChange={(e) => setObservedSharpe(Number(e.target.value))}
                className="w-full accent-teal-700"
              />
            </label>

            <label className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-700">تعداد آزمون بک‌تست (N)</span>
                <span dir="ltr" className="font-mono tabular-nums font-bold text-slate-900">
                  {numBacktestTrials}
                </span>
              </div>
              <input
                type="range"
                min={1}
                max={200}
                step={1}
                value={numBacktestTrials}
                onChange={(e) => setNumBacktestTrials(Number(e.target.value))}
                className="w-full accent-slate-800"
              />
            </label>
          </div>

          {/* HRP Grouped Bar Chart + Table */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-6 space-y-2 min-w-0">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-slate-900">
                  مقایسه تخصیص وزن HRP در برابر وزن برابر (1/N) و پس از ترمز افت V31.4
                </span>
                <span dir="ltr" className="font-mono tabular-nums text-teal-800 font-semibold">
                  DR={portfolioReport.diversificationRatio.toFixed(2)}x
                </span>
              </div>
              <div dir="ltr" className="w-full h-[270px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={hrpChartData} margin={{ top: 10, right: 12, left: 0, bottom: 5 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="shortName" tick={{ fontSize: 11, fill: '#475569' }} />
                    <YAxis tick={{ fontSize: 11, fill: '#475569' }} unit="%" />
                    <Tooltip formatter={(val: unknown) => [`${Number(val).toFixed(1)}%`]} />
                    <Legend />
                    <Bar dataKey="HRP" fill="#0f766e" radius={[3, 3, 0, 0]} />
                    <Bar dataKey="برابر 1/N" fill="#94a3b8" radius={[3, 3, 0, 0]} />
                    <Bar dataKey="پس از ترمز افت" fill="#1d4ed8" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="lg:col-span-6 overflow-x-auto">
              <table className="w-full text-xs text-right border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 px-2 font-semibold">باکت / دارایی</th>
                    <th className="py-2 px-2 font-semibold">نوسان سالانه</th>
                    <th className="py-2 px-2 font-semibold">وزن HRP</th>
                    <th className="py-2 px-2 font-semibold">MVO ساده</th>
                    <th className="py-2 px-2 font-semibold">پس از ترمز</th>
                    <th className="py-2 px-2 font-semibold">سهم ریسک</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {portfolioReport.allocations.map((row) => (
                    <tr key={row.asset} className="hover:bg-slate-50">
                      <td className="py-2.5 px-2">
                        <div className="font-bold text-slate-900">{row.asset}</div>
                        <div className="text-[11px] text-slate-500">{row.bucketFa}</div>
                      </td>
                      <td className="py-2.5 px-2 font-mono tabular-nums">
                        <span dir="ltr" className="inline-block">{row.annualVolPct.toFixed(1)}%</span>
                      </td>
                      <td className="py-2.5 px-2 font-mono tabular-nums font-bold text-teal-800">
                        <span dir="ltr" className="inline-block">{row.hrpWeightPct.toFixed(1)}%</span>
                      </td>
                      <td className="py-2.5 px-2 font-mono tabular-nums text-slate-500">
                        <span dir="ltr" className="inline-block">{row.markowitzNaivePct.toFixed(1)}%</span>
                      </td>
                      <td className="py-2.5 px-2 font-mono tabular-nums font-bold text-blue-800">
                        <span dir="ltr" className="inline-block">
                          {row.drawdownAdjustedWeightPct.toFixed(1)}%
                        </span>
                      </td>
                      <td className="py-2.5 px-2 font-mono tabular-nums text-slate-700">
                        <span dir="ltr" className="inline-block">{row.riskContributionPct.toFixed(1)}%</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Bottom 2-Column Anti-Overfitting DSR & V31.4 Drawdown Brake Synthesis */}
          <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x lg:divide-x-reverse divide-slate-200 border-t border-slate-200 pt-4">
            <div className="pb-4 lg:pb-0 lg:pl-5 space-y-2 text-xs">
              <div className="font-bold text-slate-900">
                آزمون ضدبیش‌برازش Bailey & López de Prado (Deflated Sharpe Ratio)
              </div>
              <div className="grid grid-cols-3 gap-2 font-mono tabular-nums">
                <div>
                  <div className="text-[11px] text-slate-500 font-sans">شارپ مشاهده</div>
                  <div dir="ltr" className="text-sm font-bold text-slate-900">
                    {portfolioReport.deflatedSharpe.observedSharpe.toFixed(2)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500 font-sans">حد شانس N آزمون</div>
                  <div dir="ltr" className="text-sm font-bold text-slate-700">
                    {portfolioReport.deflatedSharpe.expectedMaxSharpeNull.toFixed(2)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500 font-sans">احتمال اصالت (DSR)</div>
                  <div
                    dir="ltr"
                    className={`text-sm font-bold ${
                      portfolioReport.deflatedSharpe.isStatisticallyGenuine
                        ? 'text-emerald-700'
                        : 'text-rose-700'
                    }`}
                  >
                    {portfolioReport.deflatedSharpe.deflatedSharpeProbPct.toFixed(1)}%
                  </div>
                </div>
              </div>
              <div className="text-slate-700">{portfolioReport.deflatedSharpe.verdictFa}</div>
            </div>

            <div className="pt-4 lg:pt-0 lg:pr-5 space-y-2 text-xs">
              <div className="font-bold text-slate-900">
                متا-لیبلینگ (Bet Sizing) + ترمز دومرحله‌ای افت V31.4
              </div>
              <div className="grid grid-cols-3 gap-2 font-mono tabular-nums">
                <div>
                  <div className="text-[11px] text-slate-500 font-sans">ضریب بتا-سایز</div>
                  <div dir="ltr" className="text-sm font-bold text-slate-900">
                    {portfolioReport.metaLabeling.betSizeMultiplier.toFixed(3)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500 font-sans">نیم‌کلی (Half-Kelly)</div>
                  <div dir="ltr" className="text-sm font-bold text-slate-700">
                    {portfolioReport.metaLabeling.halfKellyFractionPct.toFixed(1)}%
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500 font-sans">سقف مجاز نهایی</div>
                  <div
                    dir="ltr"
                    className={`text-sm font-bold ${
                      portfolioReport.metaLabeling.drawdownMultiplier === 0
                        ? 'text-rose-700'
                        : 'text-teal-800'
                    }`}
                  >
                    {portfolioReport.metaLabeling.finalAllowedPositionPct.toFixed(1)}%
                  </div>
                </div>
              </div>
              <div className="text-slate-700">
                وضعیت ترمز: <span className="font-semibold">{portfolioReport.metaLabeling.drawdownBrakeStage}</span>{' '}
                · نوسان سبد HRP:{' '}
                <span dir="ltr" className="font-mono tabular-nums font-semibold inline-block">
                  {portfolioReport.portfolioHrpVolPct.toFixed(2)}%
                </span>{' '}
                در برابر وزن برابر{' '}
                <span dir="ltr" className="font-mono tabular-nums inline-block">
                  {portfolioReport.portfolioEqualVolPct.toFixed(2)}%
                </span>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
