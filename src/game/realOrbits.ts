/**
 * Act VIII · Real Orbits: Earth is not a point mass and the top of the air is
 * not a hard edge.
 *
 * - 'sunsync' (8.1): J₂ turns the node. Pick the inclination whose node turns
 *   with the Sun (0.9856°/day); one plane-change burn at the descending node.
 * - 'molniya' (8.2): J₂ turns the perigee too, except at 63.4°. A plane
 *   change at the node, then the apogee raise at u = 270° (perigee south,
 *   apogee over the north); then five years of watch on the J₂ rails.
 * - 'decay' (8.3): thermosphere drag over decades, solar cycle and all. A
 *   drag sail (Design view) or not; the 25-year rule; the ceiling question.
 *
 * Everything the goal reads is a mean (orbit-averaged) element: the averaged
 * orbit of sim/meanElements.ts through the vehicle's state, never the
 * osculating conic (it swings ±9 km in a every LEO revolution, ±60 km at a
 * Molniya perigee). The burns are flown finite and closed-loop on the
 * osculating state, aimed by a planner that averages the orbit they leave.
 */
import { ATMOSPHERE_TOP, DEG, G0 } from '@/sim/constants'
import { BODIES } from '@/sim/bodies'
import { DecayRails } from '@/sim/decayRails'
import { averageOrbit, J2Rails, meanAt, stateForMean, type J2Field, type MeanOrbit } from '@/sim/meanElements'
import { elementsFromState, propagateKepler, timeOfFlight, visViva } from '@/sim/orbit'
import { PAYLOADS } from '@/sim/parts'
import {
  ballisticCoefficient,
  CD_SATELLITE,
  CRITICAL_INCLINATION,
  DEORBIT_RULE_YEARS,
  DRAG_SAIL,
  dragPerturbation,
  j2Perturbation,
  j2SecularRates,
  maxAltitudeForLifetime,
  orbitLifetime,
  SOLAR_MAX,
  SOLAR_MIN,
  solarCycle,
  SUN_SYNC_RATE,
  sunSyncInclination,
  TROPICAL_YEAR_DAYS,
  YEAR,
  type MeanElements,
  type SolarActivity,
} from '@/sim/perturbations'
import type { Simulation } from '@/sim/simulation'
import { cross3, dot3, len3, normalize3, vec3, type Vec3 } from '@/sim/vec3'
import type { VehicleConfig } from '@/sim/vehicle'

const DAY = 86_400
/** Mean perigee altitude at which a decaying orbit counts as re-entered: the rails floor (top of the air + 1 km), m. */
export const REENTRY_ALT = ATMOSPHERE_TOP + 1_000

// ---------------------------------------------------------------------------
// Level data
// ---------------------------------------------------------------------------

export type RealOrbitKind = 'sunsync' | 'molniya' | 'decay'

export interface RealOrbitSpec {
  kind: RealOrbitKind
  /** Sun-sync: the Sun's right ascension at sim time 0, deg (sets the local time of the node). */
  sunRaDeg?: number
  /** The inclination the player picks (mean, deg). */
  inclination?: { minDeg: number; maxDeg: number; defaultDeg: number }
  /** Decay: the satellite's own drag area, m²; the solar-cycle phase at the start (0 minimum, 0.5 maximum); the ceiling question's range, km. */
  decay?: { areaM2: number; solarPhase: number; ceiling: { minKm: number; maxKm: number; defaultKm: number } }
}

/** 8.1: mean circular orbit (altitude, e) whose node turns with the Sun, measured over the watch. */
export interface SunSyncGoal {
  type: 'sunsync'
  altitudeKm: number
  altitudeToleranceKm: number
  eccentricityMax: number
  /** Node rate off the Sun's 0.9856°/day, at most, deg/day. */
  nodeRateTolDegDay: number
  watchDays: number
}

/** 8.2: mean a, perigee altitude and ω inside their bands; the perigee drift over the watch at most driftMaxDegYr. */
export interface FrozenGoal {
  type: 'frozen'
  aKm: number
  aTolKm: number
  perigeeKm: number
  perigeeTolKm: number
  argpDeg: number
  argpTolDeg: number
  driftMaxDegYr: number
  watchYears: number
}

/** 8.3: back into the air within the years. */
export interface DecayGoal {
  type: 'decay'
  withinYears: number
}

export type RealOrbitGoal = SunSyncGoal | FrozenGoal | DecayGoal

export function isRealOrbitGoal(g: { type: string }): g is RealOrbitGoal {
  return g.type === 'sunsync' || g.type === 'frozen' || g.type === 'decay'
}

/** Player choices (Design view). */
export interface RealOrbitChoice {
  /** Mean inclination to turn to, deg (8.1, 8.2). */
  realIncDeg?: number
  /** 8.3: the answer: highest circular altitude this satellite can start from and still meet the 25-year rule, km. */
  ceilingKm?: number
}

interface LevelLike {
  id: string
  goal: { type: string }
  start?: { altitudeKm: number; inclinationDeg: number; raanDeg?: number }
  realOrbit?: RealOrbitSpec
  hardware?: string[]
}

const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)

/** Check a level's Act VIII data; fail throws on the first problem. */
export function validateRealOrbit(l: LevelLike, fail: (why: string) => never): void {
  const g = l.goal as RealOrbitGoal
  const spec = l.realOrbit
  if (!isRealOrbitGoal(g)) {
    if (spec) fail('realOrbit data needs a sunsync, frozen or decay goal')
    return
  }
  if (!spec || !['sunsync', 'molniya', 'decay'].includes(spec.kind)) return fail('a real-orbit goal needs realOrbit data')
  if (!l.start) fail('a real-orbit level starts in orbit')
  const want = { sunsync: 'sunsync', frozen: 'molniya', decay: 'decay' }[g.type]
  if (spec.kind !== want) fail(`a ${g.type} goal goes with realOrbit.kind ${want}`)
  if (g.type === 'sunsync' && !([g.altitudeKm, g.altitudeToleranceKm, g.eccentricityMax, g.nodeRateTolDegDay, g.watchDays].every(num) && g.watchDays > 0)) fail('sunsync goal numbers')
  if (g.type === 'frozen' && ![g.aKm, g.aTolKm, g.perigeeKm, g.perigeeTolKm, g.argpDeg, g.argpTolDeg, g.driftMaxDegYr, g.watchYears].every(num)) fail('frozen goal numbers')
  if (g.type === 'decay' && !(num(g.withinYears) && g.withinYears > 0)) fail('decay goal numbers')
  if (spec.kind !== 'decay') {
    const i = spec.inclination
    if (!i || !(num(i.minDeg) && num(i.defaultDeg) && num(i.maxDeg) && i.minDeg <= i.defaultDeg && i.defaultDeg <= i.maxDeg)) fail('realOrbit.inclination')
  }
  if (spec.kind === 'sunsync' && !num(spec.sunRaDeg)) fail('realOrbit.sunRaDeg')
  if (spec.kind === 'decay') {
    const d = spec.decay
    if (!d || !(num(d.areaM2) && d.areaM2 > 0 && num(d.solarPhase))) fail('realOrbit.decay')
    const c = d!.ceiling
    if (!c || !(num(c.minKm) && num(c.defaultKm) && num(c.maxKm) && c.minKm <= c.defaultKm && c.defaultKm <= c.maxKm)) fail('realOrbit.decay.ceiling')
  }
}

/** What flies on an Act VIII level: the payload (Kite-7 on 8.3) and the sail only where the level offers it. */
export function realOrbitConfig(out: VehicleConfig, level: { realOrbit?: RealOrbitSpec; hardware?: string[] }, chosen: VehicleConfig): VehicleConfig {
  if (level.realOrbit?.kind === 'decay') {
    out.payloadId = 'kite7'
    if (level.hardware?.includes('sail') && chosen.sail) out.sail = true
    else delete out.sail
  } else delete out.sail
  return out
}

// ---------------------------------------------------------------------------
// Planners (Design view, flight)
// ---------------------------------------------------------------------------

/** Earth's J₂ field for the averaging. */
export function earthField(mu: number = BODIES.earth.mu): J2Field {
  return { mu, R: BODIES.earth.radius, J2: BODIES.earth.j2 }
}

/** One planned burn: at the argument of latitude u (rad); 'plane' turns the plane by dInc (osculating, rad) at constant speed; 'raise' burns along the velocity until the osculating apoapsis altitude is apAlt (m). */
export type RealBurn = { u: number; kind: 'plane'; dInc: number } | { u: number; kind: 'raise'; apAlt: number }

export interface RealOrbitNumbers {
  kind: RealOrbitKind
  /** Mean start orbit. */
  startA: number
  startIncDeg: number
  /** The inclination chosen (mean, deg) and, for reference, the sun-synchronous / critical one at the final mean a, e. */
  chosenIncDeg: number
  sunSyncIncDeg: number
  criticalIncDeg: number
  burns: RealBurn[]
  /** Impulsive Δv of each burn, m/s, and the sum. */
  dv: number[]
  ideal: number
  /** The averaged orbit the burns leave, as planned. */
  mean: MeanElements | null
  /** Its J₂ rates: node, deg/day; perigee, deg/yr. Sun-sync: the local-time drift, min/yr. */
  raanRateDegDay: number
  argpRateDegYr: number
  ltanDriftMinYr: number
  /** Osculating minus mean a at the burn's end, m (why the planner averages). */
  aOffset: number
}

const wrapPi = (x: number) => Math.atan2(Math.sin(x), Math.cos(x))

/**
 * The velocity of the same speed and flight-path angle in the plane of
 * inclination inc through r (on the same pass, north- or southbound), into
 * out. The plane-change burn's aim.
 */
export function planeVelocity(r: Readonly<Vec3>, v: Readonly<Vec3>, inc: number, out: Vec3 = vec3(), speed = len3(v)): Vec3 {
  const up = normalize3([r[0], r[1], r[2]])
  const vr = dot3(v, up)
  const vh = Math.sqrt(Math.max(0, speed * speed - vr * vr))
  // Local east and north (z is the spin axis).
  const east = normalize3(cross3([0, 0, 1], up))
  const north = cross3(up, east)
  const cosLat = Math.max(1e-9, Math.hypot(up[0], up[1]))
  const sb = Math.max(-1, Math.min(1, Math.cos(inc) / cosLat))
  const cb = Math.sqrt(1 - sb * sb) * (dot3(v, north) < 0 ? -1 : 1)
  for (let i = 0; i < 3; i++) out[i] = vr * up[i]! + vh * (sb * east[i]! + cb * north[i]!)
  return out
}

/** Coast on a two-body conic to the argument of latitude u (rad). */
function coastToU(r: Vec3, v: Vec3, u: number, mu: number) {
  const el = elementsFromState(r, v, mu)
  const du = (((u - el.argLat) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
  const dt = timeOfFlight(el.a, el.e, el.nu, el.nu + du, mu)
  const r2 = vec3(), v2 = vec3()
  propagateKepler(r, v, dt, mu, r2, v2)
  r.splice(0, 3, ...r2)
  v.splice(0, 3, ...v2)
}

/** The mean start orbit's state at its ascending node (u = 0). */
export function realStartState(level: LevelLike, field: J2Field): { r: Vec3; v: Vec3 } {
  const s = level.start!
  return stateForMean(field.R + s.altitudeKm * 1000, 0, s.inclinationDeg * DEG, (s.raanDeg ?? 0) * DEG, 0, 0, field)
}

/** Molniya design a for the goal (km → m). */
const goalA = (level: LevelLike) => {
  const g = level.goal as FrozenGoal
  return g.type === 'frozen' ? g.aKm * 1000 : NaN
}

const PLAN_CACHE = new Map<string, RealOrbitNumbers>()

/**
 * The burns for the player's inclination (8.1, 8.2), aimed on the averaged
 * orbit they leave: impulsive burns on the conic from the start, the result
 * averaged under J₂, and the osculating aim (the plane turn, the apoapsis)
 * corrected until the mean inclination (and mean a) are the ones asked.
 */
export function realOrbitPlan(level: LevelLike, choice: RealOrbitChoice = {}, mu: number = BODIES.earth.mu): RealOrbitNumbers | null {
  const spec = level.realOrbit
  if (!spec || spec.kind === 'decay' || !level.start) return null
  const inc = spec.inclination!
  const chosen = Math.max(inc.minDeg, Math.min(inc.maxDeg, choice.realIncDeg ?? inc.defaultDeg))
  const key = `${level.id}:${chosen.toFixed(4)}:${mu}`
  const hit = PLAN_CACHE.get(key)
  if (hit) return hit
  const field = earthField(mu)
  const start = realStartState(level, field)
  const startMean = averageOrbit(start.r, start.v, 0, field)
  const startInc = startMean ? startMean.classical.inc : level.start.inclinationDeg * DEG
  const startA = startMean ? startMean.classical.a : field.R + level.start.altitudeKm * 1000
  const molniya = spec.kind === 'molniya'
  const aT = goalA(level)
  let dInc = chosen * DEG - startInc
  let apAlt = molniya ? 2 * aT - (field.R + level.start.altitudeKm * 1000) - field.R : 0
  let mean: MeanOrbit | null = null
  let aOffset = 0
  const dv: number[] = []
  for (let it = 0; it < 4; it++) {
    dv.length = 0
    const r: Vec3 = [...start.r], v: Vec3 = [...start.v]
    // The plane change at the descending node (u = 180°).
    coastToU(r, v, Math.PI, mu)
    const v0: Vec3 = [...v]
    const iOsc = elementsFromState(r, v, mu).inc
    planeVelocity(r, v0, iOsc + dInc, v)
    dv.push(len3([v[0] - v0[0], v[1] - v0[1], v[2] - v0[2]]))
    if (molniya) {
      // The apogee raise at u = 270°: perigee there, at the southernmost point.
      coastToU(r, v, 1.5 * Math.PI, mu)
      const rb = len3(r)
      const vNow = len3(v)
      const vNeed = visViva(rb, (rb + field.R + apAlt) / 2, mu)
      const k = vNeed / vNow
      for (let i = 0; i < 3; i++) v[i] = v[i]! * k
      dv.push(vNeed - vNow)
    }
    mean = averageOrbit(r, v, 0, field)
    if (!mean) return null
    aOffset = elementsFromState(r, v, mu).a - mean.classical.a
    dInc += chosen * DEG - mean.classical.inc
    if (molniya) apAlt += 2 * (aT - mean.classical.a)
  }
  const m = mean!.classical
  const rates = j2SecularRates(m.a, m.e, m.inc, mu, field.R, field.J2)
  const raanRateDegDay = (rates.raanDot / DEG) * DAY
  const out: RealOrbitNumbers = {
    kind: spec.kind,
    startA,
    startIncDeg: startInc / DEG,
    chosenIncDeg: chosen,
    sunSyncIncDeg: sunSyncInclination(m.a, m.e, mu, field.R, field.J2) / DEG,
    criticalIncDeg: CRITICAL_INCLINATION / DEG,
    burns: molniya ? [{ u: Math.PI, kind: 'plane', dInc }, { u: 1.5 * Math.PI, kind: 'raise', apAlt }] : [{ u: Math.PI, kind: 'plane', dInc }],
    dv: [...dv],
    ideal: dv.reduce((s, x) => s + x, 0),
    mean: { ...m },
    raanRateDegDay,
    argpRateDegYr: (rates.argpDot / DEG) * YEAR,
    ltanDriftMinYr: ((rates.raanDot - SUN_SYNC_RATE) / DEG) * YEAR * 4,
    aOffset,
  }
  PLAN_CACHE.set(key, out)
  return out
}

/** Node rate under J₂ for a mean circular orbit at altitude (m) and inclination (deg), deg/day. */
export function nodeRateDegDay(alt: number, incDeg: number, mu: number = BODIES.earth.mu): number {
  const f = earthField(mu)
  return (j2SecularRates(f.R + alt, 0, incDeg * DEG, mu, f.R, f.J2).raanDot / DEG) * DAY
}

/** Perigee rate under J₂, deg/yr. */
export function argpRateDegYr(a: number, e: number, incDeg: number, mu: number = BODIES.earth.mu): number {
  const f = earthField(mu)
  return (j2SecularRates(a, e, incDeg * DEG, mu, f.R, f.J2).argpDot / DEG) * YEAR
}

/** The Sun's right ascension at sim time t, rad (mean Sun, one turn per tropical year). */
export function sunRa(spec: RealOrbitSpec, t: number): number {
  return (spec.sunRaDeg ?? 0) * DEG + (2 * Math.PI * t) / (TROPICAL_YEAR_DAYS * DAY)
}

/** Local time of the ascending node, hours (12 + (Ω − α☉)/15°). */
export function ltanHours(raan: number, sunRaRad: number): number {
  const h = 12 + (wrapPi(raan - sunRaRad) / DEG) / 15
  return ((h % 24) + 24) % 24
}

export interface DecayNumbers {
  /** The satellite's mass (with the sail), kg; drag area, m²; B = C_d A / m, m²/kg. */
  mass: number
  area: number
  ballistic: number
  sail: boolean
  /** Lifetime from the start orbit, years, from the level's phase of the cycle and from the other one. */
  years: number
  otherYears: number
  /** Mean perigee / apogee altitude every year, m, from the level's phase (for the plot). */
  samples: [number, number, number][]
  /** The 25-year ceiling for this B and the level's cycle phase, m (the ★★★ question's answer). */
  ceiling: number
  phase: number
}

const DECAY_CACHE = new Map<string, DecayNumbers>()

/** The level's solar cycle: minimum (phase 0) to maximum (0.5) and back every 11 years. */
export function levelSolar(phase: number): (t: number) => SolarActivity {
  return solarCycle(SOLAR_MIN, SOLAR_MAX, phase)
}

/** 8.3: the satellite's numbers with or without the sail, from orbitLifetime on the averaged orbit. */
export function decayNumbers(level: LevelLike, sail: boolean): DecayNumbers | null {
  const d = level.realOrbit?.decay
  if (!d || !level.start) return null
  const key = `${level.id}:${sail}`
  const hit = DECAY_CACHE.get(key)
  if (hit) return hit
  const mass = PAYLOADS.kite7.mass + (sail ? DRAG_SAIL.mass : 0)
  const area = d.areaM2 + (sail ? DRAG_SAIL.area : 0)
  const B = ballisticCoefficient(mass, area, CD_SATELLITE)
  const alt = level.start.altitudeKm * 1000
  const opts = { inc: level.start.inclinationDeg * DEG, reentryAlt: REENTRY_ALT, maxYears: 300 }
  const life = orbitLifetime(alt, alt, B, levelSolar(d.solarPhase), { ...opts, sampleYears: 1 })
  const other = orbitLifetime(alt, alt, B, levelSolar((d.solarPhase + 0.5) % 1), opts)
  const ceiling = maxAltitudeForLifetime(B, levelSolar(d.solarPhase), DEORBIT_RULE_YEARS, { inc: opts.inc, reentryAlt: REENTRY_ALT })
  const out: DecayNumbers = { mass, area, ballistic: B, sail, years: life.years, otherYears: other.years, samples: life.samples, ceiling, phase: d.solarPhase }
  DECAY_CACHE.set(key, out)
  return out
}

// ---------------------------------------------------------------------------
// Flight
// ---------------------------------------------------------------------------

export type RealFail = 'node-drift' | 'perigee-drift' | 'wrong-orbit' | 'lifetime' | 'fuel'

/** What the debrief and the ★ tests read. */
export interface RealFlown {
  kind: RealOrbitKind
  /** Mean elements at the end of the watch (null: none yet). */
  mean: MeanElements | null
  /** Measured over the watch: node rate, deg/day; perigee drift, deg/yr; days watched. */
  nodeRateDegDay: number | null
  argpDriftDegYr: number | null
  watchedDays: number
  /** Δv the burns spent (rocket equation on the stage's masses), m/s, and the plan's impulsive ideal. */
  dvSpent: number
  ideal: number
  /** Local time of the node at the start and the end of the watch, h. */
  ltanStart: number | null
  ltanEnd: number | null
  /** The sun-sync inclination at the final mean a, e, deg. */
  sunSyncIncDeg: number | null
  /** Decay: years to re-entry (null: still up), the prediction for the other phase of the cycle, the ceiling answered and the true one, km. */
  reentryYears: number | null
  otherPhaseYears: number | null
  ceilingAnswerKm: number | null
  ceilingKm: number | null
  sail: boolean
  /** The plan as quoted. */
  planned: RealOrbitNumbers | null
}

/** Values the ★★ / ★★★ metrics read. */
export interface RealPrecision {
  ssoIncErrorDeg: number | null
  ssoStar3: number | null
  argpDriftDegYr: number | null
  otherPhaseYears: number | null
  ceilingErrorKm: number | null
}

type Phase = 'wait' | 'burn' | 'watch' | 'done'

/** Velocity left to gain below which a burn has ended, m/s. */
const DONE_MS = 0.05

/**
 * An Act VIII flight: its perturbations on the sim, the burns, the watch
 * and the verdict. The session calls it beside its own loop (beforeStep
 * after the autopilot, so the burns here are the ones flown).
 */
export class RealOrbitFlight {
  readonly field: J2Field
  readonly spec: RealOrbitSpec
  readonly goal: RealOrbitGoal
  readonly plan: RealOrbitNumbers | null
  readonly decay: DecayNumbers | null
  readonly j2: J2Rails | null = null
  readonly decayRails: DecayRails | null = null
  phase: Phase = 'wait'
  burnIndex = 0
  /** Burn in progress: its aim (osculating inclination, rad) and the last velocity-to-gain (overshoot test). */
  private aimInc = 0
  private aimSpeed = 0
  private lastQ = Infinity
  private burnStartMass = 0
  private dvSpent = 0
  /** Next burn's start time, sim s (Infinity: none). */
  private nextBurnAt = Infinity
  /** Watch start: time and the averaged orbit then. */
  watchT0: number | null = null
  watchMean0: MeanElements | null = null
  /** Final averaged orbit (the verdict's). */
  finalMean: MeanElements | null = null
  private cache: MeanOrbit | null = null
  private cacheT = -Infinity
  private result: { outcome: 'success' | 'fail'; reason: RealFail | null } | null = null
  readonly answerKm: number | null

  constructor(level: LevelLike & { goal: RealOrbitGoal; realOrbit: RealOrbitSpec }, readonly sim: Simulation, choice: RealOrbitChoice, sail: boolean) {
    this.spec = level.realOrbit
    this.goal = level.goal
    this.field = earthField(sim.env.mu)
    const { r, v } = realStartState(level, this.field)
    const decay = this.spec.kind === 'decay'
    sim.startInOrbit(r, v, decay ? 'none' : 'stage2')
    this.plan = realOrbitPlan(level, choice, sim.env.mu)
    this.decay = decay ? decayNumbers(level, sail) : null
    this.answerKm = decay ? (choice.ceilingKm ?? this.spec.decay!.ceiling.defaultKm) : null
    const f = this.field
    if (decay) {
      const solar = levelSolar(this.spec.decay!.solarPhase)
      const ballistic = () => ballisticCoefficient(sim.mass(), this.decay!.area, CD_SATELLITE)
      const drag = dragPerturbation({ ballistic: ballistic(), solar, omega: sim.env.rotationRate, radius: f.R })
      const j2 = j2Perturbation(f.mu, f.R, f.J2)
      const top = sim.airTop
      this.decayRails = new DecayRails({ field: f, ballistic, solar, omega: sim.env.rotationRate })
      // Above the top of the sim's air the thermosphere's drag (below it the sim's own air takes over).
      sim.perturbations.push({
        id: 'decay',
        accel: (pr, pv, t, out) => {
          j2(pr, pv, t, out)
          if (len3(pr) - f.R > top) drag(pr, pv, t, out)
        },
        rails: this.decayRails,
      })
      this.phase = 'watch'
      this.watchT0 = sim.state.t
    } else {
      this.j2 = new J2Rails(f)
      sim.perturbations.push({ id: 'j2', accel: j2Perturbation(f.mu, f.R, f.J2), rails: this.j2 })
    }
  }

  /** The averaged orbit through the state now (from the rails when they carry it; else averaged, at most every few minutes). */
  meanNow(): MeanElements | null {
    const s = this.sim.state
    if (this.decayRails?.mean && this.decayRails.continues(s.r, s.v, s.t)) return this.decayRails.mean
    if (this.j2?.orbit && this.j2.continues(s.r, s.v, s.t)) return meanAt(this.j2.orbit, s.t)
    const stale = !this.cache || Math.abs(s.t - this.cacheT) > 300
    if (stale && !this.burning()) {
      this.cache = averageOrbit(s.r, s.v, s.t, this.field)
      this.cacheT = s.t
    }
    return this.cache ? meanAt(this.cache, s.t) : null
  }

  /** Averaged now, fresh (for the watch's ends). */
  private averageNow(): MeanElements | null {
    const s = this.sim.state
    const m = averageOrbit(s.r, s.v, s.t, this.field)
    if (m) {
      this.cache = m
      this.cacheT = s.t
    }
    return m ? { ...m.classical } : null
  }

  private burning(): boolean {
    return this.phase === 'burn'
  }

  /** Burns still to fly. */
  get burnsLeft(): number {
    return this.plan ? this.plan.burns.length - this.burnIndex : 0
  }

  /** Watch end, sim s (Infinity before the watch). */
  get watchEnd(): number {
    if (this.watchT0 === null) return Infinity
    const g = this.goal
    const span = g.type === 'sunsync' ? g.watchDays * DAY : g.type === 'frozen' ? g.watchYears * YEAR : g.withinYears * YEAR
    return this.watchT0 + span
  }

  // --- burns ---------------------------------------------------------------

  private stageOk(): boolean {
    const st = this.sim.state.stages.s2
    return st.attached && st.fuel > 0
  }

  /** Velocity still to gain on the current burn (into out), m/s. */
  private toGain(burn: RealBurn, out: Vec3): number {
    const s = this.sim.state
    if (burn.kind === 'plane') {
      planeVelocity(s.r, s.v, this.aimInc, out, this.aimSpeed)
      for (let i = 0; i < 3; i++) out[i] = out[i]! - s.v[i]!
      return len3(out)
    }
    const r = len3(s.r)
    const vNeed = visViva(r, (r + this.field.R + burn.apAlt) / 2, this.sim.env.mu)
    const vHat = normalize3([s.v[0], s.v[1], s.v[2]])
    const dv = vNeed - len3(s.v)
    for (let i = 0; i < 3; i++) out[i] = vHat[i]! * dv
    return dv
  }

  /** Impulsive Δv and finite burn time of the next burn from here, and the time to its centre. */
  private nextBurnTiming(burn: RealBurn): { tTo: number; duration: number } {
    const sim = this.sim
    const el = sim.elements()
    const du = (((burn.u - el.argLat) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
    const tTo = timeOfFlight(el.a, el.e, el.nu, el.nu + du, sim.env.mu)
    const spec = sim.stageSpec('s2')
    const dv = this.plan!.dv[this.burnIndex] ?? 0
    const duration = spec ? (sim.mass() / spec.mdot) * (1 - Math.exp(-Math.abs(dv) / (spec.engine.ispVac * G0))) : 0
    return { tTo, duration }
  }

  beforeStep() {
    if (this.result) return
    const sim = this.sim
    const s = sim.state
    if (this.phase === 'wait') {
      const burn = this.plan?.burns[this.burnIndex]
      if (!burn || !this.stageOk()) {
        this.startWatch()
        return
      }
      const { tTo, duration } = this.nextBurnTiming(burn)
      // Point the engine where the burn will push (the aim is fixed at ignition).
      if (burn.kind === 'plane') {
        this.aimInc = elementsFromState(s.r, s.v, sim.env.mu).inc + burn.dInc
        this.aimSpeed = len3(s.v)
      }
      const d = vec3()
      if (this.toGain(burn, d) !== 0 && len3(d) > 0) sim.setTargetDirection(normalize3(d))
      // Light half a burn before the point (a little after it is also fine: just past the node, the next pass is a revolution away).
      if (tTo <= duration / 2 || tTo > this.periodNow() - duration / 2 - 1) {
        this.phase = 'burn'
        this.lastQ = Infinity
        this.burnStartMass = sim.mass()
        if (!s.stages.s2.ignited) sim.ignite()
        sim.setThrottle(1)
        this.nextBurnAt = Infinity
      } else {
        sim.setThrottle(0)
        this.nextBurnAt = s.t + tTo - duration / 2
      }
      return
    }
    if (this.phase === 'burn') {
      const burn = this.plan!.burns[this.burnIndex]!
      const d = vec3()
      const q = this.toGain(burn, d)
      const done = burn.kind === 'plane' ? q < DONE_MS || q > this.lastQ : q <= 0
      if (done || !this.stageOk()) {
        sim.setThrottle(0)
        const spec = sim.stageSpec('s2')
        if (spec) this.dvSpent += spec.engine.ispVac * G0 * Math.log(this.burnStartMass / sim.mass())
        this.burnIndex++
        this.phase = 'wait'
        this.cache = null
        return
      }
      this.lastQ = q
      sim.setTargetDirection(normalize3(d))
      const spec = sim.stageSpec('s2')!
      const aT = spec.thrustVac / sim.mass()
      const tail = aT * 2
      sim.setThrottle(Math.abs(q) < tail ? Math.max(0.02, Math.abs(q) / tail) : 1)
    }
  }

  private periodNow(): number {
    const el = this.sim.elements()
    return Number.isFinite(el.period) ? el.period : Infinity
  }

  private startWatch() {
    this.phase = 'watch'
    this.watchT0 = this.sim.state.t
    this.watchMean0 = this.averageNow()
  }

  afterStep() {
    this.judge()
  }

  afterCoast() {
    this.judge()
  }

  /**
   * At J₂ / decades warp one frame spans many revolutions: a flown path
   * sampled once a frame would be chords across the planet. The view then
   * shows the orbit as it is now (its plane and perigee turning) instead.
   */
  pathTooCoarse(dt: number): boolean {
    const a = this.sim.elements().a
    return a > 0 && dt > (Math.PI / 3) * Math.sqrt((a * a * a) / this.sim.env.mu)
  }

  /** Rails warp allowed: any, but stepped while a burn is close or under way. */
  maxWarp(w: number): number {
    return this.phase === 'burn' ? Math.min(w, 10) : w
  }

  /** Next event warp must come down for: the next burn, the end of the watch. */
  nextEvent(): number {
    if (this.result) return Infinity
    if (this.phase === 'wait') {
      // Rails do not step the burn logic: time the next burn from the orbit as it is now.
      const burn = this.plan?.burns[this.burnIndex]
      if (!burn || !this.stageOk()) return this.sim.state.t
      const { tTo, duration } = this.nextBurnTiming(burn)
      this.nextBurnAt = this.sim.state.t + Math.max(0, tTo - duration / 2)
      return this.nextBurnAt
    }
    if (this.phase === 'watch') return this.watchEnd
    return Infinity
  }

  /** Decay: re-entered (mean perigee down to the top of the air, or the sim inside it). */
  get reentered(): boolean {
    if (!this.decayRails) return false
    return this.decayRails.reentryT !== null || this.sim.altitude < this.sim.airTop
  }

  reentryYears(): number | null {
    if (!this.reentered) return null
    const t = this.decayRails!.reentryT ?? this.sim.state.t
    return (t - (this.watchT0 ?? 0)) / YEAR
  }

  private judge() {
    if (this.result || this.phase !== 'watch') return
    const s = this.sim.state
    if (this.spec.kind === 'decay') {
      if (this.reentered) {
        this.finalMean = this.meanNow()
        const g = this.goal as DecayGoal
        const y = this.reentryYears()!
        this.result = y <= g.withinYears ? { outcome: 'success', reason: null } : { outcome: 'fail', reason: 'lifetime' }
        this.phase = 'done'
      } else if (s.t >= this.watchEnd) {
        this.finalMean = this.meanNow()
        this.result = { outcome: 'fail', reason: 'lifetime' }
        this.phase = 'done'
      }
      return
    }
    if (s.t < this.watchEnd) return
    this.finalMean = this.averageNow()
    const c = this.check()
    this.result = c.met ? { outcome: 'success', reason: null } : { outcome: 'fail', reason: c.reason }
    this.phase = 'done'
  }

  /** Node rate over the watch so far, deg/day (null before a day of it). */
  nodeRate(m: MeanElements | null = this.finalMean ?? this.meanNow()): number | null {
    const m0 = this.watchMean0
    if (!m0 || !m || this.watchT0 === null) return null
    const dt = this.sim.state.t - this.watchT0
    if (dt < DAY) return null
    // Unwrapped: the node turns less than a revolution per watch? No: 360° a year. Count the turns from the rate.
    const rough = j2SecularRates(m.a, m.e, m.inc, this.field.mu, this.field.R, this.field.J2).raanDot * dt
    const d = rough + wrapPi(m.raan - m0.raan - rough)
    return (d / DEG / dt) * DAY
  }

  /** Perigee drift over the watch so far, deg/yr (null before a day of it). */
  argpDrift(m: MeanElements | null = this.finalMean ?? this.meanNow()): number | null {
    const m0 = this.watchMean0
    if (!m0 || !m || this.watchT0 === null) return null
    const dt = this.sim.state.t - this.watchT0
    if (dt < DAY) return null
    const rough = j2SecularRates(m.a, m.e, m.inc, this.field.mu, this.field.R, this.field.J2).argpDot * dt
    const d = rough + wrapPi(m.argp - m0.argp - rough)
    return (d / DEG / dt) * YEAR
  }

  /** The goal on the mean elements (now, or as judged). */
  check(): { met: boolean; size: boolean; shape: boolean; rate: boolean; argp: boolean; reason: RealFail | null } {
    const m = this.finalMean ?? this.meanNow()
    const g = this.goal
    const R = this.field.R
    if (!m) return { met: false, size: false, shape: false, rate: false, argp: false, reason: 'wrong-orbit' }
    if (g.type === 'sunsync') {
      const size = Math.abs(m.a - R - g.altitudeKm * 1000) <= g.altitudeToleranceKm * 1000
      const shape = m.e <= g.eccentricityMax
      const rate0 = this.nodeRate(m)
      const rate = rate0 !== null && Math.abs(rate0 - (SUN_SYNC_RATE / DEG) * DAY) <= g.nodeRateTolDegDay
      const met = size && shape && rate
      return { met, size, shape, rate, argp: true, reason: met ? null : !size || !shape ? 'wrong-orbit' : 'node-drift' }
    }
    if (g.type === 'frozen') {
      const size = Math.abs(m.a - g.aKm * 1000) <= g.aTolKm * 1000
      const shape = Math.abs(m.a * (1 - m.e) - R - g.perigeeKm * 1000) <= g.perigeeTolKm * 1000
      const argp = Math.abs(wrapPi(m.argp - g.argpDeg * DEG)) / DEG <= g.argpTolDeg
      const drift = this.argpDrift(m)
      const rate = drift !== null && Math.abs(drift) <= g.driftMaxDegYr
      const met = size && shape && argp && rate
      return { met, size, shape, rate, argp, reason: met ? null : !size || !shape ? 'wrong-orbit' : !rate ? 'perigee-drift' : 'wrong-orbit' }
    }
    const y = this.reentryYears()
    const met = y !== null && y <= g.withinYears
    return { met, size: met, shape: met, rate: met, argp: true, reason: met ? null : 'lifetime' }
  }

  verdict(): { outcome: 'success' | 'fail'; reason: RealFail | null } | null {
    return this.result
  }

  /** Δv still to fly on the plan (impulsive), m/s. */
  dvToGoal(): number {
    if (!this.plan) return 0
    return this.plan.dv.slice(this.burnIndex).reduce((s, x) => s + Math.abs(x), 0)
  }

  precision(): RealPrecision {
    const f = this.flown()
    const m = f.mean
    const ssoErr = m && f.sunSyncIncDeg !== null ? Math.abs(m.inc / DEG - f.sunSyncIncDeg) : null
    const dvOk = f.ideal > 0 ? f.dvSpent <= f.ideal * 1.05 : true
    return {
      ssoIncErrorDeg: this.spec.kind === 'sunsync' ? ssoErr : null,
      ssoStar3: this.spec.kind === 'sunsync' && ssoErr !== null && dvOk ? ssoErr : null,
      argpDriftDegYr: f.argpDriftDegYr === null ? null : Math.abs(f.argpDriftDegYr),
      otherPhaseYears: this.spec.kind === 'decay' && this.reentered ? f.otherPhaseYears : null,
      ceilingErrorKm: f.ceilingKm !== null && f.ceilingAnswerKm !== null ? Math.abs(f.ceilingAnswerKm - f.ceilingKm) : null,
    }
  }

  flown(): RealFlown {
    const m = this.finalMean ?? this.meanNow()
    const sun = (t: number) => sunRa(this.spec, t)
    const m0 = this.watchMean0
    const sunSync = m ? sunSyncInclination(m.a, m.e, this.field.mu, this.field.R, this.field.J2) / DEG : null
    const d = this.decay
    return {
      kind: this.spec.kind,
      mean: m ? { ...m } : null,
      nodeRateDegDay: this.spec.kind === 'decay' ? null : this.nodeRate(m),
      argpDriftDegYr: this.spec.kind === 'molniya' ? this.argpDrift(m) : null,
      watchedDays: this.watchT0 === null ? 0 : (this.sim.state.t - this.watchT0) / DAY,
      dvSpent: this.dvSpent,
      ideal: this.plan?.ideal ?? 0,
      ltanStart: this.spec.kind === 'sunsync' && m0 && this.watchT0 !== null ? ltanHours(m0.raan, sun(this.watchT0)) : null,
      ltanEnd: this.spec.kind === 'sunsync' && m ? ltanHours(m.raan, sun(this.sim.state.t)) : null,
      sunSyncIncDeg: this.spec.kind === 'sunsync' ? sunSync : null,
      reentryYears: this.reentryYears(),
      otherPhaseYears: d ? d.otherYears : null,
      ceilingAnswerKm: this.answerKm,
      ceilingKm: d ? d.ceiling / 1000 : null,
      sail: d?.sail ?? false,
      planned: this.plan,
    }
  }
}
