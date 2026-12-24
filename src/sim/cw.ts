/**
 * Relative motion near a target on a circular orbit: the target's local
 * frame (Hill / LVLH) and the Clohessy–Wiltshire equations.
 *
 * Hill frame, centred on the target: x radial (up, away from the planet),
 * y along-track (V-bar, the direction of motion), z along the orbit normal
 * (H-bar). It turns with the target at ω = h / r². Linearised two-body
 * motion of a chaser close by, n the target's mean motion:
 *   ẍ = 3n²x + 2nẏ + aₓ,  ÿ = −2nẋ + a_y,  z̈ = −n²z + a_z.
 * Pure TypeScript, SI units.
 */
import { cross3, dot3, len3, normalize3, vec3, type Vec3 } from './vec3'

/** Unit axes of the Hill frame (inertial) for a target state, and its turn rate ω = |h| / r², rad/s. */
export interface HillFrame {
  x: Vec3
  y: Vec3
  z: Vec3
  omega: number
}

export function hillFrame(rT: Readonly<Vec3>, vT: Readonly<Vec3>): HillFrame {
  const x = normalize3(rT)
  const h = cross3(rT, vT)
  const z = normalize3(h)
  const y = cross3(z, x)
  const r = len3(rT)
  return { x, y, z, omega: len3(h) / (r * r) }
}

/** Inertial vector → Hill components. */
export function toHillVec(f: HillFrame, d: Readonly<Vec3>, out: Vec3 = vec3()): Vec3 {
  const a = dot3(d, f.x), b = dot3(d, f.y), c = dot3(d, f.z)
  out[0] = a
  out[1] = b
  out[2] = c
  return out
}

/** Hill components → inertial vector. */
export function fromHillVec(f: HillFrame, h: Readonly<Vec3>, out: Vec3 = vec3()): Vec3 {
  const a = h[0], b = h[1], c = h[2]
  out[0] = a * f.x[0] + b * f.y[0] + c * f.z[0]
  out[1] = a * f.x[1] + b * f.y[1] + c * f.z[1]
  out[2] = a * f.x[2] + b * f.y[2] + c * f.z[2]
  return out
}

/** A chaser's position and velocity relative to the target, in the target's rotating Hill frame, m and m/s. */
export interface RelState {
  r: Vec3
  v: Vec3
}

/**
 * Relative state of a chaser in the target's Hill frame: ρ = R(r_c − r_t),
 * ρ̇ = R(v_c − v_t) − ω × ρ (the frame turns at ω about z).
 */
export function relativeState(rC: Readonly<Vec3>, vC: Readonly<Vec3>, rT: Readonly<Vec3>, vT: Readonly<Vec3>, f: HillFrame = hillFrame(rT, vT)): RelState {
  const dr: Vec3 = [rC[0] - rT[0], rC[1] - rT[1], rC[2] - rT[2]]
  const dv: Vec3 = [vC[0] - vT[0], vC[1] - vT[1], vC[2] - vT[2]]
  const r = toHillVec(f, dr)
  const v = toHillVec(f, dv)
  // ω × ρ with ω = (0, 0, ω).
  v[0] += f.omega * r[1]
  v[1] -= f.omega * r[0]
  return { r, v }
}

/** Inverse of relativeState: the chaser's inertial state from its Hill-frame state. */
export function absoluteState(rel: RelState, rT: Readonly<Vec3>, vT: Readonly<Vec3>, f: HillFrame = hillFrame(rT, vT)): { r: Vec3; v: Vec3 } {
  const w: Vec3 = [rel.v[0] - f.omega * rel.r[1], rel.v[1] + f.omega * rel.r[0], rel.v[2]]
  const dr = fromHillVec(f, rel.r)
  const dv = fromHillVec(f, w)
  return { r: [rT[0] + dr[0], rT[1] + dr[1], rT[2] + dr[2]], v: [vT[0] + dv[0], vT[1] + dv[1], vT[2] + dv[2]] }
}

/** 3×3 matrix, row-major. */
export type M3 = [number, number, number, number, number, number, number, number, number]

export function mulM3(m: Readonly<M3>, v: Readonly<Vec3>): Vec3 {
  return [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]]
}

export function invM3(m: Readonly<M3>): M3 | null {
  const [a, b, c, d, e, f, g, h, i] = m
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g
  const det = a * A + b * B + c * C
  if (Math.abs(det) < 1e-300) return null
  const k = 1 / det
  return [A * k, -(b * i - c * h) * k, (b * f - c * e) * k, B * k, (a * i - c * g) * k, -(a * f - c * d) * k, C * k, -(a * h - b * g) * k, (a * e - b * d) * k]
}

/** The four 3×3 blocks of the CW state-transition matrix Φ(t): [r; v](t) = [Φrr Φrv; Φvr Φvv] [r; v](0). */
export interface CwPhi {
  rr: M3
  rv: M3
  vr: M3
  vv: M3
}

export function cwPhi(n: number, t: number): CwPhi {
  const s = Math.sin(n * t), c = Math.cos(n * t), nt = n * t
  return {
    rr: [4 - 3 * c, 0, 0, 6 * (s - nt), 1, 0, 0, 0, c],
    rv: [s / n, (2 / n) * (1 - c), 0, (-2 / n) * (1 - c), (4 * s - 3 * nt) / n, 0, 0, 0, s / n],
    vr: [3 * n * s, 0, 0, -6 * n * (1 - c), 0, 0, 0, 0, -n * s],
    vv: [c, 2 * s, 0, -2 * s, 4 * c - 3, 0, 0, 0, c],
  }
}

/** Propagate a relative state t seconds with no thrust (CW). */
export function cwPropagate(rel: RelState, n: number, t: number): RelState {
  const p = cwPhi(n, t)
  const a = mulM3(p.rr, rel.r), b = mulM3(p.rv, rel.v), c = mulM3(p.vr, rel.r), d = mulM3(p.vv, rel.v)
  return { r: [a[0] + b[0], a[1] + b[1], a[2] + b[2]], v: [c[0] + d[0], c[1] + d[1], c[2] + d[2]] }
}

/**
 * CW two-impulse transfer: from `rel` to stop at `rf` after t seconds.
 * dv1 starts the transfer (ρ̇₀⁺ = Φrv⁻¹(ρf − Φrr ρ₀)); dv2 stops it there. Hill frame, m/s.
 */
export function cwTwoImpulse(rel: RelState, rf: Readonly<Vec3>, n: number, t: number): { dv1: Vec3; dv2: Vec3; v0: Vec3; vf: Vec3 } | null {
  const p = cwPhi(n, t)
  const inv = invM3(p.rv)
  if (!inv) return null
  const a = mulM3(p.rr, rel.r)
  const v0 = mulM3(inv, [rf[0] - a[0], rf[1] - a[1], rf[2] - a[2]])
  const c = mulM3(p.vr, rel.r), d = mulM3(p.vv, v0)
  const vf: Vec3 = [c[0] + d[0], c[1] + d[1], c[2] + d[2]]
  return { dv1: [v0[0] - rel.v[0], v0[1] - rel.v[1], v0[2] - rel.v[2]], dv2: [-vf[0], -vf[1], -vf[2]], v0, vf }
}

/**
 * Acceleration that keeps a chaser on a straight V-bar approach at constant
 * closing speed: the Coriolis term −2nẋ is zero there, but 2nẏ pushes it off
 * radially, so thrust must cancel it: aₓ = −2n·ẏ. Over a run of length L that
 * costs 2nL of Δv whatever the speed.
 */
export function vbarHoldAccel(n: number, ydot: number): number {
  return -2 * n * ydot
}
