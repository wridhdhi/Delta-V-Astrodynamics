import { describe, expect, it } from 'vitest'
import { BODIES } from '@/sim/bodies'
import { HEAVY_BOOSTER, HEAVY_WORLD, heavyStackDeltaV } from '@/sim/heavyWorld'
import { SLOTS } from '@/sim/parts'
import { buildVehicle, deltaVBudget, DEFAULT_VEHICLE, stackFromSpec, type VehicleConfig } from '@/sim/vehicle'
import { heavyNumbers } from './heavy'
import { getLevel, levelConfig } from './levels'
import { FlightSession } from './session'

const FRAME = 1 / 60

function fly(s: FlightSession, maxS = 3600) {
  const cards: string[] = []
  s.ignite()
  for (let frames = 0; (!s.result || s.breakpoint) && s.sim.state.t < maxS; frames++) {
    if (frames > 400_000) throw new Error(`stalled at t = ${s.sim.state.t.toFixed(1)} s`)
    if (s.breakpoint) {
      cards.push(s.breakpoint.type)
      s.continueBreakpoint()
    }
    s.setWarp(1e12)
    s.tick(FRAME)
  }
  return { r: s.result!, cards }
}

const HEAVY6: VehicleConfig = { ...DEFAULT_VEHICLE, heavyBoosters: 6 }
const HEAVY6_H2: VehicleConfig = { ...HEAVY6, s2: { engineId: 'hydrolox', fuelFraction: 1 } }
const session = (config: VehicleConfig) => new FlightSession(config, getLevel('10.1'), {})

describe('Act X · 10.1 Heavy World (hardware)', () => {
  it('Gravis is HEAVY_WORLD as a body; the heavy booster slot is heavyWorld’s booster', () => {
    const g = BODIES.gravis
    expect(g.mu).toBe(HEAVY_WORLD.mu)
    expect(g.radius).toBe(HEAVY_WORLD.radius)
    expect(g.atmosphere).not.toBeNull()
    expect(SLOTS.heavyBooster.fuel).toBe(HEAVY_BOOSTER.fuel)
    expect(SLOTS.heavyBooster.casingDry).toBe(HEAVY_BOOSTER.casingDry)
    expect(SLOTS.heavyBooster.thrustVac).toBe(HEAVY_BOOSTER.thrustVac)
  })

  it('six heavy boosters in vehicle.ts give heavyWorld’s Δv (≈ 11.4 km/s); boosterCount keeps its meaning elsewhere', () => {
    const c = levelConfig(HEAVY6, getLevel('10.1'))
    expect(c.heavyBoosters).toBe(6)
    expect(c.boosterCount).toBe(0)
    const dv = deltaVBudget(stackFromSpec(buildVehicle(c))).total
    expect(Math.abs(dv - heavyStackDeltaV(DEFAULT_VEHICLE, 6).total)).toBeLessThan(1)
    expect(dv).toBeGreaterThan(11_300)
    expect(levelConfig(HEAVY6, getLevel('1.4')).heavyBoosters).toBeUndefined()
    expect(buildVehicle(DEFAULT_VEHICLE).boosters?.engineCount).toBe(2)
  })
})

describe('Act X · 10.1 Heavy World (flights)', () => {
  it('six heavy boosters and a hydrolox Stage 2 reach orbit about Gravis with ≥ 1.5 t left: ★★★', () => {
    const s = session(HEAVY6_H2)
    expect(s.sim.state.body).toBe('gravis')
    const n = heavyNumbers(levelConfig(HEAVY6_H2, getLevel('10.1')))
    expect(n.twr).toBeGreaterThan(2.3)
    const { r, cards } = fly(s)
    const h = r.heavy!
    expect(r.outcome).toBe('success')
    expect(h.peAlt).toBeGreaterThanOrEqual(120e3)
    expect(h.s2Left).toBeGreaterThan(1500)
    expect(r.stars.stars).toBe(3)
    expect(cards).toContain('booster-sep')
  })

  it('four heavy boosters reach orbit with less to spare (★★); kerolox on six falls back', () => {
    const four = fly(session({ ...HEAVY6_H2, heavyBoosters: 4 })).r
    expect(four.outcome).toBe('success')
    expect(four.stars.stars).toBe(2)
    const kero = fly(session(HEAVY6)).r
    expect(kero.outcome).toBe('fail')
    expect(kero.reason).toBe('fell-back')
    expect(kero.heavy!.speed).toBeLessThan(kero.heavy!.circular)
  })

  it('the standard stack (TWR 0.99 at 1.4 g) and four standard boosters (1.10) never make orbit', () => {
    const base = heavyNumbers(levelConfig(DEFAULT_VEHICLE, getLevel('10.1')))
    expect(base.twr).toBeLessThan(1)
    expect(base.twrEarth).toBeGreaterThan(1.3)
    for (const cfg of [DEFAULT_VEHICLE, { ...DEFAULT_VEHICLE, boosterCount: 4 as const }]) {
      const { r } = fly(session(cfg))
      expect(r.outcome).toBe('fail')
      expect(r.heavy!.maxAltitude).toBeLessThan(100e3)
    }
  })

  it('the 2.5 g world stays the cautionary case: the same six heavies and hydrolox fall far short', () => {
    const n = heavyNumbers(levelConfig(HEAVY6_H2, getLevel('10.1')))
    expect(n.heavier.outcome).not.toBe('orbit')
    expect(n.heavier.speed / n.heavier.circular).toBeLessThan(0.8)
  })
})
