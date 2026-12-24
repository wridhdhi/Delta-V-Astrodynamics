/**
 * Relative navigation (Act V · 5.3): an extended Kalman filter that tracks
 * the target's inertial state from noisy range and line-of-sight angles
 * taken by the chaser, plus the seeded noise that makes every flight (and
 * every test) repeat exactly.
 *
 * State X = [r_t; v_t] (inertial, m and m/s). The chaser knows its own state
 * (its own navigation is taken as perfect). Between measurements the
 * estimate moves on the two-body orbit it implies (Kepler, the same model
 * as the truth) and the covariance by the linearised two-body transition
 * Φ = [[I + ½GΔt², IΔt + GΔt³/6], [GΔt, I + ½GΔt²]], G = −μ/r³ (I − 3r̂r̂ᵀ).
 * Measurement: the line of sight d = r_t − r_c in the chaser's own Hill
 * frame (x up, y along-track, z normal): range |d|, azimuth atan2(dₓ, d_y)
 * in the orbit plane, elevation asin(d_z / |d|) out of it.
 */
import { hillFrame, toHillVec, type HillFrame } from './cw'
import { propagateKepler } from './orbit'
import { len3, type Vec3 } from './vec3'

/** Deterministic PRNG (mulberry32): the same seed, the same noise. */
export class Rng {
  private s: number
  private spare: number | null = null
  constructor(seed: number) {
    this.s = seed >>> 0
  }
  /** Uniform in [0, 1). */
  next(): number {
    let t = (this.s = (this.s + 0x6d2b79f5) >>> 0)
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  /** Standard normal (Box–Muller). */
  gauss(): number {
    if (this.spare !== null) {
      const g = this.spare
      this.spare = null
      return g
    }
    let u = 0
    while (u <= 1e-300) u = this.next()
    const v = this.next()
    const m = Math.sqrt(-2 * Math.log(u))
    this.spare = m * Math.sin(2 * Math.PI * v)
    return m * Math.cos(2 * Math.PI * v)
  }
}

/** Sensor noise: 1σ range (m, plus a share of the range) and 1σ of each angle (rad). */
export interface SensorSpec {
  rangeSigma: number
  rangeFrac: number
  angleSigma: number
  /** Seconds between measurements; the sensor's reach, m. */
  period: number
  maxRange: number
}

/** A measurement: range (m), azimuth and elevation (rad). */
export interface Measurement {
  t: number
  range: number
  az: number
  el: number
}

/** Range, azimuth and elevation of the line of sight d, given in the chaser's Hill frame. */
export function losAngles(dH: Readonly<Vec3>): { range: number; az: number; el: number } {
  const range = len3(dH)
  return { range, az: Math.atan2(dH[0], dH[1]), el: Math.asin(Math.max(-1, Math.min(1, dH[2] / range))) }
}

/** A noisy measurement of the target from the chaser, with the noise drawn from rng. */
export function measure(rC: Readonly<Vec3>, vC: Readonly<Vec3>, rT: Readonly<Vec3>, t: number, sensor: SensorSpec, rng: Rng): Measurement {
  const f = hillFrame(rC, vC)
  const d = toHillVec(f, [rT[0] - rC[0], rT[1] - rC[1], rT[2] - rC[2]])
  const m = losAngles(d)
  const sr = sensor.rangeSigma + sensor.rangeFrac * m.range
  return { t, range: m.range + sr * rng.gauss(), az: m.az + sensor.angleSigma * rng.gauss(), el: m.el + sensor.angleSigma * rng.gauss() }
}

/** 6×6 symmetric covariance, row-major. */
export type Cov6 = Float64Array

const N = 6

function matMul(a: Float64Array, ar: number, ac: number, b: Float64Array, bc: number): Float64Array {
  const out = new Float64Array(ar * bc)
  for (let i = 0; i < ar; i++)
    for (let k = 0; k < ac; k++) {
      const x = a[i * ac + k]!
      if (x === 0) continue
      for (let j = 0; j < bc; j++) out[i * bc + j]! += x * b[k * bc + j]!
    }
  return out
}

function transpose(a: Float64Array, r: number, c: number): Float64Array {
  const out = new Float64Array(r * c)
  for (let i = 0; i < r; i++) for (let j = 0; j < c; j++) out[j * r + i] = a[i * c + j]!
  return out
}

function inv3(m: Float64Array): Float64Array | null {
  const [a, b, c, d, e, f, g, h, i] = m as unknown as number[]
  const A = e! * i! - f! * h!, B = -(d! * i! - f! * g!), C = d! * h! - e! * g!
  const det = a! * A + b! * B + c! * C
  if (!(Math.abs(det) > 1e-300)) return null
  const k = 1 / det
  return Float64Array.from([A * k, -(b! * i! - c! * h!) * k, (b! * f! - c! * e!) * k, B * k, (a! * i! - c! * g!) * k, -(a! * f! - c! * d!) * k, C * k, -(a! * h! - b! * g!) * k, (a! * e! - b! * d!) * k])
}

/** Two-body transition over dt about position r (second order in dt). */
export function twoBodyPhi(r: Readonly<Vec3>, dt: number, mu: number): Float64Array {
  const R = len3(r)
  const k = -mu / (R * R * R)
  const u = [r[0] / R, r[1] / R, r[2] / R]
  const G = new Float64Array(9)
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) G[i * 3 + j] = k * ((i === j ? 1 : 0) - 3 * u[i]! * u[j]!)
  const P = new Float64Array(36)
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) {
      const I = i === j ? 1 : 0
      const g = G[i * 3 + j]!
      P[i * 6 + j] = I + 0.5 * g * dt * dt
      P[i * 6 + j + 3] = I * dt + (g * dt * dt * dt) / 6
      P[(i + 3) * 6 + j] = g * dt
      P[(i + 3) * 6 + j + 3] = I + 0.5 * g * dt * dt
    }
  return P
}

export interface NavFilter {
  /** Estimated target state (inertial) and its covariance. */
  r: Vec3
  v: Vec3
  P: Cov6
  /** Sim time of the estimate, s. */
  t: number
  /** Measurements taken so far, and the last one's residuals (range m, angles rad). */
  count: number
  lastResidual: { range: number; az: number; el: number } | null
}

/** A filter that starts from an estimate with a diagonal covariance in the target's Hill frame (σ of position, m, and velocity, m/s, per axis). */
export function createNavFilter(r: Readonly<Vec3>, v: Readonly<Vec3>, t: number, sigmaPosHill: Readonly<Vec3>, sigmaVelHill: Readonly<Vec3>): NavFilter {
  const f = hillFrame(r, v)
  const axes = [f.x, f.y, f.z]
  const P = new Float64Array(36)
  // P_rr = Σ σᵢ² eᵢeᵢᵀ (and the same for velocity): the Hill-frame diagonal in inertial axes.
  for (let k = 0; k < 3; k++) {
    const e = axes[k]!
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 3; j++) {
        P[i * 6 + j]! += sigmaPosHill[k]! ** 2 * e[i]! * e[j]!
        P[(i + 3) * 6 + j + 3]! += sigmaVelHill[k]! ** 2 * e[i]! * e[j]!
      }
  }
  return { r: [r[0], r[1], r[2]], v: [v[0], v[1], v[2]], P, t, count: 0, lastResidual: null }
}

/** Process noise: an unmodelled acceleration of this spectral density, (m/s²)²·s. */
const Q_ACCEL = 1e-12

/** Move the estimate to time t (no measurement). */
export function navPredict(nf: NavFilter, t: number, mu: number) {
  let dt = t - nf.t
  // Covariance in steps of at most 10 s (the transition is second order in dt).
  while (dt > 1e-9) {
    const h = Math.min(10, dt)
    const r: Vec3 = [0, 0, 0], v: Vec3 = [0, 0, 0]
    const Phi = twoBodyPhi(nf.r, h, mu)
    if (propagateKepler(nf.r, nf.v, h, mu, r, v)) {
      nf.r = r
      nf.v = v
    }
    const P = matMul(matMul(Phi, N, N, nf.P, N), N, N, transpose(Phi, N, N), N)
    const q = Q_ACCEL
    for (let i = 0; i < 3; i++) {
      P[i * 6 + i]! += (q * h * h * h) / 3
      P[i * 6 + i + 3]! += (q * h * h) / 2
      P[(i + 3) * 6 + i]! += (q * h * h) / 2
      P[(i + 3) * 6 + i + 3]! += q * h
    }
    nf.P = P
    nf.t += h
    dt -= h
  }
  nf.t = t
}

function wrapPi(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a))
}

/**
 * Fold a measurement in (the estimate first moved to its time). The chaser's
 * own state at that time is (rC, vC).
 */
export function navUpdate(nf: NavFilter, z: Measurement, rC: Readonly<Vec3>, vC: Readonly<Vec3>, sensor: SensorSpec, mu: number) {
  navPredict(nf, z.t, mu)
  const f: HillFrame = hillFrame(rC, vC)
  const d: Vec3 = [nf.r[0] - rC[0], nf.r[1] - rC[1], nf.r[2] - rC[2]]
  const dH = toHillVec(f, d)
  const pred = losAngles(dH)
  const rho = pred.range
  const xy2 = dH[0] * dH[0] + dH[1] * dH[1]
  const xy = Math.sqrt(xy2)
  // ∂(range, az, el)/∂d_H, then through d_H = R d (rows of R are the Hill axes).
  const Jh = [
    [dH[0] / rho, dH[1] / rho, dH[2] / rho],
    [dH[1] / xy2, -dH[0] / xy2, 0],
    [(-dH[0] * dH[2]) / (rho * rho * xy), (-dH[1] * dH[2]) / (rho * rho * xy), xy / (rho * rho)],
  ]
  const axes = [f.x, f.y, f.z]
  const H = new Float64Array(18)
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) {
      let s = 0
      for (let k = 0; k < 3; k++) s += Jh[i]![k]! * axes[k]![j]!
      H[i * 6 + j] = s
    }
  const sr = sensor.rangeSigma + sensor.rangeFrac * rho
  const Rm = [sr * sr, sensor.angleSigma ** 2, sensor.angleSigma ** 2]
  const PHt = matMul(nf.P, N, N, transpose(H, 3, N), 3)
  const S = matMul(H, 3, N, PHt, 3)
  for (let i = 0; i < 3; i++) S[i * 3 + i]! += Rm[i]!
  const Si = inv3(S)
  if (!Si) return
  const K = matMul(PHt, N, 3, Si, 3)
  const y = [z.range - pred.range, wrapPi(z.az - pred.az), z.el - pred.el]
  const dx = new Float64Array(6)
  for (let i = 0; i < 6; i++) dx[i] = K[i * 3]! * y[0]! + K[i * 3 + 1]! * y[1]! + K[i * 3 + 2]! * y[2]!
  nf.r = [nf.r[0] + dx[0]!, nf.r[1] + dx[1]!, nf.r[2] + dx[2]!]
  nf.v = [nf.v[0] + dx[3]!, nf.v[1] + dx[4]!, nf.v[2] + dx[5]!]
  // Joseph form: P = (I − KH) P (I − KH)ᵀ + K R Kᵀ (stays symmetric and positive).
  const KH = matMul(K, N, 3, H, N)
  const IKH = new Float64Array(36)
  for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) IKH[i * 6 + j] = (i === j ? 1 : 0) - KH[i * 6 + j]!
  const A = matMul(matMul(IKH, N, N, nf.P, N), N, N, transpose(IKH, N, N), N)
  for (let i = 0; i < 6; i++)
    for (let j = 0; j < 6; j++) {
      let s = 0
      for (let k = 0; k < 3; k++) s += K[i * 3 + k]! * Rm[k]! * K[j * 3 + k]!
      A[i * 6 + j]! += s
    }
  nf.P = A
  nf.count++
  nf.lastResidual = { range: y[0]!, az: y[1]!, el: y[2]! }
}

/**
 * The 3×3 position (or velocity) block of the covariance in a Hill frame
 * (f of the target): C = R P R ᵀ, row-major; σ along each Hill axis is √Cᵢᵢ.
 */
export function hillBlock(nf: NavFilter, f: HillFrame, block: 'r' | 'v'): number[] {
  const o = block === 'r' ? 0 : 3
  const axes = [f.x, f.y, f.z]
  const C: number[] = new Array(9).fill(0)
  for (let a = 0; a < 3; a++)
    for (let b = 0; b < 3; b++) {
      let s = 0
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) s += axes[a]![i]! * nf.P[(o + i) * 6 + o + j]! * axes[b]![j]!
      C[a * 3 + b] = s
    }
  return C
}

/** 1σ ellipse of a 2×2 covariance [[a, b], [b, c]]: semi-axes (m) and the angle of the major one (rad from the first axis). */
export function ellipse2(a: number, b: number, c: number): { major: number; minor: number; angle: number } {
  const tr = (a + c) / 2
  const dd = Math.sqrt(Math.max(0, ((a - c) / 2) ** 2 + b * b))
  const l1 = tr + dd, l2 = Math.max(0, tr - dd)
  return { major: Math.sqrt(l1), minor: Math.sqrt(l2), angle: 0.5 * Math.atan2(2 * b, a - c) }
}

/** Root-sum-square of the three position σ (the trace of the position block), m. */
export function positionSigma(nf: NavFilter): number {
  return Math.sqrt(nf.P[0]! + nf.P[7]! + nf.P[14]!)
}

/** Root-sum-square of the three velocity σ, m/s. */
export function velocitySigma(nf: NavFilter): number {
  return Math.sqrt(nf.P[21]! + nf.P[28]! + nf.P[35]!)
}

/** Copy of a filter (planning runs). */
export function cloneNav(nf: NavFilter): NavFilter {
  return { r: [...nf.r] as Vec3, v: [...nf.v] as Vec3, P: new Float64Array(nf.P), t: nf.t, count: nf.count, lastResidual: nf.lastResidual && { ...nf.lastResidual } }
}
