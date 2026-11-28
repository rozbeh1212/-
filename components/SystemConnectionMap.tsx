'use client';

import React from 'react';
import {
  Activity,
  ArrowLeft,
  BarChart3,
  BookOpenCheck,
  Database,
  LayoutDashboard,
  Scale,
  SlidersHorizontal,
  X,
} from 'lucide-react';

export type WorkspaceJumpTarget =
  | 'today'
  | 'execution'
  | 'pms_trades'
  | 'pms_risk'
  | 'pms_accounting'
  | 'scenarios'
  | 'data';

interface SystemConnectionMapProps {
  activeSection?: WorkspaceJumpTarget;
  onJump?: (target: WorkspaceJumpTarget) => void;
  onClose?: () => void;
}

interface ConnectionNode {
  id: WorkspaceJumpTarget;
  step: string;
  titleFa: string;
  roleFa: string;
  feedsFa: string;
  icon: React.ComponentType<{ className?: string }>;
}

const CONNECTION_NODES: ConnectionNode[] = [
  {
    id: 'data',
    step: '۱',
    titleFa: 'دیتای واقعی بازار (CSV / ZIP)',
    roleFa: 'منبع حقیقت قیمت، حجم ۲۰ روزه (ADTV)، شاخص طلا و تورم CPI ایران',
    feedsFa: 'خوراک اصلی سیگنال‌های امروز، محاسبه شارپ، هشدار لغزش ADTV و سه‌مبنایی تورم',
    icon: Database,
  },
  {
    id: 'today',
    step: '۲',
    titleFa: 'کاکپیت امروز و سیگنال‌ها',
    roleFa: 'تشخیص خرید و فروش پلکانی بر اساس صدک طلا، IOFI و بودجه ۴ کیف‌پول',
    feedsFa: 'سیگنال‌ها را مستقیم به «میز اجرا» می‌فرستد و از تنظیمات زنده ریسک پیروی می‌کند',
    icon: LayoutDashboard,
  },
  {
    id: 'execution',
    step: '۳',
    titleFa: 'میز اجرا و هشدار لغزش (ADTV)',
    roleFa: 'خردکردن سفارش، بررسی حباب NAV، هشدار حجم روزانه و کپی قیمت به ریال',
    feedsFa: 'رسید واقعی کارگزاری را مستقیم به «دفتر حساب» و «دفترکل دوطرفه» ثبت می‌کند',
    icon: SlidersHorizontal,
  },
  {
    id: 'pms_trades',
    step: '۴',
    titleFa: 'دفتر حساب و پوزیشن‌های باز',
    roleFa: 'مدیریت ۴ کیف‌پول فایروال، صف تسویه T+1/T+2، ویرایش و حذف بدون خطای معاملات',
    feedsFa: 'موجودی دقیق سبد را لحظه‌ای به «ریسک زنده / مارکویتز» و «حسابداری ایران» می‌دهد',
    icon: Scale,
  },
  {
    id: 'pms_accounting',
    step: '۵',
    titleFa: 'حسابداری ایران (GIPS / دفترکل)',
    roleFa: 'دفترکل دوطرفه ریالی، TWR بدون خطای واریز، سود مجمع/جایزه و مغایرت‌گیری کارگزاری',
    feedsFa: 'تضمین می‌کند «شارپ و TWR» با واریز/مجمع خراب نشود و مانده با کارگزاری ۱۰۰٪ تراز باشد',
    icon: BookOpenCheck,
  },
  {
    id: 'pms_risk',
    step: '۶',
    titleFa: 'ریسک زنده (شارپ / MaxDD) و مارکویتز',
    roleFa: 'سنجش ریسک واقعی دارایی‌های فعلی و بازتوزیع خودکار وزن‌ها (قابل روشن/خاموش)',
    feedsFa: 'پیشنهاد بازتوزیع را به «میز اجرا» می‌فرستد و با «مقایسه بکتست ۲۴ سناریو» هماهنگ است',
    icon: Activity,
  },
  {
    id: 'scenarios',
    step: '۷',
    titleFa: 'مقایسه بکتست (۲۴ سناریو)',
    roleFa: 'آزمون علمی اثر مارکویتز، گارد ADTV و قوانین V28.1 روی تاریخچه واقعی بورس ایران',
    feedsFa: 'قبل از روشن‌کردن هر ابزار در معاملات فعال، تفاوت واقعی آن را در تاریخچه نشان می‌دهد',
    icon: BarChart3,
  },
];

/**
 * Interactive visual architecture map showing how all 7 sections of the portfolio OS
 * connect, feed, and complement one another — with 1-click navigation between modules.
 */
export default function SystemConnectionMap({
  activeSection,
  onJump,
  onClose,
}: SystemConnectionMapProps) {
  return (
    <section
      aria-label="نقشه ارتباط و هماهنگی بخش‌های سیستم"
      data-testid="system-connection-map"
      className="bg-white border border-teal-200 rounded-xl p-5 space-y-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1 min-w-0 flex-1">
          <h3 className="text-sm font-bold text-slate-900">
            نقشه ارتباط و هماهنگی بخش‌های نرم‌افزار (از دیتا تا حسابداری و بکتست)
          </h3>
          <p className="text-xs text-slate-600 leading-relaxed">
            هر بخش خروجی دقیقش را به بخش بعدی تحویل می‌دهد تا تصمیم معاملاتی، اجرای بدون لغزش، مدیریت ریسک مارکویتز و حسابداری رسمی بورس ایران کاملاً با هم یکپارچه باشند. روی هر کارت کلیک کنید تا مستقیم وارد آن بخش شوید.
          </p>
        </div>

        {onClose && (
          <button
            type="button"
            aria-label="بستن نقشه ارتباط بخش‌ها"
            onClick={onClose}
            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
        {CONNECTION_NODES.map((node) => {
          const Icon = node.icon;
          const isCurrent = activeSection === node.id;
          return (
            <button
              key={node.id}
              type="button"
              data-testid={`connection-map-jump-${node.id}`}
              onClick={() => onJump?.(node.id)}
              className={`text-right p-3.5 rounded-xl border transition-colors flex flex-col justify-between gap-2.5 overflow-hidden min-w-0 ${
                isCurrent
                  ? 'bg-teal-50/80 border-teal-400'
                  : 'bg-slate-50/70 border-slate-200 hover:bg-white hover:border-teal-300'
              }`}
            >
              <div className="space-y-1.5 w-full min-w-0">
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-900 min-w-0 flex-1">
                    <span className="w-5 h-5 rounded-md bg-teal-700 text-white text-[11px] font-mono inline-flex items-center justify-center shrink-0">
                      {node.step}
                    </span>
                    <Icon className="w-3.5 h-3.5 text-teal-700 shrink-0" />
                    <span className="truncate">{node.titleFa}</span>
                  </span>
                  {isCurrent && (
                    <span className="text-[10px] font-semibold text-teal-800 shrink-0">
                      همین‌جا
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  {node.roleFa}
                </p>
              </div>

              <div className="pt-2 border-t border-slate-200/80 flex items-center justify-between gap-2 text-[11px] text-teal-900 w-full">
                <span className="leading-snug">{node.feedsFa}</span>
                <ArrowLeft className="w-3.5 h-3.5 shrink-0 text-teal-700" />
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
