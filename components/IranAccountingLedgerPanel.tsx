'use client';

import React, { useMemo, useState } from 'react';
import { PrecomputedMarket } from '@/lib/quant/backtestEngine';
import {
  applyBrokerReconciliation,
  buildDoubleEntryJournal,
  computeBrokerReconciliation,
  computeGipsPerformanceSummary,
  exportAccountingJournalCsv,
  getLockedBonusSharesBySymbol,
  recordCorporateAction,
  recordExternalCashFlow,
  settleCorporateAction,
} from '@/lib/quant/accountingLedger';
import { parseNumericInput } from '@/lib/quant/orderValidation';
import { formatScaledCapital, tomanToRial } from '@/lib/quant/persianFormat';
import { normalizeVaultState } from '@/lib/quant/pmsEngine';
import { REGISTRY_V11 } from '@/lib/quant/registry';
import {
  AccountingWalletTarget,
  CorporateActionType,
  ExternalCashFlowType,
  VaultState,
} from '@/lib/quant/types';
import ConceptHint from '@/components/ConceptHint';
import {
  AlertTriangle,
  ArrowDownCircle,
  ArrowUpCircle,
  BookOpenCheck,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Landmark,
  Lock,
  Percent,
  RefreshCw,
  Scale,
  ShieldCheck,
} from 'lucide-react';

interface IranAccountingLedgerPanelProps {
  ctx: PrecomputedMarket;
  vault: VaultState;
  practiceMode?: boolean;
  onUpdateVault: (next: VaultState) => void;
  onNotifyAction?: (msgFa: string) => void;
  onOpenBrokerAutoImport?: () => void;
}

type AccountingSubView = 'flows' | 'corporate' | 'reconcile' | 'journal';

export default function IranAccountingLedgerPanel({
  ctx,
  vault,
  practiceMode = false,
  onUpdateVault,
  onNotifyAction,
  onOpenBrokerAutoImport,
}: IranAccountingLedgerPanelProps) {
  const safeVault = useMemo(() => normalizeVaultState(vault), [vault]);
  const [subView, setSubView] = useState<AccountingSubView>('flows');
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  const lastDay = ctx.calendar[ctx.calendar.length - 1] ?? {
    date: safeVault.lastAccrualDate || '2026-10-28',
    jDate: '1405/08/06',
  };

  // Computed institutional accounting reports
  const gipsSummary = useMemo(
    () => computeGipsPerformanceSummary(safeVault, ctx),
    [safeVault, ctx]
  );
  const journalReport = useMemo(
    () => buildDoubleEntryJournal(safeVault, ctx),
    [safeVault, ctx]
  );
  const lockedBonusBySym = useMemo(
    () => getLockedBonusSharesBySymbol(safeVault),
    [safeVault]
  );

  // --- Sub-view 1: External Cash Flow Form ---
  const [flowType, setFlowType] = useState<ExternalCashFlowType>('DEPOSIT');
  const [flowAmountInput, setFlowAmountInput] = useState<string>(
    practiceMode ? '10' : '10'
  ); // in Billion Toman (or Million in practice mode)
  const [flowWallet, setFlowWallet] = useState<AccountingWalletTarget>('FREE_CASH');
  const [flowNote, setFlowNote] = useState<string>('');

  // --- Sub-view 2: Iran TSE Corporate Actions Form ---
  const openSymbols = useMemo(
    () => Object.keys(safeVault.positions),
    [safeVault.positions]
  );
  const [caSymbol, setCaSymbol] = useState<string>(
    () => openSymbols[0] ?? REGISTRY_V11[0]?.symbol ?? 'استیل'
  );
  const [caType, setCaType] = useState<CorporateActionType>('DPS_DECLARED');
  const [caValueInput, setCaValueInput] = useState<string>('200');
  const [caRightsSharesInput, setCaRightsSharesInput] = useState<string>('50000');
  const [caNote, setCaNote] = useState<string>('');

  // --- Sub-view 3: Broker Reconciliation & Rebate ---
  const [brokerTagInput, setBrokerTagInput] = useState<string>(
    safeVault.defaultBrokerTag ?? 'کارگزاری اصلی'
  );
  const [brokerDiscountInput, setBrokerDiscountInput] = useState<string>(
    String(safeVault.brokerDiscountPct ?? 0)
  );
  const [brokerCashInput, setBrokerCashInput] = useState<string>(
    String(Math.round(safeVault.freeCash))
  );
  const [brokerSharesMap, setBrokerSharesMap] = useState<Record<string, string>>({});

  const parsedBrokerShares = useMemo(() => {
    const out: Record<string, number> = {};
    for (const [sym, pos] of Object.entries(safeVault.positions)) {
      const raw = brokerSharesMap[sym];
      const parsed = raw !== undefined && raw.trim() !== '' ? parseNumericInput(raw) : pos.shares;
      out[sym] = parsed !== null && Number.isFinite(parsed) ? Math.round(parsed) : pos.shares;
    }
    return out;
  }, [safeVault.positions, brokerSharesMap]);

  const reconciliationPreview = useMemo(() => {
    const cashVal = parseNumericInput(brokerCashInput);
    const safeCash = cashVal !== null && cashVal >= 0 ? cashVal : Math.round(safeVault.freeCash);
    return computeBrokerReconciliation(safeVault, ctx, {
      brokerTag: brokerTagInput,
      brokerCashToman: safeCash,
      brokerSharesBySymbol: parsedBrokerShares,
      date: lastDay.date,
      jDate: lastDay.jDate,
    });
  }, [safeVault, ctx, brokerTagInput, brokerCashInput, parsedBrokerShares, lastDay.date, lastDay.jDate]);

  // Handlers
  const handleSubmitCashFlow = (e: React.FormEvent) => {
    e.preventDefault();
    const num = parseNumericInput(flowAmountInput);
    if (!num || num <= 0) {
      setNotice({ type: 'err', msg: 'مبلغ واردشده باید عددی بزرگ‌تر از صفر باشد.' });
      return;
    }
    const unitMultiplier = practiceMode ? 1_000_000 : 1_000_000_000;
    const amountToman = Math.round(num * unitMultiplier);

    const res = recordExternalCashFlow(safeVault, ctx, {
      type: flowType,
      amountToman,
      walletTarget: flowType === 'PENSION_PAYOUT' ? 'SAFE_SKIM' : flowWallet,
      date: lastDay.date,
      jDate: lastDay.jDate,
      noteFa: flowNote,
      brokerTag: safeVault.defaultBrokerTag,
    });
    if (res.error) {
      setNotice({ type: 'err', msg: res.error });
      return;
    }
    onUpdateVault(res.vault);
    setFlowNote('');
    const label =
      flowType === 'DEPOSIT'
        ? 'واریز سرمایه'
        : flowType === 'PENSION_PAYOUT'
        ? 'پرداخت مستمری'
        : 'برداشت سرمایه';
    const msg = `${label} به مبلغ ${formatScaledCapital(amountToman)} تومان ثبت شد — واحد NAV به‌روز شد و بازده TWR بدون خطا باقی ماند.`;
    setNotice({ type: 'ok', msg });
    onNotifyAction?.(msg);
  };

  const handleSubmitCorporateAction = (e: React.FormEvent) => {
    e.preventDefault();
    const val = parseNumericInput(caValueInput);
    const rShares = parseNumericInput(caRightsSharesInput);
    const res = recordCorporateAction(safeVault, {
      symbol: caSymbol,
      type: caType,
      date: lastDay.date,
      jDate: lastDay.jDate,
      dpsPerShareToman: caType === 'DPS_DECLARED' ? val ?? 0 : undefined,
      bonusPct: caType === 'BONUS_SHARES' ? val ?? 0 : undefined,
      rightsCashAmountToman: caType === 'RIGHTS_ISSUE_SELL' ? val ?? 0 : undefined,
      rightsShares:
        caType === 'RIGHTS_ISSUE_EXERCISE' || caType === 'RIGHTS_ISSUE_SELL'
          ? rShares ?? 0
          : undefined,
      rightsNominalCostPerShareToman: caType === 'RIGHTS_ISSUE_EXERCISE' ? val ?? 100 : undefined,
      noteFa: caNote,
    });
    if (res.error) {
      setNotice({ type: 'err', msg: res.error });
      return;
    }
    onUpdateVault(res.vault);
    setCaNote('');
    const msg = `رویداد شرکتی روی نماد ${caSymbol} ثبت شد و تا زمان تسویه رسمی در وضعیت «در انتظار» ردیابی می‌شود.`;
    setNotice({ type: 'ok', msg });
    onNotifyAction?.(msg);
  };

  const handleSettleCorporateAction = (actionId: string) => {
    const res = settleCorporateAction(safeVault, actionId, lastDay.date, lastDay.jDate);
    if (res.error) {
      setNotice({ type: 'err', msg: res.error });
      return;
    }
    onUpdateVault(res.vault);
    const msg =
      'رویداد شرکتی تسویه نهایی شد و مانده نقد یا تعداد سهام و میانگین بهای تمام‌شده (IFRS 9) به‌روزرسانی گردید.';
    setNotice({ type: 'ok', msg });
    onNotifyAction?.(msg);
  };

  const handleSaveBrokerSettings = () => {
    const disc = parseNumericInput(brokerDiscountInput);
    const safeDisc = disc !== null ? Math.min(30, Math.max(0, disc)) : 0;
    onUpdateVault({
      ...safeVault,
      brokerDiscountPct: safeDisc,
      defaultBrokerTag: brokerTagInput.trim() || 'کارگزاری اصلی',
    });
    const msg = `تنظیمات کارگزاری (${brokerTagInput.trim() || 'اصلی'} با ${safeDisc}٪ تخفیف کارمزد) ذخیره شد.`;
    setNotice({ type: 'ok', msg });
    onNotifyAction?.(msg);
  };

  const handleApplyReconciliation = () => {
    const cashVal = parseNumericInput(brokerCashInput);
    if (cashVal === null || cashVal < 0) {
      setNotice({ type: 'err', msg: 'مبلغ مانده نقد گزارش کارگزاری باید عدد نامنفی باشد.' });
      return;
    }
    const res = applyBrokerReconciliation(safeVault, ctx, {
      brokerTag: brokerTagInput,
      brokerCashToman: Math.round(cashVal),
      brokerSharesBySymbol: parsedBrokerShares,
      date: lastDay.date,
      jDate: lastDay.jDate,
    });
    onUpdateVault(res.vault);
    const msg =
      res.snapshot.status === 'MATCHED'
        ? 'مانده دفترکل با کارگزاری ۱۰۰٪ منطبق است و سند تایید ثبت شد.'
        : 'سند تعدیل مغایرت کارگزاری بدون دستکاری تاریخچه معاملات ثبت شد و دفترکل تراز ماند.';
    setNotice({ type: 'ok', msg });
    onNotifyAction?.(msg);
  };

  const handleDownloadCsv = () => {
    const csv = exportAccountingJournalCsv(journalReport);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = practiceMode
      ? 'iran_accounting_journal_practice.csv'
      : 'iran_accounting_journal_main.csv';
    a.click();
    URL.revokeObjectURL(url);
    setNotice({
      type: 'ok',
      msg: 'فایل اکسل دفترکل دوطرفه (با پشتیبانی کامل فارسی UTF-8 BOM) دانلود شد.',
    });
  };

  const unitLabelFa = practiceMode ? 'میلیون تومان' : 'میلیارد تومان';

  return (
    <section
      aria-label="حسابداری استاندارد ایران (GIPS / IAS 29 / دفترکل دوطرفه)"
      data-testid="iran-accounting-panel"
      className="space-y-5"
    >
      {/* Top 4-Card GIPS 2020 & IAS 29 Triple-Numeraire Strip */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* Card 1: GIPS TWR vs XIRR */}
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-2.5">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700">
                بازده واقعی مهارت (TWR / GIPS)
              </span>
              <ConceptHint
                titleFa="تفاوت TWR و XIRR (استاندارد GIPS 2020)"
                plainFa="TWR نشان می‌دهد استراتژی شما خالص چقدر سود ساخته؛ حتی اگر وسط راه پول جدید بریزید یا مستمری بردارید، این عدد گمراه نمی‌شود. XIRR بازده سالانه واقعیِ جیب خودتان با تاریخ دقیق واریزهاست."
                iranContextFa="وقتی با سرمایه ۶۶ میلیاردی مستمری ماهانه برمی‌دارید یا واریز جدید دارید، بدون واحدسازی (Unitization) نسبت شارپ و بازده به‌غلط تغییر می‌کند."
                connectedToFa="واریز/برداشت در همین بخش → واحد NAV را آپدیت می‌کند → ریسک زنده (شارپ) و بکتست را دقیق نگه می‌دارد."
                glossaryTermId="twr_xirr"
                testId="hint-twr-xirr"
              />
            </div>

            <div
              dir="ltr"
              data-testid="accounting-twr-value"
              className={`text-right text-2xl font-bold font-mono tabular-nums ${
                gipsSummary.twrPct >= 0 ? 'text-teal-800' : 'text-rose-700'
              }`}
            >
              {gipsSummary.twrPct >= 0 ? '+' : ''}
              {gipsSummary.twrPct.toFixed(2)}%
            </div>

            <div className="text-xs text-slate-600 flex items-center justify-between">
              <span>بازده پولی سالانه (XIRR):</span>
              <span dir="ltr" className="font-mono tabular-nums font-semibold text-slate-900">
                {gipsSummary.mwrXirrAnnualPct >= 0 ? '+' : ''}
                {gipsSummary.mwrXirrAnnualPct.toFixed(1)}%
              </span>
            </div>
          </div>

          <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-500 flex items-center justify-between">
            <span>قیمت هر واحد NAV:</span>
            <span dir="ltr" className="font-mono tabular-nums text-slate-800">
              {Math.round(gipsSummary.unitPriceNowToman).toLocaleString('en-US')} T
            </span>
          </div>
        </div>

        {/* Card 2: IAS 29 Iran Triple-Numeraire */}
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-2.5">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700">
                ارزش سه‌مبنایی (تومان / طلا / تورم)
              </span>
              <ConceptHint
                titleFa="حسابداری سه‌مبنایی در اقتصاد پرتورم ایران (IAS 29)"
                plainFa="دارایی شما را همزمان با ۳ خط‌کش می‌سنجد: تومان اسمی، تعداد واحد طلا (آلفای طلا) و قدرت خرید حقیقی بعد از کسر تورم CPI."
                iranContextFa="در تورم بالای ایران ممکن است به تومان سود کرده باشید اما نسبت به طلا یا تورم عقب افتاده باشید. خط‌کش طلا و تورم حقیقت قدرت خرید را نشان می‌دهد."
                connectedToFa="قیمت واقعی طلا و CPI از «دیتای بازار» می‌آید و با «سپر و پارک طلا» در دفتر حساب هماهنگ است."
                glossaryTermId="ias29_triple_numeraire"
                testId="hint-triple-numeraire"
              />
            </div>

            <div dir="ltr" className="text-right text-2xl font-bold font-mono tabular-nums text-amber-700">
              {Math.round(gipsSummary.currentGoldUnitsEquiv).toLocaleString('en-US')} واحد طلا
            </div>

            <div className="text-xs text-slate-600 space-y-0.5">
              <div className="flex items-center justify-between">
                <span>قدرت خرید حقیقی (پس از تورم):</span>
                <span
                  dir="ltr"
                  className={`font-mono tabular-nums font-semibold ${
                    gipsSummary.realPurchasingPowerReturnPct >= 0
                      ? 'text-teal-700'
                      : 'text-rose-700'
                  }`}
                >
                  {gipsSummary.realPurchasingPowerReturnPct >= 0 ? '+' : ''}
                  {gipsSummary.realPurchasingPowerReturnPct.toFixed(1)}%
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>آلفای طلا (نسبت به طلای خالی):</span>
                <span dir="ltr" className="font-mono tabular-nums font-semibold text-slate-900">
                  {gipsSummary.goldAlphaPct >= 0 ? '+' : ''}
                  {gipsSummary.goldAlphaPct.toFixed(1)}%
                </span>
              </div>
            </div>
          </div>

          <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-500 flex items-center justify-between">
            <span>نقد در معرض سایش تورم:</span>
            <span dir="ltr" className="font-mono tabular-nums text-slate-800">
              {gipsSummary.cashWeightPct.toFixed(0)}% سبد
            </span>
          </div>
        </div>

        {/* Card 3: Iran Costs, 0.5% Sell Tax, & Corporate Receivables */}
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-2.5">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700">
                کارمزد، مالیات ۰.۵٪ و مطالبات مجمع
              </span>
              <ConceptHint
                titleFa="تفکیک کارمزد کارگزاری، مالیات فروش سهام و مطالبات"
                plainFa="کارمزد کارگزاری را از مالیات مقطوع فروش سهام (۰.۵٪ بورس ایران) جدا می‌کند، سود تخفیف کارمزد شما را نشان می‌دهد و سودهای نقدی مجمع دریافتنی را ردیابی می‌کند."
                iranContextFa="در بورس ایران صندوق‌ها از مالیات ۰.۵٪ فروش سهام معافند اما تک‌سهم‌ها مالیات ۰.۵٪ دارند و تخفیف کارمزد تا ۳۰٪ روی سرمایه سنگین تفاوت بزرگی می‌سازد."
                connectedToFa="با ثبت هر معامله در «میز اجرا» یا «دفتر حساب» و تنظیم تخفیف در «مغایرت‌گیری» خودکار به‌روز می‌شود."
                glossaryTermId="corporate_actions_iran"
                testId="hint-cost-tax"
              />
            </div>

            <div dir="ltr" className="text-right text-xl font-bold font-mono tabular-nums text-slate-900">
              {formatScaledCapital(
                gipsSummary.totalCommissionToman + gipsSummary.totalSellTax05PctToman
              )}{' '}
              T
            </div>

            <div className="text-xs text-slate-600 space-y-0.5">
              <div className="flex items-center justify-between">
                <span>مالیات فروش سهام (۰.۵٪):</span>
                <span dir="ltr" className="font-mono tabular-nums text-slate-900">
                  {formatScaledCapital(gipsSummary.totalSellTax05PctToman)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>صرفه‌جویی تخفیف کارمزد ({gipsSummary.brokerDiscountPct}٪):</span>
                <span dir="ltr" className="font-mono tabular-nums text-teal-700 font-semibold">
                  +{formatScaledCapital(gipsSummary.estimatedRebateSavedToman)}
                </span>
              </div>
            </div>
          </div>

          <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-500 flex items-center justify-between">
            <span>سود مجمع دریافتنی (DPS):</span>
            <span dir="ltr" className="font-mono tabular-nums text-amber-800 font-semibold">
              {formatScaledCapital(gipsSummary.pendingDpsReceivablesToman)} T
            </span>
          </div>
        </div>

        {/* Card 4: Double-Entry Trial Balance Integrity */}
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-2.5">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700">
                تراز دفترکل دوطرفه ریالی
              </span>
              <ConceptHint
                titleFa="دفترکل دوطرفه ریالی (استاندارد بانکی)"
                plainFa="تمام رویدادها (خرید، فروش، کارمزد، واریز، مجمع، مغایرت) به ریالِ صحیح در دو ستون بدهکار و بستانکار ثبت می‌شوند تا هیچ ریالی گم نشود."
                iranContextFa="کارگزاری‌ها و سپرده‌گذاری مرکزی ایران همه اسناد رسمی را به «ریال» نگه می‌دارند؛ این دفترکل مستقیماً قابل تطبیق با صورت‌حساب رسمی و خروجی اکسل است."
                connectedToFa="هر معامله، واریز، رویداد شرکتی و مغایرت به‌طور خودکار سند تراز خود را در این دفترکل می‌سازد."
                glossaryTermId="double_entry_ledger"
                testId="hint-double-entry"
              />
            </div>

            <div className="flex items-center justify-between pt-0.5">
              <span
                data-testid="accounting-trial-balance-status"
                className={`inline-flex items-center gap-1.5 text-base font-bold ${
                  journalReport.isBalanced ? 'text-teal-700' : 'text-rose-700'
                }`}
              >
                {journalReport.isBalanced ? (
                  <>
                    <CheckCircle2 className="w-5 h-5" />
                    تراز ۱۰۰٪ دقیق
                  </>
                ) : (
                  <>
                    <AlertTriangle className="w-5 h-5" />
                    عدم تراز
                  </>
                )}
              </span>
              <span className="text-xs font-mono tabular-nums text-slate-600" dir="ltr">
                {journalReport.entryCount} سند
              </span>
            </div>

            <div className="text-xs text-slate-600 flex items-center justify-between">
              <span>اختلاف بدهکار/بستانکار:</span>
              <span dir="ltr" className="font-mono tabular-nums font-semibold text-teal-800">
                {journalReport.imbalanceRial.toLocaleString('en-US')} R
              </span>
            </div>
          </div>

          <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
            <span className="text-[11px] text-slate-500">خروجی حسابرسی اکسل:</span>
            <button
              type="button"
              data-testid="download-accounting-csv-btn"
              onClick={handleDownloadCsv}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-md transition-colors"
            >
              <Download className="w-3 h-3" />
              دانلود CSV
            </button>
          </div>
        </div>
      </div>

      {/* Feedback Banner */}
      {notice && (
        <div
          role="alert"
          data-testid="accounting-notice-banner"
          className={`px-4 py-3 rounded-xl border text-xs leading-relaxed ${
            notice.type === 'ok'
              ? 'bg-teal-50 border-teal-200 text-teal-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          {notice.msg}
        </div>
      )}

      {/* Clean 4-Tab Internal Switcher */}
      <div
        role="tablist"
        aria-label="بخش‌های حسابداری استاندارد ایران"
        className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-100 border border-slate-200 rounded-xl"
      >
        {[
          {
            id: 'flows' as const,
            label: `۱. واریز و برداشت (${safeVault.externalCashFlows?.length ?? 0})`,
            icon: ArrowUpCircle,
          },
          {
            id: 'corporate' as const,
            label: `۲. رویدادهای شرکتی ایران (${safeVault.corporateActions?.length ?? 0})`,
            icon: Landmark,
          },
          {
            id: 'reconcile' as const,
            label: '۳. مغایرت‌گیری کارگزاری و تخفیف',
            icon: ShieldCheck,
          },
          {
            id: 'journal' as const,
            label: `۴. دفترکل دوطرفه و تراز (${journalReport.entryCount})`,
            icon: FileSpreadsheet,
          },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = subView === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`accounting-subtab-${tab.id}`}
              onClick={() => setSubView(tab.id)}
              className={`flex-1 min-w-[165px] inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                active
                  ? 'bg-white text-slate-900 shadow-xs border border-slate-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5 text-teal-700 shrink-0" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* SUB-VIEW 1: External Cash Flows (GIPS Unitization) */}
      {subView === 'flows' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <form
            onSubmit={handleSubmitCashFlow}
            className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h4 className="text-sm font-bold text-slate-900">
                  ثبت واریز، برداشت یا پرداخت مستمری
                </h4>
                <p className="text-xs text-slate-500 mt-0.5">
                  واحد NAV به‌طور خودکار صادر یا ابطال می‌شود تا نسبت شارپ و TWR شما خراب نشود.
                </p>
              </div>
              <ConceptHint
                titleFa="چرا واریز و برداشت باید اینجا ثبت شود؟"
                plainFa="اگر ۱۰ میلیارد پول جدید بریزید، بدون این بخش نرم‌افزار فکر می‌کند ۱۰ میلیارد سود کرده‌اید! اینجا با صدور واحد جدید (مثل صندوق‌های رسمی) سرمایه را زیاد می‌کنیم ولی بازده واقعی ثابت می‌ماند."
                iranContextFa="برای پرداخت مستمری ماهانه از قلک Safe Skim یا تزریق سرمایه جدید به کارگزاری حیاتی است."
                connectedToFa="موجودی کیف‌پول هدف در «دفتر حساب» و سند تراز در «دفترکل» همزمان آپدیت می‌شوند."
                glossaryTermId="twr_xirr"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="cf-type"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  نوع جریان نقدی
                </label>
                <select
                  id="cf-type"
                  data-testid="accounting-cf-type"
                  value={flowType}
                  onChange={(e) => setFlowType(e.target.value as ExternalCashFlowType)}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white focus:outline-none focus:border-teal-600"
                >
                  <option value="DEPOSIT">واریز سرمایه جدید (صدور واحد)</option>
                  <option value="WITHDRAWAL">برداشت سرمایه (ابطال واحد)</option>
                  <option value="PENSION_PAYOUT">پرداخت مستمری از قلک (Safe Skim)</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="cf-wallet"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  کیف‌پول هدف
                </label>
                <select
                  id="cf-wallet"
                  data-testid="accounting-cf-wallet"
                  value={flowType === 'PENSION_PAYOUT' ? 'SAFE_SKIM' : flowWallet}
                  disabled={flowType === 'PENSION_PAYOUT'}
                  onChange={(e) => setFlowWallet(e.target.value as AccountingWalletTarget)}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white disabled:bg-slate-100 focus:outline-none focus:border-teal-600"
                >
                  <option value="FREE_CASH">نقد آزاد / درآمد ثابت</option>
                  <option value="GOLD_PARK">پارک طلا (۶۰٪ لشکر)</option>
                  <option value="GOLD_SHIELD">سپر طلا (دائمی)</option>
                  <option value="SAFE_SKIM">قلک مستمری (Safe Skim)</option>
                </select>
              </div>
            </div>

            <div>
              <label
                htmlFor="cf-amount"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                مبلغ ({unitLabelFa})
              </label>
              <input
                id="cf-amount"
                data-testid="accounting-cf-amount"
                type="text"
                inputMode="decimal"
                dir="ltr"
                value={flowAmountInput}
                onChange={(e) => setFlowAmountInput(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg focus:outline-none focus:border-teal-600"
              />
            </div>

            <div>
              <label
                htmlFor="cf-note"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                توضیح اختیاری (برای گزارش حسابرسی)
              </label>
              <input
                id="cf-note"
                type="text"
                value={flowNote}
                onChange={(e) => setFlowNote(e.target.value)}
                placeholder="مثلاً: واریز از بانک به کارگزاری مفید / برداشت مستمری آبان"
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-teal-600"
              />
            </div>

            <button
              type="submit"
              data-testid="accounting-cf-submit"
              className="w-full py-2.5 text-xs font-semibold bg-teal-700 hover:bg-teal-800 text-white rounded-lg transition-colors flex items-center justify-center gap-1.5"
            >
              {flowType === 'DEPOSIT' ? (
                <ArrowUpCircle className="w-4 h-4" />
              ) : (
                <ArrowDownCircle className="w-4 h-4" />
              )}
              <span>
                {flowType === 'DEPOSIT'
                  ? 'ثبت واریز و صدور واحد NAV'
                  : flowType === 'PENSION_PAYOUT'
                  ? 'ثبت پرداخت مستمری از قلک'
                  : 'ثبت برداشت و ابطال واحد NAV'}
              </span>
            </button>
          </form>

          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-bold text-slate-900">
                دفتر واحدسازی (NAV Units) و سابقه واریز/برداشت
              </h4>
              <span className="text-xs font-mono tabular-nums text-slate-600" dir="ltr">
                Units: {gipsSummary.unitsOutstanding.toLocaleString('en-US', { maximumFractionDigits: 2 })}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs bg-slate-50 border border-slate-200 rounded-lg p-3">
              <div>
                <div className="text-slate-500">سرمایه خالص تزریق‌شده</div>
                <div dir="ltr" className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">
                  {formatScaledCapital(gipsSummary.netInvestedCapitalToman)} T
                </div>
              </div>
              <div>
                <div className="text-slate-500">جمع واریزی‌ها</div>
                <div dir="ltr" className="font-mono tabular-nums font-bold text-teal-800 mt-0.5">
                  +{formatScaledCapital(gipsSummary.totalDepositsToman)} T
                </div>
              </div>
              <div>
                <div className="text-slate-500">جمع برداشت و مستمری</div>
                <div dir="ltr" className="font-mono tabular-nums font-bold text-rose-700 mt-0.5">
                  -{formatScaledCapital(gipsSummary.totalWithdrawalsToman)} T
                </div>
              </div>
            </div>

            {(safeVault.externalCashFlows ?? []).length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg">
                هنوز واریز یا برداشت خارجی ثبت نشده است. با ثبت اولین جریان نقدی، سابقه واحدهای NAV اینجا نمایش داده می‌شود.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-right">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="py-2 px-2.5 font-semibold">تاریخ</th>
                      <th className="py-2 px-2.5 font-semibold">نوع</th>
                      <th className="py-2 px-2.5 font-semibold">مبلغ (تومان)</th>
                      <th className="py-2 px-2.5 font-semibold">تغییر واحد NAV</th>
                      <th className="py-2 px-2.5 font-semibold">شرح</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(safeVault.externalCashFlows ?? []).map((cf) => (
                      <tr key={cf.id}>
                        <td className="py-2 px-2.5 font-mono tabular-nums text-slate-600" dir="ltr">
                          {cf.jDate}
                        </td>
                        <td className="py-2 px-2.5 font-semibold">
                          <span
                            className={
                              cf.type === 'DEPOSIT' ? 'text-teal-700' : 'text-rose-700'
                            }
                          >
                            {cf.type === 'DEPOSIT'
                              ? 'واریز'
                              : cf.type === 'PENSION_PAYOUT'
                              ? 'مستمری'
                              : 'برداشت'}
                          </span>
                        </td>
                        <td className="py-2 px-2.5 font-mono tabular-nums text-slate-900" dir="ltr">
                          {formatScaledCapital(cf.amountToman)}
                        </td>
                        <td className="py-2 px-2.5 font-mono tabular-nums text-slate-700" dir="ltr">
                          {cf.unitsDelta >= 0 ? '+' : ''}
                          {cf.unitsDelta.toFixed(2)}
                        </td>
                        <td className="py-2 px-2.5 text-slate-600">{cf.noteFa}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-VIEW 2: Iran TSE Corporate Actions */}
      {subView === 'corporate' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <form
            onSubmit={handleSubmitCorporateAction}
            className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h4 className="text-sm font-bold text-slate-900">
                  ثبت رویداد شرکتی بورس ایران
                </h4>
                <p className="text-xs text-slate-500 mt-0.5">
                  سود نقدی مجمع (تا ۴ ماه قفل)، سهام جایزه (قفل تا ثبت CSDI) و حق‌تقدم ۱۰۰ تومانی.
                </p>
              </div>
              <ConceptHint
                titleFa="مدیریت مجامع و افزایش سرمایه بورس ایران"
                plainFa="سود مجمع تا واریز به سجام در حساب «مطالبات مجمع» می‌ماند تا NAV سبد افت کاذب نکند. سهام جایزه تا ثبت در سپرده‌گذاری قابل فروش نیست و پس از ثبت، میانگین قیمت خرید شما را به‌طور دقیق (IFRS 9) تعدیل می‌کند."
                iranContextFa="در بورس ایران، ارزش اسمی هر حق‌تقدم ۱,۰۰۰ ریال (۱۰۰ تومان) است و سهام جایزه معمولاً ۲ تا ۴ ماه قفل می‌ماند."
                connectedToFa="هنگام تسویه، نقد آزاد یا تعداد سهام و میانگین بهای تمام‌شده در «پوزیشن‌های باز» و «دفترکل» آپدیت می‌شود."
                glossaryTermId="corporate_actions_iran"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="ca-symbol"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  نماد (پوزیشن باز)
                </label>
                <select
                  id="ca-symbol"
                  data-testid="accounting-ca-symbol"
                  value={caSymbol}
                  onChange={(e) => setCaSymbol(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white focus:outline-none focus:border-teal-600"
                >
                  {openSymbols.length > 0 && (
                    <optgroup label="پوزیشن‌های باز فعلی">
                      {openSymbols.map((sym) => (
                        <option key={sym} value={sym}>
                          {sym} ({safeVault.positions[sym].shares.toLocaleString('en-US')} سهم)
                        </option>
                      ))}
                    </optgroup>
                  )}
                  <optgroup label="همه نمادهای رجیستری">
                    {REGISTRY_V11.map((a) => (
                      <option key={a.symbol} value={a.symbol}>
                        {a.symbol} — {a.nameFa}
                      </option>
                    ))}
                  </optgroup>
                </select>
              </div>

              <div>
                <label
                  htmlFor="ca-type"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  نوع رویداد شرکتی
                </label>
                <select
                  id="ca-type"
                  data-testid="accounting-ca-type"
                  value={caType}
                  onChange={(e) => {
                    const nextType = e.target.value as CorporateActionType;
                    setCaType(nextType);
                    if (nextType === 'DPS_DECLARED') setCaValueInput('200');
                    else if (nextType === 'BONUS_SHARES') setCaValueInput('50');
                    else if (nextType === 'RIGHTS_ISSUE_EXERCISE') setCaValueInput('100');
                    else setCaValueInput('50000000');
                  }}
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-white focus:outline-none focus:border-teal-600"
                >
                  <option value="DPS_DECLARED">سود نقدی مجمع (DPS)</option>
                  <option value="BONUS_SHARES">سهام جایزه (قفل تا ثبت CSDI)</option>
                  <option value="RIGHTS_ISSUE_EXERCISE">تبدیل حق‌تقدم (۱۰۰ تومان اسمی)</option>
                  <option value="RIGHTS_ISSUE_SELL">فروش حق‌تقدم</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="ca-value"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  {caType === 'DPS_DECLARED'
                    ? 'سود نقدی هر سهم (تومان)'
                    : caType === 'BONUS_SHARES'
                    ? 'درصد افزایش سرمایه (مثلاً ۵۰)'
                    : caType === 'RIGHTS_ISSUE_EXERCISE'
                    ? 'بهای اسمی هر حق‌تقدم (تومان)'
                    : 'مبلغ خالص فروش حق‌تقدم (تومان)'}
                </label>
                <input
                  id="ca-value"
                  data-testid="accounting-ca-value"
                  type="text"
                  inputMode="decimal"
                  dir="ltr"
                  value={caValueInput}
                  onChange={(e) => setCaValueInput(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg focus:outline-none focus:border-teal-600"
                />
              </div>

              {(caType === 'RIGHTS_ISSUE_EXERCISE' || caType === 'RIGHTS_ISSUE_SELL') && (
                <div>
                  <label
                    htmlFor="ca-rights-shares"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    تعداد برگ حق‌تقدم
                  </label>
                  <input
                    id="ca-rights-shares"
                    type="text"
                    inputMode="numeric"
                    dir="ltr"
                    value={caRightsSharesInput}
                    onChange={(e) => setCaRightsSharesInput(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg focus:outline-none focus:border-teal-600"
                  />
                </div>
              )}
            </div>

            <div>
              <label
                htmlFor="ca-note"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                شرح مصوبه مجمع (اختیاری)
              </label>
              <input
                id="ca-note"
                type="text"
                value={caNote}
                onChange={(e) => setCaNote(e.target.value)}
                placeholder="مثلاً: مجمع عمومی عادی سالیانه ۱۴۰۴"
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-teal-600"
              />
            </div>

            <button
              type="submit"
              data-testid="accounting-ca-submit"
              className="w-full py-2.5 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-white rounded-lg transition-colors flex items-center justify-center gap-1.5"
            >
              <Landmark className="w-4 h-4" />
              <span>ثبت رویداد شرکتی در دفترکل</span>
            </button>
          </form>

          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-bold text-slate-900">
                فهرست مطالبات مجمع و سهام جایزه قفل‌شده
              </h4>
              {Object.keys(lockedBonusBySym).length > 0 && (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-800">
                  <Lock className="w-3.5 h-3.5" />
                  <span>
                    {gipsSummary.lockedBonusSharesCount.toLocaleString('en-US')} سهم جایزه قفل
                  </span>
                </span>
              )}
            </div>

            {(safeVault.corporateActions ?? []).length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-lg">
                رویداد شرکتی (سود مجمع، سهام جایزه یا حق‌تقدم) ثبت نشده است.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden">
                {(safeVault.corporateActions ?? []).map((ca) => (
                  <div
                    key={ca.id}
                    className="p-3.5 flex flex-wrap items-center justify-between gap-3 bg-white"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 text-xs">
                        <span className="font-bold text-slate-900">{ca.symbol}</span>
                        <span className="text-slate-400">·</span>
                        <span className="font-medium text-slate-700">
                          {ca.type === 'DPS_DECLARED'
                            ? `سود نقدی ${ca.dpsPerShareToman} تومان/سهم (${formatScaledCapital(ca.expectedCashToman ?? 0)} T)`
                            : ca.type === 'BONUS_SHARES'
                            ? `سهام جایزه +${ca.bonusPct}٪ (${(ca.bonusShares ?? 0).toLocaleString('en-US')} سهم قفل)`
                            : ca.type === 'RIGHTS_ISSUE_EXERCISE'
                            ? `تبدیل ${(ca.rightsShares ?? 0).toLocaleString('en-US')} حق‌تقدم`
                            : `فروش حق‌تقدم (${formatScaledCapital(ca.rightsCashAmountToman ?? 0)} T)`}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500">
                        تاریخ مجمع: <span className="font-mono" dir="ltr">{ca.jDate}</span>
                        <span className="mx-1.5">|</span>
                        وضعیت:{' '}
                        <span
                          className={`font-semibold ${
                            ca.status === 'SETTLED' ? 'text-teal-700' : 'text-amber-700'
                          }`}
                        >
                          {ca.status === 'SETTLED'
                            ? `تسویه‌شده (${ca.settledJDate ?? ca.jDate})`
                            : 'در انتظار واریز / ثبت سپرده‌گذاری'}
                        </span>
                      </div>
                    </div>

                    {ca.status === 'PENDING' && (
                      <button
                        type="button"
                        data-testid={`settle-ca-${ca.id}`}
                        onClick={() => handleSettleCorporateAction(ca.id)}
                        className="px-3 py-1.5 text-xs font-semibold bg-teal-700 hover:bg-teal-800 text-white rounded-lg transition-colors whitespace-nowrap shrink-0"
                      >
                        تایید واریز / آزادسازی
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-VIEW 3: Broker Reconciliation & Commission Rebate */}
      {subView === 'reconcile' && (
        <div className="space-y-4">
          {onOpenBrokerAutoImport && (
            <div className="bg-teal-50/70 border border-teal-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 text-xs text-teal-950">
                <FileSpreadsheet className="w-4 h-4 text-teal-700 shrink-0" />
                <span>
                  به‌جای وارد کردن دستی تعداد سهام، می‌توانید فایل اکسل یا CSV خروجی کارگزاری (معاملات، گردش حساب یا پورتفوی لحظه‌ای) را مستقیماً آپلود کنید تا بدون تکرار همگام شود.
                </span>
              </div>
              <button
                type="button"
                onClick={onOpenBrokerAutoImport}
                className="px-3 py-1.5 text-xs font-semibold bg-teal-700 hover:bg-teal-800 text-white rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                باز کردن آپلودر خودکار کارگزاری
              </button>
            </div>
          )}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h4 className="text-sm font-bold text-slate-900">
                  تنظیم کارگزاری و تخفیف کارمزد (Rebate)
                </h4>
                <p className="text-xs text-slate-500 mt-0.5">
                  نام کارگزاری و درصد تخفیف کارمزد (۰ تا ۳۰٪) را ثبت کنید تا هزینه‌ها دقیق محاسبه شوند.
                </p>
              </div>
              <ConceptHint
                titleFa="مغایرت‌گیری رسمی کارگزاری و تخفیف کارمزد"
                plainFa="مانده نقد و تعداد سهام داخل برنامه را با پنل کارگزاری مقایسه می‌کند. اگر اختلافی (مثلاً به دلیل تخفیف کارمزد یا کارمزد جزئی) وجود داشت، بدون پاک‌کردن معاملات قبلی یک «سند تعدیل» رسمی می‌زند."
                iranContextFa="در سرمایه‌های سنگین بورس ایران، کارگزاری‌ها بین ۱۵٪ تا ۳۰٪ از سهم کارمزد خود را تخفیف می‌دهند."
                connectedToFa="سند تعدیل مستقیم وارد «دفترکل دوطرفه» می‌شود و مانده «دفتر حساب» را ۱۰۰٪ با کارگزاری هم‌تراز می‌کند."
                glossaryTermId="broker_reconciliation"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="broker-tag"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  نام کارگزاری
                </label>
                <input
                  id="broker-tag"
                  data-testid="accounting-broker-tag"
                  type="text"
                  value={brokerTagInput}
                  onChange={(e) => setBrokerTagInput(e.target.value)}
                  placeholder="مثلاً: کارگزاری مفید / آگاه"
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg focus:outline-none focus:border-teal-600"
                />
              </div>

              <div>
                <label
                  htmlFor="broker-discount"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  تخفیف کارمزد کارگزار (۰ تا ۳۰٪)
                </label>
                <div className="relative">
                  <input
                    id="broker-discount"
                    data-testid="accounting-broker-discount"
                    type="text"
                    inputMode="decimal"
                    dir="ltr"
                    value={brokerDiscountInput}
                    onChange={(e) => setBrokerDiscountInput(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg focus:outline-none focus:border-teal-600"
                  />
                  <Percent className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                </div>
              </div>
            </div>

            <button
              type="button"
              data-testid="accounting-save-broker-btn"
              onClick={handleSaveBrokerSettings}
              className="w-full py-2 text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-900 rounded-lg transition-colors"
            >
              ذخیره نام کارگزاری و درصد تخفیف
            </button>

            <div className="pt-3 border-t border-slate-200 space-y-3">
              <div className="text-xs font-bold text-slate-900">
                ورودی گزارش صورت‌حساب کارگزاری (برای مقایسه)
              </div>

              <div>
                <label
                  htmlFor="broker-cash-input"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  مانده نقد آزاد در پنل کارگزاری (تومان)
                </label>
                <input
                  id="broker-cash-input"
                  data-testid="accounting-reconcile-cash-input"
                  type="text"
                  inputMode="numeric"
                  dir="ltr"
                  value={brokerCashInput}
                  onChange={(e) => setBrokerCashInput(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg focus:outline-none focus:border-teal-600"
                />
                <div className="text-[11px] text-slate-500 mt-1">
                  مانده فعلی دفتر نرم‌افزار:{' '}
                  <span dir="ltr" className="font-mono tabular-nums font-semibold text-slate-800">
                    {Math.round(safeVault.freeCash).toLocaleString('en-US')} T
                  </span>
                </div>
              </div>

              {openSymbols.length > 0 && (
                <div className="space-y-2">
                  <div className="text-[11px] font-medium text-slate-700">
                    تعداد سهام در گزارش کارگزاری (پوزیشن‌های باز):
                  </div>
                  {openSymbols.map((sym) => (
                    <div key={sym} className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-800">{sym}</span>
                      <input
                        type="text"
                        inputMode="numeric"
                        dir="ltr"
                        aria-label={`تعداد سهام ${sym} در کارگزاری`}
                        value={
                          brokerSharesMap[sym] ?? String(safeVault.positions[sym].shares)
                        }
                        onChange={(e) =>
                          setBrokerSharesMap((prev) => ({
                            ...prev,
                            [sym]: e.target.value,
                          }))
                        }
                        className="w-36 px-2.5 py-1.5 font-mono tabular-nums border border-slate-200 rounded-lg focus:outline-none focus:border-teal-600"
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-bold text-slate-900">
                پیش‌نمایش مغایرت‌گیری (دفترکل در برابر کارگزاری)
              </h4>
              <span
                data-testid="reconciliation-preview-status"
                className={`text-xs font-bold ${
                  reconciliationPreview.status === 'MATCHED'
                    ? 'text-teal-700'
                    : 'text-amber-700'
                }`}
              >
                {reconciliationPreview.status === 'MATCHED'
                  ? 'کاملاً منطبق (بدون مغایرت)'
                  : `اختلاف شناسایی‌شده: ${formatScaledCapital(reconciliationPreview.totalDiscrepancyToman)} T`}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs bg-slate-50 border border-slate-200 rounded-lg p-3">
              <div>
                <div className="text-slate-500">نقد دفترکل</div>
                <div dir="ltr" className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                  {reconciliationPreview.ledgerCashToman.toLocaleString('en-US')} T
                </div>
              </div>
              <div>
                <div className="text-slate-500">نقد گزارش کارگزاری</div>
                <div dir="ltr" className="font-mono tabular-nums font-semibold text-slate-900 mt-0.5">
                  {reconciliationPreview.brokerCashToman.toLocaleString('en-US')} T
                </div>
              </div>
              <div>
                <div className="text-slate-500">اختلاف نقدی</div>
                <div
                  dir="ltr"
                  className={`font-mono tabular-nums font-bold mt-0.5 ${
                    reconciliationPreview.cashDiffToman === 0
                      ? 'text-teal-700'
                      : 'text-amber-700'
                  }`}
                >
                  {reconciliationPreview.cashDiffToman >= 0 ? '+' : ''}
                  {reconciliationPreview.cashDiffToman.toLocaleString('en-US')} T
                </div>
              </div>
            </div>

            {reconciliationPreview.positionDiffs.length > 0 && (
              <div className="border border-amber-200 bg-amber-50/50 rounded-lg p-3 space-y-1.5 text-xs">
                <div className="font-semibold text-amber-900">اختلاف تعداد سهام:</div>
                {reconciliationPreview.positionDiffs.map((d) => (
                  <div key={d.symbol} className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900">{d.symbol}</span>
                    <span dir="ltr" className="font-mono tabular-nums text-amber-900">
                      دفتر: {d.ledgerShares.toLocaleString('en-US')} | کارگزاری:{' '}
                      {d.brokerShares.toLocaleString('en-US')} ({d.diffShares >= 0 ? '+' : ''}
                      {d.diffShares})
                    </span>
                  </div>
                ))}
              </div>
            )}

            <button
              type="button"
              data-testid="accounting-apply-reconciliation-btn"
              onClick={handleApplyReconciliation}
              className="w-full py-2.5 text-xs font-semibold bg-teal-700 hover:bg-teal-800 text-white rounded-lg transition-colors flex items-center justify-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>
                {reconciliationPreview.status === 'MATCHED'
                  ? 'ثبت گواهی تطابق ۱۰۰٪ با کارگزاری'
                  : 'ثبت سند تعدیل مغایرت (بدون دستکاری معاملات قبلی)'}
              </span>
            </button>

            {(safeVault.reconciliationHistory ?? []).length > 0 && (
              <div className="pt-2 space-y-2">
                <div className="text-xs font-semibold text-slate-700">
                  سابقه مغایرت‌گیری‌های ثبت‌شده:
                </div>
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg overflow-hidden text-xs">
                  {(safeVault.reconciliationHistory ?? []).slice(0, 5).map((rec) => (
                    <div
                      key={rec.id}
                      className="px-3 py-2 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div>
                        <span className="font-semibold text-slate-900">{rec.brokerTag}</span>
                        <span className="mx-1.5 text-slate-300">|</span>
                        <span className="font-mono text-slate-500" dir="ltr">
                          {rec.jDate}
                        </span>
                      </div>
                      <span
                        className={`font-semibold ${
                          rec.status === 'MATCHED' ? 'text-teal-700' : 'text-amber-700'
                        }`}
                      >
                        {rec.status === 'MATCHED'
                          ? 'منطبق'
                          : `تعدیل‌شده (${formatScaledCapital(rec.totalDiscrepancyToman)} T)`}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
        </div>
      )}

      {/* SUB-VIEW 4: Double-Entry General Ledger & Trial Balance */}
      {subView === 'journal' && (
        <div className="space-y-5">
          {/* Trial Balance Table */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Scale className="w-4 h-4 text-teal-700" />
                <h4 className="text-sm font-bold text-slate-900">
                  تراز آزمایشی حساب‌ها (بر پایه ریال صحیح — استاندارد دوطرفه)
                </h4>
              </div>
              <button
                type="button"
                onClick={handleDownloadCsv}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-teal-700 hover:bg-teal-800 text-white rounded-lg transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>خروجی اکسل دفترکل (UTF-8 فارسی)</span>
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-right">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-3 font-semibold">کد</th>
                    <th className="py-2.5 px-3 font-semibold">نام حساب</th>
                    <th className="py-2.5 px-3 font-semibold">گروه</th>
                    <th className="py-2.5 px-3 font-semibold">گردش بدهکار (ریال)</th>
                    <th className="py-2.5 px-3 font-semibold">گردش بستانکار (ریال)</th>
                    <th className="py-2.5 px-3 font-semibold">مانده خالص (ریال)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {journalReport.trialBalance.map((row) => (
                    <tr key={row.accountCode} className="hover:bg-slate-50/70">
                      <td className="py-2 px-3 font-mono text-slate-500" dir="ltr">
                        {row.accountCode}
                      </td>
                      <td className="py-2 px-3 font-semibold text-slate-900">
                        {row.accountNameFa}
                      </td>
                      <td className="py-2 px-3 text-slate-600">{row.categoryFa}</td>
                      <td className="py-2 px-3 font-mono tabular-nums text-slate-800" dir="ltr">
                        {row.totalDebitRial.toLocaleString('en-US')}
                      </td>
                      <td className="py-2 px-3 font-mono tabular-nums text-slate-800" dir="ltr">
                        {row.totalCreditRial.toLocaleString('en-US')}
                      </td>
                      <td
                        className="py-2 px-3 font-mono tabular-nums font-semibold text-teal-800"
                        dir="ltr"
                      >
                        {row.netBalanceRial.toLocaleString('en-US')}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-slate-100/80 border-t-2 border-slate-300 font-bold">
                  <tr>
                    <td colSpan={3} className="py-2.5 px-3 text-slate-900">
                      جمع کل تراز آزمایشی (شرط سلامت: بدهکار === بستانکار)
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-slate-900" dir="ltr">
                      {journalReport.totalDebitsRial.toLocaleString('en-US')}
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-slate-900" dir="ltr">
                      {journalReport.totalCreditsRial.toLocaleString('en-US')}
                    </td>
                    <td className="py-2.5 px-3 text-teal-800">
                      {journalReport.isBalanced ? 'تراز ۱۰۰٪' : 'نامتراز'}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          {/* Immutable Journal Entries Feed */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <div className="flex items-center gap-2">
              <BookOpenCheck className="w-4 h-4 text-teal-700" />
              <h4 className="text-sm font-bold text-slate-900">
                اسناد روزنامه دوطرفه (تغییرناپذیر — قابل حسابرسی)
              </h4>
            </div>

            <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg overflow-hidden">
              {journalReport.entries.slice(0, 20).map((je) => (
                <div key={je.id} className="p-3.5 space-y-2 bg-white">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[11px] text-slate-500" dir="ltr">
                        {je.id}
                      </span>
                      <span className="font-bold text-slate-900">{je.descriptionFa}</span>
                    </div>
                    <span className="font-mono text-[11px] text-slate-500" dir="ltr">
                      {je.jDate} · {tomanToRial(je.totalDebitRial / 10).toLocaleString('en-US')} R
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] bg-slate-50 rounded-md p-2.5">
                    {je.lines.map((line, i) => (
                      <div
                        key={`${je.id}-${line.accountCode}-${i}`}
                        className="flex items-center justify-between gap-2"
                      >
                        <span className="text-slate-700">
                          <span className="font-mono text-slate-400" dir="ltr">
                            {line.accountCode}
                          </span>{' '}
                          {line.accountNameFa}
                        </span>
                        <span
                          dir="ltr"
                          className={`font-mono tabular-nums font-semibold ${
                            line.debitRial > 0 ? 'text-teal-800' : 'text-slate-700'
                          }`}
                        >
                          {line.debitRial > 0
                            ? `بد ${line.debitRial.toLocaleString('en-US')}`
                            : `بس ${line.creditRial.toLocaleString('en-US')}`}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
