import { IndicatorSnapshot, MacroBar, SanitizedBar } from './types';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function computeBubbleRemovedGold(goldBars: SanitizedBar[]): number[] {
  // 5-day causal median/SMA smoothing to strip short-term speculative gold bubble spikes
  const out: number[] = new Array(goldBars.length).fill(0);
  for (let i = 0; i < goldBars.length; i++) {
    const start = Math.max(0, i - 4);
    let sum = 0;
    let count = 0;
    for (let j = start; j <= i; j++) {
      sum += goldBars[j].adjFinal;
      count++;
    }
    out[i] = count > 0 ? sum / count : goldBars[i].adjFinal;
  }
  return out;
}

function rollingPercentileRank(series: number[], idx: number, window: number): number {
  const start = Math.max(0, idx - window + 1);
  const current = series[idx];
  if (!Number.isFinite(current) || idx - start < 10) return 0.5;
  let lessOrEqual = 0;
  const count = idx - start + 1;
  for (let i = start; i <= idx; i++) {
    if (series[i] <= current) lessOrEqual++;
  }
  return lessOrEqual / count;
}

function rollingQuantileValue(
  series: number[],
  idx: number,
  window: number,
  quantile: number
): number {
  const start = Math.max(0, idx - window + 1);
  const current = series[idx];
  if (!Number.isFinite(current) || idx - start < 9) return current || 1;
  const slice = series.slice(start, idx + 1).sort((a, b) => a - b);
  const pos = Math.min(slice.length - 1, Math.max(0, Math.floor((slice.length - 1) * quantile)));
  return slice[pos];
}

function pearsonCorrelation(x: number[], y: number[]): number {
  const n = Math.min(x.length, y.length);
  if (n < 5) return 0;
  let sx = 0,
    sy = 0,
    sxx = 0,
    syy = 0,
    sxy = 0;
  for (let i = 0; i < n; i++) {
    sx += x[i];
    sy += y[i];
    sxx += x[i] * x[i];
    syy += y[i] * y[i];
    sxy += x[i] * y[i];
  }
  const num = n * sxy - sx * sy;
  const den = Math.sqrt(Math.max(0, (n * sxx - sx * sx) * (n * syy - sy * sy)));
  return den > 1e-12 ? clamp(num / den, -1, 1) : 0;
}

function rankArray(arr: number[]): number[] {
  const indexed = arr.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const ranks = new Array(arr.length);
  for (let i = 0; i < indexed.length; i++) {
    ranks[indexed[i].i] = i + 1;
  }
  return ranks;
}

function spearmanCorrelation(x: number[], y: number[]): number {
  if (x.length < 5 || y.length < 5) return 0;
  return pearsonCorrelation(rankArray(x), rankArray(y));
}

function partialCorrControlZ(x: number[], y: number[], z: number[]): number {
  const rxy = pearsonCorrelation(x, y);
  const rxz = pearsonCorrelation(x, z);
  const ryz = pearsonCorrelation(y, z);
  const den = Math.sqrt(Math.max(1e-9, (1 - rxz * rxz) * (1 - ryz * ryz)));
  return clamp((rxy - rxz * ryz) / den, -1, 1);
}

/**
 * Computes strictly causal Point-in-Time IndicatorSnapshots for a symbol aligned to master dates.
 * No future index (> t) is ever accessed.
 */
export function computeCausalIndicators(
  symbol: string,
  industry: string,
  baseVolume: number,
  symbolBarsByDate: Map<string, SanitizedBar>,
  goldBarsByDate: Map<string, SanitizedBar>,
  goldSmoothedByDate: Map<string, number>,
  macroByDate: Map<string, MacroBar>,
  masterDates: string[],
  macroAvailability: { fx: boolean; gas: boolean; crack: boolean } = {
    fx: false,
    gas: false,
    crack: false,
  }
): Map<string, IndicatorSnapshot> {
  const snapshots = new Map<string, IndicatorSnapshot>();

  const priceInGoldHistory: number[] = [];
  const rawGoldRatioHistory: number[] = [];
  const assetReturns: number[] = [];
  const fxReturns: number[] = [];
  const goldReturns: number[] = [];
  const recentBars: SanitizedBar[] = [];

  // Historical seasonal buckets: Map<jalaliMonth, Map<jalaliYear, number[]>>
  const seasonalReturnsByMonth = new Map<number, Map<number, number[]>>();

  let prevAdjFinal = 0;
  let prevFx = 0;
  let prevGold = 0;
  let hawkesLambda = 0.1;
  let ewmaVar = 0.0004;
  let iofiEma = 0;
  const adjFinalHistory: number[] = [];

  for (let t = 0; t < masterDates.length; t++) {
    const date = masterDates[t];
    const bar = symbolBarsByDate.get(date);
    const goldSmoothed = goldSmoothedByDate.get(date) ?? goldBarsByDate.get(date)?.adjFinal ?? 1;
    const macro = macroByDate.get(date);

    if (!bar) {
      continue;
    }

    const idx = recentBars.length;
    recentBars.push(bar);

    const goldRaw = goldBarsByDate.get(date)?.adjFinal ?? goldSmoothed;
    const ratioToGold = goldSmoothed > 0 ? bar.adjFinal / goldSmoothed : 1;
    const rawGoldRatio = goldRaw > 0 ? bar.adjFinal / goldRaw : ratioToGold;
    priceInGoldHistory.push(ratioToGold);
    rawGoldRatioHistory.push(rawGoldRatio);

    const ret = prevAdjFinal > 0 ? bar.adjFinal / prevAdjFinal - 1 : 0;
    const fxRet =
      macroAvailability.fx && macro && macro.usdFxRate > 0 && prevFx > 0
        ? macro.usdFxRate / prevFx - 1
        : 0;
    const gRet = prevGold > 0 ? goldSmoothed / prevGold - 1 : 0;

    assetReturns.push(ret);
    fxReturns.push(fxRet);
    goldReturns.push(gRet);

    prevAdjFinal = bar.adjFinal;
    adjFinalHistory.push(bar.adjFinal);
    const peakStart = Math.max(0, adjFinalHistory.length - 500);
    let rollingPeak = bar.adjFinal;
    for (let k = peakStart; k < adjFinalHistory.length; k++) {
      if (adjFinalHistory[k] > rollingPeak) rollingPeak = adjFinalHistory[k];
    }
    const drawdownFromPeak = rollingPeak > 0 ? bar.adjFinal / rollingPeak - 1 : 0;
    const goldRatioPeakStart = Math.max(0, rawGoldRatioHistory.length - 500);
    let rollingGoldRatioPeak = rawGoldRatio;
    for (let k = goldRatioPeakStart; k < rawGoldRatioHistory.length; k++) {
      if (rawGoldRatioHistory[k] > rollingGoldRatioPeak) {
        rollingGoldRatioPeak = rawGoldRatioHistory[k];
      }
    }
    const goldRatioDrawdownFromPeak =
      rollingGoldRatioPeak > 0 ? rawGoldRatio / rollingGoldRatioPeak - 1 : 0;
    if (macro && macro.usdFxRate > 0) prevFx = macro.usdFxRate;
    prevGold = goldSmoothed;

    // 1. Gold Caliper Percentiles (250 / 500 / 1400 rolling) + causal 80th percentile Gold channel ceiling
    const p250 = rollingPercentileRank(priceInGoldHistory, idx, 250);
    const p500 = rollingPercentileRank(priceInGoldHistory, idx, 500);
    const p1400 = rollingPercentileRank(priceInGoldHistory, idx, 1400);
    const goldCompositePct = 0.5 * p250 + 0.3 * p500 + 0.2 * p1400;
    const goldChannelCeilingRatio = rollingQuantileValue(priceInGoldHistory, idx, 250, 0.8);
    const expectedProfitToGoldCeiling =
      ratioToGold > 0 ? Math.max(0, goldChannelCeilingRatio / ratioToGold - 1) : 0;

    // 1b. Causal Rolling R_t = AdjFinal(Asset)/AdjFinal(Gold) SMA_5, SMA_10, SMA_20, SMA_250 & Z_250 (min_periods=60)
    const rLen = rawGoldRatioHistory.length;
    let sumR5 = 0;
    const c5 = Math.min(5, rLen);
    for (let k = rLen - c5; k < rLen; k++) sumR5 += rawGoldRatioHistory[k];
    const goldRatioSma5 = c5 > 0 ? sumR5 / c5 : rawGoldRatio;

    let sumR10 = 0;
    const c10 = Math.min(10, rLen);
    for (let k = rLen - c10; k < rLen; k++) sumR10 += rawGoldRatioHistory[k];
    const goldRatioSma10 = c10 > 0 ? sumR10 / c10 : rawGoldRatio;

    let sumR20 = 0;
    const c20 = Math.min(20, rLen);
    for (let k = rLen - c20; k < rLen; k++) sumR20 += rawGoldRatioHistory[k];
    const goldRatioSma20 = c20 > 0 ? sumR20 / c20 : rawGoldRatio;

    const c250 = Math.min(250, rLen);
    let sumR250 = 0;
    for (let k = rLen - c250; k < rLen; k++) sumR250 += rawGoldRatioHistory[k];
    const goldRatioSma250 = c250 > 0 ? sumR250 / c250 : rawGoldRatio;

    let goldRatioZ250 = 0;
    const goldRatioZValid = rLen >= 60;
    if (goldRatioZValid) {
      let sqSum = 0;
      for (let k = rLen - c250; k < rLen; k++) {
        const diff = rawGoldRatioHistory[k] - goldRatioSma250;
        sqSum += diff * diff;
      }
      const std250 = Math.sqrt(sqSum / Math.max(1, c250 - 1));
      if (std250 > 1e-9) {
        goldRatioZ250 = (rawGoldRatio - goldRatioSma250) / std250;
      }
    }

    // 2. VWMA 10 & 20 and ADV 5 & 20
    let num10 = 0,
      den10 = 0,
      num20 = 0,
      den20 = 0,
      volSum5 = 0,
      volSum20 = 0;
    for (let k = Math.max(0, idx - 19); k <= idx; k++) {
      const b = recentBars[k];
      const w = Math.max(b.volume, 1);
      num20 += b.adjFinal * w;
      den20 += w;
      volSum20 += b.volume;
      if (k >= idx - 9) {
        num10 += b.adjFinal * w;
        den10 += w;
      }
      if (k >= idx - 4) {
        volSum5 += b.volume;
      }
    }
    const vwma10 = den10 > 0 ? num10 / den10 : bar.adjFinal;
    const vwma20 = den20 > 0 ? num20 / den20 : bar.adjFinal;
    const adv20 = volSum20 / Math.min(20, idx + 1);
    const adv5 = volSum5 / Math.min(5, idx + 1);
    const apathyRatio = adv20 > 0 ? adv5 / adv20 : 1.0;

    // 3. Microstructure: alpha_t, closingGap, OBI_5Tick, Hawkes, HiddenVol, Avellaneda-Stoikov
    const alphaT = baseVolume > 0 ? Math.min(1, bar.volume / baseVolume) : 1;
    const closingGap = bar.close > 0 ? (bar.final - bar.close) / bar.close : 0;
    const range = bar.high - bar.low;
    const obi5Tick =
      range > 0
        ? clamp(((bar.close - bar.low) / range) * 2 - 1, -1, 1) * alphaT
        : bar.close >= bar.open
        ? 0.4 * alphaT
        : -0.4 * alphaT;

    // Causal EWMA variance + hidden volatility during lock queues
    const parkinsonVar =
      range > 0 && bar.low > 0
        ? Math.pow(Math.log(bar.high / bar.low), 2) / (4 * Math.log(2))
        : ret * ret;
    const realizedVar = bar.isLockedQueue ? ewmaVar * 1.35 : Math.max(parkinsonVar, ret * ret);
    ewmaVar = 0.94 * ewmaVar + 0.06 * realizedVar;
    const hiddenVol = Math.sqrt(ewmaVar * 252);

    // Causal Hawkes intensity
    const shock = Math.abs(ret) > 2 * Math.sqrt(Math.max(1e-6, ewmaVar)) ? 1 : 0;
    hawkesLambda = 0.08 + Math.exp(-0.35) * (hawkesLambda - 0.08 + 0.45 * shock);

    // Avellaneda-Stoikov reservation price
    const gamma = 0.12;
    const inventorySkew = 0.5 - obi5Tick * 0.5;
    const asReservationPrice = bar.adjFinal * (1 - inventorySkew * gamma * ewmaVar * 5);

    // 4. IOFI Radar
    const totalOwnVol =
      bar.retailBuyVol + bar.instBuyVol + bar.retailSellVol + bar.instSellVol;
    const rawIofi =
      totalOwnVol > 0 ? (bar.instBuyVol - bar.instSellVol) / totalOwnVol : 0;
    iofiEma = 0.55 * rawIofi + 0.45 * iofiEma;

    // 5. 4-Correlation Suite (uses real FX if available, else Gold return benchmark)
    const win = Math.min(60, assetReturns.length);
    let optimalLagDays = 10;
    let bestLagCorr = -1;
    let partialCorrExGold = 0;
    let spearmanCorr = 0;
    let pearsonCorr = 0;

    if (win >= 30) {
      const ySlice = assetReturns.slice(-win);
      const xSlice = macroAvailability.fx ? fxReturns.slice(-win) : goldReturns.slice(-win);
      const zSlice = goldReturns.slice(-win);

      pearsonCorr = pearsonCorrelation(xSlice, ySlice);
      spearmanCorr = spearmanCorrelation(xSlice, ySlice);
      partialCorrExGold = macroAvailability.fx
        ? partialCorrControlZ(xSlice, ySlice, zSlice)
        : 0;

      for (let lag = 8; lag <= 22; lag += 2) {
        if (assetReturns.length > win + lag) {
          const driver = macroAvailability.fx ? fxReturns : goldReturns;
          const xLagged = driver.slice(
            assetReturns.length - win - lag,
            assetReturns.length - lag
          );
          const c = pearsonCorrelation(xLagged, ySlice);
          if (c > bestLagCorr) {
            bestLagCorr = c;
            optimalLagDays = lag;
          }
        }
      }
    }

    // 6. Seasonal Heatmap (strictly prior years only, >= 3 years history)
    let seasonalMultiplier = 1.0;
    const jParts = (bar.jDate || '').split('-');
    if (jParts.length === 3) {
      const jYear = Number(jParts[0]);
      const jMonth = Number(jParts[1]);
      if (jYear > 1300 && jMonth >= 1 && jMonth <= 12) {
        const monthMap = seasonalReturnsByMonth.get(jMonth);
        if (monthMap) {
          const priorYears = Array.from(monthMap.keys()).filter((y) => y < jYear);
          if (priorYears.length >= 3) {
            let avgPriorRet = 0;
            for (const py of priorYears) {
              const arr = monthMap.get(py)!;
              const sumR = arr.reduce((a, b) => a + b, 0);
              avgPriorRet += sumR;
            }
            avgPriorRet /= priorYears.length;
            if (avgPriorRet > 0.03) seasonalMultiplier = 1.25;
            else if (avgPriorRet < -0.02) seasonalMultiplier = 0.55;
          }
        }
        if (!seasonalReturnsByMonth.has(jMonth)) {
          seasonalReturnsByMonth.set(jMonth, new Map());
        }
        const mMap = seasonalReturnsByMonth.get(jMonth)!;
        if (!mMap.has(jYear)) mMap.set(jYear, []);
        mMap.get(jYear)!.push(ret);
      }
    }

    // 7. Macro 3-Phase Filter (strictly only when real macro CSV series exist; otherwise neutral 1.0)
    let macroScore = 1.0;
    if (macro) {
      if (industry === 'PETROCHEM' && macroAvailability.gas && macro.gasFeedstockUsd > 0) {
        macroScore = macro.gasFeedstockUsd <= 0.14 ? 1.15 : macro.gasFeedstockUsd >= 0.19 ? 0.65 : 0.95;
      } else if (industry === 'REFINING' && macroAvailability.crack && macro.crackSpreadUsd > 0) {
        macroScore = macro.crackSpreadUsd >= 18 ? 1.15 : macro.crackSpreadUsd <= 11 ? 0.65 : 0.95;
      } else if (macroAvailability.fx && macro.usdFxRate > 0) {
        macroScore = fxRet >= -0.005 ? 1.05 : 0.85;
      }
    }

    snapshots.set(date, {
      date,
      jDate: bar.jDate,
      goldValuePct250: p250,
      goldValuePct500: p500,
      goldValuePct1400: p1400,
      goldCompositePct,
      vwma10,
      vwma20,
      adv20,
      alphaT,
      closingGap,
      obi5Tick,
      hawkesIntensity: hawkesLambda,
      hiddenVol,
      asReservationPrice,
      iofi: iofiEma,
      apathyRatio,
      optimalLagDays,
      partialCorrExGold,
      spearmanCorr,
      pearsonCorr,
      seasonalMultiplier,
      macroScore,
      goldRatio: rawGoldRatio,
      goldRatioSma5,
      goldRatioSma10,
      goldRatioSma20,
      goldRatioSma250,
      goldRatioZ250,
      goldRatioZValid,
      goldChannelCeilingRatio,
      expectedProfitToGoldCeiling,
      drawdownFromPeak,
      goldRatioDrawdownFromPeak,
    });
  }

  return snapshots;
}
