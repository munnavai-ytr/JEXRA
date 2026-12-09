'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Home, Plus, User as UserIcon } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import {
  fetchUserProfile,
  getSupabaseClient,
  hasSupabaseEnv,
  syncUnsyncedProjects,
} from '@/services/supabase';
import { hasStoredApiKey } from '@/lib/cryptoVault';
import { SetupScreen } from './SetupScreen';
import { AuthView } from './auth/AuthView';
import { BrandMark } from './BrandMark';
import { PWAInstallButton } from './PWAInstallButton';
import { OfflineIndicator } from './OfflineIndicator';
import { ToastContainer } from './ToastContainer';
import { ErrorBoundary } from './ErrorBoundary';
import { Skeleton } from './Skeleton';

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();

  const hydrated = useAppStore((s) => s.hydrated);
  const authChecked = useAppStore((s) => s.authChecked);
  const user = useAppStore((s) => s.user);
  const profile = useAppStore((s) => s.profile);
  const settings = useAppStore((s) => s.settings);

  const hydrateFromDevice = useAppStore((s) => s.hydrateFromDevice);
  const loadSkillsFromDevice = useAppStore((s) => s.loadSkillsFromDevice);
  const loadStylesFromDevice = useAppStore((s) => s.loadStylesFromDevice);
  const setAuthSession = useAppStore((s) => s.setAuthSession);
  const setHasApiKey = useAppStore((s) => s.setHasApiKey);
  const addToast = useAppStore((s) => s.addToast);

  const [envReady, setEnvReady] = useState<boolean | null>(null);

  // 1. Register service worker, notify on updates, & hydrate settings/cache from device
  useEffect(() => {
    let mounted = true;

    Promise.all([
      hydrateFromDevice(),
      hasStoredApiKey(),
      loadSkillsFromDevice(),
      loadStylesFromDevice(),
    ]).then(
      ([, keyStatus]) => {
        if (!mounted) return;
        setHasApiKey(keyStatus.exists, keyStatus.updatedAt);
        setEnvReady(hasSupabaseEnv());
      }
    );

    if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
      let refreshing = false;
      const onControllerChange = () => {
        if (!refreshing) {
          refreshing = true;
          window.location.reload();
        }
      };
      navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);

      const promptUpdate = (waitingWorker: ServiceWorker) => {
        addToast({
          type: 'info',
          title: 'Update available',
          message: 'A newer version of JEXRA is ready.',
          durationMs: 0,
          actionLabel: 'Reload',
          onAction: () => {
            waitingWorker.postMessage({ type: 'SKIP_WAITING' });
          },
        });
      };

      navigator.serviceWorker
        .register('/sw.js')
        .then((reg) => {
          if (!mounted) return;
          if (reg.waiting) {
            promptUpdate(reg.waiting);
          }
          reg.addEventListener('updatefound', () => {
            const nextWorker = reg.installing;
            if (!nextWorker) return;
            nextWorker.addEventListener('statechange', () => {
              if (
                nextWorker.state === 'installed' &&
                navigator.serviceWorker.controller
              ) {
                promptUpdate(nextWorker);
              }
            });
          });
        })
        .catch(() => {
          // Ignore registration error in restricted preview frames
        });

      return () => {
        mounted = false;
        navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
      };
    }

    return () => {
      mounted = false;
    };
  }, [hydrateFromDevice, loadSkillsFromDevice, loadStylesFromDevice, setHasApiKey, addToast]);

  // 1b. Background auto-retry for unsynced local projects on sign-in / reconnect / focus
  useEffect(() => {
    if (!user?.id) return;

    const retrySync = () => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      syncUnsyncedProjects(user.id)
        .then((res) => {
          if (res.syncedCount > 0) {
            addToast({
              type: 'success',
              title: `Synced ${res.syncedCount} pending ${
                res.syncedCount === 1 ? 'project' : 'projects'
              }`,
            });
          }
        })
        .catch(() => {
          // Will retry on next online/focus event
        });
    };

    window.addEventListener('online', retrySync);
    window.addEventListener('focus', retrySync);
    return () => {
      window.removeEventListener('online', retrySync);
      window.removeEventListener('focus', retrySync);
    };
  }, [user?.id, addToast]);

  // 2. Apply Theme (Dark / Light / System) and Low-End Mode class to <html>
  useEffect(() => {
    if (!hydrated) return;
    const root = document.documentElement;

    const applyTheme = () => {
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      const shouldBeDark =
        settings.theme === 'dark' || (settings.theme === 'system' && prefersDark);
      root.classList.toggle('dark', shouldBeDark);
    };

    applyTheme();
    root.classList.toggle('low-end-mode', settings.lowEndMode);

    if (settings.theme === 'system') {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      mq.addEventListener('change', applyTheme);
      return () => mq.removeEventListener('change', applyTheme);
    }
  }, [hydrated, settings.theme, settings.lowEndMode]);

  // 3. Sync Supabase Auth session & listen to changes
  useEffect(() => {
    if (!envReady) return;
    const supabase = getSupabaseClient();
    if (!supabase) return;

    let active = true;

    const syncSession = async () => {
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();

        if (!active) return;

        if (session?.user) {
          const prof = await fetchUserProfile(
            session.user.id,
            session.user.email ?? undefined
          ).catch(() => null);
          if (active) setAuthSession(session.user, prof);
        } else {
          setAuthSession(null, null);
        }
      } catch {
        if (active) setAuthSession(null, null);
      }
    };

    syncSession();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(async (_event, session) => {
      if (!active) return;
      if (session?.user) {
        const prof = await fetchUserProfile(
          session.user.id,
          session.user.email ?? undefined
        ).catch(() => null);
        if (active) setAuthSession(session.user, prof);
      } else {
        setAuthSession(null, null);
      }
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [envReady, setAuthSession]);

  // Redirect authenticated user away from /auth
  useEffect(() => {
    if (authChecked && user && pathname === '/auth') {
      router.replace('/');
    }
  }, [authChecked, user, pathname, router]);

  if (envReady === null || !hydrated) {
    return (
      <div className="min-h-screen bg-[#f6f7f9] dark:bg-[#09090b] flex items-center justify-center p-6">
        <div className="w-full max-w-sm space-y-4">
          <Skeleton className="h-10 w-36 mx-auto" />
          <Skeleton className="h-44 w-full" />
        </div>
      </div>
    );
  }

  if (!envReady) {
    return (
      <ErrorBoundary>
        <ToastContainer />
        <SetupScreen onConfigured={() => setEnvReady(hasSupabaseEnv())} />
      </ErrorBoundary>
    );
  }

  if (!authChecked) {
    return (
      <div className="min-h-screen bg-[#f6f7f9] dark:bg-[#09090b] flex items-center justify-center p-6">
        <div className="w-full max-w-sm space-y-4">
          <Skeleton className="h-10 w-36 mx-auto" />
          <Skeleton className="h-48 w-full" />
        </div>
      </div>
    );
  }

  if (!user) {
    const prefillEmail =
      typeof window !== 'undefined' && pathname === '/auth'
        ? new URLSearchParams(window.location.search).get('email') ?? ''
        : '';

    return (
      <ErrorBoundary>
        <ToastContainer />
        <OfflineIndicator />
        <AuthView key={prefillEmail} initialEmail={prefillEmail} />
      </ErrorBoundary>
    );
  }

  const isHome = pathname === '/';
  const isNew = pathname === '/new';
  const isProfile = pathname === '/profile' || pathname === '/settings';

  const displayName =
    profile?.name || user.email?.split('@')[0] || 'Creator';
  const initials = displayName.slice(0, 2).toUpperCase();

  return (
    <ErrorBoundary>
      <ToastContainer />
      <OfflineIndicator />

      <div className="min-h-screen flex bg-[#f6f7f9] dark:bg-[#09090b] text-zinc-900 dark:text-zinc-100">
        {/* Desktop Left Sidebar (3 tabs only: Home, New Project, Profile) */}
        <aside className="hidden md:flex md:flex-col md:w-64 md:shrink-0 md:sticky md:top-0 md:h-screen border-r border-zinc-200 dark:border-white/[0.07] bg-white dark:bg-[#0d0e13] px-4 py-6">
          <div className="px-2">
            <Link href="/" className="inline-flex focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451] rounded-xl">
              <BrandMark size="md" />
            </Link>
          </div>

          <nav aria-label="Primary navigation" className="mt-8 flex-1 space-y-2">
            <Link
              href="/"
              className={`min-h-[44px] px-3.5 py-2.5 rounded-xl flex items-center gap-3 text-sm font-medium transition-colors duration-150 ${
                isHome
                  ? 'bg-zinc-900/5 dark:bg-white/[0.08] text-zinc-900 dark:text-white'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-900/[0.03] dark:hover:bg-white/[0.04]'
              }`}
            >
              <Home className="w-5 h-5 shrink-0" />
              <span className="whitespace-nowrap">Home</span>
            </Link>

            <Link
              href="/new"
              className={`min-h-[44px] px-3.5 py-2.5 rounded-xl flex items-center gap-3 text-sm font-semibold transition-all duration-150 ${
                isNew
                  ? 'jexra-gradient text-zinc-950 shadow-md shadow-[#F5C451]/10'
                  : 'bg-zinc-900/5 dark:bg-white/[0.06] text-zinc-900 dark:text-zinc-100 hover:bg-zinc-900/10 dark:hover:bg-white/[0.1]'
              }`}
            >
              <Plus className="w-5 h-5 shrink-0" />
              <span className="whitespace-nowrap">New Project</span>
            </Link>

            <Link
              href="/profile"
              className={`min-h-[44px] px-3.5 py-2.5 rounded-xl flex items-center gap-3 text-sm font-medium transition-colors duration-150 ${
                isProfile
                  ? 'bg-zinc-900/5 dark:bg-white/[0.08] text-zinc-900 dark:text-white'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-zinc-900/[0.03] dark:hover:bg-white/[0.04]'
              }`}
            >
              <UserIcon className="w-5 h-5 shrink-0" />
              <span className="whitespace-nowrap">Profile</span>
            </Link>
          </nav>

          <div className="pt-4 border-t border-zinc-200 dark:border-white/[0.07] space-y-3">
            <PWAInstallButton />

            <Link
              href="/profile"
              className="min-h-[44px] p-2 rounded-xl flex items-center gap-3 hover:bg-zinc-900/5 dark:hover:bg-white/[0.05] transition-colors duration-150"
            >
              <div className="w-9 h-9 rounded-xl jexra-gradient text-zinc-950 text-xs font-bold flex items-center justify-center shrink-0">
                {initials}
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                  {displayName}
                </p>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                  {user.email}
                </p>
              </div>
            </Link>
          </div>
        </aside>

        {/* Main Content Area */}
        <main className="flex-1 min-w-0 pb-24 md:pb-10">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-8">
            {children}
          </div>
        </main>

        {/* Mobile Bottom Tab Bar (3 tabs only: Home, center "+", Profile) */}
        <nav
          aria-label="Mobile navigation"
          className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 dark:bg-[#0d0e13]/95 backdrop-blur-md border-t border-zinc-200 dark:border-white/[0.08] pb-safe"
        >
          <div className="grid grid-cols-3 items-center h-16 px-4 max-w-md mx-auto">
            <Link
              href="/"
              className={`min-h-[44px] flex flex-col items-center justify-center gap-1 rounded-xl transition-colors duration-150 ${
                isHome
                  ? 'text-zinc-950 dark:text-white'
                  : 'text-zinc-500 dark:text-zinc-400'
              }`}
            >
              <Home className={`w-5 h-5 ${isHome ? 'text-[#F5C451]' : ''}`} />
              <span className="text-[11px] font-medium tracking-tight">Home</span>
            </Link>

            <div className="flex items-center justify-center">
              <Link
                href="/new"
                aria-label="New Project"
                className="w-12 h-12 rounded-full jexra-gradient flex items-center justify-center transition-transform duration-150 active:scale-95"
              >
                <Plus className="w-6 h-6 stroke-[2.5]" />
              </Link>
            </div>

            <Link
              href="/profile"
              className={`min-h-[44px] flex flex-col items-center justify-center gap-1 rounded-xl transition-colors duration-150 ${
                isProfile
                  ? 'text-zinc-950 dark:text-white'
                  : 'text-zinc-500 dark:text-zinc-400'
              }`}
            >
              <UserIcon className={`w-5 h-5 ${isProfile ? 'text-[#60A5FA]' : ''}`} />
              <span className="text-[11px] font-medium tracking-tight">Profile</span>
            </Link>
          </div>
        </nav>
      </div>
    </ErrorBoundary>
  );
}
