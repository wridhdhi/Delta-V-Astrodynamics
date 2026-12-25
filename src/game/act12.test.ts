import { describe, expect, it } from 'vitest'
import { BODIES, orbitalPeriod } from '@/sim/bodies'
import { CINDER, FLINT_WORLD, TANDEM_A, TANDEM_B, WIDDERSHINS } from '@/sim/otherSunsBodies'
import { sTypeStability } from '@/sim/sTypeStability'
import { NBodyField } from '@/sim/threeBodyCoast'
import { DEFAULT_VEHICLE, type VehicleConfig } from '@/sim/vehicle'
import { hopBest, hopPlan, hopWorldOf, HostCoast, type BinaryHopFlight } from './binaryHop'
import { buildChecks, builderSteps } from './builder'
import { fieldPreview } from './fieldFlight'
import { heavyNumbers, heavyOpts } from './heavy'
import { getLevel, levelConfig, levelNeed, type FlightPlanChoice, type LevelMeta } from './levels'
import { hopBestOnDay, hopNumbers, synodicPeriod } from './otherSuns'
import { FlightSession } from './session'
import { porkchop, voyageSetup, type VoyageSpec } from './voyage'

const FRAME = 1 / 60
const DAY = 86_400

/** Fly to the result at the highest warp the session allows, pressing Continue at each card. */
function fly(s: FlightSession, maxDays = 40) {
  const cards: string[] = []
  const titles: string[] = []
  for (let frames = 0; (!s.result || s.breakpoint) && s.sim.state.t < maxDays * DAY; frames++) {
    if (frames > 400_000) throw new Error(`stalled at t = ${s.sim.state.t.toFixed(1)} s about ${s.sim.state.body}`)
    if (s.breakpoint) {
      cards.push(s.breakpoint.type)
      if (s.breakpoint.card) titles.push(s.breakpoint.card.title)
      s.continueBreakpoint()
    }
    s.setWarp(1_000_000)
    s.tick(FRAME)
  }
  return { r: s.result!, cards, titles }
}

const withPayload = (payloadId: VehicleConfig['payloadId']): VehicleConfig => ({ ...DEFAULT_VEHICLE, payloadId, tug: { fuelFraction: 1 } })
const session = (l: LevelMeta, config: VehicleConfig, plan = {}) => new FlightSession(config, l, { plan })

/** Departure days where the least departure Δv over every time of flight is a local minimum. */
function valleys(v: VoyageSpec): number[] {
  const days = porkchop(v).departDays
  const dv = days.map((d) => hopBestOnDay(v, d).dv)
  return days.filter((_, i) => i > 0 && i < days.length - 1 && dv[i]! < dv[i - 1]! && dv[i]! <= dv[i + 1]!)
}

describe('Act XII · the Cinder system', () => {
  it('a red dwarf of Proxima’s class: L = R²T⁴ = 0.00175 L☉; Mars-sized planets in a 5:3 chain, locked to their orbits', () => {
    expect(CINDER.luminositySuns).toBeCloseTo(0.15 ** 2 * (3050 / 5772) ** 4, 10)
    expect(CINDER.luminositySuns).toBeGreaterThan(0.0017)
    expect(CINDER.luminositySuns).toBeLessThan(0.0018)
    expect(orbitalPeriod('flint') / DAY).toBeCloseTo(5, 9)
    expect(orbitalPeriod('ember') / DAY).toBeCloseTo(3, 9)
    expect(orbitalPeriod('ash') / DAY).toBeCloseTo(25 / 3, 9)
    // Kepler's third law on μ★ + μp.
    for (const id of ['flint', 'ember', 'ash'] as const) {
      const b = BODIES[id]
      expect(2 * Math.PI * Math.sqrt(b.orbit!.a ** 3 / (CINDER.mu + b.mu))).toBeCloseTo(orbitalPeriod(id), 3)
      expect(b.rotationRate).toBeCloseTo((2 * Math.PI) / orbitalPeriod(id), 15)
      expect(b.atmosphere).toBeNull()
      expect(b.soi).toBeCloseTo(b.orbit!.a * (b.mu / CINDER.mu) ** 0.4, 0)
    }
    expect(FLINT_WORLD.massEarths).toBeCloseTo(0.1, 6)
    expect(FLINT_WORLD.radiusEarths).toBeCloseTo(0.540, 3)
    expect(BODIES.cinder.star).toBe(true)
  })
})

describe('Act XII · 12.1 Red Dwarf Hop', () => {
  const l = () => getLevel('12.1')
  const v = () => l().voyage!

  it('windows every S = 1/|1/T₁ − 1/T₂| = 7.5 days: the porkchop’s valleys are 7.5 days apart, ≈ 4.1 km/s in them, over 13 km/s on the default date', () => {
    const h = hopNumbers(v())
    expect(synodicPeriod(5 * DAY, 3 * DAY) / DAY).toBeCloseTo(7.5, 9)
    expect(h.synodic / DAY).toBeCloseTo(7.5, 9)
    const vs = valleys(v())
    expect(vs.length).toBe(2)
    expect(vs[1]! - vs[0]!).toBeCloseTo(7.5, 0)
    // The Hohmann alignment the phase-angle model predicts falls in the first valley.
    expect(Math.abs(h.waitFromEpoch / DAY - vs[0]!)).toBeLessThan(0.5)
    expect(h.departureMin).toBeGreaterThan(3_900)
    expect(h.departureMin).toBeLessThan(4_300)
    expect(hopBestOnDay(v(), v().porkchop!.defaultDepartDay).dv).toBeGreaterThan(13_000)
    // Patched conics hold: X = 2μ/(r_SOI v∞²) about Earth → Mars's 0.1, not the 0.75 an Earth-mass Flint would give.
    const pc = porkchop(v())
    const X = (2 * BODIES.flint.mu) / (BODIES.flint.soi * pc.min.c3)
    expect(X).toBeLessThan(0.15)
    const qEarth = 3.986e14 / CINDER.mu, f = Math.sqrt(pc.min.c3) / Math.sqrt(CINDER.mu / BODIES.flint.orbit!.a)
    expect((2 * qEarth ** 0.6) / f ** 2).toBeGreaterThan(0.4)
  })

  it('the builder: a mid-mission build (payload, delivery, review); the tug, never the launcher; the smallsat fits the window, the probe does not', () => {
    expect(builderSteps(l())).toEqual(['mission', 'payload', 'delivery', 'review'])
    const c = levelConfig(withPayload('smallsat'), l())
    expect(c.tug).toEqual({ fuelFraction: 1 })
    expect(c.payloadId).toBe('smallsat')
    const best = { departDay: porkchop(v()).min.departDay, tofDays: porkchop(v()).min.tofDays }
    const dv = (p: VehicleConfig['payloadId'], plan: { departDay?: number; tofDays?: number } = best) => buildChecks(l(), withPayload(p), undefined, plan).find((x) => x.id === 'dv')!
    expect(dv('smallsat').ok).toBe(true)
    expect(dv('cubesats').ok).toBe(true)
    expect(dv('probe').ok).toBe(false)
    // The default date: short with any payload.
    expect(dv('cubesats', {}).ok).toBe(false)
    expect(levelNeed(l(), undefined, {}).total).toBeGreaterThan(13_000)
  })

  it('in the window on the smallsat: departure ≈ 3.9 km/s, the tug re-aims (the patched boundary) and trims; 600 km past Ember, ★★★', () => {
    const pc = porkchop(v())
    const plan = { departDay: pc.min.departDay, tofDays: pc.min.tofDays }
    const s = session(l(), withPayload('smallsat'), plan)
    expect(s.sim.state.body).toBe('flint')
    expect(s.sim.state.stages.s1.attached).toBe(false)
    expect(s.sim.departure).toBe(true)
    expect(s.sim.remainingDeltaV().total).toBeGreaterThan(4_900)
    const { r, cards, titles } = fly(s)
    expect(r.outcome).toBe('success')
    expect(r.stars.stars).toBe(3)
    const b = r.voyage!.burns.map((x) => x.dv)
    expect(b[0]!).toBeGreaterThan(3_850)
    expect(b[0]!).toBeLessThan(4_050)
    expect(b[1]!).toBeLessThan(500)
    expect(r.voyage!.periapsisAlt! / 1000).toBeGreaterThan(200)
    expect(r.voyage!.periapsisAlt! / 1000).toBeLessThan(2000)
    expect(r.voyage!.soiMet! / DAY).toBeLessThan(3)
    expect(cards).toContain('soi-exit')
    expect(cards).toContain('soi-enter')
    expect(titles).toContain('Departure · the window')
    expect(titles).toContain('Tug re-aim · Lambert')
    expect(r.breakpointsSkipped).toBe(0)
    expect(voyageSetup('12.1', v(), plan).numbers.c3).toBeCloseTo(pc.min.c3, 0)
  }, 60_000)

  it('the default date (off-window) runs the tug dry short of its C3: fail on Δv; so does the 1.5 t probe in the window', () => {
    const d = fly(session(l(), withPayload('smallsat')))
    expect(d.r.outcome).toBe('fail')
    expect(d.r.reason).toBe('fuel')
    expect(d.titles).toContain('Tug dry · short of the window')
    const pc = porkchop(v())
    const p = fly(session(l(), withPayload('probe'), { departDay: pc.min.departDay, tofDays: pc.min.tofDays }))
    expect(p.r.outcome).toBe('fail')
    expect(p.r.reason).toBe('fuel')
  }, 60_000)
})

describe('Act XII · 12.2 Wait or Burn', () => {
  const l = () => getLevel('12.2')
  const v = () => l().voyage!
  const best = () => ({ departDay: porkchop(v()).min.departDay, tofDays: porkchop(v()).min.tofDays })

  it('the window closed 2.75 days ago: S = 12.5 days, the next valley on day 9.75 at 3.5 km/s; burning now costs 6.5 km/s even the long way round', () => {
    const h = hopNumbers(v())
    expect(h.synodic / DAY).toBeCloseTo(12.5, 9)
    const pc = porkchop(v())
    expect(pc.min.departDay).toBeCloseTo(9.75, 9)
    expect(h.synodic / DAY - pc.min.departDay).toBeCloseTo(2.75, 6)
    expect(Math.abs(h.waitFromEpoch / DAY - pc.min.departDay)).toBeLessThan(0.25)
    expect(h.departureMin).toBeGreaterThan(3_450)
    expect(h.departureMin).toBeLessThan(3_650)
    // Today: the cheapest cell on the grid is the plan's default, a 6.9-day arc past 180°.
    const now = hopBestOnDay(v(), 0)
    expect(now.tofDays).toBeCloseTo(v().porkchop!.defaultTofDays, 6)
    expect(now.dv).toBeGreaterThan(6_400)
    // Day 0 is the cheapest day until the valley: the cost climbs to a 30+ km/s wall before it falls.
    const days = pc.departDays.filter((d) => d < 9)
    for (const d of days) expect(hopBestOnDay(v(), d).dv).toBeGreaterThanOrEqual(now.dv - 1)
    expect(Math.max(...days.map((d) => hopBestOnDay(v(), d).dv))).toBeGreaterThan(30_000)
  })

  it('the builder: no payload buys the burn now (the cubesats leave the tug 5.6 km/s); in the window the smallsat and cubesats fit, the probe does not', () => {
    expect(builderSteps(l())).toEqual(['mission', 'payload', 'delivery', 'review'])
    const dv = (p: VehicleConfig['payloadId'], plan: { departDay?: number; tofDays?: number }) => buildChecks(l(), withPayload(p), undefined, plan).find((x) => x.id === 'dv')!
    for (const p of ['smallsat', 'cubesats', 'probe'] as const) expect(dv(p, {}).ok).toBe(false)
    expect(dv('smallsat', best()).ok).toBe(true)
    expect(dv('cubesats', best()).ok).toBe(true)
    expect(dv('probe', best()).ok).toBe(false)
    expect(session(l(), withPayload('cubesats')).sim.remainingDeltaV().total).toBeLessThan(levelNeed(l(), undefined, {}).total)
  }, 60_000)

  it('waiting for the window on the smallsat: departure 3.55 km/s, re-aim under 0.5 km/s, 600 km past Ash, ★★★', () => {
    const s = session(l(), withPayload('smallsat'), best())
    expect(s.sim.state.body).toBe('flint')
    const { r, titles } = fly(s)
    expect(r.outcome).toBe('success')
    expect(r.stars.stars).toBe(3)
    const b = r.voyage!.burns.map((x) => x.dv)
    expect(b[0]!).toBeGreaterThan(3_500)
    expect(b[0]!).toBeLessThan(3_650)
    expect(b[1]!).toBeLessThan(500)
    expect(r.voyage!.periapsisAlt! / 1000).toBeGreaterThan(200)
    expect(r.voyage!.periapsisAlt! / 1000).toBeLessThan(2000)
    expect(r.voyage!.soiMet! / DAY).toBeLessThan(4)
    expect(titles).toContain('Departure · the window')
    expect(titles).toContain('Periapsis · Ash')
    expect(r.breakpointsSkipped).toBe(0)
  }, 60_000)

  it('burning now runs the tug dry short of today’s C3: fail on Δv, even with the cubesats', () => {
    for (const p of ['cubesats', 'smallsat'] as const) {
      const d = fly(session(l(), withPayload(p)))
      expect(d.r.outcome).toBe('fail')
      expect(d.r.reason).toBe('fuel')
      expect(d.titles).toContain('Departure · off the window')
      expect(d.titles).toContain('Tug dry · short of the window')
    }
  }, 60_000)
})

describe('Act XII · 12.3 Backwards World', () => {
  const l = () => getLevel('12.3')
  const G0 = 9.80665
  const stack = (patch: Partial<VehicleConfig> = {}) => levelConfig({ ...DEFAULT_VEHICLE, ...patch }, l())
  const STACKS: Partial<VehicleConfig>[] = [{}, { boosterCount: 4 }, { boosterCount: 4, boosterKind: 'small' }, { boosterCount: 4, boosterKind: 'large' }, { boosterCount: 4, boosterKind: 'liquid' }, { payloadId: 'comsat', boosterCount: 4, boosterKind: 'large' }]
  const launch = (config: VehicleConfig, plan: FlightPlanChoice) => {
    const s = new FlightSession(config, l(), { plan })
    s.ignite()
    for (let frames = 0; (!s.result || s.breakpoint) && s.sim.state.t < 3600; frames++) {
      if (frames > 400_000) throw new Error(`stalled at t = ${s.sim.state.t.toFixed(1)} s`)
      if (s.breakpoint) s.continueBreakpoint()
      s.setWarp(1e12)
      s.tick(FRAME)
    }
    return { r: s.result!, s }
  }

  it('Widdershins: Earth’s mass and size, 1 g, a 6 h day turning backwards: the equator moves west at ωR = 1.86 km/s', () => {
    expect(WIDDERSHINS.surfaceGravity / G0).toBeCloseTo(1, 9)
    expect(WIDDERSHINS.massEarths).toBeCloseTo(1.008, 3)
    expect(WIDDERSHINS.radiusEarths).toBeCloseTo(1.004, 3)
    expect(BODIES.widdershins.rotationRate).toBeLessThan(0)
    expect((2 * Math.PI) / -BODIES.widdershins.rotationRate / 3600).toBeCloseTo(6, 9)
    expect(-BODIES.widdershins.rotationRate * BODIES.widdershins.radius).toBeCloseTo(1_862.4, 0)
    // Well short of break-up: ω²R/g = 5.5%.
    expect((BODIES.widdershins.rotationRate ** 2 * BODIES.widdershins.radius) / G0).toBeLessThan(0.06)
  })

  it('the Need: west takes ωR off the climb, east adds it: 2ωR = 3.7 km/s apart; every stack in the hangar is short going east, none going west', () => {
    const west = levelNeed(l(), undefined, { launchDir: 'west' }), east = levelNeed(l(), undefined, {})
    expect(east.total - west.total).toBeCloseTo(2 * 1_862.4, 0)
    expect(east.spin).toBeLessThan(0)
    for (const p of STACKS) {
      const dv = (plan: FlightPlanChoice) => buildChecks(l(), stack(p), undefined, plan).find((x) => x.id === 'dv')!.ok
      expect(dv({})).toBe(false)
      expect(dv({ launchDir: 'west' })).toBe(true)
    }
    const n = heavyNumbers(stack(), 150, heavyOpts(l(), { launchDir: 'west' }))
    expect(n.padAlong).toBeCloseTo(1_862.4, 0)
    expect(n.model.outcome).toBe('orbit')
    expect(heavyNumbers(stack({ boosterCount: 4, boosterKind: 'liquid' }), 150, heavyOpts(l(), {})).model.outcome).not.toBe('orbit')
  }, 60_000)

  it('west on four large solids: orbit at inclination 180° with ≥ 1.5 t of Stage 2 left, ★★★; west on the default pair: ★★', () => {
    const big = launch(stack({ boosterCount: 4, boosterKind: 'large' }), { launchDir: 'west' })
    expect(big.r.outcome).toBe('success')
    expect(big.r.stars.stars).toBe(3)
    expect(big.r.heavy!.peAlt / 1000).toBeGreaterThanOrEqual(150)
    expect(big.r.heavy!.s2Left).toBeGreaterThan(1_500)
    expect((big.s.sim.elements().inc * 180) / Math.PI).toBeGreaterThan(179)
    const pair = launch(stack(), { launchDir: 'west' })
    expect(pair.r.outcome).toBe('success')
    expect(pair.r.stars.stars).toBe(2)
  }, 120_000)

  it('east, the habit from Earth, falls back against the spin with every stack: fail, against-spin', () => {
    for (const p of [{}, { boosterCount: 4, boosterKind: 'large' }, { boosterCount: 4, boosterKind: 'liquid' }] as Partial<VehicleConfig>[]) {
      const { r } = launch(stack(p), {})
      expect(r.outcome).toBe('fail')
      expect(r.reason).toBe('against-spin')
      expect(r.heavy!.peAlt).toBeLessThan(0)
    }
  }, 180_000)
})

describe('Act XII · 12.4 Binary Hop', () => {
  const l = () => getLevel('12.4')
  const spec = () => l().binaryHop!
  const YEAR = 365.25 * DAY
  const AU = 1.495978707e11
  const C_BEST = { hopTarget: 'c', tofDays: 500 }
  /** Fly to the verdict at 10 years a second (the hold is one binary period, 29 years). */
  const hop = (config: VehicleConfig, plan: FlightPlanChoice) => {
    const s = session(l(), config, plan)
    const titles: string[] = []
    for (let frames = 0; (!s.result || s.breakpoint) && s.sim.state.t < 40 * YEAR; frames++) {
      if (frames > 200_000) throw new Error(`stalled at t = ${(s.sim.state.t / DAY).toFixed(1)} d`)
      if (s.breakpoint) {
        if (s.breakpoint.card) titles.push(s.breakpoint.card.title)
        s.continueBreakpoint()
      }
      s.setWarp(315_576_000)
      s.tick(FRAME)
    }
    return { s, r: s.result!, f: s.field as unknown as BinaryHopFlight, titles }
  }

  it('Tandem: a K1V and an M2V 10 AU apart (e 0.2, q = 1/3), period 28.9 years; Holman–Wiegert 0.254 a_b', () => {
    const w = hopWorldOf(spec())
    expect(l().act).toBe('XII')
    expect(TANDEM_A.luminositySuns).toBeCloseTo(0.76 ** 2 * (5100 / 5772) ** 4, 10)
    expect(TANDEM_B.luminositySuns).toBeCloseTo(0.4 ** 2 * (3550 / 5772) ** 4, 10)
    expect(w.binary.q).toBeCloseTo(1 / 3, 12)
    expect(w.periodS / YEAR).toBeCloseTo(28.87, 2)
    expect(w.hw).toBeCloseTo(0.254, 3)
    expect(w.critical).toBe(0.24)
    expect(BODIES.tandem.star).toBe(true)
    expect(BODIES.tandem.mu).toBe(TANDEM_A.mu)
    // B starts at apastron, 12 AU from A.
    expect(Math.hypot(w.y0[6]! - w.y0[0]!, w.y0[7]! - w.y0[1]!) / AU).toBeCloseTo(12, 9)
    // The planets: test bodies on circles about A; the candidate is not flown.
    expect(w.names).toEqual(['Tandem A', 'Tandem B', 'Tandem b', 'Tandem c'])
    expect(Array.from(w.mu.slice(2))).toEqual([0, 0])
    expect(w.index.d).toBe(-1)
  })

  it('the stored S-type scan is the scan: every phase kept at 0.24 a_b for 300 periods, none at 0.32', () => {
    const rows = spec().stability.rows
    const row = (a: number) => rows.find((r) => r[0] === a)![1]
    const s = sTypeStability(1 / 3, 0.2, { aRatios: [0.24, 0.32], periods: spec().stability.periods, phases: spec().stability.phases })
    expect(s.survival).toEqual([row(0.24), row(0.32)])
    expect(s.survival).toEqual([1, 0])
    expect(s.firstLoss[1]!).toBeLessThan(1)
  }, 120_000)

  it('flies about A: central μ_A + the hook = the n-body field less A’s own fall; coasts on Act X’s NBodyField', () => {
    const s = session(l(), withPayload('smallsat'), C_BEST)
    expect(s.sim.env.mu).toBe(TANDEM_A.mu)
    expect(s.sim.state.body).toBe('tandem')
    expect(s.sim.coaster).toBeInstanceOf(HostCoast)
    const field = (s.sim.coaster as HostCoast).field
    expect(field).toBeInstanceOf(NBodyField)
    const r = s.sim.state.r
    const hook: [number, number, number] = [0, 0, 0]
    s.sim.perturbations[0]!.accel(r, s.sim.state.v, 0, hook)
    const R = Math.hypot(...r)
    const pA = field.positionAt(0, 0, [0, 0, 0])
    const bary = field.field([r[0] + pA[0], r[1] + pA[1], r[2] + pA[2]], 0, [0, 0, 0])
    // A falls toward B: the frame about A takes that acceleration off.
    const pB = field.positionAt(1, 0, [0, 0, 0])
    const dB = Math.hypot(pB[0] - pA[0], pB[1] - pA[1], pB[2] - pA[2])
    const aA = [0, 1, 2].map((k) => (TANDEM_B.mu * (pB[k]! - pA[k]!)) / dB ** 3)
    for (let k = 0; k < 3; k++) expect(-(TANDEM_A.mu * r[k]!) / R ** 3 + hook[k]!).toBeCloseTo(bary[k]! - aA[k]!, 14)
    expect(s.field!.hud().fiction).toBe(false)
  })

  it('the planner: c costs least in 500 days (3.86 km/s), d in 860 (3.89); c on d’s 860 days costs over 50 km/s', () => {
    const c = hopBest(spec(), 'c'), d = hopBest(spec(), 'd')
    expect(c.tofDays).toBe(500)
    expect(c.dv / 1000).toBeCloseTo(3.86, 2)
    expect(d.tofDays).toBe(860)
    expect(d.dv / 1000).toBeCloseTo(3.89, 2)
    const p = hopPlan(spec(), { hopTarget: 'c', tofDays: 860 })
    expect(p.dv1 + p.dv2).toBeGreaterThan(50_000)
    // The default is d, on its own best time; the planner flags it outside the critical radius.
    expect(hopPlan(spec(), {}).target).toBe('d')
    expect(fieldPreview(l(), {})!.ok).toBe(false)
    expect(fieldPreview(l(), C_BEST)!.ok).toBe(true)
  })

  it('the builder: a mid-mission build on the tug; the smallsat and cubesats fit either target, the 1.5 t probe neither', () => {
    expect(builderSteps(l())).toEqual(['mission', 'payload', 'delivery', 'review'])
    const c = levelConfig(withPayload('smallsat'), l())
    expect(c.tug).toEqual({ fuelFraction: 1 })
    const dv = (p: VehicleConfig['payloadId'], plan: FlightPlanChoice) => buildChecks(l(), withPayload(p), undefined, plan).find((x) => x.id === 'dv')!
    for (const plan of [{}, C_BEST]) {
      expect(dv('smallsat', plan).ok).toBe(true)
      expect(dv('cubesats', plan).ok).toBe(true)
      expect(dv('probe', plan).ok).toBe(false)
    }
  })

  it('to Tandem c in 500 days on the smallsat: corrections for B under 0.2 km/s, on station at 0.14 a_b, e under 0.02 for a binary period: ★★★', () => {
    const { r, f, titles } = hop(withPayload('smallsat'), C_BEST)
    expect(r.outcome).toBe('success')
    expect(r.stars.stars).toBe(3)
    expect(f.orbit!.rM / f.world.ab).toBeCloseTo(0.14, 3)
    expect(f.eMaxSeen).toBeLessThan(0.02)
    expect(f.precision().dvOverBestPct!).toBeLessThan(10)
    const tcm = f.burns.filter((b) => b.kind === 'tcm' && b.done).reduce((a, b) => a + b.dv!, 0)
    expect(tcm).toBeGreaterThan(10)
    expect(tcm).toBeLessThan(200)
    expect(f.energyDrift()).toBeLessThan(1e-9)
    expect(titles[0]).toBe('Departure · 500 days to Tandem c')
    expect(titles.at(-1)).toBe('On station behind Tandem c')
  }, 60_000)

  it('the default, catalogue planet d at 0.32 a_b: reached on a full tug, then B pumps the orbit: fail, stype-unstable (not fuel)', () => {
    const { s, r, f, titles } = hop(withPayload('smallsat'), {})
    expect(r.outcome).toBe('fail')
    expect(r.reason).toBe('stype-unstable')
    expect(f.orbit!.rM / f.world.ab).toBeCloseTo(0.32, 3)
    expect(f.orbit!.e).toBeLessThan(0.01)
    expect(s.sim.state.stages.kick.fuel).toBeGreaterThan(100)
    // Lost within the binary period, as the scan says.
    expect((s.sim.state.t - f.orbit!.t) / f.world.periodS).toBeLessThan(1)
    expect(titles.at(-1)).toBe("At Tandem d's catalogue orbit")
  }, 60_000)

  it('c on the default 860 days, or the probe on c’s best: the tug runs dry: fail, fuel', () => {
    for (const [config, plan] of [[withPayload('smallsat'), { hopTarget: 'c' }], [withPayload('probe'), C_BEST]] as const) {
      const { r } = hop(config, plan)
      expect(r.outcome).toBe('fail')
      expect(r.reason).toBe('fuel')
    }
  }, 60_000)
})
