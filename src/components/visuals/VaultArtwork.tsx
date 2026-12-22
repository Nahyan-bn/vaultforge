import React from 'react';

interface ArtworkProps {
  className?: string;
}

/**
 * Architectural digital safe locker with locking bolts and inner Poly1305 seal.
 */
export const VaultLockerArt: React.FC<ArtworkProps> = ({ className = 'w-full h-auto' }) => (
  <svg viewBox="0 0 280 220" fill="none" xmlns="http://www.w3.org/2000/svg" className={className}>
    <rect x="24" y="18" width="232" height="184" rx="22" fill="#090B0E" stroke="#D4AF37" strokeWidth="2.5" />
    <rect x="40" y="34" width="200" height="152" rx="14" fill="#161A20" stroke="#2A313C" strokeWidth="2" />
    {/* Locking steel bolts */}
    <rect x="29" y="58" width="16" height="14" rx="4" fill="#B8922B" />
    <rect x="29" y="103" width="16" height="14" rx="4" fill="#D4AF37" />
    <rect x="29" y="148" width="16" height="14" rx="4" fill="#B8922B" />
    <rect x="235" y="68" width="16" height="24" rx="4" fill="#2A313C" />
    <rect x="235" y="128" width="16" height="24" rx="4" fill="#2A313C" />
    {/* Inner locker vault dial */}
    <circle cx="140" cy="110" r="48" fill="#1F242D" stroke="#F2D272" strokeWidth="2" strokeDasharray="6 4" />
    <circle cx="140" cy="110" r="34" fill="#090B0E" stroke="#D4AF37" strokeWidth="2.5" />
    <path d="M140 76 V88 M140 132 V144 M106 110 H118 M162 110 H174" stroke="#F8FAFC" strokeWidth="2.5" strokeLinecap="round" />
    <circle cx="140" cy="110" r="10" fill="#D4AF37" />
    <circle cx="140" cy="110" r="4" fill="#090B0E" />
    {/* Top status pills */}
    <rect x="54" y="44" width="52" height="10" rx="5" fill="#272E39" />
    <circle cx="63" cy="49" r="3" fill="#22C55E" />
    <rect x="70" y="47" width="28" height="4" rx="2" fill="#A1A9B8" opacity="0.7" />
    <text x="140" y="176" textAnchor="middle" fill="#F2D272" fontSize="9" fontFamily="DM Mono, monospace" letterSpacing="1.8">
      WORKER DEK SEALED
    </text>
  </svg>
);

/**
 * Precision rotary combination dial representing calibrated Argon2id key derivation rounds.
 */
export const CombinationDialArt: React.FC<ArtworkProps> = ({ className = 'w-full h-auto' }) => (
  <svg viewBox="0 0 280 220" fill="none" xmlns="http://www.w3.org/2000/svg" className={className}>
    <circle cx="140" cy="110" r="88" fill="#090B0E" stroke="#2A313C" strokeWidth="2" />
    <circle cx="140" cy="110" r="72" fill="#161A20" stroke="#B8922B" strokeWidth="2" strokeDasharray="10 6" />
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
          stroke={i % 3 === 0 ? '#D4AF37' : '#667080'}
          strokeWidth={i % 3 === 0 ? 2.2 : 1.2}
          strokeLinecap="round"
        />
      );
    })}
    <circle cx="140" cy="110" r="40" fill="#1F242D" stroke="#D4AF37" strokeWidth="2.5" />
    <polygon points="140,76 146,88 134,88" fill="#F8FAFC" />
    <circle cx="140" cy="110" r="14" fill="#090B0E" stroke="#F2D272" strokeWidth="2" />
    <circle cx="140" cy="110" r="5" fill="#D4AF37" />
    <text x="140" y="210" textAnchor="middle" fill="#A1A9B8" fontSize="9" fontFamily="DM Mono, monospace" letterSpacing="1.6">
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
      stroke="#F2D272"
      strokeWidth="14"
      strokeLinecap="round"
    />
    <path
      d="M96 96 V66 C96 41.7 115.7 22 140 22 C164.3 22 184 41.7 184 66 V96"
      stroke="#090B0E"
      strokeWidth="6"
      strokeLinecap="round"
    />
    {/* Lock Body */}
    <rect x="64" y="88" width="152" height="110" rx="22" fill="#090B0E" stroke="#D4AF37" strokeWidth="2.5" />
    <rect x="76" y="100" width="128" height="86" rx="14" fill="#1F242D" stroke="#2A313C" strokeWidth="1.5" />
    {/* Keyhole + circuit pins */}
    <circle cx="140" cy="134" r="14" fill="#090B0E" stroke="#D4AF37" strokeWidth="2.5" />
    <path d="M135 144 L145 144 L148 166 L132 166 Z" fill="#D4AF37" />
    <path d="M88 134 H116 M164 134 H192" stroke="#B8922B" strokeWidth="2" strokeDasharray="4 3" />
    <circle cx="88" cy="134" r="3" fill="#F8FAFC" />
    <circle cx="192" cy="134" r="3" fill="#F8FAFC" />
  </svg>
);

/**
 * Dual-wrapped key capsule illustrating independent Primary & Recovery AAD envelopes.
 */
export const KeyCapsuleArt: React.FC<ArtworkProps> = ({ className = 'w-full h-auto' }) => (
  <svg viewBox="0 0 280 220" fill="none" xmlns="http://www.w3.org/2000/svg" className={className}>
    <rect x="26" y="34" width="228" height="152" rx="24" fill="#090B0E" stroke="#667080" strokeWidth="2" />
    {/* Dual AAD shells */}
    <rect x="44" y="54" width="88" height="112" rx="14" fill="#161A20" stroke="#D4AF37" strokeWidth="2" />
    <rect x="148" y="54" width="88" height="112" rx="14" fill="#161A20" stroke="#F2D272" strokeWidth="2" />
    {/* Inner DEK bridge */}
    <rect x="114" y="96" width="52" height="28" rx="14" fill="#D4AF37" stroke="#090B0E" strokeWidth="3" />
    <circle cx="140" cy="110" r="5" fill="#090B0E" />
    <text x="88" y="88" textAnchor="middle" fill="#F8FAFC" fontSize="10" fontFamily="DM Mono, monospace" fontWeight="bold">
      PRIMARY
    </text>
    <text x="88" y="104" textAnchor="middle" fill="#A1A9B8" fontSize="8" fontFamily="DM Mono, monospace">
      ev + salt
    </text>
    <text x="192" y="88" textAnchor="middle" fill="#F8FAFC" fontSize="10" fontFamily="DM Mono, monospace" fontWeight="bold">
      RECOVERY
    </text>
    <text x="192" y="104" textAnchor="middle" fill="#A1A9B8" fontSize="8" fontFamily="DM Mono, monospace">
      rv + rsalt
    </text>
    <text x="140" y="154" textAnchor="middle" fill="#F2D272" fontSize="8.5" fontFamily="DM Mono, monospace">
      256-BIT DEK WRAP
    </text>
  </svg>
);
