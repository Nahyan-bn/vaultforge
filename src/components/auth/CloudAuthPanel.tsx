import React, { useState, useEffect } from 'react';
import { useVaultStore } from '../../store/vaultStore';
import { getMissingSupabaseEnvVars, isSupabaseConfigured } from '../../lib/supabase';
import {
  Cloud,
  Mail,
  Lock,
  ShieldCheck,
  AlertTriangle,
  RefreshCw,
  LogOut,
  Trash2,
  X,
  CheckCircle2,
  KeyRound,
  ArrowRight
} from 'lucide-react';

interface CloudAuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onProceedToVault?: () => void;
}

export const CloudAuthModal: React.FC<CloudAuthModalProps> = ({
  isOpen,
  onClose,
  onProceedToVault
}) => {
  const {
    cloudUser,
    isUnlocked,
    authPendingEmailConfirmation,
    authLoading,
    authError,
    mfaFactors,
    aalState,
    signUpWithEmail,
    resendSignupConfirmation,
    clearPendingConfirmation,
    signInWithEmail,
    signInWithGoogle,
    signOut,
    verifyMfaChallenge
  } = useVaultStore();

  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [resendSuccess, setResendSuccess] = useState(false);

  const verifiedFactors = mfaFactors.filter((f) => f.status === 'verified');
  const [selectedFactorId, setSelectedFactorId] = useState('');
  const [totpCode, setTotpCode] = useState('');

  useEffect(() => {
    if (verifiedFactors.length > 0 && !selectedFactorId) {
      setSelectedFactorId(verifiedFactors[0].id);
    }
  }, [verifiedFactors, selectedFactorId]);

  if (!isOpen) return null;

  const configured = isSupabaseConfigured();
  const missingVars = getMissingSupabaseEnvVars();

  const advanceForward = () => {
    onClose();
    onProceedToVault?.();
  };

  const handleGoogleLogin = async () => {
    setLocalError(null);
    if (!configured) {
      setLocalError(
        `Google OAuth cannot start because ${missingVars.join(' and ')} ${
          missingVars.length === 1 ? 'is' : 'are'
        } not set in this build. Configure ${missingVars.join(' / ')} in Vercel Project Environment Variables (Preview & Production) and redeploy.`
      );
      return;
    }
    try {
      await signInWithGoogle();
    } catch (err: any) {
      setLocalError(err?.message || 'Google sign-in failed.');
    }
  };

  const handleSubmitAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setResendSuccess(false);

    if (!configured) {
      setLocalError(
        `Cloud auth requires ${missingVars.join(' and ')} in Vercel Environment Variables (Preview & Production).`
      );
      return;
    }

    if (mode === 'signup') {
      if (password.length < 8) {
        setLocalError('Cloud account password must be at least 8 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setLocalError('Passwords do not match.');
        return;
      }
      try {
        const res = await signUpWithEmail(email, password);
        if (!res.needsEmailConfirmation) {
          setPassword('');
          setConfirmPassword('');
          advanceForward();
        }
      } catch (err: any) {
        setLocalError(err?.message || 'Sign up failed.');
      }
    } else {
      try {
        await signInWithEmail(email, password);
        setPassword('');
        const state = useVaultStore.getState();
        if (!state.aalState.needsAal2) {
          advanceForward();
        }
      } catch (err: any) {
        setLocalError(err?.message || 'Sign in failed.');
      }
    }
  };

  const handleResend = async () => {
    if (!authPendingEmailConfirmation) return;
    setLocalError(null);
    setResendSuccess(false);
    try {
      await resendSignupConfirmation(authPendingEmailConfirmation);
      setResendSuccess(true);
    } catch (err: any) {
      setLocalError(err?.message || 'Failed to resend confirmation email.');
    }
  };

  const handleVerifyAal2 = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    const factorId = selectedFactorId || verifiedFactors[0]?.id;
    if (!factorId) {
      setLocalError('No verified TOTP authenticator found.');
      return;
    }
    try {
      await verifyMfaChallenge(factorId, totpCode);
      setTotpCode('');
      advanceForward();
    } catch (err: any) {
      setLocalError(err?.message || 'Invalid 6-digit code.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 font-mono">
      <div className="fixed inset-0 bg-black/75 backdrop-blur-md" onClick={onClose} />

      <div className="relative z-50 w-full max-w-md rounded-2xl bg-cyber-bgSecondary border border-cyber-border shadow-2xl p-6 space-y-5 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-cyber-text font-display font-bold text-lg">
            <Cloud className="w-5 h-5 text-cyber-accent" />
            <span>Zero-Knowledge Cloud Sync</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-cyber-muted hover:text-cyber-text hover:bg-cyber-card"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {authPendingEmailConfirmation ? (
          <div className="space-y-4 text-xs">
            <div className="p-4 rounded-xl bg-cyber-primary/10 border border-cyber-primary/40 space-y-2">
              <div className="flex items-center gap-2 text-cyber-cyan font-bold">
                <Mail className="w-4 h-4" />
                <span>Check your email to confirm your account</span>
              </div>
              <p className="text-cyber-muted font-sans leading-relaxed">
                We sent a confirmation link to <strong className="text-cyber-text">{authPendingEmailConfirmation}</strong>. Click the link, then return here to sign in.
              </p>
            </div>

            {resendSuccess && (
              <div className="p-3 rounded-xl bg-cyber-success/10 border border-cyber-success/40 text-cyber-success flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Confirmation email resent cleanly.</span>
              </div>
            )}

            {(localError || authError) && (
              <div className="p-3 rounded-xl bg-cyber-danger/10 border border-cyber-danger/40 text-cyber-danger">
                {localError || authError}
              </div>
            )}

            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={handleResend}
                disabled={authLoading}
                className="w-full py-2.5 rounded-xl bg-cyber-primary hover:bg-cyber-primaryHover active:bg-cyber-accentDeep disabled:opacity-45 disabled:cursor-not-allowed text-cyber-bg font-bold flex items-center justify-center gap-2"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${authLoading ? 'animate-spin' : ''}`} />
                <span>Resend confirmation email</span>
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    clearPendingConfirmation();
                    setMode('signin');
                  }}
                  className="px-4 py-2.5 rounded-xl bg-cyber-card border border-cyber-borderInput text-cyber-muted hover:text-cyber-text"
                >
                  Back to Sign In
                </button>
                <button
                  type="button"
                  onClick={advanceForward}
                  className="flex-1 py-2.5 rounded-xl bg-cyber-card border border-cyber-accent/50 text-cyber-accentLight font-bold flex items-center justify-center gap-1.5"
                >
                  <span>Continue Offline to Vault</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        ) : cloudUser && aalState.needsAal2 ? (
          <form onSubmit={handleVerifyAal2} className="space-y-4 text-xs">
            <div className="p-3.5 rounded-xl bg-cyber-warning/10 border border-cyber-warning/30 text-cyber-warning flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">2FA Required (AAL2 Verification)</p>
                <p className="font-sans text-[11px] opacity-90 mt-0.5">
                  Verify a 6-digit code from your authenticator app to unlock cloud sync and account settings.
                </p>
              </div>
            </div>

            {verifiedFactors.length > 1 && (
              <div>
                <label className="block text-cyber-muted uppercase mb-1">Select Authenticator</label>
                <select
                  value={selectedFactorId}
                  onChange={(e) => setSelectedFactorId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-cyber-bg border border-cyber-borderInput text-cyber-text"
                >
                  {verifiedFactors.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.friendlyName}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block text-cyber-muted uppercase mb-1">6-Digit TOTP Code</label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="000000"
                autoFocus
                required
                className="w-full px-3 py-2.5 rounded-xl bg-cyber-bg border border-cyber-borderInput text-cyber-text placeholder:text-cyber-faint tracking-widest text-center text-sm"
              />
            </div>

            {(localError || authError) && (
              <div className="p-3 rounded-xl bg-cyber-danger/10 border border-cyber-danger/40 text-cyber-danger">
                {localError || authError}
              </div>
            )}

            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={authLoading || totpCode.length !== 6}
                className="flex-1 py-2.5 rounded-xl bg-cyber-primary hover:bg-cyber-primaryHover active:bg-cyber-accentDeep disabled:opacity-45 disabled:cursor-not-allowed text-cyber-bg font-bold flex items-center justify-center gap-1.5"
              >
                <span>{authLoading ? 'Verifying...' : 'Verify & Continue'}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => signOut()}
                className="px-4 py-2.5 rounded-xl bg-cyber-card border border-cyber-borderInput text-cyber-muted hover:text-cyber-text"
              >
                Sign Out
              </button>
            </div>
          </form>
        ) : cloudUser ? (
          <div className="space-y-4 text-xs">
            <div className="p-4 rounded-xl bg-cyber-card border border-cyber-border space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-cyber-muted uppercase text-[10px]">Step 1 · Cloud Identity</span>
                <span className="px-2 py-0.5 rounded bg-cyber-success/15 text-cyber-success text-[10px] font-bold">
                  AUTHENTICATED
                </span>
              </div>
              <p className="text-cyber-text font-bold truncate">{cloudUser.email || cloudUser.id}</p>
              <p className="text-[11px] text-cyber-muted font-sans">
                Step 2 requires your local Master Password or Recovery Key inside the Web Worker. Signing out keeps your encrypted vault available offline.
              </p>
            </div>

            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={advanceForward}
                className="w-full py-2.5 rounded-xl bg-cyber-primary hover:bg-cyber-primaryHover active:bg-cyber-accentDeep text-cyber-bg font-bold flex items-center justify-center gap-2"
              >
                <span>{isUnlocked ? 'Continue to Vault' : 'Next: Unlock Local Vault'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={async () => {
                  await signOut();
                  onClose();
                }}
                className="w-full py-2.5 rounded-xl bg-cyber-card hover:bg-cyber-elevated border border-cyber-borderInput text-cyber-text font-bold flex items-center justify-center gap-2"
              >
                <LogOut className="w-4 h-4 text-cyber-cyan" />
                <span>Sign Out (Keep Encrypted Local Vault)</span>
              </button>
              <button
                type="button"
                onClick={async () => {
                  await signOut({ wipeLocal: true });
                  onClose();
                }}
                className="w-full py-2.5 rounded-xl bg-cyber-danger/10 hover:bg-cyber-danger/20 border border-cyber-danger/30 text-cyber-danger font-bold flex items-center justify-center gap-2 text-[11px]"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Sign Out & Wipe Local Encrypted Data (Shared Device)</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4 text-xs">
            {!configured && (
              <div className="p-3.5 rounded-xl bg-cyber-warning/10 border border-cyber-warning/40 text-cyber-warning space-y-1 text-[11px]">
                <p className="font-bold flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>Supabase Env Not Injected in This Build</span>
                </p>
                <p className="font-sans leading-relaxed">
                  Missing <code className="text-cyber-text">{missingVars.join(', ')}</code>. Add them to your Vercel Preview/Production environment variables and redeploy to activate Google OAuth &amp; Cloud Sync. Local encrypted vaults still work offline below.
                </p>
              </div>
            )}

            <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-cyber-bg border border-cyber-borderInput">
              <button
                type="button"
                onClick={() => {
                  setMode('signin');
                  setLocalError(null);
                }}
                className={`py-2 rounded-lg font-bold transition-colors ${
                  mode === 'signin'
                    ? 'bg-cyber-card text-cyber-accentLight border border-cyber-accent/40'
                    : 'text-cyber-muted hover:text-cyber-text'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('signup');
                  setLocalError(null);
                }}
                className={`py-2 rounded-lg font-bold transition-colors ${
                  mode === 'signup'
                    ? 'bg-cyber-card text-cyber-accentLight border border-cyber-accent/40'
                    : 'text-cyber-muted hover:text-cyber-text'
                }`}
              >
                Create Account
              </button>
            </div>

            <button
              type="button"
              onClick={() => void handleGoogleLogin()}
              disabled={authLoading}
              className="w-full py-2.5 rounded-xl bg-cyber-card hover:bg-cyber-elevated border border-cyber-borderInput hover:border-cyber-accent text-cyber-text font-bold flex items-center justify-center gap-2 transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <KeyRound className="w-4 h-4 text-cyber-accent" />
              <span>Continue with Google</span>
            </button>

            <div className="flex items-center gap-3 text-[10px] text-cyber-muted">
              <div className="flex-1 h-px bg-cyber-border" />
              <span>OR EMAIL & PASSWORD</span>
              <div className="flex-1 h-px bg-cyber-border" />
            </div>

            <form onSubmit={handleSubmitAuth} className="space-y-3">
              <div>
                <label className="block text-cyber-muted uppercase mb-1">Email</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  placeholder="you@example.com"
                  className="w-full px-3 py-2.5 rounded-xl bg-cyber-bg border border-cyber-borderInput text-cyber-text placeholder:text-cyber-faint"
                />
              </div>

              <div>
                <label className="block text-cyber-muted uppercase mb-1">Cloud Account Password</label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  placeholder="••••••••••••"
                  className="w-full px-3 py-2.5 rounded-xl bg-cyber-bg border border-cyber-borderInput text-cyber-text placeholder:text-cyber-faint"
                />
              </div>

              {mode === 'signup' && (
                <div>
                  <label className="block text-cyber-muted uppercase mb-1">Confirm Account Password</label>
                  <input
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    required
                    placeholder="••••••••••••"
                    className="w-full px-3 py-2.5 rounded-xl bg-cyber-bg border border-cyber-borderInput text-cyber-text placeholder:text-cyber-faint"
                  />
                </div>
              )}

              <div className="p-3 rounded-xl bg-cyber-warning/10 border border-cyber-warning/30 text-cyber-warning flex items-start gap-2 text-[11px]">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  <strong>Password Separation:</strong> Never reuse your Cloud Account password as your Vault Master Password. Google/Email auth verifies identity only—your Master Password never leaves this device.
                </span>
              </div>

              {(localError || authError) && (
                <div className="p-3 rounded-xl bg-cyber-danger/10 border border-cyber-danger/40 text-cyber-danger">
                  {localError || authError}
                </div>
              )}

              <button
                type="submit"
                disabled={authLoading}
                className="w-full py-2.5 rounded-xl bg-cyber-primary hover:bg-cyber-primaryHover active:bg-cyber-accentDeep disabled:opacity-45 disabled:cursor-not-allowed text-cyber-bg font-bold flex items-center justify-center gap-2"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>
                  {authLoading
                    ? 'Authenticating...'
                    : mode === 'signup'
                    ? 'Sign Up for Cloud Sync'
                    : 'Sign In to Cloud Sync'}
                </span>
              </button>
            </form>

            {onProceedToVault && (
              <button
                type="button"
                onClick={advanceForward}
                className="w-full py-2 rounded-xl bg-cyber-bg hover:bg-cyber-card border border-cyber-borderInput text-cyber-muted hover:text-cyber-accentLight text-[11px] flex items-center justify-center gap-1.5"
              >
                <span>Continue Offline to Local Vault</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
