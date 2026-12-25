/**
 * Autopilot. Three independent switches, as in the Launch dock:
 *  - Gravity turn: pitch program 90° → 0° by ~60 km, steered toward the
 *    target inclination; cut engines when Ap reaches the target.
 *  - Auto-stage on empty: drop empty boosters/stages, light the next one,
 *    and drop the fairing above the dense air.
 *  - Circularize at Ap: a burn of √(μ/r) − vₐ, centred on apoapsis.
 *
 * Steering is 3D: the heading points along the velocity still to gain
 * (circular velocity in the target plane minus the velocity now), and in the
 * air the commanded attitude stays within an angle of attack that keeps the
 * bending load q·α inside a budget (load relief), so the pitch program bends
 * into a gravity turn through Max-Q.
 *
 * Pure TS: reads and commands a Simulation, keeps its own small memory.
 */
import { ECLIPTIC_NORMAL, bodyState, type BodyId } from './bodies'
import { boosterStep, createBoosterMemory, type BoosterGuidanceMemory, type BoosterSettings } from './boosterGuidance'
import { chuteDue } from './entry'
import { ATMOSPHERE_TOP, DEG, G0, R_EARTH } from './constants'
import { createGuidanceMemory, guideBank, type EntryTarget, type GuidanceMemory } from './entryGuidance'
import { circularizeAtApoapsisDv, circularSpeed, combinedBurn, launchAzimuth, timeOfFlight, visViva, type OrbitElements } from './orbit'
import { lambertUV } from './lambert'
import type { Simulation } from './simulation'
import { cross3, dot3, len3, normalize3, reject3, rotateAxis3, vec3, angle3, type Vec3 } from './vec3'
import type { StageId } from './vehicle'

export interface AutopilotSettings {
  /**
   * Ascent profile of the gravity-turn switch: 'gravity-turn' pitches over
   * toward orbit; 'vertical' climbs straight up (a sub-orbital hop) and cuts
   * the engines when Ap reaches the target; 'orbit-burn' (already in orbit)
   * holds the nose prograde and, once the pilot ignites, trims and cuts the
   * burn as Ap reaches the target; 'plan' (already in orbit) flies the
   * planned burns in `plan`, each lit and cut on its own.
   */
  profile: 'gravity-turn' | 'vertical' | 'orbit-burn' | 'plan' | 'booster'
  /** Burns of the 'plan' profile, in order. */
  plan: PlannedBurn[]
  gravityTurn: boolean
  autoStage: boolean
  circularize: boolean
  /** Target orbit altitude, m, and inclination, rad (from the level goal). */
  targetAltitude: number
  targetInclination: number
  /** Start pitching over at this air-relative speed, m/s. */
  turnStartSpeed: number
  /** Pitch reaches 0° at this altitude, m. */
  turnEndAltitude: number
  /** Shape of the pitch program: pitch = 90°·(1 − f^k). */
  turnExponent: number
  /** Climb hold starts above this altitude, m. */
  climbHoldAltitude: number
  /** Vertical speed the climb hold keeps, m/s. */
  climbRate: number
  /** Drop the fairing above this altitude, m, once q is below fairingMaxQ. */
  fairingAltitude: number
  /** Pa. Real flights drop the fairing when aero heating is negligible. */
  fairingMaxQ: number
  /** Load-relief budget for q·α, Pa·rad. */
  qAlphaBudget: number
  /** Capsule entry (the gravity-turn switch flies it): hold the lift up, or steer the bank onto a target. */
  entry: { mode: 'lift-up' | 'target'; target: EntryTarget | null }
  /** Stage 1 flying home ('booster' profile): where the landing burn lights. */
  booster: BoosterSettings
}

/**
 * A planned burn from orbit: centred on an argument of latitude u (rad from
 * the ascending node), on apoapsis or periapsis, or on a mission time;
 * prograde or retrograde as needed, and cut when the orbit's apoapsis or
 * periapsis altitude (m) or its period (s) reaches the value, or ('circular')
 * when the horizontal speed reaches the circular speed where the vehicle is.
 * 'vgo' steers instead along the velocity still to gain for a circular orbit
 * at inclination `value` (rad) through the vehicle, and cuts when none is
 * left: one burn that rounds the orbit off and turns its plane.
 */
export interface PlannedBurn {
  /**
   * An apsis burn with `after` (sim s) waits for the first pass of that apsis from then on (a later revolution).
   * 'soi' (Act VI): as soon as the vehicle is inside that body's sphere of influence.
   */
  at: { kind: 'argLat'; u: number } | { kind: 'apoapsis'; after?: number } | { kind: 'periapsis'; after?: number } | { kind: 'time'; t: number } | { kind: 'soi'; body: BodyId }
  /**
   * Act VI cuts: 'c3' when the characteristic energy v² − 2μ/r reaches `value`
   * (m²/s²); 'aim' steers across the velocity, toward or away from the
   * central body, until the periapsis altitude of the conic reaches `value`
   * (m): it moves the impact parameter b; 'lambert' steers along the
   * velocity still to gain for a Lambert arc to `target` at mission time
   * `value` (s) and cuts when none is left.
   */
  cut: { kind: 'apAlt' | 'peAlt' | 'period' | 'circular' | 'vgo' | 'c3' | 'aim' | 'lambert'; value: number }
  /**
   * 'kick': the solid kick motor flies this burn. Stage 2 is dropped first;
   * the motor lights half its burn time before the point and burns out (no cut).
   * 'sat' (Act VI): the probe's own engine; a departure stage still under it is dropped first.
   */
  stage?: 'kick' | 'sat'
  /** 'lambert' cut: the body to meet, and the aim point's offset from its centre (m, in the central body's frame). */
  target?: { body: BodyId; offset?: Vec3 }
}

export const DEFAULT_AUTOPILOT: AutopilotSettings = {
  profile: 'gravity-turn',
  plan: [],
  gravityTurn: true,
  autoStage: true,
  circularize: true,
  targetAltitude: 200_000,
  targetInclination: 51.6 * DEG,
  turnStartSpeed: 60,
  turnEndAltitude: 60_000,
  turnExponent: 0.5,
  climbHoldAltitude: 30_000,
  climbRate: 150,
  fairingAltitude: 70_000,
  fairingMaxQ: 200,
  qAlphaBudget: 40_000 * DEG,
  entry: { mode: 'lift-up', target: null },
  booster: { landingAlt: 2_000 },
}

export type AutopilotPhase = 'idle' | 'vertical' | 'turn' | 'coast' | 'circularize' | 'prograde' | 'wait' | 'entry' | 'return' | 'done'

export interface AutopilotMemory {
  phase: AutopilotPhase
  turnStartAlt: number
  lastE: number
  /** Sim time of the last look at a correction burn, s. */
  lastT: number
  /** Planned circularization Δv and burn time, for the HUD. */
  plannedDv: number
  plannedBurn: number
  /** 'plan' profile: the burn being flown or waited for, its direction (+1 prograde), and when it lights (sim s). */
  burnIndex: number
  burnDir: 1 | -1
  nextBurnAt: number
  /** Capsule entry guidance. */
  guidance: GuidanceMemory
  /** Stage 1's way home. */
  booster: BoosterGuidanceMemory
}

export function createAutopilotMemory(): AutopilotMemory {
  return { phase: 'idle', turnStartAlt: 0, lastE: Infinity, lastT: 0, plannedDv: 0, plannedBurn: 0, burnIndex: 0, burnDir: 1, nextBurnAt: Infinity, guidance: createGuidanceMemory(), booster: createBoosterMemory() }
}

/** Phases in which the autopilot commands attitude and throttle. */
export function autopilotFlying(mem: AutopilotMemory): boolean {
  return (
    mem.phase === 'vertical' ||
    mem.phase === 'turn' ||
    mem.phase === 'coast' ||
    mem.phase === 'circularize' ||
    mem.phase === 'prograde' ||
    mem.phase === 'wait' ||
    mem.phase === 'entry' ||
    mem.phase === 'return'
  )
}

/**
 * Switch the gravity turn on mid-flight. On the pad it waits for liftoff;
 * in the air it resumes the pitch program (as if the turn began at the pad)
 * or the coast, whichever fits the current state.
 */
export function engageGravityTurn(sim: Simulation, set: AutopilotSettings, mem: AutopilotMemory): void {
  set.gravityTurn = true
  const s = sim.state
  if (s.landed || s.crashed || s.aborted || autopilotFlying(mem)) return
  if (set.profile === 'orbit-burn') {
    mem.phase = 'prograde'
    return
  }
  if (set.profile === 'plan') {
    mem.phase = mem.burnIndex < set.plan.length ? 'wait' : 'done'
    return
  }
  if (set.profile === 'booster') {
    mem.phase = sim.boosterMode() && !s.booster.landed ? 'return' : 'done'
    return
  }
  if (sim.elements().apAlt >= set.targetAltitude) {
    mem.phase = 'coast'
    return
  }
  mem.phase = set.profile === 'gravity-turn' && len3(sim.relativeVelocity()) > set.turnStartSpeed ? 'turn' : 'vertical'
}

/** Hand attitude and throttle back to the pilot: switch off whatever is flying now. */
export function releaseAutopilot(set: AutopilotSettings, mem: AutopilotMemory): boolean {
  // An orbit burn engages on the first step after ignition: a manual input before then still cancels it.
  if (!autopilotFlying(mem) && (set.profile === 'orbit-burn' || set.profile === 'plan') && set.gravityTurn && mem.phase !== 'done') {
    set.gravityTurn = false
    return true
  }
  if (!autopilotFlying(mem)) return false
  if (mem.phase === 'vertical' || mem.phase === 'turn' || mem.phase === 'coast' || mem.phase === 'prograde' || mem.phase === 'wait' || mem.phase === 'entry' || mem.phase === 'return') set.gravityTurn = false
  mem.nextBurnAt = Infinity
  if (mem.phase === 'coast' || mem.phase === 'circularize') set.circularize = false
  mem.phase = 'idle'
  return true
}

/** Gravity-turn pitch program, rad. */
export function pitchProgram(alt: number, startAlt: number, s: AutopilotSettings): number {
  const span = Math.max(1, s.turnEndAltitude - startAlt)
  const f = Math.min(1, Math.max(0, (alt - startAlt) / span))
  return (Math.PI / 2) * (1 - Math.pow(f, s.turnExponent))
}

/** Radial and horizontal speed, m/s, and the up vector. */
function radialSplit(sim: Simulation) {
  const s = sim.state
  const up = normalize3(s.r)
  const vr = dot3(s.v, up)
  const vh = reject3(s.v, up)
  return { up, r: len3(s.r), vr, vh }
}

/**
 * Climb hold, rad. Above the dense air, never pitch below the angle that
 * keeps vertical speed near `climbRate`:
 *   a_radial = (g − v_h²/r) + (v_r,target − v_r)/τ,   sin(pitch) = a_radial / a_thrust.
 * At true scale a stage flying flat at 3–4 km/s falls back (v²/r ≪ g);
 * this is what keeps the upper stage climbing until it nears orbital speed.
 */
export function climbHoldPitch(sim: Simulation, set: AutopilotSettings, alt: number): number {
  if (alt < set.climbHoldAltitude) return 0
  const T = sim.thrust()
  if (T <= 0) return 0
  const { r, vr, vh } = radialSplit(sim)
  const h = len3(vh)
  const aR = sim.env.mu / (r * r) - (h * h) / r + (set.climbRate - vr) / CLIMB_TAU
  const aT = T / sim.mass()
  return Math.asin(Math.max(0, Math.min(0.95, aR / aT)))
}

const CLIMB_TAU = 20 // s
/** A v_go burn is done when less than this is left, m/s. */
const VGO_DONE = 0.05

/**
 * Horizontal steering direction (unit, inertial): along the horizontal
 * velocity still to gain to fly a circular orbit in the target plane, on its
 * north-bound (ascending) pass. This is what puts the vehicle into the
 * target inclination, Earth rotation included.
 */
export function guidanceHeading(sim: Simulation, set: AutopilotSettings, out: Vec3 = vec3()): Vec3 {
  targetVelocityGain(sim, set, circularSpeed(R_EARTH + set.targetAltitude, sim.env.mu), out)
  const up = normalize3(sim.state.r)
  return normalize3(reject3(out, up, out), out, [up[1], -up[0], 0])
}

/**
 * Horizontal velocity still to gain (inertial) to fly at speed v along the
 * target plane: north-bound while the vehicle is heading north (and on the
 * pad), south-bound after it has passed the top of its ground track.
 */
export function targetVelocityGain(sim: Simulation, set: AutopilotSettings, v: number, out: Vec3 = vec3()): Vec3 {
  const s = sim.state
  const up = vec3(), east = vec3(), north = vec3()
  sim.localFrame(s.r, up, east, north)
  const lat = Math.asin(Math.max(-1, Math.min(1, up[2])))
  let beta = launchAzimuth(set.targetInclination, lat)
  if (!Number.isFinite(beta)) beta = Math.PI / 2
  const vh = reject3(s.v, up)
  const southbound = !s.landed && dot3(vh, north) < 0 && len3(vh) > 2_000
  const cb = southbound ? -Math.cos(beta) : Math.cos(beta)
  for (let i = 0; i < 3; i++) out[i] = v * (Math.sin(beta) * east[i]! + cb * north[i]!) - vh[i]!
  return out
}

/**
 * Velocity to be gained (v_go) for a circular orbit at inclination `inc`
 * through the vehicle's position: the horizontal circular velocity √(μ/r) in
 * that plane, on the pass the vehicle is on (north- or southbound), minus the
 * whole velocity now, radial part included. Pointing the engine along it and
 * cutting when it is gone flies a combined circularise-and-turn burn.
 * Where the latitude is above the inclination, the due-east plane (the
 * nearest that passes overhead).
 */
export function velocityToGain(sim: Simulation, inc: number, out: Vec3 = vec3()): Vec3 {
  const s = sim.state
  const up = vec3(), east = vec3(), north = vec3()
  sim.localFrame(s.r, up, east, north)
  const lat = Math.asin(Math.max(-1, Math.min(1, up[2])))
  let beta = launchAzimuth(inc, lat)
  if (!Number.isFinite(beta)) beta = Math.PI / 2
  const cb = dot3(s.v, north) < 0 ? -Math.cos(beta) : Math.cos(beta)
  const v = Math.sqrt(sim.env.mu / len3(s.r))
  for (let i = 0; i < 3; i++) out[i] = v * (Math.sin(beta) * east[i]! + cb * north[i]!) - s.v[i]!
  return out
}

/**
 * Load relief: keep the commanded direction within α_max = budget / q of the
 * air-relative velocity.
 */
function limitAngleOfAttack(sim: Simulation, set: AutopilotSettings, d: Vec3): Vec3 {
  const q = sim.dynamicPressure()
  const va = sim.relativeVelocity()
  if (q < 50 || len3(va) < 40) return d
  const aMax = Math.min(Math.PI, set.qAlphaBudget / q)
  const a = angle3(va, d)
  if (a <= aMax) return d
  const axis = normalize3(cross3(va, d))
  const vHat = normalize3(va)
  return rotateAxis3(vHat, axis, aMax, d)
}

/** Point the vehicle: pitch above the horizon along a horizontal heading, with load relief. */
function steer(sim: Simulation, set: AutopilotSettings, pitch: number, heading: Readonly<Vec3>) {
  const up = normalize3(sim.state.r)
  const c = Math.cos(pitch), s = Math.sin(pitch)
  const d: Vec3 = [c * heading[0] + s * up[0], c * heading[1] + s * up[1], c * heading[2] + s * up[2]]
  sim.setTargetDirection(limitAngleOfAttack(sim, set, d))
}

/** The liquid stage that would burn next: S1 while it has fuel, else S2. */
function burnStage(sim: Simulation): StageId | null {
  const st = sim.state.stages
  if (st.s1.attached && st.s1.fuel > sim.residual('s1')) return 's1'
  if (st.s2.attached && st.s2.fuel > sim.residual('s2')) return 's2'
  // A departure stage under the probe (Act VI): its liquid engine relights for each burn.
  if (sim.departure && st.kick.attached && st.kick.fuel > 0) return 'kick'
  // A satellite on its own flies on its thrusters.
  if (st.sat.attached && st.sat.fuel > 0 && !st.s2.attached && !st.kick.attached) return 'sat'
  return null
}

/** One autopilot update. Call once per sim step, before sim.step(). */
export function autopilotStep(sim: Simulation, set: AutopilotSettings, mem: AutopilotMemory): void {
  const s = sim.state
  s.guided = false
  if (s.crashed || s.aborted || s.payloadDeployed) return
  const alt = sim.altitude

  if (set.autoStage) autoStage(sim, set, alt)

  if (set.profile === 'orbit-burn') {
    if (set.gravityTurn && !s.landed) orbitBurn(sim, set, mem)
    s.guided = autopilotFlying(mem)
    return
  }
  if (set.profile === 'booster') {
    if (set.gravityTurn && sim.boosterMode()) {
      mem.phase = s.booster.landed ? 'done' : 'return'
      boosterStep(sim, set.booster, mem.booster)
    }
    s.guided = autopilotFlying(mem)
    return
  }
  if (set.profile === 'plan') {
    if (set.gravityTurn && !s.landed && mem.phase !== 'entry') planStep(sim, set, mem)
    if (set.gravityTurn && sim.capsuleMode()) entryStep(sim, set, mem)
    s.guided = autopilotFlying(mem)
    return
  }

  if (set.gravityTurn) {
    switch (mem.phase) {
      case 'idle':
        if (!s.landed) mem.phase = 'vertical'
        break
      case 'vertical': {
        sim.setPitchTarget(Math.PI / 2)
        sim.setYawTarget(0)
        sim.setThrottle(1)
        if (set.profile === 'vertical') {
          if (!s.landed && sim.elements().apAlt >= set.targetAltitude) {
            sim.setThrottle(0)
            mem.phase = 'coast'
          }
        } else if (len3(sim.relativeVelocity()) > set.turnStartSpeed) {
          mem.phase = 'turn'
          mem.turnStartAlt = alt
        }
        break
      }
      case 'turn': {
        const pitch = Math.max(pitchProgram(alt, mem.turnStartAlt, set), climbHoldPitch(sim, set, alt))
        steer(sim, set, pitch, guidanceHeading(sim, set))
        sim.setThrottle(1)
        if (sim.elements().apAlt >= set.targetAltitude) {
          sim.setThrottle(0)
          mem.phase = 'coast'
        }
        break
      }
      default:
        break
    }
  } else if (set.circularize && mem.phase === 'idle' && !s.landed && s.throttle === 0 && alt > ATMOSPHERE_TOP) {
    // Player flew the ascent; circularize can still take over in vacuum.
    mem.phase = 'coast'
  }

  if (mem.phase === 'coast') coast(sim, set, mem, alt)
  if (mem.phase === 'circularize') circularize(sim, set, mem)
  s.guided = autopilotFlying(mem)
}

function autoStage(sim: Simulation, set: AutopilotSettings, alt: number) {
  // The booster coming home has nothing to drop: its guidance lights each burn.
  if (sim.boosterMode()) return
  if (sim.capsuleMode()) {
    // The canopies, each on its plan (the same one the entry predictions assume).
    const c = sim.state.capsule
    const falling = dot3(sim.state.v, sim.state.r) < 0
    const next = c.chutes.drogue.phase === 'stowed' && c.chutes.mains.phase === 'stowed' ? 'drogue' : c.chutes.mains.phase === 'stowed' ? 'mains' : null
    if (next && !c.splashed && chuteDue(next, alt, c.mach, c.q, falling)) sim.deployChute()
    return
  }
  const st = sim.state.stages
  if (st.boosters.attached && st.boosters.ignited && st.boosters.fuel <= 0) sim.separateBoosters()
  if (!st.boosters.attached && st.s1.attached && st.s1.ignited && st.s1.fuel <= sim.residual('s1')) sim.stage()
  if (sim.state.fairingAttached && alt > set.fairingAltitude && sim.dynamicPressure() < set.fairingMaxQ) {
    sim.jettisonFairing()
  }
}

function coast(sim: Simulation, set: AutopilotSettings, mem: AutopilotMemory, alt: number) {
  const el = sim.elements()
  if (set.profile === 'vertical') {
    // A hop: stay nose-up (top-ups below push straight up).
    sim.setPitchTarget(Math.PI / 2)
    sim.setYawTarget(0)
  } else {
    // Face the horizon along the inertial track, ready for the burn.
    const { vh } = radialSplit(sim)
    steer(sim, set, 0, normalize3(vh))
  }
  // Drag in the upper air bleeds Ap; top it up (on the way up: a falling hop has had its peak).
  const rising = set.profile !== 'vertical' || radialSplit(sim).vr > 0
  if (rising && alt < ATMOSPHERE_TOP && el.apAlt < set.targetAltitude - 500) sim.setThrottle(1)
  else sim.setThrottle(0)

  if (!set.circularize) return
  const id = burnStage(sim)
  if (!id) return
  const spec = sim.stageSpec(id)!
  const dv = circularizeAtApoapsisDv(el)
  const m = sim.mass()
  const isp = spec.engine.ispVac
  const burn = (m / spec.mdot) * (1 - Math.exp(-dv / (isp * G0)))
  mem.plannedDv = dv
  mem.plannedBurn = burn
  if (alt > ATMOSPHERE_TOP && el.timeToAp <= burn / 2) {
    if (!sim.state.stages[id].ignited) sim.ignite()
    sim.setThrottle(1)
    mem.phase = 'circularize'
    mem.lastE = el.e
  }
}

function circularize(sim: Simulation, set: AutopilotSettings, mem: AutopilotMemory) {
  const el = sim.elements()
  const { r, vr, vh } = radialSplit(sim)
  const mu = sim.env.mu
  // Velocity still to gain in the horizontal plane (target plane included).
  const heading = guidanceHeading(sim, set)
  const gain = targetVelocityGain(sim, set, Math.sqrt(mu / r))
  const dvRem = len3(gain)
  const along = dot3(gain, heading)

  const id = burnStage(sim)
  if (!id || along <= 0.02 || dvRem <= 0.05 || (el.e > mem.lastE && el.e < 0.003)) {
    sim.setThrottle(0)
    mem.phase = 'done'
    return
  }
  mem.lastE = el.e

  const spec = sim.stageSpec(id)!
  const m = sim.mass()
  const aT = (spec.mdot * spec.engine.ispVac * G0) / m

  // Hold altitude near the target while horizontal speed builds:
  // radial accel = (g − v_h²/r) − 2ζω·v_r − ω²·(r − r_target).
  const w = 1 / 40
  const rTarget = R_EARTH + set.targetAltitude
  const h = len3(vh)
  const aR = mu / (r * r) - (h * h) / r - 2 * w * vr - w * w * (r - rTarget)
  const sinP = Math.max(-0.6, Math.min(0.95, aR / aT))
  steer(sim, set, Math.asin(sinP), heading)

  // Trim throttle over the last ~2 s of the burn.
  const tail = aT * 2
  sim.setThrottle(dvRem < tail ? Math.max(0.02, dvRem / tail) : 1)
}

/**
 * Raise (or lower) apoapsis from orbit: hold prograde; while the engine burns,
 * trim the throttle over the last ~2 s and cut when Ap reaches the target.
 * Δv still needed here, burning along the velocity: vis-viva for the orbit
 * through this point with the target as its far apsis.
 */
function orbitBurn(sim: Simulation, set: AutopilotSettings, mem: AutopilotMemory) {
  if (mem.phase === 'done') return
  mem.phase = 'prograde'
  const s = sim.state
  sim.setTargetDirection(normalize3(s.v))
  const id = burnStage(sim)
  if (!id || !sim.isBurning(id)) return
  const el = sim.elements()
  const r = len3(s.r)
  const rt = R_EARTH + set.targetAltitude
  if (el.apAlt >= set.targetAltitude || rt <= r) {
    sim.setThrottle(0)
    mem.phase = 'done'
    return
  }
  const dvRem = Math.max(0, Math.sqrt(sim.env.mu * (2 / r - 2 / (r + rt))) - len3(s.v))
  const spec = sim.stageSpec(id)!
  const aT = (spec.mdot * spec.engine.ispVac * G0) / sim.mass()
  const tail = aT * 2
  sim.setThrottle(dvRem < tail ? Math.max(0.02, dvRem / tail) : 1)
}

/**
 * The quantity a planned burn cuts on now, and its target: an orbit quantity
 * against the plan's value, or ('circular') the horizontal speed h/r against
 * the circular speed √(μ/r) here.
 */
function planCut(sim: Simulation, el: OrbitElements, burn: PlannedBurn): { q: number; target: number } {
  const kind = burn.cut.kind
  if (kind === 'vgo') return { q: len3(velocityToGain(sim, burn.cut.value)), target: 0 }
  if (kind === 'c3') {
    const s = sim.state
    return { q: dot3(s.v, s.v) - (2 * sim.env.mu) / len3(s.r), target: burn.cut.value }
  }
  if (kind === 'circular') {
    const r = len3(sim.state.r)
    return { q: el.h / r, target: Math.sqrt(sim.env.mu / r) }
  }
  const q = kind === 'apAlt' ? (Number.isFinite(el.apAlt) ? el.apAlt : Infinity) : kind === 'peAlt' ? el.peAlt : el.period
  return { q, target: burn.cut.value }
}

/** Semi-major axis a burn at radius r must reach to make its cut quantity equal the target. */
function planTargetA(r: number, burn: PlannedBurn, mu: number, radius = R_EARTH): number {
  if (burn.cut.kind === 'period') return Math.cbrt(mu * (burn.cut.value / (2 * Math.PI)) ** 2)
  if (burn.cut.kind === 'circular' || burn.cut.kind === 'vgo') return r
  // An along-track burn at r leaves r as one apsis; the target sets the other.
  if (burn.cut.kind === 'c3') return -mu / burn.cut.value
  return (r + radius + burn.cut.value) / 2
}

/** Seconds until the planned burn point (centre), from now. */
function timeToBurnPoint(sim: Simulation, el: OrbitElements, burn: PlannedBurn): number {
  if (burn.at.kind === 'time') return burn.at.t - sim.met
  if (burn.at.kind === 'soi') return sim.state.body === burn.at.body ? 0 : Infinity
  if (burn.at.kind === 'apoapsis' || burn.at.kind === 'periapsis') {
    let t = burn.at.kind === 'apoapsis' ? el.timeToAp : el.timeToPe
    // A later pass: whole periods on (the mission clock is sim.met).
    const after = burn.at.after
    if (after !== undefined && Number.isFinite(el.period) && el.period > 0) while (sim.met + t < after) t += el.period
    return t
  }
  const du = (((burn.at.u - el.argLat) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
  return timeOfFlight(el.a, el.e, el.nu, el.nu + du, sim.env.mu)
}

/** Radius at the planned burn point, m. */
function radiusAtBurnPoint(sim: Simulation, el: OrbitElements, burn: PlannedBurn): number {
  if (burn.at.kind === 'apoapsis') return el.ra
  if (burn.at.kind === 'periapsis') return el.rp
  if (burn.at.kind === 'time' || burn.at.kind === 'soi') return len3(sim.state.r)
  const nu = el.nu + (burn.at.u - el.argLat)
  return (el.a * (1 - el.e * el.e)) / (1 + el.e * Math.cos(nu))
}

/**
 * Fly the planned burns: hold the nose along (or against) the velocity, light
 * the engine half a burn before the burn point, trim over the last ~2 s and
 * cut when the orbit quantity reaches its target; then the next burn.
 */
function planStep(sim: Simulation, set: AutopilotSettings, mem: AutopilotMemory) {
  if (mem.phase === 'done') return
  const s = sim.state
  const burn = set.plan[mem.burnIndex]
  if (burn?.stage === 'kick') {
    kickStep(sim, set, mem, burn)
    return
  }
  // The probe's own engine (Act VI): the departure stage under it goes first.
  if (burn?.stage === 'sat' && s.stages.kick.attached && sim.departure && !sim.isBurning('kick')) {
    sim.setThrottle(0)
    sim.dropDeparture()
  }
  const id = burn?.stage === 'sat' ? (s.stages.sat.attached && s.stages.sat.fuel > 0 && !s.stages.kick.attached ? 'sat' : null) : burnStage(sim)
  if (burn && id && (burn.cut.kind === 'aim' || burn.cut.kind === 'lambert')) {
    steeredBurn(sim, set, mem, burn, id)
    return
  }
  if (!burn || !id) {
    sim.setThrottle(0)
    mem.phase = 'done'
    mem.nextBurnAt = Infinity
    return
  }
  const el = sim.elements()
  const mu = sim.env.mu
  const { q, target } = planCut(sim, el, burn)
  const spec = sim.stageSpec(id)!
  const m = sim.mass()
  const aT = (spec.mdot * spec.engine.ispVac * G0) / m
  const vgo = burn.cut.kind === 'vgo'
  const vHat = normalize3(s.v)
  const point = () => sim.setTargetDirection(vgo ? normalize3(velocityToGain(sim, burn.cut.value)) : mem.burnDir > 0 ? vHat : [-vHat[0], -vHat[1], -vHat[2]])

  if (mem.phase !== 'prograde') {
    mem.phase = 'wait'
    // Δv and burn time at the burn point, from vis-viva on the orbit as it is.
    const rb = radiusAtBurnPoint(sim, el, burn)
    const vTarget = visViva(rb, planTargetA(rb, burn, mu, sim.radius), mu)
    const vThere = visViva(rb, el.a, mu)
    // Speed up or slow down at the burn point (the same sign as the orbit quantity's change).
    mem.burnDir = vTarget > vThere ? 1 : -1
    point()
    // A v_go burn also turns the plane: the third side of the velocity triangle.
    const dv = vgo ? combinedBurn(vThere, vTarget, Math.abs(el.inc - burn.cut.value)) : Math.abs(vTarget - vThere)
    mem.lastE = Infinity
    const duration = (m / spec.mdot) * (1 - Math.exp(-dv / (spec.engine.ispVac * G0)))
    const tTo = timeToBurnPoint(sim, el, burn)
    mem.plannedDv = dv
    mem.plannedBurn = duration
    mem.nextBurnAt = s.t + tTo - duration / 2
    // The pilot lit the engine: the burn starts here.
    if (sim.isBurning(id) || tTo <= duration / 2) {
      if (!s.stages[id].ignited) sim.ignite()
      sim.setThrottle(1)
      mem.phase = 'prograde'
      mem.nextBurnAt = Infinity
    } else {
      sim.setThrottle(0)
    }
    return
  }

  // Burning.
  point()
  // A v_go burn ends when none is left, or as soon as it stops shrinking (the last step overshot).
  const over = vgo ? q < VGO_DONE || q > mem.lastE : mem.burnDir * (q - target) >= 0
  if (over) {
    sim.setThrottle(0)
    mem.burnIndex++
    mem.phase = mem.burnIndex < set.plan.length ? 'wait' : 'done'
    return
  }
  mem.lastE = q
  const r = len3(s.r)
  const dvRem = vgo ? q : Math.abs(visViva(r, planTargetA(r, burn, mu, sim.radius), mu) - len3(s.v))
  const tail = aT * 2
  sim.setThrottle(dvRem < tail ? Math.max(0.02, dvRem / tail) : 1)
}

/**
 * A correction burn's direction now (unit, into `out`) and the Δv still to
 * go, m/s (NaN when there is no answer).
 * - 'aim': across the velocity, away from the central body (burnDir +1:
 *   the miss grows) or toward it. On an approach the impact parameter is
 *   b = h / v∞, and a push δv across the velocity at a distance |r·v̂|
 *   along the track changes h by |r·v̂|·δv, so δv = |b_target − b| · v∞ / |r·v̂|,
 *   with b_target = r_p √(1 + 2μ / (r_p v∞²)).
 * - 'lambert': the velocity still to gain for the Lambert arc from here to
 *   the target body (plus the aim offset) at the planned mission time.
 */
function correction(sim: Simulation, burn: PlannedBurn, mem: AutopilotMemory, out: Vec3): number {
  const s = sim.state
  const mu = sim.env.mu
  if (burn.cut.kind === 'aim') {
    const vHat = normalize3(s.v)
    const rv = dot3(s.r, vHat)
    for (let i = 0; i < 3; i++) out[i] = s.r[i]! - rv * vHat[i]!
    // Dead centre: any side will do (the one toward the ecliptic north).
    if (len3(out) < 1) cross3(vHat, ECLIPTIC_NORMAL, out)
    normalize3(out, out)
    for (let i = 0; i < 3; i++) out[i] = out[i]! * mem.burnDir
    const v2 = dot3(s.v, s.v)
    const vInf = Math.sqrt(Math.max(v2 - (2 * mu) / len3(s.r), 0.01 * v2))
    const rpT = sim.radius + burn.cut.value
    const bT = rpT * Math.sqrt(1 + (2 * mu) / (rpT * vInf * vInf))
    const b = len3(cross3(s.r, s.v)) / vInf
    return (Math.abs(bT - b) * vInf) / Math.max(Math.abs(rv), 1)
  }
  const tof = burn.cut.value - sim.met
  if (!burn.target || !(tof > 60)) return NaN
  const p = bodyState(burn.target.body, s.body, sim.epoch + s.t + tof).r
  const o = burn.target.offset
  if (o) for (let i = 0; i < 3; i++) p[i] = p[i]! + o[i]!
  const sol = lambertUV(s.r, p, tof, mu, ECLIPTIC_NORMAL)
  if (!sol) return NaN
  for (let i = 0; i < 3; i++) out[i] = sol.v1[i]! - s.v[i]!
  const dv = len3(out)
  normalize3(out, out)
  return dv
}

/**
 * A correction burn (Act VI): 'aim' moves the periapsis of the approach,
 * 'lambert' puts the vehicle on the arc that meets the target body. It
 * lights at its point (once the nose is on the burn direction) and steers
 * along the correction all through; 'aim' cuts as the periapsis altitude
 * crosses its target, 'lambert' when the Δv to go is gone (within one step
 * of the engine: under warp a low-thrust burn is checked once a frame).
 */
function steeredBurn(sim: Simulation, set: AutopilotSettings, mem: AutopilotMemory, burn: PlannedBurn, id: StageId) {
  const s = sim.state
  const spec = sim.stageSpec(id)!
  const m = sim.mass()
  const isp = spec.engine.ispVac
  const aT = (spec.mdot * isp * G0) / m
  const el = sim.elements()
  const aim = burn.cut.kind === 'aim'
  const dir = vec3()
  const next = () => {
    sim.setThrottle(0)
    mem.burnIndex++
    mem.phase = mem.burnIndex < set.plan.length ? 'wait' : 'done'
    mem.nextBurnAt = Infinity
  }
  if (mem.phase !== 'prograde') {
    mem.phase = 'wait'
    if (aim) mem.burnDir = el.peAlt < burn.cut.value ? 1 : -1
    const dv = correction(sim, burn, mem, dir)
    const tTo = timeToBurnPoint(sim, el, burn)
    mem.plannedDv = Number.isFinite(dv) ? dv : 0
    mem.plannedBurn = Number.isFinite(dv) ? (m / spec.mdot) * (1 - Math.exp(-dv / (isp * G0))) : 0
    mem.nextBurnAt = s.t + Math.max(0, tTo)
    if (tTo > 0) {
      if (Number.isFinite(dv)) sim.setTargetDirection(dir)
      sim.setThrottle(0)
      return
    }
    // Due: nothing to correct (or no answer) passes on to the next burn.
    if (!Number.isFinite(dv) || dv < VGO_DONE) return next()
    sim.setTargetDirection(dir)
    if (sim.isBurning(id) || angle3(sim.axis(), dir) < 1 * DEG) {
      if (!s.stages[id].ignited) sim.ignite()
      sim.setThrottle(1)
      mem.phase = 'prograde'
      mem.nextBurnAt = Infinity
      mem.lastE = Infinity
      mem.lastT = s.t
    } else {
      sim.setThrottle(0)
    }
    return
  }
  const dv = correction(sim, burn, mem, dir)
  // Time between two looks: one step, or one frame under warp (a low-thrust burn on rails).
  const span = Math.max(0.02, s.t - mem.lastT)
  mem.lastT = s.t
  const done = !Number.isFinite(dv) || (aim ? mem.burnDir * (el.peAlt - burn.cut.value) >= 0 : dv < VGO_DONE || dv > mem.lastE + aT * span + 0.01)
  if (done) return next()
  mem.lastE = dv
  sim.setTargetDirection(dir)
  // Throttle back so the next look does not overshoot: what is left over the last ~2 s, or over one look.
  const tail = aT * Math.max(2, span)
  sim.setThrottle(dv < tail ? Math.max(0.02, dv / tail) : 1)
}

/**
 * A planned burn on the solid kick motor: drop Stage 2, hold the nose along
 * (or against) the velocity, light the motor half its burn time before the
 * point and let it burn out. Its Δv is whatever its load gives: nothing here
 * can cut it short.
 */
function kickStep(sim: Simulation, set: AutopilotSettings, mem: AutopilotMemory, burn: PlannedBurn) {
  const s = sim.state
  const kick = s.stages.kick
  const spec = sim.stageSpec('kick')
  const vHat = normalize3(s.v)
  // A v_go burn points along the velocity still to gain all through: what the load cannot reach is left over along it.
  const point = () =>
    sim.setTargetDirection(burn.cut.kind === 'vgo' ? normalize3(velocityToGain(sim, burn.cut.value)) : mem.burnDir > 0 ? vHat : [-vHat[0], -vHat[1], -vHat[2]])
  if (mem.phase === 'prograde') {
    point()
    if (!sim.isBurning('kick')) {
      mem.burnIndex++
      mem.phase = mem.burnIndex < set.plan.length ? 'wait' : 'done'
    }
    return
  }
  if (sim.isBurning('kick')) {
    // The pilot lit it: the burn is on.
    mem.phase = 'prograde'
    mem.nextBurnAt = Infinity
    point()
    return
  }
  if (!spec || !kick.attached || kick.ignited || kick.fuel <= 0) {
    mem.phase = 'done'
    mem.nextBurnAt = Infinity
    return
  }
  if (s.stages.s2.attached) {
    // Stage 2 stays behind: its engine off, it drifts away on the transfer orbit.
    sim.setThrottle(0)
    sim.separateStage2()
  }
  const el = sim.elements()
  mem.phase = 'wait'
  const cut = planCut(sim, el, burn)
  mem.burnDir = cut.q < cut.target ? 1 : -1
  point()
  const m = sim.mass()
  const duration = kick.fuel / spec.mdot
  mem.plannedDv = spec.engine.ispVac * G0 * Math.log(m / (m - kick.fuel))
  mem.plannedBurn = duration
  const tTo = timeToBurnPoint(sim, el, burn)
  mem.nextBurnAt = s.t + tTo - duration / 2
  if (tTo <= duration / 2) {
    sim.ignite()
    mem.phase = 'prograde'
    mem.nextBurnAt = Infinity
  }
}
/**
 * The capsule's way home, once the planned burns are done: above the air,
 * hold the heat shield forward (the axis against the velocity); in the air,
 * the capsule flies itself trimmed and the autopilot sets only the bank:
 * lift up, or the guidance's answer for the target.
 */
function entryStep(sim: Simulation, set: AutopilotSettings, mem: AutopilotMemory) {
  if (mem.phase !== 'entry' && mem.phase !== 'done' && mem.phase !== 'idle') return
  const s = sim.state
  if (s.capsule.splashed) {
    mem.phase = 'done'
    return
  }
  mem.phase = 'entry'
  if (sim.altitude >= ATMOSPHERE_TOP) {
    const v = normalize3(s.v)
    sim.setTargetDirection([-v[0], -v[1], -v[2]])
  }
  const target = set.entry.target
  sim.setBankTarget(set.entry.mode === 'target' && target ? guideBank(sim, target, mem.guidance) : 0)
}