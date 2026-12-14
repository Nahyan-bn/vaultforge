import React, { useState } from 'react';
import { useVaultStore } from '../store/vaultStore';
import { storageManager } from '../storage/indexedDb';
import {
  Settings as SettingsIcon,
  Key,
  Clock,
  Trash2,
  AlertTriangle,
  Lock
} from 'lucide-react';

interface SettingsProps {
  onNavigate: (tab: string) => void;
}

export const Settings: React.FC<SettingsProps> = ({ onNavigate }) => {
  const {
    activeVault,
    preferences,
    updatePreferences,
    changeMasterPassword,
    isUnlocked,
    refreshVaults,
    lockVault
  } = useVaultStore();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordStatus, setPasswordStatus] = useState<string | null>(null);
  const [isRotating, setIsRotating] = useState(false);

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
          <h1 className="text-2xl font-display font-bold text-white flex items-center gap-2">
            <SettingsIcon className="w-6 h-6 text-cyber-cyan" />
            <span>Vault Settings</span>
          </h1>
          <p className="text-xs text-cyber-muted mt-0.5">
            Inactivity auto-lock, clipboard sanitization, and master password management
          </p>
        </div>

        {isUnlocked && (
          <button
            type="button"
            onClick={() => {
              lockVault();
              onNavigate('unlock');
            }}
            className="px-4 py-2 rounded-xl bg-cyber-card hover:bg-cyber-elevated border border-cyber-border text-white text-xs font-bold flex items-center gap-2 self-start"
          >
            <Lock className="w-4 h-4 text-cyber-cyan" />
            <span>Lock Vault Now</span>
          </button>
        )}
      </div>

      {isUnlocked && activeVault && (
        <div className="p-6 rounded-2xl bg-cyber-card border border-cyber-border space-y-4 text-xs">
          <h2 className="text-sm font-bold text-white uppercase tracking-wider flex items-center gap-2">
            <Key className="w-4 h-4 text-cyber-violet" />
            <span>Change Master Password</span>
          </h2>
          <p className="text-cyber-muted font-sans text-xs leading-relaxed">
            Derives a fresh Key Encryption Key (KEK) and re-wraps your Data Encryption Key (DEK) atomically. Stored items do not need re-encryption.
          </p>

          <div className="p-3 rounded-xl bg-cyber-warning/10 border border-cyber-warning/30 text-cyber-warning flex items-start gap-2.5 text-[11px]">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              <strong>No Password Recovery:</strong> There is no password reset. Losing both your Master Password and your Emergency Recovery Key means your data cannot be recovered.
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
                className="w-full px-3 py-2 rounded-xl bg-cyber-bg border border-cyber-border text-white text-xs"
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
                  className="w-full px-3 py-2 rounded-xl bg-cyber-bg border border-cyber-border text-white text-xs"
                />
              </div>
              <div>
                <label className="block text-cyber-muted mb-1 uppercase">Confirm New Password</label>
                <input
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                  className="w-full px-3 py-2 rounded-xl bg-cyber-bg border border-cyber-border text-white text-xs"
                />
              </div>
            </div>

            {passwordStatus && (
              <div className="p-3 rounded-xl bg-cyber-bg border border-cyber-border text-cyber-cyan text-xs">
                {passwordStatus}
              </div>
            )}

            <button
              type="submit"
              disabled={isRotating || !currentPassword || !newPassword || !confirmPassword}
              className="px-5 py-2.5 rounded-xl bg-cyber-violet hover:bg-cyber-violet/90 disabled:opacity-50 text-white font-bold text-xs transition-colors"
            >
              {isRotating ? 'Verifying & Rotating Key...' : 'Update Master Password'}
            </button>
          </form>
        </div>
      )}

      <div className="p-6 rounded-2xl bg-cyber-card border border-cyber-border space-y-4 text-xs">
        <h2 className="text-sm font-bold text-white uppercase tracking-wider flex items-center gap-2">
          <Clock className="w-4 h-4 text-cyber-cyan" />
          <span>Session Inactivity & Clipboard Settings</span>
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
                      ? 'bg-cyber-primary/20 border-cyber-primary text-cyber-cyan font-bold'
                      : 'bg-cyber-bg border-cyber-border text-cyber-muted hover:text-white'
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
                      ? 'bg-cyber-primary/20 border-cyber-primary text-cyber-cyan font-bold'
                      : 'bg-cyber-bg border-cyber-border text-cyber-muted hover:text-white'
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
            {['#22E3FF', '#2F6BFF', '#8B5CF6', '#22C55E', '#F59E0B'].map((color) => (
              <button
                key={color}
                type="button"
                onClick={() => updatePreferences({ accentColor: color })}
                className={`w-7 h-7 rounded-full transition-transform ${
                  (preferences.accentColor || '#22E3FF') === color
                    ? 'scale-110 ring-2 ring-white'
                    : 'hover:scale-105'
                }`}
                style={{ backgroundColor: color }}
                aria-label={`Select accent color ${color}`}
              />
            ))}
          </div>
        </div>
      </div>

      {activeVault && (
        <div className="p-6 rounded-2xl bg-cyber-card border border-cyber-danger/30 space-y-4 text-xs">
          <div className="flex items-center gap-2 text-cyber-danger">
            <Trash2 className="w-5 h-5" />
            <h2 className="text-sm font-bold text-white uppercase tracking-wider">
              Permanent Vault Deletion
            </h2>
          </div>
          <p className="text-cyber-muted font-sans text-xs leading-relaxed">
            Permanently destroys this vault, all its encrypted records, and its audit history from local IndexedDB storage. This action cannot be reversed.
          </p>

          {deleteError && (
            <div className="p-3 rounded-xl bg-cyber-danger/10 border border-cyber-danger/40 text-cyber-danger">
              {deleteError}
            </div>
          )}

          <div className="space-y-2">
            <label className="block text-cyber-muted">
              Type exact vault name <strong className="text-white">"{activeVault.name}"</strong> to confirm:
            </label>
            <div className="flex gap-3">
              <input
                type="text"
                value={deleteConfirmText}
                onChange={(e) => setDeleteConfirmText(e.target.value)}
                placeholder={activeVault.name}
                className="flex-1 px-3 py-2 rounded-xl bg-cyber-bg border border-cyber-border text-white text-xs"
              />
              <button
                type="button"
                onClick={handleDeleteVault}
                disabled={deleteConfirmText !== activeVault.name}
                className="px-5 py-2 rounded-xl bg-cyber-danger hover:bg-cyber-danger/90 disabled:opacity-40 text-white font-bold text-xs transition-colors shrink-0"
              >
                Permanently Destroy Vault
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
