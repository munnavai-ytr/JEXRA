'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  ArrowLeft,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { BrandMark } from '@/components/BrandMark';
import { fetchUserProfile, getSupabaseClient } from '@/services/supabase';
import { useAppStore } from '@/store/useAppStore';
import {
  createInitialThrottleState,
  getRemainingLockoutSeconds,
  MAX_BACKUP_PASSWORD_ATTEMPTS,
  recordBackupPasswordFailure,
} from '@/lib/admin/adminUtils';

const ADMIN_PHONE = '+8801826644602';

type LoginStep = 'step1' | 'step2';
type Step2Tab = 'otp' | 'backup';

export function AdminLoginFlow() {
  const router = useRouter();
  const setAuthSession = useAppStore((s) => s.setAuthSession);
  const setAdminSessionActive = useAppStore((s) => s.setAdminSessionActive);
  const addToast = useAppStore((s) => s.addToast);

  const [step, setStep] = useState<LoginStep>('step1');
  const [step2Tab, setStep2Tab] = useState<Step2Tab>('otp');

  // Step 1 state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [step1Loading, setStep1Loading] = useState(false);
  const [step1Error, setStep1Error] = useState('');

  // Step 2 OTP state
  const [otpSent, setOtpSent] = useState(false);
  const [otpSending, setOtpSending] = useState(false);
  const [otpVerifying, setOtpVerifying] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [otpCooldownSec, setOtpCooldownSec] = useState(0);
  const [step2Error, setStep2Error] = useState('');

  // Step 2 Backup password state
  const [backupPassword, setBackupPassword] = useState('');
  const [showBackupPassword, setShowBackupPassword] = useState(false);
  const [backupVerifying, setBackupVerifying] = useState(false);
  const [throttleState, setThrottleState] = useState(createInitialThrottleState);
  const [lockSecondsTick, setLockSecondsTick] = useState(0);

  const lockSecondsLeft = throttleState.lockedUntilMs ? lockSecondsTick : 0;

  useEffect(() => {
    if (!otpCooldownSec) return;
    const timer = setTimeout(() => setOtpCooldownSec((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(timer);
  }, [otpCooldownSec]);

  useEffect(() => {
    if (!throttleState.lockedUntilMs) return;
    const update = () => {
      const rem = getRemainingLockoutSeconds(throttleState, Date.now());
      setLockSecondsTick(rem);
      if (rem <= 0) {
        setThrottleState(createInitialThrottleState());
      }
    };
    const initTimer = setTimeout(update, 0);
    const interval = setInterval(update, 500);
    return () => {
      clearTimeout(initTimer);
      clearInterval(interval);
    };
  }, [throttleState]);

  const finalizeAdminAccess = async () => {
    const supabase = getSupabaseClient();
    if (!supabase) {
      setStep2Error('Supabase is not configured.');
      return;
    }

    const { data: verifiedAdmin, error: rpcErr } = await supabase.rpc(
      'is_current_user_admin'
    );

    if (rpcErr || verifiedAdmin !== true) {
      await supabase.auth.signOut();
      setAdminSessionActive(false);
      setStep('step1');
      setStep1Error('Invalid credentials');
      setStep2Error('');
      return;
    }

    const {
      data: { session },
    } = await supabase.auth.getSession();

    if (session?.user) {
      const prof = await fetchUserProfile(
        session.user.id,
        session.user.email ?? undefined
      ).catch(() => null);
      setAuthSession(session.user, prof);
    }

    setAdminSessionActive(true);
    addToast({
      type: 'success',
      title: 'Admin access verified',
    });
    router.replace('/');
  };

  const handleStep1Submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (step1Loading) return;

    const supabase = getSupabaseClient();
    if (!supabase) {
      setStep1Error('Supabase is not configured.');
      return;
    }

    const cleanEmail = email.trim();
    const rawPassword = password;
    setPassword('');
    setStep1Error('');

    if (!cleanEmail || !rawPassword) {
      setStep1Error('Enter both email and password.');
      return;
    }

    setStep1Loading(true);
    try {
      const { data: authData, error: authErr } =
        await supabase.auth.signInWithPassword({
          email: cleanEmail,
          password: rawPassword,
        });

      if (authErr || !authData?.user) {
        setStep1Error('Invalid credentials');
        return;
      }

      const { data: isAdmin, error: rpcErr } = await supabase.rpc(
        'is_current_user_admin'
      );

      if (rpcErr || isAdmin !== true) {
        await supabase.auth.signOut();
        setAdminSessionActive(false);
        setStep1Error('Invalid credentials');
        return;
      }

      setStep2Error('');
      setOtpCode('');
      setBackupPassword('');
      setStep('step2');
    } catch {
      await supabase.auth.signOut().catch(() => undefined);
      setStep1Error('Invalid credentials');
    } finally {
      setStep1Loading(false);
    }
  };

  const handleSendOtp = async () => {
    if (otpSending || otpCooldownSec > 0) return;
    const supabase = getSupabaseClient();
    if (!supabase) {
      setStep2Error('Supabase is not configured.');
      return;
    }

    setStep2Error('');
    setOtpSending(true);
    try {
      const { error } = await supabase.auth.signInWithOtp({
        phone: ADMIN_PHONE,
      });
      if (error) {
        setStep2Error(error.message || 'Could not send verification code.');
        return;
      }
      setOtpSent(true);
      setOtpCooldownSec(30);
    } catch (err) {
      setStep2Error(
        err instanceof Error ? err.message : 'Could not send verification code.'
      );
    } finally {
      setOtpSending(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (otpVerifying) return;
    const supabase = getSupabaseClient();
    if (!supabase) {
      setStep2Error('Supabase is not configured.');
      return;
    }

    const cleanCode = otpCode.replace(/\s+/g, '').trim();
    setOtpCode('');
    if (!/^\d{6}$/.test(cleanCode)) {
      setStep2Error('Enter the 6-digit verification code.');
      return;
    }

    setStep2Error('');
    setOtpVerifying(true);
    try {
      const { error } = await supabase.auth.verifyOtp({
        phone: ADMIN_PHONE,
        token: cleanCode,
        type: 'sms',
      });
      if (error) {
        setStep2Error('Invalid or expired verification code.');
        return;
      }
      await finalizeAdminAccess();
    } catch {
      setStep2Error('Invalid or expired verification code.');
    } finally {
      setOtpVerifying(false);
    }
  };

  const handleVerifyBackupPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (backupVerifying || lockSecondsLeft > 0) return;
    const supabase = getSupabaseClient();
    if (!supabase) {
      setStep2Error('Supabase is not configured.');
      return;
    }

    const candidate = backupPassword;
    setBackupPassword('');
    if (!candidate) {
      setStep2Error('Enter your backup password.');
      return;
    }

    setStep2Error('');
    setBackupVerifying(true);
    try {
      const { data: verified, error } = await supabase.rpc(
        'verify_admin_backup_password',
        { input_password: candidate }
      );

      if (error || verified !== true) {
        const nextThrottle = recordBackupPasswordFailure(throttleState, Date.now());
        setThrottleState(nextThrottle);
        const rem = getRemainingLockoutSeconds(nextThrottle, Date.now());
        if (rem > 0) {
          setLockSecondsTick(rem);
          setStep2Error(
            `Too many failed attempts. Try again in ${rem} seconds.`
          );
        } else {
          setStep2Error('Incorrect password');
        }
        return;
      }

      setThrottleState(createInitialThrottleState());
      await finalizeAdminAccess();
    } catch {
      setStep2Error('Incorrect password');
    } finally {
      setBackupVerifying(false);
    }
  };

  const handleCancelStep2 = async () => {
    const supabase = getSupabaseClient();
    if (supabase) {
      await supabase.auth.signOut().catch(() => undefined);
    }
    setAdminSessionActive(false);
    setPassword('');
    setBackupPassword('');
    setOtpCode('');
    setOtpSent(false);
    setStep2Error('');
    setStep('step1');
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-md space-y-5">
        <div className="flex items-center justify-between">
          <Link
            href="/"
            className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] inline-flex items-center gap-1.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Studio</span>
          </Link>
          <BrandMark size="sm" />
        </div>

        <section className="rounded-[20px] bg-[var(--jx-surface)] border border-[var(--jx-border)] p-5 sm:p-6 space-y-5 shadow-2xl">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-accent)]">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Restricted Access</span>
              </div>
              <h1 className="text-xl font-display font-bold tracking-tight text-[var(--jx-text)]">
                Admin Verification
              </h1>
              <p className="text-xs text-[var(--jx-text-2)] leading-relaxed">
                {step === 'step1'
                  ? 'Step 1 of 2 — Sign in with your administrator email and password.'
                  : 'Step 2 of 2 — Complete second-factor verification.'}
              </p>
            </div>
            <span className="px-2.5 py-1 rounded-lg bg-[var(--jx-surface-2)] border border-[var(--jx-border)] font-mono text-[11px] font-medium text-[var(--jx-text-2)] tabular-nums shrink-0">
              {step === 'step1' ? '1 / 2' : '2 / 2'}
            </span>
          </div>

          {step === 'step1' ? (
            <form onSubmit={handleStep1Submit} className="space-y-4">
              {step1Error && (
                <div
                  role="alert"
                  className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3.5 py-2.5 flex items-center gap-2 text-xs text-rose-500 dark:text-rose-400"
                >
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{step1Error}</span>
                </div>
              )}

              <div className="space-y-1.5">
                <label
                  htmlFor="admin-email"
                  className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]"
                >
                  Email
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-[var(--jx-text-3)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="admin-email"
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="admin@example.com"
                    className="w-full min-h-[46px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] pl-10 pr-3.5 text-sm text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="admin-password"
                  className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]"
                >
                  Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-[var(--jx-text-3)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="admin-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password"
                    className="w-full min-h-[46px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] pl-10 pr-12 text-sm text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="min-h-[44px] min-w-[44px] flex items-center justify-center absolute right-0.5 top-1/2 -translate-y-1/2 text-[var(--jx-text-2)] hover:text-[var(--jx-text)]"
                  >
                    {showPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={step1Loading}
                className="w-full min-h-[48px] px-4 rounded-xl jexra-gradient text-sm font-semibold inline-flex items-center justify-center gap-2 transition-transform duration-150 active:scale-[0.98] disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                {step1Loading && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>{step1Loading ? 'Verifying...' : 'Continue'}</span>
              </button>
            </form>
          ) : (
            <div className="space-y-4">
              {/* Segmented Tab Switch: OTP (default) | Backup Password */}
              <div
                role="tablist"
                aria-label="Second factor method"
                className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)]"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={step2Tab === 'otp'}
                  onClick={() => {
                    setStep2Tab('otp');
                    setStep2Error('');
                  }}
                  className={`min-h-[40px] px-3 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                    step2Tab === 'otp'
                      ? 'bg-[var(--jx-surface)] text-[var(--jx-text)] shadow-sm border border-[var(--jx-border)]'
                      : 'text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
                  }`}
                >
                  <Smartphone className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
                  <span>SMS Code (OTP)</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={step2Tab === 'backup'}
                  onClick={() => {
                    setStep2Tab('backup');
                    setStep2Error('');
                  }}
                  className={`min-h-[40px] px-3 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors ${
                    step2Tab === 'backup'
                      ? 'bg-[var(--jx-surface)] text-[var(--jx-text)] shadow-sm border border-[var(--jx-border)]'
                      : 'text-[var(--jx-text-2)] hover:text-[var(--jx-text)]'
                  }`}
                >
                  <KeyRound className="w-3.5 h-3.5 text-[var(--jx-accent)]" />
                  <span>Backup Password</span>
                </button>
              </div>

              {step2Error && (
                <div
                  role="alert"
                  className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3.5 py-2.5 flex items-center gap-2 text-xs text-rose-500 dark:text-rose-400"
                >
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span className="tabular-nums">{step2Error}</span>
                </div>
              )}

              {step2Tab === 'otp' ? (
                <div className="space-y-4">
                  <div className="rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] p-3.5 space-y-2.5">
                    <p className="text-xs text-[var(--jx-text-2)] leading-relaxed">
                      Send a 6-digit SMS verification code to the registered admin number ending in{' '}
                      <span className="font-mono font-semibold text-[var(--jx-text)]">4602</span>.
                    </p>
                    <button
                      type="button"
                      onClick={() => void handleSendOtp()}
                      disabled={otpSending || otpCooldownSec > 0}
                      className="w-full min-h-[44px] px-4 rounded-xl bg-[var(--jx-surface)] border border-[var(--jx-border)] text-xs font-semibold text-[var(--jx-text)] hover:border-[var(--jx-accent)]/50 inline-flex items-center justify-center gap-2 disabled:opacity-55 transition-colors"
                    >
                      {otpSending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span className="tabular-nums">
                        {otpCooldownSec > 0
                          ? `Resend code in ${otpCooldownSec}s`
                          : otpSent
                            ? 'Resend verification code'
                            : 'Send verification code'}
                      </span>
                    </button>
                  </div>

                  {otpSent && (
                    <form onSubmit={handleVerifyOtp} className="space-y-3">
                      <div className="space-y-1.5">
                        <label
                          htmlFor="admin-otp-code"
                          className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]"
                        >
                          6-Digit Code
                        </label>
                        <input
                          id="admin-otp-code"
                          type="text"
                          inputMode="numeric"
                          autoComplete="one-time-code"
                          maxLength={6}
                          value={otpCode}
                          onChange={(e) =>
                            setOtpCode(e.target.value.replace(/[^\d]/g, '').slice(0, 6))
                          }
                          placeholder="000000"
                          className="w-full min-h-[48px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] px-3.5 text-center font-mono text-lg tracking-[0.35em] text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                        />
                      </div>

                      <button
                        type="submit"
                        disabled={otpVerifying || otpCode.length < 6}
                        className="w-full min-h-[48px] px-4 rounded-xl jexra-gradient text-sm font-semibold inline-flex items-center justify-center gap-2 transition-transform duration-150 active:scale-[0.98] disabled:opacity-60"
                      >
                        {otpVerifying && <Loader2 className="w-4 h-4 animate-spin" />}
                        <span>{otpVerifying ? 'Verifying...' : 'Verify & Open Admin'}</span>
                      </button>
                    </form>
                  )}
                </div>
              ) : (
                <form onSubmit={handleVerifyBackupPassword} className="space-y-4">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="admin-backup-password"
                      className="block text-[11px] font-semibold uppercase tracking-wider text-[var(--jx-text-3)]"
                    >
                      Backup Password
                    </label>
                    <div className="relative">
                      <KeyRound className="w-4 h-4 text-[var(--jx-text-3)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="admin-backup-password"
                        type={showBackupPassword ? 'text' : 'password'}
                        autoComplete="off"
                        value={backupPassword}
                        onChange={(e) => setBackupPassword(e.target.value)}
                        disabled={lockSecondsLeft > 0 || backupVerifying}
                        placeholder="Enter admin backup password"
                        className="w-full min-h-[46px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] pl-10 pr-12 text-sm text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowBackupPassword((v) => !v)}
                        aria-label={
                          showBackupPassword ? 'Hide backup password' : 'Show backup password'
                        }
                        className="min-h-[44px] min-w-[44px] flex items-center justify-center absolute right-0.5 top-1/2 -translate-y-1/2 text-[var(--jx-text-2)] hover:text-[var(--jx-text)]"
                      >
                        {showBackupPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                    {throttleState.failedAttempts > 0 && lockSecondsLeft === 0 && (
                      <p className="text-[11px] text-[var(--jx-text-3)] tabular-nums">
                        {MAX_BACKUP_PASSWORD_ATTEMPTS - throttleState.failedAttempts} attempts remaining before 60s lockout.
                      </p>
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={backupVerifying || lockSecondsLeft > 0 || !backupPassword}
                    className="w-full min-h-[48px] px-4 rounded-xl jexra-gradient text-sm font-semibold inline-flex items-center justify-center gap-2 transition-transform duration-150 active:scale-[0.98] disabled:opacity-60"
                  >
                    {backupVerifying && <Loader2 className="w-4 h-4 animate-spin" />}
                    <span className="tabular-nums">
                      {lockSecondsLeft > 0
                        ? `Locked (${lockSecondsLeft}s)`
                        : backupVerifying
                          ? 'Checking...'
                          : 'Verify Backup Password'}
                    </span>
                  </button>
                </form>
              )}

              <button
                type="button"
                onClick={() => void handleCancelStep2()}
                className="w-full min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-xs font-medium text-[var(--jx-text-2)] hover:text-[var(--jx-text)] transition-colors"
              >
                Use a different account
              </button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
