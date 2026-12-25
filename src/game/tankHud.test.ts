import { describe, expect, it } from 'vitest'
import { DT, R_EARTH } from '@/sim/constants'
import { circularSpeed } from '@/sim/orbit'
import { Simulation } from '@/sim/simulation'
import { buildVehicle, DEFAULT_VEHICLE } from '@/sim/vehicle'
import { buildHud } from './hud'
import { keplerCard } from './kepler'
import { getLevel } from './levels'
import { FlightSession } from './session'
import { tankHud } from './tankHud'

const FRAME = 1 / 60

describe('tankHud: the propellant the Vehicle card draws', () => {
  it('on the 1.4 pad both tanks stand level over their outlets', () => {
    const s = new FlightSession(DEFAULT_VEHICLE, getLevel('1.4'))
    const tanks = buildHud(s).tanks
    expect(tanks.map((t) => t.id)).toEqual(['s1', 's2'])
    for (const t of tanks) {
      expect(t.settled).toBe(true)
      expect(t.floating).toBe(false)
      expect(Math.abs(t.tiltDeg)).toBeLessThan(1)
      expect(t.coverage).toBe(1)
      expect(t.fill).toBeGreaterThan(0)
      expect(t.fill).toBeLessThanOrEqual(1)
      // Classic levels keep no residual.
      expect(t.residual).toBe(0)
    }
  })

  it('coasting in 2.1 the liquid floats', () => {
    const s = new FlightSession(DEFAULT_VEHICLE, getLevel('2.1'))
    for (let i = 0; i < 30; i++) s.tick(FRAME)
    const tanks = tankHud(s.sim)
    expect(tanks.length).toBeGreaterThan(0)
    expect(tanks.some((t) => t.floating)).toBe(true)
    for (const t of tanks) {
      expect(Number.isFinite(t.tiltDeg)).toBe(true)
      expect(t.centroid).toBeGreaterThanOrEqual(0)
      expect(t.centroid).toBeLessThanOrEqual(1)
    }
  })

  it('full fluid at 1000× warp: every tank number stays finite', () => {
    const s = new FlightSession(DEFAULT_VEHICLE, { ...getLevel('2.1'), fluid: 'full' })
    s.setWarp(1000)
    for (let i = 0; i < 600; i++) s.tick(FRAME)
    expect(s.sim.state.t).toBeGreaterThan(1000)
    const tanks = buildHud(s).tanks
    expect(tanks.length).toBeGreaterThan(0)
    for (const t of tanks) {
      for (const x of [t.fill, t.tiltDeg, t.coverage, t.residual, t.centroid]) expect(Number.isFinite(x)).toBe(true)
      expect(t.residual).toBeGreaterThan(0)
    }
  })
})

describe('KEPLER slosh cards', () => {
  function inOrbit(fill: number) {
    const sim = new Simulation(buildVehicle({ ...DEFAULT_VEHICLE, s2: { ...DEFAULT_VEHICLE.s2, fuelFraction: fill } }), { fluid: 'full' })
    const r = R_EARTH + 300_000
    sim.startInOrbit([r, 0, 0], [0, circularSpeed(r), 0])
    return sim
  }

  it('ullage: the settling time from the live distance and push', () => {
    const sim = inOrbit(0.3)
    // A long coast: the liquid drifts off the bottom.
    sim.state.liquid.s2.settled = false
    sim.state.liquid.s2.u += 2
    sim.ignite()
    sim.step(DT)
    const ev = sim.state.events.find((e) => e.type === 'ullage')
    expect(ev).toBeDefined()
    const card = keplerCard('ullage', sim, ev!)
    expect(card?.title).toBe('Ullage · settle the propellant')
    expect(card?.equation).toMatch(/^t ≈ √\(2 s \/ a\)/)
    expect(card?.more).toContain('ξ₁ = 1.841')
  })

  it('starve: the slosh frequency at the live axial acceleration', () => {
    const sim = inOrbit(0.01)
    sim.ignite()
    for (let i = 0; i < 10; i++) sim.step(DT)
    sim.state.liquid.s2.dx = 3
    sim.step(DT)
    const ev = sim.state.events.find((e) => e.type === 'starve')
    expect(ev).toBeDefined()
    const card = keplerCard('starve', sim, ev!)
    expect(card?.title).toBe('Starved · gas in the feed')
    expect(card?.equation).toMatch(/^ω₁ = /)
    expect(card?.text).toMatch(/thrust falls to \d+%/)
  })
})
