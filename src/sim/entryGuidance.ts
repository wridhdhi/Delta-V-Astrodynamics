/**
 * Capsule entry guidance (Act IV): steer the splash point onto a target by
 * rolling the lift vector, a numeric predictor-corrector in the spirit of
 * the Apollo and Orion entry guidance.
 *
 * Downrange: every few seconds, predict the rest of the flight (entry.ts)
 * with the in-plane share of the lift, cos φ, held constant, and solve for
 * the cos φ that puts the splash point level with the target (more lift up
 * flies further). Crossrange: the sideways share of the lift, sin φ, swings
 * the track left or right; its sign is reversed whenever the predicted
 * splash drifts past a deadband from the target, and the deadband narrows
 * as the range to go shrinks, so the reversals converge on the target.
 *
 * Pure TS: reads the sim state, returns a bank command.
 */
import { DEG, R_EARTH } from './constants'
import { ENTRY_INTERFACE, predictEntry, type EntryPrediction } from './entry'
import type { Simulation } from './simulation'
import type { Vec3 } from './vec3'

/** A point on the ground, Earth-fixed (the sites' meridian is longitude 0 at t = 0). */
export interface EntryTarget {
  latitudeDeg: number
  longitudeDeg: number
}

export interface GuidanceMemory {
  /** Sim time of the next prediction. */
  nextT: number
  /** In-plane lift share cos φ and the side the lift leans (+1 right). */
  cosBank: number
  sign: 1 | -1
  /** Last prediction's splash error, m: downrange (+ past the target) and crossrange (+ right of it), and the range still to fly. */
  downrange: number
  crossrange: number
  rangeToGo: number
  reversals: number
}

/** Lift-up share at the start: 60° of bank leaves room to steer both ways. */
export const NOMINAL_COS_BANK = 0.5
/** Most lift down the guidance asks for (cos φ). Lift fully down would multiply the deceleration. */
const COS_MIN = -0.3
/** Seconds between predictions. */
const UPDATE_S = 4
/** Below this Mach the capsule makes no useful lift: the bank is left alone. */
const MACH_MIN = 1.5
/** Crossrange deadband: this share of the range to go, between the bounds, m. */
const DEADBAND_SHARE = 0.04
const DEADBAND_MIN = 500
const DEADBAND_MAX = 25_000

export function createGuidanceMemory(): GuidanceMemory {
  return { nextT: -Infinity, cosBank: NOMINAL_COS_BANK, sign: 1, downrange: NaN, crossrange: NaN, rangeToGo: NaN, reversals: 0 }
}

/** Earth-fixed unit vector of a target. */
function targetUnit(g: EntryTarget): Vec3 {
  const la = g.latitudeDeg * DEG, lo = g.longitudeDeg * DEG
  return [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)]
}

/** Earth-fixed unit vector under inertial r at time t. */
function groundUnit(r: Readonly<Vec3>, t: number, omega: number): Vec3 {
  const c = Math.cos(omega * t), s = Math.sin(omega * t)
  const x = c * r[0] + s * r[1], y = -s * r[0] + c * r[1], z = r[2]
  const n = Math.hypot(x, y, z) || 1
  return [x / n, y / n, z / n]
}

/**
 * Splash error of a prediction against the target, m: downrange (+ past it,
 * along the track from here) and crossrange (+ to the right of the track).
 */
export function splashError(
  p: Pick<EntryPrediction, 'r' | 't'>,
  from: Readonly<Vec3>,
  t: number,
  target: EntryTarget,
  omega: number,
): { downrange: number; crossrange: number } {
  const P = groundUnit(p.r, p.t, omega)
  const G = groundUnit(from, t, omega)
  const T = targetUnit(target)
  // Track direction at the splash point: along the great circle from here to it.
  const k = G[0] * P[0] + G[1] * P[1] + G[2] * P[2]
  let ax = P[0] * k - G[0], ay = P[1] * k - G[1], az = P[2] * k - G[2]
  const al = Math.hypot(ax, ay, az) || 1
  ax /= al
  ay /= al
  az /= al
  // Right of the track: along × up.
  const rx = ay * P[2] - az * P[1], ry = az * P[0] - ax * P[2], rz = ax * P[1] - ay * P[0]
  const dx = P[0] - T[0], dy = P[1] - T[1], dz = P[2] - T[2]
  return { downrange: R_EARTH * (dx * ax + dy * ay + dz * az), crossrange: R_EARTH * (dx * rx + dy * ry + dz * rz) }
}

/** Ground distance from the point under r (time t) to the target, m. */
export function rangeTo(r: Readonly<Vec3>, t: number, target: EntryTarget, omega: number): number {
  const G = groundUnit(r, t, omega)
  const T = targetUnit(target)
  const cx = G[1] * T[2] - G[2] * T[1], cy = G[2] * T[0] - G[0] * T[2], cz = G[0] * T[1] - G[1] * T[0]
  return R_EARTH * Math.atan2(Math.hypot(cx, cy, cz), G[0] * T[0] + G[1] * T[1] + G[2] * T[2])
}

/**
 * The bank command, rad (+ right), for the capsule now. Re-plans every few
 * seconds below the entry interface while the capsule still flies fast
 * enough to make lift; in between it holds the last answer.
 */
export function guideBank(sim: Simulation, target: EntryTarget, g: GuidanceMemory): number {
  const s = sim.state
  const c = s.capsule
  const alt = sim.altitude
  const lifting = alt < ENTRY_INTERFACE && c.mach >= MACH_MIN && c.chutes.drogue.phase === 'stowed' && c.chutes.mains.phase === 'stowed'
  if (lifting && s.t >= g.nextT) {
    g.nextT = s.t + UPDATE_S
    const mu = sim.env.mu, omega = sim.env.rotationRate
    const m = sim.mass()
    const downrange = (cos: number): number => {
      const p = predictEntry(s.r, s.v, s.t, mu, omega, { bank: Math.acos(cos), chutes: true, stopAt: 'ground', dt: 1, sideLift: false, mass: m, maxTime: 3_600 })
      const e = splashError(p, s.r, s.t, target, omega)
      g.crossrange = e.crossrange
      return e.downrange
    }
    // Downrange error falls as cos φ grows (more lift up, longer flight): bracket, then regula falsi.
    let lo = COS_MIN, hi = 1
    let fLo = downrange(lo), fHi = downrange(hi)
    let cos: number
    if (fHi <= 0) cos = 1
    else if (fLo >= 0) cos = COS_MIN
    else {
      cos = g.cosBank
      for (let i = 0; i < 5; i++) {
        cos = Math.min(hi, Math.max(lo, lo - (fLo * (hi - lo)) / (fHi - fLo)))
        const f = downrange(cos)
        if (Math.abs(f) < 200) break
        if (f < 0) {
          lo = cos
          fLo = f
        } else {
          hi = cos
          fHi = f
        }
      }
    }
    // The crossrange of the solution (its last prediction), with no sideways lift from here on.
    g.downrange = downrange(cos)
    g.cosBank = cos
    g.rangeToGo = rangeTo(s.r, s.t, target, omega)
    const band = Math.min(DEADBAND_MAX, Math.max(DEADBAND_MIN, DEADBAND_SHARE * g.rangeToGo))
    // Leaning right moves the splash right: reverse once it lies past the band on that side.
    if ((g.sign > 0 && g.crossrange > band) || (g.sign < 0 && g.crossrange < -band)) {
      g.sign = g.sign > 0 ? -1 : 1
      g.reversals++
    }
  }
  return g.sign * Math.acos(Math.max(-1, Math.min(1, g.cosBank)))
}

/** The most bank the guidance asks for, rad (lift partly down). */
export const MAX_GUIDED_BANK = Math.acos(COS_MIN)
