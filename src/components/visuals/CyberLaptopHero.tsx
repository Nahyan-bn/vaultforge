import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Shield,
  Lock,
  Unlock,
  Key,
  EyeOff,
  Eye,
  Sparkles,
  ArrowRight,
  ArrowLeft,
  RefreshCw,
  AlertTriangle
} from 'lucide-react';
import { useVaultStore } from '../../store/vaultStore';
import { getMissingSupabaseEnvVars, isSupabaseConfigured } from '../../lib/supabase';
import type { AuthMethodType } from '../../types/auth';

interface CyberLaptopHeroProps {
  isEnteringLogin: boolean;
  onCloseLogin: () => void;
  onLoginSuccess: () => void;
  onOpenLogin: () => void;
}

export const CyberLaptopHero: React.FC<CyberLaptopHeroProps> = ({
  isEnteringLogin,
  onCloseLogin,
  onLoginSuccess,
  onOpenLogin
}) => {
  const {
    availableVaults,
    unlockVault,
    unlockWithRecoveryKey,
    refreshVaults,
    requestUiTab,
    requestCloudAuthModal,
    signInWithGoogle,
    cloudUser
  } = useVaultStore();
  const supabaseConfigured = isSupabaseConfigured();
  const missingVars = getMissingSupabaseEnvVars();

  // Mouse 3D tilt coordinates
  const [tilt, setTilt] = useState({ rotateX: 11, rotateY: -15 });
  const containerRef = useRef<HTMLDivElement | null>(null);

  // Authentication State inside Laptop Screen
  const [selectedVaultId, setSelectedVaultId] = useState('');
  const [activeAuthTab, setActiveAuthTab] = useState<AuthMethodType>('password');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [recoveryInput, setRecoveryInput] = useState('');
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    refreshVaults();
  }, [refreshVaults]);

  useEffect(() => {
    if (availableVaults.length > 0 && !selectedVaultId) {
      setSelectedVaultId(availableVaults[0].id);
    }
  }, [availableVaults, selectedVaultId]);

  useEffect(() => {
    if (isEnteringLogin) {
      setTilt({ rotateX: 0, rotateY: 0 });
      return;
    }

    const handleMouseMove = (e: MouseEvent) => {
      const { innerWidth, innerHeight } = window;
      const x = (e.clientX / innerWidth - 0.5) * 2;
      const y = (e.clientY / innerHeight - 0.5) * 2;

      setTilt({
        rotateX: 10 - y * 8,
        rotateY: -13 + x * 11
      });
    };

    window.addEventListener('mousemove', handleMouseMove, { passive: true });
    return () => window.removeEventListener('mousemove', handleMouseMove);
  }, [isEnteringLogin]);

  const handlePasswordUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password || isUnlocking || !selectedVaultId) return;
    setIsUnlocking(true);
    setAuthError(null);
    try {
      const ok = await unlockVault(selectedVaultId, password);
      if (ok) {
        onLoginSuccess();
      } else {
        setAuthError('Master password incorrect or corrupted envelope.');
      }
    } catch (err: any) {
      setAuthError(err?.message || 'Authentication error');
    } finally {
      setIsUnlocking(false);
    }
  };

  const handleRecoveryUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!recoveryInput || isUnlocking || !selectedVaultId) return;
    setIsUnlocking(true);
    setAuthError(null);
    try {
      const clean = recoveryInput.replace(/[- ]/g, '').toLowerCase();
      const ok = await unlockWithRecoveryKey(selectedVaultId, clean);
      if (ok) {
        onLoginSuccess();
      } else {
        setAuthError('Invalid emergency recovery key.');
      }
    } catch (err: any) {
      setAuthError(err?.message || 'Recovery unwrap failed');
    } finally {
      setIsUnlocking(false);
    }
  };

  return (
    <div
      ref={containerRef}
      className={`relative w-full transition-all duration-700 flex items-center justify-center ${
        isEnteringLogin
          ? 'fixed inset-0 z-50 bg-[#140b1e]/95 backdrop-blur-xl p-4 sm:p-8'
          : 'h-[470px] sm:h-[520px] lg:h-[560px]'
      }`}
      style={{ perspective: isEnteringLogin ? 1800 : 1300 }}
    >
      {/* Ambient Orchid/Violet Glow Behind Laptop */}
      <div
        className={`absolute rounded-full pointer-events-none transition-all duration-1000 ${
          isEnteringLogin
            ? 'w-[850px] h-[850px] bg-gradient-to-tr from-[#8a5cf5]/25 via-[#c06cff]/20 to-[#b99aff]/25 blur-3xl opacity-85'
            : 'w-[500px] h-[340px] bg-gradient-to-tr from-[#140b1e]/45 via-[#8a5cf5]/30 to-[#f3ebff]/20 blur-3xl opacity-75'
        }`}
      />

      {/* FLOATING LIVE CRYPTO STATUS CARDS (Hero View Only) */}
      <AnimatePresence>
        {!isEnteringLogin && (
          <>
            <motion.div
              initial={{ opacity: 0, x: -30, y: 20 }}
              animate={{ opacity: 1, x: 0, y: [0, -10, 0] }}
              exit={{ opacity: 0, scale: 0.85, x: -50 }}
              transition={{
                y: { repeat: Infinity, duration: 4.5, ease: 'easeInOut' },
                duration: 0.6
              }}
              className="hidden sm:block absolute left-2 lg:left-4 top-10 sm:top-14 z-20 p-3.5 rounded-2xl bg-[#140b1e]/95 backdrop-blur-md border-2 border-[#c06cff]/45 shadow-[0_14px_30px_rgba(20,11,30,0.45)] max-w-[230px] font-mono pointer-events-none"
            >
              <div className="flex items-center justify-between border-b border-[#3e2663] pb-2 mb-2">
                <span className="text-[10px] text-[#c9a9ff] font-medium tracking-wider uppercase flex items-center gap-1.5">
                  <Lock className="w-3 h-3 text-[#c06cff]" />
                  <span>Sealed Record</span>
                </span>
                <span className="w-2 h-2 rounded-full bg-cyber-success shadow-[0_0_6px_#22C55E]" />
              </div>
              <div className="space-y-1.5">
                <div className="text-xs font-bold text-[#f3ebff]">256-Bit Vault DEK</div>
                <div className="text-[11px] text-[#c06cff] tracking-widest">••••••••••••••••</div>
                <div className="text-[9px] text-[#c9a9ff] truncate font-mono bg-[#1c0f2b] px-2 py-1 rounded border border-[#3e2663]">
                  XChaCha20 • 192-bit nonce
                </div>
              </div>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, x: 30, y: -20 }}
              animate={{ opacity: 1, x: 0, y: [0, 12, 0] }}
              exit={{ opacity: 0, scale: 0.85, x: 50 }}
              transition={{
                y: { repeat: Infinity, duration: 5.2, ease: 'easeInOut' },
                duration: 0.6
              }}
              className="hidden sm:block absolute right-2 lg:right-4 top-6 sm:top-10 z-20 p-4 rounded-2xl bg-[#140b1e]/95 backdrop-blur-md border-2 border-[#b99aff]/45 shadow-[0_14px_30px_rgba(20,11,30,0.45)] font-mono pointer-events-none text-center"
            >
              <div className="relative w-12 h-12 mx-auto mb-2 flex items-center justify-center">
                <div
                  className="absolute inset-0 rounded-full border border-dashed border-[#c06cff]/65 animate-spin"
                  style={{ animationDuration: '9s' }}
                />
                <Key className="w-6 h-6 text-[#b99aff] animate-pulse" />
              </div>
              <div className="text-[10px] font-bold text-[#f3ebff] uppercase tracking-wider">
                Argon2id13 KDF
              </div>
              <div className="text-[9px] text-[#c06cff] mt-0.5">Worker Key Wrap</div>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 30 }}
              animate={{ opacity: 1, y: [0, -8, 0] }}
              exit={{ opacity: 0, scale: 0.85, y: 40 }}
              transition={{
                y: { repeat: Infinity, duration: 4.8, ease: 'easeInOut', delay: 0.5 },
                duration: 0.6
              }}
              className="hidden sm:flex absolute right-4 lg:right-10 bottom-6 sm:bottom-10 z-20 px-3.5 py-2.5 rounded-xl bg-[#140b1e]/95 backdrop-blur-md border-2 border-[#8a5cf5]/50 shadow-[0_12px_26px_rgba(20,11,30,0.45)] font-mono text-[10px] items-center gap-2.5 pointer-events-none"
            >
              <Shield className="w-4 h-4 text-[#c06cff] shrink-0 animate-pulse" />
              <div>
                <div className="font-bold text-[#f3ebff]">TOTP AAL2 + FORCE RLS</div>
                <div className="text-[9px] text-[#c9a9ff]">Zero Server Plaintext</div>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* 3D HOVERING LAPTOP CONTAINER */}
      <motion.div
        role={!isEnteringLogin ? 'button' : undefined}
        tabIndex={!isEnteringLogin ? 0 : undefined}
        aria-label={!isEnteringLogin ? 'Click Laptop to Enter Encrypted Vault' : undefined}
        data-reticle={!isEnteringLogin ? 'true' : undefined}
        animate={{
          rotateX: isEnteringLogin ? 0 : tilt.rotateX,
          rotateY: isEnteringLogin ? 0 : tilt.rotateY,
          scale: isEnteringLogin ? 1 : 0.96,
          z: isEnteringLogin ? 80 : 0
        }}
        whileHover={!isEnteringLogin ? { y: -6, scale: 0.985 } : undefined}
        transition={{
          type: 'spring',
          stiffness: isEnteringLogin ? 75 : 95,
          damping: isEnteringLogin ? 18 : 20
        }}
        className={`relative transition-all duration-500 will-change-transform ${
          isEnteringLogin
            ? 'w-full max-w-2xl h-[560px] sm:h-[600px] z-50'
            : 'w-[94%] max-w-[600px] sm:max-w-[680px] cursor-pointer group focus:outline-none focus-visible:ring-2 focus-visible:ring-[#f3ebff]'
        }`}
        onClick={() => {
          if (!isEnteringLogin) onOpenLogin();
        }}
        onKeyDown={(e) => {
          if (!isEnteringLogin && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            onOpenLogin();
          }
        }}
      >
        <div
          className={`relative rounded-t-2xl sm:rounded-t-3xl border-2 transition-all duration-500 overflow-hidden ${
            isEnteringLogin
              ? 'rounded-b-2xl sm:rounded-b-3xl border-[#c06cff]/65 shadow-[0_0_65px_rgba(192,108,255,0.28)] h-full bg-[#140b1e]'
              : 'border-[#140b1e] group-hover:border-[#f3ebff]/80 shadow-[0_30px_60px_-15px_rgba(20,11,30,0.65),10px_12px_0_rgba(20,11,30,0.25)] bg-[#140b1e] h-[320px] sm:h-[375px]'
          }`}
        >
          {/* Laptop Top Bezel */}
          <div className="h-7 bg-[#0d0714] border-b border-[#3e2663] px-4 flex items-center justify-between select-none">
            <div className="flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-cyber-danger/80" />
              <span className="w-2.5 h-2.5 rounded-full bg-cyber-warning/80" />
              <span className="w-2.5 h-2.5 rounded-full bg-cyber-success/80" />
            </div>

            <div className="flex items-center gap-2">
              <div className="w-2 h-2 rounded-full bg-[#1c0f2b] border border-[#c06cff]/50 flex items-center justify-center">
                <div className="w-0.5 h-0.5 rounded-full bg-[#c06cff] animate-pulse" />
              </div>
              <span className="text-[9px] font-mono font-medium text-[#c9a9ff] tracking-widest uppercase hidden sm:inline">
                VAULTFORGE STATION v2.0
              </span>
            </div>

            {isEnteringLogin ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onCloseLogin();
                }}
                className="text-[10px] font-mono text-[#c06cff] hover:text-[#f3ebff] flex items-center gap-1 bg-[#241438] px-2.5 py-0.5 rounded-full border border-[#c06cff]/35 hover:border-[#f3ebff] transition-all"
              >
                <ArrowLeft className="w-3 h-3" />
                <span>Back to Home</span>
              </button>
            ) : (
              <div className="text-[10px] font-mono text-[#c06cff] font-bold flex items-center gap-1">
                <Sparkles className="w-3 h-3 text-[#c06cff]" />
                <span>ZERO-KNOWLEDGE</span>
              </div>
            )}
          </div>

          {/* Laser Scan Sweep on Entry */}
          {isEnteringLogin && (
            <motion.div
              initial={{ top: '0%' }}
              animate={{ top: ['0%', '100%'] }}
              transition={{ duration: 1.15, ease: 'easeInOut' }}
              className="absolute inset-x-0 h-1 bg-gradient-to-r from-transparent via-[#c06cff] to-transparent shadow-[0_0_20px_#c06cff] pointer-events-none z-30"
            />
          )}

          {/* HERO LAPTOP DISPLAY (Before Click) */}
          {!isEnteringLogin && (
            <div className="p-4 sm:p-6 h-[calc(100%-28px)] flex flex-col justify-between font-mono select-none relative overflow-hidden bg-gradient-to-b from-[#1c0f2b] via-[#140b1e] to-[#0e0716]">
              <div
                className="absolute inset-0 opacity-20 pointer-events-none"
                style={{
                  backgroundImage: 'radial-gradient(#c06cff 1px, transparent 1px)',
                  backgroundSize: '16px 16px'
                }}
              />

              <div className="flex items-center justify-between text-[11px] border-b border-[#3e2663] pb-2 relative z-10">
                <div className="flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-[#c06cff] animate-ping" />
                  <span className="text-[#f3ebff] font-bold tracking-wider">
                    WEB WORKER CRYPTO ENGINE
                  </span>
                </div>
                <span className="text-[#b99aff] text-[10px] bg-[#8a5cf5]/20 px-2 py-0.5 rounded border border-[#c06cff]/35">
                  XCHACHA20-POLY1305
                </span>
              </div>

              <div className="space-y-2 relative z-10 py-1">
                <div className="grid grid-cols-2 gap-2.5 text-[10px]">
                  <div className="p-2.5 rounded-xl bg-[#140b1e]/90 border border-[#3e2663]">
                    <span className="text-[#c9a9ff] block">Argon2id13 KDF Floor:</span>
                    <span className="text-[#c06cff] font-bold">19–64 MiB • Calibrated</span>
                  </div>
                  <div className="p-2.5 rounded-xl bg-[#140b1e]/90 border border-[#3e2663]">
                    <span className="text-[#c9a9ff] block">Session DEK State:</span>
                    <span className="text-cyber-success font-bold">WORKER ISOLATED • MEMZERO</span>
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-[#140b1e]/95 border border-[#8a5cf5]/40 space-y-2">
                  <div className="flex justify-between text-[10px]">
                    <span className="text-[#c9a9ff]">VERIFIED PIPELINE:</span>
                    <span className="text-[#b99aff] font-bold">INDEXEDDB + CLOUD CAS</span>
                  </div>
                  <div className="flex items-center gap-1.5 overflow-hidden">
                    {['ARGON2ID', 'DEK_WRAP', 'POLY1305', 'IDB_LOCK', 'AAL2_CAS'].map((block, idx) => (
                      <span
                        key={idx}
                        className="px-2 py-0.5 rounded bg-[#241438] text-[9px] font-bold text-[#f3ebff] border border-[#c06cff]/35 shrink-0"
                      >
                        {block}
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              <div className="p-2.5 rounded-full bg-[#c06cff] text-[#140b1e] group-hover:bg-[#f3ebff] transition-all flex items-center justify-center gap-2 text-xs font-bold shadow-[0_8px_22px_rgba(192,108,255,0.35)] relative z-10">
                <span>Click Laptop to Enter Encrypted Vault</span>
                <ArrowRight className="w-3.5 h-3.5 group-hover:translate-x-1 transition-transform" />
              </div>
            </div>
          )}

          {/* INTERACTIVE LOGIN SCREEN (Zoomed In) */}
          {isEnteringLogin && (
            <div className="p-5 sm:p-7 h-[calc(100%-28px)] flex flex-col justify-between font-mono select-none overflow-y-auto bg-gradient-to-b from-[#1c0f2b] via-[#140b1e] to-[#0e0716]">
              <div className="space-y-4">
                <div className="text-center space-y-1 border-b border-[#3e2663] pb-3">
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#c06cff]/15 border border-[#c06cff]/40 text-[#c06cff] text-[10px] font-bold uppercase mb-1">
                    <Sparkles className="w-3 h-3" />
                    <span>Vault Authentication</span>
                  </div>
                  <h3 className="text-xl sm:text-2xl font-display font-bold text-[#f3ebff] tracking-tight">
                    Welcome Back to VAULTFORGE
                  </h3>
                  <p className="text-[11px] text-[#c9a9ff]">
                    Authenticate to unwrap your 256-bit Data Encryption Key
                  </p>
                </div>

                {availableVaults.length === 0 ? (
                  <div className="p-4 rounded-2xl bg-[#1c0f2b] border border-[#3e2663] text-center space-y-3 text-xs">
                    <p className="text-[#f3ebff] font-bold">No local vaults found on this device.</p>
                    <p className="text-[#c9a9ff] text-[11px]">
                      Create a new encrypted vault or sign in with Google to sync an existing cloud vault.
                    </p>
                    {!supabaseConfigured && (
                      <p className="text-[10px] text-cyber-warning">
                        Preview env missing <code className="text-[#f3ebff]">{missingVars.join(', ')}</code> for Cloud Sync.
                      </p>
                    )}
                    <div className="flex flex-col gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          requestUiTab('create');
                          onCloseLogin();
                        }}
                        className="w-full py-2.5 rounded-full bg-[#8a5cf5] hover:bg-[#a077ff] text-[#f3ebff] font-bold flex items-center justify-center gap-2 transition-colors"
                      >
                        <span>Next: Create New Encrypted Vault</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (!supabaseConfigured || cloudUser) {
                            requestUiTab('unlock');
                            requestCloudAuthModal(true);
                            onCloseLogin();
                            return;
                          }
                          void signInWithGoogle();
                        }}
                        className="w-full py-2 rounded-full bg-[#241438] hover:bg-[#2d1946] border border-[#c06cff]/45 text-[#c06cff] font-bold flex items-center justify-center gap-2 transition-colors"
                      >
                        <Key className="w-3.5 h-3.5" />
                        <span>{cloudUser ? 'Open Cloud Account & Unlock' : 'Continue with Google (Cloud Sync)'}</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    {availableVaults.length > 1 && (
                      <div className="space-y-1">
                        <label className="text-[10px] text-[#c9a9ff] font-bold uppercase tracking-wider">
                          Select Vault:
                        </label>
                        <select
                          value={selectedVaultId}
                          onChange={(e) => {
                            setSelectedVaultId(e.target.value);
                            setAuthError(null);
                          }}
                          className="w-full h-9 px-3 bg-[#1c0f2b] border border-[#3e2663] rounded-xl text-xs font-mono text-[#f3ebff] focus:outline-none focus:border-[#c06cff]"
                        >
                          {availableVaults.map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.name} ({v.id.slice(0, 8)}...)
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    <div className="flex gap-1.5 p-1 bg-[#1c0f2b] rounded-xl border border-[#3e2663]">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveAuthTab('password');
                          setAuthError(null);
                        }}
                        className={`flex-1 py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                          activeAuthTab === 'password'
                            ? 'bg-[#2d1946] text-[#c06cff] border border-[#c06cff]/40 shadow-cyber-sm'
                            : 'text-[#c9a9ff] hover:text-[#f3ebff]'
                        }`}
                      >
                        <Key className="w-3.5 h-3.5" />
                        <span>Master Password</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setActiveAuthTab('recovery');
                          setAuthError(null);
                        }}
                        className={`flex-1 py-1.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                          activeAuthTab === 'recovery'
                            ? 'bg-[#2d1946] text-cyber-warning border border-cyber-warning/40 shadow-cyber-sm'
                            : 'text-[#c9a9ff] hover:text-[#f3ebff]'
                        }`}
                      >
                        <Shield className="w-3.5 h-3.5" />
                        <span>Recovery Key</span>
                      </button>
                    </div>

                    {activeAuthTab === 'password' && (
                      <form onSubmit={handlePasswordUnlock} className="space-y-3">
                        <div className="space-y-1">
                          <div className="flex justify-between text-[11px]">
                            <span className="text-[#c9a9ff] uppercase font-bold">Master Password</span>
                            <button
                              type="button"
                              onClick={() => setActiveAuthTab('recovery')}
                              className="text-[#c06cff] hover:underline"
                            >
                              Lost password?
                            </button>
                          </div>
                          <div className="relative">
                            <input
                              type={showPassword ? 'text' : 'password'}
                              value={password}
                              onChange={(e) => {
                                setPassword(e.target.value);
                                setAuthError(null);
                              }}
                              placeholder="Enter your master password..."
                              required
                              className="w-full h-10 px-3 pr-10 rounded-xl bg-[#140b1e] border border-[#3e2663] text-[#f3ebff] text-xs focus:border-[#c06cff] focus:outline-none"
                              autoFocus
                            />
                            <button
                              type="button"
                              onClick={() => setShowPassword(!showPassword)}
                              className="absolute right-3 top-1/2 -translate-y-1/2 text-[#c9a9ff] hover:text-[#f3ebff]"
                            >
                              {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                            </button>
                          </div>
                        </div>

                        <button
                          type="submit"
                          disabled={isUnlocking || !password}
                          className="w-full h-11 rounded-full bg-[#8a5cf5] hover:bg-[#a077ff] disabled:opacity-50 text-[#f3ebff] font-bold text-xs flex items-center justify-center gap-2 shadow-cyber-sm transition-all"
                        >
                          {isUnlocking ? (
                            <>
                              <RefreshCw className="w-4 h-4 animate-spin" />
                              <span>Deriving Argon2id13 Key...</span>
                            </>
                          ) : (
                            <>
                              <Unlock className="w-4 h-4" />
                              <span>Unlock Vault (Worker Unwrap)</span>
                            </>
                          )}
                        </button>
                      </form>
                    )}

                    {activeAuthTab === 'recovery' && (
                      <form onSubmit={handleRecoveryUnlock} className="space-y-3">
                        <div className="flex justify-between text-[11px]">
                          <span className="text-cyber-warning uppercase font-bold">Emergency Recovery Key</span>
                          <button
                            type="button"
                            onClick={() => setActiveAuthTab('password')}
                            className="text-[#c06cff] hover:underline"
                          >
                            Use password
                          </button>
                        </div>
                        <textarea
                          value={recoveryInput}
                          onChange={(e) => {
                            setRecoveryInput(e.target.value);
                            setAuthError(null);
                          }}
                          placeholder="Paste 64-char hex or hyphenated recovery key..."
                          rows={2}
                          className="w-full p-2.5 rounded-xl bg-[#140b1e] border border-[#3e2663] text-[#f3ebff] text-xs font-mono focus:border-cyber-warning focus:outline-none resize-none"
                        />
                        <button
                          type="submit"
                          disabled={isUnlocking || !recoveryInput}
                          className="w-full h-10 rounded-full bg-cyber-warning hover:bg-cyber-warning/90 disabled:opacity-50 text-black font-bold text-xs flex items-center justify-center gap-2 shadow-cyber transition-all"
                        >
                          <Unlock className="w-4 h-4" />
                          <span>Unwrap with Recovery Key</span>
                        </button>
                      </form>
                    )}

                    <p className="text-[10px] text-[#c9a9ff] text-center">
                      Zero-knowledge: losing both your Master Password and Recovery Key means your data cannot be recovered.
                    </p>
                    <div className="flex items-center justify-between gap-2 pt-1 text-[11px]">
                      <button
                        type="button"
                        onClick={() => {
                          requestUiTab('unlock');
                          requestCloudAuthModal(true);
                          onCloseLogin();
                        }}
                        className="text-[#c06cff] hover:underline"
                      >
                        {cloudUser ? `Cloud: ${cloudUser.email || 'Connected'}` : 'Continue with Google / Cloud'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          requestUiTab('create');
                          onCloseLogin();
                        }}
                        className="text-[#c9a9ff] hover:text-[#f3ebff]"
                      >
                        Create New Vault →
                      </button>
                    </div>
                  </>
                )}

                {authError && (
                  <div className="p-2.5 rounded-xl bg-cyber-danger/10 border border-cyber-danger/30 text-xs text-cyber-danger flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>{authError}</span>
                  </div>
                )}
              </div>

              <div className="pt-3 border-t border-[#3e2663] flex items-center justify-between text-[10px] text-[#c9a9ff]">
                <span className="text-[#c06cff]">Protected by libsodium WebAssembly</span>
                <button
                  type="button"
                  onClick={onCloseLogin}
                  className="hover:text-[#f3ebff] transition-colors underline"
                >
                  Return to Website
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Laptop Base Deck */}
        {!isEnteringLogin && (
          <div className="relative">
            <div className="h-3.5 sm:h-4 mx-8 sm:mx-14 bg-gradient-to-r from-[#140b1e] via-[#2d1946] to-[#140b1e] border-x border-[#c06cff]/40" />
            <div className="h-9 sm:h-12 bg-gradient-to-b from-[#241438] via-[#1c0f2b] to-[#140b1e] rounded-b-2xl sm:rounded-b-3xl border-2 border-t-0 border-[#140b1e] shadow-[0_18px_32px_rgba(20,11,30,0.75)] relative flex items-center justify-center">
              <div className="w-24 sm:w-32 h-5 sm:h-7 rounded-lg bg-[#140b1e] border border-[#3e2663] shadow-inner" />
              <div className="absolute bottom-1 inset-x-12 sm:inset-x-24 h-0.5 bg-gradient-to-r from-transparent via-[#c06cff] to-transparent shadow-[0_0_10px_#c06cff]" />
            </div>
          </div>
        )}
      </motion.div>
    </div>
  );
};
