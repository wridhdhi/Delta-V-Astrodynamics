import { describe, expect, it } from 'vitest'
import { G0 } from '@/sim/constants'
import { circumbinaryStability, holmanWiegertP } from '@/sim/nbody'
import { NBodyField } from '@/sim/threeBodyCoast'
import { DEFAULT_VEHICLE } from '@/sim/vehicle'
import type { Vec3 } from '@/sim/vec3'
import { fieldPreview } from './fieldFlight'
import { getLevel, levelConfig, levelNeed, type FlightPlanChoice, type LevelMeta } from './levels'
import { capturePlan, transferPlan, worldOf, type NBodyFlight } from './nbodyLevel'
import { FlightSession } from './session'

const FRAME = 1 / 60
const DAY = 86_400

/** Fly to the result at the highest warp the session allows, pressing Continue at each card. */
function fly(s: FlightSession, maxDays = 800) {
  const cards: string[] = []
  for (let frames = 0; (!s.result || s.breakpoint) && s.sim.state.t < maxDays * DAY; frames++) {
    if (frames > 400_000) throw new Error(`stalled at t = ${s.sim.state.t.toFixed(1)} s`)
    if (s.breakpoint) {
      cards.push(s.breakpoint.type)
      s.continueBreakpoint()
    }
    s.setWarp(1_000_000)
    s.tick(FRAME)
  }
  return { r: s.result!, cards }
}

const session = (l: LevelMeta, plan: FlightPlanChoice = {}) => new FlightSession(DEFAULT_VEHICLE, l, { plan })
const flight = (s: FlightSession) => s.field as unknown as NBodyFlight

describe('Act X · n-body levels', () => {
  it('load as Act X after Act IX: Pathfinder on a fusion stage, flown in the n-body field about the barycentre', () => {
    for (const id of ['10.2', '10.3']) {
      const l = getLevel(id)
      expect(l.act).toBe('X')
      expect(levelConfig(DEFAULT_VEHICLE, l)).toMatchObject({ payloadId: 'probe', departure: { engineId: 'fusion' } })
      const s = session(l)
      const w = worldOf(l.nbody!)
      // Coasts carry the craft as a test particle of the n-body system; the hook is the field.
      expect(s.sim.coaster).toBeInstanceOf(NBodyField)
      expect(s.sim.perturbations.map((p) => p.id)).toEqual(['nbody'])
      expect(s.sim.env.mu).toBeCloseTo(w.muTotal, -10)
      // Central term + hook = the full n-body pull, to rounding.
      const r = s.sim.state.r
      const hook: Vec3 = [0, 0, 0]
      s.sim.perturbations[0]!.accel(r, s.sim.state.v, 0, hook)
      const R = Math.hypot(...r)
      const net: Vec3 = [hook[0] - (w.muTotal * r[0]) / R ** 3, hook[1] - (w.muTotal * r[1]) / R ** 3, hook[2] - (w.muTotal * r[2]) / R ** 3]
      const field = (s.sim.coaster as NBodyField).field(r, 0, [0, 0, 0])
      for (let k = 0; k < 3; k++) expect(net[k]).toBeCloseTo(field[k]!, 12)
      // The fusion drive is fiction, and the HUD says so.
      expect(s.field!.hud().fiction).toBe(true)
    }
    expect(worldOf(getLevel('10.3').nbody!).names).toEqual(['Kepler-16 A', 'B', 'Kepler-16b'])
  })

  it('the stored stability scan is the scan: critical radius 2.66 a_b (Holman–Wiegert fit 2.88)', () => {
    const spec = getLevel('10.2').nbody!
    const w = worldOf(spec)
    expect(w.binary.q).toBeCloseTo(0.22701, 5)
    expect(w.periodS / DAY).toBeCloseTo(41.08, 1)
    expect(w.critical).toBe(2.66)
    expect(w.hw).toBeCloseTo(holmanWiegertP(w.binary.q, w.binary.e), 12)
    expect(w.hw).toBeCloseTo(2.88, 2)
    // Reproduce the rows either side of the edge (300 binary periods, 8 phases each).
    const r = circumbinaryStability(w.binary.q, w.binary.e, { aRatios: [2.64, 2.66], periods: spec.stability.periods, phases: spec.stability.phases })
    expect(r.survival).toEqual([0.875, 1])
    const rows = new Map(spec.stability.rows.map(([a, f]) => [a, f]))
    expect(rows.get(2.64)).toBe(0.875)
    expect(rows.get(2.66)).toBe(1)
  }, 30_000)
})

describe('Act X · 10.2 Two Suns', () => {
  const l = () => getLevel('10.2')

  it('plans the arrival hyperbola and the capture: closer in costs more, the stage holds enough for any radius', () => {
    const spec = l().nbody!
    const a = capturePlan(spec, { captureAb: 2.8 })
    const b = capturePlan(spec, { captureAb: 4 })
    expect(a.dvCapture).toBeGreaterThan(b.dvCapture)
    expect(a.dvCapture / 1000).toBeCloseTo(15.38, 1)
    // Starts 40 days out, about 4.6 a_b from the barycentre, falling in.
    expect(Math.hypot(...a.r0) / worldOf(spec).ab).toBeGreaterThan(4)
    const s = session(l(), { captureAb: 2.0 })
    const k = s.sim.stageSpec('kick')!
    const m = s.sim.mass()
    const onBoard = k.engine.ispVac * G0 * Math.log(m / (m - s.sim.state.stages.kick.fuel))
    expect(levelNeed(l(), undefined, { captureAb: 2.0 }).total).toBeLessThan(onBoard)
    expect(fieldPreview(l(), { captureAb: 2.8 })!.ok).toBe(true)
    expect(fieldPreview(l(), {})!.ok).toBe(false)
  })

  it('captures at 2.8 a_b, 5% outside the critical radius, and holds 15 binary periods: ★★★', () => {
    const s = session(l(), { captureAb: 2.8 })
    const { r, cards } = fly(s)
    expect(r.outcome).toBe('success')
    expect(r.stars.stars).toBe(3)
    const f = flight(s)
    expect(f.orbit!.rM / f.world.ab).toBeCloseTo(2.8, 2)
    expect(f.eMaxSeen).toBeLessThan(0.12)
    expect(cards.filter((c) => c === 'departure-cutoff').length).toBeGreaterThanOrEqual(2)
    // Corrections on the full field, the capture near the plan.
    const cap = f.burns.find((b) => b.kind === 'capture')!
    expect(Math.abs(cap.dv! - cap.planned) / cap.planned).toBeLessThan(0.03)
    // The stars' integration keeps its energy.
    expect(f.energyDrift()).toBeLessThan(1e-8)
    expect(s.sim.state.t - f.orbit!.t).toBeGreaterThanOrEqual(15 * f.world.periodS)
  }, 60_000)

  it('the default 2.0 a_b and 2.6 a_b (inside the critical radius) gain eccentricity and fail "unstable"', () => {
    for (const ab of [2.0, 2.6]) {
      const s = session(l(), { captureAb: ab })
      const { r } = fly(s)
      expect(r.outcome).toBe('fail')
      expect(r.reason).toBe('unstable')
      const f = flight(s)
      // The capture itself was good: circular where aimed. The binary pumped it up afterwards.
      expect(f.orbit!.e).toBeLessThan(0.05)
      expect(f.orbit!.rM / f.world.ab).toBeCloseTo(ab, 2)
    }
  }, 60_000)

  it('4.0 a_b is stable but far from the edge: ★★', () => {
    const s = session(l(), { captureAb: 4.0 })
    const { r } = fly(s)
    expect(r.outcome).toBe('success')
    expect(r.stars.stars).toBe(2)
  }, 60_000)
})

describe('Act X · 10.3 Open Galaxy', () => {
  const l = () => getLevel('10.3')

  it('plans Lambert transfers: faster costs more', () => {
    const spec = l().nbody!
    const fast = transferPlan(spec, { targetAb: 3, tofDays: 30 })
    const slow = transferPlan(spec, { targetAb: 3, tofDays: 100 })
    expect(fast.ok && slow.ok).toBe(true)
    expect(fast.dv1 + fast.dv2).toBeGreaterThan(slow.dv1 + slow.dv2)
    expect((fast.dv1 + fast.dv2) / 1000).toBeCloseTo(25.1, 0)
    expect(fieldPreview(l(), { targetAb: 3, tofDays: 30 })!.ok).toBe(true)
    // The default aims inside the critical radius.
    expect(fieldPreview(l(), {})!.ok).toBe(false)
  })

  it('3.0 a_b in 30 days: departure, corrections on the full field (stars and planet), arrival, 5 periods held: ★★★', () => {
    const s = session(l(), { targetAb: 3, tofDays: 30 })
    const { r } = fly(s)
    expect(r.outcome).toBe('success')
    expect(r.stars.stars).toBe(3)
    const f = flight(s)
    expect(f.orbit!.rM / f.world.ab).toBeCloseTo(3, 2)
    expect(f.precision().transferDays!).toBeLessThan(40)
    expect(f.eMaxSeen).toBeLessThan(0.12)
    expect(f.energyDrift()).toBeLessThan(1e-8)
  }, 60_000)

  it('the default (2.2 a_b in 120 days) arrives but is inside the critical radius: "unstable"', () => {
    const s = session(l())
    const { r } = fly(s)
    expect(r.outcome).toBe('fail')
    expect(r.reason).toBe('unstable')
    expect(flight(s).orbit!.e).toBeLessThan(0.05)
  }, 60_000)

  it('3.0 a_b in 20 days needs more than the stage holds: "fuel"', () => {
    const s = session(l(), { targetAb: 3, tofDays: 20 })
    const { r } = fly(s)
    expect(r.outcome).toBe('fail')
    expect(r.reason).toBe('fuel')
  }, 60_000)

  it('5 a_b in 60 days is a slow, stable ★★', () => {
    const s = session(l(), { targetAb: 5, tofDays: 60 })
    const { r } = fly(s)
    expect(r.outcome).toBe('success')
    expect(r.stars.stars).toBe(2)
  }, 60_000)
})
