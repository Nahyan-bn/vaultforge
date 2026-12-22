import React, { useEffect, useState, useRef } from 'react';
import { VaultForgeLogo } from '../common/VaultForgeLogo';
import { useVaultStore } from '../../store/vaultStore';
import type { LoginCredential } from '../../types/vault';
import {
  Lock,
  Unlock,
  AlertOctagon,
  KeyRound,
  Clock,
  Search,
  ShieldCheck,
  ChevronDown,
  Copy,
  Check,
  Shield,
  Key,
  X,
  Cloud,
  CloudOff,
  RefreshCw,
  AlertTriangle
} from 'lucide-react';

interface NavbarProps {
  onNavigate: (tab: string) => void;
  currentTab: string;
  onOpenCloudAuth?: () => void;
  onOpenConflictModal?: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  onNavigate,
  currentTab,
  onOpenCloudAuth,
  onOpenConflictModal
}) => {
  const {
    activeVault,
    isUnlocked,
    records,
    categories,
    lockVault,
    panicLock,
    autoLockRemainingSeconds,
    cloudUser,
    syncStatus,
    syncError,
    syncWithCloud
  } = useVaultStore();
  const categoryMap = new Map(categories.map((c) => [c.id, c.name]));

  const [secondsLeft, setSecondsLeft] = useState(autoLockRemainingSeconds);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const profileRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setSecondsLeft(autoLockRemainingSeconds);
  }, [autoLockRemainingSeconds]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        if (isUnlocked) {
          setIsSearchOpen((prev) => !prev);
        }
      } else if (e.key === 'Escape') {
        setIsSearchOpen(false);
        setProfileOpen(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isUnlocked]);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) {
        setProfileOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const formatTime = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  const filteredRecords = searchQuery.trim()
    ? records
        .filter((r) => !r.isDeleted)
        .filter((r) => {
          const q = searchQuery.toLowerCase();
          const title = r.title.toLowerCase();
          const cat = ((r.categoryId && categoryMap.get(r.categoryId)) || r.category || '').toLowerCase();
          const user = r.type === 'login' ? (r as LoginCredential).username.toLowerCase() : '';
          const tags = (r.tags || []).join(' ').toLowerCase();
          return title.includes(q) || cat.includes(q) || user.includes(q) || tags.includes(q);
        })
        .slice(0, 8)
    : [];

  const handleCopyUsername = (username: string, id: string) => {
    navigator.clipboard.writeText(username);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const memMb = activeVault?.kdfParams?.memlimit
    ? Math.round(activeVault.kdfParams.memlimit / (1024 * 1024))
    : 64;
  const ops = activeVault?.kdfParams?.opslimit ?? 3;

  return (
    <>
      <header className="sticky top-0 z-30 w-full bg-cyber-bg/90 border-b border-cyber-border backdrop-blur-md select-none">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div
            onClick={() => onNavigate(isUnlocked ? 'vault' : 'landing')}
            className="cursor-pointer flex items-center gap-3 shrink-0"
          >
            <VaultForgeLogo size="md" />
          </div>

          {isUnlocked && (
            <div className="flex-1 max-w-xl mx-2 hidden md:flex items-center gap-3">
              {activeVault && (
                <div
                  onClick={() => onNavigate('vault')}
                  className="cursor-pointer flex items-center gap-2 px-3 py-1.5 rounded-xl bg-cyber-card border border-cyber-border hover:border-cyber-cyan/40 transition-colors shrink-0 text-xs font-mono"
                  title="Active Encrypted Vault"
                >
                  <div
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: activeVault.color || '#D4AF37' }}
                  />
                  <span className="font-semibold text-cyber-text truncate max-w-[120px]">
                    {activeVault.name}
                  </span>
                  <span className="text-cyber-cyan text-[10px] font-bold hidden lg:inline">
                    [Argon2id KDF]
                  </span>
                </div>
              )}

              <button
                onClick={() => setIsSearchOpen(true)}
                className="flex-1 flex items-center justify-between px-3.5 py-1.5 rounded-xl bg-cyber-card/70 hover:bg-cyber-card border border-cyber-borderInput hover:border-cyber-accent text-cyber-muted text-xs font-mono transition-all group"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Search className="w-3.5 h-3.5 text-cyber-muted group-hover:text-cyber-cyan transition-colors" />
                  <span className="truncate group-hover:text-cyber-text transition-colors">
                    Search decrypted vault...
                  </span>
                </div>
                <kbd className="hidden sm:inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-cyber-bg text-[10px] text-cyber-muted font-bold border border-cyber-border">
                  ⌘K
                </kbd>
              </button>
            </div>
          )}

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            {cloudUser ? (
              <button
                type="button"
                onClick={() => {
                  if (syncStatus === 'conflict' || syncStatus === 'deleted_remotely') {
                    onOpenConflictModal?.();
                  } else if (syncStatus === 'mfa_required') {
                    onOpenCloudAuth?.();
                  } else if (isUnlocked) {
                    void syncWithCloud();
                  } else {
                    onNavigate('unlock');
                  }
                }}
                title={syncError || `Cloud sync status: ${syncStatus}`}
                className={`hidden md:flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[10px] font-mono font-bold transition-colors ${
                  syncStatus === 'synced'
                    ? 'bg-cyber-success/10 border-cyber-success/30 text-cyber-success'
                    : syncStatus === 'conflict' || syncStatus === 'deleted_remotely' || syncStatus === 'error'
                    ? 'bg-cyber-danger/15 border-cyber-danger/40 text-cyber-danger'
                    : syncStatus === 'pending' || syncStatus === 'pending, unlock to sync' || syncStatus === 'mfa_required'
                    ? 'bg-cyber-warning/15 border-cyber-warning/40 text-cyber-warning'
                    : 'bg-cyber-card border-cyber-border text-cyber-muted'
                }`}
              >
                {syncStatus === 'conflict' || syncStatus === 'deleted_remotely' || syncStatus === 'error' ? (
                  <AlertTriangle className="w-3 h-3" />
                ) : syncStatus === 'pending' ? (
                  <RefreshCw className="w-3 h-3 animate-spin" />
                ) : (
                  <Cloud className="w-3 h-3" />
                )}
                <span>{syncStatus}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onOpenCloudAuth?.()}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-cyber-card hover:bg-cyber-elevated border border-cyber-cyan/40 text-cyber-cyan text-[10px] font-mono font-bold transition-colors"
                title="Sign in with Google or Email for encrypted cloud sync"
              >
                <CloudOff className="w-3 h-3" />
                <span>Cloud Sign In</span>
              </button>
            )}

            {cloudUser && (
              <button
                type="button"
                onClick={() => onOpenCloudAuth?.()}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-cyber-card hover:bg-cyber-elevated border border-cyber-border text-[10px] font-mono text-cyber-cyan max-w-[140px]"
                title={`Cloud account: ${cloudUser.email || cloudUser.id}`}
              >
                <Cloud className="w-3 h-3 shrink-0" />
                <span className="truncate">{cloudUser.email || 'Cloud Account'}</span>
              </button>
            )}

            {isUnlocked && (
              <div
                className="hidden xl:flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-cyber-success/10 border border-cyber-success/30 text-cyber-success text-[10px] font-mono font-bold tracking-wider"
                title="XChaCha20-Poly1305 AEAD authenticated envelope. Memory sanitized with sodium_memzero."
              >
                <div className="w-1.5 h-1.5 rounded-full bg-cyber-success animate-pulse" />
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>256-BIT ENCRYPTED · ZERO-LEAK</span>
              </div>
            )}

            {isUnlocked ? (
              <>
                <button
                  onClick={() => onNavigate('generator')}
                  className={`p-2 rounded-lg border transition-colors ${
                    currentTab === 'generator'
                      ? 'bg-cyber-primary/20 border-cyber-primary text-cyber-cyan'
                      : 'bg-cyber-card border-cyber-border text-cyber-muted hover:text-cyber-text hover:bg-cyber-elevated'
                  }`}
                  title="Quick Password Generator"
                >
                  <KeyRound className="w-4 h-4" />
                </button>

                <div
                  className={`hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-mono ${
                    secondsLeft < 60
                      ? 'bg-cyber-danger/10 border-cyber-danger/40 text-cyber-danger animate-pulse font-bold'
                      : 'bg-cyber-card border-cyber-border text-cyber-muted'
                  }`}
                  title="Automatic lock timer (resets on user interaction)"
                >
                  <Clock className="w-3.5 h-3.5" />
                  <span>{formatTime(secondsLeft)}</span>
                </div>

                <button
                  onClick={() => lockVault()}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-cyber-card hover:bg-cyber-elevated border border-cyber-borderInput text-cyber-muted hover:text-cyber-text text-xs font-mono transition-colors"
                  title="Lock Vault"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Lock</span>
                </button>

                <button
                  onClick={() => panicLock()}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyber-danger/15 hover:bg-cyber-danger/25 border border-cyber-danger/40 text-cyber-danger font-mono text-xs font-bold transition-all shadow-cyber-sm hover:shadow-[0_0_12px_rgba(255,99,126,0.18)]"
                  title="Panic Lock: Immediate zeroing of key buffers and session wipe (Ctrl+Shift+L)"
                >
                  <AlertOctagon className="w-3.5 h-3.5" />
                  <span>Panic Lock</span>
                </button>

                <div className="relative" ref={profileRef}>
                  <button
                    onClick={() => setProfileOpen(!profileOpen)}
                    className="flex items-center gap-1.5 p-1.5 rounded-lg bg-cyber-card hover:bg-cyber-elevated border border-cyber-borderInput hover:border-cyber-accent transition-colors"
                    title="Vault Menu"
                  >
                    <div className="w-6 h-6 rounded-md bg-gradient-to-br from-cyber-accentLight to-cyber-accent flex items-center justify-center text-cyber-bg text-[11px] font-bold font-mono">
                      {activeVault?.name?.charAt(0) || 'V'}
                    </div>
                    <ChevronDown className="w-3 h-3 text-cyber-muted" />
                  </button>

                  {profileOpen && (
                    <div className="absolute right-0 mt-2 w-64 rounded-2xl bg-cyber-bgSecondary border border-cyber-border shadow-2xl backdrop-blur-xl p-3 space-y-3 z-50 font-mono text-xs">
                      <div className="p-2.5 rounded-xl bg-cyber-bg border border-cyber-border space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] text-cyber-muted uppercase">Vault Session</span>
                          <span className="text-[9px] px-1.5 py-0.2 rounded bg-cyber-primary/20 text-cyber-accentLight border border-cyber-primary/40 font-bold">
                            ACTIVE
                          </span>
                        </div>
                        <div className="font-bold text-cyber-text truncate">
                          {activeVault?.name || 'Encrypted Vault'}
                        </div>
                        <div className="text-[10px] text-cyber-muted truncate">
                          Argon2id (m: {memMb}MB, t: {ops}, p: 1)
                        </div>
                      </div>

                      <div className="space-y-1">
                        <button
                          onClick={() => {
                            setProfileOpen(false);
                            onNavigate('settings');
                          }}
                          className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-cyber-elevated text-cyber-text transition-colors text-left"
                        >
                          <Key className="w-4 h-4 text-cyber-muted" />
                          <span>Vault Settings</span>
                        </button>
                      </div>

                      <div className="pt-2 border-t border-cyber-border flex items-center justify-between">
                        <button
                          onClick={() => {
                            setProfileOpen(false);
                            lockVault();
                          }}
                          className="text-cyber-muted hover:text-cyber-text text-[11px] flex items-center gap-1 transition-colors"
                        >
                          <Lock className="w-3 h-3" />
                          <span>Lock Vault</span>
                        </button>
                        <button
                          onClick={() => {
                            setProfileOpen(false);
                            panicLock();
                          }}
                          className="text-cyber-danger hover:underline text-[11px] font-bold"
                        >
                          Panic Wipe
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="flex items-center gap-2">
                {currentTab !== 'create' && (
                  <button
                    onClick={() => onNavigate('create')}
                    className="hidden sm:flex px-3 py-1.5 rounded-lg bg-cyber-card hover:bg-cyber-elevated border border-cyber-borderInput text-cyber-text text-xs font-mono font-semibold transition-colors items-center gap-1.5"
                  >
                    <span>Create Vault</span>
                  </button>
                )}
                <button
                  onClick={() => onNavigate('unlock')}
                  className="px-3.5 py-1.5 rounded-lg bg-cyber-primary hover:bg-cyber-primaryHover active:bg-cyber-accentDeep text-cyber-bg text-xs font-mono font-bold transition-colors flex items-center gap-1.5 shadow-cyber-sm"
                >
                  <Unlock className="w-3.5 h-3.5" />
                  <span>Unlock Vault</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {isSearchOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center pt-20 px-4">
          <div
            className="fixed inset-0 bg-black/75 backdrop-blur-md"
            onClick={() => setIsSearchOpen(false)}
          />

          <div className="relative z-50 w-full max-w-2xl rounded-2xl bg-cyber-bgSecondary border border-cyber-cyan/40 shadow-2xl backdrop-blur-2xl overflow-hidden font-mono flex flex-col max-h-[540px]">
            <div className="flex items-center gap-3 px-4 py-3.5 border-b border-cyber-border bg-cyber-bg/80">
              <Search className="w-5 h-5 text-cyber-cyan" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search credentials by title, username, category or tag..."
                autoFocus
                className="flex-1 bg-transparent text-sm text-cyber-text focus:outline-none placeholder:text-cyber-faint"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery('')}
                  className="p-1 rounded hover:bg-cyber-card text-cyber-muted"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
              <kbd className="px-2 py-0.5 rounded bg-cyber-card text-[10px] text-cyber-muted border border-cyber-border">
                ESC
              </kbd>
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
              {searchQuery.trim() === '' ? (
                <div className="py-10 text-center space-y-2">
                  <Search className="w-8 h-8 text-cyber-muted/40 mx-auto" />
                  <p className="text-xs text-cyber-muted">Type to search decrypted vault items in real time</p>
                  <div className="flex items-center justify-center gap-2 pt-2 text-[10px] text-cyber-muted">
                    <span className="px-2 py-0.5 rounded bg-cyber-card border border-cyber-border">⌘K to Open</span>
                    <span className="px-2 py-0.5 rounded bg-cyber-card border border-cyber-border">ESC to Close</span>
                  </div>
                </div>
              ) : filteredRecords.length === 0 ? (
                <div className="py-12 text-center text-xs text-cyber-muted">
                  No decrypted credentials match "<span className="text-cyber-cyan">{searchQuery}</span>".
                </div>
              ) : (
                filteredRecords.map((r) => (
                  <div
                    key={r.id}
                    className="p-3 rounded-xl bg-cyber-bg hover:bg-cyber-elevated border border-cyber-border hover:border-cyber-cyan/40 transition-all flex items-center justify-between gap-3 group"
                  >
                    <div
                      onClick={() => {
                        setIsSearchOpen(false);
                        onNavigate('vault');
                      }}
                      className="flex items-center gap-3 min-w-0 cursor-pointer flex-1"
                    >
                      <div className="w-8 h-8 rounded-lg bg-cyber-card border border-cyber-border flex items-center justify-center text-cyber-cyan shrink-0">
                        {r.type === 'login' ? <KeyRound className="w-4 h-4" /> : <Shield className="w-4 h-4" />}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-cyber-text text-xs truncate">{r.title}</span>
                          <span className="text-[9px] px-1.5 py-0.2 rounded bg-cyber-card border border-cyber-border text-cyber-muted">
                            {(r.categoryId && categoryMap.get(r.categoryId)) || r.category || 'Uncategorized'}
                          </span>
                        </div>
                        {r.type === 'login' && (
                          <span className="text-[11px] text-cyber-muted truncate block">
                            {(r as LoginCredential).username}
                          </span>
                        )}
                      </div>
                    </div>

                    {r.type === 'login' && (
                      <button
                        onClick={() => handleCopyUsername((r as LoginCredential).username, r.id)}
                        className="px-2 py-1 rounded bg-cyber-card hover:bg-cyber-elevated border border-cyber-border text-[11px] text-cyber-muted hover:text-cyber-cyan transition-colors flex items-center gap-1 shrink-0"
                        title="Copy Username"
                      >
                        {copiedId === r.id ? (
                          <>
                            <Check className="w-3 h-3 text-cyber-success" />
                            <span className="text-cyber-success">Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            <span>Copy User</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>

            <div className="p-3 border-t border-cyber-border bg-cyber-bg/90 flex items-center justify-between text-xs text-cyber-muted">
              <span className="text-[11px]">
                Showing {filteredRecords.length} matching items
              </span>
              <button
                onClick={() => {
                  setIsSearchOpen(false);
                  onNavigate('vault');
                }}
                className="hover:text-cyber-cyan transition-colors"
              >
                Open Vault View →
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
