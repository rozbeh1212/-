'use client';

import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Gauge,
  Layers,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  BucketFluctuationMetric,
  computeBucketFluctuationSnapshot,
  getGoldV314BubbleComparisonSummary,
  V314BucketId,
} from '@/lib/quant/bucketFluctuationEngine';
import { TsetmcTickerQuote } from '@/lib/quant/tsetmcService';
import { V31Checkboxes, VaultState } from '@/lib/quant/types';

export interface BucketFluctuationRechartsPanelProps {
  liveQuotes: TsetmcTickerQuote[];
  vault: VaultState;
  activeCheckboxes: V31Checkboxes;
}

type PanelTab = 'BARS' | 'TIMELINE' | 'GOLD_ANALYSIS';
type MetricLens = 'FLUCTUATION' | 'NAV_BUBBLE';
type FeedMode = 'LIVE_TSETMC' | 'STRESS_SIM';

function statusTextClass(level: BucketFluctuationMetric['statusLevel']): string {
  if (level === 'CRITICAL') return 'text-rose-700';
  if (level === 'ELEVATED') return 'text-amber-700';
  return 'text-emerald-700';
}

function engagementFillColor(bucket: BucketFluctuationMetric, metricPct: number): string {
  if (bucket.queueLockCount > 0 || metricPct >= 80) return '#E11D48';
  if (metricPct >= 55) return '#D97706';
  return bucket.color;
}

function fmtSigned(val: number | null, digits = 2): string {
  if (val === null || !Number.isFinite(val)) return '—';
  return `${val > 0 ? '+' : ''}${val.toFixed(digits)}%`;
}

function queueLabelFa(q: string): string {
  if (q === 'BUY_LOCKED') return 'صف خرید (سقف)';
  if (q === 'SELL_LOCKED') return 'صف فروش (کف)';
  return 'عادی';
}

interface BarChartDatum {
  bucketId: V314BucketId;
  shortNameFa: string;
  nameFa: string;
  activePct: number;
  rawPct: number;
  headroomPct: number;
  dailyBandCapPct: number;
  bubbleCapPct: number;
  peakAbsChangePct: number;
  avgChangePct: number;
  avgNavBubblePct: number | null;
  statusLabelFa: string;
  fillColor: string;
  queueLockCount: number;
}

interface CustomBarTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: BarChartDatum }>;
  lens: MetricLens;
}

function FluctuationBarTooltip({ active, payload, lens }: CustomBarTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0].payload;
  return (
    <div
      dir="rtl"
      className="bg-white border border-slate-200 rounded-lg shadow-sm px-3.5 py-2.5 text-xs text-right space-y-1 min-w-[220px]"
    >
      <div className="font-bold text-slate-900">{row.nameFa}</div>
      <div className="flex items-center justify-between gap-4 text-slate-600">
        <span>{lens === 'FLUCTUATION' ? 'درگیری با سقف نوسان:' : 'درگیری با سقف حباب NAV:'}</span>
        <span dir="ltr" className="font-mono tabular-nums font-bold text-slate-900">
          {row.rawPct.toFixed(1)}%
        </span>
      </div>
      <div className="flex items-center justify-between gap-4 text-slate-600">
        <span>{lens === 'FLUCTUATION' ? 'دامنه مجاز فعال:' : 'سقف گارد حباب V31.4:'}</span>
        <span dir="ltr" className="font-mono tabular-nums font-semibold text-slate-800">
          {lens === 'FLUCTUATION' ? `±${row.dailyBandCapPct.toFixed(1)}%` : `+${row.bubbleCapPct.toFixed(1)}%`}
        </span>
      </div>
      <div className="flex items-center justify-between gap-4 text-slate-600">
        <span>بیشینه نوسان لحظه‌ای:</span>
        <span dir="ltr" className="font-mono tabular-nums font-semibold text-slate-800">
          {row.peakAbsChangePct.toFixed(2)}% (میانگین {fmtSigned(row.avgChangePct)})
        </span>
      </div>
      <div className="flex items-center justify-between gap-4 text-slate-600 pt-1 border-t border-slate-100">
        <span>وضعیت:</span>
        <span className="font-bold text-slate-900">{row.statusLabelFa}</span>
      </div>
    </div>
  );
}

interface CustomTimelineTooltipProps {
  active?: boolean;
  label?: string;
  payload?: Array<{
    dataKey?: string;
    name?: string;
    value?: number;
    color?: string;
  }>;
}

function TimelineTooltip({ active, label, payload }: CustomTimelineTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div
      dir="rtl"
      className="bg-white border border-slate-200 rounded-lg shadow-sm px-3.5 py-2.5 text-xs text-right space-y-1.5 min-w-[210px]"
    >
      <div className="font-bold text-slate-900 flex items-center justify-between gap-3">
        <span>ساعت جلسه معاملاتی</span>
        <span dir="ltr" className="font-mono tabular-nums text-slate-600">
          {label}
        </span>
      </div>
      <div className="space-y-1 pt-1 border-t border-slate-100">
        {payload.map((entry) => (
          <div
            key={String(entry.dataKey)}
            className="flex items-center justify-between gap-4 text-slate-700"
          >
            <span className="inline-flex items-center gap-1.5">
              <span
                className="w-2 h-2 rounded-xs inline-block shrink-0"
                style={{ backgroundColor: entry.color }}
              />
              <span>{entry.name}</span>
            </span>
            <span dir="ltr" className="font-mono tabular-nums font-bold text-slate-900">
              {Number(entry.value ?? 0).toFixed(1)}%
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function BucketFluctuationRechartsPanel({
  liveQuotes,
  vault,
  activeCheckboxes,
}: BucketFluctuationRechartsPanelProps) {
  const [activeTab, setActiveTab] = useState<PanelTab>('BARS');
  const [metricLens, setMetricLens] = useState<MetricLens>('FLUCTUATION');
  const [feedMode, setFeedMode] = useState<FeedMode>('LIVE_TSETMC');
  const [selectedBucketId, setSelectedBucketId] = useState<V314BucketId>('GOLD_CORE');

  const snapshot = useMemo(
    () =>
      computeBucketFluctuationSnapshot({
        liveQuotes,
        vault,
        activeCheckboxes,
        mode: feedMode,
      }),
    [liveQuotes, vault, activeCheckboxes, feedMode]
  );

  const goldComparison = useMemo(() => getGoldV314BubbleComparisonSummary(), []);

  const barData = useMemo<BarChartDatum[]>(() => {
    return snapshot.buckets.map((b) => {
      const rawPct =
        metricLens === 'FLUCTUATION' ? b.fluctuationEngagementPct : b.bubbleEngagementPct;
      const activePct = Math.min(100, Math.max(0, Number(rawPct.toFixed(1))));
      const headroomPct = Number(Math.max(0, 100 - activePct).toFixed(1));
      return {
        bucketId: b.bucketId,
        shortNameFa: b.shortNameFa,
        nameFa: b.nameFa,
        activePct,
        rawPct,
        headroomPct,
        dailyBandCapPct: b.dailyBandCapPct,
        bubbleCapPct: b.bubbleCapPct,
        peakAbsChangePct: b.peakAbsChangePct,
        avgChangePct: b.avgChangePct,
        avgNavBubblePct: b.avgNavBubblePct,
        statusLabelFa: b.statusLabelFa,
        fillColor: engagementFillColor(b, rawPct),
        queueLockCount: b.queueLockCount,
      };
    });
  }, [snapshot.buckets, metricLens]);

  const selectedBucket = useMemo(
    () =>
      snapshot.buckets.find((b) => b.bucketId === selectedBucketId) ?? snapshot.buckets[0],
    [snapshot.buckets, selectedBucketId]
  );

  const liveAllZero =
    feedMode === 'LIVE_TSETMC' && snapshot.maxEngagementPct === 0;

  return (
    <section
      aria-label="پنل وضعیت لحظه‌ای درگیری باکت‌ها با سقف نوسان (Recharts)"
      data-testid="bucket-fluctuation-recharts-panel"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden"
    >
      {/* Header Row */}
      <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1 max-w-3xl">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <Gauge className="w-3.5 h-3.5 text-teal-700 shrink-0" />
            <span className="font-semibold text-teal-800">
              پایش لحظه‌ای سقف نوسان ۴ باکت V31.4 (Recharts)
            </span>
            <span aria-hidden="true">·</span>
            <span data-testid="recharts-feed-timestamp">{snapshot.timestampLabel}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums" dir="ltr">
              {snapshot.liveQuotesMatchedCount} نماد متصل
            </span>
          </div>

          <h2 className="text-base sm:text-lg font-bold text-slate-900 leading-snug">
            پنل وضعیت درگیری لحظه‌ای باکت‌ها با سقف نوسان و گارد حباب
          </h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            نمایش لحظه‌ای نسبت نوسان روزانه هر باکت به دامنه مجاز تابلو (باکت ۱ طلای شمش ±۵٪، باکت ۲ اخزا ±۱.۵٪، باکت ۳ بخشی/صادراتی ±۳٪ و باکت ۴ اهرمی ±۶٪) و فاصله تا آستانه هشدار ۸۰٪ و قفل صف ۱۰۰٪.
          </p>
        </div>

        {/* Feed Mode Switcher */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div
            role="group"
            aria-label="منبع داده پنل سقف نوسان"
            className="inline-flex items-center p-1 bg-slate-100 rounded-lg gap-1"
          >
            <button
              type="button"
              data-testid="recharts-mode-live"
              onClick={() => setFeedMode('LIVE_TSETMC')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                feedMode === 'LIVE_TSETMC'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              داده زنده TSETMC
            </button>
            <button
              type="button"
              data-testid="recharts-mode-stress"
              onClick={() => setFeedMode('STRESS_SIM')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                feedMode === 'STRESS_SIM'
                  ? 'bg-white text-rose-800 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              تست استرس نوسان لحظه‌ای
            </button>
          </div>
        </div>
      </div>

      {/* KPI Summary Strip + Tabs Bar */}
      <div className="px-5 py-3 bg-slate-50/70 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="بخش‌های پنل درگیری سقف نوسان"
          className="inline-flex items-center p-1 bg-slate-100 rounded-lg gap-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'BARS'}
            data-testid="recharts-tab-bars"
            onClick={() => setActiveTab('BARS')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              activeTab === 'BARS'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5 shrink-0" />
            <span>نمودار سقف نوسان</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'TIMELINE'}
            data-testid="recharts-tab-timeline"
            onClick={() => setActiveTab('TIMELINE')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              activeTab === 'TIMELINE'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Activity className="w-3.5 h-3.5 shrink-0" />
            <span>روند لحظه‌ای جلسه</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'GOLD_ANALYSIS'}
            data-testid="recharts-tab-gold"
            onClick={() => setActiveTab('GOLD_ANALYSIS')}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              activeTab === 'GOLD_ANALYSIS'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Layers className="w-3.5 h-3.5 shrink-0" />
            <span>حباب روزانه در برابر ماهانه طلا</span>
          </button>
        </div>

        {/* Quiet inline telemetry summary */}
        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
          <span>
            بیشترین درگیری:{' '}
            <strong className="text-slate-900">{snapshot.mostEngagedBucketFa}</strong>{' '}
            <span dir="ltr" className="font-mono tabular-nums font-bold text-slate-900">
              ({snapshot.maxEngagementPct.toFixed(1)}%)
            </span>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            باکت‌های بحرانی (≥۸۰٪):{' '}
            <strong
              dir="ltr"
              className={`font-mono tabular-nums ${
                snapshot.criticalBucketsCount > 0 ? 'text-rose-700' : 'text-emerald-700'
              }`}
            >
              {snapshot.criticalBucketsCount} / 4
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            نماد در صف:{' '}
            <strong
              dir="ltr"
              className={`font-mono tabular-nums ${
                snapshot.totalQueueLocks > 0 ? 'text-rose-700' : 'text-slate-900'
              }`}
            >
              {snapshot.totalQueueLocks}
            </strong>
          </span>
        </div>
      </div>

      {/* Subtle market-closed / waiting notice when live feed is flat */}
      {liveAllZero && activeTab !== 'GOLD_ANALYSIS' && (
        <div className="px-5 py-2.5 bg-amber-50/70 border-b border-amber-100 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
            <span>
              {snapshot.hasLiveQuotes
                ? 'مظنه‌های فعلی TSETMC در حالت بدون نوسان (پایان بازار یا صف صفر) هستند؛ درگیری زنده فعلاً ۰٪ است.'
                : 'در انتظار دریافت مظنه‌های زنده از TSETMC؛ تمامی ۴ باکت روی سقف‌های استاندارد V31.4 آماده رصد هستند.'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => setFeedMode('STRESS_SIM')}
            className="text-xs font-bold text-teal-800 hover:text-teal-950 underline underline-offset-4 whitespace-nowrap shrink-0"
          >
            مشاهده واکنش نمودار در شوک بازار
          </button>
        </div>
      )}

      {/* TAB 1: Horizontal Stacked BarChart + Bucket Drilldown */}
      {activeTab === 'BARS' && (
        <div className="divide-y divide-slate-100">
          {/* Metric Lens Selector + Chart Header */}
          <div className="px-5 pt-4 pb-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                <SlidersHorizontal className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                <span>
                  {metricLens === 'FLUCTUATION'
                    ? 'درصد پر شدن سقف نوسان مجاز روزانه (۰٪ آرام تا ۱۰۰٪ سقف/قفل صف)'
                    : 'درصد درگیری با سقف گارد حباب NAV (باکت طلا ۱۲٪ · بخشی ۵٪ · اهرمی ۴٪)'}
                </span>
              </div>

              <div className="inline-flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg text-[11px]">
                <button
                  type="button"
                  data-testid="recharts-lens-fluctuation"
                  onClick={() => setMetricLens('FLUCTUATION')}
                  className={`px-2.5 py-1 rounded-md font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    metricLens === 'FLUCTUATION'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  سقف نوسان روزانه
                </button>
                <button
                  type="button"
                  data-testid="recharts-lens-bubble"
                  onClick={() => setMetricLens('NAV_BUBBLE')}
                  className={`px-2.5 py-1 rounded-md font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    metricLens === 'NAV_BUBBLE'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  سقف حباب NAV
                </button>
              </div>
            </div>

            {/* Recharts Horizontal BarChart */}
            <div
              dir="ltr"
              data-testid="recharts-fluctuation-bar-container"
              className="w-full h-[252px]"
            >
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={barData}
                  layout="vertical"
                  margin={{ top: 22, right: 44, left: 16, bottom: 8 }}
                  barSize={26}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" horizontal={false} />
                  <XAxis
                    type="number"
                    domain={[0, 100]}
                    ticks={[0, 25, 50, 80, 100]}
                    tickFormatter={(v) => `${v}%`}
                    tick={{ fontSize: 11, fill: '#64748B', fontFamily: 'ui-monospace, monospace' }}
                    axisLine={{ stroke: '#CBD5E1' }}
                    tickLine={false}
                  />
                  <YAxis
                    type="category"
                    dataKey="shortNameFa"
                    width={126}
                    tick={{ fontSize: 12, fill: '#0F172A', fontWeight: 600 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: 'rgba(15, 23, 42, 0.04)' }}
                    content={<FluctuationBarTooltip lens={metricLens} />}
                  />
                  <ReferenceLine
                    x={80}
                    stroke="#D97706"
                    strokeDasharray="4 3"
                    strokeWidth={1.5}
                    label={{
                      value: 'هشدار ۸۰٪',
                      position: 'top',
                      fill: '#B45309',
                      fontSize: 11,
                      fontWeight: 700,
                    }}
                  />
                  <ReferenceLine
                    x={100}
                    stroke="#E11D48"
                    strokeWidth={1.5}
                    label={{
                      value: 'سقف ۱۰۰٪',
                      position: 'top',
                      fill: '#BE123C',
                      fontSize: 11,
                      fontWeight: 700,
                    }}
                  />
                  <Bar
                    dataKey="activePct"
                    stackId="cap"
                    radius={[4, 0, 0, 4]}
                    isAnimationActive={false}
                    onClick={(_entry, index) => {
                      const row = typeof index === 'number' ? barData[index] : undefined;
                      if (row) {
                        setSelectedBucketId(row.bucketId);
                      }
                    }}
                  >
                    {barData.map((entry) => (
                      <Cell
                        key={entry.bucketId}
                        fill={entry.fillColor}
                        cursor="pointer"
                      />
                    ))}
                  </Bar>
                  <Bar
                    dataKey="headroomPct"
                    stackId="cap"
                    fill="#F1F5F9"
                    radius={[0, 4, 4, 0]}
                    isAnimationActive={false}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* 4-Bucket Interactive Selector Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-slate-100">
            {snapshot.buckets.map((b) => {
              const isSelected = b.bucketId === selectedBucket.bucketId;
              const displayedPct =
                metricLens === 'FLUCTUATION'
                  ? b.fluctuationEngagementPct
                  : b.bubbleEngagementPct;
              return (
                <button
                  key={b.bucketId}
                  type="button"
                  data-testid={`recharts-bucket-btn-${b.bucketId}`}
                  onClick={() => setSelectedBucketId(b.bucketId)}
                  className={`p-4 text-right transition-colors space-y-2 ${
                    isSelected ? 'bg-slate-50/90' : 'bg-white hover:bg-slate-50/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-xs shrink-0"
                        style={{ backgroundColor: b.color }}
                      />
                      <span className="text-xs font-bold text-slate-900 truncate">
                        {b.shortNameFa}
                      </span>
                    </div>
                    <span
                      className={`text-[11px] font-bold whitespace-nowrap shrink-0 ${statusTextClass(
                        b.statusLevel
                      )}`}
                    >
                      {b.statusLabelFa}
                    </span>
                  </div>

                  <div className="flex items-baseline justify-between gap-2">
                    <div
                      dir="ltr"
                      className="text-xl font-bold font-mono tabular-nums text-slate-900"
                    >
                      {displayedPct.toFixed(1)}%
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono tabular-nums" dir="ltr">
                      {metricLens === 'FLUCTUATION'
                        ? `±${b.dailyBandCapPct.toFixed(1)}%`
                        : `Cap +${b.bubbleCapPct.toFixed(1)}%`}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 pt-1 border-t border-slate-100">
                    <span>
                      نوسان اوج:{' '}
                      <strong dir="ltr" className="font-mono tabular-nums text-slate-800">
                        {b.peakAbsChangePct.toFixed(2)}%
                      </strong>
                    </span>
                    <span>
                      حباب NAV:{' '}
                      <strong dir="ltr" className="font-mono tabular-nums text-slate-800">
                        {fmtSigned(b.avgNavBubblePct)}
                      </strong>
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Constituent Symbols Table for Selected Bucket */}
          <div className="px-5 py-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="font-bold text-slate-900">
                جزئیات نمادهای {selectedBucket.nameFa}
              </div>
              <div className="text-slate-500">
                وزن فعلی/هدف:{' '}
                <strong dir="ltr" className="font-mono tabular-nums text-slate-800">
                  {selectedBucket.currentWeightPct}% / {selectedBucket.targetWeightPct}%
                </strong>{' '}
                · سقف مجاز باکت:{' '}
                <strong dir="ltr" className="font-mono tabular-nums text-slate-800">
                  {selectedBucket.maxWeightPct}%
                </strong>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 text-slate-600 border-y border-slate-200">
                  <tr>
                    <th className="py-2 px-3 font-semibold">نماد</th>
                    <th className="py-2 px-3 font-semibold text-left">آخرین قیمت (تومان)</th>
                    <th className="py-2 px-3 font-semibold text-left">تغییر روزانه</th>
                    <th className="py-2 px-3 font-semibold text-left">دامنه مجاز</th>
                    <th className="py-2 px-3 font-semibold text-left">درگیری با سقف</th>
                    <th className="py-2 px-3 font-semibold text-left">حباب NAV</th>
                    <th className="py-2 px-3 font-semibold">وضعیت صف</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {selectedBucket.symbols.map((sym) => (
                    <tr key={sym.symbol} className="hover:bg-slate-50/70">
                      <td className="py-2 px-3">
                        <div className="font-bold text-slate-900">{sym.symbol}</div>
                        <div className="text-[11px] text-slate-500">{sym.nameFa}</div>
                      </td>
                      <td
                        dir="ltr"
                        className="py-2 px-3 text-left font-mono tabular-nums text-slate-900"
                      >
                        {sym.lastPriceToman > 0
                          ? Math.round(sym.lastPriceToman).toLocaleString('en-US')
                          : '—'}
                      </td>
                      <td
                        dir="ltr"
                        className={`py-2 px-3 text-left font-mono tabular-nums font-bold ${
                          sym.changePct > 0
                            ? 'text-emerald-700'
                            : sym.changePct < 0
                            ? 'text-rose-700'
                            : 'text-slate-600'
                        }`}
                      >
                        {fmtSigned(sym.changePct)}
                      </td>
                      <td
                        dir="ltr"
                        className="py-2 px-3 text-left font-mono tabular-nums text-slate-600"
                      >
                        ±{sym.dailyBandPct.toFixed(1)}%
                      </td>
                      <td
                        dir="ltr"
                        className={`py-2 px-3 text-left font-mono tabular-nums font-bold ${
                          sym.engagementPct >= 80
                            ? 'text-rose-700'
                            : sym.engagementPct >= 55
                            ? 'text-amber-700'
                            : 'text-slate-900'
                        }`}
                      >
                        {sym.engagementPct.toFixed(1)}%
                      </td>
                      <td
                        dir="ltr"
                        className={`py-2 px-3 text-left font-mono tabular-nums ${
                          sym.navBubblePct !== null && sym.navBubblePct >= 4
                            ? 'text-rose-700 font-bold'
                            : sym.navBubblePct !== null && sym.navBubblePct <= -1.5
                            ? 'text-emerald-700 font-bold'
                            : 'text-slate-700'
                        }`}
                      >
                        {fmtSigned(sym.navBubblePct)}
                      </td>
                      <td
                        className={`py-2 px-3 font-semibold ${
                          sym.queueStatus === 'BUY_LOCKED'
                            ? 'text-emerald-700'
                            : sym.queueStatus === 'SELL_LOCKED'
                            ? 'text-rose-700'
                            : 'text-slate-600'
                        }`}
                      >
                        {queueLabelFa(sym.queueStatus)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: Real-Time Session AreaChart */}
      {activeTab === 'TIMELINE' && (
        <div className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-800">
              روند لحظه‌ای پر شدن سقف نوسان ۴ باکت در طول جلسه معاملاتی (۰۹:۰۰ تا ۱۲:۳۰)
            </span>
            <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-600">
              {snapshot.buckets.map((b) => (
                <span key={b.bucketId} className="inline-flex items-center gap-1.5">
                  <span
                    className="w-2.5 h-0.5 inline-block"
                    style={{ backgroundColor: b.color }}
                  />
                  <span>{b.shortNameFa}</span>
                </span>
              ))}
            </div>
          </div>

          <div
            dir="ltr"
            data-testid="recharts-timeline-container"
            className="w-full h-[276px]"
          >
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={snapshot.timeline}
                margin={{ top: 14, right: 24, left: 4, bottom: 6 }}
              >
                <defs>
                  {snapshot.buckets.map((b) => (
                    <linearGradient
                      key={b.bucketId}
                      id={`grad-${b.bucketId}`}
                      x1="0"
                      y1="0"
                      x2="0"
                      y2="1"
                    >
                      <stop offset="5%" stopColor={b.color} stopOpacity={0.18} />
                      <stop offset="95%" stopColor={b.color} stopOpacity={0.01} />
                    </linearGradient>
                  ))}
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis
                  dataKey="timeLabel"
                  tick={{ fontSize: 11, fill: '#64748B', fontFamily: 'ui-monospace, monospace' }}
                  axisLine={{ stroke: '#CBD5E1' }}
                  tickLine={false}
                />
                <YAxis
                  domain={[0, 100]}
                  ticks={[0, 25, 50, 80, 100]}
                  tickFormatter={(v) => `${v}%`}
                  tick={{ fontSize: 11, fill: '#64748B', fontFamily: 'ui-monospace, monospace' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip content={<TimelineTooltip />} />
                <ReferenceLine
                  y={80}
                  stroke="#D97706"
                  strokeDasharray="4 3"
                  strokeWidth={1.25}
                />
                <ReferenceLine y={100} stroke="#E11D48" strokeWidth={1.25} />
                {snapshot.buckets.map((b) => (
                  <Area
                    key={b.bucketId}
                    type="monotone"
                    dataKey={b.bucketId}
                    name={b.shortNameFa}
                    stroke={b.color}
                    strokeWidth={2}
                    fill={`url(#grad-${b.bucketId})`}
                    isAnimationActive={false}
                  />
                ))}
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* TAB 3: Daily vs Monthly Gold ETF Bubble Analysis for Banker Online V31.4 */}
      {activeTab === 'GOLD_ANALYSIS' && (
        <div className="divide-y divide-slate-100 text-xs">
          <div className="p-5 grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="space-y-2.5">
              <div className="font-bold text-sm text-slate-900">
                ۱. محاسبه حباب روزانه صندوق طلا (NAV لحظه‌ای/تابلو)
              </div>
              <div
                dir="ltr"
                className="font-mono text-[11px] bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5 text-slate-800 overflow-x-auto"
              >
                {goldComparison.dailyFormulaTex}
              </div>
              <p className="text-slate-600 leading-relaxed">
                در هر لحظه از بازار، اختلاف بین آخرین قیمت معامله‌شده (<span dir="ltr" className="font-mono">P_last</span>) و ارزش خالص دارایی ابطالی (<span dir="ltr" className="font-mono">NAV_red</span>) اندازه‌گیری می‌شود. چون بازارگردان صندوق‌های شمش‌محور (عیار، کهربا) ظرف{' '}
                <strong className="text-slate-900">{goldComparison.dailyHalfLifeDays}</strong>{' '}
                اختلاف عرضه و تقاضا را تخلیه می‌کند، حباب روزانه بازتاب هیجان صف خرید/فروش کوتاه‌مدت است.
              </p>
            </div>

            <div className="space-y-2.5">
              <div className="font-bold text-sm text-slate-900">
                ۲. محاسبه حباب ماهانه صندوق طلا (میانگین ساختاری + حباب سکه)
              </div>
              <div
                dir="ltr"
                className="font-mono text-[11px] bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5 text-slate-800 overflow-x-auto"
              >
                {goldComparison.monthlyFormulaTex}
              </div>
              <p className="text-slate-600 leading-relaxed">
                میانگین ۲۱ جلسه معاملاتی (یک ماه) همراه با لایه دوم یعنی حباب ذاتی سکه امامی نسبت به دلار و اونس جهانی. این لایه با نیمه‌عمر{' '}
                <strong className="text-slate-900">{goldComparison.monthlyHalfLifeDays}</strong>{' '}
                ریسک ساختاری کل بازار طلا را می‌سنجد و مانع خروج عجولانه از هسته ۶۰٪ طلا روی نوسان‌های یک‌روزه می‌شود.
              </p>
            </div>
          </div>

          <div className="p-5 space-y-3">
            <div className="flex items-center gap-2 font-bold text-sm text-slate-900">
              <ShieldCheck className="w-4 h-4 text-teal-700 shrink-0" />
              <span>مزایای کلیدی حباب روزانه در استراتژی بنکدار آنلاین V31.4 (Gold-Home)</span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-5 pt-1">
              <div className="space-y-1">
                <div className="font-bold text-slate-900">
                  دروازه بازگشت مستقیم بورس به طلا (≤ +{goldComparison.v314DailyEntryCapPct}٪)
                </div>
                <p className="text-slate-600 leading-relaxed">
                  در V31.4 پس از سیو سود صندوق بخشی یا سهم صادراتی، نقدینگی فوراً به هسته طلا برمی‌گردد؛ رصد روزانه چک می‌کند حباب لحظه‌ای عیار/کهربا بالای +{goldComparison.v314DailyEntryCapPct}٪ نباشد تا سود چرخش در هیجان یک‌روزه طلا هدر نرود.
                </p>
              </div>
              <div className="space-y-1">
                <div className="font-bold text-slate-900">
                  بازتکمیل هوشمند هسته ۶۰٪ (≤ +{goldComparison.v314DailyReplenishCapPct}٪)
                </div>
                <p className="text-slate-600 leading-relaxed">
                  پنجره ۵ روزه بازتکمیل طلا از اخزا صرفاً در روزهایی اجرا می‌شود که حباب روزانه ≤ +{goldComparison.v314DailyReplenishCapPct}٪ باشد؛ این فیلتر سالانه حدود{' '}
                  <strong dir="ltr" className="font-mono tabular-nums text-teal-800">
                    +{goldComparison.estimatedAnnualSlippageSavedPct}%
                  </strong>{' '}
                  از پرداخت حباب اضافه جلوگیری می‌کند.
                </p>
              </div>
              <div className="space-y-1">
                <div className="font-bold text-slate-900">
                  شکار قله حباب بالای +{goldComparison.v314TrimTriggerPct}٪ با حفظ کف ۴۵٪
                </div>
                <p className="text-slate-600 leading-relaxed">
                  جهش‌های حباب NAV بالای +{goldComparison.v314TrimTriggerPct}٪ معمولاً فقط ۲ تا ۵ جلسه دوام دارند و در میانگین ماهانه محو می‌شوند؛ رصد روزانه امکان اصلاح دقیق ۱۵٪ به اخزا را دقیقاً در قله هیجان فراهم می‌کند.
                </p>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
