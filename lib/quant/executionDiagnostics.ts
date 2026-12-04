import { ScenarioRunRow } from './scenarioMatrix';
import {
  BacktestResult,
  ExecutionDiagnostics,
  TradeRecord,
  V313GatesSummary,
  V314GatesSummary,
} from './types';
import { V31_MIN_ORDER_FLOOR_TOMAN } from './v31Engine';
import type { QuantLoopholeDiagnosticsBundle } from './iranQuantMath';

export interface SlippageBucketItem {
  rangeLabel: string;
  minBps: number;
  maxBps: number | null;
  count: number;
  pct: number;
  color: string;
}

export interface LatencyBucketItem {
  rangeLabel: string;
  dayBucket: string;
  count: number;
  pct: number;
  color: string;
}

export interface ScenarioLatencyItem {
  id: string;
  codeKey: string;
  shortLabelFa: string;
  shortAxisLabel: string;
  computeMs: number;
  avgSlippageBps: number;
  p95SlippageBps: number;
  avgLatencyDays: number;
  totalTrades: number;
  abortedOrdersCount: number;
  isSelected: boolean;
}

export interface StrategyDiagnosticsPayload {
  hasData: boolean;
  blocked: boolean;
  blockReason?: string;
  selectedScenarioId: string;
  selectedScenarioCodeKey: string;
  selectedScenarioNameFa: string;
  summary: ExecutionDiagnostics;
  slippageHistogram: SlippageBucketItem[];
  latencyHistogram: LatencyBucketItem[];
  scenarioLatencies: ScenarioLatencyItem[];
  dustOrdersCount?: number;
  duplicateOrderKeyCount?: number;
  v314Gates?: V314GatesSummary;
  v313Gates?: V313GatesSummary;
  quantLoopholeDiagnostics?: QuantLoopholeDiagnosticsBundle;
}

const SLIPPAGE_BINS: ReadonlyArray<{
  rangeLabel: string;
  minBps: number;
  maxBps: number | null;
  color: string;
}> = [
  { rangeLabel: '0–10 bps', minBps: 0, maxBps: 10, color: '#0f766e' },
  { rangeLabel: '10–25 bps', minBps: 10, maxBps: 25, color: '#0d9488' },
  { rangeLabel: '25–50 bps', minBps: 25, maxBps: 50, color: '#0284c7' },
  { rangeLabel: '50–100 bps', minBps: 50, maxBps: 100, color: '#d97706' },
  { rangeLabel: '>100 bps', minBps: 100, maxBps: null, color: '#be123c' },
];

const LATENCY_BINS: ReadonlyArray<{
  rangeLabel: string;
  dayBucket: string;
  color: string;
}> = [
  { rangeLabel: '۰ روز (T+0)', dayBucket: '0D', color: '#0f766e' },
  { rangeLabel: '۱ روز (T+1)', dayBucket: '1D', color: '#0284c7' },
  { rangeLabel: '۲ روز (تاخیر صف)', dayBucket: '2D', color: '#d97706' },
  { rangeLabel: '۳+ روز (تاخیر بالا)', dayBucket: '3D+', color: '#be123c' },
];

const FEATURED_SCENARIO_IDS = new Set([
  'v31_core',
  'v31_pessimistic_3pct_stress',
  'v31_brutal_5pct_stress',
  'v31_no_leveraged_sniper',
  'v31_with_single_stocks',
  'v31_no_mechanical_alarms',
  'v31_no_brake_or_guards',
]);

const SHORT_SCENARIO_LABELS: Record<string, string> = {
  v31_core: 'بنکدار آنلاین V31.5',
  v31_pessimistic_3pct_stress: 'V31.5 استرس ۳٪',
  v31_brutal_5pct_stress: 'V31.5 استرس ۵٪',
  v31_no_leveraged_sniper: 'V31.5 با اهرمی ۵٪',
  v31_with_single_stocks: 'V31.5 فقط صندوق بخشی',
  v31_no_mechanical_alarms: 'بدون ۵ آلارم',
  v31_no_brake_or_guards: 'بدون ترمز و قفل',
};

const SHORT_AXIS_LABELS: Record<string, string> = {
  v31_core: 'V31.5',
  v31_pessimistic_3pct_stress: 'V31.5-3%',
  v31_brutal_5pct_stress: 'V31.5-5%',
  v31_no_leveraged_sniper: 'With-Lev',
  v31_with_single_stocks: 'ETF-Only',
  v31_no_mechanical_alarms: 'No-Alm',
  v31_no_brake_or_guards: 'No-Grd',
};

function sanitizeFinite(n: number | undefined, fallback = 0): number {
  return typeof n === 'number' && Number.isFinite(n) ? n : fallback;
}

export function buildSlippageHistogram(trades: TradeRecord[]): SlippageBucketItem[] {
  const execTrades = trades.filter(
    (t) => (t.side === 'BUY' || t.side === 'SELL') && typeof t.slippageBps === 'number'
  );
  const total = execTrades.length;
  const counts = SLIPPAGE_BINS.map(() => 0);

  for (const tr of execTrades) {
    const bps = Math.max(0, sanitizeFinite(tr.slippageBps, 0));
    if (bps < 10) counts[0]++;
    else if (bps < 25) counts[1]++;
    else if (bps < 50) counts[2]++;
    else if (bps < 100) counts[3]++;
    else counts[4]++;
  }

  return SLIPPAGE_BINS.map((bin, idx) => ({
    rangeLabel: bin.rangeLabel,
    minBps: bin.minBps,
    maxBps: bin.maxBps,
    count: counts[idx],
    pct: total > 0 ? Number(((counts[idx] / total) * 100).toFixed(1)) : 0,
    color: bin.color,
  }));
}

export function buildLatencyHistogram(trades: TradeRecord[]): LatencyBucketItem[] {
  const execTrades = trades.filter(
    (t) => (t.side === 'BUY' || t.side === 'SELL') && typeof t.latencyDays === 'number'
  );
  const total = execTrades.length;
  const counts = LATENCY_BINS.map(() => 0);

  for (const tr of execTrades) {
    const days = Math.max(0, Math.round(sanitizeFinite(tr.latencyDays, 0)));
    if (days === 0) counts[0]++;
    else if (days === 1) counts[1]++;
    else if (days === 2) counts[2]++;
    else counts[3]++;
  }

  return LATENCY_BINS.map((bin, idx) => ({
    rangeLabel: bin.rangeLabel,
    dayBucket: bin.dayBucket,
    count: counts[idx],
    pct: total > 0 ? Number(((counts[idx] / total) * 100).toFixed(1)) : 0,
    color: bin.color,
  }));
}

export function buildStrategyDiagnosticsPayload(
  backtestResult: BacktestResult,
  scenarioRows: ScenarioRunRow[] = [],
  activeStrategyId = 'v31_core',
  selectedScenarioId?: string,
  quantLoopholeDiagnostics?: QuantLoopholeDiagnosticsBundle
): StrategyDiagnosticsPayload {
  const targetId = selectedScenarioId || activeStrategyId || 'v31_core';
  const matchedScenario =
    scenarioRows.find((r) => r.spec.id === targetId) ??
    scenarioRows.find((r) => r.spec.id === activeStrategyId) ??
    scenarioRows[0];

  const targetResult =
    matchedScenario && !matchedScenario.result.blocked
      ? matchedScenario.result
      : backtestResult;

  const hasData = !targetResult.blocked && targetResult.equityCurve.length > 0;
  const fallbackDiag: ExecutionDiagnostics = {
    engineComputeMs: 0,
    totalTradesAnalyzed: 0,
    avgSlippageBps: 0,
    p95SlippageBps: 0,
    maxSlippageBps: 0,
    totalSlippageCostToman: 0,
    avgLatencyDays: 0,
    maxLatencyDays: 0,
    abortedOrdersCount: 0,
  };
  const diag = targetResult.executionDiagnostics ?? fallbackDiag;

  const scenarioLatencies: ScenarioLatencyItem[] = scenarioRows
    .filter((r) => FEATURED_SCENARIO_IDS.has(r.spec.id) && !r.result.blocked)
    .map((r) => {
      const d = r.result.executionDiagnostics ?? fallbackDiag;
      return {
        id: r.spec.id,
        codeKey: r.spec.codeKey,
        shortLabelFa: SHORT_SCENARIO_LABELS[r.spec.id] ?? r.spec.codeKey,
        shortAxisLabel: SHORT_AXIS_LABELS[r.spec.id] ?? r.spec.codeKey,
        computeMs: sanitizeFinite(d.engineComputeMs),
        avgSlippageBps: sanitizeFinite(d.avgSlippageBps),
        p95SlippageBps: sanitizeFinite(d.p95SlippageBps),
        avgLatencyDays: sanitizeFinite(d.avgLatencyDays),
        totalTrades: d.totalTradesAnalyzed,
        abortedOrdersCount: d.abortedOrdersCount,
        isSelected: r.spec.id === (matchedScenario?.spec.id ?? targetId),
      };
    });

  const dustOrdersCount = hasData
    ? targetResult.v31Audit?.dustOrdersCount ??
      targetResult.trades.filter(
        (t) => t.grossAmount > 0 && t.grossAmount < V31_MIN_ORDER_FLOOR_TOMAN
      ).length
    : 0;
  let duplicateOrderKeyCount = targetResult.v31Audit?.duplicateOrderKeyCount;
  if (duplicateOrderKeyCount === undefined) {
    const seen = new Set<string>();
    let dups = 0;
    if (hasData) {
      for (const tr of targetResult.trades) {
        const key = `${tr.date}|${tr.symbol}|${tr.side}`;
        if (seen.has(key)) dups++;
        else seen.add(key);
      }
    }
    duplicateOrderKeyCount = dups;
  }

  return {
    hasData,
    blocked: targetResult.blocked,
    blockReason: targetResult.blockReason,
    selectedScenarioId: matchedScenario?.spec.id ?? targetId,
    selectedScenarioCodeKey: matchedScenario?.spec.codeKey ?? 'ACTIVE_BACKTEST',
    selectedScenarioNameFa: matchedScenario?.spec.nameFa ?? 'بک‌تست فعال',
    summary: {
      engineComputeMs: sanitizeFinite(diag.engineComputeMs),
      totalTradesAnalyzed: diag.totalTradesAnalyzed,
      avgSlippageBps: sanitizeFinite(diag.avgSlippageBps),
      p95SlippageBps: sanitizeFinite(diag.p95SlippageBps),
      maxSlippageBps: sanitizeFinite(diag.maxSlippageBps),
      totalSlippageCostToman: sanitizeFinite(diag.totalSlippageCostToman),
      avgLatencyDays: sanitizeFinite(diag.avgLatencyDays),
      maxLatencyDays: sanitizeFinite(diag.maxLatencyDays),
      abortedOrdersCount: diag.abortedOrdersCount,
    },
    slippageHistogram: hasData
      ? buildSlippageHistogram(targetResult.trades)
      : buildSlippageHistogram([]),
    latencyHistogram: hasData
      ? buildLatencyHistogram(targetResult.trades)
      : buildLatencyHistogram([]),
    scenarioLatencies,
    dustOrdersCount,
    duplicateOrderKeyCount,
    v314Gates:
      targetResult.v31Audit?.v314Gates ??
      targetResult.v31Audit?.v313Gates,
    v313Gates:
      targetResult.v31Audit?.v313Gates ??
      targetResult.v31Audit?.v314Gates,
    ...(quantLoopholeDiagnostics ? { quantLoopholeDiagnostics } : {}),
  };
}

