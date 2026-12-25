import React, { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  registerSW({
    immediate: true,
    onRegistered(registration) {
      if (registration) {
        console.log('[PWA] Service Worker registered');
      }
    },
    onRegisterError(error) {
      console.warn('[PWA] Service Worker registration skipped:', error);
    },
  });
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

class AppErrorBoundary extends React.Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  declare state: ErrorBoundaryState;
  declare props: { children: React.ReactNode };
  declare setState: (state: Partial<ErrorBoundaryState>) => void;

  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: "" };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || "حدث خطأ غير متوقع في الواجهة.",
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error("[AppErrorBoundary] Caught error:", error, info);
  }

  handleRecover = () => {
    this.setState({ hasError: false, errorMessage: "" });
  };

  handleResetAndReload = () => {
    try {
      window.localStorage.removeItem("kawera_active_match");
      window.localStorage.removeItem("kawera_group_match_context");
      window.localStorage.removeItem("kawera_knockout_match_context");
    } catch {
      // ignore
    }
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#F6F7FB] text-slate-900 flex items-center justify-center p-4" dir="rtl">
          <div className="max-w-md w-full bg-white border border-slate-200 rounded-3xl p-6 shadow-sm text-center space-y-4">
            <h1 className="text-lg font-extrabold text-slate-900">حدث توقف مؤقت في الصفحة</h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              لا تقلق، بياناتك محفوظة. يمكنك استعادة العرض مباشرة أو إعادة تحميل التطبيق.
            </p>
            {this.state.errorMessage && (
              <p className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-xl p-2.5 font-mono break-words">
                {this.state.errorMessage}
              </p>
            )}
            <div className="flex flex-col sm:flex-row gap-2 pt-2">
              <button
                type="button"
                onClick={this.handleRecover}
                className="flex-1 bg-emerald-700 hover:bg-emerald-800 text-white font-bold text-sm py-2.5 px-4 rounded-xl cursor-pointer transition-colors"
              >
                المحاولة مجدداً
              </button>
              <button
                type="button"
                onClick={this.handleResetAndReload}
                className="flex-1 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-sm py-2.5 px-4 rounded-xl cursor-pointer transition-colors"
              >
                إعادة تحميل نظيف
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </StrictMode>,
);
