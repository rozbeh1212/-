'use client';

import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeftRight,
  Calculator,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Copy,
  Download,
  FlaskConical,
  GitBranch,
  Layers,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Trash2,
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
import type { PrecomputedMarket } from '@/lib/quant/backtestEngine';
import {
  analyzeIranOptionLoopholes,
  analyzeMeanRevertingSpreads,
  analyzeRightIssueArbitrage,
  buildQuantLoopholeDiagnostics,
  computeCausalRealizedVol,
  IRAN_VERIFIED_MARKET_CONSTANTS,
  IranFeeSchedule,
  IranOptionQuoteInput,
  QuantLoopholeDiagnosticsBundle,
} from '@/lib/quant/iranQuantMath';
import type { TsetmcTickerQuote } from '@/lib/quant/tsetmcService';
import type { VaultState } from '@/lib/quant/types';

export interface IranQuantLoopholeLabProps {
  ctx: PrecomputedMarket;
  vault: VaultState;
  liveQuotes?: TsetmcTickerQuote[];
  diagnostics?: QuantLoopholeDiagnosticsBundle;
  onGoToDataTab?: () => void;
}

interface EditableOptionRow {
  id: string;
  callSymbol: string;
  strike: string;
  callBid: string;
  callAsk: string;
  putBid: string;
  putAsk: string;
  openInterest: string;
  volume: string;
}

type AccordionKey = 'ou_silver' | 'options' | 'rights' | 'advanced_math';

function buildScaledOptionRows(symbol: string, spotToman: number): EditableOptionRow[] {
  const s = Number.isFinite(spotToman) && spotToman > 50 ? spotToman : 2820;
  const roundStep = s >= 5000 ? 100 : s >= 1000 ? 50 : 10;
  const snap = (v: number) => Math.max(roundStep, Math.round(v / roundStep) * roundStep);
  const k1 = snap(s * 1.0);
  const k2 = snap(s * 1.07);
  const k3 = snap(s * 1.14);
  return [
    {
      id: 'row-1',
      callSymbol: `ض${symbol.slice(0, 3)}-${k1}`,
      strike: String(k1),
      callBid: String(Math.max(5, Math.round(s * 0.125))),
      callAsk: String(Math.max(6, Math.round(s * 0.132))),
      putBid: String(Math.max(5, Math.round(s * 0.068))),
      putAsk: String(Math.max(6, Math.round(s * 0.074))),
      openInterest: '14200',
      volume: '2340',
    },
    {
      id: 'row-2',
      callSymbol: `ض${symbol.slice(0, 3)}-${k2}`,
      strike: String(k2),
      callBid: String(Math.max(5, Math.round(s * 0.095))),
      callAsk: String(Math.max(6, Math.round(s * 0.102))),
      putBid: String(Math.max(5, Math.round(s * 0.105))),
      putAsk: String(Math.max(6, Math.round(s * 0.112))),
      openInterest: '9800',
      volume: '1480',
    },
    {
      id: 'row-3',
      callSymbol: `ض${symbol.slice(0, 3)}-${k3}`,
      strike: String(k3),
      callBid: String(Math.max(5, Math.round(s * 0.072))),
      callAsk: String(Math.max(6, Math.round(s * 0.078))),
      putBid: String(Math.max(5, Math.round(s * 0.145))),
      putAsk: String(Math.max(6, Math.round(s * 0.153))),
      openInterest: '7600',
      volume: '1120',
    },
  ];
}

function fmtSigned(val: number | null | undefined, digits = 2, suffix = '%'): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(digits)}${suffix}`;
}

function parseNumericSeries(raw: string): number[] {
  return raw
    .split(/[\s,;،\n\r]+/)
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n));
}

function levyCellBg(score: number): string {
  if (score >= 45) return 'bg-emerald-600 text-white';
  if (score >= 20) return 'bg-emerald-100 text-emerald-950';
  if (score > 5) return 'bg-emerald-50 text-emerald-800';
  if (score <= -45) return 'bg-rose-600 text-white';
  if (score <= -20) return 'bg-rose-100 text-rose-950';
  if (score < -5) return 'bg-rose-50 text-rose-800';
  return 'bg-slate-50 text-slate-600';
}

function lookupRealMarketSpotAndHv(
  symbol: string,
  ctx: PrecomputedMarket,
  liveQuotes?: TsetmcTickerQuote[]
): { spotToman: number | null; hv60Pct: number | null; sourceLabelFa: string } {
  const cleanSym = symbol.trim();
  const liveMatch = liveQuotes?.find((q) => q.symbol === cleanSym);
  const bars = ctx.datasets[cleanSym];

  let spotToman: number | null = null;
  let sourceLabelFa = 'ورودی دستی';

  if (liveMatch && liveMatch.lastPriceToman > 0) {
    spotToman = Math.round(liveMatch.lastPriceToman);
    sourceLabelFa = 'همگام با قیمت زنده TSETMC';
  } else if (bars && bars.length > 0) {
    const last = bars[bars.length - 1];
    const px = last.adjFinal || last.close;
    if (px > 0) {
      spotToman = Math.round(px);
      sourceLabelFa = `همگام با دیتای واقعی CSV (${last.jDate})`;
    }
  }

  let hv60Pct: number | null = null;
  if (bars && bars.length >= 15) {
    const hv = computeCausalRealizedVol(
      bars.map((b) => b.adjFinal || b.close),
      60
    );
    if (hv !== null && Number.isFinite(hv)) {
      hv60Pct = Number((hv * 100).toFixed(1));
    }
  }

  return { spotToman, hv60Pct, sourceLabelFa };
}

export default function IranQuantLoopholeLab({
  ctx,
  vault,
  liveQuotes,
  diagnostics: externalDiagnostics,
  onGoToDataTab,
}: IranQuantLoopholeLabProps) {
  // Collapsible 4-Card Accordion state (Cards 1 & 2 open by default; Cards 3 & 4 collapsed by default)
  const [openCards, setOpenCards] = useState<Record<AccordionKey, boolean>>({
    ou_silver: true,
    options: true,
    rights: false,
    advanced_math: false,
  });

  const toggleCard = (key: AccordionKey) => {
    setOpenCards((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  // Use external precomputed diagnostics if passed, else compute strictly causally from real ctx
  const diagnostics = useMemo(
    () => externalDiagnostics ?? buildQuantLoopholeDiagnostics(ctx, vault),
    [externalDiagnostics, ctx, vault]
  );

  // Determine preferred real underlying symbol from uploaded datasets for Option Scanner
  const preferredOptSymbol = useMemo(() => {
    for (const candidate of ['اهرم', 'فولاد', 'فملی', 'شپنا', 'شتاب', 'عیار']) {
      if ((ctx.datasets[candidate]?.length ?? 0) > 0) return candidate;
    }
    return 'اهرم';
  }, [ctx.datasets]);

  const preferredRightMainSymbol = useMemo(() => {
    for (const candidate of ['فولاد', 'فملی', 'شپنا', 'نوری', 'شپدیس']) {
      if ((ctx.datasets[candidate]?.length ?? 0) > 0) return candidate;
    }
    return 'فولاد';
  }, [ctx.datasets]);

  // ---- Card 1: Gold & Silver Arbitrage (OU + GSR) State ----
  const [ouMode, setOuMode] = useState<
    'BULLION_GOLD_PAIR' | 'SILVER_ETF_PAIR' | 'LEVERAGED_ETF_NAV'
  >('BULLION_GOLD_PAIR');
  const [ouSymbolA, setOuSymbolA] = useState<string>('عیار');
  const [ouSymbolB, setOuSymbolB] = useState<string>('کهربا');
  const [ouWindow, setOuWindow] = useState<number>(90);
  const [ouManualSpreadText, setOuManualSpreadText] = useState<string>('');

  // ---- Card 2: Options Arbitrage & Covered Call State (Pure Derived Auto-Sync + User Overrides) ----
  const [optSymbol, setOptSymbol] = useState<string>(preferredOptSymbol);
  const [optSpotOverride, setOptSpotOverride] = useState<string | null>(null);
  const [optUnit, setOptUnit] = useState<'TOMAN' | 'RIAL'>('TOMAN');
  const [optAkhzaOverride, setOptAkhzaOverride] = useState<string | null>(null);
  const [optDte, setOptDte] = useState<string>('60');
  const [optDividend, setOptDividend] = useState<string>('0');
  const [optHv60Override, setOptHv60Override] = useState<string | null>(null);
  const [showFeeSettings, setShowFeeSettings] = useState<boolean>(false);
  const [feeOverrides, setFeeOverrides] = useState<IranFeeSchedule>({
    ...IRAN_VERIFIED_MARKET_CONSTANTS,
  });
  const [optionRowsOverride, setOptionRowsOverride] = useState<EditableOptionRow[] | null>(null);
  const [csvPasteOpen, setCsvPasteOpen] = useState<boolean>(false);
  const [csvPasteText, setCsvPasteText] = useState<string>('');

  // ---- Card 3: Right Issue Arbitrage State (Pure Derived Auto-Sync + User Overrides) ----
  const [rightSymbol, setRightSymbol] = useState<string>(`${preferredRightMainSymbol}ح`);
  const [rightMainOverride, setRightMainOverride] = useState<string | null>(null);
  const [rightAskOverride, setRightAskOverride] = useState<string | null>(null);
  const [rightLockupDays, setRightLockupDays] = useState<string>('90');

  const [copiedDiagJson, setCopiedDiagJson] = useState<boolean>(false);

  // Sync latest real Akhza yield from macro if available
  const latestAkhzaPct = useMemo(() => {
    const lastMacro = ctx.macro[ctx.macro.length - 1];
    if (
      lastMacro &&
      Number.isFinite(lastMacro.akhzaAnnualRate) &&
      lastMacro.akhzaAnnualRate > 0.05
    ) {
      return Number((lastMacro.akhzaAnnualRate * 100).toFixed(1));
    }
    return 35;
  }, [ctx.macro]);

  // Pass-1 Bug Fix #4: Pure derived auto-sync from real uploaded CSVs / live quotes (zero cascading renders)
  const syncedOptMarket = useMemo(
    () => lookupRealMarketSpotAndHv(optSymbol, ctx, liveQuotes),
    [optSymbol, ctx, liveQuotes]
  );
  const optSpot =
    optSpotOverride ??
    (syncedOptMarket.spotToman !== null ? String(syncedOptMarket.spotToman) : '2820');
  const optSpotSourceFa =
    optSpotOverride !== null
      ? 'ویرایش دستی کاربر'
      : syncedOptMarket.spotToman !== null
        ? syncedOptMarket.sourceLabelFa
        : 'ورودی دستی (فایل CSV این نماد آپلود نشده)';
  const optAkhzaPct = optAkhzaOverride ?? String(latestAkhzaPct);
  const optHv60Pct =
    optHv60Override ??
    (syncedOptMarket.hv60Pct !== null ? String(syncedOptMarket.hv60Pct) : '48');
  const optionRows = useMemo(
    () =>
      optionRowsOverride ??
      buildScaledOptionRows(optSymbol, syncedOptMarket.spotToman ?? 2820),
    [optionRowsOverride, optSymbol, syncedOptMarket.spotToman]
  );

  const syncedRightMarket = useMemo(() => {
    const baseMain = rightSymbol.trim().replace(/ح$/, '');
    if (!baseMain) {
      return { spotToman: null, hv60Pct: null, sourceLabelFa: '' };
    }
    return lookupRealMarketSpotAndHv(baseMain, ctx, liveQuotes);
  }, [rightSymbol, ctx, liveQuotes]);

  const rightMainPrice =
    rightMainOverride ??
    (syncedRightMarket.spotToman !== null ? String(syncedRightMarket.spotToman) : '590');
  const rightMainSourceFa =
    rightMainOverride !== null
      ? 'ویرایش دستی کاربر'
      : syncedRightMarket.spotToman !== null
        ? syncedRightMarket.sourceLabelFa
        : 'ورودی دستی (فایل CSV سهم اصلی آپلود نشده)';
  const rightAskPrice =
    rightAskOverride ??
    (syncedRightMarket.spotToman !== null
      ? String(
          Math.max(
            10,
            Math.round(syncedRightMarket.spotToman - 100 - syncedRightMarket.spotToman * 0.08)
          )
        )
      : '405');

  const handleForceResyncOption = () => {
    setOptSpotOverride(null);
    setOptHv60Override(null);
    setOptAkhzaOverride(null);
    setOptionRowsOverride(null);
    setOptUnit('TOMAN');
  };

  // Module 1: Options calculation
  const optionReport = useMemo(() => {
    const quotes: IranOptionQuoteInput[] = optionRows.map((r) => ({
      strike: Number(r.strike) || 0,
      callBid: Number(r.callBid) || 0,
      callAsk: Number(r.callAsk) || 0,
      putBid: Number(r.putBid) || 0,
      putAsk: Number(r.putAsk) || 0,
      openInterest: Number(r.openInterest) || 0,
      volume: Number(r.volume) || 0,
      callSymbol: r.callSymbol.trim() || undefined,
    }));

    return analyzeIranOptionLoopholes({
      underlyingSymbol: optSymbol.trim() || 'اهرم',
      spotPrice: Number(optSpot) || 0,
      akhzaAnnualRate: (Number(optAkhzaPct) || 35) / 100,
      daysToExpiry: Math.max(1, Number(optDte) || 60),
      expectedDividendToman: Number(optDividend) || 0,
      realizedHv60: Number(optHv60Pct) > 0 ? Number(optHv60Pct) / 100 : null,
      priceUnit: optUnit,
      fees: feeOverrides,
      quotes,
    });
  }, [optSymbol, optSpot, optAkhzaPct, optDte, optDividend, optHv60Pct, optUnit, feeOverrides, optionRows]);

  const handleImportOptionCsv = () => {
    const lines = csvPasteText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    const parsed: EditableOptionRow[] = [];
    lines.forEach((line, idx) => {
      const cols = line.split(/[,\t;]+/).map((c) => c.trim());
      if (cols.length < 3) return;
      const hasSymbolFirst = Number.isNaN(Number(cols[0]));
      const offset = hasSymbolFirst ? 1 : 0;
      const strikeNum = Number(cols[offset]);
      if (!Number.isFinite(strikeNum) || strikeNum <= 0) return;
      parsed.push({
        id: `csv-${Date.now()}-${idx}`,
        callSymbol: hasSymbolFirst ? cols[0] : `${optSymbol}-${strikeNum}`,
        strike: String(strikeNum),
        callBid: cols[offset + 1] ?? '0',
        callAsk: cols[offset + 2] ?? cols[offset + 1] ?? '0',
        putBid: cols[offset + 3] ?? '0',
        putAsk: cols[offset + 4] ?? '0',
        openInterest: cols[offset + 5] ?? '0',
        volume: cols[offset + 6] ?? '0',
      });
    });
    if (parsed.length > 0) {
      setOptionRowsOverride(parsed);
      setCsvPasteOpen(false);
      setCsvPasteText('');
    }
  };

  // Module 2A: Real uploaded price/ratio spread series (Gold pair, Silver pair, or user-pasted NAV %)
  const ouRealSpreadSeries = useMemo(() => {
    const manual = parseNumericSeries(ouManualSpreadText);
    if (manual.length >= 20) {
      return { sourceLabelFa: 'سری واقعی واردشده توسط کاربر (NAV %)', series: manual };
    }
    if (ouMode === 'BULLION_GOLD_PAIR' || ouMode === 'SILVER_ETF_PAIR') {
      const mapA = ctx.barsBySymbolDate[ouSymbolA];
      const mapB = ctx.barsBySymbolDate[ouSymbolB];
      if (mapA && mapB && ctx.calendar.length >= 25) {
        const ratios: number[] = [];
        for (const day of ctx.calendar) {
          const a = mapA.get(day.date)?.adjFinal ?? 0;
          const b = mapB.get(day.date)?.adjFinal ?? 0;
          if (a > 0 && b > 0) {
            ratios.push(Math.log(a / b));
          }
        }
        if (ratios.length >= 25) {
          const mean = ratios.reduce((s, v) => s + v, 0) / ratios.length;
          return {
            sourceLabelFa: `داده واقعی CSV آپلودشده (${ouSymbolA}/${ouSymbolB})`,
            series: ratios.map((r) => (r - mean) * 100),
          };
        }
      }
    }
    return {
      sourceLabelFa:
        ouMode === 'SILVER_ETF_PAIR'
          ? 'برای آربیتراژ نقره، حداقل ۲ فایل CSV نقره (مثل نقران و سیمین یا SilverBar) آپلود کنید یا اسپرد NAV را وارد نمایید.'
          : 'در انتظار آپلود CSV یا ورود سری حباب NAV واقعی',
      series: [] as number[],
    };
  }, [ouManualSpreadText, ouMode, ouSymbolA, ouSymbolB, ctx]);

  const ouReport = useMemo(
    () =>
      analyzeMeanRevertingSpreads({
        mode: ouMode,
        symbolA: ouSymbolA,
        symbolB: ouMode !== 'LEVERAGED_ETF_NAV' ? ouSymbolB : undefined,
        spreadSeriesPct: ouRealSpreadSeries.series,
        window: ouWindow,
        akhzaAnnualRate: (Number(optAkhzaPct) || 35) / 100,
        fees: feeOverrides,
      }),
    [ouMode, ouSymbolA, ouSymbolB, ouRealSpreadSeries.series, ouWindow, optAkhzaPct, feeOverrides]
  );

  // Module 2B: Right Issue Arbitrage
  const rightIssueResult = useMemo(
    () =>
      analyzeRightIssueArbitrage({
        symbol: rightSymbol.trim() || 'فولادح',
        mainStockPrice: Number(rightMainPrice) || 0,
        rightIssueAskPrice: Number(rightAskPrice) || 0,
        conversionLockupDays: Number(rightLockupDays) || 90,
        akhzaAnnualRate: (Number(optAkhzaPct) || 35) / 100,
        fees: feeOverrides,
      }),
    [rightSymbol, rightMainPrice, rightAskPrice, rightLockupDays, optAkhzaPct, feeOverrides]
  );

  // Module 3: SPT chart data
  const sptChartData = useMemo(() => {
    const spt = diagnostics.sptErgodicGrowth;
    if (!spt.hasEnoughData) return [];
    return [
      {
        name: '۱۰۰٪ طلا',
        gammaPct: spt.goldOnlyPortfolio.excessGrowthRateAnnualPct,
        color: '#94a3b8',
      },
      {
        name: 'سبد V32.0',
        gammaPct: spt.v314CurrentPortfolio.excessGrowthRateAnnualPct,
        color: '#0f766e',
      },
      {
        name: 'تنوع SPT (p=0.5)',
        gammaPct: spt.sptDiversityPortfolio.excessGrowthRateAnnualPct,
        color: '#1d4ed8',
      },
    ];
  }, [diagnostics.sptErgodicGrowth]);

  const buildLabExportJson = () =>
    JSON.stringify(
      {
        engineVersion: 'V32.0_UNIFIED_ARBITER',
        quantLoopholeDiagnostics: diagnostics,
        liveOptionLoopholeScan: optionReport,
        liveOuOptimalStopping: ouReport,
        liveRightIssueArbitrage: rightIssueResult,
      },
      null,
      2
    );

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(buildLabExportJson());
      setCopiedDiagJson(true);
      window.setTimeout(() => setCopiedDiagJson(false), 2200);
    } catch {
      setCopiedDiagJson(false);
    }
  };

  const handleDownloadJson = () => {
    const blob = new Blob([buildLabExportJson()], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'banker_online_v32_arbitrage_lab.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const silverGsr = diagnostics.silverGsr;
  const loadedSilvers = ctx.loadedSilverEtfs ?? [];

  return (
    <div className="space-y-4" data-testid="iran-quant-loophole-lab">
      {/* Compact Header Bar */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <div className="flex items-center gap-2">
            <FlaskConical className="w-4 h-4 text-teal-700 shrink-0" />
            <h2 className="text-sm font-bold text-slate-900">
              ابزارهای آربیتراژ و آزمایشگاه پیشرفته بورس ایران (V32.0)
            </h2>
          </div>
          <p className="text-xs text-slate-500">
            آربیتراژ همگن طلا و نقره (OU + GSR)، اسکنر اختیار معامله همگام با CSV واقعی، حق‌تقدم و تحلیل‌های ریاضی پیشرفته
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            data-testid="loophole-copy-json"
            onClick={handleCopyJson}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copiedDiagJson ? (
              <Check className="w-3.5 h-3.5 text-emerald-600" />
            ) : (
              <Copy className="w-3.5 h-3.5 text-slate-500" />
            )}
            <span>{copiedDiagJson ? 'کپی شد' : 'کپی JSON'}</span>
          </button>
          <button
            type="button"
            data-testid="loophole-download-json"
            onClick={handleDownloadJson}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>دانلود گزارش آزمایشگاه</span>
          </button>
        </div>
      </section>

      {/* ===================================================================== */}
      {/* ACCORDION 1: GOLD & SILVER ARBITRAGE (OU + GSR)                       */}
      {/* ===================================================================== */}
      <section
        data-testid="loophole-card-ou-silver"
        className="bg-white border border-slate-200 rounded-xl overflow-hidden"
      >
        <button
          type="button"
          onClick={() => toggleCard('ou_silver')}
          className="w-full px-5 py-3.5 flex items-center justify-between gap-3 text-right hover:bg-slate-50/70 transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <ArrowLeftRight className="w-4 h-4 text-teal-700 shrink-0" />
            <div className="min-w-0">
              <div className="text-sm font-bold text-slate-900">
                ۱. آربیتراژ طلای شمش و صندوق‌های نقره (توقف بهینه OU + نسبت طلا به نقره GSR)
              </div>
              <div className="text-xs text-slate-500 truncate">
                تفکیک قطعی شمش از سکه، پایش نسبت GSR ۱۲۰ روزه و تبدیل همگن نقره (کارمزد ~۰.۲۴٪ معاف از مالیات)
              </div>
            </div>
          </div>
          {openCards.ou_silver ? (
            <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
          )}
        </button>

        {openCards.ou_silver && (
          <div className="px-5 pb-5 pt-2 border-t border-slate-100 space-y-5">
            {/* Live Causal GSR Strip */}
            {silverGsr && silverGsr.available ? (
              <div className="bg-slate-50/80 rounded-lg p-3.5 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div>
                  <div className="text-slate-500">نسبت طلا به نقره ({silverGsr.goldSymbol}/{silverGsr.silverSymbol})</div>
                  <div dir="ltr" className="font-mono tabular-nums text-base font-bold text-slate-900 mt-0.5">
                    {silverGsr.currentRatio.toFixed(3)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">میانگین ۱۲۰ روزه GSR</div>
                  <div dir="ltr" className="font-mono tabular-nums text-base font-bold text-slate-800 mt-0.5">
                    {silverGsr.rollingMean.toFixed(3)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">امتیاز Z-Score نقره</div>
                  <div
                    dir="ltr"
                    className={`font-mono tabular-nums text-base font-bold mt-0.5 ${
                      silverGsr.zScore >= 1.5
                        ? 'text-emerald-700'
                        : silverGsr.zScore <= -1.0
                          ? 'text-rose-700'
                          : 'text-slate-800'
                    }`}
                  >
                    {fmtSigned(silverGsr.zScore, 2, '')}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">وضعیت سیگنال GSR</div>
                  <div className="font-bold text-slate-900 mt-1">{silverGsr.signalFa}</div>
                </div>
              </div>
            ) : (
              <div className="bg-slate-50/80 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700">
                <span>
                  فایل CSV صندوق‌های نقره بارگذاری نشده است — برای فعال‌سازی خودکار اسلیو نقره و شاخص GSR، فایل یکی از نمادهای{' '}
                  <strong className="text-slate-900">نقران، سیلور، نقرآبی، سیمین یا گواهی شمش نقره (SilverBar)</strong> را آپلود کنید.
                </span>
                {onGoToDataTab && (
                  <button
                    type="button"
                    onClick={onGoToDataTab}
                    className="text-teal-700 hover:text-teal-800 font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    آپلود فایل نقره ←
                  </button>
                )}
              </div>
            )}

            {/* Mode Switcher */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-800">
                مدل توقف بهینه Leung &amp; Li (2015) با کسر کارمزد واقعی
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setOuMode('BULLION_GOLD_PAIR');
                    setOuSymbolA('عیار');
                    setOuSymbolB('کهربا');
                  }}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                    ouMode === 'BULLION_GOLD_PAIR'
                      ? 'bg-teal-700 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200/70'
                  }`}
                >
                  جفت طلای شمش
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOuMode('SILVER_ETF_PAIR');
                    setOuSymbolA(loadedSilvers[0] ?? 'نقران');
                    setOuSymbolB(loadedSilvers[1] ?? 'سیمین');
                  }}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                    ouMode === 'SILVER_ETF_PAIR'
                      ? 'bg-teal-700 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200/70'
                  }`}
                >
                  جفت صندوق نقره
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOuMode('LEVERAGED_ETF_NAV');
                    setOuSymbolA('اهرم');
                  }}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                    ouMode === 'LEVERAGED_ETF_NAV'
                      ? 'bg-teal-700 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200/70'
                  }`}
                >
                  حباب NAV اهرمی
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <label className="space-y-1">
                <span className="text-slate-600 font-semibold block">نماد اول</span>
                <select
                  value={ouSymbolA}
                  onChange={(e) => setOuSymbolA(e.target.value)}
                  className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5"
                >
                  {ouMode === 'BULLION_GOLD_PAIR' ? (
                    <>
                      <option value="عیار">عیار (شمش)</option>
                      <option value="کهربا">کهربا (شمش)</option>
                      <option value="گوهر">گوهر (شمش)</option>
                      <option value="گنج">گنج (شمش)</option>
                      <option value="طلا">طلا (سکه-محور · تست قفل ایمنی)</option>
                    </>
                  ) : ouMode === 'SILVER_ETF_PAIR' ? (
                    <>
                      <option value="نقران">نقران (شمش نقره)</option>
                      <option value="سیلور">سیلور (شمش نقره)</option>
                      <option value="نقرآبی">نقرآبی (شمش نقره)</option>
                      <option value="سیمین">سیمین (شمش نقره)</option>
                      <option value="نقره">نقره (شمش نقره)</option>
                      <option value="SilverBar">گواهی شمش نقره (SilverBar)</option>
                      <option value="عیار">عیار (طلا · تست قفل همگنی)</option>
                    </>
                  ) : (
                    <>
                      <option value="اهرم">اهرم</option>
                      <option value="شتاب">شتاب</option>
                      <option value="موج">موج</option>
                      <option value="توان">توان</option>
                    </>
                  )}
                </select>
              </label>

              {ouMode !== 'LEVERAGED_ETF_NAV' ? (
                <label className="space-y-1">
                  <span className="text-slate-600 font-semibold block">نماد دوم (مقایسه همگن)</span>
                  <select
                    value={ouSymbolB}
                    onChange={(e) => setOuSymbolB(e.target.value)}
                    className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5"
                  >
                    {ouMode === 'BULLION_GOLD_PAIR' ? (
                      <>
                        <option value="کهربا">کهربا (شمش)</option>
                        <option value="عیار">عیار (شمش)</option>
                        <option value="گوهر">گوهر (شمش)</option>
                        <option value="لوتوس">لوتوس (سکه-محور · تست قفل ایمنی)</option>
                      </>
                    ) : (
                      <>
                        <option value="سیمین">سیمین (شمش نقره)</option>
                        <option value="نقران">نقران (شمش نقره)</option>
                        <option value="سیلور">سیلور (شمش نقره)</option>
                        <option value="نقرآبی">نقرآبی (شمش نقره)</option>
                        <option value="SilverBar">گواهی شمش نقره (SilverBar)</option>
                      </>
                    )}
                  </select>
                </label>
              ) : (
                <div className="space-y-1">
                  <span className="text-slate-600 font-semibold block">مبنای مقایسه</span>
                  <div className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-slate-600">
                    NAV واقعی صندوق اهرمی
                  </div>
                </div>
              )}

              <label className="space-y-1">
                <span className="text-slate-600 font-semibold block">پنجره علی (روز)</span>
                <input
                  type="number"
                  dir="ltr"
                  min={30}
                  max={180}
                  value={ouWindow}
                  onChange={(e) => setOuWindow(Number(e.target.value) || 90)}
                  className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono tabular-nums"
                />
              </label>
            </div>

            <label className="block space-y-1 text-xs">
              <span className="text-slate-600 font-semibold">
                ورود دستی سری واقعی حباب NAV (اختیاری — در صورت خالی بودن از CSV آپلودشده می‌خواند):
              </span>
              <textarea
                rows={2}
                dir="ltr"
                value={ouManualSpreadText}
                onChange={(e) => setOuManualSpreadText(e.target.value)}
                placeholder="مثال: 1.8, 2.1, 1.5, 0.9, 0.4, -0.3, -0.8, -0.4, 0.2, 0.7, 1.4, 1.9, ..."
                className="w-full rounded-md border border-slate-200 p-2 font-mono text-xs"
              />
            </label>

            {ouReport.blockedBySafetyGuard ? (
              <div
                data-testid="ou-safety-guard-alert"
                className="rounded-lg bg-rose-50 p-3.5 text-xs text-rose-900 flex items-start gap-2.5"
              >
                <ShieldAlert className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold">قفل ایمنی همگنی فعال شد</div>
                  <p className="mt-0.5 leading-5">{ouReport.safetyWarningFa}</p>
                </div>
              </div>
            ) : ouReport.ou.valid ? (
              <div className="space-y-2.5">
                <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-slate-200 bg-slate-50/70 rounded-lg text-xs">
                  <div className="p-3 space-y-0.5">
                    <div className="text-[11px] text-slate-500">نیمه‌عمر OU (t½)</div>
                    <div dir="ltr" className="font-mono tabular-nums font-bold text-slate-900">
                      {ouReport.ou.halfLifeDays.toFixed(1)} روز
                    </div>
                  </div>
                  <div className="p-3 space-y-0.5">
                    <div className="text-[11px] text-slate-500">اسپرد فعلی / تعادل μ</div>
                    <div dir="ltr" className="font-mono tabular-nums font-bold text-slate-900">
                      {fmtSigned(ouReport.ou.currentSpreadPct)} / {fmtSigned(ouReport.ou.equilibriumMuPct)}
                    </div>
                  </div>
                  <div className="p-3 space-y-0.5">
                    <div className="text-[11px] text-slate-500">آستانه ورود / خروج بهینه</div>
                    <div dir="ltr" className="font-mono tabular-nums font-bold text-teal-800">
                      {fmtSigned(ouReport.ou.optimalEntryThresholdPct)} → {fmtSigned(ouReport.ou.optimalExitThresholdPct)}
                    </div>
                  </div>
                  <div className="p-3 space-y-0.5">
                    <div className="text-[11px] text-slate-500">سود خالص پس از کارمزد ({ouReport.ou.roundTripCostPct.toFixed(2)}٪)</div>
                    <div dir="ltr" className="font-mono tabular-nums font-bold text-emerald-700">
                      {fmtSigned(ouReport.ou.expectedNetEdgePerCyclePct)}
                    </div>
                  </div>
                </div>
                <div className="text-xs text-slate-600 flex flex-wrap items-center justify-between gap-2">
                  <span>{ouReport.ou.signalFa}</span>
                  <span className="text-[11px] text-slate-400">منبع: {ouRealSpreadSeries.sourceLabelFa}</span>
                </div>
              </div>
            ) : (
              <div className="text-xs text-slate-500 bg-slate-50 rounded-lg p-3">
                {ouRealSpreadSeries.sourceLabelFa}
              </div>
            )}
          </div>
        )}
      </section>

      {/* ===================================================================== */}
      {/* ACCORDION 2: OPTIONS ARBITRAGE & COVERED CALL (AUTO-SYNCED FROM CSV)  */}
      {/* ===================================================================== */}
      <section
        data-testid="loophole-card-options"
        className="bg-white border border-slate-200 rounded-xl overflow-hidden"
      >
        <button
          type="button"
          onClick={() => toggleCard('options')}
          className="w-full px-5 py-3.5 flex items-center justify-between gap-3 text-right hover:bg-slate-50/70 transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Calculator className="w-4 h-4 text-teal-700 shrink-0" />
            <div className="min-w-0">
              <div className="text-sm font-bold text-slate-900">
                ۲. اسکنر اختیار معامله بورس تهران (Covered Call بدون وجه تضمین و Put-Call Parity)
              </div>
              <div className="text-xs text-slate-500 truncate">
                قیمت پایه و نوسان HV60 به‌صورت خودکار از فایل‌های CSV واقعی شما خوانده می‌شود ({optSpotSourceFa})
              </div>
            </div>
          </div>
          {openCards.options ? (
            <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
          )}
        </button>

        {openCards.options && (
          <div className="px-5 pb-5 pt-3 border-t border-slate-100 space-y-4">
            {/* Action toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 text-teal-800 font-semibold">
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                <span>{optSpotSourceFa}</span>
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleForceResyncOption}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 font-semibold text-slate-700 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>بروزرسانی از CSV</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCsvPasteOpen((v) => !v)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 font-semibold text-slate-700 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <ClipboardPaste className="w-3.5 h-3.5" />
                  <span>ورود CSV تابلو</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowFeeSettings((v) => !v)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 font-semibold text-slate-700 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Sliders className="w-3.5 h-3.5" />
                  <span>کارمزدها</span>
                </button>
              </div>
            </div>

            {/* Underlying Parameters Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 bg-slate-50/70 rounded-lg p-3.5 text-xs">
              <label className="space-y-1">
                <span className="text-slate-600 font-semibold block">نماد پایه</span>
                <input
                  type="text"
                  value={optSymbol}
                  onChange={(e) => {
                    setOptSymbol(e.target.value);
                    setOptSpotOverride(null);
                    setOptHv60Override(null);
                    setOptionRowsOverride(null);
                  }}
                  className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-semibold text-slate-900"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600 font-semibold block">
                  قیمت پایه ({optUnit === 'TOMAN' ? 'تومان' : 'ریال'})
                </span>
                <input
                  type="number"
                  dir="ltr"
                  value={optSpot}
                  onChange={(e) => setOptSpotOverride(e.target.value)}
                  className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono tabular-nums text-slate-900"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600 font-semibold block">واحد قیمت</span>
                <select
                  value={optUnit}
                  onChange={(e) => setOptUnit(e.target.value as 'TOMAN' | 'RIAL')}
                  className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 text-slate-900"
                >
                  <option value="TOMAN">تومان</option>
                  <option value="RIAL">ریال (تبدیل خودکار)</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-slate-600 font-semibold block">نرخ اخزا (٪)</span>
                <input
                  type="number"
                  dir="ltr"
                  step="0.5"
                  value={optAkhzaPct}
                  onChange={(e) => setOptAkhzaOverride(e.target.value)}
                  className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono tabular-nums text-slate-900"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600 font-semibold block">روز تا سررسید</span>
                <input
                  type="number"
                  dir="ltr"
                  value={optDte}
                  onChange={(e) => setOptDte(e.target.value)}
                  className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono tabular-nums text-slate-900"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600 font-semibold block">سود مجمع DPS</span>
                <input
                  type="number"
                  dir="ltr"
                  value={optDividend}
                  onChange={(e) => setOptDividend(e.target.value)}
                  className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono tabular-nums text-slate-900"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600 font-semibold block">نوسان HV60 (٪)</span>
                <input
                  type="number"
                  dir="ltr"
                  value={optHv60Pct}
                  onChange={(e) => setOptHv60Override(e.target.value)}
                  className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono tabular-nums text-slate-900"
                />
              </label>
            </div>

            {showFeeSettings && (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 border-t border-b border-slate-200 py-3 text-xs">
                <label className="space-y-1">
                  <span className="text-slate-500 block">کارمزد آپشن (%)</span>
                  <input
                    type="number"
                    dir="ltr"
                    step="0.01"
                    value={(feeOverrides.optionSellFeeRate * 100).toFixed(3)}
                    onChange={(e) => {
                      const r = Math.max(0, Number(e.target.value) / 100);
                      setFeeOverrides((f) => ({ ...f, optionBuyFeeRate: r, optionSellFeeRate: r }));
                    }}
                    className="w-full rounded border border-slate-200 px-2 py-1 font-mono tabular-nums"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-500 block">کارمزد اعمال (%)</span>
                  <input
                    type="number"
                    dir="ltr"
                    step="0.01"
                    value={(feeOverrides.optionExerciseFeeRate * 100).toFixed(3)}
                    onChange={(e) =>
                      setFeeOverrides((f) => ({
                        ...f,
                        optionExerciseFeeRate: Math.max(0, Number(e.target.value) / 100),
                      }))
                    }
                    className="w-full rounded border border-slate-200 px-2 py-1 font-mono tabular-nums"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-500 block">خرید صندوق سهامی (%)</span>
                  <input
                    type="number"
                    dir="ltr"
                    step="0.01"
                    value={(feeOverrides.equityEtfBuyFeeRate * 100).toFixed(3)}
                    onChange={(e) =>
                      setFeeOverrides((f) => ({
                        ...f,
                        equityEtfBuyFeeRate: Math.max(0, Number(e.target.value) / 100),
                      }))
                    }
                    className="w-full rounded border border-slate-200 px-2 py-1 font-mono tabular-nums"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-500 block">خرید سهام عادی (%)</span>
                  <input
                    type="number"
                    dir="ltr"
                    step="0.01"
                    value={(feeOverrides.stockBuyFeeRate * 100).toFixed(3)}
                    onChange={(e) =>
                      setFeeOverrides((f) => ({
                        ...f,
                        stockBuyFeeRate: Math.max(0, Number(e.target.value) / 100),
                      }))
                    }
                    className="w-full rounded border border-slate-200 px-2 py-1 font-mono tabular-nums"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-500 block">فروش سهام با مالیات (%)</span>
                  <input
                    type="number"
                    dir="ltr"
                    step="0.01"
                    value={(feeOverrides.stockSellFeeRate * 100).toFixed(3)}
                    onChange={(e) =>
                      setFeeOverrides((f) => ({
                        ...f,
                        stockSellFeeRate: Math.max(0, Number(e.target.value) / 100),
                      }))
                    }
                    className="w-full rounded border border-slate-200 px-2 py-1 font-mono tabular-nums"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-500 block">اندازه قرارداد</span>
                  <input
                    type="number"
                    dir="ltr"
                    value={feeOverrides.optionContractMultiplier}
                    onChange={(e) =>
                      setFeeOverrides((f) => ({
                        ...f,
                        optionContractMultiplier: Math.max(1, Number(e.target.value) || 1000),
                      }))
                    }
                    className="w-full rounded border border-slate-200 px-2 py-1 font-mono tabular-nums"
                  />
                </label>
              </div>
            )}

            {csvPasteOpen && (
              <div className="bg-slate-50 rounded-lg p-3.5 space-y-2.5 text-xs">
                <div className="font-semibold text-slate-800">
                  ورود سریع CSV زنجیره اختیار معامله (نماد، اعمال K، خرید کال، فروش کال، خرید پوت، فروش پوت)
                </div>
                <textarea
                  rows={3}
                  dir="ltr"
                  value={csvPasteText}
                  onChange={(e) => setCsvPasteText(e.target.value)}
                  placeholder="ضهرم2030, 3000, 465, 480, 170, 185"
                  className="w-full rounded-md border border-slate-200 bg-white p-2 font-mono text-xs"
                />
                <button
                  type="button"
                  onClick={handleImportOptionCsv}
                  className="px-3 py-1.5 rounded-md bg-teal-700 hover:bg-teal-800 text-white font-semibold cursor-pointer"
                >
                  اعمال ردیف‌های CSV
                </button>
              </div>
            )}

            {/* Editable chain rows */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-700">
                  مظنه‌های قابل ویرایش زنجیره ({optionReport.isUnderlyingEtf ? 'صندوق معاف از مالیات تحویل ۰.۵٪' : 'سهام عادی مشمول مالیات تحویل ۰.۵٪'})
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const s = Number(optSpot) || 2800;
                    setOptionRowsOverride([
                      ...optionRows,
                      {
                        id: `row-${Date.now()}`,
                        callSymbol: `${optSymbol}-جدید`,
                        strike: String(Math.round(s * 1.1)),
                        callBid: String(Math.round(s * 0.085)),
                        callAsk: String(Math.round(s * 0.091)),
                        putBid: String(Math.round(s * 0.095)),
                        putAsk: String(Math.round(s * 0.102)),
                        openInterest: '5000',
                        volume: '800',
                      },
                    ]);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>افزودن اعمال</span>
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs text-right border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-1.5 px-1.5">نماد کال</th>
                      <th className="py-1.5 px-1.5">اعمال K</th>
                      <th className="py-1.5 px-1.5">خرید کال</th>
                      <th className="py-1.5 px-1.5">فروش کال</th>
                      <th className="py-1.5 px-1.5">خرید پوت</th>
                      <th className="py-1.5 px-1.5">فروش پوت</th>
                      <th className="py-1.5 px-1.5">حذف</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {optionRows.map((row) => (
                      <tr key={row.id}>
                        <td className="py-1.5 px-1.5">
                          <input
                            type="text"
                            value={row.callSymbol}
                            onChange={(e) => {
                              setOptionRowsOverride(
                                optionRows.map((r) =>
                                  r.id === row.id ? { ...r, callSymbol: e.target.value } : r
                                )
                              );
                            }}
                            className="w-24 rounded border border-slate-200 px-1.5 py-1"
                          />
                        </td>
                        {(['strike', 'callBid', 'callAsk', 'putBid', 'putAsk'] as const).map((field) => (
                          <td key={field} className="py-1.5 px-1.5">
                            <input
                              type="number"
                              dir="ltr"
                              value={row[field]}
                              onChange={(e) => {
                                setOptionRowsOverride(
                                  optionRows.map((r) =>
                                    r.id === row.id ? { ...r, [field]: e.target.value } : r
                                  )
                                );
                              }}
                              className="w-20 rounded border border-slate-200 px-1.5 py-1 font-mono tabular-nums"
                            />
                          </td>
                        ))}
                        <td className="py-1.5 px-1.5">
                          <button
                            type="button"
                            aria-label="حذف ردیف"
                            onClick={() => {
                              setOptionRowsOverride(optionRows.filter((r) => r.id !== row.id));
                            }}
                            className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Output Table */}
            <div className="overflow-x-auto border-t border-slate-200 pt-3">
              <table className="w-full text-xs text-right border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 px-2 font-semibold">نماد / اعمال (K)</th>
                    <th className="py-2 px-2 font-semibold">بازده سالانه کاور کال</th>
                    <th className="py-2 px-2 font-semibold">برتری بالای اخزا</th>
                    <th className="py-2 px-2 font-semibold">سپر محافظ افت</th>
                    <th className="py-2 px-2 font-semibold">نرخ ضمنی کانورژن</th>
                    <th className="py-2 px-2 font-semibold">نوسان (IV / HV60)</th>
                    <th className="py-2 px-2 font-semibold">وضعیت اجرا</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {optionReport.opportunities.map((opp, idx) => (
                    <tr key={`${opp.strikeToman}-${idx}`} className="hover:bg-slate-50">
                      <td className="py-2 px-2">
                        <div className="font-bold text-slate-900">
                          {opp.callSymbol ?? optionReport.underlyingSymbol}
                        </div>
                        <div dir="ltr" className="text-[11px] font-mono tabular-nums text-slate-500">
                          K={opp.strikeToman.toLocaleString('en-US')} T · BE={opp.coveredCall.breakevenPriceToman.toLocaleString('en-US')} T
                        </div>
                      </td>
                      <td className="py-2 px-2 font-mono tabular-nums font-bold text-teal-800">
                        <span dir="ltr" className="inline-block">
                          {fmtSigned(opp.coveredCall.annualizedYieldPct, 1)}
                        </span>
                      </td>
                      <td className="py-2 px-2 font-mono tabular-nums">
                        <span
                          dir="ltr"
                          className={`inline-block font-bold ${
                            opp.coveredCall.spreadAboveAkhzaPct >= 12
                              ? 'text-emerald-700'
                              : opp.coveredCall.spreadAboveAkhzaPct < 0
                                ? 'text-rose-700'
                                : 'text-slate-700'
                          }`}
                        >
                          {fmtSigned(opp.coveredCall.spreadAboveAkhzaPct, 1)}
                        </span>
                      </td>
                      <td className="py-2 px-2 font-mono tabular-nums">
                        <span dir="ltr" className="inline-block font-semibold text-slate-700">
                          {opp.coveredCall.downsideProtectionBufferPct.toFixed(1)}%
                        </span>
                      </td>
                      <td className="py-2 px-2 font-mono tabular-nums">
                        {opp.putCallParity.impliedRiskFreeRatePct !== null ? (
                          <span
                            dir="ltr"
                            className={`inline-block font-bold ${
                              opp.putCallParity.isLongConversionArbitrage ? 'text-emerald-700' : 'text-slate-700'
                            }`}
                          >
                            {opp.putCallParity.impliedRiskFreeRatePct.toFixed(1)}%
                          </span>
                        ) : (
                          <span className="text-slate-400">بدون پوت</span>
                        )}
                      </td>
                      <td className="py-2 px-2 font-mono tabular-nums">
                        {opp.callIvPct !== null ? (
                          <span
                            dir="ltr"
                            className={`inline-block font-bold ${
                              opp.isRetailIvBubble ? 'text-rose-700' : 'text-slate-800'
                            }`}
                          >
                            {opp.callIvPct.toFixed(1)}%
                            {opp.ivToHvRatio !== null ? ` (${opp.ivToHvRatio.toFixed(2)}x)` : ''}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="py-2 px-2">
                        <div
                          className={`font-semibold ${
                            opp.putCallParity.executableForRetail ? 'text-emerald-800' : 'text-rose-700'
                          }`}
                        >
                          {opp.putCallParity.retailExecutionLabelFa}
                        </div>
                        <div className="text-[11px] text-slate-500">{opp.actionableBadgeFa}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* ===================================================================== */}
      {/* ACCORDION 3: RIGHT ISSUE ARBITRAGE CALCULATOR (AUTO-SYNCED FROM CSV)  */}
      {/* ===================================================================== */}
      <section
        data-testid="loophole-card-rights"
        className="bg-white border border-slate-200 rounded-xl overflow-hidden"
      >
        <button
          type="button"
          onClick={() => toggleCard('rights')}
          className="w-full px-5 py-3.5 flex items-center justify-between gap-3 text-right hover:bg-slate-50/70 transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Layers className="w-4 h-4 text-teal-700 shrink-0" />
            <div className="min-w-0">
              <div className="text-sm font-bold text-slate-900">
                ۳. ماشین‌حساب آربیتراژ حق‌تقدم («ح») با لحاظ ۱۰۰ تومان اسمی و هزینه خواب اخزا
              </div>
              <div className="text-xs text-slate-500 truncate">
                قیمت سهم اصلی به‌صورت خودکار از CSV همگام می‌شود ({rightMainSourceFa})
              </div>
            </div>
          </div>
          {openCards.rights ? (
            <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
          )}
        </button>

        {openCards.rights && (
          <div className="px-5 pb-5 pt-3 border-t border-slate-100 space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <label className="space-y-1">
                <span className="text-slate-600 font-semibold block">نماد حق‌تقدم</span>
                <input
                  type="text"
                  value={rightSymbol}
                  onChange={(e) => {
                    setRightSymbol(e.target.value);
                    setRightMainOverride(null);
                    setRightAskOverride(null);
                  }}
                  className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-semibold"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600 font-semibold block">قیمت سهم اصلی (تومان)</span>
                <input
                  type="number"
                  dir="ltr"
                  value={rightMainPrice}
                  onChange={(e) => setRightMainOverride(e.target.value)}
                  className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono tabular-nums"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600 font-semibold block">قیمت فروش حق‌تقدم (تومان)</span>
                <input
                  type="number"
                  dir="ltr"
                  value={rightAskPrice}
                  onChange={(e) => setRightAskOverride(e.target.value)}
                  className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono tabular-nums"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-600 font-semibold block">دوره خواب ثبت (روز)</span>
                <input
                  type="number"
                  dir="ltr"
                  value={rightLockupDays}
                  onChange={(e) => setRightLockupDays(e.target.value)}
                  className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono tabular-nums"
                />
              </label>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-slate-200 bg-slate-50/70 rounded-lg text-xs">
              <div className="p-3 space-y-0.5">
                <div className="text-[11px] text-slate-500">قیمت تمام‌شده کل (با ۱۰۰ تومان اسمی)</div>
                <div dir="ltr" className="font-mono tabular-nums font-bold text-slate-900">
                  {rightIssueResult.totalAllInCostToman.toLocaleString('en-US')} T
                </div>
              </div>
              <div className="p-3 space-y-0.5">
                <div className="text-[11px] text-slate-500">سود خالص پس از کارمزد و مالیات</div>
                <div
                  dir="ltr"
                  className={`font-mono tabular-nums font-bold ${
                    rightIssueResult.netEdgePct > 0 ? 'text-emerald-700' : 'text-rose-700'
                  }`}
                >
                  {fmtSigned(rightIssueResult.netEdgePct)}
                </div>
              </div>
              <div className="p-3 space-y-0.5">
                <div className="text-[11px] text-slate-500">بازده سالانه خالص</div>
                <div dir="ltr" className="font-mono tabular-nums font-bold text-teal-800">
                  {fmtSigned(rightIssueResult.annualizedYieldPct, 1)}
                </div>
              </div>
              <div className="p-3 space-y-0.5">
                <div className="text-[11px] text-slate-500">برتری واقعی بالای اخزا</div>
                <div
                  dir="ltr"
                  className={`font-mono tabular-nums font-bold ${
                    rightIssueResult.spreadAboveAkhzaPct > 0 ? 'text-emerald-700' : 'text-slate-700'
                  }`}
                >
                  {fmtSigned(rightIssueResult.spreadAboveAkhzaPct, 1)}
                </div>
              </div>
            </div>
            <div className="text-xs text-slate-600">{rightIssueResult.verdictFa}</div>
          </div>
        )}
      </section>

      {/* ===================================================================== */}
      {/* ACCORDION 4: ADVANCED MATH (SPT + LÉVY AREA + OWN RADAR)              */}
      {/* ===================================================================== */}
      <section
        data-testid="loophole-card-advanced-math"
        className="bg-white border border-slate-200 rounded-xl overflow-hidden"
      >
        <button
          type="button"
          onClick={() => toggleCard('advanced_math')}
          className="w-full px-5 py-3.5 flex items-center justify-between gap-3 text-right hover:bg-slate-50/70 transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <GitBranch className="w-4 h-4 text-teal-700 shrink-0" />
            <div className="min-w-0">
              <div className="text-sm font-bold text-slate-900">
                ۴. جزئیات ریاضی پیشرفته (تنوع ارگودیک SPT، ماتریس Lévy Area و رادار صف OWN)
              </div>
              <div className="text-xs text-slate-500 truncate">
                تحلیل چرخش موج نقدینگی (با حذف خودکار سری‌های با واریانس صفر مانند USD_FX) و تخمین صف سانسورشده
              </div>
            </div>
          </div>
          {openCards.advanced_math ? (
            <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
          )}
        </button>

        {openCards.advanced_math && (
          <div className="px-5 pb-5 pt-4 border-t border-slate-100 space-y-6">
            {/* Sub-block A: SPT */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-bold text-slate-900">
                  الف. نرخ رشد مازاد ارگودیک فرنهولتز (SPT Excess Growth Rate γ*)
                </h4>
                <span className="text-[11px] text-slate-500">
                  بازده نوسان‌گیری ترکیبی بدون نیاز به پیش‌بینی روند
                </span>
              </div>
              {diagnostics.sptErgodicGrowth.hasEnoughData && sptChartData.length > 0 ? (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
                  <div dir="ltr" className="lg:col-span-7 h-44 w-full min-w-0">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={sptChartData} margin={{ top: 8, right: 16, left: 4, bottom: 4 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#475569' }} />
                        <YAxis tick={{ fontSize: 11, fill: '#475569' }} unit="%" />
                        <Tooltip
                          formatter={(v: unknown) => [`${Number(v ?? 0).toFixed(2)}%`, 'نرخ رشد مازاد γ*']}
                        />
                        <Bar dataKey="gammaPct" radius={[4, 4, 0, 0]} maxBarSize={54}>
                          {sptChartData.map((entry, idx) => (
                            <Cell key={`cell-${idx}`} fill={entry.color} />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="lg:col-span-5 space-y-2 text-xs text-slate-600">
                    <p className="leading-5">{diagnostics.sptErgodicGrowth.summaryFa}</p>
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <div className="bg-slate-50 rounded-md p-2.5">
                        <div className="text-[11px] text-slate-500">سود تنوع V32.0</div>
                        <div dir="ltr" className="font-mono tabular-nums font-bold text-teal-800">
                          {fmtSigned(diagnostics.sptErgodicGrowth.v314CurrentPortfolio.excessGrowthRateAnnualPct)}
                        </div>
                      </div>
                      <div className="bg-slate-50 rounded-md p-2.5">
                        <div className="text-[11px] text-slate-500">تنوع SPT (p=0.5)</div>
                        <div dir="ltr" className="font-mono tabular-nums font-bold text-blue-700">
                          {fmtSigned(diagnostics.sptErgodicGrowth.sptDiversityPortfolio.excessGrowthRateAnnualPct)}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="text-xs text-slate-500 bg-slate-50 rounded-lg p-3">
                  {diagnostics.sptErgodicGrowth.summaryFa}
                </div>
              )}
            </div>

            {/* Sub-block B: Lévy Area Lead-Lag Matrix (with Constant-Series Exclusion Notice) */}
            <div className="space-y-3 border-t border-slate-100 pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-bold text-slate-900">
                  ب. ماتریس غیرخطی پیشرو–پسرو (Rough Path Signature Lévy Area — پنجره ۶۰ روزه)
                </h4>
                {diagnostics.levyAreaLeadLag.excludedConstantSymbols.length > 0 && (
                  <span
                    data-testid="levy-excluded-constant-note"
                    className="text-[11px] font-medium text-amber-800"
                  >
                    حذف خودکار سری ثابت (واریانس صفر):{' '}
                    <span dir="ltr" className="font-mono">
                      {diagnostics.levyAreaLeadLag.excludedConstantSymbols.join(', ')}
                    </span>
                  </span>
                )}
              </div>

              {diagnostics.levyAreaLeadLag.hasEnoughData && diagnostics.levyAreaLeadLag.symbols.length >= 2 ? (
                <div className="space-y-2">
                  <p className="text-xs text-slate-600 leading-5">
                    {diagnostics.levyAreaLeadLag.narrativeFa}
                  </p>
                  <div className="overflow-x-auto">
                    <table className="w-full text-[11px] text-center border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 text-slate-500">
                          <th className="py-1.5 px-2 text-right font-semibold">پیشرو ↓ / پیرو →</th>
                          {diagnostics.levyAreaLeadLag.symbols.map((s) => (
                            <th key={s} className="py-1.5 px-2 font-semibold">
                              {s}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {diagnostics.levyAreaLeadLag.symbols.map((rowSym, rIdx) => (
                          <tr key={rowSym}>
                            <td className="py-1.5 px-2 text-right font-bold text-slate-800 whitespace-nowrap">
                              {rowSym}
                            </td>
                            {diagnostics.levyAreaLeadLag.scoreMatrix[rIdx].map((val, cIdx) => (
                              <td
                                key={`${rowSym}-${cIdx}`}
                                dir="ltr"
                                className={`py-1.5 px-2 font-mono tabular-nums font-semibold ${
                                  rIdx === cIdx ? 'bg-slate-100 text-slate-400' : levyCellBg(val)
                                }`}
                              >
                                {rIdx === cIdx ? '—' : `${val > 0 ? '+' : ''}${val.toFixed(0)}`}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ) : (
                <div className="text-xs text-slate-500 bg-slate-50 rounded-lg p-3">
                  {diagnostics.levyAreaLeadLag.narrativeFa}
                </div>
              )}
            </div>

            {/* Sub-block C: OWN Censored-Queue Microstructure Radar */}
            <div className="space-y-3 border-t border-slate-100 pt-4">
              <div className="flex items-center gap-2">
                <Activity className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                <h4 className="text-xs font-bold text-slate-900">
                  ج. رادار ریزساختار OWN، بازسازی صف سانسورشده و وتوی ضدتله
                </h4>
              </div>

              {diagnostics.censoredQueueScores.length > 0 ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-right border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-2 px-2 font-semibold">نماد</th>
                        <th className="py-2 px-2 font-semibold">بازده روز / صف</th>
                        <th className="py-2 px-2 font-semibold">قدرت خریدار (BPR)</th>
                        <th className="py-2 px-2 font-semibold">خالص حقوقی</th>
                        <th className="py-2 px-2 font-semibold">هاوکز صف</th>
                        <th className="py-2 px-2 font-semibold">تشخیص ریزساختار</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {diagnostics.censoredQueueScores.slice(0, 12).map((row) => (
                        <tr key={row.symbol} className="hover:bg-slate-50">
                          <td className="py-2 px-2 font-bold text-slate-900">{row.symbol}</td>
                          <td dir="ltr" className="py-2 px-2 font-mono tabular-nums text-slate-800">
                            {fmtSigned(row.dailyReturnPct, 1)}
                            {row.censoredDirection === 'LIMIT_UP'
                              ? ' (صف خرید)'
                              : row.censoredDirection === 'LIMIT_DOWN'
                                ? ' (صف فروش)'
                                : ''}
                          </td>
                          <td dir="ltr" className="py-2 px-2 font-mono tabular-nums font-semibold text-slate-800">
                            {Number.isFinite(row.retailBuyerPowerRatio)
                              ? row.retailBuyerPowerRatio.toFixed(2)
                              : '—'}
                          </td>
                          <td
                            dir="ltr"
                            className={`py-2 px-2 font-mono tabular-nums font-semibold ${
                              row.instNetFlowPct <= -25
                                ? 'text-rose-700'
                                : row.instNetFlowPct >= 15
                                  ? 'text-emerald-700'
                                  : 'text-slate-700'
                            }`}
                          >
                            {fmtSigned(row.instNetFlowPct, 1)}
                          </td>
                          <td dir="ltr" className="py-2 px-2 font-mono tabular-nums text-slate-700">
                            {row.hawkesExcitationScore.toFixed(0)}/100
                          </td>
                          <td className="py-2 px-2 text-slate-700">
                            <span
                              className={`font-semibold ${
                                row.regimeBadgeFa.includes('توزیع') || row.regimeBadgeFa.includes('حباب')
                                  ? 'text-rose-700'
                                  : row.regimeBadgeFa.includes('انباشت') || row.regimeBadgeFa.includes('جذب')
                                    ? 'text-emerald-700'
                                    : 'text-slate-600'
                              }`}
                            >
                              {row.regimeBadgeFa}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="text-xs text-slate-500 bg-slate-50 rounded-lg p-3 flex items-center gap-2">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  <span>برای فعال‌سازی رادار ریزساختار OWN، فایل‌های REAL قیمت و حقیقی-حقوقی را بارگذاری کنید.</span>
                </div>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
