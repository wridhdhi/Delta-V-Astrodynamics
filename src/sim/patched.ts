/**
 * Patched conics: which body's sphere of influence the vehicle is in, and
 * the change of frame when it crosses into another. Inside a sphere of
 * influence only that body pulls (a point mass); at the boundary the state
 * is re-expressed about the next body: r' = r + r_old/new(t), v' likewise.
 * Pure functions; Simulation calls them each step and on rails.
 */
import { BODIES, bodyState, type BodyId } from './bodies'
import { len3, type Vec3 } from './vec3'

export interface PatchedOptions {
  /** Epoch of sim time 0, s past J2000. */
  epoch: number
  /** Bodies whose spheres of influence the flight may cross (the start body need not be listed). */
  bodies: BodyId[]
}

/**
 * The body to switch to from `central` at absolute time t with the vehicle
 * at r (relative to central): out through its sphere of influence to its
 * parent, or into a listed child's; null to stay.
 */
export function soiTransition(central: BodyId, r: Readonly<Vec3>, t: number, bodies: readonly BodyId[]): BodyId | null {
  const b = BODIES[central]
  if (b.parent && bodies.includes(b.parent) && len3(r) > b.soi) return b.parent
  for (const id of bodies) {
    if (BODIES[id].parent !== central) continue
    const p = bodyState(id, central, t).r
    if (Math.hypot(r[0] - p[0], r[1] - p[1], r[2] - p[2]) < BODIES[id].soi) return id
  }
  return null
}

/**
 * A safe sub-step for rails (s): short enough that the vehicle cannot jump
 * across a sphere-of-influence boundary inside it. Half the gap to each
 * boundary over the speed it closes at (at least `min`).
 */
export function soiSafeStep(central: BodyId, r: Readonly<Vec3>, v: Readonly<Vec3>, t: number, bodies: readonly BodyId[], min = 1): number {
  const b = BODIES[central]
  let h = Infinity
  const speed = len3(v)
  if (b.parent && bodies.includes(b.parent) && Number.isFinite(b.soi)) h = Math.min(h, (0.5 * Math.max(0, b.soi - len3(r))) / Math.max(speed, 1e-3))
  for (const id of bodies) {
    if (BODIES[id].parent !== central) continue
    const s = bodyState(id, central, t)
    const d = Math.hypot(r[0] - s.r[0], r[1] - s.r[1], r[2] - s.r[2]) - BODIES[id].soi
    const w = Math.hypot(v[0] - s.v[0], v[1] - s.v[1], v[2] - s.v[2])
    h = Math.min(h, (0.5 * Math.max(0, d)) / Math.max(w, 1e-3))
  }
  return Math.max(min, h)
}

/** Re-express a state about `to` instead of `from` at absolute time t (in place). */
export function shiftFrame(from: BodyId, to: BodyId, t: number, r: Vec3, v: Vec3): void {
  const s = bodyState(from, to, t)
  for (let i = 0; i < 3; i++) {
    r[i] = r[i]! + s.r[i]!
    v[i] = v[i]! + s.v[i]!
  }
}
