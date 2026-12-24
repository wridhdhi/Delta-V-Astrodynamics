/**
 * N-body gravity for Act X (Other Stars): N point masses plus massless test
 * particles on the adaptive Dormand–Prince 5(4) integrator (dopri.ts), with
 * energy and momentum diagnostics, a circumbinary ("two suns") stability scan
 * and the Holman & Wiegert (1999) critical-orbit fits.
 *
 * Units are the caller's: gravitational parameters μᵢ = G·mᵢ with positions
 * and velocities in matching units (SI, or G = 1 nondimensional). State layout
 * per body: [x, y, z, vx, vy, vz], massive bodies first, then test particles.
 */
import { Dopri5, type DopriOptions } from './dopri'
import { solveKepler } from './orbit'

export interface NBodySystem {
  /** μ of each massive body (G·m). */
  mu: Float64Array
  /** Number of massless test particles after the massive bodies. */
  particles: number
  /** Plummer softening length (default 0: exact Newtonian). */
  softening?: number
}

/** Size of the flat state: 6 per body and per particle. */
export const stateSize = (s: NBodySystem) => 6 * (s.mu.length + s.particles)

/**
 * Accelerations of every body and particle: aᵢ = Σⱼ −μⱼ (rᵢ − rⱼ)/|rᵢ − rⱼ|³,
 * pairwise for the massive bodies (N²/2 pairs), and from every massive body on
 * each particle (N·P). Writes the full derivative dy.
 */
export function nbodyDerivs(sys: NBodySystem) {
  const n = sys.mu.length
  const total = n + sys.particles
  const eps2 = (sys.softening ?? 0) ** 2
  const mu = sys.mu
  return (_t: number, y: Float64Array, dy: Float64Array) => {
    for (let i = 0; i < total; i++) {
      const o = 6 * i
      dy[o] = y[o + 3]!
      dy[o + 1] = y[o + 4]!
      dy[o + 2] = y[o + 5]!
      dy[o + 3] = 0
      dy[o + 4] = 0
      dy[o + 5] = 0
    }
    for (let i = 0; i < n; i++) {
      const oi = 6 * i
      const xi = y[oi]!, yi = y[oi + 1]!, zi = y[oi + 2]!
      for (let j = i + 1; j < n; j++) {
        const oj = 6 * j
        const dx = y[oj]! - xi, dyy = y[oj + 1]! - yi, dz = y[oj + 2]! - zi
        const r2 = dx * dx + dyy * dyy + dz * dz + eps2
        const inv3 = 1 / (r2 * Math.sqrt(r2))
        // i is pulled toward j by μⱼ, j toward i by μᵢ.
        dy[oi + 3]! += mu[j]! * dx * inv3
        dy[oi + 4]! += mu[j]! * dyy * inv3
        dy[oi + 5]! += mu[j]! * dz * inv3
        dy[oj + 3]! -= mu[i]! * dx * inv3
        dy[oj + 4]! -= mu[i]! * dyy * inv3
        dy[oj + 5]! -= mu[i]! * dz * inv3
      }
    }
    for (let p = n; p < total; p++) {
      const op = 6 * p
      const xp = y[op]!, yp = y[op + 1]!, zp = y[op + 2]!
      let ax = 0, ay = 0, az = 0
      for (let j = 0; j < n; j++) {
        const oj = 6 * j
        const dx = y[oj]! - xp, dyy = y[oj + 1]! - yp, dz = y[oj + 2]! - zp
        const r2 = dx * dx + dyy * dyy + dz * dz + eps2
        const k = mu[j]! / (r2 * Math.sqrt(r2))
        ax += k * dx
        ay += k * dyy
        az += k * dz
      }
      dy[op + 3] = ax
      dy[op + 4] = ay
      dy[op + 5] = az
    }
  }
}

/**
 * An n-body simulation: a state buffer, the derivative and a Dopri5 integrator.
 * `advance(dt)` is the per-frame call (adaptive substeps, no allocation).
 */
export class NBody {
  readonly sys: NBodySystem
  readonly y: Float64Array
  t = 0
  readonly ode: Dopri5
  private readonly f: ReturnType<typeof nbodyDerivs>

  constructor(sys: NBodySystem, y0: ArrayLike<number>, opts: DopriOptions = {}) {
    this.sys = sys
    this.y = Float64Array.from(y0)
    if (this.y.length !== stateSize(sys)) throw new Error('NBody: state size mismatch')
    this.ode = new Dopri5(this.y.length, { rtol: 1e-10, atol: 1e-12, ...opts })
    this.f = nbodyDerivs(sys)
  }

  /** Advance by dt (either sign). */
  advance(dt: number): void {
    const t1 = this.t + dt
    let t = this.t
    let n = 0
    while (t !== t1) {
      t = this.ode.step(this.f, t, this.y, t1)
      if (++n > this.ode.maxSteps) throw new Error('NBody: too many steps')
    }
    this.t = t1
  }

  /** Call after editing y by hand (a burn, a spawned body). */
  touched(): void {
    this.ode.reset()
  }
}

// ---------------------------------------------------------------------------
// Diagnostics (massive bodies; particles carry no mass)
// ---------------------------------------------------------------------------

/** Total energy per unit G: Σ ½ μᵢ vᵢ² − Σᵢ<ⱼ μᵢ μⱼ / rᵢⱼ (multiply by 1/G for joules). */
export function totalEnergy(sys: NBodySystem, y: ArrayLike<number>): number {
  const n = sys.mu.length
  let e = 0
  for (let i = 0; i < n; i++) {
    const o = 6 * i
    e += 0.5 * sys.mu[i]! * (y[o + 3]! ** 2 + y[o + 4]! ** 2 + y[o + 5]! ** 2)
    for (let j = i + 1; j < n; j++) {
      const p = 6 * j
      const r = Math.hypot(y[o]! - y[p]!, y[o + 1]! - y[p + 1]!, y[o + 2]! - y[p + 2]!)
      e -= (sys.mu[i]! * sys.mu[j]!) / r
    }
  }
  return e
}

/** Total linear momentum Σ μᵢ vᵢ (per unit G). */
export function linearMomentum(sys: NBodySystem, y: ArrayLike<number>): [number, number, number] {
  const p: [number, number, number] = [0, 0, 0]
  for (let i = 0; i < sys.mu.length; i++) {
    const o = 6 * i
    p[0] += sys.mu[i]! * y[o + 3]!
    p[1] += sys.mu[i]! * y[o + 4]!
    p[2] += sys.mu[i]! * y[o + 5]!
  }
  return p
}

/** Total angular momentum Σ μᵢ rᵢ × vᵢ about the origin (per unit G). */
export function angularMomentum(sys: NBodySystem, y: ArrayLike<number>): [number, number, number] {
  const L: [number, number, number] = [0, 0, 0]
  for (let i = 0; i < sys.mu.length; i++) {
    const o = 6 * i
    const m = sys.mu[i]!
    const x = y[o]!, yy = y[o + 1]!, z = y[o + 2]!, vx = y[o + 3]!, vy = y[o + 4]!, vz = y[o + 5]!
    L[0] += m * (yy * vz - z * vy)
    L[1] += m * (z * vx - x * vz)
    L[2] += m * (x * vy - yy * vx)
  }
  return L
}

/** Shift positions and velocities so the massive bodies' barycentre is at rest at the origin. */
export function toBarycentre(sys: NBodySystem, y: Float64Array): Float64Array {
  let M = 0
  const c = [0, 0, 0, 0, 0, 0]
  for (let i = 0; i < sys.mu.length; i++) {
    M += sys.mu[i]!
    for (let k = 0; k < 6; k++) c[k]! += sys.mu[i]! * y[6 * i + k]!
  }
  const total = sys.mu.length + sys.particles
  for (let i = 0; i < total; i++) for (let k = 0; k < 6; k++) y[6 * i + k]! -= c[k]! / M
  return y
}

// ---------------------------------------------------------------------------
// Binaries: Kepler motion of two stars and the circumbinary stability limit
// ---------------------------------------------------------------------------

/**
 * Holman & Wiegert (1999, AJ 117, 621), eq. 3: critical semi-major axis of
 * circumbinary (P-type) test particles, in units of the binary semi-major axis,
 * for mass ratio μ = m₂/(m₁+m₂) (0.1–0.5) and binary eccentricity e (0–0.7).
 * Orbits beyond it survive 10⁴ binary periods at all phases.
 *   a_c = 1.60 + 5.10e − 2.22e² + 4.12μ − 4.27eμ − 5.09μ² + 4.61e²μ²  (±0.04 … ±0.36)
 */
export function holmanWiegertP(mu: number, e: number): number {
  return 1.6 + 5.1 * e - 2.22 * e * e + 4.12 * mu - 4.27 * e * mu - 5.09 * mu * mu + 4.61 * e * e * mu * mu
}

/**
 * Holman & Wiegert (1999), eq. 1: critical semi-major axis of S-type orbits
 * (around one star of the pair), in binary semi-major axes, μ the companion's
 * mass fraction:
 *   a_c = 0.464 − 0.380μ − 0.631e + 0.586μe + 0.150e² − 0.198μe²
 */
export function holmanWiegertS(mu: number, e: number): number {
  return 0.464 - 0.38 * mu - 0.631 * e + 0.586 * mu * e + 0.15 * e * e - 0.198 * mu * e * e
}

export interface Binary {
  /** Total μ = G(m₁ + m₂), semi-major axis of the relative orbit, eccentricity, mass ratio μ₂/(μ₁+μ₂). */
  muTotal: number
  a: number
  e: number
  q: number
}

/**
 * Positions of both stars about their barycentre at time t (periapsis at t = 0,
 * along +x, orbit in the xy plane, counter-clockwise), from Kepler's equation.
 * out = [x₁, y₁, x₂, y₂].
 */
export function binaryPositions(b: Binary, t: number, out: Float64Array): Float64Array {
  const n = Math.sqrt(b.muTotal / (b.a * b.a * b.a))
  const E = solveKepler(n * t, b.e)
  const rx = b.a * (Math.cos(E) - b.e)
  const ry = b.a * Math.sqrt(1 - b.e * b.e) * Math.sin(E)
  out[0] = -b.q * rx
  out[1] = -b.q * ry
  out[2] = (1 - b.q) * rx
  out[3] = (1 - b.q) * ry
  return out
}

export interface StabilityOptions {
  /** Circumbinary semi-major axes to try, in binary semi-major axes. */
  aRatios: number[]
  /** Starting longitudes per radius (default 8, as Holman & Wiegert). */
  phases?: number
  /** Binary periods to integrate (default 300; HW used 10⁴). */
  periods?: number
  /** Escape radius, binary semi-major axes (default 20). */
  escape?: number
  /** Close-approach radius to either star, binary semi-major axes (default 0.1). */
  closeApproach?: number
  rtol?: number
}

export interface StabilityResult {
  /** Fraction of phases that survived, per aRatio. */
  survival: number[]
  /** Smallest aRatio from which every larger tested ratio survived at every phase (NaN if none). */
  critical: number
}

/**
 * Circumbinary stability scan, the experiment of Holman & Wiegert (1999):
 * test particles start on circular coplanar prograde orbits about the
 * barycentre (speed √(μ/a)) at several longitudes, the binary starting at
 * periapsis; a particle is lost if it escapes or nears a star. The binary is
 * propagated analytically (Kepler), each particle on its own Dopri5.
 * Units: binary a = 1, μ_total = 1 (period 2π).
 */
export function circumbinaryStability(q: number, e: number, opts: StabilityOptions): StabilityResult {
  const b: Binary = { muTotal: 1, a: 1, e, q }
  const phases = opts.phases ?? 8
  const tEnd = 2 * Math.PI * (opts.periods ?? 300)
  const esc2 = (opts.escape ?? 20) ** 2
  const close2 = (opts.closeApproach ?? 0.1) ** 2
  const pos = new Float64Array(4)
  const m1 = 1 - q, m2 = q
  const f = (t: number, y: Float64Array, d: Float64Array) => {
    binaryPositions(b, t, pos)
    const dx1 = pos[0]! - y[0]!, dy1 = pos[1]! - y[1]!, dz = -y[2]!
    const dx2 = pos[2]! - y[0]!, dy2 = pos[3]! - y[1]!
    const r1 = dx1 * dx1 + dy1 * dy1 + dz * dz, r2 = dx2 * dx2 + dy2 * dy2 + dz * dz
    const k1 = m1 / (r1 * Math.sqrt(r1)), k2 = m2 / (r2 * Math.sqrt(r2))
    d[0] = y[3]!; d[1] = y[4]!; d[2] = y[5]!
    d[3] = k1 * dx1 + k2 * dx2
    d[4] = k1 * dy1 + k2 * dy2
    d[5] = (k1 + k2) * dz
  }
  const ode = new Dopri5(6, { rtol: opts.rtol ?? 1e-9, atol: 1e-12 })
  const y = new Float64Array(6)
  const survival: number[] = []
  for (const a of opts.aRatios) {
    let alive = 0
    for (let k = 0; k < phases; k++) {
      const phi = (2 * Math.PI * k) / phases
      const v = Math.sqrt(1 / a)
      y.set([a * Math.cos(phi), a * Math.sin(phi), 0, -v * Math.sin(phi), v * Math.cos(phi), 0])
      ode.reset()
      ode.h = 0.01
      let t = 0
      let lost = false
      while (t < tEnd) {
        t = ode.step(f, t, y, tEnd)
        const r2 = y[0]! * y[0]! + y[1]! * y[1]! + y[2]! * y[2]!
        if (r2 > esc2) { lost = true; break }
        binaryPositions(b, t, pos)
        const d1 = (y[0]! - pos[0]!) ** 2 + (y[1]! - pos[1]!) ** 2
        const d2 = (y[0]! - pos[2]!) ** 2 + (y[1]! - pos[3]!) ** 2
        if (d1 < close2 || d2 < close2) { lost = true; break }
      }
      if (!lost) alive++
    }
    survival.push(alive / phases)
  }
  let critical = NaN
  for (let i = opts.aRatios.length - 1; i >= 0; i--) {
    if (survival[i]! < 1) break
    critical = opts.aRatios[i]!
  }
  return { survival, critical }
}

/** Initial state of a binary about its barycentre at periapsis, for an NBody system: [star1, star2] (12 numbers). */
export function binaryState(b: Binary): Float64Array {
  const rp = b.a * (1 - b.e)
  const vp = Math.sqrt((b.muTotal * (1 + b.e)) / rp) // relative speed at periapsis
  return new Float64Array([
    -b.q * rp, 0, 0, 0, -b.q * vp, 0,
    (1 - b.q) * rp, 0, 0, 0, (1 - b.q) * vp, 0,
  ])
}
