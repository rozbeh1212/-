'use client';

import React, { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ALLOCATION_PRESETS,
  AllocationScopeMode,
  computePortfolioAllocationSnapshot,
  saveTargetAllocationToVault,
} from '@/lib/quant/allocationVisualizer';
import { PrecomputedMarket } from '@/lib/quant/backtestEngine';
import { formatScaledCapital } from '@/lib/quant/persianFormat';
import { VaultState } from '@/lib/quant/types';
import ConceptHint from '@/components/ConceptHint';
import {
  ArrowLeftRight,
  CheckCircle2,
  PieChart as PieChartIcon,
  Save,
  SlidersHorizontal,
} from 'lucide-react';

interface PortfolioAllocation6040CardProps {
  ctx: PrecomputedMarket;
  vault: VaultState;
  onUpdateVault: (next: VaultState, pushUndo?: boolean) => void;
  onNotifyAction?: (msgFa: string) => void;
}

export default function PortfolioAllocation6040Card({
  ctx,
  vault,
  onUpdateVault,
  onNotifyAction,
}: PortfolioAllocation6040CardProps) {
  const savedEquityPct = vault.targetAllocation?.equityPct ?? 60;
  const [sliderEquityPct, setSliderEquityPct] = useState<number>(savedEquityPct);
  const [scopeMode, setScopeMode] = useState<AllocationScopeMode>('ACTIVE_60_40');
  const [includeGoldPark, setIncludeGoldPark] = useState<boolean>(true);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const snapshot = useMemo(
    () =>
      computePortfolioAllocationSnapshot({
        vault,
        ctx,
        targetEquityPct: sliderEquityPct,
        scopeMode,
        includeGoldParkInRiskSide: includeGoldPark,
      }),
    [vault, ctx, sliderEquityPct, scopeMode, includeGoldPark]
  );

  // Donut chart data (ensure non-empty slice fallback if pool is 0)
  const donutData = useMemo(() => {
    const nonZero = snapshot.slices.filter((s) => s.valueToman > 0);
    if (nonZero.length > 0) {
      return nonZero.map((s) => ({
        name: s.shortLabelFa,
        fullName: s.labelFa,
        value: Math.round(s.valueToman),
        pct: Number(s.actualPct.toFixed(1)),
        color: s.color,
      }));
    }
    return [
      {
        name: 'سهام (هدف)',
        fullName: 'سهام (هدف)',
        value: snapshot.targetEquityPct,
        pct: snapshot.targetEquityPct,
        color: '#0f766e',
      },
      {
        name: 'درآمد ثابت (هدف)',
        fullName: 'درآمد ثابت (هدف)',
        value: snapshot.targetFixedPct,
        pct: snapshot.targetFixedPct,
        color: '#0284c7',
      },
    ];
  }, [snapshot]);

  // Target vs Actual comparison bar chart data
  const comparisonBarData = useMemo(
    () => [
      {
        name: includeGoldPark ? 'سهام و رشدی' : 'سهام',
        فعلی: Number(snapshot.actualEquityInPoolPct.toFixed(1)),
        هدف: snapshot.targetEquityPct,
      },
      {
        name: 'درآمد ثابت',
        فعلی: Number(snapshot.actualFixedInPoolPct.toFixed(1)),
        هدف: snapshot.targetFixedPct,
      },
    ],
    [
      includeGoldPark,
      snapshot.actualEquityInPoolPct,
      snapshot.actualFixedInPoolPct,
      snapshot.targetEquityPct,
      snapshot.targetFixedPct,
    ]
  );

  const hasUnsavedChange = sliderEquityPct !== savedEquityPct;

  const handleSaveTargetOnly = () => {
    const nextVault = saveTargetAllocationToVault(vault, ctx, {
      targetEquityPct: sliderEquityPct,
      alsoRebalanceGoldParkVsFixed: false,
    });
    onUpdateVault(nextVault, true);
    const msg = `نسبت هدف سبد روی ${sliderEquityPct}٪ سهام / ${100 - sliderEquityPct}٪ درآمد ثابت ذخیره شد.`;
    setSavedNotice(msg);
    onNotifyAction?.(msg);
  };

  const handleApplyToLiquidityPark = () => {
    const nextVault = saveTargetAllocationToVault(vault, ctx, {
      targetEquityPct: sliderEquityPct,
      alsoRebalanceGoldParkVsFixed: true,
    });
    onUpdateVault(nextVault, true);
    const msg = `تخصیص پارک رشدی (${sliderEquityPct}٪) و درآمد ثابت (${100 - sliderEquityPct}٪) روی نقدینگی سبد اعمال شد.`;
    setSavedNotice(msg);
    onNotifyAction?.(msg);
  };

  return (
    <section
      aria-label="ابزار بصری‌سازی و تنظیم وزن سبد ۶۰ به ۴۰"
      data-testid="portfolio-6040-visualizer"
      className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5"
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <PieChartIcon className="w-4 h-4 text-teal-700 shrink-0" />
            <h2 className="text-base font-bold text-slate-900">
              بصری‌سازی و تنظیم زنده سبد ۶۰/۴۰ (سهام و درآمد ثابت)
            </h2>
            <ConceptHint
              titleFa="مدیریت پویا و بصری سبد ۶۰/۴۰"
              plainFa="درصد فعلی دارایی‌های شما را در لحظه با وزن هدف مقایسه می‌کند. با کشیدن اسلایدر می‌توانید سهم سهام (بخش رشدی) و درآمد ثابت را دقیق تنظیم کنید تا برنامه بلافاصله مبلغ جابه‌جایی لازم به تومان را محاسبه کند."
              iranContextFa="در ساختار V28.1، بخشی از لشکر ۵۰ میلیاردی تا زمان صدور سیگنال خرید سهم، در پارک طلا نگهداری می‌شود. با تیک زیر اسلایدر می‌توانید انتخاب کنید پارک طلا جزو بخش رشدی (۶۰٪) حساب شود یا جداگانه نمایش داده شود."
              connectedToFa="نسبت ذخیره‌شده در دفتر حساب ماندگار می‌شود و با دکمه اعمال روی نقدینگی می‌توانید نسبت پارک طلا و درآمد ثابت شکار را یک‌کلیکی تراز کنید."
            />
          </div>
          <p className="text-xs text-slate-500">
            نمایش لحظه‌ای تخصیص واقعی دارایی‌ها در برابر وزن هدف انتخابی شما — هر تغییر اسلایدر فوراً روی نمودار و مبلغ تراز مجدد اعمال می‌شود.
          </p>
        </div>

        {/* Clean Segmented Scope Control */}
        <div
          role="tablist"
          aria-label="حالت نمایش نمودار تخصیص"
          className="inline-flex items-center p-1 bg-slate-100 border border-slate-200 rounded-lg shrink-0"
        >
          <button
            type="button"
            role="tab"
            aria-selected={scopeMode === 'ACTIVE_60_40'}
            data-testid="allocation-scope-active"
            onClick={() => setScopeMode('ACTIVE_60_40')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              scopeMode === 'ACTIVE_60_40'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            سبد فعال (۶۰/۴۰)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={scopeMode === 'FULL_PORTFOLIO'}
            data-testid="allocation-scope-full"
            onClick={() => setScopeMode('FULL_PORTFOLIO')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              scopeMode === 'FULL_PORTFOLIO'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            کل دارایی (با طلا و مستمری)
          </button>
        </div>
      </div>

      {/* Main 2-Column Interactive Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Column 1 (7 cols): Real-Time Charts + Allocation Breakdown Table */}
        <div className="lg:col-span-7 flex flex-col justify-between gap-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Chart A: Live Donut Chart */}
            <div className="flex flex-col items-center justify-center rounded-xl bg-slate-50/70 border border-slate-200/70 p-4">
              <div className="w-full flex items-center justify-between text-xs mb-1">
                <span className="font-semibold text-slate-800">تخصیص لحظه‌ای فعلی</span>
                <span className="font-mono tabular-nums text-slate-500" dir="ltr">
                  {formatScaledCapital(
                    scopeMode === 'ACTIVE_60_40'
                      ? snapshot.managedPoolToman
                      : snapshot.totalNavToman
                  )}{' '}
                  T
                </span>
              </div>

              <div className="relative w-full h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={donutData}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={56}
                      outerRadius={82}
                      paddingAngle={2}
                      isAnimationActive={false}
                    >
                      {donutData.map((entry) => (
                        <Cell key={entry.name} fill={entry.color} stroke="#ffffff" strokeWidth={2} />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(val: unknown, _name: unknown, item: { payload?: { pct?: number; fullName?: string } }) => [
                        `${formatScaledCapital(Number(val) || 0)} تومان (${item?.payload?.pct ?? 0}٪)`,
                        item?.payload?.fullName ?? '',
                      ]}
                      contentStyle={{
                        borderRadius: '10px',
                        border: '1px solid #e2e8f0',
                        fontSize: '12px',
                        direction: 'rtl',
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
                {/* Center Metric Anchor */}
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                  <span className="text-[11px] text-slate-500">نسبت فعلی</span>
                  <span
                    data-testid="allocation-actual-ratio"
                    className="text-base font-bold font-mono tabular-nums text-slate-900"
                    dir="ltr"
                  >
                    {Math.round(snapshot.actualEquityInPoolPct)} / {Math.round(snapshot.actualFixedInPoolPct)}
                  </span>
                </div>
              </div>
            </div>

            {/* Chart B: Target vs Actual Bar Chart */}
            <div className="flex flex-col justify-between rounded-xl bg-slate-50/70 border border-slate-200/70 p-4">
              <div className="w-full flex flex-wrap items-center justify-between gap-2 text-xs mb-1">
                <span className="font-semibold text-slate-800">مقایسه فعلی در برابر هدف</span>
                <div className="flex items-center gap-3 text-[11px] text-slate-600">
                  <span className="inline-flex items-center gap-1">
                    <span aria-hidden="true" className="w-2.5 h-2.5 rounded-xs bg-teal-700" />
                    <span>فعلی</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span aria-hidden="true" className="w-2.5 h-2.5 rounded-xs bg-slate-400" />
                    <span>هدف</span>
                  </span>
                </div>
              </div>

              <div className="w-full h-52" dir="ltr">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={comparisonBarData}
                    margin={{ top: 12, right: 8, left: -18, bottom: 4 }}
                    barGap={6}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis
                      dataKey="name"
                      tick={{ fontSize: 11, fill: '#334155' }}
                      axisLine={{ stroke: '#cbd5e1' }}
                      tickLine={false}
                    />
                    <YAxis
                      domain={[0, 100]}
                      tick={{ fontSize: 11, fill: '#64748b' }}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={(v) => `${v}%`}
                    />
                    <Tooltip
                      formatter={(val: unknown, key: unknown) => [`${val}٪`, String(key)]}
                      contentStyle={{
                        borderRadius: '10px',
                        border: '1px solid #e2e8f0',
                        fontSize: '12px',
                        direction: 'rtl',
                      }}
                    />
                    <Bar dataKey="فعلی" fill="#0f766e" radius={[6, 6, 0, 0]} maxBarSize={32} isAnimationActive={false} />
                    <Bar dataKey="هدف" fill="#94a3b8" radius={[6, 6, 0, 0]} maxBarSize={32} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Structured Allocation Table (clean hairlines, tabular numbers) */}
          <div className="overflow-x-auto border-t border-slate-200 pt-3">
            <table className="w-full text-xs text-right">
              <thead className="text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-2 pl-2 font-medium">بخش دارایی</th>
                  <th className="py-2 px-2 font-medium">ارزش فعلی</th>
                  <th className="py-2 px-2 font-medium">وزن فعلی</th>
                  <th className="py-2 px-2 font-medium">وزن هدف</th>
                  <th className="py-2 pr-2 font-medium">اختلاف تراز</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {snapshot.slices.map((s) => (
                  <tr key={s.id}>
                    <td className="py-2.5 pl-2 font-semibold text-slate-900">
                      <span className="inline-flex items-center gap-2">
                        <span
                          aria-hidden="true"
                          className="w-2.5 h-2.5 rounded-xs shrink-0"
                          style={{ backgroundColor: s.color }}
                        />
                        <span>{s.labelFa}</span>
                      </span>
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-800" dir="ltr">
                      {formatScaledCapital(s.valueToman)}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums font-semibold text-slate-900" dir="ltr">
                      {s.actualPct.toFixed(1)}%
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-600" dir="ltr">
                      {s.targetPct.toFixed(1)}%
                    </td>
                    <td
                      className={`py-2.5 pr-2 text-right font-mono tabular-nums font-semibold ${
                        Math.abs(s.driftPct) <= 2.5
                          ? 'text-teal-700'
                          : s.rebalanceDeltaToman > 0
                          ? 'text-sky-700'
                          : 'text-amber-700'
                      }`}
                      dir="ltr"
                    >
                      {Math.abs(s.rebalanceDeltaToman) < 1000
                        ? 'متعادل'
                        : `${s.rebalanceDeltaToman > 0 ? '+' : '-'}${formatScaledCapital(
                            Math.abs(s.rebalanceDeltaToman)
                          )}`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Column 2 (5 cols): Interactive Slider Controls & Live Rebalance Guidance */}
        <div className="lg:col-span-5 flex flex-col justify-between gap-4 border-t lg:border-t-0 lg:border-r border-slate-200 pt-5 lg:pt-0 lg:pr-6">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                <SlidersHorizontal className="w-4 h-4 text-teal-700" />
                <span>اسلایدر تنظیم وزن هدف</span>
              </div>
              <span className="text-xs text-slate-500">{snapshot.profileLabelFa}</span>
            </div>

            {/* Dual Large Target Readout */}
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-lg bg-teal-50/70 border border-teal-200/80 px-3.5 py-2.5">
                <div className="text-[11px] text-teal-800">
                  {includeGoldPark ? 'سهام و بخش رشدی (هدف)' : 'سهام (هدف)'}
                </div>
                <div
                  data-testid="allocation-target-equity-pct"
                  className="text-2xl font-bold font-mono tabular-nums text-teal-900 mt-0.5"
                  dir="ltr"
                >
                  {snapshot.targetEquityPct}%
                </div>
              </div>

              <div className="rounded-lg bg-sky-50/70 border border-sky-200/80 px-3.5 py-2.5">
                <div className="text-[11px] text-sky-800">درآمد ثابت و نقد (هدف)</div>
                <div
                  data-testid="allocation-target-fixed-pct"
                  className="text-2xl font-bold font-mono tabular-nums text-sky-900 mt-0.5"
                  dir="ltr"
                >
                  {snapshot.targetFixedPct}%
                </div>
              </div>
            </div>

            {/* Interactive Range Slider with Dual-Color Track */}
            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between text-[11px] text-slate-500">
                <span>۰٪ سهام (۱۰۰٪ درآمد ثابت)</span>
                <span>۱۰۰٪ سهام (۰٪ ثابت)</span>
              </div>
              <div className="relative flex items-center py-1">
                <input
                  id="allocation-equity-slider"
                  data-testid="allocation-equity-slider"
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  aria-label="تنظیم درصد وزن سهام در برابر درآمد ثابت"
                  value={sliderEquityPct}
                  onChange={(e) => {
                    setSliderEquityPct(Number(e.target.value));
                    setSavedNotice(null);
                  }}
                  style={{
                    background: `linear-gradient(to left, #0f766e 0%, #0f766e ${sliderEquityPct}%, #0284c7 ${sliderEquityPct}%, #0284c7 100%)`,
                  }}
                  className="w-full h-2.5 rounded-full appearance-none cursor-pointer accent-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-offset-2"
                />
              </div>

              {/* Quick Preset Buttons */}
              <div className="grid grid-cols-2 gap-1.5 pt-1">
                {ALLOCATION_PRESETS.map((preset) => {
                  const active = sliderEquityPct === preset.equityPct;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      data-testid={`allocation-preset-${preset.id}`}
                      onClick={() => {
                        setSliderEquityPct(preset.equityPct);
                        setSavedNotice(null);
                      }}
                      className={`px-2.5 py-1.5 text-[11px] font-semibold rounded-lg border transition-colors text-center whitespace-nowrap ${
                        active
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {preset.labelFa}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* V28.1 Gold Park Inclusion Toggle */}
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none pt-1">
              <input
                type="checkbox"
                checked={includeGoldPark}
                onChange={(e) => setIncludeGoldPark(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
              />
              <span>لحاظ کردن پارک طلا در بخش رشدی (هماهنگ با ساختار ۶۰/۴۰ سیستم)</span>
            </label>

            {/* Rebalance Action Box & Estimated Yield/Risk */}
            <div className="rounded-lg bg-slate-50 border border-slate-200 p-3.5 space-y-2.5">
              <div className="flex items-start gap-2 text-xs text-slate-800 leading-relaxed">
                <ArrowLeftRight className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
                <span data-testid="allocation-rebalance-action">{snapshot.rebalanceActionFa}</span>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-200/80 text-[11px] text-slate-600">
                <span>
                  بازده انتظاری سالانه:{' '}
                  <strong className="font-mono tabular-nums text-slate-900" dir="ltr">
                    ~{snapshot.estimatedAnnualYieldPct.toFixed(1)}%
                  </strong>
                </span>
                <span className="text-slate-300" aria-hidden="true">
                  ·
                </span>
                <span>
                  نوسان سالانه برآوردی:{' '}
                  <strong className="font-mono tabular-nums text-slate-900" dir="ltr">
                    ±{snapshot.estimatedAnnualVolPct.toFixed(1)}%
                  </strong>
                </span>
              </div>
            </div>
          </div>

          {/* Save & Apply Actions */}
          <div className="space-y-2 pt-2">
            {savedNotice && (
              <div
                role="status"
                data-testid="allocation-saved-notice"
                className="flex items-center gap-1.5 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded-lg px-3 py-2"
              >
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>{savedNotice}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="allocation-save-target-btn"
                onClick={handleSaveTargetOnly}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold bg-teal-700 hover:bg-teal-800 text-white rounded-lg transition-colors whitespace-nowrap"
              >
                <Save className="w-3.5 h-3.5" />
                <span>
                  {hasUnsavedChange
                    ? `ذخیره نسبت ${sliderEquityPct}/${100 - sliderEquityPct}`
                    : `نسبت هدف ذخیره شد (${savedEquityPct}/${100 - savedEquityPct})`}
                </span>
              </button>

              {includeGoldPark && (
                <button
                  type="button"
                  data-testid="allocation-apply-liquidity-btn"
                  onClick={handleApplyToLiquidityPark}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg transition-colors whitespace-nowrap"
                >
                  <span>تراز نقدینگی سبد</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
