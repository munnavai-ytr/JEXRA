'use client';

import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { logAppError } from '@/lib/logging/errorLogger';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || 'An unexpected interface error occurred.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('JEXRA ErrorBoundary caught:', error, info.componentStack);
    void logAppError({
      level: 'error',
      source: 'react_boundary',
      message: error.message || 'Unexpected interface error',
      detail: {
        name: error.name,
        stack: error.stack ? error.stack.slice(0, 2000) : undefined,
        componentStack: info.componentStack ? info.componentStack.slice(0, 2000) : undefined,
      },
    });
  }

  handleReset = () => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center p-6 bg-[#f6f7f9] dark:bg-[#09090b]">
          <div className="w-full max-w-md rounded-[20px] bg-white dark:bg-[#14151a] border border-zinc-200 dark:border-white/[0.08] p-6 shadow-xl">
            <div className="w-11 h-11 rounded-2xl bg-amber-500/10 text-amber-500 flex items-center justify-center mb-4">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">
              Something went wrong
            </h2>
            <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
              {this.state.errorMessage}
            </p>
            <div className="mt-6 flex items-center gap-3">
              <button
                type="button"
                onClick={this.handleReset}
                className="min-h-[44px] px-4 py-2 rounded-xl jexra-gradient text-zinc-950 text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-opacity duration-150 hover:opacity-90"
              >
                <RotateCcw className="w-4 h-4" />
                Try again
              </button>
              <button
                type="button"
                onClick={() => window.location.assign('/')}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-zinc-100 dark:bg-white/[0.06] text-zinc-800 dark:text-zinc-200 text-sm font-medium whitespace-nowrap shrink-0 hover:bg-zinc-200 dark:hover:bg-white/[0.1] transition-colors duration-150"
              >
                Return Home
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
