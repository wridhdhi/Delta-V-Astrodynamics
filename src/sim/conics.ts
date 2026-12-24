/**
 * Two-body motion on any conic (ellipse or hyperbola), by universal
 * variables, and the hyperbola's numbers a flyby or a capture is planned
 * with: v∞, the turn angle δ, the impact parameter b. Pure functions, SI.
 *
 * orbit.ts propagates ellipses by Kepler's equation (Acts I–IV keep it);
 * this one also carries an escape or an approach (patched conics, Act VI).
 */
import { cross3, dot3, len3, type Vec3 } from './vec3'

/** Stumpff functions C(z), S(z). */
export function stumpffC(z: number): number {
  if (z > 1e-6) return (1 - Math.cos(Math.sqrt(z))) / z
  if (z < -1e-6) return (Math.cosh(Math.sqrt(-z)) - 1) / -z
  return 0.5 - z / 24 + (z * z) / 720
}

export function stumpffS(z: number): number {
  if (z > 1e-6) {
    const s = Math.sqrt(z)
    return (s - Math.sin(s)) / (s * s * s)
  }
  if (z < -1e-6) {
    const s = Math.sqrt(-z)
    return (Math.sinh(s) - s) / (s * s * s)
  }
  return 1 / 6 - z / 120 + (z * z) / 5040
}

/** √μ·t as a function of the universal anomaly χ (monotonic in χ). */
function chiTime(x: number, r0: number, rv: number, alpha: number, sm: number): number {
  const z = alpha * x * x
  return x * x * x * stumpffS(z) + (rv / sm) * x * x * stumpffC(z) + r0 * x * (1 - z * stumpffS(z))
}

/** χ for time t by bracketing and bisection: the fallback when Newton fails. Null if no bracket. */
function bisectChi(r0: number, rv: number, alpha: number, sm: number, t: number): number | null {
  const goal = sm * t
  const sgn = Math.sign(t)
  let lo = 0
  let hi = sgn * Math.max(1, Math.abs(goal) / r0)
  for (let i = 0; i < 200 && sgn * (chiTime(hi, r0, rv, alpha, sm) - goal) < 0; i++) {
    lo = hi
    hi *= 2
  }
  if (!(sgn * (chiTime(hi, r0, rv, alpha, sm) - goal) >= 0)) return null
  for (let i = 0; i < 200; i++) {
    const mid = 0.5 * (lo + hi)
    if (mid === lo || mid === hi) break
    if (sgn * (chiTime(mid, r0, rv, alpha, sm) - goal) < 0) lo = mid
    else hi = mid
  }
  const x = 0.5 * (lo + hi)
  return Number.isFinite(x) ? x : null
}

/**
 * The state dt seconds on (dt may be negative) along the conic through
 * (r, v), by universal variables (Vallado, Algorithm 8). Writes rOut, vOut
 * and returns true; false (nothing written) if it fails to converge.
 */
export function propagateConic(r: Readonly<Vec3>, v: Readonly<Vec3>, dt: number, mu: number, rOut: Vec3, vOut: Vec3): boolean {
  const r0 = len3(r)
  const v2 = dot3(v, v)
  const rv = dot3(r, v)
  const sm = Math.sqrt(mu)
  const alpha = 2 / r0 - v2 / mu
  if (dt === 0 || !(r0 > 0)) {
    for (let i = 0; i < 3; i++) {
      rOut[i] = r[i]!
      vOut[i] = v[i]!
    }
    return r0 > 0
  }
  let t = dt
  // An ellipse repeats: whole periods off (keeps χ small).
  if (alpha > 1e-15) {
    const period = 2 * Math.PI * Math.sqrt(1 / (alpha * alpha * alpha * mu))
    t = dt - Math.trunc(dt / period) * period
  }
  let x: number
  if (alpha > 1e-15) {
    x = sm * t * alpha
  } else if (alpha < -1e-15) {
    const a = 1 / alpha
    const s = Math.sign(t)
    const arg = (-2 * mu * alpha * t) / (rv + s * Math.sqrt(-mu * a) * (1 - r0 * alpha))
    x = arg > 0 ? s * Math.sqrt(-a) * Math.log(arg) : s * Math.sqrt(-a)
  } else {
    // Near-parabolic: Newton converges from the straight-line guess.
    x = (sm * t) / r0
  }
  let ok = false
  let rn = r0
  let c = 0, s = 0
  let lastDx = Infinity
  for (let i = 0; i < 200; i++) {
    const z = alpha * x * x
    c = stumpffC(z)
    s = stumpffS(z)
    rn = x * x * c + (rv / sm) * x * (1 - z * s) + r0 * (1 - z * c)
    const f = sm * t - x * x * x * s - (rv / sm) * x * x * c - r0 * x * (1 - z * s)
    const dx = f / rn
    x += dx
    lastDx = Math.abs(dx)
    if (Math.abs(dx) <= 1e-12 * Math.max(1, Math.abs(x))) {
      ok = true
      break
    }
  }
  // Newton can cycle in the last bits of a double (a near-radial hyperbola): a step that small is converged.
  if (!ok && lastDx <= 1e-9 * Math.max(1, Math.abs(x))) ok = true
  // Newton can also wander off from a poor first guess (a near-radial hyperbola): bisect instead,
  // since time grows monotonically with χ (dt/dχ = r/√μ > 0).
  if (!ok || !Number.isFinite(x)) {
    const chi = bisectChi(r0, rv, alpha, sm, t)
    if (chi === null) return false
    x = chi
  }
  const z = alpha * x * x
  c = stumpffC(z)
  s = stumpffS(z)
  const f = 1 - (x * x * c) / r0
  const g = t - (x * x * x * s) / sm
  const rx = f * r[0] + g * v[0], ry = f * r[1] + g * v[1], rz = f * r[2] + g * v[2]
  const rl = Math.hypot(rx, ry, rz)
  const gd = 1 - (x * x * c) / rl
  const fd = (sm / (rl * r0)) * x * (z * s - 1)
  rOut[0] = rx
  rOut[1] = ry
  rOut[2] = rz
  vOut[0] = fd * r[0] + gd * v[0]
  vOut[1] = fd * r[1] + gd * v[1]
  vOut[2] = fd * r[2] + gd * v[2]
  return Number.isFinite(rOut[0]) && Number.isFinite(vOut[0])
}

/** Shape of the conic through (r, v): a (m, negative for a hyperbola), e, semi-latus rectum p, true anomaly ν (rad, −π..π), and r·v. */
export function conicOf(r: Readonly<Vec3>, v: Readonly<Vec3>, mu: number) {
  const rl = len3(r)
  const v2 = dot3(v, v)
  const rv = dot3(r, v)
  const h = len3(cross3(r, v))
  const energy = v2 / 2 - mu / rl
  const p = (h * h) / mu
  const ex = ((v2 - mu / rl) * r[0] - rv * v[0]) / mu
  const ey = ((v2 - mu / rl) * r[1] - rv * v[1]) / mu
  const ez = ((v2 - mu / rl) * r[2] - rv * v[2]) / mu
  const e = Math.hypot(ex, ey, ez)
  const cosNu = e > 1e-12 ? Math.max(-1, Math.min(1, (p / rl - 1) / e)) : 1
  const nu = (rv >= 0 ? 1 : -1) * Math.acos(cosNu)
  return { a: -mu / (2 * energy), e, p, h, energy, nu, rv, r: rl }
}

/**
 * Time since periapsis at true anomaly ν (rad, −π..π) on a conic with
 * semi-major axis a and eccentricity e: negative before periapsis.
 */
export function timeFromPeriapsis(nu: number, a: number, e: number, mu: number): number {
  if (e < 1) {
    const E = 2 * Math.atan2(Math.sqrt(1 - e) * Math.sin(nu / 2), Math.sqrt(1 + e) * Math.cos(nu / 2))
    return (E - e * Math.sin(E)) / Math.sqrt(mu / (a * a * a))
  }
  const ah = -a
  const F = 2 * Math.atanh(Math.sqrt((e - 1) / (e + 1)) * Math.tan(nu / 2))
  return (e * Math.sinh(F) - F) / Math.sqrt(mu / (ah * ah * ah))
}

/** Seconds until the next periapsis (Infinity on a hyperbola already past it). */
export function timeToPeriapsis(r: Readonly<Vec3>, v: Readonly<Vec3>, mu: number): number {
  const c = conicOf(r, v, mu)
  const t = timeFromPeriapsis(c.nu, c.a, c.e, mu)
  if (c.e < 1) {
    const period = 2 * Math.PI * Math.sqrt(c.a ** 3 / mu)
    return t <= 0 ? -t : period - t
  }
  return t <= 0 ? -t : Infinity
}

/**
 * Seconds until the distance from the centre is rTarget, coming in
 * (inbound) or going out; Infinity if the conic never gets there that way.
 */
export function timeToRadius(r: Readonly<Vec3>, v: Readonly<Vec3>, mu: number, rTarget: number, inbound: boolean): number {
  const c = conicOf(r, v, mu)
  if (!(c.e > 1e-12)) return Infinity
  const cosT = (c.p / rTarget - 1) / c.e
  if (Math.abs(cosT) > 1) return Infinity
  const nuT = (inbound ? -1 : 1) * Math.acos(cosT)
  const t0 = timeFromPeriapsis(c.nu, c.a, c.e, mu)
  const t1 = timeFromPeriapsis(nuT, c.a, c.e, mu)
  if (c.e < 1) {
    const period = 2 * Math.PI * Math.sqrt(c.a ** 3 / mu)
    let dt = t1 - t0
    while (dt <= 0) dt += period
    while (dt > period) dt -= period
    return dt
  }
  const dt = t1 - t0
  if (Number.isFinite(dt)) return dt > 0 ? dt : Infinity
  // A nearly radial fall (e → 1, h → 0): the anomaly formulas lose their precision. Step in along
  // the conic instead, each step the distance left over the fastest speed on the way (never past it).
  if (!inbound || c.rv >= 0) return Infinity
  return radialFallTime(r, v, mu, rTarget)
}

function radialFallTime(r0: Readonly<Vec3>, v0: Readonly<Vec3>, mu: number, rTarget: number): number {
  const r: Vec3 = [r0[0], r0[1], r0[2]], v: Vec3 = [v0[0], v0[1], v0[2]]
  const rn: Vec3 = [0, 0, 0], vn: Vec3 = [0, 0, 0]
  let t = 0
  for (let i = 0; i < 400; i++) {
    const d = len3(r) - rTarget
    if (d <= 1) return t
    const vMax = Math.sqrt(dot3(v, v) + 2 * mu * (1 / rTarget - 1 / len3(r)))
    const h = Math.max(1e-3, d / vMax)
    if (!propagateConic(r, v, h, mu, rn, vn)) return t
    r[0] = rn[0]; r[1] = rn[1]; r[2] = rn[2]
    v[0] = vn[0]; v[1] = vn[1]; v[2] = vn[2]
    t += h
  }
  return t
}

/** Hyperbolic excess speed v∞ = √(2ε), m/s (0 when bound). */
export function excessSpeed(r: Readonly<Vec3>, v: Readonly<Vec3>, mu: number): number {
  const e = dot3(v, v) / 2 - mu / len3(r)
  return e > 0 ? Math.sqrt(2 * e) : 0
}

/** Turn angle of a flyby, rad: δ = 2·asin(1 / (1 + rₚ v∞² / μ)). */
export function turnAngle(rp: number, vinf: number, mu: number): number {
  return 2 * Math.asin(1 / (1 + (rp * vinf * vinf) / mu))
}

/** Impact parameter b (the miss distance of the straight-line approach), m: b = rₚ √(1 + 2μ / (rₚ v∞²)). */
export function impactParameter(rp: number, vinf: number, mu: number): number {
  return rp * Math.sqrt(1 + (2 * mu) / (rp * vinf * vinf))
}

/** Periapsis radius of the hyperbola with impact parameter b, m (b's inverse). */
export function periapsisFromImpact(b: number, vinf: number, mu: number): number {
  const k = mu / (vinf * vinf)
  return k * (Math.sqrt(1 + (b / k) ** 2) - 1)
}

/** Speed at periapsis on a hyperbola: √(v∞² + 2μ/rₚ), m/s. */
export function periapsisSpeed(rp: number, vinf: number, mu: number): number {
  return Math.sqrt(vinf * vinf + (2 * mu) / rp)
}

/**
 * Capture burn at periapsis rₚ from a hyperbola of excess v∞ into an
 * ellipse with apoapsis rₐ: the periapsis speed less the ellipse's there,
 * m/s. Deep in the well the same Δv buys far more energy (Oberth).
 */
export function captureDv(rp: number, vinf: number, ra: number, mu: number): number {
  const vEll = Math.sqrt(mu * (2 / rp - 2 / (rp + ra)))
  return periapsisSpeed(rp, vinf, mu) - vEll
}

/**
 * Departure burn from a circular orbit of radius r to an escape with excess
 * v∞ (C3 = v∞²): √(v∞² + 2μ/r) − √(μ/r), m/s.
 */
export function departureDv(r: number, vinf: number, mu: number): number {
  return Math.sqrt(vinf * vinf + (2 * mu) / r) - Math.sqrt(mu / r)
}
