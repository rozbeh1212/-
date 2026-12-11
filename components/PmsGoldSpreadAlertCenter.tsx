'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { PrecomputedMarket } from '@/lib/quant/backtestEngine';
import {
  evaluateGoldEtfSpreadAnomalies,
  GoldSpreadAnomalyAlert,
} from '@/lib/quant/pmsReconciliation';
import type { TsetmcTickerQuote } from '@/lib/quant/tsetmcService';
import {
  AlertTriangle,
  ArrowRightLeft,
  Bell,
  BellOff,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  SlidersHorizontal,
  X,
} from 'lucide-react';

interface PmsGoldSpreadAlertCenterProps {
  ctx: PrecomputedMarket;
  liveQuotes?: TsetmcTickerQuote[];
  onNotifyAction?: (messageFa: string) => void;
  onSendToExecutionAdvisor?: (req: {
    symbol: string;
    side: 'BUY' | 'SELL';
    shares: number;
    reasonFa?: string;
  }) => void;
}

const THRESHOLD_PRESETS = [1.0, 1.5, 2.0, 3.0, 4.0];

function fmtPctSigned(val: number): string {
  if (!Number.isFinite(val)) return '0.0%';
  const clean = Math.abs(val) < 0.05 ? 0 : val;
  return `${clean > 0 ? '+' : ''}${clean.toFixed(1)}%`;
}

export default function PmsGoldSpreadAlertCenter({
  ctx,
  liveQuotes,
  onNotifyAction,
  onSendToExecutionAdvisor,
}: PmsGoldSpreadAlertCenterProps) {
  const [thresholdPct, setThresholdPct] = useState<number>(2.0);
  const [notificationsMuted, setNotificationsMuted] = useState<boolean>(false);
  const [dismissedIds, setDismissedIds] = useState<Record<string, boolean>>({});
  const [expanded, setExpanded] = useState<boolean>(false);
  const notifiedIdsRef = useRef<Set<string>>(new Set());

  const report = useMemo(
    () => evaluateGoldEtfSpreadAnomalies(ctx, liveQuotes, thresholdPct),
    [ctx, liveQuotes, thresholdPct]
  );

  const visibleAlerts = useMemo(
    () => report.alerts.filter((a) => !dismissedIds[a.id]),
    [report.alerts, dismissedIds]
  );

  // Fire live PMS notification once per newly detected spread anomaly (unless muted)
  useEffect(() => {
    if (notificationsMuted || !onNotifyAction || report.alerts.length === 0) return;
    for (const alert of report.alerts) {
      if (!notifiedIdsRef.current.has(alert.id)) {
        notifiedIdsRef.current.add(alert.id);
        onNotifyAction(`هشدار اسپرد طلا: ${alert.titleFa}`);
      }
    }
  }, [report.alerts, notificationsMuted, onNotifyAction]);

  const handleDismiss = (id: string) => {
    setDismissedIds((prev) => ({ ...prev, [id]: true }));
  };

  const handleResetDismissed = () => {
    setDismissedIds({});
  };

  const handleSwitchAction = (alert: GoldSpreadAnomalyAlert) => {
    if (!onSendToExecutionAdvisor) return;
    onSendToExecutionAdvisor({
      symbol: alert.expensiveSymbol,
      side: 'SELL',
      shares: 0,
      reasonFa: `پایش لحظه‌ای اسپرد طلا: ${alert.titleFa} — بررسی جابه‌جایی به ${alert.cheapSymbol}`,
    });
  };

  const hasAlerts = visibleAlerts.length > 0;
  const isCritical = visibleAlerts.some((a) => a.severity === 'CRITICAL');

  return (
    <section
      aria-label="پایش لحظه‌ای اختلاف قیمت صندوق‌های طلا و نوتیفیکیشن PMS"
      data-testid="pms-gold-spread-monitor"
      className={`rounded-xl border transition-colors ${
        isCritical
          ? 'bg-rose-50/70 border-rose-300'
          : hasAlerts
          ? 'bg-amber-50/70 border-amber-300'
          : 'bg-white border-slate-200'
      }`}
    >
      <div className="p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          {hasAlerts ? (
            <AlertTriangle
              className={`w-5 h-5 shrink-0 mt-0.5 ${
                isCritical ? 'text-rose-700' : 'text-amber-700'
              }`}
            />
          ) : (
            <CheckCircle2 className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" />
          )}

          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900">
              <span>پایش لحظه‌ای اسپرد صندوق‌های طلا (Gold ETF Spread Monitor)</span>
              <span className="text-slate-300" aria-hidden="true">
                ·
              </span>
              <span
                data-testid="pms-gold-spread-status"
                className={`text-xs font-semibold ${
                  isCritical
                    ? 'text-rose-700'
                    : hasAlerts
                    ? 'text-amber-800'
                    : report.status === 'INSUFFICIENT_DATA'
                    ? 'text-slate-500'
                    : 'text-teal-700'
                }`}
              >
                {isCritical
                  ? `هشدار فوری (${visibleAlerts.length} مورد)`
                  : hasAlerts
                  ? `هشدار واگرایی (${visibleAlerts.length} مورد)`
                  : report.status === 'INSUFFICIENT_DATA'
                  ? 'در انتظار حداقل ۲ صندوق طلا'
                  : 'عادی — بدون اختلاف غیرعادی'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
              <span>{report.sourceLabelFa}</span>
              <span className="text-slate-300" aria-hidden="true">
                ·
              </span>
              <span>
                حداکثر اسپرد حباب NAV:{' '}
                <strong className="font-mono tabular-nums text-slate-900" dir="ltr">
                  {report.maxBubbleSpreadPct !== null
                    ? `${report.maxBubbleSpreadPct.toFixed(2)}%`
                    : '—'}
                </strong>
              </span>
              <span className="text-slate-300" aria-hidden="true">
                ·
              </span>
              <span>
                حداکثر واگرایی روزانه:{' '}
                <strong className="font-mono tabular-nums text-slate-900" dir="ltr">
                  {report.maxReturnSpreadPct !== null
                    ? `${report.maxReturnSpreadPct.toFixed(2)}%`
                    : '—'}
                </strong>
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="flex items-center gap-1.5 text-xs text-slate-600 bg-slate-100/90 px-2.5 py-1.5 rounded-lg border border-slate-200">
            <SlidersHorizontal className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            <label htmlFor="pms-gold-spread-threshold" className="whitespace-nowrap">
              آستانه هشدار:
            </label>
            <select
              id="pms-gold-spread-threshold"
              data-testid="pms-gold-spread-threshold"
              value={thresholdPct}
              onChange={(e) => setThresholdPct(Number(e.target.value))}
              className="bg-transparent font-mono tabular-nums font-semibold text-slate-900 focus:outline-none cursor-pointer"
              dir="ltr"
            >
              {THRESHOLD_PRESETS.map((v) => (
                <option key={v} value={v}>
                  {v.toFixed(1)}%
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            data-testid="pms-gold-spread-mute-btn"
            aria-label={notificationsMuted ? 'فعال‌سازی اعلان‌های اسپرد طلا' : 'بی‌صدا کردن اعلان‌های اسپرد طلا'}
            onClick={() => setNotificationsMuted((prev) => !prev)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 transition-colors whitespace-nowrap"
          >
            {notificationsMuted ? (
              <>
                <BellOff className="w-3.5 h-3.5 text-slate-400" />
                <span>اعلان خاموش</span>
              </>
            ) : (
              <>
                <Bell className="w-3.5 h-3.5 text-teal-700" />
                <span>اعلان فعال</span>
              </>
            )}
          </button>

          <button
            type="button"
            data-testid="pms-gold-spread-expand-btn"
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 transition-colors whitespace-nowrap"
          >
            <span>جدول صندوق‌ها ({report.monitoredEtfs.length})</span>
            {expanded ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Active Spread Anomaly Notifications */}
      {visibleAlerts.length > 0 && (
        <div
          className="px-4 pb-4 space-y-2.5"
          data-testid="pms-gold-spread-alerts-list"
        >
          {visibleAlerts.map((alert) => (
            <div
              key={alert.id}
              className="p-3.5 rounded-lg bg-white border border-slate-200 flex flex-wrap items-start justify-between gap-3"
            >
              <div className="space-y-1 min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-slate-900">
                  <span
                    className={
                      alert.severity === 'CRITICAL'
                        ? 'text-rose-700'
                        : 'text-amber-700'
                    }
                  >
                    {alert.severity === 'CRITICAL' ? 'اخطار بحرانی' : 'هشدار اسپرد'}
                  </span>
                  <span className="text-slate-300" aria-hidden="true">
                    ·
                  </span>
                  <span>{alert.titleFa}</span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {alert.detailFa}
                </p>
                <p className="text-[11px] font-medium text-teal-800">
                  {alert.actionHintFa}
                </p>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {onSendToExecutionAdvisor && (
                  <button
                    type="button"
                    onClick={() => handleSwitchAction(alert)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-teal-700 hover:bg-teal-800 text-white rounded-lg transition-colors whitespace-nowrap"
                  >
                    <ArrowRightLeft className="w-3.5 h-3.5" />
                    <span>بررسی جابه‌جایی در میز اجرا</span>
                  </button>
                )}
                <button
                  type="button"
                  aria-label="بستن این اعلان"
                  onClick={() => handleDismiss(alert.id)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100 transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Dismissed Alerts Restore Option */}
      {report.alerts.length > visibleAlerts.length && (
        <div className="px-4 pb-3 text-[11px] text-slate-500 flex items-center justify-between">
          <span>
            {report.alerts.length - visibleAlerts.length} هشدار اسپرد بسته شده است.
          </span>
          <button
            type="button"
            onClick={handleResetDismissed}
            className="font-semibold text-teal-700 hover:underline"
          >
            نمایش دوباره هشدارها
          </button>
        </div>
      )}

      {/* Expandable Live Gold ETFs Matrix */}
      {expanded && (
        <div className="border-t border-slate-200 px-4 py-3 bg-slate-50/60 rounded-b-xl">
          {report.monitoredEtfs.length === 0 ? (
            <div className="text-xs text-slate-500 py-3 text-center">
              هنوز دیتای زنده یا فایل CSV صندوق‌های طلا (عیار، کهربا، لوتوس، طلا، گوهر) در دسترس نیست.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 px-2 text-right font-medium">نماد طلا</th>
                    <th className="py-2 px-2 text-right font-medium">پشتوانه</th>
                    <th className="py-2 px-2 text-left font-medium">قیمت معامله (تومان)</th>
                    <th className="py-2 px-2 text-left font-medium">ارزش ذاتی NAV</th>
                    <th className="py-2 px-2 text-left font-medium">حباب NAV</th>
                    <th className="py-2 px-2 text-left font-medium">تغییر روزانه</th>
                    <th className="py-2 px-2 text-left font-medium">منبع / زمان</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70">
                  {report.monitoredEtfs.map((etf) => (
                    <tr key={etf.symbol} className="hover:bg-white/80">
                      <td className="py-2 px-2 font-semibold text-slate-900">
                        {etf.symbol}
                      </td>
                      <td className="py-2 px-2 text-slate-600">
                        {etf.backingType === 'BULLION' ? 'شمش طلا' : 'سکه طلا'}
                      </td>
                      <td
                        className="py-2 px-2 text-left font-mono tabular-nums font-medium text-slate-900"
                        dir="ltr"
                      >
                        {Math.round(etf.priceToman).toLocaleString('en-US')}
                      </td>
                      <td
                        className="py-2 px-2 text-left font-mono tabular-nums text-slate-600"
                        dir="ltr"
                      >
                        {etf.navToman
                          ? Math.round(etf.navToman).toLocaleString('en-US')
                          : '—'}
                      </td>
                      <td
                        className={`py-2 px-2 text-left font-mono tabular-nums font-semibold ${
                          etf.navBubblePct === undefined
                            ? 'text-slate-400'
                            : etf.navBubblePct >= 3.0
                            ? 'text-rose-700'
                            : etf.navBubblePct >= 1.5
                            ? 'text-amber-700'
                            : 'text-teal-700'
                        }`}
                        dir="ltr"
                      >
                        {etf.navBubblePct !== undefined
                          ? fmtPctSigned(etf.navBubblePct)
                          : '—'}
                      </td>
                      <td
                        className={`py-2 px-2 text-left font-mono tabular-nums font-semibold ${
                          etf.dailyChangePct >= 0 ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                        dir="ltr"
                      >
                        {fmtPctSigned(etf.dailyChangePct)}
                      </td>
                      <td className="py-2 px-2 text-left text-[11px] text-slate-500">
                        <span>{etf.source === 'LIVE_TSETMC' ? 'زنده TSETMC' : 'CSV'}</span>
                        <span className="mx-1 text-slate-300">·</span>
                        <span className="font-mono tabular-nums" dir="ltr">
                          {etf.updatedAtStr}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
