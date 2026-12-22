/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        cyber: {
          bg: '#090B0E',
          bgSecondary: '#161A20',
          card: '#1F242D',
          elevated: '#272E39',
          border: '#2A313C',
          borderElevated: '#343C49',
          borderInput: '#667080',
          borderHover: '#D4AF37',
          accent: '#D4AF37',
          accentLight: '#F2D272',
          accentDeep: '#B8922B',
          // Legacy token aliases mapped to the strict 3-gold system:
          primary: '#D4AF37',      // alias -> accent (Base Gold)
          primaryHover: '#F2D272', // alias -> accentLight (Light Gold)
          cyan: '#D4AF37',         // legacy alias (formerly orchid/cyan) -> accent (Base Gold)
          violet: '#F2D272',       // legacy alias (formerly lavender/acid) -> accentLight (Light Gold)
          success: '#22C55E',
          warning: '#FB923C',
          danger: '#FF637E',       // lightened slightly from #FF4D6D for >= 4.5:1 AA on #272E39
          text: '#F8FAFC',
          muted: '#A1A9B8',
          faint: '#949CAA'
        }
      },
      fontFamily: {
        sans: ['DM Sans', 'Inter', 'system-ui', 'sans-serif'],
        display: ['DM Sans', 'Space Grotesk', 'sans-serif'],
        serif: ['Playfair Display', 'Georgia', 'serif'],
        mono: ['DM Mono', 'JetBrains Mono', 'Consolas', 'monospace']
      },
      boxShadow: {
        'cyber-sm': '0 2px 10px -2px rgba(5, 6, 8, 0.8), 0 0 0 1px rgba(212, 175, 55, 0.12)',
        'cyber': '0 10px 26px -4px rgba(5, 6, 8, 0.88), 0 0 0 1px rgba(212, 175, 55, 0.16)',
        'cyber-glow': '0 0 18px -4px rgba(212, 175, 55, 0.18), 0 0 8px rgba(242, 210, 114, 0.12)',
        'cyber-violet': '0 0 16px -4px rgba(242, 210, 114, 0.16)'
      },
      animation: {
        'pulse-slow': 'pulse 4s cubic-bezier(0.4, 0, 0.6, 1) infinite',
        'spin-slow': 'spin 20s linear infinite',
        'radar-sweep': 'sweep 4s linear infinite',
      },
      keyframes: {
        sweep: {
          '0%': { transform: 'rotate(0deg)' },
          '100%': { transform: 'rotate(360deg)' },
        }
      }
    },
  },
  plugins: [],
}
