import React, { useState } from 'react';
import { useVaultStore } from '../store/vaultStore';
import {
  BACKUP_MAX_FILE_BYTES,
  buildPlaintextCsv,
  parseAndValidateBackupInput
} from '../crypto/backupValidation';
import type { BackupPackage } from '../crypto/types';
import {
  Download,
  Upload,
  Shield,
  AlertTriangle,
  FileText,
  CheckCircle2,
  Key,
  LifeBuoy
} from 'lucide-react';

export const BackupRestore: React.FC = () => {
  const { activeVault, records, categories, exportBackupPackage, importBackup } = useVaultStore();

  const [parsedBackup, setParsedBackup] = useState<BackupPackage | null>(null);
  const [importAuthMode, setImportAuthMode] = useState<'password' | 'recovery'>('password');
  const [backupPassword, setBackupPassword] = useState('');
  const [backupRecoveryKey, setBackupRecoveryKey] = useState('');
  const [isImporting, setIsImporting] = useState(false);
  const [importStatus, setImportStatus] = useState<{ type: 'info' | 'success' | 'error'; msg: string } | null>(null);

  const [csvWarningConfirmed, setCsvWarningConfirmed] = useState(false);

  const handleExportEncryptedBackup = async () => {
    if (!activeVault) return;

    const backupPackage = await exportBackupPackage();
    const jsonStr = JSON.stringify(backupPackage, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeVault.name.toLowerCase().replace(/\s+/g, '_')}_backup_${Date.now()}.vfvault`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > BACKUP_MAX_FILE_BYTES) {
      setParsedBackup(null);
      setImportStatus({
        type: 'error',
        msg: 'Backup file exceeds the maximum allowed size limit.'
      });
      return;
    }

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const rawText = typeof event.target?.result === 'string' ? event.target.result : '';
        const parsed = parseAndValidateBackupInput(rawText);
        setParsedBackup(parsed);
        setImportStatus({
          type: 'info',
          msg: `Loaded "${parsed.vaultMeta.name}" (${parsed.encryptedRecords.length} encrypted rows). Enter the backup Master Password or Recovery Key to decrypt and re-seal into your active vault.`
        });
      } catch (err: any) {
        setParsedBackup(null);
        setImportStatus({
          type: 'error',
          msg: err?.message || 'Backup file is invalid or corrupted. No vault data was modified.'
        });
      }
    };
    reader.onerror = () => {
      setParsedBackup(null);
      setImportStatus({ type: 'error', msg: 'Unable to read the selected backup file.' });
    };
    reader.readAsText(file);
  };

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!parsedBackup || !activeVault) return;

    setIsImporting(true);
    try {
      const res = await importBackup(parsedBackup, {
        password: importAuthMode === 'password' ? backupPassword : undefined,
        recoveryKeyHex: importAuthMode === 'recovery' ? backupRecoveryKey : undefined
      });
      setImportStatus({
        type: 'success',
        msg: `Import complete: ${res.imported} imported, ${res.skipped} skipped, ${res.invalid} invalid.`
      });
      setBackupPassword('');
      setBackupRecoveryKey('');
      setParsedBackup(null);
    } catch (err: any) {
      setImportStatus({
        type: 'error',
        msg: err?.message || 'Backup decryption failed. No vault data was modified.'
      });
    } finally {
      setIsImporting(false);
    }
  };

  const handleExportPlaintextCsv = () => {
    if (!csvWarningConfirmed) return;

    const csv = buildPlaintextCsv(records, categories);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vaultforge_plaintext_${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-8 font-mono">
      <div>
        <h1 className="text-2xl font-display font-bold text-cyber-text flex items-center gap-2">
          <Download className="w-6 h-6 text-cyber-accent" />
          <span>Backup & Encrypted Import</span>
        </h1>
        <p className="text-xs text-cyber-muted mt-0.5">
          Zero-knowledge `.vfvault` packages • Decrypted and re-sealed atomically inside the isolated worker
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="p-6 rounded-2xl bg-cyber-card border border-cyber-border space-y-4 flex flex-col justify-between">
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-cyber-accent">
              <Shield className="w-5 h-5" />
              <h2 className="text-base font-display font-bold text-cyber-text">
                Export Encrypted .vfvault Package
              </h2>
            </div>
            <p className="text-xs text-cyber-muted font-sans leading-relaxed">
              Produces a cryptographically sealed `.vfvault` archive containing your vault metadata, encrypted categories, and all encrypted items.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void handleExportEncryptedBackup()}
            className="w-full py-3 rounded-xl bg-cyber-primary hover:bg-cyber-primaryHover active:bg-cyber-accentDeep text-cyber-bg text-xs font-bold transition-all flex items-center justify-center gap-2 shadow-cyber-sm"
          >
            <Download className="w-4 h-4" />
            <span>Download Encrypted .vfvault</span>
          </button>
        </div>

        <div className="p-6 rounded-2xl bg-cyber-card border border-cyber-border space-y-4">
          <div className="space-y-3">
            <div className="flex items-center gap-2 text-cyber-accentLight">
              <Upload className="w-5 h-5" />
              <h2 className="text-base font-display font-bold text-cyber-text">
                Import Encrypted .vfvault Backup
              </h2>
            </div>
            <p className="text-xs text-cyber-muted font-sans leading-relaxed">
              Select a `.vfvault` backup (v1.0 or v1.1). All items are verified, decrypted, and re-sealed with fresh nonces under your current vault key.
            </p>

            <input
              type="file"
              accept=".vfvault,.json"
              onChange={handleFileSelect}
              className="block w-full text-xs text-cyber-muted file:mr-4 file:py-2 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-mono file:bg-cyber-bg file:text-cyber-cyan hover:file:bg-cyber-elevated cursor-pointer"
            />
          </div>

          {parsedBackup && (
            <form onSubmit={handleImportSubmit} className="space-y-3 pt-2 border-t border-cyber-border/60 text-xs">
              <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-cyber-bg border border-cyber-borderInput">
                <button
                  type="button"
                  onClick={() => setImportAuthMode('password')}
                  className={`py-1.5 rounded-lg font-bold flex items-center justify-center gap-1.5 ${
                    importAuthMode === 'password'
                      ? 'bg-cyber-card text-cyber-accentLight'
                      : 'text-cyber-muted hover:text-cyber-text'
                  }`}
                >
                  <Key className="w-3.5 h-3.5" />
                  <span>Backup Password</span>
                </button>
                <button
                  type="button"
                  onClick={() => setImportAuthMode('recovery')}
                  className={`py-1.5 rounded-lg font-bold flex items-center justify-center gap-1.5 ${
                    importAuthMode === 'recovery'
                      ? 'bg-cyber-card text-cyber-warning'
                      : 'text-cyber-muted hover:text-cyber-text'
                  }`}
                >
                  <LifeBuoy className="w-3.5 h-3.5" />
                  <span>Recovery Key</span>
                </button>
              </div>

              {importAuthMode === 'password' ? (
                <input
                  type="password"
                  value={backupPassword}
                  onChange={(e) => setBackupPassword(e.target.value)}
                  placeholder="Enter backup Master Password..."
                  required
                  className="w-full px-3 py-2 rounded-xl bg-cyber-bg border border-cyber-borderInput text-cyber-text placeholder:text-cyber-faint text-xs"
                />
              ) : (
                <textarea
                  value={backupRecoveryKey}
                  onChange={(e) => setBackupRecoveryKey(e.target.value)}
                  placeholder="Paste backup 256-bit Recovery Key..."
                  rows={2}
                  required
                  className="w-full px-3 py-2 rounded-xl bg-cyber-bg border border-cyber-borderInput text-cyber-text placeholder:text-cyber-faint text-xs resize-none"
                />
              )}

              <button
                type="submit"
                disabled={isImporting}
                className="w-full py-2.5 rounded-xl bg-cyber-accentLight hover:bg-cyber-accent active:bg-cyber-accentDeep disabled:opacity-45 disabled:cursor-not-allowed text-cyber-bg font-bold text-xs flex items-center justify-center gap-2"
              >
                <Upload className="w-4 h-4" />
                <span>{isImporting ? 'Decrypting & Re-Sealing...' : 'Decrypt & Import Items'}</span>
              </button>
            </form>
          )}

          {importStatus && (
            <div
              className={`p-3 rounded-xl border text-xs flex items-start gap-2 ${
                importStatus.type === 'error'
                  ? 'bg-cyber-danger/10 border-cyber-danger/40 text-cyber-danger'
                  : importStatus.type === 'success'
                  ? 'bg-cyber-success/10 border-cyber-success/40 text-cyber-success'
                  : 'bg-cyber-bg border-cyber-border text-cyber-cyan'
              }`}
            >
              {importStatus.type === 'success' && <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />}
              {importStatus.type === 'error' && <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />}
              <span>{importStatus.msg}</span>
            </div>
          )}
        </div>
      </div>

      <div className="p-6 rounded-2xl bg-cyber-card border border-cyber-danger/30 space-y-4 text-xs">
        <div className="flex items-center gap-2 text-cyber-danger">
          <AlertTriangle className="w-5 h-5" />
          <h2 className="font-display font-bold text-base text-cyber-text">
            Unencrypted Plaintext CSV Export (Security Risk)
          </h2>
        </div>
        <p className="text-cyber-muted font-sans leading-relaxed">
          Exporting credentials in plaintext removes all cryptographic protections. Any process or file reader with disk access can read your passwords.
        </p>

        <label className="flex items-center gap-3 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={csvWarningConfirmed}
            onChange={(e) => setCsvWarningConfirmed(e.target.checked)}
            className="w-4 h-4 rounded text-cyber-danger bg-cyber-bg border-cyber-borderInput focus:ring-0"
          />
          <span className="text-cyber-text text-xs font-sans">
            I understand that exporting plaintext CSV removes all encryption.
          </span>
        </label>

        <button
          type="button"
          onClick={handleExportPlaintextCsv}
          disabled={!csvWarningConfirmed}
          className="px-5 py-2.5 rounded-xl bg-cyber-danger/20 hover:bg-cyber-danger disabled:opacity-45 disabled:cursor-not-allowed text-cyber-danger hover:text-cyber-bg border border-cyber-danger/40 text-xs font-bold transition-all flex items-center gap-2"
        >
          <FileText className="w-4 h-4" />
          <span>Export Plaintext CSV</span>
        </button>
      </div>
    </div>
  );
};
