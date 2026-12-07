'use client';

import { useState } from 'react';
import { Check, Copy, Database, ExternalLink, KeyRound } from 'lucide-react';
import { BrandMark } from './BrandMark';
import { setRuntimeSupabaseConfig } from '@/services/supabase';
import { useAppStore } from '@/store/useAppStore';

export function SetupScreen({ onConfigured }: { onConfigured: () => void }) {
  const addToast = useAppStore((s) => s.addToast);
  const [url, setUrl] = useState('');
  const [anonKey, setAnonKey] = useState('');
  const [error, setError] = useState('');
  const [copiedEnv, setCopiedEnv] = useState(false);

  const envSnippet = `VITE_SUPABASE_URL="https://your-project.supabase.co"\nVITE_SUPABASE_ANON_KEY="your-supabase-anon-key"`;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(envSnippet);
      setCopiedEnv(true);
      setTimeout(() => setCopiedEnv(false), 2000);
    } catch {
      addToast({ type: 'error', title: 'Clipboard unavailable' });
    }
  };

  const handleConnect = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      setRuntimeSupabaseConfig(url, anonKey);
      addToast({
        type: 'success',
        title: 'Supabase connected',
        message: 'Workspace configuration saved on this device.',
      });
      onConfigured();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid Supabase configuration.');
    }
  };

  return (
    <div className="min-h-screen bg-[#f6f7f9] dark:bg-[#09090b] flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-2xl rounded-[20px] bg-white dark:bg-[#13141a] border border-zinc-200 dark:border-white/[0.08] p-6 sm:p-8 shadow-xl">
        <div className="flex items-center justify-between gap-4">
          <BrandMark size="md" />
          <span className="text-xs font-medium text-zinc-500 dark:text-zinc-400">
            Environment Setup
          </span>
        </div>

        <h1 className="mt-6 text-2xl sm:text-3xl font-display font-bold tracking-tight text-zinc-900 dark:text-zinc-50 text-balance">
          Connect your Supabase project to launch JEXRA
        </h1>
        <p className="mt-2.5 text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
          JEXRA reads <code className="font-mono text-xs px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-white/[0.07]">VITE_SUPABASE_URL</code> and{' '}
          <code className="font-mono text-xs px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-white/[0.07]">VITE_SUPABASE_ANON_KEY</code> for authentication and project history. Add them to your environment secrets or connect directly below for local preview.
        </p>

        <div className="mt-6 rounded-2xl bg-zinc-50 dark:bg-[#0d0e13] border border-zinc-200 dark:border-white/[0.07] p-4">
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <div className="flex items-center gap-2 text-xs font-medium text-zinc-700 dark:text-zinc-300">
              <Database className="w-4 h-4 text-[#F5C451]" />
              <span>Expected tables: profiles · projects</span>
            </div>
            <button
              type="button"
              onClick={handleCopy}
              className="min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-200/70 dark:hover:bg-white/[0.08] inline-flex items-center gap-1.5 transition-colors"
            >
              {copiedEnv ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedEnv ? 'Copied' : 'Copy env keys'}</span>
            </button>
          </div>
          <pre className="text-xs font-mono text-zinc-700 dark:text-zinc-300 overflow-x-auto leading-relaxed">
            {envSnippet}
          </pre>
        </div>

        <form onSubmit={handleConnect} className="mt-6 space-y-4">
          <div className="flex items-center gap-2 text-xs font-medium text-zinc-500 dark:text-zinc-400">
            <KeyRound className="w-3.5 h-3.5" />
            <span>Quick connect for this browser</span>
          </div>

          <div>
            <label htmlFor="sb-url" className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
              Supabase Project URL
            </label>
            <input
              id="sb-url"
              type="url"
              required
              placeholder="https://xyzcompany.supabase.co"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              className="w-full min-h-[44px] rounded-xl bg-zinc-50 dark:bg-[#09090b] border border-zinc-200 dark:border-white/[0.1] px-3.5 text-sm text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-600 focus:outline-none focus:ring-2 focus:ring-[#F5C451]/60"
            />
          </div>

          <div>
            <label htmlFor="sb-anon" className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
              Supabase Anon Public Key
            </label>
            <input
              id="sb-anon"
              type="text"
              required
              placeholder="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
              value={anonKey}
              onChange={(e) => setAnonKey(e.target.value)}
              className="w-full min-h-[44px] rounded-xl bg-zinc-50 dark:bg-[#09090b] border border-zinc-200 dark:border-white/[0.1] px-3.5 text-sm font-mono text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-600 focus:outline-none focus:ring-2 focus:ring-[#F5C451]/60"
            />
          </div>

          {error && (
            <p className="text-xs text-rose-500 font-medium" role="alert">
              {error}
            </p>
          )}

          <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <button
              type="submit"
              className="min-h-[44px] px-5 py-2.5 rounded-xl jexra-gradient text-zinc-950 text-sm font-semibold whitespace-nowrap shrink-0 transition-opacity duration-150 hover:opacity-90"
            >
              Connect &amp; Continue
            </button>
            <a
              href="https://supabase.com/dashboard"
              target="_blank"
              rel="noreferrer"
              className="min-h-[44px] px-3 inline-flex items-center gap-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200"
            >
              <span>Open Supabase Dashboard</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </form>
      </div>
    </div>
  );
}
