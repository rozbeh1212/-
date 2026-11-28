import type { Metadata } from 'next';
import { JetBrains_Mono, Plus_Jakarta_Sans, Vazirmatn } from 'next/font/google';
import './globals.css';

const vazirmatn = Vazirmatn({
  subsets: ['arabic', 'latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-vazirmatn',
  display: 'swap',
});

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['500', '600', '700'],
  variable: '--font-jakarta',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-jetbrains',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'بنکدار آنلاین V31 — مرکز فرمان، تک‌تیرانداز اهرمی و موتور مکانیکی بورس تهران',
  description:
    'پلتفرم کوانت بورس تهران (TSETMC) نسخه V31 شامل تک‌تیرانداز تخفیف NAV اهرمی، ۵ آلارم مکانیکی، هم‌ارزی ۱۰۰٪ بکتست و سیگنال زنده T+1 و دفتر حساب ۴ کیف‌پولی.',
  openGraph: {
    title: 'بنکدار آنلاین V31 — مرکز فرمان و موتور مکانیکی بورس تهران',
    description:
      'مرکز فرمان یکپارچه بورس تهران، اعتبارسنجی تخفیف/حباب NAV، تسویه T+1، آزمون کور ۱۴۰۴–۱۴۰۵ و مدیریت سبد PMS.',
    type: 'website',
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="fa"
      dir="rtl"
      className={`${vazirmatn.variable} ${plusJakarta.variable} ${jetbrainsMono.variable}`}
    >
      <body
        suppressHydrationWarning
        className="bg-slate-50 text-slate-900 antialiased selection:bg-teal-600/15 selection:text-teal-900"
      >
        {children}
      </body>
    </html>
  );
}
