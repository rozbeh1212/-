'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { PrecomputedMarket } from '@/lib/quant/backtestEngine';
import {
  inferSymbolFromFilename,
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
  getBubbleThresholdForCategory,
  parseNumericInput,
  validateOrderEntry,
} from '@/lib/quant/orderValidation';
import {
  DEFAULT_GOLD_PRICE_TOMAN,
  evaluateMarketDataFreshness,
  formatScaledCapital,
  formatTomanAndRial,
  getTehranMarketStatus,
  tomanToRial,
} from '@/lib/quant/persianFormat';
import {
  accruePmsFixedIncome,
  completePendingSettlement,
  createV281InitialVault,
  importVaultFromJson,
  normalizeVaultState,
  recordManualOverrideSkip,
  recordPmsTrade,
} from '@/lib/quant/pmsEngine';
import { GOLD_ETF_SYMBOLS, REGISTRY_MAP, REGISTRY_V11 } from '@/lib/quant/registry';
import {
  runSystemHealthSelfTest,
  SystemSelfTestReport,
} from '@/lib/quant/selfTest';
import {
  QuantPackageMetadata,
  RealMacroDataset,
  RealUploadedSymbolEntry,
  UsdMetadata,
  VaultState,
} from '@/lib/quant/types';
import {
  buildLeveragedPanelData,
  LEVERAGED_NAV_BUBBLE_THRESHOLD_PCT,
} from '@/lib/quant/leveragedAnalytics';
import { CoachActionType } from '@/lib/quant/bankerCoach';
import ConfirmModal from '@/components/ConfirmModal';
import { GlossaryTerm } from '@/components/BankerGlossaryProvider';
import LeveragedWavePanel from '@/components/LeveragedWavePanel';
import NavBubbleValidator from '@/components/NavBubbleValidator';
import UnifiedDecisionCard from '@/components/UnifiedDecisionCard';
import {
  Activity,
  AlertTriangle,
  ArrowRightLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  CloudDownload,
  Copy,
  Download,
  FileArchive,
  FileSpreadsheet,
  Lock,
  RefreshCw,
  RotateCcw,
  Send,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  SlidersHorizontal,
  Unlock,
  Upload,
  XCircle,
} from 'lucide-react';

interface UnifiedCockpitViewProps {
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
  leveragedNavInputs?: Record<string, string>;
  onChangeLeveragedNav?: (symbol: string, value: string) => void;
  onApplyCustomData: (
    entries: Record<string, RealUploadedSymbolEntry>,
    sourceDescriptions: string[],
    macro?: RealMacroDataset,
    metadata?: {
      quantMetadata?: QuantPackageMetadata;
      usdMetadata?: UsdMetadata;
    }
  ) => void;
  uiMode?: 'simple' | 'pro';
  onChangeUiMode?: (mode: 'simple' | 'pro') => void;
  onSendToExecutionAdvisor?: (req: {
    symbol: string;
    side: 'BUY' | 'SELL';
    shares: number;
    reasonFa?: string;
  }) => void;
}

const BROKER_LIMIT_WARNING =
  'در کارگزاری حتماً نوع سفارش را روی حالت [قیمت مشخص / محدود] بگذارید و هرگز گزینه [به قیمت بازار] را انتخاب نکنید.';

type ConfirmModalKind = 'RESET' | 'STRATEGY' | 'OVERRIDE_SIGNAL' | 'OVERRIDE_OFFSYSTEM' | null;

function CopyBtn({
  id,
  value,
  label,
  copiedId,
  onCopy,
}: {
  id: string;
  value: string;
  label: string;
  copiedId: string | null;
  onCopy: (id: string, val: string) => void;
}) {
  const copied = copiedId === id;
  return (
    <button
      type="button"
      onClick={() => onCopy(id, value)}
      className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
        copied
          ? 'bg-teal-50 text-teal-800 border border-teal-300'
          : 'bg-slate-100 hover:bg-slate-200 text-slate-800 border border-transparent'
      }`}
    >
      {copied ? (
        <>
          <Check className="w-3 h-3 text-teal-700" />
          کپی شد!
        </>
      ) : (
        <>
          <Copy className="w-3 h-3" />
          {label}
        </>
      )}
    </button>
  );
}

export default function UnifiedCockpitView({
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
  leveragedNavInputs,
  onChangeLeveragedNav,
  onApplyCustomData,
  uiMode = 'simple',
  onChangeUiMode,
  onSendToExecutionAdvisor,
}: UnifiedCockpitViewProps) {
  const safeVault = useMemo(() => normalizeVaultState(vault), [vault]);
  const vaultFileName = practiceMode ? 'vault_practice_v28.json' : 'vault_main_v28.json';
  const isPro = uiMode === 'pro';

  // Refs
  const zipInputRef = useRef<HTMLInputElement>(null);
  const csvInputRef = useRef<HTMLInputElement>(null);
  const vaultImportRef = useRef<HTMLInputElement>(null);
  const ticketSectionRef = useRef<HTMLDivElement>(null);
  const leveragedSectionRef = useRef<HTMLDivElement>(null);

  // Sync, Tools Drawer & Self-Test State
  const [isSyncingData, setIsSyncingData] = useState(false);
  const [isBackingUpVault, setIsBackingUpVault] = useState(false);
  const [toolsDrawerOpen, setToolsDrawerOpen] = useState(false);
  const [telegramPanelOpen, setTelegramPanelOpen] = useState(false);
  const [telegramChatId, setTelegramChatId] = useState('1833916418');
  const [telegramToken, setTelegramToken] = useState('');
  const [telegramFileId, setTelegramFileId] = useState('');
  const [telegramZipUrl, setTelegramZipUrl] = useState('');
  const [selfTestReport, setSelfTestReport] = useState<SystemSelfTestReport | null>(null);

  // Plain-Persian Guide & Local Leveraged NAV fallback state
  const [guideOpen, setGuideOpen] = useState(false);
  const [leveragedCollapsedOpen, setLeveragedCollapsedOpen] = useState(false);
  const [localLeveragedNavInputs, setLocalLeveragedNavInputs] = useState<Record<string, string>>(
    {}
  );
  const effectiveLeveragedNavInputs = leveragedNavInputs ?? localLeveragedNavInputs;
  const handleLeveragedNavChange = (symbol: string, value: string) => {
    if (onChangeLeveragedNav) {
      onChangeLeveragedNav(symbol, value);
    } else {
      setLocalLeveragedNavInputs((prev) => ({ ...prev, [symbol]: value }));
    }
  };

  // Collapsible Accordions (Progressive Disclosure)
  const [ticketAccordionOpen, setTicketAccordionOpen] = useState(true);
  const [strategyAccordionOpen, setStrategyAccordionOpen] = useState(false);
  const [auditAccordionOpen, setAuditAccordionOpen] = useState(false);

  // Strategy Lock & Confirm Modal
  const [strategyUnlocked, setStrategyUnlocked] = useState(false);
  const [pendingStrategySwitch, setPendingStrategySwitch] = useState<LiveStrategyId | null>(null);
  const [confirmModal, setConfirmModal] = useState<ConfirmModalKind>(null);
  const [pendingOverrideAction, setPendingOverrideAction] = useState<{
    sig: LiveSignalItem;
    kind: 'EXECUTE' | 'SKIP';
  } | null>(null);

  // Signal Ticket + Manual Override State
  const [selectedSignalId, setSelectedSignalId] = useState<string | null>(null);
  const [signalFilter, setSignalFilter] = useState<'ACTIONABLE' | 'ALL' | 'LEVERAGED'>(
    'ACTIONABLE'
  );
  const [overrideOpenBySignal, setOverrideOpenBySignal] = useState<Record<string, boolean>>({});
  const [overrideReasonBySignal, setOverrideReasonBySignal] = useState<Record<string, string>>({});
  const [ticketSharesBySignal, setTicketSharesBySignal] = useState<Record<string, string>>({});
  const [ticketPriceBySignal, setTicketPriceBySignal] = useState<Record<string, string>>({});
  const [ticketNavBySignal, setTicketNavBySignal] = useState<Record<string, string>>({});
  const [ticketBoardBySignal, setTicketBoardBySignal] = useState<Record<string, string>>({});
  const [ticketBubbleConfirmKey, setTicketBubbleConfirmKey] = useState<string | null>(null);

  // Off-system manual override form (unit strictly Tomans — default 4,348 T)
  const [offSystemOpen, setOffSystemOpen] = useState(false);
  const [offSym, setOffSym] = useState('استیل');
  const [offSide, setOffSide] = useState<'BUY' | 'SELL'>('BUY');
  const [offQty, setOffQty] = useState(() => (practiceMode ? '200' : '20000'));
  const [offPrice, setOffPrice] = useState(String(DEFAULT_GOLD_PRICE_TOMAN));
  const [offNav, setOffNav] = useState('');
  const [offBoard, setOffBoard] = useState('');
  const [offReason, setOffReason] = useState('');
  const [offConfirmFlag, setOffConfirmFlag] = useState<'TYPO' | 'BUBBLE' | null>(null);

  // Audit log filter
  const [auditFilter, setAuditFilter] = useState<
    'ALL' | 'SYSTEM' | 'OVERRIDE' | 'SETTLEMENT'
  >('ALL');

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(
    null
  );

  // Live Tehran Market Clock (hydration-safe)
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

  // Stateless Command Snapshot (Signals + 4-Wallet Summary + Shadow Compare)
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

  const leveragedPanelSummary = useMemo(
    () =>
      buildLeveragedPanelData(
        ctx,
        effectiveLeveragedNavInputs,
        LEVERAGED_NAV_BUBBLE_THRESHOLD_PCT
      ),
    [ctx, effectiveLeveragedNavInputs]
  );

  const lastCalendar = ctx.calendar[ctx.calendar.length - 1] ?? {
    date: marketClock.tehranIsoDate,
    jDate: marketClock.tehranJDate,
    jYear: 1405,
    jMonth: 8,
    jDay: 6,
  };
  const lastIdx = Math.max(0, ctx.calendar.length - 1);
  const latestAkhza = ctx.macro[ctx.macro.length - 1]?.akhzaAnnualRate ?? 0.385;

  // Guard automatic 365-day accrual so Undo or Import is never immediately overwritten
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
      const res = accruePmsFixedIncome(
        safeVault,
        lastCalendar.date,
        latestAkhza,
        true
      );
      if (res.daysAccrued > 0) {
        onUpdateVault(res.updatedVault, false);
      }
    }
    // Intentionally scoped to calendar advancement vs undo generation
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastCalendar.date, accruedDaysPending, undoGeneration]);

  const handleCopy = async (id: string, val: string) => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedId(id);
      window.setTimeout(() => {
        setCopiedId((cur) => (cur === id ? null : cur));
      }, 1600);
    } catch {
      setFeedback({
        type: 'err',
        msg: 'دسترسی به کلیپ‌بورد در مرورگر مسدود است؛ مقدار را دستی کپی کنید.',
      });
    }
  };

  const handleRunSelfTest = () => {
    const report = runSystemHealthSelfTest();
    setSelfTestReport(report);
    const failedCount = report.totalCount - report.passedCount;
    setFeedback({
      type: report.overallStatus === 'PASS' ? 'ok' : 'err',
      msg:
        report.overallStatus === 'PASS'
          ? `تست سلامت سیستم با موفقیت کامل پاس شد (${report.passedCount} از ${report.totalCount} PASS).`
          : `تست سلامت سیستم خطا شناسایی کرد (${failedCount} FAIL).`,
    });
  };

  // Live Data Handlers (ZIP / CSV / Telegram)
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
        setFeedback({
          type: 'err',
          msg: 'در فایل ZIP هیچ داده معتبر PRICE/OWN یا ماکرو یافت نشد.',
        });
      } else {
        onApplyCustomData(
          parsed.parsedSymbols,
          [`آرشیو زنده ZIP: ${file.name} (${symCount} نماد)`],
          parsed.macroDataset,
          {
            quantMetadata: parsed.quantMetadata,
            usdMetadata: parsed.usdMetadata,
          }
        );
        const fxNote = parsed.usdMetadata?.freeMarketUsdToman
          ? ` · دلار آزاد: ${Math.round(parsed.usdMetadata.freeMarketUsdToman).toLocaleString('en-US')} تومان`
          : '';
        setFeedback({
          type: 'ok',
          msg: `آپدیت زنده انجام شد: ${symCount} نماد از ${file.name} خوانده و سیگنال‌ها به‌روزرسانی شدند${fxNote}.`,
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
          priceMap.set(inferSymbolFromFilename(f.name), { text: txt, fileName: f.name });
        } else if (
          firstLine.includes('inst_buy_vol') ||
          firstLine.includes('retail_buy_vol')
        ) {
          ownMap.set(inferSymbolFromFilename(f.name), { text: txt, fileName: f.name });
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
        setFeedback({
          type: 'err',
          msg: 'فایل CSV معتبر PRICE یا ماکرو تشخیص داده نشد.',
        });
      } else {
        onApplyCustomData(entries, desc, macroDataset);
        setFeedback({
          type: 'ok',
          msg: `داده واقعی ${count} نماد (${Object.keys(entries).join('، ')}) با موفقیت به‌روزرسانی شد.`,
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
      if (symCount === 0 && !json.macroDataset) {
        setFeedback({
          type: 'err',
          msg: 'آرشیو دریافتی از تلگرام فاقد فایل‌های PRICE معتبر بود.',
        });
        return;
      }

      onApplyCustomData(
        json.parsedSymbols,
        [
          `همگام‌سازی ابری تلگرام (${json.fileName ?? 'Banker_Quant_DB.zip'} · ${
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
      setTelegramPanelOpen(false);
      const fxNote = json.usdMetadata?.freeMarketUsdToman
        ? ` · دلار آزاد: ${Math.round(json.usdMetadata.freeMarketUsdToman).toLocaleString('en-US')} تومان`
        : '';
      setFeedback({
        type: 'ok',
        msg: `دیتابیس تلگرام (${json.fileName ?? 'ZIP'} از مسیر ${
          json.sourceMethod ?? 'Telegram'
        }) با ${symCount} نماد واقعی همگام‌سازی شد${fxNote}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'خطا در اتصال به سرویس همگام‌سازی تلگرام.',
      });
    } finally {
      setIsSyncingData(false);
    }
  };

  const handleTelegramSync = async (e: React.FormEvent) => {
    e.preventDefault();
    await runTelegramCloudSync(true);
  };

  const executeStrategySwitch = (targetId: LiveStrategyId) => {
    onChangeActiveStrategyId(targetId);
    setPendingStrategySwitch(null);
    setStrategyUnlocked(false);
    setConfirmModal(null);
    const chosen = EXECUTION_STRATEGY_CATALOG.find((s) => s.id === targetId);
    setFeedback({
      type: 'ok',
      msg: `موتور اجرایی زنده به «${chosen?.codeKey ?? targetId}» تغییر یافت. حسابداری ${vaultFileName} بدون دستکاری حفظ شد.`,
    });
  };

  const executeResetV281Vault = () => {
    const cap = practiceMode ? 66_000_000 : 66_000_000_000;
    const next = createV281InitialVault(
      cap,
      lastCalendar.date,
      snapshot.portfolioBalance.liveGoldPriceToman,
      practiceMode
    );
    skipAutoAccrualRef.current = false;
    onUpdateVault(next, true);
    setConfirmModal(null);
    setFeedback({
      type: 'ok',
      msg: practiceMode
        ? 'سبد تمرین ۶۶ میلیونی (vault_practice_v28.json) با ساختار ۴ کیف‌پولی V28.1 بازنشانی شد.'
        : 'سبد اصلی ۶۶ میلیاردی (vault_main_v28.json) با ساختار ۴ کیف‌پولی V28.1 بازنشانی شد.',
    });
  };

  const handleManualAccrue365 = () => {
    skipAutoAccrualRef.current = false;
    const res = accruePmsFixedIncome(safeVault, lastCalendar.date, latestAkhza, true);
    onUpdateVault(res.updatedVault, res.daysAccrued > 0);
    setFeedback({
      type: 'ok',
      msg:
        res.daysAccrued > 0
          ? `سود روزشمار ${res.daysAccrued} روز (${formatScaledCapital(res.accruedAmount)} تومان) محاسبه و به مانده درآمد ثابت/مستمری افزوده شد.`
          : `محاسبه سود روزشمار ۳۶۵ روزه تا تاریخ ${lastCalendar.jDate} کاملاً به‌روز است.`,
    });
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
      msg: `تسویه T+1 تکمیل شد: قلک مستمری +${formatScaledCapital(res.toSkim)} · پارک طلا +${formatScaledCapital(res.toGold)} · درآمد ثابت +${formatScaledCapital(res.toFixed)}.`,
    });
  };

  const executeSignalOrder = (
    sig: LiveSignalItem,
    mode: 'SYSTEM_RECOMMENDED' | 'MANUAL_REAL_PRICE' | 'MANUAL_OVERRIDE',
    bypassBubbleGate = false,
    bypassOverrideModal = false
  ) => {
    const isManualOrOverride = mode !== 'SYSTEM_RECOMMENDED';
    const shares = isManualOrOverride
      ? parseNumericInput(ticketSharesBySignal[sig.id] ?? String(sig.suggestedShares)) ??
        sig.suggestedShares
      : sig.suggestedShares;
    const price = isManualOrOverride
      ? parseNumericInput(ticketPriceBySignal[sig.id] ?? String(Math.round(sig.suggestedPrice))) ??
        sig.suggestedPrice
      : sig.suggestedPrice;

    const navRaw = ticketNavBySignal[sig.id] ?? '';
    const boardRaw = ticketBoardBySignal[sig.id] ?? '';
    const parsedBoard = parseNumericInput(boardRaw);
    const marketRial =
      parsedBoard !== null && parsedBoard > 0 ? parsedBoard : tomanToRial(price);

    const validation = validateOrderEntry({
      side: sig.side,
      shares,
      orderPriceToman: price,
      referencePriceToman: sig.suggestedPrice,
      navInput: navRaw,
      liveMarketPriceRial: marketRial,
      category: sig.category,
    });

    if (validation.hardError) {
      setFeedback({ type: 'err', msg: validation.hardError });
      return;
    }
    if (validation.requiresBubbleConfirm && !bypassBubbleGate) {
      setTicketBubbleConfirmKey(`${sig.id}:${mode}`);
      return;
    }

    const overrideReason = overrideReasonBySignal[sig.id] ?? '';
    if (mode === 'MANUAL_OVERRIDE' && !overrideReason.trim()) {
      setFeedback({
        type: 'err',
        msg: 'در حالت تغییر دستی (Manual Override)، نوشتن دلیل کوتاه الزامی است.',
      });
      return;
    }

    if (mode === 'MANUAL_OVERRIDE' && !bypassOverrideModal) {
      setPendingOverrideAction({ sig, kind: 'EXECUTE' });
      setConfirmModal('OVERRIDE_SIGNAL');
      return;
    }

    const allowGoldParkDraw =
      sig.side === 'BUY' &&
      (sig.sma5AboveSma20By2Pct || mode === 'MANUAL_OVERRIDE');

    const res = recordPmsTrade(safeVault, {
      symbol: sig.symbol,
      side: sig.side,
      shares,
      price,
      date: marketClock.tehranIsoDate || lastCalendar.date,
      jDate: marketClock.tehranJDate || lastCalendar.jDate,
      safeSkimEnabled: snapshot.strategy.flags.Safe_Skim,
      currentBarIdx: lastIdx,
      twoStepSettlement: sig.category !== 'GOLD_BENCHMARK',
      executionSource: mode,
      overrideReason: mode === 'MANUAL_OVERRIDE' ? overrideReason.trim() : undefined,
      strategyId: snapshot.strategy.codeKey,
      systemSuggestedPrice: sig.suggestedPrice,
      systemSuggestedShares: sig.suggestedShares,
      allowGoldParkDraw,
      goldRefPrice: snapshot.portfolioBalance.liveGoldPriceToman,
    });

    if (res.error) {
      setFeedback({ type: 'err', msg: res.error });
      return;
    }

    setTicketBubbleConfirmKey(null);
    setConfirmModal(null);
    setPendingOverrideAction(null);
    onUpdateVault(res.vault, true);
    setFeedback({
      type: 'ok',
      msg: res.createdSettlement
        ? `گام ۱ فروش ${shares.toLocaleString('en-US')} واحد ${sig.symbol} ثبت و در صف تسویه ${
            res.createdSettlement.settlementCycleLabel ?? 'T+1'
          } تا ${res.createdSettlement.unlockBusinessJDate} قفل شد.`
        : `سفارش ${sig.side === 'BUY' ? 'خرید' : 'فروش'} ${shares.toLocaleString('en-US')} واحد ${sig.symbol} با برچسب «${
            mode === 'SYSTEM_RECOMMENDED'
              ? 'سیستمی'
              : mode === 'MANUAL_OVERRIDE'
              ? 'Manual Override'
              : 'قیمت واقعی کارگزاری'
          }» ثبت شد.`,
    });
  };

  const executeRejectSignalOverride = (sig: LiveSignalItem, bypassModal = false) => {
    const reason = (overrideReasonBySignal[sig.id] ?? '').trim();
    if (!reason) {
      setFeedback({
        type: 'err',
        msg: 'برای رد سیگنال با Manual Override، نوشتن دلیل کوتاه الزامی است.',
      });
      return;
    }
    if (!bypassModal) {
      setPendingOverrideAction({ sig, kind: 'SKIP' });
      setConfirmModal('OVERRIDE_SIGNAL');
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
    setOverrideOpenBySignal((prev) => ({ ...prev, [sig.id]: false }));
    setConfirmModal(null);
    setPendingOverrideAction(null);
    setFeedback({
      type: 'ok',
      msg: `سیگنال ${sig.symbol} با برچسب Manual Override در تاریخچه رد و ثبت شد.`,
    });
  };

  const handleOffSystemOverrideSubmit = (
    e: React.FormEvent,
    bypassConfirm = false,
    bypassModal = false
  ) => {
    e.preventDefault();
    const shares = parseNumericInput(offQty) ?? 0;
    const price = parseNumericInput(offPrice) ?? 0;
    const symBars = ctx.datasets[offSym];
    const refPrice = symBars?.[symBars.length - 1]?.adjFinal ?? 0;
    const parsedBoard = parseNumericInput(offBoard);
    const liveRial =
      parsedBoard !== null && parsedBoard > 0 ? parsedBoard : tomanToRial(price);

    const validation = validateOrderEntry({
      side: offSide,
      shares,
      orderPriceToman: price,
      referencePriceToman: refPrice,
      navInput: offNav,
      liveMarketPriceRial: liveRial,
      category: REGISTRY_MAP[offSym]?.category,
    });

    if (validation.hardError) {
      setFeedback({ type: 'err', msg: validation.hardError });
      return;
    }
    if (!offReason.trim()) {
      setFeedback({
        type: 'err',
        msg: 'برای ثبت معامله دستی خارج از سیستم، نوشتن دلیل کوتاه الزامی است.',
      });
      return;
    }
    if (!bypassConfirm && validation.requiresTypoConfirm) {
      setOffConfirmFlag('TYPO');
      return;
    }
    if (!bypassConfirm && validation.requiresBubbleConfirm) {
      setOffConfirmFlag('BUBBLE');
      return;
    }
    if (!bypassModal) {
      setConfirmModal('OVERRIDE_OFFSYSTEM');
      return;
    }

    const res = recordPmsTrade(safeVault, {
      symbol: offSym,
      side: offSide,
      shares,
      price,
      date: marketClock.tehranIsoDate || lastCalendar.date,
      jDate: marketClock.tehranJDate || lastCalendar.jDate,
      safeSkimEnabled: snapshot.strategy.flags.Safe_Skim,
      currentBarIdx: lastIdx,
      twoStepSettlement: true,
      executionSource: 'MANUAL_OVERRIDE',
      overrideReason: offReason.trim(),
      strategyId: snapshot.strategy.codeKey,
      allowGoldParkDraw: offSide === 'BUY',
      goldRefPrice: snapshot.portfolioBalance.liveGoldPriceToman,
    });
    if (res.error) {
      setFeedback({ type: 'err', msg: res.error });
      return;
    }
    setOffConfirmFlag(null);
    setConfirmModal(null);
    setOffSystemOpen(false);
    setOffReason('');
    onUpdateVault(res.vault, true);
    setFeedback({
      type: 'ok',
      msg: `معامله خارج از سیستم (${offSym} — ${offSide === 'BUY' ? 'خرید' : 'فروش'}) با برچسب Manual Override ثبت شد.`,
    });
  };

  const handleExportVault = () => {
    const blob = new Blob([JSON.stringify(safeVault, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = vaultFileName;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSendVaultBackupToTelegram = async () => {
    setIsBackingUpVault(true);
    setFeedback(null);
    try {
      const vaultJsonText = JSON.stringify(safeVault, null, 2);
      const caption = `پشتیبان ${vaultFileName} (${
        practiceMode ? 'تمرین ۶۶M' : 'اصلی ۶۶B'
      }) · کل ارزش سبد: ${formatScaledCapital(
        snapshot.portfolioBalance.totalEquityToman
      )} ت · تاریخ بازار: ${snapshot.latestJDate}`;

      const res = await fetch('/api/telegram-backup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chatId: telegramChatId.trim() || undefined,
          botToken: telegramToken.trim() || undefined,
          fileName: vaultFileName,
          vaultJsonText,
          caption,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        fileName?: string;
        chatId?: string;
      };
      if (!res.ok || !json.ok) {
        setFeedback({
          type: 'err',
          msg: json.error ?? 'ارسال پشتیبان سبد به تلگرام ناموفق بود.',
        });
        return;
      }
      setFeedback({
        type: 'ok',
        msg: `فایل پشتیبان ${json.fileName ?? vaultFileName} با موفقیت به چت تلگرام (${
          json.chatId ?? telegramChatId
        }) ارسال شد.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'خطا در ارسال پشتیبان به تلگرام.',
      });
    } finally {
      setIsBackingUpVault(false);
    }
  };

  const handleImportVault = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const txt = await file.text();
      const parsed = importVaultFromJson(txt);
      if (parsed.error || !parsed.vault) {
        setFeedback({ type: 'err', msg: parsed.error ?? `خطا در بازیابی ${vaultFileName}` });
      } else {
        skipAutoAccrualRef.current = true;
        onUpdateVault({ ...parsed.vault, practiceMode }, true);
        setFeedback({
          type: 'ok',
          msg: `فایل پشتیبان ${file.name} (${parsed.vault.tradeHistory.length} تراکنش) در ${vaultFileName} بازیابی شد.`,
        });
      }
    } catch {
      setFeedback({ type: 'err', msg: 'خطا در خواندن فایل JSON.' });
    } finally {
      e.target.value = '';
    }
  };

  const pendingSettlements = (safeVault.pendingSettlements ?? []).filter(
    (s) => s.status === 'PENDING_T1'
  );
  const actionableSignals = snapshot.signals.filter((s) => s.actionable);
  const leveragedSignals = snapshot.signals.filter((s) => s.category === 'LEVERAGED_ETF');
  const leveragedAssets = useMemo(
    () => REGISTRY_V11.filter((a) => a.category === 'LEVERAGED_ETF'),
    []
  );
  const displayedSignals =
    signalFilter === 'ALL'
      ? snapshot.signals
      : signalFilter === 'LEVERAGED'
      ? leveragedSignals
      : actionableSignals;

  const handleCoachCta = (actionType: CoachActionType) => {
    if (actionType === 'SYNC_DATA') {
      runTelegramCloudSync(false);
      return;
    }
    if (actionType === 'WAIT_BUBBLE_ALERT') {
      setLeveragedCollapsedOpen(true);
      window.setTimeout(() => {
        leveragedSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 40);
      return;
    }
    if (actionType === 'COMPLETE_SETTLEMENT' && pendingSettlements[0]) {
      handleCompleteSettlement(pendingSettlements[0].id);
      return;
    }
    if (actionType === 'EXECUTE_SELL' || actionType === 'EXECUTE_BUY') {
      setTicketAccordionOpen(true);
      window.setTimeout(() => {
        ticketSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 40);
      return;
    }
    setGuideOpen((v) => !v);
  };

  // Audit Summary
  const systemTrades = safeVault.tradeHistory.filter(
    (t) =>
      t.executionSource === 'SYSTEM_RECOMMENDED' ||
      t.executionSource === 'MANUAL_REAL_PRICE' ||
      (!t.executionSource && (t.side === 'BUY' || t.side === 'SELL'))
  );
  const overrideTrades = safeVault.tradeHistory.filter(
    (t) => t.executionSource === 'MANUAL_OVERRIDE' || t.side === 'OVERRIDE_SKIP'
  );
  const systemRealizedPnl = systemTrades.reduce((a, t) => a + t.realizedPnl, 0);
  const overrideRealizedPnl = overrideTrades.reduce((a, t) => a + t.realizedPnl, 0);

  const filteredHistory = safeVault.tradeHistory.filter((t) => {
    if (auditFilter === 'SYSTEM') {
      return (
        t.executionSource === 'SYSTEM_RECOMMENDED' ||
        t.executionSource === 'MANUAL_REAL_PRICE' ||
        (!t.executionSource && (t.side === 'BUY' || t.side === 'SELL'))
      );
    }
    if (auditFilter === 'OVERRIDE') {
      return t.executionSource === 'MANUAL_OVERRIDE' || t.side === 'OVERRIDE_SKIP';
    }
    if (auditFilter === 'SETTLEMENT') {
      return t.executionSource === 'SETTLEMENT_AUTO' || t.side === 'SKIM';
    }
    return true;
  });

  const pb = snapshot.portfolioBalance;
  const activeStrategy = snapshot.strategy;
  const offPriceNum = parseNumericInput(offPrice) ?? 0;
  const hasRealGoldData = !snapshot.blockedByGuard;
  const showToolsTray = isPro || toolsDrawerOpen;

  return (
    <div className="space-y-5 min-w-0">
      {/* Hidden File Inputs Always Mounted So Any Button Trigger Works */}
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

      {/* ====================================================================
          SECTION 1: نوار وضعیت ساده + انتخاب نمای روزمره / حرفه‌ای + ابزارها
         ==================================================================== */}
      <section
        aria-label="نوار وضعیت و تنظیمات نما"
        className="bg-white border border-slate-200 rounded-xl p-4 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span
                className={`inline-flex items-center gap-1 font-semibold ${
                  hasRealGoldData && snapshot.sanity.passed
                    ? 'text-teal-800'
                    : 'text-amber-700'
                }`}
              >
                {hasRealGoldData && snapshot.sanity.passed ? (
                  <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>
                  {hasRealGoldData && snapshot.sanity.passed
                    ? 'دیتای بازار سالم است'
                    : 'منتظر فایل واقعی طلا برای محاسبه'}
                </span>
              </span>

              {hasRealGoldData && (
                <>
                  <span className="text-slate-300">|</span>
                  <span className="text-slate-600">
                    آخرین روز:{' '}
                    <strong className="ltr-isolate font-mono text-slate-900" dir="ltr">
                      {snapshot.latestJDate}
                    </strong>
                  </span>
                </>
              )}

              {hasRealGoldData && dataFreshness.hasData && dataFreshness.isStale && (
                <span
                  data-testid="section1-stale-badge"
                  className="text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md"
                >
                  {dataFreshness.statusLabelFa}
                </span>
              )}

              {isPro && (
                <>
                  <span className="text-slate-300">|</span>
                  <span className="ltr-isolate font-mono font-semibold text-teal-800" dir="ltr">
                    {activeStrategy.codeKey}
                  </span>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
              <span className="inline-flex items-center gap-1">
                <Clock className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                تهران:{' '}
                <strong className="ltr-isolate font-mono text-slate-900" dir="ltr">
                  {marketClock.tehranTimeStr}
                </strong>{' '}
                ({marketClock.weekdayFa})
              </span>
              <span className="text-slate-300">·</span>
              <span
                className={
                  marketClock.sectorAndFixedState === 'OPEN'
                    ? 'text-teal-700 font-semibold'
                    : 'text-slate-500'
                }
              >
                سهام/ثابت: {marketClock.sectorAndFixedState === 'OPEN' ? 'باز' : 'بسته'}
              </span>
              <span className="text-slate-300">·</span>
              <span
                className={
                  marketClock.goldState === 'OPEN'
                    ? 'text-teal-700 font-semibold'
                    : 'text-slate-500'
                }
              >
                طلا: {marketClock.goldState === 'OPEN' ? 'باز' : 'بسته'}
              </span>
              <span className="text-slate-300">·</span>
              <span className="font-medium text-slate-700">
                {practiceMode ? 'مقیاس تمرین ۶۶ میلیونی' : 'مقیاس اصلی ۶۶ میلیاردی'}
              </span>
              {isPro && (
                <>
                  <span className="text-slate-300">·</span>
                  <code className="ltr-isolate font-mono text-slate-600" dir="ltr">
                    {vaultFileName}
                  </code>
                </>
              )}
            </div>
          </div>

          {/* Right Controls: Clean Segmented Mode Switch + Tools / Primary Sync */}
          <div className="flex flex-wrap items-center gap-2">
            {onChangeUiMode && (
              <div
                role="group"
                aria-label="تغییر نمای ساده و حرفه‌ای"
                className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 border border-slate-200 text-xs"
              >
                <button
                  type="button"
                  data-testid="ui-mode-simple-btn"
                  aria-pressed={uiMode === 'simple'}
                  onClick={() => onChangeUiMode('simple')}
                  className={`px-3 py-1 rounded-md font-semibold transition-colors whitespace-nowrap ${
                    uiMode === 'simple'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  نمای روزمره (ساده)
                </button>
                <button
                  type="button"
                  data-testid="ui-mode-pro-btn"
                  aria-pressed={uiMode === 'pro'}
                  onClick={() => onChangeUiMode('pro')}
                  className={`px-3 py-1 rounded-md font-semibold transition-colors whitespace-nowrap ${
                    uiMode === 'pro'
                      ? 'bg-white text-teal-800 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  نمای حرفه‌ای (کوانت)
                </button>
              </div>
            )}

            {(hasRealGoldData || isPro) && (
              <button
                type="button"
                data-testid="sync-telegram-primary-btn"
                disabled={isSyncingData}
                onClick={() => runTelegramCloudSync(false)}
                className="px-3.5 py-1.5 text-xs font-semibold bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
              >
                <CloudDownload className="w-3.5 h-3.5 shrink-0" />
                <span>{isSyncingData ? 'در حال دریافت...' : 'دریافت دیتا از تلگرام'}</span>
              </button>
            )}

            {!isPro && (
              <button
                type="button"
                data-testid="toggle-tools-drawer-btn"
                aria-expanded={toolsDrawerOpen}
                onClick={() => setToolsDrawerOpen((v) => !v)}
                className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>ابزارها و فایل‌ها</span>
                {toolsDrawerOpen ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
            )}
          </div>
        </div>

        {/* Collapsible Tools & Technical Controls Tray (always visible in Pro Mode, on-demand in Simple Mode) */}
        {showToolsTray && (
          <div className="pt-3 border-t border-slate-100 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={isSyncingData}
                onClick={() => zipInputRef.current?.click()}
                className="px-3 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
              >
                <FileArchive className="w-3.5 h-3.5" />
                آپلود ZIP
              </button>

              <button
                type="button"
                disabled={isSyncingData}
                onClick={() => csvInputRef.current?.click()}
                className="px-3 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                آپلود CSV
              </button>

              <button
                type="button"
                onClick={() => setTelegramPanelOpen((v) => !v)}
                aria-expanded={telegramPanelOpen}
                className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
              >
                <Settings2 className="w-3.5 h-3.5" />
                تنظیمات تلگرام
              </button>

              <button
                type="button"
                onClick={handleRunSelfTest}
                className="px-3 py-1.5 text-xs font-medium bg-slate-900 hover:bg-slate-800 text-white rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
              >
                <Activity className="w-3.5 h-3.5" />
                تست سلامت سیستم
              </button>

              <label className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs cursor-pointer select-none whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={practiceMode}
                  onChange={(e) => {
                    const nextPractice = e.target.checked;
                    onTogglePracticeMode(nextPractice);
                    setOffQty(nextPractice ? '200' : '20000');
                  }}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-teal-700"
                />
                <span className="font-semibold text-slate-900">
                  {practiceMode ? 'حالت تمرین ۱:۱۰۰۰ (۶۶M)' : 'حالت اصلی (۶۶B)'}
                </span>
              </label>

              <button
                type="button"
                data-testid="telegram-vault-backup-btn"
                disabled={isBackingUpVault}
                onClick={handleSendVaultBackupToTelegram}
                className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 text-slate-800 rounded-lg flex items-center gap-1.5 whitespace-nowrap"
              >
                <Send className="w-3.5 h-3.5 text-teal-700" />
                {isBackingUpVault ? 'در حال ارسال بکاپ...' : 'بکاپ سبد به تلگرام'}
              </button>

              <button
                type="button"
                onClick={() => vaultImportRef.current?.click()}
                className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg flex items-center gap-1.5 whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" />
                بازیابی سبد (JSON)
              </button>
            </div>

            {/* Gold Benchmark / Fixed-Income / Breadth / FX Telemetry Strip */}
            <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-[11px] text-slate-600">
              <div className="flex flex-wrap items-center gap-3">
                <label htmlFor="cockpit-gold-benchmark" className="font-medium text-slate-700">
                  بنچمارک مرجع طلا:
                </label>
                <select
                  id="cockpit-gold-benchmark"
                  value={goldBenchmarkMode}
                  onChange={(e) => onChangeGoldBenchmarkMode?.(e.target.value)}
                  className="px-2 py-1 text-xs border border-slate-200 rounded-md bg-slate-50 text-slate-900 font-medium"
                >
                  <option value="AVERAGE">شاخص مرکب هم‌وزن طلا (AVERAGE — {GOLD_ETF_SYMBOLS.length} صندوق)</option>
                  {GOLD_ETF_SYMBOLS.map((g) => (
                    <option key={g} value={g}>
                      تک‌صندوق طلای {g} {ctx.datasets[g]?.length ? '(بارگذاری‌شده)' : ''}
                    </option>
                  ))}
                </select>

                {snapshot.goldEtfComparisons.find((g) => g.isBestBuyCandidate) && (
                  <span className="text-slate-700">
                    بهترین طلای کم‌حباب:{' '}
                    <strong className="text-teal-800">
                      {snapshot.goldEtfComparisons.find((g) => g.isBestBuyCandidate)?.symbol}
                    </strong>{' '}
                    <span className="ltr-isolate font-mono text-slate-500" dir="ltr">
                      (
                      {snapshot.goldEtfComparisons
                        .find((g) => g.isBestBuyCandidate)
                        ?.relativePremiumPct.toFixed(2)}
                      %)
                    </span>
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <span>
                  بازده سالانه درآمد ثابت:{' '}
                  <strong className="ltr-isolate font-mono text-slate-900" dir="ltr">
                    {snapshot.fixedIncomeYieldSummary.effectiveAnnualRatePct.toFixed(1)}%
                  </strong>
                </span>
                {hasRealGoldData && (
                  <>
                    <span className="text-slate-300">|</span>
                    <span>
                      وسعت بازار در کف طلا:{' '}
                      <strong className="ltr-isolate font-mono text-slate-900" dir="ltr">
                        {snapshot.marketBreadthGoldPct.toFixed(1)}%
                      </strong>
                    </span>
                  </>
                )}
                {snapshot.usdMetadata?.freeMarketUsdToman && (
                  <>
                    <span className="text-slate-300">|</span>
                    <span>
                      دلار آزاد:{' '}
                      <strong className="ltr-isolate font-mono text-teal-800" dir="ltr">
                        {Math.round(snapshot.usdMetadata.freeMarketUsdToman).toLocaleString('en-US')} T
                      </strong>
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Telegram Sync Settings Form */}
        {telegramPanelOpen && (
          <form
            onSubmit={handleTelegramSync}
            className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 space-y-3 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
              <span>
                مسیر خودکار پیش‌فرض: بررسی فایل سنجاق‌شده در چت{' '}
                <code className="ltr-isolate font-mono text-slate-800" dir="ltr">
                  {telegramChatId || '1833916418'}
                </code>
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-5 gap-3 items-end">
              <div>
                <label htmlFor="tg-chat-id" className="block font-medium text-slate-700 mb-1">
                  Chat ID
                </label>
                <input
                  id="tg-chat-id"
                  type="text"
                  dir="ltr"
                  placeholder="1833916418"
                  value={telegramChatId}
                  onChange={(e) => setTelegramChatId(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-200 rounded bg-white font-mono"
                />
              </div>
              <div>
                <label htmlFor="tg-token" className="block font-medium text-slate-700 mb-1">
                  Bot Token (اختیاری)
                </label>
                <input
                  id="tg-token"
                  type="password"
                  dir="ltr"
                  placeholder="توکن پیش‌فرض سرور فعال است"
                  value={telegramToken}
                  onChange={(e) => setTelegramToken(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-200 rounded bg-white font-mono"
                />
              </div>
              <div>
                <label htmlFor="tg-file-id" className="block font-medium text-slate-700 mb-1">
                  File ID صریح (اختیاری)
                </label>
                <input
                  id="tg-file-id"
                  type="text"
                  dir="ltr"
                  placeholder="BQACAgQAAxk..."
                  value={telegramFileId}
                  onChange={(e) => setTelegramFileId(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-200 rounded bg-white font-mono"
                />
              </div>
              <div>
                <label htmlFor="tg-url" className="block font-medium text-slate-700 mb-1">
                  لینک HTTPS مستقیم (اختیاری)
                </label>
                <input
                  id="tg-url"
                  type="url"
                  dir="ltr"
                  placeholder="https://..."
                  value={telegramZipUrl}
                  onChange={(e) => setTelegramZipUrl(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-200 rounded bg-white font-mono"
                />
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={isSyncingData}
                  className="px-4 py-1.5 text-xs font-medium bg-slate-900 hover:bg-slate-800 text-white rounded-md whitespace-nowrap"
                >
                  دریافت با این تنظیمات
                </button>
                <button
                  type="button"
                  onClick={() => setTelegramPanelOpen(false)}
                  className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 text-slate-700 rounded-md"
                >
                  بستن
                </button>
              </div>
            </div>
          </form>
        )}

        {/* System Self-Test Report Card */}
        {selfTestReport && (
          <div
            data-testid="system-selftest-report"
            className={`p-3.5 rounded-lg border text-xs space-y-2.5 ${
              selfTestReport.overallStatus === 'PASS'
                ? 'bg-emerald-50/70 border-emerald-300 text-emerald-950'
                : 'bg-rose-50/70 border-rose-300 text-rose-950'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-bold">
                {selfTestReport.overallStatus === 'PASS' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                ) : (
                  <XCircle className="w-4 h-4 text-rose-700 shrink-0" />
                )}
                <span>
                  گزارش تست سلامت یکپارچگی سیستم — نتیجه نهایی:{' '}
                  <span className="ltr-isolate font-mono" dir="ltr">
                    {selfTestReport.overallStatus} ({selfTestReport.passedCount}/
                    {selfTestReport.totalCount})
                  </span>
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSelfTestReport(null)}
                className="text-xs underline opacity-80 hover:opacity-100"
              >
                بستن گزارش
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {selfTestReport.checks.map((chk) => (
                <div
                  key={chk.id}
                  className="p-2.5 rounded-md bg-white/90 border border-slate-200/80 flex items-start justify-between gap-2"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="font-semibold text-slate-900">{chk.nameFa}</div>
                    <div className="text-[11px] text-slate-600 leading-relaxed">
                      {chk.detailFa}
                    </div>
                  </div>
                  <span
                    className={`ltr-isolate font-mono font-bold shrink-0 ${
                      chk.status === 'PASS' ? 'text-emerald-700' : 'text-rose-700'
                    }`}
                    dir="ltr"
                  >
                    {chk.status}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {feedback && (
        <div
          role="alert"
          className={`px-4 py-3 rounded-xl border text-xs sm:text-sm flex flex-wrap items-center justify-between gap-2 ${
            feedback.type === 'ok'
              ? 'bg-teal-50 border-teal-200 text-teal-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <span>{feedback.msg}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-xs underline opacity-80 hover:opacity-100"
          >
            بستن
          </button>
        </div>
      )}

      {/* ====================================================================
          SECTION 2: کارت واحد تصمیم امروز (ترکیب راهنمای هوشمند + فرمان + آموزش ساده)
         ==================================================================== */}
      <UnifiedDecisionCard
        uiMode={uiMode}
        snapshot={snapshot}
        vault={safeVault}
        pendingSettlementsCount={pendingSettlements.length}
        flaggedBubbleRows={leveragedPanelSummary.flaggedBubbleRows}
        leveragedLoadedCount={leveragedPanelSummary.loadedCount}
        practiceMode={practiceMode}
        isSyncingData={isSyncingData}
        selectedSignal={
          snapshot.signals.find((s) => s.id === selectedSignalId) ??
          actionableSignals[0] ??
          null
        }
        guideOpen={guideOpen}
        onToggleGuide={() => setGuideOpen((v) => !v)}
        onPrimaryAction={handleCoachCta}
        onUploadZip={() => zipInputRef.current?.click()}
        onUploadCsv={() => csvInputRef.current?.click()}
      />

      {/* ====================================================================
          SECTION 3: تراز ۴ کیف‌پول سبد + تعادل ۶۰/۴۰ + تسویه‌های معلق
         ==================================================================== */}
      <section
        aria-label="تراز و وضعیت زنده سبد ۴ کیف‌پولی"
        className="space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm sm:text-base font-bold text-slate-900">
              وضعیت سبد و ۴ کیف‌پول ({practiceMode ? 'تمرین ۶۶ میلیونی' : 'اصلی ۶۶ میلیاردی'})
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canUndo && (
              <button
                type="button"
                onClick={() => {
                  const ok = onUndoLast();
                  if (ok) {
                    setFeedback({
                      type: 'ok',
                      msg: 'آخرین ثبت معامله یا تغییر با موفقیت بازگردانی (Undo) شد و سود روزشمار به حالت قبل برگشت.',
                    });
                  }
                }}
                className="px-3 py-1.5 text-xs font-medium bg-rose-50 border border-rose-200 hover:bg-rose-100 text-rose-800 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                بازگردانی آخرین ثبت (Undo)
              </button>
            )}
            {isPro && (
              <>
                <button
                  type="button"
                  onClick={handleManualAccrue365}
                  className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  سود ۳۶۵ روزه (
                  <span className="ltr-isolate font-mono" dir="ltr">
                    {safeVault.lastAccrualDate}
                  </span>
                  )
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmModal('RESET')}
                  className="px-3 py-1.5 text-xs font-medium bg-slate-900 hover:bg-slate-800 text-white rounded-lg transition-colors whitespace-nowrap"
                >
                  ریست ساختار V28.1 ({practiceMode ? '۶۶M' : '۶۶B'})
                </button>
              </>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-xs text-slate-500">کل ارزش روز سبد (تومان)</div>
            <div className="mt-1.5 text-left">
              <span
                dir="ltr"
                className="ltr-isolate text-xl font-bold font-mono text-slate-900"
              >
                {formatScaledCapital(pb.totalEquityToman)}
              </span>
            </div>
            <div className="mt-1 text-[11px] text-slate-600">
              معادل طلا:{' '}
              <span className="ltr-isolate font-mono" dir="ltr">
                {Math.round(pb.totalGoldEquivalentUnits).toLocaleString('en-US')}
              </span>{' '}
              واحد
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="flex items-center justify-between gap-1 text-[11px] text-slate-500">
              <span>سپر طلا</span>
              {isPro && (
                <span className="ltr-isolate font-mono text-[10px] text-slate-400" dir="ltr">
                  gold_shield
                </span>
              )}
            </div>
            <div className="mt-1.5 text-left">
              <span
                dir="ltr"
                className="ltr-isolate text-xl font-bold font-mono text-amber-700"
              >
                {formatScaledCapital(pb.goldShieldValue)}
              </span>
            </div>
            <div className="mt-1 text-[11px] text-slate-500">پشتوانه دائمی غیرقابل فروش</div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="flex items-center justify-between gap-1 text-[11px] text-slate-500">
              <span>پارک طلا (۶۰٪)</span>
              {isPro && (
                <span className="ltr-isolate font-mono text-[10px] text-slate-400" dir="ltr">
                  gold_park
                </span>
              )}
            </div>
            <div className="mt-1.5 text-left">
              <span
                dir="ltr"
                className="ltr-isolate text-xl font-bold font-mono text-amber-800"
              >
                {formatScaledCapital(pb.goldParkValue)}
              </span>
            </div>
            <div className="mt-1 text-[11px] text-slate-500">
              سهم فعلی:{' '}
              <span className="ltr-isolate font-mono" dir="ltr">
                {pb.actualGoldParkPct.toFixed(1)}%
              </span>{' '}
              از ۶۰٪ هدف
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="flex items-center justify-between gap-1 text-[11px] text-slate-500">
              <span>درآمد ثابت شکار (۴۰٪)</span>
              {isPro && (
                <span className="ltr-isolate font-mono text-[10px] text-slate-400" dir="ltr">
                  free_cash
                </span>
              )}
            </div>
            <div className="mt-1.5 text-left">
              <span
                dir="ltr"
                className="ltr-isolate text-xl font-bold font-mono text-teal-800"
              >
                {formatScaledCapital(pb.fixedHunterCash)}
              </span>
            </div>
            <div className="mt-1 text-[11px] text-slate-500">
              سود روزشمار:{' '}
              <span className="ltr-isolate font-mono" dir="ltr">
                {formatScaledCapital(safeVault.fixedIncomeInterestEarned)}
              </span>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="flex items-center justify-between gap-1 text-[11px] text-slate-500">
              <span>قلک مستمری</span>
              {isPro && (
                <span className="ltr-isolate font-mono text-[10px] text-slate-400" dir="ltr">
                  safe_skim
                </span>
              )}
            </div>
            <div className="mt-1.5 text-left">
              <span
                dir="ltr"
                className="ltr-isolate text-xl font-bold font-mono text-teal-700"
              >
                {formatScaledCapital(pb.safeSkimVault)}
              </span>
            </div>
            <div className="mt-1 text-[11px] text-slate-500">تزریق ۵.۵٪ سود سیوشده</div>
          </div>
        </div>

        {/* Slim 60/40 Balance & Pending T+1 Bar */}
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="font-semibold text-slate-900">
              {isPro ? (
                <>
                  تعادل لشکر در برابر هدف ۶۰ / ۴۰:{' '}
                  <span className="ltr-isolate font-mono text-amber-800 mx-1" dir="ltr">
                    {pb.actualGoldParkPct.toFixed(1)}% Gold
                  </span>
                  /
                  <span className="ltr-isolate font-mono text-teal-800 mx-1" dir="ltr">
                    {pb.actualFixedPct.toFixed(1)}% Fixed
                  </span>
                </>
              ) : (
                <>
                  تناسب فعلی سبد (هدف ۶۰٪ طلا / ۴۰٪ درآمد ثابت):{' '}
                  <span className="text-amber-800 mx-1 font-mono tabular-nums">
                    {pb.actualGoldParkPct.toFixed(1)}٪ طلا
                  </span>
                  ·
                  <span className="text-teal-800 mx-1 font-mono tabular-nums">
                    {pb.actualFixedPct.toFixed(1)}٪ درآمد ثابت
                  </span>
                </>
              )}
            </div>
            <div className="text-slate-600 flex flex-wrap items-center gap-3">
              <span>
                {isPro ? 'سهام/ETF باز:' : 'سهام یا صندوق باز:'}{' '}
                <strong className="ltr-isolate font-mono text-slate-900" dir="ltr">
                  {formatScaledCapital(pb.positionsMarketValue)}
                </strong>
              </span>
              <span className="text-slate-300">·</span>
              <span>
                {isPro ? (
                  <>
                    در صف{' '}
                    <span className="ltr-isolate font-mono" dir="ltr">
                      T+1
                    </span>
                    :{' '}
                  </>
                ) : (
                  'در صف تسویه: '
                )}
                <strong className="ltr-isolate font-mono text-amber-800" dir="ltr">
                  {formatScaledCapital(pb.pendingSettlementTotal)}
                </strong>
              </span>
            </div>
          </div>

          <div className="h-2 w-full rounded-md bg-teal-100 overflow-hidden flex">
            <div
              style={{ width: `${Math.max(0, Math.min(100, pb.actualGoldParkPct))}%` }}
              className="bg-amber-500 h-full transition-all"
            />
          </div>

          {pendingSettlements.length > 0 && (
            <div className="pt-2 border-t border-slate-100 space-y-2">
              <div className="text-xs font-semibold text-amber-900 flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                <span>
                  صف تسویه کارگزاری (<span className="ltr-isolate font-mono" dir="ltr">T+1</span> ·{' '}
                  {pendingSettlements.length} ردیف) — امروز با پول فروش خرید جدید نزنید:
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {pendingSettlements.map((st) => (
                  <div
                    key={st.id}
                    className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs"
                  >
                    <div>
                      <span className="font-bold text-slate-900">{st.symbol}</span>
                      <span className="mx-1.5 text-slate-400">·</span>
                      <span className="ltr-isolate font-mono font-semibold text-amber-900" dir="ltr">
                        {st.settlementCycleLabel ?? 'T+1'}
                      </span>
                      <span className="mx-1.5 text-slate-400">·</span>
                      <span className="ltr-isolate font-mono" dir="ltr">
                        {formatScaledCapital(st.netProceeds)}
                      </span>
                      <span className="mx-1.5 text-slate-400">·</span>
                      <span className="text-slate-600">
                        آزادسازی:{' '}
                        <span className="ltr-isolate font-mono" dir="ltr">
                          {st.unlockBusinessJDate}
                        </span>
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCompleteSettlement(st.id)}
                      className="px-3 py-1 text-[11px] font-medium bg-teal-700 hover:bg-teal-800 text-white rounded-md flex items-center gap-1"
                    >
                      <ArrowRightLeft className="w-3 h-3" />
                      تکمیل تسویه{' '}
                      <span className="ltr-isolate font-mono" dir="ltr">
                        {st.settlementCycleLabel ?? 'T+1'}
                      </span>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* ====================================================================
          STATE-DRIVEN WORKSPACE: Signals, Guided 3-Step Ticket & Leveraged
         ==================================================================== */}
      {(isPro || hasRealGoldData) && (
        <div className="space-y-5">
      {/* ====================================================================
          ACCORDION 1: سیگنال‌ها، برگه سفارش کارگزاری و تغییر دستی
         ==================================================================== */}
      <section
        ref={ticketSectionRef}
        aria-label="سیگنال‌های فعال و برگه سفارش کارگزاری"
        className="bg-white border border-slate-200 rounded-xl overflow-hidden"
      >
        <button
          type="button"
          aria-expanded={ticketAccordionOpen}
          onClick={() => setTicketAccordionOpen((v) => !v)}
          className="w-full px-5 py-4 flex items-center justify-between gap-3 text-right hover:bg-slate-50/70 transition-colors"
        >
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-bold text-slate-900">
              {isPro ? '۱. سیگنال‌های فعال، برگه سفارش کارگزاری و Safe Manual Override' : 'سیگنال‌های فعال و برگه سفارش کارگزاری'}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {actionableSignals.length > 0
                ? `${actionableSignals.length} سیگنال آماده اجرا · کپی سریع مظنه ریال و تعداد`
                : `امروز سیگنال خرید یا فروش جدیدی فعال نیست (${snapshot.signals.length} نماد در دیده‌بان)`}
            </p>
          </div>
          <span className="shrink-0 text-slate-500">
            {ticketAccordionOpen ? (
              <ChevronUp className="w-4 h-4" />
            ) : (
              <ChevronDown className="w-4 h-4" />
            )}
          </span>
        </button>

        {ticketAccordionOpen && (
          <div className="border-t border-slate-100">
            <div className="px-5 py-3 bg-slate-50/60 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  data-testid="signals-filter-actionable"
                  onClick={() => setSignalFilter('ACTIONABLE')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                    signalFilter === 'ACTIONABLE'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white border-slate-200 hover:bg-slate-100 text-slate-800'
                  }`}
                >
                  سیگنال‌های فعال ({actionableSignals.length})
                </button>
                <button
                  type="button"
                  data-testid="signals-filter-all"
                  onClick={() => setSignalFilter('ALL')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                    signalFilter === 'ALL'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white border-slate-200 hover:bg-slate-100 text-slate-800'
                  }`}
                >
                  همه نمادهای رصدشده ({snapshot.signals.length})
                </button>
                <button
                  type="button"
                  data-testid="signals-filter-leveraged"
                  onClick={() => setSignalFilter('LEVERAGED')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                    signalFilter === 'LEVERAGED'
                      ? 'bg-teal-700 text-white border-teal-700'
                      : 'bg-white border-slate-200 hover:bg-slate-100 text-slate-800'
                  }`}
                >
                  صندوق‌های اهرمی ({leveragedSignals.length}/{leveragedAssets.length})
                </button>
              </div>

              <button
                type="button"
                onClick={() => setOffSystemOpen((v) => !v)}
                className="px-3 py-1.5 text-xs font-medium bg-amber-50 border border-amber-300 hover:bg-amber-100 text-amber-900 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
              >
                <Sliders className="w-3.5 h-3.5" />
                ثبت ورود/خروج دستی خارج از سیستم (Manual Override)
              </button>
            </div>

            {offSystemOpen && (
              <form
                onSubmit={(e) => handleOffSystemOverrideSubmit(e, false, false)}
                className="p-5 bg-amber-50/40 border-b border-amber-200 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-sm font-bold text-slate-900">
                    سفارش دستی خارج از سیگنال سیستم (واحد قیمت ورودی: تومان)
                  </div>
                  <button
                    type="button"
                    onClick={() => setOffSystemOpen(false)}
                    className="text-xs text-slate-600 hover:text-slate-900"
                  >
                    بستن فرم
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
                  <div>
                    <label htmlFor="off-sym" className="block font-medium text-slate-700 mb-1">
                      نماد
                    </label>
                    <select
                      id="off-sym"
                      value={offSym}
                      onChange={(e) => {
                        const sym = e.target.value;
                        setOffSym(sym);
                        const lastP = ctx.datasets[sym]?.slice(-1)[0]?.adjFinal;
                        if (lastP) setOffPrice(String(Math.round(lastP)));
                      }}
                      className="w-full px-2.5 py-2 border border-slate-200 rounded-lg bg-white"
                    >
                      {REGISTRY_V11.map((a) => (
                        <option key={a.symbol} value={a.symbol}>
                          {a.symbol} ({a.category}) — {a.nameFa}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="off-side" className="block font-medium text-slate-700 mb-1">
                      عملیات
                    </label>
                    <select
                      id="off-side"
                      value={offSide}
                      onChange={(e) => setOffSide(e.target.value as 'BUY' | 'SELL')}
                      className="w-full px-2.5 py-2 border border-slate-200 rounded-lg bg-white"
                    >
                      <option value="BUY">خرید دستی</option>
                      <option value="SELL">فروش / خروج دستی</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="off-qty" className="block font-medium text-slate-700 mb-1">
                      تعداد واحد
                    </label>
                    <input
                      id="off-qty"
                      type="number"
                      min="1"
                      dir="ltr"
                      value={offQty}
                      onChange={(e) => setOffQty(e.target.value)}
                      className="w-full px-2.5 py-2 font-mono tabular-nums border border-slate-200 rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label htmlFor="off-price" className="block font-medium text-slate-700 mb-1">
                      قیمت واقعی (تومان)
                    </label>
                    <input
                      id="off-price"
                      type="number"
                      min="1"
                      dir="ltr"
                      value={offPrice}
                      onChange={(e) => setOffPrice(e.target.value)}
                      className="w-full px-2.5 py-2 font-mono tabular-nums border border-slate-200 rounded-lg bg-white"
                    />
                    {offPriceNum > 0 && (
                      <div className="mt-1 text-[11px] text-slate-600">
                        معادل کارگزاری:{' '}
                        <span className="ltr-isolate font-mono font-semibold" dir="ltr">
                          {tomanToRial(offPriceNum).toLocaleString('en-US')} R
                        </span>
                      </div>
                    )}
                  </div>
                  <div>
                    <label htmlFor="off-reason" className="block font-medium text-slate-700 mb-1">
                      دلیل کوتاه Manual Override (الزامی)
                    </label>
                    <input
                      id="off-reason"
                      type="text"
                      placeholder="مثلاً کاهش ریسک پیش از خبر..."
                      value={offReason}
                      onChange={(e) => setOffReason(e.target.value)}
                      className="w-full px-2.5 py-2 border border-slate-200 rounded-lg bg-white"
                    />
                  </div>
                </div>

                <NavBubbleValidator
                  idPrefix="off-override"
                  symbol={offSym}
                  side={offSide}
                  category={REGISTRY_MAP[offSym]?.category}
                  orderPriceToman={offPriceNum}
                  onRoundPriceToman={(roundedT) => setOffPrice(String(roundedT))}
                  compact
                  navInput={offNav}
                  onNavInputChange={(v) => {
                    setOffNav(v);
                    setOffConfirmFlag(null);
                  }}
                  boardPriceInput={offBoard}
                  onBoardPriceInputChange={(v) => {
                    setOffBoard(v);
                    setOffConfirmFlag(null);
                  }}
                  defaultMarketPriceRial={tomanToRial(offPriceNum)}
                />

                {offConfirmFlag && (
                  <div
                    role="alert"
                    className="p-3 rounded-lg bg-rose-50 border border-rose-300 text-xs text-rose-900 flex flex-wrap items-center justify-between gap-2"
                  >
                    <span className="font-semibold">
                      {offConfirmFlag === 'BUBBLE'
                        ? `هشدار حباب بیش از ${getBubbleThresholdForCategory(
                            REGISTRY_MAP[offSym]?.category
                          ).toFixed(1)}٪ فعال است — با آگاهی از حباب ادامه می‌دهید؟`
                        : 'اختلاف قیمت بیش از ۱۰٪ با مرجع دارد (خطای احتمالی ریال/تومان) — تایید می‌کنید؟'}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={(ev) => handleOffSystemOverrideSubmit(ev, true, false)}
                        className="px-3 py-1 bg-rose-700 text-white rounded-md font-medium"
                      >
                        تایید گام اول
                      </button>
                      <button
                        type="button"
                        onClick={() => setOffConfirmFlag(null)}
                        className="px-3 py-1 bg-white border border-rose-300 text-rose-900 rounded-md"
                      >
                        اصلاح عدد
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="text-xs font-medium text-rose-800">{BROKER_LIMIT_WARNING}</span>
                  <button
                    type="submit"
                    className="px-4 py-2 text-xs font-medium bg-amber-700 hover:bg-amber-800 text-white rounded-lg"
                  >
                    ثبت Manual Override (با پنجره تایید نهایی)
                  </button>
                </div>
              </form>
            )}

            {/* Leveraged ETFs Quick Radar Strip inside Signals Dashboard */}
            <div
              data-testid="signals-leveraged-strip"
              className="px-5 py-3 bg-white border-b border-slate-100 space-y-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-800">
                  رصد صندوق‌های اهرمی در داشبورد سیگنال‌ها (اهرم، شتاب، موج، توان، جهش، بیدار):
                </span>
                <span className="text-[11px] text-slate-500">
                  برای مشاهده جزئیات کامل و <GlossaryTerm termId="sparkline">Sparkline</GlossaryTerm>{' '}
                  یا فیلتر فقط اهرمی، روی نماد بزنید
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs">
                {leveragedAssets.map((asset) => {
                  const sig = leveragedSignals.find((s) => s.symbol === asset.symbol);
                  const bubbleRow = leveragedPanelSummary.flaggedBubbleRows.find(
                    (b) => b.symbol === asset.symbol
                  );
                  return (
                    <button
                      key={asset.symbol}
                      type="button"
                      onClick={() => {
                        if (sig) {
                          setSignalFilter('LEVERAGED');
                          setSelectedSignalId(sig.id);
                        } else {
                          leveragedSectionRef.current?.scrollIntoView({
                            behavior: 'smooth',
                            block: 'start',
                          });
                        }
                      }}
                      className={`p-2 rounded-lg border text-right transition-colors ${
                        bubbleRow
                          ? 'bg-rose-50 border-rose-300 hover:bg-rose-100/70'
                          : sig?.actionable
                          ? 'bg-teal-50 border-teal-300 hover:bg-teal-100/70'
                          : sig
                          ? 'bg-slate-50 border-slate-200 hover:bg-slate-100'
                          : 'bg-slate-50/40 border-slate-200/80 text-slate-500 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-bold text-slate-900">{asset.symbol}</span>
                        {bubbleRow ? (
                          <span className="text-[10px] font-bold text-rose-700">حباب +۱۵٪</span>
                        ) : sig?.actionable ? (
                          <span className="text-[10px] font-bold text-teal-800">خرید</span>
                        ) : sig ? (
                          <span className="text-[10px] text-slate-600">رصد</span>
                        ) : (
                          <span className="text-[10px] text-slate-400">بدون CSV</span>
                        )}
                      </div>
                      <div className="text-[10px] text-slate-500 truncate mt-0.5">
                        {sig
                          ? `${Math.round(sig.suggestedPrice).toLocaleString('en-US')} T`
                          : asset.nameFa}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {snapshot.blockedByGuard ? (
              <div className="p-5 text-sm text-rose-900 bg-rose-50/50 space-y-2">
                <div className="font-bold flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 text-rose-700 shrink-0" />
                  موتور سیگنال منتظر فایل واقعی شاخص طلا (لوتوس یا عیار) است
                </div>
                <p className="text-xs text-rose-800">
                  {snapshot.sanity.errors.join(' | ')} — با کلیک روی «آپلود CSV» یا «آپلود ZIP» در نوار بالا، فایل طلا را بارگذاری کنید.
                </p>
              </div>
            ) : displayedSignals.length === 0 ? (
              <div className="p-5 text-xs sm:text-sm text-slate-600 flex flex-wrap items-center justify-between gap-3">
                <span>
                  {signalFilter === 'LEVERAGED'
                    ? 'هنوز فایل CSV/ZIP هیچ‌یک از ۶ صندوق اهرمی (اهرم، شتاب، موج، توان، جهش، بیدار) بارگذاری نشده است.'
                    : `در تاریخ ${snapshot.latestJDate} سیگنال خرید یا فروش فعالی صادر نشده است.`}
                </span>
                <button
                  type="button"
                  onClick={() => setSignalFilter('ALL')}
                  className="text-xs font-medium text-teal-800 underline"
                >
                  مشاهده وضعیت تمام نمادهای رصدشده ({snapshot.signals.length})
                </button>
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                {displayedSignals.map((sig) => {
                  const isSelected =
                    selectedSignalId === sig.id ||
                    (selectedSignalId === null && sig.actionable);
                  const overrideOpen = Boolean(overrideOpenBySignal[sig.id]);
                  const editShares =
                    parseNumericInput(
                      ticketSharesBySignal[sig.id] ?? String(sig.suggestedShares)
                    ) ?? sig.suggestedShares;
                  const editPrice =
                    parseNumericInput(
                      ticketPriceBySignal[sig.id] ?? String(Math.round(sig.suggestedPrice))
                    ) ?? sig.suggestedPrice;

                  const priceFmt = formatTomanAndRial(editPrice);
                  const totalFmt = formatTomanAndRial(Math.round(editShares * editPrice));
                  const confirmGateActive =
                    ticketBubbleConfirmKey?.startsWith(`${sig.id}:`) ?? false;

                  return (
                    <div key={sig.id} className="p-5 space-y-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-sm">
                            <span
                              className={`font-bold ${
                                sig.signalType === 'HOLD'
                                  ? 'text-slate-600'
                                  : sig.side === 'BUY'
                                  ? 'text-teal-700'
                                  : 'text-rose-700'
                              }`}
                            >
                              {sig.signalLabelFa}
                            </span>
                            <span className="text-slate-300">·</span>
                            <span className="font-bold text-slate-900">
                              {sig.symbol} ({sig.nameFa})
                            </span>
                            <span className="text-slate-300">·</span>
                            <span className="ltr-isolate font-mono text-xs text-slate-500" dir="ltr">
                              {sig.category}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
                            <span>
                              <GlossaryTerm termId="gold_percentile">صدک طلا</GlossaryTerm>:{' '}
                              <strong className="ltr-isolate font-mono text-slate-900" dir="ltr">
                                {sig.goldPct.toFixed(1)}%
                              </strong>
                            </span>
                            <span>
                              <GlossaryTerm termId="vwma20">VWMA_20</GlossaryTerm>:{' '}
                              <strong className="ltr-isolate font-mono text-slate-900" dir="ltr">
                                {Math.round(sig.vwma20).toLocaleString('en-US')} T
                              </strong>{' '}
                              (
                              <span className="ltr-isolate font-mono" dir="ltr">
                                {sig.distanceToVwma20Pct >= 0 ? '+' : ''}
                                {sig.distanceToVwma20Pct.toFixed(1)}%
                              </span>
                              )
                            </span>
                            <span>
                              فاصله تا سقف:{' '}
                              <strong className="ltr-isolate font-mono text-teal-800" dir="ltr">
                                +{sig.distanceToCeilingPct.toFixed(1)}%
                              </strong>
                            </span>
                            <span>
                              <GlossaryTerm termId="iofi">IOFI</GlossaryTerm>:{' '}
                              <strong className="ltr-isolate font-mono text-slate-900" dir="ltr">
                                {sig.iofi.toFixed(2)}
                              </strong>
                            </span>
                          </div>
                          <p className="text-xs text-slate-500">{sig.reason}</p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {sig.actionable &&
                            (sig.side === 'BUY' || sig.side === 'SELL') &&
                            onSendToExecutionAdvisor && (
                              <button
                                type="button"
                                data-testid={`signal-send-to-advisor-${sig.symbol}`}
                                onClick={() =>
                                  onSendToExecutionAdvisor({
                                    symbol: sig.symbol,
                                    side: sig.side,
                                    shares: Math.max(
                                      1,
                                      Math.round(editShares || sig.suggestedShares)
                                    ),
                                    reasonFa: sig.reason,
                                  })
                                }
                                className="px-3 py-1.5 text-xs font-semibold bg-teal-700 hover:bg-teal-800 text-white rounded-md whitespace-nowrap inline-flex items-center gap-1.5 transition-colors"
                              >
                                <Clock className="w-3.5 h-3.5" />
                                <span>زمان‌بندی و اجرای پله‌ای</span>
                              </button>
                            )}
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedSignalId((cur) =>
                                cur === sig.id ? null : sig.id
                              )
                            }
                            className="px-3 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-md whitespace-nowrap"
                          >
                            {isSelected ? 'بستن برگه سفارش' : 'باز کردن برگه سفارش'}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setOverrideOpenBySignal((prev) => ({
                                ...prev,
                                [sig.id]: !prev[sig.id],
                              }))
                            }
                            className="px-3 py-1.5 text-xs font-medium bg-amber-50 border border-amber-300 hover:bg-amber-100 text-amber-900 rounded-md whitespace-nowrap"
                          >
                            Safe Override
                          </button>
                        </div>
                      </div>

                      {overrideOpen && (
                        <div className="p-3.5 rounded-lg bg-amber-50/70 border border-amber-200 space-y-2.5 text-xs">
                          <div className="font-semibold text-amber-950">
                            قانون ضد دستکاری هیجانی (Safe Override) — دلیل تغییر یا رد سیگنال{' '}
                            {sig.symbol}:
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              type="text"
                              placeholder="دلیل کوتاه (مثلاً: صف خرید سنگین یا انتظار کاهش حباب)"
                              value={overrideReasonBySignal[sig.id] ?? ''}
                              onChange={(e) =>
                                setOverrideReasonBySignal((prev) => ({
                                  ...prev,
                                  [sig.id]: e.target.value,
                                }))
                              }
                              className="w-full sm:w-auto sm:flex-1 px-3 py-1.5 border border-amber-300 rounded-md bg-white"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                executeSignalOrder(sig, 'MANUAL_OVERRIDE', false, false)
                              }
                              className="px-3.5 py-1.5 font-medium bg-amber-700 hover:bg-amber-800 text-white rounded-md whitespace-nowrap"
                            >
                              ثبت با تغییر دستی
                            </button>
                            <button
                              type="button"
                              onClick={() => executeRejectSignalOverride(sig, false)}
                              className="px-3.5 py-1.5 font-medium bg-white border border-rose-300 hover:bg-rose-50 text-rose-800 rounded-md whitespace-nowrap"
                            >
                              رد کردن سیگنال (Skip)
                            </button>
                          </div>
                        </div>
                      )}

                      {isSelected && (
                        <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-4">
                          <div className="text-xs font-bold text-teal-900">
                            گام ۱ · تعداد، قیمت و بررسی حباب NAV
                          </div>
                          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
                            <div>
                              <label
                                htmlFor={`tk-qty-${sig.id}`}
                                className="block font-medium text-slate-700 mb-1"
                              >
                                تعداد واحد (قابل ویرایش)
                              </label>
                              <input
                                id={`tk-qty-${sig.id}`}
                                type="number"
                                min="1"
                                dir="ltr"
                                value={
                                  ticketSharesBySignal[sig.id] ?? String(sig.suggestedShares)
                                }
                                onChange={(e) =>
                                  setTicketSharesBySignal((prev) => ({
                                    ...prev,
                                    [sig.id]: e.target.value,
                                  }))
                                }
                                className="w-full px-3 py-1.5 font-mono tabular-nums border border-slate-300 rounded-md bg-white"
                              />
                            </div>

                            <div>
                              <label
                                htmlFor={`tk-price-${sig.id}`}
                                className="block font-medium text-slate-700 mb-1"
                              >
                                قیمت سفارش (تومان)
                              </label>
                              <input
                                id={`tk-price-${sig.id}`}
                                type="number"
                                min="1"
                                dir="ltr"
                                value={
                                  ticketPriceBySignal[sig.id] ??
                                  String(Math.round(sig.suggestedPrice))
                                }
                                onChange={(e) => {
                                  setTicketPriceBySignal((prev) => ({
                                    ...prev,
                                    [sig.id]: e.target.value,
                                  }));
                                  setTicketBubbleConfirmKey(null);
                                }}
                                className="w-full px-3 py-1.5 font-mono tabular-nums border border-slate-300 rounded-md bg-white"
                              />
                            </div>

                            <div className="bg-white border border-slate-200 rounded-md p-2.5">
                              <div className="text-slate-500">دامنه مجاز کف / سقف روزانه</div>
                              <div
                                className="ltr-isolate font-mono font-semibold text-slate-900 mt-0.5"
                                dir="ltr"
                              >
                                {sig.limitFloorToman.toLocaleString('en-US')} –{' '}
                                {sig.limitCeilingToman.toLocaleString('en-US')} T
                              </div>
                              <div
                                className="ltr-isolate text-[11px] text-slate-500 mt-0.5 font-mono"
                                dir="ltr"
                              >
                                ({tomanToRial(sig.limitFloorToman).toLocaleString('en-US')} –{' '}
                                {tomanToRial(sig.limitCeilingToman).toLocaleString('en-US')} R)
                              </div>
                            </div>

                            <div className="bg-white border border-slate-200 rounded-md p-2.5">
                              <div className="text-slate-500">کارمزد + لغزش تخمینی</div>
                              <div
                                className="ltr-isolate font-mono font-semibold text-slate-900 mt-0.5"
                                dir="ltr"
                              >
                                {(
                                  sig.estimatedFeeToman + sig.estimatedSlippageToman
                                ).toLocaleString('en-US')}{' '}
                                T
                              </div>
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                {sig.fundingSourceNote}
                              </div>
                            </div>
                          </div>

                          <div className="text-xs font-bold text-teal-900 pt-1">
                            گام ۲ · کپی مظنه دقیق ریالی برای فرم کارگزاری
                          </div>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-3 rounded-lg bg-white border border-slate-200 text-xs">
                            <div className="space-y-1">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-semibold text-slate-700">
                                  مظنه دقیق کارگزاری:
                                </span>
                                <div className="flex items-center gap-1.5">
                                  <CopyBtn
                                    id={`cp-qty-${sig.id}`}
                                    value={String(Math.max(0, Math.round(editShares)))}
                                    label="کپی تعداد"
                                    copiedId={copiedId}
                                    onCopy={handleCopy}
                                  />
                                  <CopyBtn
                                    id={`cp-rial-${sig.id}`}
                                    value={String(priceFmt.rial)}
                                    label="کپی قیمت ریال"
                                    copiedId={copiedId}
                                    onCopy={handleCopy}
                                  />
                                </div>
                              </div>
                              <div
                                className="ltr-isolate font-mono font-bold text-teal-800"
                                dir="ltr"
                              >
                                {priceFmt.rialFormatted} R / {priceFmt.tomanFormatted} T
                              </div>
                              <div className="text-slate-600">
                                به حروف:{' '}
                                <strong className="text-slate-900">{priceFmt.rialWords}</strong> (
                                {priceFmt.tomanWords})
                              </div>
                            </div>

                            <div className="space-y-1">
                              <div className="font-semibold text-slate-700">
                                مبلغ کل و شکستن سفارش ({sig.orderChunks.length} پارت):
                              </div>
                              <div
                                className="ltr-isolate font-mono font-bold text-slate-900"
                                dir="ltr"
                              >
                                {totalFmt.rialFormatted} R / {totalFmt.tomanFormatted} T
                              </div>
                              <div className="text-slate-600">
                                {totalFmt.tomanWords}
                                {sig.orderChunks.length > 1 && (
                                  <span
                                    className="block text-[11px] font-mono text-slate-500 mt-0.5 ltr-isolate"
                                    dir="ltr"
                                  >
                                    Chunks:{' '}
                                    {sig.orderChunks
                                      .map(
                                        (c) =>
                                          `#${c.chunkIndex}: ${c.shares.toLocaleString('en-US')}`
                                      )
                                      .join(' | ')}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          <NavBubbleValidator
                            idPrefix={`ticket-${sig.id}`}
                            symbol={sig.symbol}
                            side={sig.side}
                            category={sig.category}
                            orderPriceToman={editPrice}
                            onRoundPriceToman={(roundedT) => {
                              setTicketPriceBySignal((prev) => ({
                                ...prev,
                                [sig.id]: String(roundedT),
                              }));
                              setTicketBubbleConfirmKey(null);
                            }}
                            compact
                            navInput={ticketNavBySignal[sig.id] ?? ''}
                            onNavInputChange={(val) => {
                              setTicketNavBySignal((prev) => ({
                                ...prev,
                                [sig.id]: val,
                              }));
                              setTicketBubbleConfirmKey(null);
                            }}
                            boardPriceInput={ticketBoardBySignal[sig.id] ?? ''}
                            onBoardPriceInputChange={(val) => {
                              setTicketBoardBySignal((prev) => ({
                                ...prev,
                                [sig.id]: val,
                              }));
                              setTicketBubbleConfirmKey(null);
                            }}
                            defaultMarketPriceRial={priceFmt.rial}
                          />

                          {confirmGateActive && (
                            <div
                              role="alert"
                              className="p-3 rounded-lg bg-rose-50 border border-rose-300 text-xs text-rose-900 flex flex-wrap items-center justify-between gap-2"
                            >
                              <span className="font-bold">
                                Bubble Warning (&gt;{' '}
                                {getBubbleThresholdForCategory(sig.category).toFixed(1)}٪) فعال
                                است — با آگاهی از حباب ثبت می‌کنید؟
                              </span>
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    executeSignalOrder(
                                      sig,
                                      ticketBubbleConfirmKey?.endsWith(':MANUAL_REAL_PRICE')
                                        ? 'MANUAL_REAL_PRICE'
                                        : 'SYSTEM_RECOMMENDED',
                                      true,
                                      false
                                    )
                                  }
                                  className="px-3 py-1 bg-rose-700 text-white rounded-md font-medium"
                                >
                                  تایید با آگاهی از حباب
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setTicketBubbleConfirmKey(null)}
                                  className="px-3 py-1 bg-white border border-rose-300 text-rose-900 rounded-md"
                                >
                                  انصراف
                                </button>
                              </div>
                            </div>
                          )}

                          <div className="space-y-2 pt-1">
                            <div className="text-xs font-bold text-teal-900">
                              گام ۳ · ثبت محدود در کارگزاری و ذخیره در دفتر حساب
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <div className="text-[11px] space-y-0.5">
                                <div className="font-semibold text-rose-800">
                                  در کارگزاری حتماً نوع <GlossaryTerm termId="limit_order">سفارش محدود</GlossaryTerm> را انتخاب کنید و هرگز گزینه [به قیمت بازار] را نزنید.
                                </div>
                                <div className="text-slate-600">
                                  <GlossaryTerm termId="t_plus_1">قانون تسویه کارگزاری</GlossaryTerm>: فروش سهام{' '}
                                  <span className="ltr-isolate font-mono" dir="ltr">
                                    T+2
                                  </span>{' '}
                                  · خرید طلا/ثابت{' '}
                                  <span className="ltr-isolate font-mono" dir="ltr">
                                    T+1
                                  </span>
                                  .
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    executeSignalOrder(sig, 'SYSTEM_RECOMMENDED', false, false)
                                  }
                                  className="px-4 py-2 text-xs font-medium bg-teal-700 hover:bg-teal-800 text-white rounded-lg transition-colors whitespace-nowrap"
                                >
                                  ثبت سریع طبق پیشنهاد
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    executeSignalOrder(sig, 'MANUAL_REAL_PRICE', false, false)
                                  }
                                  className="px-4 py-2 text-xs font-medium bg-slate-900 hover:bg-slate-800 text-white rounded-lg transition-colors whitespace-nowrap"
                                >
                                  ثبت با قیمت/تعداد واقعی کارگزاری
                                </button>
                              </div>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>

      {/* ====================================================================
          LEVERAGED WAVE SNIPER PANEL (Shown automatically in Pro Mode or when leveraged ETFs exist)
         ==================================================================== */}
      {(isPro || leveragedPanelSummary.loadedCount > 0 || leveragedSignals.length > 0 || leveragedCollapsedOpen) ? (
        <div ref={leveragedSectionRef}>
          <LeveragedWavePanel
            ctx={ctx}
            activeStrategyId={activeStrategyId}
            navInputsBySymbol={effectiveLeveragedNavInputs}
            onChangeNavInput={handleLeveragedNavChange}
          />
        </div>
      ) : (
        <div
          ref={leveragedSectionRef}
          className="bg-white border border-slate-200 rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600"
        >
          <span>صندوق‌های اهرمی (اهرم، شتاب، موج، توان، جهش، بیدار) هنوز داده‌ای ندارند یا سیگنالی نداده‌اند.</span>
          <button
            type="button"
            onClick={() => setLeveragedCollapsedOpen(true)}
            className="text-xs font-semibold text-teal-800 hover:underline whitespace-nowrap"
          >
            نمایش جدول رصد اهرمی
          </button>
        </div>
      )}
        </div>
      )}

      {/* ====================================================================
          ACCORDION 2: قفل استراتژی اجرایی و جدول مقایسه سایه (فقط در نمای حرفه‌ای)
         ==================================================================== */}
      {isPro && (
      <section
        aria-label="قفل استراتژی و جدول مقایسه سایه"
        className="bg-white border border-slate-200 rounded-xl overflow-hidden"
      >
        <button
          type="button"
          aria-expanded={strategyAccordionOpen}
          onClick={() => setStrategyAccordionOpen((v) => !v)}
          className="w-full px-5 py-4 flex items-center justify-between gap-3 text-right hover:bg-slate-50/70 transition-colors"
        >
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-bold text-slate-900">
              ۲. قفل استراتژی اجرایی و مقایسه سایه (Shadow Compare)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              استراتژی قفل‌شده فعلی:{' '}
              <span className="ltr-isolate font-mono font-semibold text-slate-800" dir="ltr">
                {activeStrategy.codeKey}
              </span>{' '}
              ({activeStrategy.isDefaultRecommended ? 'نسخه برنده تاییدشده' : 'استراتژی سفارشی'})
            </p>
          </div>
          <span className="shrink-0 text-slate-500">
            {strategyAccordionOpen ? (
              <ChevronUp className="w-4 h-4" />
            ) : (
              <ChevronDown className="w-4 h-4" />
            )}
          </span>
        </button>

        {strategyAccordionOpen && (
          <div className="p-5 border-t border-slate-100 grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            <div className="lg:col-span-6 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800">
                  موتور اجرایی فعال:
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setStrategyUnlocked((v) => !v);
                    setPendingStrategySwitch(null);
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap flex items-center gap-1.5 ${
                    strategyUnlocked
                      ? 'bg-amber-50 border-amber-300 text-amber-900'
                      : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {strategyUnlocked ? (
                    <>
                      <Unlock className="w-3.5 h-3.5" />
                      باز (آماده انتخاب استراتژی)
                    </>
                  ) : (
                    <>
                      <Lock className="w-3.5 h-3.5" />
                      باز کردن قفل تغییر استراتژی
                    </>
                  )}
                </button>
              </div>

              <div>
                <label htmlFor="cockpit-strategy-select" className="sr-only">
                  انتخاب استراتژی اجرایی
                </label>
                <select
                  id="cockpit-strategy-select"
                  value={pendingStrategySwitch ?? activeStrategyId}
                  disabled={!strategyUnlocked}
                  onChange={(e) => {
                    const nextId = e.target.value as LiveStrategyId;
                    setPendingStrategySwitch(nextId);
                    if (nextId !== activeStrategyId) {
                      setConfirmModal('STRATEGY');
                    }
                  }}
                  className={`w-full px-3 py-2 text-xs font-medium border rounded-lg ${
                    strategyUnlocked
                      ? 'bg-white border-amber-400 text-slate-900'
                      : 'bg-slate-50 border-slate-200 text-slate-800 cursor-not-allowed'
                  }`}
                >
                  {EXECUTION_STRATEGY_CATALOG.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.codeKey} — {s.labelFa}
                      {s.isDefaultRecommended ? ' (پیش‌فرض تاییدشده)' : ''}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-slate-500 mt-1.5 leading-relaxed">
                  {activeStrategy.descriptionFa}
                </p>
              </div>
            </div>

            <div className="lg:col-span-6 border border-slate-200 rounded-lg bg-slate-50/70 overflow-hidden">
              <div className="px-3.5 py-2.5 border-b border-slate-200 bg-white">
                <div className="text-xs font-semibold text-slate-900">
                  حالت مقایسه سایه (Shadow Compare — بدون تغییر سبد)
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[460px] text-[11px] text-right">
                  <thead className="bg-slate-100 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="py-1.5 px-3 font-medium">استراتژی سایه</th>
                      <th className="py-1.5 px-3 font-medium text-center">تعداد</th>
                      <th className="py-1.5 px-3 font-medium">خلاصه سیگنال امروز</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 bg-white">
                    {snapshot.shadowRows.map((row) => (
                      <tr key={row.strategyId}>
                        <td
                          className="py-2 px-3 font-mono font-semibold text-slate-800 whitespace-nowrap"
                          dir="ltr"
                        >
                          {row.codeKey}
                        </td>
                        <td className="py-2 px-3 text-center font-mono tabular-nums font-bold text-slate-900">
                          {row.actionableCount}
                        </td>
                        <td className="py-2 px-3 text-slate-600">
                          {row.primarySignalsSummary}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </section>
      )}

      {/* ====================================================================
          ACCORDION 3: تاریخچه معاملات و بکاپ (در نمای ساده فقط وقتی تراکنش یا دیتا داریم)
         ==================================================================== */}
      {(isPro || hasRealGoldData || safeVault.tradeHistory.length > 0) && (
      <section
        aria-label="گزارش زنده، حسابرسی و پشتیبان‌گیری"
        className="bg-white border border-slate-200 rounded-xl overflow-hidden"
      >
        <button
          type="button"
          aria-expanded={auditAccordionOpen}
          onClick={() => setAuditAccordionOpen((v) => !v)}
          className="w-full px-5 py-4 flex items-center justify-between gap-3 text-right hover:bg-slate-50/70 transition-colors"
        >
          <div className="min-w-0">
            <h3 className="text-sm sm:text-base font-bold text-slate-900">
              ۳. تاریخچه حسابرسی، مقایسه Manual Override و فایل پشتیبان (
              <span className="ltr-isolate font-mono" dir="ltr">
                {vaultFileName}
              </span>
              )
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              مجموع تراکنش‌ها:{' '}
              <span className="ltr-isolate font-mono" dir="ltr">
                {safeVault.tradeHistory.length}
              </span>{' '}
              · سیستمی:{' '}
              <span className="ltr-isolate font-mono" dir="ltr">
                {systemTrades.length}
              </span>{' '}
              · دستی:{' '}
              <span className="ltr-isolate font-mono" dir="ltr">
                {overrideTrades.length}
              </span>
            </p>
          </div>
          <span className="shrink-0 text-slate-500">
            {auditAccordionOpen ? (
              <ChevronUp className="w-4 h-4" />
            ) : (
              <ChevronDown className="w-4 h-4" />
            )}
          </span>
        </button>

        {auditAccordionOpen && (
          <div className="border-t border-slate-100">
            <div className="px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-5 text-xs">
                <div>
                  <span className="text-slate-500">معاملات سیستمی:</span>{' '}
                  <strong className="font-mono tabular-nums text-teal-800">
                    {systemTrades.length}
                  </strong>{' '}
                  <span className="text-slate-400">·</span>{' '}
                  <span className="ltr-isolate font-mono text-slate-700" dir="ltr">
                    {formatScaledCapital(systemRealizedPnl)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">Manual Override:</span>{' '}
                  <strong className="font-mono tabular-nums text-amber-800">
                    {overrideTrades.length}
                  </strong>{' '}
                  <span className="text-slate-400">·</span>{' '}
                  <span className="ltr-isolate font-mono text-slate-700" dir="ltr">
                    {formatScaledCapital(overrideRealizedPnl)}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="telegram-vault-backup-btn"
                  disabled={isBackingUpVault}
                  onClick={handleSendVaultBackupToTelegram}
                  className="px-3 py-1.5 text-xs font-medium bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white rounded-lg flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Send className="w-3.5 h-3.5" />
                  {isBackingUpVault ? 'در حال ارسال بکاپ...' : 'بکاپ در تلگرام'}
                </button>
                <button
                  type="button"
                  onClick={handleExportVault}
                  className="px-3 py-1.5 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  خروجی <span className="ltr-isolate font-mono" dir="ltr">{vaultFileName}</span>
                </button>
                <button
                  type="button"
                  onClick={() => vaultImportRef.current?.click()}
                  className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" />
                  بازیابی از فایل JSON
                </button>
              </div>
            </div>

            <div className="px-5 py-2.5 border-b border-slate-100 bg-slate-50/70 flex flex-wrap items-center gap-1.5 text-xs">
              {(
                [
                  { id: 'ALL', label: `همه (${safeVault.tradeHistory.length})` },
                  { id: 'SYSTEM', label: `سیستمی (${systemTrades.length})` },
                  { id: 'OVERRIDE', label: `Manual Override (${overrideTrades.length})` },
                  { id: 'SETTLEMENT', label: 'تسویه / مستمری' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setAuditFilter(tab.id)}
                  className={`px-3 py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
                    auditFilter === tab.id
                      ? 'bg-white text-slate-900 shadow-xs border border-slate-200'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {filteredHistory.length === 0 ? (
              <div className="p-5 text-xs text-slate-500">
                هیچ تراکنش یا تصمیمی در این دسته ثبت نشده است.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-right">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="py-2.5 px-4 font-medium">تاریخ</th>
                      <th className="py-2.5 px-4 font-medium">نماد</th>
                      <th className="py-2.5 px-4 font-medium">عملیات</th>
                      <th className="py-2.5 px-4 font-medium">منبع تصمیم</th>
                      <th className="py-2.5 px-4 font-medium text-left">تعداد × قیمت</th>
                      <th className="py-2.5 px-4 font-medium text-left">سود/زیان</th>
                      <th className="py-2.5 px-4 font-medium">شرح / دلیل Override</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredHistory.slice(0, 40).map((tr) => {
                      const isOverride =
                        tr.executionSource === 'MANUAL_OVERRIDE' ||
                        tr.side === 'OVERRIDE_SKIP';
                      return (
                        <tr
                          key={tr.id}
                          className={isOverride ? 'bg-amber-50/40' : 'hover:bg-slate-50/60'}
                        >
                          <td className="py-2.5 px-4 whitespace-nowrap">
                            <span className="ltr-isolate font-mono text-slate-600" dir="ltr">
                              {tr.jDate}
                            </span>
                          </td>
                          <td className="py-2.5 px-4 font-semibold text-slate-900">
                            {tr.symbol}
                          </td>
                          <td className="py-2.5 px-4 whitespace-nowrap font-semibold">
                            <span
                              className={
                                tr.side === 'BUY'
                                  ? 'text-teal-700'
                                  : tr.side === 'SELL'
                                  ? 'text-rose-700'
                                  : tr.side === 'OVERRIDE_SKIP'
                                  ? 'text-amber-800'
                                  : 'text-slate-700'
                              }
                            >
                              {tr.side === 'BUY'
                                ? 'خرید'
                                : tr.side === 'SELL'
                                ? 'فروش'
                                : tr.side === 'OVERRIDE_SKIP'
                                ? 'رد سیگنال'
                                : 'تسویه / مستمری'}
                            </span>
                          </td>
                          <td className="py-2.5 px-4 whitespace-nowrap">
                            <span
                              className={`text-[11px] font-semibold ${
                                isOverride
                                  ? 'text-amber-800'
                                  : tr.executionSource === 'SYSTEM_RECOMMENDED'
                                  ? 'text-teal-800'
                                  : 'text-slate-700'
                              }`}
                            >
                              {isOverride
                                ? 'Manual Override'
                                : tr.executionSource === 'SYSTEM_RECOMMENDED'
                                ? 'سیستمی'
                                : tr.executionSource === 'SETTLEMENT_AUTO'
                                ? 'تسویه T+1'
                                : 'قیمت کارگزاری'}
                            </span>
                          </td>
                          <td className="py-2.5 px-4 text-left whitespace-nowrap">
                            <span className="ltr-isolate font-mono text-slate-800" dir="ltr">
                              {tr.shares > 0
                                ? `${tr.shares.toLocaleString('en-US')} × ${Math.round(
                                    tr.price
                                  ).toLocaleString('en-US')}`
                                : formatScaledCapital(tr.grossAmount)}
                            </span>
                          </td>
                          <td className="py-2.5 px-4 text-left whitespace-nowrap">
                            <span
                              dir="ltr"
                              className={`ltr-isolate font-mono font-semibold ${
                                tr.realizedPnl > 0
                                  ? 'text-teal-700'
                                  : tr.realizedPnl < 0
                                  ? 'text-rose-700'
                                  : 'text-slate-500'
                              }`}
                            >
                              {tr.realizedPnl !== 0
                                ? `${tr.realizedPnl > 0 ? '+' : ''}${formatScaledCapital(
                                    tr.realizedPnl
                                  )}`
                                : '—'}
                            </span>
                          </td>
                          <td className="py-2.5 px-4 text-slate-600">
                            {tr.strategyId && (
                              <span
                                className="ltr-isolate font-mono text-[10px] text-slate-500 ml-1.5"
                                dir="ltr"
                              >
                                [{tr.strategyId}]
                              </span>
                            )}
                            {tr.overrideReason ? (
                              <strong className="text-amber-950">{tr.overrideReason}</strong>
                            ) : (
                              tr.reason
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </section>
      )}

      {/* ====================================================================
          MODALS: تایید ایمن دو مرحله‌ای (Reset Vault / Strategy Switch / Override)
         ==================================================================== */}
      <ConfirmModal
        open={confirmModal === 'RESET'}
        title={`تایید بازنشانی سبد ${practiceMode ? 'تمرین ۶۶M' : 'اصلی ۶۶B'}`}
        description={`با تایید این عملیات، تمام موقعیت‌های باز و صف تسویه داخل «${vaultFileName}» به ساختار پایه ۴ کیف‌پولی V28.1 برمی‌گردد (امکان بازگشت با دکمه Undo پس از ریست وجود دارد). سبد ${
          practiceMode ? 'اصلی ۶۶B' : 'تمرین ۶۶M'
        } کاملاً ایزوله و دست‌نخورده باقی می‌ماند.`}
        confirmLabel="بله، ریست ساختار V28.1 انجام شود"
        cancelLabel="انصراف"
        tone="rose"
        onConfirm={executeResetV281Vault}
        onCancel={() => setConfirmModal(null)}
      />

      <ConfirmModal
        open={confirmModal === 'STRATEGY' && pendingStrategySwitch !== null}
        title="هشدار تغییر موتور اجرایی استراتژی"
        description={`آیا مطمئن هستید که می‌خواهید استراتژی زنده را به «${pendingStrategySwitch ?? ''}» تغییر دهید؟ تغییر استراتژی در میانه دوره می‌تواند با منطق بک‌تست اختلاف ایجاد کند؛ دارایی‌های فعلی و تاریخچه «${vaultFileName}» حفظ خواهند شد.`}
        confirmLabel="تایید تغییر استراتژی"
        cancelLabel="انصراف و قفل مجدد"
        tone="amber"
        onConfirm={() => {
          if (pendingStrategySwitch) executeStrategySwitch(pendingStrategySwitch);
        }}
        onCancel={() => {
          setConfirmModal(null);
          setPendingStrategySwitch(null);
          setStrategyUnlocked(false);
        }}
      />

      <ConfirmModal
        open={confirmModal === 'OVERRIDE_SIGNAL' && pendingOverrideAction !== null}
        title="تایید ثبت Manual Override روی سیگنال"
        description={
          pendingOverrideAction
            ? `عملیات روی نماد «${pendingOverrideAction.sig.symbol}» با برچسب Manual Override در تاریخچه «${vaultFileName}» ثبت می‌شود تا عملکرد تصمیم دستی شما در مقایسه با سیستم اندازه‌گیری شود.`
            : ''
        }
        confirmLabel="تایید و ثبت Manual Override"
        cancelLabel="بازگشت"
        tone="amber"
        onConfirm={() => {
          if (!pendingOverrideAction) return;
          if (pendingOverrideAction.kind === 'SKIP') {
            executeRejectSignalOverride(pendingOverrideAction.sig, true);
          } else {
            executeSignalOrder(pendingOverrideAction.sig, 'MANUAL_OVERRIDE', true, true);
          }
        }}
        onCancel={() => {
          setConfirmModal(null);
          setPendingOverrideAction(null);
        }}
      />

      <ConfirmModal
        open={confirmModal === 'OVERRIDE_OFFSYSTEM'}
        title="تایید ثبت معامله دستی خارج از سیستم"
        description={`ثبت ${offSide === 'BUY' ? 'خرید' : 'فروش'} دستی ${offQty} واحد نماد «${offSym}» به قیمت ${offPriceNum.toLocaleString('en-US')} تومان (${tomanToRial(offPriceNum).toLocaleString('en-US')} ریال) با دلیل ثبت‌شده در سبد «${vaultFileName}».`}
        confirmLabel="تایید قطعی و ثبت معامله"
        cancelLabel="ویرایش سفارش"
        tone="amber"
        onConfirm={() => {
          const fakeEvent = { preventDefault: () => {} } as React.FormEvent;
          handleOffSystemOverrideSubmit(fakeEvent, true, true);
        }}
        onCancel={() => setConfirmModal(null)}
      />
    </div>
  );
}
