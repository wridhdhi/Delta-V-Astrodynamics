/**
 * Circular restricted three-body problem (CR3BP) for Act IX (Three Bodies).
 *
 * Nondimensional rotating frame (Szebehely 1967; Koon, Lo, Marsden & Ross,
 * "Dynamical Systems, the Three-Body Problem and Space Mission Design", 2011,
 * ch. 2): unit length = primary–secondary distance L, unit mass = m₁ + m₂, unit
 * time T* = √(L³ / G(m₁+m₂)) so the frame turns at 1 rad per unit time about
 * +z. The primary (Earth) sits at (−μ, 0, 0), the secondary (Moon) at
 * (1 − μ, 0, 0), μ = m₂/(m₁+m₂).
 *
 *   ẍ − 2ẏ = ∂U/∂x,  ÿ + 2ẋ = ∂U/∂y,  z̈ = ∂U/∂z,
 *   U = (x² + y²)/2 + (1 − μ)/r₁ + μ/r₂,   Jacobi C = 2U − v².
 *
 * States are Float64Array [x, y, z, ẋ, ẏ, ż] (6) or that plus the row-major
 * 6×6 state-transition matrix (42). Integration uses Dopri5 (dopri.ts).
 */
import { Dopri5, type OdeFn } from './dopri'
import type { Vec3 } from './vec3'

// ---------------------------------------------------------------------------
// Systems and constants
// ---------------------------------------------------------------------------

/** GM of Earth, km³/s² (IERS / WGS-84: 398,600.4418). */
export const GM_EARTH_KM = 398_600.4418
/** GM of the Moon, km³/s² (JPL DE430: 4,902.800066). */
export const GM_MOON_KM = 4_902.800066
/** Mean Earth–Moon distance used for the circular model, km (campaign value; semi-major axis 384,400 km). */
export const EARTH_MOON_DISTANCE_KM = 384_400
/** Earth–Moon mass ratio μ = m_Moon/(m_Earth + m_Moon) (Koon et al. 2011, Table 2.1: 1.215 × 10⁻²). */
export const MU_EARTH_MOON = 0.012150585
/** Mean radii, km (IAU WG 2015): Earth equatorial 6,378.137, Moon 1,737.4. */
export const R_EARTH_KM = 6_378.137
export const R_MOON_KM = 1_737.4

export interface Cr3bpSystem {
  mu: number
  /** Unit length L, km; unit time T*, s; unit speed L/T*, km/s. */
  lengthKm: number
  timeS: number
  speedKmS: number
  /** GM of each primary, km³/s². */
  gm1: number
  gm2: number
  /** Radius of each primary, km (for collision checks and parking orbits). */
  r1Km: number
  r2Km: number
}

export function cr3bpSystem(gm1: number, gm2: number, distanceKm: number, r1Km: number, r2Km: number, mu?: number): Cr3bpSystem {
  const timeS = Math.sqrt((distanceKm ** 3) / (gm1 + gm2))
  return { mu: mu ?? gm2 / (gm1 + gm2), lengthKm: distanceKm, timeS, speedKmS: distanceKm / timeS, gm1, gm2, r1Km, r2Km }
}

/** Earth–Moon: μ = 0.012150585, L = 384,400 km, T* = 4.343 days (so a sidereal "month" of 27.29 days). */
export const EARTH_MOON: Cr3bpSystem = cr3bpSystem(GM_EARTH_KM, GM_MOON_KM, EARTH_MOON_DISTANCE_KM, R_EARTH_KM, R_MOON_KM, MU_EARTH_MOON)

// ---------------------------------------------------------------------------
// Equations of motion, potential, Jacobi constant
// ---------------------------------------------------------------------------

/** Pseudo-potential U(x, y, z). */
export function pseudoPotential(x: number, y: number, z: number, mu: number): number {
  const r1 = Math.sqrt((x + mu) ** 2 + y * y + z * z)
  const r2 = Math.sqrt((x - 1 + mu) ** 2 + y * y + z * z)
  return 0.5 * (x * x + y * y) + (1 - mu) / r1 + mu / r2
}

/** Jacobi constant C = 2U − |v|² of a rotating-frame state. */
export function jacobi(s: ArrayLike<number>, mu: number): number {
  const v2 = s[3]! * s[3]! + s[4]! * s[4]! + s[5]! * s[5]!
  return 2 * pseudoPotential(s[0]!, s[1]!, s[2]!, mu) - v2
}

/** Rotating-frame equations of motion (6 states). */
export function cr3bpDerivs(mu: number): OdeFn {
  const m1 = 1 - mu
  return (_t, y, dy) => {
    const x = y[0]!, yy = y[1]!, z = y[2]!, vx = y[3]!, vy = y[4]!
    const dx1 = x + mu, dx2 = x - 1 + mu
    const r1s = dx1 * dx1 + yy * yy + z * z
    const r2s = dx2 * dx2 + yy * yy + z * z
    const a1 = m1 / (r1s * Math.sqrt(r1s)), a2 = mu / (r2s * Math.sqrt(r2s))
    dy[0] = vx
    dy[1] = vy
    dy[2] = y[5]!
    dy[3] = 2 * vy + x - a1 * dx1 - a2 * dx2
    dy[4] = -2 * vx + yy - a1 * yy - a2 * yy
    dy[5] = -a1 * z - a2 * z
  }
}

/**
 * Equations of motion plus the variational equations Φ̇ = A Φ (42 states):
 * A = [[0, I], [∂²U, K]], K = [[0, 2, 0], [−2, 0, 0], [0, 0, 0]].
 */
export function cr3bpStmDerivs(mu: number): OdeFn {
  const base = cr3bpDerivs(mu)
  const m1 = 1 - mu
  const G = new Float64Array(9)
  return (t, y, dy) => {
    base(t, y, dy)
    const x = y[0]!, yy = y[1]!, z = y[2]!
    const dx1 = x + mu, dx2 = x - 1 + mu
    const r1s = dx1 * dx1 + yy * yy + z * z
    const r2s = dx2 * dx2 + yy * yy + z * z
    const r1 = Math.sqrt(r1s), r2 = Math.sqrt(r2s)
    const p3 = m1 / (r1s * r1), q3 = mu / (r2s * r2)
    const p5 = (3 * m1) / (r1s * r1s * r1), q5 = (3 * mu) / (r2s * r2s * r2)
    G[0] = 1 - p3 - q3 + p5 * dx1 * dx1 + q5 * dx2 * dx2 // Uxx
    G[4] = 1 - p3 - q3 + p5 * yy * yy + q5 * yy * yy // Uyy
    G[8] = -p3 - q3 + p5 * z * z + q5 * z * z // Uzz
    G[1] = G[3] = p5 * dx1 * yy + q5 * dx2 * yy // Uxy
    G[2] = G[6] = p5 * dx1 * z + q5 * dx2 * z // Uxz
    G[5] = G[7] = p5 * yy * z + q5 * yy * z // Uyz
    for (let j = 0; j < 6; j++) {
      // Rows 0–2: Φ̇ᵢⱼ = Φ₍ᵢ₊₃₎ⱼ.
      dy[6 + j] = y[6 + 18 + j]!
      dy[6 + 6 + j] = y[6 + 24 + j]!
      dy[6 + 12 + j] = y[6 + 30 + j]!
      const p0 = y[6 + j]!, p1 = y[12 + j]!, p2 = y[18 + j]!
      const v0 = y[24 + j]!, v1 = y[30 + j]!
      dy[24 + j] = G[0] * p0 + G[1] * p1 + G[2] * p2 + 2 * v1
      dy[30 + j] = G[3] * p0 + G[4] * p1 + G[5] * p2 - 2 * v0
      dy[36 + j] = G[6] * p0 + G[7] * p1 + G[8] * p2
    }
  }
}

// ---------------------------------------------------------------------------
// Lagrange points
// ---------------------------------------------------------------------------

/** ∂U/∂x on the x axis (y = z = 0). */
function uxAxis(x: number, mu: number): number {
  const d1 = x + mu, d2 = x - 1 + mu
  return x - ((1 - mu) * d1) / Math.abs(d1) ** 3 - (mu * d2) / Math.abs(d2) ** 3
}

function newtonAxis(x0: number, mu: number): number {
  let x = x0
  for (let i = 0; i < 100; i++) {
    const f = uxAxis(x, mu)
    const h = 1e-7
    const df = (uxAxis(x + h, mu) - uxAxis(x - h, mu)) / (2 * h)
    const dx = f / df
    x -= dx
    if (Math.abs(dx) < 1e-15) break
  }
  return x
}

export interface LagrangePoints {
  /** L1 between the primaries, L2 beyond the secondary, L3 beyond the primary, L4 leading, L5 trailing. */
  L1: Vec3
  L2: Vec3
  L3: Vec3
  L4: Vec3
  L5: Vec3
}

/** The five equilibria of the rotating frame, for any 0 < μ ≤ 0.5. */
export function lagrangePoints(mu: number): LagrangePoints {
  // Hill-sphere starting guesses r_H = (μ/3)^(1/3) for L1/L2; L3 at −1 − 5μ/12.
  const rh = Math.cbrt(mu / 3)
  return {
    L1: [newtonAxis(1 - mu - rh, mu), 0, 0],
    L2: [newtonAxis(1 - mu + rh, mu), 0, 0],
    L3: [newtonAxis(-1 - (5 * mu) / 12, mu), 0, 0],
    L4: [0.5 - mu, Math.sqrt(3) / 2, 0],
    L5: [0.5 - mu, -Math.sqrt(3) / 2, 0],
  }
}

/** Jacobi constant at a point at rest (C = 2U). */
export function jacobiAtRest(p: Readonly<Vec3>, mu: number): number {
  return 2 * pseudoPotential(p[0], p[1], p[2], mu)
}

/**
 * Speed (nondimensional) a state at point p must have for Jacobi constant C:
 * |v| = √(2U − C); NaN inside the forbidden region.
 */
export function speedForJacobi(p: Readonly<Vec3>, C: number, mu: number): number {
  const v2 = 2 * pseudoPotential(p[0], p[1], p[2], mu) - C
  return v2 >= 0 ? Math.sqrt(v2) : NaN
}

// ---------------------------------------------------------------------------
// Zero-velocity curves
// ---------------------------------------------------------------------------

export interface ZvcGrid {
  xMin: number
  xMax: number
  yMin: number
  yMax: number
  nx: number
  ny: number
}

export interface ZeroVelocityCurves {
  /** Line segments x₁, y₁, x₂, y₂, … (nondimensional, z = 0), ready for a line renderer. */
  segments: Float64Array
  /** Number of segments. */
  count: number
  /** Grid values 2U − C, row-major (ny + 1) × (nx + 1): negative = forbidden. */
  field: Float64Array
}

/**
 * Zero-velocity curves 2U(x, y, 0) = C by marching squares on a grid
 * (linear interpolation along cell edges; the saddle case is split by the
 * cell-centre value). The forbidden region (Hill's region complement) is where
 * field < 0. Singular at the primaries: cells there are skipped.
 */
export function zeroVelocityCurves(mu: number, C: number, grid: ZvcGrid): ZeroVelocityCurves {
  const { xMin, xMax, yMin, yMax, nx, ny } = grid
  const dx = (xMax - xMin) / nx, dy = (yMax - yMin) / ny
  const field = new Float64Array((nx + 1) * (ny + 1))
  for (let j = 0; j <= ny; j++) {
    for (let i = 0; i <= nx; i++) {
      const v = 2 * pseudoPotential(xMin + i * dx, yMin + j * dy, 0, mu) - C
      field[j * (nx + 1) + i] = Number.isFinite(v) ? Math.min(v, 1e6) : 1e6
    }
  }
  const seg: number[] = []
  const at = (i: number, j: number) => field[j * (nx + 1) + i]!
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const v0 = at(i, j), v1 = at(i + 1, j), v2 = at(i + 1, j + 1), v3 = at(i, j + 1)
      const x0 = xMin + i * dx, y0 = yMin + j * dy
      // Corner order: 0 (x0,y0), 1 (x1,y0), 2 (x1,y1), 3 (x0,y1). Edge points where the sign flips.
      const pts: number[] = []
      const edge = (va: number, vb: number, xa: number, ya: number, xb: number, yb: number) => {
        if ((va < 0) !== (vb < 0)) {
          const f = va / (va - vb)
          pts.push(xa + f * (xb - xa), ya + f * (yb - ya))
        }
      }
      edge(v0, v1, x0, y0, x0 + dx, y0)
      edge(v1, v2, x0 + dx, y0, x0 + dx, y0 + dy)
      edge(v2, v3, x0 + dx, y0 + dy, x0, y0 + dy)
      edge(v3, v0, x0, y0 + dy, x0, y0)
      if (pts.length === 4) seg.push(pts[0]!, pts[1]!, pts[2]!, pts[3]!)
      else if (pts.length === 8) {
        // Saddle: pair edges so the centre's sign region stays connected.
        const centre = 2 * pseudoPotential(x0 + dx / 2, y0 + dy / 2, 0, mu) - C
        if ((centre < 0) === (v0 < 0)) {
          seg.push(pts[0]!, pts[1]!, pts[2]!, pts[3]!, pts[4]!, pts[5]!, pts[6]!, pts[7]!)
        } else {
          seg.push(pts[0]!, pts[1]!, pts[6]!, pts[7]!, pts[2]!, pts[3]!, pts[4]!, pts[5]!)
        }
      }
    }
  }
  return { segments: Float64Array.from(seg), count: seg.length / 4, field }
}

// ---------------------------------------------------------------------------
// Frames: rotating nondimensional ↔ inertial dimensional (SI)
// ---------------------------------------------------------------------------

export type FrameOrigin = 'barycenter' | 'primary' | 'secondary'

export interface FrameOptions {
  /** Inertial angle of the primary→secondary line at t = 0, rad. */
  theta0?: number
  /** Inertial origin (default the primary: the sim's Earth-centred frame). */
  origin?: FrameOrigin
}

/**
 * Rotating nondimensional state (t nondimensional) → inertial state in SI
 * (m, m/s), the plane of the primaries being the inertial xy plane:
 * R = L·Rz(θ)(r − r_o), V = (L/T*)·Rz(θ)(v + ẑ × r − ẑ × r_o), θ = θ₀ + t.
 */
export function rotatingToInertial(sys: Cr3bpSystem, s: ArrayLike<number>, t: number, out: Float64Array, opts: FrameOptions = {}): Float64Array {
  const ox = opts.origin === 'barycenter' ? 0 : opts.origin === 'secondary' ? 1 - sys.mu : -sys.mu
  const th = (opts.theta0 ?? 0) + t
  const c = Math.cos(th), sn = Math.sin(th)
  const L = sys.lengthKm * 1e3, V = sys.speedKmS * 1e3
  const x = s[0]! - ox, y = s[1]!, z = s[2]!
  // v + ω×r − ω×r_o with ω = ẑ: (vx − y, vy + x, vz) using x relative to the origin.
  const vx = s[3]! - y, vy = s[4]! + x, vz = s[5]!
  out[0] = L * (c * x - sn * y)
  out[1] = L * (sn * x + c * y)
  out[2] = L * z
  out[3] = V * (c * vx - sn * vy)
  out[4] = V * (sn * vx + c * vy)
  out[5] = V * vz
  return out
}

/** Inverse of rotatingToInertial: inertial SI state → rotating nondimensional. */
export function inertialToRotating(sys: Cr3bpSystem, S: ArrayLike<number>, t: number, out: Float64Array, opts: FrameOptions = {}): Float64Array {
  const ox = opts.origin === 'barycenter' ? 0 : opts.origin === 'secondary' ? 1 - sys.mu : -sys.mu
  const th = (opts.theta0 ?? 0) + t
  const c = Math.cos(th), sn = Math.sin(th)
  const L = sys.lengthKm * 1e3, V = sys.speedKmS * 1e3
  const X = S[0]! / L, Y = S[1]! / L, Z = S[2]! / L
  const VX = S[3]! / V, VY = S[4]! / V, VZ = S[5]! / V
  const x = c * X + sn * Y, y = -sn * X + c * Y
  const vx = c * VX + sn * VY, vy = -sn * VX + c * VY
  out[0] = x + ox
  out[1] = y
  out[2] = Z
  out[3] = vx + y
  out[4] = vy - x
  out[5] = VZ
  return out
}

// ---------------------------------------------------------------------------
// Periodic orbits: differential correction
// ---------------------------------------------------------------------------

export interface PeriodicOrbit {
  /** Initial rotating state at the x–z plane crossing (y = 0), nondimensional. */
  state0: Float64Array
  /** Period, nondimensional; and in days for the system it was built with. */
  period: number
  jacobi: number
  /** Monodromy matrix Φ(T), row-major 6×6. */
  monodromy: Float64Array
  /** Largest real eigenvalue of the monodromy and the stability index ν = ½(λ + 1/λ). */
  lambdaMax: number
  stabilityIndex: number
  /** Differential-correction iterations used. */
  iterations: number
  /** Max |z| and max |y| over the orbit, nondimensional (Az, Ay amplitudes). */
  azMax: number
  ayMax: number
}

function withIdentity(s: ArrayLike<number>): Float64Array {
  const y = new Float64Array(42)
  for (let i = 0; i < 6; i++) y[i] = s[i]!
  for (let i = 0; i < 6; i++) y[6 + i * 7] = 1
  return y
}

/** Propagate a state + STM to the next y = 0 crossing (after leaving it), returning the half-period. */
function toHalfPeriod(ode: Dopri5, f: OdeFn, y: Float64Array, tMax: number): number {
  const goingUp = y[4]! > 0
  // Move off the plane first, then stop where y returns to 0 the other way.
  const g = (_t: number, s: Float64Array) => s[1]!
  const t = ode.integrateToEvent(f, 0, y, tMax, g, goingUp ? -1 : 1, 1e-13)
  if (t === null) throw new Error('cr3bp: no x–z plane crossing')
  return t
}

/** Planar Lyapunov orbit with initial x fixed: corrects ẏ₀ so that ẋ = 0 at the half period. */
export function correctLyapunov(mu: number, x0: number, vy0: number, tol = 1e-12, maxIter = 30): PeriodicOrbit {
  const f = cr3bpStmDerivs(mu)
  const ode = new Dopri5(42, { rtol: 1e-12, atol: 1e-14 })
  const dyn = cr3bpDerivs(mu)
  const s0 = new Float64Array([x0, 0, 0, 0, vy0, 0])
  let half = 0
  let it = 0
  for (; it < maxIter; it++) {
    const y = withIdentity(s0)
    half = toHalfPeriod(ode, f, y, 10)
    const d = new Float64Array(6)
    dyn(0, y, d)
    const vxf = y[3]!
    if (Math.abs(vxf) < tol) break
    const phi = (r: number, c: number) => y[6 + r * 6 + c]!
    const corr = vxf / (phi(3, 4) - (d[3]! * phi(1, 4)) / y[4]!)
    s0[4]! -= corr
  }
  return finishOrbit(mu, s0, 2 * half, it)
}

/**
 * Halo orbit with z₀ fixed (Howell 1984, "Three-dimensional, periodic, 'halo'
 * orbits", Celest. Mech. 32): corrects x₀ and ẏ₀ so that ẋ = ż = 0 at the next
 * x–z plane crossing, using
 *   [δẋ; δż] = ([Φ₄₁ Φ₄₅; Φ₆₁ Φ₆₅] − (1/ẏ)[ẍ; z̈][Φ₂₁ Φ₂₅]) [δx₀; δẏ₀].
 */
export function correctHalo(mu: number, guess: ArrayLike<number>, tol = 1e-12, maxIter = 40): PeriodicOrbit {
  const f = cr3bpStmDerivs(mu)
  const dyn = cr3bpDerivs(mu)
  const ode = new Dopri5(42, { rtol: 1e-12, atol: 1e-14 })
  const s0 = new Float64Array([guess[0]!, 0, guess[2]!, 0, guess[4]!, 0])
  let half = 0
  let it = 0
  const d = new Float64Array(6)
  for (; it < maxIter; it++) {
    const y = withIdentity(s0)
    half = toHalfPeriod(ode, f, y, 10)
    dyn(0, y, d)
    const vxf = y[3]!, vzf = y[5]!
    if (Math.abs(vxf) < tol && Math.abs(vzf) < tol) break
    const phi = (r: number, c: number) => y[6 + r * 6 + c]!
    const vyf = y[4]!
    const m11 = phi(3, 0) - (d[3]! * phi(1, 0)) / vyf
    const m12 = phi(3, 4) - (d[3]! * phi(1, 4)) / vyf
    const m21 = phi(5, 0) - (d[5]! * phi(1, 0)) / vyf
    const m22 = phi(5, 4) - (d[5]! * phi(1, 4)) / vyf
    const det = m11 * m22 - m12 * m21
    const dx0 = (-vxf * m22 + vzf * m12) / det
    const dvy0 = (-m11 * vzf + m21 * vxf) / det
    s0[0]! += dx0
    s0[4]! += dvy0
  }
  return finishOrbit(mu, s0, 2 * half, it)
}

function finishOrbit(mu: number, s0: Float64Array, period: number, iterations: number): PeriodicOrbit {
  const f = cr3bpStmDerivs(mu)
  const ode = new Dopri5(42, { rtol: 1e-12, atol: 1e-14 })
  const y = withIdentity(s0)
  let azMax = 0, ayMax = 0
  ode.integrate(f, 0, y, period, (_t, s) => {
    azMax = Math.max(azMax, Math.abs(s[2]!))
    ayMax = Math.max(ayMax, Math.abs(s[1]!))
  })
  const monodromy = y.slice(6, 42)
  const lambdaMax = dominantEigenvalue(monodromy)
  return {
    state0: s0, period, jacobi: jacobi(s0, mu), monodromy, lambdaMax,
    stabilityIndex: 0.5 * (Math.abs(lambdaMax) + 1 / Math.abs(lambdaMax)), iterations, azMax, ayMax,
  }
}

/** Largest-modulus real eigenvalue of a 6×6 matrix by power iteration (dominant λ ≫ 1 for unstable orbits). */
export function dominantEigenvalue(m: Float64Array, iters = 200): number {
  let v = new Float64Array([1, 0.7, 0.3, -0.2, 0.5, 0.1])
  let w = new Float64Array(6)
  let lambda = 0
  for (let k = 0; k < iters; k++) {
    for (let i = 0; i < 6; i++) {
      let s = 0
      for (let j = 0; j < 6; j++) s += m[i * 6 + j]! * v[j]!
      w[i] = s
    }
    let num = 0, den = 0
    for (let i = 0; i < 6; i++) { num += w[i]! * v[i]!; den += v[i]! * v[i]! }
    const next = num / den
    let n = 0
    for (let i = 0; i < 6; i++) n += w[i]! * w[i]!
    n = Math.sqrt(n)
    for (let i = 0; i < 6; i++) w[i]! /= n
    const t = v; v = w; w = t
    if (k > 5 && Math.abs(next - lambda) <= 1e-12 * Math.abs(next)) { lambda = next; break }
    lambda = next
  }
  return lambda
}

/** Determinant of an n×n row-major matrix (Gaussian elimination with partial pivoting). */
export function determinant(m: Float64Array, n = 6): number {
  const a = Float64Array.from(m)
  let det = 1
  for (let c = 0; c < n; c++) {
    let p = c
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r * n + c]!) > Math.abs(a[p * n + c]!)) p = r
    if (a[p * n + c] === 0) return 0
    if (p !== c) {
      for (let k = 0; k < n; k++) { const t = a[c * n + k]!; a[c * n + k] = a[p * n + k]!; a[p * n + k] = t }
      det = -det
    }
    det *= a[c * n + c]!
    for (let r = c + 1; r < n; r++) {
      const f = a[r * n + c]! / a[c * n + c]!
      for (let k = c; k < n; k++) a[r * n + k]! -= f * a[c * n + k]!
    }
  }
  return det
}

// ---------------------------------------------------------------------------
// Analytic starting guesses
// ---------------------------------------------------------------------------

/** Distance γ from L1 or L2 to the secondary, and the Legendre coefficients cₙ (Richardson 1980). */
function librationCoefficients(mu: number, which: 1 | 2) {
  const L = lagrangePoints(mu)
  const xL = which === 1 ? L.L1[0] : L.L2[0]
  const gamma = Math.abs(1 - mu - xL)
  const c = (n: number) =>
    which === 1
      ? (mu + (-1) ** n * (1 - mu) * gamma ** (n + 1) / (1 - gamma) ** (n + 1)) / gamma ** 3
      : ((-1) ** n * mu + (-1) ** n * (1 - mu) * gamma ** (n + 1) / (1 + gamma) ** (n + 1)) / gamma ** 3
  return { xL, gamma, c2: c(2), c3: c(3), c4: c(4) }
}

/**
 * Linearised in-plane frequency λ and the ratio k of the planar libration
 * (x = −A cos λt, y = kA sin λt) at L1 or L2.
 */
export function linearLibration(mu: number, which: 1 | 2) {
  const { xL, gamma, c2 } = librationCoefficients(mu, which)
  // λ⁴ + (c₂ − 2)λ² − (c₂ − 1)(1 + 2c₂) = 0
  const b = c2 - 2, cc = -(c2 - 1) * (1 + 2 * c2)
  const lam2 = (-b + Math.sqrt(b * b - 4 * cc)) / 2
  const lambda = Math.sqrt(lam2)
  const k = (lam2 + 1 + 2 * c2) / (2 * lambda)
  return { xL, gamma, c2, lambda, k }
}

/** Initial guess for a planar Lyapunov orbit of x-amplitude ax (nondimensional), crossing y = 0 on the far side. */
export function lyapunovGuess(mu: number, which: 1 | 2, ax: number): Float64Array {
  const { xL, lambda, k } = linearLibration(mu, which)
  return new Float64Array([xL - ax, 0, 0, 0, k * lambda * ax, 0])
}

/**
 * Richardson's third-order halo approximation (D. L. Richardson, "Analytic
 * construction of periodic orbits about the collinear points", Celest. Mech.
 * 22, 1980), evaluated at τ₁ = 0 (the x–z plane crossing). az is the
 * out-of-plane amplitude, nondimensional (units of L); north = +z at the
 * crossing. Returns the rotating state and the approximate period.
 */
export function richardsonHalo(mu: number, which: 1 | 2, az: number, north = true): { state: Float64Array; period: number } {
  const { xL, gamma, c2, c3, c4 } = librationCoefficients(mu, which)
  const lam2s = (() => {
    const b = c2 - 2, cc = -(c2 - 1) * (1 + 2 * c2)
    return (-b + Math.sqrt(b * b - 4 * cc)) / 2
  })()
  const l = Math.sqrt(lam2s)
  const l2 = l * l
  const k = (l2 + 1 + 2 * c2) / (2 * l)
  const k2 = k * k
  const d1 = ((3 * l2) / k) * (k * (6 * l2 - 1) - 2 * l)
  const d2 = ((8 * l2) / k) * (k * (11 * l2 - 1) - 2 * l)
  const a21 = (3 * c3 * (k2 - 2)) / (4 * (1 + 2 * c2))
  const a22 = (3 * c3) / (4 * (1 + 2 * c2))
  const a23 = ((-3 * c3 * l) / (4 * k * d1)) * (3 * k2 * k * l - 6 * k * (k - l) + 4)
  const a24 = ((-3 * c3 * l) / (4 * k * d1)) * (2 + 3 * k * l)
  const b21 = ((-3 * c3 * l) / (2 * d1)) * (3 * k * l - 4)
  const b22 = (3 * c3 * l) / d1
  const d21 = -c3 / (2 * l2)
  const a31 = ((-9 * l) / (4 * d2)) * (4 * c3 * (k * a23 - b21) + k * c4 * (4 + k2))
    + ((9 * l2 + 1 - c2) / (2 * d2)) * (3 * c3 * (2 * a23 - k * b21) + c4 * (2 + 3 * k2))
  const a32 = (-1 / d2) * (((9 * l) / 4) * (4 * c3 * (k * a24 - b22) + k * c4)
    + 1.5 * (9 * l2 + 1 - c2) * (c3 * (k * b22 + d21 - 2 * a24) - c4))
  const b31 = (3 / (8 * d2)) * (8 * l * (3 * c3 * (k * b21 - 2 * a23) - c4 * (2 + 3 * k2))
    + (9 * l2 + 1 + 2 * c2) * (4 * c3 * (k * a23 - b21) + k * c4 * (4 + k2)))
  const b32 = (1 / d2) * (9 * l * (c3 * (k * b22 + d21 - 2 * a24) - c4)
    + (3 / 8) * (9 * l2 + 1 + 2 * c2) * (4 * c3 * (k * a24 - b22) + k * c4))
  const d31 = (3 / (64 * l2)) * (4 * c3 * a24 + c4)
  const d32 = (3 / (64 * l2)) * (4 * c3 * (a23 - d21) + c4 * (4 + k2))
  const den = 2 * l * (l * (1 + k2) - 2 * k)
  const s1 = (1 / den) * (1.5 * c3 * (2 * a21 * (k2 - 2) - a23 * (k2 + 2) - 2 * k * b21) - (3 / 8) * c4 * (3 * k2 * k2 - 8 * k2 + 8))
  const s2 = (1 / den) * (1.5 * c3 * (2 * a22 * (k2 - 2) + a24 * (k2 + 2) + 2 * k * b22 + 5 * d21) + (3 / 8) * c4 * (12 - k2))
  const a1 = -1.5 * c3 * (2 * a21 + a23 + 5 * d21) - (3 / 8) * c4 * (12 - k2)
  const a2 = 1.5 * c3 * (a24 - 2 * a22) + (9 / 8) * c4
  const l1 = a1 + 2 * l2 * s1
  const l2c = a2 + 2 * l2 * s2
  const delta = l2 - c2
  const Az = az / gamma
  const Ax = Math.sqrt(Math.max(0, (-delta - l2c * Az * Az) / l1))
  const nu = 1 + s1 * Ax * Ax + s2 * Az * Az
  const dn = north ? 1 : -1
  // τ₁ = 0: cos = 1, sin = 0.
  const x = a21 * Ax * Ax + a22 * Az * Az - Ax + (a23 * Ax * Ax - a24 * Az * Az) + (a31 * Ax ** 3 - a32 * Ax * Az * Az)
  const z = dn * Az + dn * d21 * Ax * Az * (1 - 3) + dn * (d32 * Az * Ax * Ax - d31 * Az ** 3)
  const vy = l * nu * (k * Ax + 2 * (b21 * Ax * Ax - b22 * Az * Az) + 3 * (b31 * Ax ** 3 - b32 * Ax * Az * Az))
  // Local frame: origin at the point, unit γ, axes parallel to the rotating frame's (with the cₙ above,
  // this orientation is the one the correction converges from: cr3bp.test.ts).
  const state = new Float64Array([xL + gamma * x, 0, gamma * z, 0, gamma * vy, 0])
  return { state, period: (2 * Math.PI) / (l * nu) }
}

/**
 * The halo orbit whose largest |z| is azKm: Richardson's guess, Howell's
 * correction, then a secant search on z₀ for the amplitude (to 1 km).
 */
export function haloOrbit(sys: Cr3bpSystem, which: 1 | 2, azKm: number, north = true): PeriodicOrbit {
  const target = azKm / sys.lengthKm
  const g = richardsonHalo(sys.mu, which, target, north)
  let orbit = correctHalo(sys.mu, g.state)
  let zA = orbit.state0[2]!, fA = orbit.azMax - target
  let zB = zA * (target / orbit.azMax), fB = 0
  for (let i = 0; i < 20 && Math.abs(fA) * sys.lengthKm > 1; i++) {
    const guess = Float64Array.from(orbit.state0)
    guess[2] = zB
    orbit = correctHalo(sys.mu, guess)
    fB = orbit.azMax - target
    if (Math.abs(fB) * sys.lengthKm <= 1) break
    const zN = zB - (fB * (zB - zA)) / (fB - fA)
    zA = zB; fA = fB; zB = zN
  }
  return orbit
}

/** Convert a nondimensional period to days. */
export const periodDays = (sys: Cr3bpSystem, period: number) => (period * sys.timeS) / 86_400

// ---------------------------------------------------------------------------
// Earth–Moon transfers: Hohmann (patched conics) and low-energy (CR3BP)
// ---------------------------------------------------------------------------

export interface TransferBudget {
  /** Trans-lunar injection from the circular parking orbit, km/s. */
  tli: number
  /** Lunar orbit insertion into the circular lunar orbit, km/s. */
  loi: number
  total: number
  /** Time of flight, days. */
  tofDays: number
}

/**
 * Hohmann TLI + LOI by patched conics: tangent ellipse from the parking circle
 * to the Moon's distance, then the hyperbolic excess at the Moon
 * v∞ = v_Moon − v_apogee, captured into a circular lunar orbit at periapsis.
 */
export function hohmannLunarTransfer(leoAltKm = 200, lloAltKm = 100, sys: Cr3bpSystem = EARTH_MOON): TransferBudget {
  const r0 = sys.r1Km + leoAltKm
  const D = sys.lengthKm
  const a = (r0 + D) / 2
  const vp = Math.sqrt(sys.gm1 * (2 / r0 - 1 / a))
  const va = Math.sqrt(sys.gm1 * (2 / D - 1 / a))
  const tli = vp - Math.sqrt(sys.gm1 / r0)
  const vMoon = Math.sqrt(sys.gm1 / D)
  const vInf = vMoon - va
  const rl = sys.r2Km + lloAltKm
  const loi = Math.sqrt(vInf * vInf + (2 * sys.gm2) / rl) - Math.sqrt(sys.gm2 / rl)
  const tofDays = (Math.PI * Math.sqrt((a ** 3) / sys.gm1)) / 86_400
  return { tli, loi, total: tli + loi, tofDays }
}

// ---------------------------------------------------------------------------
// The Sun: bicircular restricted four-body model (for low-energy transfers)
// ---------------------------------------------------------------------------

/** GM of the Sun, km³/s² (IAU 2015 nominal: 1.32712440018e11). */
export const GM_SUN_KM = 1.32712440018e11
/** Astronomical unit, km (IAU 2012: 149,597,870.7). */
export const AU_KM = 149_597_870.7

export interface SunModel {
  /** Sun mass in units of m₁ + m₂; distance from the barycentre in units of L; angular rate in the rotating frame (nondim). */
  mass: number
  distance: number
  rate: number
}

/**
 * The Sun on a circle about the Earth–Moon barycentre (bicircular model:
 * Simó, Gómez, Jorba & Masdemont 1995, "The bicircular model near the
 * triangular libration points of the RTBP"). In the Earth–Moon rotating frame it
 * turns at n_S − 1, n_S = √((m_S + 1)/a_S³): −0.9253 here (one synodic month).
 */
export function sunModel(sys: Cr3bpSystem = EARTH_MOON): SunModel {
  const mass = GM_SUN_KM / (sys.gm1 + sys.gm2)
  const distance = AU_KM / sys.lengthKm
  return { mass, distance, rate: Math.sqrt((mass + 1) / distance ** 3) - 1 }
}

/**
 * CR3BP plus the Sun's tidal pull (direct term minus the barycentre's own
 * acceleration toward the Sun), the Sun at angle phase0 + rate·t from +x.
 * The Jacobi constant is no longer conserved.
 */
export function bicircularDerivs(mu: number, sun: SunModel, phase0: number): OdeFn {
  const base = cr3bpDerivs(mu)
  const k = sun.mass / sun.distance ** 3
  return (t, y, dy) => {
    base(t, y, dy)
    const th = phase0 + sun.rate * t
    const xs = sun.distance * Math.cos(th), ys = sun.distance * Math.sin(th)
    const dx = y[0]! - xs, dyy = y[1]! - ys, dz = y[2]!
    const r2 = dx * dx + dyy * dyy + dz * dz
    const r3 = r2 * Math.sqrt(r2)
    dy[3]! += (-sun.mass * dx) / r3 - k * xs
    dy[4]! += (-sun.mass * dyy) / r3 - k * ys
    dy[5]! += (-sun.mass * dz) / r3
  }
}

// ---------------------------------------------------------------------------
// Low-energy (weak-stability-boundary) lunar transfer
// ---------------------------------------------------------------------------

export interface LowEnergyTransfer extends TransferBudget {
  /** Sun angle from +x at arrival (t = 0), rad; lunar periapsis angle from +x, rad. */
  sunPhase: number
  theta: number
  /** Rotating states at the lunar periapsis (t = 0) and at the Earth perigee (t = −tof), nondimensional. */
  arrival: Float64Array
  departure: Float64Array
  /** Earth perigee altitude of the arc, km. */
  perigeeAltKm: number
  /** Moon-centred osculating eccentricity at the periapsis, before the LOI (< 1: ballistically captured). */
  moonEccentricity: number
  /** Farthest distance from Earth along the arc, km. */
  maxEarthDistanceKm: number
  /** Is the TLI along the parking orbit's motion (prograde about Earth)? */
  prograde: boolean
}

/** Rotating state at a prograde lunar periapsis of radius rp, angle θ, inertial (Moon-relative) speed vIn, all nondimensional. */
export function lunarPeriapsisState(mu: number, rp: number, theta: number, vIn: number): Float64Array {
  const px = 1 - mu + rp * Math.cos(theta), py = rp * Math.sin(theta)
  const vRot = vIn - rp // rotating = inertial − ẑ × ρ, both tangential
  return new Float64Array([px, py, 0, -vRot * Math.sin(theta), vRot * Math.cos(theta), 0])
}

/** Inertial speed relative to a primary at xc (nondimensional), from a rotating state: |v + ẑ × (r − r_c)|. */
export function inertialSpeedAbout(s: ArrayLike<number>, xc: number): number {
  const vx = s[3]! - s[1]!, vy = s[4]! + (s[0]! - xc)
  return Math.hypot(vx, vy, s[5]!)
}

/**
 * Follow a state backward in time to its first Earth perigee closer than maxR
 * (after tSkip), or null (impact, escape beyond 10 L, or tMax).
 */
export function backToEarthPerigee(
  f: OdeFn, mu: number, start: ArrayLike<number>, tMax = 35, maxR = 0.06, tSkip = 2,
): { t: number; state: Float64Array; r: number; maxR1: number } | null {
  const ode = new Dopri5(6, { rtol: 1e-10, atol: 1e-12 })
  const y = Float64Array.from(start)
  const radial = (_t: number, s: Float64Array) => (s[0]! + mu) * s[3]! + s[1]! * s[4]! + s[2]! * s[5]!
  let maxR1 = 0
  const rE = R_EARTH_KM / EARTH_MOON_DISTANCE_KM
  const stop = (_t: number, s: Float64Array) => {
    const r1 = Math.hypot(s[0]! + mu, s[1]!, s[2]!)
    if (r1 > maxR1) maxR1 = r1
    return r1 < rE * 0.5 || r1 > 10
  }
  let t = ode.integrate(f, 0, y, -1e-3)
  for (let n = 0; n < 5_000; n++) {
    // Backward in time a perigee is where the radial speed falls through 0.
    const te = ode.integrateToEvent(f, t, y, -tMax, radial, -1, 1e-12, stop)
    if (te === null) return null
    t = te
    const r1 = Math.hypot(y[0]! + mu, y[1]!, y[2]!)
    if (r1 < maxR && -t > tSkip) return { t, state: Float64Array.from(y), r: r1, maxR1 }
    t = ode.integrate(f, t, y, t - 1e-3)
  }
  return null
}

/**
 * Search for a low-energy lunar transfer in the bicircular Sun–Earth–Moon model.
 * The arc is shot backward from a prograde lunar periapsis at altitude
 * lloAltKm whose Moon-relative speed is `escapeFraction` of the local escape
 * speed (< 1: the craft is ballistically captured there, e < 1), with the Sun at
 * `sunPhase`. The periapsis angle θ is scanned over [thetaMin, thetaMax] and
 * every bracket of the first Earth perigee's radius around the LEO radius is
 * refined by bisection. The cheapest solution is returned.
 *
 * Δv: tangential burns at both ends, in inertial frames centred on each body:
 * TLI = |v_arc| − v_circ at the Earth perigee, LOI = |v_arc| − v_circ at the
 * lunar periapsis. Hohmann for comparison: hohmannLunarTransfer().
 * The shape is the weak-stability-boundary transfer (Belbruno & Miller 1993,
 * "Sun-perturbed Earth-to-Moon transfers with ballistic capture", JGCD 16):
 * out to ~1.5 million km, where the Sun raises the perigee to the Moon's orbit.
 */
export function lowEnergyLunarTransfer(opts: {
  sunPhase: number
  thetaMin?: number
  thetaMax?: number
  scan?: number
  escapeFraction?: number
  leoAltKm?: number
  lloAltKm?: number
  tMax?: number
  sys?: Cr3bpSystem
}): LowEnergyTransfer | null {
  const sys = opts.sys ?? EARTH_MOON
  const mu = sys.mu
  const L = sys.lengthKm
  const sun = sunModel(sys)
  const f = bicircularDerivs(mu, sun, opts.sunPhase)
  const rLeo = (sys.r1Km + (opts.leoAltKm ?? 200)) / L
  const rp = (sys.r2Km + (opts.lloAltKm ?? 100)) / L
  const vEsc = Math.sqrt((2 * sys.gm2) / (rp * L)) / sys.speedKmS
  const vIn = (opts.escapeFraction ?? 0.995) * vEsc
  const n = opts.scan ?? 72
  const a0 = opts.thetaMin ?? 0, a1 = opts.thetaMax ?? 2 * Math.PI
  const tMax = opts.tMax ?? 35
  const back = (theta: number) => backToEarthPerigee(f, mu, lunarPeriapsisState(mu, rp, theta, vIn), tMax)
  let prev: { theta: number; r: number; t: number } | null = null
  let best: LowEnergyTransfer | null = null
  for (let i = 0; i <= n; i++) {
    const theta = a0 + ((a1 - a0) * i) / n
    const p = back(theta)
    const cur = p ? { theta, r: p.r, t: p.t } : null
    if (prev && cur && (prev.r - rLeo) * (cur.r - rLeo) < 0 && Math.abs(prev.t - cur.t) < 1) {
      let lo = prev.theta, hi = cur.theta, flo = prev.r - rLeo
      let found: ReturnType<typeof back> = null
      let th = hi
      for (let k = 0; k < 60; k++) {
        th = 0.5 * (lo + hi)
        found = back(th)
        if (!found) break
        const fm = found.r - rLeo
        if (Math.abs(fm) * L < 0.01) break
        if (fm * flo < 0) hi = th
        else { lo = th; flo = fm }
      }
      if (found && Math.abs(found.r - rLeo) * L < 1) {
        const dep = found.state
        const hz = (dep[0]! + mu) * (dep[4]! + (dep[0]! + mu)) - dep[1]! * (dep[3]! - dep[1]!)
        const vDep = inertialSpeedAbout(dep, -mu) * sys.speedKmS
        const tli = vDep - Math.sqrt(sys.gm1 / (found.r * L))
        const loi = vIn * sys.speedKmS - Math.sqrt(sys.gm2 / (rp * L))
        const vr = vIn * sys.speedKmS
        const cand: LowEnergyTransfer = {
          tli, loi, total: tli + loi, tofDays: (-found.t * sys.timeS) / 86_400,
          sunPhase: opts.sunPhase, theta: th, arrival: lunarPeriapsisState(mu, rp, th, vIn), departure: dep,
          perigeeAltKm: found.r * L - sys.r1Km,
          moonEccentricity: (vr * vr * rp * L) / sys.gm2 - 1,
          maxEarthDistanceKm: found.maxR1 * L,
          prograde: hz > 0,
        }
        if (cand.prograde && (!best || cand.total < best.total)) best = cand
      }
    }
    prev = cur
  }
  return best
}

/**
 * TLI Δv (km/s) from a circular parking orbit at leoAltKm that leaves the craft
 * with Jacobi constant C: a tangential prograde burn at angle φ from +x
 * (C is conserved in the CR3BP, so this is the cheapest way to open the
 * zero-velocity curves at L1 or L2: C ≤ C(Lᵢ)).
 */
export function tliForJacobi(C: number, leoAltKm = 200, phi = Math.PI, sys: Cr3bpSystem = EARTH_MOON): number {
  const mu = sys.mu
  const r0 = (sys.r1Km + leoAltKm) / sys.lengthKm
  const p: Vec3 = [-mu + r0 * Math.cos(phi), r0 * Math.sin(phi), 0]
  const vRot = speedForJacobi(p, C, mu)
  return (vRot + r0) * sys.speedKmS - Math.sqrt(sys.gm1 / (r0 * sys.lengthKm))
}

// ---------------------------------------------------------------------------
// Hooks for the main (inertial, Earth-centred, SI) sim
// ---------------------------------------------------------------------------

/**
 * Third-body acceleration on a craft at r from a body at rB (both relative to
 * the central body), m/s²: −μB [(r − rB)/|r − rB|³ + rB/|rB|³]. The second term
 * is the central body's own acceleration toward B (the indirect term). Sets out.
 */
export function thirdBodyAcceleration(r: Readonly<Vec3>, rB: Readonly<Vec3>, muB: number, out: Vec3): Vec3 {
  const dx = r[0] - rB[0], dy = r[1] - rB[1], dz = r[2] - rB[2]
  const d2 = dx * dx + dy * dy + dz * dz
  const d3 = d2 * Math.sqrt(d2)
  const b2 = rB[0] * rB[0] + rB[1] * rB[1] + rB[2] * rB[2]
  const b3 = b2 * Math.sqrt(b2)
  out[0] = -muB * (dx / d3 + rB[0] / b3)
  out[1] = -muB * (dy / d3 + rB[1] / b3)
  out[2] = -muB * (dz / d3 + rB[2] / b3)
  return out
}

/** Position of the secondary relative to the primary on the circular model at time tS (s), SI, in the xy plane. */
export function secondaryPosition(sys: Cr3bpSystem, tS: number, out: Vec3, theta0 = 0): Vec3 {
  const th = theta0 + tS / sys.timeS
  const L = sys.lengthKm * 1e3
  out[0] = L * Math.cos(th)
  out[1] = L * Math.sin(th)
  out[2] = 0
  return out
}

/**
 * The Moon on the circular CR3BP orbit as a perturbation hook for the
 * Earth-centred inertial sim: `(r, v, t, out)` adds the third-body term (t in
 * s). With Earth's μ set to the sim's central μ, the sim then integrates the
 * CR3BP exactly (cr3bp.test.ts), and jacobiFromInertial is its diagnostic.
 */
export function moonPerturbation(sys: Cr3bpSystem = EARTH_MOON, theta0 = 0) {
  const rM: Vec3 = [0, 0, 0], a: Vec3 = [0, 0, 0]
  const muM = sys.gm2 * 1e9
  return (r: Readonly<Vec3>, _v: Readonly<Vec3>, t: number, out: Vec3): void => {
    secondaryPosition(sys, t, rM, theta0)
    thirdBodyAcceleration(r, rM, muM, a)
    out[0] += a[0]
    out[1] += a[1]
    out[2] += a[2]
  }
}

/** Jacobi constant of an Earth-centred inertial SI state at sim time tS (s): the HUD diagnostic for Act IX. */
export function jacobiFromInertial(sys: Cr3bpSystem, r: Readonly<Vec3>, v: Readonly<Vec3>, tS: number, theta0 = 0): number {
  const s = inertialToRotating(sys, [r[0], r[1], r[2], v[0], v[1], v[2]], tS / sys.timeS, new Float64Array(6), { theta0 })
  return jacobi(s, sys.mu)
}

/**
 * The Sun of the bicircular model as a perturbation hook for the Earth-centred
 * inertial sim (t in s). The Sun circles the Earth–Moon barycentre at 1 AU with
 * the Sun's angle `sunPhase` from the Earth→Moon line at t = 0; its pull on the
 * craft is taken relative to the barycentre's (the model's indirect term), so
 * together with moonPerturbation this integrates exactly bicircularDerivs.
 */
export function sunPerturbation(sys: Cr3bpSystem, sunPhase: number, theta0 = 0) {
  const sun = sunModel(sys)
  const L = sys.lengthKm * 1e3
  const muS = GM_SUN_KM * 1e9
  const aS = sun.distance * L
  return (r: Readonly<Vec3>, _v: Readonly<Vec3>, t: number, out: Vec3): void => {
    const tn = t / sys.timeS
    const thM = theta0 + tn // Earth→Moon line, inertial
    const thS = thM + sunPhase + sun.rate * tn // the Sun, inertial
    // Craft relative to the barycentre: r + r_Earth,b, r_Earth,b = −μ L (cos θM, sin θM).
    const cx = r[0] - sys.mu * L * Math.cos(thM), cy = r[1] - sys.mu * L * Math.sin(thM), cz = r[2]
    const sx = aS * Math.cos(thS), sy = aS * Math.sin(thS)
    const dx = cx - sx, dy = cy - sy, dz = cz
    const d2 = dx * dx + dy * dy + dz * dz
    const d3 = d2 * Math.sqrt(d2)
    const a3 = aS * aS * aS
    out[0] += -muS * (dx / d3 + sx / a3)
    out[1] += -muS * (dy / d3 + sy / a3)
    out[2] += (-muS * dz) / d3
  }
}
