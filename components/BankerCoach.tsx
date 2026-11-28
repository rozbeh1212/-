'use client';

import React, { useMemo } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Compass,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import {
  BankerCoachBrief,
  buildBankerCoachBrief,
  CoachActionType,
} from '@/lib/quant/bankerCoach';
import { LeveragedEtfRow } from '@/lib/quant/leveragedAnalytics';
import { LiveCommandSnapshot } from '@/lib/quant/liveSignalEngine';
import { GlossaryTerm } from './BankerGlossaryProvider';

interface BankerCoachProps {
  snapshot: LiveCommandSnapshot;
  pendingSettlementsCount: number;
  flaggedBubbleRows: LeveragedEtfRow[];
  leveragedLoadedCount: number;
  practiceMode: boolean;
  onCoachCta: (actionType: CoachActionType) => void;
}

export default function BankerCoach({
  snapshot,
  pendingSettlementsCount,
  flaggedBubbleRows,
  leveragedLoadedCount,
  practiceMode,
  onCoachCta,
}: BankerCoachProps) {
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

  const toneBox = {
    rose: 'bg-rose-50/75 border-rose-300',
    amber: 'bg-amber-50/75 border-amber-300',
    teal: 'bg-teal-50/75 border-teal-300',
    emerald: 'bg-emerald-50/75 border-emerald-300',
  }[brief.tone];

  const toneBtn = {
    rose: 'bg-rose-700 hover:bg-rose-800 text-white',
    amber: 'bg-amber-700 hover:bg-amber-800 text-white',
    teal: 'bg-teal-700 hover:bg-teal-800 text-white',
    emerald: 'bg-slate-900 hover:bg-slate-800 text-white',
  }[brief.tone];

  return (
    <section
      aria-label="دستیار راهنمای ساده Banker Coach"
      data-testid="banker-coach"
      className={`rounded-xl border p-4 sm:p-5 space-y-4 ${toneBox}`}
    >
      {/* Top Row: Plain Headline + Primary Recommended Action Button */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
            {brief.tone === 'rose' || brief.tone === 'amber' ? (
              <AlertTriangle className="w-4 h-4 text-rose-700 shrink-0" />
            ) : brief.tone === 'teal' ? (
              <Sparkles className="w-4 h-4 text-teal-700 shrink-0" />
            ) : (
              <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
            )}
            <span>دستیار ساده بنکدار (Banker Coach)</span>
          </div>
          <h2 className="text-base sm:text-lg font-bold text-slate-950 leading-snug">
            {brief.headlineFa}
          </h2>
        </div>

        <button
          type="button"
          data-testid="banker-coach-cta"
          onClick={() => onCoachCta(brief.actionType)}
          className={`px-4 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 ${toneBtn}`}
        >
          <span>{brief.ctaLabelFa}</span>
          <ArrowLeft className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Stale Data Guard Notice (only when real data loaded is behind latest closed Tehran trading day) */}
      {brief.staleDataStatus?.hasData && brief.staleDataStatus.isStale && (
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
            onClick={() => onCoachCta('SYNC_DATA')}
            className="px-3 py-1.5 text-[11px] font-semibold bg-amber-800 hover:bg-amber-900 text-white rounded-md whitespace-nowrap shrink-0"
          >
            آپدیت از تلگرام
          </button>
        </div>
      )}

      {/* 3 Simple Cards: Market Now / Selected Strategy / Best Action */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 text-xs leading-relaxed">
        <div className="bg-white/95 border border-slate-200/90 rounded-lg p-3.5 space-y-1.5">
          <div className="font-bold text-slate-900 flex items-center gap-1.5">
            <Compass className="w-3.5 h-3.5 text-teal-700 shrink-0" />
            <span>وضعیت فعلی بازار به زبان ساده</span>
          </div>
          <p className="text-slate-700">{brief.marketMoodFa}</p>
        </div>

        <div className="bg-white/95 border border-slate-200/90 rounded-lg p-3.5 space-y-1.5">
          <div className="font-bold text-slate-900">استراتژی انتخابی الان چطور عمل می‌کند؟</div>
          <p className="text-slate-700">{brief.strategyPlainFa}</p>
        </div>

        <div className="bg-white/95 border border-slate-200/90 rounded-lg p-3.5 space-y-1.5">
          <div className="font-bold text-teal-900">الان بهترین کار چیست؟</div>
          <p className="text-slate-800 font-medium">{brief.bestActionNowFa}</p>
        </div>
      </div>

      {/* Simple 3-Step Checklist + Quick Glossary Links */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-[11px] text-slate-700">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {brief.nextChecklistFa.map((step, i) => (
            <span key={i} className="font-medium">
              {step}
            </span>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-slate-600">
          <span>اصطلاحات سریع:</span>
          <GlossaryTerm termId="nav" />
          <GlossaryTerm termId="bubble" />
          <GlossaryTerm termId="gold_percentile" />
          <GlossaryTerm termId="pecking_order" />
        </div>
      </div>
    </section>
  );
}
