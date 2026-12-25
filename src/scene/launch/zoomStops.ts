/**
 * Zoom stops for the scenes away from the Earth Launch view: half view
 * heights at the five stops (Pad, Ascent, Orbit, System, Deep), log-linear
 * between them, as zoomToHalfHeight does for the Earth view.
 */
import { AU } from '@/game/voyage'
import { BODIES, childrenOf, type BodyId } from '@/sim/bodies'
import { STOP_HALF_HEIGHT } from './view'

export type Stops = readonly [number, number, number, number, number]

/** Half view height at zoom z (clamped to the stops). */
export function stopHalfHeight(stops: Stops, z: number): number {
  const n = stops.length - 1
  const zc = Math.min(n, Math.max(0, z))
  const i = Math.min(n - 1, Math.floor(zc))
  const f = zc - i
  const a = Math.log(stops[i]!)
  const b = Math.log(stops[i + 1]!)
  return Math.exp(a + (b - a) * f)
}

/** The zoom whose half view height is H (the inverse of stopHalfHeight; stops must increase). */
export function stopZoom(stops: Stops, H: number): number {
  if (H <= stops[0]) return 0
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i]!, b = stops[i + 1]!
    if (H <= b) return i + Math.log(H / a) / Math.log(b / a)
  }
  return stops.length - 1
}

/** Orbit stop of the Earth view as a multiple of the Earth's radius; Ascent as a share of Orbit. */
const ORBIT_RADII = STOP_HALF_HEIGHT[2] / 6_378_137
const ASCENT_SHARE = STOP_HALF_HEIGHT[1] / STOP_HALF_HEIGHT[2]

/**
 * A voyage (or 10.1) about a body: Pad the craft close up, Ascent and Orbit
 * framed on the body as the Earth view frames the Earth, System part of its
 * sphere of influence, Deep the whole of it (out to the parent for a moon).
 * About the Sun: the inner planets, then out past Jupiter.
 */
export function voyageStops(id: BodyId): Stops {
  if (id === 'sun') return [STOP_HALF_HEIGHT[0], 0.05 * AU, 1.1 * AU, 1.8 * AU, 6 * AU]
  const b = BODIES[id]
  // Another star (Act XII): the Sun's stops scaled to its own planets (the Sun's are set about Mars's 1.52 AU).
  if (b.star) {
    const A = Math.max(b.radius, ...childrenOf(id).map((c) => BODIES[c].orbit?.a ?? 0)) / 1.52
    return [STOP_HALF_HEIGHT[0], Math.max(3 * b.radius, 0.05 * A), 1.1 * A, 1.8 * A, 6 * A]
  }
  const orbit = ORBIT_RADII * b.radius
  const ascent = ASCENT_SHARE * orbit
  if (!Number.isFinite(b.soi)) return [STOP_HALF_HEIGHT[0], ascent, orbit, 8 * orbit, 40 * orbit]
  // Out to the parent for a moon; for a planet of another star (Act XII), far enough that the star is in the frame.
  const toParent = b.parent && b.parent !== 'sun' && b.orbit ? (BODIES[b.parent].star ? 1.7 : 1.15) * b.orbit.a : 0
  const deep = Math.max(1.3 * b.soi, toParent)
  const system = Math.max(3 * orbit, Math.min(0.75 * b.soi, deep / 1.6))
  return [STOP_HALF_HEIGHT[0], ascent, orbit, system, deep]
}
