'use client';

import { useState } from 'react';
import { Eye, EyeOff, Loader2, Lock, Mail, User as UserIcon, X } from 'lucide-react';
import { BrandMark } from '@/components/BrandMark';
import { getSupabaseClient, fetchUserProfile, updateUserProfile } from '@/services/supabase';
import { useAppStore } from '@/store/useAppStore';

export function AuthView({ initialEmail = '' }: { initialEmail?: string }) {
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const recentAccounts = useAppStore((s) => s.recentAccounts);
  const removeRecentAccount = useAppStore((s) => s.removeRecentAccount);
  const setAuthSession = useAppStore((s) => s.setAuthSession);
  const addToast = useAppStore((s) => s.addToast);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');

    const supabase = getSupabaseClient();
    if (!supabase) {
      setError('Supabase is not configured.');
      return;
    }

    const cleanEmail = email.trim();
    if (!cleanEmail || !password) {
      setError('Please enter your email and password.');
      return;
    }

    if (mode === 'signup' && password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }

    setLoading(true);
    try {
      if (mode === 'signin') {
        const { data, error: signInErr } = await supabase.auth.signInWithPassword({
          email: cleanEmail,
          password,
        });
        if (signInErr) throw new Error(signInErr.message);

        if (data.user) {
          const profile = await fetchUserProfile(data.user.id, data.user.email ?? cleanEmail);
          setAuthSession(data.user, profile);
          addToast({ type: 'success', title: 'Signed in to JEXRA' });
        }
      } else {
        const { data, error: signUpErr } = await supabase.auth.signUp({
          email: cleanEmail,
          password,
          options: {
            data: {
              name: displayName.trim() || cleanEmail.split('@')[0],
            },
          },
        });
        if (signUpErr) throw new Error(signUpErr.message);

        if (data.user && data.session) {
          const profile = await updateUserProfile(data.user.id, {
            name: displayName.trim() || cleanEmail.split('@')[0],
          }).catch(() => ({
            id: data.user!.id,
            name: displayName.trim() || cleanEmail.split('@')[0],
            avatar_url: null,
          }));
          setAuthSession(data.user, profile);
          addToast({ type: 'success', title: 'Account created' });
        } else {
          setNotice(
            'Account created. Check your inbox for a confirmation link if email verification is enabled in Supabase.'
          );
          setMode('signin');
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#f6f7f9] dark:bg-[#09090b] flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-md rounded-[20px] bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] p-6 sm:p-8 shadow-2xl">
        <div className="flex items-center justify-between">
          <BrandMark size="md" />
          <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
            Studio Access
          </span>
        </div>

        <h1 className="mt-6 text-2xl font-display font-bold tracking-tight text-zinc-900 dark:text-zinc-50 text-balance">
          {mode === 'signin' ? 'Welcome back to your studio' : 'Create your JEXRA account'}
        </h1>
        <p className="mt-1.5 text-sm text-zinc-600 dark:text-zinc-400">
          Your Gemini API key stays encrypted on this device. Projects sync to your account.
        </p>

        {/* Segmented Auth Mode Switch */}
        <div className="mt-6 grid grid-cols-2 gap-1 p-1 rounded-xl bg-zinc-100 dark:bg-[#0b0c10] border border-zinc-200/70 dark:border-white/[0.06]">
          <button
            type="button"
            onClick={() => {
              setMode('signin');
              setError('');
              setNotice('');
            }}
            className={`min-h-[44px] rounded-lg text-sm font-medium transition-colors duration-150 ${
              mode === 'signin'
                ? 'bg-white dark:bg-[#1b1c24] text-zinc-900 dark:text-zinc-50 shadow-sm'
                : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('signup');
              setError('');
              setNotice('');
            }}
            className={`min-h-[44px] rounded-lg text-sm font-medium transition-colors duration-150 ${
              mode === 'signup'
                ? 'bg-white dark:bg-[#1b1c24] text-zinc-900 dark:text-zinc-50 shadow-sm'
                : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
            }`}
          >
            Create Account
          </button>
        </div>

        {/* Recent Accounts quick-fill */}
        {mode === 'signin' && recentAccounts.length > 0 && (
          <div className="mt-5">
            <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400 mb-2">
              Recent accounts on this device
            </p>
            <div className="space-y-2">
              {recentAccounts.slice(0, 3).map((acc) => (
                <div
                  key={acc.email}
                  className="flex items-center justify-between gap-2 rounded-xl bg-zinc-50 dark:bg-[#0d0e13] border border-zinc-200 dark:border-white/[0.06] px-3 py-1.5"
                >
                  <button
                    type="button"
                    onClick={() => setEmail(acc.email)}
                    className="flex-1 min-h-[40px] flex items-center gap-2.5 text-left min-w-0"
                  >
                    <div className="w-7 h-7 rounded-lg jexra-gradient text-zinc-950 text-xs font-bold flex items-center justify-center shrink-0">
                      {acc.name.slice(0, 1).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-zinc-900 dark:text-zinc-100 truncate">
                        {acc.name}
                      </p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                        {acc.email}
                      </p>
                    </div>
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove ${acc.email}`}
                    onClick={() => removeRecentAccount(acc.email)}
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {mode === 'signup' && (
            <div>
              <label htmlFor="auth-name" className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                Creator Name
              </label>
              <div className="relative">
                <UserIcon className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="auth-name"
                  type="text"
                  autoComplete="name"
                  placeholder="Alex Mercer"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl bg-zinc-50 dark:bg-[#09090b] border border-zinc-200 dark:border-white/[0.1] pl-10 pr-3.5 text-sm text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-600 focus:outline-none focus:ring-2 focus:ring-[#F5C451]/60"
                />
              </div>
            </div>
          )}

          <div>
            <label htmlFor="auth-email" className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
              Email Address
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="auth-email"
                type="email"
                required
                autoComplete="email"
                placeholder="you@studio.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full min-h-[44px] rounded-xl bg-zinc-50 dark:bg-[#09090b] border border-zinc-200 dark:border-white/[0.1] pl-10 pr-3.5 text-sm text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-600 focus:outline-none focus:ring-2 focus:ring-[#F5C451]/60"
              />
            </div>
          </div>

          <div>
            <label htmlFor="auth-password" className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
              Password
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="auth-password"
                type={showPassword ? 'text' : 'password'}
                required
                autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full min-h-[44px] rounded-xl bg-zinc-50 dark:bg-[#09090b] border border-zinc-200 dark:border-white/[0.1] pl-10 pr-11 text-sm text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-600 focus:outline-none focus:ring-2 focus:ring-[#F5C451]/60"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center absolute right-0 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-xl bg-rose-500/10 border border-rose-500/20 px-3.5 py-2.5 text-xs text-rose-600 dark:text-rose-400 font-medium"
            >
              {error}
            </div>
          )}

          {notice && (
            <div
              role="status"
              className="rounded-xl bg-emerald-500/10 border border-emerald-500/20 px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-300 font-medium"
            >
              {notice}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full min-h-[46px] rounded-xl jexra-gradient text-zinc-950 text-sm font-semibold flex items-center justify-center gap-2 transition-opacity duration-150 hover:opacity-90 disabled:opacity-60"
          >
            {loading && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>{mode === 'signin' ? 'Sign In' : 'Create Account'}</span>
          </button>
        </form>
      </div>
    </div>
  );
}
