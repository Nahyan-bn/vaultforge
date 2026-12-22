import React, { useEffect, useState } from 'react';
import { useVaultStore } from '../store/vaultStore';
import { cryptoBridge } from '../crypto/bridge';
import { evaluatePasswordQuality } from '../utils/securityAnalysis';
import { ephemeralPasswordGuard } from '../utils/passwordSeparation';
import {
  KeyRound,
  Download,
  Copy,
  Check,
  Eye,
  EyeOff,
  ArrowRight,
  CheckCircle2,
  Cpu,
  AlertTriangle
} from 'lucide-react';

interface VaultCreationProps {
  onNavigate: (tab: string) => void;
}

export const VaultCreation: React.FC<VaultCreationProps> = ({ onNavigate }) => {
  const { createVault } = useVaultStore();

  const [step, setStep] = useState(1);
  const [vaultName, setVaultName] = useState('');
  const [vaultColor, setVaultColor] = useState('#D4AF37');

  const [masterPassword, setMasterPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [recoveryKey, setRecoveryKey] = useState('');
  const [recoverySavedConfirmed, setRecoverySavedConfirmed] = useState(false);
  const [copiedRecovery, setCopiedRecovery] = useState(false);

  const [isCreating, setIsCreating] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const passwordQuality = evaluatePasswordQuality(masterPassword);
  const passwordsMatch = masterPassword === confirmPassword && masterPassword.length > 0;

  useEffect(() => {
    return () => {
      ephemeralPasswordGuard.wipe();
    };
  }, []);

  const handleCreateVault = async () => {
    setIsCreating(true);
    setErrorMessage(null);
    try {
      const reusedCloudPassword = await ephemeralPasswordGuard.matchesAndWipe(masterPassword, true);
      if (reusedCloudPassword) {
        setErrorMessage(
          'Your Vault Master Password MUST be different from your Cloud Account password.'
        );
        setIsCreating(false);
        return;
      }

      if (!vaultName.trim()) {
        setErrorMessage('Please enter a vault name.');
        setStep(1);
        setIsCreating(false);
        return;
      }

      const { recoveryKeyHex } = await createVault(
        vaultName.trim(),
        vaultColor,
        masterPassword
      );
      const formatted = recoveryKeyHex.toUpperCase().match(/.{1,4}/g)?.join('-') || recoveryKeyHex;
      setRecoveryKey(formatted);
      setStep(3);
    } catch (e: any) {
      setErrorMessage(e?.message || 'Failed to initialize vault');
    } finally {
      setIsCreating(false);
    }
  };

  const handleCopyRecovery = () => {
    navigator.clipboard.writeText(recoveryKey);
    setCopiedRecovery(true);
    setTimeout(() => setCopiedRecovery(false), 2000);
  };

  const handleDownloadRecovery = () => {
    const content =
      `VAULTFORGE EMERGENCY RECOVERY KEY\n` +
      `====================================\n` +
      `Vault Name: ${vaultName}\n` +
      `Generated: ${new Date().toISOString()}\n` +
      `Recovery Key: ${recoveryKey}\n\n` +
      `IMPORTANT: Store this key securely offline. Losing both your Master Password ` +
      `and this Recovery Key means your encrypted data cannot be recovered.`;

    const blob = new Blob([content], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vaultforge_recovery_key_${Date.now()}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const colors = ['#D4AF37', '#F2D272', '#B8922B', '#A1A9B8', '#22C55E', '#FB923C', '#FF637E'];

  return (
    <div className="max-w-2xl mx-auto py-8">
      <div className="mb-8">
        <div className="flex items-center justify-between text-xs font-mono text-cyber-muted mb-3">
          <span>STEP {step} OF 3</span>
          <span className="text-cyber-cyan font-bold">
            {step === 1 && 'Vault Identity'}
            {step === 2 && 'Master Password'}
            {step === 3 && 'Emergency Recovery Key'}
          </span>
        </div>
        <div className="w-full h-1.5 bg-cyber-card rounded-full overflow-hidden flex">
          {[1, 2, 3].map((s) => (
            <div
              key={s}
              className={`flex-1 h-full transition-all duration-300 ${
                s <= step ? 'bg-cyber-cyan' : 'bg-transparent'
              }`}
            />
          ))}
        </div>
      </div>

      <div className="p-6 sm:p-8 rounded-2xl bg-cyber-card border border-cyber-border shadow-cyber relative">
        {errorMessage && (
          <div className="mb-6 p-4 rounded-xl bg-cyber-danger/10 border border-cyber-danger/40 text-cyber-danger text-xs font-mono">
            {errorMessage}
          </div>
        )}

        {step === 1 && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (vaultName.trim()) setStep(2);
            }}
            className="space-y-6"
          >
            <div>
              <h2 className="text-2xl font-display font-bold text-cyber-text">Name Your Vault</h2>
              <p className="text-xs text-cyber-muted mt-1">
                Choose a label and accent color for your local zero-knowledge vault.
              </p>
            </div>

            <div className="space-y-4">
              <div>
                <label className="block text-xs font-mono text-cyber-muted uppercase tracking-wider mb-2">
                  Vault Name
                </label>
                <input
                  type="text"
                  value={vaultName}
                  onChange={(e) => setVaultName(e.target.value)}
                  placeholder="e.g. Personal, Work, Engineering"
                  className="w-full px-4 py-3 rounded-xl bg-cyber-bg border border-cyber-borderInput focus:border-cyber-accent focus:outline-none text-cyber-text placeholder:text-cyber-faint font-sans text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-mono text-cyber-muted uppercase tracking-wider mb-2">
                  Accent Color
                </label>
                <div className="flex items-center gap-3">
                  {colors.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setVaultColor(c)}
                      className={`w-8 h-8 rounded-full transition-transform ${
                        vaultColor === c ? 'scale-125 ring-2 ring-cyber-text' : 'hover:scale-110'
                      }`}
                      style={{ backgroundColor: c }}
                    />
                  ))}
                </div>
              </div>
            </div>

            <div className="pt-4 flex justify-end">
              <button
                type="submit"
                disabled={!vaultName.trim()}
                className="px-6 py-2.5 rounded-xl bg-cyber-primary hover:bg-cyber-primaryHover active:bg-cyber-accentDeep disabled:opacity-45 disabled:cursor-not-allowed text-cyber-bg font-mono text-xs font-bold transition-all flex items-center gap-2"
              >
                <span>Next: Master Password</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </form>
        )}

        {step === 2 && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!isCreating && passwordsMatch && masterPassword.length >= 8) {
                void handleCreateVault();
              }
            }}
            className="space-y-6"
          >
            <div>
              <h2 className="text-2xl font-display font-bold text-cyber-text">Create Master Password</h2>
              <p className="text-xs text-cyber-muted mt-1">
                Your master password derives your 256-bit Key Encryption Key via <strong className="text-cyber-cyan">Argon2id</strong> inside an isolated Web Worker.
              </p>
            </div>

            <div className="space-y-4">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-xs font-mono text-cyber-muted uppercase tracking-wider">
                    Master Password
                  </label>
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await cryptoBridge.generatePassword(22);
                      setMasterPassword(res.password);
                      setConfirmPassword(res.password);
                    }}
                    className="text-xs font-mono text-cyber-cyan hover:underline flex items-center gap-1"
                  >
                    <KeyRound className="w-3.5 h-3.5" />
                    <span>Generate Strong</span>
                  </button>
                </div>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={masterPassword}
                    onChange={(e) => setMasterPassword(e.target.value)}
                    placeholder="Enter strong master password (min 8 chars)"
                    className="w-full px-4 py-3 rounded-xl bg-cyber-bg border border-cyber-borderInput focus:border-cyber-accent focus:outline-none text-cyber-text placeholder:text-cyber-faint font-mono text-sm pr-11"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-cyber-muted hover:text-cyber-text"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>

                {masterPassword && (
                  <div className="mt-2.5 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] font-mono">
                      <span className="text-cyber-muted">Strength:</span>
                      <span
                        className={`font-bold ${
                          passwordQuality.strength === 'STRONG' || passwordQuality.strength === 'EXCELLENT'
                            ? 'text-cyber-success'
                            : passwordQuality.strength === 'GOOD'
                            ? 'text-cyber-cyan'
                            : 'text-cyber-warning'
                        }`}
                      >
                        {passwordQuality.strength}
                      </span>
                    </div>
                    <div className="w-full h-1 bg-cyber-bg rounded-full overflow-hidden flex gap-1">
                      {[0, 1, 2, 3].map((idx) => (
                        <div
                          key={idx}
                          className={`flex-1 h-full rounded-full transition-all duration-300 ${
                            idx <= passwordQuality.score
                              ? passwordQuality.score >= 3
                                ? 'bg-cyber-success'
                                : passwordQuality.score === 2
                                ? 'bg-cyber-cyan'
                                : 'bg-cyber-warning'
                              : 'bg-cyber-border'
                          }`}
                        />
                      ))}
                    </div>
                    {passwordQuality.reasons.length > 0 && (
                      <p className="text-[10px] text-cyber-muted font-mono">
                        {passwordQuality.reasons[0]}
                      </p>
                    )}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-mono text-cyber-muted uppercase tracking-wider mb-2">
                  Confirm Password
                </label>
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Repeat master password"
                  className="w-full px-4 py-3 rounded-xl bg-cyber-bg border border-cyber-borderInput focus:border-cyber-accent focus:outline-none text-cyber-text placeholder:text-cyber-faint font-mono text-sm"
                />
                {confirmPassword && !passwordsMatch && (
                  <p className="text-[10px] text-cyber-danger font-mono mt-1">
                    Passwords do not match.
                  </p>
                )}
              </div>

              <div className="p-3.5 rounded-xl bg-cyber-warning/10 border border-cyber-warning/30 text-[11px] font-mono text-cyber-warning flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  There is NO password reset or account recovery server. Losing both your Master Password and Emergency Recovery Key means your data cannot be recovered. Never reuse your Cloud Account password here.
                </span>
              </div>
            </div>

            <div className="pt-4 flex justify-between">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="px-4 py-2 rounded-xl border border-cyber-borderInput text-cyber-muted hover:text-cyber-text font-mono text-xs"
              >
                Back
              </button>
              <button
                type="submit"
                disabled={isCreating || !passwordsMatch || masterPassword.length < 8}
                className="px-6 py-2.5 rounded-xl bg-cyber-primary hover:bg-cyber-primaryHover active:bg-cyber-accentDeep disabled:opacity-45 disabled:cursor-not-allowed text-cyber-bg font-mono text-xs font-bold transition-all flex items-center gap-2"
              >
                <Cpu className="w-4 h-4" />
                <span>{isCreating ? 'Creating Vault...' : 'Next: Create Vault & Recovery Key'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </form>
        )}

        {step === 3 && (
          <div className="space-y-6">
            <div>
              <h2 className="text-2xl font-display font-bold text-cyber-text">Save Your Emergency Recovery Key</h2>
              <p className="text-xs text-cyber-muted mt-1">
                Store this 256-bit key safely offline. Losing both your Master Password and Recovery Key means your data cannot be recovered.
              </p>
            </div>

            <div className="p-4 rounded-xl bg-cyber-bg border border-cyber-accent/30 space-y-3 font-mono">
              <div className="flex items-center justify-between text-xs text-cyber-accentLight">
                <span>256-BIT CSPRNG RECOVERY SECRET</span>
                <span className="text-[10px] text-cyber-muted">Displayed Once</span>
              </div>
              <div className="text-center font-bold text-sm sm:text-base text-cyber-text tracking-widest bg-cyber-card/60 p-3 rounded-lg border border-cyber-border select-all break-all">
                {recoveryKey}
              </div>
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleCopyRecovery}
                  className="px-3 py-1.5 rounded-lg bg-cyber-card border border-cyber-borderInput hover:bg-cyber-elevated text-cyber-text text-xs flex items-center gap-1.5 transition-colors"
                >
                  {copiedRecovery ? <Check className="w-3.5 h-3.5 text-cyber-success" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedRecovery ? 'Copied' : 'Copy'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadRecovery}
                  className="px-3 py-1.5 rounded-lg bg-cyber-primary/20 border border-cyber-primary/40 hover:bg-cyber-primary/30 text-cyber-accentLight text-xs flex items-center gap-1.5 transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download .txt</span>
                </button>
              </div>
            </div>

            <label className="flex items-start gap-3 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={recoverySavedConfirmed}
                onChange={(e) => setRecoverySavedConfirmed(e.target.checked)}
                className="mt-1 w-4 h-4 rounded border-cyber-borderInput text-cyber-accent focus:ring-0 bg-cyber-bg"
              />
              <span className="text-xs text-cyber-muted font-sans leading-relaxed">
                I have securely saved or downloaded this Recovery Key. I understand that losing both my Master Password and Recovery Key means my vault data cannot be recovered.
              </span>
            </label>

            <div className="pt-4 flex justify-end">
              <button
                type="button"
                onClick={() => onNavigate('vault')}
                disabled={!recoverySavedConfirmed}
                className="px-6 py-2.5 rounded-xl bg-cyber-accent hover:bg-cyber-accentLight active:bg-cyber-accentDeep disabled:opacity-45 disabled:cursor-not-allowed text-cyber-bg font-mono text-xs font-bold transition-all flex items-center gap-2 shadow-cyber-glow"
              >
                <span>Next: Open Vault</span>
                <CheckCircle2 className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
