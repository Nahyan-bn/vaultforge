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

  const primaryColor = variant === 'monochrome' ? '#f3ebff' : '#8a5cf5';
  const orchidColor = variant === 'monochrome' ? '#c9a9ff' : '#c06cff';
  const lavenderColor = variant === 'monochrome' ? '#f3ebff' : '#b99aff';
  const forgeSpark = variant === 'monochrome' ? '#f3ebff' : '#f3ebff';

  const SymbolSVG = (
    <div
      className={`relative inline-flex items-center justify-center shrink-0 ${
        glow ? 'drop-shadow-[0_0_12px_rgba(192,108,255,0.45)]' : ''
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
        {/* Outer Hexagonal Vault Shell */}
        <polygon
          points="50,6 90,28 90,72 50,94 10,72 10,28"
          fill="#1c0f2b"
          stroke={orchidColor}
          strokeWidth="3.5"
          strokeLinejoin="round"
        />

        {/* Mid Mechanical Interlock Ring */}
        <polygon
          points="50,18 78,33 78,67 50,82 22,67 22,33"
          fill="#241438"
          stroke={primaryColor}
          strokeWidth="2.5"
          strokeDasharray="6 3"
          strokeLinejoin="round"
        />

        {/* Central Keyhole Core */}
        <circle
          cx="50"
          cy="46"
          r="10"
          fill="#140b1e"
          stroke={lavenderColor}
          strokeWidth="3"
        />
        <polygon
          points="46,48 54,48 57,68 43,68"
          fill="#140b1e"
          stroke={lavenderColor}
          strokeWidth="2"
        />

        {/* Forge Spark */}
        <path
          d="M50,42 L52,47 L50,51 L48,47 Z"
          fill={forgeSpark}
          className="animate-pulse"
        />

        {/* Precision Rivets */}
        <circle cx="50" cy="11" r="2.5" fill={orchidColor} />
        <circle cx="85" cy="30" r="2.5" fill={orchidColor} />
        <circle cx="85" cy="70" r="2.5" fill={orchidColor} />
        <circle cx="50" cy="89" r="2.5" fill={orchidColor} />
        <circle cx="15" cy="70" r="2.5" fill={orchidColor} />
        <circle cx="15" cy="30" r="2.5" fill={orchidColor} />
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
          <span className={`font-display font-bold tracking-wider ${textClass} text-white`}>
            VAULT<span className="text-cyber-cyan">FORGE</span>
          </span>
          <span
            className={`px-1.5 py-0.5 rounded border border-cyber-cyan/40 bg-cyber-cyan/15 font-mono text-cyber-cyan font-semibold uppercase tracking-widest ${badgeClass}`}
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
