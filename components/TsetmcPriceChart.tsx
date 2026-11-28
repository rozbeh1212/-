'use client';

import React, { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  Area,
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Activity,
  CandlestickChart,
  Database,
  Info,
  LineChart as LineChartIcon,
  RefreshCw,
  WifiOff,
} from 'lucide-react';
import { PrecomputedMarket } from '@/lib/quant/backtestEngine';
import { rialToToman } from '@/lib/quant/persianFormat';
import { resolveAssetSpec } from '@/lib/quant/registry';
import {
  buildLocalFallbackDailyCandles,
  DEFAULT_TSETMC_WATCHLIST,
  normalizePersianSymbol,
  TsetmcDailyCandle,
  TsetmcFeedStatus,
  TsetmcHistoryResponse,
  TsetmcMicroDataStatus,
  TSETMC_MICRO_DATA_STATUS,
} from '@/lib/quant/tsetmcService';

interface TsetmcPriceChartProps {
  marketCtx?: PrecomputedMarket;
  defaultSymbol?: string;
  onGoToDataTab?: () => void;
}

type ChartMode = 'candlestick' | 'line';
type TimeframeLimit = 30 | 60 | 90 | 180;

interface ChartCandleDatum extends TsetmcDailyCandle {
  candleRange: [number, number];
}

interface CandlestickBarShapeProps {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  payload?: ChartCandleDatum;
}

const emptySubscribe = () => () => {};

function useIsClient(): boolean {
  return useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
}

function formatTomanNum(val: number): string {
  if (!Number.isFinite(val)) return '0';
  return Number.isInteger(val)
    ? val.toLocaleString('en-US')
    : val.toLocaleString('en-US', { maximumFractionDigits: 1 });
}

function formatAxisTickToman(val: number): string {
  if (!Number.isFinite(val)) return '0';
  if (Math.abs(val) >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
  if (Math.abs(val) >= 10_000) return `${(val / 1_000).toFixed(1)}K`;
  return Math.round(val).toLocaleString('en-US');
}

function formatCompactVolume(vol: number): string {
  if (!Number.isFinite(vol) || vol <= 0) return '0';
  if (vol >= 1_000_000_000) return `${(vol / 1_000_000_000).toFixed(2)}B`;
  if (vol >= 1_000_000) return `${(vol / 1_000_000).toFixed(2)}M`;
  if (vol >= 1_000) return `${(vol / 1_000).toFixed(1)}K`;
  return Math.round(vol).toLocaleString('en-US');
}

function CandlestickBarShape({
  x = 0,
  y = 0,
  width = 0,
  height = 0,
  payload,
}: CandlestickBarShapeProps) {
  if (!payload || !Number.isFinite(x) || !Number.isFinite(y) || width <= 0) {
    return null;
  }

  const { highToman, lowToman, openToman, closeToman } = payload;
  const span = highToman - lowToman;
  const isBull = closeToman >= openToman;
  const strokeColor = isBull ? '#0f766e' : '#dc2626';
  const fillColor = isBull ? '#0f766e' : '#dc2626';

  const centerX = x + width / 2;
  const bodyWidth = Math.max(3, Math.min(12, width * 0.66));
  const bodyX = centerX - bodyWidth / 2;

  if (span <= 0 || height <= 0) {
    return (
      <g>
        <line
          x1={bodyX}
          x2={bodyX + bodyWidth}
          y1={y}
          y2={y}
          stroke={strokeColor}
          strokeWidth={2}
        />
      </g>
    );
  }

  const priceToY = (price: number) =>
    y + ((highToman - price) / span) * height;

  const wickTopY = y;
  const wickBottomY = y + height;
  const openY = priceToY(openToman);
  const closeY = priceToY(closeToman);
  const bodyTopY = Math.min(openY, closeY);
  const bodyBottomY = Math.max(openY, closeY);
  const bodyHeight = Math.max(2, bodyBottomY - bodyTopY);

  return (
    <g>
      <line
        x1={centerX}
        x2={centerX}
        y1={wickTopY}
        y2={wickBottomY}
        stroke={strokeColor}
        strokeWidth={1.35}
      />
      <rect
        x={bodyX}
        y={bodyTopY}
        width={bodyWidth}
        height={bodyHeight}
        fill={fillColor}
        stroke={strokeColor}
        strokeWidth={0.8}
        rx={1}
      />
    </g>
  );
}

interface PriceTooltipEntry {
  payload?: ChartCandleDatum;
}

function PriceChartTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: PriceTooltipEntry[];
}) {
  if (!active || !payload || payload.length === 0) return null;
  const row = payload[0]?.payload;
  if (!row) return null;

  const isPos = row.changePct > 0.005;
  const isNeg = row.changePct < -0.005;

  return (
    <div
      dir="rtl"
      className="bg-white/95 border border-slate-200 rounded-lg px-3.5 py-2.5 shadow-sm text-xs text-slate-800 min-w-[215px]"
    >
      <div className="font-semibold text-slate-900 pb-1.5 mb-1.5 border-b border-slate-100 flex items-center justify-between gap-3">
        <span>تاریخ شمسی:</span>
        <span className="ltr-isolate font-mono" dir="ltr">
          {row.jDate}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px]">
        <div className="flex items-center justify-between gap-2">
          <span className="text-slate-500">اولین:</span>
          <span className="ltr-isolate font-mono font-medium" dir="ltr">
            {formatTomanNum(row.openToman)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-slate-500">بیشترین:</span>
          <span className="ltr-isolate font-mono font-medium text-teal-700" dir="ltr">
            {formatTomanNum(row.highToman)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-slate-500">آخرین:</span>
          <span className="ltr-isolate font-mono font-semibold text-slate-900" dir="ltr">
            {formatTomanNum(row.closeToman)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-slate-500">کمترین:</span>
          <span className="ltr-isolate font-mono font-medium text-rose-700" dir="ltr">
            {formatTomanNum(row.lowToman)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-slate-500">پایانی:</span>
          <span className="ltr-isolate font-mono font-medium" dir="ltr">
            {formatTomanNum(row.finalToman)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-slate-500">تغییر:</span>
          <span
            dir="ltr"
            className={`ltr-isolate font-mono font-semibold ${
              isPos ? 'text-teal-700' : isNeg ? 'text-rose-700' : 'text-slate-600'
            }`}
          >
            {row.changePct >= 0 ? '+' : ''}
            {row.changePct.toFixed(2)}%
          </span>
        </div>
      </div>

      <div className="mt-1.5 pt-1.5 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-600">
        <span>حجم روزانه:</span>
        <span className="ltr-isolate font-mono font-medium" dir="ltr">
          {formatCompactVolume(row.volume)}
        </span>
      </div>
    </div>
  );
}

export default function TsetmcPriceChart({
  marketCtx,
  defaultSymbol = 'عیار',
  onGoToDataTab,
}: TsetmcPriceChartProps) {
  const isClient = useIsClient();
  const [selectedSymbol, setSelectedSymbol] = useState<string>(
    normalizePersianSymbol(defaultSymbol) || 'عیار'
  );
  const [chartMode, setChartMode] = useState<ChartMode>('candlestick');
  const [timeframe, setTimeframe] = useState<TimeframeLimit>(90);
  const [refreshNonce, setRefreshNonce] = useState(0);

  const [historyState, setHistoryState] = useState<{
    key: string;
    data: TsetmcHistoryResponse;
  } | null>(null);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);

  const activeRequestKey = `${selectedSymbol}::${timeframe}`;
  const historyData =
    historyState && historyState.key === activeRequestKey ? historyState.data : null;
  const isLoading = historyData === null;

  const symbolOptions = useMemo(() => {
    const ordered: string[] = [];
    const seen = new Set<string>();
    const addSym = (raw: string) => {
      const clean = normalizePersianSymbol(raw);
      if (!clean || clean === '__GOLD_COMPOSITE__' || seen.has(clean)) return;
      seen.add(clean);
      ordered.push(clean);
    };

    for (const s of DEFAULT_TSETMC_WATCHLIST) addSym(s);
    for (const s of ['لوتوس', 'متال', 'پالایش', 'نهال']) addSym(s);
    if (marketCtx?.datasets) {
      for (const s of Object.keys(marketCtx.datasets)) addSym(s);
    }

    return ordered.map((sym) => ({
      symbol: sym,
      nameFa: resolveAssetSpec(sym)?.nameFa ?? sym,
    }));
  }, [marketCtx]);

  const fetchHistory = useCallback(
    async (symbol: string, limit: TimeframeLimit, forceRefresh: boolean) => {
      const url = `/api/tsetmc/history?symbol=${encodeURIComponent(
        symbol
      )}&limit=${limit}${forceRefresh ? '&refresh=1' : ''}`;
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) {
        throw new Error(`HTTP_${res.status}`);
      }
      return (await res.json()) as TsetmcHistoryResponse;
    },
    []
  );

  useEffect(() => {
    let cancelled = false;
    const forceRefresh = refreshNonce > 0;

    fetchHistory(selectedSymbol, timeframe, forceRefresh)
      .then((payload) => {
        if (!cancelled) {
          setHistoryState({ key: activeRequestKey, data: payload });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setHistoryState({
            key: activeRequestKey,
            data: {
              status: 'UNREACHABLE',
              symbol: selectedSymbol,
              nameFa: resolveAssetSpec(selectedSymbol)?.nameFa ?? selectedSymbol,
              sourceLabelFa: 'خطا در اتصال به سرویس تاریخچه TSETMC',
              errorMessageFa:
                'دریافت تاریخچه کندل از سرور انجام نشد؛ در صورت بارگذاری فایل محلی، داده‌های فایل نمایش داده می‌شوند.',
              candles: [],
              microDataStatus: TSETMC_MICRO_DATA_STATUS,
              fetchedAt: new Date().toISOString(),
              cacheHit: false,
              upstreamBase: 'https://cdn.tsetmc.com',
            },
          });
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsRefreshing(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [selectedSymbol, timeframe, refreshNonce, activeRequestKey, fetchHistory]);

  const handleManualRefresh = () => {
    setIsRefreshing(true);
    setRefreshNonce((n) => n + 1);
  };

  const localFallbackCandles = useMemo(
    () => buildLocalFallbackDailyCandles(marketCtx, selectedSymbol, timeframe),
    [marketCtx, selectedSymbol, timeframe]
  );

  const liveCandles = useMemo(
    () => historyData?.candles ?? [],
    [historyData]
  );
  const usingLocalFallback = liveCandles.length === 0 && localFallbackCandles.length > 0;
  const activeCandles = usingLocalFallback ? localFallbackCandles : liveCandles;

  const chartData: ChartCandleDatum[] = useMemo(
    () =>
      activeCandles.map((c) => ({
        ...c,
        candleRange: [c.lowToman, c.highToman],
      })),
    [activeCandles]
  );

  const navToman =
    historyData?.latestNavRial && historyData.latestNavRial > 0
      ? rialToToman(historyData.latestNavRial)
      : null;

  const { yMin, yMax } = useMemo(() => {
    if (chartData.length === 0) return { yMin: 0, yMax: 100 };
    let minVal = Infinity;
    let maxVal = -Infinity;
    for (const c of chartData) {
      if (c.lowToman < minVal) minVal = c.lowToman;
      if (c.highToman > maxVal) maxVal = c.highToman;
      if (c.finalToman < minVal) minVal = c.finalToman;
      if (c.finalToman > maxVal) maxVal = c.finalToman;
    }
    if (navToman !== null && Number.isFinite(navToman) && navToman > 0) {
      // Only include NAV reference inside domain if within reasonable range (not pre-split distortion)
      if (navToman >= minVal * 0.7 && navToman <= maxVal * 1.3) {
        minVal = Math.min(minVal, navToman);
        maxVal = Math.max(maxVal, navToman);
      }
    }
    const pad = Math.max(5, (maxVal - minVal) * 0.06);
    return {
      yMin: Math.max(0, Math.floor(minVal - pad)),
      yMax: Math.ceil(maxVal + pad),
    };
  }, [chartData, navToman]);

  const latestCandle = chartData.length > 0 ? chartData[chartData.length - 1] : null;
  const periodChangePct = useMemo(() => {
    if (chartData.length < 2) return latestCandle?.changePct ?? 0;
    const first = chartData[0].openToman || chartData[0].closeToman;
    const last = chartData[chartData.length - 1].closeToman;
    if (!first || first <= 0) return 0;
    return ((last - first) / first) * 100;
  }, [chartData, latestCandle]);

  const upstreamStatus: TsetmcFeedStatus = historyData?.status ?? 'LOADING';
  const isLive = upstreamStatus === 'LIVE' && !usingLocalFallback && chartData.length > 0;
  const microStatus: TsetmcMicroDataStatus =
    historyData?.microDataStatus ?? TSETMC_MICRO_DATA_STATUS;

  const isLatestBull = (latestCandle?.changePct ?? 0) >= 0;

  return (
    <section
      aria-label="نمودار قیمت زنده TSETMC"
      data-testid="tsetmc-price-chart-panel"
      className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4"
    >
      {/* Top Header & Interactive Controls */}
      <div className="flex flex-col gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-sm sm:text-base font-semibold text-slate-900">
            {isLive ? (
              <Activity className="w-4 h-4 text-teal-700 shrink-0" />
            ) : usingLocalFallback ? (
              <Database className="w-4 h-4 text-amber-700 shrink-0" />
            ) : (
              <WifiOff className="w-4 h-4 text-slate-500 shrink-0" />
            )}
            <span>نمودار تاریخچه قیمت واقعی (TSETMC) — {selectedSymbol}</span>
          </div>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500">
            <span
              data-testid="tsetmc-chart-source-label"
              className={
                isLive
                  ? 'text-teal-700 font-medium'
                  : usingLocalFallback
                  ? 'text-amber-700 font-medium'
                  : 'text-slate-600'
              }
            >
              {isLive
                ? `دیتای زنده TSETMC (${chartData.length} کندل روزانه واقعی)`
                : usingLocalFallback
                ? `داده فایل واقعی بارگذاری‌شده (${chartData.length} کندل)`
                : isLoading
                ? 'در حال دریافت کندل‌های واقعی از TSETMC...'
                : historyData?.sourceLabelFa ?? 'عدم دریافت دیتا'}
            </span>
            {historyData?.nameFa && (
              <>
                <span aria-hidden="true">·</span>
                <span>{historyData.nameFa}</span>
              </>
            )}
            {navToman !== null && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-slate-700">
                  NAV ابطال:{' '}
                  <span className="ltr-isolate font-mono font-medium" dir="ltr">
                    {formatTomanNum(navToman)} T
                  </span>
                </span>
              </>
            )}
          </div>
        </div>

        {/* Controls Bar */}
        <div className="flex flex-wrap items-center gap-2 lg:shrink-0">
          {/* Symbol Selector */}
          <label htmlFor="tsetmc-chart-symbol" className="sr-only">
            انتخاب نماد نمودار TSETMC
          </label>
          <select
            id="tsetmc-chart-symbol"
            data-testid="tsetmc-chart-symbol-select"
            value={selectedSymbol}
            onChange={(e) => setSelectedSymbol(e.target.value)}
            className="h-9 w-full sm:w-auto sm:max-w-[205px] px-2.5 text-xs font-medium text-slate-800 bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-teal-600 truncate"
          >
            {symbolOptions.map((opt) => (
              <option key={opt.symbol} value={opt.symbol}>
                {opt.symbol} — {opt.nameFa}
              </option>
            ))}
          </select>

          {/* Chart Type Toggle: Candlestick vs Line */}
          <div
            role="group"
            aria-label="نوع نمایش نمودار"
            className="inline-flex items-center p-0.5 bg-slate-100 rounded-lg border border-slate-200/80"
          >
            <button
              type="button"
              data-testid="tsetmc-mode-candlestick-btn"
              aria-pressed={chartMode === 'candlestick'}
              onClick={() => setChartMode('candlestick')}
              className={`h-8 px-2.5 text-xs font-medium rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                chartMode === 'candlestick'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <CandlestickChart className="w-3.5 h-3.5 shrink-0" />
              <span>کندل‌ستیک</span>
            </button>
            <button
              type="button"
              data-testid="tsetmc-mode-line-btn"
              aria-pressed={chartMode === 'line'}
              onClick={() => setChartMode('line')}
              className={`h-8 px-2.5 text-xs font-medium rounded-md transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                chartMode === 'line'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <LineChartIcon className="w-3.5 h-3.5 shrink-0" />
              <span>خطی</span>
            </button>
          </div>

          {/* Timeframe Selector */}
          <div
            role="group"
            aria-label="بازه زمانی نمودار"
            className="inline-flex items-center p-0.5 bg-slate-100 rounded-lg border border-slate-200/80"
          >
            {([30, 60, 90, 180] as const).map((days) => (
              <button
                key={days}
                type="button"
                data-testid={`tsetmc-tf-${days}-btn`}
                aria-pressed={timeframe === days}
                onClick={() => setTimeframe(days)}
                className={`h-8 px-2.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap tabular-nums ${
                  timeframe === days
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {days} روز
              </button>
            ))}
          </div>

          {/* Refresh Button */}
          <button
            type="button"
            data-testid="tsetmc-chart-refresh-btn"
            aria-label="به‌روزرسانی نمودار قیمت TSETMC"
            disabled={isRefreshing || isLoading}
            onClick={handleManualRefresh}
            className="h-9 px-3 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-50 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin text-teal-700' : ''}`}
            />
            <span>بروزرسانی</span>
          </button>
        </div>
      </div>

      {/* Latest OHLC Strip */}
      {latestCandle && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 py-2.5 px-3 bg-slate-50/80 border border-slate-100 rounded-lg text-xs">
          <div>
            <div className="text-[11px] text-slate-500">آخرین معامله ({latestCandle.jDate})</div>
            <div className="mt-0.5 flex items-baseline gap-1.5 font-mono tabular-nums font-bold text-slate-900" dir="ltr">
              <span>{formatTomanNum(latestCandle.closeToman)} T</span>
              <span
                className={`text-[11px] font-semibold ${
                  isLatestBull ? 'text-teal-700' : 'text-rose-700'
                }`}
              >
                ({latestCandle.changePct >= 0 ? '+' : ''}
                {latestCandle.changePct.toFixed(2)}%)
              </span>
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500">قیمت پایانی</div>
            <div className="mt-0.5 font-mono tabular-nums font-semibold text-slate-800" dir="ltr">
              {formatTomanNum(latestCandle.finalToman)} T
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500">اولین / بازگشایی</div>
            <div className="mt-0.5 font-mono tabular-nums font-semibold text-slate-800" dir="ltr">
              {formatTomanNum(latestCandle.openToman)} T
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500">بازه روز (کف تا سقف)</div>
            <div className="mt-0.5 font-mono tabular-nums text-slate-800" dir="ltr">
              {formatTomanNum(latestCandle.lowToman)} – {formatTomanNum(latestCandle.highToman)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500">حجم روز</div>
            <div className="mt-0.5 font-mono tabular-nums font-semibold text-slate-800" dir="ltr">
              {formatCompactVolume(latestCandle.volume)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500">بازده کل بازه {chartData.length} روزه</div>
            <div
              dir="ltr"
              className={`mt-0.5 font-mono tabular-nums font-bold ${
                periodChangePct >= 0 ? 'text-teal-700' : 'text-rose-700'
              }`}
            >
              {periodChangePct >= 0 ? '+' : ''}
              {periodChangePct.toFixed(2)}%
            </div>
          </div>
        </div>
      )}

      {/* Recharts Canvas Area */}
      <div className="w-full h-[310px] sm:h-[340px]" dir="ltr">
        {isLoading && chartData.length === 0 ? (
          <div
            dir="rtl"
            className="w-full h-full rounded-lg border border-dashed border-slate-200 bg-slate-50/70 flex flex-col items-center justify-center gap-2 text-xs text-slate-500"
          >
            <RefreshCw className="w-5 h-5 text-teal-700 animate-spin" />
            <span>در حال بارگذاری کندل‌های واقعی «{selectedSymbol}» از TSETMC...</span>
          </div>
        ) : chartData.length === 0 ? (
          <div
            dir="rtl"
            className="w-full h-full rounded-lg border border-dashed border-slate-200 bg-slate-50/70 flex flex-col items-center justify-center gap-3 p-4 text-center"
          >
            <WifiOff className="w-6 h-6 text-slate-400" />
            <div className="space-y-1 max-w-md">
              <div className="text-sm font-semibold text-slate-800">
                داده قیمتی واقعی برای «{selectedSymbol}» دریافت نشد
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                {historyData?.errorMessageFa ??
                  'اتصال به سرور TSETMC برقرار نشد و فایل CSV/ZIP محلی نیز برای این نماد بارگذاری نشده است (هیچ داده مصنوعی‌ای ساخته نمی‌شود).'}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={handleManualRefresh}
                className="px-3 py-1.5 text-xs font-medium bg-teal-700 hover:bg-teal-800 text-white rounded-lg transition-colors"
              >
                تلاش مجدد دریافت زنده
              </button>
              {onGoToDataTab && (
                <button
                  type="button"
                  onClick={onGoToDataTab}
                  className="px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-lg transition-colors"
                >
                  بارگذاری ZIP از تلگرام
                </button>
              )}
            </div>
          </div>
        ) : !isClient ? (
          <div className="w-full h-full rounded-lg bg-slate-50 border border-slate-100" />
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart
              data={chartData}
              margin={{ top: 10, right: 12, left: 6, bottom: 4 }}
            >
              <defs>
                <linearGradient id="tsetmcPriceFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#0f766e" stopOpacity={0.22} />
                  <stop offset="95%" stopColor="#0f766e" stopOpacity={0.01} />
                </linearGradient>
              </defs>
              <CartesianGrid
                strokeDasharray="3 3"
                stroke="#e2e8f0"
                vertical={false}
              />
              <XAxis
                dataKey="jDate"
                tick={{ fontSize: 11, fill: '#64748b' }}
                tickLine={false}
                axisLine={{ stroke: '#cbd5e1' }}
                minTickGap={28}
              />
              <YAxis
                domain={[yMin, yMax]}
                tickFormatter={formatAxisTickToman}
                tick={{ fontSize: 11, fill: '#64748b' }}
                tickLine={false}
                axisLine={false}
                width={58}
              />
              <Tooltip
                content={<PriceChartTooltip />}
                cursor={{ stroke: '#94a3b8', strokeDasharray: '3 3' }}
              />
              {navToman !== null && navToman >= yMin && navToman <= yMax && (
                <ReferenceLine
                  y={navToman}
                  stroke="#0284c7"
                  strokeDasharray="4 4"
                  label={{
                    value: `NAV ${formatTomanNum(navToman)}`,
                    position: 'insideTopLeft',
                    fill: '#0369a1',
                    fontSize: 10,
                  }}
                />
              )}

              {chartMode === 'candlestick' ? (
                <Bar
                  dataKey="candleRange"
                  name="کندل روزانه"
                  isAnimationActive={false}
                  shape={<CandlestickBarShape />}
                />
              ) : (
                <>
                  <Area
                    type="monotone"
                    dataKey="closeToman"
                    name="آخرین قیمت (تومان)"
                    stroke="#0f766e"
                    strokeWidth={2}
                    fill="url(#tsetmcPriceFill)"
                    isAnimationActive={false}
                    dot={false}
                    activeDot={{ r: 4, fill: '#0f766e' }}
                  />
                  <Line
                    type="monotone"
                    dataKey="finalToman"
                    name="قیمت پایانی (تومان)"
                    stroke="#475569"
                    strokeWidth={1.5}
                    strokeDasharray="4 4"
                    dot={false}
                    isAnimationActive={false}
                  />
                </>
              )}
            </ComposedChart>
          </ResponsiveContainer>
        )}
      </div>

      {/* Honest Data Availability / Micro-Data Footer Notice */}
      <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
        <div className="flex items-start sm:items-center gap-1.5 min-w-0">
          <Info className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5 sm:mt-0" />
          <span className="leading-relaxed">
            {microStatus.summaryFa}
          </span>
        </div>
        {onGoToDataTab && (
          <button
            type="button"
            onClick={onGoToDataTab}
            className="text-teal-800 hover:text-teal-900 font-medium underline underline-offset-4 whitespace-nowrap shrink-0"
          >
            آپلود یا سینک ZIP تلگرام
          </button>
        )}
      </div>
    </section>
  );
}
