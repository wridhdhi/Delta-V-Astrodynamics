/**
 * Lambert's problem: the conic from r₁ to r₂ in a given time of flight
 * (the two-point boundary problem of a transfer or an intercept). Universal
 * variables (Bate, Mueller & White §5.3; Curtis Algorithm 5.2), solved by
 * bisection on z = αχ², which time of flight grows with monotonically: slow
 * but it never fails inside the single-revolution range. Pure, SI.
 *
 * Name-spaced (lambertUV) so another Lambert solver can live beside it.
 */
import { stumpffC, stumpffS } from './conics'
import { cross3, dot3, len3, type Vec3 } from './vec3'

export interface LambertSolution {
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
export function lambertUV(r1: Readonly<Vec3>, r2: Readonly<Vec3>, tof: number, mu: number, normal: Readonly<Vec3> = [0, 0, 1]): LambertSolution | null {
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
