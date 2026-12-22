import React, { useState } from 'react';
import { useVaultStore } from '../../store/vaultStore';
import {
  AlertTriangle,
  Cloud,
  GitMerge,
  HardDrive,
  Trash2,
  X,
  CheckCircle2,
  RefreshCw,
  Copy,
  Check
} from 'lucide-react';

interface ConflictResolutionModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const ConflictResolutionModal: React.FC<ConflictResolutionModalProps> = ({
  isOpen,
  onClose
}) => {
  const {
    syncStatus,
    pendingConflictCloudRow,
    resolveDualDataConflict,
    resolveRemoteDeletion
  } = useVaultStore();

  const [selectedAction, setSelectedAction] = useState<'merge' | 'keep_cloud' | 'keep_local'>('merge');
  const [credMode, setCredMode] = useState<'password' | 'recovery'>('password');
  const [cloudSecret, setCloudSecret] = useState('');
  const [localPasswordConfirm, setLocalPasswordConfirm] = useState('');
  const [keepLocalAck, setKeepLocalAck] = useState(false);
  const [wipeAck, setWipeAck] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newRecoveryKey, setNewRecoveryKey] = useState<string | null>(null);
  const [copiedRec, setCopiedRec] = useState(false);
  const [mergeSummary, setMergeSummary] = useState<string | null>(null);

  if (!isOpen) return null;

  const showDualConflict = syncStatus === 'conflict' && Boolean(pendingConflictCloudRow);
  const showRemoteDeleted = syncStatus === 'deleted_remotely';

  if (!showDualConflict && !showRemoteDeleted && !newRecoveryKey && !mergeSummary) {
    return null;
  }

  const handleResolveConflict = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsBusy(true);
    setError(null);
    try {
      if (selectedAction === 'merge') {
        const res = await resolveDualDataConflict('merge', {
          ...(credMode === 'password'
            ? { cloudPassword: cloudSecret }
            : { cloudRecoveryKeyHex: cloudSecret })
        });
        setCloudSecret('');
        setMergeSummary(
          res.conflictCopyCount
            ? `Merged cleanly under your Cloud DEK with ${res.conflictCopyCount} conflict copy item(s) preserved.`
            : 'Merged local and cloud vaults cleanly under your Cloud DEK.'
        );
      } else if (selectedAction === 'keep_cloud') {
        await resolveDualDataConflict('keep_cloud');
        onClose();
      } else if (selectedAction === 'keep_local') {
        const res = await resolveDualDataConflict('keep_local', {
          localPassword: localPasswordConfirm
        });
        setLocalPasswordConfirm('');
        if (res.newRecoveryKeyHex) {
          const formatted =
            res.newRecoveryKeyHex.toUpperCase().match(/.{1,4}/g)?.join('-') ||
            res.newRecoveryKeyHex;
          setNewRecoveryKey(formatted);
        } else {
          onClose();
        }
      }
    } catch (err: any) {
      setError(err?.message || 'Conflict resolution failed.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleRemoteDeleted = async (mode: 'reupload_local' | 'wipe_local') => {
    setIsBusy(true);
    setError(null);
    try {
      await resolveRemoteDeletion(mode);
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Action failed.');
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 font-mono">
      <div className="fixed inset-0 bg-black/80 backdrop-blur-md" onClick={onClose} />

      <div className="relative z-50 w-full max-w-lg rounded-2xl bg-cyber-bgSecondary border border-cyber-warning/40 shadow-2xl p-6 space-y-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-cyber-warning font-display font-bold text-base">
            <AlertTriangle className="w-5 h-5" />
            <span>
              {newRecoveryKey
                ? 'Save Updated Recovery Key'
                : mergeSummary
                ? 'Merge Complete'
                : showRemoteDeleted
                ? 'Cloud Vault Deleted Remotely'
                : 'Separate Local & Cloud Vaults Detected'}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-cyber-muted hover:text-cyber-text hover:bg-cyber-card"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {newRecoveryKey ? (
          <div className="space-y-4 text-xs">
            <p className="text-cyber-muted font-sans leading-relaxed">
              Your local vault replaced the cloud vault. Because `recovery_version` incremented atomically, store this new Emergency Recovery Key offline:
            </p>
            <div className="p-3 rounded-xl bg-cyber-bg border border-cyber-accent/40 text-cyber-text font-bold break-all select-all">
              {newRecoveryKey}
            </div>
            <div className="flex items-center justify-between">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(newRecoveryKey);
                  setCopiedRec(true);
                }}
                className="px-3 py-2 rounded-lg bg-cyber-card border border-cyber-borderInput text-cyber-accentLight flex items-center gap-1.5"
              >
                {copiedRec ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedRec ? 'Copied' : 'Copy Key'}</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2 rounded-xl bg-cyber-primary hover:bg-cyber-primaryHover active:bg-cyber-accentDeep text-cyber-bg font-bold"
              >
                Done
              </button>
            </div>
          </div>
        ) : mergeSummary ? (
          <div className="space-y-4 text-xs">
            <div className="p-4 rounded-xl bg-cyber-success/10 border border-cyber-success/30 text-cyber-success flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5 shrink-0" />
              <span>{mergeSummary}</span>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="px-5 py-2 rounded-xl bg-cyber-primary hover:bg-cyber-primaryHover active:bg-cyber-accentDeep text-cyber-bg font-bold"
              >
                Close
              </button>
            </div>
          </div>
        ) : showRemoteDeleted ? (
          <div className="space-y-4 text-xs">
            <p className="text-cyber-muted font-sans leading-relaxed">
              Your cloud vault row was deleted remotely since your last sync. To prevent silent data loss or unintended resurrection, choose how to proceed:
            </p>

            {error && (
              <div className="p-3 rounded-xl bg-cyber-danger/10 border border-cyber-danger/40 text-cyber-danger">
                {error}
              </div>
            )}

            <div className="space-y-3">
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleRemoteDeleted('reupload_local')}
                className="w-full p-3.5 rounded-xl bg-cyber-primary/15 hover:bg-cyber-primary/25 border border-cyber-primary/40 text-left flex items-center justify-between"
              >
                <div>
                  <p className="text-cyber-text font-bold">Re-upload Local Vault to Cloud</p>
                  <p className="text-[11px] text-cyber-muted font-sans mt-0.5">
                    Creates a fresh cloud revision from your encrypted local vault.
                  </p>
                </div>
                <Cloud className="w-5 h-5 text-cyber-accent shrink-0" />
              </button>

              <div className="p-3.5 rounded-xl bg-cyber-danger/10 border border-cyber-danger/30 space-y-2.5">
                <label className="flex items-center gap-2 text-cyber-danger cursor-pointer">
                  <input
                    type="checkbox"
                    checked={wipeAck}
                    onChange={(e) => setWipeAck(e.target.checked)}
                  />
                  <span>I confirm permanently wiping my local vault cache on this device.</span>
                </label>
                <button
                  type="button"
                  disabled={isBusy || !wipeAck}
                  onClick={() => void handleRemoteDeleted('wipe_local')}
                  className="w-full py-2 rounded-lg bg-cyber-danger hover:bg-cyber-danger/90 disabled:opacity-45 disabled:cursor-not-allowed text-cyber-bg font-bold flex items-center justify-center gap-2"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Wipe Local Vault Data</span>
                </button>
              </div>
            </div>
          </div>
        ) : (
          <form onSubmit={handleResolveConflict} className="space-y-4 text-xs">
            <p className="text-cyber-muted font-sans leading-relaxed">
              This device and your cloud account each hold independent vaults with different Data Encryption Keys. Choose how to resolve this conflict:
            </p>

            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => {
                  setSelectedAction('merge');
                  setError(null);
                }}
                className={`p-2.5 rounded-xl border text-center space-y-1 ${
                  selectedAction === 'merge'
                    ? 'bg-cyber-primary/20 border-cyber-accent text-cyber-accentLight'
                    : 'bg-cyber-card border-cyber-borderInput text-cyber-muted'
                }`}
              >
                <GitMerge className="w-4 h-4 mx-auto" />
                <span className="block font-bold">Merge Both</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectedAction('keep_cloud');
                  setError(null);
                }}
                className={`p-2.5 rounded-xl border text-center space-y-1 ${
                  selectedAction === 'keep_cloud'
                    ? 'bg-cyber-primary/20 border-cyber-accent text-cyber-accentLight'
                    : 'bg-cyber-card border-cyber-borderInput text-cyber-muted'
                }`}
              >
                <Cloud className="w-4 h-4 mx-auto" />
                <span className="block font-bold">Keep Cloud</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectedAction('keep_local');
                  setError(null);
                }}
                className={`p-2.5 rounded-xl border text-center space-y-1 ${
                  selectedAction === 'keep_local'
                    ? 'bg-cyber-warning/20 border-cyber-warning text-cyber-warning'
                    : 'bg-cyber-card border-cyber-borderInput text-cyber-muted'
                }`}
              >
                <HardDrive className="w-4 h-4 mx-auto" />
                <span className="block font-bold">Keep Local</span>
              </button>
            </div>

            {selectedAction === 'merge' && (
              <div className="space-y-3 p-3.5 rounded-xl bg-cyber-card border border-cyber-border">
                <p className="text-[11px] text-cyber-muted font-sans">
                  Unlock the cloud vault first so both vaults decrypt inside the Web Worker and merged items re-seal under your Cloud DEK. Equal-version edits from both devices are kept as Conflict Copies. If you lack cloud credentials, choose <strong>Keep Cloud</strong> or <strong>Keep Local</strong> instead.
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setCredMode('password')}
                    className={`px-3 py-1 rounded-lg border text-[11px] ${
                      credMode === 'password'
                        ? 'border-cyber-accent text-cyber-accentLight bg-cyber-bg'
                        : 'border-cyber-borderInput text-cyber-muted'
                    }`}
                  >
                    Cloud Password
                  </button>
                  <button
                    type="button"
                    onClick={() => setCredMode('recovery')}
                    className={`px-3 py-1 rounded-lg border text-[11px] ${
                      credMode === 'recovery'
                        ? 'border-cyber-warning text-cyber-warning bg-cyber-bg'
                        : 'border-cyber-borderInput text-cyber-muted'
                    }`}
                  >
                    Cloud Recovery Key
                  </button>
                </div>
                <input
                  type={credMode === 'password' ? 'password' : 'text'}
                  value={cloudSecret}
                  onChange={(e) => setCloudSecret(e.target.value)}
                  required
                  placeholder={
                    credMode === 'password'
                      ? 'Enter Cloud Vault Master Password...'
                      : 'Enter Cloud Vault 64-hex Recovery Key...'
                  }
                  className="w-full px-3 py-2 rounded-xl bg-cyber-bg border border-cyber-borderInput text-cyber-text placeholder:text-cyber-faint"
                />
              </div>
            )}

            {selectedAction === 'keep_cloud' && (
              <div className="p-3.5 rounded-xl bg-cyber-card border border-cyber-border text-[11px] text-cyber-muted font-sans">
                Deletes the conflicting local vault cache on this device and prompts you to unlock the existing Cloud Vault.
              </div>
            )}

            {selectedAction === 'keep_local' && (
              <div className="space-y-3 p-3.5 rounded-xl bg-cyber-warning/10 border border-cyber-warning/30">
                <p className="text-[11px] text-cyber-warning font-sans">
                  Overwrites the cloud vault atomically with your local encrypted vault (`envelope_version` and `recovery_version` incremented). Confirm your local Master Password:
                </p>
                <input
                  type="password"
                  value={localPasswordConfirm}
                  onChange={(e) => setLocalPasswordConfirm(e.target.value)}
                  required
                  placeholder="Enter Local Master Password..."
                  className="w-full px-3 py-2 rounded-xl bg-cyber-bg border border-cyber-borderInput text-cyber-text placeholder:text-cyber-faint"
                />
                <label className="flex items-center gap-2 text-cyber-warning cursor-pointer text-[11px]">
                  <input
                    type="checkbox"
                    checked={keepLocalAck}
                    onChange={(e) => setKeepLocalAck(e.target.checked)}
                  />
                  <span>I confirm overwriting remote cloud vault data with this device&apos;s vault.</span>
                </label>
              </div>
            )}

            {error && (
              <div className="p-3 rounded-xl bg-cyber-danger/10 border border-cyber-danger/40 text-cyber-danger">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={
                isBusy ||
                (selectedAction === 'merge' && !cloudSecret) ||
                (selectedAction === 'keep_local' && (!localPasswordConfirm || !keepLocalAck))
              }
              className="w-full py-2.5 rounded-xl bg-cyber-primary hover:bg-cyber-primaryHover active:bg-cyber-accentDeep disabled:opacity-45 disabled:cursor-not-allowed text-cyber-bg font-bold flex items-center justify-center gap-2"
            >
              {isBusy && <RefreshCw className="w-4 h-4 animate-spin" />}
              <span>
                {selectedAction === 'merge'
                  ? 'Decrypt & Merge Vaults'
                  : selectedAction === 'keep_cloud'
                  ? 'Discard Local & Use Cloud Vault'
                  : 'Overwrite Cloud with Local Vault'}
              </span>
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
