/**
 * Lambert's problem: the orbit that joins two positions in a given time.
 * Universal variables (Bate, Mueller & White; Vallado algorithm 58): the
 * time of flight grows monotonically with ψ = χ²/a on a zero-revolution
 * transfer, so bisection on ψ is robust everywhere (no starting guess, no
 * Newton overshoot), then the f and g functions give the two velocities.
 * Pure TypeScript, SI units.
 */
import { stumpffC, stumpffS } from './conics'
import { cross3, dot3, len3, type Vec3 } from './vec3'

export interface LambertSolution {
  /** Velocity leaving r1 and arriving at r2, m/s. */
  v1: Vec3
  v2: Vec3
  /** Transfer angle, rad (0..2π, prograde about the reference normal). */
  dnu: number
  /** Semi-major axis of the transfer orbit, m (negative: hyperbolic). */
  a: number
  /** Bisection steps used. */
  iterations: number
}

/** Stumpff functions c₂(ψ), c₃(ψ). */
export function stumpff(psi: number): { c2: number; c3: number } {
  if (psi > 1e-3) {
    const s = Math.sqrt(psi)
    return { c2: (1 - Math.cos(s)) / psi, c3: (s - Math.sin(s)) / (s * psi) }
  }
  if (psi < -1e-3) {
    const s = Math.sqrt(-psi)
    return { c2: (1 - Math.cosh(s)) / psi, c3: (Math.sinh(s) - s) / (s * -psi) }
  }
  // Series about 0 (the closed forms lose digits to cancellation here).
  const p2 = psi * psi
  return { c2: 0.5 - psi / 24 + p2 / 720 - (p2 * psi) / 40_320, c3: 1 / 6 - psi / 120 + p2 / 5040 - (p2 * psi) / 362_880 }
}

const TWO_PI = 2 * Math.PI

/**
 * Solve Lambert's problem for a zero-revolution transfer from r1 to r2 in
 * tof seconds. The transfer runs prograde about `normal` (default +z: the
 * sense of an Earth orbit with i < 90°): the short way when r1 × r2 points
 * along it, the long way otherwise. Returns null when no solution exists
 * (tof ≤ 0, too short for a long-way transfer, or r1 and r2 exactly
 * opposite, where the plane is undefined).
 */
export function solveLambert(r1: Readonly<Vec3>, r2: Readonly<Vec3>, tof: number, mu: number, normal: Readonly<Vec3> = [0, 0, 1]): LambertSolution | null {
  if (!(tof > 0)) return null
  const R1 = len3(r1), R2 = len3(r2)
  const cosNu = Math.max(-1, Math.min(1, dot3(r1, r2) / (R1 * R2)))
  const prograde = dot3(cross3(r1, r2), normal) >= 0
  const dnu = prograde ? Math.acos(cosNu) : TWO_PI - Math.acos(cosNu)
  const sinNu = Math.sin(dnu)
  // r1 and r2 opposite (or the same point): no unique plane.
  if (Math.abs(sinNu) < 1e-10 || 1 - cosNu < 1e-14) return null
  const A = sinNu * Math.sqrt((R1 * R2) / (1 - cosNu))
  const sqMu = Math.sqrt(mu)

  /** Time of flight for ψ (−∞ where y < 0: no orbit, too short). */
  const tofAt = (psi: number): { t: number; y: number; c2: number } => {
    const { c2, c3 } = stumpff(psi)
    const y = R1 + R2 + (A * (psi * c3 - 1)) / Math.sqrt(c2)
    if (y < 0) return { t: -Infinity, y, c2 }
    const chi = Math.sqrt(y / c2)
    return { t: (chi * chi * chi * c3 + A * Math.sqrt(y)) / sqMu, y, c2 }
  }

  // Bracket: tof → ∞ as ψ → 4π² (a parabola's limit on the elliptic side); below, keep doubling.
  let hi = TWO_PI * TWO_PI * (1 - 1e-12)
  let lo = -4 * Math.PI
  while (tofAt(lo).t > tof && lo > -1e5) lo *= 2
  if (tofAt(lo).t > tof) return null
  let psi = 0
  let it = 0
  let y = 0
  for (; it < 200; it++) {
    psi = (lo + hi) / 2
    const r = tofAt(psi)
    y = r.y
    if (Math.abs(r.t - tof) <= 1e-13 * tof || hi - lo <= 1e-15 * Math.max(1, Math.abs(psi))) break
    if (r.t <= tof) lo = psi
    else hi = psi
  }
  if (!(y > 0)) return null
  const f = 1 - y / R1
  const g = A * Math.sqrt(y / mu)
  const gdot = 1 - y / R2
  const v1: Vec3 = [(r2[0] - f * r1[0]) / g, (r2[1] - f * r1[1]) / g, (r2[2] - f * r1[2]) / g]
  const v2: Vec3 = [(gdot * r2[0] - r1[0]) / g, (gdot * r2[1] - r1[1]) / g, (gdot * r2[2] - r1[2]) / g]
  const v1s = dot3(v1, v1)
  const a = 1 / (2 / R1 - v1s / mu)
  return { v1, v2, dnu, a, iterations: it }
}

// ── Universal-variable solver on z = αχ² (Act VI voyages; Curtis Algorithm 5.2). ──
// Kept beside solveLambert: its Z_MIN and long-way bracket are tuned for the
// interplanetary porkchop, where every cell must solve.

export interface LambertUVSolution {
  v1: Vec3
  v2: Vec3
  /** Transfer angle, rad (0..2π), and z = αχ² (z > 0: ellipse, z < 0: hyperbola). */
  dtheta: number
  z: number
}

const Z_MAX = 4 * Math.PI * Math.PI * (1 - 1e-9)
/** Hyperbolic end of the search: deeper than this the Stumpff functions lose all precision (cosh √−z overwhelms). */
const Z_MIN = -2000

/**
 * The single-revolution transfer from r1 to r2 taking tof seconds, moving
 * the short or long way so its angular momentum points along `normal`'s side
 * (default +z: counter-clockwise seen from +z). Null when no such transfer
 * exists (a time shorter than the hyperbolic limit, or longer than one
 * revolution allows) or the points are collinear with the centre.
 */
export function lambertUV(r1: Readonly<Vec3>, r2: Readonly<Vec3>, tof: number, mu: number, normal: Readonly<Vec3> = [0, 0, 1]): LambertUVSolution | null {
  const R1 = len3(r1), R2 = len3(r2)
  if (!(tof > 0) || !(R1 > 0) || !(R2 > 0)) return null
  const c = cross3(r1, r2)
  const cosT = Math.max(-1, Math.min(1, dot3(r1, r2) / (R1 * R2)))
  let dtheta = Math.acos(cosT)
  if (dot3(c, normal) < 0) dtheta = 2 * Math.PI - dtheta
  const A = Math.sin(dtheta) * Math.sqrt((R1 * R2) / (1 - cosT))
  if (!Number.isFinite(A) || Math.abs(A) < 1e-9) return null
  const sm = Math.sqrt(mu)
  const y = (z: number) => R1 + R2 + (A * (z * stumpffS(z) - 1)) / Math.sqrt(stumpffC(z))
  const time = (z: number) => {
    const yz = y(z)
    if (!(yz >= 0)) return -Infinity
    const C = stumpffC(z)
    const t = (Math.pow(yz / C, 1.5) * stumpffS(z) + A * Math.sqrt(yz)) / sm
    return Number.isNaN(t) ? -Infinity : t
  }
  let lo = Z_MIN
  let hi = Z_MAX
  // The low end: y > 0 there (for A > 0 there is a z below which y < 0 and no conic exists).
  if (A > 0) {
    let a = Z_MIN, b = Z_MAX
    if (y(b) < 0) return null
    if (y(a) < 0) {
      for (let i = 0; i < 200; i++) {
        const m = 0.5 * (a + b)
        if (y(m) < 0) a = m
        else b = m
      }
      lo = b
    }
  }
  // The long way round (A < 0): y turns negative just short of z = 4π² (the time of flight has
  // already grown without bound there); the search stops where it does.
  if (A < 0 && !(y(hi) >= 0)) {
    let a = lo, b = hi
    for (let i = 0; i < 200; i++) {
      const m = 0.5 * (a + b)
      if (y(m) >= 0) a = m
      else b = m
    }
    hi = a
  }
  if (time(lo) > tof || time(hi) < tof) return null
  let z = 0
  for (let i = 0; i < 300; i++) {
    z = 0.5 * (lo + hi)
    if (time(z) < tof) lo = z
    else hi = z
    if (hi - lo < 1e-13 * Math.max(1, Math.abs(z))) break
  }
  const yz = y(z)
  const f = 1 - yz / R1
  const g = A * Math.sqrt(yz / mu)
  const gd = 1 - yz / R2
  const v1: Vec3 = [(r2[0] - f * r1[0]) / g, (r2[1] - f * r1[1]) / g, (r2[2] - f * r1[2]) / g]
  const v2: Vec3 = [(gd * r2[0] - r1[0]) / g, (gd * r2[1] - r1[1]) / g, (gd * r2[2] - r1[2]) / g]
  if (![...v1, ...v2].every(Number.isFinite)) return null
  return { v1, v2, dtheta, z }
}
