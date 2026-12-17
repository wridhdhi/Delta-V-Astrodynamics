/**
 * Booster landing planner (Act IV · 4.4). Every number here is flown by the
 * same sim and guidance as the flight itself:
 *
 *  - the ascent from the pad to Stage 1 separation (once per level: it is
 *    the same stack every time), which is where a flight begins;
 *  - the way home from there, down to the top of the landing-burn range
 *    (once: nothing before the landing burn depends on the player's plan);
 *  - from that point, the landing burn lit at any altitude: where and how
 *    hard the booster meets the ground, or where it stops short.
 */
import { autopilotStep, createAutopilotMemory, DEFAULT_AUTOPILOT, type AutopilotMemory, type AutopilotSettings } from '@/sim/autopilot'
import { BOOSTER } from '@/sim/booster'
import { DT, G0, R_EARTH } from '@/sim/constants'
import { Simulation, type SimOptions, type SimState } from '@/sim/simulation'
import { dot3, len3, normalize3, type Vec3 } from '@/sim/vec3'
import { buildVehicle, DEFAULT_VEHICLE } from '@/sim/vehicle'
import { flyableInclinationDeg, goalAltitude, landingAltOf, levelConfig, resolveSite, type FlightPlanChoice, type LaunchSite, type LevelMeta } from './levels'

/** Sim options a booster level flies with (the session builds its sim the same way). */
export function landingSimOptions(level: LevelMeta, site: LaunchSite): SimOptions {
  const lap = level.autopilot ?? {}
  const aim = lap.targetAltitudeKm !== undefined ? lap.targetAltitudeKm * 1000 : goalAltitude(level)
  return { inclinationDeg: flyableInclinationDeg(level, site), padLatitudeDeg: site.latitudeDeg, targetAltitude: aim }
}

/** The booster's guidance settings for a landing burn lit at landingAlt, m. */
export function boosterAutopilot(landingAlt: number): AutopilotSettings {
  return { ...DEFAULT_AUTOPILOT, profile: 'booster', gravityTurn: true, autoStage: true, circularize: false, booster: { landingAlt } }
}

export interface StagingSnapshot {
  /** The sim at Stage 1 separation (the booster on its own from here). */
  state: SimState
  /** The ascent flown to get there: inertial points and their sim times. */
  path: { r: Vec3; t: number }[]
  /** At separation: mission time, s; altitude, m; air-relative speed, m/s; flight-path angle, deg; ground distance from the pad, m. */
  met: number
  alt: number
  speed: number
  gammaDeg: number
  downrange: number
}

const stagings = new Map<string, StagingSnapshot>()

/** A booster level's sim, built as the session builds it. */
function levelSim(level: LevelMeta, site: LaunchSite): Simulation {
  return new Simulation(buildVehicle(levelConfig(DEFAULT_VEHICLE, level)), landingSimOptions(level, site))
}

/**
 * Fly the ascent from the pad until Stage 1 is down to the level's reserve,
 * then separate it (cached per level and site).
 */
export function stagingSnapshot(level: LevelMeta, site: LaunchSite = resolveSite(level)): StagingSnapshot {
  const st = level.staging
  if (!st) throw new Error(`Level ${level.id} does not start at staging`)
  const key = `${level.id}@${site.id}`
  const hit = stagings.get(key)
  if (hit) return hit
  const sim = levelSim(level, site)
  const opts = landingSimOptions(level, site)
  const set: AutopilotSettings = {
    ...DEFAULT_AUTOPILOT,
    targetInclination: sim.inclination,
    targetAltitude: opts.targetAltitude ?? DEFAULT_AUTOPILOT.targetAltitude,
    circularize: false,
    turnEndAltitude: st.turnEndKm * 1000,
  }
  const mem = createAutopilotMemory()
  const path: { r: Vec3; t: number }[] = []
  sim.ignite()
  let next = 0
  while (sim.state.stages.s1.fuel > st.s1FuelKg && !sim.state.crashed && sim.state.t < 600) {
    autopilotStep(sim, set, mem)
    sim.step(DT)
    if (!sim.state.landed && sim.state.t >= next) {
      path.push({ r: [sim.state.r[0], sim.state.r[1], sim.state.r[2]], t: sim.state.t })
      next = sim.state.t + 0.5
    }
  }
  if (sim.state.crashed || !sim.startBoosterReturn()) throw new Error(`Level ${level.id}: the ascent never reached staging`)
  const s = sim.state
  const vr = sim.relativeVelocity()
  const up = normalize3(s.r)
  const pad = sim.padPosition(s.t)
  const snap: StagingSnapshot = {
    state: sim.snapshot(),
    path,
    met: sim.met,
    alt: sim.altitude,
    speed: len3(vr),
    gammaDeg: (Math.asin(dot3(vr, up) / len3(vr)) * 180) / Math.PI,
    downrange: Math.acos(Math.min(1, dot3(normalize3(pad), up))) * R_EARTH,
  }
  stagings.set(key, snap)
  return snap
}

/** Ground distance from the booster to the pad's centre now, m. */
export function padMissM(sim: Simulation): number {
  const s = sim.state
  const pad = sim.padPosition(s.t)
  const c = Math.min(1, dot3(normalize3(s.r), normalize3(pad)))
  return Math.acos(c) * R_EARTH
}

/** The return as flown to the top of the landing range, and the free fall below it. */
export interface DescentSnapshot {
  state: SimState
  mem: AutopilotMemory
  /** Δv (m/s) and propellant (kg) the boostback and the entry burn used. */
  boostback: { dv: number; fuel: number }
  entry: { dv: number; fuel: number }
  /** Propellant left for the landing, kg; the booster's mass, kg. */
  fuel: number
  mass: number
  /** Unpowered fall from here: air-relative speed (m/s) going through each altitude (m), top down. */
  fall: { alt: number; speed: number }[]
}

const descents = new Map<string, DescentSnapshot>()

/** Fly the way home with no landing burn: snapshot at the top of the landing range, then the fall to the ground. */
export function descentSnapshot(level: LevelMeta, site: LaunchSite = resolveSite(level)): DescentSnapshot {
  const ld = level.landing
  if (!ld) throw new Error(`Level ${level.id} has no landing burn`)
  const key = `${level.id}@${site.id}`
  const hit = descents.get(key)
  if (hit) return hit
  const sim = levelSim(level, site)
  sim.restore(stagingSnapshot(level, site).state)
  const set = boosterAutopilot(0)
  const mem = createAutopilotMemory()
  const top = ld.maxM + 500
  let snap: { state: SimState; mem: AutopilotMemory } | null = null
  const fall: { alt: number; speed: number }[] = []
  let nextAlt = top
  while (!sim.state.crashed && sim.state.t < 3_000) {
    autopilotStep(sim, set, mem)
    sim.step(DT)
    const alt = sim.altitude
    if (!snap && mem.booster.phase === 'descent' && alt < top) snap = { state: sim.snapshot(), mem: structuredClone(mem) }
    if (snap && alt <= nextAlt) {
      fall.push({ alt, speed: len3(sim.relativeVelocity()) })
      nextAlt -= 100
    }
  }
  if (!snap) throw new Error(`Level ${level.id}: the booster never reached the landing range`)
  const c = levelSim(level, site)
  c.restore(snap.state)
  const out: DescentSnapshot = {
    ...snap,
    boostback: c.boosterBurnSoFar('boostback'),
    entry: c.boosterBurnSoFar('entry'),
    fuel: c.state.stages.s1.fuel,
    mass: c.mass(),
    fall,
  }
  descents.set(key, out)
  return out
}

export type LandingResult = 'landed' | 'off-pad' | 'crash' | 'stopped' | 'fuel'

/** A landing burn lit at one altitude, flown to the end. */
export interface LandingOutcome {
  landingAlt: number
  result: LandingResult
  /** Air-relative speed when the burn lit, m/s. */
  speedAtIgnition: number
  /** At the ground: vertical and sideways speed, m/s, tilt, deg (null: never got there). */
  touchdown: { vertical: number; horizontal: number; tiltDeg: number } | null
  /** Where the burn left it stopped above the ground, m (null: it did not). */
  stoppedAlt: number | null
  /** Touchdown point to the pad's centre, m. */
  miss: number
  /** The landing burn's propellant (kg), Δv (m/s) and length (s); propellant left (kg); peak sensed g in the burn. */
  landingFuel: number
  landingDv: number
  burnTime: number
  fuelLeft: number
  peakG: number
}

const outcomes = new Map<string, LandingOutcome>()

/** Fly the landing burn lit at the plan's altitude (from the cached descent). */
export function planLanding(level: LevelMeta, plan: FlightPlanChoice = {}, site: LaunchSite = resolveSite(level)): LandingOutcome {
  const h = landingAltOf(level, plan)
  if (h === null) throw new Error(`Level ${level.id} has no landing burn`)
  const key = `${level.id}@${site.id}:${h}`
  const hit = outcomes.get(key)
  if (hit) return hit
  const d = descentSnapshot(level, site)
  const sim = levelSim(level, site)
  sim.restore(d.state)
  const mem = structuredClone(d.mem)
  const set = boosterAutopilot(h)
  const g = level.goal
  let speedAtIgnition = NaN
  let litAt = NaN
  let peakG = 0
  while (!sim.state.crashed && !sim.state.booster.landed && sim.state.t < 3_000) {
    autopilotStep(sim, set, mem)
    sim.step(DT)
    const b = sim.state.booster
    if (b.burn === 'landing' && Number.isNaN(litAt)) {
      litAt = sim.state.t
      speedAtIgnition = len3(sim.relativeVelocity())
    }
    if (!Number.isNaN(litAt)) peakG = Math.max(peakG, b.g)
  }
  const s = sim.state
  const b = s.booster
  const burn = sim.boosterBurnSoFar('landing')
  const end = s.events.find((e) => e.type === 'meco' && e.t > litAt)
  const miss = padMissM(sim)
  const radius = g.type === 'landing' ? g.padRadiusM : Infinity
  const result: LandingResult = b.landed
    ? miss <= radius
      ? 'landed'
      : 'off-pad'
    : b.stoppedAlt !== null
      ? 'stopped'
      : s.stages.s1.fuel <= 0
        ? 'fuel'
        : 'crash'
  const out: LandingOutcome = {
    landingAlt: h,
    result,
    speedAtIgnition,
    touchdown: b.touchdown,
    stoppedAlt: b.stoppedAlt,
    miss,
    landingFuel: burn.fuel,
    landingDv: burn.dv,
    burnTime: end ? end.t - litAt : s.t - litAt,
    fuelLeft: s.stages.s1.fuel,
    peakG,
  }
  outcomes.set(key, out)
  return out
}

/**
 * The band of ignition altitudes that land on the pad (m), found by flying
 * a grid across the level's range and closing in on each edge; null when no
 * altitude in the range lands.
 */
export function landingWindow(level: LevelMeta, site: LaunchSite = resolveSite(level)): { low: number; high: number } | null {
  const ld = level.landing
  if (!ld) return null
  const ok = (h: number) => planLanding(level, { landingAltM: h }, site).result === 'landed'
  const step = 500
  const grid: number[] = []
  for (let h = ld.minM; h <= ld.maxM + 1e-9; h += step) grid.push(h)
  const good = grid.filter(ok)
  if (!good.length) return null
  const edge = (inside: number, outside: number) => {
    let a = inside, b = outside
    for (let i = 0; i < 3; i++) {
      const m = Math.round((a + b) / 2 / 10) * 10
      if (ok(m)) a = m
      else b = m
    }
    return a
  }
  const lo = good[0]!, hi = good[good.length - 1]!
  return {
    low: lo - step >= ld.minM ? edge(lo, lo - step) : lo,
    high: hi + step <= ld.maxM ? edge(hi, hi + step) : hi,
  }
}

/** Three engines at full thrust and at their floor at sea level, N (what the planner quotes). */
export function landingThrust(level: LevelMeta): { full: number; floor: number } {
  const spec = buildVehicle(levelConfig(DEFAULT_VEHICLE, level)).s1
  const full = (spec.mdot * BOOSTER.engines.landing) / spec.engineCount * G0 * spec.engine.ispSl
  return { full, floor: full * BOOSTER.minThrottle }
}
