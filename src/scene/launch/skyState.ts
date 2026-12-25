import { create } from 'zustand'
import { pressureRatio } from '@/sim/atmosphere'
import type { Body } from '@/sim/bodies'
import { smoothstep } from './view'

/** Backdrops (display only). */
export const SKY = {
  /** Space mode on the ground: a pale daylight sky. */
  day: '#D9E3EF',
  /** On the way up: a deep blue, reached at darkness duskAt. */
  dusk: '#2C4670',
  duskAt: 0.55,
  /** Space mode high up or zoomed out. */
  space: '#0A0E17',
} as const

/** How dark the sky is now, 0 (day / light mode) … 1 (space). Written by <Sky>, read by the scene every frame. */
export const sky = { dark: 0 }

/** The HTML labels over the scene flip to light text when the sky is dark (with hysteresis, so they do not flicker). */
export const useSkyDark = create<{ dark: boolean }>(() => ({ dark: false }))

/** No air at any height: an airless world's sky is black on the pad. */
const NO_AIR = (): number => 0

/** The pressure profile the sky reads for a body: its own air, or none on an airless world (Pebble, Lead Moon, the Moon). */
export function skyPressure(body: Pick<Body, 'atmosphere'>): (h: number) => number {
  return body.atmosphere ? body.atmosphere.pressureRatio : NO_AIR
}

/**
 * Darkness of the Space backdrop: the air thins with the camera's altitude
 * (a pale sky on the pad, near-black by ~40 km), and zooming out to Orbit
 * shows space whatever the altitude.
 */
export function skyDarkness(altitude: number, zoom: number, pressure: (h: number) => number = pressureRatio): number {
  // Air thicker than Earth's at sea level (Soup, 3 bar) stays a day sky: the ratio is clamped at 1.
  const air = 1 - Math.pow(Math.min(1, pressure(Math.max(0, altitude))), 0.4)
  return Math.max(Math.min(1, air), smoothstep(0.6, 1.6, zoom))
}
