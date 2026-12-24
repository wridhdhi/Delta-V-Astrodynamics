/**
 * Act VI: the Launch HUD's voyage rows. Every number is read from the sim
 * state (the central body, the conic about it, the target's ephemeris) or
 * from the watch of what the flight has done; the plan's numbers are shown
 * only as the plan.
 */
import { BODIES, bodyState, type BodyId } from '@/sim/bodies'
import { dot3, len3 } from '@/sim/vec3'
import type { FlightSession } from './session'
import { AU, heliocentricApsides, isVoyageGoal, type VoyageGoal } from './voyage'

export interface VoyageHud {
  goal: VoyageGoal
  /** Body the conic is about now, and its name. */
  body: BodyId
  bodyName: string
  target: BodyId
  targetName: string
  /** Distance from the vehicle to the target's centre, m, and the target's SOI radius, m. */
  toTarget: number
  targetSoi: number
  inTargetSoi: boolean
  /** Specific orbital energy ×2 about the central body: C3 = v² − 2μ/r, m²/s² (positive: unbound). */
  c3: number
  /** Excess speed v∞ = √C3 when unbound, m/s (null when bound). */
  vInf: number | null
  /** Periapsis and apoapsis altitude about the central body, m (apoapsis Infinity when unbound). */
  peAlt: number
  apAlt: number
  /** Moving toward the central body (r·v < 0). */
  inbound: boolean
  /** About the Sun: perihelion and aphelion now, AU. */
  helio: { perihelionAu: number; aphelionAu: number } | null
  /** Watched so far: lowest pass above the target (m), C3 the departure left (m²/s²), apsides after leaving the target. */
  lowestAlt: number | null
  departureC3: number | null
  after: { perihelionAu: number; aphelionAu: number } | null
  /** The plan's numbers, for comparison: periapsis aimed at (m), the window's least C3 (m²/s²), perihelion after a flyby (AU). */
  planPeAlt: number | null
  planC3: number | null
  planC3Min: number | null
  planPerihelionAu: number | null
}

export function voyageHud(session: FlightSession): VoyageHud | null {
  const goal = session.level.goal
  const spec = session.level.voyage
  if (!isVoyageGoal(goal) || !spec || !session.voyage) return null
  const sim = session.sim
  const s = sim.state
  const mu = sim.env.mu
  const el = sim.elements()
  const r = len3(s.r)
  const c3 = dot3(s.v, s.v) - (2 * mu) / r
  const target = spec.target
  // The target's centre about the vehicle's central body (zero when it is the central body).
  let toTarget = r
  if (s.body !== target) {
    const t = bodyState(target, s.body, session.voyage.epoch + s.t)
    toTarget = Math.hypot(s.r[0] - t.r[0], s.r[1] - t.r[1], s.r[2] - t.r[2])
  }
  const w = session.voyageWatch
  const n = session.voyage.numbers
  const B = BODIES[target]
  return {
    goal,
    body: s.body,
    bodyName: BODIES[s.body].name,
    target,
    targetName: B.name,
    toTarget,
    targetSoi: B.soi,
    inTargetSoi: s.body === target,
    c3,
    vInf: c3 > 0 ? Math.sqrt(c3) : null,
    peAlt: el.peAlt,
    apAlt: el.e < 1 ? el.apAlt : Infinity,
    inbound: dot3(s.r, s.v) < 0,
    helio: s.body === 'sun' ? heliocentricApsides(s.r, s.v) : null,
    lowestAlt: w?.periapsisAlt ?? null,
    departureC3: w?.departureC3 ?? null,
    after: w?.after ?? null,
    planPeAlt: n.rp !== null ? n.rp - B.radius : null,
    planC3: n.c3,
    planC3Min: n.c3Min,
    planPerihelionAu: n.perihelionAu,
  }
}

/** Distances for the HUD: km up to a million, then Gm, then AU. */
export function fmtVoyageDistance(m: number): string {
  if (!Number.isFinite(m)) return '∞'
  if (m < 1e9) return `${Math.round(m / 1000).toLocaleString('en-US')} km`
  if (m < 0.05 * AU) return `${(m / 1e9).toFixed(2)} Gm`
  return `${(m / AU).toFixed(3)} AU`
}
