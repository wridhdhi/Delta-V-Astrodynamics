/**
 * Patched conics: which body's sphere of influence the vehicle is in, and
 * the change of frame when it crosses into another. Inside a sphere of
 * influence only that body pulls (a point mass); at the boundary the state
 * is re-expressed about the next body: r' = r + r_old/new(t), v' likewise.
 * Pure functions; Simulation calls them each step and on rails.
 */
import { BODIES, bodyState, type BodyId } from './bodies'
import { propagateConic } from './conics'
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

/** Where a coast predicted by `coastToTransition` ends. */
export interface PatchedLeg {
  /** Absolute time at the end, s past J2000. */
  t: number
  /** State at the end, about `body` (the new body after a switch). */
  r: Vec3
  v: Vec3
  body: BodyId
  /** The body it switched into, or null when the coast reached `until` first. */
  to: BodyId | null
}

/**
 * Predict a coast on patched conics (no engine): along the conic about
 * `central` from absolute time t until the first sphere-of-influence
 * crossing (found to half a second; the state is then re-expressed about
 * the new body) or until absolute time `until`. The planners use it to aim
 * burns on the same model the flight flies.
 */
export function coastToTransition(central: BodyId, r0: Readonly<Vec3>, v0: Readonly<Vec3>, t0: number, until: number, bodies: readonly BodyId[]): PatchedLeg | null {
  const mu = BODIES[central].mu
  const r: Vec3 = [r0[0], r0[1], r0[2]], v: Vec3 = [v0[0], v0[1], v0[2]]
  const rn: Vec3 = [0, 0, 0], vn: Vec3 = [0, 0, 0]
  let t = t0
  for (let guard = 0; t < until && guard < 20_000; guard++) {
    const h = Math.min(until - t, soiSafeStep(central, r, v, t, bodies, 30))
    if (!propagateConic(r, v, h, mu, rn, vn)) return null
    const to = soiTransition(central, rn, t + h, bodies)
    if (to) {
      let lo = 0, hi = h
      while (hi - lo > 0.5) {
        const mid = 0.5 * (lo + hi)
        propagateConic(r, v, mid, mu, rn, vn)
        if (soiTransition(central, rn, t + mid, bodies)) hi = mid
        else lo = mid
      }
      propagateConic(r, v, hi, mu, rn, vn)
      shiftFrame(central, to, t + hi, rn, vn)
      return { t: t + hi, r: rn, v: vn, body: to, to }
    }
    r[0] = rn[0]; r[1] = rn[1]; r[2] = rn[2]
    v[0] = vn[0]; v[1] = vn[1]; v[2] = vn[2]
    t += h
  }
  return { t, r, v, body: central, to: null }
}
