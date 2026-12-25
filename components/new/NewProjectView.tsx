'use client';

import Link from 'next/link';
import { ArrowLeft, Sparkles } from 'lucide-react';

export function NewProjectView() {
  return (
    <div className="min-h-[65vh] flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-md rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-8 text-center space-y-5 shadow-sm">
        <div className="w-12 h-12 rounded-2xl jexra-gradient flex items-center justify-center mx-auto shadow-md shadow-[#F5C451]/15">
          <Sparkles className="w-6 h-6" />
        </div>

        <div className="space-y-2">
          <h1 className="text-xl sm:text-2xl font-display font-bold text-[var(--jx-text)] leading-[1.4]">
            নতুন ভিডিও স্টুডিও শীঘ্রই আসছে
          </h1>
          <p className="text-sm text-[var(--jx-text-2)] leading-relaxed">
            A new video studio is on the way
          </p>
        </div>

        <div className="pt-2">
          <Link
            href="/"
            className="min-h-[44px] px-5 py-2.5 rounded-xl jexra-gradient text-sm font-semibold inline-flex items-center justify-center gap-2 transition-opacity duration-150 hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Home</span>
          </Link>
        </div>
      </div>
    </div>
  );
}
