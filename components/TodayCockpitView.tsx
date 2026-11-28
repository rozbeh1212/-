'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { PrecomputedMarket } from '@/lib/quant/backtestEngine';
import {
  inferSymbolFromCsvContent,
  normalizePersianText,
  parseMacroCsv,
  parseOwnCsv,
  parsePriceCsv,
  parseZipArchive,
  sanitizeSplitAndDps,
} from '@/lib/quant/csvParser';
import {
  buildLiveCommandSnapshot,
  EXECUTION_STRATEGY_CATALOG,
  LiveSignalItem,
  LiveStrategyId,
} from '@/lib/quant/liveSignalEngine';
import {
  evaluateMarketDataFreshness,
  formatScaledCapital,
  getTehranMarketStatus,
} from '@/lib/quant/persianFormat';
import {
  accruePmsFixedIncome,
  completePendingSettlement,
  createV281InitialVault,
  importVaultFromJson,
  normalizeVaultState,
  recordManualOverrideSkip,
} from '@/lib/quant/pmsEngine';
import { GOLD_ETF_SYMBOLS } from '@/lib/quant/registry';
import { runSystemHealthSelfTest, SystemSelfTestReport } from '@/lib/quant/selfTest';
import {
  QuantPackageMetadata,
  RealMacroDataset,
  RealUploadedSymbolEntry,
  UsdMetadata,
  VaultState,
} from '@/lib/quant/types';
import {
  Activity,
  ArrowUpLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  CloudDownload,
  Download,
  FileArchive,
  FileSpreadsheet,
  RotateCcw,
  Send,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Upload,
} from 'lucide-react';
import {
  DEFAULT_LIVE_RISK_SETTINGS,
  evaluateAdtvSlippageAlert,
  LiveRiskControlSettings,
} from '@/lib/quant/portfolioOptimization';
import AdtvSlippageAlertBanner from './AdtvSlippageAlertBanner';
import ConfirmModal from './ConfirmModal';
import PortfolioAllocation6040Card from './PortfolioAllocation6040Card';

export interface TodayCockpitViewProps {
  ctx: PrecomputedMarket;
  vault: VaultState;
  onUpdateVault: (next: VaultState, pushUndo?: boolean) => void;
  onUndoLast: () => boolean;
  canUndo: boolean;
  undoGeneration?: number;
  practiceMode: boolean;
  onTogglePracticeMode: (enabled: boolean) => void;
  activeStrategyId: LiveStrategyId;
  onChangeActiveStrategyId: (id: LiveStrategyId) => void;
  goldBenchmarkMode?: string;
  onChangeGoldBenchmarkMode?: (mode: string) => void;
  onApplyCustomData: (
    entries: Record<string, RealUploadedSymbolEntry>,
    sourceDescriptions: string[],
    macro?: RealMacroDataset,
    metadata?: {
      quantMetadata?: QuantPackageMetadata;
      usdMetadata?: UsdMetadata;
    }
  ) => void;
  onSendToExecutionAdvisor: (req: {
    symbol: string;
    side: 'BUY' | 'SELL';
    shares: number;
    reasonFa?: string;
  }) => void;
  liveRiskSettings?: LiveRiskControlSettings;
  onUpdateLiveRiskSettings?: (next: LiveRiskControlSettings) => void;
  onNotifyAction?: (msgFa: string) => void;
}

function formatCompactToman(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return '0 تومان';
  const abs = Math.abs(val);
  if (abs >= 1_000_000_000) return `${(val / 1_000_000_000).toFixed(2)} میلیارد تومان`;
  if (abs >= 1_000_000) return `${(val / 1_000_000).toFixed(1)} میلیون تومان`;
  return `${Math.round(val).toLocaleString('en-US')} تومان`;
}

export default function TodayCockpitView({
  ctx,
  vault,
  onUpdateVault,
  onUndoLast,
  canUndo,
  undoGeneration = 0,
  practiceMode,
  onTogglePracticeMode,
  activeStrategyId,
  onChangeActiveStrategyId,
  goldBenchmarkMode = 'AVERAGE',
  onChangeGoldBenchmarkMode,
  onApplyCustomData,
  onSendToExecutionAdvisor,
  liveRiskSettings = DEFAULT_LIVE_RISK_SETTINGS,
  onUpdateLiveRiskSettings,
  onNotifyAction,
}: TodayCockpitViewProps) {
  const safeVault = useMemo(() => normalizeVaultState(vault), [vault]);
  const vaultFileName = practiceMode ? 'vault_practice_v28.json' : 'vault_main_v28.json';

  const zipInputRef = useRef<HTMLInputElement>(null);
  const csvInputRef = useRef<HTMLInputElement>(null);
  const vaultImportRef = useRef<HTMLInputElement>(null);

  const [isSyncingData, setIsSyncingData] = useState(false);
  const [isBackingUpVault, setIsBackingUpVault] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [telegramPanelOpen, setTelegramPanelOpen] = useState(false);
  const [telegramChatId, setTelegramChatId] = useState('1833916418');
  const [telegramToken, setTelegramToken] = useState('');
  const [telegramFileId, setTelegramFileId] = useState('');
  const [telegramZipUrl, setTelegramZipUrl] = useState('');
  const [selfTestReport, setSelfTestReport] = useState<SystemSelfTestReport | null>(null);

  const [signalTab, setSignalTab] = useState<'ACTIONABLE' | 'WATCH' | 'ALL'>('ACTIONABLE');
  const [expandedRoadmapId, setExpandedRoadmapId] = useState<string | null>(null);
  const [skipFormId, setSkipFormId] = useState<string | null>(null);
  const [skipReason, setSkipReason] = useState('');
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  // Hydration-safe Tehran Clock
  const [tehranNow, setTehranNow] = useState<Date | null>(null);
  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (active) setTehranNow(new Date());
    });
    const timer = window.setInterval(() => {
      if (active) setTehranNow(new Date());
    }, 30_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  const marketClock = useMemo(
    () =>
      tehranNow
        ? getTehranMarketStatus(tehranNow)
        : getTehranMarketStatus(new Date('2026-10-28T07:30:00Z')),
    [tehranNow]
  );

  const snapshot = useMemo(
    () => buildLiveCommandSnapshot(ctx, safeVault, activeStrategyId),
    [ctx, safeVault, activeStrategyId]
  );

  const dataFreshness = useMemo(
    () =>
      evaluateMarketDataFreshness(
        snapshot.latestDate,
        snapshot.latestJDate,
        tehranNow ?? new Date('2026-10-28T07:30:00Z')
      ),
    [snapshot.latestDate, snapshot.latestJDate, tehranNow]
  );

  const lastCalendar = ctx.calendar[ctx.calendar.length - 1] ?? {
    date: marketClock.tehranIsoDate,
    jDate: marketClock.tehranJDate,
    jYear: 1405,
    jMonth: 8,
    jDay: 6,
  };
  const latestAkhza = ctx.macro[ctx.macro.length - 1]?.akhzaAnnualRate ?? 0.385;

  // Guard automatic 365-day accrual so Undo or Import is never overwritten
  const prevUndoGenRef = useRef(undoGeneration);
  const prevCalDateRef = useRef(lastCalendar.date);
  const skipAutoAccrualRef = useRef(false);

  const accruedDaysPending = useMemo(() => {
    if (!ctx.calendar.length) return 0;
    const ta = Date.parse(safeVault.lastAccrualDate + 'T00:00:00Z');
    const tb = Date.parse(lastCalendar.date + 'T00:00:00Z');
    return Number.isFinite(ta) && Number.isFinite(tb)
      ? Math.max(0, Math.round((tb - ta) / 86_400_000))
      : 0;
  }, [ctx.calendar.length, safeVault.lastAccrualDate, lastCalendar.date]);

  useEffect(() => {
    if (undoGeneration !== prevUndoGenRef.current) {
      prevUndoGenRef.current = undoGeneration;
      skipAutoAccrualRef.current = true;
      return;
    }
    if (lastCalendar.date !== prevCalDateRef.current) {
      prevCalDateRef.current = lastCalendar.date;
      skipAutoAccrualRef.current = false;
    }
    if (skipAutoAccrualRef.current) return;
    if (accruedDaysPending > 0 && ctx.calendar.length > 0) {
      const res = accruePmsFixedIncome(safeVault, lastCalendar.date, latestAkhza, true);
      if (res.daysAccrued > 0) {
        onUpdateVault(res.updatedVault, false);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastCalendar.date, accruedDaysPending, undoGeneration]);

  // Upload & Telegram Sync Handlers
  const handleZipUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsSyncingData(true);
    setFeedback(null);
    try {
      const buf = await file.arrayBuffer();
      const parsed = await parseZipArchive(buf);
      const symCount = Object.keys(parsed.parsedSymbols).length;
      if (symCount === 0 && !parsed.macroDataset) {
        setFeedback({ type: 'err', msg: 'در فایل ZIP داده معتبر بازار یافت نشد.' });
      } else {
        onApplyCustomData(
          parsed.parsedSymbols,
          [`آرشیو زنده ZIP: ${file.name} (${symCount} نماد)`],
          parsed.macroDataset,
          { quantMetadata: parsed.quantMetadata, usdMetadata: parsed.usdMetadata }
        );
        setFeedback({
          type: 'ok',
          msg: `دیتای واقعی ${symCount} نماد از ${file.name} بارگذاری و سیگنال‌ها به‌روزرسانی شدند.`,
        });
      }
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'خطا در خواندن فایل ZIP.',
      });
    } finally {
      setIsSyncingData(false);
      e.target.value = '';
    }
  };

  const handleCsvUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;
    setIsSyncingData(true);
    setFeedback(null);
    try {
      const priceMap = new Map<string, { text: string; fileName: string }>();
      const ownMap = new Map<string, { text: string; fileName: string }>();
      let macroDataset: RealMacroDataset | undefined;

      for (const f of files) {
        const txt = await f.text();
        const firstLine = normalizePersianText(txt.split(/\r?\n/)[0] ?? '').toLowerCase();
        if (
          firstLine.includes('adj final') ||
          (firstLine.includes('j-date') && firstLine.includes('close')) ||
          (firstLine.includes('date') && firstLine.includes('close'))
        ) {
          priceMap.set(inferSymbolFromCsvContent(txt, f.name), { text: txt, fileName: f.name });
        } else if (
          firstLine.includes('inst_buy_vol') ||
          firstLine.includes('retail_buy_vol')
        ) {
          ownMap.set(inferSymbolFromCsvContent(txt, f.name), { text: txt, fileName: f.name });
        } else {
          const macro = parseMacroCsv(txt, f.name);
          if (macro && macro.bars.length > 0) macroDataset = macro;
        }
      }

      const entries: Record<string, RealUploadedSymbolEntry> = {};
      const desc: string[] = [];
      for (const [sym, p] of priceMap.entries()) {
        const pRows = parsePriceCsv(p.text);
        if (pRows.length === 0) continue;
        const own = ownMap.get(sym);
        const oRows = own ? parseOwnCsv(own.text) : [];
        entries[sym] = {
          bars: sanitizeSplitAndDps(pRows, oRows),
          priceFileName: p.fileName,
          ownFileName: own?.fileName,
        };
        desc.push(`${p.fileName} -> ${sym} (${pRows.length} روز)`);
      }

      const count = Object.keys(entries).length;
      if (count === 0 && !macroDataset) {
        setFeedback({ type: 'err', msg: 'فایل CSV معتبر قیمت یا ماکرو تشخیص داده نشد.' });
      } else {
        onApplyCustomData(entries, desc, macroDataset);
        setFeedback({
          type: 'ok',
          msg: `داده واقعی ${count} نماد با موفقیت بارگذاری شد.`,
        });
      }
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'خطا در پردازش CSV.',
      });
    } finally {
      setIsSyncingData(false);
      e.target.value = '';
    }
  };

  const runTelegramCloudSync = async (useCustomOverrides: boolean) => {
    setIsSyncingData(true);
    setFeedback(null);
    try {
      const payload = useCustomOverrides
        ? {
            chatId: telegramChatId.trim() || undefined,
            botToken: telegramToken.trim() || undefined,
            fileId: telegramFileId.trim() || undefined,
            zipUrl: telegramZipUrl.trim() || undefined,
          }
        : {
            chatId: telegramChatId.trim() || undefined,
            botToken: telegramToken.trim() || undefined,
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
        setFeedback({
          type: 'err',
          msg: json.error ?? 'همگام‌سازی خودکار از تلگرام ناموفق بود.',
        });
        return;
      }

      const symCount = Object.keys(json.parsedSymbols).length;
      onApplyCustomData(
        json.parsedSymbols,
        [
          `همگام‌سازی ابری تلگرام (${json.fileName ?? 'Banker_Quant_DB.zip'} · ${symCount} نماد)`,
          ...(json.matchedFiles ?? []),
        ],
        json.macroDataset,
        { quantMetadata: json.quantMetadata, usdMetadata: json.usdMetadata }
      );
      setTelegramPanelOpen(false);
      setFeedback({
        type: 'ok',
        msg: `دیتابیس تلگرام با ${symCount} نماد واقعی همگام‌سازی شد.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'خطا در اتصال به سرویس تلگرام.',
      });
    } finally {
      setIsSyncingData(false);
    }
  };

  const handleCompleteSettlement = (settlementId: string) => {
    const res = completePendingSettlement(safeVault, settlementId, {
      goldRefPrice: snapshot.portfolioBalance.liveGoldPriceToman,
      v281PeckingOrder: true,
      completedAtDate: marketClock.tehranIsoDate || lastCalendar.date,
      completedAtJDate: marketClock.tehranJDate || lastCalendar.jDate,
    });
    if (res.error) {
      setFeedback({ type: 'err', msg: res.error });
      return;
    }
    onUpdateVault(res.vault, true);
    setFeedback({
      type: 'ok',
      msg: `تسویه T+1/T+2 تکمیل شد و وجه به کیف‌پول‌ها واریز گردید.`,
    });
  };

  const handleSkipSignal = (sig: LiveSignalItem) => {
    const reason = skipReason.trim();
    if (!reason) {
      setFeedback({ type: 'err', msg: 'برای رد سیگنال، نوشتن دلیل کوتاه الزامی است.' });
      return;
    }
    const res = recordManualOverrideSkip(safeVault, {
      symbol: sig.symbol,
      suggestedAction: sig.side,
      suggestedShares: sig.suggestedShares,
      suggestedPrice: sig.suggestedPrice,
      date: marketClock.tehranIsoDate || lastCalendar.date,
      jDate: marketClock.tehranJDate || lastCalendar.jDate,
      overrideReason: reason,
      strategyId: snapshot.strategy.codeKey,
    });
    if (res.error) {
      setFeedback({ type: 'err', msg: res.error });
      return;
    }
    onUpdateVault(res.vault, true);
    setSkipFormId(null);
    setSkipReason('');
    setFeedback({
      type: 'ok',
      msg: `سیگنال ${sig.symbol} با یادداشت در دفتر حسابرسی رد شد.`,
    });
  };

  const handleSendVaultBackupToTelegram = async () => {
    setIsBackingUpVault(true);
    try {
      const res = await fetch('/api/telegram-backup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chatId: telegramChatId.trim() || undefined,
          botToken: telegramToken.trim() || undefined,
          fileName: vaultFileName,
          vaultJsonText: JSON.stringify(safeVault, null, 2),
          caption: `پشتیبان ${vaultFileName} · کل سبد: ${formatScaledCapital(
            snapshot.portfolioBalance.totalEquityToman
          )} تومان`,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !json.ok) {
        setFeedback({ type: 'err', msg: json.error ?? 'ارسال بکاپ به تلگرام ناموفق بود.' });
      } else {
        setFeedback({ type: 'ok', msg: `فایل پشتیبان ${vaultFileName} به تلگرام ارسال شد.` });
      }
    } catch {
      setFeedback({ type: 'err', msg: 'خطا در ارسال پشتیبان به تلگرام.' });
    } finally {
      setIsBackingUpVault(false);
    }
  };

  const handleExportVault = () => {
    const blob = new Blob([JSON.stringify(safeVault, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = vaultFileName;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportVault = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = importVaultFromJson(await file.text());
      if (parsed.error || !parsed.vault) {
        setFeedback({ type: 'err', msg: parsed.error ?? 'خطا در بازیابی JSON.' });
      } else {
        skipAutoAccrualRef.current = true;
        onUpdateVault({ ...parsed.vault, practiceMode }, true);
        setFeedback({ type: 'ok', msg: `پشتیبان ${file.name} بازیابی شد.` });
      }
    } catch {
      setFeedback({ type: 'err', msg: 'خطا در خواندن فایل JSON.' });
    } finally {
      e.target.value = '';
    }
  };

  const handleResetVault = () => {
    const cap = practiceMode ? 66_000_000 : 66_000_000_000;
    const next = createV281InitialVault(
      cap,
      lastCalendar.date,
      snapshot.portfolioBalance.liveGoldPriceToman,
      practiceMode
    );
    skipAutoAccrualRef.current = false;
    onUpdateVault(next, true);
    setConfirmResetOpen(false);
    setFeedback({ type: 'ok', msg: 'سبد ۴ کیف‌پولی با موفقیت بازنشانی شد.' });
  };

  const pb = snapshot.portfolioBalance;
  const hasRealGoldData = !snapshot.blockedByGuard;
  const pendingSettlements = (safeVault.pendingSettlements ?? []).filter(
    (s) => s.status === 'PENDING_T1'
  );

  const actionableSignals = snapshot.signals.filter((s) => s.actionable);
  const watchSignals = snapshot.signals.filter((s) => !s.actionable);
  const visibleSignals =
    signalTab === 'ACTIONABLE'
      ? actionableSignals
      : signalTab === 'WATCH'
      ? watchSignals
      : snapshot.signals;

  // Allocation percentages for the 4-wallet bar
  const totalEq = Math.max(1, pb.totalEquityToman);
  const shieldPct = Math.min(100, (pb.goldShieldValue / totalEq) * 100);
  const goldParkPct = Math.min(100, (pb.goldParkValue / totalEq) * 100);
  const fixedPct = Math.min(100, (pb.fixedHunterCash / totalEq) * 100);
  const positionsPct = Math.min(100, (pb.positionsMarketValue / totalEq) * 100);
  const pensionPct = Math.max(0, 100 - shieldPct - goldParkPct - fixedPct - positionsPct);

  return (
    <div data-testid="today-cockpit-view" className="space-y-6 min-w-0">
      {/* Hidden File Inputs */}
      <input
        ref={zipInputRef}
        type="file"
        accept=".zip"
        onChange={handleZipUpload}
        className="hidden"
      />
      <input
        ref={csvInputRef}
        type="file"
        accept=".csv"
        multiple
        onChange={handleCsvUpload}
        className="hidden"
      />
      <input
        ref={vaultImportRef}
        type="file"
        accept=".json,application/json"
        onChange={handleImportVault}
        className="hidden"
      />

      {/* 1. Quiet Context Line (Zero-Pill unboxed metadata + 1-click actions) */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <span className="inline-flex items-center gap-1.5 font-medium text-slate-800">
            <Clock className="w-3.5 h-3.5 text-teal-700" />
            <span>تهران</span>
            <strong className="font-mono tabular-nums text-slate-900" dir="ltr">
              {marketClock.tehranTimeStr}
            </strong>
            <span className="text-slate-500">({marketClock.weekdayFa})</span>
          </span>
          <span className="text-slate-300" aria-hidden="true">·</span>
          <span>
            سهام/ثابت:{' '}
            <strong className={marketClock.sectorAndFixedState === 'OPEN' ? 'text-teal-800' : 'text-slate-600'}>
              {marketClock.sectorAndFixedState === 'OPEN' ? 'باز' : 'بسته'}
            </strong>
          </span>
          <span className="text-slate-300" aria-hidden="true">·</span>
          <span>
            طلا:{' '}
            <strong className={marketClock.goldState === 'OPEN' ? 'text-teal-800' : 'text-slate-600'}>
              {marketClock.goldState === 'OPEN' ? 'باز' : 'بسته'}
            </strong>
          </span>
          {hasRealGoldData && (
            <>
              <span className="text-slate-300" aria-hidden="true">·</span>
              <span className={dataFreshness.isStale ? 'text-amber-800 font-semibold' : 'text-teal-800'}>
                دیتا: {snapshot.latestJDate}
                {dataFreshness.isStale ? ` (${dataFreshness.statusLabelFa})` : ''}
              </span>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="today-sync-telegram-btn"
            disabled={isSyncingData}
            onClick={() => runTelegramCloudSync(false)}
            className="px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
          >
            <CloudDownload className="w-3.5 h-3.5 text-teal-700" />
            <span>{isSyncingData ? 'در حال دریافت...' : 'همگام‌سازی تلگرام'}</span>
          </button>

          <button
            type="button"
            onClick={() => zipInputRef.current?.click()}
            disabled={isSyncingData}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
          >
            <FileArchive className="w-3.5 h-3.5 text-slate-500" />
            <span>آپلود ZIP</span>
          </button>

          <button
            type="button"
            data-testid="today-settings-toggle-btn"
            aria-expanded={settingsOpen}
            onClick={() => setSettingsOpen((v) => !v)}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors flex items-center gap-1 whitespace-nowrap"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-slate-500" />
            <span>تنظیمات</span>
            {settingsOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Collapsible Quiet Settings Tray (keeps everyday screen serene) */}
      {settingsOpen && (
        <section
          aria-label="تنظیمات سبد، استراتژی و فایل‌ها"
          className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 text-xs"
        >
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label htmlFor="today-strategy-select" className="block font-medium text-slate-700 mb-1">
                استراتژی فعال سیگنال‌ها
              </label>
              <select
                id="today-strategy-select"
                value={activeStrategyId}
                onChange={(e) => onChangeActiveStrategyId(e.target.value as LiveStrategyId)}
                className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-slate-900 font-medium"
              >
                {EXECUTION_STRATEGY_CATALOG.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.labelFa}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="today-gold-benchmark" className="block font-medium text-slate-700 mb-1">
                بنچمارک مرجع طلا
              </label>
              <select
                id="today-gold-benchmark"
                value={goldBenchmarkMode}
                onChange={(e) => onChangeGoldBenchmarkMode?.(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-slate-900 font-medium"
              >
                <option value="AVERAGE">میانگین مرکب طلا ({GOLD_ETF_SYMBOLS.length} صندوق)</option>
                {GOLD_ETF_SYMBOLS.map((g) => (
                  <option key={g} value={g}>
                    تک‌صندوق طلای {g}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-end">
              <label className="w-full flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 cursor-pointer select-none">
                <span className="font-medium text-slate-800">
                  {practiceMode ? 'حالت تمرین فعال (۶۶ میلیون)' : 'حالت اصلی فعال (۶۶ میلیارد)'}
                </span>
                <input
                  type="checkbox"
                  checked={practiceMode}
                  onChange={(e) => onTogglePracticeMode(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-teal-700"
                />
              </label>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => csvInputRef.current?.click()}
              className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg flex items-center gap-1.5"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              آپلود فایل CSV
            </button>
            <button
              type="button"
              onClick={() => setTelegramPanelOpen((v) => !v)}
              className="px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg flex items-center gap-1.5"
            >
              <Settings2 className="w-3.5 h-3.5" />
              تنظیمات تلگرام
            </button>
            <button
              type="button"
              onClick={handleSendVaultBackupToTelegram}
              disabled={isBackingUpVault}
              className="px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg flex items-center gap-1.5"
            >
              <Send className="w-3.5 h-3.5 text-teal-700" />
              {isBackingUpVault ? 'در حال ارسال...' : 'بکاپ به تلگرام'}
            </button>
            <button
              type="button"
              onClick={handleExportVault}
              className="px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              خروجی JSON
            </button>
            <button
              type="button"
              onClick={() => vaultImportRef.current?.click()}
              className="px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg flex items-center gap-1.5"
            >
              <Upload className="w-3.5 h-3.5" />
              بازیابی JSON
            </button>
            <button
              type="button"
              onClick={() => {
                const r = runSystemHealthSelfTest();
                setSelfTestReport(r);
              }}
              className="px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg flex items-center gap-1.5"
            >
              <Activity className="w-3.5 h-3.5" />
              تست سلامت ریاضی
            </button>
            {canUndo && (
              <button
                type="button"
                onClick={() => {
                  if (onUndoLast()) setFeedback({ type: 'ok', msg: 'آخرین تغییر با موفقیت بازگردانی شد.' });
                }}
                className="px-3 py-1.5 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                بازگردانی (Undo)
              </button>
            )}
            <button
              type="button"
              onClick={() => setConfirmResetOpen(true)}
              className="mr-auto px-3 py-1.5 text-rose-700 hover:underline"
            >
              بازنشانی سبد
            </button>
          </div>

          {onUpdateLiveRiskSettings && (
            <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center gap-4 text-xs text-slate-700">
              <span className="font-semibold text-slate-900">ماژول‌های ریسک در معاملات فعال:</span>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={liveRiskSettings.enableLiveRiskMetrics}
                  onChange={(e) =>
                    onUpdateLiveRiskSettings({
                      ...liveRiskSettings,
                      enableLiveRiskMetrics: e.target.checked,
                    })
                  }
                  className="h-3.5 w-3.5 rounded border-slate-300 text-teal-700"
                />
                <span>شارپ و افت سرمایه سبد فعلی</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={liveRiskSettings.enableAdtvSlippageAlert}
                  onChange={(e) =>
                    onUpdateLiveRiskSettings({
                      ...liveRiskSettings,
                      enableAdtvSlippageAlert: e.target.checked,
                    })
                  }
                  className="h-3.5 w-3.5 rounded border-slate-300 text-teal-700"
                />
                <span>هشدار لغزش قیمت ADTV</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={liveRiskSettings.enableMarkowitzAutoRebalance}
                  onChange={(e) =>
                    onUpdateLiveRiskSettings({
                      ...liveRiskSettings,
                      enableMarkowitzAutoRebalance: e.target.checked,
                    })
                  }
                  className="h-3.5 w-3.5 rounded border-slate-300 text-teal-700"
                />
                <span>تخصیص وزن خودکار مارکویتز</span>
              </label>
            </div>
          )}

          {telegramPanelOpen && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                runTelegramCloudSync(true);
              }}
              className="pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end"
            >
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Chat ID</label>
                <input
                  type="text"
                  dir="ltr"
                  value={telegramChatId}
                  onChange={(e) => setTelegramChatId(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">Bot Token (اختیاری)</label>
                <input
                  type="password"
                  dir="ltr"
                  value={telegramToken}
                  onChange={(e) => setTelegramToken(e.target.value)}
                  placeholder="پیش‌فرض سرور"
                  className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">File ID یا لینک ZIP</label>
                <input
                  type="text"
                  dir="ltr"
                  value={telegramFileId || telegramZipUrl}
                  onChange={(e) => {
                    const v = e.target.value;
                    if (v.startsWith('http')) {
                      setTelegramZipUrl(v);
                      setTelegramFileId('');
                    } else {
                      setTelegramFileId(v);
                      setTelegramZipUrl('');
                    }
                  }}
                  placeholder="اختیاری"
                  className="w-full px-2.5 py-1.5 border border-slate-200 rounded-md font-mono"
                />
              </div>
              <button
                type="submit"
                disabled={isSyncingData}
                className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-md font-medium"
              >
                دریافت با این تنظیمات
              </button>
            </form>
          )}

          {selfTestReport && (
            <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className={selfTestReport.overallStatus === 'PASS' ? 'text-emerald-800 font-semibold' : 'text-rose-800 font-semibold'}>
                نتیجه تست سلامت سیستم: {selfTestReport.overallStatus} ({selfTestReport.passedCount}/{selfTestReport.totalCount})
              </span>
              <button type="button" onClick={() => setSelfTestReport(null)} className="underline text-slate-500">
                بستن
              </button>
            </div>
          )}
        </section>
      )}

      {feedback && (
        <div
          role="alert"
          className={`px-4 py-3 rounded-xl border text-xs flex items-center justify-between gap-2 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
              : 'bg-rose-50 border-rose-200 text-rose-950'
          }`}
        >
          <span>{feedback.msg}</span>
          <button type="button" onClick={() => setFeedback(null)} className="underline shrink-0">
            بستن
          </button>
        </div>
      )}

      {/* 2. Wealthfront / Mercury Net Worth Hero (1 Unified Serene Card) */}
      <section
        aria-label="خلاصه ثروت و ۴ کیف‌پول سبد"
        data-testid="net-worth-hero-card"
        className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5"
      >
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1">
            <div className="text-xs font-medium text-slate-500">
              ارزش کل روز سبد ({practiceMode ? 'حساب تمرین ۶۶ میلیونی' : 'حساب اصلی ۶۶ میلیاردی'})
            </div>
            <div className="flex flex-wrap items-baseline gap-3">
              <span
                className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-950 font-mono tabular-nums"
                dir="ltr"
              >
                {formatScaledCapital(pb.totalEquityToman)}
              </span>
              <span className="text-sm font-medium text-slate-500">تومان</span>
              <span className="text-xs text-slate-500">
                · معادل{' '}
                <strong className="font-mono tabular-nums text-slate-800" dir="ltr">
                  {Math.round(pb.totalGoldEquivalentUnits).toLocaleString('en-US')}
                </strong>{' '}
                واحد طلا
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
            <div>
              <span className="text-slate-500">سهام و صندوق‌های باز: </span>
              <strong className="font-mono tabular-nums text-slate-900" dir="ltr">
                {formatScaledCapital(pb.positionsMarketValue)}
              </strong>
            </div>
            <span className="text-slate-300" aria-hidden="true">·</span>
            <div>
              <span className="text-slate-500">تناسب فعلی: </span>
              <strong className="font-mono tabular-nums text-amber-800" dir="ltr">
                {pb.actualGoldParkPct.toFixed(0)}% طلا
              </strong>
              {' / '}
              <strong className="font-mono tabular-nums text-teal-800" dir="ltr">
                {pb.actualFixedPct.toFixed(0)}% ثابت
              </strong>
            </div>
          </div>
        </div>

        {/* Sleek Single-Line 4-Wallet Allocation Bar */}
        <div className="space-y-3">
          <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden flex">
            <div
              className="bg-amber-600 h-full transition-all"
              style={{ width: `${shieldPct}%` }}
              title="سپر طلا"
            />
            <div
              className="bg-amber-400 h-full transition-all"
              style={{ width: `${goldParkPct}%` }}
              title="پارک طلا (۶۰٪)"
            />
            <div
              className="bg-teal-600 h-full transition-all"
              style={{ width: `${fixedPct}%` }}
              title="درآمد ثابت شکار (۴۰٪)"
            />
            {positionsPct > 0 && (
              <div
                className="bg-sky-600 h-full transition-all"
                style={{ width: `${positionsPct}%` }}
                title="پوزیشن‌های فعال"
              />
            )}
            <div
              className="bg-slate-400 h-full transition-all"
              style={{ width: `${pensionPct}%` }}
              title="قلک مستمری"
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-1">
            <div>
              <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-xs bg-amber-600 inline-block" />
                <span>سپر طلا (دائمی)</span>
              </div>
              <div className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5" dir="ltr">
                {formatScaledCapital(pb.goldShieldValue)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-xs bg-amber-400 inline-block" />
                <span>پارک طلا (هدف ۶۰٪)</span>
              </div>
              <div className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5" dir="ltr">
                {formatScaledCapital(pb.goldParkValue)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-xs bg-teal-600 inline-block" />
                <span>درآمد ثابت شکار (قدرت خرید)</span>
              </div>
              <div className="text-sm font-bold font-mono tabular-nums text-teal-900 mt-0.5" dir="ltr">
                {formatScaledCapital(pb.fixedHunterCash)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-xs bg-slate-400 inline-block" />
                <span>قلک مستمری (۵.۵٪ سود)</span>
              </div>
              <div className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5" dir="ltr">
                {formatScaledCapital(pb.safeSkimVault)}
              </div>
            </div>
          </div>
        </div>

        {/* Pending T+1 / T+2 Settlements (only visible when > 0) */}
        {pendingSettlements.length > 0 && (
          <div className="pt-4 border-t border-slate-100 space-y-2">
            {pendingSettlements.map((st) => (
              <div
                key={st.id}
                className="flex flex-wrap items-center justify-between gap-3 bg-amber-50/70 border border-amber-200 rounded-lg px-3.5 py-2.5 text-xs"
              >
                <div className="text-amber-950">
                  <strong>تسویه در انتظار ({st.settlementCycleLabel ?? 'T+1'}): </strong>
                  فروش {st.symbol} به مبلغ{' '}
                  <span className="font-mono tabular-nums font-bold" dir="ltr">
                    {formatCompactToman(st.netProceeds)}
                  </span>{' '}
                  · تاریخ آزادسازی: <span className="font-mono">{st.unlockBusinessJDate}</span>
                </div>
                <button
                  type="button"
                  onClick={() => handleCompleteSettlement(st.id)}
                  className="px-3 py-1.5 text-xs font-semibold bg-amber-700 hover:bg-amber-800 text-white rounded-md whitespace-nowrap"
                >
                  تأیید واریز وجه به سبد
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 2.5 Interactive 60/40 Portfolio Allocation Data Visualization & Rebalance Slider */}
      <PortfolioAllocation6040Card
        ctx={ctx}
        vault={safeVault}
        onUpdateVault={onUpdateVault}
        onNotifyAction={onNotifyAction}
      />

      {/* 3. Today's Signals & Strategic Multi-Tranche Command Hub */}
      <section
        aria-label="فرمان‌های امروز و نقشه پله‌های استراتژیک"
        data-testid="today-signals-section"
        className="space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              سیگنال‌ها و نقشه پله‌های استراتژیک
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              استراتژی فعال: <span className="font-medium text-slate-700">{snapshot.strategy.labelFa}</span>
            </p>
          </div>

          {hasRealGoldData && (
            <div
              role="group"
              aria-label="فیلتر سیگنال‌ها"
              className="inline-flex items-center p-1 bg-slate-100 rounded-lg text-xs"
            >
              <button
                type="button"
                data-testid="signals-tab-actionable"
                aria-pressed={signalTab === 'ACTIONABLE'}
                onClick={() => setSignalTab('ACTIONABLE')}
                className={`px-3 py-1.5 rounded-md font-medium transition-colors whitespace-nowrap ${
                  signalTab === 'ACTIONABLE'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                فرمان‌های امروز ({actionableSignals.length})
              </button>
              <button
                type="button"
                data-testid="signals-tab-watch"
                aria-pressed={signalTab === 'WATCH'}
                onClick={() => setSignalTab('WATCH')}
                className={`px-3 py-1.5 rounded-md font-medium transition-colors whitespace-nowrap ${
                  signalTab === 'WATCH'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                پله ۲ و ۳ / زیرنظر ({watchSignals.length})
              </button>
              <button
                type="button"
                data-testid="signals-tab-all"
                aria-pressed={signalTab === 'ALL'}
                onClick={() => setSignalTab('ALL')}
                className={`px-3 py-1.5 rounded-md font-medium transition-colors whitespace-nowrap ${
                  signalTab === 'ALL'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                همه ({snapshot.signals.length})
              </button>
            </div>
          )}
        </div>

        {/* Adaptive State A: Waiting for real market data */}
        {!hasRealGoldData ? (
          <div
            data-testid="empty-data-cta-card"
            className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-5"
          >
            <div className="space-y-1.5 max-w-xl">
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-800">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>در انتظار فایل واقعی بازار برای صدور سیگنال</span>
              </div>
              <h3 className="text-base sm:text-lg font-bold text-slate-900">
                دیتای روزانه را وارد کنید تا فرمان خرید، فروش و پله‌های استراتژیک روشن شود
              </h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                این سیستم هیچ داده مصنوعی تولید نمی‌کند. آخرین فایل ZIP را از تلگرام دریافت کنید یا فایل قیمت‌های واقعی (CSV/ZIP) را انتخاب کنید. همچنین هر زمان بخواهید می‌توانید مستقیم وارد «میز اجرا» شوید و با قیمت زنده TSETMC سفارش خود را زمان‌بندی کنید.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                disabled={isSyncingData}
                onClick={() => runTelegramCloudSync(false)}
                className="px-4 py-2.5 text-xs font-semibold bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
              >
                <CloudDownload className="w-4 h-4" />
                <span>{isSyncingData ? 'در حال دریافت...' : 'دریافت از تلگرام'}</span>
              </button>
              <button
                type="button"
                onClick={() => zipInputRef.current?.click()}
                className="px-3.5 py-2.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg transition-colors whitespace-nowrap"
              >
                انتخاب ZIP
              </button>
              <button
                type="button"
                onClick={() => csvInputRef.current?.click()}
                className="px-3.5 py-2.5 text-xs font-medium bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg transition-colors whitespace-nowrap"
              >
                انتخاب CSV
              </button>
            </div>
          </div>
        ) : visibleSignals.length === 0 && signalTab === 'ACTIONABLE' ? (
          /* Adaptive State B: Calm HOLD day (80% of days) */
          <div
            data-testid="calm-hold-day-card"
            className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4"
          >
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs font-semibold text-teal-800">
                <ShieldCheck className="w-4 h-4" />
                <span>سبد در وضعیت متعادل است</span>
              </div>
              <h3 className="text-base font-bold text-slate-900">
                امروز فرمان خرید یا فروش جدیدی نداریم — دست نزنید
              </h3>
              <p className="text-xs text-slate-600">
                برای مشاهده وضعیت پله ۲ و ۳ نمادهای موجود یا شرط ورود نمادهای زیرنظر، تب «پله ۲ و ۳ / زیرنظر» را ببینید.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setSignalTab('WATCH')}
                className="px-3.5 py-2 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg transition-colors whitespace-nowrap"
              >
                مشاهده زیرنظر ({watchSignals.length})
              </button>
              <button
                type="button"
                onClick={() =>
                  onSendToExecutionAdvisor({
                    symbol: 'عیار',
                    side: 'SELL',
                    shares: practiceMode ? 20_000 : 200_000,
                    reasonFa: 'زمان‌بندی دستی از صفحه امروز',
                  })
                }
                className="px-3.5 py-2 text-xs font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 rounded-lg transition-colors whitespace-nowrap"
              >
                میز اجرای دستی ←
              </button>
            </div>
          </div>
        ) : (
          /* Adaptive State C: Clean Brokerage Signal Cards with Multi-Tranche Roadmap & All-In Cost Receipt */
          <div className="space-y-3">
            {visibleSignals.map((sig) => {
              const isBuy = sig.side === 'BUY';
              const receipt = sig.costReceipt;
              const roadmapOpen = expandedRoadmapId === sig.id || sig.actionable;
              const isSkipping = skipFormId === sig.id;
              const entrySteps = (sig.tranchePlan ?? []).filter((s) => s.kind === 'ENTRY');
              const exitSteps = (sig.tranchePlan ?? []).filter((s) => s.kind === 'EXIT');

              return (
                <article
                  key={sig.id}
                  data-testid={`signal-card-${sig.symbol}`}
                  className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4"
                >
                  {/* Top Row: Symbol, Action, Primary CTA */}
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <strong className="text-base font-bold text-slate-950">
                          {sig.symbol}
                        </strong>
                        <span className="text-slate-500">{sig.nameFa}</span>
                        <span className="text-slate-300" aria-hidden="true">·</span>
                        <span
                          className={`font-semibold ${
                            !sig.actionable
                              ? 'text-slate-600'
                              : isBuy
                              ? 'text-teal-800'
                              : 'text-rose-800'
                          }`}
                        >
                          {sig.signalLabelFa}
                        </span>
                        {sig.heldShares > 0 && (
                          <>
                            <span className="text-slate-300" aria-hidden="true">·</span>
                            <span className="text-slate-600 font-mono tabular-nums" dir="ltr">
                              موجودی: {sig.heldShares.toLocaleString('en-US')} ({sig.unrealizedPnlPct >= 0 ? '+' : ''}
                              {sig.unrealizedPnlPct.toFixed(1)}%)
                            </span>
                          </>
                        )}
                      </div>
                      <p className="text-xs text-slate-600 leading-relaxed">{sig.reason}</p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        data-testid={`signal-execute-btn-${sig.symbol}`}
                        onClick={() =>
                          onSendToExecutionAdvisor({
                            symbol: sig.symbol,
                            side: sig.side,
                            shares:
                              sig.suggestedShares > 0
                                ? sig.suggestedShares
                                : sig.heldShares > 0
                                ? sig.heldShares
                                : practiceMode
                                ? 20_000
                                : 100_000,
                            reasonFa: `${sig.signalLabelFa} — ${sig.reason}`,
                          })
                        }
                        className={`px-4 py-2 text-xs font-semibold rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                          sig.actionable
                            ? isBuy
                              ? 'bg-teal-700 hover:bg-teal-800 text-white'
                              : 'bg-rose-700 hover:bg-rose-800 text-white'
                            : 'bg-slate-100 hover:bg-slate-200 text-slate-800'
                        }`}
                      >
                        <span>
                          {sig.actionable
                            ? 'اجرای پله‌ای و رسید دقیق'
                            : 'بررسی در میز اجرا'}
                        </span>
                        <ArrowUpLeft className="w-3.5 h-3.5" />
                      </button>

                      {sig.actionable && (
                        <button
                          type="button"
                          onClick={() => {
                            setSkipFormId(isSkipping ? null : sig.id);
                            setSkipReason('');
                          }}
                          className="px-2.5 py-2 text-xs font-medium text-slate-500 hover:text-slate-800 rounded-lg whitespace-nowrap"
                        >
                          رد سیگنال
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Compact ADTV Slippage Alert on BUY signals when active & threshold exceeded */}
                  {isBuy && liveRiskSettings.enableAdtvSlippageAlert && sig.suggestedShares > 0 && (
                    <AdtvSlippageAlertBanner
                      compact
                      enabled={liveRiskSettings.enableAdtvSlippageAlert}
                      testId={`signal-adtv-alert-${sig.symbol}`}
                      assessment={evaluateAdtvSlippageAlert({
                        symbol: sig.symbol,
                        side: 'BUY',
                        orderShares: sig.suggestedShares,
                        priceToman: sig.suggestedPrice,
                        bars: ctx.datasets[sig.symbol],
                        warningThresholdPct: liveRiskSettings.adtvWarningThresholdPct,
                        criticalThresholdPct: liveRiskSettings.adtvCriticalThresholdPct,
                      })}
                    />
                  )}

                  {/* All-In Financial Cost Summary Strip (exact payable / net receivable) */}
                  {receipt && receipt.grossToman > 0 && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-slate-100 text-xs">
                      <div>
                        <div className="text-[11px] text-slate-500">حجم و نرخ فعلی</div>
                        <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5" dir="ltr">
                          {receipt.shares.toLocaleString('en-US')} × {Math.round(receipt.priceToman).toLocaleString('en-US')} T
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">
                          کارمزد ({receipt.commissionRatePct.toFixed(3)}%) + اسلیپیج ({receipt.slippagePct}%)
                        </div>
                        <div className="font-mono tabular-nums font-medium text-slate-800 mt-0.5" dir="ltr">
                          {formatCompactToman(receipt.expectedFrictionToman)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">
                          {isBuy ? 'پرداختی کل (با حاشیه خطای ۰.۵٪)' : 'خالص واریزی واقعی'}
                        </div>
                        <div
                          className={`font-mono tabular-nums font-bold mt-0.5 ${
                            isBuy ? 'text-slate-950' : 'text-teal-800'
                          }`}
                          dir="ltr"
                        >
                          {formatCompactToman(
                            isBuy ? receipt.worstCaseNetToman : receipt.expectedNetToman
                          )}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-500">
                          {isBuy ? 'بهای تمام‌شده هر سهم (سر‌به‌سر)' : 'نرخ فروش خالص هر سهم'}
                        </div>
                        <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5" dir="ltr">
                          {receipt.effectivePricePerShareToman.toLocaleString('en-US', {
                            maximumFractionDigits: 1,
                          })}{' '}
                          تومان
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Scientific 4-Filter Position Sizing Transparency Line (BUY signals) */}
                  {isBuy && sig.sizingBreakdown && (
                    <div
                      data-testid={`signal-sizing-breakdown-${sig.symbol}`}
                      className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-slate-100 text-[11px] text-slate-600"
                    >
                      <span>{sig.sizingBreakdown.summaryFa}</span>
                      <span className="font-mono tabular-nums text-slate-700" dir="ltr">
                        سقف نماد: {formatCompactToman(sig.sizingBreakdown.totalSymbolCapToman)}
                      </span>
                    </div>
                  )}

                  {/* Strategic Multi-Tranche Roadmap (پله ۱ ← پله ۲ ← پله ۳ و خروج ۷۵٪/۸۵٪) */}
                  {entrySteps.length > 0 && (
                    <div className="pt-3 border-t border-slate-100 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <span className="font-semibold text-slate-700">
                          نقشه پله‌های استراتژیک چندروزه:{' '}
                          <span className="font-normal text-slate-500">
                            {sig.nextTrancheTriggerFa}
                          </span>
                        </span>
                        {!sig.actionable && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedRoadmapId(roadmapOpen ? null : sig.id)
                            }
                            className="text-teal-800 hover:underline whitespace-nowrap"
                          >
                            {roadmapOpen ? 'بستن جزئیات پله‌ها' : 'نمایش پله ۱ تا ۳'}
                          </button>
                        )}
                      </div>

                      {roadmapOpen && (
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-2 pt-1">
                          {entrySteps.map((step) => (
                            <div
                              key={`entry-${step.stepNumber}`}
                              className={`px-3 py-2 rounded-lg border text-[11px] space-y-0.5 ${
                                step.status === 'DONE'
                                  ? 'bg-emerald-50/50 border-emerald-200 text-emerald-950'
                                  : step.status === 'READY_NOW'
                                  ? 'bg-teal-50/70 border-teal-300 text-teal-950'
                                  : 'bg-slate-50/70 border-slate-200 text-slate-700'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2 font-semibold">
                                <span className="flex items-center gap-1">
                                  {step.status === 'DONE' ? (
                                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                                  ) : null}
                                  {step.labelFa}
                                </span>
                                <span className="font-mono tabular-nums text-[10px]" dir="ltr">
                                  {formatCompactToman(step.estimatedValueToman)}
                                </span>
                              </div>
                              <div className="text-[11px] opacity-85 leading-relaxed">
                                {step.triggerConditionFa}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {roadmapOpen && exitSteps.length > 0 && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {exitSteps.map((step) => (
                            <div
                              key={`exit-${step.stepNumber}`}
                              className={`px-3 py-2 rounded-lg border text-[11px] flex items-center justify-between gap-2 ${
                                step.status === 'READY_NOW'
                                  ? 'bg-rose-50/70 border-rose-200 text-rose-950'
                                  : 'bg-slate-50/50 border-slate-200 text-slate-600'
                              }`}
                            >
                              <div>
                                <strong className="font-semibold">{step.labelFa}: </strong>
                                <span>{step.triggerConditionFa}</span>
                              </div>
                              <span className="font-mono tabular-nums shrink-0" dir="ltr">
                                {formatCompactToman(step.estimatedValueToman)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Optional Inline Skip Reason Form */}
                  {isSkipping && (
                    <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={skipReason}
                        onChange={(e) => setSkipReason(e.target.value)}
                        placeholder="دلیل کوتاه رد سیگنال (برای ثبت در دفتر حسابرسی)..."
                        className="flex-1 min-w-[220px] px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:border-teal-600 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => handleSkipSignal(sig)}
                        className="px-3 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-lg"
                      >
                        ثبت رد سیگنال
                      </button>
                      <button
                        type="button"
                        onClick={() => setSkipFormId(null)}
                        className="px-2.5 py-1.5 text-xs text-slate-600 hover:text-slate-900"
                      >
                        انصراف
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      <ConfirmModal
        open={confirmResetOpen}
        title="بازنشانی ساختار ۴ کیف‌پولی سبد"
        description={`آیا مطمئن هستید که می‌خواهید ${
          practiceMode ? 'سبد تمرین ۶۶ میلیونی' : 'سبد اصلی ۶۶ میلیاردی'
        } را به حالت اولیه بازنشانی کنید؟ (تا ۱۵ مرحله قابل بازگشت با Undo است)`}
        confirmLabel="بله، بازنشانی شود"
        tone="rose"
        onConfirm={handleResetVault}
        onCancel={() => setConfirmResetOpen(false)}
      />
    </div>
  );
}
