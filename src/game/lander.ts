/**
 * Act VII · Touchdown: lander levels. The level data (`lander` in
 * levels/act7.json), the player's one choice per level, the start state, and
 * LanderFlight: the flight computer that flies the plan in the session
 * (guidance in landerGuidance.ts) and judges the outcome on the sim's own
 * numbers.
 *
 *   7.1 Heron from a 15 × 100 km lunar orbit: the player picks the ground
 *       range to the site at powered-descent initiation (PDI).
 *   7.2 Kite into Mars: DGB parachute below Mach 2, heat shield off, then
 *       the player's height for the backshell separation (0 = ride the
 *       parachute down).
 *   7.3 Lantern into Titan: main canopy below Mach 1.5, then the player's
 *       descent canopy (diameter) for the long float, on a battery.
 *   7.4 Heron's ascent stage from the surface to the orbiter: the player
 *       picks the liftoff time; the computer inserts into a 15 km × apolune
 *       orbit, then a Lambert intercept and a braking burn.
 *
 * SI units, rad; mission times in s.
 */
import { BODIES, type BodyId } from '@/sim/bodies'
import { DEG } from '@/sim/constants'
import { lambertUV } from '@/sim/lambert'
import { LANDERS, type LanderKind } from '@/sim/lander'
import { circularSpeed, propagateKepler, stateFromElements } from '@/sim/orbit'
import type { Simulation } from '@/sim/simulation'
import { cross3, dot3, len3, normalize3, reject3, scale3, sub3, vec3, type Vec3 } from '@/sim/vec3'
import { MAX_WARP_VACUUM } from '@/sim/constants'
import type { FailReason, GoalCheck, PrecisionInput } from './mission'
import {
  ascentAim,
  brakingTime,
  explicitAccel,
  groundRange,
  lowGate,
  maxAccel,
  siteAt,
  suicideAccel,
  terminalAccel,
  toCommand,
  BRAKE_HANDOVER_S,
} from './landerGuidance'

// ---------------------------------------------------------------------------
// Level data
// ---------------------------------------------------------------------------

export type LanderBody = Extract<BodyId, 'moon' | 'mars' | 'titan'>

/** Land on the body: on the legs inside the touchdown limits (and within siteKm of the site, when it has one). */
export interface TouchdownGoal {
  type: 'touchdown'
  body: LanderBody
  siteKm?: number
}

/** Lunar ascent: hold within rangeM of the orbiter at under speedMs, before withinMin of mission time. */
export interface AscentGoal {
  type: 'ascent'
  body: LanderBody
  rangeM: number
  speedMs: number
  withinMin: number
}

export type LanderGoal = TouchdownGoal | AscentGoal

export function isLanderGoal(g: { type: string }): g is LanderGoal {
  return g.type === 'touchdown' || g.type === 'ascent'
}

/** What the player chooses on a lander level (Design view). */
export interface LanderChoice {
  /** 7.1: ground range to the site at PDI, km. */
  pdiKm?: number
  /** 7.2: radar height of the backshell separation, m (0: never). */
  sepM?: number
  /** 7.3: descent canopy diameter, m. */
  chuteM?: number
  /** 7.4: liftoff, mission s. */
  liftoffS?: number
}

export type LanderChoiceKey = keyof LanderChoice

export interface LanderSpecData {
  kind: LanderKind
  body: LanderBody
  /** Propellant loads, 0..1 of the tanks. */
  descentFill: number
  ascentFill: number
  start:
    | { type: 'orbit'; periKm: number; apoKm: number; periLeadKm: number; startNuDeg: number }
    | { type: 'entry'; altitudeKm: number; speedMs: number; gammaDeg: number }
    | { type: 'surface' }
  choice: { key: LanderChoiceKey; min: number; max: number; step: number; default: number }
  /** 7.4: the orbiter, circular, `leadDeg` ahead of the pad at mission start. */
  target?: { name: string; altitudeKm: number; leadDeg: number }
  /** 7.3: battery life from the start, min. */
  batteryMin?: number
  /** 7.2 / 7.3: canopy openings the flight computer flies (Mach and q under these). */
  chuteMach?: number
  chuteQ?: number
  /** 7.2 / 7.3: seconds from the (first) canopy to the heat shield drop; 7.3: to the descent canopy. */
  shieldAfterS?: number
  swapAfterS?: number
}

const KINDS: LanderKind[] = ['heron', 'kite', 'lantern']
const BODIES_OK: LanderBody[] = ['moon', 'mars', 'titan']
const KEYS: LanderChoiceKey[] = ['pdiKm', 'sepM', 'chuteM', 'liftoffS']

/** Check a level's lander data; `fail` throws. */
export function validateLander(l: { lander?: LanderSpecData; goal: { type: string } }, fail: (m: string) => never): void {
  const d = l.lander
  const g = l.goal as LanderGoal
  if (!isLanderGoal(g)) {
    if (d) fail('lander data needs a touchdown or ascent goal')
    return
  }
  if (!d) fail('a lander level needs lander data')
  const num = (x: unknown) => typeof x === 'number' && Number.isFinite(x)
  if (!KINDS.includes(d.kind) || !BODIES_OK.includes(d.body) || g.body !== d.body) fail('lander.kind / body')
  if (![d.descentFill, d.ascentFill].every((x) => num(x) && x >= 0 && x <= 1)) fail('lander fills')
  const c = d.choice
  if (!c || !KEYS.includes(c.key) || ![c.min, c.max, c.step, c.default].every(num) || !(c.min <= c.default && c.default <= c.max && c.step > 0)) fail('lander.choice')
  const s = d.start
  if (s.type === 'orbit' && ![s.periKm, s.apoKm, s.periLeadKm, s.startNuDeg].every(num)) fail('lander.start orbit')
  if (s.type === 'entry' && ![s.altitudeKm, s.speedMs, s.gammaDeg].every(num)) fail('lander.start entry')
  if (g.type === 'ascent' && (!d.target || ![d.target.altitudeKm, d.target.leadDeg].every(num) || ![g.rangeM, g.speedMs, g.withinMin].every(num))) fail('ascent target / goal')
}

/** The player's value for the level's choice, inside its range (the default when unset). */
export function landerChoiceValue(d: LanderSpecData, plan: LanderChoice = {}): number {
  const c = d.choice
  const x = plan[c.key]
  return x === undefined || !Number.isFinite(x) ? c.default : Math.min(c.max, Math.max(c.min, x))
}

/** Body-fixed landing site (lon 0, lat 0), inertial at mission start, m. */
export function siteStart(body: LanderBody): Vec3 {
  return [BODIES[body].radius, 0, 0]
}

/** The start state for an orbit or entry start (inertial, about the body). */
export function landerStartState(d: LanderSpecData): { r: Vec3; v: Vec3 } | null {
  const b = BODIES[d.body]
  const s = d.start
  if (s.type === 'orbit') {
    const rp = b.radius + s.periKm * 1000
    const ra = b.radius + s.apoKm * 1000
    // Periapsis `periLeadKm` of ground before the site (moving east, +z).
    return stateFromElements((rp + ra) / 2, (ra - rp) / (ra + rp), 0, 0, (-s.periLeadKm * 1000) / b.radius, s.startNuDeg * DEG, b.mu)
  }
  if (s.type === 'entry') {
    const r = b.radius + s.altitudeKm * 1000
    const g = s.gammaDeg * DEG
    // At the top of the air over the equator, heading east, γ below the local horizontal (inertial).
    return { r: [r, 0, 0], v: [s.speedMs * Math.sin(g), s.speedMs * Math.cos(g), 0] }
  }
  return null
}

/** 7.4: the orbiter at mission start (circular, equatorial, `leadDeg` ahead of the pad). */
export function orbiterStart(d: LanderSpecData): { r: Vec3; v: Vec3 } | null {
  const t = d.target
  if (!t) return null
  const b = BODIES[d.body]
  const r = b.radius + t.altitudeKm * 1000
  const a = t.leadDeg * DEG
  const v = circularSpeed(r, b.mu)
  return { r: [r * Math.cos(a), r * Math.sin(a), 0], v: [-v * Math.sin(a), v * Math.cos(a), 0] }
}

// ---------------------------------------------------------------------------
// Flight
// ---------------------------------------------------------------------------

export type LanderPhase =
  | 'coast'
  | 'braking'
  | 'terminal'
  | 'entry'
  | 'parachute'
  | 'float'
  | 'powered'
  | 'wait'
  | 'ascent'
  | 'orbit'
  | 'intercept'
  | 'braking-rv'
  | 'hold'
  | 'down'
  | 'lost'

export const PHASE_LABEL: Record<LanderPhase, string> = {
  coast: 'coasting to PDI',
  braking: 'braking burn',
  terminal: 'terminal descent',
  entry: 'entry',
  parachute: 'under the parachute',
  float: 'floating down',
  powered: 'powered landing',
  wait: 'waiting on the surface',
  ascent: 'ascent burn',
  orbit: 'coasting in orbit',
  intercept: 'intercept burn',
  'braking-rv': 'braking at the orbiter',
  hold: 'holding at the orbiter',
  down: 'down',
  lost: 'lost',
}

/** Ascent: vertical rise, burnout height, the insertion orbit's periapsis, m. */
export const ASCENT_RISE_M = 250
export const ASCENT_BURNOUT_M = 15_000
/** 7.4: the intercept burn this long after insertion, its time of flight, and a correction this long before arrival, s. */
export const TPI_AFTER_S = 600
export const TPI_TOF_S = 2_400
export const MCC_BEFORE_S = 900
/**
 * 7.4 approach: fly straight in at range / APPROACH_TAU_S (between the
 * limits, m/s), burning when the velocity is off by more than the deadband;
 * inside APPROACH_STOP_M stop dead.
 */
export const APPROACH_TAU_S = 100
export const APPROACH_MAX = 5
export const APPROACH_MIN = 0.5
export const APPROACH_STOP_M = 120
export const APPROACH_DEADBAND = 0.6
export const APPROACH_DEADBAND_FINAL = 0.15
/** 7.2: the hover point the powered landing stops at, m. */
export const HOVER_M = 20
/** 7.2: the descent engine lights this long after the backshell separation (clear of it), s. */
export const LIGHT_AFTER_SEP_S = 0.5

/** A lander flight as flown, for the Debrief (SI; mission times in s, null when it did not happen). */
export interface LanderFlown {
  kind: LanderKind
  body: LanderBody
  choiceKey: LanderChoiceKey
  choice: number
  landed: boolean
  touchdown: { vertical: number; horizontal: number; tiltDeg: number } | null
  limits: { vertical: number; horizontal: number; tiltDeg: number }
  /** Descent (or ascent) propellant burned and left, kg. */
  fuelUsedKg: number
  fuelLeftKg: number
  dvSpent: number
  /** 7.1: touchdown point to the site, m. */
  missM: number | null
  /** Times: engine lit, canopy, shield, backshell, touchdown (mission s). */
  litMet: number | null
  chuteMet: number | null
  shieldMet: number | null
  sepMet: number | null
  downMet: number | null
  /** Speed at the backshell separation (on the parachute), m/s; speed at impact, m/s. */
  sepSpeed: number | null
  impactSpeed: number | null
  peakG: number
  peakHeatKW: number
  /** 7.3: battery used at the end, % of its life. */
  batteryPct: number | null
  /** 7.4: the insertion orbit and the meeting. */
  insertion: { periKm: number; apoKm: number } | null
  rangeM: number | null
  relSpeed: number | null
  closestM: number | null
}

export interface LanderVerdict {
  outcome: 'success' | 'fail'
  reason: FailReason | null
}

/**
 * The flight computer for a lander level. The session calls beforeStep /
 * afterStep each fixed step (afterCoast after a rails or float jump) and
 * asks it for warp limits, the next event and the verdict.
 */
export class LanderFlight {
  readonly spec: LanderSpecData
  readonly goal: LanderGoal
  readonly sim: Simulation
  readonly choice: number
  readonly site0: Vec3
  phase: LanderPhase
  private readonly fuel0: number
  private readonly m0: number
  private T = 0
  private litT: number | null = null
  private chuteT: number | null = null
  private shieldT: number | null = null
  private sepT: number | null = null
  private downT: number | null = null
  private sepSpeed: number | null = null
  private impactSpeed: number | null = null
  private insertion: { periKm: number; apoKm: number } | null = null
  private insertT: number | null = null
  private tArrive = 0
  private mccDone = false
  private burnLeft = 0
  private burnDir: Vec3 = [0, 0, 0]
  private closest = Infinity
  private burning = false

  constructor(spec: LanderSpecData, goal: LanderGoal, sim: Simulation, plan: LanderChoice = {}) {
    this.spec = spec
    this.goal = goal
    this.sim = sim
    this.choice = landerChoiceValue(spec, plan)
    this.site0 = siteStart(spec.body)
    const st = landerStartState(spec)
    if (st) {
      sim.startLander(st.r, st.v)
      // Titan: the player's descent canopy.
      if (spec.choice.key === 'chuteM') {
        const l = sim.state.lander!
        l.canopyD[l.canopyD.length - 1] = this.choice
      }
    } else {
      sim.startLanderOnSurface()
    }
    const o = orbiterStart(spec)
    if (o) sim.startTarget(o.r, o.v)
    this.phase = spec.start.type === 'orbit' ? 'coast' : spec.start.type === 'entry' ? 'entry' : 'wait'
    this.fuel0 = this.activeFuel()
    this.m0 = sim.mass()
    // 7.2: stepped flight from just above the separation height (the float stops there).
    if (spec.choice.key === 'sepM') sim.setLanderFloatFloor(this.choice + 300)
  }

  /** Propellant of the stage the level flies on (descent stage, or the ascent stage), kg. */
  private activeFuel(): number {
    const s = this.sim.state
    return this.spec.start.type === 'surface' ? s.stages.sat.fuel : s.stages.kick.fuel
  }

  private activeCapacity(): number {
    const id = this.spec.start.type === 'surface' ? 'sat' : 'kick'
    return this.sim.stageSpec(id)?.fuelMass ?? 0
  }

  get site(): Vec3 {
    return siteAt(this.site0, this.sim.env.rotationRate, this.sim.state.t)
  }

  /** Ground range from the point under the craft to the site, m. */
  rangeToSite(): number {
    return groundRange(this.sim.state.r, this.site, this.sim.radius)
  }

  /** 7.4: position and velocity of the orbiter relative to the craft (orbiter − craft), m and m/s. */
  relative(): { r: Vec3; v: Vec3 } | null {
    const t = this.sim.state.target
    if (!t) return null
    const s = this.sim.state
    return { r: sub3(t.r, s.r), v: sub3(t.v, s.v) }
  }

  // -- each step -------------------------------------------------------------

  beforeStep(dt: number) {
    const sim = this.sim
    const s = sim.state
    if (s.crashed || s.lander?.landed || this.phase === 'down' || this.phase === 'lost') return
    s.guided = true
    switch (this.spec.kind) {
      case 'heron':
        if (this.spec.start.type === 'surface') this.flyAscent(dt)
        else this.flyDescent(dt)
        break
      case 'kite':
        this.flyEdl()
        break
      case 'lantern':
        this.flyProbe()
        break
    }
  }

  afterStep() {
    const s = this.sim.state
    const l = s.lander
    if (!l) return
    if (l.landed && this.downT === null) {
      this.downT = s.t
      this.phase = 'down'
    }
    if (s.crashed && this.phase !== 'lost') {
      this.phase = 'lost'
      const ev = [...s.events].reverse().find((e) => e.type === 'crash')
      this.impactSpeed = ev?.impactSpeed ?? (l.touchdown ? Math.hypot(l.touchdown.vertical, l.touchdown.horizontal) : null)
    }
    const rel = this.relative()
    if (rel && this.insertT !== null) this.closest = Math.min(this.closest, len3(rel.r))
  }

  afterCoast() {
    this.afterStep()
  }

  // -- 7.1 powered descent --------------------------------------------------

  private flyDescent(dt: number) {
    const sim = this.sim
    const s = sim.state
    const up = normalize3(s.r)
    const mu = sim.env.mu
    const w = sim.env.rotationRate
    if (this.phase === 'coast') {
      const vr = sim.relativeVelocity()
      // Engine first: turned retrograde (over the ground), ready for the braking burn.
      sim.setLanderAim([-vr[0], -vr[1], -vr[2]])
      sim.setThrottle(0)
      const range = this.rangeToSite()
      const closing = dot3(sub3(this.site, s.r), vr) > 0
      if (closing && range <= this.choice * 1000) {
        this.T = brakingTime(range, len3(reject3(vr, up)))
        this.phase = 'braking'
        sim.setThrottle(1)
        sim.stage()
        this.litT = s.t
      }
      return
    }
    if (this.phase === 'braking') {
      const g = lowGate(this.site0, w, s.t + this.T)
      const c = toCommand(explicitAccel(s.r, s.v, g.r, g.v, this.T, mu), up, maxAccel(sim))
      sim.setThrottle(Math.max(0.1, c.throttle))
      sim.setLanderAim(c.aim)
      this.T -= dt
      if (this.T < BRAKE_HANDOVER_S) this.phase = 'terminal'
      return
    }
    if (this.phase === 'terminal') this.flyTerminal(this.site)
  }

  private flyTerminal(site: Vec3 | null) {
    const sim = this.sim
    const c = toCommand(terminalAccel(sim, site), normalize3(sim.state.r), maxAccel(sim))
    sim.setThrottle(Math.max(0.1, c.throttle))
    sim.setLanderAim(c.aim)
  }

  // -- 7.2 Mars EDL ------------------------------------------------------------

  /** Canopy, shield and backshell in order on the computer's own triggers; the Space key may run ahead of them. */
  private flyEdl() {
    const sim = this.sim
    const s = sim.state
    const l = s.lander!
    this.trackShell()
    if (l.canopies[0]!.phase === 'stowed' && l.shield) {
      if (this.chuteWindow()) sim.deployCanopy()
      return
    }
    if (l.shield) {
      if (this.chuteT !== null && s.t - this.chuteT >= (this.spec.shieldAfterS ?? 20)) sim.jettisonShield()
      return
    }
    if (l.backshell) {
      this.phase = 'parachute'
      if (this.choice > 0 && sim.altitude <= this.choice) sim.separateBackshell()
      return
    }
    // Clear of the backshell: light, then fly the powered landing.
    if (this.sepT === null) this.sepT = s.t
    this.phase = 'powered'
    if (!s.stages.kick.ignited) {
      if (s.t - this.sepT >= LIGHT_AFTER_SEP_S) {
        sim.setLanderAim(normalize3(s.r))
        sim.setThrottle(1)
        sim.stage()
        this.litT = s.t
      }
      return
    }
    const up = normalize3(s.r)
    const acc = sim.altitude > HOVER_M + 2 ? suicideAccel(sim, HOVER_M) : terminalAccel(sim, null)
    const c = toCommand(acc, up, maxAccel(sim))
    sim.setThrottle(Math.max(0.1, c.throttle))
    sim.setLanderAim(c.aim)
  }

  /** The first canopy's window: under the level's Mach and q (or subsonic whatever the q). */
  private chuteWindow(): boolean {
    const l = this.sim.state.lander!
    const m = this.spec.chuteMach ?? 2
    const q = this.spec.chuteQ ?? 800
    return l.mach > 0 && ((l.mach < m && l.q < q) || l.mach < 0.8) && this.sim.altitude < this.sim.airTop
  }

  /** Note when each part of the shell went (by the computer or the Space key). */
  private trackShell() {
    const s = this.sim.state
    const l = s.lander!
    if (this.chuteT === null && l.canopies[0] && l.canopies[0].phase !== 'stowed') this.chuteT = s.t
    if (this.shieldT === null && !l.shield && LANDERS[l.kind].aeroshell) this.shieldT = s.t
    if (this.sepT === null && !l.backshell && this.spec.kind === 'kite') {
      this.sepT = s.t
      this.sepSpeed = len3(this.sim.relativeVelocity())
    }
  }

  // -- 7.3 Titan probe --------------------------------------------------------

  private flyProbe() {
    const sim = this.sim
    const s = sim.state
    const l = s.lander!
    this.trackShell()
    if (l.canopies[0]!.phase === 'stowed') {
      if (this.chuteWindow()) sim.deployCanopy()
      return
    }
    this.phase = 'parachute'
    if (l.shield) {
      if (this.chuteT !== null && s.t - this.chuteT >= (this.spec.shieldAfterS ?? 30)) sim.jettisonShield()
      return
    }
    const last = l.canopies[l.canopies.length - 1]!
    if (last.phase === 'stowed' && this.chuteT !== null && s.t - this.chuteT >= (this.spec.swapAfterS ?? 900)) sim.deployCanopy()
    if (last.phase === 'open') this.phase = 'float'
  }

  /** 7.3: share of the battery used so far, %. */
  batteryPct(): number | null {
    const b = this.spec.batteryMin
    if (!b) return null
    const t = this.downT ?? this.sim.state.t
    return (t / (b * 60)) * 100
  }

  // -- 7.4 ascent and rendezvous ------------------------------------------------

  private flyAscent(dt: number) {
    const sim = this.sim
    const s = sim.state
    const mu = sim.env.mu
    if (this.phase === 'wait') {
      sim.setThrottle(0)
      if (s.t >= this.choice) {
        this.phase = 'ascent'
        sim.setThrottle(1)
        sim.stage()
        this.litT = s.t
      }
      return
    }
    const tgt = this.spec.target!
    const ra = sim.radius + tgt.altitudeKm * 1000
    if (this.phase === 'ascent') {
      const east = normalize3(cross3([0, 0, 1], s.r))
      const rp = sim.radius + ASCENT_BURNOUT_M
      const vp = Math.sqrt((2 * mu * ra) / (rp * (rp + ra)))
      sim.setLanderAim(ascentAim(sim, { riseM: ASCENT_RISE_M, burnoutM: ASCENT_BURNOUT_M, vTarget: vp, east }))
      const el = sim.elements()
      if (el.e < 1 && el.ra >= ra && sim.altitude > ASCENT_BURNOUT_M * 0.5) {
        sim.setThrottle(0)
        this.insertion = { periKm: el.peAlt / 1000, apoKm: el.apAlt / 1000 }
        this.insertT = s.t
        this.phase = 'orbit'
        sim.mark('insertion')
      }
      return
    }
    if (this.phase === 'orbit') {
      sim.setThrottle(0)
      if (this.insertT !== null && s.t >= this.insertT + TPI_AFTER_S && !this.tArrive) {
        this.tArrive = s.t + TPI_TOF_S
        this.planIntercept()
      } else if (this.tArrive && !this.mccDone && s.t >= this.tArrive - MCC_BEFORE_S) {
        this.mccDone = true
        this.planIntercept()
      } else if (this.tArrive && this.closingBrakeDue()) {
        this.phase = 'braking-rv'
      }
      return
    }
    if (this.phase === 'intercept') {
      this.burnStep(dt)
      if (this.burnLeft <= 0) this.phase = 'orbit'
      return
    }
    if (this.phase === 'braking-rv' || this.phase === 'hold') {
      const rel = this.relative()!
      const range = len3(rel.r)
      // The craft's velocity relative to the orbiter, and the approach it should fly: straight in, slowing with the range.
      const u = scale3(rel.v, -1)
      const final = range < APPROACH_STOP_M
      const vDes = final ? vec3() : scale3(normalize3(rel.r), Math.min(APPROACH_MAX, Math.max(APPROACH_MIN, range / APPROACH_TAU_S)))
      const err = sub3(vDes, u)
      const e = len3(err)
      const a = maxAccel(sim)
      const step = a * dt
      if (this.burning ? e < step * 0.5 : e < (final ? APPROACH_DEADBAND_FINAL : APPROACH_DEADBAND)) {
        this.burning = false
        sim.setThrottle(0)
        if (final) this.phase = 'hold'
        return
      }
      sim.setLanderAim(err)
      const aligned = dot3(sim.axis(), normalize3(err)) > Math.cos(3 * DEG)
      this.burning = aligned
      sim.setThrottle(aligned ? 1 : 0)
      return
    }
  }

  /** Lambert from here to where the orbiter will be at tArrive: the burn to fly it. */
  private planIntercept() {
    const sim = this.sim
    const s = sim.state
    const tgt = s.target
    if (!tgt) return
    const tof = this.tArrive - s.t
    if (tof < 60) return
    const r2: Vec3 = vec3()
    const v2: Vec3 = vec3()
    propagateKepler(tgt.r, tgt.v, tof, sim.env.mu, r2, v2)
    const sol = lambertUV(s.r, r2, tof, sim.env.mu)
    if (!sol) return
    const dv = sub3(sol.v1, s.v)
    this.burnLeft = len3(dv)
    this.burnDir = normalize3(dv)
    if (this.burnLeft > 0.05) this.phase = 'intercept'
  }

  /** Fly a planned burn: turn to it, then full thrust until its Δv is delivered. */
  private burnStep(dt: number) {
    const sim = this.sim
    sim.setLanderAim(this.burnDir)
    const aligned = dot3(sim.axis(), this.burnDir) > Math.cos(3 * DEG)
    const a = maxAccel(sim)
    if (!aligned || a <= 0) {
      sim.setThrottle(0)
      return
    }
    // The last step burns only part of a step's worth (the sim cuts off at the step's end).
    if (this.burnLeft < a * dt * 0.5) {
      this.burnLeft = 0
      sim.setThrottle(0)
      return
    }
    sim.setThrottle(1)
    this.burnLeft -= a * dt
  }

  /** Close in and the braking burn is due: range at the closing speed down to the stopping distance (plus margin). */
  private closingBrakeDue(): boolean {
    const rel = this.relative()
    if (!rel) return false
    const range = len3(rel.r)
    const closing = -dot3(rel.r, rel.v) / Math.max(1, range)
    if (closing <= 0) return this.sim.state.t >= this.tArrive
    const a = maxAccel(this.sim)
    // Turning to the burn takes time at the slew rate: start a little early.
    const vRel = len3(rel.v)
    return range <= (vRel * vRel) / (2 * Math.max(0.1, a)) + vRel * 2
  }

  // -- the session's questions -------------------------------------------------

  /** Warp now: stepped and finely watched while the computer flies a burn or the craft is low; the sim's limit otherwise. */
  maxWarp(w: number): number {
    const s = this.sim.state
    if (this.phase === 'braking' || this.phase === 'terminal' || this.phase === 'powered' || this.phase === 'ascent' || this.phase === 'intercept' || this.phase === 'braking-rv') return Math.min(w, MAX_WARP_VACUUM)
    if (this.phase === 'orbit' && this.tArrive && this.tArrive - s.t < 300) return Math.min(w, MAX_WARP_VACUUM)
    return w
  }

  /** Next time the computer acts (warp stops before it): PDI, liftoff, the intercept burns. */
  nextEvent(): number {
    const sim = this.sim
    const s = sim.state
    if (this.phase === 'coast') {
      const vr = sim.relativeVelocity()
      const vh = len3(reject3(vr, normalize3(s.r)))
      const rate = (vh * sim.radius) / len3(s.r)
      const left = this.rangeToSite() - this.choice * 1000
      return s.t + Math.max(0, left) / Math.max(1, rate)
    }
    if (this.phase === 'wait') return this.choice
    // 7.3: the swap to the descent canopy.
    const l = s.lander
    if (this.spec.kind === 'lantern' && l && this.chuteT !== null && l.canopies[l.canopies.length - 1]!.phase === 'stowed') return this.chuteT + (this.spec.swapAfterS ?? 900)
    if (this.phase === 'orbit') {
      if (this.insertT !== null && !this.tArrive) return this.insertT + TPI_AFTER_S
      if (this.tArrive && !this.mccDone) return this.tArrive - MCC_BEFORE_S
      if (this.tArrive) return this.tArrive - 120
    }
    return Infinity
  }

  /** The outcome once there is one, judged on the sim's numbers. */
  verdict(): LanderVerdict | null {
    const sim = this.sim
    const s = sim.state
    const l = s.lander
    if (!l) return null
    const g = this.goal
    if (g.type === 'touchdown') {
      if (s.crashed) return { outcome: 'fail', reason: this.crashReason() }
      const bat = this.batteryPct()
      if (!l.landed) return bat !== null && bat >= 100 ? { outcome: 'fail', reason: 'battery' } : null
      if (g.siteKm !== undefined && this.rangeToSite() > g.siteKm * 1000) return { outcome: 'fail', reason: 'off-site' }
      return { outcome: 'success', reason: null }
    }
    // Ascent.
    if (s.crashed) return { outcome: 'fail', reason: 'impact' }
    const rel = this.relative()
    if (rel && this.phase === 'hold' && !this.burning && len3(rel.r) <= g.rangeM && len3(rel.v) <= g.speedMs) return { outcome: 'success', reason: null }
    if (s.t > g.withinMin * 60) return { outcome: 'fail', reason: 'rv-time' }
    if (s.stages.sat.fuel <= 0 && !sim.isBurning('sat')) {
      if (this.insertT === null) return { outcome: 'fail', reason: 'no-orbit' }
      return { outcome: 'fail', reason: 'fuel' }
    }
    return null
  }

  /** Why the craft hit: dry tanks, no landing burn at all (the parachute alone), lit too low, or over the legs' limits. */
  private crashReason(): FailReason {
    const s = this.sim.state
    const l = s.lander!
    const hasEngine = LANDERS[l.kind].descent !== null
    if (hasEngine && this.litT !== null && s.stages.kick.fuel <= 0) return 'fuel'
    if (hasEngine && this.litT === null) return this.spec.kind === 'kite' ? 'parachute-only' : 'no-burn'
    const td = l.touchdown
    const lim = LANDERS[l.kind].touchdown
    if (td && td.vertical <= lim.vertical && (td.horizontal > lim.horizontal || td.tiltDeg > lim.tilt / DEG)) return 'tipped'
    if (hasEngine && this.spec.kind === 'heron') return 'late-pdi'
    if (hasEngine) return 'late-burn'
    return 'hard-touchdown'
  }

  /** What the Debrief shows. */
  flown(): LanderFlown {
    const sim = this.sim
    const s = sim.state
    const l = s.lander!
    const lim = LANDERS[l.kind].touchdown
    const fuelLeft = this.activeFuel()
    const used = this.fuel0 - fuelLeft
    const spec = sim.stageSpec(this.spec.start.type === 'surface' ? 'sat' : 'kick')
    const ve = spec ? spec.thrustVac / spec.mdot : 0
    const rel = this.relative()
    return {
      kind: l.kind,
      body: this.spec.body,
      choiceKey: this.spec.choice.key,
      choice: this.choice,
      landed: l.landed,
      touchdown: l.touchdown ? { ...l.touchdown } : null,
      limits: { vertical: lim.vertical, horizontal: lim.horizontal, tiltDeg: lim.tilt / DEG },
      fuelUsedKg: used,
      fuelLeftKg: fuelLeft,
      dvSpent: used > 0 ? ve * Math.log(this.m0 / Math.max(1, this.m0 - used)) : 0,
      missM: this.spec.start.type === 'orbit' && l.landed ? this.rangeToSite() : null,
      litMet: this.litT,
      chuteMet: this.chuteT,
      shieldMet: this.shieldT,
      sepMet: this.spec.kind === 'kite' ? this.sepT : null,
      downMet: this.downT,
      sepSpeed: this.sepSpeed,
      impactSpeed: this.impactSpeed,
      peakG: l.peakG,
      peakHeatKW: l.peakHeatFlux / 1000,
      batteryPct: this.batteryPct(),
      insertion: this.insertion,
      rangeM: rel ? len3(rel.r) : null,
      relSpeed: rel ? len3(rel.v) : null,
      closestM: Number.isFinite(this.closest) ? this.closest : null,
    }
  }

  /** Propellant capacity loaded at the start, kg. */
  get fuelLoaded(): number {
    return this.fuel0
  }

  /** Share of the loaded propellant left, 0..1. */
  fuelShare(): number {
    return this.fuel0 > 0 ? this.activeFuel() / this.fuel0 : 0
  }

  /** Hover throttle now: m·g / T_max (the share of full thrust that holds the craft still), 0..∞. */
  hoverThrottle(): number {
    const sim = this.sim
    const r = len3(sim.state.r)
    const g = sim.env.mu / (r * r)
    const a = maxAccel(sim)
    return a > 0 ? g / a : NaN
  }

  /** Capacity of the active tank, kg (for the gauges). */
  get capacity(): number {
    return this.activeCapacity()
  }

  /** Never releases: the plan is the player's, the flying is the computer's. */
  release(): boolean {
    return false
  }

  /** Goal criteria now (for the Mission card and the result). */
  check(): GoalCheck {
    const s = this.sim.state
    const l = s.lander
    const g = this.goal
    if (g.type === 'touchdown') {
      const landed = l?.landed === true
      const site = g.siteKm === undefined ? undefined : landed && this.rangeToSite() <= g.siteKm * 1000
      const met = landed && site !== false
      return { landed, ...(site !== undefined && { target: site }), met }
    }
    const rel = this.relativeNumbers()
    const range = rel !== null && rel.range <= g.rangeM
    const relSpeed = rel !== null && rel.speed <= g.speedMs
    return { range, relSpeed, met: range && relSpeed && this.phase === 'hold' }
  }

  /** What the ★★ / ★★★ tests read (merged into the session's precision input). */
  precisionInput(): Pick<PrecisionInput, 'landing' | 'rendezvous' | 'lander'> {
    const f = this.flown()
    const td = f.touchdown
    return {
      landing: { missM: f.landed ? f.missM : null, landingFuelKg: f.landed ? f.fuelUsedKg : null, touchdownMs: f.landed && td ? td.vertical : null },
      rendezvous: this.goal.type === 'ascent' && f.rangeM !== null ? { rangeM: f.rangeM, fuelKg: f.fuelUsedKg, lateralM: null } : null,
      lander: {
        batteryPct: f.landed ? f.batteryPct : null,
        propellantKg: f.landed || (this.goal.type === 'ascent' && this.phase === 'hold') ? f.fuelUsedKg : null,
      },
    }
  }

  /** What Space does: on an entry, the shell and canopies ahead of the computer; otherwise nothing (it flies the plan). */
  nextStage(): { label: string; enabled: boolean } {
    const sim = this.sim
    const s = sim.state
    const l = s.lander
    if (!l || s.crashed) return { label: 'Flight over', enabled: false }
    if (l.landed) return { label: 'on the surface', enabled: false }
    const shell = LANDERS[l.kind].aeroshell
    const inAir = sim.altitude < sim.airTop
    if (shell) {
      const i = l.canopies.findIndex((c) => c.phase === 'stowed')
      const name = i >= 0 ? LANDERS[l.kind].canopies[i]!.name.toLowerCase() : ''
      if (i === 0) return { label: `open ${name}`, enabled: inAir }
      if (l.shield) return { label: 'drop heat shield', enabled: true }
      if (i > 0) return { label: `open ${name}`, enabled: inAir }
      if (l.backshell) return { label: 'separate backshell', enabled: true }
    }
    return { label: 'computer flying', enabled: false }
  }

  /** Craft velocity over the ground, split: vertical (up +), horizontal, m/s. */
  groundSpeeds(): { vz: number; vh: number } {
    const vr = this.sim.relativeVelocity()
    const up = normalize3(this.sim.state.r)
    return { vz: dot3(vr, up), vh: len3(reject3(vr, up)) }
  }

  /** Orbiter relative motion in a short form (range, speed, closing rate), or null. */
  relativeNumbers(): { range: number; speed: number; closing: number } | null {
    const rel = this.relative()
    if (!rel) return null
    const range = len3(rel.r)
    return { range, speed: len3(rel.v), closing: -dot3(rel.r, rel.v) / Math.max(1, range) }
  }

  /** The point under the craft, scaled to the surface (for the scene), m. */
  subPoint(out: Vec3 = vec3()): Vec3 {
    const s = this.sim.state
    return scale3(normalize3(s.r, out), this.sim.radius, out)
  }
}
