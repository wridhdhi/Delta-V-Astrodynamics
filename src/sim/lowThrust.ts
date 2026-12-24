/**
 * Low thrust under warp: a point mass under the central body's gravity and a
 * steady thrust along a fixed direction, stepped by RK4 with a step sized to
 * the orbit, not to the rocket (an ion engine pushes for days; the rigid-
 * body, slosh and air terms of the main integrator are idle up there).
 * Pure, SI.
 */
import type { Vec3 } from './vec3'

/** Largest step, s, and the step as a fraction of the orbit's own time scale r/v. */
export const LOW_THRUST_MAX_STEP = 60
export const LOW_THRUST_STEP_FRACTION = 2e-3
/** Below this thrust acceleration a burn may run under warp, m/s². */
export const LOW_THRUST_ACCEL = 0.01

/** The step to take now, s: at most `left`. */
export function lowThrustStep(r: number, v: number, left: number): number {
  return Math.min(left, LOW_THRUST_MAX_STEP, (LOW_THRUST_STEP_FRACTION * r) / Math.max(v, 1))
}

/**
 * One RK4 step of h seconds: position r, velocity v (in place), mass m
 * (returned at the end), thrust F (N) along unit dir, mass flow mdot (kg/s),
 * gravity μ, and `extra` (m/s²) added to the acceleration (held over the step).
 */
export function stepPointMass(r: Vec3, v: Vec3, m: number, h: number, mu: number, F: number, dir: Readonly<Vec3>, mdot: number, extra: Readonly<Vec3> = [0, 0, 0]): number {
  const acc = (x: number, y: number, z: number, mass: number, out: number[]) => {
    const rr = Math.hypot(x, y, z)
    const g = -mu / (rr * rr * rr)
    const k = F / mass
    out[0] = g * x + k * dir[0] + extra[0]
    out[1] = g * y + k * dir[1] + extra[1]
    out[2] = g * z + k * dir[2] + extra[2]
  }
  const a1 = [0, 0, 0], a2 = [0, 0, 0], a3 = [0, 0, 0], a4 = [0, 0, 0]
  const [x, y, z] = r
  const [vx, vy, vz] = v
  const h2 = h / 2
  acc(x, y, z, m, a1)
  const m2 = m - mdot * h2
  const x2 = x + h2 * vx, y2 = y + h2 * vy, z2 = z + h2 * vz
  const vx2 = vx + h2 * a1[0]!, vy2 = vy + h2 * a1[1]!, vz2 = vz + h2 * a1[2]!
  acc(x2, y2, z2, m2, a2)
  const x3 = x + h2 * vx2, y3 = y + h2 * vy2, z3 = z + h2 * vz2
  const vx3 = vx + h2 * a2[0]!, vy3 = vy + h2 * a2[1]!, vz3 = vz + h2 * a2[2]!
  acc(x3, y3, z3, m2, a3)
  const m4 = m - mdot * h
  const x4 = x + h * vx3, y4 = y + h * vy3, z4 = z + h * vz3
  const vx4 = vx + h * a3[0]!, vy4 = vy + h * a3[1]!, vz4 = vz + h * a3[2]!
  acc(x4, y4, z4, m4, a4)
  const h6 = h / 6
  r[0] = x + h6 * (vx + 2 * vx2 + 2 * vx3 + vx4)
  r[1] = y + h6 * (vy + 2 * vy2 + 2 * vy3 + vy4)
  r[2] = z + h6 * (vz + 2 * vz2 + 2 * vz3 + vz4)
  v[0] = vx + h6 * (a1[0]! + 2 * a2[0]! + 2 * a3[0]! + a4[0]!)
  v[1] = vy + h6 * (a1[1]! + 2 * a2[1]! + 2 * a3[1]! + a4[1]!)
  v[2] = vz + h6 * (a1[2]! + 2 * a2[2]! + 2 * a3[2]! + a4[2]!)
  return m4
}
