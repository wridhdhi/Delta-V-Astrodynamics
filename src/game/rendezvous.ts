/**
 * Act V · Meeting Up: a second vehicle (the target) and the flight that
 * meets it. One class runs every rendezvous level beside the FlightSession:
 * it places both craft, flies the plan on the translation RCS (phasing
 * burns, Lambert intercepts, a navigated transfer, the docking approach),
 * runs the navigation filter on noisy measurements, and watches for
 * arrival and contact. Pure TypeScript: every number is read from the sim.
 *
 * Frames: the target's Hill frame (x up, y along-track V-bar, z orbit
 * normal H-bar), see sim/cw.ts. The chaser flies nose along its own V-bar,
 * attitude held; translation commands are resolved into its body axes.
 */
import { DEG, G0, R_EARTH } from '@/sim/constants'
import { absoluteState, hillFrame, relativeState, type RelState } from '@/sim/cw'
import { createNavFilter, ellipse2, hillBlock, measure, navPredict, navUpdate, positionSigma, Rng, velocitySigma, type NavFilter, type SensorSpec } from '@/sim/kalman'
import { solveLambert } from '@/sim/lambert'
import { circularSpeed, elementsFromState, propagateKepler, stateFromElements, visViva } from '@/sim/orbit'
import { DOCK, RCS, RCS_AXIS_FORCE } from '@/sim/rcs'
import type { PilotInput, Simulation } from '@/sim/simulation'
import { angle3, cross3, dot3, len3, normalize3, quatRotate, quatRotateInv, reject3, vec3, type Vec3 } from '@/sim/vec3'
import type { FlightPlanChoice, LevelMeta, RendezvousSpec } from './levels'

/** Below this the RCS counts as off between pulses (duty share). */
const DUTY_EPS = 1e-4
/** A planned burn ends when the velocity still to gain is under this, m/s. */
const VGO_DONE = 2e-3
/** Burns with more than this still to go turn the axis onto the burn, m/s. */
const AIM_MIN = 0.5
/** Lambert midcourse trims smaller than this are skipped, m/s. */
const MIDCOURSE_MIN = 0.02
/** Docking: the final approach speed and where it starts (port gap, m); the gains of the lateral hold. */
const DOCK_FINAL_MS = 0.07
const DOCK_FINAL_GAP = 6
const DOCK_SLOPE = 0.012
const DOCK_KP = 0.012
const DOCK_KD = 0.22
const DOCK_KV = 0.4
/** The target module's docking port: distance from its centre along −V-bar, m. */
export const TARGET_PORT = 6.5
/** Close in the flight is stepped (no rails) at most this fast: guidance and sensor run every step. */
const CLOSE_WARP = 100
/** A Lambert transfer whose perigee dips below this is no transfer (it would meet the air), m. */
const LAMBERT_MIN_PE = 150_000
/** Planner: transfers with |sin Δν| under this (within 0.06° of 180°) are left out. */
const LAMBERT_SIN_MIN = 1e-3
/** Relative-path samples: every so many sim seconds, at most so many kept. */
const TRACK_DT = 5
const TRACK_LEN = 720
/** Rails are allowed again beyond this range (no burn due), m. */
const RAILS_RANGE = 20_000

export type RvMode = RendezvousSpec['mode']

/** Where a rendezvous level puts the two craft at mission start (inertial, SI). */
export function rendezvousStart(level: LevelMeta, mu: number): { chaser: { r: Vec3; v: Vec3 }; target: { r: Vec3; v: Vec3 } } {
  const rv = level.rendezvous!
  const st = level.start!
  const inc = st.inclinationDeg * DEG, raan = (st.raanDeg ?? 0) * DEG
  const t = rv.target
  const rt = vec3(), vt = vec3()
  const at = R_EARTH + t.altitudeKm * 1000
  if (rv.mode === 'phasing' || rv.mode === 'lambert') {
    stateFromElements(at, 0, inc, raan, 0, (t.leadDeg ?? 0) * DEG, mu, rt, vt)
    const rc = vec3(), vc = vec3()
    stateFromElements(R_EARTH + st.altitudeKm * 1000, 0, inc, raan, 0, 0, mu, rc, vc)
    return { chaser: { r: rc, v: vc }, target: { r: rt, v: vt } }
  }
  stateFromElements(at, 0, inc, raan, 0, 0, mu, rt, vt)
  const rel = rv.startRel!
  const c = absoluteState({ r: [...rel.r] as Vec3, v: [...(rel.v ?? [0, 0, 0])] as Vec3 }, rt, vt)
  return { chaser: c, target: { r: rt, v: vt } }
}

/** The player's choices, kept inside the level's ranges. */
export function rendezvousChoice(level: LevelMeta, plan: FlightPlanChoice = {}): { revs: number; departS: number; tofS: number; burnS: number; approachMs: number } {
  const rv = level.rendezvous
  const clamp = (x: number | undefined, lo: number, hi: number, d: number) => Math.min(hi, Math.max(lo, x !== undefined && Number.isFinite(x) ? x : d))
  const ph = rv?.phasing, lb = rv?.lambert, nv = rv?.nav, dk = rv?.dock
  return {
    revs: ph ? Math.round(clamp(plan.catchUpRevs, ph.minRevs, ph.maxRevs, ph.defaultRevs)) : 0,
    departS: lb ? clamp(plan.lambertDepartS, lb.departMinS, lb.departMaxS, lb.defaultDepartS) : 0,
    tofS: lb ? clamp(plan.lambertTofS, lb.tofMinS, lb.tofMaxS, lb.defaultTofS) : 0,
    burnS: nv ? clamp(plan.navBurnS, nv.burnMinS, nv.burnMaxS, nv.defaultBurnS) : 0,
    approachMs: dk ? clamp(plan.approachMs, dk.minMs, dk.maxMs, dk.defaultMs) : 0,
  }
}

/** Phasing orbit for catching up `leadDeg` in `revs` revolutions from a circle of radius r0: period, semi-major axis, the burn, m/s. */
export function catchUpOrbit(leadDeg: number, revs: number, r0: number, mu: number): { period: number; a: number; dv: number; perigeeAlt: number } {
  const T0 = 2 * Math.PI * Math.sqrt(r0 ** 3 / mu)
  const period = T0 * (1 - leadDeg / (360 * revs))
  const a = Math.cbrt(mu * (period / (2 * Math.PI)) ** 2)
  const dv = circularSpeed(r0, mu) - visViva(r0, a, mu)
  return { period, a, dv, perigeeAlt: 2 * a - r0 - R_EARTH }
}

/** Phasing: the angle the chaser gains, deg: the target's lead less the hold point's distance behind it (arc at radius r0). */
export function phasingGainDeg(level: LevelMeta, r0: number): number {
  const rv = level.rendezvous!
  return (rv.target.leadDeg ?? 0) + ((rv.holdM?.[1] ?? 0) / r0) / DEG
}

/** A burn of the plan: what it nulls, centred on `at` (sim s). */
interface RvBurn {
  kind: 'phase-in' | 'phase-out' | 'depart' | 'mid' | 'arrive'
  at: number
  /** Emits rcs-on / rcs-off (a trim does not). */
  rail: boolean
}

/** Rendezvous read-outs for the HUD (SI). */
export interface RendezvousHud {
  mode: RvMode
  targetName: string
  /** Chaser relative to the target, Hill frame (x up, y ahead, z normal), m and m/s; range and range rate (+ opening). */
  rel: RelState
  range: number
  rangeRate: number
  /** Aim point (Hill) and the distance and relative speed to it, m and m/s. */
  hold: Vec3
  toHold: number
  speedToHold: number
  rangeMax: number
  speedMax: number
  withinS: number
  /** The plan: what is next and when (sim s), the burn Δv now to go, m/s. */
  next: string | null
  nextAt: number | null
  vgo: number | null
  burning: boolean
  manual: boolean
  /** RCS propellant used, kg, and the hydrazine left, kg. */
  rcsUsed: number
  fuelLeft: number
  /** Translation command now (body x, y, z duty). */
  duty: Vec3
  /** The chaser's path in the target's Hill frame, sampled (oldest first), m. */
  track: readonly Vec3[]
  /** Phasing levels: revolutions planned and done; phase angle of the target ahead, deg. */
  revs: number
  phaseDeg: number
  /** Navigation: measurements, the estimate's error (truth known to the game, shown after the flight), 1σ position and velocity, the ellipse in the x–y plane (1σ, m). */
  nav: {
    count: number
    sigmaPos: number
    sigmaVel: number
    ellipse: { major: number; minor: number; angle: number }
    estRel: RelState
    errorPos: number
    lastRange: number | null
    sensorRange: number
  } | null
  /** Docking: port gap along V-bar, lateral offset, closing speed, misalignment, the limits; contact numbers once touched. */
  dock: {
    gap: number
    lateral: number
    closing: number
    angleDeg: number
    approachMs: number
    limits: { closingMin: number; closingMax: number; lateralMax: number; angleMaxDeg: number }
    contact: Contact | null
  } | null
}

export interface Contact {
  closing: number
  lateral: number
  angleDeg: number
  captured: boolean
}

/** What the debrief needs. */
export interface RendezvousFlown {
  mode: RvMode
  /** Distance and relative speed to the aim point at the end, m and m/s. */
  rangeM: number
  speedMs: number
  dvSpent: number
  /** Ideal Δv the ★★★ test measures against (impulsive), m/s: the plan chosen; on a Lambert level the porkchop minimum. */
  idealDv: number
  /** Ideal Δv of the plan chosen (impulsive, from the start), m/s. */
  planDv: number
  rcsFuelKg: number
  revs: number
  departS: number
  tofS: number
  burnS: number
  approachMs: number
  nav: { count: number; sigmaPosAtBurn: number | null; errorAtBurn: number | null } | null
  contact: Contact | null
  /** Closest approach to the target itself, m. */
  closest: number
}

export class RendezvousFlight {
  readonly level: LevelMeta
  readonly spec: RendezvousSpec
  readonly mode: RvMode
  readonly choice: ReturnType<typeof rendezvousChoice>
  readonly sim: Simulation
  readonly mu: number
  /** Aim point in the target's Hill frame, m. */
  readonly hold: Vec3
  readonly burns: RvBurn[] = []
  burnIndex = 0
  burning = false
  /** Manual translation (the player took the RCS). */
  manual = false
  done = false
  arrived = false
  /** Sim time of the arrival event (the verdict waits one step so its card shows). */
  private arrivedT = Infinity
  private burnStartMass = 0
  private readonly fuel0: number
  /** Navigation (5.3). */
  readonly nav: NavFilter | null = null
  private readonly rng: Rng | null = null
  private readonly sensor: SensorSpec | null = null
  private nextMeasT = Infinity
  private sigmaAtBurn: number | null = null
  private errorAtBurn: number | null = null
  /** Docking (5.4). */
  contact: Contact | null = null
  private approachStarted = false
  closest = Infinity
  /** Ideal Δv of the plan chosen, m/s, and the one ★★★ measures against (the porkchop minimum on a Lambert level). */
  readonly idealDv: number
  readonly bestDv: number
  /** Last translation command (body duty). */
  readonly duty: Vec3 = vec3()
  /** The relative path, sampled every TRACK_DT of sim time (a ring of TRACK_LEN). */
  readonly track: Vec3[] = []
  private nextTrackT = -Infinity
  /** Where the chaser started (the phasing circle), inertial m. */
  private readonly startR: Vec3

  constructor(level: LevelMeta, sim: Simulation, plan: FlightPlanChoice = {}) {
    this.level = level
    this.spec = level.rendezvous!
    this.mode = this.spec.mode
    this.sim = sim
    this.mu = sim.env.mu
    this.choice = rendezvousChoice(level, plan)
    this.hold = [...(this.spec.holdM ?? [0, 0, 0])] as Vec3
    const start = rendezvousStart(level, this.mu)
    sim.startTarget(start.target.r, start.target.v)
    this.fuel0 = sim.state.stages.sat.fuel
    this.startR = [...sim.state.r] as Vec3
    // Manual translation at a quarter of full duty to begin with (the throttle sets it).
    sim.setThrottle(0.25)
    // Nose along the local horizontal, prograde, from the start (the attitude the flight holds).
    sim.setPitchTarget(0)
    sim.setYawTarget(0)
    sim.state.attitude.rollTarget = 0
    sim.state.guided = true
    sim.targetQuat(sim.state.q)
    const c = this.choice
    const t0 = sim.state.t
    switch (this.mode) {
      case 'phasing': {
        const ph = this.spec.phasing!
        const r0 = len3(sim.state.r)
        const orbit = catchUpOrbit(phasingGainDeg(this.level, len3(this.startR)), c.revs, r0, this.mu)
        this.burns.push({ kind: 'phase-in', at: t0 + ph.burnAtS, rail: true }, { kind: 'phase-out', at: t0 + ph.burnAtS + c.revs * orbit.period, rail: true })
        this.idealDv = 2 * orbit.dv
        this.bestDv = this.idealDv
        break
      }
      case 'lambert': {
        const arr = t0 + c.departS + c.tofS
        this.burns.push({ kind: 'depart', at: t0 + c.departS, rail: true }, { kind: 'mid', at: t0 + c.departS + c.tofS / 2, rail: false }, { kind: 'arrive', at: arr, rail: true })
        this.idealDv = lambertCost(level, c.departS, c.tofS, this.mu)?.total ?? NaN
        this.bestDv = porkchop(level, this.mu).min.total
        break
      }
      case 'nav': {
        const nv = this.spec.nav!
        this.sensor = nv.sensor
        this.rng = new Rng(nv.seed)
        // The hand-off estimate from ground tracking: the truth plus an error drawn with the level's σ (Hill frame).
        const tg = sim.state.target!
        const f = hillFrame(tg.r, tg.v)
        const g = () => this.rng!.gauss()
        const dr: Vec3 = [nv.sigmaPos[0] * g(), nv.sigmaPos[1] * g(), nv.sigmaPos[2] * g()]
        const dv: Vec3 = [nv.sigmaVel[0] * g(), nv.sigmaVel[1] * g(), nv.sigmaVel[2] * g()]
        const off = absoluteState({ r: dr, v: dv }, tg.r, tg.v, f)
        this.nav = createNavFilter(off.r, off.v, t0, nv.sigmaPos, nv.sigmaVel)
        this.nextMeasT = t0 + nv.sensor.period
        const arr = t0 + nv.arriveS
        this.burns.push({ kind: 'depart', at: t0 + c.burnS, rail: true }, { kind: 'arrive', at: arr, rail: true })
        this.idealDv = navCost(level, c.burnS, this.mu)?.total ?? NaN
        this.bestDv = navBest(level, this.mu).total
        break
      }
      case 'dock': {
        this.idealDv = dockIdealDv(level, c.approachMs, this.mu)
        this.bestDv = this.idealDv
        break
      }
    }
  }

  // -------------------------------------------------------------------------
  // Geometry
  // -------------------------------------------------------------------------

  get target() {
    return this.sim.state.target!
  }

  /** The chaser relative to the target (true), Hill frame. */
  relative(): RelState {
    const s = this.sim.state
    return relativeState(s.r, s.v, this.target.r, this.target.v)
  }

  /** The aim point's inertial state now (fixed in the target's Hill frame), from a target state. */
  holdState(rT: Readonly<Vec3>, vT: Readonly<Vec3>): { r: Vec3; v: Vec3 } {
    return absoluteState({ r: this.hold, v: [0, 0, 0] }, rT, vT)
  }

  /** The target state the guidance believes: the filter's estimate on a navigation level, else the truth. */
  believedTarget(): { r: Vec3; v: Vec3 } {
    if (this.nav) {
      const nf = this.nav
      const t = this.sim.state.t
      if (Math.abs(nf.t - t) < 1e-6) return { r: nf.r, v: nf.v }
      const r = vec3(), v = vec3()
      return propagateKepler(nf.r, nf.v, t - nf.t, this.mu, r, v) ? { r, v } : { r: nf.r, v: nf.v }
    }
    return { r: this.target.r, v: this.target.v }
  }

  /** Port-to-port geometry (docking): gap along the target's V-bar, lateral offset, closing speed, misalignment. */
  ports(): { gap: number; dx: number; dz: number; lateral: number; closing: number; angleDeg: number; rel: RelState } {
    const s = this.sim.state
    const tg = this.target
    const f = hillFrame(tg.r, tg.v)
    const axis = this.sim.axis()
    const arm: Vec3 = [axis[0] * DOCK.portStation, axis[1] * DOCK.portStation, axis[2] * DOCK.portStation]
    const pc: Vec3 = [s.r[0] + arm[0], s.r[1] + arm[1], s.r[2] + arm[2]]
    // The port moves with the body's turn too (it pitches at the orbit rate to keep the nose on the horizon): v + ω × arm.
    const wa = cross3(quatRotate(s.q, s.w), arm)
    const rel = relativeState(pc, [s.v[0] + wa[0], s.v[1] + wa[1], s.v[2] + wa[2]], tg.r, tg.v, f)
    // The target's port sits TARGET_PORT behind its centre, facing −V-bar.
    const gap = -TARGET_PORT - rel.r[1]
    const angleDeg = angle3(axis, f.y) / DEG
    return { gap, dx: rel.r[0], dz: rel.r[2], lateral: Math.hypot(rel.r[0], rel.r[2]), closing: rel.v[1], angleDeg, rel }
  }

  /** Distance and relative speed of the chaser to the aim point (true), m and m/s. */
  toHold(): { range: number; speed: number } {
    const rel = this.relative()
    const d: Vec3 = [rel.r[0] - this.hold[0], rel.r[1] - this.hold[1], rel.r[2] - this.hold[2]]
    return { range: len3(d), speed: len3(rel.v) }
  }

  /** Acceleration the quads give along an inertial unit direction at full duty, m/s². */
  accelAlong(d: Readonly<Vec3>): number {
    const b = quatRotateInv(this.sim.state.q, d)
    const m = this.sim.mass()
    let a = Infinity
    for (let i = 0; i < 3; i++) if (Math.abs(b[i]!) > 1e-9) a = Math.min(a, RCS_AXIS_FORCE[i]! / (m * Math.abs(b[i]!)))
    return a
  }

  /** Command an inertial acceleration (m/s²), clipped to what the quads can give along it. */
  private command(a: Readonly<Vec3>) {
    const s = this.sim.state
    const m = this.sim.mass()
    const b = quatRotateInv(s.q, a)
    const u: Vec3 = [(b[0] * m) / RCS_AXIS_FORCE[0], (b[1] * m) / RCS_AXIS_FORCE[1], (b[2] * m) / RCS_AXIS_FORCE[2]]
    const k = Math.max(Math.abs(u[0]), Math.abs(u[1]), Math.abs(u[2]))
    if (k > 1) for (let i = 0; i < 3; i++) u[i]! /= k
    for (let i = 0; i < 3; i++) if (Math.abs(u[i]!) < DUTY_EPS) u[i] = 0
    this.setDuty(u)
  }

  private setDuty(u: Readonly<Vec3>) {
    this.duty[0] = u[0]
    this.duty[1] = u[1]
    this.duty[2] = u[2]
    this.sim.setTranslation(u)
  }

  /** Burn to null a velocity to gain: full duty along it, the last step sized to end on it. */
  private burnAlong(vgo: Readonly<Vec3>, dt: number) {
    const L = len3(vgo)
    if (L < 1e-12) {
      this.setDuty([0, 0, 0])
      return
    }
    const d = normalize3(vgo)
    const aMax = this.accelAlong(d)
    const a = Math.min(aMax, L / dt)
    this.command([d[0] * a, d[1] * a, d[2] * a])
  }

  // -------------------------------------------------------------------------
  // The plan's burns
  // -------------------------------------------------------------------------

  /** Velocity still to gain for a burn, inertial m/s (null: no solution). */
  vgo(burn: RvBurn): Vec3 | null {
    const s = this.sim.state
    const mu = this.mu
    const r = len3(s.r)
    switch (burn.kind) {
      case 'phase-in': {
        const orbit = catchUpOrbit(phasingGainDeg(this.level, len3(this.startR)), this.choice.revs, len3(this.startR), mu)
        const vReq = visViva(r, orbit.a, mu)
        const k = vReq / len3(s.v) - 1
        return [s.v[0] * k, s.v[1] * k, s.v[2] * k]
      }
      case 'phase-out': {
        // Round the orbit off here: circular speed, horizontal, in the plane.
        const up = normalize3(s.r)
        const h = normalize3(reject3(s.v, up))
        const vc = circularSpeed(r, mu)
        return [h[0] * vc - s.v[0], h[1] * vc - s.v[1], h[2] * vc - s.v[2]]
      }
      case 'depart':
      case 'mid': {
        const arr = this.burns.find((b) => b.kind === 'arrive')!.at
        const tof = arr - s.t
        if (tof < 1) return null
        const tg = this.believedTarget()
        const rT = vec3(), vT = vec3()
        if (!propagateKepler(tg.r, tg.v, tof, mu, rT, vT)) return null
        const aim = this.holdState(rT, vT)
        const sol = solveLambert(s.r, aim.r, tof, mu, cross3(s.r, s.v))
        if (!sol) return null
        return [sol.v1[0] - s.v[0], sol.v1[1] - s.v[1], sol.v1[2] - s.v[2]]
      }
      case 'arrive': {
        const tg = this.believedTarget()
        const aim = this.holdState(tg.r, tg.v)
        return [aim.v[0] - s.v[0], aim.v[1] - s.v[1], aim.v[2] - s.v[2]]
      }
    }
  }

  /** Sim time the next planned burn lights (half its burn before its centre), or Infinity. */
  nextBurnAt(): number {
    if (this.manual || this.done) return Infinity
    const b = this.burns[this.burnIndex]
    if (!b) return Infinity
    if (this.burning) return this.sim.state.t
    return b.at
  }

  /** Sim time of the next thing warp should slow for (a burn, the sensor's first fix). */
  nextEvent(): number {
    let at = this.nextBurnAt()
    if (this.nav && this.nav.count === 0 && Number.isFinite(this.nextMeasT)) at = Math.min(at, this.nextMeasT)
    return at
  }

  /** Warp the session may use: stepped close in (guidance and the sensor every step), rails far out. */
  maxWarp(w: number): number {
    const range = len3(this.relative().r)
    if (this.mode === 'nav' || this.mode === 'dock' || this.burning || range < RAILS_RANGE) return Math.min(Math.max(w, 1), CLOSE_WARP)
    return w
  }

  // -------------------------------------------------------------------------
  // Step
  // -------------------------------------------------------------------------

  /** Before each sim step: the guidance (or the pilot's keys) sets the translation command. */
  beforeStep(dt: number, input: PilotInput) {
    const sim = this.sim
    const s = sim.state
    if (s.crashed || s.aborted || this.contact?.captured) {
      this.setDuty([0, 0, 0])
      return
    }
    const keys = input.translate
    if (keys && (keys[0] !== 0 || keys[1] !== 0 || keys[2] !== 0)) this.release()
    // Nose along the local horizontal, prograde: the docking port faces the way the orbit goes.
    if (!this.manual) {
      sim.setPitchTarget(0)
      sim.setYawTarget(0)
      s.attitude.rollTarget = 0
      s.guided = true
    }
    if (this.manual) {
      this.manualStep(keys)
      return
    }
    if (this.mode === 'dock') {
      this.dockStep()
      return
    }
    this.planStep(dt)
  }

  /** The pilot's keys: fore/aft, up/down, left/right in the chaser's own frame, at the throttle's duty. */
  private manualStep(keys: Vec3 | undefined) {
    const s = this.sim.state
    if (!keys || (keys[0] === 0 && keys[1] === 0 && keys[2] === 0)) {
      this.setDuty([0, 0, 0])
      return
    }
    const f = hillFrame(s.r, s.v)
    // keys: [fore (+V-bar), up (+R), right (−H)].
    const d: Vec3 = [f.y[0] * keys[0] + f.x[0] * keys[1] - f.z[0] * keys[2], f.y[1] * keys[0] + f.x[1] * keys[1] - f.z[1] * keys[2], f.y[2] * keys[0] + f.x[2] * keys[1] - f.z[2] * keys[2]]
    const b = quatRotateInv(s.q, d)
    const k = s.throttle
    // Each axis on its own: a key fires its pair of quads at the throttle's duty.
    const u: Vec3 = [0, 0, 0]
    for (let i = 0; i < 3; i++) u[i] = Math.abs(b[i]!) > 0.3 ? Math.sign(b[i]!) * k : 0
    this.setDuty(u)
  }

  private planStep(dt: number) {
    const s = this.sim.state
    const b = this.burns[this.burnIndex]
    if (!b || this.done) {
      this.setDuty([0, 0, 0])
      return
    }
    const v = this.vgo(b)
    if (!this.burning) {
      if (!v) {
        // No transfer from here (a Lambert with no time left): skip it.
        this.burnIndex++
        return
      }
      const L = len3(v)
      const start = b.at - L / (2 * this.accelAlong(normalize3(v)))
      if (s.t < start) {
        this.setDuty([0, 0, 0])
        return
      }
      if (b.kind === 'mid' && L < MIDCOURSE_MIN) {
        this.burnIndex++
        return
      }
      this.burning = true
      this.burnStartMass = this.sim.mass()
      if (b.rail) this.sim.mark('rcs-on', { stage: 'sat', m0: this.burnStartMass })
      if (b.kind === 'depart' && this.nav) {
        this.sigmaAtBurn = positionSigma(this.nav)
        const tg = this.believedTarget()
        this.errorAtBurn = len3([tg.r[0] - this.target.r[0], tg.r[1] - this.target.r[1], tg.r[2] - this.target.r[2]])
      }
    }
    if (!v || len3(v) < VGO_DONE || s.stages.sat.fuel <= 0) {
      this.endBurn()
      return
    }
    // Turn the axis onto the burn (nose forward, the fore or aft thrusters doing the work): thrust off the axis would fire
    // the side quads too and spend more hydrazine for the same Δv. Small trims stay on the attitude held.
    if (len3(v) > AIM_MIN) this.sim.setTargetDirection(dot3(v, hillFrame(s.r, s.v).y) >= 0 ? normalize3(v) : normalize3([-v[0], -v[1], -v[2]]))
    this.burnAlong(v, dt)
  }

  private endBurn() {
    const b = this.burns[this.burnIndex]
    this.burning = false
    this.setDuty([0, 0, 0])
    if (b?.rail) this.sim.mark('rcs-off', { stage: 'sat', m0: this.burnStartMass, mf: this.sim.mass() })
    this.burnIndex++
    if (this.burnIndex >= this.burns.length) this.done = true
  }

  /**
   * Docking approach on V-bar: close at the planned speed, slow to the final
   * speed over the last metres, and hold the line: CW feed-forward (aₓ =
   * −3n²x − 2nẏ, a_z = n²z) plus a damped spring on the lateral offset.
   */
  private dockStep() {
    const p = this.ports()
    const tg = this.target
    const f = hillFrame(tg.r, tg.v)
    const n = f.omega
    const rel = p.rel
    if (!this.approachStarted) {
      this.approachStarted = true
      this.sim.mark('approach', { stage: 'sat' })
    }
    const vCruise = this.choice.approachMs
    const gap = Math.max(0, p.gap)
    const vRef = gap > DOCK_FINAL_GAP ? Math.min(vCruise, DOCK_FINAL_MS + (gap - DOCK_FINAL_GAP) * DOCK_SLOPE) : DOCK_FINAL_MS
    const ay = DOCK_KV * (vRef - rel.v[1]) + 2 * n * rel.v[0]
    const ax = -DOCK_KP * rel.r[0] - DOCK_KD * rel.v[0] - 3 * n * n * rel.r[0] - 2 * n * rel.v[1]
    const az = -DOCK_KP * rel.r[2] - DOCK_KD * rel.v[2] + n * n * rel.r[2]
    // A small deadband on each axis saves pulses where nothing needs doing.
    const db = (x: number, e: number) => (Math.abs(x) < e ? 0 : x)
    const aH: Vec3 = [db(ax, 2e-4), db(ay, 2e-4), db(az, 2e-4)]
    const a: Vec3 = [aH[0] * f.x[0] + aH[1] * f.y[0] + aH[2] * f.z[0], aH[0] * f.x[1] + aH[1] * f.y[1] + aH[2] * f.z[1], aH[0] * f.x[2] + aH[1] * f.y[2] + aH[2] * f.z[2]]
    this.command(a)
  }

  /** Keep a sample of the relative path. */
  private sample(rel: RelState) {
    const t = this.sim.state.t
    if (t < this.nextTrackT) return
    this.nextTrackT = t + TRACK_DT
    this.track.push([rel.r[0], rel.r[1], rel.r[2]])
    if (this.track.length > TRACK_LEN) this.track.shift()
  }

  /** After each sim step: the sensor, contact, arrival, the closest approach. */
  afterStep() {
    const s = this.sim.state
    const sim = this.sim
    const rel = this.relative()
    const range = len3(rel.r)
    if (range < this.closest) this.closest = range
    this.sample(rel)
    // The sensor: a measurement every period inside its reach.
    if (this.nav && this.sensor && s.t >= this.nextMeasT - 1e-9) {
      this.nextMeasT += this.sensor.period
      if (range <= this.sensor.maxRange) {
        const z = measure(s.r, s.v, this.target.r, s.t, this.sensor, this.rng!)
        navUpdate(this.nav, z, s.r, s.v, this.sensor, this.mu)
        if (this.nav.count === 1) sim.mark('first-fix', { stage: 'sat' })
      }
    }
    if (this.mode === 'dock' && !this.contact) {
      const p = this.ports()
      if (p.gap <= 0 && p.lateral < 3) this.touch(p)
    }
    if (!this.arrived && this.mode !== 'dock' && this.done && !this.burning) {
      this.arrived = true
      this.arrivedT = s.t
      sim.mark('arrival', { stage: 'sat' })
    }
  }

  /** After a rails coast: the filter's estimate moves on with the clock. */
  afterCoast() {
    if (this.nav) navPredict(this.nav, this.sim.state.t, this.mu)
    const rel = this.relative()
    const range = len3(rel.r)
    if (range < this.closest) this.closest = range
    this.sample(rel)
  }

  /** The ports meet: inside every limit the latches catch and the two craft move as one. */
  private touch(p: ReturnType<RendezvousFlight['ports']>) {
    const L = DOCK
    const captured = p.closing >= L.closingMin && p.closing <= L.closingMax && p.lateral <= L.lateralMax && p.angleDeg <= L.angleMaxDeg
    this.contact = { closing: p.closing, lateral: p.lateral, angleDeg: p.angleDeg, captured }
    this.setDuty([0, 0, 0])
    const s = this.sim.state
    if (captured) {
      // Latched: the chaser now moves with the target (the dampers take up the closing speed).
      const tg = this.target
      const w = absoluteState({ r: this.relative().r, v: [0, 0, 0] }, tg.r, tg.v)
      s.v = w.v
    }
    this.sim.mark('contact', { stage: 'sat', speed: p.closing })
  }

  /** The pilot takes the RCS: the plan stops (a burn under way ends now). */
  release(): boolean {
    if (this.manual) return false
    if (this.burning) {
      const b = this.burns[this.burnIndex]
      this.burning = false
      if (b?.rail) this.sim.mark('rcs-off', { stage: 'sat', m0: this.burnStartMass, mf: this.sim.mass() })
    }
    this.manual = true
    this.setDuty([0, 0, 0])
    return true
  }

  // -------------------------------------------------------------------------
  // Read-outs
  // -------------------------------------------------------------------------

  /** Hydrazine the quads (and thrusters) have used, kg. */
  fuelUsed(): number {
    return this.fuel0 - this.sim.state.stages.sat.fuel
  }

  /** Δv still needed to meet the goal on the plan, m/s (the burns still to come, by their v_go now). */
  dvToGoal(): number {
    if (this.mode === 'dock') {
      const p = this.ports()
      const n = hillFrame(this.target.r, this.target.v).omega
      return Math.max(0, p.gap) * 2 * n + Math.abs(this.choice.approachMs - p.closing) + this.choice.approachMs
    }
    let sum = 0
    for (let i = this.burnIndex; i < this.burns.length; i++) {
      const b = this.burns[i]!
      if (b.kind === 'mid') continue
      if (i === this.burnIndex || b.kind !== 'phase-out') {
        const v = this.vgo(b)
        if (v) sum += len3(v)
      } else {
        sum += catchUpOrbit(phasingGainDeg(this.level, len3(this.startR)), this.choice.revs, len3(this.startR), this.mu).dv
      }
    }
    return sum
  }

  hud(): RendezvousHud {
    const s = this.sim.state
    const rel = this.relative()
    const range = len3(rel.r)
    const g = this.level.goal
    const goal = g.type === 'rendezvous' ? g : null
    const hold = this.toHold()
    const b = this.burns[this.burnIndex]
    const v = b && !this.done && !this.manual ? this.vgo(b) : null
    const tg = this.target
    const ft = hillFrame(tg.r, tg.v)
    const phase = Math.atan2(dot3(cross3(s.r, tg.r), ft.z), dot3(s.r, tg.r)) / DEG
    let nav: RendezvousHud['nav'] = null
    if (this.nav && this.sensor) {
      const nf = this.nav
      const est = this.believedTarget()
      const C = hillBlock(nf, ft, 'r')
      nav = {
        count: nf.count,
        sigmaPos: positionSigma(nf),
        sigmaVel: velocitySigma(nf),
        ellipse: ellipse2(C[0]!, C[1]!, C[4]!),
        estRel: relativeState(s.r, s.v, est.r, est.v),
        errorPos: len3([est.r[0] - tg.r[0], est.r[1] - tg.r[1], est.r[2] - tg.r[2]]),
        lastRange: nf.count > 0 ? range : null,
        sensorRange: this.sensor.maxRange,
      }
    }
    let dock: RendezvousHud['dock'] = null
    if (this.mode === 'dock') {
      const p = this.contact ? null : this.ports()
      dock = {
        gap: p ? p.gap : 0,
        lateral: p ? p.lateral : this.contact!.lateral,
        closing: p ? p.closing : this.contact!.closing,
        angleDeg: p ? p.angleDeg : this.contact!.angleDeg,
        approachMs: this.choice.approachMs,
        limits: { closingMin: DOCK.closingMin, closingMax: DOCK.closingMax, lateralMax: DOCK.lateralMax, angleMaxDeg: DOCK.angleMaxDeg },
        contact: this.contact,
      }
    }
    const label: Record<RvBurn['kind'], string> = {
      'phase-in': 'Into the phasing orbit',
      'phase-out': 'Back to the circle',
      depart: this.mode === 'nav' ? 'Transfer burn (on the estimate)' : 'Lambert departure',
      mid: 'Midcourse trim',
      arrive: 'Match velocity',
    }
    return {
      mode: this.mode,
      targetName: this.spec.target.name,
      rel,
      range,
      rangeRate: range > 0 ? dot3(rel.r, rel.v) / range : 0,
      hold: this.hold,
      toHold: hold.range,
      speedToHold: hold.speed,
      rangeMax: goal?.rangeMaxM ?? 0,
      speedMax: goal?.speedMaxMs ?? 0,
      withinS: goal?.withinS ?? 0,
      next: b && !this.done && !this.manual ? label[b.kind] : this.mode === 'dock' && !this.contact && !this.manual ? 'Approach on V-bar' : null,
      nextAt: b && !this.done && !this.manual && !this.burning ? b.at : null,
      vgo: v ? len3(v) : null,
      burning: this.burning,
      manual: this.manual,
      rcsUsed: this.fuelUsed(),
      fuelLeft: s.stages.sat.fuel,
      duty: [...this.duty] as Vec3,
      track: this.track,
      revs: this.choice.revs,
      phaseDeg: phase,
      nav,
      dock,
    }
  }

  flown(): RendezvousFlown {
    const h = this.toHold()
    return {
      mode: this.mode,
      rangeM: h.range,
      speedMs: h.speed,
      dvSpent: this.sim.state.dvSpent,
      idealDv: this.bestDv,
      planDv: this.idealDv,
      rcsFuelKg: this.fuelUsed(),
      revs: this.choice.revs,
      departS: this.choice.departS,
      tofS: this.choice.tofS,
      burnS: this.choice.burnS,
      approachMs: this.choice.approachMs,
      nav: this.nav ? { count: this.nav.count, sigmaPosAtBurn: this.sigmaAtBurn, errorAtBurn: this.errorAtBurn } : null,
      contact: this.contact,
      closest: this.closest,
    }
  }

  /**
   * The flight's verdict, or null while it goes on. Phasing, Lambert and
   * navigation: on the aim point once the plan is flown (or the pilot holds
   * it there); docking: at contact.
   */
  verdict(): { outcome: 'success' | 'fail'; reason: RvFail | null } | null {
    const s = this.sim.state
    const g = this.level.goal
    if (g.type !== 'rendezvous') return null
    const met = this.sim.met
    if (this.mode === 'dock') {
      const c = this.contact
      if (c) {
        if (c.captured) return { outcome: 'success', reason: null }
        if (c.lateral > DOCK.lateralMax || c.angleDeg > DOCK.angleMaxDeg) return { outcome: 'fail', reason: 'misaligned' }
        return { outcome: 'fail', reason: c.closing > DOCK.closingMax ? 'hard-dock' : 'soft-dock' }
      }
      if (met > g.withinS) return { outcome: 'fail', reason: 'rv-time' }
      if (s.stages.sat.fuel <= 0) return { outcome: 'fail', reason: 'fuel' }
      return null
    }
    const h = this.toHold()
    const inside = h.range <= g.rangeMaxM && h.speed <= g.speedMaxMs
    if (!this.burning && !this.sim.translating() && inside && ((this.done && s.t > this.arrivedT) || this.manual)) return { outcome: 'success', reason: null }
    if (this.closest < 5 && h.speed > 1) return { outcome: 'fail', reason: 'collision' }
    if (this.done && !this.burning && s.t > this.arrivedT) return { outcome: 'fail', reason: 'rv-miss' }
    if (met > g.withinS) return { outcome: 'fail', reason: 'rv-time' }
    if (s.stages.sat.fuel <= 0 && !this.burning) return { outcome: 'fail', reason: 'fuel' }
    return null
  }

  /** How far the flight is toward a rail event (0..1), for the breakpoint bar. */
  railFraction(type: string): number {
    const s = this.sim.state
    const b = this.burns[this.burnIndex]
    switch (type) {
      case 'rcs-on': {
        if (!b) return 1
        const t0 = this.burnIndex > 0 ? this.burns[this.burnIndex - 1]!.at : 0
        return (s.t - t0) / Math.max(1, b.at - t0)
      }
      case 'rcs-off': {
        if (!this.burning || !b) return 0
        const v = this.vgo(b)
        const used = this.sim.state.dvSpent
        return v ? 1 - len3(v) / (len3(v) + Math.max(1e-6, used)) : 1
      }
      case 'arrival':
        return this.done ? 1 : 0
      case 'first-fix':
        return this.sensor ? this.sim.met / this.sensor.period : 0
      case 'approach':
        return 0
      case 'contact': {
        const p = this.ports()
        const g0 = this.spec.startRel ? -this.spec.startRel.r[1] - TARGET_PORT - DOCK.portStation : 1
        return 1 - p.gap / Math.max(1, g0)
      }
      default:
        return 0
    }
  }
}

export type RvFail = 'rv-miss' | 'rv-time' | 'collision' | 'hard-dock' | 'soft-dock' | 'misaligned' | 'fuel'

// ---------------------------------------------------------------------------
// Planning (Design view): ideal costs from Kepler and Lambert, no sim needed
// ---------------------------------------------------------------------------

/**
 * Lambert intercept of a level's aim point: depart at departS (mission s),
 * arrive tofS later. Δv to leave the chaser's circle and to match the aim
 * point's velocity there, m/s (impulsive). Null: no transfer.
 */
export function lambertCost(level: LevelMeta, departS: number, tofS: number, mu: number): { dv1: number; dv2: number; total: number; dnuDeg: number } | null {
  const st = rendezvousStart(level, mu)
  const rc = vec3(), vc = vec3(), rt = vec3(), vt = vec3()
  if (!propagateKepler(st.chaser.r, st.chaser.v, departS, mu, rc, vc)) return null
  if (!propagateKepler(st.target.r, st.target.v, departS + tofS, mu, rt, vt)) return null
  const hold = absoluteState({ r: [...(level.rendezvous!.holdM ?? [0, 0, 0])] as Vec3, v: [0, 0, 0] }, rt, vt)
  const sol = solveLambert(rc, hold.r, tofS, mu, cross3(rc, vc))
  // Within a hair of 180° the transfer plane is undefined and the solution loses its digits: no cell there.
  if (!sol || Math.abs(Math.sin(sol.dnu)) < LAMBERT_SIN_MIN || elementsFromState(rc, sol.v1, mu).peAlt < LAMBERT_MIN_PE) return null
  const dv1 = len3([sol.v1[0] - vc[0], sol.v1[1] - vc[1], sol.v1[2] - vc[2]])
  const dv2 = len3([hold.v[0] - sol.v2[0], hold.v[1] - sol.v2[1], hold.v[2] - sol.v2[2]])
  return { dv1, dv2, total: dv1 + dv2, dnuDeg: sol.dnu / DEG }
}

/** A porkchop grid of Lambert costs over departure × time of flight. */
export interface Porkchop {
  departs: number[]
  tofs: number[]
  /** total[i][j]: departs[i], tofs[j], m/s (NaN: none). */
  total: number[][]
  min: { departS: number; tofS: number; total: number }
}

const porkchops = new Map<string, Porkchop>()

export function porkchop(level: LevelMeta, mu: number, nd = 46, nt = 30): Porkchop {
  const key = `${level.id}|${nd}|${nt}|${mu}`
  const hit = porkchops.get(key)
  if (hit) return hit
  const lb = level.rendezvous!.lambert!
  const departs = Array.from({ length: nd }, (_, i) => lb.departMinS + ((lb.departMaxS - lb.departMinS) * i) / (nd - 1))
  const tofs = Array.from({ length: nt }, (_, j) => lb.tofMinS + ((lb.tofMaxS - lb.tofMinS) * j) / (nt - 1))
  let best = { departS: departs[0]!, tofS: tofs[0]!, total: Infinity }
  const total = departs.map((d) =>
    tofs.map((t) => {
      const c = lambertCost(level, d, t, mu)
      const x = c ? c.total : NaN
      if (c && x < best.total) best = { departS: d, tofS: t, total: x }
      return x
    }),
  )
  // Refine the minimum (coordinate descent with shrinking steps).
  let step = [(departs[1]! - departs[0]!) / 2, (tofs[1]! - tofs[0]!) / 2]
  for (let k = 0; k < 40; k++) {
    let moved = false
    for (const [dd, dt] of [
      [step[0]!, 0],
      [-step[0]!, 0],
      [0, step[1]!],
      [0, -step[1]!],
    ] as const) {
      const d = Math.min(lb.departMaxS, Math.max(lb.departMinS, best.departS + dd))
      const t = Math.min(lb.tofMaxS, Math.max(lb.tofMinS, best.tofS + dt))
      const c = lambertCost(level, d, t, mu)
      if (c && c.total < best.total) {
        best = { departS: d, tofS: t, total: c.total }
        moved = true
      }
    }
    if (!moved) step = [step[0]! / 2, step[1]! / 2]
  }
  const out = { departs, tofs, total, min: best }
  porkchops.set(key, out)
  return out
}

/** Navigation transfer cost from the true states (impulsive): burn at burnS to the hold point at arriveS. */
export function navCost(level: LevelMeta, burnS: number, mu: number): { dv1: number; dv2: number; total: number } | null {
  const nv = level.rendezvous!.nav!
  const tof = nv.arriveS - burnS
  if (!(tof > 0)) return null
  const st = rendezvousStart(level, mu)
  const rc = vec3(), vc = vec3(), rt = vec3(), vt = vec3()
  if (!propagateKepler(st.chaser.r, st.chaser.v, burnS, mu, rc, vc)) return null
  if (!propagateKepler(st.target.r, st.target.v, nv.arriveS, mu, rt, vt)) return null
  const hold = absoluteState({ r: [...(level.rendezvous!.holdM ?? [0, 0, 0])] as Vec3, v: [0, 0, 0] }, rt, vt)
  const sol = solveLambert(rc, hold.r, tof, mu, cross3(rc, vc))
  if (!sol) return null
  const dv1 = len3([sol.v1[0] - vc[0], sol.v1[1] - vc[1], sol.v1[2] - vc[2]])
  const dv2 = len3([hold.v[0] - sol.v2[0], hold.v[1] - sol.v2[1], hold.v[2] - sol.v2[2]])
  return { dv1, dv2, total: dv1 + dv2 }
}

/** Navigation: the cheapest transfer over the burn times the level allows (true states, impulsive). */
export function navBest(level: LevelMeta, mu: number): { burnS: number; total: number } {
  const nv = level.rendezvous!.nav!
  let best = { burnS: nv.burnMinS, total: Infinity }
  const n = 120
  for (let i = 0; i <= n; i++) {
    const b = nv.burnMinS + ((nv.burnMaxS - nv.burnMinS) * i) / n
    const c = navCost(level, b, mu)
    if (c && c.total < best.total) best = { burnS: b, total: c.total }
  }
  return best
}

/**
 * Covariance analysis for a burn at burnS: the filter run along the coasting
 * trajectory with the sensor's schedule (the covariance does not depend on
 * the noise drawn), then carried on without data to the arrival. Returns
 * the 1σ position knowledge at the burn and the 1σ miss at arrival, m.
 */
export function navSigmas(level: LevelMeta, burnS: number, mu: number): { atBurn: number; miss: number; measurements: number } {
  const nv = level.rendezvous!.nav!
  const st = rendezvousStart(level, mu)
  const nf = createNavFilter(st.target.r, st.target.v, 0, nv.sigmaPos, nv.sigmaVel)
  let rc = st.chaser.r, vc = st.chaser.v, rt = st.target.r, vt = st.target.v
  let t = 0
  // A noise-free sensor run: the measurement is the truth, so the estimate stays on it and only P moves.
  const quiet = new Rng(1)
  const sensor: SensorSpec = nv.sensor
  for (t = sensor.period; t <= burnS + 1e-9; t += sensor.period) {
    const a = vec3(), av = vec3(), b = vec3(), bv = vec3()
    propagateKepler(rc, vc, sensor.period, mu, a, av)
    propagateKepler(rt, vt, sensor.period, mu, b, bv)
    rc = a
    vc = av
    rt = b
    vt = bv
    if (len3([rt[0] - rc[0], rt[1] - rc[1], rt[2] - rc[2]]) <= sensor.maxRange) {
      const z = measure(rc, vc, rt, t, { ...sensor, rangeSigma: 0, rangeFrac: 0, angleSigma: 0 }, quiet)
      navUpdate(nf, z, rc, vc, sensor, mu)
    }
  }
  const atBurn = positionSigma(nf)
  navPredict(nf, nv.arriveS, mu)
  // Hold point error = target error at arrival, seen in its frame.
  return { atBurn, miss: positionSigma(nf), measurements: nf.count }
}

/** Docking: the ideal Δv of a straight V-bar approach at speed v over the gap: start and stop (2v) and the line held (2nL), m/s. */
export function dockIdealDv(level: LevelMeta, v: number, mu: number): number {
  const rv = level.rendezvous!
  const L = Math.max(0, -(rv.startRel?.r[1] ?? 0) - TARGET_PORT - DOCK.portStation)
  const a = R_EARTH + rv.target.altitudeKm * 1000
  const n = Math.sqrt(mu / a ** 3)
  return 2 * v + 2 * n * L
}

/** Hydrazine for a Δv on the chaser (rocket equation at the quads' Isp), kg. */
export function fuelForDv(m0: number, dv: number): number {
  return m0 * (1 - Math.exp(-dv / (RCS.isp * G0)))
}


/** The ideal (impulsive) Δv of the plan a player chose on a rendezvous level, m/s. */
export function rendezvousIdealDv(level: LevelMeta, plan: FlightPlanChoice, mu: number): number {
  const rv = level.rendezvous
  if (!rv || !level.start) return 0
  const c = rendezvousChoice(level, plan)
  switch (rv.mode) {
    case 'phasing':
      return 2 * catchUpOrbit(phasingGainDeg(level, R_EARTH + level.start.altitudeKm * 1000), c.revs, R_EARTH + level.start.altitudeKm * 1000, mu).dv
    case 'lambert':
      return lambertCost(level, c.departS, c.tofS, mu)?.total ?? 0
    case 'nav':
      return navCost(level, c.burnS, mu)?.total ?? 0
    case 'dock':
      return dockIdealDv(level, c.approachMs, mu)
  }
}
