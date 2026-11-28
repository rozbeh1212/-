'use client';

import React, { useMemo, useState, useSyncExternalStore } from 'react';
import {
  AlertTriangle,
  ShieldAlert,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import { Line, LineChart, Tooltip, YAxis } from 'recharts';
import { PrecomputedMarket } from '@/lib/quant/backtestEngine';
import {
  buildLeveragedPanelData,
  LEVERAGED_NAV_BUBBLE_THRESHOLD_PCT,
  LeveragedEtfRow,
} from '@/lib/quant/leveragedAnalytics';
import { LiveStrategyId } from '@/lib/quant/liveSignalEngine';
import { GlossaryTerm } from './BankerGlossaryProvider';

interface LeveragedWavePanelProps {
  ctx: PrecomputedMarket;
  activeStrategyId?: LiveStrategyId;
  navInputsBySymbol: Record<string, string>;
  onChangeNavInput: (symbol: string, value: string) => void;
}

const emptySubscribe = () => () => {};

function useIsClient(): boolean {
  return useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
}

interface SparkTooltipProps {
  active?: boolean;
  payload?: Array<{
    payload?: {
      jDate?: string;
      priceToman?: number;
      pctFromBase?: number;
    };
  }>;
}

function SparklineTooltip({ active, payload }: SparkTooltipProps) {
  if (!active || !payload || !payload[0]?.payload) return null;
  const pt = payload[0].payload;
  const pct = pt.pctFromBase ?? 0;
  return (
    <div
      dir="rtl"
      className="bg-white/95 border border-slate-200 rounded-md px-2.5 py-1.5 shadow-sm text-[11px] text-slate-800 whitespace-nowrap"
    >
      <div className="font-mono text-slate-500" dir="ltr">
        {pt.jDate}
      </div>
      <div className="font-mono font-bold text-slate-900" dir="ltr">
        {(pt.priceToman ?? 0).toLocaleString('en-US')} T (
        <span className={pct >= 0 ? 'text-teal-700' : 'text-rose-700'}>
          {pct >= 0 ? '+' : ''}
          {pct.toFixed(1)}%
        </span>
        )
      </div>
    </div>
  );
}

function SparklineCell({
  row,
  isClient,
}: {
  row: LeveragedEtfRow;
  isClient: boolean;
}) {
  if (!row.hasData || row.sparklinePoints.length < 2) {
    return (
      <div className="text-[11px] text-slate-400 whitespace-nowrap">
        نیازمند آپلود CSV
      </div>
    );
  }

  const strokeColor =
    row.reboundStabilityTone === 'teal'
      ? '#0f766e'
      : row.reboundStabilityTone === 'rose'
      ? '#be123c'
      : '#b45309';

  const ret = row.return30dPct ?? 0;

  return (
    <div className="flex items-center gap-2.5" data-testid={`sparkline-${row.symbol}`}>
      <div
        dir="ltr"
        className="w-[116px] h-[34px] shrink-0 bg-slate-50/80 border border-slate-200/80 rounded p-[3px] block overflow-hidden"
      >
        {isClient ? (
          <LineChart
            width={108}
            height={28}
            data={row.sparklinePoints}
            margin={{ top: 2, right: 2, bottom: 2, left: 2 }}
          >
            <YAxis domain={['dataMin', 'dataMax']} hide />
            <Tooltip content={<SparklineTooltip />} />
            <Line
              type="monotone"
              dataKey="priceToman"
              stroke={strokeColor}
              strokeWidth={1.75}
              dot={false}
              isAnimationActive={false}
            />
          </LineChart>
        ) : (
          <span className="text-[10px] font-mono text-slate-400" dir="ltr">
            30D
          </span>
        )}
      </div>

      <div className="text-[11px] leading-tight min-w-[105px]">
        <div className="flex items-center gap-1.5">
          <span
            dir="ltr"
            className={`ltr-isolate font-mono font-bold ${
              ret >= 0 ? 'text-teal-700' : 'text-rose-700'
            }`}
          >
            {ret >= 0 ? '+' : ''}
            {ret.toFixed(1)}%
          </span>
          {row.volatility30dPct !== null && (
            <span
              dir="ltr"
              className="ltr-isolate font-mono text-slate-500"
              title="نوسان سالانه‌شده ۳۰ روز اخیر"
            >
              σ {row.volatility30dPct.toFixed(0)}%
            </span>
          )}
        </div>
        <div
          className={`text-[10px] font-medium mt-0.5 ${
            row.reboundStabilityTone === 'teal'
              ? 'text-teal-800'
              : row.reboundStabilityTone === 'rose'
              ? 'text-rose-700'
              : 'text-amber-800'
          }`}
        >
          {row.reboundStabilityLabelFa}
        </div>
      </div>
    </div>
  );
}

export default function LeveragedWavePanel({
  ctx,
  activeStrategyId,
  navInputsBySymbol,
  onChangeNavInput,
}: LeveragedWavePanelProps) {
  const isClient = useIsClient();
  const [marketPriceOverrides, setMarketPriceOverrides] = useState<
    Record<string, string>
  >({});

  const panelData = useMemo(
    () =>
      buildLeveragedPanelData(
        ctx,
        navInputsBySymbol,
        LEVERAGED_NAV_BUBBLE_THRESHOLD_PCT,
        marketPriceOverrides
      ),
    [ctx, navInputsBySymbol, marketPriceOverrides]
  );

  const sniperActive = Boolean(activeStrategyId && activeStrategyId !== 'v31_no_leveraged_sniper');
  const hasBubbleOver15 = panelData.flaggedBubbleRows.length > 0;

  return (
    <section
      aria-label="پنل رصد صندوق‌های اهرمی و شکارچی موج سالانه"
      data-testid="leveraged-wave-panel"
      className="bg-white border border-slate-200 rounded-xl overflow-hidden"
    >
      {/* Header */}
      <div className="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <TrendingUp className="w-4 h-4 text-teal-700 shrink-0" />
            <h3 className="text-sm sm:text-base font-bold text-slate-900">
              پنل شکارچی موج اهرمی (اهرم، شتاب، موج، توان، جهش، بیدار)
            </h3>
            {sniperActive && (
              <span className="text-[11px] font-semibold text-teal-800 bg-teal-50 border border-teal-200 px-2 py-0.5 rounded">
                شکارچی موج فعال است
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500">
            پایش نوسان ۳۰ روزه جهت تشخیص پایداری روند بازگشتی + هشدار قرمز حباب مثبت بیش از{' '}
            <span className="ltr-isolate font-mono font-semibold" dir="ltr">
              +15%
            </span>{' '}
            نسبت قیمت به NAV ابطال
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
          <div>
            پهنای بازار طلا:{' '}
            <strong
              dir="ltr"
              className={`ltr-isolate font-mono ${
                panelData.breadthGateOpen ? 'text-teal-700' : 'text-slate-900'
              }`}
            >
              {panelData.latestBreadthGoldPct !== null
                ? `${panelData.latestBreadthGoldPct.toFixed(1)}%`
                : '—'}
            </strong>{' '}
            <span className="text-[11px] text-slate-500">
              ({panelData.breadthGateOpen ? 'زیر ۲۵٪ — دروازه باز' : 'شرط کف < ۲۵٪'})
            </span>
          </div>
          <div>
            صندوق‌های واجد افت ≥ ۳۰٪:{' '}
            <strong className="ltr-isolate font-mono text-slate-900" dir="ltr">
              {panelData.eligibleDrawdownCount} / {panelData.loadedCount}
            </strong>
          </div>
        </div>
      </div>

      {/* Red Price-to-NAV > +15% Bubble Alert Widget */}
      <div className="px-5 pt-4">
        <div
          role={hasBubbleOver15 ? 'alert' : 'status'}
          data-testid="leveraged-nav-bubble-alert"
          className={`p-3.5 rounded-xl border text-xs transition-colors ${
            hasBubbleOver15
              ? 'bg-rose-50 border-rose-300 text-rose-950'
              : 'bg-slate-50 border-slate-200 text-slate-700'
          }`}
        >
          {hasBubbleOver15 ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-bold text-rose-900 text-sm">
                  <ShieldAlert className="w-5 h-5 text-rose-700 shrink-0" />
                  <span>
                    هشدار حباب مثبت بالای ۱۵٪ در صندوق‌های اهرمی ({panelData.flaggedBubbleRows.length}{' '}
                    نماد)
                  </span>
                </div>
                <span className="text-[11px] font-bold text-rose-800">
                  در این سطح حباب به هیچ وجه خرید پله جدید انجام ندهید
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {panelData.flaggedBubbleRows.map((row) => (
                  <div
                    key={row.symbol}
                    className="p-2.5 rounded-lg bg-white border border-rose-300 flex items-center justify-between gap-2"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0" />
                      <div className="min-w-0">
                        <div className="font-bold text-rose-950">{row.symbol}</div>
                        <div className="text-[11px] text-slate-600 font-mono" dir="ltr">
                          {Math.round(row.navStatus.livePriceRial).toLocaleString('en-US')} vs NAV{' '}
                          {Math.round(row.navStatus.navRial).toLocaleString('en-US')} R
                        </div>
                      </div>
                    </div>
                    <span
                      dir="ltr"
                      className="ltr-isolate font-mono font-bold text-rose-700 text-sm shrink-0"
                    >
                      +{row.navStatus.deviationPct.toFixed(1)}%
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-teal-700 shrink-0" />
                <span>
                  پایشگر حباب اهرمی فعال است: در حال حاضر هیچ صندوق اهرمی با حباب مثبت بالای{' '}
                  <strong className="ltr-isolate font-mono text-slate-900" dir="ltr">
                    +15%
                  </strong>{' '}
                  نسبت به NAV ابطال مشاهده نشد.
                </span>
              </div>
              <span className="text-[11px] text-slate-500">
                NAV بررسی‌شده:{' '}
                <strong className="ltr-isolate font-mono text-slate-800" dir="ltr">
                  {panelData.navCheckedCount} / {panelData.rows.length}
                </strong>
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Leveraged ETFs Table with 30D Sparkline + Live NAV Deviation */}
      <div className="p-5 overflow-x-auto">
        <table className="w-full min-w-[880px] text-xs text-right border border-slate-200 rounded-lg overflow-hidden">
          <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 whitespace-nowrap">
            <tr>
              <th className="py-2.5 px-3 font-medium">نماد اهرمی</th>
              <th className="py-2.5 px-3 font-medium">
                نوسان و روند ۳۰ روزه (<GlossaryTerm termId="sparkline">Sparkline</GlossaryTerm>)
              </th>
              <th className="py-2.5 px-3 font-medium text-left">
                <GlossaryTerm termId="drawdown">افت از سقف</GlossaryTerm> /{' '}
                <GlossaryTerm termId="gold_percentile">صدک طلا</GlossaryTerm>
              </th>
              <th className="py-2.5 px-3 font-medium text-left">قیمت تابلو (تومان / ریال)</th>
              <th className="py-2.5 px-3 font-medium">
                ورودی <GlossaryTerm termId="nav">NAV</GlossaryTerm> ابطال (ریال)
              </th>
              <th className="py-2.5 px-3 font-medium">
                نسبت قیمت به <GlossaryTerm termId="bubble">حباب NAV</GlossaryTerm> (سقف +۱۵٪)
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {panelData.rows.map((row) => {
              const isBubble = row.navStatus.isPositiveBubbleOver15;
              return (
                <tr
                  key={row.symbol}
                  data-testid={`lev-row-${row.symbol}`}
                  className={isBubble ? 'bg-rose-50/70' : 'hover:bg-slate-50/60'}
                >
                  <td className="py-2.5 px-3">
                    <div className="flex items-center gap-1.5">
                      {isBubble && (
                        <AlertTriangle
                          className="w-3.5 h-3.5 text-rose-700 shrink-0"
                          aria-label="هشدار حباب بالای ۱۵ درصد"
                        />
                      )}
                      <span className="font-bold text-slate-900">{row.symbol}</span>
                      <span
                        dir={row.hasData ? 'ltr' : 'rtl'}
                        className={`text-[10px] whitespace-nowrap ${
                          row.hasData
                            ? 'font-mono text-teal-700 font-semibold'
                            : 'text-slate-400'
                        }`}
                      >
                        {row.hasData ? `${row.barsCount}D` : '(بدون فایل)'}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">{row.nameFa}</div>
                  </td>

                  <td className="py-2.5 px-3">
                    <SparklineCell row={row} isClient={isClient} />
                  </td>

                  <td className="py-2.5 px-3 text-left font-mono tabular-nums" dir="ltr">
                    {row.hasData && row.drawdownFromPeakPct !== null ? (
                      <div>
                        <span
                          className={
                            row.isDrawdownEligible
                              ? 'font-bold text-amber-800'
                              : 'text-slate-700'
                          }
                        >
                          -{row.drawdownFromPeakPct.toFixed(1)}% DD
                        </span>
                        <div className="text-[10px] text-slate-500">
                          Gold Pct: {row.goldPct !== null ? `${row.goldPct.toFixed(1)}%` : '—'}
                        </div>
                      </div>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>

                  <td className="py-2.5 px-3 text-left font-mono tabular-nums" dir="ltr">
                    {row.hasData ? (
                      <div>
                        <div className="font-semibold text-slate-900">
                          {Math.round(row.latestPriceToman).toLocaleString('en-US')} T
                        </div>
                        <div className="text-[10px] text-slate-500">
                          {Math.round(row.latestPriceRial).toLocaleString('en-US')} R
                        </div>
                      </div>
                    ) : (
                      <input
                        type="text"
                        inputMode="numeric"
                        dir="ltr"
                        aria-label={`قیمت تابلو ${row.symbol} (ریال)`}
                        placeholder="250000"
                        value={marketPriceOverrides[row.symbol] ?? ''}
                        onChange={(e) =>
                          setMarketPriceOverrides((prev) => ({
                            ...prev,
                            [row.symbol]: e.target.value,
                          }))
                        }
                        className="w-32 px-2.5 py-1.5 text-xs font-mono border border-slate-200 rounded bg-white text-left placeholder:text-slate-400"
                      />
                    )}
                  </td>

                  <td className="py-2.5 px-3">
                    <input
                      type="text"
                      inputMode="numeric"
                      dir="ltr"
                      data-testid={`lev-nav-input-${row.symbol}`}
                      aria-label={`NAV ابطال ${row.symbol} (ریال)`}
                      placeholder={
                        row.latestPriceRial > 0
                          ? String(Math.round(row.latestPriceRial))
                          : '200000'
                      }
                      value={navInputsBySymbol[row.symbol] ?? row.navInputRaw}
                      onChange={(e) => onChangeNavInput(row.symbol, e.target.value)}
                      className={`w-36 px-2.5 py-1.5 text-xs font-mono tabular-nums rounded-md border bg-white placeholder:text-slate-400 ${
                        isBubble
                          ? 'border-rose-400 text-rose-900 font-semibold'
                          : 'border-slate-200 text-slate-900'
                      }`}
                    />
                    {row.navStatus.unitMismatchWarning && (
                      <div className="text-[10px] text-amber-800 mt-0.5 max-w-[160px]">
                        احتمال اشتباه ریال/تومان
                      </div>
                    )}
                  </td>

                  <td className="py-2.5 px-3">
                    {row.navStatus.status === 'BUBBLE_OVER_15' ? (
                      <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-rose-100 border border-rose-300 text-rose-900 font-bold">
                        <AlertTriangle className="w-3.5 h-3.5 text-rose-700 shrink-0" />
                        <span className="ltr-isolate font-mono" dir="ltr">
                          +{row.navStatus.deviationPct.toFixed(1)}%
                        </span>
                        <span>حباب خطرناک</span>
                      </div>
                    ) : row.navStatus.hasNav && !row.navStatus.isInvalidNav && row.navStatus.status !== 'MISSING_MARKET_PRICE' ? (
                      <span
                        dir="ltr"
                        className={`ltr-isolate font-mono font-semibold ${
                          row.navStatus.deviationPct < 0 ? 'text-teal-700' : 'text-slate-700'
                        }`}
                      >
                        {row.navStatus.deviationPct >= 0 ? '+' : ''}
                        {row.navStatus.deviationPct.toFixed(1)}% ({row.navStatus.status === 'DISCOUNT' ? 'تخفیف' : 'مجاز'})
                      </span>
                    ) : row.navStatus.status === 'INVALID_NAV' ? (
                      <span className="text-rose-700 font-medium">عدد نامعتبر</span>
                    ) : row.navStatus.status === 'MISSING_MARKET_PRICE' ? (
                      <span className="text-amber-800">قیمت تابلو (ریال) را وارد کنید</span>
                    ) : row.vwma20DeviationPct !== null ? (
                      <span className="text-[11px] text-slate-500">
                        فاصله از میانگین ۲۰روزه:{' '}
                        <span className="ltr-isolate font-mono" dir="ltr">
                          {row.vwma20DeviationPct >= 0 ? '+' : ''}
                          {row.vwma20DeviationPct.toFixed(1)}%
                        </span>
                      </span>
                    ) : (
                      <span className="text-slate-400">NAV وارد نشده</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
