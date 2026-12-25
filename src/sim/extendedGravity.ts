/**
 * Act XI · 38 Pebble: gravity on a vehicle that is not small next to the
 * body it stands on. The Kestrel stack is 50 m tall on a 500 m rock: the
 * near end is pulled harder than the far one, and a stack tilted off the
 * local vertical feels a torque that swings it back.
 *
 *  - Per-station gravity (stationLoads): the exact sum over point masses,
 *    F = Σ −μ mᵢ rᵢ/|rᵢ|³, and its torque about the centre of mass, Σ pᵢ × Fᵢ.
 *  - The expansion the sim flies (extendedAcceleration, gravityGradientTorque):
 *    the point-mass pull plus the second-order (quadrupole) terms from the
 *    inertia tensor I about the centre of mass (MacCullagh):
 *      F₂ = −(3μ / 2r⁴) [ tr(I) r̂ + 2 I r̂ − 5 (r̂·I r̂) r̂ ]
 *      τ  = (3μ / r³) r̂ × (I r̂)
 *    Higher terms go as (L/r)³; for the stack 300 m out, under 0.1% of the pull.
 *    The sim's position stands for the centre of mass here, as it does for
 *    gravity on every level (the 20 m between the stack's reference point and
 *    its centre of mass is not flown: it would move the orbit, not the lesson).
 *
 * Frames: inertial vectors as the sim's; the body frame is the sim's (+y the
 * vehicle axis), q turns body into inertial, I is the body-frame diagonal.
 * SI throughout.
 */
import { quatRotate, quatRotateInv, type Quat, type Vec3 } from './vec3'

export interface Station {
  /** Mass, kg, and position relative to the centre of mass (inertial), m. */
  m: number
  p: Readonly<Vec3>
}

/**
 * Exact gravity on a set of point masses about a central point mass μ at the
 * origin, the centre of mass at rCm: total force (N) and torque about the
 * centre of mass (N·m), both inertial. Sets force and torque.
 */
export function stationLoads(mu: number, rCm: Readonly<Vec3>, stations: readonly Station[], force: Vec3, torque: Vec3): void {
  force[0] = force[1] = force[2] = 0
  torque[0] = torque[1] = torque[2] = 0
  for (const s of stations) {
    const x = rCm[0] + s.p[0], y = rCm[1] + s.p[1], z = rCm[2] + s.p[2]
    const d2 = x * x + y * y + z * z
    const k = (-mu * s.m) / (d2 * Math.sqrt(d2))
    const fx = k * x, fy = k * y, fz = k * z
    force[0] += fx
    force[1] += fy
    force[2] += fz
    torque[0] += s.p[1] * fz - s.p[2] * fy
    torque[1] += s.p[2] * fx - s.p[0] * fz
    torque[2] += s.p[0] * fy - s.p[1] * fx
  }
}

/** Gravity-gradient torque in the body frame, N·m: τ = (3μ/r³) r̂ × (I r̂), with r the centre of mass (inertial). Sets out. */
export function gravityGradientTorque(mu: number, rCm: Readonly<Vec3>, q: Readonly<Quat>, I: Readonly<Vec3>, out: Vec3): Vec3 {
  const r = Math.hypot(rCm[0], rCm[1], rCm[2])
  const u = quatRotateInv(q, [rCm[0] / r, rCm[1] / r, rCm[2] / r])
  const Ix = I[0] * u[0], Iy = I[1] * u[1], Iz = I[2] * u[2]
  const k = (3 * mu) / (r * r * r)
  out[0] = k * (u[1] * Iz - u[2] * Iy)
  out[1] = k * (u[2] * Ix - u[0] * Iz)
  out[2] = k * (u[0] * Iy - u[1] * Ix)
  return out
}

/** Second-order (quadrupole) gravity force on a body with inertia I about its centre of mass at rCm, inertial, N. Sets out. */
export function quadrupoleForce(mu: number, rCm: Readonly<Vec3>, q: Readonly<Quat>, I: Readonly<Vec3>, out: Vec3): Vec3 {
  const r = Math.hypot(rCm[0], rCm[1], rCm[2])
  const uI: Vec3 = [rCm[0] / r, rCm[1] / r, rCm[2] / r]
  const u = quatRotateInv(q, uI)
  const Iu: Vec3 = [I[0] * u[0], I[1] * u[1], I[2] * u[2]]
  const uIu = u[0] * Iu[0] + u[1] * Iu[1] + u[2] * Iu[2]
  const tr = I[0] + I[1] + I[2]
  const IuI = quatRotate(q, Iu)
  const k = (-1.5 * mu) / (r * r * r * r)
  for (let i = 0; i < 3; i++) out[i] = k * (tr * uI[i]! + 2 * IuI[i]! - 5 * uIu * uI[i]!)
  return out
}

/** The extended body's acceleration over the point-mass pull the sim already applies: the quadrupole force over the mass. Adds into out (m/s²). */
export function extendedAcceleration(mu: number, r: Readonly<Vec3>, q: Readonly<Quat>, I: Readonly<Vec3>, mass: number, out: Vec3): void {
  const f = quadrupoleForce(mu, r, q, I, [0, 0, 0])
  out[0] = out[0] + f[0] / mass
  out[1] = out[1] + f[1] / mass
  out[2] = out[2] + f[2] / mass
}
