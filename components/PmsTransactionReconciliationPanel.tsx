'use client';

import React, { useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  Sankey,
  Tooltip as RechartsTooltip,
} from 'recharts';
import { PrecomputedMarket } from '@/lib/quant/backtestEngine';
import { formatScaledCapital } from '@/lib/quant/persianFormat';
import {
  buildPmsTransactionReconciliation,
  ReconciliationFlowKind,
  SankeyNodeItem,
} from '@/lib/quant/pmsReconciliation';
import type { TsetmcTickerQuote } from '@/lib/quant/tsetmcService';
import type { VaultState } from '@/lib/quant/types';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  GitMerge,
  Search,
} from 'lucide-react';

interface PmsTransactionReconciliationPanelProps {
  vault: VaultState;
  ctx: PrecomputedMarket;
  liveQuotes?: TsetmcTickerQuote[];
}

type FlowFilter = 'ALL' | 'CONVERSIONS' | 'OUTFLOWS' | 'INFLOWS' | 'VALUATION';

interface CustomSankeyNodeProps {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  index?: number;
  payload?: SankeyNodeItem & { value?: number };
  containerWidth?: number;
}

function CustomSankeyNode({
  x = 0,
  y = 0,
  width = 12,
  height = 24,
  payload,
}: CustomSankeyNodeProps) {
  if (!payload || height <= 0) return null;
  const fill = payload.color || '#0f766e';
  const isRightSide = payload.column === 2 || payload.column === 1;
  const textX = isRightSide ? x - 10 : x + width + 10;
  const textAnchor = isRightSide ? 'end' : 'start';
  const amountVal = payload.amountToman || payload.value || 0;
  const formattedAmt = `${formatScaledCapital(amountVal)} T`;

  return (
    <g>
      <rect
        x={x}
        y={y}
        width={width}
        height={Math.max(4, height)}
        rx={3}
        fill={fill}
        fillOpacity={0.94}
      />
      {height >= 12 && height < 28 && (
        <text
          x={textX}
          y={y + height / 2}
          textAnchor={textAnchor}
          dominantBaseline="central"
          fontSize={11}
          fontWeight={600}
          fill="#0f172a"
          stroke="#f8fafc"
          strokeWidth={3.5}
          paintOrder="stroke"
        >
          {payload.name} ({formatScaledCapital(amountVal)})
        </text>
      )}
      {height >= 28 && (
        <>
          <text
            x={textX}
            y={y + height / 2 - 6}
            textAnchor={textAnchor}
            dominantBaseline="central"
            fontSize={11.5}
            fontWeight={600}
            fill="#0f172a"
            stroke="#f8fafc"
            strokeWidth={3.5}
            paintOrder="stroke"
          >
            {payload.name}
          </text>
          <text
            x={textX}
            y={y + height / 2 + 10}
            textAnchor={textAnchor}
            dominantBaseline="central"
            fontSize={10.5}
            fill="#475569"
            stroke="#f8fafc"
            strokeWidth={3}
            paintOrder="stroke"
            style={{ fontFamily: 'ui-monospace, SFMono-Regular, monospace' }}
          >
            {formattedAmt}
          </text>
        </>
      )}
    </g>
  );
}

interface CustomSankeyTooltipProps {
  active?: boolean;
  payload?: Array<{
    name?: string;
    value?: number;
    payload?: {
      source?: SankeyNodeItem;
      target?: SankeyNodeItem;
      labelFa?: string;
      name?: string;
      amountToman?: number;
      value?: number;
    };
  }>;
}

function CustomSankeyTooltip({ active, payload }: CustomSankeyTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const entry = payload[0];
  const inner = entry.payload;
  const isLink = Boolean(inner?.source && inner?.target);
  const val = entry.value ?? inner?.value ?? inner?.amountToman ?? 0;

  return (
    <div className="bg-slate-900 text-white px-3 py-2 rounded-lg text-xs shadow-lg max-w-xs space-y-1">
      {isLink && inner?.source && inner?.target ? (
        <>
          <div className="font-semibold text-teal-300">
            {inner.source.name} ← {inner.target.name}
          </div>
          {inner.labelFa && <div className="text-slate-300">{inner.labelFa}</div>}
        </>
      ) : (
        <div className="font-semibold text-white">
          {inner?.name || entry.name || 'جریان نقدی'}
        </div>
      )}
      <div className="font-mono tabular-nums font-bold text-amber-300" dir="ltr">
        {Math.round(val).toLocaleString('en-US')} T ({formatScaledCapital(val)})
      </div>
    </div>
  );
}

function kindLabelFa(kind: ReconciliationFlowKind): string {
  switch (kind) {
    case 'ALLOCATION':
      return 'تخصیص اولیه';
    case 'BUY':
      return 'خرید / تبدیل';
    case 'SELL':
      return 'فروش';
    case 'FEE_TAX':
      return 'کارمزد / مالیات';
    case 'WITHDRAWAL':
      return 'برداشت / مستمری';
    case 'DEPOSIT':
      return 'واریز / سود مجمع';
    case 'INTEREST':
      return 'بهره اخزا';
    case 'SETTLEMENT_PENDING':
      return 'در صف تسویه T+1';
    case 'VALUATION_DELTA':
      return 'تفاوت ارزش بازار';
  }
}

export default function PmsTransactionReconciliationPanel({
  vault,
  ctx,
  liveQuotes,
}: PmsTransactionReconciliationPanelProps) {
  const [filter, setFilter] = useState<FlowFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const report = useMemo(
    () => buildPmsTransactionReconciliation(vault, ctx, liveQuotes),
    [vault, ctx, liveQuotes]
  );

  const filteredEvents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return report.events.filter((ev) => {
      if (filter === 'CONVERSIONS') {
        if (ev.kind !== 'ALLOCATION' && ev.kind !== 'BUY' && ev.kind !== 'SETTLEMENT_PENDING') {
          return false;
        }
      } else if (filter === 'OUTFLOWS') {
        if (ev.kind !== 'WITHDRAWAL' && ev.kind !== 'FEE_TAX') return false;
      } else if (filter === 'INFLOWS') {
        if (ev.kind !== 'DEPOSIT' && ev.kind !== 'SELL' && ev.kind !== 'INTEREST') {
          return false;
        }
      } else if (filter === 'VALUATION') {
        if (ev.kind !== 'VALUATION_DELTA') return false;
      }

      if (!q) return true;
      return (
        ev.titleFa.toLowerCase().includes(q) ||
        (ev.symbol?.toLowerCase().includes(q) ?? false) ||
        ev.fromBucketFa.toLowerCase().includes(q) ||
        ev.toBucketFa.toLowerCase().includes(q) ||
        ev.detailFa.toLowerCase().includes(q)
      );
    });
  }, [report.events, filter, searchQuery]);

  const totalAllocatedToAssets =
    report.goldLiveMarketToman +
    report.positionsLiveMarketToman +
    report.safeSkimVaultToman +
    report.lockedReserveToman +
    report.pendingSettlementsToman +
    report.pendingDpsAndBonusToman;

  return (
    <section
      aria-label="ماژول تحلیلگر تراکنش و نمودار جریان نقدی Sankey"
      data-testid="pms-reconciliation-panel"
      className="bg-white border border-slate-200 rounded-xl p-5 space-y-6"
    >
      {/* Header & Plain-Persian Diagnostic Explanation */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <GitMerge className="w-5 h-5 text-teal-700 shrink-0" />
            <h2 className="text-base font-bold text-slate-900">
              تحلیلگر تراکنش و تطبیق جریان سرمایه (Transaction Reconciliation)
            </h2>
          </div>
          <div className="text-xs text-slate-500">
            تعداد ردیف‌های ردگیری‌شده:{' '}
            <strong className="font-mono tabular-nums text-slate-800">
              {report.events.length}
            </strong>
          </div>
        </div>

        <p
          data-testid="pms-reconciliation-summary"
          className="text-xs leading-relaxed text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-3.5"
        >
          {report.diagnosticSummaryFa}
        </p>

        {report.hasGoldPriceScaleDrift && (
          <div className="flex items-start gap-2 text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg p-3">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <span>
              توجه به مبنای قیمت طلا: واحدهای طلای اولیه بر اساس قیمت مبنای متفاوتی نسبت به قیمت لحظه‌ای فعلی ثبت شده‌اند؛ جزئیات اختلاف ارزش اسمی و بازار لحظه‌ای در نمودار پایین تفکیک شده است.
            </span>
          </div>
        )}
      </div>

      {/* 4-Column Reconciliation Bridge KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-xl bg-slate-50/70 border border-slate-200">
          <div className="text-xs text-slate-500">سرمایه ورودی اولیه</div>
          <div
            className="mt-1.5 text-xl font-bold font-mono tabular-nums text-slate-900"
            dir="ltr"
            data-testid="recon-initial-capital"
          >
            {formatScaledCapital(report.initialCapitalToman)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 font-mono tabular-nums" dir="ltr">
            +Deposits: {formatScaledCapital(report.totalDepositsToman)}
          </div>
        </div>

        <div className="p-4 rounded-xl bg-slate-50/70 border border-slate-200">
          <div className="text-xs text-slate-500">تبدیل‌شده به دارایی، طلا و تسویه</div>
          <div
            className="mt-1.5 text-xl font-bold font-mono tabular-nums text-amber-800"
            dir="ltr"
            data-testid="recon-converted-assets"
          >
            {formatScaledCapital(totalAllocatedToAssets)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            طلا: {formatScaledCapital(report.goldLiveMarketToman)} · سهام:{' '}
            {formatScaledCapital(report.positionsLiveMarketToman)}
          </div>
        </div>

        <div className="p-4 rounded-xl bg-slate-50/70 border border-slate-200">
          <div className="text-xs text-slate-500">خروجی، کارمزد و تفاوت ارزیابی بازار</div>
          <div
            className={`mt-1.5 text-xl font-bold font-mono tabular-nums ${
              report.totalUnrealizedMtmDeltaToman -
                report.totalFeesAndTaxesToman -
                report.totalWithdrawalsAndPensionsToman >=
              0
                ? 'text-emerald-700'
                : 'text-rose-700'
            }`}
            dir="ltr"
          >
            {report.totalUnrealizedMtmDeltaToman >= 0 ? '+' : ''}
            {formatScaledCapital(report.totalUnrealizedMtmDeltaToman)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            کارمزد: {formatScaledCapital(report.totalFeesAndTaxesToman)} · برداشت:{' '}
            {formatScaledCapital(report.totalWithdrawalsAndPensionsToman)}
          </div>
        </div>

        <div className="p-4 rounded-xl bg-teal-50/60 border border-teal-200">
          <div className="text-xs text-teal-900 font-medium">
            نقد آزاد فعلی (حساب ۱) / کل ارزش بازار
          </div>
          <div
            className="mt-1.5 text-xl font-bold font-mono tabular-nums text-teal-900"
            dir="ltr"
            data-testid="recon-current-cash"
          >
            {formatScaledCapital(report.currentFreeCashToman)}
          </div>
          <div className="mt-1 text-[11px] text-teal-800 font-mono tabular-nums" dir="ltr">
            Total NAV: {formatScaledCapital(report.currentTotalNavToman)}
          </div>
        </div>
      </div>

      {/* Recharts Sankey Cash-Flow Diagram */}
      <div className="space-y-3 pt-2 border-t border-slate-100">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              نمودار جریان نقدی و تبدیل سرمایه (Sankey Diagram)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              مسیر بصری تبدیل سرمایه ورودی ({formatScaledCapital(report.initialCapitalToman)}) به سپر و پارک طلا، خرید سهام/صندوق‌ها، قلک مستمری، هزینه‌ها و نقد آزاد فعلی ({formatScaledCapital(report.currentFreeCashToman)})
            </p>
          </div>
          <div className="text-[11px] text-slate-500">
            برای مشاهده مبلغ دقیق روی هر گره یا مسیر توقف کنید
          </div>
        </div>

        <div
          dir="ltr"
          data-testid="pms-sankey-chart"
          className="w-full h-[360px] rounded-xl bg-slate-50/50 border border-slate-200 p-2"
        >
          <ResponsiveContainer width="100%" height="100%">
            <Sankey
              data={report.sankeyData}
              nodeWidth={14}
              nodePadding={22}
              margin={{ top: 20, right: 24, bottom: 20, left: 24 }}
              link={{ stroke: '#94a3b8', strokeOpacity: 0.35 }}
              node={<CustomSankeyNode />}
            >
              <RechartsTooltip content={<CustomSankeyTooltip />} />
            </Sankey>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Detailed Outflows & Conversions Audit Table */}
      <div className="space-y-3 pt-2 border-t border-slate-100">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-bold text-slate-900">
            ریز تمام تراکنش‌های خروجی، تبدیل‌ها و تعدیل‌های حساب
          </h3>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-2 pointer-events-none" />
              <input
                type="text"
                data-testid="recon-search-input"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="جستجو در نماد یا شرح..."
                className="pr-8 pl-3 py-1.5 text-xs rounded-lg border border-slate-200 bg-slate-50 focus:bg-white focus:outline-none focus:border-teal-600 w-44"
              />
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg text-xs">
              {(
                [
                  { id: 'ALL', label: 'همه' },
                  { id: 'CONVERSIONS', label: 'تبدیل و خرید' },
                  { id: 'INFLOWS', label: 'ورودی و فروش' },
                  { id: 'OUTFLOWS', label: 'خروجی و کارمزد' },
                  { id: 'VALUATION', label: 'ارزیابی' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  data-testid={`recon-filter-${tab.id.toLowerCase()}`}
                  onClick={() => setFilter(tab.id)}
                  className={`px-2.5 py-1 rounded-md font-medium transition-colors whitespace-nowrap ${
                    filter === tab.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {filteredEvents.length === 0 ? (
          <div className="p-6 text-center rounded-lg bg-slate-50 border border-slate-100 text-xs text-slate-500">
            موردی مطابق این فیلتر در تاریخچه جریان سرمایه یافت نشد.
          </div>
        ) : (
          <div className="overflow-x-auto -mx-1 px-1">
            <table className="w-full min-w-[700px] text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 px-2.5 text-right font-medium">تاریخ / مرحله</th>
                  <th className="py-2 px-2.5 text-right font-medium">نوع رویداد</th>
                  <th className="py-2 px-2.5 text-right font-medium">شرح تراکنش / تبدیل</th>
                  <th className="py-2 px-2.5 text-right font-medium">مسیر جابه‌جایی</th>
                  <th className="py-2 px-2.5 text-left font-medium">مبلغ کل (تومان)</th>
                  <th className="py-2 px-2.5 text-left font-medium">اثر بر نقد آزاد</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredEvents.map((ev) => {
                  const isNegativeCash = ev.signedCashImpactToman < 0;
                  const isPositiveCash = ev.signedCashImpactToman > 0;
                  return (
                    <tr key={ev.id} className="hover:bg-slate-50/70">
                      <td
                        className="py-2.5 px-2.5 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap"
                        dir="ltr"
                      >
                        {ev.jDate}
                      </td>
                      <td className="py-2.5 px-2.5 whitespace-nowrap">
                        <span
                          className={`font-semibold ${
                            ev.kind === 'WITHDRAWAL' || ev.kind === 'FEE_TAX'
                              ? 'text-rose-700'
                              : ev.kind === 'BUY' || ev.kind === 'ALLOCATION'
                              ? 'text-amber-800'
                              : ev.kind === 'DEPOSIT' ||
                                ev.kind === 'SELL' ||
                                ev.kind === 'INTEREST'
                              ? 'text-teal-700'
                              : 'text-slate-700'
                          }`}
                        >
                          {kindLabelFa(ev.kind)}
                        </span>
                      </td>
                      <td className="py-2.5 px-2.5">
                        <div className="font-semibold text-slate-900">{ev.titleFa}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">{ev.detailFa}</div>
                      </td>
                      <td className="py-2.5 px-2.5 text-slate-600 whitespace-nowrap">
                        <span>{ev.fromBucketFa}</span>
                        <span className="mx-1 text-slate-400">←</span>
                        <span className="font-medium text-slate-800">{ev.toBucketFa}</span>
                      </td>
                      <td
                        className="py-2.5 px-2.5 text-left font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap"
                        dir="ltr"
                      >
                        {formatScaledCapital(ev.amountToman)}
                      </td>
                      <td
                        className={`py-2.5 px-2.5 text-left font-mono tabular-nums font-semibold whitespace-nowrap ${
                          isPositiveCash
                            ? 'text-emerald-700'
                            : isNegativeCash
                            ? 'text-rose-700'
                            : 'text-slate-400'
                        }`}
                        dir="ltr"
                      >
                        {ev.signedCashImpactToman !== 0 ? (
                          <span className="inline-flex items-center gap-0.5">
                            {isPositiveCash ? (
                              <ArrowDownLeft className="w-3 h-3" />
                            ) : (
                              <ArrowUpRight className="w-3 h-3" />
                            )}
                            {isPositiveCash ? '+' : ''}
                            {formatScaledCapital(ev.signedCashImpactToman)}
                          </span>
                        ) : (
                          'بدون اثر نقدی'
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
}
