'use client';

import React, { useMemo, useRef, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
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
  ArrowLeft,
  CloudDownload,
  FileArchive,
  FlaskConical,
  Settings2,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import {
  AcademicBlindBacktestSummary,
  AcademicStrategyEquityPoint,
  AcademicStrategyId,
  runAcademic70BBlindBacktest,
} from '@/lib/quant/academicBlindBacktest';
import { PrecomputedMarket } from '@/lib/quant/backtestEngine';
import { parseZipArchive } from '@/lib/quant/csvParser';
import {
  QuantPackageMetadata,
  RealMacroDataset,
  RealUploadedSymbolEntry,
  UsdMetadata,
} from '@/lib/quant/types';
import type {
  AcademicLiveSignalsBundle,
  AcademicOverlayConfig,
  UnifiedAcademicOverlayResult,
} from '@/lib/quant/unifiedAcademicOverlay';
import AcademicOverlayControlPanel from './AcademicOverlayControlPanel';

interface AcademicBlindBacktestViewProps {
  ctx: PrecomputedMarket;
  loadedSources: string[];
  onApplyCustomData: (
    entries: Record<string, RealUploadedSymbolEntry>,
    sourceDescriptions: string[],
    macro?: RealMacroDataset,
    metadata?: {
      quantMetadata?: QuantPackageMetadata;
      usdMetadata?: UsdMetadata;
    }
  ) => void;
  onGoToReportsTab?: () => void;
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
}

type ChartMode = 'PORTFOLIO' | 'STRATEGIES' | 'DRAWDOWN';

const SPLIT_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 0.65, label: '۶۵٪ آموزش / ۳۵٪ کور' },
  { value: 0.7, label: '۷۰٪ آموزش / ۳۰٪ کور' },
  { value: 0.6, label: '۶۰٪ آموزش / ۴۰٪ کور' },
];

function fmtBillions(val: number): string {
  return (val / 1_000_000_000).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function fmtSignedPct(val: number): string {
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(2)}%`;
}

interface CustomTooltipPayloadItem {
  name?: string;
  value?: number;
  color?: string;
  dataKey?: string;
  payload?: AcademicStrategyEquityPoint;
}

function AcademicChartTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: CustomTooltipPayloadItem[];
  label?: string;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const pt = payload[0]?.payload;
  return (
    <div
      dir="rtl"
      className="bg-white/95 border border-slate-200 rounded-lg shadow-md px-3 py-2.5 text-xs space-y-1.5 min-w-[210px]"
    >
      <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-1">
        <span className="font-mono font-semibold text-slate-900" dir="ltr">
          {label}
        </span>
        <span
          className={`font-semibold ${
            pt?.isBlindOos ? 'text-teal-700' : 'text-slate-500'
          }`}
        >
          {pt?.isBlindOos ? 'دوره کور (Blind OOS)' : 'دوره آموزش (IS)'}
        </span>
      </div>
      {pt && (
        <div className="flex items-center justify-between gap-2 text-slate-600">
          <span>ارزش سبد آربیتراژ:</span>
          <span className="font-mono font-semibold text-slate-900" dir="ltr">
            {fmtBillions(pt.portfolioValueToman)} B
          </span>
        </div>
      )}
      <div className="space-y-1 pt-0.5">
        {payload.map((entry) => (
          <div
            key={String(entry.dataKey ?? entry.name)}
            className="flex items-center justify-between gap-3"
          >
            <span className="flex items-center gap-1.5 text-slate-700">
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: entry.color ?? '#0f766e' }}
              />
              <span>{entry.name}</span>
            </span>
            <span className="font-mono tabular-nums font-semibold text-slate-900" dir="ltr">
              {typeof entry.value === 'number' ? fmtSignedPct(entry.value) : '—'}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function AcademicBlindBacktestView({
  ctx,
  loadedSources,
  onApplyCustomData,
  onGoToReportsTab,
  overlayConfig,
  onChangeOverlayConfig,
  unifiedOverlay,
  liveSignals,
  onSendToExecutionAdvisor,
}: AcademicBlindBacktestViewProps) {
  const zipInputRef = useRef<HTMLInputElement>(null);
  const [inSampleFraction, setInSampleFraction] = useState<number>(0.65);
  const [chartMode, setChartMode] = useState<ChartMode>('PORTFOLIO');
  const [strategyFilter, setStrategyFilter] = useState<'ALL' | AcademicStrategyId>('ALL');
  const [oosTradesOnly, setOosTradesOnly] = useState<boolean>(true);

  // Telegram Sync state (consistent with DataRegistryView)
  const [tgSettingsOpen, setTgSettingsOpen] = useState(false);
  const [tgChatId, setTgChatId] = useState('1833916418');
  const [tgToken, setTgToken] = useState('');
  const [tgFileId, setTgFileId] = useState('');
  const [tgZipUrl, setTgZipUrl] = useState('');
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncStatus, setSyncStatus] = useState<{
    type: 'ok' | 'err';
    msg: string;
  } | null>(null);

  const summary: AcademicBlindBacktestSummary = useMemo(
    () => runAcademic70BBlindBacktest(ctx, { inSampleFraction }),
    [ctx, inSampleFraction]
  );

  const filteredTrades = useMemo(() => {
    return summary.recentTrades.filter((t) => {
      if (oosTradesOnly && !t.isBlindOos) return false;
      if (strategyFilter !== 'ALL' && t.strategyId !== strategyFilter) return false;
      return true;
    });
  }, [summary.recentTrades, strategyFilter, oosTradesOnly]);

  const handleTelegramSync = async (useCustomOverrides: boolean) => {
    setIsSyncing(true);
    setSyncStatus(null);
    try {
      const payload = useCustomOverrides
        ? {
            chatId: tgChatId.trim() || undefined,
            botToken: tgToken.trim() || undefined,
            fileId: tgFileId.trim() || undefined,
            zipUrl: tgZipUrl.trim() || undefined,
          }
        : {
            chatId: tgChatId.trim() || undefined,
            botToken: tgToken.trim() || undefined,
          };

      const res = await fetch('/api/telegram-sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        fileName?: string;
        sourceMethod?: string;
        parsedSymbols?: Record<string, RealUploadedSymbolEntry>;
        macroDataset?: RealMacroDataset;
        matchedFiles?: string[];
        quantMetadata?: QuantPackageMetadata;
        usdMetadata?: UsdMetadata;
      };

      if (!res.ok || !json.ok || !json.parsedSymbols) {
        setSyncStatus({
          type: 'err',
          msg: json.error ?? 'همگام‌سازی ابری تلگرام ناموفق بود.',
        });
        return;
      }

      const symCount = Object.keys(json.parsedSymbols).length;
      if (symCount === 0 && !json.macroDataset) {
        setSyncStatus({
          type: 'err',
          msg: 'فایل ZIP دریافتی از تلگرام فاقد فایل‌های PRICE یا ماکرو معتبر بود.',
        });
        return;
      }

      onApplyCustomData(
        json.parsedSymbols,
        [
          `همگام‌سازی تلگرام (${json.fileName ?? 'Banker_Quant_DB.zip'} · ${
            json.sourceMethod ?? 'TELEGRAM'
          } · ${symCount} نماد واقعی)`,
          ...(json.matchedFiles ?? []),
        ],
        json.macroDataset,
        {
          quantMetadata: json.quantMetadata,
          usdMetadata: json.usdMetadata,
        }
      );
      setTgSettingsOpen(false);
      setSyncStatus({
        type: 'ok',
        msg: `دیتابیس تلگرام (${json.fileName ?? 'ZIP'} · ${symCount} نماد واقعی) دریافت شد و بک‌تست کور آربیتراژ به‌صورت خودکار به‌روزرسانی گردید.`,
      });
    } catch (err) {
      setSyncStatus({
        type: 'err',
        msg: err instanceof Error ? err.message : 'خطا در همگام‌سازی تلگرام',
      });
    } finally {
      setIsSyncing(false);
    }
  };

  const handleZipUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsSyncing(true);
    setSyncStatus(null);
    try {
      const buf = await file.arrayBuffer();
      const parsed = await parseZipArchive(buf);
      const symCount = Object.keys(parsed.parsedSymbols).length;
      if (symCount === 0 && !parsed.macroDataset) {
        setSyncStatus({
          type: 'err',
          msg: 'در فایل ZIP انتخاب‌شده داده معتبر PRICE یا ماکرو یافت نشد.',
        });
      } else {
        onApplyCustomData(
          parsed.parsedSymbols,
          [`آرشیو ZIP: ${file.name} (${symCount} نماد واقعی)`, ...parsed.matchedFiles],
          parsed.macroDataset,
          {
            quantMetadata: parsed.quantMetadata,
            usdMetadata: parsed.usdMetadata,
          }
        );
        setSyncStatus({
          type: 'ok',
          msg: `آرشیو ${file.name} (${symCount} نماد واقعی) بارگذاری و در بک‌تست کور آربیتراژ اعمال شد.`,
        });
      }
    } catch (err) {
      setSyncStatus({
        type: 'err',
        msg: err instanceof Error ? err.message : 'خطا در خواندن فایل ZIP',
      });
    } finally {
      setIsSyncing(false);
      e.target.value = '';
    }
  };

  return (
    <div className="space-y-5">
      {/* Synced Master & 4-Strategy ON/OFF Integration Bar with V32.0 Core */}
      {overlayConfig && onChangeOverlayConfig && unifiedOverlay && liveSignals && (
        <AcademicOverlayControlPanel
          config={overlayConfig}
          onChangeConfig={onChangeOverlayConfig}
          overlayResult={unifiedOverlay}
          liveSignals={liveSignals}
          onSendSignalToExecution={onSendToExecutionAdvisor}
        />
      )}

      {/* Control & Telegram Data Sync Header */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 max-w-3xl">
            <div className="flex items-center gap-2">
              <FlaskConical className="w-5 h-5 text-teal-700 shrink-0" />
              <h1 className="text-lg font-bold text-slate-900">
                بک‌تست کور استراتژی‌های آربیتراژ و حق‌تقدم
              </h1>
            </div>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
              محاسبه تمام‌علّی (Zero-Lookahead، صرفاً بر مبنای داده‌های تا روز{' '}
              <span className="font-mono" dir="ltr">t</span>) کالیبره‌شده برای اصطکاک‌های بورس تهران و بورس کالا با نرخ بدون ریسک{' '}
              <span className="font-mono font-semibold text-slate-800" dir="ltr">r = 34%</span>
              ، کارمزد سهام{' '}
              <span className="font-mono font-semibold text-slate-800" dir="ltr">1.25%</span>
              {' '}و صندوق‌های ETF{' '}
              <span className="font-mono font-semibold text-slate-800" dir="ltr">0.24%</span>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="academic-telegram-sync-btn"
              onClick={() => handleTelegramSync(false)}
              disabled={isSyncing}
              className="px-4 py-2 text-xs sm:text-sm font-semibold bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white rounded-lg transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0"
            >
              <CloudDownload className="w-4 h-4" />
              <span>
                {isSyncing
                  ? 'در حال همگام‌سازی و بک‌تست...'
                  : 'دریافت از تلگرام و اجرای بک‌تست کور'}
              </span>
            </button>

            <input
              ref={zipInputRef}
              type="file"
              accept=".zip"
              data-testid="academic-zip-upload-input"
              onChange={handleZipUpload}
              className="hidden"
            />
            <button
              type="button"
              data-testid="academic-zip-upload-btn"
              onClick={() => zipInputRef.current?.click()}
              disabled={isSyncing}
              className="px-3.5 py-2 text-xs sm:text-sm font-medium bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <FileArchive className="w-4 h-4 text-slate-600" />
              <span>آپلود ZIP</span>
            </button>

            <button
              type="button"
              data-testid="academic-tg-settings-toggle"
              aria-expanded={tgSettingsOpen}
              onClick={() => setTgSettingsOpen((v) => !v)}
              className="px-3 py-2 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Settings2 className="w-3.5 h-3.5" />
              <span>تنظیمات تلگرام</span>
            </button>
          </div>
        </div>

        {/* Collapsible Telegram Override Strip */}
        {tgSettingsOpen && (
          <div className="pt-4 border-t border-slate-100 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <label className="space-y-1 block">
                <span className="text-slate-600 font-medium">شناسه چت/کانال تلگرام (Chat ID)</span>
                <input
                  type="text"
                  dir="ltr"
                  value={tgChatId}
                  onChange={(e) => setTgChatId(e.target.value)}
                  className="w-full px-3 py-1.5 font-mono border border-slate-300 rounded-lg bg-white text-slate-900"
                />
              </label>
              <label className="space-y-1 block">
                <span className="text-slate-600 font-medium">توکن ربات (اختیاری)</span>
                <input
                  type="password"
                  dir="ltr"
                  placeholder="از env سرور خوانده می‌شود"
                  value={tgToken}
                  onChange={(e) => setTgToken(e.target.value)}
                  className="w-full px-3 py-1.5 font-mono border border-slate-300 rounded-lg bg-white text-slate-900"
                />
              </label>
              <label className="space-y-1 block">
                <span className="text-slate-600 font-medium">شناسه فایل (File ID اختیاری)</span>
                <input
                  type="text"
                  dir="ltr"
                  placeholder="BQACAgQ..."
                  value={tgFileId}
                  onChange={(e) => setTgFileId(e.target.value)}
                  className="w-full px-3 py-1.5 font-mono border border-slate-300 rounded-lg bg-white text-slate-900"
                />
              </label>
              <label className="space-y-1 block">
                <span className="text-slate-600 font-medium">لینک مستقیم ZIP (اختیاری)</span>
                <input
                  type="url"
                  dir="ltr"
                  placeholder="https://..."
                  value={tgZipUrl}
                  onChange={(e) => setTgZipUrl(e.target.value)}
                  className="w-full px-3 py-1.5 font-mono border border-slate-300 rounded-lg bg-white text-slate-900"
                />
              </label>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => handleTelegramSync(true)}
                disabled={isSyncing}
                className="px-3.5 py-1.5 text-xs font-semibold bg-teal-700 hover:bg-teal-800 text-white rounded-lg transition-colors"
              >
                اعمال و دریافت فایل از تلگرام
              </button>
            </div>
          </div>
        )}

        {/* Split Selector + Data Context Line */}
        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2 max-w-full">
            <span className="text-slate-600 font-medium">تقسیم دوره آموزش / کور (Blind OOS):</span>
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg max-w-full">
              {SPLIT_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  data-testid={`academic-split-${Math.round(opt.value * 100)}`}
                  onClick={() => setInSampleFraction(opt.value)}
                  className={`px-2.5 py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
                    inSampleFraction === opt.value
                      ? 'bg-white text-teal-800 font-semibold shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-slate-600">
            <span>
              نمادهای فعال:{' '}
              <strong className="font-mono text-slate-900" dir="ltr">
                {summary.loadedSymbolsCount}
              </strong>
            </span>
            <span className="text-slate-300">|</span>
            <span>
              منبع:{' '}
              <strong className="text-slate-800">
                {[...loadedSources]
                  .reverse()
                  .find(
                    (s) =>
                      s.startsWith('همگام‌سازی تلگرام') || s.startsWith('آرشیو ZIP')
                  ) ??
                  loadedSources[0] ??
                  'داده آپلودی'}
              </strong>
            </span>
            {onGoToReportsTab && (
              <>
                <span className="text-slate-300">|</span>
                <button
                  type="button"
                  data-testid="academic-goto-reports-btn"
                  onClick={onGoToReportsTab}
                  className="text-teal-700 hover:text-teal-900 font-semibold inline-flex items-center gap-1"
                >
                  <span>مشاهده در گزارش کامل بکتست</span>
                  <ArrowLeft className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>
        </div>

        {syncStatus && (
          <div
            role="status"
            data-testid="academic-sync-status"
            className={`px-3.5 py-2.5 rounded-lg text-xs border flex items-center gap-2 ${
              syncStatus.type === 'ok'
                ? 'bg-teal-50 border-teal-200 text-teal-900'
                : 'bg-rose-50 border-rose-200 text-rose-900'
            }`}
          >
            {syncStatus.type === 'ok' ? (
              <ShieldCheck className="w-4 h-4 text-teal-700 shrink-0" />
            ) : (
              <ShieldAlert className="w-4 h-4 text-rose-700 shrink-0" />
            )}
            <span>{syncStatus.msg}</span>
          </div>
        )}
      </section>

      {/* Blocked / Empty Data State */}
      {!summary.available ? (
        <section
          data-testid="academic-blocked-card"
          className="bg-white border border-amber-200 rounded-xl p-6 text-center space-y-3"
        >
          <ShieldAlert className="w-8 h-8 text-amber-600 mx-auto" />
          <h2 className="text-base font-bold text-slate-900">
            داده کافی برای اجرای بک‌تست کور آربیتراژ بارگذاری نشده است
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 max-w-xl mx-auto leading-relaxed">
            {summary.blockedReasonFa}
          </p>
          <div className="pt-1 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => handleTelegramSync(false)}
              disabled={isSyncing}
              className="px-4 py-2 text-xs font-semibold bg-teal-700 hover:bg-teal-800 text-white rounded-lg transition-colors"
            >
              دریافت آخرین دیتای تلگرام
            </button>
            <button
              type="button"
              onClick={() => zipInputRef.current?.click()}
              disabled={isSyncing}
              className="px-4 py-2 text-xs font-medium bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 rounded-lg transition-colors"
            >
              انتخاب فایل ZIP از سیستم
            </button>
          </div>
        </section>
      ) : (
        <>
          {/* 4-Column Portfolio KPI Strip (Single-Elevation Card with Hairline Dividers) */}
          <section
            aria-label="خلاصه عملکرد بک‌تست کور استراتژی‌های آربیتراژ"
            data-testid="academic-kpi-strip"
            className="bg-white border border-slate-200 rounded-xl overflow-hidden grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-slate-100"
          >
            <div className="p-4 sm:p-5 space-y-1.5">
              <div className="text-xs text-slate-500">
                بازده دوره کور ({summary.blindOosSplitRatioPct}٪ پایانی · OOS)
              </div>
              <div
                dir="ltr"
                data-testid="academic-oos-return-kpi"
                className={`text-2xl font-bold font-mono tabular-nums ${
                  summary.blindOosReturnPct >= 0 ? 'text-teal-800' : 'text-rose-700'
                }`}
              >
                {fmtSignedPct(summary.blindOosReturnPct)}
              </div>
              <div className="text-xs text-slate-600 font-mono tabular-nums">
                CAGR دوره کور:{' '}
                <span dir="ltr" className="font-semibold text-slate-900">
                  {fmtSignedPct(summary.blindOosCagrPct)}
                </span>{' '}
                · {summary.blindOosDays} روز
              </div>
            </div>

            <div className="p-4 sm:p-5 space-y-1.5">
              <div className="text-xs text-slate-500">ارزش نهایی کل سبد آربیتراژ</div>
              <div
                dir="ltr"
                data-testid="academic-final-capital-kpi"
                className="text-2xl font-bold font-mono tabular-nums text-slate-900"
              >
                {fmtBillions(summary.finalCapitalToman)} B
              </div>
              <div className="text-xs text-slate-600 font-mono tabular-nums">
                بازده کل:{' '}
                <span dir="ltr" className="font-semibold text-teal-800">
                  {fmtSignedPct(summary.fullPeriodReturnPct)}
                </span>{' '}
                (CAGR {fmtSignedPct(summary.fullPeriodCagrPct)})
              </div>
            </div>

            <div className="p-4 sm:p-5 space-y-1.5">
              <div className="text-xs text-slate-500">آلفا سالانه دوره کور نسبت به اخزا ۳۴٪</div>
              <div
                dir="ltr"
                className={`text-2xl font-bold font-mono tabular-nums ${
                  summary.blindOosAlphaVsRfPct >= 0 ? 'text-teal-800' : 'text-amber-700'
                }`}
              >
                {fmtSignedPct(summary.blindOosAlphaVsRfPct)}
              </div>
              <div className="text-xs text-slate-600 font-mono tabular-nums">
                درآمد ثابت ۳۴٪:{' '}
                <span dir="ltr">{fmtSignedPct(summary.blindOosRiskFree34ReturnPct)}</span>
                {' · '}طلا ({summary.goldBenchmarkSymbol ?? '—'}):{' '}
                <span dir="ltr">{fmtSignedPct(summary.blindOosGoldReturnPct)}</span>
              </div>
            </div>

            <div className="p-4 sm:p-5 space-y-1.5">
              <div className="text-xs text-slate-500">بیشینه افت OOS و کنترل ریسک</div>
              <div className="flex items-baseline gap-3">
                <span
                  dir="ltr"
                  className="text-2xl font-bold font-mono tabular-nums text-rose-700"
                >
                  -{summary.blindOosMaxDdPct.toFixed(2)}%
                </span>
                <span className="text-xs text-slate-600 font-mono tabular-nums">
                  Sharpe OOS:{' '}
                  <strong dir="ltr" className="text-slate-900">
                    {summary.blindOosSharpeRatio.toFixed(2)}
                  </strong>
                </span>
              </div>
              <div className="text-xs text-slate-600 font-mono tabular-nums">
                {summary.blindOosTrades} معامله کور (از {summary.totalTrades}) ·{' '}
                {summary.totalKillSwitchBlocks} توقف Kill-Switch
              </div>
            </div>
          </section>

          {/* Interactive Blind OOS Equity & Strategy Comparison Charts */}
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  نمودار تجمیعی بک‌تست کور (مرز آموزش و آزمون از{' '}
                  <span className="font-mono" dir="ltr">
                    {summary.blindOosStartJDate}
                  </span>
                  )
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  دوره آموزش ({summary.inSampleStartJDate} تا {summary.inSampleEndJDate}) و دوره کور (
                  {summary.blindOosStartJDate} تا {summary.blindOosEndJDate})
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg text-xs">
                <button
                  type="button"
                  data-testid="academic-chart-mode-portfolio"
                  onClick={() => setChartMode('PORTFOLIO')}
                  className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
                    chartMode === 'PORTFOLIO'
                      ? 'bg-white text-teal-800 font-semibold shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  سبد آربیتراژ در برابر ۳۴٪ و طلا
                </button>
                <button
                  type="button"
                  data-testid="academic-chart-mode-strategies"
                  onClick={() => setChartMode('STRATEGIES')}
                  className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
                    chartMode === 'STRATEGIES'
                      ? 'bg-white text-teal-800 font-semibold shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  مقایسه ۴ استراتژی آکادمیک
                </button>
                <button
                  type="button"
                  data-testid="academic-chart-mode-drawdown"
                  onClick={() => setChartMode('DRAWDOWN')}
                  className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
                    chartMode === 'DRAWDOWN'
                      ? 'bg-white text-teal-800 font-semibold shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  نمودار افت سرمایه (Drawdown)
                </button>
              </div>
            </div>

            <div className="w-full h-[360px] min-w-0" dir="ltr">
              <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                {chartMode === 'PORTFOLIO' ? (
                  <LineChart
                    data={summary.equityCurve}
                    margin={{ top: 16, right: 20, left: 8, bottom: 8 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis
                      dataKey="jDate"
                      tick={{ fontSize: 11, fill: '#64748b' }}
                      minTickGap={28}
                    />
                    <YAxis
                      tick={{ fontSize: 11, fill: '#64748b' }}
                      tickFormatter={(v) => `${v}%`}
                      width={58}
                    />
                    <Tooltip content={<AcademicChartTooltip />} />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <ReferenceLine
                      x={summary.blindOosStartJDate}
                      stroke="#0f766e"
                      strokeWidth={1.5}
                      strokeDasharray="4 4"
                      label={{
                        value: 'Blind OOS Split',
                        position: 'top',
                        fill: '#0f766e',
                        fontSize: 11,
                      }}
                    />
                    <Line
                      type="monotone"
                      dataKey="portfolioReturnPct"
                      name="سبد آربیتراژ"
                      stroke="#0f766e"
                      strokeWidth={2.4}
                      dot={false}
                      activeDot={{ r: 4 }}
                    />
                    <Line
                      type="monotone"
                      dataKey="riskFree34ReturnPct"
                      name="درآمد ثابت ۳۴٪"
                      stroke="#475569"
                      strokeWidth={1.75}
                      strokeDasharray="5 4"
                      dot={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="goldBenchmarkReturnPct"
                      name={`طلا (${summary.goldBenchmarkSymbol ?? 'عیار'})`}
                      stroke="#d97706"
                      strokeWidth={1.75}
                      dot={false}
                    />
                  </LineChart>
                ) : chartMode === 'STRATEGIES' ? (
                  <LineChart
                    data={summary.equityCurve}
                    margin={{ top: 16, right: 20, left: 8, bottom: 8 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis
                      dataKey="jDate"
                      tick={{ fontSize: 11, fill: '#64748b' }}
                      minTickGap={28}
                    />
                    <YAxis
                      tick={{ fontSize: 11, fill: '#64748b' }}
                      tickFormatter={(v) => `${v}%`}
                      width={58}
                    />
                    <Tooltip content={<AcademicChartTooltip />} />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <ReferenceLine
                      x={summary.blindOosStartJDate}
                      stroke="#0f766e"
                      strokeWidth={1.5}
                      strokeDasharray="4 4"
                      label={{
                        value: 'Blind OOS Split',
                        position: 'top',
                        fill: '#0f766e',
                        fontSize: 11,
                      }}
                    />
                    <Line
                      type="monotone"
                      dataKey="navArbReturnPct"
                      name="۱. آربیتراژ حباب NAV"
                      stroke="#0f766e"
                      strokeWidth={2}
                      dot={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="vrpReturnPct"
                      name="۲. صرف ریسک نوسان (VRP)"
                      stroke="#2563eb"
                      strokeWidth={2}
                      dot={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="imeLeadLagReturnPct"
                      name="۳. تقدم و تأخر بورس کالا"
                      stroke="#d97706"
                      strokeWidth={2}
                      dot={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="capitulationReturnPct"
                      name="۴. حق‌تقدم و بازگشت تسلیم"
                      stroke="#7c3aed"
                      strokeWidth={2}
                      dot={false}
                    />
                  </LineChart>
                ) : (
                  <AreaChart
                    data={summary.equityCurve}
                    margin={{ top: 16, right: 20, left: 8, bottom: 8 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis
                      dataKey="jDate"
                      tick={{ fontSize: 11, fill: '#64748b' }}
                      minTickGap={28}
                    />
                    <YAxis
                      tick={{ fontSize: 11, fill: '#64748b' }}
                      tickFormatter={(v) => `${v}%`}
                      width={58}
                    />
                    <Tooltip content={<AcademicChartTooltip />} />
                    <ReferenceLine
                      x={summary.blindOosStartJDate}
                      stroke="#0f766e"
                      strokeWidth={1.5}
                      strokeDasharray="4 4"
                      label={{
                        value: 'Blind OOS Split',
                        position: 'top',
                        fill: '#0f766e',
                        fontSize: 11,
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="drawdownPct"
                      name="افت سرمایه سبد آربیتراژ"
                      stroke="#be123c"
                      fill="#ffe4e6"
                      strokeWidth={2}
                    />
                  </AreaChart>
                )}
              </ResponsiveContainer>
            </div>
          </section>

          {/* 4-Strategy Academic & Kill-Switch Breakdown Table */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  نتایج تفکیکی ۴ استراتژی آربیتراژ و حق‌تقدم
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  سقف بودجه اختصاصی، آستانه آماری کالیبره‌شده، نرخ موفقیت (Win Rate) و توقف‌های Kill-Switch
                </p>
              </div>
              <span className="text-xs font-mono text-slate-500" dir="ltr">
                IS: {summary.inSampleDays}d · Blind OOS: {summary.blindOosDays}d
              </span>
            </div>

            <div className="overflow-x-auto">
              <table
                data-testid="academic-strategies-table"
                className="w-full text-xs sm:text-sm text-right"
              >
                <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-3 px-4 font-semibold">استراتژی و مقالات مرجع</th>
                    <th className="py-3 px-3 font-semibold text-left">بازده کور OOS</th>
                    <th className="py-3 px-3 font-semibold text-left">CAGR کور</th>
                    <th className="py-3 px-3 font-semibold text-left">بازده کل</th>
                    <th className="py-3 px-3 font-semibold text-left">Max DD (OOS)</th>
                    <th className="py-3 px-3 font-semibold text-left">Win Rate</th>
                    <th className="py-3 px-3 font-semibold text-left">معاملات (کور/کل)</th>
                    <th className="py-3 px-4 font-semibold">قاعده Kill-Switch</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {summary.strategies.map((st) => (
                    <tr key={st.id} className="hover:bg-slate-50/70 align-top">
                      <td className="py-3 px-4 min-w-[260px] space-y-1">
                        <div className="font-semibold text-slate-900">{st.nameFa}</div>
                        <div className="text-[11px] text-slate-500 font-mono" dir="ltr">
                          {st.citationFa}
                        </div>
                        <div className="text-[11px] text-teal-800">{st.formulaNoteFa}</div>
                        <div className="text-[11px] text-slate-500">
                          نمادها ({st.participatingSymbols.length}):{' '}
                          {st.participatingSymbols.length > 0
                            ? st.participatingSymbols.slice(0, 6).join('، ')
                            : 'در دسترس نیست'}
                        </div>
                      </td>
                      <td
                        className={`py-3 px-3 text-left font-mono tabular-nums font-bold ${
                          st.blindOosReturnPct >= 0 ? 'text-teal-700' : 'text-rose-700'
                        }`}
                        dir="ltr"
                      >
                        {fmtSignedPct(st.blindOosReturnPct)}
                      </td>
                      <td
                        className="py-3 px-3 text-left font-mono tabular-nums font-semibold text-slate-800"
                        dir="ltr"
                      >
                        {fmtSignedPct(st.blindOosCagrPct)}
                      </td>
                      <td
                        className="py-3 px-3 text-left font-mono tabular-nums text-slate-700"
                        dir="ltr"
                      >
                        {fmtSignedPct(st.fullPeriodReturnPct)}
                      </td>
                      <td
                        className="py-3 px-3 text-left font-mono tabular-nums text-rose-700"
                        dir="ltr"
                      >
                        -{st.blindOosMaxDdPct.toFixed(2)}%
                      </td>
                      <td
                        className="py-3 px-3 text-left font-mono tabular-nums text-slate-800"
                        dir="ltr"
                      >
                        {st.totalTrades > 0 ? `${st.winRatePct.toFixed(1)}%` : '—'}
                      </td>
                      <td
                        className="py-3 px-3 text-left font-mono tabular-nums text-slate-700"
                        dir="ltr"
                      >
                        {st.blindOosTrades} / {st.totalTrades}
                      </td>
                      <td className="py-3 px-4 min-w-[210px] space-y-1 text-xs">
                        <div className="text-slate-700">{st.killSwitchRuleFa}</div>
                        <div className="font-mono text-[11px] text-amber-700">
                          توقف محافظه‌کارانه: {st.killSwitchTriggers} بار
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Recent Blind OOS Trades Log */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  دفتر معاملات بک‌تست کور (۸۰ رویداد اخیر)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  همراه با کسر کارمزد واقعی بورس ایران و مالیات نقل‌وانتقال
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <select
                  aria-label="فیلتر استراتژی در دفتر معاملات"
                  value={strategyFilter}
                  onChange={(e) =>
                    setStrategyFilter(e.target.value as 'ALL' | AcademicStrategyId)
                  }
                  className="px-3 py-1.5 border border-slate-300 rounded-lg bg-white text-slate-800"
                >
                  <option value="ALL">همه ۴ استراتژی</option>
                  <option value="NAV_BUBBLE_ARB">۱. آربیتراژ حباب NAV</option>
                  <option value="VRP_COVERED_CALL">۲. صرف ریسک نوسان (VRP)</option>
                  <option value="IME_COMMODITY_LEAD_LAG">۳. تقدم و تأخر بورس کالا</option>
                  <option value="RIGHTS_CAPITULATION_REVERSAL">۴. حق‌تقدم و بازگشت تسلیم</option>
                </select>

                <button
                  type="button"
                  onClick={() => setOosTradesOnly((v) => !v)}
                  className={`px-3 py-1.5 rounded-lg border font-medium transition-colors ${
                    oosTradesOnly
                      ? 'bg-teal-50 border-teal-300 text-teal-800'
                      : 'bg-white border-slate-300 text-slate-700'
                  }`}
                >
                  {oosTradesOnly ? 'فقط دوره کور (Blind OOS)' : 'کل دوره (IS + OOS)'}
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">دوره</th>
                    <th className="py-2.5 px-4 font-medium">استراتژی</th>
                    <th className="py-2.5 px-4 font-medium">نماد</th>
                    <th className="py-2.5 px-4 font-medium">ورود تا خروج</th>
                    <th className="py-2.5 px-4 font-medium text-left">حجم (B تومان)</th>
                    <th className="py-2.5 px-4 font-medium text-left">بازده خالص</th>
                    <th className="py-2.5 px-4 font-medium">سیگنال و دلیل خروج</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredTrades.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-500">
                        معامله‌ای با فیلتر انتخابی ثبت نشده است.
                      </td>
                    </tr>
                  ) : (
                    filteredTrades.map((tr) => (
                      <tr key={tr.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4 font-semibold">
                          <span
                            className={
                              tr.isBlindOos ? 'text-teal-700' : 'text-slate-500'
                            }
                          >
                            {tr.isBlindOos ? 'کور (OOS)' : 'آموزش (IS)'}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-slate-800">{tr.strategyNameFa}</td>
                        <td className="py-2.5 px-4 font-bold text-slate-900">{tr.symbol}</td>
                        <td
                          className="py-2.5 px-4 font-mono tabular-nums text-slate-600"
                          dir="ltr"
                        >
                          {tr.entryJDate} → {tr.exitJDate} ({tr.holdingDays}d)
                        </td>
                        <td
                          className="py-2.5 px-4 text-left font-mono tabular-nums text-slate-700"
                          dir="ltr"
                        >
                          {fmtBillions(tr.notionalToman)} B
                        </td>
                        <td
                          className={`py-2.5 px-4 text-left font-mono tabular-nums font-semibold ${
                            tr.netReturnPct >= 0 ? 'text-teal-700' : 'text-rose-700'
                          }`}
                          dir="ltr"
                        >
                          {fmtSignedPct(tr.netReturnPct)}
                        </td>
                        <td className="py-2.5 px-4 text-slate-600">
                          <div>{tr.entrySignalFa}</div>
                          <div className="text-[11px] text-slate-500">{tr.exitReasonFa}</div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
