'use client';

import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Clock,
  Copy,
  Database,
  Send,
  ShieldAlert,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import type { V31SignalRecord } from '@/lib/quant/backtestEngine';
import type { T1LiquidityRadarAssessment } from '@/lib/quant/executionIntelAudit';
import {
  buildSignalDetailPlaybook,
  SignalPlaybookInput,
} from '@/lib/quant/signalDetailPlaybook';

export interface SignalDetailPlaybookDrawerProps {
  input: SignalPlaybookInput;
  coreSignal?: V31SignalRecord;
  liquidityRadar?: T1LiquidityRadarAssessment;
  onQuickTradeCoreSignal?: (sig: V31SignalRecord) => void;
  onGoToDataTab?: () => void;
  onSendSignalToExecution?: (req: {
    symbol: string;
    side: 'BUY' | 'SELL';
    shares: number;
    reasonFa?: string;
  }) => void;
}

function fmtTomanCompact(val: number): string {
  const abs = Math.abs(val);
  if (abs >= 1_000_000_000) {
    return `${(val / 1_000_000_000).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })} B`;
  }
  if (abs >= 1_000_000) {
    return `${Math.round(val / 1_000_000).toLocaleString('en-US')} M`;
  }
  return `${Math.round(val).toLocaleString('en-US')} T`;
}

export default function SignalDetailPlaybookDrawer({
  input,
  coreSignal,
  liquidityRadar,
  onQuickTradeCoreSignal,
  onGoToDataTab,
  onSendSignalToExecution,
}: SignalDetailPlaybookDrawerProps) {
  const [copied, setCopied] = useState(false);

  const playbook = useMemo(() => buildSignalDetailPlaybook(input), [input]);

  const isCore = input.layer === 'CORE_V32';
  const isSilverPrompt = input.layer === 'SILVER_PROMPT';
  const isBuy = input.action === 'BUY';
  const isSell = input.action === 'SELL';

  const handleCopyPlaybook = async () => {
    try {
      await navigator.clipboard.writeText(playbook.copyableInstructionTextFa);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API unavailable in restricted iframe contexts
    }
  };

  return (
    <div
      data-testid={`signal-detail-playbook-${input.moduleId}`}
      className="p-5 bg-slate-50/85 space-y-5 text-xs text-slate-700"
    >
      {/* 1. PLAIN-LANGUAGE EXECUTIVE SUMMARY + QUICK ACTIONS */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1.5 max-w-3xl">
          <div className="text-[11px] font-semibold text-teal-800">
            راهنمای کامل و گام‌به‌گام این ردیف · {input.moduleNameFa} ({input.layerLabelFa})
          </div>
          <h4 className="text-sm font-bold text-slate-900 leading-6">
            {playbook.headlineFa}
          </h4>
          <p className="text-xs text-slate-700 leading-6">{playbook.plainSummaryFa}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            data-testid={`copy-playbook-btn-${input.moduleId}`}
            onClick={handleCopyPlaybook}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-xs font-semibold text-slate-800 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            {copied ? (
              <Check className="w-3.5 h-3.5 text-emerald-700" />
            ) : (
              <Copy className="w-3.5 h-3.5 text-slate-600" />
            )}
            <span>{copied ? 'راهنما کپی شد' : 'کپی راهنمای کامل'}</span>
          </button>

          {isSilverPrompt && onGoToDataTab && (
            <button
              type="button"
              onClick={onGoToDataTab}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <Database className="w-3.5 h-3.5" />
              <span>بارگذاری CSV نقره</span>
            </button>
          )}

          {isCore && input.actionable && coreSignal && onQuickTradeCoreSignal && (
            <button
              type="button"
              onClick={() => onQuickTradeCoreSignal(coreSignal)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <span>{isBuy ? 'ثبت خرید در سبد' : 'ثبت فروش در سبد'}</span>
            </button>
          )}

          {onSendSignalToExecution &&
            input.actionable &&
            input.recommendedShares > 0 &&
            (isBuy || (isSell && input.heldShares > 0)) && (
              <button
                type="button"
                onClick={() =>
                  onSendSignalToExecution({
                    symbol: input.symbol,
                    side: isBuy ? 'BUY' : 'SELL',
                    shares: input.recommendedShares,
                    reasonFa: `[${input.moduleNameFa} · ${input.trancheScheduleFa}] ${input.commandFa}`,
                  })
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                <Send className="w-3.5 h-3.5" />
                <span>ارسال به میز اجرا</span>
              </button>
            )}
        </div>
      </div>

      {/* Ownership & Brokerage Timing Strip (hairline separated, zero nested boxes) */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3.5 border-t border-slate-200/80">
        <div className="space-y-1">
          <div className="flex items-center gap-1.5 font-bold text-slate-900">
            <Wallet className="w-3.5 h-3.5 text-teal-700 shrink-0" />
            <span>وضعیت مالکیت شما در سبد ثبت‌شده</span>
          </div>
          <p className="text-xs text-slate-700 leading-6">{playbook.ownershipExplanationFa}</p>
        </div>

        <div className="space-y-1">
          <div className="flex items-center gap-1.5 font-bold text-slate-900">
            <Clock className="w-3.5 h-3.5 text-teal-700 shrink-0" />
            <span>زمان و روش مناسب ثبت سفارش در کارگزاری</span>
          </div>
          <p className="text-xs text-slate-700 leading-6">{playbook.executionWindowFa}</p>
        </div>
      </div>

      {/* Anti-Trap / Active Risk Veto Alert Banner (only if triggered) */}
      {((isCore && coreSignal?.antiTrapVetoed && coreSignal.antiTrapReasonFa) ||
        input.riskVetoNoteFa) && (
        <div className="flex items-start gap-2 text-xs text-amber-950 bg-amber-50/90 border border-amber-200/80 rounded-lg px-3.5 py-2.5">
          <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <div className="space-y-0.5 leading-5">
            <div className="font-bold text-amber-900">هشدار محافظتی فعال روی این نماد:</div>
            <div>
              {isCore && coreSignal?.antiTrapVetoed && coreSignal.antiTrapReasonFa
                ? coreSignal.antiTrapReasonFa
                : input.riskVetoNoteFa}
            </div>
          </div>
        </div>
      )}

      {/* 2. STEP-BY-STEP TRANCHE EXECUTION PLAN */}
      <div className="pt-4 border-t border-slate-200/80 space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="font-bold text-slate-900">
            نقشه گام‌به‌گام پله‌های {isSell ? 'فروش / خروج' : 'خرید / ورود'}
            {playbook.trancheSteps.length > 0 && (
              <span className="font-normal text-slate-500 mr-2">
                ({input.trancheScheduleFa})
              </span>
            )}
          </div>
          {input.actionable && input.recommendedToman > 0 && (
            <div className="text-[11px] text-slate-600">
              جمع کل:{' '}
              <strong dir="ltr" className="font-mono tabular-nums text-slate-900">
                {fmtTomanCompact(input.recommendedToman)}
              </strong>{' '}
              ({input.portfolioPct.toFixed(1)}٪ از کل سبد ·{' '}
              <span dir="ltr" className="font-mono tabular-nums text-slate-800">
                {input.recommendedShares.toLocaleString('en-US')}
              </span>{' '}
              سهم)
            </div>
          )}
        </div>

        {playbook.trancheSteps.length > 0 ? (
          <>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {playbook.trancheSteps.map((step) => (
                <div
                  key={step.stepNumber}
                  className="bg-white/90 rounded-lg p-3.5 space-y-2 border border-slate-200/70"
                >
                  <div className="flex items-baseline justify-between gap-2 pb-2 border-b border-slate-100">
                    <span className="font-bold text-teal-800">{step.labelFa}</span>
                    <span dir="ltr" className="font-mono tabular-nums font-bold text-slate-900">
                      {fmtTomanCompact(step.amountToman)}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-600 space-y-1 leading-5">
                    {step.shares > 0 && (
                      <div>
                        تعداد تقریبی:{' '}
                        <strong dir="ltr" className="font-mono tabular-nums text-slate-900">
                          {step.shares.toLocaleString('en-US')}
                        </strong>{' '}
                        سهم
                      </div>
                    )}
                    <div>
                      <span className="font-semibold text-slate-800">زمان اجرا: </span>
                      {step.whenToExecuteFa}
                    </div>
                    <div>
                      <span className="font-semibold text-slate-800">نحوه ثبت: </span>
                      {step.orderRuleFa}
                    </div>
                  </div>
                </div>
              ))}
            </div>
            <p className="text-[11px] text-slate-600 leading-5">{input.trancheTimingFa}</p>
          </>
        ) : (
          <p className="text-xs text-slate-600 leading-6">
            برای این ردیف در تاریخ جاری پله خرید یا فروشی فعال نیست؛ به‌محض رسیدن قیمت و شاخص‌ها به آستانه امن، جدول به‌طور خودکار مبلغ دقیق و تفکیک پله‌های آن را محاسبه و نمایش می‌دهد.
          </p>
        )}
      </div>

      {/* 3. PLAIN-PERSIAN INDICATOR DECODER + V32.0 4-COMPONENT BREAKDOWN */}
      <div className="pt-4 border-t border-slate-200/80 space-y-3">
        <div className="font-bold text-slate-900">
          چرا این وضعیت اعلام شده؟ (معنی ساده شاخص‌ها به زبان فارسی)
        </div>

        {/* Core V32.0 4-component score breakdown (flat hairline strip) */}
        {isCore && coreSignal?.unifiedBreakdown && (
          <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x sm:divide-x-reverse divide-slate-200/80 bg-white/80 rounded-lg border border-slate-200/70 text-[11px]">
            <div className="p-2.5">
              <div className="text-slate-500">عمق دماسنج (از ۵۰)</div>
              <div dir="ltr" className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">
                {coreSignal.unifiedBreakdown.thermometerDepthPts.toFixed(1)} / 50
              </div>
            </div>
            <div className="p-2.5">
              <div className="text-slate-500">جاماندگی طلا / GSR (از ۲۰)</div>
              <div dir="ltr" className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">
                {coreSignal.unifiedBreakdown.goldRelativeLagPts.toFixed(1)} / 20
              </div>
            </div>
            <div className="p-2.5">
              <div className="text-slate-500">تأیید موج Lévy Area (از ۱۵)</div>
              <div dir="ltr" className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">
                {coreSignal.unifiedBreakdown.levyAreaConfirmPts.toFixed(1)} / 15
              </div>
            </div>
            <div className="p-2.5">
              <div className="text-slate-500">ریزساختار OWN (از ۱۵)</div>
              <div dir="ltr" className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">
                {coreSignal.unifiedBreakdown.ownMicrostructurePts.toFixed(1)} / 15
              </div>
            </div>
          </div>
        )}

        {/* Decoded technical terms in crisp readable list */}
        <div className="divide-y divide-slate-200/70">
          {playbook.decodedIndicators.map((ind, idx) => (
            <div key={idx} className="py-2.5 first:pt-0 last:pb-0 space-y-0.5">
              <div className="flex flex-wrap items-baseline gap-2">
                <span className="font-bold text-slate-900">{ind.termFa}</span>
                <span className="text-slate-300" aria-hidden="true">·</span>
                <span dir="ltr" className="font-mono tabular-nums font-semibold text-teal-800">
                  {ind.rawValue}
                </span>
              </div>
              <p className="text-xs text-slate-600 leading-6">{ind.plainMeaningFa}</p>
            </div>
          ))}
        </div>

        {/* Full Engine Rationale + T+1 Liquidity Radar */}
        <div className="pt-2 space-y-1.5 text-xs text-slate-600 leading-6">
          <div>
            <span className="font-bold text-slate-800">توضیح تحلیلی موتور: </span>
            {input.rationaleFa}
          </div>
          {liquidityRadar && (
            <div>
              <span className="font-bold text-slate-800">رادار نقدشوندگی و صف فردا (T+1): </span>
              {liquidityRadar.summaryFa} ({liquidityRadar.perCapitaLabelFa})
            </div>
          )}
        </div>
      </div>

      {/* 4. FUNDING SOURCE, EXIT PLAN & "DO NOT EXECUTE IF..." SAFETY CHECKLIST */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-4 border-t border-slate-200/80">
        <div className="space-y-2.5">
          <div className="flex items-center gap-1.5 font-bold text-slate-900">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
            <span>منبع تأمین پول و برنامه نگهداری / خروج</span>
          </div>
          <p className="text-xs text-slate-700 leading-6">{playbook.fundingPlanFa}</p>
          <p className="text-xs text-slate-600 leading-6">{playbook.exitAndRiskPlanFa}</p>
          <div className="text-[11px] text-slate-500 pt-1">
            منبع مدل:{' '}
            <span dir="ltr" className="font-mono text-slate-700">
              {input.citationShort}
            </span>
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center gap-1.5 font-bold text-slate-900">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" />
            <span>چه زمانی این دستور را اجرا نکنید؟ (چک‌لیست احتیاط)</span>
          </div>
          <ol className="space-y-1.5 text-xs text-slate-700 leading-6 list-decimal list-inside">
            {playbook.doNotExecuteIfFa.map((rule, idx) => (
              <li key={idx}>{rule}</li>
            ))}
          </ol>
        </div>
      </div>
    </div>
  );
}
