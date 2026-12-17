import { describe, expect, it } from 'vitest'
import { DEG, PAD_LATITUDE_DEG, R_EARTH } from '@/sim/constants'
import { DEFAULT_VEHICLE } from '@/sim/vehicle'
import { buildHud } from './hud'
import { getLevel, levelNeed } from './levels'
import { FlightSession } from './session'
import { evaluateBuild } from './autosize'

const LEVEL = getLevel('1.4')
const FRAME = 1 / 60

/** Run frames until `until` is true or the sim time passes `maxT`. */
function run(s: FlightSession, until: () => boolean, maxT = 3000, pitch = 0) {
  while (!until() && s.sim.state.t < maxT) {
    s.setWarp(10) // capped by altitude inside the session
    s.tick(FRAME, { pitch, yaw: 0, roll: 0 })
  }
}

describe('FlightSession', () => {
  it('starts on the pad with the Design view numbers', () => {
    const s = new FlightSession(DEFAULT_VEHICLE, LEVEL)
    const hud = buildHud(s)
    const need = levelNeed(LEVEL)!.total
    expect(hud.phase).toBe('prelaunch')
    expect(hud.met).toBe(0)
    expect(hud.dvToGoal).toBeCloseTo(need, 6)
    expect(hud.margin).toBeCloseTo(evaluateBuild(DEFAULT_VEHICLE, need).margin, 6)
    expect(hud.twr).toBeCloseTo(1.38, 2)
    expect(hud.nextStage.label).toBe('ignite S1 + boosters')
  })

  it('caps warp at 2× in the air', () => {
    const s = new FlightSession(DEFAULT_VEHICLE, LEVEL)
    s.setWarp(10)
    expect(s.warp).toBe(2)
    s.warpUp()
    expect(s.warp).toBe(2)
    s.warpDown()
    expect(s.warp).toBe(1)
  })

  it('does not advance while paused', () => {
    const s = new FlightSession(DEFAULT_VEHICLE, LEVEL)
    s.togglePause()
    expect(s.tick(0.1)).toBe(0)
    s.togglePause()
    expect(s.tick(0.1)).toBe(5)
  })

  it('flies the default build to orbit on autopilot (gravity turn, auto-stage, circularize)', () => {
    const s = new FlightSession(DEFAULT_VEHICLE, LEVEL, { autopilot: { circularize: true }, breakpoints: false })
    s.ignite()
    run(s, () => s.mem.phase === 'done' || s.over)
    const hud = buildHud(s)
    expect(s.over).toBe(false)
    expect(hud.phase).toBe('orbit')
    expect(Math.abs(hud.apAlt - 200_000)).toBeLessThan(10_000)
    expect(Math.abs(hud.peAlt - 200_000)).toBeLessThan(10_000)
    // Logs filled in.
    expect(s.path.count).toBeGreaterThan(50)
    expect(hud.history.alt.length).toBe(120)
    expect(hud.breakpoints.filter((b) => b.met !== null).map((b) => b.type)).toEqual([
      'liftoff', 'maxq', 'booster-sep', 'meco', 'stage-sep', 'fairing-sep', 'seco',
    ])
    // Vacuum: 10× taken while burning; in orbit, engines off and Pe above the air, on-rails 1,000× is allowed.
    expect(hud.maxWarp).toBe(10_000)
    expect(hud.warp).toBe(10)
    // In orbit the Δv to goal is the ideal transfer, i.e. small.
    expect(hud.dvToGoal).toBeLessThan(50)
  })

  it('Δv to goal changes smoothly through the whole ascent (no jump at the air/vacuum switch)', () => {
    const s = new FlightSession(DEFAULT_VEHICLE, LEVEL, { autopilot: { circularize: true }, breakpoints: false })
    s.ignite()
    let prev = buildHud(s).dvToGoal
    let worst = 0
    while (s.mem.phase !== 'done' && !s.over && s.sim.state.t < 3000) {
      for (let i = 0; i < 10; i++) s.tick(0.05) // 0.5 s of sim time at 1×
      const now = buildHud(s).dvToGoal
      worst = Math.max(worst, Math.abs(now - prev))
      prev = now
    }
    expect(s.mem.phase).toBe('done')
    // Full-thrust S1 + boosters spends ~25 m/s per 0.5 s; nothing should jump past that.
    expect(worst).toBeLessThan(40)
  })

  it('coasts sub-orbital without the circularize switch (the mockup default)', () => {
    const s = new FlightSession(DEFAULT_VEHICLE, LEVEL, { breakpoints: false })
    s.ignite()
    run(s, () => s.mem.phase === 'coast' && s.sim.altitude > 150_000)
    const hud = buildHud(s)
    expect(hud.phase).toBe('coasting')
    expect(hud.peAlt).toBeLessThan(0)
    expect(hud.apAlt).toBeGreaterThan(195_000)
    // To goal is now the circularization burn at Ap, well within what is left.
    expect(hud.dvToGoal).toBeGreaterThan(20)
    expect(hud.dvToGoal).toBeLessThan(300)
    expect(hud.dvLeft).toBeGreaterThan(hud.dvToGoal)
  })

  it('hands control back when the pilot pitches during the turn', () => {
    const s = new FlightSession(DEFAULT_VEHICLE, LEVEL, { breakpoints: false })
    s.ignite()
    run(s, () => s.mem.phase === 'turn' && s.sim.altitude > 5_000)
    expect(s.autopilot.gravityTurn).toBe(true)
    const before = s.sim.state.attitude.pitchTarget
    s.tick(0.5, { pitch: -1, yaw: 0, roll: 0 })
    expect(s.autopilot.gravityTurn).toBe(false)
    expect(s.mem.phase).toBe('idle')
    expect(s.manualTakeovers).toBe(1)
    expect(s.sim.state.attitude.pitchTarget).toBeLessThan(before)
    // Re-engaging resumes the turn, not a vertical climb.
    s.setGravityTurn(true)
    expect(s.mem.phase).toBe('turn')
  })

  it('manual throttle in the coast takes control from the autopilot', () => {
    const s = new FlightSession(DEFAULT_VEHICLE, LEVEL, { breakpoints: false })
    s.ignite()
    run(s, () => s.mem.phase === 'coast' && s.sim.altitude > 150_000)
    s.setThrottle(1)
    expect(s.autopilot.gravityTurn).toBe(false)
    expect(s.mem.phase).toBe('idle')
    // Propellant floats in the coast: an ullage push settles it, then S2 lights.
    s.tick(FRAME)
    expect(s.sim.state.ullage).toBe('s2')
    const t0 = s.sim.state.t
    run(s, () => s.burning, t0 + 20)
    expect(s.burning).toBe(true)
    expect(s.sim.state.t - t0).toBeLessThan(15)
  })

  it('records the pad position turning with the Earth', () => {
    const s = new FlightSession(DEFAULT_VEHICLE, LEVEL)
    s.tick(0.1)
    const p = s.padPosition()
    expect(Math.hypot(...p)).toBeCloseTo(R_EARTH, 3)
    expect(Math.asin(p[2] / R_EARTH) / DEG).toBeCloseTo(PAD_LATITUDE_DEG, 6)
    expect(p[1]).toBeGreaterThan(0)
    // The vehicle on the pad sits on it (its nozzle a little above the ground).
    const r = s.sim.state.r
    expect(Math.hypot(r[0] - p[0], r[1] - p[1], r[2] - p[2])).toBeLessThan(30)
  })
})

describe('breakpoints and KEPLER', () => {
  it('pauses on the liftoff step with a live card, and Continue resumes', () => {
    const s = new FlightSession(DEFAULT_VEHICLE, LEVEL)
    s.ignite()
    run(s, () => s.breakpoint !== null, 20)
    expect(s.breakpoint?.type).toBe('liftoff')
    expect(s.breakpoint?.index).toBe(1)
    expect(s.breakpoint?.total).toBe(8)
    expect(s.breakpoint?.card.equation).toMatch(/^TWR = T \/ \(m · g₀\) = [\d.]+ MN \/ \([\d.]+ t · 9.807\) = 1\.\d\d$/)
    const t = s.sim.state.t
    expect(s.tick(0.1)).toBe(0)
    expect(s.sim.state.t).toBe(t)
    s.continueBreakpoint()
    expect(s.tick(0.1)).toBeGreaterThan(0)
    expect(s.seen.has('liftoff')).toBe(true)
    expect(s.skipped.size).toBe(0)
  })

  it('stops at every rail event on the way to orbit, with balanced equations', () => {
    const s = new FlightSession(DEFAULT_VEHICLE, LEVEL, { autopilot: { circularize: true } })
    s.ignite()
    const cards: string[] = []
    while (!s.result && s.sim.state.t < 3000) {
      if (s.breakpoint) {
        cards.push(s.breakpoint.type)
        // The equation's result is the last number on the line.
        expect(s.breakpoint.card.equation).toMatch(/= [−-]?[\d.]+ ?[a-zA-Z/]*$/)
        s.continueBreakpoint()
      }
      s.setWarp(10)
      s.tick(FRAME)
    }
    expect(cards).toEqual(['liftoff', 'maxq', 'booster-sep', 'meco', 'stage-sep', 'fairing-sep', 'seco'])
    expect(s.result?.outcome).toBe('success')
    expect(s.result?.breakpointsSkipped).toBe(0)
  })

  it('counts breakpoints passed with K off as skipped (no ★★★)', () => {
    const s = new FlightSession(DEFAULT_VEHICLE, LEVEL, { autopilot: { circularize: true } })
    s.toggleBreakpoints()
    s.ignite()
    run(s, () => s.result !== null)
    expect(s.skipped.size).toBe(7)
    expect(s.result?.stars.criteria.precision).toBe(false)
    expect(s.result?.stars.stars).toBeLessThan(3)
  })
})

describe('win and fail', () => {
  it('wins with engines off inside every tolerance, and scores stars from the final numbers', () => {
    const s = new FlightSession(DEFAULT_VEHICLE, LEVEL, { autopilot: { circularize: true }, breakpoints: false })
    s.ignite()
    run(s, () => s.result !== null)
    const r = s.result!
    expect(r.outcome).toBe('success')
    expect(s.burning).toBe(false)
    expect(r.goal).toEqual({ ap: true, pe: true, e: true, inc: true, met: true })
    expect(Math.abs(r.inclinationDeg - 51.6)).toBeLessThan(0.5)
    expect(r.margin).toBeCloseTo((r.dvLeft - buildHud(s).dvToGoal) / s.needTotal, 1)
    expect(r.stars.criteria.goal).toBe(true)
    expect(r.stars.stars).toBeGreaterThanOrEqual(1)
    // Debrief after a short pause.
    expect(s.debriefDue()).toBe(false)
    run(s, () => s.debriefDue(), r.t + 10)
    expect(s.debriefDue()).toBe(true)
  })

  it('an abort fails the flight; the debrief waits for the vehicle to come down', () => {
    const s = new FlightSession(DEFAULT_VEHICLE, LEVEL, { breakpoints: false })
    s.ignite()
    run(s, () => s.sim.met > 10)
    s.abort()
    s.tick(FRAME)
    expect(s.result?.outcome).toBe('fail')
    expect(s.result?.reason).toBe('abort')
    expect(s.debriefDue()).toBe(false)
    run(s, () => s.sim.state.crashed, 200)
    expect(s.sim.state.crashed).toBe(true)
    expect(s.debriefDue()).toBe(false)
    run(s, () => s.debriefDue(), s.sim.state.t + 5)
    expect(s.debriefDue()).toBe(true)
  })

  it('fails when the payload is released short of the goal', () => {
    const s = new FlightSession(DEFAULT_VEHICLE, LEVEL, { breakpoints: false })
    s.ignite()
    run(s, () => s.mem.phase === 'coast' && s.sim.altitude > 150_000)
    s.deployPayload()
    s.tick(FRAME)
    expect(s.result?.outcome).toBe('fail')
    expect(s.result?.reason).toBe('low-pe')
    expect(s.result?.stars.stars).toBe(0)
  })
})
