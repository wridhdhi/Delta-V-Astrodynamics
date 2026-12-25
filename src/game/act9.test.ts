import { describe, expect, it } from 'vitest'
import { EARTH_MOON, jacobiAtRest, lagrangePoints, lowEnergyLunarTransfer } from '@/sim/cr3bp'
import { DEFAULT_VEHICLE } from '@/sim/vehicle'
import { fieldPreview } from './fieldFlight'
import { getLevel, levelConfig, levelNeed, type FlightPlanChoice, type LevelMeta } from './levels'
import { FlightSession } from './session'
import { captureArc, haloReference, hohmannArc, l1Best, l1GateTli, l1Plan, WSB_ARCS, wsbArc, wsbBest, type ThreeBodyFlight } from './threeBody'

const FRAME = 1 / 60
const DAY = 86_400
const DEG = Math.PI / 180

/** Fly to the result at the highest warp the session allows, pressing Continue at each card. */
function fly(s: FlightSession, maxDays = 120) {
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
const row = (s: FlightSession, label: string) => s.result?.field?.rows.find((x) => x.label === label)?.value

describe('Act IX levels', () => {
  it('load as Act IX after Act VI, on the probe (9.1, 9.3) or Relay-1 with RCS (9.2)', () => {
    for (const id of ['9.1', '9.2', '9.3']) expect(getLevel(id).act).toBe('IX')
    expect(levelConfig(DEFAULT_VEHICLE, getLevel('9.1'))).toMatchObject({ payloadId: 'probe', departure: { engineId: 'hydrolox' } })
    expect(levelConfig(DEFAULT_VEHICLE, getLevel('9.3'))).toMatchObject({ payloadId: 'probe', departure: { engineId: 'hydrolox' } })
    const c = levelConfig(DEFAULT_VEHICLE, getLevel('9.2'))
    expect(c.payloadId).toBe('relay1')
    expect(c.rcs).toBe(true)
    const s = session(getLevel('9.1'))
    // Coasts on the integrator (no Kepler rails), with the Moon's pull as a hook.
    expect(s.sim.coaster).not.toBeNull()
    expect(s.sim.perturbations.map((p) => p.id)).toEqual(['moon'])
    expect(session(getLevel('9.3'), { route: 'wsb' }).sim.perturbations.map((p) => p.id)).toEqual(['moon', 'sun'])
  })
})

describe('Act IX · 9.1 L1', () => {
  const l = () => getLevel('9.1')

  it('the Jacobi gate opens at 3,090 m/s, but the arc reaches L1 only from about 3,112 m/s', () => {
    const P = lagrangePoints(EARTH_MOON.mu)
    expect(P.L1[0]).toBeCloseTo(0.836915, 5)
    expect(jacobiAtRest(P.L1, EARTH_MOON.mu)).toBeCloseTo(3.1883, 4)
    expect(l1GateTli(200)).toBeCloseTo(3090, 0)
    // At the gate C = C(L1): the curves just touch at L1, the arc stays far off.
    expect(l1Plan(3090).missKm).toBeGreaterThan(20_000)
    expect(l1Plan(3100).missKm).toBeGreaterThan(5_000)
    expect(l1Plan(3115).missKm).toBeLessThan(1_000)
    // The level's precomputed best is the search's answer.
    const best = l1Best(200)
    expect(best.tliMs).toBeCloseTo(l().threeBody!.tli!.bestMs!, 0)
    expect(best.total).toBeGreaterThan(3_790)
    expect(best.total).toBeLessThan(3_830)
    const p = fieldPreview(l(), { tliMs: 3115 })!
    expect(p.ok).toBe(true)
    expect(fieldPreview(l(), {})!.ok).toBe(false)
  })

  it('flies 3,115 m/s: TLI, two corrections under 5 m/s, stopped at L1 within 5,000 km and 50 m/s, ★★★', () => {
    const s = session(l(), { tliMs: 3115 })
    const { r, cards } = fly(s, 30)
    expect(r.outcome).toBe('success')
    expect(r.stars.stars).toBe(3)
    expect(cards.filter((c) => c === 'departure-cutoff').length).toBe(4)
    const f = s.field as unknown as ThreeBodyFlight
    expect(f.arrived!.rangeM).toBeLessThan(5_000_000)
    expect(f.arrived!.speedMs).toBeLessThan(50)
    // Within 2% of the planner's best total.
    expect(s.sim.state.dvSpent / f.bestDv()).toBeLessThan(1.02)
    expect(row(s, 'Arrival at L1')).toMatch(/m\/s$/)
  })

  it('the default 3,090 m/s fails: the gate stays shut (C > C(L1))', () => {
    const { r } = fly(session(l()), 30)
    expect(r.outcome).toBe('fail')
    expect(r.reason).toBe('gate-shut')
  })

  it('3,100 m/s opens the gate but the arc never comes near L1: short of L1', () => {
    const { r } = fly(session(l(), { tliMs: 3100 }), 30)
    expect(r.outcome).toBe('fail')
    expect(r.reason).toBe('short-of-l1')
  })
})


describe('Act IX · 9.2 Halo L2', () => {
  const l = () => getLevel('9.2')

  it('the 9,000 km L2 halo: period 14.81 d, an unstable mode that e-folds in under 2 days', () => {
    const h = haloReference(2, 9000)
    expect(h.periodS / DAY).toBeCloseTo(14.81, 1)
    expect(h.orbit.lambdaMax).toBeGreaterThan(500)
    expect(h.eFoldS / DAY).toBeLessThan(2.5)
  })

  it('trims every 2 days: 60 days on station, under 1 m/s of trims, ★★★', () => {
    const s = session(l(), { trimDays: 2 })
    const { r } = fly(s, 70)
    expect(r.outcome).toBe('success')
    expect(r.stars.stars).toBe(3)
    const f = s.field as unknown as ThreeBodyFlight
    expect(f.trimDv).toBeLessThan(1)
    expect(f.maxDevM).toBeLessThan(100_000)
  })

  it('the default (every 7 days) holds, but pays more than 1 m/s: ★★ only', () => {
    const s = session(l())
    const { r } = fly(s, 70)
    expect(r.outcome).toBe('success')
    expect(r.stars.stars).toBe(2)
    expect((s.field as unknown as ThreeBodyFlight).trimDv).toBeGreaterThan(1)
  })

  it('no trims: the 10 cm/s insertion error grows until the craft leaves the halo', () => {
    const { r } = fly(session(l(), { trimDays: 0 }), 70)
    expect(r.outcome).toBe('fail')
    expect(r.reason).toBe('left-halo')
  })

  it('trims that cancel the stable mode instead of the unstable one leave the halo too', () => {
    const s = session(l(), { trimDays: 2 })
    ;(s.field as unknown as { trimMode: string }).trimMode = 'stable'
    const { r } = fly(s, 70)
    expect(r.outcome).toBe('fail')
    expect(r.reason).toBe('left-halo')
  })
})

describe('Act IX · 9.3 Ballistic Capture', () => {
  const l = () => getLevel('9.3')
  const spec = () => l().threeBody!

  it('the table: 35 launch days, each a low-energy arc of 3.856–3.863 km/s and 76–99 days, reproduced by its arc', () => {
    expect(WSB_ARCS.length).toBe(35)
    for (const r of WSB_ARCS) {
      expect(r.total).toBeGreaterThan(3.855)
      expect(r.total).toBeLessThan(3.864)
    }
    // Row 19 (Sun at 286°) from the transfer search itself.
    const r19 = WSB_ARCS[19]!
    const fresh = lowEnergyLunarTransfer({ sunPhase: r19.sunDeg * DEG, thetaMin: 95 * DEG, thetaMax: 175 * DEG, scan: 160 })!
    expect(fresh.total).toBeCloseTo(r19.total, 6)
    expect(fresh.theta).toBeCloseTo(r19.theta, 8)
    // The flight's arc (shot backward from the lunar periapsis) has the table's budget.
    const a = wsbArc(19, 100, 200, spec().capture!.epochSunDeg)!
    expect((a.tliMs + a.loiMs) / 1000).toBeCloseTo(r19.total, 3)
    expect(wsbBest(spec())).toBeCloseTo(3855.6, 0)
  })

  it('Hohmann on the same model: 3.95 km/s in 5 days; the low-energy route saves about 90 m/s and takes 80 days more', () => {
    const h = hohmannArc(19, 100, 200, spec().capture!.epochSunDeg)!
    expect((h.tliMs + h.loiMs) / 1000).toBeCloseTo(3.953, 2)
    expect(h.tofDays).toBeLessThan(6)
    const w = captureArc(spec(), { route: 'wsb', arc: 19 })!
    expect(h.tliMs + h.loiMs - (w.tliMs + w.loiMs)).toBeGreaterThan(80)
    expect(w.tofDays - h.tofDays).toBeGreaterThan(75)
    expect(levelNeed(l(), undefined, { route: 'wsb', arc: 19 }).total).toBeLessThan(levelNeed(l()).total)
  })

  it('flies the low-energy arc of launch day 19: TLI, corrections under 1 m/s, LOI ≈ 0.67 km/s, 100 km circular, ★★★', () => {
    const s = session(l(), { route: 'wsb', arc: 19 })
    const { r } = fly(s, 110)
    expect(r.outcome).toBe('success')
    expect(r.stars.stars).toBe(3)
    const f = s.field as unknown as ThreeBodyFlight
    expect(Math.abs(f.lunar!.peAlt / 1000 - 100)).toBeLessThan(20)
    expect(f.lunar!.e).toBeLessThan(0.05)
    expect(s.sim.state.t / DAY).toBeGreaterThan(75)
  })

  it('the default Hohmann route runs dry braking at the Moon: fuel', () => {
    const { r } = fly(session(l()), 20)
    expect(r.outcome).toBe('fail')
    expect(r.reason).toBe('fuel')
  })
})
