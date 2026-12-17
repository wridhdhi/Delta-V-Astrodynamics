/**
 * A piece of debris on a fixed two-body orbit (no engine, no air on its
 * orbit), for the prediction level. Its position at any time comes from
 * Kepler's equation; so does the time it crosses an altitude.
 */
import { DEG, MU, R_EARTH } from '@/sim/constants'
import {
  eccentricFromTrue,
  meanFromTrue,
  meanMotion,
  perifocalBasis,
  stateOnOrbit,
  trueFromMean,
} from '@/sim/orbit'
import type { Vec3 } from '@/sim/vec3'
import type { DebrisSpec } from './levels'

const TWO_PI = 2 * Math.PI

export class Debris {
  readonly name: string
  /** Semi-major axis, m; eccentricity; mean motion, rad/s; period, s. */
  readonly a: number
  readonly e: number
  readonly n: number
  readonly period: number
  /** True and mean anomaly at mission start, rad. */
  readonly nu0: number
  readonly M0: number
  readonly rp: number
  readonly ra: number
  readonly inc: number
  readonly raan: number
  readonly argp: number
  readonly P: Vec3
  readonly Q: Vec3
  private readonly p: number
  private readonly mu: number

  constructor(spec: DebrisSpec, mu = MU) {
    this.name = spec.name
    this.mu = mu
    this.rp = R_EARTH + spec.periapsisKm * 1000
    this.ra = R_EARTH + spec.apoapsisKm * 1000
    this.a = (this.rp + this.ra) / 2
    this.e = (this.ra - this.rp) / (this.ra + this.rp)
    this.p = this.a * (1 - this.e * this.e)
    this.n = meanMotion(this.a, mu)
    this.period = TWO_PI / this.n
    this.nu0 = spec.trueAnomalyDeg * DEG
    this.M0 = meanFromTrue(this.nu0, this.e)
    this.inc = spec.inclinationDeg * DEG
    this.raan = spec.raanDeg * DEG
    this.argp = spec.argPeriapsisDeg * DEG
    const b = perifocalBasis(this.inc, this.raan, this.argp)
    this.P = b.p
    this.Q = b.q
  }

  /** True anomaly at mission time t, rad. */
  trueAnomalyAt(t: number): number {
    return trueFromMean(this.M0 + this.n * t, this.e)
  }

  /** Inertial position and velocity at mission time t. */
  stateAt(t: number, rOut: Vec3, vOut: Vec3) {
    stateOnOrbit(this.p, this.e, this.P, this.Q, this.trueAnomalyAt(t), this.mu, rOut, vOut)
  }

  /** Radius at true anomaly ν, m. */
  radiusAt(nu: number): number {
    return this.p / (1 + this.e * Math.cos(nu))
  }

  /**
   * The first mission time after `after` at which the debris is at radius r
   * (going either way), s. Two true anomalies have that radius, ±ν_c with
   * cos ν_c = (p/r − 1)/e; the answer is the nearer one ahead in mean anomaly.
   */
  crossingTime(r: number, after = 0): { t: number; nu: number; E: number; M: number; outbound: boolean } {
    const c = (this.p / r - 1) / this.e
    if (Math.abs(c) > 1) throw new Error('The debris never reaches that radius')
    const nuOut = Math.acos(c)
    const Mnow = this.M0 + this.n * after
    let best: { t: number; nu: number; E: number; M: number; outbound: boolean } | null = null
    for (const [nu, outbound] of [
      [nuOut, true],
      [TWO_PI - nuOut, false],
    ] as const) {
      const M = meanFromTrue(nu, this.e)
      const dM = (((M - Mnow) % TWO_PI) + TWO_PI) % TWO_PI
      const t = after + dM / this.n
      const E = ((eccentricFromTrue(nu, this.e) % TWO_PI) + TWO_PI) % TWO_PI
      if (!best || t < best.t) best = { t, nu, E, M, outbound }
    }
    return best!
  }
}
