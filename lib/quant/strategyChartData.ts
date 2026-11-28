import { PrecomputedMarket, runBacktest } from './backtestEngine';
import { LiveStrategyId } from './liveSignalEngine';
import { ALL_BACKTEST_SCENARIOS, ScenarioRunRow } from './scenarioMatrix';
import { BacktestResult, DEFAULT_FEATURE_FLAGS, FeatureFlags } from './types';

export interface StrategySeriesPoint {
  date: string;
  jDate: string;
  v31ReturnPct: number | null;
  v31Stress3ReturnPct: number | null;
  v31Stress5ReturnPct: number | null;
  v31NoLevReturnPct: number | null;
  goldReturnPct: number | null;
  v31EquityB: number | null;
  v31Stress3EquityB: number | null;
  v31Stress5EquityB: number | null;
  v31NoLevEquityB: number | null;
  goldEquityB: number | null;
  loadedAssetReturnPct?: number | null;
  loadedAssetPriceToman?: number | null;
}

export type StrategyMetricId =
  | 'v31_core'
  | 'v31_pessimistic_3pct_stress'
  | 'v31_brutal_5pct_stress'
  | 'v31_no_leveraged_sniper';

export interface StrategyMetricSummary {
  id: StrategyMetricId;
  codeKey: string;
  labelFa: string;
  color: string;
  cagrPct: number;
  realCagrPct: number;
  sharpeRatio: number;
  maxDdPct: number;
  winRatePct: number;
  finalEquityB: number;
  annualizedVolPct: number;
  calmarRatio: number;
  deltaCagrVsBase?: number;
  deltaMaxDdVsBase?: number;
}

export interface ScenarioQuickRiskItem {
  id: string;
  codeKey: string;
  shortLabelFa: string;
  color: string;
  sharpeRatio: number;
  maxDdPct: number;
  cagrPct: number;
  annualizedVolPct: number;
  calmarRatio: number;
  winRatePct: number;
  deltaCagrVsBase: number;
}

export interface StrategyReturnsPayload {
  blocked: boolean;
  blockReason?: string;
  goldBenchmarkSymbol: string | null;
  loadedSymbols: string[];
  primaryLoadedSymbol: string | null;
  startJDate: string;
  endJDate: string;
  points: StrategySeriesPoint[];
  summaries: StrategyMetricSummary[];
  goldMaxDdPct: number;
  goldCagrPct: number;
}

export interface PortfolioRiskSnapshot {
  hasData: boolean;
  activeStrategyId: LiveStrategyId;
  selectedScenarioId: string;
  selectedCodeKey: string;
  strategyLabel: string;
  sharpeRatio: number | null;
  sharpeGradeFa: string;
  maxDdPct: number | null;
  goldMaxDdPct: number | null;
  drawdownProtectionPct: number | null;
  annualizedVolPct: number | null;
  calmarRatio: number | null;
  cagrPct: number | null;
  winRatePct: number | null;
  deltaCagrVsBase: number | null;
  deltaMaxDdVsBase: number | null;
  v31Audit?: BacktestResult['v31Audit'];
  strategyComparisons: StrategyMetricSummary[];
  quickScenarioRisks: ScenarioQuickRiskItem[];
}

const CORE_STRATEGY_DEFS: {
  id: StrategyMetricId;
  codeKey: string;
  labelFa: string;
  color: string;
}[] = [
  {
    id: 'v31_core',
    codeKey: 'V31_CORE',
    labelFa: 'بنکدار آنلاین V31',
    color: '#0f766e',
  },
  {
    id: 'v31_pessimistic_3pct_stress',
    codeKey: 'V31_PESSIMISTIC_3PCT_STRESS',
    labelFa: 'V31 استرس ۳٪',
    color: '#d97706',
  },
  {
    id: 'v31_brutal_5pct_stress',
    codeKey: 'V31_BRUTAL_5PCT_STRESS',
    labelFa: 'V31 استرس ۵٪',
    color: '#be123c',
  },
  {
    id: 'v31_no_leveraged_sniper',
    codeKey: 'V31_NO_LEVERAGED_SNIPER',
    labelFa: 'V31 بدون اهرمی',
    color: '#2563eb',
  },
];

export function computeAnnualizedVolatilityPct(equities: number[]): number {
  if (equities.length < 3) return 0;
  const rets: number[] = [];
  for (let i = 1; i < equities.length; i++) {
    const prev = equities[i - 1];
    const cur = equities[i];
    if (prev > 0 && cur > 0) {
      rets.push((cur - prev) / prev);
    }
  }
  if (rets.length < 2) return 0;
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const variance =
    rets.reduce((a, r) => a + (r - mean) ** 2, 0) / Math.max(1, rets.length - 1);
  return Math.sqrt(variance) * Math.sqrt(245) * 100;
}

function getScenarioFlags(id: StrategyMetricId): FeatureFlags {
  const found = ALL_BACKTEST_SCENARIOS.find((s) => s.id === id);
  if (found) {
    return { ...found.flags, PARAM_SENSITIVITY_10PCT: false };
  }
  return {
    ...DEFAULT_FEATURE_FLAGS,
    USE_V31_MECHANICAL_ENGINE: true,
    PARAM_SENSITIVITY_10PCT: false,
  };
}

function downsampleIndices(length: number, maxPoints: number): number[] {
  if (length <= 0 || maxPoints <= 0) return [];
  if (maxPoints === 1) return [length - 1];
  if (length <= maxPoints) {
    return Array.from({ length }, (_, idx) => idx);
  }
  const out: number[] = [];
  let prev = -1;
  for (let k = 0; k < maxPoints; k++) {
    const idx = Math.round((k * (length - 1)) / (maxPoints - 1));
    if (idx !== prev) {
      out.push(idx);
      prev = idx;
    }
  }
  return out;
}

export function buildStrategyReturnsPayload(
  ctx: PrecomputedMarket,
  maxPoints = 110,
  scenarioRows?: ScenarioRunRow[]
): StrategyReturnsPayload {
  const loadedSymbols = Object.keys(ctx.datasets);
  const primaryLoadedSymbol = loadedSymbols[0] ?? null;

  if (ctx.blockedReason || ctx.calendar.length === 0) {
    const rawBars = primaryLoadedSymbol ? ctx.datasets[primaryLoadedSymbol] ?? [] : [];
    const idxs = downsampleIndices(rawBars.length, maxPoints);
    const basePx = rawBars[0]?.adjFinal ?? 0;
    const points: StrategySeriesPoint[] = idxs.map((idx) => {
      const b = rawBars[idx];
      const retPct = basePx > 0 ? ((b.adjFinal - basePx) / basePx) * 100 : null;
      return {
        date: b.date,
        jDate: b.jDate,
        v31ReturnPct: null,
        v31Stress3ReturnPct: null,
        v31Stress5ReturnPct: null,
        v31NoLevReturnPct: null,
        goldReturnPct: null,
        v31EquityB: null,
        v31Stress3EquityB: null,
        v31Stress5EquityB: null,
        v31NoLevEquityB: null,
        goldEquityB: null,
        loadedAssetReturnPct: retPct !== null ? Number(retPct.toFixed(2)) : null,
        loadedAssetPriceToman: Math.round(b.adjFinal),
      };
    });

    return {
      blocked: true,
      blockReason: ctx.blockedReason,
      goldBenchmarkSymbol: ctx.goldBenchmarkSymbol,
      loadedSymbols,
      primaryLoadedSymbol,
      startJDate: rawBars[0]?.jDate ?? '',
      endJDate: rawBars[rawBars.length - 1]?.jDate ?? '',
      points,
      summaries: [],
      goldMaxDdPct: 0,
      goldCagrPct: 0,
    };
  }

  const resultsById = new Map<StrategyMetricId, BacktestResult>();
  const summaries: StrategyMetricSummary[] = [];

  for (const def of CORE_STRATEGY_DEFS) {
    const precomputedRow = scenarioRows?.find((r) => r.spec.id === def.id);
    const res = precomputedRow?.result ?? runBacktest(ctx, getScenarioFlags(def.id));
    resultsById.set(def.id, res);
    const vol = computeAnnualizedVolatilityPct(
      res.equityCurve.map((pt) => pt.totalEquity)
    );
    const calmar = res.maxDdPct > 0.01 ? res.cagrPct / res.maxDdPct : 0;
    const trueSharpe = res.v31Audit?.trueAkhzaSharpeRatio ?? res.sharpeRatio;
    summaries.push({
      id: def.id,
      codeKey: def.codeKey,
      labelFa: def.labelFa,
      color: def.color,
      cagrPct: Number(res.cagrPct.toFixed(1)),
      realCagrPct: Number(res.realCagrPct.toFixed(1)),
      sharpeRatio: Number(trueSharpe.toFixed(2)),
      maxDdPct: Number(res.maxDdPct.toFixed(1)),
      winRatePct: Number(res.winRatePct.toFixed(1)),
      finalEquityB: Number((res.finalEquity / 1e9).toFixed(2)),
      annualizedVolPct: Number(vol.toFixed(1)),
      calmarRatio: Number(calmar.toFixed(2)),
      deltaCagrVsBase: precomputedRow?.deltaCagrVsBase,
      deltaMaxDdVsBase: precomputedRow?.deltaMaxDdVsBase,
    });
  }

  const v31Res = resultsById.get('v31_core')!;
  const s3Res = resultsById.get('v31_pessimistic_3pct_stress')!;
  const s5Res = resultsById.get('v31_brutal_5pct_stress')!;
  const noLevRes = resultsById.get('v31_no_leveraged_sniper')!;

  const s3ByDate = new Map(s3Res.equityCurve.map((pt) => [pt.date, pt]));
  const s5ByDate = new Map(s5Res.equityCurve.map((pt) => [pt.date, pt]));
  const noLevByDate = new Map(noLevRes.equityCurve.map((pt) => [pt.date, pt]));

  const curveLen = v31Res.equityCurve.length;
  const idxs = downsampleIndices(curveLen, maxPoints);
  const startBase = v31Res.equityCurve[0]?.totalEquity || 66_000_000_000;
  const startGold = v31Res.equityCurve[0]?.goldBenchmark || 66_000_000_000;

  const toRet = (cur: number | undefined, start: number): number | null =>
    cur !== undefined && start > 0
      ? Number((((cur - start) / start) * 100).toFixed(2))
      : null;

  const toBillions = (cur: number | undefined): number | null =>
    cur !== undefined ? Number((cur / 1e9).toFixed(2)) : null;

  const points: StrategySeriesPoint[] = idxs.map((idx) => {
    const p1 = v31Res.equityCurve[idx];
    const ps3 = s3ByDate.get(p1.date) ?? s3Res.equityCurve[idx];
    const ps5 = s5ByDate.get(p1.date) ?? s5Res.equityCurve[idx];
    const pnl = noLevByDate.get(p1.date) ?? noLevRes.equityCurve[idx];
    return {
      date: p1.date,
      jDate: p1.jDate,
      v31ReturnPct: toRet(p1?.totalEquity, startBase),
      v31Stress3ReturnPct: toRet(ps3?.totalEquity, startBase),
      v31Stress5ReturnPct: toRet(ps5?.totalEquity, startBase),
      v31NoLevReturnPct: toRet(pnl?.totalEquity, startBase),
      goldReturnPct: toRet(p1?.goldBenchmark, startGold),
      v31EquityB: toBillions(p1?.totalEquity),
      v31Stress3EquityB: toBillions(ps3?.totalEquity),
      v31Stress5EquityB: toBillions(ps5?.totalEquity),
      v31NoLevEquityB: toBillions(pnl?.totalEquity),
      goldEquityB: toBillions(p1?.goldBenchmark),
    };
  });

  return {
    blocked: false,
    goldBenchmarkSymbol: ctx.goldBenchmarkSymbol,
    loadedSymbols,
    primaryLoadedSymbol,
    startJDate: v31Res.overlapStartJDate,
    endJDate: v31Res.overlapEndJDate,
    points,
    summaries,
    goldMaxDdPct: Number(v31Res.goldMaxDdPct.toFixed(1)),
    goldCagrPct: Number(v31Res.goldCagrPct.toFixed(1)),
  };
}

export function gradeSharpeRatioFa(sharpe: number): string {
  if (!Number.isFinite(sharpe)) return 'نامشخص';
  if (sharpe >= 2.0) return 'عالی (بازده تعدیل‌شده برجسته)';
  if (sharpe >= 1.0) return 'مطلوب (ریسک/بازده سالم)';
  if (sharpe >= 0.5) return 'متوسط';
  if (sharpe >= 0) return 'ضعیف';
  return 'منفی (کمتر از نرخ اخزا)';
}

const QUICK_SCENARIO_META: Record<string, { shortLabelFa: string; color: string }> = {
  v31_core: { shortLabelFa: 'بنکدار آنلاین V31', color: '#0f766e' },
  v31_pessimistic_3pct_stress: { shortLabelFa: 'V31 استرس ۳٪', color: '#d97706' },
  v31_brutal_5pct_stress: { shortLabelFa: 'V31 استرس ۵٪', color: '#be123c' },
  v31_no_leveraged_sniper: { shortLabelFa: 'V31 بدون اهرمی', color: '#2563eb' },
  v31_with_single_stocks: { shortLabelFa: 'V31 + تک‌سهم', color: '#7c3aed' },
  v31_no_mechanical_alarms: { shortLabelFa: 'بدون ۵ آلارم', color: '#64748b' },
  v31_no_brake_or_guards: { shortLabelFa: 'بدون ترمز و قفل', color: '#9f1239' },
};

const QUICK_SCENARIO_ORDER = [
  'v31_core',
  'v31_pessimistic_3pct_stress',
  'v31_brutal_5pct_stress',
  'v31_no_leveraged_sniper',
  'v31_with_single_stocks',
  'v31_no_mechanical_alarms',
  'v31_no_brake_or_guards',
];

export function buildPortfolioRiskSnapshot(
  backtestResult: BacktestResult,
  payload: StrategyReturnsPayload,
  activeStrategyId: LiveStrategyId,
  scenarioRows?: ScenarioRunRow[],
  selectedScenarioId?: string
): PortfolioRiskSnapshot {
  const effectiveScenarioId = selectedScenarioId || activeStrategyId;
  const validScenarioRows = (scenarioRows ?? []).filter(
    (r) => !r.result.blocked && r.result.equityCurve.length > 1
  );

  if (validScenarioRows.length > 0) {
    const selectedRow =
      validScenarioRows.find((r) => r.spec.id === effectiveScenarioId) ??
      validScenarioRows.find((r) => r.spec.id === activeStrategyId) ??
      validScenarioRows[0];

    const res = selectedRow.result;
    const vol = computeAnnualizedVolatilityPct(
      res.equityCurve.map((pt) => pt.totalEquity)
    );
    const calmar = res.maxDdPct > 0.01 ? res.cagrPct / res.maxDdPct : 0;
    const trueSharpe = res.v31Audit?.trueAkhzaSharpeRatio ?? res.sharpeRatio;

    const quickScenarioRisks: ScenarioQuickRiskItem[] = QUICK_SCENARIO_ORDER
      .map((id) => validScenarioRows.find((r) => r.spec.id === id))
      .filter((r): r is ScenarioRunRow => Boolean(r))
      .map((row) => {
        const meta = QUICK_SCENARIO_META[row.spec.id];
        const rowVol = computeAnnualizedVolatilityPct(
          row.result.equityCurve.map((pt) => pt.totalEquity)
        );
        const rowCalmar =
          row.result.maxDdPct > 0.01 ? row.result.cagrPct / row.result.maxDdPct : 0;
        const rowSharpe = row.result.v31Audit?.trueAkhzaSharpeRatio ?? row.result.sharpeRatio;
        return {
          id: row.spec.id,
          codeKey: row.spec.codeKey,
          shortLabelFa: meta?.shortLabelFa ?? row.spec.codeKey,
          color: meta?.color ?? '#475569',
          sharpeRatio: Number(rowSharpe.toFixed(2)),
          maxDdPct: Number(row.result.maxDdPct.toFixed(1)),
          cagrPct: Number(row.result.cagrPct.toFixed(1)),
          annualizedVolPct: Number(rowVol.toFixed(1)),
          calmarRatio: Number(rowCalmar.toFixed(2)),
          winRatePct: Number(row.result.winRatePct.toFixed(1)),
          deltaCagrVsBase: row.deltaCagrVsBase,
        };
      });

    return {
      hasData: true,
      activeStrategyId,
      selectedScenarioId: selectedRow.spec.id,
      selectedCodeKey: selectedRow.spec.codeKey,
      strategyLabel:
        QUICK_SCENARIO_META[selectedRow.spec.id]?.shortLabelFa ??
        selectedRow.spec.codeKey,
      sharpeRatio: Number(trueSharpe.toFixed(2)),
      sharpeGradeFa: gradeSharpeRatioFa(trueSharpe),
      maxDdPct: Number(res.maxDdPct.toFixed(1)),
      goldMaxDdPct: Number(res.goldMaxDdPct.toFixed(1)),
      drawdownProtectionPct: Number((res.goldMaxDdPct - res.maxDdPct).toFixed(1)),
      annualizedVolPct: Number(vol.toFixed(1)),
      calmarRatio: Number(calmar.toFixed(2)),
      cagrPct: Number(res.cagrPct.toFixed(1)),
      winRatePct: Number(res.winRatePct.toFixed(1)),
      deltaCagrVsBase: selectedRow.deltaCagrVsBase,
      deltaMaxDdVsBase: selectedRow.deltaMaxDdVsBase,
      v31Audit: res.v31Audit,
      strategyComparisons: payload.summaries,
      quickScenarioRisks,
    };
  }

  const mappedSummary =
    payload.summaries.find((s) => s.id === effectiveScenarioId) ??
    payload.summaries.find((s) => s.id === activeStrategyId) ??
    payload.summaries[0];

  if (!payload.blocked && mappedSummary) {
    return {
      hasData: true,
      activeStrategyId,
      selectedScenarioId: mappedSummary.id,
      selectedCodeKey: mappedSummary.codeKey,
      strategyLabel: mappedSummary.labelFa,
      sharpeRatio: mappedSummary.sharpeRatio,
      sharpeGradeFa: gradeSharpeRatioFa(mappedSummary.sharpeRatio),
      maxDdPct: mappedSummary.maxDdPct,
      goldMaxDdPct: payload.goldMaxDdPct,
      drawdownProtectionPct: Number(
        (payload.goldMaxDdPct - mappedSummary.maxDdPct).toFixed(1)
      ),
      annualizedVolPct: mappedSummary.annualizedVolPct,
      calmarRatio: mappedSummary.calmarRatio,
      cagrPct: mappedSummary.cagrPct,
      winRatePct: mappedSummary.winRatePct,
      deltaCagrVsBase: mappedSummary.deltaCagrVsBase ?? null,
      deltaMaxDdVsBase: mappedSummary.deltaMaxDdVsBase ?? null,
      v31Audit: backtestResult.v31Audit,
      strategyComparisons: payload.summaries,
      quickScenarioRisks: payload.summaries.map((s) => ({
        id: s.id,
        codeKey: s.codeKey,
        shortLabelFa: s.labelFa,
        color: s.color,
        sharpeRatio: s.sharpeRatio,
        maxDdPct: s.maxDdPct,
        cagrPct: s.cagrPct,
        annualizedVolPct: s.annualizedVolPct,
        calmarRatio: s.calmarRatio,
        winRatePct: s.winRatePct,
        deltaCagrVsBase: s.deltaCagrVsBase ?? 0,
      })),
    };
  }

  if (!backtestResult.blocked && backtestResult.equityCurve.length > 1) {
    const vol = computeAnnualizedVolatilityPct(
      backtestResult.equityCurve.map((pt) => pt.totalEquity)
    );
    const calmar =
      backtestResult.maxDdPct > 0.01
        ? backtestResult.cagrPct / backtestResult.maxDdPct
        : 0;
    const trueSharpe =
      backtestResult.v31Audit?.trueAkhzaSharpeRatio ?? backtestResult.sharpeRatio;
    return {
      hasData: true,
      activeStrategyId,
      selectedScenarioId: activeStrategyId,
      selectedCodeKey: 'V31_CORE',
      strategyLabel: 'بنکدار آنلاین V31',
      sharpeRatio: Number(trueSharpe.toFixed(2)),
      sharpeGradeFa: gradeSharpeRatioFa(trueSharpe),
      maxDdPct: Number(backtestResult.maxDdPct.toFixed(1)),
      goldMaxDdPct: Number(backtestResult.goldMaxDdPct.toFixed(1)),
      drawdownProtectionPct: Number(
        (backtestResult.goldMaxDdPct - backtestResult.maxDdPct).toFixed(1)
      ),
      annualizedVolPct: Number(vol.toFixed(1)),
      calmarRatio: Number(calmar.toFixed(2)),
      cagrPct: Number(backtestResult.cagrPct.toFixed(1)),
      winRatePct: Number(backtestResult.winRatePct.toFixed(1)),
      deltaCagrVsBase: null,
      deltaMaxDdVsBase: null,
      v31Audit: backtestResult.v31Audit,
      strategyComparisons: payload.summaries,
      quickScenarioRisks: [],
    };
  }

  return {
    hasData: false,
    activeStrategyId,
    selectedScenarioId: effectiveScenarioId,
    selectedCodeKey:
      ALL_BACKTEST_SCENARIOS.find((s) => s.id === effectiveScenarioId)?.codeKey ??
      'V31_CORE',
    strategyLabel:
      QUICK_SCENARIO_META[effectiveScenarioId]?.shortLabelFa ?? 'بنکدار آنلاین V31',
    sharpeRatio: null,
    sharpeGradeFa: 'در انتظار دیتای واقعی طلا',
    maxDdPct: null,
    goldMaxDdPct: null,
    drawdownProtectionPct: null,
    annualizedVolPct: null,
    calmarRatio: null,
    cagrPct: null,
    winRatePct: null,
    deltaCagrVsBase: null,
    deltaMaxDdVsBase: null,
    strategyComparisons: [],
    quickScenarioRisks: [],
  };
}
