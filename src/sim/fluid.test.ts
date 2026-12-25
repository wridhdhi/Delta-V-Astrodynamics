import { describe, expect, it } from 'vitest'
import { autopilotStep, createAutopilotMemory, DEFAULT_AUTOPILOT } from './autopilot'
import { DT, G0, R_EARTH } from './constants'
import {
  criticalSubmergence,
  feedCoverage,
  outletDepth,
  pendulumLength,
  RESIDUAL_FRACTION,
  starveFactor,
  STARVE_THRESHOLD,
  surfaceRise,
  XI1,
} from './fluid'
import { LAYOUT, liquidHeight, tankLength } from './layout'
import { circularSpeed } from './orbit'
import { Simulation, type SimOptions } from './simulation'
import { buildVehicle, DEFAULT_VEHICLE, type VehicleConfig } from './vehicle'

/** Fly the default stack up on the autopilot (no circularization) for `until` seconds. */
function ascent(opts: SimOptions, config: VehicleConfig = DEFAULT_VEHICLE, until = 420) {
  const sim = new Simulation(buildVehicle(config), opts)
  const set = { ...DEFAULT_AUTOPILOT, circularize: false }
  const mem = createAutopilotMemory()
  sim.ignite()
  while (sim.state.t < until && !sim.state.crashed) {
    autopilotStep(sim, set, mem)
    sim.step(DT)
  }
  return sim
}

/** Stage 2 alone in a 300 km circle, its tank at `fill`, nose prograde, engines off. */
function inOrbit(fill: number, opts: SimOptions, extra: Partial<VehicleConfig> = {}) {
  const sim = new Simulation(buildVehicle({ ...DEFAULT_VEHICLE, s2: { ...DEFAULT_VEHICLE.s2, fuelFraction: fill }, ...extra }), opts)
  const r = R_EARTH + 300_000
  sim.startInOrbit([r, 0, 0], [0, circularSpeed(r), 0])
  return sim
}

describe('classic fluid model (levels 1–37)', () => {
  it('is unchanged: the 1.4 ascent ends bit for bit where it did before the full model, with fluid omitted or classic', () => {
    const a = ascent({})
    const s = a.state
    // Recorded on campaign-v-x 3de48da, before sim/fluid.ts existed.
    expect(s.r).toEqual([5050439.635992354, 1100758.8320728492, 3903307.373126287])
    expect(s.v).toEqual([-4070.931501359874, 5346.577710836929, 4013.711592264617])
    expect(s.q).toEqual([0.2638223808859459, -0.2001866696570788, 0.877767284882257, 0.34619018216250635])
    expect(a.mass()).toBe(10456.334925443709)
    expect(s.dvSpent).toBe(8925.574249564703)
    expect(s.liquid.s2).toEqual({
      u: 29.58487580141443,
      du: 0.049079529301224126,
      dx: -0.11908627034555633,
      dz: -1.2223380837168343,
      ddx: -0.002723065981585829,
      ddz: 0.07235101447073577,
      settled: false,
    })
    expect(s.events.map((e) => `${e.type}@${e.t.toFixed(2)}`)).toEqual([
      'ignition@0.00', 'liftoff@0.00', 'maxq@74.18', 'booster-burnout@94.40', 'booster-sep@94.40',
      'meco@201.94', 'stage-sep@201.94', 'ignition@201.94', 'fairing-sep@300.60', 'seco@404.64',
    ])
    expect(s.starved).toBeUndefined()
    const b = ascent({ fluid: 'classic' })
    expect(b.state).toEqual(a.state)
    expect(b.feedCoverage('s2')).toBe(1)
    expect(b.residual('s2')).toBe(0)
  })
})

describe('feed coverage (pure)', () => {
  it('a nearly empty tank under side load uncovers the feed', () => {
    expect(feedCoverage(0.05, 0.4, 0.05)).toBeLessThan(1)
    expect(feedCoverage(5, 0.4, 0.05)).toBe(1)
  })

  it('the outlet keeps its depth while the surface tilts about it, then dries at η = 3πh/2 (the half-disc wedge)', () => {
    expect(outletDepth(0.2, 0.15)).toBe(0.2)
    expect(outletDepth(0.2, 0.2)).toBe(0.2)
    // Just past touching the bottom, the depth falls continuously from h.
    expect(outletDepth(0.2, 0.2001)).toBeCloseTo(0.2, 3)
    expect(Math.abs(outletDepth(0.2, (3 * Math.PI * 0.2) / 2))).toBeLessThan(1e-9)
    expect(outletDepth(0.2, 2)).toBeLessThan(0)
    expect(feedCoverage(0, 0, 0.02)).toBe(0)
    expect(feedCoverage(0.3, Infinity, 0.02)).toBe(0)
    expect(feedCoverage(Number.NaN, 0.1, 0.02)).toBe(0)
  })

  it('a steady side load tilts the surface by the load: slope d / L = a_side / a_axial', () => {
    const a = LAYOUT.core.r
    const h = 2
    const L = pendulumLength(h, a)
    expect(L).toBeCloseTo(a / (XI1 * Math.tanh((XI1 * h) / a)), 12)
    // Pendulum at rest under a_side / a_axial = 0.1 hangs d = 0.1 L aside: the wall rise is 0.1 R.
    expect(surfaceRise(0.1 * L, h, a)).toBeCloseTo(0.1 * a, 12)
  })

  it('thrust: none below the threshold, all of it when covered, rising smoothly between', () => {
    expect(starveFactor(0)).toBe(0)
    expect(starveFactor(STARVE_THRESHOLD)).toBe(0)
    expect(starveFactor(1)).toBe(1)
    expect(starveFactor((1 + STARVE_THRESHOLD) / 2)).toBeCloseTo(0.5, 12)
    let last = 0
    for (let c = 0; c <= 1; c += 0.01) {
      const f = starveFactor(c)
      expect(f).toBeGreaterThanOrEqual(last)
      last = f
    }
  })
})

describe('full fluid model', () => {
  it('uncovered feed drops thrust and emits starve; the ullage push resettles it and the feed comes back', () => {
    const sim = inOrbit(0.01, { fluid: 'full' })
    const T0 = sim.spec.s2.thrustVac
    // A hard turn has swung the shallow layer aside: 3 m on a 10 m pendulum (16°).
    sim.ignite()
    for (let i = 0; i < 10; i++) sim.step(DT)
    expect(sim.thrust()).toBe(T0)
    sim.state.liquid.s2.dx = 3
    sim.step(DT)
    expect(sim.feedCoverage('s2')).toBeLessThan(STARVE_THRESHOLD)
    expect(sim.thrust()).toBeLessThan(0.01 * T0)
    expect(sim.state.events.some((e) => e.type === 'starve' && e.stage === 's2')).toBe(true)
    // Starved out, the RCS ullage push settles the swing; the engine lights again once the outlet stays covered.
    sim.step(DT)
    expect(sim.state.ullage).toBe('s2')
    let restored = -1
    for (let i = 0; i < 5000 && restored < 0; i++) {
      sim.step(DT)
      if (sim.state.events.some((e) => e.type === 'feed-restored')) restored = sim.state.t
    }
    expect(restored).toBeGreaterThan(0)
    expect(sim.thrust()).toBeGreaterThan(0.99 * T0)
    // It burns on down to the residual.
    for (let i = 0; i < 5000 && !sim.state.events.some((e) => e.type === 'seco'); i++) sim.step(DT)
    expect(sim.state.stages.s2.fuel).toBeCloseTo(sim.residual('s2'), 6)

    // The same swing in the classic model: no outlet to uncover.
    const classic = inOrbit(0.01, {})
    classic.ignite()
    classic.state.liquid.s2.dx = 1.4
    classic.step(DT)
    expect(classic.thrust()).toBe(T0)
    expect(classic.state.events.some((e) => e.type === 'starve')).toBe(false)
  })

  it('baffles damp slosh faster: the same kick, 10 s later, under half the swing', () => {
    const swing = (baffles: boolean) => {
      const sim = inOrbit(0.6, { fluid: 'full' }, { baffles })
      sim.ignite()
      sim.step(DT)
      sim.state.liquid.s2.ddx = 0.4
      let peak = 0
      for (let i = 0; i < 500; i++) {
        sim.step(DT)
        if (sim.state.t > 9) peak = Math.max(peak, Math.abs(sim.state.liquid.s2.dx))
      }
      return peak
    }
    const bare = swing(false)
    const baffled = swing(true)
    expect(bare).toBeGreaterThan(0)
    expect(baffled).toBeLessThan(0.5 * bare)
  })

  it('the unusable residual stays in the tank: Stage 2 burns to it, not to zero, and the Δv left reads 0', () => {
    const sim = inOrbit(0.2, { fluid: 'full' })
    const res = RESIDUAL_FRACTION * sim.spec.s2.fuelCapacity
    expect(sim.residual('s2')).toBeCloseTo(res, 9)
    const m0 = sim.mass()
    const before = sim.remainingDeltaV().total
    sim.ignite()
    for (let i = 0; i < 20_000 && !sim.state.events.some((e) => e.type === 'seco'); i++) sim.step(DT)
    expect(sim.state.events.some((e) => e.type === 'seco')).toBe(true)
    expect(sim.state.stages.s2.fuel).toBeCloseTo(res, 6)
    expect(sim.remainingDeltaV().total).toBeLessThan(1e-6)
    // What the pad budget promised is what the burn gave (the residual counted as dead mass).
    const isp = sim.spec.s2.engine.ispVac
    expect(before).toBeCloseTo(isp * G0 * Math.log(m0 / sim.mass()), 0)
    expect(sim.state.dvSpent).toBeCloseTo(before, 0)
    expect(sim.state.events.some((e) => e.type === 'starve')).toBe(false)
  })

  it('a covered tank never starves: the default ascent climbs to SECO with no starve, bare tanks or baffled', () => {
    for (const baffles of [false, true]) {
      const sim = ascent({ fluid: 'full' }, { ...DEFAULT_VEHICLE, baffles })
      const types = sim.state.events.map((e) => e.type)
      expect(types).toContain('seco')
      expect(types).not.toContain('starve')
      expect(sim.state.crashed).toBe(false)
      expect(sim.elements().apAlt).toBeGreaterThan(150_000)
    }
  })

  it('no NaN and no starve while coasting at high warp (Review Focus 4)', () => {
    // A short burn, cut off (engine lit, throttle 0), then a day of coasting: 1000× frames on rails,
    // with stepped turns between them that slosh the liquid in free fall.
    const sim = inOrbit(0.05, { fluid: 'full' })
    expect(sim.fluidMode).toBe('full')
    sim.ignite()
    for (let i = 0; i < 250; i++) sim.step(DT)
    sim.setThrottle(0)
    const check = () => {
      for (const id of ['s1', 's2'] as const) {
        expect(Number.isFinite(sim.feedCoverage(id))).toBe(true)
        expect(sim.feedFactor(id)).toBe(1)
      }
      expect(Number.isFinite(sim.axialSpecificForce())).toBe(true)
    }
    const frame = 1000 / 60
    let railFrames = 0
    while (sim.state.t < 86_400) {
      for (let i = 0; i < 500 && sim.state.t < 86_400; i++) {
        expect(sim.coastOnRails(frame)).toBe(true)
        railFrames++
        check()
      }
      for (let i = 0; i < 50; i++) {
        sim.step(DT, { pitch: 1, yaw: 0, roll: 0 })
        check()
      }
    }
    expect(railFrames).toBeGreaterThan(5000)
    expect(sim.propellantFloating()).toBe(true)
    const types = sim.state.events.map((e) => e.type)
    expect(types).not.toContain('starve')
    expect(types).not.toContain('feed-restored')
    expect(sim.state.starved).toEqual({ s1: false, s2: false })
    const L = sim.state.liquid.s2
    for (const x of [L.u, L.du, L.dx, L.dz, L.ddx, L.ddz]) expect(Number.isFinite(x)).toBe(true)
    // And it relights: the ullage push settles the swing the turns left, then the engine burns, covered.
    const before = sim.state.events.length
    sim.setThrottle(1)
    let lit = -1
    for (let i = 0; i < 5000 && lit < 0; i++) {
      sim.step(DT)
      if (sim.thrust() > 0) lit = sim.state.t
    }
    expect(lit).toBeGreaterThan(0)
    expect(sim.feedCoverage('s2')).toBe(1)
    const after = sim.state.events.slice(before).map((e) => e.type)
    expect(after).toContain('ullage')
    expect(after).not.toContain('starve')
  })

  it('critical submergence and residual column follow the tank: a few centimetres', () => {
    expect(criticalSubmergence(tankLength('s1'))).toBeCloseTo(0.5 * RESIDUAL_FRACTION * tankLength('s1'), 12)
    expect(liquidHeight('s2', RESIDUAL_FRACTION)).toBeCloseTo(RESIDUAL_FRACTION * tankLength('s2'), 12)
    expect(criticalSubmergence(tankLength('s2'))).toBeGreaterThan(0.01)
    expect(criticalSubmergence(tankLength('s1'))).toBeLessThan(0.05)
  })
})
