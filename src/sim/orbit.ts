/**
 * Two-body orbit elements from a 3D state vector (Earth-centred inertial,
 * z along the spin axis), plus closed-form manoeuvre helpers.
 * Units follow the inputs (SI by default).
 */
import { MU, OMEGA_EARTH, R_EARTH } from './constants'
import { cross3, dot3, len3, normalize3, type Vec3 } from './vec3'

export interface OrbitElements {
  /** Semi-major axis. Negative for hyperbolic orbits. */
  a: number
  e: number
  /** Specific orbital energy ε = v²/2 − μ/r. */
  energy: number
  /** Specific angular momentum |r × v|, and the vector. */
  h: number
  hVec: Vec3
  /** Inclination (angle between h and the spin axis), rad, 0..π. */
  inc: number
  /** Right ascension of the ascending node, rad (0 for equatorial orbits). */
  raan: number
  /** Periapsis and apoapsis radii. ra = Infinity when e ≥ 1. */
  rp: number
  ra: number
  /** Altitudes above the reference radius. */
  peAlt: number
  apAlt: number
  /** True anomaly, rad, in [0, 2π). */
  nu: number
  /** Perifocal basis: P toward periapsis (r̂ for a circle), Q 90° ahead in the direction of motion. */
  pHat: Vec3
  qHat: Vec3
  /**
   * Argument of periapsis ω, rad in [0, 2π): from the ascending node to
   * periapsis, along the motion (from the x axis for an equatorial orbit).
   * Undefined in a circle (periapsis is then wherever the vehicle is).
   */
  argp: number
  /** Argument of latitude u = ω + ν, rad in [0, 2π): the angle from the ascending node to the vehicle. */
  argLat: number
  /** Period, s. Infinity when e ≥ 1. */
  period: number
  /** Flight path angle above local horizontal, rad. */
  fpa: number
  /** Time until next apoapsis / periapsis, s. Infinity when undefined. */
  timeToAp: number
  timeToPe: number
}

const TWO_PI = 2 * Math.PI
const wrap = (x: number) => ((x % TWO_PI) + TWO_PI) % TWO_PI

export function elementsFromState(r: Readonly<Vec3>, v: Readonly<Vec3>, mu = MU, bodyRadius = R_EARTH): OrbitElements {
  const rm = len3(r)
  const v2 = dot3(v, v)
  const rv = dot3(r, v)
  const hVec = cross3(r, v)
  const h = len3(hVec)
  const energy = v2 / 2 - mu / rm
  const a = -mu / (2 * energy)

  // Eccentricity vector: ((v² − μ/r) r − (r·v) v) / μ
  const c1 = v2 - mu / rm
  const eVec: Vec3 = [(c1 * r[0] - rv * v[0]) / mu, (c1 * r[1] - rv * v[1]) / mu, (c1 * r[2] - rv * v[2]) / mu]
  const e = len3(eVec)

  const rp = (h * h) / mu / (1 + e)
  const elliptic = e < 1 && energy < 0
  const ra = elliptic ? a * (1 + e) : Infinity

  const hHat = normalize3(hVec, undefined, [0, 0, 1])
  const inc = Math.acos(Math.max(-1, Math.min(1, hHat[2])))
  const raan = Math.hypot(hHat[0], hHat[1]) < 1e-12 ? 0 : wrap(Math.atan2(hHat[0], -hHat[1]))

  const pHat = e < 1e-10 ? normalize3(r) : normalize3(eVec)
  const qHat = normalize3(cross3(hHat, pHat))
  const nu = wrap(Math.atan2(dot3(r, qHat), dot3(r, pHat)))
  // Ascending node direction N = ẑ × ĥ (the x axis when equatorial).
  const nx = -hHat[1], ny = hHat[0]
  const nn = Math.hypot(nx, ny)
  const nHat: Vec3 = nn < 1e-12 ? [1, 0, 0] : [nx / nn, ny / nn, 0]
  const angleFromNode = (d: Readonly<Vec3>) => wrap(Math.atan2(dot3(cross3(nHat, d), hHat), dot3(nHat, d)))
  const argp = angleFromNode(pHat)
  const argLat = angleFromNode(r)

  let period = Infinity
  let timeToAp = Infinity
  let timeToPe = Infinity
  if (elliptic) {
    const n = Math.sqrt(mu / (a * a * a))
    period = TWO_PI / n
    const E = 2 * Math.atan(Math.sqrt((1 - e) / (1 + e)) * Math.tan(nu / 2))
    const M = wrap(E - e * Math.sin(E))
    timeToAp = wrap(Math.PI - M) / n
    timeToPe = wrap(TWO_PI - M) / n
  } else if (e > 1 && rv < 0) {
    // A hyperbola on its way in: time to periapsis from the hyperbolic anomaly (M_h = e sinh F − F).
    const nuIn = nu > Math.PI ? nu - TWO_PI : nu
    const F = 2 * Math.atanh(Math.sqrt((e - 1) / (e + 1)) * Math.tan(nuIn / 2))
    timeToPe = -(e * Math.sinh(F) - F) / Math.sqrt(mu / (-a * -a * -a))
  }

  const fpa = Math.asin(Math.max(-1, Math.min(1, rv / (rm * Math.sqrt(v2) || 1))))

  return {
    a,
    e,
    energy,
    h,
    hVec,
    inc,
    raan,
    rp,
    ra,
    peAlt: rp - bodyRadius,
    apAlt: ra - bodyRadius,
    nu,
    pHat,
    qHat,
    argp,
    argLat,
    period,
    fpa,
    timeToAp,
    timeToPe,
  }
}

/** Position on the conic at true anomaly ν (inertial). */
export function positionAt(el: OrbitElements, nu: number, out: Vec3 = [0, 0, 0], mu = MU): Vec3 {
  const p = (el.h * el.h) / mu
  const r = p / (1 + el.e * Math.cos(nu))
  const c = Math.cos(nu) * r, s = Math.sin(nu) * r
  out[0] = el.pHat[0] * c + el.qHat[0] * s
  out[1] = el.pHat[1] * c + el.qHat[1] * s
  out[2] = el.pHat[2] * c + el.qHat[2] * s
  return out
}

/** Circular orbit speed at radius r. */
export function circularSpeed(r: number, mu = MU): number {
  return Math.sqrt(mu / r)
}

/** Speed at radius r on an orbit of semi-major axis a (vis-viva). */
export function visViva(r: number, a: number, mu = MU): number {
  return Math.sqrt(mu * (2 / r - 1 / a))
}

/** Hohmann transfer between circular orbits of radius r1 and r2. */
export function hohmann(r1: number, r2: number, mu = MU) {
  const at = (r1 + r2) / 2
  const dv1 = visViva(r1, at, mu) - circularSpeed(r1, mu)
  const dv2 = circularSpeed(r2, mu) - visViva(r2, at, mu)
  const tof = Math.PI * Math.sqrt((at * at * at) / mu)
  return { dv1, dv2, total: Math.abs(dv1) + Math.abs(dv2), tof }
}

/**
 * Bi-elliptic transfer between circular orbits r1 → r2 through a turn-around
 * radius rb (rb ≥ r2): out to rb on an ellipse from r1, raise periapsis to r2
 * there, then round the orbit off at r2 with a retrograde burn.
 * Burns are magnitudes in order; tof is the two half-ellipses.
 */
export function biElliptic(r1: number, rb: number, r2: number, mu = MU) {
  const a1 = (r1 + rb) / 2
  const a2 = (r2 + rb) / 2
  const dv1 = visViva(r1, a1, mu) - circularSpeed(r1, mu)
  const dv2 = visViva(rb, a2, mu) - visViva(rb, a1, mu)
  const dv3 = visViva(r2, a2, mu) - circularSpeed(r2, mu)
  const half = (a: number) => Math.PI * Math.sqrt((a * a * a) / mu)
  const burns: [number, number, number] = [Math.abs(dv1), Math.abs(dv2), Math.abs(dv3)]
  return { burns, total: burns[0] + burns[1] + burns[2], tof: half(a1) + half(a2), a1, a2 }
}

/**
 * One burn that turns speed v1 into v2 and the plane through Δi (rad): the
 * third side of the velocity triangle, Δv² = v1² + v2² − 2·v1·v2·cos Δi.
 * A pure plane change (v1 = v2 = v) is 2v·sin(Δi/2).
 */
export function combinedBurn(v1: number, v2: number, di: number): number {
  return Math.sqrt(Math.max(0, v1 * v1 + v2 * v2 - 2 * v1 * v2 * Math.cos(di)))
}

/**
 * Hohmann transfer between circular orbits r1 → r2 that also turns the plane
 * through Δi (rad), all of it in the second burn, where the vehicle is
 * slowest. Burn 1 is at a node, so the far apsis lands on the line of nodes.
 */
export function hohmannPlaneChange(r1: number, r2: number, di: number, mu = MU) {
  const h = hohmann(r1, r2, mu)
  const at = (r1 + r2) / 2
  const dv2 = combinedBurn(visViva(r2, at, mu), circularSpeed(r2, mu), di)
  return { dv1: h.dv1, dv2, total: Math.abs(h.dv1) + dv2, tof: h.tof, planeOnly: dv2 - Math.abs(h.dv2) }
}

/** Δv to circularize at apoapsis: √(μ/rₐ) − vₐ. */
export function circularizeAtApoapsisDv(el: OrbitElements, mu = MU): number {
  if (!Number.isFinite(el.ra)) return NaN
  const va = el.h / el.ra
  return circularSpeed(el.ra, mu) - Math.abs(va)
}

/**
 * Earth-rotation speed along the orbit at launch: ωR·cos(i).
 * (From latitude φ the pad moves east at ωR cos φ; flying azimuth β with
 * cos i = cos φ · sin β, the part along the track is ωR cos φ sin β = ωR cos i.)
 */
export function spinBonus(inclinationRad: number): number {
  return OMEGA_EARTH * R_EARTH * Math.cos(inclinationRad)
}

/**
 * Δv needed to reach a circular orbit from the pad:
 * v_circ + ascent-loss allowance − Earth-spin bonus.
 */
export function needDeltaV(targetAltitude: number, inclinationRad: number, lossAllowance: number) {
  const orbit = circularSpeed(R_EARTH + targetAltitude)
  const spin = spinBonus(inclinationRad)
  return { orbit, losses: lossAllowance, spin, total: orbit + lossAllowance - spin }
}

/**
 * Inertial launch azimuth (rad from north, clockwise) that puts a vehicle at
 * latitude φ into inclination i, flying north-east (ascending pass).
 * NaN when i < φ (no such orbit passes overhead).
 */
export function launchAzimuth(inclination: number, latitude: number): number {
  const s = Math.cos(inclination) / Math.cos(latitude)
  if (Math.abs(s) > 1) return NaN
  return Math.asin(s)
}

// ---------------------------------------------------------------------------
// Kepler's equation and two-body propagation (elliptic orbits)
// ---------------------------------------------------------------------------

/** Eccentric anomaly E from true anomaly ν, rad in (−π, π] (e < 1). */
export function eccentricFromTrue(nu: number, e: number): number {
  return 2 * Math.atan2(Math.sqrt(1 - e) * Math.sin(nu / 2), Math.sqrt(1 + e) * Math.cos(nu / 2))
}

/** True anomaly ν from eccentric anomaly E, rad in [0, 2π). */
export function trueFromEccentric(E: number, e: number): number {
  return wrap(2 * Math.atan2(Math.sqrt(1 + e) * Math.sin(E / 2), Math.sqrt(1 - e) * Math.cos(E / 2)))
}

/** Mean anomaly M = E − e·sin E from true anomaly ν, rad in [0, 2π). */
export function meanFromTrue(nu: number, e: number): number {
  const E = eccentricFromTrue(nu, e)
  return wrap(E - e * Math.sin(E))
}

/** Solve Kepler's equation M = E − e·sin E for E (Newton's method), rad in [0, 2π). */
export function solveKepler(M: number, e: number, tol = 1e-13): number {
  const m = wrap(M)
  let E = e < 0.8 ? m : Math.PI
  for (let i = 0; i < 60; i++) {
    const d = (E - e * Math.sin(E) - m) / (1 - e * Math.cos(E))
    E -= d
    if (Math.abs(d) < tol) break
  }
  return wrap(E)
}

/** True anomaly ν after the mean anomaly has reached M, rad in [0, 2π). */
export function trueFromMean(M: number, e: number): number {
  return trueFromEccentric(solveKepler(M, e), e)
}

/** Mean motion n = √(μ/a³), rad/s. */
export function meanMotion(a: number, mu = MU): number {
  return Math.sqrt(mu / (a * a * a))
}

/** Time to go forward from true anomaly ν₁ to ν₂ on an ellipse, s (0 ≤ t < period). */
export function timeOfFlight(a: number, e: number, nu1: number, nu2: number, mu = MU): number {
  return wrap(meanFromTrue(nu2, e) - meanFromTrue(nu1, e)) / meanMotion(a, mu)
}

/** Perifocal basis of an orbit with inclination i, node Ω and argument of periapsis ω (rad). */
export function perifocalBasis(inc: number, raan: number, argp: number): { p: Vec3; q: Vec3; w: Vec3 } {
  const cO = Math.cos(raan), sO = Math.sin(raan)
  const cw = Math.cos(argp), sw = Math.sin(argp)
  const ci = Math.cos(inc), si = Math.sin(inc)
  return {
    p: [cO * cw - sO * sw * ci, sO * cw + cO * sw * ci, sw * si],
    q: [-cO * sw - sO * cw * ci, -sO * sw + cO * cw * ci, cw * si],
    w: [sO * si, -cO * si, ci],
  }
}

/** Position and velocity at true anomaly ν on the orbit with semi-latus rectum p = a(1 − e²) and basis (P, Q). */
export function stateOnOrbit(p: number, e: number, P: Readonly<Vec3>, Q: Readonly<Vec3>, nu: number, mu: number, rOut: Vec3, vOut: Vec3) {
  const c = Math.cos(nu), s = Math.sin(nu)
  const r = p / (1 + e * c)
  const k = Math.sqrt(mu / p)
  for (let i = 0; i < 3; i++) {
    rOut[i] = r * (c * P[i]! + s * Q[i]!)
    vOut[i] = k * (-s * P[i]! + (e + c) * Q[i]!)
  }
}

/** State vector from classical elements (a, e, i, Ω, ω, ν), SI and rad. */
export function stateFromElements(a: number, e: number, inc: number, raan: number, argp: number, nu: number, mu = MU, rOut: Vec3 = [0, 0, 0], vOut: Vec3 = [0, 0, 0]) {
  const { p: P, q: Q } = perifocalBasis(inc, raan, argp)
  stateOnOrbit(a * (1 - e * e), e, P, Q, nu, mu, rOut, vOut)
  return { r: rOut, v: vOut }
}

/**
 * Two-body motion: the state dt seconds on (dt may be negative), by
 * Kepler's equation. Elliptic orbits only: returns false (and writes
 * nothing) for a parabola or hyperbola.
 */
export function propagateKepler(r: Readonly<Vec3>, v: Readonly<Vec3>, dt: number, mu: number, rOut: Vec3, vOut: Vec3): boolean {
  const el = elementsFromState(r, v, mu)
  if (!(el.e < 1) || !(el.a > 0) || el.h <= 0) return false
  const M = meanFromTrue(el.nu, el.e) + meanMotion(el.a, mu) * dt
  stateOnOrbit((el.h * el.h) / mu, el.e, el.pHat, el.qHat, trueFromMean(M, el.e), mu, rOut, vOut)
  return true
}