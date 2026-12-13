'use client';

import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { isChunkLikeError } from '@/lib/dynamicWithRetry';

interface WidgetErrorBoundaryProps {
  titleFa: string;
  children: React.ReactNode;
}

interface WidgetErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  isChunkError: boolean;
}

/**
 * Granular widget-level Error Boundary so a runtime failure in one chart or panel
 * never crashes the Buy/Sell Signals, Execution Advisor, or Portfolio Ledger.
 */
export default class WidgetErrorBoundary extends React.Component<
  WidgetErrorBoundaryProps,
  WidgetErrorBoundaryState
> {
  constructor(props: WidgetErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '', isChunkError: false };
  }

  static getDerivedStateFromError(error: Error): WidgetErrorBoundaryState {
    const chunkErr = isChunkLikeError(error);
    return {
      hasError: true,
      isChunkError: chunkErr,
      errorMessage: chunkErr
        ? 'بروزرسانی فایل‌های برنامه تشخیص داده شد — برای همگام‌سازی کامل صفحه را مجدداً بارگذاری کنید.'
        : error?.message || 'خطای غیرمنتظره در نمایش این بخش',
    };
  }

  componentDidCatch(_error: Error, _info: React.ErrorInfo): void {
    // Isolated at widget level so rest of trading cockpit remains operational
  }

  handleReset = () => {
    if (this.state.isChunkError && typeof window !== 'undefined') {
      window.location.reload();
      return;
    }
    this.setState({ hasError: false, errorMessage: '', isChunkError: false });
  };

  render() {
    if (this.state.hasError) {
      return (
        <section
          role="alert"
          className="bg-white border border-rose-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-rose-900">
                خطای موقت در بخش «{this.props.titleFa}»
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                سایر بخش‌های کاکپیت و دفتر حساب شما سالم و فعال هستند. ({this.state.errorMessage})
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={this.handleReset}
            className="px-3 py-1.5 text-xs font-semibold text-rose-900 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg transition-colors flex items-center gap-1.5 shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>بارگذاری مجدد این بخش</span>
          </button>
        </section>
      );
    }

    return this.props.children;
  }
}
