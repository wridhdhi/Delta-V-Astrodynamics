import { describe, expect, it } from 'vitest'
import { BODIES } from '@/sim/bodies'
import { skyDarkness, skyPressure } from './skyState'

describe('Space sky darkness', () => {
  it('is black on the pad of an airless world, and day on the pad of a world with air', () => {
    expect(skyDarkness(0, 0, skyPressure(BODIES.pebble))).toBe(1)
    expect(skyDarkness(0, 0, skyPressure(BODIES.leadmoon))).toBe(1)
    expect(skyDarkness(0, 0, skyPressure(BODIES.moon))).toBe(1)
    expect(skyDarkness(0, 0, skyPressure(BODIES.earth))).toBeCloseTo(0, 9)
    expect(skyDarkness(0, 0, skyPressure(BODIES.soup))).toBeCloseTo(0, 9)
  })

  it('is day on the pad, black above the air, and space at Orbit zoom from anywhere', () => {
    expect(skyDarkness(0, 0)).toBeCloseTo(0, 9)
    expect(skyDarkness(-5, 0)).toBeCloseTo(0, 9)
    expect(skyDarkness(10_000, 0)).toBeGreaterThan(0.3)
    expect(skyDarkness(10_000, 0)).toBeLessThan(0.6)
    expect(skyDarkness(60_000, 0)).toBeGreaterThan(0.9)
    expect(skyDarkness(0, 2)).toBe(1)
    // Darkens steadily with height.
    let prev = 0
    for (let h = 0; h <= 80_000; h += 2_000) {
      const d = skyDarkness(h, 0)
      expect(d).toBeGreaterThanOrEqual(prev)
      prev = d
    }
  })
})
