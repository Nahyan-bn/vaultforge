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
          bg: '#140b1e',
          bgSecondary: '#1c0f2b',
          card: '#241438',
          elevated: '#2d1946',
          border: '#3e2663',
          borderHover: '#7c4dff',
          primary: '#8a5cf5',
          primaryHover: '#a077ff',
          cyan: '#c06cff',
          violet: '#b99aff',
          success: '#22C55E',
          warning: '#F59E0B',
          danger: '#FF4D6D',
          text: '#f3ebff',
          muted: '#c9a9ff',
          faint: '#8368ab'
        }
      },
      fontFamily: {
        sans: ['DM Sans', 'Inter', 'system-ui', 'sans-serif'],
        display: ['DM Sans', 'Space Grotesk', 'sans-serif'],
        serif: ['Playfair Display', 'Georgia', 'serif'],
        mono: ['DM Mono', 'JetBrains Mono', 'Consolas', 'monospace']
      },
      boxShadow: {
        'cyber-sm': '0 2px 10px -2px rgba(20, 11, 30, 0.75), 0 0 0 1px rgba(192, 108, 255, 0.14)',
        'cyber': '0 10px 28px -4px rgba(20, 11, 30, 0.85), 0 0 0 1px rgba(138, 92, 245, 0.24)',
        'cyber-glow': '0 0 28px -4px rgba(192, 108, 255, 0.34), 0 0 12px rgba(138, 92, 245, 0.24)',
        'cyber-violet': '0 0 28px -4px rgba(185, 154, 255, 0.28)'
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
