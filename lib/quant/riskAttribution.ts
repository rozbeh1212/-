import { resolveAssetSpec } from './registry';
import { BacktestResult, EquityBucketSnapshot, EquityPoint } from './types';

export type RiskBucketKey = 'bullionGold' | 'akhza' | 'sectorEtfs' | 'exportStocks';

export interface RiskBucketMeta {
  key: RiskBucketKey;
  labelFa: string;
  shortLabelFa: string;
  labelEn: string;
  color: string;
  lightFill: string;
  descriptionFa: string;
}

export const RISK_BUCKETS: RiskBucketMeta[] = [
  {
    key: 'bullionGold',
    labelFa: 'طلای شمش (عیار / کهربا)',
    shortLabelFa: 'طلای شمش',
    labelEn: 'Bullion Gold',
    color: '#D97706',
    lightFill: '#FEF3C7',
    descriptionFa: 'هسته محافظ تورم و لنگر ضدبحران ارزی سبد',
  },
  {
    key: 'akhza',
    labelFa: 'اخزا و سپر نقد (افران)',
    shortLabelFa: 'اخزا',
    labelEn: 'Akhza',
    color: '#0F766E',
    lightFill: '#CCFBF1',
    descriptionFa: 'سپر درآمد ثابت روزشمار و تعدیل‌کننده افت سبد',
  },
  {
    key: 'sectorEtfs',
    labelFa: 'صندوق‌های بخشی (پالایش/پترو/فلز)',
    shortLabelFa: 'صندوق‌های بخشی',
    labelEn: 'Sector ETFs',
    color: '#2563EB',
    lightFill: '#DBEAFE',
    descriptionFa: 'بازوی چرخش بخشی پرعمق در کف‌های دماسنج',
  },
  {
    key: 'exportStocks',
    labelFa: 'سهام صادراتی منتخب (فملی/فولاد/نوری)',
    shortLabelFa: 'سهام صادراتی',
    labelEn: 'Export Stocks',
    color: '#E11D48',
    lightFill: '#FFE4E6',
    descriptionFa: 'لیدرهای دلاری صادراتی با نگهداری آرام میان‌مدت',
  },
];

export interface DrawdownAttributionPoint {
  index: number;
  date: string;
  jDate: string;
  totalEquity: number;
  peakEquity: number;
  peakDate: string;
  peakJDate: string;
  /** Signed portfolio drawdown in percent (<= 0, e.g. -12.4) */
  totalDrawdownPct: number;
  /** Signed per-bucket contribution to drawdown (% of peak equity; negative = drag, positive = cushion) */
  bullionGold: number;
  akhza: number;
  sectorEtfs: number;
  exportStocks: number;
  /** Residual from optional buckets (saffron/leveraged) or Safe Skim pension withdrawals */
  other: number;
  /** End-of-day portfolio weights (%) for contextual tooltip */
  weights: {
    bullionGold: number;
    akhza: number;
    sectorEtfs: number;
    exportStocks: number;
  };
}

export interface DrawdownEpisodeSummary {
  id: string;
  rank: number;
  peakDate: string;
  peakJDate: string;
  troughDate: string;
  troughJDate: string;
  recoveryDate: string | null;
  recoveryJDate: string | null;
  durationSessions: number;
  peakToTroughSessions: number;
  maxDrawdownPct: number; // signed <= 0
  contributions: Record<RiskBucketKey, number>;
  otherPct: number;
  primaryDriver: RiskBucketKey;
  primaryCushion: RiskBucketKey | null;
}

export interface RiskBucketSummary {
  key: RiskBucketKey;
  labelFa: string;
  shortLabelFa: string;
  labelEn: string;
  color: string;
  /** Exact contribution (%) at the single deepest portfolio max-drawdown trough */
  atMaxDrawdownPct: number;
  /** Share (%) of max drawdown depth; negative share indicates net cushion */
  shareOfMaxDrawdownPct: number;
  /** Average contribution (%) across all underwater days (DD <= -0.5%) */
  avgUnderwaterImpactPct: number;
  /** Worst single-day drawdown contribution (%) across the backtest window */
  worstImpactPct: number;
  /** Best positive cushioning contribution (%) during an underwater session */
  bestCushionPct: number;
  /** Count of underwater sessions where this bucket cushioned losses (> +0.05%) */
  cushionSessionsCount: number;
  /** Average portfolio weight (%) over the backtest window */
  avgWeightPct: number;
  /** Downside semi-variance risk share (%) summing to 100% across the 4 buckets */
  downsideRiskSharePct: number;
  /** Semantic role classification for accessible text labeling (no color-only signaling) */
  roleLabelFa: string;
}

export interface DrawdownAttributionReport {
  hasData: boolean;
  isReconstructedFallback: boolean;
  isPreviewData?: boolean;
  startDate: string;
  startJDate: string;
  endDate: string;
  endJDate: string;
  totalSessions: number;
  underwaterSessions: number;
  maxDrawdownPct: number; // signed <= 0 (e.g. -14.8)
  maxDrawdownPeakJDate: string;
  maxDrawdownTroughJDate: string;
  maxDrawdownTroughIndex: number;
  series: DrawdownAttributionPoint[];
  bucketSummaries: RiskBucketSummary[];
  topEpisodes: DrawdownEpisodeSummary[];
}

function round2(v: number): number {
  return Number.isFinite(v) ? Number(v.toFixed(2)) : 0;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Fallback reconstruction when a legacy BacktestResult lacks `bucketCumPnl`
 * (e.g. V27/V28/V30 curves). Reconstructs cash-flow-cleaned daily bucket PnL
 * using EquityPoint balances + trade logs and reconciles strictly to total drawdown.
 */
function reconstructBucketSnapshotsFromLegacy(
  result: BacktestResult
): { values: EquityBucketSnapshot[]; cumPnl: EquityBucketSnapshot[] } {
  const curve = result.equityCurve;
  const values: EquityBucketSnapshot[] = [];
  const cumPnl: EquityBucketSnapshot[] = [];

  // Map date -> trade flows into sectorEtfs vs exportStocks vs bullionGold
  const tradesByDate = new Map<
    string,
    { bullionGold: number; sectorEtfs: number; exportStocks: number; other: number }
  >();
  // Running cost-basis weights to split residual non-gold equity between Sector ETFs & Export Stocks
  const openCostByBucket = { sectorEtfs: 0, exportStocks: 0, other: 0 };

  for (const tr of result.trades) {
    const spec = resolveAssetSpec(tr.symbol);
    let b: 'bullionGold' | 'sectorEtfs' | 'exportStocks' | 'other' = 'exportStocks';
    if (spec?.category === 'GOLD_BENCHMARK') b = 'bullionGold';
    else if (spec?.category === 'SECTOR_ETF') b = 'sectorEtfs';
    else if (spec?.category === 'STOCK') b = 'exportStocks';
    else b = 'other';

    const entry = tradesByDate.get(tr.date) ?? {
      bullionGold: 0,
      sectorEtfs: 0,
      exportStocks: 0,
      other: 0,
    };
    const cashDelta =
      tr.side === 'BUY'
        ? tr.grossAmount + tr.feeAndSlippage
        : -(tr.grossAmount - tr.feeAndSlippage);
    entry[b] += cashDelta;
    tradesByDate.set(tr.date, entry);
  }

  let prevVals: EquityBucketSnapshot | null = null;
  const runningPnl: EquityBucketSnapshot = {
    bullionGold: 0,
    akhza: 0,
    sectorEtfs: 0,
    exportStocks: 0,
    other: 0,
  };

  for (let i = 0; i < curve.length; i++) {
    const pt = curve[i];
    const dayTrades = tradesByDate.get(pt.date);
    if (dayTrades) {
      openCostByBucket.sectorEtfs = Math.max(0, openCostByBucket.sectorEtfs + dayTrades.sectorEtfs);
      openCostByBucket.exportStocks = Math.max(
        0,
        openCostByBucket.exportStocks + dayTrades.exportStocks
      );
      openCostByBucket.other = Math.max(0, openCostByBucket.other + dayTrades.other);
    }

    const goldVal = Math.max(0, pt.goldShield);
    const akhzaVal = Math.max(0, pt.freeCash + pt.lockedReserve + pt.safeSkimVault);
    const residualEq = Math.max(0, pt.totalEquity - goldVal - akhzaVal);

    const trackedCostSum =
      openCostByBucket.sectorEtfs + openCostByBucket.exportStocks + openCostByBucket.other;
    let sectorVal = 0;
    let stockVal = 0;
    let otherVal = 0;
    if (residualEq > 0) {
      if (trackedCostSum > 0) {
        sectorVal = residualEq * (openCostByBucket.sectorEtfs / trackedCostSum);
        stockVal = residualEq * (openCostByBucket.exportStocks / trackedCostSum);
        otherVal = residualEq * (openCostByBucket.other / trackedCostSum);
      } else {
        // Default 55% Sector ETFs / 45% Export Stocks split if no trade breakdown exists
        sectorVal = residualEq * 0.55;
        stockVal = residualEq * 0.45;
      }
    }

    const curVals: EquityBucketSnapshot = {
      bullionGold: goldVal,
      akhza: akhzaVal,
      sectorEtfs: sectorVal,
      exportStocks: stockVal,
      other: otherVal,
    };
    values.push(curVals);

    if (!prevVals) {
      prevVals = { ...curVals };
      cumPnl.push({ ...runningPnl });
    } else {
      const flowGold = dayTrades?.bullionGold ?? 0;
      const flowSec = dayTrades?.sectorEtfs ?? 0;
      const flowStk = dayTrades?.exportStocks ?? 0;
      const flowOth = dayTrades?.other ?? 0;
      const flowAkhza = -(flowGold + flowSec + flowStk + flowOth);

      runningPnl.bullionGold += curVals.bullionGold - prevVals.bullionGold - flowGold;
      runningPnl.akhza += curVals.akhza - prevVals.akhza - flowAkhza;
      runningPnl.sectorEtfs += curVals.sectorEtfs - prevVals.sectorEtfs - flowSec;
      runningPnl.exportStocks += curVals.exportStocks - prevVals.exportStocks - flowStk;
      runningPnl.other += curVals.other - prevVals.other - flowOth;

      prevVals = { ...curVals };
      cumPnl.push({ ...runningPnl });
    }
  }

  return { values, cumPnl };
}

/**
 * Pure portfolio drawdown risk attribution engine.
 * Decomposes total portfolio drawdown on every backtest session into exact
 * additive contributions from Bullion Gold, Akhza, Sector ETFs, and Export Stocks.
 */
export function computePortfolioDrawdownAttribution(
  result: BacktestResult | null | undefined,
  opts?: { isPreviewData?: boolean }
): DrawdownAttributionReport {
  const emptySummaries: RiskBucketSummary[] = RISK_BUCKETS.map((b) => ({
    key: b.key,
    labelFa: b.labelFa,
    shortLabelFa: b.shortLabelFa,
    labelEn: b.labelEn,
    color: b.color,
    atMaxDrawdownPct: 0,
    shareOfMaxDrawdownPct: 0,
    avgUnderwaterImpactPct: 0,
    worstImpactPct: 0,
    bestCushionPct: 0,
    cushionSessionsCount: 0,
    avgWeightPct: 0,
    downsideRiskSharePct: 0,
    roleLabelFa: 'در انتظار داده',
  }));

  if (!result || result.blocked || !result.equityCurve || result.equityCurve.length < 2) {
    return {
      hasData: false,
      isReconstructedFallback: false,
      isPreviewData: opts?.isPreviewData,
      startDate: '',
      startJDate: '—',
      endDate: '',
      endJDate: '—',
      totalSessions: 0,
      underwaterSessions: 0,
      maxDrawdownPct: 0,
      maxDrawdownPeakJDate: '—',
      maxDrawdownTroughJDate: '—',
      maxDrawdownTroughIndex: 0,
      series: [],
      bucketSummaries: emptySummaries,
      topEpisodes: [],
    };
  }

  const curve = result.equityCurve;
  const hasExactBucketPnl = curve.every((pt) => Boolean(pt.bucketCumPnl && pt.bucketValues));
  const fallback = hasExactBucketPnl ? null : reconstructBucketSnapshotsFromLegacy(result);

  const getVals = (idx: number): EquityBucketSnapshot =>
    hasExactBucketPnl ? curve[idx].bucketValues! : fallback!.values[idx];
  const getCumPnl = (idx: number): EquityBucketSnapshot =>
    hasExactBucketPnl ? curve[idx].bucketCumPnl! : fallback!.cumPnl[idx];

  let peakIdx = 0;
  let peakEquity = Math.max(1, curve[0].totalEquity);
  let maxDdVal = 0; // signed <= 0
  let maxDdTroughIdx = 0;
  let maxDdPeakJDate = curve[0].jDate;
  let maxDdTroughJDate = curve[0].jDate;

  const series: DrawdownAttributionPoint[] = [];
  const weightSum: Record<RiskBucketKey, number> = {
    bullionGold: 0,
    akhza: 0,
    sectorEtfs: 0,
    exportStocks: 0,
  };
  const underwaterSum: Record<RiskBucketKey, number> = {
    bullionGold: 0,
    akhza: 0,
    sectorEtfs: 0,
    exportStocks: 0,
  };
  const worstImpact: Record<RiskBucketKey, number> = {
    bullionGold: 0,
    akhza: 0,
    sectorEtfs: 0,
    exportStocks: 0,
  };
  const bestCushion: Record<RiskBucketKey, number> = {
    bullionGold: 0,
    akhza: 0,
    sectorEtfs: 0,
    exportStocks: 0,
  };
  const cushionCount: Record<RiskBucketKey, number> = {
    bullionGold: 0,
    akhza: 0,
    sectorEtfs: 0,
    exportStocks: 0,
  };
  const downsideSqSum: Record<RiskBucketKey, number> = {
    bullionGold: 0,
    akhza: 0,
    sectorEtfs: 0,
    exportStocks: 0,
  };

  let underwaterSessions = 0;

  for (let i = 0; i < curve.length; i++) {
    const pt = curve[i];
    const eq = Math.max(1, pt.totalEquity);
    if (eq >= peakEquity) {
      peakEquity = eq;
      peakIdx = i;
    }

    const totalDdPct = ((eq - peakEquity) / peakEquity) * 100; // <= 0
    const curPnl = getCumPnl(i);
    const pkPnl = getCumPnl(peakIdx);
    const vals = getVals(i);

    let gContrib = ((curPnl.bullionGold - pkPnl.bullionGold) / peakEquity) * 100;
    let aContrib = ((curPnl.akhza - pkPnl.akhza) / peakEquity) * 100;
    let sContrib = ((curPnl.sectorEtfs - pkPnl.sectorEtfs) / peakEquity) * 100;
    let eContrib = ((curPnl.exportStocks - pkPnl.exportStocks) / peakEquity) * 100;
    let oContrib = ((curPnl.other - pkPnl.other) / peakEquity) * 100;

    // On exact peak days (totalDdPct === 0), all contributions are 0
    if (i === peakIdx) {
      gContrib = 0;
      aContrib = 0;
      sContrib = 0;
      eContrib = 0;
      oContrib = 0;
    } else {
      // Absorb any tiny rounding or Safe Skim withdrawal delta strictly into `other`
      // so bullionGold + akhza + sectorEtfs + exportStocks + other === totalDdPct identically
      const rawSum = gContrib + aContrib + sContrib + eContrib + oContrib;
      oContrib += totalDdPct - rawSum;
    }

    // Track daily bucket downside semi-variance for marginal risk share (%)
    if (i > 0) {
      const prevEq = Math.max(1, curve[i - 1].totalEquity);
      const prevPnl = getCumPnl(i - 1);
      const dailyMap: Record<RiskBucketKey, number> = {
        bullionGold: ((curPnl.bullionGold - prevPnl.bullionGold) / prevEq) * 100,
        akhza: ((curPnl.akhza - prevPnl.akhza) / prevEq) * 100,
        sectorEtfs: ((curPnl.sectorEtfs - prevPnl.sectorEtfs) / prevEq) * 100,
        exportStocks: ((curPnl.exportStocks - prevPnl.exportStocks) / prevEq) * 100,
      };
      for (const b of RISK_BUCKETS) {
        const dRet = dailyMap[b.key];
        if (dRet < 0) downsideSqSum[b.key] += dRet * dRet;
      }
    }

    const wGold = clamp((vals.bullionGold / eq) * 100, 0, 100);
    const wAkhza = clamp((vals.akhza / eq) * 100, 0, 100);
    const wSector = clamp((vals.sectorEtfs / eq) * 100, 0, 100);
    const wStock = clamp((vals.exportStocks / eq) * 100, 0, 100);

    weightSum.bullionGold += wGold;
    weightSum.akhza += wAkhza;
    weightSum.sectorEtfs += wSector;
    weightSum.exportStocks += wStock;

    if (totalDdPct <= -0.5) {
      underwaterSessions++;
      const cMap: Record<RiskBucketKey, number> = {
        bullionGold: gContrib,
        akhza: aContrib,
        sectorEtfs: sContrib,
        exportStocks: eContrib,
      };
      for (const b of RISK_BUCKETS) {
        const c = cMap[b.key];
        underwaterSum[b.key] += c;
        if (c < worstImpact[b.key]) worstImpact[b.key] = c;
        if (c > bestCushion[b.key]) bestCushion[b.key] = c;
        if (c > 0.05) cushionCount[b.key]++;
      }
    }

    if (totalDdPct < maxDdVal) {
      maxDdVal = totalDdPct;
      maxDdTroughIdx = i;
      maxDdPeakJDate = curve[peakIdx].jDate;
      maxDdTroughJDate = pt.jDate;
    }

    series.push({
      index: i,
      date: pt.date,
      jDate: pt.jDate,
      totalEquity: pt.totalEquity,
      peakEquity,
      peakDate: curve[peakIdx].date,
      peakJDate: curve[peakIdx].jDate,
      totalDrawdownPct: round2(totalDdPct),
      bullionGold: round2(gContrib),
      akhza: round2(aContrib),
      sectorEtfs: round2(sContrib),
      exportStocks: round2(eContrib),
      other: round2(oContrib),
      weights: {
        bullionGold: round2(wGold),
        akhza: round2(wAkhza),
        sectorEtfs: round2(wSector),
        exportStocks: round2(wStock),
      },
    });
  }

  // Extract distinct Peak-to-Trough Drawdown Episodes (top 5 by depth)
  const episodes: DrawdownEpisodeSummary[] = [];
  let epPeakIdx = 0;
  let epTroughIdx = 0;
  let epMaxDd = 0;
  let inEpisode = false;

  const pushEpisode = (recoveryIdx: number | null) => {
    if (!inEpisode || epMaxDd > -1.0) return;
    const troughPt = series[epTroughIdx];
    const peakPt = series[epPeakIdx];
    const contribs: Record<RiskBucketKey, number> = {
      bullionGold: troughPt.bullionGold,
      akhza: troughPt.akhza,
      sectorEtfs: troughPt.sectorEtfs,
      exportStocks: troughPt.exportStocks,
    };

    let primaryDriver: RiskBucketKey = 'bullionGold';
    let minVal = Infinity;
    let primaryCushion: RiskBucketKey | null = null;
    let maxPos = 0.05;
    for (const b of RISK_BUCKETS) {
      if (contribs[b.key] < minVal) {
        minVal = contribs[b.key];
        primaryDriver = b.key;
      }
      if (contribs[b.key] > maxPos) {
        maxPos = contribs[b.key];
        primaryCushion = b.key;
      }
    }

    const endIdx = recoveryIdx ?? series.length - 1;
    episodes.push({
      id: `ep_${peakPt.date}_${troughPt.date}`,
      rank: 0,
      peakDate: peakPt.date,
      peakJDate: peakPt.jDate,
      troughDate: troughPt.date,
      troughJDate: troughPt.jDate,
      recoveryDate: recoveryIdx !== null ? series[recoveryIdx].date : null,
      recoveryJDate: recoveryIdx !== null ? series[recoveryIdx].jDate : null,
      durationSessions: Math.max(1, endIdx - epPeakIdx),
      peakToTroughSessions: Math.max(1, epTroughIdx - epPeakIdx),
      maxDrawdownPct: round2(epMaxDd),
      contributions: contribs,
      otherPct: troughPt.other,
      primaryDriver,
      primaryCushion,
    });
  };

  for (let i = 1; i < series.length; i++) {
    const dd = series[i].totalDrawdownPct;
    if (dd < 0) {
      if (!inEpisode) {
        inEpisode = true;
        epPeakIdx = i - 1;
        epTroughIdx = i;
        epMaxDd = dd;
      } else if (dd < epMaxDd) {
        epMaxDd = dd;
        epTroughIdx = i;
      }
    } else if (inEpisode) {
      pushEpisode(i);
      inEpisode = false;
      epMaxDd = 0;
    }
  }
  if (inEpisode) {
    pushEpisode(null);
  }

  episodes.sort((a, b) => a.maxDrawdownPct - b.maxDrawdownPct);
  const topEpisodes = episodes.slice(0, 5).map((ep, idx) => ({ ...ep, rank: idx + 1 }));

  // Build 4-bucket Risk Summaries
  const troughPoint = series[maxDdTroughIdx] ?? series[0];
  const totalDownsideVar =
    downsideSqSum.bullionGold +
    downsideSqSum.akhza +
    downsideSqSum.sectorEtfs +
    downsideSqSum.exportStocks;
  const maxDdDepthAbs = Math.abs(troughPoint.totalDrawdownPct);

  const bucketSummaries: RiskBucketSummary[] = RISK_BUCKETS.map((b) => {
    const atMaxDd = troughPoint[b.key];
    const shareOfMaxDd =
      maxDdDepthAbs > 0.01 ? (-atMaxDd / maxDdDepthAbs) * 100 : 0;
    const avgUnderwater =
      underwaterSessions > 0 ? underwaterSum[b.key] / underwaterSessions : 0;
    const avgWeight = series.length > 0 ? weightSum[b.key] / series.length : 0;
    const riskShare =
      totalDownsideVar > 0 ? (downsideSqSum[b.key] / totalDownsideVar) * 100 : 0;

    let roleLabelFa = 'خنثی / متعادل';
    if (atMaxDd > 0.15 || avgUnderwater > 0.1) {
      roleLabelFa = 'ضربه‌گیر و کاهش‌دهنده افت';
    } else if (shareOfMaxDd >= 40) {
      roleLabelFa = 'عامل اصلی افت سرمایه';
    } else if (shareOfMaxDd >= 15) {
      roleLabelFa = 'تشدیدکننده میانی افت';
    } else if (avgWeight < 1 && Math.abs(atMaxDd) < 0.05) {
      roleLabelFa = 'وزن غیرفعال در این بازه';
    }

    return {
      key: b.key,
      labelFa: b.labelFa,
      shortLabelFa: b.shortLabelFa,
      labelEn: b.labelEn,
      color: b.color,
      atMaxDrawdownPct: round2(atMaxDd),
      shareOfMaxDrawdownPct: round2(shareOfMaxDd),
      avgUnderwaterImpactPct: round2(avgUnderwater),
      worstImpactPct: round2(worstImpact[b.key]),
      bestCushionPct: round2(bestCushion[b.key]),
      cushionSessionsCount: cushionCount[b.key],
      avgWeightPct: round2(avgWeight),
      downsideRiskSharePct: round2(riskShare),
      roleLabelFa,
    };
  });

  return {
    hasData: true,
    isReconstructedFallback: !hasExactBucketPnl,
    isPreviewData: opts?.isPreviewData,
    startDate: series[0].date,
    startJDate: series[0].jDate,
    endDate: series[series.length - 1].date,
    endJDate: series[series.length - 1].jDate,
    totalSessions: series.length,
    underwaterSessions,
    maxDrawdownPct: round2(maxDdVal),
    maxDrawdownPeakJDate: maxDdPeakJDate,
    maxDrawdownTroughJDate: maxDdTroughJDate,
    maxDrawdownTroughIndex: maxDdTroughIdx,
    series,
    bucketSummaries,
    topEpisodes,
  };
}

/**
 * Deterministic multi-regime preview BacktestResult for explicit Preview Mode
 * when the user has not yet uploaded local CSV/ZIP files.
 * Never mixed into real backtest calculations; explicitly flagged `isPreviewData: true`.
 */
export function buildPreviewDrawdownAttribution(): DrawdownAttributionReport {
  const totalDays = 240;
  const baseEquity = 66_000_000_000;
  const startDate = new Date('2024-03-25T00:00:00Z');
  const equityCurve: EquityPoint[] = [];

  let goldVal = baseEquity * 0.58;
  let akhzaVal = baseEquity * 0.17;
  let sectorVal = baseEquity * 0.14;
  let stockVal = baseEquity * 0.11;

  const cumPnl = {
    bullionGold: 0,
    akhza: 0,
    sectorEtfs: 0,
    exportStocks: 0,
    other: 0,
  };

  let peakEq = baseEquity;
  const jMonths = [
    '01', '02', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12',
  ];

  const cur = new Date(startDate);
  let idx = 0;
  while (idx < totalDays) {
    const dow = cur.getUTCDay();
    if (dow === 4 || dow === 5) {
      cur.setUTCDate(cur.getUTCDate() + 1);
      continue;
    }

    const iso = cur.toISOString().slice(0, 10);
    const jYear = idx < 220 ? 1403 : 1404;
    const jMonthIdx = Math.floor((idx % 220) / 18.4) % 12;
    const jDay = ((idx % 18) + 1).toString().padStart(2, '0');
    const jDate = `${jYear}/${jMonths[jMonthIdx]}/${jDay}`;

    // Multi-regime Tehran market dynamics:
    // Days 35..65: Equity correction (-22% Export Stocks, -16% Sector ETFs, Gold rallies +4%, Akhza +2.5%)
    // Days 110..145: Broad macro shock (Gold dips -10%, Sector ETFs -18%, Export Stocks -24%, Akhza cushions +3.2%)
    // Days 180..202: Gold bubble cool-off (-9% Gold, Equities steady +2%, Akhza +1.8%)
    let rGold = 0.0019 + Math.sin(idx / 9) * 0.0045;
    const rAkhza = 0.00125; // steady ~35% annual Akhza yield
    let rSector = 0.0016 + Math.cos(idx / 8) * 0.008;
    let rStock = 0.0018 + Math.sin(idx / 7 + 0.6) * 0.011;

    if (idx >= 35 && idx <= 62) {
      rGold = 0.0014 + Math.sin(idx / 5) * 0.002;
      rSector = -0.0075 + Math.sin(idx / 3) * 0.004;
      rStock = -0.0105 + Math.cos(idx / 3) * 0.005;
    } else if (idx >= 112 && idx <= 142) {
      rGold = -0.0042 + Math.sin(idx / 4) * 0.003;
      rSector = -0.0082 + Math.cos(idx / 4) * 0.004;
      rStock = -0.0112 + Math.sin(idx / 3) * 0.005;
    } else if (idx >= 182 && idx <= 200) {
      rGold = -0.0056 + Math.sin(idx / 4) * 0.002;
      rSector = 0.0025;
      rStock = 0.0022;
    } else if (idx > 62 && idx < 95) {
      rGold = 0.0028;
      rSector = 0.0095;
      rStock = 0.0115;
    } else if (idx > 142 && idx < 178) {
      rGold = 0.0038;
      rSector = 0.0092;
      rStock = 0.0112;
    }

    if (idx > 0) {
      const dG = goldVal * rGold;
      const dA = akhzaVal * rAkhza;
      const dS = sectorVal * rSector;
      const dE = stockVal * rStock;
      goldVal += dG;
      akhzaVal += dA;
      sectorVal += dS;
      stockVal += dE;
      cumPnl.bullionGold += dG;
      cumPnl.akhza += dA;
      cumPnl.sectorEtfs += dS;
      cumPnl.exportStocks += dE;
    }

    const totalEq = goldVal + akhzaVal + sectorVal + stockVal;
    if (totalEq > peakEq) peakEq = totalEq;
    const ddPct = ((peakEq - totalEq) / peakEq) * 100;

    equityCurve.push({
      date: iso,
      jDate,
      totalEquity: Math.round(totalEq),
      realEquity: Math.round(totalEq / (1 + (idx / totalDays) * 0.35)),
      goldBenchmark: Math.round(baseEquity * (goldVal / (baseEquity * 0.58))),
      realGoldBenchmark: Math.round(baseEquity * (goldVal / (baseEquity * 0.58))),
      drawdownPct: round2(ddPct),
      freeCash: Math.round(akhzaVal),
      lockedReserve: 0,
      safeSkimVault: 0,
      goldShield: Math.round(goldVal),
      cpiIndex: round2(100 * (1 + (idx / totalDays) * 0.35)),
      bucketValues: {
        bullionGold: Math.round(goldVal),
        akhza: Math.round(akhzaVal),
        sectorEtfs: Math.round(sectorVal),
        exportStocks: Math.round(stockVal),
        other: 0,
      },
      bucketCumPnl: {
        bullionGold: Math.round(cumPnl.bullionGold),
        akhza: Math.round(cumPnl.akhza),
        sectorEtfs: Math.round(cumPnl.sectorEtfs),
        exportStocks: Math.round(cumPnl.exportStocks),
        other: 0,
      },
    });

    cur.setUTCDate(cur.getUTCDate() + 1);
    idx++;
  }

  const previewResult = {
    blocked: false,
    goldBenchmarkSymbol: 'عیار (پیش‌نمایش)',
    overlapStartDate: equityCurve[0].date,
    overlapStartJDate: equityCurve[0].jDate,
    overlapEndDate: equityCurve[equityCurve.length - 1].date,
    overlapEndJDate: equityCurve[equityCurve.length - 1].jDate,
    auditRows: [],
    cagrPct: 48.2,
    realCagrPct: 11.4,
    goldCagrPct: 44.0,
    realGoldCagrPct: 8.2,
    winRatePct: 68.5,
    maxDdPct: Math.max(...equityCurve.map((p) => p.drawdownPct)),
    goldMaxDdPct: 10.5,
    sharpeRatio: 1.42,
    totalTrades: 24,
    finalEquity: equityCurve[equityCurve.length - 1].totalEquity,
    finalRealEquity: equityCurve[equityCurve.length - 1].realEquity,
    finalGoldBenchmark: equityCurve[equityCurve.length - 1].goldBenchmark,
    totalPensionPaid: 0,
    killSwitchTriggeredCount: 0,
    equityCurve,
    pnlAttribution: [],
    yearlyPerformance: [],
    trades: [],
    sensitivity: [],
    finalVault: {} as BacktestResult['finalVault'],
  } as unknown as BacktestResult;

  return computePortfolioDrawdownAttribution(previewResult, { isPreviewData: true });
}
