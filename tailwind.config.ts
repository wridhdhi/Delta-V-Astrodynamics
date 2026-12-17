import type { Config } from 'tailwindcss'
import animate from 'tailwindcss-animate'
import { accent, neutral, text } from './src/styles/tokens'

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: text.ink,
        muted: text.muted,
        'on-dark': text.onDark,
        'on-dark-muted': text.onDarkMuted,
        orange: { DEFAULT: accent.orange },
        blue: { DEFAULT: accent.blue },
        red: { DEFAULT: accent.red },
        emerald: { DEFAULT: accent.emerald },
        canvas: neutral.bg,
        line: { DEFAULT: neutral.line, strong: neutral.lineStrong },
        fill: { DEFAULT: neutral.fill, soft: neutral.fillSoft },
        stroke: neutral.stroke,
        'kbd-dark': neutral.kbdDark,
        // shadcn/ui semantic names, mapped to the palette above.
        border: neutral.line,
        input: neutral.line,
        ring: accent.blue,
        background: '#FFFFFF',
        foreground: text.ink,
        primary: { DEFAULT: text.ink, foreground: '#FFFFFF' },
        secondary: { DEFAULT: neutral.fill, foreground: text.ink },
        destructive: { DEFAULT: accent.red, foreground: '#FFFFFF' },
        'muted-foreground': text.muted,
        accent: { DEFAULT: neutral.fill, foreground: text.ink },
        popover: { DEFAULT: '#FFFFFF', foreground: text.ink },
      },
      fontFamily: {
        sans: ['"Inter Variable"', 'Inter', 'system-ui', 'sans-serif'],
      },
      fontSize: {
        '2xs': ['11px', '1.3'],
        xs: ['12px', '1.4'],
        sm: ['13px', '1.45'],
        base: ['14px', '1.5'],
        md: ['15px', '1.4'],
      },
      boxShadow: {
        card: '0 8px 30px rgb(0,0,0,0.04)',
        seg: '0 1px 3px rgba(0,0,0,.08)',
      },
      backgroundImage: {
        stripes:
          'repeating-linear-gradient(135deg, rgba(17,24,39,.05) 0 6px, transparent 6px 12px)',
        'stripes-on':
          'repeating-linear-gradient(135deg, rgba(255,107,0,.10) 0 6px, transparent 6px 12px)',
      },
      keyframes: {
        pulse: { '0%,100%': { opacity: '1' }, '50%': { opacity: '.3' } },
      },
      animation: {
        'dot-pulse': 'pulse 1.2s infinite',
      },
    },
  },
  plugins: [animate],
} satisfies Config
