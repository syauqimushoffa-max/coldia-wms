/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: 'class',
  content: ['./src/**/*.{js,ts,jsx,tsx,mdx}'],
  theme: {
    extend: {
      colors: {
        bg: '#1f1f23',
        panel: '#222226',
        panel2: '#26262b',
        border: '#33333b',
        accent: '#fb923c',
        accent2: '#f5f5f5',
        accent3: '#f5f5f5',
        warn: '#ffc235',
        dim: '#a8a8ad',
        wtext: '#ededf0',
      },
      fontFamily: {
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
        cond: ['Fraunces', 'ui-serif', 'Georgia', 'Times New Roman', 'serif'],
        sans: ['Fraunces', 'ui-serif', 'Georgia', 'Times New Roman', 'serif'],
      },
      animation: {
        marquee: 'marquee 10s linear infinite',
      },
      keyframes: {
        marquee: {
          '0%': { transform: 'translateX(100%)' },
          '100%': { transform: 'translateX(-100%)' },
        },
        shake: {
          '0%, 100%': { transform: 'translateX(0)' },
          '20%, 60%': { transform: 'translateX(-6px)' },
          '40%, 80%': { transform: 'translateX(6px)' },
        },
      },
    },
  },
  plugins: [],
};
