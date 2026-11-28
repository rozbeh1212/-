import { interpolateRealMacro, REAL_MACRO_LOOKUP } from './macroLookup';
import { EquityPoint, YearlyPerformanceRow } from './types';

export interface AnnualMacroChartPoint {
  jalaliYear: number;
  yearLabel: string;
  cpiAnnualPct: number;
  akhzaYtmPct: number;
  fixedIncomeEtfPct: number;
  realAkhzaSpreadPct: number;
  simpleRealSpreadPct: number;
  isContractionPeriod: boolean;
  usdOfficialNima: number;
  usdFree: number;
  fxGapPct: number;
  cpiCompoundIndex: number;
  akhzaCompoundIndex: number;
  akhzaRealIndex: number;
  strategyReturnPct: number | null;
  goldReturnPct: number | null;
  realStrategyReturnPct: number | null;
  realGoldReturnPct: number | null;
}

export interface InflationAdjustedPoint {
  date: string;
  jDate: string;
  shortDate: string;
  strategyRealIndex: number;
  goldRealIndex: number;
  akhzaRealIndex: number;
  strategyNominalIndex: number;
  goldNominalIndex: number;
  akhzaNominalIndex: number;
  cpiIndexScaled: number;
}

export interface InflationAdjustedSummary {
  hasBacktestData: boolean;
  startJDate: string;
  endJDate: string;
  latestStrategyRealIndex: number;
  latestGoldRealIndex: number;
  latestAkhzaRealIndex: number;
  latestStrategyNominalIndex: number;
  latestGoldNominalIndex: number;
  latestAkhzaNominalIndex: number;
  cpiCumulativePct: number;
  realOutperformanceVsGoldPct: number;
  realOutperformanceVsAkhzaPct: number;
}

export interface InflationAdjustedSeriesResult {
  points: InflationAdjustedPoint[];
  summary: InflationAdjustedSummary;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function daysBetweenIso(a: string, b: string): number {
  const ta = Date.parse(a);
  const tb = Date.parse(b);
  if (!Number.isFinite(ta) || !Number.isFinite(tb)) return 1;
  return Math.max(0, (tb - ta) / 86_400_000);
}

/**
 * Builds the 1399-1405 historical macro series from REAL_MACRO_LOOKUP, optionally
 * merged with annual Strategy vs Gold returns from the active backtest run.
 */
export function buildAnnualMacroSeries(
  yearlyPerformance: YearlyPerformanceRow[] = []
): AnnualMacroChartPoint[] {
  const byYear = new Map<number, YearlyPerformanceRow>();
  for (const row of yearlyPerformance) {
    byYear.set(row.jalaliYear, row);
  }

  let cpiIdx = 100;
  let akhzaIdx = 100;

  return REAL_MACRO_LOOKUP.map((row) => {
    cpiIdx = cpiIdx * (1 + row.cpiAnnual);
    akhzaIdx = akhzaIdx * (1 + row.akhzaYtm);
    const realAkhzaSpread = ((1 + row.akhzaYtm) / (1 + row.cpiAnnual) - 1) * 100;
    const simpleRealSpread = (row.akhzaYtm - row.cpiAnnual) * 100;
    const akhzaRealIndex = (akhzaIdx / cpiIdx) * 100;
    const backtestYr = byYear.get(row.jalaliYear);

    return {
      jalaliYear: row.jalaliYear,
      yearLabel: String(row.jalaliYear),
      cpiAnnualPct: round2(row.cpiAnnual * 100),
      akhzaYtmPct: round2(row.akhzaYtm * 100),
      fixedIncomeEtfPct: round2(row.fixedIncomeEtf * 100),
      realAkhzaSpreadPct: round2(realAkhzaSpread),
      simpleRealSpreadPct: round2(simpleRealSpread),
      isContractionPeriod: realAkhzaSpread < 0,
      usdOfficialNima: row.usdOfficialNima,
      usdFree: row.usdFree,
      fxGapPct: round2(row.fxGapPct * 100),
      cpiCompoundIndex: round2(cpiIdx),
      akhzaCompoundIndex: round2(akhzaIdx),
      akhzaRealIndex: round2(akhzaRealIndex),
      strategyReturnPct: backtestYr ? round2(backtestYr.strategyReturnPct) : null,
      goldReturnPct: backtestYr ? round2(backtestYr.goldReturnPct) : null,
      realStrategyReturnPct: backtestYr ? round2(backtestYr.realStrategyReturnPct) : null,
      realGoldReturnPct: backtestYr ? round2(backtestYr.realGoldReturnPct) : null,
    };
  });
}

/**
 * Computes CPI-adjusted (Base = 100) asset performance trajectories over the aligned
 * backtest overlap window, plus an interpolated Akhza fixed-income benchmark curve.
 */
export function buildInflationAdjustedAssetSeries(
  curve: EquityPoint[],
  maxPoints = 140
): InflationAdjustedSeriesResult {
  if (!curve || curve.length === 0) {
    const annual = buildAnnualMacroSeries();
    const first = annual[0];
    const last = annual[annual.length - 1];
    return {
      points: [],
      summary: {
        hasBacktestData: false,
        startJDate: first?.yearLabel ?? '1399',
        endJDate: last?.yearLabel ?? '1405',
        latestStrategyRealIndex: 100,
        latestGoldRealIndex: 100,
        latestAkhzaRealIndex: last?.akhzaRealIndex ?? 100,
        latestStrategyNominalIndex: 100,
        latestGoldNominalIndex: 100,
        latestAkhzaNominalIndex: last?.akhzaCompoundIndex ?? 100,
        cpiCumulativePct: last ? round2(last.cpiCompoundIndex - 100) : 0,
        realOutperformanceVsGoldPct: 0,
        realOutperformanceVsAkhzaPct: 0,
      },
    };
  }

  const startEquity = curve[0].totalEquity > 0 ? curve[0].totalEquity : 1;
  const startGold = curve[0].goldBenchmark > 0 ? curve[0].goldBenchmark : 1;
  const startCpi = curve[0].cpiIndex > 0 ? curve[0].cpiIndex : 100;

  // Compound Akhza index daily over full curve prior to downsampling for accuracy
  const akhzaNominalByIdx = new Array<number>(curve.length);
  akhzaNominalByIdx[0] = 100;
  for (let i = 1; i < curve.length; i++) {
    const prev = curve[i - 1];
    const curr = curve[i];
    const calDays = Math.min(30, daysBetweenIso(prev.date, curr.date));
    const macro = interpolateRealMacro(curr.date, curr.jDate);
    const dailyFactor = Math.pow(1 + macro.akhzaAnnualRate, calDays / 365);
    akhzaNominalByIdx[i] = akhzaNominalByIdx[i - 1] * dailyFactor;
  }

  const targetIndices: number[] = [];
  if (curve.length <= maxPoints) {
    for (let i = 0; i < curve.length; i++) targetIndices.push(i);
  } else {
    const step = Math.ceil(curve.length / maxPoints);
    for (let i = 0; i < curve.length; i += step) {
      targetIndices.push(i);
    }
    if (targetIndices[targetIndices.length - 1] !== curve.length - 1) {
      targetIndices.push(curve.length - 1);
    }
  }

  const points: InflationAdjustedPoint[] = targetIndices.map((idx) => {
    const pt = curve[idx];
    const cpiMult = pt.cpiIndex > 0 ? pt.cpiIndex / startCpi : 1;
    const akhzaNom = akhzaNominalByIdx[idx];
    const strategyNom = (pt.totalEquity / startEquity) * 100;
    const goldNom = (pt.goldBenchmark / startGold) * 100;

    return {
      date: pt.date,
      jDate: pt.jDate,
      shortDate: pt.jDate.slice(0, 7),
      strategyRealIndex: round2((pt.realEquity / startEquity) * 100),
      goldRealIndex: round2((pt.realGoldBenchmark / startGold) * 100),
      akhzaRealIndex: round2(akhzaNom / cpiMult),
      strategyNominalIndex: round2(strategyNom),
      goldNominalIndex: round2(goldNom),
      akhzaNominalIndex: round2(akhzaNom),
      cpiIndexScaled: round2(cpiMult * 100),
    };
  });

  const latest = points[points.length - 1];
  const firstPt = points[0];

  return {
    points,
    summary: {
      hasBacktestData: true,
      startJDate: firstPt.jDate,
      endJDate: latest.jDate,
      latestStrategyRealIndex: latest.strategyRealIndex,
      latestGoldRealIndex: latest.goldRealIndex,
      latestAkhzaRealIndex: latest.akhzaRealIndex,
      latestStrategyNominalIndex: latest.strategyNominalIndex,
      latestGoldNominalIndex: latest.goldNominalIndex,
      latestAkhzaNominalIndex: latest.akhzaNominalIndex,
      cpiCumulativePct: round2(latest.cpiIndexScaled - 100),
      realOutperformanceVsGoldPct: round2(latest.strategyRealIndex - latest.goldRealIndex),
      realOutperformanceVsAkhzaPct: round2(latest.strategyRealIndex - latest.akhzaRealIndex),
    },
  };
}
