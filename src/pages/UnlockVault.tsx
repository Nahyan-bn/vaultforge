import React, { useState, useEffect } from 'react';
import { useVaultStore } from '../store/vaultStore';
import { getMissingSupabaseEnvVars, isSupabaseConfigured } from '../lib/supabase';
import { VaultForgeLogo } from '../components/common/VaultForgeLogo';
import {
  Unlock,
  Key,
  Eye,
  EyeOff,
  AlertTriangle,
  ArrowRight,
  Shield,
  LifeBuoy,
  Clock,
  RefreshCw,
  Cloud,
  ShieldCheck,
  Trash2,
  KeyRound
} from 'lucide-react';
import type { AuthMethodType } from '../types/auth';

interface UnlockVaultProps {
  onNavigate: (tab: string) => void;
  onOpenCloudAuth?: () => void;
  onUnlockSuccess?: () => void;
}

export const UnlockVault: React.FC<UnlockVaultProps> = ({
  onNavigate,
  onOpenCloudAuth,
  onUnlockSuccess
}) => {
  const {
    availableVaults,
    unlockVault,
    unlockWithRecoveryKey,
    unlockCloudVaultWithPassword,
    unlockCloudVaultWithRecovery,
    refreshVaults,
    signInWithGoogle,
    cloudUser,
    aalState,
    pendingCloudEnvelope,
    accountMismatchVaultId,
    wipeLocalAccountData,
    signOut
  } = useVaultStore();

  const [selectedVaultId, setSelectedVaultId] = useState('');
  const [activeTab, setActiveTab] = useState<AuthMethodType>('password');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isCapsOn, setIsCapsOn] = useState(false);
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [delaySeconds, setDelaySeconds] = useState(0);
  const [recoveryKeyInput, setRecoveryKeyInput] = useState('');
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const supabaseConfigured = isSupabaseConfigured();
  const missingEnvVars = getMissingSupabaseEnvVars();

  useEffect(() => {
    void refreshVaults();
  }, [refreshVaults]);

  useEffect(() => {
    if (availableVaults.length > 0 && !selectedVaultId) {
      setSelectedVaultId(availableVaults[0].id);
    }
  }, [availableVaults, selectedVaultId]);

  const selectedVault = availableVaults.find((v) => v.id === selectedVaultId);
  const isNewDeviceCloudUnlock = availableVaults.length === 0 && Boolean(pendingCloudEnvelope);

  useEffect(() => {
    if (delaySeconds > 0) {
      const timer = setTimeout(() => setDelaySeconds(delaySeconds - 1), 1000);
      return () => clearTimeout(timer);
    }
  }, [delaySeconds]);

  const handleKeyUp = (e: React.KeyboardEvent) => {
    setIsCapsOn(e.getModifierState('CapsLock'));
  };

  const handlePasswordUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (delaySeconds > 0 || (!selectedVaultId && !isNewDeviceCloudUnlock)) return;

    setIsUnlocking(true);
    setErrorMsg(null);

    try {
      const success = isNewDeviceCloudUnlock
        ? await unlockCloudVaultWithPassword(password)
        : await unlockVault(selectedVaultId, password);
      if (success) {
        setPassword('');
        if (onUnlockSuccess) {
          onUnlockSuccess();
        } else {
          onNavigate('vault');
        }
      } else {
        const nextAttempts = failedAttempts + 1;
        setFailedAttempts(nextAttempts);
        if (nextAttempts >= 3) {
          setDelaySeconds(Math.min(30, Math.pow(2, nextAttempts - 2)));
        }
        setErrorMsg(
          useVaultStore.getState().errorMessage ||
            'Authentication failed: Master password incorrect or envelope corrupted.'
        );
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Authentication error');
    } finally {
      setIsUnlocking(false);
    }
  };

  const handleRecoveryUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedVaultId && !isNewDeviceCloudUnlock) return;
    setIsUnlocking(true);
    setErrorMsg(null);

    try {
      const cleanRecoveryKey = recoveryKeyInput.replace(/[- ]/g, '').toLowerCase();
      const success = isNewDeviceCloudUnlock
        ? await unlockCloudVaultWithRecovery(cleanRecoveryKey)
        : await unlockWithRecoveryKey(selectedVaultId, cleanRecoveryKey);
      if (success) {
        setRecoveryKeyInput('');
        if (onUnlockSuccess) {
          onUnlockSuccess();
        } else {
          onNavigate('vault');
        }
      } else {
        setErrorMsg(
          useVaultStore.getState().errorMessage ||
            'Invalid recovery key. Cryptographic authentication failed.'
        );
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Recovery key error');
    } finally {
      setIsUnlocking(false);
    }
  };

  return (
    <div className="max-w-md mx-auto py-8 font-mono space-y-4">
      <div className="text-center mb-4">
        <VaultForgeLogo size="lg" className="justify-center mb-3" />
        <h2 className="text-2xl font-display font-bold text-cyber-text tracking-tight">
          Unlock Encrypted Vault
        </h2>
        <p className="text-xs text-cyber-muted mt-1">
          Step 2 · Local zero-knowledge decryption inside the Web Worker
        </p>
      </div>

      {/* Step 1: Cloud Identity / Google OAuth + Two-Step Status */}
      <div className="p-4 rounded-xl bg-cyber-card border border-cyber-border space-y-3 text-xs">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Cloud className={`w-4 h-4 shrink-0 ${cloudUser ? 'text-cyber-cyan' : 'text-cyber-muted'}`} />
            <div className="min-w-0">
              <p className="text-[10px] text-cyber-muted uppercase">Step 1 · Cloud Account (Optional)</p>
              <p className="text-cyber-text font-bold truncate">
                {cloudUser ? cloudUser.email || cloudUser.id : 'Not signed in (Local-Only Mode)'}
              </p>
            </div>
          </div>
          {onOpenCloudAuth && (
            <button
              type="button"
              onClick={onOpenCloudAuth}
              className="px-3 py-1.5 rounded-lg bg-cyber-bg hover:bg-cyber-elevated border border-cyber-borderInput text-cyber-accentLight text-[11px] font-bold shrink-0"
            >
              {cloudUser ? 'Account' : 'Email Sign In'}
            </button>
          )}
        </div>

        {!cloudUser && (
          <div className="space-y-2 pt-1 border-t border-cyber-border/50">
            {!supabaseConfigured && (
              <p className="text-[10px] text-cyber-warning leading-relaxed">
                Missing <code className="text-cyber-text">{missingEnvVars.join(', ')}</code> in this build — add them in Vercel Environment Variables to enable Google OAuth &amp; Cloud Sync.
              </p>
            )}
            <button
              type="button"
              onClick={() => {
                if (!supabaseConfigured) {
                  setErrorMsg(
                    `Google Login unavailable: ${missingEnvVars.join(' and ')} not injected into this build.`
                  );
                  onOpenCloudAuth?.();
                  return;
                }
                void signInWithGoogle();
              }}
              className="w-full py-2 rounded-lg bg-cyber-bg hover:bg-cyber-elevated border border-cyber-borderInput hover:border-cyber-accent text-cyber-text font-bold text-[11px] flex items-center justify-center gap-2 transition-colors"
            >
              <KeyRound className="w-3.5 h-3.5 text-cyber-cyan" />
              <span>Continue with Google</span>
            </button>
          </div>
        )}
      </div>

      {cloudUser && aalState.needsAal2 && (
        <div className="p-3.5 rounded-xl bg-cyber-warning/10 border border-cyber-warning/40 text-cyber-warning text-xs flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span>TOTP 2FA verification required for cloud sync.</span>
          </div>
          {onOpenCloudAuth && (
            <button
              type="button"
              onClick={onOpenCloudAuth}
              className="px-3 py-1 rounded-lg bg-cyber-warning text-cyber-bg font-bold text-[11px] shrink-0"
            >
              Verify 2FA
            </button>
          )}
        </div>
      )}

      {accountMismatchVaultId && (
        <div className="p-4 rounded-xl bg-cyber-danger/10 border border-cyber-danger/40 text-cyber-danger text-xs space-y-3">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              <strong>Account Isolation Guard:</strong> This device holds a local vault owned by a different cloud user. Vaults are never mixed across accounts.
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void wipeLocalAccountData(accountMismatchVaultId)}
              className="px-3 py-1.5 rounded-lg bg-cyber-danger text-cyber-bg font-bold text-[11px] flex items-center gap-1"
            >
              <Trash2 className="w-3 h-3" />
              <span>Wipe Other Account Cache</span>
            </button>
            <button
              type="button"
              onClick={() => void signOut()}
              className="px-3 py-1.5 rounded-lg bg-cyber-card border border-cyber-borderInput text-cyber-text text-[11px]"
            >
              Sign Out
            </button>
          </div>
        </div>
      )}

      <div className="p-6 sm:p-7 rounded-2xl bg-cyber-card border border-cyber-border shadow-cyber relative space-y-5">
        {availableVaults.length === 0 && !isNewDeviceCloudUnlock ? (
          <div className="text-center space-y-4 py-4">
            <p className="text-xs text-cyber-muted">
              No local vaults exist on this browser yet. Sign in with Google to pull an existing cloud vault, or create a new vault to get started.
            </p>
            <button
              type="button"
              onClick={() => onNavigate('create')}
              className="w-full h-11 bg-cyber-primary hover:bg-cyber-primaryHover active:bg-cyber-accentDeep text-cyber-bg font-bold text-xs rounded-xl flex items-center justify-center gap-2"
            >
              <span>Next: Create New Vault</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <>
            {isCapsOn && activeTab === 'password' && (
              <div className="flex items-center gap-2 p-2.5 rounded-lg bg-cyber-warning/15 border border-cyber-warning/40 text-cyber-warning text-xs font-mono">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>Caps Lock is ON</span>
              </div>
            )}

            {delaySeconds > 0 && activeTab === 'password' && (
              <div className="flex items-center gap-2 p-2.5 rounded-lg bg-cyber-danger/15 border border-cyber-danger/40 text-cyber-danger text-xs font-mono">
                <Clock className="w-4 h-4 shrink-0 animate-spin" />
                <span>Throttling active: wait {delaySeconds}s before retrying</span>
              </div>
            )}

            {isNewDeviceCloudUnlock && pendingCloudEnvelope && (
              <div className="p-3 rounded-xl bg-cyber-primary/10 border border-cyber-primary/30 text-[11px] flex items-center justify-between">
                <span className="text-cyber-cyan font-bold">Cloud Vault Ready (Rev {pendingCloudEnvelope.revision})</span>
                <span className="text-cyber-muted">{pendingCloudEnvelope.vault_id.slice(0, 12)}...</span>
              </div>
            )}

            {availableVaults.length > 1 && (
              <div className="space-y-1.5">
                <label className="text-[11px] font-bold text-cyber-muted uppercase tracking-wider">
                  Select Vault:
                </label>
                <select
                  value={selectedVaultId}
                  onChange={(e) => {
                    setSelectedVaultId(e.target.value);
                    setErrorMsg(null);
                  }}
                  className="w-full h-10 px-3 bg-cyber-bgSecondary border border-cyber-borderInput rounded-lg text-xs font-mono text-cyber-text focus:outline-none focus:border-cyber-accent"
                >
                  {availableVaults.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name} ({v.id.slice(0, 10)}...)
                    </option>
                  ))}
                </select>
              </div>
            )}

            {selectedVault && (
              <div className="p-3 rounded-xl bg-cyber-bgSecondary/80 border border-cyber-border/70 text-[11px] flex items-center justify-between">
                <span className="font-bold text-cyber-text uppercase tracking-wider">Vault:</span>
                <span className="text-cyber-accentLight font-bold">{selectedVault.name}</span>
              </div>
            )}

            <div className="grid grid-cols-2 gap-1 p-1 bg-cyber-bgSecondary/90 rounded-xl border border-cyber-borderInput">
              <button
                type="button"
                onClick={() => {
                  setActiveTab('password');
                  setErrorMsg(null);
                }}
                className={`py-2 px-2 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1.5 transition-all ${
                  activeTab === 'password'
                    ? 'bg-cyber-card text-cyber-accentLight border border-cyber-accent/40 shadow-cyber-sm'
                    : 'text-cyber-muted hover:text-cyber-text'
                }`}
              >
                <Key className="w-3.5 h-3.5" />
                <span>Master Password</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('recovery');
                  setErrorMsg(null);
                }}
                className={`py-2 px-2 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1.5 transition-all ${
                  activeTab === 'recovery'
                    ? 'bg-cyber-card text-cyber-warning border border-cyber-warning/40 shadow-cyber-sm'
                    : 'text-cyber-muted hover:text-cyber-text'
                }`}
              >
                <LifeBuoy className="w-3.5 h-3.5" />
                <span>Recovery Key</span>
              </button>
            </div>

            {activeTab === 'password' && (
              <form onSubmit={handlePasswordUnlock} className="space-y-4">
                <div className="space-y-1.5">
                  <div className="flex justify-between items-center">
                    <label className="text-[11px] font-bold text-cyber-muted uppercase tracking-wider flex items-center gap-1.5">
                      <Key className="w-3.5 h-3.5 text-cyber-cyan" />
                      <span>Master Password</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => setActiveTab('recovery')}
                      className="text-[11px] text-cyber-cyan hover:underline"
                    >
                      Use Recovery Key
                    </button>
                  </div>

                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        setErrorMsg(null);
                      }}
                      onKeyUp={handleKeyUp}
                      placeholder="Enter vault master password..."
                      required
                      disabled={delaySeconds > 0 || isUnlocking}
                      className="w-full h-11 px-4 pr-11 bg-cyber-bgSecondary border border-cyber-borderInput rounded-xl text-xs font-mono text-cyber-text placeholder:text-cyber-faint focus:outline-none focus:border-cyber-accent transition-colors"
                      autoFocus
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3.5 top-1/2 -translate-y-1/2 text-cyber-muted hover:text-cyber-text transition-colors"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isUnlocking || !password || delaySeconds > 0}
                  className="w-full h-11 bg-cyber-primary hover:bg-cyber-primaryHover active:bg-cyber-accentDeep disabled:opacity-45 disabled:cursor-not-allowed text-cyber-bg font-mono font-bold text-xs rounded-xl flex items-center justify-center gap-2 shadow-cyber transition-all"
                >
                  {isUnlocking ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin text-cyber-bg" />
                      <span>Deriving Argon2id Key...</span>
                    </>
                  ) : (
                    <>
                      <Unlock className="w-4 h-4" />
                      <span>Unlock with Master Password</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
              </form>
            )}

            {activeTab === 'recovery' && (
              <form onSubmit={handleRecoveryUnlock} className="space-y-4">
                <div className="space-y-1.5">
                  <div className="flex justify-between items-center">
                    <label className="text-[11px] font-bold text-cyber-warning uppercase tracking-wider flex items-center gap-1.5">
                      <LifeBuoy className="w-3.5 h-3.5 text-cyber-warning" />
                      <span>256-Bit Emergency Recovery Key</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => setActiveTab('password')}
                      className="text-[11px] text-cyber-cyan hover:underline"
                    >
                      Use password
                    </button>
                  </div>

                  <textarea
                    value={recoveryKeyInput}
                    onChange={(e) => {
                      setRecoveryKeyInput(e.target.value);
                      setErrorMsg(null);
                    }}
                    placeholder="Paste your 64-character hex recovery key..."
                    rows={3}
                    required
                    className="w-full p-3 bg-cyber-bgSecondary border border-cyber-borderInput rounded-xl text-xs font-mono text-cyber-text placeholder:text-cyber-faint focus:outline-none focus:border-cyber-warning transition-colors resize-none"
                    autoFocus
                  />
                </div>

                <button
                  type="submit"
                  disabled={isUnlocking || !recoveryKeyInput}
                  className="w-full h-11 bg-cyber-warning hover:bg-cyber-warning/90 disabled:opacity-45 disabled:cursor-not-allowed text-cyber-bg font-mono font-bold text-xs rounded-xl flex items-center justify-center gap-2 shadow-cyber transition-all"
                >
                  <Unlock className="w-4 h-4" />
                  <span>Unwrap with Recovery Key</span>
                </button>
              </form>
            )}

            <div className="p-2.5 rounded-xl bg-cyber-bg/80 border border-cyber-border/70 text-[10px] text-cyber-muted leading-relaxed">
              <strong className="text-cyber-warning">No Recovery Guarantee:</strong> Losing both your Master Password and Emergency Recovery Key means your encrypted data cannot be recovered.
            </div>

            {errorMsg && (
              <div className="p-3 rounded-xl bg-cyber-danger/10 border border-cyber-danger/40 text-cyber-danger text-xs font-mono flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}
          </>
        )}

        <div className="pt-4 border-t border-cyber-border/60 flex items-center justify-between text-[11px] text-cyber-muted font-mono">
          <button
            type="button"
            onClick={() => onNavigate('create')}
            className="hover:text-cyber-cyan transition-colors"
          >
            Create new vault
          </button>
          <span className="flex items-center gap-1 text-cyber-cyan">
            <Shield className="w-3 h-3" />
            <span>XChaCha20-Poly1305</span>
          </span>
        </div>
      </div>
    </div>
  );
};
