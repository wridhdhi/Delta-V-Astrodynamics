import { describe, expect, it } from 'vitest'
import { density, dynamicPressure, ispAt, pressureRatio } from './atmosphere'

describe('atmosphere', () => {
  it('is 1.225 kg/m³ at sea level and falls by e per 7.2 km', () => {
    expect(density(0)).toBe(1.225)
    expect(density(7_200)).toBeCloseTo(1.225 / Math.E, 12)
  })

  it('is cut off above 140 km', () => {
    expect(density(139_999)).toBeGreaterThan(0)
    expect(density(140_000)).toBe(0)
    expect(pressureRatio(300_000)).toBe(0)
  })

  it('gives q = ½ρv²', () => {
    expect(dynamicPressure(0, 100)).toBeCloseTo(0.5 * 1.225 * 100 * 100, 9)
  })

  it('interpolates Isp linearly with pressure', () => {
    expect(ispAt(311, 340, 1)).toBe(311)
    expect(ispAt(311, 340, 0)).toBe(340)
    expect(ispAt(311, 340, 0.5)).toBeCloseTo(325.5, 9)
  })
})
