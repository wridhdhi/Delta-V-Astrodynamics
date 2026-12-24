import { describe, expect, it } from 'vitest'
import { G0, MU, OMEGA_EARTH, R_EARTH } from './constants'
import {
  ascentVehicle, bestAscent, circularSpeedAt, GRAVIS_25, GRAVIS_25_IRON, HEAVY_WORLD, heavyStackDeltaV,
  liftoffTwrOn, rockyWorld, zengRadius, type WorldBody,
} from './heavyWorld'
import { buildVehicle, DEFAULT_VEHICLE, deltaVBudget, liftoffTWR, stackFromSpec, type VehicleConfig } from './vehicle'

const EARTH: WorldBody = {
  ...rockyWorld(1, 0.325), mu: MU, radius: R_EARTH, rotationRate: OMEGA_EARTH, surfaceGravity: MU / R_EARTH ** 2,
  atmosphere: { rho0: 1.225, scaleHeight: 7_200, top: 140_000 },
}
const withS2 = (engineId: VehicleConfig['s2']['engineId'], boosterCount: 0 | 2 | 4 = 2): VehicleConfig =>
  ({ ...DEFAULT_VEHICLE, s2: { engineId, fuelFraction: 1 }, boosterCount })

describe('heavy-world bodies (Zeng et al. 2016 mass–radius)', () => {
  it('the relation returns Earth for 1 M⊕ at CMF 0.325', () => {
    expect(zengRadius(1, 0.325)).toBeCloseTo(1.0018, 4)
  })

  it('Gravis (1.4 g, Earth-like): 2.10 M⊕, 1.224 R⊕, 6.29 g/cm³, 10.29 km/s at 100 km', () => {
    expect(HEAVY_WORLD.surfaceGravity / G0).toBeCloseTo(1.4, 10)
    expect(HEAVY_WORLD.massEarths).toBeCloseTo(2.10, 2)
    expect(HEAVY_WORLD.radiusEarths).toBeCloseTo(1.224, 3)
    expect(HEAVY_WORLD.densityKgM3 / 1000).toBeCloseTo(6.29, 2)
    expect(circularSpeedAt(HEAVY_WORLD, 100e3) / 1000).toBeCloseTo(10.29, 2)
    expect(HEAVY_WORLD.inFitRange).toBe(true)
  })

  it('a 2.5 g Earth-like world is 7.4 M⊕ and 1.72 R⊕ with 16.3 km/s circular speed; iron-rich still 14.9', () => {
    expect(GRAVIS_25.massEarths).toBeCloseTo(7.41, 2)
    expect(GRAVIS_25.radiusEarths).toBeCloseTo(1.721, 3)
    expect(circularSpeedAt(GRAVIS_25, 100e3) / 1000).toBeCloseTo(16.33, 2)
    expect(circularSpeedAt(GRAVIS_25_IRON, 100e3) / 1000).toBeCloseTo(14.92, 2)
  })
})

describe('the ascent model', () => {
  it('flies the default Kestrel stack to orbit on Earth with ≈ 1.1 km/s of losses', () => {
    const r = bestAscent(EARTH, ascentVehicle(buildVehicle(DEFAULT_VEHICLE)))
    expect(r.outcome).toBe('orbit')
    expect(r.gravityLoss + r.dragLoss).toBeGreaterThan(800)
    expect(r.gravityLoss + r.dragLoss).toBeLessThan(1_500)
    // Liftoff TWR agrees with vehicle.ts (1.38) up to the centrifugal term.
    expect(liftoffTwrOn(ascentVehicle(buildVehicle(DEFAULT_VEHICLE)), EARTH)).toBeCloseTo(liftoffTWR(buildVehicle(DEFAULT_VEHICLE)), 1)
  }, 60_000)
})

describe('10.1 Heavy World: the base stack cannot, six heavy boosters can', () => {
  it('the base stack: TWR 0.99 at 1.4 g, it does not leave the pad', () => {
    const v = ascentVehicle(buildVehicle(DEFAULT_VEHICLE))
    expect(liftoffTwrOn(v, HEAVY_WORLD)).toBeCloseTo(0.989, 3)
    expect(bestAscent(HEAVY_WORLD, v, [1]).outcome).toBe('no-liftoff')
  })

  it('four standard boosters lift off (TWR 1.10) and run dry at 0.84 of circular speed', () => {
    const r = bestAscent(HEAVY_WORLD, ascentVehicle(buildVehicle(withS2('keroloxVac', 4))))
    expect(r.outcome).toBe('out-of-fuel')
    expect(r.speed / r.circular).toBeLessThan(0.9)
  }, 60_000)

  it('six heavy boosters on the base core: ideal Δv 11.40 km/s (deltaVBudget), TWR 2.33, orbit', () => {
    expect(heavyStackDeltaV(withS2('keroloxVac', 0), 6).total).toBeCloseTo(11_400, -1)
    expect(deltaVBudget(stackFromSpec(buildVehicle(DEFAULT_VEHICLE))).total).toBeCloseTo(9_995, -1)
    const v = ascentVehicle(buildVehicle(withS2('keroloxVac', 0)), 6)
    expect(liftoffTwrOn(v, HEAVY_WORLD)).toBeCloseTo(2.33, 2)
    const r = bestAscent(HEAVY_WORLD, v, [14, 17, 20], [0.2, 0.4, 0.6])
    expect(r.outcome).toBe('orbit')
    expect(r.periapsisAlt).toBeGreaterThan(HEAVY_WORLD.atmosphere!.top)
    expect(r.s2Fuel).toBeGreaterThan(0)
    expect(r.s2Fuel).toBeLessThan(1_000) // a thin margin: 106 kg on the planner's best kick
  }, 60_000)

  it('with a hydrolox Stage 2 the margin grows to ≈ 2.3 t; a nuclear Stage 2 (110 kN) falls back', () => {
    const h = bestAscent(HEAVY_WORLD, ascentVehicle(buildVehicle(withS2('hydrolox', 0)), 6), [14, 17, 20], [0.4, 0.6, 0.8])
    expect(h.outcome).toBe('orbit')
    expect(h.s2Fuel).toBeGreaterThan(2_000)
    const n = bestAscent(HEAVY_WORLD, ascentVehicle(buildVehicle(withS2('nuclear', 0)), 6))
    expect(n.outcome).not.toBe('orbit')
    expect(heavyStackDeltaV(withS2('nuclear', 0), 6).total).toBeGreaterThan(17_000) // the Δv is there; the thrust is not
  }, 120_000)

  it('the fusion drive (fiction) on Gravis 1.4 g reaches orbit with most of its propellant left', () => {
    const r = bestAscent(HEAVY_WORLD, ascentVehicle(buildVehicle(withS2('fusion', 0)), 6), [14, 17, 20], [0.4, 0.6, 0.8])
    expect(r.outcome).toBe('orbit')
    expect(r.s2Fuel).toBeGreaterThan(25_000)
  }, 60_000)

  it('at 2.5 g nothing on the Kestrel core reaches orbit, not even the fusion drive', () => {
    for (const s2 of ['hydrolox', 'fusion'] as const) {
      const v = ascentVehicle(buildVehicle(withS2(s2, 0)), 6)
      expect(liftoffTwrOn(v, GRAVIS_25)).toBeGreaterThan(1.25)
      expect(bestAscent(GRAVIS_25, v).outcome).not.toBe('orbit')
    }
  }, 120_000)
})
