import { describe, expect, it } from 'vitest'
import { autopilotStep, createAutopilotMemory, DEFAULT_AUTOPILOT } from './autopilot'
import { DEG, DT, R_EARTH } from './constants'
import { circularSpeed } from './orbit'
import { Q_ALPHA_LIMIT, Simulation } from './simulation'
import { len3, quatRotate, sub3 } from './vec3'
import { buildVehicle, DEFAULT_VEHICLE } from './vehicle'

/** Fly the default ascent on autopilot, abort at `abortMet`, run until everything is down. */
function abortAt(abortMet: number, maxT = 900) {
  const sim = new Simulation(buildVehicle(DEFAULT_VEHICLE))
  const set = { ...DEFAULT_AUTOPILOT, circularize: false }
  const mem = createAutopilotMemory()
  sim.ignite()
  let peakRate = 0
  let peakTilt = 0
  while (sim.state.t < maxT) {
    if (sim.met >= abortMet) sim.abort()
    autopilotStep(sim, set, mem)
    sim.step(DT)
    if (sim.state.aborted && !sim.state.crashed) {
      peakRate = Math.max(peakRate, len3(sim.state.w))
      const a = sim.axis()
      const r = sim.state.r
      peakTilt = Math.max(peakTilt, Math.acos((a[0] * r[0] + a[1] * r[1] + a[2] * r[2]) / len3(r)))
    }
    if (sim.state.crashed && sim.state.debris.every((d) => d.landed)) break
  }
  return { sim, peakRate, peakTilt }
}

describe('RCS input with SAS', () => {
  it('ignores yaw while the nose is straight up (no heading to turn), and takes it once pitched over', () => {
    const sim = new Simulation(buildVehicle(DEFAULT_VEHICLE))
    sim.setSas(true)
    sim.ignite()
    for (let i = 0; i < 100; i++) sim.step(DT, { pitch: 0, yaw: 1, roll: 0 })
    expect(sim.state.attitude.yawTarget).toBe(0)
    // Roll still turns the target.
    for (let i = 0; i < 50; i++) sim.step(DT, { pitch: 0, yaw: 0, roll: 1 })
    expect(sim.state.attitude.rollTarget / DEG).toBeCloseTo(15, 6)
    sim.state.attitude.pitchTarget = 80 * DEG
    sim.state.attitude.pitch = 80 * DEG
    sim.step(DT, { pitch: 0, yaw: 1, roll: 0 })
    expect(sim.state.attitude.yawTarget).toBeGreaterThan(0)
  })
})

describe('rigid-body attitude', () => {
  it('in vacuum, with nothing acting on it, a tumbling rigid body keeps its angular momentum (gravity gives no torque)', () => {
    const sim = new Simulation(buildVehicle(DEFAULT_VEHICLE))
    const r = R_EARTH + 400_000
    sim.setOrbitState([r, 0, 0], [0, circularSpeed(r), 0])
    sim.deployPayload() // the satellite alone: rigid, no liquid
    sim.state.w = [0.05, 0.02, -0.03]
    const I = sim.inertia()
    const h = () => {
      const st = sim.state
      return quatRotate(st.q, [st.w[0] * I[0], st.w[1] * I[1], st.w[2] * I[2]])
    }
    const h0 = h()
    for (let i = 0; i < 5_000; i++) sim.step(DT)
    expect(len3(sub3(h(), h0)) / len3(h0)).toBeLessThan(1e-4)
  })

  it('holds attitude in a vacuum coast (SAS) and turns at a bounded rate', () => {
    const sim = new Simulation(buildVehicle(DEFAULT_VEHICLE))
    const r = R_EARTH + 400_000
    sim.setOrbitState([r, 0, 0], [0, circularSpeed(r), 0])
    sim.setPitchTarget(30 * DEG)
    let maxRate = 0
    for (let i = 0; i < 6_000; i++) {
      sim.step(DT)
      maxRate = Math.max(maxRate, len3(sim.state.w))
    }
    expect(Math.abs(sim.state.attitude.pitch / DEG - 30)).toBeLessThan(1)
    expect(maxRate / DEG).toBeLessThan(9)
  })
})

describe('attitude angles', () => {
  it('reads back the roll it is set to, vertical or pitched over', () => {
    const sim = new Simulation(buildVehicle(DEFAULT_VEHICLE))
    for (const [pitch, yaw, roll] of [
      [90, 0, 30],
      [45, 10, -70],
      [10, -20, 135],
    ] as const) {
      const att = sim.state.attitude
      att.pitchTarget = pitch * DEG
      att.yawTarget = yaw * DEG
      att.rollTarget = roll * DEG
      sim.state.q = sim.targetQuat()
      expect(sim.rollAngle() / DEG).toBeCloseTo(roll, 6)
    }
  })
})

describe('abort: the uncontrolled vehicle answers to the air', () => {
  it('at Max-Q it tumbles within seconds and breaks up on q·α; every piece comes down and explodes', () => {
    const { sim } = abortAt(75)
    const s = sim.state
    const ev = s.events.find((e) => e.type === 'breakup')
    expect(ev).toBeDefined()
    expect(ev!.met - 75).toBeLessThan(10)
    expect(ev!.qAlpha!).toBeGreaterThan(Q_ALPHA_LIMIT)
    expect(s.failure).toBe('breakup')
    expect(s.debris.filter((d) => d.wreck).every((d) => d.landed)).toBe(true)
    expect(s.explosions.some((e) => e.kind === 'breakup')).toBe(true)
    expect(s.explosions.filter((e) => e.kind === 'impact').length).toBeGreaterThanOrEqual(3)
  })

  it('while guidance flies, the gimbal holds the canted solids: α through the booster burn is within 0.5° of ideal boosters', () => {
    const peakAlpha = (idealBoosters: boolean) => {
      const sim = new Simulation(buildVehicle(DEFAULT_VEHICLE), { idealBoosters })
      const set = { ...DEFAULT_AUTOPILOT, circularize: false }
      const mem = createAutopilotMemory()
      sim.ignite()
      let peak = 0
      while (sim.isBurning('boosters') || sim.state.landed) {
        autopilotStep(sim, set, mem)
        sim.step(DT)
        peak = Math.max(peak, sim.state.attitude.alpha)
      }
      return peak
    }
    expect(Math.abs(peakAlpha(false) - peakAlpha(true))).toBeLessThan(0.5 * DEG)
  })

  it('just after liftoff (low q) the uneven solids tip it over; it falls back near the pad and explodes on impact', () => {
    const { sim, peakTilt } = abortAt(8)
    const s = sim.state
    expect(peakTilt).toBeGreaterThan(20 * DEG)
    // The wreck stays on the turning ground, right by the pad.
    const before = len3(sub3(s.r, sim.padPosition(s.t)))
    for (let i = 0; i < 500; i++) sim.step(DT)
    expect(Math.abs(len3(sub3(s.r, sim.padPosition(s.t))) - before)).toBeLessThan(1)
    expect(s.failure).toBe('impact')
    const pad = sim.padPosition(s.t)
    expect(len3(sub3(s.r, pad))).toBeLessThan(2_000)
    const crash = s.events.find((e) => e.type === 'crash')!
    expect(crash.impactSpeed!).toBeGreaterThan(20)
    expect(s.explosions[0]!.fuel).toBeGreaterThan(100_000)
  })
})

describe('liquid propellant', () => {
  it('floats off the tank bottom when drag decelerates a coasting stage; an ullage burn settles it before the engine lights', () => {
    const sim = new Simulation(buildVehicle(DEFAULT_VEHICLE))
    const set = { ...DEFAULT_AUTOPILOT, circularize: false, autoStage: true }
    const mem = createAutopilotMemory()
    sim.ignite()
    // Fly to booster separation, then cut the engine in the air and coast.
    while (!sim.state.events.some((e) => e.type === 'booster-sep')) {
      autopilotStep(sim, set, mem)
      sim.step(DT)
    }
    sim.setThrottle(0)
    let unsettled = false
    for (let i = 0; i < 1_500 && !unsettled; i++) {
      sim.step(DT)
      unsettled = !sim.state.liquid.s1.settled
    }
    expect(unsettled).toBe(true)
    // Throttle up: the ullage thrusters fire first; the engine only lights on settled propellant.
    sim.setThrottle(1)
    sim.step(DT)
    expect(sim.state.ullage).toBe('s1')
    expect(sim.isBurning('s1')).toBe(false)
    let t = 0
    while (!sim.isBurning('s1') && t < 60) {
      sim.step(DT)
      t += DT
    }
    expect(sim.isBurning('s1')).toBe(true)
    expect(sim.state.liquid.s1.settled).toBe(true)
  })

  it('moves the centre of mass as the tanks drain (it climbs as Stage 1 empties)', () => {
    const sim = new Simulation(buildVehicle(DEFAULT_VEHICLE))
    const cg0 = sim.state.cg
    const set = { ...DEFAULT_AUTOPILOT, circularize: false }
    const mem = createAutopilotMemory()
    sim.ignite()
    while (sim.met < 150) {
      autopilotStep(sim, set, mem)
      sim.step(DT)
    }
    expect(sim.state.cg).toBeGreaterThan(cg0 + 3)
  })
})
