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
  title: 'بنکدار آنلاین V32.0 — داور سیگنال یکپارچه، آربیتراژ طلا/نقره و میز معاملات بورس تهران',
  description:
    'پلتفرم کوانت بورس تهران (TSETMC) نسخه V32.0 با داور سیگنال یکپارچه ۰ تا ۱۰۰، آربیتراژ همگن طلا و نقره (OU + GSR)، اسکنر اختیار معامله و بکتست ضد-سوگیری مبتنی بر فایل واقعی.',
  openGraph: {
    title: 'بنکدار آنلاین V32.0 — داور سیگنال یکپارچه و آربیتراژ طلا/نقره',
    description:
      'مرکز فرمان یکپارچه بورس تهران، داور سیگنال ۰ تا ۱۰۰، آربیتراژ حباب طلا/نقره، ممیزی ۵ دروازه واقع‌گرایی و مدیریت سبد PMS.',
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
