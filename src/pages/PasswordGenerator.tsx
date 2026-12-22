import React, { useState, useEffect } from 'react';
import { cryptoBridge } from '../crypto/bridge';
import { useVaultStore } from '../store/vaultStore';
import { calculatePasswordEntropy, evaluatePasswordQuality } from '../utils/securityAnalysis';
import { copySecretWithAutoClear } from '../utils/clipboardManager';
import {
  KeyRound,
  RefreshCw,
  Copy,
  Check,
  Sliders,
  Hash,
  BookOpen,
  Plus,
  Clock
} from 'lucide-react';

interface PasswordGeneratorProps {
  onNavigate: (tab: string) => void;
}

export const PasswordGenerator: React.FC<PasswordGeneratorProps> = ({ onNavigate }) => {
  const { addRecord, isUnlocked, preferences, updatePreferences } = useVaultStore();
  const defaults = preferences.generatorDefaults;

  const [mode, setMode] = useState<'password' | 'passphrase' | 'pin'>('password');
  const [output, setOutput] = useState('');
  const [copied, setCopied] = useState(false);
  const [clipboardTimer, setClipboardTimer] = useState<number | null>(null);

  const [length, setLength] = useState(defaults?.length ?? 24);
  const [useUpper, setUseUpper] = useState(defaults?.uppercase ?? true);
  const [useLower, setUseLower] = useState(defaults?.lowercase ?? true);
  const [useNumbers, setUseNumbers] = useState(defaults?.numbers ?? true);
  const [useSymbols, setUseSymbols] = useState(defaults?.symbols ?? true);
  const [excludeAmbiguous, setExcludeAmbiguous] = useState(defaults?.excludeAmbiguous ?? true);

  const [wordCount, setWordCount] = useState(5);
  const [separator, setSeparator] = useState('-');
  const [capitalize, setCapitalize] = useState(true);
  const [pinLength, setPinLength] = useState(6);

  const [saveTitle, setSaveTitle] = useState('');
  const [saveUsername, setSaveUsername] = useState('');
  const [showSavePanel, setShowSavePanel] = useState(false);

  const generate = async () => {
    if (mode === 'password') {
      const res = await cryptoBridge.generatePassword(length, {
        uppercase: useUpper,
        lowercase: useLower,
        numbers: useNumbers,
        symbols: useSymbols,
        excludeAmbiguous
      });
      setOutput(res.password);
    } else if (mode === 'passphrase') {
      const res = await cryptoBridge.generatePassphrase(wordCount, separator, capitalize);
      setOutput(res.passphrase);
    } else if (mode === 'pin') {
      const res = await cryptoBridge.generatePin(pinLength);
      setOutput(res.pin);
    }
  };

  useEffect(() => {
    void generate();
  }, [mode, length, useUpper, useLower, useNumbers, useSymbols, excludeAmbiguous, wordCount, separator, capitalize, pinLength]);

  const persistGeneratorDefaults = (patch: Partial<NonNullable<typeof defaults>>) => {
    void updatePreferences({
      generatorDefaults: {
        length,
        uppercase: useUpper,
        lowercase: useLower,
        numbers: useNumbers,
        symbols: useSymbols,
        excludeAmbiguous,
        ...patch
      }
    });
  };

  const entropy = calculatePasswordEntropy(output);
  const quality = evaluatePasswordQuality(output);

  const handleCopy = async () => {
    await copySecretWithAutoClear(output, preferences.clipboardClearSeconds, setClipboardTimer);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleSaveToVault = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isUnlocked) {
      onNavigate('unlock');
      return;
    }
    await addRecord({
      type: 'login',
      title: saveTitle.trim() || `Generated Credential (${new Date().toLocaleDateString()})`,
      category: '',
      username: saveUsername.trim(),
      password: output,
      tags: ['Generated', mode],
      isFavorite: false,
      isDeleted: false
    });
    setSaveTitle('');
    setSaveUsername('');
    setShowSavePanel(false);
    onNavigate('vault');
  };

  return (
    <div className="max-w-3xl mx-auto py-6 space-y-8 font-mono">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-display font-bold text-cyber-text flex items-center gap-2">
            <KeyRound className="w-6 h-6 text-cyber-accent" />
            <span>Password Generator</span>
          </h1>
          <p className="text-xs text-cyber-muted mt-1 font-mono">
            Unbiased CSPRNG powered by libsodium <code className="text-cyber-accentLight">randombytes_uniform()</code> + Fisher-Yates shuffle
          </p>
        </div>

        {clipboardTimer !== null && (
          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyber-warning/15 border border-cyber-warning/40 text-cyber-warning text-xs">
            <Clock className="w-3.5 h-3.5" />
            <span>Clearing clipboard in {clipboardTimer}s</span>
          </div>
        )}
      </div>

      <div className="flex items-center gap-2 p-1 rounded-xl bg-cyber-card border border-cyber-borderInput">
        {[
          { id: 'password', label: 'Random Password', icon: Sliders },
          { id: 'passphrase', label: 'Passphrase', icon: BookOpen },
          { id: 'pin', label: 'Numeric PIN', icon: Hash }
        ].map((m) => {
          const Icon = m.icon;
          return (
            <button
              key={m.id}
              type="button"
              onClick={() => setMode(m.id as 'password' | 'passphrase' | 'pin')}
              className={`flex-1 py-2.5 rounded-lg flex items-center justify-center gap-2 text-xs transition-colors ${
                mode === m.id
                  ? 'bg-cyber-primary text-cyber-bg font-bold shadow-cyber-sm'
                  : 'text-cyber-muted hover:text-cyber-text hover:bg-cyber-elevated'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{m.label}</span>
            </button>
          );
        })}
      </div>

      <div className="p-6 rounded-2xl bg-cyber-card border border-cyber-cyan/40 shadow-cyber space-y-4 relative">
        <div className="flex items-center justify-between text-xs text-cyber-muted">
          <span>GENERATED VALUE</span>
          <div className="flex items-center gap-3">
            <span>
              Entropy: <strong className="text-cyber-cyan">{entropy} bits</strong>
            </span>
            <span>
              Strength: <strong className="text-cyber-success">{quality.strength}</strong>
            </span>
          </div>
        </div>

        <div className="p-4 rounded-xl bg-cyber-bg border border-cyber-border flex items-center justify-between gap-4">
          <span className="font-mono text-lg sm:text-2xl text-cyber-text font-bold tracking-wider break-all select-all">
            {output}
          </span>
          <button
            type="button"
            onClick={() => void generate()}
            className="p-2.5 rounded-lg bg-cyber-card border border-cyber-borderInput hover:bg-cyber-elevated text-cyber-accentLight transition-transform active:rotate-180"
            title="Regenerate"
          >
            <RefreshCw className="w-5 h-5" />
          </button>
        </div>

        <div className="flex items-center justify-between gap-3 pt-2">
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="flex-1 py-3 rounded-xl bg-cyber-card hover:bg-cyber-elevated border border-cyber-borderInput text-cyber-text text-xs font-bold transition-colors flex items-center justify-center gap-2"
          >
            {copied ? <Check className="w-4 h-4 text-cyber-success" /> : <Copy className="w-4 h-4" />}
            <span>{copied ? 'Copied to Clipboard' : 'Copy Secret'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (!isUnlocked) {
                onNavigate('unlock');
                return;
              }
              setShowSavePanel((v) => !v);
            }}
            className="flex-1 py-3 rounded-xl bg-cyber-primary hover:bg-cyber-primaryHover active:bg-cyber-accentDeep text-cyber-bg text-xs font-bold transition-colors flex items-center justify-center gap-2 shadow-cyber-sm"
          >
            <Plus className="w-4 h-4" />
            <span>Save to Vault</span>
          </button>
        </div>

        {showSavePanel && isUnlocked && (
          <form onSubmit={handleSaveToVault} className="pt-4 border-t border-cyber-border space-y-3 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                value={saveTitle}
                onChange={(e) => setSaveTitle(e.target.value)}
                placeholder="Item title (e.g. GitHub)"
                required
                className="px-3 py-2 rounded-xl bg-cyber-bg border border-cyber-borderInput text-cyber-text placeholder:text-cyber-faint"
              />
              <input
                type="text"
                value={saveUsername}
                onChange={(e) => setSaveUsername(e.target.value)}
                placeholder="Username / email (optional)"
                className="px-3 py-2 rounded-xl bg-cyber-bg border border-cyber-borderInput text-cyber-text placeholder:text-cyber-faint"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowSavePanel(false)}
                className="px-3 py-1.5 rounded-lg border border-cyber-borderInput text-cyber-muted hover:text-cyber-text"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 rounded-lg bg-cyber-primary hover:bg-cyber-primaryHover active:bg-cyber-accentDeep text-cyber-bg font-bold"
              >
                Encrypt & Save
              </button>
            </div>
          </form>
        )}
      </div>

      <div className="p-6 rounded-2xl bg-cyber-card border border-cyber-border space-y-6">
        <h2 className="text-sm font-bold text-cyber-text uppercase tracking-wider flex items-center gap-2">
          <Sliders className="w-4 h-4 text-cyber-cyan" />
          <span>Generator Parameters</span>
        </h2>

        {mode === 'password' && (
          <div className="space-y-5 text-xs">
            <div>
              <div className="flex justify-between mb-2">
                <span className="text-cyber-muted">Length</span>
                <span className="text-cyber-cyan font-bold">{length} characters</span>
              </div>
              <input
                type="range"
                min={8}
                max={128}
                value={length}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  setLength(next);
                  persistGeneratorDefaults({ length: next });
                }}
                className="w-full accent-cyber-cyan bg-cyber-bg cursor-pointer"
              />
              <div className="flex justify-between text-[10px] text-cyber-muted mt-1">
                <span>8 (Minimum)</span>
                <span>24 (Recommended)</span>
                <span>64</span>
                <span>128</span>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-2">
              {[
                {
                  label: 'Uppercase (A-Z)',
                  val: useUpper,
                  set: (v: boolean) => {
                    setUseUpper(v);
                    persistGeneratorDefaults({ uppercase: v });
                  }
                },
                {
                  label: 'Lowercase (a-z)',
                  val: useLower,
                  set: (v: boolean) => {
                    setUseLower(v);
                    persistGeneratorDefaults({ lowercase: v });
                  }
                },
                {
                  label: 'Numbers (0-9)',
                  val: useNumbers,
                  set: (v: boolean) => {
                    setUseNumbers(v);
                    persistGeneratorDefaults({ numbers: v });
                  }
                },
                {
                  label: 'Symbols (!@#$)',
                  val: useSymbols,
                  set: (v: boolean) => {
                    setUseSymbols(v);
                    persistGeneratorDefaults({ symbols: v });
                  }
                },
                {
                  label: 'Exclude Ambiguous (il1Lo0O)',
                  val: excludeAmbiguous,
                  set: (v: boolean) => {
                    setExcludeAmbiguous(v);
                    persistGeneratorDefaults({ excludeAmbiguous: v });
                  }
                }
              ].map((opt, i) => (
                <label
                  key={i}
                  className="flex items-center gap-2 p-3 rounded-xl bg-cyber-bg border border-cyber-border cursor-pointer select-none"
                >
                  <input
                    type="checkbox"
                    checked={opt.val}
                    onChange={(e) => opt.set(e.target.checked)}
                    className="w-4 h-4 rounded text-cyber-cyan bg-cyber-card border-cyber-border focus:ring-0"
                  />
                  <span className="text-[11px] text-cyber-text">{opt.label}</span>
                </label>
              ))}
            </div>
          </div>
        )}

        {mode === 'passphrase' && (
          <div className="space-y-4 text-xs">
            <div>
              <div className="flex justify-between mb-2">
                <span className="text-cyber-muted">Word Count</span>
                <span className="text-cyber-cyan font-bold">{wordCount} words</span>
              </div>
              <input
                type="range"
                min={3}
                max={10}
                value={wordCount}
                onChange={(e) => setWordCount(Number(e.target.value))}
                className="w-full accent-cyber-cyan bg-cyber-bg cursor-pointer"
              />
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-cyber-muted mb-2">Word Separator</label>
                <input
                  type="text"
                  value={separator}
                  onChange={(e) => setSeparator(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-cyber-bg border border-cyber-borderInput text-cyber-text text-xs"
                />
              </div>

              <div className="flex items-end">
                <label className="flex items-center gap-2 p-2.5 rounded-xl bg-cyber-bg border border-cyber-borderInput w-full cursor-pointer">
                  <input
                    type="checkbox"
                    checked={capitalize}
                    onChange={(e) => setCapitalize(e.target.checked)}
                    className="w-4 h-4 rounded text-cyber-accent bg-cyber-card border-cyber-borderInput focus:ring-0"
                  />
                  <span className="text-[11px]">Capitalize Words</span>
                </label>
              </div>
            </div>
          </div>
        )}

        {mode === 'pin' && (
          <div className="space-y-4 text-xs">
            <div>
              <div className="flex justify-between mb-2">
                <span className="text-cyber-muted">PIN Digits</span>
                <span className="text-cyber-cyan font-bold">{pinLength} digits</span>
              </div>
              <input
                type="range"
                min={4}
                max={12}
                value={pinLength}
                onChange={(e) => setPinLength(Number(e.target.value))}
                className="w-full accent-cyber-cyan bg-cyber-bg cursor-pointer"
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
