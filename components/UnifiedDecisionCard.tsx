'use client';

import React, { useMemo } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CloudDownload,
  FileArchive,
  FileSpreadsheet,
  HelpCircle,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import {
  BankerCoachBrief,
  buildBankerCoachBrief,
  CoachActionType,
} from '@/lib/quant/bankerCoach';
import { LeveragedEtfRow } from '@/lib/quant/leveragedAnalytics';
import { LiveCommandSnapshot, LiveSignalItem } from '@/lib/quant/liveSignalEngine';
import { VaultState } from '@/lib/quant/types';
import { GlossaryTerm } from './BankerGlossaryProvider';
import SimpleGuidePanel from './SimpleGuidePanel';

interface UnifiedDecisionCardProps {
  uiMode: 'simple' | 'pro';
  snapshot: LiveCommandSnapshot;
  vault: VaultState;
  pendingSettlementsCount: number;
  flaggedBubbleRows: LeveragedEtfRow[];
  leveragedLoadedCount: number;
  practiceMode: boolean;
  isSyncingData: boolean;
  selectedSignal?: LiveSignalItem | null;
  guideOpen: boolean;
  onToggleGuide: () => void;
  onPrimaryAction: (actionType: CoachActionType) => void;
  onUploadZip?: () => void;
  onUploadCsv?: () => void;
}

export default function UnifiedDecisionCard({
  uiMode,
  snapshot,
  vault,
  pendingSettlementsCount,
  flaggedBubbleRows,
  leveragedLoadedCount,
  practiceMode,
  isSyncingData,
  selectedSignal,
  guideOpen,
  onToggleGuide,
  onPrimaryAction,
  onUploadZip,
  onUploadCsv,
}: UnifiedDecisionCardProps) {
  const brief: BankerCoachBrief = useMemo(
    () =>
      buildBankerCoachBrief({
        snapshot,
        pendingSettlementsCount,
        flaggedBubbleRows,
        leveragedLoadedCount,
        practiceMode,
      }),
    [
      snapshot,
      pendingSettlementsCount,
      flaggedBubbleRows,
      leveragedLoadedCount,
      practiceMode,
    ]
  );

  const hasRealData = !snapshot.blockedByGuard;
  const isOnboardingSync = !hasRealData && brief.actionType === 'SYNC_DATA';

  const toneSurface = isOnboardingSync
    ? 'bg-white border-teal-200'
    : {
        rose: 'bg-rose-50/70 border-rose-200',
        amber: 'bg-amber-50/70 border-amber-200',
        teal: 'bg-teal-50/70 border-teal-200',
        emerald: 'bg-emerald-50/70 border-emerald-200',
      }[brief.tone];

  const toneButton = isOnboardingSync
    ? 'bg-teal-700 hover:bg-teal-800 text-white'
    : {
        rose: 'bg-rose-700 hover:bg-rose-800 text-white',
        amber: 'bg-amber-700 hover:bg-amber-800 text-white',
        teal: 'bg-teal-700 hover:bg-teal-800 text-white',
        emerald: 'bg-slate-900 hover:bg-slate-800 text-white',
      }[brief.tone];

  const statusLabel = !hasRealData
    ? 'گام ۱: دریافت دیتای بازار'
    : brief.actionType === 'EXECUTE_SELL'
    ? 'فرمان فروش فعال'
    : brief.actionType === 'EXECUTE_BUY'
    ? 'فرصت خرید فعال'
    : brief.actionType === 'COMPLETE_SETTLEMENT'
    ? 'پیگیری تسویه کارگزاری'
    : brief.actionType === 'WAIT_BUBBLE_ALERT'
    ? 'هشدار حباب قیمتی'
    : 'وضعیت امن — دست نزنید';

  return (
    <section
      aria-label="تصمیم امروز"
      data-testid="unified-decision-card"
      className={`rounded-xl border overflow-hidden transition-colors ${toneSurface}`}
    >
      <div className="p-4 sm:p-5 space-y-4">
        {/* Top Row: Plain Status Label + Headline + Single Clear Primary CTA */}
        <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-700">
              {isOnboardingSync ? (
                <CloudDownload className="w-4 h-4 text-teal-700 shrink-0" />
              ) : brief.tone === 'rose' || brief.tone === 'amber' ? (
                <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0" />
              ) : brief.tone === 'teal' ? (
                <Sparkles className="w-4 h-4 text-teal-700 shrink-0" />
              ) : (
                <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
              )}
              <span>تصمیم امروز</span>
              <span className="text-slate-300">·</span>
              <span className="text-slate-900">{statusLabel}</span>
              {uiMode === 'pro' && (
                <>
                  <span className="text-slate-300">·</span>
                  <span className="ltr-isolate font-mono text-[11px] text-slate-600" dir="ltr">
                    {snapshot.strategy.codeKey}
                  </span>
                </>
              )}
            </div>

            <h2 className="text-lg sm:text-xl font-bold text-slate-950 leading-snug">
              {brief.headlineFa}
            </h2>

            <p className="text-xs sm:text-sm text-slate-700 leading-relaxed max-w-3xl">
              {brief.bestActionNowFa}
            </p>
          </div>

          <div className="shrink-0 flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="unified-decision-cta"
              disabled={isSyncingData && brief.actionType === 'SYNC_DATA'}
              onClick={() => onPrimaryAction(brief.actionType)}
              className={`px-4 py-2.5 text-xs sm:text-sm font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-2 disabled:opacity-50 ${toneButton}`}
            >
              {brief.actionType === 'SYNC_DATA' && <CloudDownload className="w-4 h-4 shrink-0" />}
              <span>
                {isSyncingData && brief.actionType === 'SYNC_DATA'
                  ? 'در حال دریافت دیتا...'
                  : brief.ctaLabelFa}
              </span>
              {brief.actionType !== 'SYNC_DATA' && <ArrowLeft className="w-4 h-4 shrink-0" />}
            </button>
          </div>
        </div>

        {/* Stale Data Alert (only when real gold data HAS loaded and is behind latest Tehran trading day) */}
        {hasRealData && brief.staleDataStatus?.hasData && brief.staleDataStatus.isStale && (
          <div
            role="alert"
            data-testid="coach-stale-data-alert"
            className="px-3.5 py-2.5 rounded-lg bg-amber-100/80 border border-amber-300 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2"
          >
            <div className="flex items-start gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 text-amber-800 shrink-0 mt-0.5" />
              <span className="leading-relaxed">{brief.staleDataStatus.messageFa}</span>
            </div>
            <button
              type="button"
              disabled={isSyncingData}
              onClick={() => onPrimaryAction('SYNC_DATA')}
              className="px-3 py-1.5 text-[11px] font-semibold bg-amber-800 hover:bg-amber-900 disabled:opacity-50 text-white rounded-md whitespace-nowrap shrink-0"
            >
              آپدیت از تلگرام
            </button>
          </div>
        )}

        {/* State-Driven Body: Onboarding 1-2-3 when waiting for Gold Data, OR Market Mood + Next Steps when ready */}
        {!hasRealData ? (
          <div className="space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              <div className="bg-white/95 border border-slate-200 rounded-lg p-3.5 space-y-1">
                <div className="font-bold text-teal-800">گام ۱ · دریافت فایل قیمت‌ها</div>
                <p className="text-slate-600 leading-relaxed">
                  دیتابیس روزانه را از تلگرام دریافت کنید یا فایل ZIP / CSV قیمت طلا (عیار یا لوتوس) را انتخاب کنید.
                </p>
              </div>
              <div className="bg-white/95 border border-slate-200 rounded-lg p-3.5 space-y-1">
                <div className="font-bold text-slate-900">گام ۲ · نمایش فرمان امروز</div>
                <p className="text-slate-600 leading-relaxed">
                  بلافاصله مشخص می‌شود امروز باید خرید پله‌ای انجام دهید، بفروشید یا دست نزنید.
                </p>
              </div>
              <div className="bg-white/95 border border-slate-200 rounded-lg p-3.5 space-y-1">
                <div className="font-bold text-slate-900">گام ۳ · کپی مظنه در کارگزاری</div>
                <p className="text-slate-600 leading-relaxed">
                  قیمت دقیق به ریال و تعداد آماده کپی می‌شود تا بدون اشتباه صفر در کارگزاری ثبت کنید.
                </p>
              </div>
            </div>

            {(onUploadZip || onUploadCsv) && (
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 pt-0.5">
                <span>فایل روی کامپیوتر دارید؟</span>
                {onUploadZip && (
                  <button
                    type="button"
                    disabled={isSyncingData}
                    onClick={onUploadZip}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-800 font-medium rounded-lg transition-colors whitespace-nowrap"
                  >
                    <FileArchive className="w-3.5 h-3.5 text-teal-700" />
                    انتخاب فایل ZIP
                  </button>
                )}
                {onUploadCsv && (
                  <button
                    type="button"
                    disabled={isSyncingData}
                    onClick={onUploadCsv}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-800 font-medium rounded-lg transition-colors whitespace-nowrap"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5 text-teal-700" />
                    انتخاب فایل‌های CSV
                  </button>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 text-xs leading-relaxed">
            <div className="lg:col-span-6 bg-white/95 border border-slate-200/90 rounded-lg p-3.5 space-y-1">
              <div className="font-bold text-slate-900">الان وضعیت بازار چطور است؟</div>
              <p className="text-slate-700">{brief.marketMoodFa}</p>
            </div>
            <div className="lg:col-span-6 bg-white/95 border border-slate-200/90 rounded-lg p-3.5 space-y-1">
              <div className="font-bold text-slate-900 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                <span>چک‌لیست ۳ مرحله‌ای امروز</span>
              </div>
              <div className="space-y-0.5 text-slate-700">
                {brief.nextChecklistFa.map((step, idx) => (
                  <div key={idx}>{step}</div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Quiet Bottom Strip: Plain-Language Guide Toggle + Quick Glossary Terms */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-slate-200/70 text-[11px] text-slate-600">
          <div className="flex flex-wrap items-center gap-2">
            <span>اصطلاحات مهم:</span>
            <GlossaryTerm termId="nav" />
            <GlossaryTerm termId="bubble" />
            <GlossaryTerm termId="gold_percentile" />
            <GlossaryTerm termId="limit_order" />
          </div>

          <button
            type="button"
            data-testid="simple-guide-toggle"
            aria-expanded={guideOpen}
            onClick={onToggleGuide}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-800 hover:text-teal-950 transition-colors whitespace-nowrap"
          >
            <HelpCircle className="w-3.5 h-3.5 shrink-0" />
            <span>
              {guideOpen
                ? 'بستن راهنمای گام‌به‌گام سبد و برگه سفارش'
                : 'راهنمای ساده (معنی کیف‌پول‌ها و برگه سفارش)'}
            </span>
            {guideOpen ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Expandable Plain-Language Drawer Inside Unified Card (no duplicate box!) */}
      {guideOpen && (
        <div className="border-t border-slate-200 bg-white">
          <SimpleGuidePanel
            snapshot={snapshot}
            vault={vault}
            practiceMode={practiceMode}
            pendingSettlementsCount={pendingSettlementsCount}
            selectedSignal={selectedSignal}
            open={true}
            onToggleOpen={onToggleGuide}
            embedded={true}
          />
        </div>
      )}
    </section>
  );
}
