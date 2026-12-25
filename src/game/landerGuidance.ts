/**
 * Act VII guidance: the lander's flight computer. It reads the sim's own
 * state each step (no knowledge the craft could not have: position,
 * velocity, mass, radar altitude) and commands the throttle and the thrust
 * direction (sim.setLanderAim); the sim turns the craft at its slew rate.
 *
 * Powered descent from orbit (Heron, 7.1): braking on explicit "E-guidance"
 * (a linear acceleration profile in each axis that meets a target position
 * and velocity at time-to-go T: a = 6(r_T − r)/T² − (4v + 2v_T)/T − g),
 * to a low gate above the site, then a terminal descent at a rate set by
 * the radar altitude, nulling the drift over the ground.
 *
 * Powered landing under a parachute (Kite, 7.2): after the backshell
 * separation, a constant-deceleration burn to a hover point just above the
 * ground, then the same terminal descent.
 *
 * Ascent (Heron's ascent stage, 7.4): fixed thrust, a short vertical rise,
 * then the same explicit law in the vertical channel (height and climb rate
 * at burnout), the rest of the thrust horizontal; cut-off when the coast
 * reaches the target apolune.
 *
 * SI units, rad.
 */
import { DEG } from '@/sim/constants'
import type { Simulation } from '@/sim/simulation'
import { add3, cross3, dot3, len3, normalize3, reject3, rotateZ3, scale3, sub3, vec3, type Vec3 } from '@/sim/vec3'

/** Explicit braking hands over to the terminal descent this long before its time-to-go runs out, s. */
export const BRAKE_HANDOVER_S = 2
/** The braking phase aims for this low gate above the site: height, m, and sink rate, m/s. */
export const LOW_GATE_M = 120
export const LOW_GATE_SINK = 3
/** Terminal descent: sink rate = height / this, between the limits below, m/s. */
export const SINK_TAU_S = 30
export const SINK_MIN = 0.8
export const SINK_MAX = 4
/** Tilt allowed in the terminal descent above / below 20 m, rad. */
export const TERMINAL_TILT = 20 * DEG
export const FINAL_TILT = 3 * DEG
/** The terminal descent flies back to the site from at most this far, m (beyond it, it lands where it is). */
export const DIVERT_MAX_M = 300

export interface Command {
  /** Throttle 0..1 (0 = engine off). */
  throttle: number
  /** Thrust direction, inertial unit vector (null: hold). */
  aim: Vec3 | null
}

/** Site position at time t: body-fixed point `site0` (inertial at t = 0) turned with the body, m. */
export function siteAt(site0: Readonly<Vec3>, w: number, t: number, out: Vec3 = vec3()): Vec3 {
  return rotateZ3(site0, w * t, out)
}

/** Ground distance from the point under r to the site, m (great circle on the body's radius). */
export function groundRange(r: Readonly<Vec3>, site: Readonly<Vec3>, radius: number): number {
  const c = dot3(r, site) / (len3(r) * len3(site))
  return radius * Math.acos(Math.max(-1, Math.min(1, c)))
}

/** Full-throttle acceleration the active engine gives the craft now, m/s². */
export function maxAccel(sim: Simulation): number {
  const id = sim.state.stages.kick.attached ? 'kick' : 'sat'
  const spec = sim.stageSpec(id)
  return spec ? spec.thrustVac / sim.mass() : 0
}

/**
 * Turn a commanded acceleration into throttle and aim, inside what the
 * engine gives: the vertical part (holding height) first, then as much of
 * the horizontal as is left.
 */
export function toCommand(a: Readonly<Vec3>, up: Readonly<Vec3>, aMax: number): Command {
  const n = len3(a)
  if (!(aMax > 0) || !(n > 1e-9)) return { throttle: 0, aim: null }
  if (n <= aMax) return { throttle: n / aMax, aim: normalize3(a) }
  const av = dot3(a, up)
  const ah = reject3(a, up)
  const hn = len3(ah)
  if (Math.abs(av) >= aMax || hn < 1e-9) return { throttle: 1, aim: scale3(up, Math.sign(av) || 1) }
  const k = Math.sqrt(aMax * aMax - av * av) / hn
  return { throttle: 1, aim: normalize3(add3(scale3(up, av), scale3(ah, k))) }
}

/** Gravity at r, m/s² (vector). */
function gravity(r: Readonly<Vec3>, mu: number): Vec3 {
  const d = len3(r)
  return scale3(r, -mu / (d * d * d))
}

/** Velocity over the ground (the body turning at w about z), m/s. */
function groundVelocity(sim: Simulation): Vec3 {
  return sim.relativeVelocity(vec3())
}

/**
 * Explicit braking: the acceleration that brings the craft to rT, vT in T s
 * on a linear acceleration profile, less gravity (what the engine must
 * give).
 */
export function explicitAccel(r: Readonly<Vec3>, v: Readonly<Vec3>, rT: Readonly<Vec3>, vT: Readonly<Vec3>, T: number, mu: number): Vec3 {
  const dr = sub3(rT, r)
  const a = scale3(dr, 6 / (T * T))
  const b = add3(scale3(v, 4), scale3(vT, 2))
  const out = sub3(a, scale3(b, 1 / T))
  return sub3(out, gravity(r, mu))
}

/** Braking: the low gate above the site at the end of time-to-go T (position and velocity, inertial). */
export function lowGate(site0: Readonly<Vec3>, w: number, tEnd: number): { r: Vec3; v: Vec3 } {
  const s = siteAt(site0, w, tEnd)
  const up = normalize3(s)
  const r = add3(s, scale3(up, LOW_GATE_M))
  const vg = cross3([0, 0, w], r)
  return { r, v: add3(vg, scale3(up, -LOW_GATE_SINK)) }
}

/** Time-to-go a braking burn starts with: a linear slow-down over the range to the low gate, s. */
export function brakingTime(rangeM: number, groundSpeed: number): number {
  return (2 * rangeM) / Math.max(1, groundSpeed)
}

/** Sink rate the terminal descent holds at height h, m/s (positive down). */
export function sinkRate(h: number): number {
  return Math.min(SINK_MAX, Math.max(SINK_MIN, h / SINK_TAU_S))
}

/**
 * Terminal descent: hold the sink rate for the radar altitude, null the
 * drift over the ground and fly back to the site when it is close (within
 * DIVERT_MAX_M), with the tilt kept small near the ground. Returns the
 * engine's acceleration.
 */
export function terminalAccel(sim: Simulation, site: Readonly<Vec3> | null): Vec3 {
  const s = sim.state
  const up = normalize3(s.r)
  const vr = groundVelocity(sim)
  const vz = dot3(vr, up)
  const vh = reject3(vr, up)
  const h = sim.altitude
  const vi = reject3(s.v, up)
  const r = len3(s.r)
  const gEff = sim.env.mu / (r * r) - dot3(vi, vi) / r
  const az = gEff + 1.2 * (-sinkRate(h) - vz)
  let ah = scale3(vh, -0.6)
  if (site) {
    const off = reject3(sub3(site, s.r), up)
    const d = len3(off)
    if (d < DIVERT_MAX_M && h > 15) ah = add3(ah, scale3(off, 0.04))
  }
  const tilt = h > 20 ? TERMINAL_TILT : FINAL_TILT
  const hMax = Math.max(0, az) * Math.tan(tilt)
  const hn = len3(ah)
  if (hn > hMax) ah = scale3(ah, hMax / hn)
  return add3(scale3(up, Math.max(0, az)), ah)
}

/**
 * Powered landing from under a canopy (Mars): a constant deceleration that
 * stops the fall at `hoverM` above the ground with the sink rate SINK_MIN,
 * and the drift nulled on the same time-to-go. Below it, the terminal law.
 */
export function suicideAccel(sim: Simulation, hoverM: number): Vec3 {
  const s = sim.state
  const up = normalize3(s.r)
  const vr = groundVelocity(sim)
  const vz = dot3(vr, up)
  const vh = reject3(vr, up)
  const h = sim.altitude - hoverM
  const r = len3(s.r)
  const g = sim.env.mu / (r * r)
  if (h <= 1 || vz >= -SINK_MIN) return terminalAccel(sim, null)
  const sink = -vz
  const az = g + (sink * sink - SINK_MIN * SINK_MIN) / (2 * h)
  const tgo = (2 * h) / (sink + SINK_MIN)
  return add3(scale3(up, az), scale3(vh, -1 / Math.max(2, tgo)))
}

/**
 * Ascent (fixed thrust): vertical to `riseM`, then the explicit law in the
 * vertical channel to the burnout height and zero climb rate after the
 * time-to-go (from the rocket equation for the horizontal speed still to
 * gain), the rest of the thrust along the ground track. Returns the thrust
 * direction.
 */
export function ascentAim(sim: Simulation, opts: { riseM: number; burnoutM: number; vTarget: number; east: Readonly<Vec3> }): Vec3 {
  const s = sim.state
  const up = normalize3(s.r)
  const h = sim.altitude
  if (h < opts.riseM) return up
  const vz = dot3(s.v, up)
  const vhVec = reject3(s.v, up)
  const fwd = len3(vhVec) > 10 ? normalize3(vhVec) : normalize3(reject3(opts.east, up))
  const vh = dot3(s.v, fwd)
  const aMax = maxAccel(sim)
  const spec = sim.stageSpec('sat')
  const ve = spec ? spec.thrustVac / spec.mdot : 3_000
  const m = sim.mass()
  const dvGo = Math.max(1, opts.vTarget - vh)
  const tgo = Math.max(5, ((m * ve) / (aMax * m)) * (1 - Math.exp(-dvGo / ve)))
  const r = len3(s.r)
  const gEff = sim.env.mu / (r * r) - (vh * vh) / r
  let av = (6 * (opts.burnoutM - h)) / (tgo * tgo) - (4 * vz) / tgo + gEff
  av = Math.max(-0.5 * aMax, Math.min(0.9 * aMax, av))
  const ah = Math.sqrt(Math.max(0, aMax * aMax - av * av))
  return normalize3(add3(scale3(up, av), scale3(fwd, ah)))
}
