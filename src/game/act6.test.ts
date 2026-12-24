import { describe, expect, it } from 'vitest'
import { BODIES } from '@/sim/bodies'
import { captureDv, departureDv } from '@/sim/conics'
import { ENGINES } from '@/sim/parts'
import { DEFAULT_VEHICLE } from '@/sim/vehicle'
import { getLevel, levelConfig, levelNeed, type LevelMeta } from './levels'
import { FlightSession } from './session'
import { buildHud } from './hud'
import { isEngineUnlocked } from './unlocks'
import { captureDvAt, hohmannArrivalVInf, ionSpiral, porkchop, voyageSetup } from './voyage'

const FRAME = 1 / 60
const DAY = 86_400

/** Fly to the result at the highest warp the session allows, pressing Continue at each card. */
function fly(s: FlightSession, maxDays = 400) {
  const cards: string[] = []
  for (let frames = 0; (!s.result || s.breakpoint) && s.sim.state.t < maxDays * DAY; frames++) {
    if (frames > 400_000) throw new Error(`stalled at t = ${s.sim.state.t.toFixed(1)} s about ${s.sim.state.body}`)
    if (s.breakpoint) {
      cards.push(s.breakpoint.type)
      s.continueBreakpoint()
    }
    s.setWarp(1_000_000)
    s.tick(FRAME)
  }
  return { r: s.result!, cards }
}

const session = (l: LevelMeta, plan = {}) => new FlightSession(DEFAULT_VEHICLE, l, { plan })

describe('Act VI hardware', () => {
  it('nuclear thermal and ion unlock in Act VI, fusion in Act X', () => {
    expect(isEngineUnlocked(ENGINES.nuclear, 'V')).toBe(false)
    expect(isEngineUnlocked(ENGINES.nuclear, 'VI')).toBe(true)
    expect(isEngineUnlocked(ENGINES.ion, 'VI')).toBe(true)
    expect(isEngineUnlocked(ENGINES.fusion, 'IX')).toBe(false)
    expect(isEngineUnlocked(ENGINES.fusion, 'X')).toBe(true)
  })

  it('a voyage flies the Pathfinder probe on its departure stage and ion engine, as the level loads them', () => {
    const c = levelConfig(DEFAULT_VEHICLE, getLevel('6.2'))
    expect(c.payloadId).toBe('probe')
    expect(c.departure).toEqual({ engineId: 'nuclear', fuelFraction: 0.45 })
    expect(c.sat).toEqual({ fuelFraction: 1, engineId: 'ion' })
    const s = session(getLevel('6.2'))
    // The probe starts in its parking orbit: Stage 2 gone, the nuclear stage under it.
    expect(s.sim.state.stages.s2.attached).toBe(false)
    expect(s.sim.state.stages.kick.attached).toBe(true)
    expect(s.spec.kick?.engine.id).toBe('nuclear')
    expect(s.spec.sat?.engine.id).toBe('ion')
    expect(s.sim.departure).toBe(true)
  })
})

describe('Act VI · 6.1 Moonshot', () => {
  const l = () => getLevel('6.1')

  it('plans TLI in the Moon’s plane: ≈ 3.13 km/s reaches the SOI; LOI ≈ 0.8 km/s for 100 km; 3,110 m/s falls short', () => {
    const p = voyageSetup('6.1', l().voyage!, { tliDv: 3130 }).numbers
    expect(p.vInf).toBeGreaterThan(600)
    expect(p.vInf).toBeLessThan(900)
    expect(p.burns[2]!.dv).toBeGreaterThan(750)
    expect(p.burns[2]!.dv).toBeLessThan(850)
    // More TLI arrives sooner and faster: LOI grows.
    const fast = voyageSetup('6.1', l().voyage!, { tliDv: 3200 }).numbers
    expect(fast.soiMet!).toBeLessThan(p.soiMet!)
    expect(fast.burns[2]!.dv).toBeGreaterThan(p.burns[2]!.dv + 250)
    expect(voyageSetup('6.1', l().voyage!, { tliDv: 3110 }).numbers.vInf).toBeNull()
    expect(levelNeed(l(), undefined, { tliDv: 3130 }).total).toBeCloseTo(p.ideal + 30, 6)
  })

  it('flies the plan at 3,130 m/s: TLI, a correction of under 5 m/s at 66,100 km, LOI at perilune: 100 km circular, ★★★', () => {
    const s = session(l(), { tliDv: 3130 })
    const { r, cards } = fly(s, 20)
    expect(r.outcome).toBe('success')
    expect(r.stars.stars).toBe(3)
    expect(s.sim.state.body).toBe('moon')
    expect(r.peAlt).toBeGreaterThan(75_000)
    expect(r.apAlt).toBeLessThan(125_000)
    const v = r.voyage!
    expect(v.burns.map((b) => b.dv)[0]).toBeCloseTo(3130, -1)
    expect(v.burns[1]!.dv).toBeLessThan(5)
    expect(v.burns[2]!.dv).toBeGreaterThan(750)
    expect(v.burns[2]!.dv).toBeLessThan(850)
    expect(v.dvSpent).toBeLessThan(4000)
    expect(cards).toEqual(['departure-ignition', 'departure-cutoff', 'soi-enter', 'departure-ignition', 'departure-cutoff', 'departure-ignition', 'departure-cutoff'])
    expect(r.breakpointsSkipped).toBe(0)
    // The SOI switch happened at the Moon's sphere of influence, on rails.
    const enter = s.sim.state.events.find((e) => e.type === 'soi-enter')!
    expect(enter.body).toBe('moon')
    expect(BODIES.moon.soi / 1e3).toBeCloseTo(66_100, -2)
  }, 60_000)

  it('3,110 m/s never reaches the Moon (missed-soi); without the correction LOI rounds off the wrong orbit; the default 3,200 m/s spends over 4 km/s', () => {
    expect(fly(session(l(), { tliDv: 3110 }), 30).r.reason).toBe('missed-soi')
    const s = session(l(), { tliDv: 3130 })
    s.autopilot.plan = [s.autopilot.plan[0]!, s.autopilot.plan[2]!]
    const r = fly(s, 20).r
    expect(r.reason).toBe('wrong-orbit')
    const d = fly(session(l()), 20).r
    expect(d.outcome).toBe('success')
    expect(d.stars.stars).toBeLessThan(3)
    expect(d.voyage!.dvSpent).toBeGreaterThan(4_200)
  }, 90_000)
})

describe('Act VI · 6.2 Red Window', () => {
  const l = () => getLevel('6.2')

  it('the porkchop of the 2033 window: Lambert at every cell, least C3 ≈ 7.8 km²/s²; departure Δv by vis-viva', () => {
    const p = porkchop(l().voyage!)
    expect(p.cells.every((c) => Number.isFinite(c.c3))).toBe(true)
    expect(p.min.c3 / 1e6).toBeGreaterThan(7.0)
    expect(p.min.c3 / 1e6).toBeLessThan(9.0)
    const n = voyageSetup('6.2', l().voyage!, { departDay: p.min.departDay, tofDays: p.min.tofDays }).numbers
    expect(n.burns[0]!.dv).toBeCloseTo(departureDv(BODIES.earth.radius + 300e3, Math.sqrt(p.min.c3), BODIES.earth.mu), 6)
    // An ion spiral out of the same orbit costs about the circular speed: more than twice the burn.
    const ion = ionSpiral(BODIES.earth.radius + 300e3, BODIES.earth.mu, 2, 1_800)
    expect(ion.dv).toBeGreaterThan(2 * n.burns[0]!.dv)
    expect(ion.time / DAY).toBeGreaterThan(70)
  })

  it('flies the least-C3 cell: the nuclear stage to C3, the ion engine re-aims (hours of 2 N), a trim at Mars: 600 km pass, ★★★', () => {
    const p = porkchop(l().voyage!)
    const s = session(l(), { departDay: p.min.departDay, tofDays: p.min.tofDays })
    const { r, cards } = fly(s, 400)
    expect(r.outcome).toBe('success')
    expect(r.stars.stars).toBe(3)
    const v = r.voyage!
    expect(v.departureC3! / p.min.c3).toBeCloseTo(1, 3)
    expect(v.periapsisAlt!).toBeGreaterThan(500_000)
    expect(v.periapsisAlt!).toBeLessThan(700_000)
    const ion = v.burns.filter((b) => b.stage === 'sat')
    expect(ion.length).toBe(2)
    expect(ion[0]!.dv).toBeGreaterThan(20)
    expect(ion[0]!.dv).toBeLessThan(300)
    expect(cards.slice(0, 5)).toEqual(['departure-ignition', 'departure-cutoff', 'soi-exit', 'thrusters-on', 'thrusters-off'])
    expect(r.breakpointsSkipped).toBe(0)
  }, 60_000)

  it('the default cell reaches Mars on twice the least C3 (no ★★★); with no re-aim the probe misses Mars’s SOI', () => {
    const d = fly(session(l()), 400).r
    expect(d.outcome).toBe('success')
    expect(d.precision.met).toBe(false)
    expect(d.precision.value).toBeGreaterThan(50)
    const p = porkchop(l().voyage!)
    const s = session(l(), { departDay: p.min.departDay, tofDays: p.min.tofDays })
    s.autopilot.plan = [s.autopilot.plan[0]!]
    expect(fly(s, 400).r.reason).toBe('missed-soi')
  }, 90_000)
})

describe('Act VI · 6.3 Slingshot', () => {
  const l = () => getLevel('6.3')

  it('the turn δ = 2 asin(1 / (1 + rₚv∞²/μ)) grows as the pass closes in, and the planned perihelion falls', () => {
    const near = voyageSetup('6.3', l().voyage!, { flybyKm: 400 }).numbers
    const far = voyageSetup('6.3', l().voyage!, { flybyKm: 20_000 }).numbers
    expect(near.turn!).toBeGreaterThan(far.turn!)
    expect(near.perihelionAu!).toBeLessThan(far.perihelionAu!)
    expect(near.vInf! / 1000).toBeCloseTo(3.56, 1)
  })

  it('flies a 400 km pass: the ion engine aims the B-plane, Venus turns v∞, perihelion 0.72 → 0.53 AU, ★★★', () => {
    const s = session(l(), { flybyKm: 400 })
    const { r, cards } = fly(s, 60)
    expect(r.outcome).toBe('success')
    expect(r.stars.stars).toBe(3)
    const v = r.voyage!
    expect(v.periapsisAlt! / 1000).toBeCloseTo(400, -1)
    expect(v.after!.perihelionAu).toBeLessThan(0.56)
    expect(cards).toEqual(['thrusters-on', 'thrusters-off', 'soi-enter', 'periapsis', 'soi-exit'])
  }, 60_000)

  it('the default 20,000 km pass turns too little (weak-flyby); with no aim the probe flies into Venus', () => {
    expect(fly(session(l()), 60).r.reason).toBe('weak-flyby')
    const s = session(l(), { flybyKm: 400 })
    s.autopilot.plan = []
    const r = fly(s, 60).r
    expect(r.outcome).toBe('fail')
    expect(['impact', 'breakup', 'too-low']).toContain(r.reason)
  }, 90_000)
})

describe('Act VI · 6.4 Jupiter Capture', () => {
  const l = () => getLevel('6.4')

  it('Oberth: capture at 5 R_J ≈ 0.9 km/s against 1.8 km/s at 20 R_J and 2.4 at 40, from the Hohmann v∞ ≈ 5.6 km/s', () => {
    const v = l().voyage!
    expect(hohmannArrivalVInf('jupiter') / 1000).toBeCloseTo(5.64, 1)
    expect(captureDvAt(v, 5) / 1000).toBeCloseTo(0.92, 1)
    expect(captureDvAt(v, 20)).toBeGreaterThan(1.9 * captureDvAt(v, 5))
    const J = BODIES.jupiter
    expect(captureDvAt(v, 40)).toBeCloseTo(captureDv(40 * J.radius, hohmannArrivalVInf('jupiter'), 200 * J.radius, J.mu), 6)
  })

  it('flies a 5 R_J periapsis: one burn there, apoapsis 200 R_J, under 1 km/s, ★★★', () => {
    const s = session(l(), { captureRadii: 5 })
    const { r } = fly(s, 100)
    expect(r.outcome).toBe('success')
    expect(r.stars.stars).toBe(3)
    expect(r.voyage!.dvSpent).toBeLessThan(1_000)
    expect(r.apAlt / BODIES.jupiter.radius).toBeGreaterThan(190)
    expect(r.apAlt / BODIES.jupiter.radius).toBeLessThan(201)
  }, 60_000)

  it('the default 20 R_J periapsis runs the capture stage dry on the hyperbola: it leaves Jupiter', () => {
    const r = fly(session(l()), 300).r
    expect(r.outcome).toBe('fail')
    expect(['fuel', 'no-capture']).toContain(r.reason)
  }, 60_000)
})

describe('Act VI HUD', () => {
  it('builds the voyage rows from the sim on every level, before and after the flight', () => {
    for (const id of ['6.1', '6.2', '6.3', '6.4']) {
      const s = session(getLevel(id))
      const h0 = buildHud(s)
      expect(h0.voyage).not.toBeNull()
      expect(h0.voyage!.body).toBe(s.sim.state.body)
      expect(Number.isFinite(h0.voyage!.toTarget)).toBe(true)
      expect(Number.isFinite(h0.voyage!.c3)).toBe(true)
      expect(h0.nextStage.label).toBe(s.sim.departure ? 'ignite departure stage' : h0.nextStage.label)
      fly(s, 400)
      const h1 = buildHud(s)
      expect(h1.result).not.toBeNull()
      expect(h1.voyage!.lowestAlt === null || Number.isFinite(h1.voyage!.lowestAlt)).toBe(true)
    }
  }, 120_000)
})
