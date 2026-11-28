'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, Film, KeyRound, Play, Plus } from 'lucide-react';
import { BrandMark } from '@/components/BrandMark';
import { PWAInstallButton } from '@/components/PWAInstallButton';
import { VIDEO_TEMPLATES } from '@/lib/templates';
import { VideoTemplate } from '@/lib/types';
import { useAppStore } from '@/store/useAppStore';

export function HomeView() {
  const router = useRouter();
  const user = useAppStore((s) => s.user);
  const profile = useAppStore((s) => s.profile);
  const hasApiKey = useAppStore((s) => s.hasApiKey);
  const prefillFromTemplate = useAppStore((s) => s.prefillFromTemplate);
  const resetDraft = useAppStore((s) => s.resetDraft);

  const displayName = profile?.name || user?.email?.split('@')[0] || 'Creator';
  const initials = displayName.slice(0, 2).toUpperCase();

  const handleSelectTemplate = (template: VideoTemplate) => {
    prefillFromTemplate(template);
    router.push('/new');
  };

  const handleStartBlank = () => {
    resetDraft();
    router.push('/new');
  };

  return (
    <div className="space-y-8">
      {/* Top Bar: App Logo + PWA Install + Profile Avatar (top right) */}
      <header className="flex items-center justify-between gap-4 py-1">
        <div className="flex items-center gap-3 min-w-0">
          <div className="md:hidden">
            <BrandMark size="sm" />
          </div>
          <div className="hidden md:block">
            <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
              Studio Workspace
            </p>
            <h1 className="text-lg font-display font-semibold text-zinc-900 dark:text-zinc-50 truncate">
              Welcome, {displayName}
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <div className="md:hidden">
            <PWAInstallButton compact />
          </div>
          <Link
            href="/profile"
            aria-label="Open Profile"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451]"
          >
            <div className="w-10 h-10 rounded-full jexra-gradient text-zinc-950 text-xs font-bold flex items-center justify-center shadow-sm">
              {initials}
            </div>
          </Link>
        </div>
      </header>

      {/* Hero Section */}
      <section className="rounded-[20px] bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.07] p-6 sm:p-8 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="max-w-xl">
            <h2 className="text-2xl sm:text-4xl font-display font-bold tracking-tight text-zinc-900 dark:text-zinc-50 text-balance">
              Turn an idea or script into your next video
            </h2>
            <p className="mt-3 text-sm sm:text-base text-zinc-600 dark:text-zinc-400 leading-relaxed">
              Pick a starting format below or open a blank studio project using your own encrypted Gemini API key.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={handleStartBlank}
              className="min-h-[46px] px-5 py-2.5 rounded-xl jexra-gradient text-zinc-950 text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 shadow-md shadow-[#F5C451]/15 transition-opacity duration-150 hover:opacity-90"
            >
              <Plus className="w-4 h-4 stroke-[2.5]" />
              <span>New Project</span>
            </button>

            {!hasApiKey && (
              <Link
                href="/settings"
                className="min-h-[46px] px-4 py-2.5 rounded-xl bg-zinc-100 dark:bg-white/[0.06] hover:bg-zinc-200 dark:hover:bg-white/[0.1] border border-zinc-200 dark:border-white/[0.08] text-zinc-800 dark:text-zinc-200 text-sm font-medium inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors duration-150"
              >
                <KeyRound className="w-4 h-4 text-[#F5C451]" />
                <span>Add Gemini Key</span>
              </Link>
            )}
          </div>
        </div>
      </section>

      {/* Template Grid */}
      <section aria-labelledby="templates-heading" className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2
              id="templates-heading"
              className="text-base sm:text-lg font-display font-semibold text-zinc-900 dark:text-zinc-50"
            >
              Starter Templates
            </h2>
            <p className="text-xs sm:text-sm text-zinc-500 dark:text-zinc-400">
              Tap any template to prefill your New Project workspace.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
          {VIDEO_TEMPLATES.map((template) => (
            <button
              key={template.id}
              type="button"
              onClick={() => handleSelectTemplate(template)}
              className="group text-left rounded-[20px] bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.07] p-3.5 hover:border-zinc-300 dark:hover:border-white/[0.16] transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451] shadow-sm"
            >
              {/* Gradient Thumbnail */}
              <div
                className={`relative aspect-[16/10] w-full rounded-2xl bg-gradient-to-br ${template.gradientClass} overflow-hidden flex items-center justify-center border border-white/[0.06]`}
              >
                {/* Subtle studio grid / frame lines */}
                <div
                  aria-hidden="true"
                  className="absolute inset-0 opacity-25"
                  style={{
                    backgroundImage:
                      'radial-gradient(circle at 25% 25%, rgba(245,196,81,0.22), transparent 55%), radial-gradient(circle at 80% 75%, rgba(96,165,250,0.24), transparent 55%)',
                  }}
                />
                <div className="relative z-10 w-11 h-11 rounded-2xl bg-white/10 backdrop-blur-sm border border-white/15 flex items-center justify-center text-white group-hover:scale-105 transition-transform duration-150">
                  <Play className="w-4 h-4 fill-white ml-0.5" />
                </div>

                {/* Aspect Badge */}
                <span className="absolute top-3 right-3 px-2 py-0.5 rounded-md bg-black/55 backdrop-blur-sm text-[11px] font-mono font-medium text-zinc-100 border border-white/10">
                  {template.aspect}
                </span>

                <div className="absolute bottom-3 left-3 flex items-center gap-1.5 text-[11px] text-zinc-300">
                  <Film className="w-3.5 h-3.5 text-[#F5C451]" />
                  <span>{template.category}</span>
                </div>
              </div>

              {/* Card Body */}
              <div className="pt-3.5 px-1 pb-1">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="text-sm sm:text-base font-semibold text-zinc-900 dark:text-zinc-50 leading-snug">
                    {template.title}
                  </h3>
                  <ArrowRight className="w-4 h-4 text-zinc-400 group-hover:text-[#F5C451] group-hover:translate-x-0.5 transition-all duration-150 shrink-0 mt-0.5" />
                </div>
                <p className="mt-1 text-xs text-zinc-600 dark:text-zinc-400 line-clamp-2 leading-relaxed">
                  {template.subtitle}
                </p>
                <div className="mt-2.5 flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-500 font-mono tabular-nums">
                  <span>{template.duration}</span>
                  <span aria-hidden="true">·</span>
                  <span className="capitalize font-sans">{template.mode} mode</span>
                </div>
              </div>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
