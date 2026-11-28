'use client';

import React from 'react';
import {
  checkTsetmcTickSize,
  getBubbleThresholdForCategory,
  NavValidationResult,
  parseNumericInput,
  validateNavVsMarketPrice,
} from '@/lib/quant/orderValidation';
import { rialToToman } from '@/lib/quant/persianFormat';
import { REGISTRY_MAP } from '@/lib/quant/registry';
import { AssetCategory } from '@/lib/quant/types';
import { AlertTriangle, ShieldAlert, ShieldCheck } from 'lucide-react';
import { GlossaryTerm } from './BankerGlossaryProvider';

interface NavBubbleValidatorProps {
  idPrefix: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  category?: AssetCategory;
  orderPriceToman?: number;
  onRoundPriceToman?: (roundedToman: number) => void;
  navInput: string;
  onNavInputChange: (value: string) => void;
  boardPriceInput?: string;
  onBoardPriceInputChange?: (value: string) => void;
  defaultMarketPriceRial: number;
  compact?: boolean;
  precomputedResult?: NavValidationResult;
}

export default function NavBubbleValidator({
  idPrefix,
  symbol,
  side,
  category,
  orderPriceToman,
  onRoundPriceToman,
  navInput,
  onNavInputChange,
  boardPriceInput = '',
  onBoardPriceInputChange,
  defaultMarketPriceRial,
  compact = false,
  precomputedResult,
}: NavBubbleValidatorProps) {
  const effectiveCategory = category ?? REGISTRY_MAP[symbol]?.category;
  const effectiveThreshold = getBubbleThresholdForCategory(effectiveCategory);
  const parsedBoardRial = parseNumericInput(boardPriceInput);
  const effectiveMarketPriceRial =
    parsedBoardRial !== null && parsedBoardRial > 0
      ? parsedBoardRial
      : Math.max(0, defaultMarketPriceRial || 0);

  const result =
    precomputedResult ??
    validateNavVsMarketPrice({
      navInput,
      liveMarketPriceRial: effectiveMarketPriceRial,
      side,
      thresholdPct: effectiveThreshold,
      category: effectiveCategory,
    });

  const tickCheck =
    typeof orderPriceToman === 'number' && orderPriceToman > 0
      ? checkTsetmcTickSize(orderPriceToman)
      : null;

  const navInputId = `${idPrefix}-nav-rial`;
  const boardInputId = `${idPrefix}-board-rial`;

  const statusTone =
    result.status === 'BUBBLE_ALERT' || result.isInvalidNav
      ? 'bg-rose-50 border-rose-300 text-rose-900'
      : result.status === 'DISCOUNT'
      ? 'bg-teal-50 border-teal-200 text-teal-900'
      : 'bg-slate-50 border-slate-200 text-slate-700';

  return (
    <div
      data-testid={`${idPrefix}-nav-validator`}
      data-nav-status={result.status}
      data-threshold-pct={result.thresholdPct}
      className={`rounded-lg border border-slate-200 bg-white ${
        compact ? 'p-3 space-y-2.5' : 'p-3.5 space-y-3'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-semibold text-slate-900">
          اعتبارسنجی <GlossaryTerm termId="bubble">حباب</GlossaryTerm>{' '}
          <GlossaryTerm termId="nav">NAV</GlossaryTerm> برای {symbol}
        </span>
        <span className="text-slate-500">
          آستانه هشدار حباب{effectiveCategory === 'LEVERAGED_ETF' ? ' (اهرم‌دار)' : ''}: بالاتر از{' '}
          <span className="font-mono tabular-nums font-semibold text-slate-800" dir="ltr">
            +{result.thresholdPct.toFixed(1)}%
          </span>
        </span>
      </div>

      {tickCheck && !tickCheck.isValidTick && tickCheck.message && (
        <div
          role="alert"
          data-testid={`${idPrefix}-tick-warning`}
          className="px-3 py-2 rounded-md border border-rose-300 bg-rose-50 text-xs text-rose-900 flex flex-wrap items-center justify-between gap-2"
        >
          <div className="flex items-center gap-1.5 font-medium">
            <AlertTriangle className="w-3.5 h-3.5 text-rose-700 shrink-0" />
            <span>{tickCheck.message}</span>
          </div>
          {onRoundPriceToman && (
            <button
              type="button"
              onClick={() => onRoundPriceToman(tickCheck.roundedPriceToman)}
              className="px-2.5 py-1 text-[11px] font-semibold bg-rose-700 hover:bg-rose-800 text-white rounded-md whitespace-nowrap"
            >
              رند کردن به {tickCheck.roundedPriceToman.toLocaleString('en-US')} تومان
            </button>
          )}
        </div>
      )}

      <div
        className={`grid grid-cols-1 ${
          onBoardPriceInputChange ? 'sm:grid-cols-2' : ''
        } gap-3`}
      >
        <div>
          <label
            htmlFor={navInputId}
            className="block text-xs font-medium text-slate-700 mb-1"
          >
            قیمت ابطال (NAV) لحظه‌ای (ریال) — اختیاری
          </label>
          <input
            id={navInputId}
            type="text"
            inputMode="decimal"
            dir="ltr"
            placeholder={
              effectiveMarketPriceRial > 0
                ? `مثلاً ${Math.round(effectiveMarketPriceRial * 0.99)}`
                : 'مثلاً 43000'
            }
            value={navInput}
            aria-invalid={result.isInvalidNav || result.isBubbleWarning}
            onChange={(e) => onNavInputChange(e.target.value)}
            className={`w-full px-3 py-1.5 text-sm font-mono tabular-nums border rounded-lg focus:outline-none ${
              result.isInvalidNav || result.isBubbleWarning
                ? 'border-rose-400 bg-rose-50/40 focus:border-rose-600'
                : 'border-slate-200 bg-white focus:border-teal-600'
            }`}
          />
        </div>

        {onBoardPriceInputChange && (
          <div>
            <label
              htmlFor={boardInputId}
              className="block text-xs font-medium text-slate-700 mb-1"
            >
              قیمت لحظه‌ای بازار / تابلو (ریال) — پیش‌فرض از مظنه سفارش
            </label>
            <input
              id={boardInputId}
              type="text"
              inputMode="decimal"
              dir="ltr"
              placeholder={
                defaultMarketPriceRial > 0
                  ? String(Math.round(defaultMarketPriceRial))
                  : 'مثلاً 434800'
              }
              value={boardPriceInput}
              onChange={(e) => onBoardPriceInputChange(e.target.value)}
              className="w-full px-3 py-1.5 text-sm font-mono tabular-nums border border-slate-200 rounded-lg bg-white focus:outline-none focus:border-teal-600"
            />
          </div>
        )}
      </div>

      {result.hasNav && result.isValid && (
        <div className="grid grid-cols-3 gap-2 px-3 py-2 rounded-md bg-slate-50 border border-slate-200 text-xs">
          <div>
            <div className="text-[11px] text-slate-500">قیمت لحظه‌ای بازار</div>
            <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5" dir="ltr">
              {Math.round(result.liveMarketPriceRial).toLocaleString('en-US')} R
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500">ارزش ذاتی (NAV)</div>
            <div className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5" dir="ltr">
              {Math.round(result.navRial).toLocaleString('en-US')} R
            </div>
          </div>
          <div>
            <div className="text-[11px] text-slate-500">اختلاف / حباب</div>
            <div
              className={`font-mono tabular-nums font-bold mt-0.5 ${
                result.isBubbleWarning
                  ? 'text-rose-700'
                  : result.status === 'DISCOUNT'
                  ? 'text-teal-700'
                  : 'text-slate-900'
              }`}
              dir="ltr"
            >
              {result.bubblePct >= 0 ? '+' : ''}
              {result.bubblePct.toFixed(2)}% ({result.premiumRial >= 0 ? '+' : ''}
              {Math.round(rialToToman(result.premiumRial)).toLocaleString('en-US')} T)
            </div>
          </div>
        </div>
      )}

      {(result.hasNav || result.isInvalidNav) && result.status !== 'EMPTY' && (
        <div
          role={result.isBubbleWarning || result.isInvalidNav ? 'alert' : 'status'}
          className={`px-3 py-2.5 rounded-md border text-xs space-y-1 ${statusTone}`}
        >
          <div className="flex items-start gap-2 font-semibold">
            {result.isBubbleWarning || result.isInvalidNav ? (
              <ShieldAlert className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
            ) : (
              <ShieldCheck className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
            )}
            <div className="space-y-0.5 leading-relaxed">
              {result.isBubbleWarning && (
                <div className="text-rose-800 font-bold">
                  Bubble Warning — هشدار حباب مثبت بالای {result.thresholdPct.toFixed(1)}٪
                </div>
              )}
              <div className="font-medium">{result.message}</div>
            </div>
          </div>

          {result.unitMismatchWarning && (
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-amber-900 pt-1 border-t border-rose-200/60">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
              <span>{result.unitMismatchWarning}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
