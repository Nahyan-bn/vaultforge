import React, { useState } from 'react';
import { useVaultStore } from '../store/vaultStore';
import { getMissingSupabaseEnvVars, isSupabaseConfigured } from '../lib/supabase';
import { storageManager } from '../storage/indexedDb';
import { ephemeralPasswordGuard } from '../utils/passwordSeparation';
import { ACCENT_PRESETS, migrateAccentColor } from '../utils/accentTheme';
import {
  Settings as SettingsIcon,
  Key,
  Clock,
  Trash2,
  AlertTriangle,
  Lock,
  Cloud,
  ShieldCheck,
  QrCode,
  RefreshCw,
  Plus,
  CheckCircle2,
  KeyRound,
  Activity,
  ArrowRight
} from 'lucide-react';

interface SettingsProps {
  onNavigate: (tab: string) => void;
  onOpenCloudAuth?: () => void;
  onOpenConflictModal?: () => void;
}

export const Settings: React.FC<SettingsProps> = ({
  onNavigate,
  onOpenCloudAuth,
  onOpenConflictModal
}) => {
  const {
    activeVault,
    preferences,
    updatePreferences,
    changeMasterPassword,
    isUnlocked,
    refreshVaults,
    lockVault,
    cloudUser,
    deviceId,
    syncStatus,
    syncError,
    lastSyncedAt,
    lastSyncedRevision,
    syncWithCloud,
    mfaFactors,
    aalState,
    enrollTotp,
    verifyTotpEnrollment,
    verifyMfaChallenge,
    unenrollTotp,
    deleteCloudVaultData,
    wipeLocalAccountData,
    signInWithGoogle,
    auditEvents
  } = useVaultStore();

  const supabaseConfigured = isSupabaseConfigured();
  const missingEnvVars = getMissingSupabaseEnvVars();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordStatus, setPasswordStatus] = useState<string | null>(null);
  const [isRotating, setIsRotating] = useState(false);

  // TOTP 2FA state
  const verifiedFactors = mfaFactors.filter((f) => f.status === 'verified');
  const [friendlyName, setFriendlyName] = useState('');
  const [pendingEnrollment, setPendingEnrollment] = useState<{
    id: string;
    qrCode: string;
    secret: string;
  } | null>(null);
  const [enrollVerifyCode, setEnrollVerifyCode] = useState('');
  const [mfaStepUpFactorId, setMfaStepUpFactorId] = useState('');
  const [mfaStepUpCode, setMfaStepUpCode] = useState('');
  const [pendingUnenrollId, setPendingUnenrollId] = useState<string | null>(null);
  const [mfaStatusMsg, setMfaStatusMsg] = useState<string | null>(null);
  const [mfaBusy, setMfaBusy] = useState(false);

  // Cloud & Local wipe state
  const [cloudDeleteConfirm, setCloudDeleteConfirm] = useState('');
  const [cloudDeleteWipeLocal, setCloudDeleteWipeLocal] = useState(false);
  const [cloudActionMsg, setCloudActionMsg] = useState<string | null>(null);
  const [wipeDeviceConfirm, setWipeDeviceConfirm] = useState(false);

  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentPassword) {
      setPasswordStatus('Enter your current Master Password.');
      return;
    }
    if (newPassword.length < 8) {
      setPasswordStatus('New password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordStatus('New passwords do not match.');
      return;
    }

    const reusedCloudPassword = await ephemeralPasswordGuard.matchesAndWipe(newPassword, true);
    if (reusedCloudPassword) {
      setPasswordStatus(
        'Rejected: Master Password MUST differ from your Cloud Account password.'
      );
      return;
    }

    setIsRotating(true);
    setPasswordStatus(null);
    try {
      const ok = await changeMasterPassword(currentPassword, newPassword);
      if (ok) {
        setPasswordStatus('Master password updated. DEK re-wrapped with fresh Argon2id salt.');
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
      } else {
        setPasswordStatus('Failed to update password. Verify your current Master Password.');
      }
    } catch (err: any) {
      setPasswordStatus(err?.message || 'Failed to update password.');
    } finally {
      setIsRotating(false);
    }
  };

  const handleStartEnrollTotp = async (defaultName: string) => {
    setMfaBusy(true);
    setMfaStatusMsg(null);
    try {
      const data = await enrollTotp(friendlyName.trim() || defaultName);
      setPendingEnrollment({ id: data.id, qrCode: data.qrCode, secret: data.secret });
      setFriendlyName('');
      setEnrollVerifyCode('');
    } catch (err: any) {
      setMfaStatusMsg(err?.message || 'Failed to initiate TOTP enrollment.');
    } finally {
      setMfaBusy(false);
    }
  };

  const handleConfirmEnrollTotp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingEnrollment) return;
    setMfaBusy(true);
    setMfaStatusMsg(null);
    try {
      await verifyTotpEnrollment(pendingEnrollment.id, enrollVerifyCode);
      setPendingEnrollment(null);
      setEnrollVerifyCode('');
      setMfaStatusMsg('Authenticator verified and enrolled successfully.');
    } catch (err: any) {
      setMfaStatusMsg(err?.message || 'Invalid 6-digit code.');
    } finally {
      setMfaBusy(false);
    }
  };

  const handleRequestUnenroll = async (factorId: string) => {
    setMfaStatusMsg(null);
    if (aalState.currentLevel !== 'aal2') {
      setPendingUnenrollId(factorId);
      setMfaStepUpFactorId(verifiedFactors[0]?.id || factorId);
      setMfaStepUpCode('');
      return;
    }
    setMfaBusy(true);
    try {
      await unenrollTotp(factorId);
      setMfaStatusMsg('Authenticator removed and session refreshed.');
    } catch (err: any) {
      setMfaStatusMsg(err?.message || 'Failed to remove authenticator.');
    } finally {
      setMfaBusy(false);
    }
  };

  const handleVerifyStepUpAndUnenroll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingUnenrollId) return;
    setMfaBusy(true);
    setMfaStatusMsg(null);
    try {
      await verifyMfaChallenge(mfaStepUpFactorId || verifiedFactors[0]?.id, mfaStepUpCode);
      await unenrollTotp(pendingUnenrollId);
      setPendingUnenrollId(null);
      setMfaStepUpCode('');
      setMfaStatusMsg('AAL2 verified. Authenticator removed and session refreshed.');
    } catch (err: any) {
      setMfaStatusMsg(err?.message || 'AAL2 verification or unenroll failed.');
    } finally {
      setMfaBusy(false);
    }
  };

  const handleDeleteCloudData = async () => {
    if (cloudDeleteConfirm !== 'DELETE CLOUD') return;
    setCloudActionMsg(null);
    try {
      const res = await deleteCloudVaultData({ wipeLocal: cloudDeleteWipeLocal });
      if (res.status === 'mfa_required') {
        setCloudActionMsg(
          'AAL2 verification required: Verify your 6-digit TOTP authenticator before deleting cloud vault data.'
        );
        onOpenCloudAuth?.();
        return;
      }
      if (res.status === 'not_found') {
        setCloudActionMsg('No cloud vault row was found for this account; local data left intact.');
        return;
      }
      setCloudDeleteConfirm('');
      setCloudActionMsg(
        cloudDeleteWipeLocal
          ? 'Cloud vault and local encrypted device data permanently deleted.'
          : 'Cloud vault deleted. Encrypted local vault remains unlocked/available offline.'
      );
      if (cloudDeleteWipeLocal) {
        onNavigate('landing');
      }
    } catch (err: any) {
      setCloudActionMsg(err?.message || 'Failed to delete cloud data.');
    }
  };

  const handleDeleteVault = async () => {
    if (!activeVault) return;
    if (deleteConfirmText !== activeVault.name) {
      setDeleteError(`Please type exact vault name "${activeVault.name}" to confirm.`);
      return;
    }

    await storageManager.deleteVault(activeVault.id);
    await lockVault();
    await refreshVaults();
    onNavigate('landing');
  };

  return (
    <div className="max-w-4xl mx-auto py-6 space-y-8 font-mono">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold text-cyber-text flex items-center gap-2">
            <SettingsIcon className="w-6 h-6 text-cyber-accent" />
            <span>Vault Settings</span>
          </h1>
          <p className="text-xs text-cyber-muted mt-0.5">
            Zero-knowledge cloud sync, 2FA (TOTP), auto-lock, and master password management
          </p>
        </div>

        {isUnlocked && (
          <button
            type="button"
            onClick={() => {
              void lockVault();
              onNavigate('unlock');
            }}
            className="px-4 py-2 rounded-xl bg-cyber-card hover:bg-cyber-elevated border border-cyber-borderInput text-cyber-text text-xs font-bold flex items-center gap-2 self-start"
          >
            <Lock className="w-4 h-4 text-cyber-accent" />
            <span>Lock Vault Now</span>
          </button>
        )}
      </div>

      {/* Zero-Knowledge Cloud Sync & Account */}
      <div className="p-6 rounded-2xl bg-cyber-card border border-cyber-border space-y-4 text-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="text-sm font-bold text-cyber-text uppercase tracking-wider flex items-center gap-2">
            <Cloud className="w-4 h-4 text-cyber-accent" />
            <span>Zero-Knowledge Cloud Sync</span>
          </h2>
          <div className="flex items-center gap-2">
            {cloudUser && isUnlocked && (
              <button
                type="button"
                onClick={() => {
                  if (syncStatus === 'conflict' || syncStatus === 'deleted_remotely') {
                    onOpenConflictModal?.();
                  } else {
                    void syncWithCloud();
                  }
                }}
                className="px-3 py-1.5 rounded-lg bg-cyber-primary/20 border border-cyber-primary/40 text-cyber-accentLight font-bold flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Sync Now</span>
              </button>
            )}
            {onOpenCloudAuth && (
              <button
                type="button"
                onClick={onOpenCloudAuth}
                className="px-3 py-1.5 rounded-lg bg-cyber-bg border border-cyber-borderInput text-cyber-text hover:border-cyber-accent font-bold"
              >
                {cloudUser ? 'Cloud Account' : 'Sign In for Cloud Sync'}
              </button>
            )}
          </div>
        </div>

        {cloudUser ? (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="p-3 rounded-xl bg-cyber-bg border border-cyber-border">
              <span className="text-[10px] text-cyber-muted uppercase block">Cloud Identity</span>
              <span className="text-cyber-text font-bold truncate block mt-0.5">
                {cloudUser.email || cloudUser.id}
              </span>
            </div>
            <div className="p-3 rounded-xl bg-cyber-bg border border-cyber-border">
              <span className="text-[10px] text-cyber-muted uppercase block">Sync Status</span>
              <span className="text-cyber-accentLight font-bold block mt-0.5">{syncStatus}</span>
            </div>
            <div className="p-3 rounded-xl bg-cyber-bg border border-cyber-border">
              <span className="text-[10px] text-cyber-muted uppercase block">
                Revision / Device
              </span>
              <span className="text-cyber-text font-bold block mt-0.5">
                Rev {lastSyncedRevision} · {deviceId?.slice(0, 8) || 'local'}
              </span>
              {lastSyncedAt && (
                <span className="text-[10px] text-cyber-muted block">
                  {new Date(lastSyncedAt).toLocaleTimeString()}
                </span>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-cyber-muted font-sans text-xs">
              Vaults operate locally by default. Sign in with Google OAuth or Email/Password to sync end-to-end encrypted vault snapshots across devices.
            </p>
            {!supabaseConfigured && (
              <div className="p-3 rounded-xl bg-cyber-warning/10 border border-cyber-warning/30 text-cyber-warning text-[11px]">
                <strong>Preview Env Notice:</strong> Missing <code className="text-cyber-text">{missingEnvVars.join(', ')}</code> in this build. Set them in Vercel Project Settings (Preview &amp; Production) and redeploy to activate Google Login &amp; Cloud Sync.
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  if (!supabaseConfigured) {
                    onOpenCloudAuth?.();
                    return;
                  }
                  void signInWithGoogle();
                }}
                className="px-4 py-2 rounded-xl bg-cyber-bg hover:bg-cyber-elevated border border-cyber-borderInput hover:border-cyber-accent text-cyber-text font-bold flex items-center gap-2"
              >
                <KeyRound className="w-3.5 h-3.5 text-cyber-accent" />
                <span>Continue with Google</span>
              </button>
              {onOpenCloudAuth && (
                <button
                  type="button"
                  onClick={onOpenCloudAuth}
                  className="px-4 py-2 rounded-xl bg-cyber-primary/20 border border-cyber-primary/40 text-cyber-accentLight font-bold"
                >
                  Email Sign In / Sign Up
                </button>
              )}
            </div>
          </div>
        )}

        {syncError && (
          <div className="p-3 rounded-xl bg-cyber-danger/10 border border-cyber-danger/40 text-cyber-danger">
            {syncError}
          </div>
        )}
      </div>

      {/* 6-Digit TOTP 2FA Management (Strict AAL2) */}
      <div className="p-6 rounded-2xl bg-cyber-card border border-cyber-border space-y-4 text-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-cyber-text uppercase tracking-wider flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-cyber-success" />
            <span>Two-Factor Authentication (TOTP 2FA)</span>
          </h2>
          {cloudUser && (
            <span
              className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                aalState.currentLevel === 'aal2'
                  ? 'bg-cyber-success/15 border-cyber-success/40 text-cyber-success'
                  : 'bg-cyber-bg border-cyber-border text-cyber-muted'
              }`}
            >
              Assurance: {(aalState.currentLevel || 'aal1').toUpperCase()}
            </span>
          )}
        </div>

        {!cloudUser ? (
          <div className="space-y-3">
            <p className="text-cyber-muted font-sans text-xs">
              Sign in to your Cloud Account to enroll Primary &amp; Backup 6-digit TOTP authenticator apps (strict AAL2 protection on cloud sync).
            </p>
            {onOpenCloudAuth && (
              <button
                type="button"
                onClick={onOpenCloudAuth}
                className="px-4 py-2 rounded-xl bg-cyber-bg hover:bg-cyber-elevated border border-cyber-borderInput hover:border-cyber-accent text-cyber-accentLight font-bold flex items-center gap-2"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>Sign In to Configure 2FA</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        ) : (
          <>

          <div className="p-3 rounded-xl bg-cyber-warning/10 border border-cyber-warning/30 text-cyber-warning flex items-start gap-2.5 text-[11px]">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              Enroll a <strong>second backup authenticator</strong> (Supabase TOTP has no recovery codes). Losing all enrolled authenticators locks access to your <strong>cloud account &amp; sync</strong>, NOT your locally stored encrypted vault (which stays unlockable offline with your Master Password or Recovery Key).
            </span>
          </div>

          {verifiedFactors.length > 0 && (
            <div className="space-y-2">
              <p className="text-[11px] text-cyber-muted uppercase">Enrolled Authenticators</p>
              {verifiedFactors.map((factor) => (
                <div
                  key={factor.id}
                  className="p-3 rounded-xl bg-cyber-bg border border-cyber-border flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-cyber-success shrink-0" />
                    <div>
                      <p className="text-cyber-text font-bold">{factor.friendlyName}</p>
                      <p className="text-[10px] text-cyber-muted uppercase">
                        {factor.factorType} · {factor.status}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={mfaBusy}
                    onClick={() => void handleRequestUnenroll(factor.id)}
                    className="px-3 py-1.5 rounded-lg bg-cyber-danger/15 hover:bg-cyber-danger/25 border border-cyber-danger/30 text-cyber-danger font-bold text-[11px]"
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
          )}

          {pendingUnenrollId && (
            <form
              onSubmit={handleVerifyStepUpAndUnenroll}
              className="p-4 rounded-xl bg-cyber-warning/10 border border-cyber-warning/40 space-y-3"
            >
              <p className="text-cyber-warning font-bold">
                AAL2 Step-Up Required: Enter a 6-digit TOTP code to authorize removing this authenticator.
              </p>
              <div className="flex gap-2">
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={mfaStepUpCode}
                  onChange={(e) => setMfaStepUpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="6-digit code"
                  required
                  className="px-3 py-2 rounded-lg bg-cyber-bg border border-cyber-borderInput text-cyber-text placeholder:text-cyber-faint w-36 text-center tracking-widest"
                />
                <button
                  type="submit"
                  disabled={mfaBusy || mfaStepUpCode.length !== 6}
                  className="px-4 py-2 rounded-lg bg-cyber-warning disabled:opacity-45 disabled:cursor-not-allowed text-cyber-bg font-bold"
                >
                  Verify & Remove
                </button>
                <button
                  type="button"
                  onClick={() => setPendingUnenrollId(null)}
                  className="px-3 py-2 rounded-lg bg-cyber-bg border border-cyber-borderInput text-cyber-muted hover:text-cyber-text"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {pendingEnrollment ? (
            <form
              onSubmit={handleConfirmEnrollTotp}
              className="p-4 rounded-xl bg-cyber-bg border border-cyber-accent/40 space-y-4"
            >
              <div className="flex items-center gap-2 text-cyber-accentLight font-bold">
                <QrCode className="w-4 h-4" />
                <span>Scan QR Code with Your Authenticator App</span>
              </div>
              <div className="flex flex-col sm:flex-row items-center gap-4">
                <img
                  src={pendingEnrollment.qrCode}
                  alt="TOTP Enrollment QR Code"
                  className="w-36 h-36 rounded-xl bg-white p-2 shrink-0"
                />
                <div className="space-y-2 flex-1 min-w-0">
                  <p className="text-[11px] text-cyber-muted uppercase">Manual Setup Secret:</p>
                  <div className="p-2.5 rounded-lg bg-cyber-card border border-cyber-border text-cyber-text font-bold break-all select-all">
                    {pendingEnrollment.secret}
                  </div>
                  <div className="flex gap-2 pt-1">
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={enrollVerifyCode}
                      onChange={(e) =>
                        setEnrollVerifyCode(e.target.value.replace(/\D/g, '').slice(0, 6))
                      }
                      placeholder="Enter 6-digit code"
                      required
                      className="flex-1 px-3 py-2 rounded-lg bg-cyber-card border border-cyber-borderInput text-cyber-text placeholder:text-cyber-faint tracking-widest text-center"
                    />
                    <button
                      type="submit"
                      disabled={mfaBusy || enrollVerifyCode.length !== 6}
                      className="px-4 py-2 rounded-lg bg-cyber-primary hover:bg-cyber-primaryHover active:bg-cyber-accentDeep disabled:opacity-45 disabled:cursor-not-allowed text-cyber-bg font-bold"
                    >
                      Verify
                    </button>
                  </div>
                </div>
              </div>
            </form>
          ) : (
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={friendlyName}
                onChange={(e) => setFriendlyName(e.target.value)}
                placeholder={
                  verifiedFactors.length === 0 ? 'Primary Authenticator' : 'Backup Authenticator'
                }
                className="flex-1 px-3 py-2 rounded-xl bg-cyber-bg border border-cyber-borderInput text-cyber-text placeholder:text-cyber-faint"
              />
              <button
                type="button"
                disabled={mfaBusy}
                onClick={() =>
                  void handleStartEnrollTotp(
                    verifiedFactors.length === 0
                      ? 'Primary Authenticator'
                      : 'Backup Authenticator'
                  )
                }
                className="px-4 py-2 rounded-xl bg-cyber-primary hover:bg-cyber-primaryHover active:bg-cyber-accentDeep disabled:opacity-45 disabled:cursor-not-allowed text-cyber-bg font-bold flex items-center justify-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>
                  {verifiedFactors.length === 0
                    ? 'Enroll TOTP Authenticator'
                    : 'Add Backup Authenticator'}
                </span>
              </button>
            </div>
          )}

          {mfaStatusMsg && (
            <div className="p-3 rounded-xl bg-cyber-bg border border-cyber-border text-cyber-accentLight">
              {mfaStatusMsg}
            </div>
          )}
          </>
        )}
      </div>

      {/* Change Master Password */}
      <div className="p-6 rounded-2xl bg-cyber-card border border-cyber-border space-y-4 text-xs">
        <h2 className="text-sm font-bold text-cyber-text uppercase tracking-wider flex items-center gap-2">
          <Key className="w-4 h-4 text-cyber-accentLight" />
          <span>Change Master Password</span>
        </h2>
        {isUnlocked && activeVault ? (
          <>
          <p className="text-cyber-muted font-sans text-xs leading-relaxed">
            Derives a fresh Key Encryption Key (KEK) and re-wraps your primary Data Encryption Key (DEK) envelope atomically inside the Web Worker. Stored items and your Recovery Key remain intact.
          </p>

          <div className="p-3 rounded-xl bg-cyber-warning/10 border border-cyber-warning/30 text-cyber-warning flex items-start gap-2.5 text-[11px]">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              <strong>No Password Recovery &amp; Account Separation:</strong> There is no password reset. Losing both your Master Password and your Emergency Recovery Key means your data cannot be recovered. Never reuse your Cloud Account password here.
            </span>
          </div>

          <form onSubmit={handleChangePassword} className="space-y-3 pt-2">
            <div>
              <label className="block text-cyber-muted mb-1 uppercase">Current Master Password</label>
              <input
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                required
                className="w-full px-3 py-2 rounded-xl bg-cyber-bg border border-cyber-borderInput text-cyber-text text-xs"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-cyber-muted mb-1 uppercase">New Master Password</label>
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                  className="w-full px-3 py-2 rounded-xl bg-cyber-bg border border-cyber-borderInput text-cyber-text text-xs"
                />
              </div>
              <div>
                <label className="block text-cyber-muted mb-1 uppercase">Confirm New Password</label>
                <input
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                  className="w-full px-3 py-2 rounded-xl bg-cyber-bg border border-cyber-borderInput text-cyber-text text-xs"
                />
              </div>
            </div>

            {passwordStatus && (
              <div className="p-3 rounded-xl bg-cyber-bg border border-cyber-border text-cyber-accentLight text-xs">
                {passwordStatus}
              </div>
            )}

            <button
              type="submit"
              disabled={isRotating || !currentPassword || !newPassword || !confirmPassword}
              className="px-5 py-2.5 rounded-xl bg-cyber-accentLight hover:bg-cyber-accent active:bg-cyber-accentDeep disabled:opacity-45 disabled:cursor-not-allowed text-cyber-bg font-bold text-xs transition-colors"
            >
              {isRotating ? 'Verifying & Rotating Key...' : 'Update Master Password'}
            </button>
          </form>
          </>
        ) : (
          <div className="space-y-3">
            <p className="text-cyber-muted font-sans text-xs">
              Unlock an encrypted vault to rotate your Master Password and re-wrap your DEK envelope.
            </p>
            <button
              type="button"
              onClick={() => onNavigate('unlock')}
              className="px-4 py-2 rounded-xl bg-cyber-primary hover:bg-cyber-primaryHover active:bg-cyber-accentDeep text-cyber-bg font-bold flex items-center gap-2"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>Unlock Vault to Rotate Password</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Security Audit Log */}
      <div className="p-6 rounded-2xl bg-cyber-card border border-cyber-border space-y-4 text-xs">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-cyber-text uppercase tracking-wider flex items-center gap-2">
            <Activity className="w-4 h-4 text-cyber-accent" />
            <span>Security Audit Trail</span>
          </h2>
          {isUnlocked && (
            <span className="text-[10px] text-cyber-muted">{auditEvents.length} event(s)</span>
          )}
        </div>
        {isUnlocked && activeVault ? (
          auditEvents.length === 0 ? (
            <p className="text-cyber-muted font-sans">No audit events recorded in this session yet.</p>
          ) : (
            <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
              {auditEvents.slice(0, 15).map((ev) => (
                <div
                  key={ev.id}
                  className="p-2.5 rounded-xl bg-cyber-bg border border-cyber-border flex items-start justify-between gap-3"
                >
                  <div className="min-w-0">
                    <span
                      className={`inline-block px-1.5 py-0.5 rounded text-[9px] font-bold mr-2 ${
                        ev.severity === 'CRITICAL'
                          ? 'bg-cyber-danger/20 text-cyber-danger'
                          : ev.severity === 'WARNING'
                          ? 'bg-cyber-warning/20 text-cyber-warning'
                          : 'bg-cyber-primary/20 text-cyber-accentLight'
                      }`}
                    >
                      {ev.category}
                    </span>
                    <span className="text-cyber-text">{ev.description}</span>
                  </div>
                  <span className="text-[10px] text-cyber-muted shrink-0">
                    {new Date(ev.timestamp).toLocaleTimeString()}
                  </span>
                </div>
              ))}
            </div>
          )
        ) : (
          <p className="text-cyber-muted font-sans text-xs">
            Unlock your vault to inspect the local tamper-evident cryptographic audit log.
          </p>
        )}
      </div>

      <div className="p-6 rounded-2xl bg-cyber-card border border-cyber-border space-y-4 text-xs">
        <h2 className="text-sm font-bold text-cyber-text uppercase tracking-wider flex items-center gap-2">
          <Clock className="w-4 h-4 text-cyber-accent" />
          <span>Session Inactivity &amp; Clipboard Settings</span>
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 pt-2">
          <div>
            <label className="block text-cyber-muted mb-2 uppercase">
              Auto-Lock Inactivity Period ({preferences.autoLockMinutes} minutes)
            </label>
            <div className="grid grid-cols-4 gap-2">
              {[5, 10, 15, 30].map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => updatePreferences({ autoLockMinutes: m })}
                  className={`py-2 rounded-lg border text-center transition-colors ${
                    preferences.autoLockMinutes === m
                      ? 'bg-cyber-primary/20 border-cyber-primary text-cyber-accentLight font-bold'
                      : 'bg-cyber-bg border-cyber-borderInput text-cyber-muted hover:text-cyber-text'
                  }`}
                >
                  {m}m
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-cyber-muted mb-2 uppercase">
              Clipboard Clearing Delay ({preferences.clipboardClearSeconds} seconds)
            </label>
            <div className="grid grid-cols-3 gap-2">
              {[15, 30, 60].map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => updatePreferences({ clipboardClearSeconds: s })}
                  className={`py-2 rounded-lg border text-center transition-colors ${
                    preferences.clipboardClearSeconds === s
                      ? 'bg-cyber-primary/20 border-cyber-primary text-cyber-accentLight font-bold'
                      : 'bg-cyber-bg border-cyber-borderInput text-cyber-muted hover:text-cyber-text'
                  }`}
                >
                  {s}s
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="pt-4 border-t border-cyber-border/50">
          <label className="block text-cyber-muted mb-2 uppercase">
            App Shell Accent Color (Scoped to Vault Workspace)
          </label>
          <div className="flex items-center gap-3">
            {ACCENT_PRESETS.map((preset) => (
              <button
                key={preset.hex}
                type="button"
                onClick={() => updatePreferences({ accentColor: preset.hex })}
                className={`w-7 h-7 rounded-full transition-transform ${
                  migrateAccentColor(preferences.accentColor) === preset.hex
                    ? 'scale-110 ring-2 ring-cyber-text'
                    : 'hover:scale-105'
                }`}
                style={{ backgroundColor: preset.hex }}
                title={preset.label}
                aria-label={`Select accent color ${preset.label} (${preset.hex})`}
              />
            ))}
          </div>
        </div>
      </div>

      {/* Cloud Vault Data Deletion & Device Cache Wipe */}
      <div className="p-6 rounded-2xl bg-cyber-card border border-cyber-danger/30 space-y-5 text-xs">
        <div className="flex items-center gap-2 text-cyber-danger">
          <Trash2 className="w-5 h-5" />
          <h2 className="text-sm font-bold text-cyber-text uppercase tracking-wider">
            Data Deletion &amp; Device Hygiene
          </h2>
        </div>

        {cloudActionMsg && (
          <div className="p-3 rounded-xl bg-cyber-bg border border-cyber-border text-cyber-accentLight">
            {cloudActionMsg}
          </div>
        )}

        {cloudUser && (
          <div className="p-4 rounded-xl bg-cyber-bg border border-cyber-border space-y-3">
            <p className="font-bold text-cyber-text">Delete Cloud Vault Data</p>
            <p className="text-cyber-muted font-sans text-xs">
              Deletes your encrypted cloud row (`public.user_vaults`) on Supabase (requires AAL2 verification if 2FA is enabled).
            </p>
            <label className="flex items-center gap-2 text-cyber-muted cursor-pointer">
              <input
                type="checkbox"
                checked={cloudDeleteWipeLocal}
                onChange={(e) => setCloudDeleteWipeLocal(e.target.checked)}
              />
              <span>Also wipe encrypted local vault data on this device</span>
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={cloudDeleteConfirm}
                onChange={(e) => setCloudDeleteConfirm(e.target.value)}
                placeholder='Type "DELETE CLOUD"'
                className="flex-1 px-3 py-2 rounded-xl bg-cyber-card border border-cyber-borderInput text-cyber-text placeholder:text-cyber-faint"
              />
              <button
                type="button"
                disabled={cloudDeleteConfirm !== 'DELETE CLOUD' || aalState.needsAal2}
                onClick={() => void handleDeleteCloudData()}
                className="px-4 py-2 rounded-xl bg-cyber-danger hover:bg-cyber-danger/90 disabled:opacity-45 disabled:cursor-not-allowed text-cyber-bg font-bold"
              >
                Delete Cloud Vault
              </button>
            </div>
          </div>
        )}

        <div className="p-4 rounded-xl bg-cyber-bg border border-cyber-border space-y-3">
          <p className="font-bold text-cyber-text">Wipe Local Encrypted Data on This Device</p>
          <p className="text-cyber-muted font-sans text-xs">
            Clears all local IndexedDB vaults, encrypted offline queues, and sync state on this browser (for shared devices). Cloud data remains untouched.
          </p>
          <div className="flex items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-cyber-danger cursor-pointer">
              <input
                type="checkbox"
                checked={wipeDeviceConfirm}
                onChange={(e) => setWipeDeviceConfirm(e.target.checked)}
              />
              <span>Confirm wiping all local device data</span>
            </label>
            <button
              type="button"
              disabled={!wipeDeviceConfirm}
              onClick={async () => {
                await wipeLocalAccountData();
                setWipeDeviceConfirm(false);
                onNavigate('landing');
              }}
              className="px-4 py-2 rounded-xl bg-cyber-danger/20 hover:bg-cyber-danger/30 disabled:opacity-45 disabled:cursor-not-allowed border border-cyber-danger/40 text-cyber-danger font-bold"
            >
              Wipe Local Device
            </button>
          </div>
        </div>

        {activeVault && (
          <div className="pt-2 border-t border-cyber-border/50 space-y-2">
            <p className="font-bold text-cyber-text">Destroy Current Local Vault Only</p>
            {deleteError && (
              <div className="p-3 rounded-xl bg-cyber-danger/10 border border-cyber-danger/40 text-cyber-danger">
                {deleteError}
              </div>
            )}
            <label className="block text-cyber-muted">
              Type exact vault name <strong className="text-cyber-text">&quot;{activeVault.name}&quot;</strong> to confirm:
            </label>
            <div className="flex gap-3">
              <input
                type="text"
                value={deleteConfirmText}
                onChange={(e) => setDeleteConfirmText(e.target.value)}
                placeholder={activeVault.name}
                className="flex-1 px-3 py-2 rounded-xl bg-cyber-bg border border-cyber-borderInput text-cyber-text text-xs"
              />
              <button
                type="button"
                onClick={handleDeleteVault}
                disabled={deleteConfirmText !== activeVault.name}
                className="px-5 py-2 rounded-xl bg-cyber-danger hover:bg-cyber-danger/90 disabled:opacity-45 disabled:cursor-not-allowed text-cyber-bg font-bold text-xs transition-colors shrink-0"
              >
                Permanently Destroy Vault
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
