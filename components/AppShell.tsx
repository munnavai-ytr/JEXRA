'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Home, Plus, RotateCcw, User as UserIcon, WifiOff } from 'lucide-react';
import { useAppStore } from '@/store/useAppStore';
import {
  fetchUserProfile,
  getSupabaseClient,
  hasSupabaseEnv,
  syncUnsyncedProjects,
} from '@/services/supabase';
import { purgeLegacyApiKey } from '@/lib/cryptoVault';
import {
  applyUiMotionToDocument,
  readUiMotionEnabled,
} from '@/lib/gfx/uiMotionPref';
import { SetupScreen } from './SetupScreen';
import { BrandMark } from './BrandMark';
import { PWAInstallButton } from './PWAInstallButton';
import { OfflineIndicator } from './OfflineIndicator';
import { ToastContainer } from './ToastContainer';
import { ErrorBoundary } from './ErrorBoundary';
import { Skeleton } from './Skeleton';

const LEGACY_KEY_PURGED_FLAG = 'jexra_legacy_key_purged_v1';

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();

  const hydrated = useAppStore((s) => s.hydrated);
  const authChecked = useAppStore((s) => s.authChecked);
  const user = useAppStore((s) => s.user);
  const profile = useAppStore((s) => s.profile);
  const settings = useAppStore((s) => s.settings);

  const hydrateFromDevice = useAppStore((s) => s.hydrateFromDevice);
  const setAuthSession = useAppStore((s) => s.setAuthSession);
  const addToast = useAppStore((s) => s.addToast);

  const [envReady, setEnvReady] = useState<boolean | null>(null);
  const [anonError, setAnonError] = useState<string | null>(null);
  const [retryingAnon, setRetryingAnon] = useState(false);

  const isAdminAccessRoute =
    pathname === '/admin-access' || pathname?.startsWith('/admin-access/');
  const pathnameRef = useRef(pathname);
  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

  // 1. Register service worker, notify on updates, purge any legacy API key, & hydrate settings from device
  useEffect(() => {
    let mounted = true;

    hydrateFromDevice().then(() => {
      if (!mounted) return;
      setEnvReady(hasSupabaseEnv());
    });

    if (typeof window !== 'undefined') {
      let alreadyPurged = false;
      try {
        alreadyPurged = window.localStorage.getItem(LEGACY_KEY_PURGED_FLAG) === '1';
      } catch {
        alreadyPurged = false;
      }
      if (!alreadyPurged) {
        purgeLegacyApiKey()
          .then(() => {
            try {
              window.localStorage.setItem(LEGACY_KEY_PURGED_FLAG, '1');
            } catch {
              // Ignore storage errors
            }
          })
          .catch(() => undefined);
      }
    }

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
  }, [hydrateFromDevice, addToast]);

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
    applyUiMotionToDocument(readUiMotionEnabled());

    const onUiMotionChange = () => {
      applyUiMotionToDocument(readUiMotionEnabled());
    };
    window.addEventListener('jexra:uimotion', onUiMotionChange);

    let mq: MediaQueryList | null = null;
    if (settings.theme === 'system') {
      mq = window.matchMedia('(prefers-color-scheme: dark)');
      mq.addEventListener('change', applyTheme);
    }

    return () => {
      window.removeEventListener('jexra:uimotion', onUiMotionChange);
      if (mq) mq.removeEventListener('change', applyTheme);
    };
  }, [hydrated, settings.theme, settings.lowEndMode]);

  const ensureAnonymousSession = useCallback(async () => {
    const supabase = getSupabaseClient();
    if (!supabase) return;

    setRetryingAnon(true);
    try {
      const {
        data: { session },
        error: sessionErr,
      } = await supabase.auth.getSession();

      if (sessionErr) {
        setAnonError(sessionErr.message || 'Unable to verify workspace session.');
        setAuthSession(null, null);
        return;
      }

      if (session?.user) {
        const prof = await fetchUserProfile(
          session.user.id,
          session.user.email ?? undefined
        ).catch(() => null);
        setAnonError(null);
        setAuthSession(session.user, prof);
        return;
      }

      const { data: anonData, error: anonErr } = await supabase.auth.signInAnonymously();
      if (anonErr || !anonData?.user) {
        setAnonError(
          anonErr?.message || 'Could not start an anonymous studio session. Please retry.'
        );
        setAuthSession(null, null);
        return;
      }

      const prof = await fetchUserProfile(anonData.user.id).catch(() => null);
      setAnonError(null);
      setAuthSession(anonData.user, prof);
    } catch (err) {
      setAnonError(
        err instanceof Error
          ? err.message
          : 'Could not connect to workspace. Check your connection and try again.'
      );
      setAuthSession(null, null);
    } finally {
      setRetryingAnon(false);
    }
  }, [setAuthSession]);

  // 3. Sync Supabase Auth session & automatically sign in anonymously for regular users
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
          if (active) {
            setAnonError(null);
            setAuthSession(session.user, prof);
          }
          return;
        }

        // Leave /admin-access free to manage its own 3-step sign-in without auto-anonymous sign-in racing Step 1
        if (pathnameRef.current === '/admin-access' || pathnameRef.current?.startsWith('/admin-access/')) {
          if (active) setAuthSession(null, null);
          return;
        }

        const { data: anonData, error: anonErr } = await supabase.auth.signInAnonymously();
        if (!active) return;
        if (anonErr || !anonData?.user) {
          setAnonError(
            anonErr?.message || 'Could not start an anonymous studio session. Please retry.'
          );
          setAuthSession(null, null);
          return;
        }

        const prof = await fetchUserProfile(anonData.user.id).catch(() => null);
        if (active) {
          setAnonError(null);
          setAuthSession(anonData.user, prof);
        }
      } catch (err) {
        if (active) {
          setAnonError(
            err instanceof Error
              ? err.message
              : 'Could not connect to workspace. Check your connection and try again.'
          );
          setAuthSession(null, null);
        }
      }
    };

    void syncSession();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(async (_event, session) => {
      if (!active) return;
      if (session?.user) {
        const prof = await fetchUserProfile(
          session.user.id,
          session.user.email ?? undefined
        ).catch(() => null);
        if (active) {
          setAnonError(null);
          setAuthSession(session.user, prof);
        }
      } else {
        if (active) setAuthSession(null, null);
      }
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [envReady, setAuthSession]);

  // Redirect regular users away from legacy /auth route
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

  // Dedicated standalone shell for /admin-access (unlinked 3-step login gate)
  if (isAdminAccessRoute) {
    return (
      <ErrorBoundary>
        <ToastContainer />
        <OfflineIndicator />
        <div className="min-h-screen bg-[#f6f7f9] dark:bg-[#09090b] text-zinc-900 dark:text-zinc-100">
          {children}
        </div>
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

  if (!user || anonError) {
    return (
      <ErrorBoundary>
        <ToastContainer />
        <OfflineIndicator />
        <div className="min-h-screen bg-[#f6f7f9] dark:bg-[#09090b] text-zinc-900 dark:text-zinc-100 flex items-center justify-center p-6">
          <div className="w-full max-w-sm rounded-[20px] bg-white dark:bg-[#14151a] border border-zinc-200 dark:border-white/[0.08] p-6 space-y-5 shadow-xl text-center">
            <div className="flex justify-center">
              <BrandMark size="md" />
            </div>
            <div className="w-12 h-12 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-amber-500 flex items-center justify-center mx-auto">
              <WifiOff className="w-5 h-5" />
            </div>
            <div className="space-y-1.5">
              <h1 className="text-lg font-display font-semibold text-zinc-900 dark:text-zinc-50">
                Could not connect studio
              </h1>
              <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
                {anonError || 'Unable to start an anonymous session right now. Check your connection and try again.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void ensureAnonymousSession()}
              disabled={retryingAnon}
              className="w-full min-h-[44px] px-4 py-2.5 rounded-xl jexra-gradient text-zinc-950 text-sm font-semibold inline-flex items-center justify-center gap-2 transition-opacity duration-150 hover:opacity-95 disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5C451]"
            >
              <RotateCcw className={`w-4 h-4 ${retryingAnon ? 'animate-spin' : ''}`} />
              <span>{retryingAnon ? 'Connecting...' : 'Retry'}</span>
            </button>
          </div>
        </div>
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
              data-jx-press="true"
              className={`min-h-[44px] px-3.5 py-2.5 rounded-xl flex items-center gap-3 text-sm font-semibold transition-colors duration-150 ${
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
              data-jx-press="true"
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
              data-jx-press="true"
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
                  {user.email || 'Guest workspace'}
                </p>
              </div>
            </Link>
          </div>
        </aside>

        {/* Main Content Area */}
        <main className="flex-1 min-w-0 pb-24 md:pb-10">
          <div
            key={isNew ? 'new-flow' : pathname}
            className={`${isNew ? '' : 'jx-route-enter '}max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-8`}
          >
            {children}
          </div>
        </main>

        {/* Mobile Bottom Tab Bar (3 tabs only: Home, center "+", Profile) */}
        <nav
          aria-label="Mobile navigation"
          className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-white dark:bg-[#0d0e13] border-t border-zinc-200 dark:border-white/[0.08] pb-safe"
        >
          <div className="grid grid-cols-3 items-center h-16 px-4 max-w-md mx-auto">
            <Link
              href="/"
              data-jx-press="true"
              className={`min-h-[44px] flex flex-col items-center justify-center gap-1 rounded-xl transition-colors duration-150 ${
                isHome
                  ? 'text-zinc-950 dark:text-white'
                  : 'text-zinc-500 dark:text-zinc-400'
              }`}
            >
              <Home
                key={isHome ? 'home-active' : 'home-idle'}
                className={`w-5 h-5 ${isHome ? 'text-[#F5C451] jx-pop' : ''}`}
              />
              <span className="text-[11px] font-medium tracking-tight">Home</span>
            </Link>

            <div className="flex items-center justify-center">
              <Link
                href="/new"
                aria-label="New Project"
                data-no-press="true"
                className="jx-nav-plus w-12 h-12 rounded-full jexra-gradient flex items-center justify-center"
              >
                <Plus className="w-6 h-6 stroke-[2.5]" />
              </Link>
            </div>

            <Link
              href="/profile"
              data-jx-press="true"
              className={`min-h-[44px] flex flex-col items-center justify-center gap-1 rounded-xl transition-colors duration-150 ${
                isProfile
                  ? 'text-zinc-950 dark:text-white'
                  : 'text-zinc-500 dark:text-zinc-400'
              }`}
            >
              <UserIcon
                key={isProfile ? 'profile-active' : 'profile-idle'}
                className={`w-5 h-5 ${isProfile ? 'text-[#60A5FA] jx-pop' : ''}`}
              />
              <span className="text-[11px] font-medium tracking-tight">Profile</span>
            </Link>
          </div>
        </nav>
      </div>
    </ErrorBoundary>
  );
}
