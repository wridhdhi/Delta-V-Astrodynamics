/**
 * Act VIII: mean (orbit-averaged) elements under J₂, and rails that carry
 * them over long coasts.
 *
 * An orbit under J₂ has no fixed conic. Its osculating elements swing every
 * revolution (in LEO a moves ±9 km, e by ~0.001; at a Molniya perigee a
 * dips ~130 km) around mean elements that move only slowly: Ω and ω turn at
 * the secular rates, a, e, i hold. Goals and the HUD read the mean elements;
 * rails warp them.
 *
 * `averageOrbit` takes the mean elements numerically: it integrates one
 * revolution forward from the state with the flight's own force model
 * (two-body + J₂, RK4 with a step sized to the local orbital rate), averages
 * the osculating elements over time and records what is left, the
 * short-period part, as a table over the revolution's phase. On rails the
 * mean elements move by `advanceMeanElementsJ2` (first-order secular rates);
 * the osculating state anywhere along the way is the mean conic plus the
 * table at that phase. So rails stop and start at any point of an orbit
 * without the mean orbit jumping (treating the osculating state as mean
 * would shift a by up to twice the short-period swing at every switch).
 *
 * Elements here are non-singular: a, (ex, ey) = e·(cos ω, sin ω), i, Ω and
 * the mean argument of latitude λ = ω + M, so a circular orbit is no special
 * case. Near-circular orbits (e < 0.01) key the table on λ (their
 * short-period terms follow the argument of latitude); eccentric ones on M
 * (theirs follow the distance from perigee), the e-vector offsets turning
 * with ω.
 *
 * Pure TS, SI units, no allocation in the per-frame paths except small
 * arrays.
 */
import { elementsFromState, meanFromTrue, stateFromElements, trueFromMean } from './orbit'
import { advanceMeanElementsJ2, j2Acceleration, j2SecularRates, type MeanElements } from './perturbations'
import type { Vec3 } from './vec3'

const TWO_PI = 2 * Math.PI
const wrap = (x: number) => ((x % TWO_PI) + TWO_PI) % TWO_PI
/** Angle a − b brought into (−π, π]. */
const angDiff = (a: number, b: number) => {
  const d = wrap(a - b)
  return d > Math.PI ? d - TWO_PI : d
}

/** Below this mean eccentricity the table is keyed on λ (near-circular), else on M. */
export const CIRCULAR_E = 0.01

/** Non-singular elements (see the file header). */
export interface NsElements {
  a: number
  ex: number
  ey: number
  inc: number
  raan: number
  /** Mean argument of latitude λ = ω + M, rad (unwrapped where it is integrated). */
  lambda: number
}

/** The gravity field the averaging flies: μ, R, J₂ (m³/s², m, —). */
export interface J2Field {
  mu: number
  R: number
  J2: number
}

/** Osculating non-singular elements of a state (two-body conversion with μ). */
export function nsFromState(r: Readonly<Vec3>, v: Readonly<Vec3>, mu: number): NsElements {
  const el = elementsFromState(r, v, mu)
  const M = meanFromTrue(el.nu, el.e)
  return { a: el.a, ex: el.e * Math.cos(el.argp), ey: el.e * Math.sin(el.argp), inc: el.inc, raan: el.raan, lambda: el.argp + M }
}

/** Classical elements (MeanElements shape) of non-singular ones. */
export function classicalOf(n: Readonly<NsElements>): MeanElements {
  const e = Math.hypot(n.ex, n.ey)
  const argp = e > 0 ? wrap(Math.atan2(n.ey, n.ex)) : 0
  return { a: n.a, e, inc: n.inc, raan: wrap(n.raan), argp, M: wrap(n.lambda - argp) }
}

/** State vector of non-singular elements (two-body conic with μ). */
export function stateFromNs(n: Readonly<NsElements>, mu: number, rOut: Vec3, vOut: Vec3): void {
  const c = classicalOf(n)
  stateFromElements(c.a, c.e, c.inc, c.raan, c.argp, trueFromMean(c.M, c.e), mu, rOut, vOut)
}

/** A revolution averaged: the mean elements at t0, their secular rates, and the short-period table. */
export interface MeanOrbit {
  field: J2Field
  /** Sim time the mean elements hold at, s. */
  t0: number
  /** Mean elements at t0 (λ in [0, 2π)). */
  mean: NsElements
  /** The same, classical (for advanceMeanElementsJ2). */
  classical: MeanElements
  /** Secular rates of Ω, ω and λ = ω + M, rad/s (first-order J₂ on the mean a, e, i). */
  raanDot: number
  argpDot: number
  lambdaDot: number
  /** Near-circular: table keyed on λ; else on M. */
  circular: boolean
  /** Short-period table: phase (rad, 0 … 2π, increasing) and osculating − mean (a, ex, ey, i, Ω, λ) per row. */
  phase: Float64Array
  offset: Float64Array
  /** Length of the averaging window (one revolution of the phase), s. */
  period: number
  /** Largest short-period swing seen in a, m (for the HUD's note on osculating vs mean). */
  aSwing: number
}

/** Steps per revolution of the averaging run (local step = 2π/STEPS of √(r³/μ)). */
const STEPS = 360
/** The averaging gives up past this many steps (a grazing or unbound orbit). */
const MAX_STEPS = 6_000

/** Two-body + J₂ acceleration into out. */
function accel(r: Readonly<Vec3>, f: J2Field, out: Vec3, tmp: Vec3) {
  const rr = Math.hypot(r[0], r[1], r[2])
  const k = -f.mu / (rr * rr * rr)
  j2Acceleration(r, f.mu, f.R, f.J2, tmp)
  out[0] = k * r[0] + tmp[0]
  out[1] = k * r[1] + tmp[1]
  out[2] = k * r[2] + tmp[2]
}

/** One RK4 step of (r, v) under two-body + J₂, in place. */
function rk4(r: Vec3, v: Vec3, h: number, f: J2Field, w: Float64Array) {
  const a: Vec3 = [0, 0, 0], tmp: Vec3 = [0, 0, 0], p: Vec3 = [0, 0, 0]
  // k1
  accel(r, f, a, tmp)
  for (let i = 0; i < 3; i++) { w[i] = v[i]!; w[3 + i] = a[i]! }
  // k2
  for (let i = 0; i < 3; i++) p[i] = r[i]! + 0.5 * h * w[i]!
  accel(p, f, a, tmp)
  for (let i = 0; i < 3; i++) { w[6 + i] = v[i]! + 0.5 * h * w[3 + i]!; w[9 + i] = a[i]! }
  // k3
  for (let i = 0; i < 3; i++) p[i] = r[i]! + 0.5 * h * w[6 + i]!
  accel(p, f, a, tmp)
  for (let i = 0; i < 3; i++) { w[12 + i] = v[i]! + 0.5 * h * w[9 + i]!; w[15 + i] = a[i]! }
  // k4
  for (let i = 0; i < 3; i++) p[i] = r[i]! + h * w[12 + i]!
  accel(p, f, a, tmp)
  for (let i = 0; i < 3; i++) { w[18 + i] = v[i]! + h * w[15 + i]!; w[21 + i] = a[i]! }
  for (let i = 0; i < 3; i++) {
    r[i] = r[i]! + (h / 6) * (w[i]! + 2 * w[6 + i]! + 2 * w[12 + i]! + w[18 + i]!)
    v[i] = v[i]! + (h / 6) * (w[3 + i]! + 2 * w[9 + i]! + 2 * w[15 + i]! + w[21 + i]!)
  }
}

/**
 * Average one revolution from (r, v) at sim time t: the mean elements, their
 * secular rates and the short-period table. Null when the orbit is not a
 * closed one clear of the body (e ≥ 0.95, or perigee under the surface).
 */
export function averageOrbit(r0: Readonly<Vec3>, v0: Readonly<Vec3>, t0: number, field: J2Field): MeanOrbit | null {
  const { mu, R } = field
  const first = nsFromState(r0, v0, mu)
  const e0 = Math.hypot(first.ex, first.ey)
  if (!(first.a > 0) || !(e0 < 0.95) || first.a * (1 - e0) < R) return null
  const circular = e0 < CIRCULAR_E
  const phaseOf = (n: NsElements) => (circular ? n.lambda : n.lambda - Math.atan2(n.ey, n.ex))

  // One revolution of the phase, sampled at every step.
  const ts: number[] = [], els: NsElements[] = []
  const r: Vec3 = [r0[0], r0[1], r0[2]], v: Vec3 = [v0[0], v0[1], v0[2]]
  const w = new Float64Array(24)
  let t = 0
  let el = first
  const ph0 = phaseOf(first)
  let unwrapped = 0
  let prevPh = ph0
  let lamUnwrap = first.lambda, lamPrev = first.lambda
  const push = (tt: number, n: NsElements) => {
    ts.push(tt)
    els.push({ ...n, lambda: lamUnwrap })
  }
  push(0, el)
  for (let k = 0; k < MAX_STEPS; k++) {
    const rr = Math.hypot(r[0], r[1], r[2])
    let h = (TWO_PI / STEPS) * Math.sqrt((rr * rr * rr) / mu)
    rk4(r, v, h, field, w)
    const next = nsFromState(r, v, mu)
    const ph = phaseOf(next)
    const dph = angDiff(ph, prevPh)
    const dl = angDiff(next.lambda, lamPrev)
    if (unwrapped + dph >= TWO_PI) {
      // The revolution closes inside this step: end the window there (linear in the phase).
      const f = (TWO_PI - unwrapped) / dph
      h *= f
      const tEnd = t + h
      const lamEnd = lamUnwrap + f * dl
      const lerp = (x: number, y: number) => x + f * (y - x)
      const mid: NsElements = {
        a: lerp(el.a, next.a), ex: lerp(el.ex, next.ex), ey: lerp(el.ey, next.ey), inc: lerp(el.inc, next.inc),
        raan: el.raan + f * angDiff(next.raan, el.raan), lambda: lamEnd,
      }
      ts.push(tEnd)
      els.push(mid)
      t = tEnd
      break
    }
    unwrapped += dph
    prevPh = ph
    lamUnwrap += dl
    lamPrev = next.lambda
    t += h
    el = next
    push(t, next)
    if (k === MAX_STEPS - 1) return null
    if (next.a * (1 - Math.hypot(next.ex, next.ey)) < R) return null
  }
  const T = t
  if (!(T > 0)) return null

  // Time averages (trapezoid on the uneven samples). Ω and λ: unwrapped against the first sample.
  const n = ts.length
  const avg = (get: (i: number) => number) => {
    let s = 0
    for (let i = 1; i < n; i++) s += 0.5 * (get(i) + get(i - 1)) * (ts[i]! - ts[i - 1]!)
    return s / T
  }
  const raanU = new Float64Array(n)
  raanU[0] = els[0]!.raan
  for (let i = 1; i < n; i++) raanU[i] = raanU[i - 1]! + angDiff(els[i]!.raan, els[i - 1]!.raan)
  // First pass: mean a, e, i for the secular rates.
  const a1 = avg((i) => els[i]!.a)
  const i1 = avg((i) => els[i]!.inc)
  const e1 = Math.hypot(avg((i) => els[i]!.ex), avg((i) => els[i]!.ey))
  let rates = j2SecularRates(a1, e1, i1, mu, R, field.J2)
  let lambdaDot = rates.argpDot + rates.meanAnomalyDot
  // Second pass: the linear drifts taken out before averaging Ω, λ and the e-vector (it turns at ω̇).
  const mean = (): NsElements => {
    const rot = (i: number) => -rates.argpDot * ts[i]!
    const ex = avg((i) => els[i]!.ex * Math.cos(rot(i)) - els[i]!.ey * Math.sin(rot(i)))
    const ey = avg((i) => els[i]!.ex * Math.sin(rot(i)) + els[i]!.ey * Math.cos(rot(i)))
    return {
      a: avg((i) => els[i]!.a),
      ex, ey,
      inc: avg((i) => els[i]!.inc),
      raan: avg((i) => raanU[i]! - rates.raanDot * ts[i]!),
      lambda: avg((i) => els[i]!.lambda - lambdaDot * ts[i]!),
    }
  }
  let m = mean()
  rates = j2SecularRates(m.a, Math.hypot(m.ex, m.ey), m.inc, mu, R, field.J2)
  lambdaDot = rates.argpDot + rates.meanAnomalyDot
  m = mean()
  const meanAnomalyDot = rates.meanAnomalyDot

  // The short-period table: osculating − mean at each sample, by phase.
  const phase = new Float64Array(n)
  const offset = new Float64Array(n * 6)
  let aSwing = 0
  for (let i = 0; i < n; i++) {
    const ti = ts[i]!
    const dw = rates.argpDot * ti
    const c = Math.cos(dw), s = Math.sin(dw)
    const mex = m.ex * c - m.ey * s, mey = m.ex * s + m.ey * c
    const x = els[i]!
    let dex = x.ex - mex, dey = x.ey - mey
    // Eccentric orbits: the e-vector offsets ride with ω (stored in the frame of ω at t0).
    if (!circular) {
      const ddx = dex * c + dey * s, ddy = -dex * s + dey * c
      dex = ddx
      dey = ddy
    }
    phase[i] = circular ? lambdaDot * ti : meanAnomalyDot * ti
    const o = 6 * i
    offset[o] = x.a - m.a
    offset[o + 1] = dex
    offset[o + 2] = dey
    offset[o + 3] = x.inc - m.inc
    offset[o + 4] = raanU[i]! - (m.raan + rates.raanDot * ti)
    offset[o + 5] = x.lambda - (m.lambda + lambdaDot * ti)
    aSwing = Math.max(aSwing, Math.abs(offset[o]!))
  }
  // The phase runs 0 … 2π over the window (it is linear in time by construction).
  const scale = TWO_PI / Math.max(1e-12, phase[n - 1]!)
  for (let i = 0; i < n; i++) phase[i] = phase[i]! * scale

  const meanNs: NsElements = { ...m, raan: wrap(m.raan), lambda: wrap(m.lambda) }
  return {
    field,
    t0,
    mean: meanNs,
    classical: classicalOf(meanNs),
    raanDot: rates.raanDot,
    argpDot: rates.argpDot,
    lambdaDot,
    circular,
    phase,
    offset,
    period: T,
    aSwing,
  }
}

/**
 * A state whose MEAN orbit is the given one (a, e, i, Ω, ω; the vehicle at
 * true anomaly ν): the two-body state is corrected until averaging gives back
 * the mean a, e and i asked for (a few passes). A level that says "600 km
 * circular" means the mean orbit: the osculating one at the start point is
 * kilometres off it.
 */
export function stateForMean(
  a: number, e: number, inc: number, raan: number, argp: number, nu: number, field: J2Field,
  rOut: Vec3 = [0, 0, 0], vOut: Vec3 = [0, 0, 0],
): { r: Vec3; v: Vec3 } {
  let ao = a, eo = e, io = inc
  for (let k = 0; k < 6; k++) {
    stateFromElements(ao, eo, io, raan, argp, nu, field.mu, rOut, vOut)
    const m = averageOrbit(rOut, vOut, 0, field)
    if (!m) break
    const da = a - m.classical.a, de = e - m.classical.e, di = inc - m.classical.inc
    if (Math.abs(da) < 0.5 && Math.abs(de) < 1e-7 && Math.abs(di) < 1e-8) break
    ao += da
    eo = Math.max(0, eo + de)
    io += di
  }
  return { r: rOut, v: vOut }
}

/** Mean elements at sim time t (secular J₂ motion from t0, by advanceMeanElementsJ2). */
export function meanAt(m: MeanOrbit, t: number): MeanElements {
  return advanceMeanElementsJ2(m.classical, t - m.t0, m.field.mu, m.field.R, m.field.J2)
}

/** Short-period offsets at a phase (rad), interpolated in the table, into out[6]. */
function offsetAt(m: MeanOrbit, ph: number, out: Float64Array) {
  const p = m.phase
  const n = p.length
  const x = wrap(ph)
  // Binary search for p[k] ≤ x < p[k + 1].
  let lo = 0, hi = n - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (p[mid]! <= x) lo = mid
    else hi = mid
  }
  const span = p[hi]! - p[lo]!
  const f = span > 0 ? Math.min(1, Math.max(0, (x - p[lo]!) / span)) : 0
  for (let j = 0; j < 6; j++) out[j] = m.offset[6 * lo + j]! + f * (m.offset[6 * hi + j]! - m.offset[6 * lo + j]!)
}

const offBuf = new Float64Array(6)

/** The osculating state at sim time t: the mean conic plus the short-period table. Writes r, v. */
export function oscAt(m: MeanOrbit, t: number, rOut: Vec3, vOut: Vec3): void {
  const dt = t - m.t0
  const ph = m.circular ? m.lambdaDot * dt : m.lambdaDot * dt - m.argpDot * dt
  oscFromMean(m, meanAt(m, t), ph, m.argpDot * dt, rOut, vOut)
}

/**
 * The osculating state of mean elements `c` with m's short-period table read
 * at `phase` (the mean λ advance since m.t0, or the mean-anomaly advance on an
 * eccentric orbit), the e-vector offsets turned by `dArgp` (ω's turn since
 * m.t0). Writes r, v. (oscAt is this along m's own secular motion; the decay
 * rails call it with elements they integrate themselves.)
 */
export function oscFromMean(m: MeanOrbit, c: Readonly<MeanElements>, phase: number, dArgp: number, rOut: Vec3, vOut: Vec3): void {
  const lam = c.argp + c.M
  offsetAt(m, phase, offBuf)
  let dex = offBuf[1]!, dey = offBuf[2]!
  if (!m.circular) {
    const dw = dArgp
    const cw = Math.cos(dw), sw = Math.sin(dw)
    const x = dex * cw - dey * sw, y = dex * sw + dey * cw
    dex = x
    dey = y
  }
  const ns: NsElements = {
    a: c.a + offBuf[0]!,
    ex: c.e * Math.cos(c.argp) + dex,
    ey: c.e * Math.sin(c.argp) + dey,
    inc: c.inc + offBuf[3]!,
    raan: c.raan + offBuf[4]!,
    lambda: lam + offBuf[5]!,
  }
  stateFromNs(ns, m.field.mu, rOut, vOut)
}

/**
 * Rails for a perturbation that matters over a coast (Act VIII). The sim
 * calls `propagate` in place of Kepler's equation while the perturbation is
 * active: it moves (r, v) in place from sim time t by up to dt seconds along
 * the averaged motion and returns the time it advanced (0: it cannot, and
 * nothing changed). `floorRadius` is where rails must stop (the top of the
 * air): a decaying orbit stops there. `maxWarp` is the warp it allows.
 */
export interface RailsPropagator {
  readonly maxWarp: number
  propagate(r: Vec3, v: Vec3, t: number, dt: number, floorRadius: number): number
}

/** Highest warp on J₂ rails: a year in about three seconds. */
export const MAX_WARP_J2 = 10_000_000

/** Rebuild the table of an eccentric orbit once ω has turned this far (its offsets follow 2ω + 2ν). */
const REBUILD_ARGP = 10 * (Math.PI / 180)

/**
 * J₂ rails: mean elements by advanceMeanElementsJ2, the osculating state from
 * the short-period table. Consecutive calls continue the same mean orbit; a
 * state changed in between (stepped flight, a burn) is averaged afresh.
 */
export class J2Rails implements RailsPropagator {
  readonly maxWarp = MAX_WARP_J2
  orbit: MeanOrbit | null = null
  private readonly lastR: Vec3 = [NaN, NaN, NaN]
  private readonly lastV: Vec3 = [NaN, NaN, NaN]
  private lastT = NaN

  constructor(readonly field: J2Field) {}

  /** Does (r, v, t) continue the last rails output exactly? */
  continues(r: Readonly<Vec3>, v: Readonly<Vec3>, t: number): boolean {
    return t === this.lastT && r[0] === this.lastR[0] && r[1] === this.lastR[1] && r[2] === this.lastR[2] && v[0] === this.lastV[0] && v[1] === this.lastV[1] && v[2] === this.lastV[2]
  }

  /** The mean orbit through (r, v, t): the one the rails carry when they continue, else averaged now. */
  orbitFor(r: Readonly<Vec3>, v: Readonly<Vec3>, t: number): MeanOrbit | null {
    if (this.orbit && this.continues(r, v, t)) return this.orbit
    return averageOrbit(r, v, t, this.field)
  }

  propagate(r: Vec3, v: Vec3, t: number, dt: number, floorRadius: number): number {
    if (!(dt > 0)) return 0
    if (!this.orbit || !this.continues(r, v, t)) this.orbit = averageOrbit(r, v, t, this.field)
    const m = this.orbit
    if (!m) return 0
    if (m.classical.a * (1 - m.classical.e) <= floorRadius) return 0
    oscAt(m, t + dt, r, v)
    this.lastR[0] = r[0]; this.lastR[1] = r[1]; this.lastR[2] = r[2]
    this.lastV[0] = v[0]; this.lastV[1] = v[1]; this.lastV[2] = v[2]
    this.lastT = t + dt
    // An eccentric orbit's offsets drift out of step as ω turns: average again from where it is.
    if (!m.circular && Math.abs(m.argpDot * (t + dt - m.t0)) > REBUILD_ARGP) {
      const fresh = averageOrbit(r, v, t + dt, this.field)
      if (fresh) this.orbit = fresh
    }
    return dt
  }
}
