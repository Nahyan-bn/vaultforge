import React, { useState, useEffect, useRef } from 'react';
import { VaultForgeLogo } from '../components/common/VaultForgeLogo';
import { CyberLaptopHero } from '../components/visuals/CyberLaptopHero';
import {
  VaultLockerArt,
  CombinationDialArt,
  CryptographicPadlockArt,
  KeyCapsuleArt
} from '../components/visuals/VaultArtwork';
import { ArrowUpRight, Lock, Menu, X } from 'lucide-react';
import './landingTheme.css';

interface LandingPageProps {
  onNavigate: (tab: string) => void;
}

interface CapabilityItem {
  title: string;
  tag: string;
  summary: string;
  tab: string;
}

const CAPABILITIES: CapabilityItem[] = [
  {
    title: 'Encrypted Password Vault',
    tag: '01 · XCHACHA20-POLY1305',
    summary:
      'Logins, cards, notes, and API keys sealed individually with 192-bit CSPRNG nonces, custom fields, and encrypted vault categories.',
    tab: 'vault'
  },
  {
    title: 'Isolated Worker KDF',
    tag: '02 · ARGON2ID13 WASM',
    summary:
      'Active 256-bit DEKs stay trapped inside the dedicated Web Worker Uint8Array session and wipe cleanly with sodium.memzero.',
    tab: 'unlock'
  },
  {
    title: 'CSPRNG Generator Studio',
    tag: '03 · ZERO MODULO BIAS',
    summary:
      'Uniform libsodium randombytes_uniform passwords, passphrases, and PINs with guaranteed class selection and Fisher-Yates shuffling.',
    tab: 'generator'
  },
  {
    title: 'Offline Password Health',
    tag: '04 · 100% LOCAL AUDIT',
    summary:
      'Evaluates entropy, cross-account password reuse, and 180+ day unchanged secrets entirely inside local memory.',
    tab: 'health'
  },
  {
    title: 'k-Anonymity Breach Check',
    tag: '05 · OPT-IN MANUAL RANGE',
    summary:
      'Computes SHA-1 prefixes and matches 35-char suffixes strictly in-worker with Add-Padding: true, jitter, and zero stored hash history.',
    tab: 'health'
  },
  {
    title: 'Hardened .vfvault Backups',
    tag: '06 · WORKER DEDUPLICATION',
    summary:
      'Bounded pre-KDF parsing, prototype-key rejection, worker-side content dedup, category remapping, and formula-safe CSV export.',
    tab: 'backup'
  },
  {
    title: 'Zero-Knowledge Cloud Sync',
    tag: '07 · SUPABASE CAS RPC',
    summary:
      'Optional encrypted cloud sync using independent primary and recovery AADs, monotonic revisions, and lossless conflict copies.',
    tab: 'settings'
  },
  {
    title: 'AAL2 TOTP & Panic Lock',
    tag: '08 · CROSS-TAB ENFORCED',
    summary:
      'Enforces primary plus backup TOTP factors at the Postgres RLS layer alongside Ctrl+Shift+L panic wipe and BroadcastChannel locking.',
    tab: 'settings'
  }
];

const STANDARDS_ITEMS = [
  { name: 'libsodium WASM', spec: 'Memory-hard Sumo cryptographic core' },
  { name: 'Argon2id RFC 9106', spec: '19–64 MiB calibrated key derivation' },
  { name: 'XChaCha20-Poly1305', spec: '192-bit nonce & 128-bit AEAD tag' },
  { name: 'Web Worker Isolation', spec: 'Zero raw DEK/KEK on main thread' },
  { name: 'navigator.locks', spec: 'Atomic single-tx IndexedDB serialization' },
  { name: 'PostgreSQL FORCE RLS', spec: 'Restrictive AAL2 & CAS RPC sync' },
  { name: 'TOTP Multi-Factor', spec: 'Primary + backup factor assurance' },
  { name: 'HIBP 5-Char Prefix', spec: 'Opt-in k-anonymity with Add-Padding' }
];

const HERO_MARQUEE_WORDS = [
  { text: 'Zero-knowledge', italic: false },
  { text: 'Argon2id KDF', italic: true },
  { text: 'XChaCha20-Poly1305', italic: false },
  { text: 'TOTP AAL2', italic: true },
  { text: 'Worker Isolation', italic: false },
  { text: 'k-Anonymity', italic: true }
];

export const LandingPage: React.FC<LandingPageProps> = ({ onNavigate }) => {
  const [isEnteringLogin, setIsEnteringLogin] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [activeCapIndex, setActiveCapIndex] = useState(0);

  // Target reticle custom cursor state
  const rootRef = useRef<HTMLDivElement | null>(null);
  const reticleRef = useRef<HTMLDivElement | null>(null);
  const [finePointer, setFinePointer] = useState(false);
  const [reticleVisible, setReticleVisible] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia('(pointer: fine)');
    setFinePointer(mq.matches);
    const onMq = (e: MediaQueryListEvent) => setFinePointer(e.matches);
    mq.addEventListener('change', onMq);
    return () => mq.removeEventListener('change', onMq);
  }, []);

  useEffect(() => {
    if (!finePointer || isEnteringLogin) return;

    let rafId = 0;
    let targetX = window.innerWidth / 2;
    let targetY = window.innerHeight / 2;
    let curX = targetX;
    let curY = targetY;
    let targetW = 24;
    let targetH = 24;
    let curW = 24;
    let curH = 24;

    const onMove = (e: MouseEvent) => {
      setReticleVisible(true);
      const el = (e.target as HTMLElement | null)?.closest(
        'button, a, [data-reticle="true"]'
      ) as HTMLElement | null;
      if (el) {
        const rect = el.getBoundingClientRect();
        targetX = rect.left + rect.width / 2;
        targetY = rect.top + rect.height / 2;
        targetW = Math.min(rect.width + 12, 260);
        targetH = Math.min(rect.height + 10, 96);
      } else {
        targetX = e.clientX;
        targetY = e.clientY;
        targetW = 24;
        targetH = 24;
      }
    };

    const onLeave = () => setReticleVisible(false);

    const tick = () => {
      curX += (targetX - curX) * 0.22;
      curY += (targetY - curY) * 0.22;
      curW += (targetW - curW) * 0.22;
      curH += (targetH - curH) * 0.22;

      if (reticleRef.current) {
        reticleRef.current.style.width = `${curW}px`;
        reticleRef.current.style.height = `${curH}px`;
        reticleRef.current.style.transform = `translate3d(${curX - curW / 2}px, ${curY - curH / 2}px, 0)`;
      }
      rafId = requestAnimationFrame(tick);
    };

    window.addEventListener('mousemove', onMove, { passive: true });
    document.addEventListener('mouseleave', onLeave);
    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseleave', onLeave);
    };
  }, [finePointer, isEnteringLogin]);

  const scrollToSection = (id: string) => {
    setMobileMenuOpen(false);
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth' });
    }
  };

  const handleWheelCapabilities = (e: React.WheelEvent<HTMLDivElement>) => {
    if (Math.abs(e.deltaY) < 12) return;
    if (e.deltaY > 0) {
      setActiveCapIndex((prev) => Math.min(CAPABILITIES.length - 1, prev + 1));
    } else {
      setActiveCapIndex((prev) => Math.max(0, prev - 1));
    }
  };

  const activeCap = CAPABILITIES[activeCapIndex];

  return (
    <div
      ref={rootRef}
      className={`vf-editorial ${finePointer && !isEnteringLogin ? 'vf-custom-cursor' : ''}`}
    >
      {/* Custom mix-blend target reticle on desktop */}
      {finePointer && !isEnteringLogin && reticleVisible && (
        <div ref={reticleRef} className="vf-reticle" aria-hidden="true">
          <span className="vf-reticle-corner vf-reticle-tl" />
          <span className="vf-reticle-corner vf-reticle-tr" />
          <span className="vf-reticle-corner vf-reticle-bl" />
          <span className="vf-reticle-corner vf-reticle-br" />
          <span className="vf-reticle-dot" />
        </div>
      )}

      {/* =================================================================== */}
      {/* 1. FIXED SOLID BLACK NAVBAR (3-COL EDITORIAL HEADER)                */}
      {/* =================================================================== */}
      <header className="vf-editorial-nav">
        <div className="vf-shell h-full grid grid-cols-2 md:grid-cols-[1fr_auto_1fr] items-center gap-4">
          <div className="flex items-center gap-3">
            <VaultForgeLogo size="sm" />
          </div>

          <button
            type="button"
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            className="hidden md:flex items-center justify-center font-mono text-[15px] font-medium tracking-[0.42em] text-[#F8FAFC] hover:text-[#F2D272] transition-colors uppercase"
          >
            VAULTFORGE
          </button>

          <div className="flex items-center justify-end gap-6 lg:gap-8">
            <nav className="hidden lg:flex items-center gap-7">
              <button
                type="button"
                onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
                className="vf-nav-link"
              >
                Home
              </button>
              <button
                type="button"
                onClick={() => scrollToSection('capabilities')}
                className="vf-nav-link"
              >
                Capabilities
              </button>
              <button
                type="button"
                onClick={() => scrollToSection('process')}
                className="vf-nav-link"
              >
                Process
              </button>
              <button
                type="button"
                onClick={() => scrollToSection('about')}
                className="vf-nav-link"
              >
                About
              </button>
            </nav>

            <div className="hidden md:flex items-center gap-3">
              <button
                type="button"
                onClick={() => setIsEnteringLogin(true)}
                className="vf-nav-link px-2 py-1"
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => onNavigate('create')}
                className="vf-pill-outline"
              >
                <span>Create Vault</span>
                <ArrowUpRight className="w-4 h-4" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="md:hidden vf-pill-outline !py-2 !px-4 text-xs"
            >
              <span>{mobileMenuOpen ? 'Close' : 'Menu +'}</span>
              {mobileMenuOpen ? <X className="w-3.5 h-3.5" /> : <Menu className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="md:hidden bg-[#050608] border-b border-[#2A313C] px-5 py-5 space-y-4">
            <div className="flex flex-col gap-3 text-left">
              <button
                type="button"
                onClick={() => scrollToSection('capabilities')}
                className="text-base font-semibold text-[#F8FAFC] text-left"
              >
                Capabilities
              </button>
              <button
                type="button"
                onClick={() => scrollToSection('process')}
                className="text-base font-semibold text-[#F8FAFC] text-left"
              >
                Process
              </button>
              <button
                type="button"
                onClick={() => scrollToSection('about')}
                className="text-base font-semibold text-[#F8FAFC] text-left"
              >
                About
              </button>
            </div>
            <div className="pt-2 flex flex-wrap gap-3 border-t border-[#2A313C]">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setIsEnteringLogin(true);
                }}
                className="vf-pill-outline flex-1 justify-center"
              >
                <span>Unlock Vault</span>
                <ArrowUpRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onNavigate('create');
                }}
                className="vf-pill-outline flex-1 justify-center !bg-[#D4AF37] !text-[#090B0E] !border-[#D4AF37]"
              >
                <span>Create Vault</span>
                <ArrowUpRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </header>

      {/* =================================================================== */}
      {/* 2. MATTE BLACK & ASH HERO WITH 3D HOVERING LOGIN LAPTOP             */}
      {/* =================================================================== */}
      <section className="vf-hero-matte vf-halftone text-[#F8FAFC] pt-[122px] md:pt-[138px]">
        <div className="vf-shell pb-10 md:pb-14">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-8 pb-6">
            <div className="space-y-5 max-w-4xl">
              <p className="vf-eyebrow text-[#F2D272]">
                ZERO-KNOWLEDGE PASSWORD MANAGER · LOCAL-FIRST CRYPTO
              </p>

              <h1 className="vf-hero-title font-bold text-[#F8FAFC]">
                Make your vault{' '}
                <span className="block sm:inline">impossible to</span>{' '}
                <em className="vf-serif-em vf-gold-metal-text block sm:inline">
                  crack open.
                </em>
              </h1>
            </div>

            <div className="max-w-[400px] space-y-4">
              <div className="hidden lg:flex justify-end">
                <div className="vf-sticker">
                  <span>Zero Server Keys</span>
                </div>
              </div>
              <p className="text-[17px] leading-snug text-[#A1A9B8] font-medium">
                Client-side Argon2id key derivation, XChaCha20-Poly1305 record sealing, and Web Worker DEK isolation—hover or click the workstation below to enter.
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => setIsEnteringLogin(true)}
                  className="vf-gold-metal"
                >
                  <span>Enter Encrypted Vault</span>
                  <ArrowUpRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('create')}
                  className="vf-pill-ash-outline"
                >
                  <span>Create Vault</span>
                  <ArrowUpRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>

          {/* Interactive 3D Hovering Login Laptop Centerpiece */}
          <div className="relative w-full flex justify-center pt-2">
            <CyberLaptopHero
              isEnteringLogin={isEnteringLogin}
              onCloseLogin={() => setIsEnteringLogin(false)}
              onLoginSuccess={() => onNavigate('vault')}
              onOpenLogin={() => setIsEnteringLogin(true)}
            />
          </div>

          {/* Hero Bottom Spec Bar */}
          <div className="mt-8 pt-5 border-t border-[#2A313C] grid grid-cols-1 sm:grid-cols-3 gap-4 text-[15px] font-semibold text-[#A1A9B8]">
            <div>Argon2id13 · 19–64 MiB memory-hard derivation</div>
            <div className="sm:text-center">XChaCha20-Poly1305 · 192-bit CSPRNG nonces</div>
            <div className="sm:text-right">Web Worker · Zero DEK/KEK on main thread</div>
          </div>
        </div>

        {/* Full-bleed Ash Marquee Band */}
        <div className="bg-[#161A20] text-[#F8FAFC] py-5 border-y border-[#2A313C] overflow-hidden relative z-10">
          <div className="vf-marquee-track">
            {[...HERO_MARQUEE_WORDS, ...HERO_MARQUEE_WORDS, ...HERO_MARQUEE_WORDS].map((item, idx) => (
              <span key={idx} className="inline-flex items-center">
                <span
                  className={`vf-marquee-word px-5 ${
                    item.italic ? 'vf-serif-em text-[#F2D272]' : 'font-bold tracking-[-0.05em]'
                  }`}
                >
                  {item.text}
                </span>
                <span className="text-[#D4AF37] text-xl px-1">✦</span>
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* =================================================================== */}
      {/* 3. FOUNDATION INTRO + CRYPTOGRAPHIC PADLOCK CALLOUT                 */}
      {/* =================================================================== */}
      <section id="about" className="bg-[#090B0E] py-24 md:py-32">
        <div className="vf-shell grid grid-cols-1 lg:grid-cols-[240px_1fr_300px] gap-10 lg:gap-12 items-center">
          <div className="vf-eyebrow text-[#D4AF37] self-start pt-2">THE FOUNDATION</div>

          <div className="space-y-8">
            <h2 className="vf-foundation-title font-bold text-[#F8FAFC]">
              Security that has to{' '}
              <em className="vf-serif-em text-[#F2D272]">earn its keep.</em>
            </h2>

            <div className="space-y-5 max-w-2xl text-[19px] md:text-[20px] leading-relaxed text-[#A1A9B8]">
              <p>
                VaultForge is a local-first password vault built on a strict privilege boundary: cloud authentication verifies identity only, never unlocking or decrypting your records.
              </p>
              <p>
                Every credential, payment card, secure note, API token, and custom category is encrypted inside an isolated Web Worker before hitting IndexedDB or optional Supabase cloud sync.
              </p>
            </div>
          </div>

          {/* Local Custom Padlock Visual */}
          <div className="p-6 rounded-3xl bg-[#1F242D] border border-[#2A313C] flex flex-col items-center text-center space-y-3 shadow-cyber">
            <CryptographicPadlockArt className="w-48 h-auto" />
            <div className="vf-eyebrow text-[#F2D272]">POLY1305 SEALED</div>
            <p className="text-xs text-[#A1A9B8] leading-relaxed">
              Single-bit ciphertext or AAD tampering immediately fails authentication before plaintext ever surfaces.
            </p>
          </div>
        </div>
      </section>

      {/* =================================================================== */}
      {/* 4. PROOF METRICS GRID (5-COLUMN TABLE DIVIDERS)                     */}
      {/* =================================================================== */}
      <section className="bg-[#090B0E] pb-24 md:pb-32">
        <div className="vf-shell">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[1.15fr_repeat(4,1fr)] border-t border-[rgba(212,175,55,0.25)]">
            <div className="py-8 lg:pr-8 space-y-4">
              <div className="vf-eyebrow text-[#D4AF37]">[ VERIFIED SPEC ]</div>
              <h2 className="vf-proof-title font-bold text-[#F8FAFC]">
                Numbers you can check.
              </h2>
              <p className="text-[15px] text-[#A1A9B8] leading-relaxed">
                Every primitive, floor, and isolation boundary below is enforced directly in client crypto and PostgreSQL RLS.
              </p>
            </div>

            {[
              {
                stat: '256-bit',
                desc: 'Per-vault Data Encryption Key wrapped independently for Master Password and Recovery Key.'
              },
              {
                stat: 'In-worker',
                desc: 'Key derivation, item sealing, backup deduplication, and SHA-1 breach checks stay isolated.'
              },
              {
                stat: '192-bit',
                desc: 'Fresh CSPRNG XChaCha20 nonces and Poly1305 MAC authentication on every encrypted record.'
              },
              {
                stat: 'AAL2',
                desc: 'Restrictive Postgres RLS & atomic Compare-and-Swap RPC enforcing 2FA before sync.'
              }
            ].map((col, idx) => (
              <div
                key={idx}
                className="py-8 sm:pl-6 lg:px-6 border-t sm:border-t-0 lg:border-l border-[rgba(212,175,55,0.25)] space-y-3"
              >
                <strong className="vf-proof-stat block font-bold text-[#F2D272]">
                  {col.stat}
                </strong>
                <p className="text-[15px] text-[#A1A9B8] leading-relaxed">{col.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* =================================================================== */}
      {/* 5. INTERACTIVE CAPABILITIES WHEEL (3D STUDIO RADIAL BACKDROP)       */}
      {/* =================================================================== */}
      <section
        id="capabilities"
        onWheel={handleWheelCapabilities}
        className="vf-studio-bg min-h-[680px] py-24 md:py-28 flex items-center border-y border-[#2A313C]"
      >
        <div className="vf-studio-ring hidden lg:block" aria-hidden="true" />
        <div className="vf-studio-grid absolute inset-0 pointer-events-none opacity-40" />

        <div className="vf-shell grid grid-cols-1 lg:grid-cols-[0.8fr_1.2fr] gap-12 items-center">
          <div className="space-y-6">
            <div className="vf-eyebrow text-[#F2D272]">[ WHAT IT DOES ]</div>
            <h2 className="vf-cap-title font-bold text-[#F8FAFC]">
              Eight layers. One goal: zero leaks.
            </h2>

            <div className="p-5 rounded-2xl bg-[#161A20]/90 border border-[#343C49] backdrop-blur-md space-y-3 max-w-md">
              <div className="vf-eyebrow text-[#D4AF37]">{activeCap.tag}</div>
              <p className="text-[15px] text-[#F8FAFC]/90 leading-relaxed">{activeCap.summary}</p>
              <button
                type="button"
                onClick={() => onNavigate(activeCap.tab)}
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#F2D272] hover:text-[#F8FAFC] transition-colors"
              >
                <span>Open feature in workspace</span>
                <ArrowUpRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div
            role="listbox"
            aria-label="VaultForge capabilities"
            className="relative py-6 space-y-2 select-none"
          >
            {CAPABILITIES.map((cap, idx) => {
              const dist = Math.abs(idx - activeCapIndex);
              const isSelected = dist === 0;
              const opacity = isSelected ? 1 : dist === 1 ? 0.56 : dist === 2 ? 0.32 : 0.16;
              const scale = isSelected ? 1.03 : Math.max(0.86, 1 - dist * 0.045);
              const blur = isSelected ? 0 : Math.min(2.2, dist * 0.65);

              return (
                <button
                  key={cap.title}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => setActiveCapIndex(idx)}
                  onMouseEnter={() => setActiveCapIndex(idx)}
                  className={`vf-wheel-item w-full text-left py-2.5 px-4 rounded-xl flex items-center justify-between gap-4 border ${
                    isSelected
                      ? 'border-[rgba(212,175,55,0.40)] bg-[#1F242D]/85 text-[#F8FAFC]'
                      : 'border-transparent text-[#A1A9B8]'
                  }`}
                  style={{
                    opacity,
                    transform: `scale(${scale})`,
                    filter: blur > 0 ? `blur(${blur}px)` : 'none'
                  }}
                >
                  <span className="vf-wheel-label font-bold tracking-[-0.045em]">
                    {cap.title}
                  </span>
                  <span className="vf-eyebrow text-[#D4AF37] shrink-0 hidden sm:inline">
                    0{idx + 1}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* =================================================================== */}
      {/* 6. HOW IT WORKS / 3-STAGE VERTICAL TIMELINE WITH LOCKER ARTWORK     */}
      {/* =================================================================== */}
      <section id="process" className="bg-[#090B0E] pt-24 md:pt-32 pb-20 relative">
        <div className="vf-shell">
          <div className="grid grid-cols-1 lg:grid-cols-[0.75fr_1.25fr] gap-8 pb-20 border-b border-[#2A313C]">
            <div className="vf-eyebrow text-[#D4AF37] pt-2">[ HOW IT WORKS ]</div>
            <h2 className="vf-process-title font-bold text-[#F8FAFC]">
              Seal locally first.{' '}
              <em className="vf-serif-em text-[#F2D272]">Sync only ciphertext.</em>
            </h2>
          </div>

          <div className="relative pt-16 space-y-20 md:space-y-28">
            <div
              className="hidden md:block absolute left-1/2 top-16 bottom-12 w-px -translate-x-1/2 bg-gradient-to-b from-[#D4AF37] via-[#B8922B] to-[#2A313C]"
              aria-hidden="true"
            />

            {[
              {
                num: '01',
                tag: 'STAGE 01 · INITIALIZE LOCKER',
                title: 'Seal keys inside the worker',
                desc: 'Create an empty vault with Argon2id13 derivation inside WebAssembly. VaultForge wraps a random 256-bit DEK separately for your Master Password and one-time 256-bit Recovery Key.',
                align: 'left',
                artwork: <VaultLockerArt className="w-64 h-auto relative z-10" />
              },
              {
                num: '02',
                tag: 'STAGE 02 · MANAGE & AUDIT',
                title: 'Rotate, audit, never expose',
                desc: 'Manage logins, cards, notes, API keys, encrypted categories, and custom fields. Run offline strength/reuse/180-day diagnostics and opt-in worker-isolated HIBP 5-character prefix checks.',
                align: 'right',
                artwork: <CombinationDialArt className="w-64 h-auto relative z-10" />
              },
              {
                num: '03',
                tag: 'STAGE 03 · SYNC OR BACKUP',
                title: 'Dual envelopes anywhere',
                desc: 'Sync optionally through Supabase with Google OAuth + AAL2 TOTP enforcement and atomic revision Compare-and-Swap, or export hardened .vfvault archives with worker-side deduplication.',
                align: 'left',
                artwork: <KeyCapsuleArt className="w-64 h-auto relative z-10" />
              }
            ].map((stage) => {
              const copyBlock = (
                <div className="space-y-4">
                  <div className="vf-eyebrow text-[#D4AF37]">{stage.tag}</div>
                  <h3 className="vf-stage-title font-bold text-[#F8FAFC]">
                    {stage.title}
                  </h3>
                  <p className="text-[18px] leading-relaxed text-[#A1A9B8] max-w-lg">
                    {stage.desc}
                  </p>
                </div>
              );

              const visualBlock = (
                <div className="flex items-center justify-center">
                  <div className="vf-float-slow w-full max-w-[350px] rounded-3xl bg-[#161A20] border border-[#2A313C] hover:border-[rgba(212,175,55,0.40)] transition-colors flex flex-col items-center justify-center p-6 relative overflow-hidden shadow-cyber">
                    <div className="vf-stage-dot-grid absolute inset-0 opacity-20" />
                    {stage.artwork}
                  </div>
                </div>
              );

              return (
                <div
                  key={stage.num}
                  className="grid grid-cols-1 md:grid-cols-2 gap-10 md:gap-24 items-center relative"
                >
                  <div className="hidden md:flex absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[54px] h-[54px] rounded-full bg-[#1F242D] border-2 border-[#D4AF37] text-[#F2D272] font-mono text-sm font-bold items-center justify-center shadow-[0_0_0_8px_rgba(212,175,55,0.12)] z-10">
                    {stage.num}
                  </div>

                  {stage.align === 'left' ? (
                    <>
                      <div>{copyBlock}</div>
                      <div>{visualBlock}</div>
                    </>
                  ) : (
                    <>
                      <div className="order-2 md:order-1">{visualBlock}</div>
                      <div className="order-1 md:order-2">{copyBlock}</div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Smooth Wave Transition (matches Section 7 #161A20 bg seamlessly) */}
      <div className="bg-[#090B0E] overflow-hidden leading-none" aria-hidden="true">
        <svg viewBox="0 0 1440 72" className="w-full h-12 md:h-16 block" preserveAspectRatio="none">
          <path
            fill="#161A20"
            d="M0,42 C240,92 480,-12 720,38 C960,88 1200,4 1440,42 L1440,72 L0,72 Z"
          />
        </svg>
      </div>

      {/* =================================================================== */}
      {/* 7. BLENDED ASH ARCHITECTURE & STANDARDS MARQUEE                     */}
      {/* =================================================================== */}
      <section id="architecture" className="vf-halftone bg-[#161A20] text-[#F8FAFC] py-20 md:py-28">
        <div className="vf-shell space-y-4 pb-12">
          <div className="vf-eyebrow text-[#D4AF37]">[ PROVEN STANDARDS ]</div>
          <h2 className="vf-arch-title font-bold text-[#F8FAFC]">
            Primitives built to hold under inspection.
          </h2>
          <p className="text-[18px] text-[#A1A9B8] max-w-2xl">
            Applied libsodium WebAssembly, isolated worker memory, IndexedDB lock serialization, and PostgreSQL row-level enforcement.
          </p>
        </div>

        <div className="bg-[#090B0E] py-10 overflow-hidden relative z-10 border-y border-[#2A313C]">
          <div className="vf-marquee-track vf-slow gap-6 px-4">
            {[...STANDARDS_ITEMS, ...STANDARDS_ITEMS].map((item, idx) => (
              <div
                key={idx}
                className="vf-primitive-slot mx-3 p-6 flex flex-col justify-between shrink-0"
              >
                <div className="flex items-center justify-between">
                  <span className="vf-eyebrow text-[#D4AF37]">
                    SPEC 0{(idx % STANDARDS_ITEMS.length) + 1}
                  </span>
                  <Lock className="w-4 h-4 text-[#F2D272]/80" />
                </div>
                <div>
                  <div className="text-2xl font-bold text-[#F8FAFC] tracking-tight">{item.name}</div>
                  <div className="text-sm text-[#A1A9B8] mt-1">{item.spec}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* =================================================================== */}
      {/* 8. TILTED ASH RIBBON + STATEMENT + 3 PILLARS                        */}
      {/* =================================================================== */}
      <section className="vf-halftone bg-[#090B0E] text-[#F8FAFC] pt-10 pb-24 md:pb-32">
        <div className="bg-[#1F242D] text-[#F8FAFC] py-4 border-y-2 border-[#D4AF37] -rotate-[2.4deg] scale-105 shadow-[0_12px_26px_-10px_rgba(5,6,8,0.8)] mb-16 md:mb-24 relative z-10 overflow-hidden">
          <div className="vf-marquee-track">
            {Array.from({ length: 8 }).map((_, idx) => (
              <span key={idx} className="inline-flex items-center">
                <span className="vf-ribbon-word vf-serif-em px-5 text-[#F2D272]">
                  Zero server keys
                </span>
                <span className="text-[#D4AF37] px-1">✦</span>
                <span className="vf-ribbon-word font-bold tracking-[-0.05em] px-5 text-[#F8FAFC]">
                  Built to resist leaks
                </span>
                <span className="text-[#D4AF37] px-1">✦</span>
              </span>
            ))}
          </div>
        </div>

        <div className="vf-shell space-y-16">
          <div className="space-y-5 max-w-5xl">
            <div className="vf-eyebrow text-[#D4AF37]">[ WHY VAULTFORGE ]</div>
            <p className="vf-statement-title font-bold text-[#F8FAFC]">
              Fewer compromises. Less <em className="vf-serif-em text-[#F2D272]">guesswork.</em> Sovereign security.
            </p>
          </div>

          <div className="pt-8 border-t border-[rgba(212,175,55,0.25)] grid grid-cols-1 md:grid-cols-3 gap-8">
            {[
              {
                label: '01 / NO RECOVERY BACKDOORS',
                copy: 'Only you hold your Master Password and 256-bit Recovery Key. Losing both makes encrypted data permanently unrecoverable.'
              },
              {
                label: '02 / ATOMIC HYGIENE',
                copy: 'Cross-tab navigator.locks, stale-salt rejection, single-transaction IndexedDB commits, and sodium.memzero buffer wipes.'
              },
              {
                label: '03 / TESTED INVARIANTS',
                copy: 'Verified across Vitest suites covering crypto isolation, Phase 2 compatibility, AAL2 RLS mocks, breach privacy, and backup dedup.'
              }
            ].map((p) => (
              <div key={p.label} className="space-y-2.5">
                <span className="vf-eyebrow block text-[#D4AF37]">{p.label}</span>
                <p className="text-[17px] leading-snug text-[#A1A9B8] font-medium">{p.copy}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* =================================================================== */}
      {/* 9. FINAL EDITORIAL CTA & FOOTER                                     */}
      {/* =================================================================== */}
      <footer className="bg-[#161A20] border-t border-[#2A313C] text-[#A1A9B8] pt-24 pb-12">
        <div className="vf-shell">
          <div className="grid grid-cols-1 lg:grid-cols-[1.25fr_0.75fr] gap-12 items-end pb-16">
            <div className="space-y-7">
              <div className="vf-eyebrow text-[#D4AF37]">[ READY WHEN YOU ARE ]</div>
              <h2 className="vf-footer-title font-bold text-[#F8FAFC]">
                Take back your{' '}
                <em className="vf-serif-em text-[#F2D272] block sm:inline">credentials.</em>
              </h2>
              <div className="flex flex-wrap gap-3.5 pt-2">
                <button
                  type="button"
                  onClick={() => onNavigate('create')}
                  className="rounded-full px-7 py-3.5 text-[15px] font-bold bg-[#D4AF37] hover:bg-[#F2D272] active:bg-[#B8922B] text-[#090B0E] inline-flex items-center gap-2 transition-colors"
                >
                  <span>Create your vault</span>
                  <ArrowUpRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setIsEnteringLogin(true)}
                  className="vf-pill-outline !px-6 !py-3.5 !text-[15px]"
                >
                  <span>Unlock existing</span>
                  <ArrowUpRight className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="space-y-4 text-lg font-medium lg:justify-self-end">
              <div>
                <button
                  type="button"
                  onClick={() => onNavigate('create')}
                  className="text-[#F2D272] underline underline-offset-4 hover:text-[#F8FAFC] inline-flex items-center gap-1"
                >
                  <span>Initialize New Vault</span>
                  <ArrowUpRight className="w-4 h-4" />
                </button>
              </div>
              <div>
                <button
                  type="button"
                  onClick={() => setIsEnteringLogin(true)}
                  className="text-[#F2D272] underline underline-offset-4 hover:text-[#F8FAFC] inline-flex items-center gap-1"
                >
                  <span>Sign In / Cloud Sync</span>
                  <ArrowUpRight className="w-4 h-4" />
                </button>
              </div>
              <div>
                <button
                  type="button"
                  onClick={() => scrollToSection('capabilities')}
                  className="text-[#F2D272] underline underline-offset-4 hover:text-[#F8FAFC] inline-flex items-center gap-1"
                >
                  <span>Inspect Capabilities</span>
                  <ArrowUpRight className="w-4 h-4" />
                </button>
              </div>
              <div className="text-[#A1A9B8] text-base pt-1">
                Zero-Knowledge · WebAssembly + Supabase RLS
              </div>
            </div>
          </div>

          <div className="pt-7 border-t border-[#2A313C] flex flex-col sm:flex-row items-center justify-between gap-4 font-mono text-[13px] text-[#A1A9B8]">
            <div className="flex items-center gap-4">
              <span className="tracking-[0.28em] text-[#F8FAFC] font-bold">VAULTFORGE</span>
              <span>© 2026 VAULTFORGE</span>
            </div>
            <div>Argon2id · XChaCha20-Poly1305 · Local-First</div>
          </div>
        </div>
      </footer>
    </div>
  );
};
