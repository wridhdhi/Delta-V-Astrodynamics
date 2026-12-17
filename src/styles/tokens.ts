/**
 * Design tokens: the one source for colours and material settings.
 * Tailwind (tailwind.config.ts) and the Three.js scene both read from here.
 */

/**
 * Text colours. Only ink and muted on the light UI; the onDark pair is only for
 * scene labels drawn over the dark Space sky (Settings), where ink cannot be read.
 */
export const text = {
  ink: '#111827',
  muted: '#6B7280',
  onDark: '#F3F4F6',
  onDarkMuted: '#9CA3AF',
} as const

/** Accents: only for active states, mesh highlights and status pills. */
export const accent = {
  /** Active, burning. Fill only: fails contrast as text on white. */
  orange: '#FF6B00',
  /** Selected, target, info. */
  blue: '#1D4ED8',
  /** Danger, abort. */
  red: '#EF4444',
  /** OK, goal met. Fill only: fails contrast as text on white. */
  emerald: '#10B981',
} as const

/** Neutral surfaces, borders and hairlines (never used for text). */
export const neutral = {
  bg: '#ECEEF1',
  bgCenter: '#F7F8FA',
  line: '#E5E7EB',
  lineStrong: '#D1D5DB',
  fill: '#F3F4F6',
  fillSoft: '#F9FAFB',
  stroke: '#9CA3AF',
  kbdDark: '#374151',
} as const

/** Fuel mesh colours per stage. */
export const fuel = {
  stage1: accent.orange,
  stage2: accent.blue,
  boosters: accent.emerald,
} as const

/** Three.js material settings. */
export const material = {
  clay: { color: '#FFFFFF', roughness: 0.85, metalness: 0 },
  shell: { color: '#FFFFFF', transmission: 0.6, roughness: 0.2, thickness: 0.1, ior: 1.3 },
} as const
