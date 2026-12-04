'use client';

import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Briefcase,
  ChevronDown,
  Code2,
  Compass,
  Database,
  Gauge,
  Layers,
  LineChart,
  Menu,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react';
import {
  PrecomputedMarket,
  prepareMarketContext,
  runBacktest,
} from '@/lib/quant/backtestEngine';
import {
  parseOwnCsv,
  parsePriceCsv,
  sanitizeSplitAndDps,
} from '@/lib/quant/csvParser';
import {
  evaluateLiveStrategySignals,
  LiveStrategyId,
} from '@/lib/quant/liveSignalEngine';
import {
  DEFAULT_GOLD_PRICE_TOMAN,
  getTehranMarketStatus,
} from '@/lib/quant/persianFormat';
import {
  createV281InitialVault,
  normalizeVaultState,
  recordPmsTrade,
} from '@/lib/quant/pmsEngine';
import { runAllBacktestScenarios } from '@/lib/quant/scenarioMatrix';
import { buildStrategyDiagnosticsPayload } from '@/lib/quant/executionDiagnostics';
import { buildQuantLoopholeDiagnostics } from '@/lib/quant/iranQuantMath';
import {
  buildPortfolioRiskSnapshot,
  buildStrategyReturnsPayload,
} from '@/lib/quant/strategyChartData';
import { useTsetmcTickerFeed } from '@/lib/quant/useTsetmcTickerFeed';
import {
  DEFAULT_LIVE_RISK_SETTINGS,
  LIVE_RISK_CONTROLS_STORAGE_KEY,
  LiveRiskControlSettings,
  sanitizeLiveRiskSettings,
} from '@/lib/quant/portfolioOptimization';
import {
  BacktestResult,
  DEFAULT_FEATURE_FLAGS,
  DEFAULT_V31_CHECKBOXES,
  FeatureFlags,
  QuantPackageMetadata,
  RealMacroDataset,
  RealUploadedSymbolEntry,
  UsdMetadata,
  V31Checkboxes,
  VaultState,
} from '@/lib/quant/types';
import BacktestReportsView from './BacktestReportsView';
import ColabExportView from './ColabExportView';
import DataRegistryView from './DataRegistryView';
import ExecutionTimingAdvisorCard, {
  AdvisorExternalOrderRequest,
  AdvisorSignalPreset,
} from './ExecutionTimingAdvisorCard';
import FourPillarQuantLabPanel from './FourPillarQuantLabPanel';
import LivePmsView from './LivePmsView';
import MarketAndChartView from './MarketAndChartView';
import PortfolioRiskMetricsCard from './PortfolioRiskMetricsCard';
import ScenarioComparisonView from './ScenarioComparisonView';
import StrategyDiagnosticsPanel from './StrategyDiagnosticsPanel';
import StrategyReturnsChart from './StrategyReturnsChart';
import TodayCockpitView from './TodayCockpitView';
import {
  TsetmcSyncNotificationToast,
  TsetmcSyncStatusBar,
} from './TsetmcSyncStatusBar';
import V31CommandCenter from './V31CommandCenter';
import WidgetErrorBoundary from './WidgetErrorBoundary';
import { BankerGlossaryProvider, GlossaryTriggerButton } from './BankerGlossaryProvider';

export type WorkspaceUiMode = 'simple' | 'pro';

type TabId =
  | 'v31'
  | 'today'
  | 'execution'
  | 'pms'
  | 'market'
  | 'four_pillars'
  | 'reports'
  | 'scenarios'
  | 'data'
  | 'colab';

const PRIMARY_NAV_ITEMS: {
  id: TabId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'v31', label: 'مرکز فرمان V32.0', icon: Gauge },
  { id: 'today', label: 'سبد و فایل‌ها', icon: Compass },
  { id: 'execution', label: 'میز اجرا', icon: Sparkles },
  { id: 'pms', label: 'دفتر حساب', icon: Briefcase },
  { id: 'market', label: 'بازار و نمودار', icon: LineChart },
];

const QUANT_LAB_NAV_ITEMS: {
  id: TabId;
  label: string;
  descFa: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  {
    id: 'four_pillars',
    label: 'موتور ۴ رکن کوانت (علم جدید)',
    descFa: 'ریزساختار ۵ سطح و هاوکز، رژیم HMM و کالمن، NLP کدال و پورتفوی HRP/DSR',
    icon: Sparkles,
  },
  {
    id: 'reports',
    label: 'گزارش بکتست و نمودار V32.0',
    descFa: 'مقایسه عملکرد، افت سرمایه و دیاگرام لغزش اجرای V32.0',
    icon: BarChart3,
  },
  {
    id: 'scenarios',
    label: 'مقایسه سناریوهای V32.0',
    descFa: 'ماتریس V32.0، استرس ۳٪ و ۵٪، اهرمی و آزمون کور ۱۴۰۴–۱۴۰۵',
    icon: Layers,
  },
  {
    id: 'data',
    label: 'دیتای تلگرام و فایل‌ها',
    descFa: 'آپلود PRICE/OWN/NAV واقعی، ZIP و بررسی سلامت داده',
    icon: Database,
  },
  {
    id: 'colab',
    label: 'خروجی پایتون Colab',
    descFa: 'تولید کد بازتولیدپذیر برای تحقیق مستقل',
    icon: Code2,
  },
];

const QUANT_LAB_IDS = new Set<TabId>(['four_pillars', 'reports', 'scenarios', 'data', 'colab']);

const INITIAL_BACKTEST_FLAGS: FeatureFlags = {
  ...DEFAULT_FEATURE_FLAGS,
  USE_V31_MECHANICAL_ENGINE: true,
  USE_V30_ZONE_THERMOMETER: false,
  USE_V28_1_HYBRID_KISS: false,
  USE_RELATIVE_GOLD_ROTATION: false,
  KISS_CORE_ONLY: false,
  EXCLUDE_1399_RALLY: true,
  PARAM_SENSITIVITY_10PCT: true,
  v31Checkboxes: { ...DEFAULT_V31_CHECKBOXES },
};

const VALID_V31_STRATEGIES = new Set<LiveStrategyId>([
  'v31_core',
  'v31_pessimistic_3pct_stress',
  'v31_brutal_5pct_stress',
  'v31_no_leveraged_sniper',
  'v31_with_single_stocks',
]);

const VAULT_STORAGE_KEY = 'vault_main_v28.json';
const PRACTICE_VAULT_STORAGE_KEY = 'vault_practice_v28.json';
const MAIN_UNDO_STORAGE_KEY = 'vault_main_v28_undo_history';
const PRACTICE_UNDO_STORAGE_KEY = 'vault_practice_v28_undo_history';
const LEGACY_VAULT_STORAGE_KEY = 'banker_online_v27_vault';
const LEGACY_PRACTICE_VAULT_STORAGE_KEY = 'banker_online_v27_practice_vault';
const PRACTICE_MODE_STORAGE_KEY = 'banker_online_v28_practice_mode';
const LEGACY_PRACTICE_MODE_STORAGE_KEY = 'banker_online_v27_practice_mode';
const ACTIVE_STRATEGY_STORAGE_KEY = 'banker_online_v31_active_strategy';
const V31_CHECKBOXES_STORAGE_KEY = 'banker_online_v32_checkboxes';
const LEVERAGED_NAVS_STORAGE_KEY = 'banker_online_v28_leveraged_navs';

interface VaultHistoryState {
  present: VaultState;
  past: VaultState[];
  undoGeneration: number;
}

type VaultHistoryAction =
  | { type: 'LOAD'; vault: VaultState; past?: VaultState[] }
  | { type: 'UPDATE'; next: VaultState; pushUndo: boolean }
  | { type: 'UNDO' };

function cloneVault(v: VaultState): VaultState {
  return typeof structuredClone === 'function'
    ? structuredClone(v)
    : (JSON.parse(JSON.stringify(v)) as VaultState);
}

function vaultHistoryReducer(
  state: VaultHistoryState,
  action: VaultHistoryAction
): VaultHistoryState {
  switch (action.type) {
    case 'LOAD': {
      const clean = cloneVault(normalizeVaultState(action.vault));
      const cleanPast = Array.isArray(action.past)
        ? action.past.slice(0, 10).map((p) => cloneVault(normalizeVaultState(p)))
        : [];
      return {
        present: clean,
        past: cleanPast,
        undoGeneration: state.undoGeneration,
      };
    }
    case 'UPDATE': {
      const clean = cloneVault(normalizeVaultState(action.next));
      return {
        present: clean,
        past: action.pushUndo
          ? [cloneVault(state.present), ...state.past].slice(0, 15)
          : state.past,
        undoGeneration: state.undoGeneration,
      };
    }
    case 'UNDO': {
      if (state.past.length === 0) return state;
      const [prev, ...rest] = state.past;
      return {
        present: cloneVault(normalizeVaultState(prev)),
        past: rest,
        undoGeneration: state.undoGeneration + 1,
      };
    }
    default:
      return state;
  }
}

interface FloatingUndoToastState {
  id: number;
  messageFa: string;
}

export default function BankerWorkspace() {
  const [activeTab, setActiveTab] = useState<TabId>('v31');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [quantMenuOpen, setQuantMenuOpen] = useState(false);
  const [v31Checkboxes, setV31Checkboxes] = useState<V31Checkboxes>({
    ...DEFAULT_V31_CHECKBOXES,
  });
  const [flags, setFlags] = useState<FeatureFlags>(INITIAL_BACKTEST_FLAGS);
  const [activeStrategyId, setActiveStrategyId] = useState<LiveStrategyId>('v31_core');
  const [selectedRiskScenarioId, setSelectedRiskScenarioId] = useState<string>('v31_core');
  const [customEntries, setCustomEntries] = useState<Record<string, RealUploadedSymbolEntry>>({});
  const [realMacro, setRealMacro] = useState<RealMacroDataset | undefined>(undefined);
  const [goldBenchmarkMode, setGoldBenchmarkMode] = useState<string>('AVERAGE');
  const [quantMetadata, setQuantMetadata] = useState<QuantPackageMetadata | undefined>(undefined);
  const [usdMetadata, setUsdMetadata] = useState<UsdMetadata | undefined>(undefined);
  const [leveragedNavInputs, setLeveragedNavInputs] = useState<Record<string, string>>({});
  const [loadedSources, setLoadedSources] = useState<string[]>([
    'در حال بارگذاری فایل‌های پیوست کاربر...',
  ]);
  const [isRunning, setIsRunning] = useState(false);

  const [externalAdvisorOrder, setExternalAdvisorOrder] =
    useState<AdvisorExternalOrderRequest | null>(null);
  const [liveRiskSettings, setLiveRiskSettings] = useState<LiveRiskControlSettings>(
    DEFAULT_LIVE_RISK_SETTINGS
  );
  const [storageWarning, setStorageWarning] = useState<string | null>(null);
  const [undoToast, setUndoToast] = useState<FloatingUndoToastState | null>(null);

  const handleUpdateLiveRiskSettings = useCallback((next: LiveRiskControlSettings) => {
    const clean = sanitizeLiveRiskSettings(next);
    setLiveRiskSettings(clean);
    try {
      window.localStorage.setItem(LIVE_RISK_CONTROLS_STORAGE_KEY, JSON.stringify(clean));
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  const quantDropdownRef = useRef<HTMLDivElement>(null);
  const undoToastTimerRef = useRef<number | null>(null);

  const handleChangeLeveragedNav = useCallback((symbol: string, value: string) => {
    setLeveragedNavInputs((prev) => ({ ...prev, [symbol]: value }));
  }, []);

  const flagsRef = useRef(flags);
  useEffect(() => {
    flagsRef.current = flags;
  }, [flags]);

  // Close Quant Lab dropdown on outside click or Escape
  useEffect(() => {
    if (!quantMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        quantDropdownRef.current &&
        !quantDropdownRef.current.contains(e.target as Node)
      ) {
        setQuantMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setQuantMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [quantMenuOpen]);

  // Clean up undo toast timer on unmount
  useEffect(() => {
    return () => {
      if (undoToastTimerRef.current !== null) {
        window.clearTimeout(undoToastTimerRef.current);
      }
    };
  }, []);

  // Build Market Context strictly from real uploaded CSV/ZIP entries
  const marketCtx: PrecomputedMarket = useMemo(() => {
    return prepareMarketContext(customEntries, realMacro, {
      goldBenchmarkMode,
      quantMetadata,
      usdMetadata,
    });
  }, [customEntries, realMacro, goldBenchmarkMode, quantMetadata, usdMetadata]);

  // Lazy computation of V31 scenario matrix when Quant Lab reports/scenarios are open
  const needsScenarioMatrix = activeTab === 'scenarios' || activeTab === 'reports';
  const scenarioRows = useMemo(() => {
    if (!needsScenarioMatrix) return [];
    return runAllBacktestScenarios(marketCtx, v31Checkboxes);
  }, [marketCtx, needsScenarioMatrix, v31Checkboxes]);

  // Real-time TSETMC feed dedicated to Market & Chart view (never flashes red/green on Today view)
  const tsetmcFeed = useTsetmcTickerFeed({
    marketCtx,
    pollIntervalMs: 30_000,
    enabled: true,
  });

  const [backtestResult, setBacktestResult] = useState<BacktestResult>(() =>
    runBacktest(prepareMarketContext(), INITIAL_BACKTEST_FLAGS)
  );

  // Lazy quant charts strictly on Reports tab
  const strategyReturnsPayload = useMemo(() => {
    if (activeTab !== 'reports') return null;
    return buildStrategyReturnsPayload(marketCtx, 110, scenarioRows);
  }, [marketCtx, scenarioRows, activeTab]);

  const portfolioRiskSnapshot = useMemo(() => {
    if (activeTab !== 'reports' || !strategyReturnsPayload) return null;
    return buildPortfolioRiskSnapshot(
      backtestResult,
      strategyReturnsPayload,
      activeStrategyId,
      scenarioRows,
      selectedRiskScenarioId
    );
  }, [
    backtestResult,
    strategyReturnsPayload,
    activeStrategyId,
    scenarioRows,
    selectedRiskScenarioId,
    activeTab,
  ]);

  const reportsLoopholeDiagnostics = useMemo(() => {
    if (activeTab !== 'reports') return null;
    return buildQuantLoopholeDiagnostics(marketCtx);
  }, [marketCtx, activeTab]);

  const strategyDiagnosticsPayload = useMemo(() => {
    if (activeTab !== 'reports') return null;
    return buildStrategyDiagnosticsPayload(
      backtestResult,
      scenarioRows,
      activeStrategyId,
      selectedRiskScenarioId,
      reportsLoopholeDiagnostics ?? undefined
    );
  }, [
    backtestResult,
    scenarioRows,
    activeStrategyId,
    selectedRiskScenarioId,
    activeTab,
    reportsLoopholeDiagnostics,
  ]);

  // Live PMS Vaults persisted strictly in isolated keys (vault_main_v28.json & vault_practice_v28.json)
  const [practiceMode, setPracticeMode] = useState<boolean>(false);
  const [mainHistory, dispatchMain] = useReducer(vaultHistoryReducer, undefined, () => ({
    present: createV281InitialVault(66_000_000_000, '2026-10-28', DEFAULT_GOLD_PRICE_TOMAN, false),
    past: [],
    undoGeneration: 0,
  }));
  const [practiceHistory, dispatchPractice] = useReducer(vaultHistoryReducer, undefined, () => ({
    present: createV281InitialVault(66_000_000, '2026-10-28', DEFAULT_GOLD_PRICE_TOMAN, true),
    past: [],
    undoGeneration: 0,
  }));
  const storageLoadedRef = useRef(false);

  // Load persisted vaults & active strategy on client mount
  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (!active) return;
      try {
        const saved =
          window.localStorage.getItem(VAULT_STORAGE_KEY) ??
          window.localStorage.getItem(LEGACY_VAULT_STORAGE_KEY);
        const savedMainUndoRaw = window.localStorage.getItem(MAIN_UNDO_STORAGE_KEY);
        const parsedMainUndo = savedMainUndoRaw
          ? (JSON.parse(savedMainUndoRaw) as VaultState[])
          : [];
        if (saved) {
          const parsed = JSON.parse(saved) as VaultState;
          if (parsed && typeof parsed.freeCash === 'number') {
            dispatchMain({
              type: 'LOAD',
              vault: { ...parsed, practiceMode: false },
              past: Array.isArray(parsedMainUndo) ? parsedMainUndo : [],
            });
          }
        }
        const savedPractice =
          window.localStorage.getItem(PRACTICE_VAULT_STORAGE_KEY) ??
          window.localStorage.getItem(LEGACY_PRACTICE_VAULT_STORAGE_KEY);
        const savedPracticeUndoRaw = window.localStorage.getItem(PRACTICE_UNDO_STORAGE_KEY);
        const parsedPracticeUndo = savedPracticeUndoRaw
          ? (JSON.parse(savedPracticeUndoRaw) as VaultState[])
          : [];
        if (savedPractice) {
          const parsedPractice = JSON.parse(savedPractice) as VaultState;
          if (parsedPractice && typeof parsedPractice.freeCash === 'number') {
            dispatchPractice({
              type: 'LOAD',
              vault: { ...parsedPractice, practiceMode: true },
              past: Array.isArray(parsedPracticeUndo) ? parsedPracticeUndo : [],
            });
          }
        }
        const savedMode =
          window.localStorage.getItem(PRACTICE_MODE_STORAGE_KEY) ??
          window.localStorage.getItem(LEGACY_PRACTICE_MODE_STORAGE_KEY);
        if (savedMode === 'true') {
          setPracticeMode(true);
        }
        const savedStrategy = window.localStorage.getItem(ACTIVE_STRATEGY_STORAGE_KEY);
        if (savedStrategy && VALID_V31_STRATEGIES.has(savedStrategy as LiveStrategyId)) {
          setActiveStrategyId(savedStrategy as LiveStrategyId);
          setSelectedRiskScenarioId(savedStrategy);
        }
        const savedCheckboxesRaw = window.localStorage.getItem(V31_CHECKBOXES_STORAGE_KEY);
        if (savedCheckboxesRaw) {
          const parsedCb = JSON.parse(savedCheckboxesRaw) as Partial<V31Checkboxes>;
          if (parsedCb && typeof parsedCb === 'object') {
            const mergedCb: V31Checkboxes = { ...DEFAULT_V31_CHECKBOXES, ...parsedCb };
            setV31Checkboxes(mergedCb);
            setFlags((prev) => ({ ...prev, v31Checkboxes: mergedCb }));
          }
        }
        const savedLeveragedNavs = window.localStorage.getItem(LEVERAGED_NAVS_STORAGE_KEY);
        if (savedLeveragedNavs) {
          const parsedNavs = JSON.parse(savedLeveragedNavs) as Record<string, string>;
          if (parsedNavs && typeof parsedNavs === 'object' && !Array.isArray(parsedNavs)) {
            setLeveragedNavInputs(parsedNavs);
          }
        }
        const savedRiskCtrl = window.localStorage.getItem(LIVE_RISK_CONTROLS_STORAGE_KEY);
        if (savedRiskCtrl) {
          const parsedCtrl = JSON.parse(savedRiskCtrl) as Partial<LiveRiskControlSettings>;
          setLiveRiskSettings(sanitizeLiveRiskSettings(parsedCtrl));
        }
      } catch {
        // Ignore corrupt storage
      } finally {
        storageLoadedRef.current = true;
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // Cross-tab localStorage synchronization
  useEffect(() => {
    const handleStorageSync = (e: StorageEvent) => {
      if (!e.newValue) return;
      try {
        if (e.key === VAULT_STORAGE_KEY) {
          const parsed = JSON.parse(e.newValue) as VaultState;
          if (parsed && typeof parsed.freeCash === 'number') {
            dispatchMain({ type: 'LOAD', vault: { ...parsed, practiceMode: false } });
          }
        } else if (e.key === PRACTICE_VAULT_STORAGE_KEY) {
          const parsed = JSON.parse(e.newValue) as VaultState;
          if (parsed && typeof parsed.freeCash === 'number') {
            dispatchPractice({ type: 'LOAD', vault: { ...parsed, practiceMode: true } });
          }
        } else if (e.key === PRACTICE_MODE_STORAGE_KEY) {
          setPracticeMode(e.newValue === 'true');
        }
      } catch {
        // Ignore malformed cross-tab event
      }
    };
    window.addEventListener('storage', handleStorageSync);
    return () => window.removeEventListener('storage', handleStorageSync);
  }, []);

  // Persist vaults, undo history & NAV inputs
  useEffect(() => {
    if (!storageLoadedRef.current) return;
    try {
      window.localStorage.setItem(
        VAULT_STORAGE_KEY,
        JSON.stringify(mainHistory.present)
      );
      window.localStorage.setItem(
        MAIN_UNDO_STORAGE_KEY,
        JSON.stringify(mainHistory.past.slice(0, 10))
      );
    } catch {
      Promise.resolve().then(() =>
        setStorageWarning(
          'ذخیره خودکار دفتر حساب اصلی در حافظه مرورگر (LocalStorage) ناموفق بود. لطفاً از بخش تنظیمات، فایل پشتیبان JSON دانلود کنید.'
        )
      );
    }
  }, [mainHistory.present, mainHistory.past]);

  useEffect(() => {
    if (!storageLoadedRef.current) return;
    try {
      window.localStorage.setItem(
        PRACTICE_VAULT_STORAGE_KEY,
        JSON.stringify(practiceHistory.present)
      );
      window.localStorage.setItem(
        PRACTICE_UNDO_STORAGE_KEY,
        JSON.stringify(practiceHistory.past.slice(0, 10))
      );
    } catch {
      Promise.resolve().then(() =>
        setStorageWarning(
          'ذخیره خودکار حساب تمرینی در حافظه مرورگر (LocalStorage) ناموفق بود. لطفاً فایل پشتیبان JSON دانلود کنید.'
        )
      );
    }
  }, [practiceHistory.present, practiceHistory.past]);

  useEffect(() => {
    if (!storageLoadedRef.current) return;
    try {
      window.localStorage.setItem(
        LEVERAGED_NAVS_STORAGE_KEY,
        JSON.stringify(leveragedNavInputs)
      );
    } catch {
      Promise.resolve().then(() =>
        setStorageWarning(
          'ذخیره ورودی‌های NAV در حافظه مرورگر با محدودیت مواجه شد.'
        )
      );
    }
  }, [leveragedNavInputs]);

  const handleUpdateVault = useCallback((next: VaultState, pushUndo = true) => {
    storageLoadedRef.current = true;
    dispatchMain({
      type: 'UPDATE',
      next: { ...next, practiceMode: false },
      pushUndo,
    });
  }, []);

  const handleUpdatePracticeVault = useCallback((next: VaultState, pushUndo = true) => {
    storageLoadedRef.current = true;
    dispatchPractice({
      type: 'UPDATE',
      next: { ...next, practiceMode: true },
      pushUndo,
    });
  }, []);

  const handleUndoLast = useCallback((): boolean => {
    if (practiceMode) {
      if (practiceHistory.past.length === 0) return false;
      dispatchPractice({ type: 'UNDO' });
      return true;
    }
    if (mainHistory.past.length === 0) return false;
    dispatchMain({ type: 'UNDO' });
    return true;
  }, [practiceMode, practiceHistory.past.length, mainHistory.past.length]);

  const showFloatingUndoToast = useCallback((messageFa: string) => {
    if (undoToastTimerRef.current !== null) {
      window.clearTimeout(undoToastTimerRef.current);
    }
    setUndoToast({ id: Date.now(), messageFa });
    undoToastTimerRef.current = window.setTimeout(() => {
      setUndoToast(null);
      undoToastTimerRef.current = null;
    }, 6500);
  }, []);

  const handleChangeActiveStrategyId = useCallback((id: LiveStrategyId) => {
    setActiveStrategyId(id);
    setSelectedRiskScenarioId(id);
    try {
      window.localStorage.setItem(ACTIVE_STRATEGY_STORAGE_KEY, id);
    } catch {
      // Ignore
    }
  }, []);

  const handleTogglePracticeMode = useCallback((enabled: boolean) => {
    setPracticeMode(enabled);
    try {
      window.localStorage.setItem(PRACTICE_MODE_STORAGE_KEY, String(enabled));
    } catch {
      // Ignore
    }
  }, []);

  // Load user-attached PRICE_استیل.csv & OWN_استیل.csv automatically
  useEffect(() => {
    let cancelled = false;
    fetch('/api/attached-csv')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data || !data.priceCsv) return;
        const pRows = parsePriceCsv(data.priceCsv);
        const oRows = data.ownCsv ? parseOwnCsv(data.ownCsv) : [];
        const sanitized = sanitizeSplitAndDps(pRows, oRows);
        if (sanitized.length > 0) {
          const entry: RealUploadedSymbolEntry = {
            bars: sanitized,
            priceFileName: data.priceFileName ?? 'PRICE_استیل.csv',
            ownFileName: data.ownFileName,
          };
          setCustomEntries((prev) => {
            const merged = { [data.symbol]: entry, ...prev };
            const nextCtx = prepareMarketContext(merged, realMacro);
            setBacktestResult(runBacktest(nextCtx, flagsRef.current));
            return merged;
          });
          setLoadedSources([
            `فایل قیمت پیوست: ${data.priceFileName} (${pRows.length} روز — نماد ${data.symbol})`,
            `فایل حقیقی/حقوقی پیوست: ${data.ownFileName} (${oRows.length} روز)`,
          ]);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLoadedSources(['هیچ فایل واقعی در دسترس نیست — لطفاً ZIP یا CSV واقعی آپلود کنید.']);
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleRunBacktest = useCallback(() => {
    setIsRunning(true);
    window.setTimeout(() => {
      const res = runBacktest(marketCtx, flags);
      setBacktestResult(res);
      setIsRunning(false);
    }, 30);
  }, [marketCtx, flags]);

  const handleChangeV31Checkboxes = useCallback((next: V31Checkboxes) => {
    setV31Checkboxes(next);
    setFlags((prev) => ({
      ...prev,
      USE_V31_MECHANICAL_ENGINE: true,
      v31Checkboxes: next,
    }));
    try {
      window.localStorage.setItem(V31_CHECKBOXES_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }, []);

  const handleRerunV31WithCheckboxes = useCallback(
    (next: V31Checkboxes) => {
      const nextFlags: FeatureFlags = {
        ...flagsRef.current,
        ONLY_REAL_UPLOADED_DATA: true,
        USE_V31_MECHANICAL_ENGINE: true,
        USE_V30_ZONE_THERMOMETER: false,
        USE_V28_1_HYBRID_KISS: false,
        USE_RELATIVE_GOLD_ROTATION: false,
        KISS_CORE_ONLY: false,
        v31Checkboxes: next,
      };
      setV31Checkboxes(next);
      setFlags(nextFlags);
      setIsRunning(true);
      window.setTimeout(() => {
        const res = runBacktest(marketCtx, nextFlags);
        setBacktestResult(res);
        setIsRunning(false);
      }, 20);
    },
    [marketCtx]
  );

  const handleFlagsChange = useCallback(
    (nextFlags: FeatureFlags) => {
      const enforced: FeatureFlags = { ...nextFlags, ONLY_REAL_UPLOADED_DATA: true };
      if (enforced.v31Checkboxes) {
        setV31Checkboxes({ ...DEFAULT_V31_CHECKBOXES, ...enforced.v31Checkboxes });
      }
      setFlags(enforced);
      setIsRunning(true);
      window.setTimeout(() => {
        const res = runBacktest(marketCtx, enforced);
        setBacktestResult(res);
        setIsRunning(false);
      }, 20);
    },
    [marketCtx]
  );

  const handleChangeGoldBenchmarkMode = useCallback(
    (nextMode: string) => {
      setGoldBenchmarkMode(nextMode);
      const nextCtx = prepareMarketContext(customEntries, realMacro, {
        goldBenchmarkMode: nextMode,
        quantMetadata,
        usdMetadata,
      });
      setBacktestResult(runBacktest(nextCtx, flagsRef.current));
    },
    [customEntries, realMacro, quantMetadata, usdMetadata]
  );

  const handleApplyCustomData = useCallback(
    (
      entries: Record<string, RealUploadedSymbolEntry>,
      sourceDescriptions: string[],
      macro?: RealMacroDataset,
      metadata?: { quantMetadata?: QuantPackageMetadata; usdMetadata?: UsdMetadata }
    ) => {
      const merged = { ...customEntries, ...entries };
      const nextMacro = macro ?? realMacro;
      const nextQuantMeta = metadata?.quantMetadata ?? quantMetadata;
      const nextUsdMeta = metadata?.usdMetadata ?? usdMetadata;
      setCustomEntries(merged);
      if (macro) setRealMacro(macro);
      if (metadata?.quantMetadata) setQuantMetadata(metadata.quantMetadata);
      if (metadata?.usdMetadata) setUsdMetadata(metadata.usdMetadata);
      setLoadedSources((prev) => {
        const filteredPrev = prev.filter(
          (item) => !item.includes('در حال بارگذاری') && !item.includes('هیچ فایل واقعی')
        );
        return Array.from(new Set([...filteredPrev, ...sourceDescriptions]));
      });
      const nextCtx = prepareMarketContext(merged, nextMacro, {
        goldBenchmarkMode,
        quantMetadata: nextQuantMeta,
        usdMetadata: nextUsdMeta,
      });
      setBacktestResult(runBacktest(nextCtx, flags));
    },
    [customEntries, realMacro, flags, goldBenchmarkMode, quantMetadata, usdMetadata]
  );

  const activeVault = practiceMode ? practiceHistory.present : mainHistory.present;
  const canUndoActive = practiceMode
    ? practiceHistory.past.length > 0
    : mainHistory.past.length > 0;
  const activeUndoGeneration = practiceMode
    ? practiceHistory.undoGeneration
    : mainHistory.undoGeneration;

  const actionableLiveSignals = useMemo(() => {
    const evaluated = evaluateLiveStrategySignals(
      marketCtx,
      activeVault,
      activeStrategyId,
      v31Checkboxes
    );
    return evaluated.signals.filter(
      (s) => s.actionable && (s.side === 'BUY' || s.side === 'SELL')
    );
  }, [marketCtx, activeVault, activeStrategyId, v31Checkboxes]);

  const actionableSignalPresets: AdvisorSignalPreset[] = useMemo(
    () =>
      actionableLiveSignals.map((s) => ({
        id: s.id,
        symbol: s.symbol,
        side: s.side,
        suggestedShares: s.suggestedShares,
        labelFa: `${s.symbol} — ${s.signalLabelFa}`,
        reasonFa: s.reason,
      })),
    [actionableLiveSignals]
  );

  const navigateToTab = useCallback((tab: TabId) => {
    setActiveTab(tab);
    setQuantMenuOpen(false);
    setMobileNavOpen(false);
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, []);

  const handleSendToExecutionAdvisor = useCallback(
    (req: { symbol: string; side: 'BUY' | 'SELL'; shares: number; reasonFa?: string }) => {
      setExternalAdvisorOrder({
        id: Date.now(),
        symbol: req.symbol,
        side: req.side,
        shares: req.shares,
        reasonFa: req.reasonFa,
      });
      navigateToTab('execution');
    },
    [navigateToTab]
  );

  const handleOpenExecutionForSymbol = useCallback(
    (symbol: string, side: 'BUY' | 'SELL') => {
      const heldShares = activeVault.positions[symbol]?.shares ?? 0;
      const defaultShares = side === 'SELL' && heldShares > 0 ? Math.round(heldShares) : 0;
      handleSendToExecutionAdvisor({
        symbol,
        side,
        shares: defaultShares,
        reasonFa:
          side === 'SELL'
            ? `آماده‌سازی فروش ${symbol} از تابلوی زنده بازار`
            : `برنامه‌ریزی خرید پله‌ای ${symbol} از تابلوی زنده بازار`,
      });
    },
    [activeVault.positions, handleSendToExecutionAdvisor]
  );

  const handleCommitAdvisorTrade = useCallback(
    (params: {
      symbol: string;
      side: 'BUY' | 'SELL';
      shares: number;
      priceToman: number;
      noteFa?: string;
    }): { ok: boolean; message: string } => {
      const clock = getTehranMarketStatus(new Date());
      const lastBarIdx = Math.max(0, marketCtx.calendar.length - 1);
      const goldSym = marketCtx.goldBenchmarkSymbol ?? 'عیار';
      const goldBars =
        marketCtx.datasets[goldSym] ??
        marketCtx.datasets['عیار'] ??
        marketCtx.datasets['لوتوس'];
      const liveGoldPrice =
        goldBars && goldBars.length > 0 && goldBars[goldBars.length - 1].adjFinal > 0
          ? goldBars[goldBars.length - 1].adjFinal
          : marketCtx.goldEtfComparisons?.[0]?.latestPriceToman ?? DEFAULT_GOLD_PRICE_TOMAN;

      const res = recordPmsTrade(activeVault, {
        symbol: params.symbol,
        side: params.side,
        shares: params.shares,
        price: params.priceToman,
        date: clock.tehranIsoDate,
        jDate: clock.tehranJDate,
        safeSkimEnabled: flags.Safe_Skim,
        currentBarIdx: lastBarIdx,
        twoStepSettlement: true,
        executionSource: 'MANUAL_REAL_PRICE',
        strategyId: activeStrategyId,
        allowGoldParkDraw: params.side === 'BUY',
        goldRefPrice: liveGoldPrice,
      });

      if (res.error) {
        return { ok: false, message: res.error };
      }

      if (practiceMode) {
        handleUpdatePracticeVault(res.vault, true);
      } else {
        handleUpdateVault(res.vault, true);
      }

      const sideFa = params.side === 'BUY' ? 'خرید' : 'فروش';
      const formattedShares = Math.round(params.shares).toLocaleString('en-US');
      const msg = res.createdSettlement
        ? `معامله ${sideFa} ${formattedShares} سهم ${params.symbol} ثبت و مبلغ آن در صف تسویه ${res.createdSettlement.settlementCycleLabel ?? 'T+1'} قفل شد.`
        : `معامله ${sideFa} ${formattedShares} سهم ${params.symbol} با موفقیت در دفتر حساب سبد ثبت شد.`;

      showFloatingUndoToast(
        `${sideFa} ${formattedShares} سهم ${params.symbol} در دفتر حساب ثبت شد.`
      );

      return {
        ok: true,
        message: msg,
      };
    },
    [
      activeVault,
      marketCtx,
      flags.Safe_Skim,
      activeStrategyId,
      practiceMode,
      handleUpdatePracticeVault,
      handleUpdateVault,
      showFloatingUndoToast,
    ]
  );

  const isQuantLabActive = QUANT_LAB_IDS.has(activeTab);

  return (
    <BankerGlossaryProvider>
      <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-slate-900">
        {/* Mode-Error Prevention Top Hairline — ONLY rendered in Practice Mode (66M) */}
        {practiceMode && (
          <div
            data-testid="practice-mode-top-banner"
            className="bg-amber-50 border-b border-amber-200 text-amber-950 px-4 py-1.5 text-xs no-print"
          >
            <div className="max-w-[1280px] mx-auto flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-medium">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span>
                  حالت تمرین ۶۶ میلیون تومانی فعال است — تغییرات این بخش روی حساب اصلی ۶۶ میلیارد تومانی اثری ندارد.
                </span>
              </div>
              <button
                type="button"
                data-testid="exit-practice-banner-btn"
                onClick={() => handleTogglePracticeMode(false)}
                className="text-xs font-semibold text-amber-900 hover:text-amber-950 underline underline-offset-4 whitespace-nowrap"
              >
                بازگشت به حساب اصلی ۶۶ میلیارد
              </button>
            </div>
          </div>
        )}

        {/* Gen-2 Calm Wealth 56px 3-Zone Sticky Top Navigation Bar (Zero Permanent Sidebar) */}
        <header className="sticky top-0 z-30 h-14 bg-white/95 backdrop-blur border-b border-slate-200/80 no-print">
          <div className="max-w-[1280px] h-full mx-auto px-4 sm:px-6 flex items-center justify-between gap-3">
            {/* Zone 1: Brand Wordmark + Mobile Hamburger */}
            <div className="flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                aria-label="باز کردن منو"
                data-testid="mobile-nav-open-btn"
                onClick={() => setMobileNavOpen(true)}
                className="md:hidden p-1.5 -mr-1.5 text-slate-600 hover:text-slate-900 rounded-lg"
              >
                <Menu className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={() => navigateToTab('v31')}
                className="flex items-center gap-2 text-right focus:outline-none group"
              >
                <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap group-hover:text-teal-800 transition-colors">
                  بنکدار آنلاین V32.0
                </span>
              </button>
            </div>

            {/* Zone 2: Clean Single-Line Navigation */}
            <nav
              aria-label="ناوبری اصلی"
              className="hidden md:flex items-center gap-1"
            >
              {PRIMARY_NAV_ITEMS.map((item) => {
                const active = activeTab === item.id;
                const badgeCount =
                  item.id === 'v31' ? actionableLiveSignals.length : 0;
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`nav-tab-${item.id}`}
                    aria-current={active ? 'page' : undefined}
                    onClick={() => navigateToTab(item.id)}
                    className={`relative h-14 px-3.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                      active
                        ? 'text-teal-800 font-semibold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <span>{item.label}</span>
                    {badgeCount > 0 && (
                      <span
                        className="font-mono tabular-nums text-[11px] font-semibold px-1.5 py-0.2 rounded-md bg-teal-50 text-teal-800"
                        dir="ltr"
                      >
                        {badgeCount}
                      </span>
                    )}
                    {active && (
                      <span className="absolute bottom-0 inset-x-3 h-0.5 bg-teal-700 rounded-t-full" />
                    )}
                  </button>
                );
              })}

              {/* Quiet Quant Lab Dropdown */}
              <div ref={quantDropdownRef} className="relative">
                <button
                  type="button"
                  data-testid="nav-quant-dropdown-btn"
                  aria-expanded={quantMenuOpen}
                  aria-haspopup="menu"
                  onClick={() => setQuantMenuOpen((v) => !v)}
                  className={`relative h-14 px-3 text-sm font-medium transition-colors whitespace-nowrap shrink-0 flex items-center gap-1 ${
                    isQuantLabActive
                      ? 'text-teal-800 font-semibold'
                      : 'text-slate-500 hover:text-slate-900'
                  }`}
                >
                  <span>آزمایشگاه کوانت</span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform ${
                      quantMenuOpen ? 'rotate-180' : ''
                    }`}
                  />
                  {isQuantLabActive && (
                    <span className="absolute bottom-0 inset-x-3 h-0.5 bg-teal-700 rounded-t-full" />
                  )}
                </button>

                {quantMenuOpen && (
                  <div
                    role="menu"
                    data-testid="nav-quant-dropdown-menu"
                    className="absolute left-0 top-[calc(100%+4px)] w-64 bg-white border border-slate-200 rounded-xl shadow-lg py-1.5 z-50"
                  >
                    {QUANT_LAB_NAV_ITEMS.map((item) => {
                      const Icon = item.icon;
                      const active = activeTab === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          role="menuitem"
                          data-testid={`nav-quant-item-${item.id}`}
                          onClick={() => navigateToTab(item.id)}
                          className={`w-full px-3.5 py-2.5 text-right flex items-start gap-2.5 transition-colors ${
                            active
                              ? 'bg-teal-50/70 text-teal-900'
                              : 'text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <Icon
                            className={`w-4 h-4 shrink-0 mt-0.5 ${
                              active ? 'text-teal-700' : 'text-slate-400'
                            }`}
                          />
                          <div className="min-w-0">
                            <div className="text-xs font-semibold">{item.label}</div>
                            <div className="text-[11px] text-slate-500 leading-snug mt-0.5">
                              {item.descFa}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </nav>

            {/* Zone 3: Glossary + Single Contextual Primary CTA */}
            <div className="flex items-center gap-2 shrink-0">
              <GlossaryTriggerButton />
              {isQuantLabActive ? (
                <button
                  type="button"
                  onClick={handleRunBacktest}
                  disabled={isRunning}
                  className="px-3 py-1.5 text-xs sm:text-sm font-semibold bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
                >
                  <Play className="w-3.5 h-3.5" />
                  {isRunning ? 'در حال اجرا...' : 'اجرای بکتست'}
                </button>
              ) : activeTab !== 'execution' ? (
                <button
                  type="button"
                  data-testid="header-primary-execution-cta"
                  onClick={() => navigateToTab('execution')}
                  className="px-3 py-1.5 text-xs sm:text-sm font-semibold bg-teal-700 hover:bg-teal-800 text-white rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>میز اجرا</span>
                </button>
              ) : null}
            </div>
          </div>
        </header>

        {/* Responsive Mobile Drawer (<md) */}
        {mobileNavOpen && (
          <div className="fixed inset-0 z-50 md:hidden flex">
            <div
              className="fixed inset-0 bg-slate-900/40"
              onClick={() => setMobileNavOpen(false)}
            />
            <aside className="relative w-72 max-w-[85vw] bg-white h-full border-l border-slate-200 flex flex-col overflow-y-auto z-10">
              <div className="h-14 px-4 flex items-center justify-between border-b border-slate-200 shrink-0">
                <span className="text-base font-bold text-slate-900">بنکدار آنلاین</span>
                <button
                  type="button"
                  aria-label="بستن منو"
                  onClick={() => setMobileNavOpen(false)}
                  className="p-2 text-slate-600 hover:text-slate-900 rounded-lg"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-3 space-y-5">
                <div className="space-y-1">
                  <div className="px-3 py-1 text-[11px] font-semibold text-slate-400">
                    عملیات روزانه
                  </div>
                  {PRIMARY_NAV_ITEMS.map((item) => {
                    const Icon = item.icon;
                    const active = activeTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => navigateToTab(item.id)}
                        className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                          active
                            ? 'bg-teal-50 text-teal-800 font-semibold'
                            : 'text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        <Icon className="w-4 h-4 shrink-0" />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="pt-3 border-t border-slate-100 space-y-1">
                  <div className="px-3 py-1 text-[11px] font-semibold text-slate-400">
                    آزمایشگاه کوانت و بکتست
                  </div>
                  {QUANT_LAB_NAV_ITEMS.map((item) => {
                    const Icon = item.icon;
                    const active = activeTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => navigateToTab(item.id)}
                        className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                          active
                            ? 'bg-teal-50 text-teal-800 font-semibold'
                            : 'text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        <Icon className="w-4 h-4 shrink-0" />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </aside>
          </div>
        )}

        {/* Main Content Canvas */}
        <main className="flex-1 w-full max-w-[1280px] mx-auto px-4 sm:px-6 py-5 sm:py-6 space-y-5">
          {/* Background TSETMC Auto-Sync Service Status Strip */}
          <TsetmcSyncStatusBar
            syncState={tsetmcFeed.syncState}
            lastSuccessfulSyncIso={tsetmcFeed.lastSuccessfulSyncIso}
            lastAttemptIso={tsetmcFeed.lastAttemptIso}
            liveQuoteCount={tsetmcFeed.liveQuoteCount}
            pollIntervalMs={tsetmcFeed.pollIntervalMs}
            isPaused={tsetmcFeed.isPaused}
            isRefreshing={tsetmcFeed.isRefreshing}
            errorMessageFa={tsetmcFeed.errorMessageFa}
            onRefreshNow={tsetmcFeed.refreshNow}
            onChangePollInterval={tsetmcFeed.setPollIntervalMs}
            onTogglePause={tsetmcFeed.togglePause}
          />

          {/* Clean V31 Status Strip inside Quant Lab reports/scenarios */}
          {(activeTab === 'reports' || activeTab === 'scenarios') && (
            <section
              aria-label="وضعیت موتور یکپارچه V31"
              className="bg-white border border-slate-200/80 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
            >
              <div className="flex flex-wrap items-center gap-3">
                <span className="font-bold text-teal-900">موتور فعال: بنکدار آنلاین V32.0</span>
                <span className="text-slate-300">|</span>
                <span className="text-slate-600">
                  تیک‌های فعال V31:{' '}
                  <strong className="font-mono text-slate-900" dir="ltr">
                    {Object.values(v31Checkboxes).filter(Boolean).length}/10
                  </strong>
                </span>
                <span className="text-slate-300">|</span>
                <span className="text-slate-600">
                  دروازه داده واقعی:{' '}
                  <strong className="font-mono text-teal-800" dir="ltr">
                    ONLY_REAL_UPLOADED_DATA=True
                  </strong>
                </span>
              </div>
              <button
                type="button"
                onClick={() => navigateToTab('v31')}
                className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold transition-colors"
              >
                تغییر تیک‌ها در مرکز فرمان V31
              </button>
            </section>
          )}

          {storageWarning && (
            <div
              role="alert"
              data-testid="storage-warning-banner"
              className="bg-amber-50 border border-amber-300 text-amber-950 rounded-xl px-4 py-3 text-xs flex flex-wrap items-center justify-between gap-2"
            >
              <span>{storageWarning}</span>
              <button
                type="button"
                onClick={() => setStorageWarning(null)}
                className="font-semibold underline shrink-0"
              >
                بستن هشدار
              </button>
            </div>
          )}

          {/* PRIMARY LANDING TAB: BANKER ONLINE V31 COMMAND CENTER */}
          {activeTab === 'v31' && (
            <WidgetErrorBoundary titleFa="مرکز فرمان بنکدار آنلاین V32.0">
              <V31CommandCenter
                ctx={marketCtx}
                vault={activeVault}
                practiceMode={practiceMode}
                liveQuotes={tsetmcFeed.quotes}
                activeCheckboxes={v31Checkboxes}
                onChangeCheckboxes={handleChangeV31Checkboxes}
                onRerunWithCheckboxes={handleRerunV31WithCheckboxes}
                backtestResult={backtestResult}
                onUpdateVault={
                  practiceMode ? handleUpdatePracticeVault : handleUpdateVault
                }
                onNotifyAction={showFloatingUndoToast}
                onGoToDataTab={() => navigateToTab('data')}
                onGoToScenariosTab={() => navigateToTab('scenarios')}
              />
            </WidgetErrorBoundary>
          )}

          {/* TAB 2: PORTFOLIO & REAL-DATA SYNC COCKPIT */}
          {activeTab === 'today' && (
            <WidgetErrorBoundary titleFa="سبد دارایی، همگام‌سازی تلگرام و فایل‌ها">
              <TodayCockpitView
                ctx={marketCtx}
                vault={activeVault}
                onUpdateVault={
                  practiceMode ? handleUpdatePracticeVault : handleUpdateVault
                }
                onUndoLast={handleUndoLast}
                canUndo={canUndoActive}
                undoGeneration={activeUndoGeneration}
                practiceMode={practiceMode}
                onTogglePracticeMode={handleTogglePracticeMode}
                activeStrategyId={activeStrategyId}
                onChangeActiveStrategyId={handleChangeActiveStrategyId}
                goldBenchmarkMode={goldBenchmarkMode}
                onChangeGoldBenchmarkMode={handleChangeGoldBenchmarkMode}
                onApplyCustomData={handleApplyCustomData}
                onSendToExecutionAdvisor={handleSendToExecutionAdvisor}
                liveRiskSettings={liveRiskSettings}
                onUpdateLiveRiskSettings={handleUpdateLiveRiskSettings}
                onNotifyAction={showFloatingUndoToast}
              />
            </WidgetErrorBoundary>
          )}

          {/* TAB 2: EXECUTION DESK (Dedicated Broker-Companion View) */}
          {activeTab === 'execution' && (
            <WidgetErrorBoundary titleFa="میز اجرای پله‌ای و رسید کارگزاری">
              <ExecutionTimingAdvisorCard
                marketCtx={marketCtx}
                vault={activeVault}
                practiceMode={practiceMode}
                liveQuotes={tsetmcFeed.quotes}
                actionableSignals={actionableSignalPresets}
                externalOrderRequest={externalAdvisorOrder}
                onCommitExecutedTrade={handleCommitAdvisorTrade}
                liveRiskSettings={liveRiskSettings}
                onUpdateLiveRiskSettings={handleUpdateLiveRiskSettings}
              />
            </WidgetErrorBoundary>
          )}

          {/* TAB 3: LIVE PMS LEDGER */}
          {activeTab === 'pms' && (
            <WidgetErrorBoundary titleFa="دفتر حساب و دارایی">
              <LivePmsView
                ctx={marketCtx}
                flags={flags}
                vault={activeVault}
                onUpdateVault={
                  practiceMode ? handleUpdatePracticeVault : handleUpdateVault
                }
                practiceMode={practiceMode}
                onTogglePracticeMode={handleTogglePracticeMode}
                onUndoLast={handleUndoLast}
                canUndo={canUndoActive}
                onNotifyAction={showFloatingUndoToast}
                liveRiskSettings={liveRiskSettings}
                onUpdateLiveRiskSettings={handleUpdateLiveRiskSettings}
                onSendToExecutionAdvisor={handleSendToExecutionAdvisor}
                onOpenBacktestComparison={() => navigateToTab('scenarios')}
                onNavigateWorkspaceTab={(tab) => navigateToTab(tab)}
              />
            </WidgetErrorBoundary>
          )}

          {/* TAB 4: MARKET & CHART (Dedicated TSETMC Watchlist + Full-Width Candlestick) */}
          {activeTab === 'market' && (
            <WidgetErrorBoundary titleFa="تابلوی زنده TSETMC و نمودار قیمت">
              <MarketAndChartView
                marketCtx={marketCtx}
                quotes={tsetmcFeed.quotes}
                upstreamStatus={tsetmcFeed.upstreamStatus}
                sourceLabelFa={tsetmcFeed.sourceLabelFa}
                isLoading={tsetmcFeed.isLoading}
                isRefreshing={tsetmcFeed.isRefreshing}
                onRefresh={tsetmcFeed.refreshNow}
                onGoToDataTab={() => navigateToTab('data')}
                onOpenExecutionForSymbol={handleOpenExecutionForSymbol}
              />
            </WidgetErrorBoundary>
          )}

          {/* QUANT LAB TABS */}
          {activeTab === 'four_pillars' && (
            <WidgetErrorBoundary titleFa="موتور ۴ رکن علم جدید محاسبات بورس ایران">
              <FourPillarQuantLabPanel liveQuotes={tsetmcFeed.quotes} />
            </WidgetErrorBoundary>
          )}

          {activeTab === 'reports' && (
            <div className="space-y-5">
              <WidgetErrorBoundary titleFa="گزارش‌های بک‌تست و آزمون آماری">
                <BacktestReportsView
                  result={backtestResult}
                  flags={flags}
                  quantLoopholeDiagnostics={reportsLoopholeDiagnostics}
                  onGoToDataTab={() => navigateToTab('data')}
                />
              </WidgetErrorBoundary>

              {strategyReturnsPayload &&
                portfolioRiskSnapshot &&
                strategyDiagnosticsPayload && (
                  <>
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
                      <div className="lg:col-span-7 xl:col-span-8 min-w-0 flex">
                        <WidgetErrorBoundary titleFa="نمودار بازدهی استراتژی‌ها">
                          <StrategyReturnsChart
                            payload={strategyReturnsPayload}
                            onGoToDataTab={() => navigateToTab('data')}
                          />
                        </WidgetErrorBoundary>
                      </div>
                      <div className="lg:col-span-5 xl:col-span-4 min-w-0 flex">
                        <WidgetErrorBoundary titleFa="شاخص‌های ریسک سبد">
                          <PortfolioRiskMetricsCard
                            risk={portfolioRiskSnapshot}
                            scenarioRows={scenarioRows}
                            selectedScenarioId={selectedRiskScenarioId}
                            onSelectScenarioId={setSelectedRiskScenarioId}
                            onGoToDataTab={() => navigateToTab('data')}
                          />
                        </WidgetErrorBoundary>
                      </div>
                    </div>

                    <WidgetErrorBoundary titleFa="دیاگرام تشخیص لغزش و اجرای استراتژی">
                      <StrategyDiagnosticsPanel
                        payload={strategyDiagnosticsPayload}
                        scenarioRows={scenarioRows}
                        onSelectScenarioId={setSelectedRiskScenarioId}
                        onGoToDataTab={() => navigateToTab('data')}
                      />
                    </WidgetErrorBoundary>
                  </>
                )}
            </div>
          )}

          {activeTab === 'scenarios' && (
            <ScenarioComparisonView
              ctx={marketCtx}
              rows={scenarioRows}
              baselineWithSens={backtestResult}
              onSelectFlags={(next) => {
                handleFlagsChange(next);
                navigateToTab('reports');
              }}
            />
          )}

          {activeTab === 'data' && (
            <DataRegistryView
              ctx={marketCtx}
              sanity={backtestResult.sanityReport}
              loadedSources={loadedSources}
              goldBenchmarkMode={goldBenchmarkMode}
              onChangeGoldBenchmarkMode={handleChangeGoldBenchmarkMode}
              navInputsBySymbol={leveragedNavInputs}
              onChangeNavInput={handleChangeLeveragedNav}
              onApplyCustomData={handleApplyCustomData}
            />
          )}

          {activeTab === 'colab' && <ColabExportView flags={flags} />}
        </main>

        {/* 6.5-Second Floating Undo Toast after any trade commit (Linear / Mercury ergonomics) */}
        {undoToast && (
          <div
            role="status"
            aria-live="polite"
            data-testid="floating-undo-toast"
            className="fixed bottom-5 right-5 z-50 max-w-md bg-slate-900 text-white rounded-xl shadow-xl border border-slate-700/80 px-4 py-3 flex items-center gap-3 text-xs no-print"
          >
            <span className="leading-relaxed">{undoToast.messageFa}</span>
            {canUndoActive && (
              <button
                type="button"
                data-testid="floating-undo-btn"
                onClick={() => {
                  const ok = handleUndoLast();
                  if (ok) {
                    setUndoToast(null);
                  }
                }}
                className="px-2.5 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white font-semibold whitespace-nowrap shrink-0 flex items-center gap-1 transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>بازگشت (Undo)</span>
              </button>
            )}
            <button
              type="button"
              aria-label="بستن پیام"
              onClick={() => setUndoToast(null)}
              className="p-1 text-slate-400 hover:text-white rounded shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        {/* Background TSETMC Sync Error & Recovery Notification Toast (bottom-right, never collides with Undo toast) */}
        <TsetmcSyncNotificationToast
          notification={tsetmcFeed.notification}
          isRefreshing={tsetmcFeed.isRefreshing}
          onRetry={tsetmcFeed.refreshNow}
          onDismiss={tsetmcFeed.dismissNotification}
        />
      </div>
    </BankerGlossaryProvider>
  );
}
