'use client';

import React, { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, ArrowLeft, RotateCcw } from 'lucide-react';
import { logStoryEvent } from '@/lib/story/telemetry';

interface StoryErrorBoundaryProps {
  children: ReactNode;
  onDispose?: () => void;
  onResetEngine?: () => void;
  onBackToScript?: () => void;
}

interface StoryErrorBoundaryState {
  hasError: boolean;
  message: string;
}

/**
 * Local error boundary isolating preview/export crashes so the rest of the
 * Story Video wizard stays usable. Logs UI_CRASH with message only (never componentStack).
 */
export class StoryErrorBoundary extends Component<
  StoryErrorBoundaryProps,
  StoryErrorBoundaryState
> {
  state: StoryErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): StoryErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message ? error.message.slice(0, 160) : 'Unexpected preview error.',
    };
  }

  componentDidCatch(error: Error, _info: ErrorInfo): void {
    try {
      this.props.onDispose?.();
    } catch {
      // ignore disposal failures during crash recovery
    }
    logStoryEvent(
      'story_engine',
      'UI_CRASH',
      'error',
      { kind: 'preview_boundary' },
      error?.message || 'Unexpected preview error'
    );
  }

  private handleReset = () => {
    try {
      this.props.onDispose?.();
    } catch {
      // ignore
    }
    this.setState({ hasError: false, message: '' });
    this.props.onResetEngine?.();
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <section
        role="alert"
        className="rounded-2xl bg-[var(--jx-surface)] border border-rose-500/40 p-5 sm:p-6 space-y-4 text-center"
      >
        <div className="w-11 h-11 rounded-xl bg-rose-500/15 flex items-center justify-center mx-auto">
          <AlertTriangle className="w-5 h-5 text-rose-500" />
        </div>
        <div className="space-y-1.5">
          <h2 className="text-base font-display font-semibold text-[var(--jx-text)] leading-[1.4]">
            Something went wrong with the preview
          </h2>
          <p className="text-xs text-[var(--jx-text-2)] leading-[1.5] break-words">
            {this.state.message || 'The preview stopped safely so your script is untouched.'}
          </p>
        </div>
        <div className="flex flex-col sm:flex-row gap-2 justify-center">
          <button
            type="button"
            onClick={this.handleReset}
            className="min-h-[44px] px-4 rounded-xl jexra-gradient text-xs font-semibold text-zinc-950 inline-flex items-center justify-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <RotateCcw className="w-4 h-4" />
            <span>Reset engine</span>
          </button>
          {this.props.onBackToScript && (
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false, message: '' });
                this.props.onBackToScript?.();
              }}
              className="min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] inline-flex items-center justify-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back to script</span>
            </button>
          )}
        </div>
      </section>
    );
  }
}
