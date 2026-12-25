/**
 * Act XI · Strange Worlds (38–42): flights from and about the bodies of
 * sim/strangeWorlds.ts. Each level flies the real sim about its body; this
 * file is the flight computer for each world, its goal and its verdict, and
 * the numbers the HUD and the Design view read (all from the sim state or
 * from the body's μ, R and spin).
 *
 *  - 38 Pebble: a 500 m rubble pile; escape speed 26 cm/s. With RCS quads
 *    (delivery 'rcs') the flight computer lifts the stack on its translation
 *    thrusters, coasts up, and rounds the orbit off at the top, a few cm/s at
 *    a time. On the main engines ('direct') it can only light Stage 1 for its
 *    shortest burn, a second, which is metres per second: escaped.
 *  - 39–41 (Spinner, Lead Moon, Soup): a pad launch with heavy.ts's law. Up
 *    to 40 m/s, a pitch kick toward the chosen heading, a gravity turn along
 *    the air-relative velocity, then Stage 2 holds the vertical speed toward
 *    zero (a_T sin p = μ/r² − v_t²/r − v_r/τ) and cuts off once the
 *    periapsis clears the goal. Any liquid stage cuts the moment the orbit is
 *    reached (on Spinner, Stage 1 alone gets there going east). On Soup the
 *    liquid engines throttle back to hold the dynamic pressure under a cap;
 *    solids burn flat out.
 *  - 42 Tether: in a 100 km parking orbit about a moon of Jupiter. A Hohmann
 *    raise to the chosen height: the delivery stage burns prograde until the
 *    apoapsis is there and (a tug, restartable) rounds it off at apoapsis; a
 *    solid kick motor burns everything it carries in one go. Then three days
 *    under Jupiter's pull (a third-body term on the adaptive coast): past the
 *    Hill sphere r_H = a (m/3M)^⅓ it is Jupiter's, not Tether's.
 */
import { BODIES, bodyState, type BodyId } from '@/sim/bodies'
import { thirdBodyAcceleration } from '@/sim/cr3bp'
import { RCS_AXIS_FORCE } from '@/sim/rcs'
import { Q_ALPHA_LIMIT, type Simulation } from '@/sim/simulation'
import { escapeSpeed, hillRadius, PROGRADE_STABLE_FRACTION, STRANGE_WORLDS, type StrangeBodyId } from '@/sim/strangeWorlds'
import { PerturbedCoast } from '@/sim/threeBodyCoast'
import { cross3, dot3, len3, normalize3, quatRotateInv, type Vec3 } from '@/sim/vec3'
import { G0 } from '@/sim/constants'
import { stateFromElements } from '@/sim/orbit'
import { deliveryOf } from './buildSpec'
import { buildVehicle, type StageSpec, type VehicleConfig } from '@/sim/vehicle'
import { ispAt } from '@/sim/atmosphere'

/** The flight's goal: a closed orbit about the level's body, inside these limits. */
export interface StrangeGoal {
  type: 'strange'
  /** Periapsis floor, km above the surface (Pebble: 0.05, fifty metres). */
  periapsisMinKm: number
  /** Apoapsis ceiling, km (absent: none). */
  apoapsisMaxKm?: number
  /** 41: the drag loss may not pass this, km/s. */
  dragMaxKmS?: number
  /** 38: the height the RCS flight computer rounds the orbit off at, km. */
  aimAltKm?: number
  /** Ascent: the pitch kick, deg, and Stage 2's pitch cap (sin) on the vertical-speed hold. */
  kickDeg?: number
  pitchMaxSin?: number
  /** 41: the dynamic-pressure cap the liquid engines throttle back to, kPa. */
  maxQkPa?: number
  /** 42: the parking orbit the flight starts in (circular, km up), the hold under Jupiter's pull (days). */
  startAltKm?: number
  holdDays?: number
  /** The plan the player picks: the launch heading (39), the kick (41), the target height (42). */
  plan?: {
    heading?: boolean
    kickDeg?: { min: number; max: number; default: number }
    altKm?: { min: number; max: number; default: number }
  }
  /** ★★★ on payload mass (39): the payload must be at least this, kg. */
  payloadMinKg?: number
  /** ★★★ on Stage 2 propellant left in orbit (40), kg. */
  s2MinKg?: number
}

export function isStrangeGoal(g: { type: string }): g is StrangeGoal {
  return g.type === 'strange'
}

/** The flight-plan choices of Act XI (the Design view's planner). */
export interface StrangeChoice {
  /** 39: launch toward the spin (east) or against it (west). */
  strangeHeading?: 'east' | 'west'
  /** 41: the pitch kick, deg. */
  strangeKickDeg?: number
  /** 42: the circular height to raise the orbit to, km. */
  strangeAltKm?: number
}

export type StrangeFail = 'escaped'

/** What the flight computer flies on this level. */
export type StrangeMode = 'rcs' | 'burst' | 'ascent' | 'transfer'

/** Seconds on the pad with the engines lit and no climb before it counts as no liftoff (heavy.ts). */
const NO_LIFTOFF_S = 4
/** Air-relative speed the pitch kick starts at, m/s, or sooner where the air is thick: at this dynamic pressure, Pa (Soup). */
const KICK_SPEED = 40
const KICK_Q = 1000
/** In the air the flight computer keeps q·α under this share of the airframe's limit. */
const Q_ALPHA_SHARE = 0.5
/** The engines stop for the coast to apoapsis only below this dynamic pressure, Pa. */
const COAST_Q = 500
/** Least throttle while holding the apoapsis in thick air. */
const HOLD_THROTTLE_MIN = 0.01
/** Dynamic pressure, Pa, at which that least throttle has risen to Q_THROTTLE_MIN. */
const HOLD_FULL_Q = 20_000
/** Stage 2's vertical-speed hold, s (heavy.ts). */
const HOLD_TAU = 40
/**
 * 38, on the main engines: the shortest burn Stage 1 can make, s. A big
 * pump-fed engine's start and shutdown transients alone take about this
 * long; it cannot give a few centimetres per second.
 */
export const MIN_MAIN_BURN_S = 1
/** 38: the RCS velocity loop's time constant, s, and where it calls a target met, m/s. */
const RCS_TAU = 4
const RCS_DEADBAND = 2e-4
/** 42: mission time of the first burn, s. */
const TRANSFER_BURN_AT = 120
/** Throttle floor of the liquid engines under the q cap (41). */
const Q_THROTTLE_MIN = 0.35

export interface StrangeNumbers {
  world: StrangeBodyId
  name: string
  radius: number
  mu: number
  /** Surface gravity μ/R², m/s², and the spin's ω²R at the equator, m/s². */
  g: number
  spinAccel: number
  /** Ground speed at the equator, m/s, and the day, h. */
  spinMs: number
  dayH: number
  /** Escape speed and circular speed at the surface, m/s. */
  vEsc: number
  vCirc: number
  /** Surface air density, kg/m³, and pressure, Pa (null: none). */
  air: { rho0: number; p0: number; scaleHeight: number; top: number } | null
  /** Tether: the Hill radius and the prograde stability edge (0.49 r_H), m from its centre; Infinity elsewhere. */
  hill: number
  stableR: number
}

export function strangeNumbers(body: BodyId): StrangeNumbers {
  const b = BODIES[body]
  const w = STRANGE_WORLDS[body as StrangeBodyId]
  const g = b.mu / (b.radius * b.radius)
  const hill = w?.parent ? hillRadius(w.orbitA, b.mu, BODIES[w.parent].mu) : Infinity
  return {
    world: body as StrangeBodyId,
    name: b.name,
    radius: b.radius,
    mu: b.mu,
    g,
    spinAccel: b.rotationRate * b.rotationRate * b.radius,
    spinMs: Math.abs(b.rotationRate) * b.radius,
    dayH: b.rotationRate !== 0 ? (2 * Math.PI) / Math.abs(b.rotationRate) / 3600 : Infinity,
    vEsc: escapeSpeed(b.mu, b.radius),
    vCirc: Math.sqrt(b.mu / b.radius),
    air: b.atmosphere && w?.air ? { rho0: w.air.rho0, p0: w.air.p0, scaleHeight: w.air.scaleHeight, top: w.air.top } : null,
    hill,
    stableR: PROGRADE_STABLE_FRACTION * hill,
  }
}

interface LevelLike {
  id: string
  body?: BodyId
  goal: { type: string }
  build?: unknown
}

/** The heading, kick and target height a level flies: the player's, kept inside the level's ranges. */
export function strangePlan(goal: StrangeGoal, plan: StrangeChoice = {}) {
  const k = goal.plan?.kickDeg
  const a = goal.plan?.altKm
  const clamp = (x: number | undefined, r: { min: number; max: number; default: number }) => Math.min(r.max, Math.max(r.min, x !== undefined && Number.isFinite(x) ? x : r.default))
  return {
    west: goal.plan?.heading === true && plan.strangeHeading === 'west',
    kickDeg: k ? clamp(plan.strangeKickDeg, k) : (goal.kickDeg ?? 5),
    altKm: a ? clamp(plan.strangeAltKm, a) : null,
  }
}

/** What the flight computer flies for this level and build. */
export function strangeMode(level: LevelLike, config: VehicleConfig): StrangeMode {
  const g = level.goal as StrangeGoal
  if (g.startAltKm !== undefined) return 'transfer'
  if (level.body === 'pebble') return config.rcs && deliveryOf(config) === 'rcs' ? 'rcs' : 'burst'
  return 'ascent'
}

/** The sim options a level sets: Pebble flies the stack as an extended body. */
export function strangeSimOptions(level: { body?: BodyId; goal: { type: string } }): { extendedGravity?: boolean } {
  return isStrangeGoal(level.goal) && level.body === 'pebble' ? { extendedGravity: true } : {}
}

/** What the debrief reads. */
export interface StrangeFlown {
  mode: StrangeMode
  world: StrangeBodyId
  liftoff: boolean
  maxAltitude: number
  peAlt: number
  apAlt: number
  e: number
  /** Speed now, escape speed and circular speed at the radius now, m/s. */
  speed: number
  vEsc: number
  vCirc: number
  /** Highest specific orbital energy reached, J/kg (> 0: unbound). */
  maxEnergy: number
  /** Δv the engines gave, m/s (the rocket equation on the propellant burned, RCS included). */
  dvSpent: number
  rcsKg: number
  s2Left: number
  losses: { gravity: number; drag: number; steering: number }
  /** Liftoff thrust-to-weight at the local gravity less the spin (vacuum thrust on airless worlds). */
  twr: number
  /** 42: the farthest from Tether's centre, m, the Hill radius, and the days held. */
  maxR: number
  hill: number
  heldDays: number
  /** 42: the delivery stage was a solid kick motor (one burn), not the restartable tug. */
  solidKick: boolean
  payloadKg: number
  west: boolean
  kickDeg: number
  altKm: number | null
  /** Ground speed of the pad from the spin, m/s. */
  spinMs: number
}

/**
 * The flight: guidance on the real sim, the goal and the verdict, behind the
 * face the session calls for Acts VIII and X (extFlight.ts).
 */
export class StrangeFlight {
  readonly mode: StrangeMode
  readonly numbers: StrangeNumbers
  readonly plan: ReturnType<typeof strangePlan>
  private phase: 'pad' | 'lift' | 'climb' | 'circ' | 'burst' | 'ascent' | 'coast' | 'wait' | 'burn1' | 'coast1' | 'burn2' | 'hold' | 'done' = 'pad'
  private ignitedAt: number | null = null
  private kicked = false
  private ascent: 'climb' | 'coast' | 'circ' = 'climb'
  private holdThr = 1
  private lastT: number | null = null
  private cut = false
  private maxAlt = 0
  private maxR = 0
  private maxEnergy = -Infinity
  private holdT0: number | null = null
  /** Sim time of the verdict: the hold clock stops there while the player keeps watching. */
  private verdictT: number | null = null
  private rcsStart = 0
  private result: { outcome: 'success' | 'fail'; reason: StrangeFail | 'no-liftoff' | 'fuel' | 'losses' | 'impact' | 'wrong-orbit' | null } | null = null
  private readonly twr: number
  private readonly payloadKg: number
  private readonly rT: number

  constructor(readonly goal: StrangeGoal, readonly sim: Simulation, readonly level: LevelLike, config: VehicleConfig, choice: StrangeChoice = {}) {
    this.mode = strangeMode(level, config)
    this.numbers = strangeNumbers(sim.state.body)
    this.plan = strangePlan(goal, choice)
    const spec = buildVehicle(config)
    this.payloadKg = spec.payloadMass
    const R = this.numbers.radius
    this.rT = R + (this.plan.altKm ?? goal.aimAltKm ?? goal.periapsisMinKm) * 1000
    const m0 = sim.mass()
    // Liftoff thrust at the pad's air pressure (vacuum on airless worlds; on Soup, 3 bar, a vacuum bell gives none).
    const air = BODIES[sim.state.body].atmosphere
    const pr = air ? air.pressureRatio(0) : 0
    const sl = (st: StageSpec | null) => (st && st.fuelMass > 0 ? st.mdot * G0 * ispAt(st.engine.ispSl, st.engine.ispVac, pr) : 0)
    const thrust = sl(spec.boosters) + sl(spec.s1)
    this.twr = thrust / (m0 * Math.max(1e-12, this.numbers.g - this.numbers.spinAccel))
    this.rcsStart = sim.state.stages.sat.fuel
    if (this.mode === 'transfer') {
      // 42: in the parking orbit on the delivery stage, at the ascending node (circular, prograde, equatorial).
      const { r, v } = stateFromElements(R + goal.startAltKm! * 1000, 0, 0, 0, 0, 0, sim.env.mu)
      sim.startInOrbit(r, v, 'kick')
      sim.setThrottle(0)
      this.phase = 'wait'
      this.startTide()
    }
  }

  /** 42: Jupiter's pull on the craft about Tether (a third-body term), stepped and on the adaptive coast. */
  private startTide() {
    const sim = this.sim
    const w = STRANGE_WORLDS[sim.state.body as StrangeBodyId]
    if (!w?.parent) return
    const parent = w.parent
    const muP = BODIES[parent].mu
    const self = sim.state.body
    const rP: Vec3 = [0, 0, 0], a: Vec3 = [0, 0, 0]
    sim.perturbations.push({
      id: 'jupiter-tide',
      accel: (r, _v, t, out) => {
        bodyState(parent, self, t, rP)
        thirdBodyAcceleration(r, rP, muP, a)
        out[0] += a[0]
        out[1] += a[1]
        out[2] += a[2]
      },
    })
    sim.coaster = new PerturbedCoast(sim.env.mu, () => sim.perturbations)
  }

  get startsInOrbit(): boolean {
    return this.mode === 'transfer'
  }

  /** Space on the pad: on Pebble's RCS flight the quads lift it, no engine lights (true: handled here). */
  ignite(): boolean {
    if (this.mode === 'rcs' && this.phase === 'pad') {
      this.phase = 'lift'
      this.ignitedAt = this.sim.state.t
      return true
    }
    // 42: the burns are the flight computer's (on its plan).
    return this.mode === 'transfer'
  }

  /** The dock's Space label, where it is not the usual one (null: the session's). */
  nextStage(): { label: string; enabled: boolean } | null {
    if (this.mode === 'rcs') return this.phase === 'pad' ? { label: 'lift off on the RCS', enabled: true } : { label: 'RCS flying', enabled: false }
    if (this.mode === 'transfer') return { label: this.phase === 'wait' ? 'burn on the plan' : 'flying the plan', enabled: false }
    return null
  }

  private get R() {
    return this.numbers.radius
  }

  beforeStep() {
    if (this.result) return
    const s = this.sim.state
    const st = s.stages
    if (this.ignitedAt === null && (st.s1.ignited || st.boosters.ignited)) this.ignitedAt = s.t
    switch (this.mode) {
      case 'rcs':
        return this.rcsStep()
      case 'burst':
        return this.burstStep()
      case 'ascent':
        return this.ascentStep()
      case 'transfer':
        return this.transferStep()
    }
  }

  // ---------------------------------------------------------------------------
  // 38 Pebble
  // ---------------------------------------------------------------------------

  /** Translation command toward a velocity: Δv / τ per body axis, as a share of each axis's force. */
  private translateToward(dv: Readonly<Vec3>) {
    const sim = this.sim
    const m = sim.mass()
    const b = quatRotateInv(sim.state.q, [dv[0] / RCS_TAU, dv[1] / RCS_TAU, dv[2] / RCS_TAU])
    sim.setTranslation([(b[0] * m) / RCS_AXIS_FORCE[0], (b[1] * m) / RCS_AXIS_FORCE[1], (b[2] * m) / RCS_AXIS_FORCE[2]])
  }

  private rcsStep() {
    const sim = this.sim
    const s = sim.state
    if (this.phase === 'pad' || this.phase === 'done') {
      sim.setTranslation([0, 0, 0])
      return
    }
    const mu = sim.env.mu
    const r = len3(s.r)
    const up = normalize3(s.r)
    // Nose up the local vertical all the way: the gravity gradient's stable attitude.
    sim.setTargetDirection(up)
    const vr = dot3(s.v, up)
    if (this.phase === 'lift') {
      // Up at the speed that coasts to the aim height: v = √(2μ (1/r − 1/r_T)).
      const need = Math.sqrt(Math.max(0, 2 * mu * (1 / r - 1 / this.rT)))
      if (vr >= need - RCS_DEADBAND && !s.landed) {
        sim.setTranslation([0, 0, 0])
        this.phase = 'climb'
        return
      }
      this.translateToward([up[0] * (need - vr + 0.002), up[1] * (need - vr + 0.002), up[2] * (need - vr + 0.002)])
      return
    }
    if (this.phase === 'climb') {
      sim.setTranslation([0, 0, 0])
      if (vr <= 0 || r >= this.rT) this.phase = 'circ'
      return
    }
    // Round it off: circular speed here, along the horizontal track (or east), no vertical speed.
    const h: Vec3 = [s.v[0] - vr * up[0], s.v[1] - vr * up[1], s.v[2] - vr * up[2]]
    const east = normalize3(cross3([0, 0, 1], up))
    const dir = len3(h) > 1e-4 ? normalize3(h) : east
    const vc = Math.sqrt(mu / r)
    const dv: Vec3 = [vc * dir[0] - s.v[0], vc * dir[1] - s.v[1], vc * dir[2] - s.v[2]]
    if (len3(dv) < RCS_DEADBAND) {
      sim.setTranslation([0, 0, 0])
      this.phase = 'done'
      return
    }
    this.translateToward(dv)
  }

  private burstStep() {
    const sim = this.sim
    const s = sim.state
    if (this.ignitedAt === null) return
    // Stage 1 lit by Space: its shortest burn, then shut down. Strap-on solids burn on regardless.
    if (s.t - this.ignitedAt >= MIN_MAIN_BURN_S) {
      sim.setThrottle(0)
      this.cut = true
    } else sim.setThrottle(1)
    sim.setTargetDirection(normalize3(s.r))
  }

  // ---------------------------------------------------------------------------
  // 39–41: a pad launch
  // ---------------------------------------------------------------------------

  private get targetPe() {
    return this.goal.periapsisMinKm * 1000
  }

  /** The height the ascent aims its apoapsis at before it turns to the horizontal, m. */
  private get aimAlt() {
    return this.rT - this.R
  }

  private ascentStep() {
    const sim = this.sim
    const s = sim.state
    const st = s.stages
    if (this.ignitedAt === null) return
    if (this.cut) {
      sim.setThrottle(0)
      return
    }
    const el = sim.elements()
    const anyLiquid = sim.isBurning('s1') || sim.isBurning('s2') || (st.boosters.attached && sim.isBurning('boosters') && !sim.stageSpec('boosters')!.engine.solid)
    if (!s.landed && el.e < 1 && el.peAlt >= this.targetPe && anyLiquid) {
      // In orbit: every liquid engine off (a solid still burning cannot be stopped).
      this.cut = true
      sim.setThrottle(0)
      return
    }
    const up = normalize3(s.r)
    const r = len3(s.r)
    const mu = sim.env.mu
    const sign = this.plan.west ? -1 : 1
    const east = normalize3(cross3([0, 0, 1], up))
    const head: Vec3 = [sign * east[0], sign * east[1], sign * east[2]]
    // Once the apoapsis reaches the aim height the liquids stop and the stack coasts up to it, then burns
    // along the horizon there until the periapsis clears the goal. On Spinner, where the spin already gives
    // most of orbital speed, a burn straight on at T/W 3 would throw it onto an escape path.
    // Not in thick air, though: engines off there, the gimbal goes with them, and an unstable airframe
    // turns across the flow and breaks up (Soup at 80 km is still denser than Earth's air at 15 km).
    if (this.ascent === 'climb' && !s.landed && (el.e >= 1 || el.apAlt >= this.aimAlt) && sim.dynamicPressure() <= COAST_Q) this.ascent = 'coast'
    if (this.ascent === 'coast' && this.circNow(el)) this.ascent = 'circ'
    const solidOn = st.boosters.attached && sim.isBurning('boosters') && sim.stageSpec('boosters')!.engine.solid
    // Past the aim but still in thick air: thrust only what drag takes away (the apoapsis holds at the aim,
    // an integral loop on its error), so the engines stay lit and the gimbal keeps the nose on the airflow.
    const pastAim = this.ascent === 'climb' && !s.landed && el.e < 1 && el.apAlt >= this.aimAlt
    if (pastAim) {
      const err = (this.aimAlt - el.apAlt) / this.aimAlt
      const dt = this.lastT === null ? 0 : s.t - this.lastT
      // The floor rises with the dynamic pressure: the gimbal needs thrust to hold the nose against the air.
      const floor = Math.min(Q_THROTTLE_MIN, Math.max(HOLD_THROTTLE_MIN, (Q_THROTTLE_MIN * sim.dynamicPressure()) / HOLD_FULL_Q))
      this.holdThr = Math.min(1, Math.max(floor, this.holdThr + dt * 0.5 * err))
      sim.setThrottle(Math.min(this.qThrottle(), Math.max(floor, this.holdThr + 2 * err)))
    } else {
      if (this.ascent === 'climb') this.holdThr = this.qThrottle()
      sim.setThrottle(this.ascent === 'coast' ? 0 : this.qThrottle())
    }
    this.lastT = s.t
    const s2On = !st.s1.attached && st.s2.attached
    if ((s2On && this.ascent === 'climb') || this.ascent === 'circ' || (this.ascent === 'coast' && solidOn)) {
      // Hold the vertical speed toward the aim height (heavy.ts), pitched from the horizontal along the track.
      const vr = dot3(s.v, up)
      const hv: Vec3 = [s.v[0] - vr * up[0], s.v[1] - vr * up[1], s.v[2] - vr * up[2]]
      const vt = len3(hv)
      const along = vt > 1 && dot3(hv, head) > 0 ? normalize3(hv) : head
      const spec = sim.stageSpec('s2')
      const T = sim.thrust()
      const aT = T > 0 ? T / sim.mass() : spec ? spec.thrustVac / sim.mass() : 1
      // Toward the vertical speed that closes on the aim height (critically damped: 4τ on the height, τ on the
      // speed); above it, level (circularise where it is: diving back down to the aim height under thrust
      // would throw the far side of the orbit out).
      const vrAim = Math.max(0, (this.aimAlt - (r - this.R)) / (4 * HOLD_TAU))
      const need = mu / (r * r) - (vt * vt) / r + (vrAim - vr) / HOLD_TAU
      // Pitched down as well as up: with the spin's speed in hand (Spinner) the stack can climb too fast, and only a
      // nose below the horizon takes the vertical speed out while the burn raises the periapsis.
      const pMax = this.goal.pitchMaxSin ?? 0.4
      const sp = Math.max(-pMax, Math.min(pMax, need / aT))
      const cp = Math.sqrt(1 - sp * sp)
      this.steer([sp * up[0] + cp * along[0], sp * up[1] + cp * along[1], sp * up[2] + cp * along[2]])
      return
    }
    if (this.ascent === 'coast') {
      // Coasting up, engines off: nose along the track, ready to burn.
      const vr = dot3(s.v, up)
      const hv: Vec3 = [s.v[0] - vr * up[0], s.v[1] - vr * up[1], s.v[2] - vr * up[2]]
      this.steer(len3(hv) > 1 && dot3(hv, head) > 0 ? normalize3(hv) : head)
      return
    }
    // Boosters and Stage 1: up, the kick toward the heading, then along the air-relative velocity.
    const va = sim.relativeVelocity()
    const speed = len3(va)
    const rho0 = this.numbers.air?.rho0 ?? 0
    const kickAt = rho0 > 0 ? Math.min(KICK_SPEED, Math.sqrt((2 * KICK_Q) / rho0)) : KICK_SPEED
    if (speed < kickAt && !this.kicked) {
      this.steer(up)
      return
    }
    const kick = (this.plan.kickDeg * Math.PI) / 180
    const fromVertical = Math.acos(Math.max(-1, Math.min(1, dot3(va, up) / Math.max(speed, 1e-9))))
    if (!this.kicked && fromVertical < kick) {
      const c = Math.cos(kick), sn = Math.sin(kick)
      this.steer([c * up[0] + sn * head[0], c * up[1] + sn * head[1], c * up[2] + sn * head[2]])
    } else {
      this.kicked = true
      const d = normalize3([va[0], va[1], va[2]])
      // Never pitched so low that the stack sinks: at T/W 1.2 under Lead Moon's 1.3 g a free gravity turn
      // falls over. The floor holds the vertical speed from going negative (vertical thrust g − v_t²/r − v_r/τ).
      const T = sim.thrust()
      const vr = dot3(s.v, up)
      const vt = Math.sqrt(Math.max(0, dot3(s.v, s.v) - vr * vr))
      const floor = T > 0 ? (mu / (r * r) - (vt * vt) / r - vr / HOLD_TAU) / (T / sim.mass()) : -1
      const sp = dot3(d, up)
      if (floor > sp) {
        const f = Math.min(1, floor)
        const hv: Vec3 = [d[0] - sp * up[0], d[1] - sp * up[1], d[2] - sp * up[2]]
        const along = len3(hv) > 1e-6 ? normalize3(hv) : head
        const c = Math.sqrt(1 - f * f)
        this.steer([f * up[0] + c * along[0], f * up[1] + c * along[1], f * up[2] + c * along[2]])
      } else this.steer(d)
    }
  }

  /**
   * Point along d; in the air, never farther from the air-relative velocity than the angle of attack the
   * airframe takes at this dynamic pressure (Q_ALPHA_SHARE of the q·α limit). Soup's air is ten times
   * Earth's: a kick or a coast with the nose on the horizon breaks the stack up there.
   */
  private steer(d: Readonly<Vec3>) {
    const sim = this.sim
    const q = sim.dynamicPressure()
    const va = sim.relativeVelocity()
    const sp = len3(va)
    if (q > 1 && sp > 1) {
      const v: Vec3 = [va[0] / sp, va[1] / sp, va[2] / sp]
      const a = Math.acos(Math.max(-1, Math.min(1, dot3(d, v))))
      const aMax = (Q_ALPHA_SHARE * Q_ALPHA_LIMIT) / q
      if (a > aMax && a > 1e-9) {
        // Turn from the airflow toward d by aMax (on the great circle between them).
        const k1 = Math.sin(a - aMax) / Math.sin(a)
        const k2 = Math.sin(aMax) / Math.sin(a)
        sim.setTargetDirection(normalize3([k1 * v[0] + k2 * d[0], k1 * v[1] + k2 * d[1], k1 * v[2] + k2 * d[2]]))
        return
      }
    }
    sim.setTargetDirection(d)
  }

  /**
   * Coasting up: light for the circularising burn once the time to apoapsis is half the burn's (the stage
   * that will fire: Stage 1 while it has propellant, else Stage 2), or the moment the climb stops.
   */
  private circNow(el: ReturnType<Simulation['elements']>): boolean {
    return this.circIn(el) <= 0
  }

  /** Seconds until the circularising burn should light (0: now). */
  private circIn(el: ReturnType<Simulation['elements']>): number {
    const sim = this.sim
    const st = sim.state.stages
    if (el.e >= 1) return 0
    const vr = dot3(sim.state.v, normalize3(sim.state.r))
    if (vr <= 0) return 0
    const id = st.s1.attached && st.s1.fuel > sim.residual('s1') + 1 ? 's1' : 's2'
    const spec = sim.stageSpec(id)
    if (!spec) return 0
    const mu = sim.env.mu
    const vAp = Math.sqrt(mu * (2 / el.ra - 2 / (el.ra + el.rp)))
    const dv = Math.max(0, Math.sqrt(mu / el.ra) - vAp)
    const burn = (sim.mass() / spec.mdot) * (1 - Math.exp(-dv / (spec.engine.ispVac * G0)))
    return Math.max(0, el.timeToAp - burn / 2)
  }

  /** Throttle under the dynamic-pressure cap (41): full below 80% of it, the floor at it. Liquids only follow it. */
  private qThrottle(): number {
    const cap = this.goal.maxQkPa
    if (!cap) return 1
    const q = this.sim.dynamicPressure() / 1000
    if (q <= 0.8 * cap) return 1
    if (q >= cap) return Q_THROTTLE_MIN
    return 1 - ((q - 0.8 * cap) / (0.2 * cap)) * (1 - Q_THROTTLE_MIN)
  }

  // ---------------------------------------------------------------------------
  // 42 Tether
  // ---------------------------------------------------------------------------

  private transferStep() {
    const sim = this.sim
    const s = sim.state
    const k = s.stages.kick
    const spec = sim.stageSpec('kick')
    const solid = spec?.engine.solid ?? true
    const prograde = normalize3([s.v[0], s.v[1], s.v[2]])
    const el = sim.elements()
    const rAp = this.rT
    switch (this.phase) {
      case 'wait':
        sim.setThrottle(0)
        sim.setTargetDirection(prograde)
        if (sim.met >= TRANSFER_BURN_AT) {
          this.phase = 'burn1'
          if (!k.ignited) sim.ignite()
          sim.setThrottle(1)
        }
        return
      case 'burn1':
        sim.setTargetDirection(prograde)
        if (solid) {
          // A solid burns out on its own: everything it carries goes into this one burn.
          if (!sim.isBurning('kick')) this.phase = 'hold'
          return
        }
        if (el.e >= 1 || el.ra >= rAp) {
          sim.setThrottle(0)
          this.phase = 'coast1'
          return
        }
        sim.setThrottle(1)
        return
      case 'coast1': {
        sim.setThrottle(0)
        // Face the horizon along the track, ready; light half the burn's time before apoapsis.
        sim.setTargetDirection(prograde)
        if (!spec || k.fuel <= 0) {
          this.phase = 'hold'
          return
        }
        if (el.e < 1 && this.burn2In() <= 0) {
          this.phase = 'burn2'
          sim.setThrottle(1)
        }
        return
      }
      case 'burn2':
        sim.setTargetDirection(prograde)
        if ((el.e < 1 && el.rp >= rAp * 0.995) || k.fuel <= 0 || el.e < 0.002) {
          sim.setThrottle(0)
          this.phase = 'hold'
          return
        }
        sim.setThrottle(1)
        return
      default:
        sim.setThrottle(0)
        sim.setTargetDirection(prograde)
    }
  }

  /** 42: seconds until the rounding-off burn lights, half its length before apoapsis (Infinity: none to make). */
  private burn2In(): number {
    const sim = this.sim
    const spec = sim.stageSpec('kick')
    const el = sim.elements()
    if (!spec || !(el.e < 1)) return Infinity
    const vAp = Math.sqrt(sim.env.mu * (2 / el.ra - 2 / (el.ra + el.rp)))
    const dv = Math.max(0, Math.sqrt(sim.env.mu / el.ra) - vAp)
    const burn = (sim.mass() / spec.mdot) * (1 - Math.exp(-dv / (spec.engine.ispVac * G0)))
    return Math.max(0, el.timeToAp - burn / 2)
  }

  // ---------------------------------------------------------------------------
  // Verdict
  // ---------------------------------------------------------------------------

  private liftedOff(): boolean {
    return this.mode === 'transfer' || this.sim.state.liftoffT !== null
  }

  afterStep() {
    if (this.result) return
    this.judge()
    if (this.result) this.verdictT = this.sim.state.t
  }

  private judge() {
    const sim = this.sim
    const s = sim.state
    const r = len3(s.r)
    this.maxAlt = Math.max(this.maxAlt, r - this.R)
    this.maxR = Math.max(this.maxR, r)
    const energy = (dot3(s.v, s.v)) / 2 - sim.env.mu / r
    this.maxEnergy = Math.max(this.maxEnergy, energy)
    if (this.mode !== 'transfer' && this.mode !== 'rcs' && this.ignitedAt !== null && s.landed && s.liftoffT === null && s.t - this.ignitedAt > NO_LIFTOFF_S) {
      this.result = { outcome: 'fail', reason: 'no-liftoff' }
      return
    }
    if (s.landed) return
    // Unbound and outbound (Pebble: three radii out), or out of Tether's Hill sphere: gone.
    const outbound = dot3(s.r, s.v) > 0
    if (Number.isFinite(this.numbers.hill) ? r > this.numbers.hill : energy > 0 && outbound && r > 3 * this.R) {
      this.result = { outcome: 'fail', reason: 'escaped' }
      return
    }
    if (r < this.R && this.mode === 'transfer') {
      // The adaptive coast does not stop at the ground: down is down.
      this.result = { outcome: 'fail', reason: 'impact' }
      return
    }
    const g = this.goal
    if (g.dragMaxKmS !== undefined && s.losses.drag > g.dragMaxKmS * 1000) {
      this.result = { outcome: 'fail', reason: 'losses' }
      return
    }
    const el = sim.elements()
    const inGoal = el.e < 1 && el.peAlt >= this.targetPe && (g.apoapsisMaxKm === undefined || el.apAlt <= g.apoapsisMaxKm * 1000)
    const burning = sim.isBurning('boosters') || sim.isBurning('s1') || sim.isBurning('s2') || sim.isBurning('kick') || sim.translating()
    if (this.mode === 'rcs') {
      if (this.phase === 'done' && !burning) this.result = inGoal ? { outcome: 'success', reason: null } : { outcome: 'fail', reason: 'wrong-orbit' }
      else if (this.phase !== 'pad' && s.stages.sat.fuel <= 0 && !inGoal) this.result = { outcome: 'fail', reason: 'fuel' }
      return
    }
    if (this.mode === 'burst') {
      if (this.cut && !burning && inGoal) this.result = { outcome: 'success', reason: null }
      return
    }
    if (this.mode === 'transfer') {
      if (this.phase !== 'hold') return
      this.holdT0 ??= s.t
      if (s.t - this.holdT0 >= (g.holdDays ?? 3) * 86_400) this.result = inGoal ? { outcome: 'success', reason: null } : { outcome: 'fail', reason: 'wrong-orbit' }
      return
    }
    // Ascent: engines off in the goal orbit wins; every stage spent short of it loses on Δv.
    const st = s.stages
    if (!burning && this.cut) {
      this.result = inGoal ? { outcome: 'success', reason: null } : { outcome: 'fail', reason: 'wrong-orbit' }
      return
    }
    const spent = (id: 's1' | 's2') => !st[id].attached || st[id].fuel <= sim.residual(id) + 1
    if (!burning && this.ignitedAt !== null && spent('s1') && spent('s2') && !st.boosters.attached) {
      this.result = inGoal ? { outcome: 'success', reason: null } : { outcome: 'fail', reason: 'fuel' }
    }
  }

  afterCoast() {
    this.afterStep()
  }

  maxWarp(w: number): number {
    // 38: lifting and rounding off on the quads is stepped, finely.
    if (this.mode === 'rcs' && (this.phase === 'lift' || this.phase === 'circ')) return Math.min(w, 20)
    return w
  }

  nextEvent(): number {
    if (this.mode === 'transfer' && this.phase === 'wait') return this.sim.state.t + Math.max(0, TRANSFER_BURN_AT - this.sim.met)
    if (this.mode === 'transfer' && this.phase === 'coast1') return this.sim.state.t + this.burn2In()
    // 42: the hold ends after its days under Jupiter's pull.
    if (this.mode === 'transfer' && this.phase === 'hold' && this.holdT0 !== null) return this.holdT0 + (this.goal.holdDays ?? 3) * 86_400
    // A pad launch coasting up to apoapsis: the warp stops where the circularising burn lights.
    if (this.mode === 'ascent' && this.ascent === 'coast' && !this.result) return this.sim.state.t + this.circIn(this.sim.elements())
    return Infinity
  }

  verdict() {
    return this.result
  }

  /** Δv still to the goal (crude, ≥ 0), m/s: circular speed at the goal less the speed now; 0 once done. */
  dvToGoal(): number {
    if (this.result?.outcome === 'success') return 0
    const s = this.sim.state
    if (this.mode === 'transfer') {
      const el = this.sim.elements()
      if (!(el.e < 1)) return 0
      return Math.abs(Math.sqrt(this.sim.env.mu / this.rT) - len3(s.v))
    }
    return Math.max(0, Math.sqrt(this.sim.env.mu / this.rT) - len3(s.v))
  }

  /** 40: Stage 2 propellant short of the level's mark at the end, kg (heavy.ts's ★★★ test). */
  s2ShortKg(minKg = this.goal.s2MinKg ?? 2000): number {
    return Math.max(0, minKg - (this.sim.state.stages.s2.attached ? this.sim.state.stages.s2.fuel : 0))
  }

  /** ★★★ inputs of its own: the payload short of the level's mass, kg (39); Stage 2 propellant short of the mark (40). */
  precision(): { payloadShortKg: number | null; s2MarkShortKg: number | null } {
    const min = this.goal.payloadMinKg
    return {
      payloadShortKg: min !== undefined ? Math.max(0, min - this.payloadKg) : null,
      // 40: Stage 2 propellant short of the level's mark, kg.
      s2MarkShortKg: this.goal.s2MinKg !== undefined ? this.s2ShortKg(this.goal.s2MinKg) : null,
    }
  }

  /** Hydrazine the quads used, kg. */
  rcsKg(): number {
    return Math.max(0, this.rcsStart - this.sim.state.stages.sat.fuel)
  }

  /** Days held under Jupiter's pull so far (42). */
  heldDays(): number {
    return this.holdT0 === null ? 0 : ((this.verdictT ?? this.sim.state.t) - this.holdT0) / 86_400
  }

  get flightPhase() {
    return this.phase
  }

  flown(): StrangeFlown {
    const sim = this.sim
    const s = sim.state
    const el = sim.elements()
    const r = len3(s.r)
    return {
      mode: this.mode,
      world: this.numbers.world,
      liftoff: this.liftedOff(),
      maxAltitude: this.maxAlt,
      peAlt: el.peAlt,
      apAlt: el.apAlt,
      e: el.e,
      speed: len3(s.v),
      vEsc: escapeSpeed(sim.env.mu, r),
      vCirc: Math.sqrt(sim.env.mu / r),
      maxEnergy: this.maxEnergy,
      dvSpent: s.dvSpent,
      rcsKg: this.rcsKg(),
      s2Left: s.stages.s2.attached ? s.stages.s2.fuel : 0,
      losses: { ...s.losses },
      twr: this.twr,
      maxR: this.maxR,
      hill: this.numbers.hill,
      heldDays: this.heldDays(),
      solidKick: sim.stageSpec('kick')?.engine.solid ?? false,
      payloadKg: this.payloadKg,
      west: this.plan.west,
      kickDeg: this.plan.kickDeg,
      altKm: this.plan.altKm,
      spinMs: this.numbers.spinMs,
    }
  }
}

/** The level's Act XI flight, if it is one (built after the sim is placed). */
export function strangeFlightFor(level: LevelLike, sim: Simulation, plan: StrangeChoice, config: VehicleConfig): StrangeFlight | null {
  return isStrangeGoal(level.goal) ? new StrangeFlight(level.goal, sim, level, config, plan) : null
}

/**
 * Need for Act XI, m/s. From the pad: the energy to climb to the goal's
 * height and circle there, v² = μ/r + 2μ(1/R − 1/r), less the pad's spin
 * toward the heading (plus it, flying west), plus the loss allowance. 42:
 * the two Hohmann burns from the parking orbit to the chosen height.
 */
export function strangeNeed(level: { body?: BodyId; goal: StrangeGoal }, loss: number, plan: StrangeChoice = {}) {
  const b = BODIES[level.body ?? 'earth']
  const g = level.goal
  const p = strangePlan(g, plan)
  const mu = b.mu
  if (g.startAltKm !== undefined) {
    const r1 = b.radius + g.startAltKm * 1000
    const r2 = b.radius + (p.altKm ?? g.periapsisMinKm) * 1000
    const at = (r1 + r2) / 2
    const dv1 = Math.sqrt(mu * (2 / r1 - 1 / at)) - Math.sqrt(mu / r1)
    const dv2 = Math.sqrt(mu / r2) - Math.sqrt(mu * (2 / r2 - 1 / at))
    return { kind: 'transfer' as const, ideal: dv1 + dv2, losses: loss, spin: 0, total: dv1 + dv2 + loss, burns: [dv1, dv2] }
  }
  const r = b.radius + (g.aimAltKm ?? g.periapsisMinKm) * 1000
  const ideal = Math.sqrt(mu / r + 2 * mu * (1 / b.radius - 1 / r))
  const spin = b.rotationRate * b.radius * (p.west ? -1 : 1)
  return { kind: 'orbit' as const, ideal, losses: loss, spin, total: ideal - spin + loss }
}

/** The goal's apsides for the session (the aim height), m. */
export function strangeApsides(g: StrangeGoal, plan: StrangeChoice = {}): { ap: number; pe: number } {
  const p = strangePlan(g, plan)
  const h = (p.altKm ?? g.aimAltKm ?? g.periapsisMinKm) * 1000
  return { ap: h, pe: h }
}

/** Check an Act XI level's data. */
export function validateStrange(l: { goal: { type: string }; body?: string; start?: unknown }, fail: (why: string) => never): void {
  const g = l.goal as StrangeGoal
  const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
  if (!(num(g.periapsisMinKm) && g.periapsisMinKm > 0)) fail('strange goal: periapsisMinKm')
  if (g.apoapsisMaxKm !== undefined && !(num(g.apoapsisMaxKm) && g.apoapsisMaxKm >= g.periapsisMinKm)) fail('strange goal: apoapsisMaxKm')
  if (l.start) fail('an Act XI level sets its own start (goal.startAltKm)')
  if (!l.body || !(l.body in STRANGE_WORLDS)) fail('an Act XI level names one of the strange worlds')
  const r = g.plan?.altKm ?? g.plan?.kickDeg
  if (r && !(num(r.min) && num(r.max) && num(r.default) && r.min <= r.default && r.default <= r.max)) fail('strange goal: plan range')
  if (g.startAltKm !== undefined && !(num(g.startAltKm) && g.startAltKm > 0)) fail('strange goal: startAltKm')
  for (const k of ['payloadMinKg', 's2MinKg', 'dragMaxKmS', 'maxQkPa', 'holdDays', 'aimAltKm'] as const) {
    if (g[k] !== undefined && !(num(g[k]) && g[k] > 0)) fail(`strange goal: ${k}`)
  }
}
