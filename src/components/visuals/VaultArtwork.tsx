import React from 'react';

interface ArtworkProps {
  className?: string;
}

/**
 * Architectural digital safe locker with locking bolts and inner Poly1305 seal.
 */
export const VaultLockerArt: React.FC<ArtworkProps> = ({ className = 'w-full h-auto' }) => (
  <svg viewBox="0 0 280 220" fill="none" xmlns="http://www.w3.org/2000/svg" className={className}>
    <rect x="24" y="18" width="232" height="184" rx="22" fill="#140b1e" stroke="#c06cff" strokeWidth="2.5" />
    <rect x="40" y="34" width="200" height="152" rx="14" fill="#1c0f2b" stroke="#3e2663" strokeWidth="2" />
    {/* Locking steel bolts */}
    <rect x="29" y="58" width="16" height="14" rx="4" fill="#8a5cf5" />
    <rect x="29" y="103" width="16" height="14" rx="4" fill="#c06cff" />
    <rect x="29" y="148" width="16" height="14" rx="4" fill="#8a5cf5" />
    <rect x="235" y="68" width="16" height="24" rx="4" fill="#3e2663" />
    <rect x="235" y="128" width="16" height="24" rx="4" fill="#3e2663" />
    {/* Inner locker vault dial */}
    <circle cx="140" cy="110" r="48" fill="#241438" stroke="#b99aff" strokeWidth="2" strokeDasharray="6 4" />
    <circle cx="140" cy="110" r="34" fill="#140b1e" stroke="#c06cff" strokeWidth="2.5" />
    <path d="M140 76 V88 M140 132 V144 M106 110 H118 M162 110 H174" stroke="#f3ebff" strokeWidth="2.5" strokeLinecap="round" />
    <circle cx="140" cy="110" r="10" fill="#c06cff" />
    <circle cx="140" cy="110" r="4" fill="#140b1e" />
    {/* Top status pills */}
    <rect x="54" y="44" width="52" height="10" rx="5" fill="#2d1946" />
    <circle cx="63" cy="49" r="3" fill="#22C55E" />
    <rect x="70" y="47" width="28" height="4" rx="2" fill="#c9a9ff" opacity="0.7" />
    <text x="140" y="176" textAnchor="middle" fill="#b99aff" fontSize="9" fontFamily="DM Mono, monospace" letterSpacing="1.8">
      WORKER DEK SEALED
    </text>
  </svg>
);

/**
 * Precision rotary combination dial representing calibrated Argon2id key derivation rounds.
 */
export const CombinationDialArt: React.FC<ArtworkProps> = ({ className = 'w-full h-auto' }) => (
  <svg viewBox="0 0 280 220" fill="none" xmlns="http://www.w3.org/2000/svg" className={className}>
    <circle cx="140" cy="110" r="88" fill="#140b1e" stroke="#3e2663" strokeWidth="2" />
    <circle cx="140" cy="110" r="72" fill="#1c0f2b" stroke="#8a5cf5" strokeWidth="2" strokeDasharray="10 6" />
    {Array.from({ length: 24 }).map((_, i) => {
      const a = (i * 15 * Math.PI) / 180;
      const r1 = 62;
      const r2 = i % 3 === 0 ? 52 : 57;
      return (
        <line
          key={i}
          x1={140 + r1 * Math.cos(a)}
          y1={110 + r1 * Math.sin(a)}
          x2={140 + r2 * Math.cos(a)}
          y2={110 + r2 * Math.sin(a)}
          stroke={i % 3 === 0 ? '#c06cff' : '#7c4dff'}
          strokeWidth={i % 3 === 0 ? 2.2 : 1.2}
          strokeLinecap="round"
        />
      );
    })}
    <circle cx="140" cy="110" r="40" fill="#241438" stroke="#c06cff" strokeWidth="2.5" />
    <polygon points="140,76 146,88 134,88" fill="#f3ebff" />
    <circle cx="140" cy="110" r="14" fill="#140b1e" stroke="#b99aff" strokeWidth="2" />
    <circle cx="140" cy="110" r="5" fill="#c06cff" />
    <text x="140" y="210" textAnchor="middle" fill="#c9a9ff" fontSize="9" fontFamily="DM Mono, monospace" letterSpacing="1.6">
      ARGON2ID13 · 19–64 MiB
    </text>
  </svg>
);

/**
 * Multi-layered cryptographic padlock with Poly1305 authentication notch.
 */
export const CryptographicPadlockArt: React.FC<ArtworkProps> = ({ className = 'w-full h-auto' }) => (
  <svg viewBox="0 0 280 220" fill="none" xmlns="http://www.w3.org/2000/svg" className={className}>
    {/* Shackle */}
    <path
      d="M96 96 V66 C96 41.7 115.7 22 140 22 C164.3 22 184 41.7 184 66 V96"
      stroke="#b99aff"
      strokeWidth="14"
      strokeLinecap="round"
    />
    <path
      d="M96 96 V66 C96 41.7 115.7 22 140 22 C164.3 22 184 41.7 184 66 V96"
      stroke="#140b1e"
      strokeWidth="6"
      strokeLinecap="round"
    />
    {/* Lock Body */}
    <rect x="64" y="88" width="152" height="110" rx="22" fill="#140b1e" stroke="#c06cff" strokeWidth="2.5" />
    <rect x="76" y="100" width="128" height="86" rx="14" fill="#241438" stroke="#3e2663" strokeWidth="1.5" />
    {/* Keyhole + circuit pins */}
    <circle cx="140" cy="134" r="14" fill="#140b1e" stroke="#c06cff" strokeWidth="2.5" />
    <path d="M135 144 L145 144 L148 166 L132 166 Z" fill="#c06cff" />
    <path d="M88 134 H116 M164 134 H192" stroke="#8a5cf5" strokeWidth="2" strokeDasharray="4 3" />
    <circle cx="88" cy="134" r="3" fill="#f3ebff" />
    <circle cx="192" cy="134" r="3" fill="#f3ebff" />
  </svg>
);

/**
 * Dual-wrapped key capsule illustrating independent Primary & Recovery AAD envelopes.
 */
export const KeyCapsuleArt: React.FC<ArtworkProps> = ({ className = 'w-full h-auto' }) => (
  <svg viewBox="0 0 280 220" fill="none" xmlns="http://www.w3.org/2000/svg" className={className}>
    <rect x="26" y="34" width="228" height="152" rx="24" fill="#140b1e" stroke="#8a5cf5" strokeWidth="2" />
    {/* Dual AAD shells */}
    <rect x="44" y="54" width="88" height="112" rx="14" fill="#1c0f2b" stroke="#c06cff" strokeWidth="2" />
    <rect x="148" y="54" width="88" height="112" rx="14" fill="#1c0f2b" stroke="#b99aff" strokeWidth="2" />
    {/* Inner DEK bridge */}
    <rect x="114" y="96" width="52" height="28" rx="14" fill="#c06cff" stroke="#140b1e" strokeWidth="3" />
    <circle cx="140" cy="110" r="5" fill="#140b1e" />
    <text x="88" y="88" textAnchor="middle" fill="#f3ebff" fontSize="10" fontFamily="DM Mono, monospace" fontWeight="bold">
      PRIMARY
    </text>
    <text x="88" y="104" textAnchor="middle" fill="#c9a9ff" fontSize="8" fontFamily="DM Mono, monospace">
      ev + salt
    </text>
    <text x="192" y="88" textAnchor="middle" fill="#f3ebff" fontSize="10" fontFamily="DM Mono, monospace" fontWeight="bold">
      RECOVERY
    </text>
    <text x="192" y="104" textAnchor="middle" fill="#c9a9ff" fontSize="8" fontFamily="DM Mono, monospace">
      rv + rsalt
    </text>
    <text x="140" y="154" textAnchor="middle" fill="#b99aff" fontSize="8.5" fontFamily="DM Mono, monospace">
      256-BIT DEK WRAP
    </text>
  </svg>
);
