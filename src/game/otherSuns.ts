/**
 * Act XII · Other Suns: the numbers the 43–44 hops quote (Design view,
 * KEPLER cards, HUD), on the same ephemerides and Lambert arcs the flight
 * flies (voyage.ts 'hop'). Pure.
 *
 * - Synodic period: the two planets line up again after
 *   S = 1 / |1/T₁ − 1/T₂| (Flint 5 d, Ember 3 d: 7.5 d, the 5:3 resonance;
 *   Flint 5 d, Ash 25/3 d: 12.5 d).
 * - Phase angle φ: how far the target leads the start planet about the
 *   star, prograde. A Hohmann transfer needs φ = π − n_T·t_H (the target
 *   moves n_T·t_H while the craft flies half an ellipse); φ drifts at
 *   n_T − n_F, so the next window is (φ_H − φ)/(n_T − n_F) away, modulo S.
 */
import { BODIES, epochSeconds, gameToEcliptic, heliocentricState, orbitalPeriod, type BodyId } from '@/sim/bodies'
import { departureDv } from '@/sim/conics'
import type { Vec3 } from '@/sim/vec3'
import { DAY_S, porkchop, starOf, transferArc, type VoyageSpec } from './voyage'

const TAU = 2 * Math.PI
const wrap = (x: number) => ((x % TAU) + TAU) % TAU

/** S = 1 / |1/T₁ − 1/T₂|, s. */
export function synodicPeriod(t1: number, t2: number): number {
  return 1 / Math.abs(1 / t1 - 1 / t2)
}

/** Ecliptic longitude of a body about its star at time t (s past J2000), rad. */
function longitude(id: BodyId, t: number): number {
  const r: Vec3 = [0, 0, 0], v: Vec3 = [0, 0, 0], e: Vec3 = [0, 0, 0]
  heliocentricState(id, t, r, v)
  gameToEcliptic(r, e)
  return Math.atan2(e[1], e[0])
}

/** Phase angle of `to` ahead of `from` about their star at time t, rad in [0, 2π). */
export function phaseAngle(from: BodyId, to: BodyId, t: number): number {
  return wrap(longitude(to, t) - longitude(from, t))
}

export interface HopNumbers {
  from: BodyId
  to: BodyId
  star: BodyId
  /** Orbital periods, s, and the synodic period, s. */
  periodFrom: number
  periodTo: number
  synodic: number
  /** Hohmann transfer: time of flight (s), the phase angle it needs (rad). */
  hohmannTof: number
  phaseNeed: number
  /** Phase angle at the voyage epoch (day 0 of the porkchop), rad, and the wait from there to the next Hohmann alignment, s. */
  phaseAtEpoch: number
  waitFromEpoch: number
  /** Departure Δv from the parking orbit for the porkchop's least C3, m/s. */
  departureMin: number
}

const cache = new Map<string, HopNumbers>()

/** The hop's window numbers (cached per voyage). */
export function hopNumbers(v: VoyageSpec): HopNumbers {
  const key = `${v.epoch}|${v.from}|${v.target}|${JSON.stringify(v.porkchop)}`
  const hit = cache.get(key)
  if (hit) return hit
  const from = v.from ?? 'earth', to = v.target
  const star = starOf(v)
  const mu = BODIES[star].mu
  const a1 = BODIES[from].orbit!.a, a2 = BODIES[to].orbit!.a
  const periodFrom = orbitalPeriod(from), periodTo = orbitalPeriod(to)
  const hohmannTof = Math.PI * Math.sqrt(((a1 + a2) / 2) ** 3 / mu)
  const nF = TAU / periodFrom, nT = TAU / periodTo
  const phaseNeed = wrap(Math.PI - nT * hohmannTof)
  const t0 = epochSeconds(v.epoch)
  const phaseAtEpoch = phaseAngle(from, to, t0)
  const synodic = synodicPeriod(periodFrom, periodTo)
  const waitFromEpoch = ((((phaseNeed - phaseAtEpoch) / (nT - nF)) % synodic) + synodic) % synodic
  const B = BODIES[from]
  const departureMin = departureDv(B.radius + (v.parkingKm ?? 0) * 1000, Math.sqrt(porkchop(v).min.c3), B.mu)
  const out = { from, to, star, periodFrom, periodTo, synodic, hohmannTof, phaseNeed, phaseAtEpoch, waitFromEpoch, departureMin }
  cache.set(key, out)
  return out
}

/** Departure Δv from the hop's parking orbit for one porkchop cell, m/s (Infinity: no arc). */
export function hopDepartureDv(v: VoyageSpec, departDay: number, tofDays: number): number {
  const arc = transferArc(v, departDay, tofDays)
  if (!arc) return Infinity
  const B = BODIES[v.from ?? 'earth']
  return departureDv(B.radius + (v.parkingKm ?? 0) * 1000, Math.sqrt(arc.c3), B.mu)
}

/** The least departure Δv over every time of flight on the grid, for one departure day, m/s. */
export function hopBestOnDay(v: VoyageSpec, departDay: number): { dv: number; tofDays: number } {
  const pc = porkchop(v)
  const B = BODIES[v.from ?? 'earth']
  const r0 = B.radius + (v.parkingKm ?? 0) * 1000
  let best = { dv: Infinity, tofDays: NaN }
  for (const c of pc.cells) {
    if (Math.abs(c.departDay - departDay) > 1e-9 || !Number.isFinite(c.c3)) continue
    const dv = departureDv(r0, Math.sqrt(c.c3), B.mu)
    if (dv < best.dv) best = { dv, tofDays: c.tofDays }
  }
  return best
}

/** Days, for the cards and the planner. */
export const hopDays = (s: number) => (s / DAY_S).toFixed(2)
