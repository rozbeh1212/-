'use client';

import React from 'react';
import { AdtvSlippageAssessment } from '@/lib/quant/portfolioOptimization';
import { formatScaledCapital } from '@/lib/quant/persianFormat';
import ConceptHint from '@/components/ConceptHint';
import { AlertTriangle, CheckCircle2, ShieldAlert } from 'lucide-react';

interface AdtvSlippageAlertBannerProps {
  assessment: AdtvSlippageAssessment;
  enabled: boolean;
  /** Compact mode hides SAFE/NO_DATA cards and only renders when WARNING or CRITICAL triggers */
  compact?: boolean;
  testId?: string;
}

export default function AdtvSlippageAlertBanner({
  assessment,
  enabled,
  compact = false,
  testId = 'adtv-slippage-alert',
}: AdtvSlippageAlertBannerProps) {
  if (!enabled) return null;
  if (compact && (assessment.severity === 'SAFE' || assessment.severity === 'NO_DATA')) {
    return null;
  }
  if (assessment.severity === 'NO_DATA') {
    return null;
  }

  const isCritical = assessment.severity === 'CRITICAL';
  const isWarning = assessment.severity === 'WARNING';

  const containerStyle = isCritical
    ? 'bg-rose-50 border-rose-300 text-rose-950'
    : isWarning
    ? 'bg-amber-50 border-amber-300 text-amber-950'
    : 'bg-emerald-50/70 border-emerald-200 text-emerald-950';

  const barColor = isCritical
    ? 'bg-rose-600'
    : isWarning
    ? 'bg-amber-500'
    : 'bg-teal-600';

  const barWidthPct = Math.min(100, Math.max(2, assessment.pctOfAdtvShares * 5));

  return (
    <div
      role={isCritical || isWarning ? 'alert' : 'status'}
      data-testid={testId}
      data-severity={assessment.severity}
      className={`rounded-lg border p-3.5 text-xs space-y-2.5 ${containerStyle}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-2 min-w-0 flex-1">
          {isCritical ? (
            <ShieldAlert className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
          ) : isWarning ? (
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
          )}
          <div className="space-y-0.5 min-w-0">
            <div className="font-bold leading-snug">{assessment.headlineFa}</div>
            <p className="opacity-90 leading-relaxed">{assessment.detailFa}</p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!compact && (
            <ConceptHint
              titleFa="هشدار لغزش قیمت و حجم روزانه (ADTV)"
              plainFa="اگر سفارش خرید شما بخش بزرگی از میانگین حجم ۲۰ روزه سهم (ADTV) باشد، خودِ ورود شما صف فروش را جارو می‌کند و قیمت را مصنوعی بالا می‌برد."
              iranContextFa="در بورس ایران برای سرمایه‌های میلیاردی، عبور سفارش از ۵٪ تا ۱۰٪ حجم روزانه باعث لغزش (Slippage) سنگین می‌شود و باید در چند روز کاری خرد شود."
              connectedToFa="از تب «ریسک زنده» می‌توانید آستانه آن را تنظیم یا خاموش کنید و در «مقایسه بکتست» اثرش را ببینید."
              glossaryTermId="adtv_slippage"
              compactLabel="چرا مهم است؟"
            />
          )}
          <div
            dir="ltr"
            className="font-mono tabular-nums font-bold text-sm text-left"
          >
            {assessment.pctOfAdtvShares.toFixed(1)}% ADTV
          </div>
        </div>
      </div>

      {/* Participation Meter */}
      <div className="space-y-1">
        <div className="h-1.5 w-full rounded-full bg-white/80 overflow-hidden border border-black/5">
          <div
            className={`h-full transition-all duration-300 ${barColor}`}
            style={{ width: `${barWidthPct}%` }}
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[11px] opacity-90">
          <span>
            میانگین حجم ۲۰ روزه (ADTV):{' '}
            <strong className="font-mono tabular-nums" dir="ltr">
              {assessment.adtvShares.toLocaleString('en-US')}
            </strong>{' '}
            سهم
          </span>
          <span>
            تخمین لغزش قیمت (Slippage):{' '}
            <strong className="font-mono tabular-nums" dir="ltr">
              {assessment.estimatedSlippagePct.toFixed(2)}%
            </strong>{' '}
            (~{formatScaledCapital(assessment.estimatedSlippageToman)})
          </span>
          {(isCritical || isWarning) && (
            <span>
              سقف امن روزانه ({assessment.warningThresholdPct}٪ ADTV):{' '}
              <strong className="font-mono tabular-nums" dir="ltr">
                {assessment.recommendedMaxSingleDayShares.toLocaleString('en-US')}
              </strong>{' '}
              سهم ({assessment.recommendedSplitDays} روز)
            </span>
          )}
        </div>
        {assessment.blockTradeOutlierDetected && (
          <div className="text-[11px] font-medium opacity-90 pt-0.5">
            نکته نقدشوندگی بورس ایران: به دلیل معاملات بلوکی اخیر، نسبت سفارش شما به میانه گردش روزانه{' '}
            <strong className="font-mono tabular-nums" dir="ltr">
              {assessment.pctOfMedianValue.toFixed(1)}%
            </strong>{' '}
            است — احتیاط بیشتری اعمال کنید.
          </div>
        )}
      </div>
    </div>
  );
}
