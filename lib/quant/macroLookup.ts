import { isoDateToJalali, TradingCalendarDay } from './jalali';
import { MacroBar, RealMacroDataset } from './types';

export interface MacroYearRow {
  jalaliYear: number;
  akhzaYtm: number; // Annual effective YTM (0.195 .. 0.385)
  fixedIncomeEtf: number; // Annual effective ETF yield (0.200 .. 0.355)
  cpiAnnual: number; // Official SCI annual inflation (0.471 .. 0.768)
  usdOfficialNima: number; // NIMA / Commercial FX (Tomans)
  usdFree: number; // Free market USD (Tomans)
  fxGapPct: number; // (usdFree - usdOfficialNima) / usdOfficialNima
}

/**
 * Real Historical Macro & Debt Market Rates for Iran (1399 - Aban 1405)
 * Sources: Statistical Center of Iran (SCI), Central Bank of Iran (CBI), & Tehran Debt Market
 */
export const REAL_MACRO_LOOKUP: readonly MacroYearRow[] = [
  {
    jalaliYear: 1399,
    akhzaYtm: 0.195,
    fixedIncomeEtf: 0.2,
    cpiAnnual: 0.471,
    usdOfficialNima: 19_500,
    usdFree: 24_500,
    fxGapPct: 0.256,
  },
  {
    jalaliYear: 1400,
    akhzaYtm: 0.215,
    fixedIncomeEtf: 0.21,
    cpiAnnual: 0.462,
    usdOfficialNima: 23_500,
    usdFree: 27_500,
    fxGapPct: 0.17,
  },
  {
    jalaliYear: 1401,
    akhzaYtm: 0.238,
    fixedIncomeEtf: 0.225,
    cpiAnnual: 0.465,
    usdOfficialNima: 28_500,
    usdFree: 38_500,
    fxGapPct: 0.351,
  },
  {
    jalaliYear: 1402,
    akhzaYtm: 0.275,
    fixedIncomeEtf: 0.255,
    cpiAnnual: 0.407,
    usdOfficialNima: 40_500,
    usdFree: 52_000,
    fxGapPct: 0.284,
  },
  {
    jalaliYear: 1403,
    akhzaYtm: 0.315,
    fixedIncomeEtf: 0.295,
    cpiAnnual: 0.325,
    usdOfficialNima: 51_000,
    usdFree: 68_000,
    fxGapPct: 0.333,
  },
  {
    jalaliYear: 1404,
    akhzaYtm: 0.365,
    fixedIncomeEtf: 0.335,
    cpiAnnual: 0.506,
    usdOfficialNima: 71_000,
    usdFree: 112_000,
    fxGapPct: 0.577,
  },
  {
    jalaliYear: 1405,
    akhzaYtm: 0.385,
    fixedIncomeEtf: 0.355,
    cpiAnnual: 0.768,
    usdOfficialNima: 185_000,
    usdFree: 265_000,
    fxGapPct: 0.432,
  },
] as const;

export interface InterpolatedMacroPoint extends MacroBar {
  cpiAnnualRate: number;
  fxGapPct: number;
  realAkhzaSpread: number;
}

function buildCpiStartMap(rows: readonly MacroYearRow[]): Record<number, number> {
  const sorted = [...rows].sort((a, b) => a.jalaliYear - b.jalaliYear);
  const map: Record<number, number> = {};
  if (sorted.length === 0) return map;
  let idx = 100;
  for (const row of sorted) {
    map[row.jalaliYear] = idx;
    idx = idx * (1 + row.cpiAnnual);
  }
  const lastYear = sorted[sorted.length - 1].jalaliYear;
  map[lastYear + 1] = idx;
  return map;
}

// Precompute cumulative CPI index at the start of each Jalali year (1399-01-01 = 100.0)
const CPI_START_BY_YEAR: Record<number, number> = buildCpiStartMap(REAL_MACRO_LOOKUP);

function parseJalaliParts(jDate: string, isoDate: string): [number, number, number] {
  const src = /^\d{4}-\d{2}-\d{2}$/.test(jDate) ? jDate : isoDateToJalali(isoDate);
  const parts = src.split('-').map(Number);
  const jy = Number.isFinite(parts[0]) && parts[0] > 1300 ? parts[0] : 1402;
  const jm = Number.isFinite(parts[1]) && parts[1] >= 1 && parts[1] <= 12 ? parts[1] : 1;
  const jd = Number.isFinite(parts[2]) && parts[2] >= 1 && parts[2] <= 31 ? parts[2] : 1;
  return [jy, jm, jd];
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Performs linear interpolation on a provided historical macro dataset (defaults to REAL_MACRO_LOOKUP)
 * for any backtest Gregorian/Jalali date so yields, FX, CPI_Annual, and cumulative CPI index
 * remain smooth and accurate across arbitrary timeframes.
 */
export function interpolateMacroByDate(
  isoDate: string,
  macroData: readonly MacroYearRow[] = REAL_MACRO_LOOKUP,
  jDateHint = ''
): InterpolatedMacroPoint {
  const rows =
    macroData.length > 0
      ? [...macroData].sort((a, b) => a.jalaliYear - b.jalaliYear)
      : [...REAL_MACRO_LOOKUP];

  const [jy, jm, jd] = parseJalaliParts(jDateHint, isoDate);
  const jDate = `${jy}-${String(jm).padStart(2, '0')}-${String(jd).padStart(2, '0')}`;
  const dayInYear = (jm - 1) * 30.4375 + (jd - 1);
  const yearFracProgress = Math.max(0, Math.min(1, dayInYear / 365.25));
  const yFrac = jy + yearFracProgress;

  const anchors = rows.map((r) => ({
    ...r,
    anchorFrac: r.jalaliYear === 1405 ? r.jalaliYear + 0.35 : r.jalaliYear + 0.5,
  }));

  let akhzaAnnualRate = anchors[0].akhzaYtm;
  let fixedIncomeEtfRate = anchors[0].fixedIncomeEtf;
  let cpiAnnualRate = anchors[0].cpiAnnual;
  let usdFxRate = anchors[0].usdOfficialNima;
  let usdFreeRate = anchors[0].usdFree;
  let fxGapPct = anchors[0].fxGapPct;

  if (yFrac <= anchors[0].anchorFrac) {
    // Clamped to earliest anchor
  } else if (yFrac >= anchors[anchors.length - 1].anchorFrac) {
    const last = anchors[anchors.length - 1];
    akhzaAnnualRate = last.akhzaYtm;
    fixedIncomeEtfRate = last.fixedIncomeEtf;
    cpiAnnualRate = last.cpiAnnual;
    usdFxRate = last.usdOfficialNima;
    usdFreeRate = last.usdFree;
    fxGapPct = last.fxGapPct;
  } else {
    for (let k = 0; k < anchors.length - 1; k++) {
      const a = anchors[k];
      const b = anchors[k + 1];
      if (yFrac >= a.anchorFrac && yFrac <= b.anchorFrac) {
        const t = (yFrac - a.anchorFrac) / Math.max(1e-9, b.anchorFrac - a.anchorFrac);
        akhzaAnnualRate = lerp(a.akhzaYtm, b.akhzaYtm, t);
        fixedIncomeEtfRate = lerp(a.fixedIncomeEtf, b.fixedIncomeEtf, t);
        cpiAnnualRate = lerp(a.cpiAnnual, b.cpiAnnual, t);
        usdFxRate = lerp(a.usdOfficialNima, b.usdOfficialNima, t);
        usdFreeRate = lerp(a.usdFree, b.usdFree, t);
        fxGapPct = lerp(a.fxGapPct, b.fxGapPct, t);
        break;
      }
    }
  }

  const cpiMap =
    macroData === REAL_MACRO_LOOKUP ? CPI_START_BY_YEAR : buildCpiStartMap(rows);
  const minY = rows[0].jalaliYear;
  const maxY = rows[rows.length - 1].jalaliYear;
  const clampedYear = Math.max(minY, Math.min(maxY, jy));
  const yearRow = rows.find((r) => r.jalaliYear === clampedYear) ?? rows[0];
  const baseYearCpi = cpiMap[clampedYear] ?? 100;
  // Smooth CPI index over exact fractional Jalali year so any sub-period Real CAGR has zero step distortion
  const cpiIndex = baseYearCpi * Math.pow(1 + yearRow.cpiAnnual, yearFracProgress);

  return {
    date: isoDate,
    jDate,
    akhzaAnnualRate,
    fixedIncomeEtfRate,
    cpiAnnualRate,
    cpiIndex,
    usdFxRate,
    usdFreeRate,
    fxGapPct,
    realAkhzaSpread: (1 + akhzaAnnualRate) / (1 + cpiAnnualRate) - 1,
    gasFeedstockUsd: 0,
    crackSpreadUsd: 0,
  };
}

/**
 * Computes precise CPI-adjusted Real CAGR (%) over any arbitrary [startDate, endDate] timeframe
 * using linearly interpolated macro data points at both endpoints.
 */
export function calculatePreciseRealCagr(
  startEquity: number,
  endEquity: number,
  startDate: string,
  endDate: string,
  macroData: readonly MacroYearRow[] = REAL_MACRO_LOOKUP,
  overrideStartCpi?: number,
  overrideEndCpi?: number
): {
  realCagrPct: number;
  nominalCagrPct: number;
  cpiFactor: number;
  years: number;
} {
  if (startEquity <= 0 || endEquity <= 0) {
    return { realCagrPct: 0, nominalCagrPct: 0, cpiFactor: 1, years: 0 };
  }
  const tStart = Date.parse(`${startDate}T00:00:00Z`);
  const tEnd = Date.parse(`${endDate}T00:00:00Z`);
  const calDays =
    Number.isFinite(tStart) && Number.isFinite(tEnd)
      ? Math.max(1, (tEnd - tStart) / 86_400_000)
      : 365.25;
  const years = Math.max(0.05, calDays / 365.25);

  const startMacro = interpolateMacroByDate(startDate, macroData);
  const endMacro = interpolateMacroByDate(endDate, macroData);
  const cpiStart =
    overrideStartCpi && overrideStartCpi > 0 ? overrideStartCpi : startMacro.cpiIndex;
  const cpiEnd =
    overrideEndCpi && overrideEndCpi > 0 ? overrideEndCpi : endMacro.cpiIndex;

  const cpiFactor = cpiStart > 0 ? Math.max(1e-6, cpiEnd / cpiStart) : 1;
  const nominalMult = endEquity / startEquity;
  const realMult = nominalMult / cpiFactor;

  return {
    realCagrPct: (Math.pow(realMult, 1 / years) - 1) * 100,
    nominalCagrPct: (Math.pow(nominalMult, 1 / years) - 1) * 100,
    cpiFactor,
    years,
  };
}

/**
 * Interpolates real Iranian macro indicators & rates for any Gregorian/Jalali trading day.
 */
export function interpolateRealMacro(isoDate: string, jDateHint = ''): MacroBar {
  const pt = interpolateMacroByDate(isoDate, REAL_MACRO_LOOKUP, jDateHint);
  return {
    date: pt.date,
    jDate: pt.jDate,
    akhzaAnnualRate: pt.akhzaAnnualRate,
    fixedIncomeEtfRate: pt.fixedIncomeEtfRate,
    cpiIndex: pt.cpiIndex,
    usdFxRate: pt.usdFxRate,
    usdFreeRate: pt.usdFreeRate,
    gasFeedstockUsd: pt.gasFeedstockUsd,
    crackSpreadUsd: pt.crackSpreadUsd,
  };
}

/**
 * Builds a complete, strictly-aligned MacroBar[] dataset over the trading calendar by
 * merging any user-uploaded macro CSV series on top of REAL_MACRO_LOOKUP (1399-1405).
 */
export function buildRealMacroDataset(
  calendar: TradingCalendarDay[],
  customMacro?: RealMacroDataset
): RealMacroDataset {
  const customByDate = new Map<string, MacroBar>();
  for (const b of customMacro?.bars ?? []) {
    customByDate.set(b.date, b);
  }

  const dates: { date: string; jDate: string }[] =
    calendar.length > 0
      ? calendar.map((c) => ({ date: c.date, jDate: c.jDate }))
      : (customMacro?.bars ?? []).map((b) => ({ date: b.date, jDate: b.jDate }));

  const mergedBars: MacroBar[] = dates.map((d) => {
    const base = interpolateRealMacro(d.date, d.jDate);
    const custom = customByDate.get(d.date);
    if (!custom) return base;
    return {
      date: d.date,
      jDate: d.jDate || base.jDate,
      akhzaAnnualRate:
        customMacro?.availability.akhza && custom.akhzaAnnualRate > 0
          ? custom.akhzaAnnualRate
          : base.akhzaAnnualRate,
      fixedIncomeEtfRate:
        customMacro?.availability.akhza && custom.fixedIncomeEtfRate > 0
          ? custom.fixedIncomeEtfRate
          : customMacro?.availability.akhza && custom.akhzaAnnualRate > 0
          ? Math.max(0.15, custom.akhzaAnnualRate - 0.015)
          : base.fixedIncomeEtfRate,
      cpiIndex:
        customMacro?.availability.cpi && custom.cpiIndex > 0 ? custom.cpiIndex : base.cpiIndex,
      usdFxRate:
        customMacro?.availability.fx && custom.usdFxRate > 0 ? custom.usdFxRate : base.usdFxRate,
      usdFreeRate: base.usdFreeRate,
      gasFeedstockUsd:
        customMacro?.availability.gas && custom.gasFeedstockUsd > 0 ? custom.gasFeedstockUsd : 0,
      crackSpreadUsd:
        customMacro?.availability.crack && custom.crackSpreadUsd > 0 ? custom.crackSpreadUsd : 0,
    };
  });

  return {
    bars: mergedBars,
    fileNames: {
      cpi: customMacro?.availability.cpi
        ? customMacro.fileNames.cpi
        : 'REAL_MACRO_LOOKUP (۱۳۹۹–۱۴۰۵ مرکز آمار)',
      akhza: customMacro?.availability.akhza
        ? customMacro.fileNames.akhza
        : 'REAL_MACRO_LOOKUP (۱۳۹۹–۱۴۰۵ اخزا / ETF)',
      fx: customMacro?.availability.fx
        ? customMacro.fileNames.fx
        : 'REAL_MACRO_LOOKUP (۱۳۹۹–۱۴۰۵ نیما/تجاری/آزاد)',
      gas: customMacro?.fileNames.gas,
      crack: customMacro?.fileNames.crack,
    },
    availability: {
      cpi: true,
      akhza: true,
      fx: true,
      gas: Boolean(customMacro?.availability.gas),
      crack: Boolean(customMacro?.availability.crack),
    },
  };
}
