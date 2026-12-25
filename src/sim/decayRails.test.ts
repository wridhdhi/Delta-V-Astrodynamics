import { describe, expect, it } from 'vitest'
import { DEG, MU, OMEGA_EARTH, R_EARTH } from './constants'
import { DecayRails } from './decayRails'
import { stateForMean, type J2Field } from './meanElements'
import { ballisticCoefficient, DRAG_SAIL, J2_EARTH, orbitLifetime, solarCycle, YEAR } from './perturbations'
import type { Vec3 } from './vec3'

const FIELD: J2Field = { mu: MU, R: R_EARTH, J2: J2_EARTH }
const FLOOR = R_EARTH + 141_000

function decayYears(B: number, phase: number): number {
  const solar = solarCycle(undefined, undefined, phase)
  const rails = new DecayRails({ field: FIELD, ballistic: () => B, solar, omega: OMEGA_EARTH })
  const s = stateForMean(R_EARTH + 750e3, 0, 98.39 * DEG, 0, 0, 0, FIELD)
  const r: Vec3 = [...s.r], v: Vec3 = [...s.v]
  let t = 0
  for (let k = 0; k < 400 && rails.reentryT === null; k++) {
    const dt = rails.propagate(r, v, t, YEAR, FLOOR)
    if (!(dt > 0)) break
    t += dt
  }
  return rails.reentryT === null ? Infinity : rails.reentryT / YEAR
}

describe('decades warp (averaged drag decay on rails)', () => {
  const bare = ballisticCoefficient(150, 1)
  const sail = ballisticCoefficient(150 + DRAG_SAIL.mass, 1 + DRAG_SAIL.area)

  it('a 150 kg, 1 m² satellite at 750 km re-enters in ≈ 111 years (cycle from minimum), as orbitLifetime says', () => {
    const flown = decayYears(bare, 0)
    const model = orbitLifetime(750e3, 750e3, bare, solarCycle(), { inc: 98.39 * DEG, reentryAlt: 141e3 }).years
    expect(flown).toBeGreaterThan(100)
    expect(flown).toBeLessThan(120)
    expect(Math.abs(flown - model) / model).toBeLessThan(0.02)
  })

  it('with the sail deployed: ≈ 11.3 years from either phase of the cycle', () => {
    for (const phase of [0, 0.5]) {
      const flown = decayYears(sail, phase)
      expect(flown).toBeGreaterThan(10)
      expect(flown).toBeLessThan(12.5)
    }
  })

  it('stops on the floor and then refuses to move on', () => {
    const rails = new DecayRails({ field: FIELD, ballistic: () => sail, solar: solarCycle(), omega: OMEGA_EARTH })
    const s = stateForMean(R_EARTH + 400e3, 0, 51.6 * DEG, 0, 0, 0, FIELD)
    const r: Vec3 = [...s.r], v: Vec3 = [...s.v]
    const dt = rails.propagate(r, v, 0, 50 * YEAR, FLOOR)
    expect(dt).toBeLessThan(50 * YEAR)
    expect(rails.reentryT).toBeCloseTo(dt, 6)
    expect(rails.apsides()!.pe).toBeCloseTo(141_000, -2)
    expect(rails.propagate(r, v, dt, YEAR, FLOOR)).toBe(0)
  })
})
