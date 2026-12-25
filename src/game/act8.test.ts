import { describe, expect, it } from 'vitest'
import { BODIES } from '@/sim/bodies'
import { DEG } from '@/sim/constants'
import { MAX_WARP_DECADES } from '@/sim/decayRails'
import { MAX_WARP_J2 } from '@/sim/meanElements'
import { CRITICAL_INCLINATION, YEAR } from '@/sim/perturbations'
import { DEFAULT_VEHICLE, type VehicleConfig } from '@/sim/vehicle'
import { getLevel, levelConfig, levelNeed, type FlightPlanChoice } from './levels'
import { decayNumbers, nodeRateDegDay, realOrbitPlan } from './realOrbits'
import { FlightSession } from './session'

const FRAME = 1 / 60
const DAY = 86_400

/** Fly to the result at the highest warp the session allows, pressing Continue at each card. */
function fly(s: FlightSession, maxYears = 30) {
  const cards: string[] = []
  for (let frames = 0; (!s.result || s.breakpoint) && s.sim.state.t < maxYears * YEAR; frames++) {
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

const session = (id: string, plan: FlightPlanChoice = {}, config: VehicleConfig = DEFAULT_VEHICLE) => new FlightSession(config, getLevel(id), { plan })

describe('Act VIII · 8.1 Sun-Sync', () => {
  it('plans 97.79° at 600 km (mean): the node turns 0.9856°/day; 0.79° costs ≈ 104 m/s at the node', () => {
    const p = realOrbitPlan(getLevel('8.1'), { realIncDeg: 97.79 })!
    expect(p.sunSyncIncDeg).toBeCloseTo(97.79, 1)
    expect(nodeRateDegDay(600e3, 97.79)).toBeCloseTo(0.9856, 3)
    expect(p.ideal).toBeGreaterThan(100)
    expect(p.ideal).toBeLessThan(108)
    expect(Math.abs(p.ltanDriftMinYr)).toBeLessThan(10)
  })

  it('flies the plan to ★★★: one burn at the node, a year of watch at 10,000,000×, the node holds 10:30', () => {
    const s = session('8.1', { realIncDeg: 97.79 })
    expect(s.sim.maxWarp()).toBe(MAX_WARP_J2)
    const { r } = fly(s, 2)
    const f = r.real!
    console.log('8.1', JSON.stringify({ out: r.outcome, reason: r.reason, stars: r.stars.stars, inc: f.mean!.inc / DEG, a: (f.mean!.a - BODIES.earth.radius) / 1000, e: f.mean!.e, rate: f.nodeRateDegDay, dv: f.dvSpent, ideal: f.ideal, ltan: [f.ltanStart, f.ltanEnd], sso: f.sunSyncIncDeg, prec: r.precision.value, sec: r.second?.value }))
    expect(r.outcome).toBe('success')
    expect(r.stars.stars).toBe(3)
    expect(f.watchedDays).toBeGreaterThanOrEqual(365)
    expect(Math.abs(f.nodeRateDegDay! - 0.9856)).toBeLessThan(0.002)
    expect(Math.abs((f.ltanEnd! - f.ltanStart!) * 60)).toBeLessThan(5)
  })

  it('the default (97.0°, no turn) fails: the node lags the Sun', () => {
    const { r } = fly(session('8.1'), 2)
    console.log('8.1 default', r.outcome, r.reason, r.real?.nodeRateDegDay)
    expect(r.outcome).toBe('fail')
    expect(r.reason).toBe('node-drift')
    expect(r.real!.nodeRateDegDay!).toBeLessThan(0.98)
  })
})

describe('Act VIII · 8.2 Molniya', () => {
  it('plans 63.4°: a mean a of 26,562 km needs the osculating apoapsis aimed tens of km off', () => {
    const p = realOrbitPlan(getLevel('8.2'), { realIncDeg: CRITICAL_INCLINATION / DEG })!
    console.log('8.2 plan', JSON.stringify({ dv: p.dv, ideal: p.ideal, a: p.mean!.a / 1000, e: p.mean!.e, argpRate: p.argpRateDegYr, aOff: p.aOffset, burns: p.burns }))
    expect(Math.abs(p.mean!.a - 26_562e3)).toBeLessThan(1000)
    expect(Math.abs(p.argpRateDegYr)).toBeLessThan(0.05)
    expect(Math.abs(p.aOffset)).toBeGreaterThan(20e3)
  })

  it('flies 63.43° to ★★★: plane change, apogee raise at u = 270°, five years with ω standing still', () => {
    const { r } = fly(session('8.2', { realIncDeg: CRITICAL_INCLINATION / DEG }), 6)
    const f = r.real!
    console.log('8.2', JSON.stringify({ out: r.outcome, reason: r.reason, stars: r.stars.stars, inc: f.mean!.inc / DEG, a: f.mean!.a / 1000, pe: (f.mean!.a * (1 - f.mean!.e) - BODIES.earth.radius) / 1000, w: f.mean!.argp / DEG, drift: f.argpDriftDegYr, dv: f.dvSpent, ideal: f.ideal, goal: r.goal }))
    expect(r.outcome).toBe('success')
    expect(r.stars.stars).toBe(3)
  })

  it('at 62° the perigee drifts: wrong-way ω', () => {
    const { r } = fly(session('8.2'), 6)
    console.log('8.2 default', r.outcome, r.reason, r.real?.argpDriftDegYr)
    expect(r.outcome).toBe('fail')
    expect(r.reason).toBe('perigee-drift')
  })
})

describe('Act VIII · 8.3 Decay', () => {
  const sailCfg: VehicleConfig = { ...DEFAULT_VEHICLE, sail: true }

  it('Kite-7 bare: ≈ 111 years; with the sail ≈ 11 years; the 25-year ceilings 633 km and 812 km', () => {
    const bare = decayNumbers(getLevel('8.3'), false)!
    const sail = decayNumbers(getLevel('8.3'), true)!
    console.log('8.3 numbers', bare.years, bare.otherYears, bare.ceiling / 1000, sail.years, sail.otherYears, sail.ceiling / 1000)
    expect(bare.years).toBeGreaterThan(100)
    expect(bare.years).toBeLessThan(120)
    expect(sail.years).toBeGreaterThan(10)
    expect(sail.years).toBeLessThan(12.5)
    expect(Math.abs(bare.ceiling / 1000 - 633)).toBeLessThan(15)
    expect(Math.abs(sail.ceiling / 1000 - 812)).toBeLessThan(15)
    expect(levelConfig(sailCfg, getLevel('8.3')).payloadId).toBe('kite7')
    expect(levelConfig(sailCfg, getLevel('8.3')).sail).toBe(true)
    expect(levelConfig(sailCfg, getLevel('8.1')).sail).toBeUndefined()
    expect(levelNeed(getLevel('8.3')).total).toBe(0)
  })

  it('with the sail and the ceiling answered: re-enters in ≈ 11 years at the decades warp, ★★★', () => {
    const s = session('8.3', { ceilingKm: 810 }, sailCfg)
    expect(s.sim.maxWarp()).toBe(MAX_WARP_DECADES)
    const { r } = fly(s, 30)
    const f = r.real!
    console.log('8.3', JSON.stringify({ out: r.outcome, reason: r.reason, stars: r.stars.stars, years: f.reentryYears, other: f.otherPhaseYears, ceil: f.ceilingKm }))
    expect(r.outcome).toBe('success')
    expect(f.reentryYears!).toBeGreaterThan(10)
    expect(f.reentryYears!).toBeLessThan(12.5)
    expect(r.stars.stars).toBe(3)
  })

  it('without the sail it is still up at 25 years', () => {
    const { r } = fly(session('8.3'), 30)
    expect(r.outcome).toBe('fail')
    expect(r.reason).toBe('lifetime')
    expect(r.met).toBeGreaterThanOrEqual(25 * YEAR - DAY)
  })
})
