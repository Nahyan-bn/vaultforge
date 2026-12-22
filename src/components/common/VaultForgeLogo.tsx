import React from 'react';

interface LogoProps {
  size?: 'sm' | 'md' | 'lg' | 'xl';
  variant?: 'full' | 'compact' | 'monochrome' | 'icon';
  className?: string;
  glow?: boolean;
}

export const VaultForgeLogo: React.FC<LogoProps> = ({
  size = 'md',
  variant = 'full',
  className = '',
  glow = true
}) => {
  const sizeMap = {
    sm: { symbol: 24, text: 'text-lg', badge: 'text-[9px]' },
    md: { symbol: 32, text: 'text-xl', badge: 'text-[10px]' },
    lg: { symbol: 48, text: 'text-3xl', badge: 'text-xs' },
    xl: { symbol: 64, text: 'text-4xl', badge: 'text-sm' },
  };

  const { symbol: px, text: textClass, badge: badgeClass } = sizeMap[size];
  const gradId = `vfGoldLogoGrad-${size}-${variant}`;

  const primaryStroke = variant === 'monochrome' ? '#A1A9B8' : '#B8922B';
  const metallicRef = variant === 'monochrome' ? '#F8FAFC' : `url(#${gradId})`;
  const rivetFill = variant === 'monochrome' ? '#F8FAFC' : '#D4AF37';
  const forgeSpark = '#F8FAFC';

  const SymbolSVG = (
    <div
      className={`relative inline-flex items-center justify-center shrink-0 ${
        glow ? 'drop-shadow-[0_0_8px_rgba(212,175,55,0.18)]' : ''
      }`}
    >
      <svg
        width={px}
        height={px}
        viewBox="0 0 100 100"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="transition-transform duration-300 hover:rotate-6"
      >
        <defs>
          <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#F2D272" />
            <stop offset="50%" stopColor="#D4AF37" />
            <stop offset="100%" stopColor="#B8922B" />
          </linearGradient>
        </defs>

        {/* Outer Hexagonal Vault Shell */}
        <polygon
          points="50,6 90,28 90,72 50,94 10,72 10,28"
          fill="#161A20"
          stroke={metallicRef}
          strokeWidth="3.5"
          strokeLinejoin="round"
        />

        {/* Mid Mechanical Interlock Ring */}
        <polygon
          points="50,18 78,33 78,67 50,82 22,67 22,33"
          fill="#1F242D"
          stroke={primaryStroke}
          strokeWidth="2.5"
          strokeDasharray="6 3"
          strokeLinejoin="round"
        />

        {/* Central Keyhole Core */}
        <circle
          cx="50"
          cy="46"
          r="10"
          fill="#090B0E"
          stroke={metallicRef}
          strokeWidth="3"
        />
        <polygon
          points="46,48 54,48 57,68 43,68"
          fill="#090B0E"
          stroke={metallicRef}
          strokeWidth="2"
        />

        {/* Forge Spark */}
        <path
          d="M50,42 L52,47 L50,51 L48,47 Z"
          fill={forgeSpark}
          className="animate-pulse"
        />

        {/* Precision Rivets */}
        <circle cx="50" cy="11" r="2.5" fill={rivetFill} />
        <circle cx="85" cy="30" r="2.5" fill={rivetFill} />
        <circle cx="85" cy="70" r="2.5" fill={rivetFill} />
        <circle cx="50" cy="89" r="2.5" fill={rivetFill} />
        <circle cx="15" cy="70" r="2.5" fill={rivetFill} />
        <circle cx="15" cy="30" r="2.5" fill={rivetFill} />
      </svg>
    </div>
  );

  if (variant === 'compact' || variant === 'icon') {
    return (
      <div className={`inline-flex items-center ${className}`}>
        {SymbolSVG}
      </div>
    );
  }

  return (
    <div className={`inline-flex items-center gap-3 select-none ${className}`}>
      {SymbolSVG}
      <div className="flex flex-col leading-none">
        <div className="flex items-center gap-1.5">
          <span className={`font-display font-bold tracking-wider ${textClass} text-cyber-text`}>
            VAULT<span className="text-cyber-accent">FORGE</span>
          </span>
          <span
            className={`px-1.5 py-0.5 rounded border border-cyber-accent/40 bg-cyber-accent/15 font-mono text-cyber-accentLight font-semibold uppercase tracking-widest ${badgeClass}`}
          >
            V2
          </span>
        </div>
        <span className="text-[10px] tracking-wider text-cyber-muted font-mono uppercase mt-0.5">
          Zero-Knowledge Vault
        </span>
      </div>
    </div>
  );
};
