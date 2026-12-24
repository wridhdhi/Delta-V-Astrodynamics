/**
 * Perturbation hook: extra accelerations on the vehicle beyond the central
 * body's point-mass gravity (J₂, a third body, drag on a sail, solar
 * pressure). A later act pushes one onto `sim.perturbations`; the integrator
 * (Simulation.deriv) adds each one's acceleration at every RK4 stage, so
 * nothing in the integrator changes.
 *
 * Rails rule: on rails the vehicle moves on a fixed conic (Kepler's
 * equation), which knows nothing of perturbations. So rails (high warp) run
 * only while every active perturbation is marked `railsSafe` (negligible over
 * a coast, its effect then dropped); any other one keeps the sim stepped
 * (20× warp at most). An act whose perturbation matters over long coasts
 * (J₂ node drift over days) adds its own secular drift on rails rather than
 * marking it railsSafe (see docs/bodies.md).
 */
import type { Vec3 } from './vec3'

/**
 * Write the acceleration (m/s², game frame) at position r and velocity v
 * (both relative to the current central body, m and m/s) at sim time t (s;
 * the level's epoch is sim.epoch, so absolute time is sim.epoch + t) into
 * `out`. Called inside the RK4 stages: no allocation, no side effects.
 */
export type PerturbationFn = (r: Readonly<Vec3>, v: Readonly<Vec3>, t: number, out: Vec3) => void

export interface Perturbation {
  id: string
  accel: PerturbationFn
  /** Negligible on rails: high warp may run while it is active (and ignores it). Default false. */
  railsSafe?: boolean
}

/** A constant acceleration (tests, a crude thrust model). */
export function constantAcceleration(id: string, a: Readonly<Vec3>, railsSafe = false): Perturbation {
  return {
    id,
    railsSafe,
    accel: (_r, _v, _t, out) => {
      out[0] = a[0]
      out[1] = a[1]
      out[2] = a[2]
    },
  }
}
