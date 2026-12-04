'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import {
  Activity,
  Calculator,
  Clock,
  Scale,
  ShieldAlert,
  Table2,
} from 'lucide-react';
import {
  CadenceSimulationPoint,
  computeEtfNavBubble,
  computeGoldIntrinsicBubble,
  computeLeveragedEtfBubble,
  computeStockValuationBubble,
  evaluateBubbleCadenceProfitability,
  getDefaultBubbleProfileForCategory,
  TEHRAN_BUBBLE_CADENCE_MATRIX,
} from '@/lib/quant/bubbleMath';
import { resolveAssetSpec } from '@/lib/quant/registry';
import { TsetmcTickerQuote } from '@/lib/quant/tsetmcService';

export interface SymbolBubbleMathLabProps {
  liveQuotes?: TsetmcTickerQuote[];
}

type LabTab = 'CADENCE' | 'CALCULATOR' | 'LIVE_TABLE';
type CalcMode = 'ETF_NAV' | 'GOLD_TWO_LAYER' | 'LEVERAGED' | 'EXPORT_STOCK';

interface CadencePreset {
  id: string;
  labelFa: string;
  halfLifeDays: number;
  bubbleStdPct: number;
  roundTripCostPct: number;
}

const CADENCE_PRESETS: readonly CadencePreset[] = [
  {
    id: 'gold_etf',
    labelFa: 'صندوق طلا (NAV)',
    halfLifeDays: 4,
    bubbleStdPct: 2.8,
    roundTripCostPct: 0.48,
  },
  {
    id: 'lev_etf',
    labelFa: 'صندوق اهرمی (اهرم)',
    halfLifeDays: 3,
    bubbleStdPct: 4.8,
    roundTripCostPct: 0.75,
  },
  {
    id: 'sector_etf',
    labelFa: 'صندوق بخشی (پالایش)',
    halfLifeDays: 6,
    bubbleStdPct: 3.2,
    roundTripCostPct: 0.75,
  },
  {
    id: 'export_stock',
    labelFa: 'تک‌سهم صادراتی (فملی)',
    halfLifeDays: 42,
    bubbleStdPct: 6.5,
    roundTripCostPct: 1.25,
  },
] as const;

function fmtSignedPct(v: number, decimals = 2): string {
  if (!Number.isFinite(v)) return '—';
  const sign = v > 0 ? '+' : '';
  return `${sign}${v.toFixed(decimals)}%`;
}

function fmtToman(v: number): string {
  if (!Number.isFinite(v)) return '—';
  return Math.round(v).toLocaleString('en-US');
}

export default function SymbolBubbleMathLab({
  liveQuotes = [],
}: SymbolBubbleMathLabProps) {
  const [activeTab, setActiveTab] = useState<LabTab>('CADENCE');
  const [calcMode, setCalcMode] = useState<CalcMode>('GOLD_TWO_LAYER');

  // Cadence simulator controls (Daily vs Monthly proof)
  const [selectedPresetId, setSelectedPresetId] = useState<string>('gold_etf');
  const [halfLifeDays, setHalfLifeDays] = useState<number>(4);
  const [bubbleStdPct, setBubbleStdPct] = useState<number>(2.8);
  const [roundTripCostPct, setRoundTripCostPct] = useState<number>(0.48);

  // Calculator states
  const [etfLastPx, setEtfLastPx] = useState<number>(52_400);
  const [etfFinalPx, setEtfFinalPx] = useState<number>(51_200);
  const [etfNav, setEtfNav] = useState<number>(50_000);
  const [etfCostPct, setEtfCostPct] = useState<number>(0.48);

  const [goldOunceUsd, setGoldOunceUsd] = useState<number>(2_680);
  const [goldUsdToman, setGoldUsdToman] = useState<number>(72_000);
  const [emamiMktToman, setEmamiMktToman] = useState<number>(54_500_000);
  const [goldEtfLast, setGoldEtfLast] = useState<number>(51_400);
  const [goldEtfNav, setGoldEtfNav] = useState<number>(50_000);
  const [goldCoinWeightPct, setGoldCoinWeightPct] = useState<number>(15);

  const [levPrefPx, setLevPrefPx] = useState<number>(2_640);
  const [levPrefNav, setLevPrefNav] = useState<number>(2_500);
  const [levNormCapB, setLevNormCapB] = useState<number>(15_000);
  const [levPrefCapB, setLevPrefCapB] = useState<number>(10_000);
  const [levVolPct, setLevVolPct] = useState<number>(38);

  const [stkPrice, setStkPrice] = useState<number>(620);
  const [stkEps, setStkEps] = useState<number>(125);
  const [stkHistPe, setStkHistPe] = useState<number>(6.2);
  const [stkUsdToman, setStkUsdToman] = useState<number>(72_000);
  const [stkSma90Usd, setStkSma90Usd] = useState<number>(0.0102);

  // D3 chart refs & responsive width
  const chartWrapRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [chartWidth, setChartWidth] = useState<number>(840);

  useEffect(() => {
    const el = chartWrapRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const w = Math.max(320, Math.floor(el.getBoundingClientRect().width));
      setChartWidth((prev) => (Math.abs(prev - w) >= 4 ? w : prev));
    };
    measure();
    const ro = new ResizeObserver(() => measure());
    ro.observe(el);
    return () => ro.disconnect();
  }, [activeTab]);

  const cadenceReport = useMemo(
    () =>
      evaluateBubbleCadenceProfitability({
        halfLifeDays,
        bubbleStdPct,
        roundTripCostPct,
        sessions: 240,
      }),
    [halfLifeDays, bubbleStdPct, roundTripCostPct]
  );

  // Calculator outputs
  const etfCalcResult = useMemo(
    () =>
      computeEtfNavBubble({
        symbol: 'ETF نمونه',
        lastPriceToman: etfLastPx,
        finalPriceToman: etfFinalPx,
        redemptionNavToman: etfNav,
        roundTripCostPct: etfCostPct,
      }),
    [etfLastPx, etfFinalPx, etfNav, etfCostPct]
  );

  const goldCalcResult = useMemo(
    () =>
      computeGoldIntrinsicBubble({
        ounceUsd: goldOunceUsd,
        usdFreeToman: goldUsdToman,
        emamiCoinMarketToman: emamiMktToman,
        etfLastPriceToman: goldEtfLast,
        etfNavToman: goldEtfNav,
        coinWeightInFund: goldCoinWeightPct / 100,
      }),
    [
      goldOunceUsd,
      goldUsdToman,
      emamiMktToman,
      goldEtfLast,
      goldEtfNav,
      goldCoinWeightPct,
    ]
  );

  const levCalcResult = useMemo(
    () =>
      computeLeveragedEtfBubble({
        symbol: 'اهرم',
        preferredPriceToman: levPrefPx,
        preferredNavToman: levPrefNav,
        normalUnitsCapitalB: levNormCapB,
        preferredUnitsCapitalB: levPrefCapB,
        underlyingAnnualVolPct: levVolPct,
      }),
    [levPrefPx, levPrefNav, levNormCapB, levPrefCapB, levVolPct]
  );

  const stockCalcResult = useMemo(
    () =>
      computeStockValuationBubble({
        symbol: 'فملی',
        currentPriceToman: stkPrice,
        forwardEpsToman: stkEps,
        historicalMedianPe: stkHistPe,
        usdFreeToman: stkUsdToman,
        sma90UsdPrice: stkSma90Usd,
      }),
    [stkPrice, stkEps, stkHistPe, stkUsdToman, stkSma90Usd]
  );

  // Live TSETMC symbol bubble rows
  const liveBubbleRows = useMemo(() => {
    return liveQuotes
      .filter((q) => q.lastPriceToman > 0)
      .map((q) => {
        const spec = resolveAssetSpec(q.symbol);
        const profile = getDefaultBubbleProfileForCategory(spec?.category);
        const navToman = q.navRial && q.navRial > 0 ? q.navRial / 10 : 0;
        const finalToman = q.finalPriceToman > 0 ? q.finalPriceToman : q.lastPriceToman;
        const evalRes =
          navToman > 0
            ? computeEtfNavBubble({
                symbol: q.symbol,
                lastPriceToman: q.lastPriceToman,
                finalPriceToman: finalToman,
                redemptionNavToman: navToman,
                roundTripCostPct: profile.roundTripCostPct,
              })
            : null;
        return {
          symbol: q.symbol,
          nameFa: q.nameFa,
          lastPriceToman: q.lastPriceToman,
          navToman: navToman > 0 ? Math.round(navToman) : null,
          evalRes,
          cadenceFa: profile.cadenceFa,
          roundTripCostPct: profile.roundTripCostPct,
        };
      })
      .sort((a, b) => {
        const hasA = a.evalRes ? 1 : 0;
        const hasB = b.evalRes ? 1 : 0;
        if (hasA !== hasB) return hasB - hasA;
        return (
          Math.abs(b.evalRes?.lastNavBubblePct ?? 0) -
          Math.abs(a.evalRes?.lastNavBubblePct ?? 0)
        );
      });
  }, [liveQuotes]);

  // D3.js Cumulative Net Alpha Chart (Daily Hybrid vs Monthly vs Naive Daily)
  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl || activeTab !== 'CADENCE' || cadenceReport.series.length < 2) return;

    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();

    const width = chartWidth;
    const height = 276;
    const margin = { top: 20, right: 36, bottom: 32, left: 56 };
    const innerW = Math.max(120, width - margin.left - margin.right);
    const innerH = height - margin.top - margin.bottom;

    svg
      .attr('dir', 'ltr')
      .style('direction', 'ltr')
      .attr('viewBox', `0 0 ${width} ${height}`)
      .attr('width', width)
      .attr('height', height);

    const g = svg
      .append('g')
      .attr('transform', `translate(${margin.left},${margin.top})`);

    const data = cadenceReport.series;
    const xScale = d3
      .scaleLinear()
      .domain([1, data[data.length - 1].day])
      .range([0, innerW]);

    let yMin = 0;
    let yMax = 2;
    for (const d of data) {
      yMin = Math.min(yMin, d.dailyHybridCumPct, d.dailyRawCumPct, d.monthlyCumPct);
      yMax = Math.max(yMax, d.dailyHybridCumPct, d.dailyRawCumPct, d.monthlyCumPct);
    }
    const pad = Math.max(1.2, (yMax - yMin) * 0.14);
    const yScale = d3
      .scaleLinear()
      .domain([yMin - pad, yMax + pad])
      .nice(5)
      .range([innerH, 0]);

    // Gridlines
    g.append('g')
      .selectAll('line')
      .data(yScale.ticks(5))
      .join('line')
      .attr('x1', 0)
      .attr('x2', innerW)
      .attr('y1', (d) => yScale(d))
      .attr('y2', (d) => yScale(d))
      .attr('stroke', (d) => (d === 0 ? '#475569' : '#E2E8F0'))
      .attr('stroke-width', (d) => (d === 0 ? 1.25 : 1))
      .attr('stroke-dasharray', (d) => (d === 0 ? 'none' : '3,3'));

    // Subtle vertical month boundaries (every 21 trading sessions)
    const monthMarks: number[] = [];
    for (let m = 21; m < data.length; m += 21) monthMarks.push(m);
    g.append('g')
      .selectAll('line.month-tick')
      .data(monthMarks)
      .join('line')
      .attr('class', 'month-tick')
      .attr('x1', (d) => xScale(d))
      .attr('x2', (d) => xScale(d))
      .attr('y1', 0)
      .attr('y2', innerH)
      .attr('stroke', '#F1F5F9')
      .attr('stroke-width', 1);

    const lineSpecs: Array<{
      key: 'dailyHybridCumPct' | 'monthlyCumPct' | 'dailyRawCumPct';
      color: string;
      width: number;
      dash?: string;
    }> = [
      { key: 'dailyRawCumPct', color: '#E11D48', width: 1.75, dash: '4,3' },
      { key: 'monthlyCumPct', color: '#D97706', width: 2.1 },
      { key: 'dailyHybridCumPct', color: '#0F766E', width: 2.6 },
    ];

    for (const spec of lineSpecs) {
      const lineGen = d3
        .line<CadenceSimulationPoint>()
        .x((d) => xScale(d.day))
        .y((d) => yScale(d[spec.key]))
        .curve(d3.curveMonotoneX);

      g.append('path')
        .datum(data)
        .attr('class', `cadence-line-${spec.key}`)
        .attr('fill', 'none')
        .attr('stroke', spec.color)
        .attr('stroke-width', spec.width)
        .attr('stroke-dasharray', spec.dash ?? 'none')
        .attr('d', lineGen);

      const lastPt = data[data.length - 1];
      g.append('circle')
        .attr('cx', xScale(lastPt.day))
        .attr('cy', yScale(lastPt[spec.key]))
        .attr('r', 3.5)
        .attr('fill', spec.color)
        .attr('stroke', '#FFFFFF')
        .attr('stroke-width', 1.5);
    }

    // Y-axis
    const yAxis = d3
      .axisLeft(yScale)
      .ticks(5)
      .tickSize(0)
      .tickPadding(8)
      .tickFormat((d) => {
        const n = Number(d);
        if (n === 0) return '0%';
        return `${n > 0 ? '+' : ''}${n.toFixed(0)}%`;
      });
    const yAxisG = g.append('g').call(yAxis);
    yAxisG.select('.domain').remove();
    yAxisG
      .selectAll('text')
      .attr('fill', '#64748B')
      .attr('font-size', 11)
      .attr('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace');

    // X-axis (Trading Days / Months)
    const xAxis = d3
      .axisBottom(xScale)
      .tickValues([1, 42, 84, 126, 168, 210, 240])
      .tickSize(4)
      .tickPadding(8)
      .tickFormat((d) => {
        const day = Number(d);
        if (day <= 1) return 'M0';
        return `M${Math.round(day / 21)}`;
      });
    const xAxisG = g
      .append('g')
      .attr('transform', `translate(0,${innerH})`)
      .call(xAxis);
    xAxisG.select('.domain').attr('stroke', '#CBD5E1');
    xAxisG.selectAll('.tick line').attr('stroke', '#CBD5E1');
    xAxisG
      .selectAll('text')
      .attr('fill', '#64748B')
      .attr('font-size', 11)
      .attr('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace');
  }, [cadenceReport, activeTab, chartWidth]);

  const applyPreset = (preset: CadencePreset) => {
    setSelectedPresetId(preset.id);
    setHalfLifeDays(preset.halfLifeDays);
    setBubbleStdPct(preset.bubbleStdPct);
    setRoundTripCostPct(preset.roundTripCostPct);
  };

  return (
    <section
      aria-label="ریاضیات حباب نمادها و مقایسه سودآوری حباب روزانه در برابر ماهانه"
      data-testid="symbol-bubble-math-lab"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden"
    >
      {/* Header + 3 Tabs */}
      <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <Scale className="w-4 h-4 text-teal-700 shrink-0" />
            <span className="font-semibold text-teal-800">
              آزمایشگاه ریاضیات حباب نمادها (NAV · طلا/سکه · اهرمی · تک‌سهم)
            </span>
            <span aria-hidden="true">·</span>
            <span>مدل بازگشت به میانگین Ornstein-Uhlenbeck</span>
          </div>
          <h2 className="text-sm sm:text-base font-bold text-slate-900 tracking-tight">
            ریاضیات حباب نمادها — آیا برای سود بیشتر حباب روزانه لازم است یا ماهانه؟
          </h2>
          <p className="text-xs text-slate-500">
            پاسخ عددی بر اساس نیمه‌عمر بازگشت حباب (Half-Life) و هزینه کارمزد: برای صندوق‌های ETF رصد روزانه با فیلتر آستانه سودآورترین روش است، ولی برای تک‌سهم‌ها و حباب ساختاری سکه پایش ماهانه برتری دارد.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="بخش‌های آزمایشگاه حباب"
          className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg shrink-0"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'CADENCE'}
            data-testid="bubble-tab-cadence"
            onClick={() => setActiveTab('CADENCE')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              activeTab === 'CADENCE'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Clock className="w-3.5 h-3.5 shrink-0" />
            <span>روزانه یا ماهانه؟ (شبیه‌ساز D3)</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'CALCULATOR'}
            data-testid="bubble-tab-calculator"
            onClick={() => setActiveTab('CALCULATOR')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              activeTab === 'CALCULATOR'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Calculator className="w-3.5 h-3.5 shrink-0" />
            <span>فرمول‌ها و ماشین‌حساب حباب</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'LIVE_TABLE'}
            data-testid="bubble-tab-live"
            onClick={() => setActiveTab('LIVE_TABLE')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              activeTab === 'LIVE_TABLE'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Table2 className="w-3.5 h-3.5 shrink-0" />
            <span>جدول زنده تابلو ({liveBubbleRows.length})</span>
          </button>
        </div>
      </div>

      {/* TAB 1: DAILY VS MONTHLY PROFITABILITY SIMULATOR + MATRIX */}
      {activeTab === 'CADENCE' && (
        <div>
          {/* Preset Selector & Sliders */}
          <div className="px-5 py-3.5 bg-slate-50/70 border-b border-slate-100 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-slate-600">
                  پیش‌تنظیم دارایی بورس تهران:
                </span>
                {CADENCE_PRESETS.map((preset) => {
                  const active = selectedPresetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      data-testid={`bubble-preset-${preset.id}`}
                      aria-pressed={active}
                      onClick={() => applyPreset(preset)}
                      className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-slate-900 border-slate-900 text-white'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {preset.labelFa}
                    </button>
                  );
                })}
              </div>

              <div className="text-xs text-slate-600">
                آستانه اقتصادی ورود:{' '}
                <strong
                  dir="ltr"
                  className="inline-block font-mono tabular-nums text-teal-800"
                >
                  ±{cadenceReport.entryThresholdPct.toFixed(2)}%
                </strong>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-1 text-xs">
              <label className="space-y-1">
                <div className="flex items-center justify-between text-slate-700">
                  <span>نیمه‌عمر بازگشت حباب (Half-Life):</span>
                  <span
                    dir="ltr"
                    className="font-mono tabular-nums font-bold text-slate-900"
                  >
                    {halfLifeDays} روز کاری
                  </span>
                </div>
                <input
                  type="range"
                  min={2}
                  max={60}
                  step={1}
                  value={halfLifeDays}
                  onChange={(e) => {
                    setSelectedPresetId('custom');
                    setHalfLifeDays(Number(e.target.value));
                  }}
                  className="w-full accent-teal-700"
                />
              </label>

              <label className="space-y-1">
                <div className="flex items-center justify-between text-slate-700">
                  <span>دامنه نوسان حباب (StdDev):</span>
                  <span
                    dir="ltr"
                    className="font-mono tabular-nums font-bold text-slate-900"
                  >
                    {bubbleStdPct.toFixed(1)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={1.0}
                  max={10.0}
                  step={0.2}
                  value={bubbleStdPct}
                  onChange={(e) => {
                    setSelectedPresetId('custom');
                    setBubbleStdPct(Number(e.target.value));
                  }}
                  className="w-full accent-teal-700"
                />
              </label>

              <label className="space-y-1">
                <div className="flex items-center justify-between text-slate-700">
                  <span>هزینه کارمزد و اسلیپیج رفت‌وبرگشت:</span>
                  <span
                    dir="ltr"
                    className="font-mono tabular-nums font-bold text-slate-900"
                  >
                    {roundTripCostPct.toFixed(2)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0.2}
                  max={2.5}
                  step={0.05}
                  value={roundTripCostPct}
                  onChange={(e) => {
                    setSelectedPresetId('custom');
                    setRoundTripCostPct(Number(e.target.value));
                  }}
                  className="w-full accent-teal-700"
                />
              </label>
            </div>
          </div>

          {/* Quantitative Verdict Strip */}
          <div
            data-testid="bubble-cadence-verdict"
            className="px-5 py-3.5 border-b border-slate-100 space-y-1"
          >
            <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm font-bold text-slate-900">
              <Activity className="w-4 h-4 text-teal-700 shrink-0" />
              <span>{cadenceReport.verdictHeadlineFa}</span>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              {cadenceReport.verdictDetailFa}
            </p>
          </div>

          {/* D3.js Cumulative Net Alpha Chart */}
          <div ref={chartWrapRef} className="px-5 pt-4 pb-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-700">
                منحنی آلفای خالص تجمعی پس از کارمزد در طول ۱ سال معاملاتی (۲۴۰ جلسه / ۱۲ ماه)
              </span>
              <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-600">
                {cadenceReport.strategies.map((st) => (
                  <span key={st.strategyId} className="inline-flex items-center gap-1.5">
                    <span
                      className="w-3 h-0.5 inline-block"
                      style={{ backgroundColor: st.color }}
                    />
                    <span>{st.labelFa}</span>
                  </span>
                ))}
              </div>
            </div>

            <div className="w-full overflow-x-auto">
              <svg
                ref={svgRef}
                data-testid="d3-bubble-cadence-svg"
                role="img"
                aria-label="نمودار مقایسه آلفای خالص حباب روزانه در برابر ماهانه"
                className="block w-full select-none"
              />
            </div>
          </div>

          {/* 3-Column Strategy Comparison Strip */}
          <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x md:divide-x-reverse divide-slate-100 border-t border-slate-100">
            {cadenceReport.strategies.map((st) => {
              const isWinner = st.strategyId === cadenceReport.winnerId;
              return (
                <div key={st.strategyId} className="p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-xs shrink-0"
                        style={{ backgroundColor: st.color }}
                      />
                      <span className="text-xs font-bold text-slate-900 truncate">
                        {st.labelFa}
                      </span>
                    </div>
                    {isWinner && (
                      <span className="text-[11px] font-bold text-teal-800 whitespace-nowrap shrink-0">
                        بهینه
                      </span>
                    )}
                  </div>

                  <div className="flex items-baseline justify-between gap-2">
                    <div>
                      <div className="text-[11px] text-slate-500">آلفای خالص سالانه</div>
                      <div
                        dir="ltr"
                        className={`text-lg font-bold font-mono tabular-nums ${
                          st.netAnnualAlphaPct > 0
                            ? 'text-teal-700'
                            : st.netAnnualAlphaPct < 0
                            ? 'text-rose-700'
                            : 'text-slate-700'
                        }`}
                      >
                        {fmtSignedPct(st.netAnnualAlphaPct, 2)}
                      </div>
                    </div>
                    <div className="text-left">
                      <div className="text-[11px] text-slate-500">هزینه کارمزد سالانه</div>
                      <div
                        dir="ltr"
                        className="text-xs font-semibold font-mono tabular-nums text-rose-700"
                      >
                        -{st.annualFeeDragPct.toFixed(2)}%
                      </div>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-600">
                    <span>
                      شکار قله‌های حباب:{' '}
                      <strong dir="ltr" className="font-mono tabular-nums text-slate-900">
                        {st.capturedExtremeSpikesPct}%
                      </strong>
                    </span>
                    <span>
                      دفعات جابه‌جایی:{' '}
                      <strong dir="ltr" className="inline-block font-mono tabular-nums text-slate-900">
                        {st.annualTradesCount}
                      </strong>{' '}
                      بار/سال
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Decision Matrix Table across all 5 Tehran Bourse Asset Classes */}
          <div className="border-t border-slate-200">
            <div className="px-5 py-3 bg-slate-50/70 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-bold text-slate-900">
                نقشه راه عملیاتی: کدام نماد را «روزانه» و کدام را «ماهانه» حساب کنیم؟
              </h3>
              <span className="text-[11px] text-slate-500">
                قانون طلایی: فرکانس محاسبه باید کوچکتر از نیمه‌عمر بازگشت حباب (Half-Life) باشد
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-4 font-semibold">طبقه دارایی</th>
                    <th className="py-2.5 px-4 font-semibold">نیمه‌عمر حباب</th>
                    <th className="py-2.5 px-4 font-semibold">فرکانس بهینه</th>
                    <th className="py-2.5 px-4 font-semibold">توجیه ریاضی و معاملاتی</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {TEHRAN_BUBBLE_CADENCE_MATRIX.map((row) => (
                    <tr key={row.assetClass} className="hover:bg-slate-50/60">
                      <td className="py-2.5 px-4 font-bold text-slate-900 whitespace-nowrap">
                        {row.labelFa}
                      </td>
                      <td className="py-2.5 px-4 text-slate-700 whitespace-nowrap">
                        {row.typicalHalfLifeFa}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <span
                          className={`font-semibold ${
                            row.recommendedCadence === 'DAILY_GATED'
                              ? 'text-teal-800'
                              : row.recommendedCadence === 'MONTHLY_STRUCTURAL'
                              ? 'text-amber-800'
                              : 'text-slate-700'
                          }`}
                        >
                          {row.cadenceFa}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-slate-600 leading-relaxed min-w-[260px]">
                        {row.whyFa}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: INTERACTIVE FORMULA & SYMBOL BUBBLE CALCULATOR */}
      {activeTab === 'CALCULATOR' && (
        <div className="p-5 space-y-5">
          {/* Sub-mode switcher */}
          <div className="flex flex-wrap items-center gap-2 pb-3 border-b border-slate-100">
            {(
              [
                { id: 'GOLD_TWO_LAYER', label: 'طلا و سکه (حباب دولایه)' },
                { id: 'ETF_NAV', label: 'صندوق ETF (NAV و Z-Score)' },
                { id: 'LEVERAGED', label: 'صندوق اهرمی (اهرم و فرسایش)' },
                { id: 'EXPORT_STOCK', label: 'تک‌سهم صادراتی (P/E + دلار)' },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                data-testid={`bubble-calc-mode-${m.id}`}
                aria-pressed={calcMode === m.id}
                onClick={() => setCalcMode(m.id)}
                className={`px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  calcMode === m.id
                    ? 'bg-teal-700 border-teal-700 text-white'
                    : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          {/* 1. Gold Two-Layer Calculator */}
          {calcMode === 'GOLD_TWO_LAYER' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-5 space-y-3 text-xs">
                <div className="grid grid-cols-2 gap-3">
                  <label className="space-y-1">
                    <span className="text-slate-600 font-medium">اونس جهانی (دلار)</span>
                    <input
                      type="number"
                      value={goldOunceUsd}
                      onChange={(e) => setGoldOunceUsd(Number(e.target.value) || 0)}
                      dir="ltr"
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-200 font-mono tabular-nums text-slate-900"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-600 font-medium">دلار آزاد (تومان)</span>
                    <input
                      type="number"
                      value={goldUsdToman}
                      onChange={(e) => setGoldUsdToman(Number(e.target.value) || 0)}
                      dir="ltr"
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-200 font-mono tabular-nums text-slate-900"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-600 font-medium">قیمت بازار سکه امامی</span>
                    <input
                      type="number"
                      value={emamiMktToman}
                      onChange={(e) => setEmamiMktToman(Number(e.target.value) || 0)}
                      dir="ltr"
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-200 font-mono tabular-nums text-slate-900"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-600 font-medium">وزن سکه در صندوق (٪)</span>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={goldCoinWeightPct}
                      onChange={(e) => setGoldCoinWeightPct(Number(e.target.value) || 0)}
                      dir="ltr"
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-200 font-mono tabular-nums text-slate-900"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-600 font-medium">آخرین قیمت ETF طلا</span>
                    <input
                      type="number"
                      value={goldEtfLast}
                      onChange={(e) => setGoldEtfLast(Number(e.target.value) || 0)}
                      dir="ltr"
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-200 font-mono tabular-nums text-slate-900"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-600 font-medium">NAV ابطال ETF طلا</span>
                    <input
                      type="number"
                      value={goldEtfNav}
                      onChange={(e) => setGoldEtfNav(Number(e.target.value) || 0)}
                      dir="ltr"
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-200 font-mono tabular-nums text-slate-900"
                    />
                  </label>
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setGoldCoinWeightPct(15)}
                    className="px-2.5 py-1 rounded-md border border-slate-200 text-slate-700 hover:bg-slate-50"
                  >
                    ساختار شمش‌محور (عیار/کهربا ≈ ۱۵٪ سکه)
                  </button>
                  <button
                    type="button"
                    onClick={() => setGoldCoinWeightPct(65)}
                    className="px-2.5 py-1 rounded-md border border-slate-200 text-slate-700 hover:bg-slate-50"
                  >
                    ساختار سکه‌محور (طلا/لوتوس ≈ ۶۵٪ سکه)
                  </button>
                </div>
              </div>

              <div className="lg:col-span-7 space-y-3 border-t lg:border-t-0 lg:border-r border-slate-100 pt-4 lg:pt-0 lg:pr-5">
                <div className="space-y-1 text-xs">
                  <div className="font-semibold text-slate-700">فرمول حباب دولایه صندوق طلا:</div>
                  <div
                    dir="ltr"
                    className="p-2.5 rounded-lg bg-slate-50 font-mono text-[11px] text-slate-800 overflow-x-auto"
                  >
                    Fair_Emami = (Ounce × USD / 31.1035) × 8.133 × 0.90 + MintFee
                    <br />
                    B_total = (1 + B_NAV) × (1 + w_coin × B_coin) − 1
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs pt-1">
                  <div>
                    <div className="text-slate-500">ارزش ذاتی گرم ۱۸ عیار</div>
                    <div dir="ltr" className="font-mono tabular-nums font-bold text-slate-900 text-sm">
                      {fmtToman(goldCalcResult.fair18kGramToman)} T
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">حباب لایه ۱ (سکه امامی)</div>
                    <div
                      dir="ltr"
                      className={`font-mono tabular-nums font-bold text-sm ${
                        goldCalcResult.underlyingCoinBubblePct > 12
                          ? 'text-rose-700'
                          : 'text-slate-900'
                      }`}
                    >
                      {fmtSignedPct(goldCalcResult.underlyingCoinBubblePct)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">حباب لایه ۲ (تابلو / NAV)</div>
                    <div
                      dir="ltr"
                      className={`font-mono tabular-nums font-bold text-sm ${
                        goldCalcResult.etfOverNavBubblePct > 1.5
                          ? 'text-amber-700'
                          : 'text-teal-700'
                      }`}
                    >
                      {fmtSignedPct(goldCalcResult.etfOverNavBubblePct)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">حباب پنهان سکه در صندوق</div>
                    <div dir="ltr" className="font-mono tabular-nums font-semibold text-slate-800">
                      {fmtSignedPct(goldCalcResult.embeddedCoinBubblePct)}
                    </div>
                  </div>
                  <div className="col-span-2">
                    <div className="text-slate-500">حباب کل تجمعی نسبت به شمش جهانی</div>
                    <div
                      dir="ltr"
                      className={`font-mono tabular-nums font-bold text-base ${
                        goldCalcResult.totalStackedBubblePct >= 12
                          ? 'text-rose-700'
                          : 'text-teal-800'
                      }`}
                    >
                      {fmtSignedPct(goldCalcResult.totalStackedBubblePct)}
                    </div>
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-100 text-xs text-slate-700">
                  <strong>تفسیر ({goldCalcResult.backingTypeFa}):</strong>{' '}
                  {goldCalcResult.riskVerdictFa}
                </div>
              </div>
            </div>
          )}

          {/* 2. ETF NAV Calculator */}
          {calcMode === 'ETF_NAV' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-5 grid grid-cols-2 gap-3 text-xs">
                <label className="space-y-1">
                  <span className="text-slate-600 font-medium">قیمت آخرین معامله (P_last)</span>
                  <input
                    type="number"
                    value={etfLastPx}
                    onChange={(e) => setEtfLastPx(Number(e.target.value) || 0)}
                    dir="ltr"
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-200 font-mono tabular-nums text-slate-900"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 font-medium">قیمت پایانی (P_final)</span>
                  <input
                    type="number"
                    value={etfFinalPx}
                    onChange={(e) => setEtfFinalPx(Number(e.target.value) || 0)}
                    dir="ltr"
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-200 font-mono tabular-nums text-slate-900"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 font-medium">NAV ابطال لحظه‌ای</span>
                  <input
                    type="number"
                    value={etfNav}
                    onChange={(e) => setEtfNav(Number(e.target.value) || 0)}
                    dir="ltr"
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-200 font-mono tabular-nums text-slate-900"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 font-medium">کارمزد رفت‌وبرگشت (٪)</span>
                  <input
                    type="number"
                    step={0.05}
                    value={etfCostPct}
                    onChange={(e) => setEtfCostPct(Number(e.target.value) || 0)}
                    dir="ltr"
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-200 font-mono tabular-nums text-slate-900"
                  />
                </label>
              </div>

              <div className="lg:col-span-7 space-y-3 border-t lg:border-t-0 lg:border-r border-slate-100 pt-4 lg:pt-0 lg:pr-5">
                <div
                  dir="ltr"
                  className="p-2.5 rounded-lg bg-slate-50 font-mono text-[11px] text-slate-800 overflow-x-auto"
                >
                  B_last = ((P_last − NAV) / NAV) × 100
                  <br />
                  Net_Edge = max(0, |B_last| − RoundTrip_Cost) · Z_score = (B_t − μ_60) / σ_60
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div>
                    <div className="text-slate-500">حباب آخرین معامله</div>
                    <div
                      dir="ltr"
                      className={`font-mono tabular-nums font-bold text-base ${
                        etfCalcResult.lastNavBubblePct > 1.5
                          ? 'text-rose-700'
                          : etfCalcResult.lastNavBubblePct < 0
                          ? 'text-teal-700'
                          : 'text-slate-900'
                      }`}
                    >
                      {fmtSignedPct(etfCalcResult.lastNavBubblePct)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">حباب قیمت پایانی</div>
                    <div dir="ltr" className="font-mono tabular-nums font-bold text-slate-800 text-sm">
                      {fmtSignedPct(etfCalcResult.finalNavBubblePct)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">شکاف لحظه‌ای تابلو</div>
                    <div dir="ltr" className="font-mono tabular-nums font-semibold text-slate-800 text-sm">
                      {fmtSignedPct(etfCalcResult.intradaySpreadPct)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">سود خالص پس از کارمزد</div>
                    <div dir="ltr" className="font-mono tabular-nums font-bold text-teal-700 text-sm">
                      {etfCalcResult.netExploitableEdgePct.toFixed(2)}%
                    </div>
                  </div>
                </div>
                <div className="pt-2 border-t border-slate-100 text-xs text-slate-700">
                  <strong>وضعیت اقتصادی:</strong> {etfCalcResult.signalLabelFa}
                </div>
              </div>
            </div>
          )}

          {/* 3. Leveraged ETF Calculator */}
          {calcMode === 'LEVERAGED' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-5 grid grid-cols-2 gap-3 text-xs">
                <label className="space-y-1">
                  <span className="text-slate-600 font-medium">قیمت واحد ممتاز</span>
                  <input
                    type="number"
                    value={levPrefPx}
                    onChange={(e) => setLevPrefPx(Number(e.target.value) || 0)}
                    dir="ltr"
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-200 font-mono tabular-nums text-slate-900"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 font-medium">NAV ابطال ممتاز</span>
                  <input
                    type="number"
                    value={levPrefNav}
                    onChange={(e) => setLevPrefNav(Number(e.target.value) || 0)}
                    dir="ltr"
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-200 font-mono tabular-nums text-slate-900"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 font-medium">ارزش واحد عادی (میلیارد)</span>
                  <input
                    type="number"
                    value={levNormCapB}
                    onChange={(e) => setLevNormCapB(Number(e.target.value) || 0)}
                    dir="ltr"
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-200 font-mono tabular-nums text-slate-900"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 font-medium">ارزش واحد ممتاز (میلیارد)</span>
                  <input
                    type="number"
                    value={levPrefCapB}
                    onChange={(e) => setLevPrefCapB(Number(e.target.value) || 0)}
                    dir="ltr"
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-200 font-mono tabular-nums text-slate-900"
                  />
                </label>
                <label className="col-span-2 space-y-1">
                  <span className="text-slate-600 font-medium">نوسان سالانه سبد پایه (σ ٪)</span>
                  <input
                    type="number"
                    value={levVolPct}
                    onChange={(e) => setLevVolPct(Number(e.target.value) || 0)}
                    dir="ltr"
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-200 font-mono tabular-nums text-slate-900"
                  />
                </label>
              </div>

              <div className="lg:col-span-7 space-y-3 border-t lg:border-t-0 lg:border-r border-slate-100 pt-4 lg:pt-0 lg:pr-5">
                <div
                  dir="ltr"
                  className="p-2.5 rounded-lg bg-slate-50 font-mono text-[11px] text-slate-800 overflow-x-auto"
                >
                  L_eff = 1 + (A_normal / A_preferred) · Vol_Drag = 0.5 × L_eff × (L_eff − 1) × σ²
                  <br />
                  B_pref = ((P_pref − NAV_pref) / NAV_pref) × 100 · Guard: B_pref ≤ +4.0%
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div>
                    <div className="text-slate-500">اهرم مؤثر</div>
                    <div dir="ltr" className="font-mono tabular-nums font-bold text-slate-900 text-base">
                      {levCalcResult.effectiveLeverage.toFixed(2)}×
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">حباب واحد ممتاز</div>
                    <div
                      dir="ltr"
                      className={`font-mono tabular-nums font-bold text-base ${
                        levCalcResult.hardGuardBlocked ? 'text-rose-700' : 'text-teal-700'
                      }`}
                    >
                      {fmtSignedPct(levCalcResult.preferredNavBubblePct)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">فرسایش نوسان سالانه</div>
                    <div dir="ltr" className="font-mono tabular-nums font-bold text-rose-700 text-sm">
                      -{levCalcResult.annualizedVolDragPct.toFixed(1)}%
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">هزینه بهره واحد عادی</div>
                    <div dir="ltr" className="font-mono tabular-nums font-semibold text-amber-800 text-sm">
                      -{levCalcResult.annualFinancingCostPct.toFixed(1)}%/yr
                    </div>
                  </div>
                </div>
                <div
                  className={`pt-2 border-t border-slate-100 text-xs flex items-start gap-2 ${
                    levCalcResult.hardGuardBlocked ? 'text-rose-800 font-semibold' : 'text-slate-700'
                  }`}
                >
                  {levCalcResult.hardGuardBlocked && (
                    <ShieldAlert className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
                  )}
                  <span>{levCalcResult.verdictFa}</span>
                </div>
              </div>
            </div>
          )}

          {/* 4. Export Stock Valuation Bubble */}
          {calcMode === 'EXPORT_STOCK' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-5 grid grid-cols-2 gap-3 text-xs">
                <label className="space-y-1">
                  <span className="text-slate-600 font-medium">قیمت سهم (تومان)</span>
                  <input
                    type="number"
                    value={stkPrice}
                    onChange={(e) => setStkPrice(Number(e.target.value) || 0)}
                    dir="ltr"
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-200 font-mono tabular-nums text-slate-900"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 font-medium">EPS آینده‌نگر (تومان)</span>
                  <input
                    type="number"
                    value={stkEps}
                    onChange={(e) => setStkEps(Number(e.target.value) || 0)}
                    dir="ltr"
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-200 font-mono tabular-nums text-slate-900"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 font-medium">میانه تاریخی P/E</span>
                  <input
                    type="number"
                    step={0.1}
                    value={stkHistPe}
                    onChange={(e) => setStkHistPe(Number(e.target.value) || 0)}
                    dir="ltr"
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-200 font-mono tabular-nums text-slate-900"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-600 font-medium">دلار آزاد (تومان)</span>
                  <input
                    type="number"
                    value={stkUsdToman}
                    onChange={(e) => setStkUsdToman(Number(e.target.value) || 0)}
                    dir="ltr"
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-200 font-mono tabular-nums text-slate-900"
                  />
                </label>
                <label className="col-span-2 space-y-1">
                  <span className="text-slate-600 font-medium">میانگین ۹۰ روزه قیمت دلاری سهم (دلار)</span>
                  <input
                    type="number"
                    step={0.0005}
                    value={stkSma90Usd}
                    onChange={(e) => setStkSma90Usd(Number(e.target.value) || 0)}
                    dir="ltr"
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-200 font-mono tabular-nums text-slate-900"
                  />
                </label>
              </div>

              <div className="lg:col-span-7 space-y-3 border-t lg:border-t-0 lg:border-r border-slate-100 pt-4 lg:pt-0 lg:pr-5">
                <div
                  dir="ltr"
                  className="p-2.5 rounded-lg bg-slate-50 font-mono text-[11px] text-slate-800 overflow-x-auto"
                >
                  B_PE = (PE_fwd / PE_hist − 1) × 100 · B_USD = ((P / USD) / SMA90_USD − 1) × 100
                  <br />
                  B_stock = 0.55 × B_PE + 0.45 × B_USD  (پایش ماهانه همراه با گزارش فروش کدال)
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div>
                    <div className="text-slate-500">P/E آینده‌نگر</div>
                    <div dir="ltr" className="font-mono tabular-nums font-bold text-slate-900 text-base">
                      {stockCalcResult.forwardPe.toFixed(2)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">انحراف از P/E تاریخی</div>
                    <div dir="ltr" className="font-mono tabular-nums font-semibold text-slate-800 text-sm">
                      {fmtSignedPct(stockCalcResult.peBubblePct)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">انحراف از برابری دلاری</div>
                    <div dir="ltr" className="font-mono tabular-nums font-semibold text-slate-800 text-sm">
                      {fmtSignedPct(stockCalcResult.usdParityBubblePct)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">حباب ترکیبی سهم</div>
                    <div
                      dir="ltr"
                      className={`font-mono tabular-nums font-bold text-base ${
                        stockCalcResult.compositeBubblePct <= -10
                          ? 'text-teal-700'
                          : stockCalcResult.compositeBubblePct >= 15
                          ? 'text-rose-700'
                          : 'text-slate-900'
                      }`}
                    >
                      {fmtSignedPct(stockCalcResult.compositeBubblePct)}
                    </div>
                  </div>
                </div>
                <div className="pt-2 border-t border-slate-100 text-xs text-slate-700">
                  <strong>تفسیر بنیادی (ماهانه):</strong> {stockCalcResult.verdictFa}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: LIVE TSETMC SYMBOL BUBBLE TABLE */}
      {activeTab === 'LIVE_TABLE' && (
        <div className="overflow-x-auto">
          {liveBubbleRows.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              هنوز تابلوی زنده TSETMC بارگذاری نشده است؛ پس از دریافت قیمت‌ها، حباب لحظه‌ای همه صندوق‌ها و نمادها به‌صورت خودکار اینجا محاسبه می‌شود.
            </div>
          ) : (
            <table className="w-full text-xs text-right">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-4 font-semibold">نماد</th>
                  <th className="py-2.5 px-4 font-semibold text-left">آخرین قیمت (T)</th>
                  <th className="py-2.5 px-4 font-semibold text-left">NAV ابطال (T)</th>
                  <th className="py-2.5 px-4 font-semibold text-left">حباب آخرین معامله</th>
                  <th className="py-2.5 px-4 font-semibold text-left">لبه خالص پس از کارمزد</th>
                  <th className="py-2.5 px-4 font-semibold">فرکانس پیشنهادی</th>
                  <th className="py-2.5 px-4 font-semibold">وضعیت ریاضی</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {liveBubbleRows.slice(0, 20).map((row) => (
                  <tr key={row.symbol} className="hover:bg-slate-50/70">
                    <td className="py-2.5 px-4">
                      <div className="font-bold text-slate-900">{row.symbol}</div>
                      <div className="text-[11px] text-slate-500 truncate max-w-[160px]">
                        {row.nameFa}
                      </div>
                    </td>
                    <td
                      dir="ltr"
                      className="py-2.5 px-4 text-left font-mono tabular-nums text-slate-800"
                    >
                      {fmtToman(row.lastPriceToman)}
                    </td>
                    <td
                      dir="ltr"
                      className="py-2.5 px-4 text-left font-mono tabular-nums text-slate-600"
                    >
                      {row.navToman ? fmtToman(row.navToman) : '— (تک‌سهم)'}
                    </td>
                    <td
                      dir="ltr"
                      className={`py-2.5 px-4 text-left font-mono tabular-nums font-bold ${
                        !row.evalRes
                          ? 'text-slate-400'
                          : row.evalRes.lastNavBubblePct > 1.5
                          ? 'text-rose-700'
                          : row.evalRes.lastNavBubblePct < -0.5
                          ? 'text-teal-700'
                          : 'text-slate-700'
                      }`}
                    >
                      {row.evalRes ? fmtSignedPct(row.evalRes.lastNavBubblePct) : '—'}
                    </td>
                    <td
                      dir="ltr"
                      className="py-2.5 px-4 text-left font-mono tabular-nums text-slate-700"
                    >
                      {row.evalRes
                        ? `${row.evalRes.netExploitableEdgePct.toFixed(2)}%`
                        : `کارمزد ${row.roundTripCostPct}%`}
                    </td>
                    <td className="py-2.5 px-4 text-slate-700 whitespace-nowrap">
                      {row.cadenceFa}
                    </td>
                    <td className="py-2.5 px-4 text-slate-600">
                      {row.evalRes
                        ? row.evalRes.signalLabelFa
                        : 'بدون NAV روزانه — ارزیابی ماهانه P/E و دلار'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </section>
  );
}
