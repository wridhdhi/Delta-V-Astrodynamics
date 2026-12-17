import { describe, expect, it } from 'vitest'
import { curlNoise } from './flowField'

function field(x: number, y: number, z: number, t = 0.7): number[] {
  const v = [0, 0, 0]
  curlNoise(x, y, z, t, v)
  return v
}

describe('curlNoise (Flow smoke field)', () => {
  it('has no divergence, so the smoke neither bunches up nor thins out', () => {
    const h = 1e-4
    for (const [x, y, z] of [[0.3, -1.2, 2.5], [10.1, 4.4, -7.3], [-3.3, 0.05, 0.9], [1234.5, -99.1, 42]] as const) {
      const div =
        (field(x + h, y, z)[0]! - field(x - h, y, z)[0]!) / (2 * h) +
        (field(x, y + h, z)[1]! - field(x, y - h, z)[1]!) / (2 * h) +
        (field(x, y, z + h)[2]! - field(x, y, z - h)[2]!) / (2 * h)
      expect(Math.abs(div)).toBeLessThan(1e-6)
    }
  })

  it('is bounded, not still, and varies from place to place', () => {
    let max = 0, sum = 0
    const first = field(0, 0, 0)
    let differs = false
    for (let i = 0; i < 200; i++) {
      const v = field(i * 0.37, Math.sin(i) * 5, i * -0.21)
      const s = Math.hypot(v[0]!, v[1]!, v[2]!)
      max = Math.max(max, s)
      sum += s
      if (Math.abs(v[0]! - first[0]!) > 0.1) differs = true
    }
    expect(max).toBeLessThan(2 * (1 + 0.55 + 0.3) * Math.sqrt(3))
    expect(sum / 200).toBeGreaterThan(0.3)
    expect(differs).toBe(true)
  })
})
