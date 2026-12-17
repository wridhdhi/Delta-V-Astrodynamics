/**
 * GEO slots and phasing (3.4): where a geostationary satellite sits over the
 * ground, how fast it drifts, and the two-burn phasing manoeuvre that moves
 * it. Pure functions, SI units unless the name says deg or days.
 *
 * Phasing: a burn at r₀ changes the period to T₁; every revolution the
 * satellite comes back to the same inertial point while the Earth has turned
 * ω⊕·T₁, so it gains ω⊕·(T₀ − T₁) of longitude per revolution (T₀ = one
 * sidereal day). After N revolutions a second, equal burn there restores the
 * circular orbit:  Δλ = N · 360° · (T₀ − T₁) / T₀.
 */
import { DEG } from '@/sim/constants'
import { circularSpeed, visViva, type OrbitElements } from '@/sim/orbit'
import type { Vec3 } from '@/sim/vec3'
import { subSatellitePoint } from './groundTrack'

export const DAY = 86_400

/** Radius of the geostationary orbit, m: the circular orbit whose period is one sidereal day, r = ∛(μ/ω²). */
export function geostationaryRadius(mu: number, omega: number): number {
  return Math.cbrt(mu / (omega * omega))
}

/** One sidereal day, s. */
export function siderealDay(omega: number): number {
  return (2 * Math.PI) / omega
}

/** East longitude of the sub-satellite point, deg in (−180, 180]. */
export function longitudeDeg(r: Readonly<Vec3>, t: number, omega: number): number {
  return subSatellitePoint(r, t, omega).longitudeDeg
}

/** Signed difference a − b of two longitudes, deg in (−180, 180]. */
export function lonDiffDeg(a: number, b: number): number {
  const d = (((a - b) % 360) + 540) % 360 - 180
  return d === -180 ? 180 : d
}

/**
 * Drift over the ground, deg per day (east positive): the mean motion
 * against the Earth's spin, (n − ω⊕). Zero only at the geostationary radius.
 */
export function driftDegPerDay(el: OrbitElements, mu: number, omega: number): number {
  if (!(el.e < 1) || !(el.a > 0)) return NaN
  const n = Math.sqrt(mu / (el.a * el.a * el.a))
  return ((n - omega) / DEG) * DAY
}

export interface PhasingPlan {
  /** Period of the drift orbit, s. */
  period: number
  /** Its semi-major axis, m. */
  a: number
  /** Each of the two equal burns, m/s (into the drift orbit, out of it). */
  dv: number
  /** Ground drift on the drift orbit, deg/day. */
  driftDegPerDay: number
}

/**
 * The phasing pair that moves a geostationary satellite dLonDeg east (west
 * if negative) in `revs` revolutions of the drift orbit, burning at radius r₀.
 * East means a shorter period: burn retrograde first, prograde at the end.
 */
export function phasingPlan(dLonDeg: number, revs: number, r0: number, mu: number, omega: number): PhasingPlan {
  const T0 = siderealDay(omega)
  const period = T0 * (1 - dLonDeg / (360 * revs))
  const a = Math.cbrt(mu * (period / (2 * Math.PI)) ** 2)
  const dv = Math.abs(visViva(r0, a, mu) - circularSpeed(r0, mu))
  return { period, a, dv, driftDegPerDay: (dLonDeg / (revs * period)) * DAY }
}
