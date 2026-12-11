'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import {
  Activity,
  BarChart3,
  Database,
  Eye,
  RotateCcw,
  ShieldAlert,
  TrendingDown,
} from 'lucide-react';
import {
  buildPreviewDrawdownAttribution,
  computePortfolioDrawdownAttribution,
  DrawdownAttributionPoint,
  DrawdownEpisodeSummary,
  RISK_BUCKETS,
  RiskBucketKey,
} from '@/lib/quant/riskAttribution';
import { BacktestResult } from '@/lib/quant/types';

export interface DrawdownRiskAttributionD3Props {
  result: BacktestResult | null | undefined;
  onGoToDataTab?: () => void;
  titleFa?: string;
}

type ChartViewMode = 'TIMELINE' | 'EPISODES';

function fmtSignedPct(val: number, decimals = 2): string {
  if (!Number.isFinite(val)) return '—';
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(decimals)}%`;
}

function fmtSharePct(val: number): string {
  if (!Number.isFinite(val)) return '—';
  if (val < -0.1) return `ضربه‌گیر (${Math.abs(val).toFixed(0)}%)`;
  return `${val.toFixed(1)}%`;
}

export default function DrawdownRiskAttributionD3({
  result,
  onGoToDataTab,
  titleFa = 'تحلیل توزیع ریسک و سهم ۴ باکت در افت سرمایه (D3 Risk Attribution)',
}: DrawdownRiskAttributionD3Props) {
  const [viewMode, setViewMode] = useState<ChartViewMode>('TIMELINE');
  const [previewEnabled, setPreviewEnabled] = useState<boolean>(false);
  const [visibleBuckets, setVisibleBuckets] = useState<Record<RiskBucketKey, boolean>>({
    bullionGold: true,
    akhza: true,
    sectorEtfs: true,
    exportStocks: true,
  });
  const [scopedHover, setScopedHover] = useState<{ sig: string; idx: number } | null>(null);
  const [scopedZoom, setScopedZoom] = useState<{ sig: string; range: [number, number] } | null>(
    null
  );
  const [scopedEpisode, setScopedEpisode] = useState<{ sig: string; idx: number }>({
    sig: '',
    idx: 0,
  });

  const containerRef = useRef<HTMLDivElement | null>(null);
  const timelineSvgRef = useRef<SVGSVGElement | null>(null);
  const brushSvgRef = useRef<SVGSVGElement | null>(null);
  const episodesSvgRef = useRef<SVGSVGElement | null>(null);
  const [chartWidth, setChartWidth] = useState<number>(880);

  const realReport = useMemo(
    () => computePortfolioDrawdownAttribution(result),
    [result]
  );

  const previewReport = useMemo(
    () => (previewEnabled && !realReport.hasData ? buildPreviewDrawdownAttribution() : null),
    [previewEnabled, realReport.hasData]
  );

  const activeReport = realReport.hasData ? realReport : previewReport;
  const isShowingData = Boolean(activeReport && activeReport.hasData);

  const activeKeys = useMemo(
    () => RISK_BUCKETS.map((b) => b.key).filter((k) => visibleBuckets[k]),
    [visibleBuckets]
  );

  // Responsive width via ResizeObserver
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const updateWidth = () => {
      const next = Math.max(320, Math.floor(el.getBoundingClientRect().width));
      setChartWidth((prev) => (Math.abs(prev - next) >= 4 ? next : prev));
    };
    updateWidth();
    const ro = new ResizeObserver(() => updateWidth());
    ro.observe(el);
    return () => ro.disconnect();
  }, [isShowingData, viewMode]);

  // Scope interactive zoom/hover/episode selection cleanly to current dataset signature
  const datasetSignature = activeReport
    ? `${activeReport.startDate}_${activeReport.endDate}_${activeReport.totalSessions}_${activeReport.isPreviewData ? 'p' : 'r'}`
    : 'empty';

  const hoveredIdx = scopedHover && scopedHover.sig === datasetSignature ? scopedHover.idx : null;
  const zoomDomain = scopedZoom && scopedZoom.sig === datasetSignature ? scopedZoom.range : null;
  const selectedEpisodeIdx = scopedEpisode.sig === datasetSignature ? scopedEpisode.idx : 0;

  const setHoveredIdx = useCallback(
    (idx: number | null) =>
      setScopedHover(idx === null ? null : { sig: datasetSignature, idx }),
    [datasetSignature]
  );
  const setZoomDomain = useCallback(
    (range: [number, number] | null) =>
      setScopedZoom(range === null ? null : { sig: datasetSignature, range }),
    [datasetSignature]
  );
  const setSelectedEpisodeIdx = useCallback(
    (idx: number) => setScopedEpisode({ sig: datasetSignature, idx }),
    [datasetSignature]
  );

  const seriesSlice = useMemo(() => {
    if (!activeReport || !activeReport.hasData) return [];
    const all = activeReport.series;
    if (!zoomDomain) return all;
    const [lo, hi] = zoomDomain;
    const start = Math.max(0, Math.min(all.length - 2, Math.floor(lo)));
    const end = Math.max(start + 1, Math.min(all.length - 1, Math.ceil(hi)));
    return all.slice(start, end + 1);
  }, [activeReport, zoomDomain]);

  // Inspected session defaults to the Max Drawdown trough inside the visible window
  const inspectedPoint: DrawdownAttributionPoint | null = useMemo(() => {
    if (!activeReport || !activeReport.hasData || seriesSlice.length === 0) return null;
    if (hoveredIdx !== null) {
      const match = activeReport.series[hoveredIdx];
      if (match) return match;
    }
    let worst = seriesSlice[0];
    for (const pt of seriesSlice) {
      if (pt.totalDrawdownPct < worst.totalDrawdownPct) worst = pt;
    }
    return worst;
  }, [activeReport, seriesSlice, hoveredIdx]);

  const selectedEpisode: DrawdownEpisodeSummary | null = useMemo(() => {
    if (!activeReport || activeReport.topEpisodes.length === 0) return null;
    const idx = Math.min(selectedEpisodeIdx, activeReport.topEpisodes.length - 1);
    return activeReport.topEpisodes[idx] ?? null;
  }, [activeReport, selectedEpisodeIdx]);

  // ---------------------------------------------------------------------------
  // D3 CHART 1: Diverging Stacked Area Timeline + Net Drawdown Overlay
  // ---------------------------------------------------------------------------
  useEffect(() => {
    const svgEl = timelineSvgRef.current;
    if (
      !svgEl ||
      !activeReport ||
      !activeReport.hasData ||
      viewMode !== 'TIMELINE' ||
      seriesSlice.length < 2
    ) {
      return;
    }

    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();

    const width = chartWidth;
    const height = 340;
    const margin = { top: 24, right: 42, bottom: 34, left: 58 };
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

    const startIdx = seriesSlice[0].index;
    const endIdx = seriesSlice[seriesSlice.length - 1].index;

    const xScale = d3.scaleLinear().domain([startIdx, endIdx]).range([0, innerW]);

    // Compute diverging stack across active bucket keys
    const stackGen = d3
      .stack<DrawdownAttributionPoint, RiskBucketKey>()
      .keys(activeKeys)
      .value((d, key) => d[key])
      .offset(d3.stackOffsetDiverging);

    const stackedSeries = activeKeys.length > 0 ? stackGen(seriesSlice) : [];

    // Y domain spans both negative drag and positive cushioning cleanly
    let yMin = -2;
    let yMax = 1.5;
    for (const pt of seriesSlice) {
      if (pt.totalDrawdownPct < yMin) yMin = pt.totalDrawdownPct;
    }
    for (const layer of stackedSeries) {
      for (const seg of layer) {
        if (seg[0] < yMin) yMin = seg[0];
        if (seg[1] < yMin) yMin = seg[1];
        if (seg[0] > yMax) yMax = seg[0];
        if (seg[1] > yMax) yMax = seg[1];
      }
    }
    const padDown = Math.max(1.2, Math.abs(yMin) * 0.14);
    const padUp = Math.max(0.8, yMax * 0.2);
    const yScale = d3
      .scaleLinear()
      .domain([yMin - padDown, Math.max(1.2, yMax + padUp)])
      .nice(5)
      .range([innerH, 0]);

    // Clip path so areas stay crisp inside plot bounds
    const clipId = `dd-clip-${datasetSignature.replace(/[^a-zA-Z0-9_-]/g, '')}`;
    svg
      .append('defs')
      .append('clipPath')
      .attr('id', clipId)
      .append('rect')
      .attr('x', 0)
      .attr('y', 0)
      .attr('width', innerW)
      .attr('height', innerH);

    // Subtle horizontal gridlines
    const yTicks = yScale.ticks(6);
    g.append('g')
      .attr('class', 'grid-lines')
      .selectAll('line')
      .data(yTicks)
      .join('line')
      .attr('x1', 0)
      .attr('x2', innerW)
      .attr('y1', (d) => yScale(d))
      .attr('y2', (d) => yScale(d))
      .attr('stroke', (d) => (d === 0 ? '#64748B' : '#E2E8F0'))
      .attr('stroke-width', (d) => (d === 0 ? 1.25 : 1))
      .attr('stroke-dasharray', (d) => (d === 0 ? 'none' : '3,3'));

    // Diverging stacked areas (negative = drawdown drag, positive = drawdown cushion)
    const colorByKey = new Map(RISK_BUCKETS.map((b) => [b.key, b.color]));
    const areaGen = d3
      .area<d3.SeriesPoint<DrawdownAttributionPoint>>()
      .x((d) => xScale(d.data.index))
      .y0((d) => yScale(d[0]))
      .y1((d) => yScale(d[1]))
      .curve(d3.curveMonotoneX);

    const plotGroup = g.append('g').attr('clip-path', `url(#${clipId})`);

    plotGroup
      .selectAll('path.bucket-area')
      .data(stackedSeries, (d) => (d as d3.Series<DrawdownAttributionPoint, RiskBucketKey>).key)
      .join('path')
      .attr('class', 'bucket-area')
      .attr('d', areaGen)
      .attr('fill', (d) => colorByKey.get(d.key) ?? '#64748B')
      .attr('fill-opacity', 0.72)
      .attr('stroke', (d) => colorByKey.get(d.key) ?? '#64748B')
      .attr('stroke-width', 0.8)
      .attr('stroke-opacity', 0.9);

    // Re-draw crisp 0% baseline above area fills for instant drag vs cushion reading
    const zeroY = yScale(0);
    plotGroup
      .append('line')
      .attr('x1', 0)
      .attr('x2', innerW)
      .attr('y1', zeroY)
      .attr('y2', zeroY)
      .attr('stroke', '#334155')
      .attr('stroke-width', 1.25);

    // Net Total Portfolio Drawdown Overlay Line
    const totalLineGen = d3
      .line<DrawdownAttributionPoint>()
      .x((d) => xScale(d.index))
      .y((d) => yScale(d.totalDrawdownPct))
      .curve(d3.curveMonotoneX);

    plotGroup
      .append('path')
      .datum(seriesSlice)
      .attr('fill', 'none')
      .attr('stroke', '#0F172A')
      .attr('stroke-width', 2)
      .attr('d', totalLineGen);

    // Mark deepest Max Drawdown trough inside current visible window
    let localWorst = seriesSlice[0];
    for (const pt of seriesSlice) {
      if (pt.totalDrawdownPct < localWorst.totalDrawdownPct) {
        localWorst = pt;
      }
    }
    if (localWorst.totalDrawdownPct <= -0.5) {
      const wx = xScale(localWorst.index);
      const wy = yScale(localWorst.totalDrawdownPct);

      g.append('circle')
        .attr('cx', wx)
        .attr('cy', wy)
        .attr('r', 4.5)
        .attr('fill', '#E11D48')
        .attr('stroke', '#FFFFFF')
        .attr('stroke-width', 1.8);

      const alignLeft = wx > innerW * 0.72;
      g.append('text')
        .attr('x', alignLeft ? wx - 10 : wx + 10)
        .attr('y', Math.min(innerH - 8, wy + 4))
        .attr('text-anchor', alignLeft ? 'end' : 'start')
        .attr('fill', '#9F1239')
        .attr('font-size', 11)
        .attr('font-weight', 700)
        .attr('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
        .style('paint-order', 'stroke')
        .style('stroke', '#FFFFFF')
        .style('stroke-width', '3px')
        .style('stroke-linejoin', 'round')
        .text(`Max DD ${localWorst.totalDrawdownPct.toFixed(1)}%`);
    }

    // Subtle zone direction labels tucked cleanly inside top-left / bottom-left of plot
    if (zeroY > 22) {
      g.append('text')
        .attr('x', 8)
        .attr('y', Math.max(14, zeroY - 8))
        .attr('text-anchor', 'start')
        .attr('fill', '#0F766E')
        .attr('font-size', 10.5)
        .attr('font-weight', 600)
        .style('paint-order', 'stroke')
        .style('stroke', '#FFFFFF')
        .style('stroke-width', '3px')
        .text('▲ ضربه‌گیر / جبران افت (+)');
    }
    if (innerH - zeroY > 24) {
      g.append('text')
        .attr('x', 8)
        .attr('y', Math.min(innerH - 6, zeroY + 15))
        .attr('text-anchor', 'start')
        .attr('fill', '#9F1239')
        .attr('font-size', 10.5)
        .attr('font-weight', 600)
        .style('paint-order', 'stroke')
        .style('stroke', '#FFFFFF')
        .style('stroke-width', '3px')
        .text('▼ سهم در افت سرمایه (−)');
    }

    // Y-Axis (Percentage Drawdown & Attribution)
    const yAxis = d3
      .axisLeft(yScale)
      .ticks(6)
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

    // X-Axis (Jalali dates sampled evenly)
    const tickCount = Math.max(3, Math.min(7, Math.floor(innerW / 120)));
    const tickValues: number[] = [];
    for (let t = 0; t < tickCount; t++) {
      const idxPos = Math.round(
        (t / Math.max(1, tickCount - 1)) * (seriesSlice.length - 1)
      );
      const pt = seriesSlice[idxPos];
      if (pt && !tickValues.includes(pt.index)) tickValues.push(pt.index);
    }

    const indexToJDate = new Map(seriesSlice.map((p) => [p.index, p.jDate]));
    const xAxis = d3
      .axisBottom(xScale)
      .tickValues(tickValues)
      .tickSize(4)
      .tickPadding(8)
      .tickFormat((d) => indexToJDate.get(Number(d)) ?? '');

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

    // Interactive hover crosshair + focus dot
    const focusGroup = g.append('g').style('display', 'none');
    const focusLine = focusGroup
      .append('line')
      .attr('y1', 0)
      .attr('y2', innerH)
      .attr('stroke', '#0F172A')
      .attr('stroke-width', 1)
      .attr('stroke-dasharray', '3,3');

    const focusDot = focusGroup
      .append('circle')
      .attr('r', 4.5)
      .attr('fill', '#0F172A')
      .attr('stroke', '#FFFFFF')
      .attr('stroke-width', 2);

    const bisectIndex = d3.bisector<DrawdownAttributionPoint, number>((d) => d.index).center;

    g.append('rect')
      .attr('x', 0)
      .attr('y', 0)
      .attr('width', innerW)
      .attr('height', innerH)
      .attr('fill', 'transparent')
      .style('cursor', 'crosshair')
      .on('mouseenter', () => {
        focusGroup.style('display', null);
      })
      .on('mousemove', (event: MouseEvent) => {
        const [mx] = d3.pointer(event);
        const approxIdx = xScale.invert(mx);
        const nearestPos = bisectIndex(seriesSlice, approxIdx);
        const pt = seriesSlice[Math.max(0, Math.min(seriesSlice.length - 1, nearestPos))];
        if (!pt) return;
        const px = xScale(pt.index);
        const py = yScale(pt.totalDrawdownPct);
        focusLine.attr('x1', px).attr('x2', px);
        focusDot.attr('cx', px).attr('cy', py);
        focusGroup.style('display', null);
        setHoveredIdx(pt.index);
      })
      .on('mouseleave', () => {
        focusGroup.style('display', 'none');
        setHoveredIdx(null);
      });
  }, [activeReport, viewMode, seriesSlice, activeKeys, chartWidth, datasetSignature, setHoveredIdx]);

  // ---------------------------------------------------------------------------
  // D3 CONTEXT BRUSH: Mini Timeline for Interactive Window Zooming
  // ---------------------------------------------------------------------------
  useEffect(() => {
    const svgEl = brushSvgRef.current;
    if (
      !svgEl ||
      !activeReport ||
      !activeReport.hasData ||
      viewMode !== 'TIMELINE' ||
      activeReport.series.length < 10
    ) {
      return;
    }

    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();

    const fullSeries = activeReport.series;
    const width = chartWidth;
    const height = 50;
    const margin = { top: 4, right: 42, bottom: 16, left: 58 };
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

    const xFull = d3
      .scaleLinear()
      .domain([0, fullSeries.length - 1])
      .range([0, innerW]);
    const minDd = d3.min(fullSeries, (d) => d.totalDrawdownPct) ?? -5;
    const yFull = d3
      .scaleLinear()
      .domain([Math.min(-1, minDd * 1.1), 0])
      .range([innerH, 0]);

    const miniArea = d3
      .area<DrawdownAttributionPoint>()
      .x((d) => xFull(d.index))
      .y0(yFull(0))
      .y1((d) => yFull(d.totalDrawdownPct))
      .curve(d3.curveMonotoneX);

    g.append('path')
      .datum(fullSeries)
      .attr('fill', '#CBD5E1')
      .attr('fill-opacity', 0.55)
      .attr('stroke', '#64748B')
      .attr('stroke-width', 1)
      .attr('d', miniArea);

    const brush = d3
      .brushX()
      .extent([
        [0, 0],
        [innerW, innerH],
      ])
      .on('end', (event: d3.D3BrushEvent<unknown>) => {
        if (!event.sourceEvent) return;
        const sel = event.selection as [number, number] | null;
        if (!sel) {
          setZoomDomain(null);
          return;
        }
        const i0 = Math.round(xFull.invert(sel[0]));
        const i1 = Math.round(xFull.invert(sel[1]));
        if (i1 - i0 < 5) {
          setZoomDomain(null);
        } else {
          setZoomDomain([i0, i1]);
        }
      });

    const brushG = g.append('g').attr('class', 'd3-brush').call(brush);
    if (zoomDomain) {
      brushG.call(brush.move, [xFull(zoomDomain[0]), xFull(zoomDomain[1])]);
    }
    brushG
      .selectAll('.selection')
      .attr('fill', '#0F766E')
      .attr('fill-opacity', 0.16)
      .attr('stroke', '#0F766E')
      .attr('stroke-width', 1);
  }, [activeReport, viewMode, chartWidth, zoomDomain, setZoomDomain]);

  // ---------------------------------------------------------------------------
  // D3 CHART 2: Diverging Horizontal Bar Chart for Top Drawdown Episodes
  // ---------------------------------------------------------------------------
  useEffect(() => {
    const svgEl = episodesSvgRef.current;
    if (
      !svgEl ||
      !activeReport ||
      !activeReport.hasData ||
      viewMode !== 'EPISODES' ||
      !selectedEpisode
    ) {
      return;
    }

    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();

    const rows = RISK_BUCKETS.map((b) => ({
      ...b,
      value: selectedEpisode.contributions[b.key],
    }));

    const width = chartWidth;
    const height = 248;
    const margin = { top: 20, right: 152, bottom: 32, left: 78 };
    const innerW = Math.max(140, width - margin.left - margin.right);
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

    const minVal = Math.min(-2, d3.min(rows, (d) => d.value) ?? -2);
    const maxVal = Math.max(1.5, d3.max(rows, (d) => d.value) ?? 1.5);
    const xScale = d3
      .scaleLinear()
      .domain([minVal * 1.28, maxVal * 1.38])
      .nice(5)
      .range([0, innerW]);

    const yScale = d3
      .scaleBand<string>()
      .domain(rows.map((r) => r.key))
      .range([0, innerH])
      .padding(0.32);

    // Vertical gridlines
    g.append('g')
      .selectAll('line')
      .data(xScale.ticks(6))
      .join('line')
      .attr('x1', (d) => xScale(d))
      .attr('x2', (d) => xScale(d))
      .attr('y1', 0)
      .attr('y2', innerH)
      .attr('stroke', (d) => (d === 0 ? '#334155' : '#E2E8F0'))
      .attr('stroke-width', (d) => (d === 0 ? 1.5 : 1))
      .attr('stroke-dasharray', (d) => (d === 0 ? 'none' : '3,3'));

    // Diverging horizontal bars
    const zeroX = xScale(0);
    g.selectAll('rect.ep-bar')
      .data(rows)
      .join('rect')
      .attr('class', 'ep-bar')
      .attr('y', (d) => yScale(d.key) ?? 0)
      .attr('height', yScale.bandwidth())
      .attr('x', (d) => (d.value < 0 ? xScale(d.value) : zeroX))
      .attr('width', (d) => Math.max(2, Math.abs(xScale(d.value) - zeroX)))
      .attr('rx', 4)
      .attr('fill', (d) => d.color)
      .attr('fill-opacity', 0.88);

    // Exact numeric value labels positioned cleanly outside each bar (LTR coordinates)
    g.selectAll('text.ep-val')
      .data(rows)
      .join('text')
      .attr('class', 'ep-val')
      .attr('y', (d) => (yScale(d.key) ?? 0) + yScale.bandwidth() / 2 + 4)
      .attr('x', (d) => (d.value < 0 ? xScale(d.value) - 8 : xScale(d.value) + 8))
      .attr('text-anchor', (d) => (d.value < 0 ? 'end' : 'start'))
      .attr('fill', (d) => (d.value > 0 ? '#0F766E' : d.value < 0 ? '#9F1239' : '#475569'))
      .attr('font-size', 12)
      .attr('font-weight', 700)
      .attr('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace')
      .text((d) => fmtSignedPct(d.value, 2));

    // Bucket labels neatly right-aligned in the right gutter
    g.selectAll('text.ep-label')
      .data(rows)
      .join('text')
      .attr('class', 'ep-label')
      .attr('x', innerW + margin.right - 12)
      .attr('y', (d) => (yScale(d.key) ?? 0) + yScale.bandwidth() / 2 + 4)
      .attr('text-anchor', 'end')
      .attr('fill', '#0F172A')
      .attr('font-size', 12)
      .attr('font-weight', 600)
      .text((d) => d.shortLabelFa);

    // Bottom percentage axis
    const xAxis = d3
      .axisBottom(xScale)
      .ticks(6)
      .tickSize(4)
      .tickPadding(8)
      .tickFormat((d) => {
        const n = Number(d);
        if (n === 0) return '0%';
        return `${n > 0 ? '+' : ''}${n.toFixed(0)}%`;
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
  }, [activeReport, viewMode, selectedEpisode, chartWidth]);

  const toggleBucket = (key: RiskBucketKey) => {
    setVisibleBuckets((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      const anyOn = Object.values(next).some(Boolean);
      return anyOn ? next : prev;
    });
  };

  const resetAllBuckets = () => {
    setVisibleBuckets({
      bullionGold: true,
      akhza: true,
      sectorEtfs: true,
      exportStocks: true,
    });
  };

  const allBucketsVisible = activeKeys.length === RISK_BUCKETS.length;
  const bucketLabelByKey = useMemo(
    () => new Map(RISK_BUCKETS.map((b) => [b.key, b.shortLabelFa])),
    []
  );

  return (
    <section
      aria-label="تحلیل توزیع ریسک و سهم چهار باکت در افت سرمایه"
      data-testid="d3-risk-attribution-widget"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden"
    >
      {/* Header Bar */}
      <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <TrendingDown className="w-4 h-4 text-teal-700 shrink-0" />
            <span className="font-semibold text-teal-800">
              موتور تجزیه ریسک D3.js · تفکیک دقیق ۴ باکت
            </span>
            {isShowingData && activeReport && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums text-slate-600" dir="ltr">
                  {activeReport.startJDate} — {activeReport.endJDate}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums text-slate-600">
                  {activeReport.totalSessions.toLocaleString('en-US')} جلسه
                </span>
              </>
            )}
          </div>
          <h2 className="text-sm sm:text-base font-bold text-slate-900 tracking-tight">
            {titleFa}
          </h2>
          <p className="text-xs text-slate-500">
            سهم جمع‌پذیر و خالص هر باکت (طلای شمش، اخزا، صندوق‌های بخشی و سهام صادراتی) در افت قله تا کف کل سبد؛ مقادیر منفی عامل افت و مقادیر مثبت نقش ضربه‌گیر را نشان می‌دهند.
          </p>
        </div>

        {/* Segmented View Switcher */}
        {isShowingData && (
          <div
            role="tablist"
            aria-label="نمای نمودار توزیع ریسک"
            className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg shrink-0"
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'TIMELINE'}
              data-testid="d3-risk-tab-timeline"
              onClick={() => setViewMode('TIMELINE')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                viewMode === 'TIMELINE'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Activity className="w-3.5 h-3.5 shrink-0" />
              <span>روند افت سرمایه در بازه بک‌تست</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'EPISODES'}
              data-testid="d3-risk-tab-episodes"
              onClick={() => setViewMode('EPISODES')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                viewMode === 'EPISODES'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5 shrink-0" />
              <span>بدترین دوره‌های افت (قله تا کف)</span>
            </button>
          </div>
        )}
      </div>

      {/* Preview Mode Notice (only when user explicitly activates Preview Mode without real CSVs) */}
      {isShowingData && activeReport?.isPreviewData && (
        <div
          data-testid="d3-risk-preview-banner"
          className="px-5 py-2.5 bg-amber-50/80 border-b border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900"
        >
          <div className="flex items-center gap-2">
            <Eye className="w-3.5 h-3.5 text-amber-700 shrink-0" />
            <span>
              <strong>پیش‌نمایش نمونه (غیرواقعی):</strong> این نمودار صرفاً جهت بررسی ساختار D3 با سناریوی چندرژیمی بازار تهران نمایش داده شده است. به محض آپلود فایل‌های واقعی، داده‌های واقعی جایگزین می‌شوند.
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {onGoToDataTab && (
              <button
                type="button"
                onClick={onGoToDataTab}
                className="px-2.5 py-1 rounded-md bg-teal-700 hover:bg-teal-800 text-white font-semibold whitespace-nowrap shrink-0 transition-colors"
              >
                بارگذاری فایل واقعی
              </button>
            )}
            <button
              type="button"
              data-testid="d3-risk-exit-preview"
              onClick={() => setPreviewEnabled(false)}
              className="px-2.5 py-1 rounded-md border border-amber-300 bg-white hover:bg-amber-100/60 text-amber-900 font-medium whitespace-nowrap shrink-0 transition-colors"
            >
              بستن پیش‌نمایش
            </button>
          </div>
        </div>
      )}

      {/* Empty State (Strict Real-Data Mode before CSVs are uploaded) */}
      {!isShowingData ? (
        <div className="p-6 sm:p-8 flex flex-col items-center justify-center text-center space-y-4">
          <div className="w-11 h-11 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-600">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div className="space-y-1.5 max-w-xl">
            <h3 className="text-sm font-bold text-slate-900">
              در انتظار بارگذاری داده‌های واقعی بازار برای محاسبه سهم ۴ باکت در افت سرمایه
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              در حالت داده‌های واقعی (Strict Real-Data Mode)، تفکیک سهم{' '}
              <strong>طلای شمش</strong>، <strong>اخزا</strong>،{' '}
              <strong>صندوق‌های بخشی</strong> و <strong>سهام صادراتی</strong> در
              بیشینه افت سرمایه (Max DD) بلافاصله پس از بارگذاری فایل‌های قیمت و مالکیت
              (شامل بنچمارک طلا) روی همین نمودار D3 رسم می‌شود.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            {onGoToDataTab && (
              <button
                type="button"
                data-testid="d3-risk-go-data-btn"
                onClick={onGoToDataTab}
                className="px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                <Database className="w-3.5 h-3.5 shrink-0" />
                <span>بارگذاری فایل‌های واقعی بازار</span>
              </button>
            )}
            <button
              type="button"
              data-testid="d3-risk-preview-btn"
              onClick={() => setPreviewEnabled(true)}
              className="px-4 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              <Eye className="w-3.5 h-3.5 text-teal-700 shrink-0" />
              <span>نمایش پیش‌نمایش تعاملی نمودار D3</span>
            </button>
          </div>
        </div>
      ) : (
        activeReport && (
          <>
            {/* Interactive Toolbar: Bucket Toggles + Max DD Headline + Zoom Reset */}
            <div className="px-5 py-3 bg-slate-50/70 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
              <div
                aria-label="فیلتر نمایش باکت‌ها در نمودار D3"
                className="flex flex-wrap items-center gap-2"
              >
                {RISK_BUCKETS.map((bucket) => {
                  const active = visibleBuckets[bucket.key];
                  return (
                    <button
                      key={bucket.key}
                      type="button"
                      data-testid={`d3-bucket-toggle-${bucket.key}`}
                      aria-pressed={active}
                      onClick={() => toggleBucket(bucket.key)}
                      className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-white border-slate-300 text-slate-900'
                          : 'bg-slate-100/60 border-slate-200 text-slate-400 line-through'
                      }`}
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-xs shrink-0"
                        style={{
                          backgroundColor: active ? bucket.color : '#CBD5E1',
                        }}
                      />
                      <span>{bucket.shortLabelFa}</span>
                    </button>
                  );
                })}
                {!allBucketsVisible && (
                  <button
                    type="button"
                    onClick={resetAllBuckets}
                    className="px-2 py-1 text-xs font-medium text-teal-800 hover:underline whitespace-nowrap shrink-0"
                  >
                    نمایش همه باکت‌ها
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3 text-xs">
                <div className="flex items-center gap-1.5">
                  <span className="text-slate-500">بیشینه افت کل سبد:</span>
                  <span
                    data-testid="d3-risk-max-dd"
                    dir="ltr"
                    className="font-mono tabular-nums font-bold text-rose-700"
                  >
                    {activeReport.maxDrawdownPct.toFixed(2)}%
                  </span>
                  <span className="text-slate-400">·</span>
                  <span className="font-mono tabular-nums text-slate-600" dir="ltr">
                    {activeReport.maxDrawdownPeakJDate} → {activeReport.maxDrawdownTroughJDate}
                  </span>
                </div>
                {viewMode === 'TIMELINE' && zoomDomain && (
                  <button
                    type="button"
                    data-testid="d3-risk-reset-zoom"
                    onClick={() => setZoomDomain(null)}
                    className="px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="w-3 h-3 shrink-0" />
                    <span>بازنشانی بزرگ‌نمایی</span>
                  </button>
                )}
              </div>
            </div>

            {/* Chart Viewport */}
            <div ref={containerRef} className="px-5 pt-4 pb-3 space-y-3">
              {viewMode === 'TIMELINE' ? (
                <>
                  {/* Live Crosshair / Trough Session Inspector Strip */}
                  {inspectedPoint && (
                    <div
                      data-testid="d3-risk-inspector"
                      className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 pb-2.5 border-b border-slate-100 text-xs"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-slate-500 font-medium">
                          {hoveredIdx !== null ? 'جلسه انتخابی:' : 'عمیق‌ترین کف بازه:'}
                        </span>
                        <span
                          dir="ltr"
                          className="font-mono tabular-nums font-bold text-slate-900"
                        >
                          {inspectedPoint.jDate}
                        </span>
                        <span className="text-slate-300">·</span>
                        <span className="text-slate-500">افت خالص سبد:</span>
                        <span
                          dir="ltr"
                          className={`font-mono tabular-nums font-bold ${
                            inspectedPoint.totalDrawdownPct < 0
                              ? 'text-rose-700'
                              : 'text-emerald-700'
                          }`}
                        >
                          {fmtSignedPct(inspectedPoint.totalDrawdownPct, 2)}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                        {RISK_BUCKETS.map((b) => {
                          const val = inspectedPoint[b.key];
                          const wt = inspectedPoint.weights[b.key];
                          return (
                            <div key={b.key} className="inline-flex items-center gap-1.5">
                              <span
                                className="w-2 h-2 rounded-xs shrink-0"
                                style={{ backgroundColor: b.color }}
                              />
                              <span className="text-slate-600">{b.shortLabelFa}:</span>
                              <span
                                dir="ltr"
                                className={`font-mono tabular-nums font-bold ${
                                  val > 0.01
                                    ? 'text-teal-700'
                                    : val < -0.01
                                    ? 'text-rose-700'
                                    : 'text-slate-500'
                                }`}
                              >
                                {fmtSignedPct(val, 2)}
                              </span>
                              <span
                                dir="ltr"
                                className="font-mono tabular-nums text-[11px] text-slate-400"
                              >
                                ({wt.toFixed(0)}%)
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Primary D3 Diverging Stacked Area Chart */}
                  <div className="w-full overflow-x-auto">
                    <svg
                      ref={timelineSvgRef}
                      data-testid="d3-risk-timeline-svg"
                      role="img"
                      aria-label="نمودار روند سهم ۴ باکت در افت سرمایه کل سبد"
                      className="block w-full select-none"
                    />
                  </div>

                  {/* Secondary D3 Brush Context Bar for Sub-Window Zoom */}
                  {activeReport.series.length >= 10 && (
                    <div className="space-y-1 pt-1">
                      <div className="flex items-center justify-between text-[11px] text-slate-400">
                        <span>
                          نوار انتخاب بازه زمانی (برای بزرگ‌نمایی روی بخشی از تاریخ بکشید)
                        </span>
                        <span className="inline-flex items-center gap-2">
                          <span className="inline-block w-4 h-0.5 bg-slate-900 align-middle" />
                          <span>خط مشکی: افت خالص کل سبد</span>
                        </span>
                      </div>
                      <svg
                        ref={brushSvgRef}
                        data-testid="d3-risk-brush-svg"
                        className="block w-full select-none"
                      />
                    </div>
                  )}
                </>
              ) : (
                /* View 2: Top Drawdown Episodes Diverging Bar Chart */
                <div className="space-y-4">
                  {activeReport.topEpisodes.length === 0 ? (
                    <div className="py-10 text-center text-xs text-slate-500">
                      در این بازه هیچ دوره افت سرمایه‌ای عمیق‌تر از ۱٪ ثبت نشده است.
                    </div>
                  ) : (
                    <>
                      {/* Episode Selector Tabs */}
                      <div className="flex flex-wrap items-center gap-2">
                        {activeReport.topEpisodes.map((ep, idx) => {
                          const isSelected = idx === selectedEpisodeIdx;
                          return (
                            <button
                              key={ep.id}
                              type="button"
                              data-testid={`d3-episode-btn-${idx}`}
                              aria-pressed={isSelected}
                              onClick={() => setSelectedEpisodeIdx(idx)}
                              className={`px-3 py-2 rounded-lg border text-right transition-colors whitespace-nowrap shrink-0 ${
                                isSelected
                                  ? 'bg-slate-900 border-slate-900 text-white'
                                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              <div className="flex items-center gap-2 text-xs font-bold">
                                <span>دوره #{ep.rank}</span>
                                <span
                                  dir="ltr"
                                  className={`font-mono tabular-nums ${
                                    isSelected ? 'text-rose-300' : 'text-rose-700'
                                  }`}
                                >
                                  {ep.maxDrawdownPct.toFixed(1)}%
                                </span>
                              </div>
                              <div
                                dir="ltr"
                                className={`text-[11px] font-mono tabular-nums mt-0.5 ${
                                  isSelected ? 'text-slate-300' : 'text-slate-500'
                                }`}
                              >
                                {ep.peakJDate} → {ep.troughJDate}
                              </div>
                            </button>
                          );
                        })}
                      </div>

                      {/* Selected Episode Details + D3 Horizontal Diverging Bar Chart */}
                      {selectedEpisode && (
                        <div className="space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 pb-2 border-b border-slate-100">
                            <div className="flex flex-wrap items-center gap-2">
                              <span>
                                مدت ریزش تا کف:{' '}
                                <strong className="font-mono tabular-nums text-slate-900">
                                  {selectedEpisode.peakToTroughSessions}
                                </strong>{' '}
                                جلسه
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>
                                کل زمان زیر آب:{' '}
                                <strong className="font-mono tabular-nums text-slate-900">
                                  {selectedEpisode.durationSessions}
                                </strong>{' '}
                                جلسه
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>
                                بازیابی قله:{' '}
                                <strong className="font-mono tabular-nums text-slate-900" dir="ltr">
                                  {selectedEpisode.recoveryJDate ?? 'در حال بازیابی'}
                                </strong>
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-3">
                              <span>
                                عامل اصلی افت:{' '}
                                <strong className="text-rose-700">
                                  {bucketLabelByKey.get(selectedEpisode.primaryDriver)}
                                </strong>
                              </span>
                              {selectedEpisode.primaryCushion && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span>
                                    اصلی‌ترین ضربه‌گیر:{' '}
                                    <strong className="text-teal-700">
                                      {bucketLabelByKey.get(selectedEpisode.primaryCushion)}
                                    </strong>
                                  </span>
                                </>
                              )}
                            </div>
                          </div>

                          <div className="w-full overflow-x-auto">
                            <svg
                              ref={episodesSvgRef}
                              data-testid="d3-risk-episodes-svg"
                              role="img"
                              aria-label="نمودار میله‌ای سهم ۴ باکت در دوره افت انتخاب‌شده"
                              className="block w-full select-none"
                            />
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>

            {/* 4-Column Unboxed Risk Attribution Summary Strip */}
            <div
              data-testid="d3-risk-summary-strip"
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-slate-100 border-t border-slate-100"
            >
              {activeReport.bucketSummaries.map((b) => {
                const isCushion = b.atMaxDrawdownPct > 0.05;
                const isHeavyDrag = b.shareOfMaxDrawdownPct >= 35;
                return (
                  <div key={b.key} className="p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-xs shrink-0"
                          style={{ backgroundColor: b.color }}
                        />
                        <span className="text-xs font-bold text-slate-900 truncate">
                          {b.shortLabelFa}
                        </span>
                      </div>
                      <span className="text-[11px] text-slate-500 shrink-0">
                        وزن میانگین{' '}
                        <span dir="ltr" className="inline-block font-mono tabular-nums font-medium text-slate-700">
                          {b.avgWeightPct.toFixed(0)}%
                        </span>
                      </span>
                    </div>

                    <div className="flex items-baseline justify-between gap-2">
                      <div>
                        <div className="text-[11px] text-slate-500">
                          اثر در کف Max DD
                        </div>
                        <div
                          dir="ltr"
                          className={`text-lg font-bold font-mono tabular-nums ${
                            isCushion
                              ? 'text-teal-700'
                              : isHeavyDrag
                              ? 'text-rose-700'
                              : 'text-slate-900'
                          }`}
                        >
                          {fmtSignedPct(b.atMaxDrawdownPct, 2)}
                        </div>
                      </div>
                      <div className="text-left">
                        <div className="text-[11px] text-slate-500">سهم از Max DD</div>
                        <div
                          dir="ltr"
                          className={`text-xs font-semibold font-mono tabular-nums ${
                            b.shareOfMaxDrawdownPct < 0
                              ? 'text-teal-700'
                              : 'text-slate-700'
                          }`}
                        >
                          {fmtSharePct(b.shareOfMaxDrawdownPct)}
                        </div>
                      </div>
                    </div>

                    <div className="pt-2 border-t border-slate-100 space-y-1 text-[11px] text-slate-600">
                      <div className="flex items-center justify-between gap-2">
                        <span>سهم ریسک نزولی (Downside):</span>
                        <span
                          dir="ltr"
                          className="font-mono tabular-nums font-semibold text-slate-800"
                        >
                          {b.downsideRiskSharePct.toFixed(1)}%
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span>بهترین ضربه‌گیری / بدترین افت:</span>
                        <span
                          dir="ltr"
                          className="font-mono tabular-nums text-slate-700"
                        >
                          {fmtSignedPct(b.bestCushionPct, 1)} / {fmtSignedPct(b.worstImpactPct, 1)}
                        </span>
                      </div>
                      <div
                        className={`pt-0.5 font-semibold ${
                          isCushion
                            ? 'text-teal-800'
                            : isHeavyDrag
                            ? 'text-rose-800'
                            : 'text-slate-600'
                        }`}
                      >
                        نقش ریسک: {b.roleLabelFa}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )
      )}
    </section>
  );
}
