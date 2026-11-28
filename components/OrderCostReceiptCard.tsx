'use client';

import React, { useMemo } from 'react';
import {
  calculateOrderCostBreakdown,
  OrderCostBreakdown,
} from '@/lib/quant/orderCostCalculator';
import { AssetCategory } from '@/lib/quant/types';
import { Calculator, CheckCircle2, AlertTriangle } from 'lucide-react';

interface OrderCostReceiptCardProps {
  symbol: string;
  side: 'BUY' | 'SELL';
  category: AssetCategory;
  shares: number;
  priceToman: number;
  onChangePriceToman?: (val: number | null) => void;
  priceInputRaw?: string;
  onChangePriceInputRaw?: (raw: string) => void;
  liveReferencePriceToman?: number;
  slippagePct: number;
  suggestedSlippagePct: number;
  onChangeSlippagePct: (val: number) => void;
  errorBufferPct: number;
  onChangeErrorBufferPct: (val: number) => void;
  /** Optional available buying power in Fixed Income Hunter wallet (Toman) */
  availableFixedCashToman?: number;
  /** Optional settlement note for SELL side */
  settlementNoteFa?: string;
  /** Optional Iran brokerage commission discount percentage (0..30%) */
  brokerDiscountPct?: number;
}

function formatNum(val: number): string {
  if (!Number.isFinite(val)) return '0';
  return Math.round(val).toLocaleString('en-US');
}

function formatCompactToman(val: number): string {
  if (!Number.isFinite(val) || val <= 0) return '0 تومان';
  if (val >= 1_000_000_000) return `${(val / 1_000_000_000).toFixed(2)} میلیارد تومان`;
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(1)} میلیون تومان`;
  return `${formatNum(val)} تومان`;
}

const SLIPPAGE_PRESETS = [0.15, 0.3, 0.5, 1.0];
const ERROR_BUFFER_PRESETS = [0, 0.3, 0.5, 1.0];

export default function OrderCostReceiptCard({
  symbol,
  side,
  category,
  shares,
  priceToman,
  priceInputRaw,
  onChangePriceInputRaw,
  liveReferencePriceToman,
  slippagePct,
  suggestedSlippagePct,
  onChangeSlippagePct,
  errorBufferPct,
  onChangeErrorBufferPct,
  availableFixedCashToman,
  settlementNoteFa,
  brokerDiscountPct = 0,
}: OrderCostReceiptCardProps) {
  const receipt: OrderCostBreakdown = useMemo(
    () =>
      calculateOrderCostBreakdown({
        side,
        category,
        shares,
        priceToman,
        slippagePct,
        errorBufferPct,
        brokerDiscountPct,
      }),
    [side, category, shares, priceToman, slippagePct, errorBufferPct, brokerDiscountPct]
  );

  const isBuy = side === 'BUY';
  const hasEnoughFixedCash =
    isBuy &&
    typeof availableFixedCashToman === 'number' &&
    availableFixedCashToman >= receipt.worstCaseNetToman;

  return (
    <section
      data-testid="order-cost-receipt-card"
      aria-label="رسید محاسبه خالص پرداختی، کارمزد و اسلیپیج"
      className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col justify-between gap-4"
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2 min-w-0">
            <Calculator className="w-4 h-4 text-teal-700 shrink-0" />
            <h3 className="text-sm font-bold text-slate-900 truncate">
              {isBuy ? 'رسید دقیق پرداختی خرید' : 'رسید دقیق دریافتی فروش'} ({symbol})
            </h3>
          </div>
          <span className="text-[11px] text-slate-500 whitespace-nowrap shrink-0">
            نرخ ۱۴۰۴/۱۴۰۵
          </span>
        </div>

        {/* Editable Rate, Slippage % & Error Buffer % */}
        <div className="space-y-3">
          {onChangePriceInputRaw && (
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="receipt-price-toman-input"
                className="text-xs font-medium text-slate-700 whitespace-nowrap"
              >
                نرخ محاسبه (تومان)
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  id="receipt-price-toman-input"
                  data-testid="receipt-price-input"
                  type="text"
                  inputMode="numeric"
                  dir="ltr"
                  value={priceInputRaw ?? ''}
                  onChange={(e) => onChangePriceInputRaw(e.target.value)}
                  placeholder={
                    liveReferencePriceToman && liveReferencePriceToman > 0
                      ? String(Math.round(liveReferencePriceToman))
                      : 'نرخ زنده'
                  }
                  className="w-32 px-2.5 py-1.5 text-xs font-mono tabular-nums text-left text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:bg-white focus:border-teal-600 focus:outline-none"
                />
                {priceInputRaw && priceInputRaw.trim() !== '' && (
                  <button
                    type="button"
                    onClick={() => onChangePriceInputRaw('')}
                    className="text-[11px] text-slate-500 hover:text-slate-900 underline whitespace-nowrap"
                  >
                    نرخ زنده
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Slippage Control */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-medium text-slate-700">
                اسلیپیج تخمینی (پیشنهاد سیستم:{' '}
                <span className="font-mono tabular-nums text-slate-900" dir="ltr">
                  {suggestedSlippagePct}%
                </span>
                )
              </span>
              <div className="flex items-center gap-1">
                <input
                  aria-label="درصد اسلیپیج"
                  data-testid="receipt-slippage-input"
                  type="number"
                  step="0.05"
                  min="0"
                  max="5"
                  dir="ltr"
                  value={slippagePct}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    onChangeSlippagePct(Number.isFinite(v) && v >= 0 ? Math.min(5, v) : 0);
                  }}
                  className="w-16 px-2 py-1 text-xs font-mono tabular-nums text-left bg-slate-50 border border-slate-200 rounded-md focus:bg-white focus:border-teal-600 focus:outline-none"
                />
                <span className="text-[11px] text-slate-500">%</span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {SLIPPAGE_PRESETS.map((p) => (
                <button
                  key={p}
                  type="button"
                  data-testid={`receipt-slippage-preset-${p}`}
                  onClick={() => onChangeSlippagePct(p)}
                  className={`px-2 py-0.5 text-[11px] font-mono tabular-nums rounded-md transition-colors ${
                    Math.abs(slippagePct - p) < 0.01
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                  dir="ltr"
                >
                  {p}%
                </button>
              ))}
              {Math.abs(slippagePct - suggestedSlippagePct) >= 0.02 && (
                <button
                  type="button"
                  onClick={() => onChangeSlippagePct(suggestedSlippagePct)}
                  className="px-2 py-0.5 text-[11px] text-teal-800 hover:underline whitespace-nowrap"
                >
                  بازگشت به پیشنهاد ({suggestedSlippagePct}%)
                </button>
              )}
            </div>
          </div>

          {/* Error Buffer Control */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-medium text-slate-700">حاشیه خطای قیمتی / بافر</span>
              <div className="flex items-center gap-1">
                <input
                  aria-label="درصد حاشیه خطای قیمتی"
                  data-testid="receipt-error-buffer-input"
                  type="number"
                  step="0.1"
                  min="0"
                  max="5"
                  dir="ltr"
                  value={errorBufferPct}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    onChangeErrorBufferPct(Number.isFinite(v) && v >= 0 ? Math.min(5, v) : 0);
                  }}
                  className="w-16 px-2 py-1 text-xs font-mono tabular-nums text-left bg-slate-50 border border-slate-200 rounded-md focus:bg-white focus:border-teal-600 focus:outline-none"
                />
                <span className="text-[11px] text-slate-500">%</span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {ERROR_BUFFER_PRESETS.map((p) => (
                <button
                  key={p}
                  type="button"
                  data-testid={`receipt-buffer-preset-${p}`}
                  onClick={() => onChangeErrorBufferPct(p)}
                  className={`px-2 py-0.5 text-[11px] font-mono tabular-nums rounded-md transition-colors ${
                    Math.abs(errorBufferPct - p) < 0.01
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                  dir="ltr"
                >
                  {p}%
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Itemized Tabular Breakdown */}
        <div className="pt-3 border-t border-slate-100 space-y-2 text-xs">
          <div className="flex items-center justify-between gap-2 text-slate-600">
            <span>
              ارزش پایه ({formatNum(receipt.shares)} سهم × {formatNum(receipt.priceToman)})
            </span>
            <span className="font-mono tabular-nums font-medium text-slate-900" dir="ltr">
              {formatNum(receipt.grossToman)} T
            </span>
          </div>

          <div className="flex items-center justify-between gap-2 text-slate-600">
            <span className="flex flex-wrap items-center gap-1.5">
              <span>کارمزد واقعی ({receipt.commissionRatePct.toFixed(3)}%)</span>
              {receipt.brokerDiscountPct > 0 && (
                <span
                  data-testid="receipt-broker-discount-badge"
                  className="text-[10px] font-semibold text-teal-800 bg-teal-50 border border-teal-200 px-1.5 py-0.5 rounded"
                >
                  تخفیف کارگزاری {receipt.brokerDiscountPct}٪
                </span>
              )}
            </span>
            <span
              className={`font-mono tabular-nums font-medium ${
                isBuy ? 'text-slate-900' : 'text-rose-700'
              }`}
              dir="ltr"
            >
              {isBuy ? '+' : '−'}
              {formatNum(receipt.commissionToman)} T
            </span>
          </div>

          <div className="flex items-center justify-between gap-2 text-slate-600">
            <span>اسلیپیج تخمینی ({receipt.slippagePct.toFixed(2)}%)</span>
            <span
              className={`font-mono tabular-nums font-medium ${
                isBuy ? 'text-slate-900' : 'text-rose-700'
              }`}
              dir="ltr"
            >
              {isBuy ? '+' : '−'}
              {formatNum(receipt.slippageToman)} T
            </span>
          </div>

          {receipt.errorBufferPct > 0 && (
            <div className="flex items-center justify-between gap-2 text-slate-500">
              <span>حاشیه خطای قیمتی ({receipt.errorBufferPct.toFixed(2)}%)</span>
              <span className="font-mono tabular-nums" dir="ltr">
                {isBuy ? '+' : '−'}
                {formatNum(receipt.errorBufferToman)} T
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Final Net Settlement Box */}
      <div className="pt-3 border-t border-slate-200 space-y-2.5">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-xs font-semibold text-slate-800">
            {isBuy ? 'پرداختی مورد انتظار (با کارمزد و اسلیپیج)' : 'خالص واریزی مورد انتظار'}
          </span>
          <strong
            data-testid="receipt-expected-net"
            className={`text-base font-bold font-mono tabular-nums ${
              isBuy ? 'text-slate-950' : 'text-teal-800'
            }`}
            dir="ltr"
          >
            {formatCompactToman(receipt.expectedNetToman)}
          </strong>
        </div>

        <div className="flex items-baseline justify-between gap-2 text-xs">
          <span className="text-slate-600">
            {isBuy
              ? 'حداکثر نقدینگی لازم در حساب (با حاشیه خطا)'
              : 'خالص واریزی بدبینانه (با حاشیه خطا)'}
          </span>
          <strong
            data-testid="receipt-worst-case-net"
            className="font-mono tabular-nums text-slate-900"
            dir="ltr"
          >
            {formatCompactToman(receipt.worstCaseNetToman)}
          </strong>
        </div>

        <div className="text-[11px] text-slate-600 bg-slate-50 rounded-lg px-3 py-2 leading-relaxed">
          <span className="font-semibold text-slate-800">به حروف (ضد خطای صفر): </span>
          {receipt.worstCaseNetWordsFa}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 pt-1">
          <span>
            {isBuy ? 'بهای تمام‌شده واقعی هر سهم (سر‌به‌سر):' : 'نرخ فروش خالص واقعی هر سهم:'}
          </span>
          <strong className="font-mono tabular-nums text-slate-900" dir="ltr">
            {receipt.effectivePricePerShareToman.toLocaleString('en-US', {
              maximumFractionDigits: 1,
            })}{' '}
            تومان
          </strong>
        </div>

        {/* Buying Power Check (BUY) or Settlement Note (SELL) */}
        {isBuy && typeof availableFixedCashToman === 'number' && receipt.grossToman > 0 && (
          <div
            className={`flex items-start gap-2 text-[11px] rounded-lg px-3 py-2 ${
              hasEnoughFixedCash
                ? 'bg-emerald-50/70 text-emerald-900'
                : 'bg-amber-50 text-amber-950'
            }`}
          >
            {hasEnoughFixedCash ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
            )}
            <span>
              {hasEnoughFixedCash
                ? `موجودی درآمد ثابت شکار (${formatCompactToman(availableFixedCashToman)}) برای پوشش کل مبلغ با حاشیه خطا کافی است.`
                : `موجودی درآمد ثابت شکار (${formatCompactToman(availableFixedCashToman)}) کمتر از سقف مورد نیاز است؛ در صورت نیاز مابه‌التفاوت از پارک طلا تأمین می‌شود.`}
            </span>
          </div>
        )}

        {!isBuy && settlementNoteFa && (
          <div className="text-[11px] text-slate-600 bg-slate-50 rounded-lg px-3 py-2">
            {settlementNoteFa}
          </div>
        )}
      </div>
    </section>
  );
}
