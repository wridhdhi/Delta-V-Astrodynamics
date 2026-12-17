/**
 * Entry planning for the Design view (Act IV): fly the deorbit as the
 * autopilot flies it, fast. Kepler coast from the start orbit to the burn,
 * the retro pack's burn against the velocity (finite, RK4 on its own thrust
 * and mass flow, centred on the chosen time as the autopilot centres it),
 * then the entry on the same force model as the flight (sim/entry.ts) to the
 * water. Lift up on levels without a target; on a target level, the
 * guidance's own nominal: a constant cos φ in the vertical plane.
 */
import { DEG, G0, MU, OMEGA_EARTH, R_EARTH } from '@/sim/constants'
import { predictEntry, type EntryPrediction } from '@/sim/entry'
import { MAX_GUIDED_BANK, NOMINAL_COS_BANK, rangeTo, splashError, type EntryTarget } from '@/sim/entryGuidance'
import { propagateKepler } from '@/sim/orbit'
import type { Vec3 } from '@/sim/vec3'
import { buildVehicle, type VehicleConfig } from '@/sim/vehicle'
import { subSatellitePoint } from './groundTrack'
import { levelConfig, retroAtOf, startState, type FlightPlanChoice, type LevelMeta } from './levels'

export interface EntryPlan extends EntryPrediction {
  /** Retro Δv delivered (vacuum rocket equation), m/s, and the burn time, s. */
  retroDv: number
  burnS: number
  /** Mission time the burn is centred on, s. */
  retroAt: number
  /** In-plane lift share flown, cos φ (1: lift up). */
  cosBank: number
  /** Splash point (null: did not come down). */
  splash: { latitudeDeg: number; longitudeDeg: number } | null
  /** Splash point to the level's target, m (null: no target, or not down). */
  miss: number | null
  /** Splash error along the track, m (+ past the target; null: no target, or not down). */
  downrange: number | null
  /** Heat load as a share of the level's shield budget, %. */
  heatLoadPct: number
}

/** The most lift down the guidance flies, cos φ. */
const COS_MIN_GUIDED = Math.cos(MAX_GUIDED_BANK)

/** RK4 step of the burn: point mass, inverse-square gravity, thrust against the velocity. */
function burnStep(y: number[], h: number, thrust: number, mdot: number, mu: number) {
  const f = (s: number[], out: number[]) => {
    const r = Math.hypot(s[0]!, s[1]!, s[2]!)
    const v = Math.hypot(s[3]!, s[4]!, s[5]!) || 1
    const g = mu / (r * r * r)
    const a = thrust / s[6]!
    for (let i = 0; i < 3; i++) {
      out[i] = s[i + 3]!
      out[i + 3] = -g * s[i]! - (a * s[i + 3]!) / v
    }
    out[6] = -mdot
  }
  const k1 = new Array<number>(7), k2 = new Array<number>(7), k3 = new Array<number>(7), k4 = new Array<number>(7), t = new Array<number>(7)
  f(y, k1)
  for (let i = 0; i < 7; i++) t[i] = y[i]! + 0.5 * h * k1[i]!
  f(t, k2)
  for (let i = 0; i < 7; i++) t[i] = y[i]! + 0.5 * h * k2[i]!
  f(t, k3)
  for (let i = 0; i < 7; i++) t[i] = y[i]! + h * k3[i]!
  f(t, k4)
  for (let i = 0; i < 7; i++) y[i] = y[i]! + (h / 6) * (k1[i]! + 2 * k2[i]! + 2 * k3[i]! + k4[i]!)
}

/** The capsule after its retro burn: state at burnout and what the burn gave. */
interface Burnout {
  r: Vec3
  v: Vec3
  t: number
  mass: number
  retroDv: number
  burnS: number
  retroAt: number
}

function deorbit(level: LevelMeta, config: VehicleConfig, plan: FlightPlanChoice): Burnout | null {
  const at = retroAtOf(level, plan)
  if (at === null || !level.start) return null
  const spec = buildVehicle(levelConfig(config, level))
  const kick = spec.kick
  if (!kick) return null
  const mu = MU
  const { r, v } = startState(level.start, mu)
  const fuel = kick.fuelMass
  const m0 = spec.payloadMass + kick.dryMass + fuel
  const burnS = kick.mdot > 0 ? fuel / kick.mdot : 0
  // Coast to ignition: half the burn before the chosen time.
  const t1 = Math.max(0, at - burnS / 2)
  const r1: Vec3 = [0, 0, 0], v1: Vec3 = [0, 0, 0]
  propagateKepler(r, v, t1, mu, r1, v1)
  const y = [r1[0], r1[1], r1[2], v1[0], v1[1], v1[2], m0]
  let t = t1
  const n = Math.max(1, Math.ceil(burnS / 0.5))
  const h = burnS / n
  for (let i = 0; i < n && burnS > 0; i++) {
    burnStep(y, h, kick.thrustVac, kick.mdot, mu)
    t += h
  }
  const retroDv = fuel > 0 ? kick.engine.ispVac * G0 * Math.log(m0 / (m0 - fuel)) : 0
  // The empty pack goes a few seconds after burnout: the capsule flies the entry on its own.
  return { r: [y[0]!, y[1]!, y[2]!], v: [y[3]!, y[4]!, y[5]!], t, mass: spec.payloadMass, retroDv, burnS, retroAt: at }
}

function entryFrom(level: LevelMeta, b: Burnout, cosBank: number, dt: number): EntryPlan {
  const g = level.goal
  const heatMax = g.type === 'entry' ? g.heatLoadMaxMJ : Infinity
  const omega = OMEGA_EARTH
  const p = predictEntry(b.r, b.v, b.t, MU, omega, {
    bank: Math.acos(Math.max(-1, Math.min(1, cosBank))),
    chutes: true,
    stopAt: 'ground',
    dt,
    sideLift: false,
    mass: b.mass,
    maxTime: 4 * 3600,
  })
  const down = p.end === 'ground'
  const target = entryTargetPoint(level)
  const err = down && target ? splashError(p, b.r, b.t, target, omega) : null
  return {
    ...p,
    retroDv: b.retroDv,
    burnS: b.burnS,
    retroAt: b.retroAt,
    cosBank,
    splash: down ? subSatellitePoint(p.r, p.t, omega) : null,
    miss: down && target ? rangeTo(p.r, p.t, target, omega) : null,
    downrange: err?.downrange ?? null,
    heatLoadPct: (p.heatLoad / (heatMax * 1e6)) * 100,
  }
}

function entryTargetPoint(level: LevelMeta): EntryTarget | null {
  const g = level.goal
  return g.type === 'entry' && g.target ? { latitudeDeg: g.target.latDeg, longitudeDeg: g.target.lonDeg } : null
}

/**
 * The deorbit and entry of an Act IV level with this build (the level's fixed
 * retro load wins) and plan (the burn time on a level that lets the player
 * choose it): lift up, or on a target level the guidance's nominal lift
 * share. Null on a level without a retro burn.
 */
export function planEntry(level: LevelMeta, config: VehicleConfig, plan: FlightPlanChoice = {}, dt = 0.5): EntryPlan | null {
  const b = deorbit(level, config, plan)
  if (!b) return null
  return entryFrom(level, b, level.autopilot?.entry === 'target' ? NOMINAL_COS_BANK : 1, dt)
}

/**
 * A target level: the lift share the guidance will have to fly to land on
 * the target from this burn (solved as the guidance solves it, in the
 * vertical plane), and the entry it gives. reach: 'short' or 'long' when even
 * full lift up or the most lift down cannot get there (the plan is then the
 * nearest it can do). Null on a level without a target.
 */
export function planGuided(level: LevelMeta, config: VehicleConfig, plan: FlightPlanChoice = {}, dt = 1): { plan: EntryPlan; reach: 'ok' | 'short' | 'long' } | null {
  const b = deorbit(level, config, plan)
  if (!b || !entryTargetPoint(level)) return null
  const at = (cos: number) => entryFrom(level, b, cos, dt)
  const dr = (p: EntryPlan) => p.downrange ?? 0
  let lo = COS_MIN_GUIDED, hi = 1
  let pLo = at(lo), pHi = at(hi)
  if (dr(pHi) <= 0) return { plan: pHi, reach: 'short' }
  if (dr(pLo) >= 0) return { plan: pLo, reach: 'long' }
  let best = pHi
  for (let i = 0; i < 8; i++) {
    const cos = Math.min(hi, Math.max(lo, lo - (dr(pLo) * (hi - lo)) / (dr(pHi) - dr(pLo))))
    best = at(cos)
    if (Math.abs(dr(best)) < 200) break
    if (dr(best) < 0) {
      lo = cos
      pLo = best
    } else {
      hi = cos
      pHi = best
    }
  }
  return { plan: best, reach: 'ok' }
}
/** Downrange shift of the splash point per second of burn timing, m/s: the ground speed under the orbit (about 7 km/s). */
export function splashShiftPerSecond(level: LevelMeta): number {
  if (!level.start) return 0
  const a = R_EARTH + level.start.altitudeKm * 1000
  const vOrbit = Math.sqrt(MU / a) * (R_EARTH / a)
  return vOrbit - OMEGA_EARTH * R_EARTH * Math.cos(level.start.inclinationDeg * DEG)
}
