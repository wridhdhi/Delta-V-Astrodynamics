import { describe, expect, it } from 'vitest'
import { MU, R_EARTH } from '@/sim/constants'
import { absoluteState } from '@/sim/cw'
import { solveLambert } from '@/sim/lambert'
import { circularSpeed, propagateKepler, visViva } from '@/sim/orbit'
import { RCS } from '@/sim/rcs'
import { cross3, len3, vec3, type Vec3 } from '@/sim/vec3'
import { DEFAULT_VEHICLE } from '@/sim/vehicle'
import { buildHud } from './hud'
import { getLevel, levelConfig, levelNeed, nextLevel, SITES, validateLevel, type FlightPlanChoice } from './levels'
import { catchUpOrbit, lambertCost, navBest, navCost, navSigmas, phasingGainDeg, porkchop, rendezvousIdealDv, rendezvousStart } from './rendezvous'
import { FlightSession, type FlightResult } from './session'

const FRAME = 1 / 60

/** Fly a session to its result: breakpoints continued (their cards kept), warp as high as the session allows. */
function flyToResult(s: FlightSession, maxT: number, cards: { type: string; equation: string }[] = [], warp = 10_000): FlightResult {
  for (let frames = 0; (!s.result || s.breakpoint) && s.sim.state.t < maxT; frames++) {
    if (frames > 400_000) throw new Error(`stalled at t = ${s.sim.state.t.toFixed(1)} s`)
    if (s.breakpoint) {
      cards.push({ type: s.breakpoint.type, equation: s.breakpoint.card.equation })
      s.continueBreakpoint()
    }
    s.setWarp(warp)
    s.tick(FRAME)
  }
  return s.result!
}

const session = (id: string, plan: FlightPlanChoice = {}, breakpoints = true) => new FlightSession(DEFAULT_VEHICLE, getLevel(id), { plan, breakpoints })

/** The numbers of an equation "… = a − b = c …" (commas as thousands separators). */
const numbers = (eq: string) => [...eq.replace(/(\d),(\d{3})/g, '$1$2').matchAll(/−?\d+(?:\.\d+)?/g)].map((m) => Number(m[0].replace('−', '-')))

describe('Act V · 5.1 Catch-up (phasing to a second craft)', () => {
  const l = getLevel('5.1')
  const r0 = R_EARTH + 400e3

  it('follows 4.4, is valid, and flies Relay-1 alone with the RCS quads', () => {
    expect(() => validateLevel(l, new Set(SITES.map((s) => s.id)))).not.toThrow()
    expect(nextLevel('4.4')?.id).toBe('5.1')
    const cfg = levelConfig(DEFAULT_VEHICLE, l)
    expect(cfg.rcs).toBe(true)
    expect(cfg.dock).toBeUndefined()
    // Earlier levels never carry the quads.
    expect(levelConfig({ ...DEFAULT_VEHICLE, rcs: true }, getLevel('3.4')).rcs).toBeUndefined()
    const s = session('5.1')
    expect(s.spec.payloadMass).toBe(1_800 + RCS.dryMass)
    expect(s.sim.state.stages.sat.fuel).toBe(150)
    expect(s.rv).not.toBeNull()
    // The target starts 30° ahead on the same circle.
    const tg = s.sim.state.target!
    expect(len3(tg.r)).toBeCloseTo(r0, 3)
    const ang = Math.acos((s.sim.state.r[0] * tg.r[0] + s.sim.state.r[1] * tg.r[1] + s.sim.state.r[2] * tg.r[2]) / (len3(s.sim.state.r) * len3(tg.r)))
    expect((ang * 180) / Math.PI).toBeCloseTo(30, 6)
  })

  it('Need is the vis-viva pair of the phasing orbit for the chosen N', () => {
    const gain = phasingGainDeg(l, r0)
    // The hold point 2 km behind: 30° less 2 km of arc.
    expect(gain).toBeCloseTo(30 - (2000 / r0) * (180 / Math.PI), 9)
    for (const N of [3, 4, 8]) {
      const T0 = 2 * Math.PI * Math.sqrt(r0 ** 3 / MU)
      const T1 = T0 * (1 - gain / (360 * N))
      const a = Math.cbrt(MU * (T1 / (2 * Math.PI)) ** 2)
      const dv = circularSpeed(r0, MU) - visViva(r0, a, MU)
      expect(catchUpOrbit(gain, N, r0, MU).dv).toBeCloseTo(dv, 9)
      expect(levelNeed(l, undefined, { catchUpRevs: N }).ideal).toBeCloseTo(2 * dv, 6)
    }
    // Fewer revolutions dip deeper and cost more; three still clears the air.
    expect(rendezvousIdealDv(l, { catchUpRevs: 3 }, MU)).toBeGreaterThan(rendezvousIdealDv(l, { catchUpRevs: 8 }, MU) * 2)
    expect(catchUpOrbit(gain, 3, r0, MU).perigeeAlt).toBeGreaterThan(140e3)
    expect(levelNeed(l, undefined, { catchUpRevs: 4 }).ideal).toBeCloseTo(108.7, 1)
  })

  it('flies to ★★★ with every card on the rail, and the cards balance', () => {
    const s = session('5.1', { catchUpRevs: 4 })
    const cards: { type: string; equation: string }[] = []
    const r = flyToResult(s, 70_000, cards)
    expect(cards.map((c) => c.type)).toEqual(['rcs-on', 'rcs-off', 'rcs-on', 'rcs-off', 'arrival'])
    expect(r.outcome).toBe('success')
    expect(r.stars.stars).toBe(3)
    expect(r.rendezvous!.rangeM).toBeLessThan(300)
    expect(r.rendezvous!.speedMs).toBeLessThan(0.2)
    expect(r.precision.value).toBeLessThan(1)
    // About four revolutions of 90.6 min after the first burn.
    expect(r.met).toBeGreaterThan(600 + 4 * 5400)
    expect(r.met).toBeLessThan(600 + 4 * 5500)
    // T₁ = T₀ · (1 − Δθ / (360° · N)) = A min · (1 − B° / (360° · 4)) = C min.
    const [T0, , gain, , N, T1] = numbers(cards[0]!.equation).slice(-6)
    expect(T0! * (1 - gain! / (360 * N!))).toBeCloseTo(T1!, 1)
    // Δv = √(μ/r) − v = a − b = c.
    const [a, b, c] = numbers(cards[2]!.equation).slice(-3)
    expect(Math.abs(a! - b! - c!)).toBeLessThanOrEqual(0.011)
    // Burns on the RCS: the HUD reads the meeting from the sim.
    const hud = buildHud(s)
    expect(hud.rendezvous!.targetName).toBe('Outpost')
    expect(hud.rendezvous!.range).toBeCloseTo(len3(s.rv!.relative().r), 6)
    expect(hud.rendezvous!.rcsUsed).toBeGreaterThan(90)
  })

  it('fails when the pilot takes the quads after the first burn and never burns back', () => {
    const s = session('5.1', { catchUpRevs: 4 }, false)
    while (s.sim.state.events.filter((e) => e.type === 'rcs-off').length < 1) {
      s.setWarp(10_000)
      s.tick(FRAME)
    }
    s.takeControl()
    expect(s.rv!.manual).toBe(true)
    const r = flyToResult(s, 70_000)
    expect(r.outcome).toBe('fail')
    expect(r.reason).toBe('rv-time')
    expect(r.stars.stars).toBe(0)
  })
})

describe('Act V · 5.2 Lambert (fixed-time intercept)', () => {
  const l = getLevel('5.2')

  it('follows 5.1; the Lambert arc from the chaser reaches the hold point in the time asked', () => {
    expect(() => validateLevel(l, new Set(SITES.map((s) => s.id)))).not.toThrow()
    expect(nextLevel('5.1')?.id).toBe('5.2')
    // Independent of the game's cost function: solve, then propagate the departure state for the flight time.
    const st = rendezvousStart(l, MU)
    const departS = 2000, tofS = 2800
    const rc = vec3(), vc = vec3(), rt = vec3(), vt = vec3(), r2 = vec3(), v2 = vec3()
    expect(propagateKepler(st.chaser.r, st.chaser.v, departS, MU, rc, vc)).toBeTruthy()
    expect(propagateKepler(st.target.r, st.target.v, departS + tofS, MU, rt, vt)).toBeTruthy()
    const hold = absoluteState({ r: [...l.rendezvous!.holdM!] as Vec3, v: [0, 0, 0] }, rt, vt)
    const sol = solveLambert(rc, hold.r, tofS, MU, cross3(rc, vc))!
    expect(sol).not.toBeNull()
    expect(propagateKepler(rc, sol.v1, tofS, MU, r2, v2)).toBeTruthy()
    expect(len3([r2[0] - hold.r[0], r2[1] - hold.r[1], r2[2] - hold.r[2]])).toBeLessThan(1)
    const c = lambertCost(l, departS, tofS, MU)!
    expect(c.dv1).toBeCloseTo(len3([sol.v1[0] - vc[0], sol.v1[1] - vc[1], sol.v1[2] - vc[2]]), 6)
  })

  it('the porkchop minimum is a refined grid cell, cheaper than every cell, and away from the 180° fold', () => {
    const pc = porkchop(l, MU)
    expect(pc.min.total).toBeGreaterThan(60)
    expect(pc.min.total).toBeLessThan(75)
    for (const row of pc.total) for (const x of row) if (Number.isFinite(x)) expect(x).toBeGreaterThanOrEqual(pc.min.total - 1e-9)
    const c = lambertCost(l, pc.min.departS, pc.min.tofS, MU)!
    expect(c.total).toBeCloseTo(pc.min.total, 9)
    expect(Math.abs(Math.abs(c.dnuDeg) - 180)).toBeGreaterThan(0.05)
    // Need follows the plan: the default (leave at 10 min, 40 min in flight) costs several times the minimum.
    expect(levelNeed(l, undefined, {}).ideal).toBeGreaterThan(3 * pc.min.total)
  })

  it('flies the porkchop minimum to ★★★, and the cards balance', () => {
    const pc = porkchop(l, MU)
    const s = session('5.2', { lambertDepartS: pc.min.departS, lambertTofS: pc.min.tofS })
    const cards: { type: string; equation: string }[] = []
    const r = flyToResult(s, 20_000, cards)
    expect(cards.map((c) => c.type)).toEqual(['rcs-on', 'rcs-off', 'rcs-on', 'rcs-off', 'arrival'])
    expect(r.outcome).toBe('success')
    expect(r.stars.stars).toBe(3)
    expect(r.rendezvous!.rangeM).toBeLessThan(100)
    // Δv₁ + Δv₂ = a + b = c m/s.
    const [a, b, c] = numbers(cards[0]!.equation).slice(0, 3)
    expect(Math.abs(a! + b! - c!)).toBeLessThanOrEqual(0.011)
    expect(c!).toBeCloseTo(pc.min.total, 1)
    // Δv spent / porkchop minimum = x / y m/s = z %.
    const [spent, ideal, pct] = numbers(cards[4]!.equation)
    expect(ideal!).toBeCloseTo(pc.min.total, 1)
    expect(Math.abs(((spent! - ideal!) / ideal!) * 100 - pct!)).toBeLessThan(0.1)
    expect(pct!).toBeLessThan(5)
  })

  it('the default plan needs more than the tank holds: fuel', () => {
    const r = flyToResult(session('5.2', {}, false), 20_000)
    expect(r.outcome).toBe('fail')
    expect(r.reason).toBe('fuel')
  })
})

describe('Act V · 5.3 Noisy Eyes (navigation filter)', () => {
  const l = getLevel('5.3')

  it('follows 5.2; waiting for fixes trades Δv for a smaller miss', () => {
    expect(() => validateLevel(l, new Set(SITES.map((s) => s.id)))).not.toThrow()
    expect(nextLevel('5.2')?.id).toBe('5.3')
    const early = navSigmas(l, 60, MU), late = navSigmas(l, 1500, MU)
    expect(late.atBurn).toBeLessThan(early.atBurn / 4)
    expect(late.miss).toBeLessThan(early.miss / 10)
    expect(late.measurements).toBeGreaterThan(early.measurements)
    const best = navBest(l, MU)
    expect(navCost(l, 1500, MU)!.total).toBeGreaterThan(best.total)
    expect(navCost(l, 2400, MU)!.total).toBeGreaterThan(navCost(l, 1500, MU)!.total)
  })

  it('burns at T+25:00 on the estimate: within 15 m, ★★★; the ellipse shrinks as fixes add up', () => {
    const s = session('5.3', { navBurnS: 1500 })
    const cards: { type: string; equation: string }[] = []
    const sigmas: number[] = []
    for (let frames = 0; (!s.result || s.breakpoint) && s.sim.state.t < 8_000; frames++) {
      if (frames > 400_000) throw new Error('stalled')
      if (s.breakpoint) {
        cards.push({ type: s.breakpoint.type, equation: s.breakpoint.card.equation })
        sigmas.push(buildHud(s).rendezvous!.nav!.sigmaPos)
        s.continueBreakpoint()
      }
      s.setWarp(10_000)
      s.tick(FRAME)
    }
    const r = s.result!
    expect(cards.map((c) => c.type)).toEqual(['first-fix', 'rcs-on', 'rcs-off', 'rcs-on', 'rcs-off', 'arrival'])
    // First fix, departure, arrival: each estimate tighter than the last.
    expect(sigmas[1]!).toBeLessThan(sigmas[0]! / 5)
    expect(sigmas[3]!).toBeLessThan(sigmas[1]!)
    expect(r.outcome).toBe('success')
    expect(r.stars.stars).toBe(3)
    expect(r.rendezvous!.rangeM).toBeLessThan(15)
    expect(r.rendezvous!.nav!.count).toBeGreaterThan(100)
    // σ_ρ = a m + b‰ · ρ = c m: the first fix's range noise.
    const [a, b, c] = numbers(cards[0]!.equation)
    const rho = c! - a!
    expect(rho / (b! / 1000)).toBeGreaterThan(4000)
    expect(rho / (b! / 1000)).toBeLessThan(6000)
    // The same seed flies the same flight.
    const again = flyToResult(session('5.3', { navBurnS: 1500 }, false), 8_000)
    expect(again.rendezvous!.rangeM).toBe(r.rendezvous!.rangeM)
  })

  it('burning at T+1:00 aims at a blurry target and misses: rv-miss', () => {
    const r = flyToResult(session('5.3', { navBurnS: 60 }, false), 8_000)
    expect(r.outcome).toBe('fail')
    expect(r.reason).toBe('rv-miss')
    expect(r.rendezvous!.rangeM).toBeGreaterThan(50)
  })

  it('burning at T+40:00 arrives, but pays too much Δv for ★★★', () => {
    const r = flyToResult(session('5.3', { navBurnS: 2400 }, false), 8_000)
    expect(r.outcome).toBe('success')
    expect(r.stars.stars).toBe(2)
    expect(r.precision.value).toBeGreaterThan(50)
  })
})
