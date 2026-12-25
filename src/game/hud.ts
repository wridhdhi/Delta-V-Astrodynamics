/**
 * Everything the Launch HUD shows, read from a FlightSession in one pass.
 * Numbers are SI unless the name says otherwise; formatting is the UI's job.
 */
import { ispAt, pressureRatio } from '@/sim/atmosphere'
import { BODIES } from '@/sim/bodies'
import type { AutopilotSettings } from '@/sim/autopilot'
import { BOOSTER, type BoosterBurn } from '@/sim/booster'
import { missToPad, type BoosterPhase } from '@/sim/boosterGuidance'
import { CHUTES, chuteWindowOpen, type ChuteId, type ChutePhase } from '@/sim/capsule'
import { ATMOSPHERE_TOP, DEG, G0, MAX_WARP_COAST, MAX_WARP_VACUUM, R_EARTH } from '@/sim/constants'
import { Q_ALPHA_LIMIT, type StageStatus, type SimEventType } from '@/sim/simulation'
import { angle3, dot3, len3, normalize3, reject3, vec3, type Vec3 } from '@/sim/vec3'
import type { StageId } from '@/sim/vehicle'
import { thrustToWeight } from './flightMath'
import { localSolarHour } from './groundTrack'
import { getSite, goalApsides, slotPhasing, type LaunchSite, type LevelGoal } from './levels'
import { DEFAULT_INCLINATION_TOLERANCE, type GoalCheck } from './mission'
import type { RendezvousHud } from './rendezvous'
import { voyageHud, type VoyageHud } from './voyageHud'
import { extHud, type ExtHud } from './realHud'
import { landerHud, type LanderHud } from './landerHud'
import type { FieldHud } from './fieldFlight'
import { tankHud, type TankHud } from './tankHud'
import {
  HISTORY_KEYS,
  railKey,
  totalLosses,
  type ActiveBreakpoint,
  type FlightPhase,
  type FlightResult,
  type FlightSession,
  type HistoryKey,
} from './session'

export type PayloadStatus = 'stowed' | 'exposed' | 'deployed'

export interface StageRow {
  id: StageId
  /** Part of this vehicle at all. */
  present: boolean
  status: StageStatus
  /** Fuel left, 0..1 of the loaded tank. */
  fuel: number
  /** Fuel left, kg. */
  fuelKg: number
}

export interface BreakpointState {
  type: SimEventType
  label: string
  /** Mission time it happened, s, or null if not yet. */
  met: number | null
  /** Cannot happen on this vehicle (no boosters). */
  na: boolean
  /** Happened while breakpoints were off. */
  skipped: boolean
}

/** Planned burns (autopilot 'plan' profile). */
export interface PlanHud {
  /** Burn being flown or next up, 0-based, and how many there are. */
  index: number
  total: number
  /** Seconds until the next burn lights, or null when none is waiting. */
  nextBurnIn: number | null
  /** Δv of the coming burn by vis-viva, m/s. */
  dv: number
  /** Where the next burn happens, for the readout. */
  at: string
}

/** Ground-track level: the pass over the site. */
export interface PassHud {
  siteName: string
  /** Window, sim s, and local solar time at the site then, hours. */
  windowStart: number
  windowEnd: number
  localStart: number
  localEnd: number
  missLimit: number
  /** The coming pass on the orbit as it is now (null once it has been flown). */
  predicted: { t: number; distance: number; side: 1 | -1 } | null
  /** Closest seen inside the window so far, m. */
  best: number | null
  done: boolean
}

/** Prediction level: the debris, the question and (once opened) the worked steps. */
/** Slot: the satellite's place over the equator against its slot. */
export interface SlotHud {
  /** Sub-satellite longitude, the slot's and its tolerance, deg E. */
  lonDeg: number
  lonGoalDeg: number
  lonTolDeg: number
  /** Slot minus longitude, deg (east positive: still to go east). */
  lonErrorDeg: number
  /** The same at the start, deg: the distance the plan phases across. */
  startErrorDeg: number
  /** Drift over the ground and its limit, deg/day. */
  driftDegPerDay: number
  driftMaxDegDay: number
  /** Days the plan drifts for, and the level's limit. */
  revs: number
  withinDays: number
}

/** Entry (Act IV): the capsule's flight through the air. */
export interface EntryHud {
  /** Flight-path angle now (inertial), deg, and at 120 km (null until then). */
  gammaDeg: number
  entryGammaDeg: number | null
  mach: number
  /** Dynamic pressure, Pa. */
  q: number
  /** Sensed deceleration now and its entry peak, g, the limit, and the peak under the canopies. */
  g: number
  peakG: number
  gMax: number
  canopyG: number
  /** Stagnation heat flux now and its peak, W/m²; heat load and the shield budget, J/m². */
  heatFlux: number
  peakHeatFlux: number
  heatLoad: number
  heatBudget: number
  /** Bank angle of the lift and where it is rolling to, deg (0: lift up, + right). */
  bankDeg: number
  bankTargetDeg: number
  /** The canopies in order: their state and whether they could open now. */
  chutes: { id: ChuteId; name: string; phase: ChutePhase; windowOpen: boolean; machMax: number; qMax: number }[]
  /** Splashdown limit and the speed at contact, m/s. */
  splashMax: number
  splashSpeed: number | null
  inAir: boolean
  splashed: boolean
  /** Target levels: the ship, the range still to fly, and the guidance's predicted splash error (m; null before its first prediction). */
  target: { name: string; radius: number; rangeToGo: number; downrange: number | null; crossrange: number | null; miss: number | null } | null
}

/** Booster landing (Act IV · 4.4): Stage 1 on its way back to the pad. */
export interface LandingHud {
  /** What the flight computer is doing. */
  phase: BoosterPhase
  burn: BoosterBurn | null
  /** Engines lit now, of `engineCount`. */
  engines: number
  engineCount: number
  legs: boolean
  landed: boolean
  /** Air-relative speed: vertical (+ up) and horizontal, m/s. */
  vz: number
  vh: number
  /** Axis off vertical, deg. */
  tiltDeg: number
  /** Sensed acceleration now and its peak, g; peak dynamic pressure, Pa. */
  g: number
  peakG: number
  peakQ: number
  /** Ground distance to the pad now, m, and the predicted impact point's distance from it (null: no prediction). */
  toPad: number
  predictedMiss: number | null
  padRadius: number
  /** Kerolox left, kg. */
  fuel: number
  /** Three engines, full thrust, here: height it takes to stop the fall, m (null: climbing), and the 40% floor over the weight. */
  stopHeight: number | null
  floorTwr: number
  minThrottle: number
  /** The planned landing-burn height, where it was lit, and where the speed reached zero in the air, m. */
  landingAltPlan: number
  landingAlt: number | null
  stoppedAlt: number | null
  /** Each burn so far: Δv, m/s, and propellant, kg. */
  burns: Record<BoosterBurn, { dv: number; fuel: number }>
  touchdown: { vertical: number; horizontal: number; tiltDeg: number } | null
  limits: { vertical: number; horizontal: number; tiltDeg: number }
}

export interface PredictHud {
  name: string
  a: number
  e: number
  rp: number
  ra: number
  nu0Deg: number
  /** Mean motion, rad/s; period, s. */
  n: number
  period: number
  crossAltitude: number
  tolerance: number
  good: number
  lockedMet: number | null
  workingShown: boolean
  crossingMet: number | null
  /** The steps ν → E → M → t, shown on request or after the flight. */
  working: { nuDeg: number; outbound: boolean; E: number; M: number; M0: number; t: number } | null
}

export interface FlightHud {
  phase: FlightPhase
  over: boolean
  paused: boolean
  warp: number
  maxWarp: number
  /** Why warp is capped below the top step, or null. */
  warpNote: string | null
  met: number
  /** Sim time, s (the ground-track window is on this clock). */
  t: number

  alt: number
  speed: number
  apAlt: number
  peAlt: number
  e: number
  inclinationDeg: number
  /** Argument of periapsis ω, argument of latitude u and RAAN Ω, deg. */
  argpDeg: number
  argLatDeg: number
  raanDeg: number
  timeToAp: number
  q: number
  pitchDeg: number
  /**
   * Yaw off the reference heading and roll about the axis, deg (measured).
   * Yaw and the nose's compass heading (deg from north) are undefined (null)
   * while the nose points straight up.
   */
  yawDeg: number | null
  rollDeg: number
  headingDeg: number | null
  /** Angle of attack, deg, and the bending load q·α, Pa·deg, with its limit. */
  alphaDeg: number
  qAlpha: number
  qAlphaLimit: number
  /** Liquid stage waiting for its propellant to settle (ullage burn). */
  ullage: string | null
  /** The propellant in each liquid tank still on the vehicle (Vehicle card cutaways). */
  tanks: TankHud[]
  throttle: number
  sas: boolean
  mass: number
  twr: number

  dvLeft: number
  dvToGoal: number
  /** (left − to goal) / to goal, or null when it is not meaningful. */
  margin: number | null
  /** The level's own ★★ test (e.g. "e < 0.005"), replacing the margin; null: the margin decides ★★. */
  secondStarLabel: string | null
  /** The level starts in orbit: losses come from finite burns, not an ascent. */
  startsInOrbit: boolean

  losses: { gravity: number; drag: number; steering: number }
  /** Total of the three, m/s. */
  lossTotal: number
  /** The level's hard loss limit, m/s, or null (then lossAllowance is only the Need budget). */
  lossLimit: number | null
  lossAllowance: number

  target: {
    type: LevelGoal['type']
    altitude: number
    /** Apoapsis and periapsis targets, m (equal for a circular orbit). */
    apoapsis: number
    periapsis: number
    /** Ap/Pe tolerance, m (orbit goals). */
    tolerance: number
    /** Required inclination, deg, or null for any. */
    inclinationDeg: number | null
    inclinationTolerance: number
    /** Eccentricity limit, or null when the goal sets none. */
    eMax: number | null
    /** Most burns allowed, or null for no limit. */
    maxBurns: number | null
    /** Argument of periapsis the goal asks for, deg, and its tolerance; null when any. */
    argpDeg: number | null
    argpTolerance: number
  }
  plan: PlanHud | null
  pass: PassHud | null
  slot: SlotHud | null
  predict: PredictHud | null
  entry: EntryHud | null
  landing: LandingHud | null
  /** Rendezvous (Act V): the target, the relative motion, the plan, the filter, the ports. */
  rendezvous: RendezvousHud | null
  /** Act VI: the voyage rows (null on other levels). */
  voyage: VoyageHud | null
  /** Act VIII, 10.1: the level's own rows (null on other levels). */
  ext: ExtHud | null
  /** Act VII: the lander rows (null on other levels). */
  lander: LanderHud | null
  /** Acts IX–X: the three-body / n-body rows (null on other levels). */
  field: FieldHud | null
  /** Engine burns started so far. */
  burns: number
  goal: GoalCheck | null
  /** Point on the ground under the vehicle, Earth-fixed (the sites sit on the prime meridian), deg. */
  subLatDeg: number
  subLonDeg: number
  /** Launch site and the Δv Need from it, m/s. */
  site: LaunchSite
  need: number
  dvSpent: number

  payload: { name: string; status: PayloadStatus }
  stages: Record<StageId, StageRow>
  burning: boolean
  ignited: boolean
  nextStage: { label: string; enabled: boolean }

  autopilot: {
    /** What the G switch flies: a gravity turn to orbit, or a vertical climb (hop). */
    profile: AutopilotSettings['profile']
    gravityTurn: boolean
    autoStage: boolean
    circularize: boolean
    flying: boolean
    anyOn: boolean
  }
  manualTakeovers: number

  breakpoints: BreakpointState[]
  /** Continuous position on the rail, in stop units (see railProgress). */
  railProgress: number
  breakpointsOn: boolean
  breakpoint: ActiveBreakpoint | null
  explainOpen: boolean
  result: FlightResult | null
  debriefDue: boolean
  history: Record<HistoryKey, number[]>
  /** Highest q so far and when, for the Max-Q dot. */
  qMax: number
}

/** Within 1° of straight up, the nose has no heading to speak of. */
function noseVertical(pitch: number): boolean {
  return Math.abs(pitch) > 89 * DEG
}

/** Compass heading of the nose's horizontal part, deg from north (0..360). */
function noseHeadingDeg(sim: FlightSession['sim']): number {
  const up = vec3(), east = vec3(), north = vec3()
  sim.localFrame(sim.state.r, up, east, north)
  const a = sim.axis(vec3())
  const h = Math.atan2(dot3(a, east), dot3(a, north)) / DEG
  return (h + 360) % 360
}

/** Earth-fixed latitude and longitude under inertial position r, with the Earth turned by `spin` rad. */
export function subPoint(r: Readonly<Vec3>, spin: number): { subLatDeg: number; subLonDeg: number } {
  const c = Math.cos(spin), sn = Math.sin(spin)
  const x = c * r[0] + sn * r[1]
  const y = -sn * r[0] + c * r[1]
  return {
    subLatDeg: Math.atan2(r[2], Math.hypot(x, y)) / DEG,
    subLonDeg: Math.atan2(y, x) / DEG,
  }
}

/** Never draw the progress all the way to a stop before its event has happened. */
const RAIL_HEAD_MAX = 0.97

/**
 * Position on the breakpoint rail in stop units (1.5 = halfway from stop 1 to
 * stop 2), from the quantity that brings on the next event: boosters and
 * Stage 1 by fuel burned, Max-Q by altitude and then q falling past its peak,
 * the fairing by altitude, SECO by apoapsis gained toward the goal. Staging
 * eases in over its few seconds; an event with no measure (payload) creeps at
 * most halfway. A finished flight stops at the last stop reached.
 */
export function railProgress(session: FlightSession, stops: readonly BreakpointState[]): number {
  let k = -1
  for (let i = 0; i < stops.length; i++) if (stops[i]!.met !== null) k = i
  if (k >= stops.length - 1) return stops.length - 1
  let j = k + 1
  while (j < stops.length - 1 && stops[j]!.na) j++
  const sim = session.sim
  const s = sim.state
  if (k < 0 && !session.anyIgnited && !session.rv) return 0
  // A finished flight stops at the last stop it reached.
  if (session.result || session.over) return Math.max(0, k)
  const since = sim.met - (k >= 0 ? stops[k]!.met! : 0)
  const fuelUsed = (id: StageId) => {
    const spec = sim.stageSpec(id)
    return spec ? 1 - s.stages[id].fuel / spec.fuelMass : 0
  }
  const clamp = (x: number) => Math.min(RAIL_HEAD_MAX, Math.max(0, Number.isFinite(x) ? x : 0))
  const target = session.targetAltitude
  const ap0 = session.level.start ? session.level.start.altitudeKm * 1000 : 0
  const apAlt = sim.elements().apAlt
  let f: number
  switch (stops[j]!.type) {
    case 'liftoff':
    case 'ignition':
      f = 0
      break
    case 'maxq': {
      const q = sim.dynamicPressure()
      const past = s.qMax > 1_000 && q < s.qMax ? (s.qMax - q) / (0.03 * s.qMax) : 0
      f = 0.85 * Math.min(1, sim.altitude / 12_000) + 0.15 * Math.min(1, past)
      break
    }
    case 'booster-sep':
      f = fuelUsed('boosters')
      break
    case 'meco':
      f = session.autopilot.profile === 'vertical' ? apAlt / target : fuelUsed('s1')
      break
    case 'fairing-sep':
      f = sim.altitude / session.autopilot.fairingAltitude
      break
    case 'seco': {
      const mem = session.mem
      if (session.autopilot.profile === 'plan' && mem.plannedDv > 0) {
        // A planned burn: the share of its propellant burned so far (none while coasting to it).
        const id = s.stages.s2.attached ? 's2' : null
        const spec = id ? sim.stageSpec(id) : null
        const m0 = s.burnStartMass.s2
        const planned = spec && m0 > 0 ? m0 * (1 - Math.exp(-mem.plannedDv / (spec.engine.ispVac * G0))) : 0
        f = session.burning && planned > 0 ? (m0 - sim.mass()) / planned : 0
      } else {
        f = (apAlt - ap0) / (target - ap0)
      }
      break
    }
    case 'relight': {
      // The coast to the burn point: the share of the wait behind.
      const left = session.mem.phase === 'wait' && Number.isFinite(session.mem.nextBurnAt) ? session.mem.nextBurnAt - s.t : 0
      f = since + left > 0 ? since / (since + left) : 0
      break
    }
    case 'stage-sep':
      f = 1 - Math.exp(-since / 1.5)
      break
    case 'kick-ignition': {
      // The coast up the transfer orbit: how much of the way to apoapsis is behind.
      const el = sim.elements()
      f = el.e < 1 && Number.isFinite(el.period) ? 1 - el.timeToAp / (el.period / 2) : 0
      break
    }
    case 'kick-burnout':
    case 'retro-burnout':
      f = fuelUsed('kick')
      break
    case 'retro-fire': {
      // The wait for the burn: the share of it behind.
      const left = session.mem.phase === 'wait' && Number.isFinite(session.mem.nextBurnAt) ? session.mem.nextBurnAt - s.t : 0
      f = since + left > 0 ? since / (since + left) : 0
      break
    }
    // Entry, by altitude: down to 120 km, peak heating near 60 km, the drogues at 8 km, the mains at 3 km, the sea.
    case 'entry-interface':
      f = (ap0 - sim.altitude) / (ap0 - 120_000)
      break
    case 'peak-heating':
      f = (120_000 - sim.altitude) / 60_000
      break
    case 'drogue':
      f = (60_000 - sim.altitude) / 52_000
      break
    case 'mains':
      f = (8_000 - sim.altitude) / 5_000
      break
    case 'splashdown':
      f = (3_000 - sim.altitude) / 3_000
      break
    // The booster: the flip before the boostback, the fall from the top of the arc to the entry burn, then down to the landing burn and the pad.
    case 'boostback':
      f = 1 - Math.exp(-since / 8)
      break
    case 'entry-burn': {
      const falling = dot3(s.v, s.r) < 0
      f = falling ? (apAlt - sim.altitude) / (apAlt - BOOSTER.entryAlt) : 0
      break
    }
    case 'landing-burn': {
      const lit = session.autopilot.booster.landingAlt
      f = (BOOSTER.entryAlt - sim.altitude) / (BOOSTER.entryAlt - lit)
      break
    }
    case 'touchdown': {
      const lit = s.booster.landingAlt ?? session.autopilot.booster.landingAlt
      f = lit > 0 ? (lit - sim.altitude) / lit : 0
      break
    }
    // Act V: the rendezvous guidance knows how far its plan has come.
    case 'rcs-on':
    case 'rcs-off':
    case 'first-fix':
    case 'arrival':
    case 'approach':
    case 'contact':
      f = session.rv ? session.rv.railFraction(stops[j]!.type) : 0
      break
    default:
      // No measure of how near the event is: creep at most halfway.
      f = 0.5 * (1 - Math.exp(-since / 60))
  }
  return k < 0 ? clamp(f) * j : k + (j - k) * clamp(f)
}

/** Why warp is capped below the top step, or null when every step is open. */
function warpNote(session: FlightSession, maxWarp: number): string | null {
  if (maxWarp >= MAX_WARP_COAST) return null
  const sim = session.sim
  const simMax = sim.maxWarp()
  if (simMax < MAX_WARP_VACUUM || (sim.capsuleMode() && sim.altitude < ATMOSPHERE_TOP)) return `${simMax}× max in the air`
  if (maxWarp < simMax) {
    return session.nextEvent() - sim.state.t <= 61 ? `${maxWarp}× · event within a minute` : `${maxWarp}× · pass window open`
  }
  if (session.burning || sim.state.ullage) return `${MAX_WARP_VACUUM}× while burning`
  return 'Rails warp needs Pe above the air'
}

function planHud(session: FlightSession): PlanHud | null {
  const ap = session.autopilot
  if (ap.profile !== 'plan' || ap.plan.length === 0) return null
  const mem = session.mem
  const burn = ap.plan[Math.min(mem.burnIndex, ap.plan.length - 1)]!
  const where =
    burn.at.kind === 'apoapsis'
      ? 'at Ap'
      : burn.at.kind === 'periapsis'
        ? 'at Pe'
        : burn.at.kind === 'argLat'
          ? // u = 0° and 180° are the nodes, where the orbit crosses the equator.
            burn.at.u === 0
            ? 'at the ascending node'
            : burn.at.u === Math.PI
              ? 'at the descending node'
              : `at u = ${(burn.at.u / DEG).toFixed(0)}°`
          : burn.at.kind === 'soi'
            ? `inside ${BODIES[burn.at.body].name}'s SOI`
            : `at T+${Math.round(burn.at.t)} s`
  const what = burn.cut.kind === 'aim' ? ' · aim periapsis' : burn.cut.kind === 'lambert' ? ' · Lambert arc' : burn.cut.kind === 'c3' ? ' · to C3' : ''
  const engine = burn.stage === 'kick' ? ' · kick motor' : burn.stage === 'sat' ? ' · probe engine' : session.sim.departure && session.sim.state.stages.kick.attached ? ' · departure stage' : ''
  const at = `${where}${what}${engine}`
  return {
    index: mem.burnIndex,
    total: ap.plan.length,
    nextBurnIn: mem.phase === 'wait' && Number.isFinite(mem.nextBurnAt) ? Math.max(0, mem.nextBurnAt - session.sim.state.t) : null,
    dv: mem.plannedDv,
    at,
  }
}

function slotHud(session: FlightSession, goal: LevelGoal): SlotHud | null {
  if (goal.type !== 'slot') return null
  const now = session.slotNow()
  const sp = slotPhasing(session.level, session.planChoice)
  if (!now || !sp) return null
  return {
    lonDeg: now.lonDeg,
    lonGoalDeg: goal.lonDeg,
    lonTolDeg: goal.lonTolDeg,
    lonErrorDeg: now.lonErrorDeg,
    startErrorDeg: sp.dLonDeg,
    driftDegPerDay: now.driftDegPerDay,
    driftMaxDegDay: goal.driftMaxDegDay,
    revs: sp.revs,
    withinDays: goal.withinDays,
  }
}

function passHud(session: FlightSession, goal: LevelGoal): PassHud | null {
  const pw = session.passWatch
  if (!pw || goal.type !== 'groundtrack') return null
  const omega = session.sim.env.rotationRate
  const p = session.predictedPass()
  return {
    siteName: getSite(goal.site).name,
    windowStart: pw.t1,
    windowEnd: pw.t2,
    localStart: localSolarHour(pw.site, pw.t1, omega, goal.sunRaDeg),
    localEnd: localSolarHour(pw.site, pw.t2, omega, goal.sunRaDeg),
    missLimit: goal.missKm * 1000,
    predicted: p ? { t: p.t, distance: p.distance, side: p.side } : null,
    best: pw.best,
    done: pw.done,
  }
}

function entryHud(session: FlightSession, goal: LevelGoal): EntryHud | null {
  if (goal.type !== 'entry') return null
  const sim = session.sim
  const s = sim.state
  const c = s.capsule
  const r = len3(s.r)
  const v = len3(s.v)
  const gm = session.mem.guidance
  const t = goal.target
  const predicted = t !== undefined && Number.isFinite(gm.downrange) && Number.isFinite(gm.crossrange)
  return {
    gammaDeg: v > 1 ? Math.asin(Math.max(-1, Math.min(1, dot3(s.v, s.r) / (r * v)))) / DEG : 0,
    entryGammaDeg: c.entryGammaDeg,
    mach: c.mach,
    q: c.q,
    g: c.g,
    peakG: c.peakG,
    gMax: goal.gMax,
    canopyG: c.canopyG,
    heatFlux: c.heatFlux,
    peakHeatFlux: c.peakHeatFlux,
    heatLoad: c.heatLoad,
    heatBudget: goal.heatLoadMaxMJ * 1e6,
    bankDeg: c.bank / DEG,
    bankTargetDeg: c.bankTarget / DEG,
    chutes: (['drogue', 'mains'] as const).map((id) => ({
      id,
      name: CHUTES[id].name,
      phase: c.chutes[id].phase,
      windowOpen: sim.altitude < ATMOSPHERE_TOP && chuteWindowOpen(id, c.mach, c.q),
      machMax: CHUTES[id].machMax,
      qMax: CHUTES[id].qMax,
    })),
    splashMax: goal.splashMaxMs,
    splashSpeed: c.splashSpeed,
    inAir: sim.altitude < ATMOSPHERE_TOP,
    splashed: c.splashed,
    target: t
      ? {
          name: t.name,
          radius: t.radiusKm * 1000,
          rangeToGo: session.rangeToTarget() ?? NaN,
          downrange: predicted ? gm.downrange : null,
          crossrange: predicted ? gm.crossrange : null,
          miss: session.splashMiss() ?? (predicted ? Math.hypot(gm.downrange, gm.crossrange) : null),
        }
      : null,
  }
}

function landingHud(session: FlightSession, goal: LevelGoal): LandingHud | null {
  if (goal.type !== 'landing') return null
  const sim = session.sim
  const s = sim.state
  const b = s.booster
  const st = sim.spec.s1
  const up = normalize3(s.r)
  const vr = sim.relativeVelocity()
  const vz = dot3(vr, up)
  const alt = sim.altitude
  const m = sim.mass()
  const gHere = sim.env.mu / dot3(s.r, s.r)
  const isp = ispAt(st.engine.ispSl, st.engine.ispVac, sim.env.atmosphere ? pressureRatio(Math.max(0, alt)) : 0)
  const T = st.mdot * (BOOSTER.engines.landing / st.engineCount) * G0 * isp
  const aNet = T / m - gHere
  const gm = session.mem.booster
  const predicting = gm.prediction && (gm.phase === 'boostback' || gm.phase === 'coast' || gm.phase === 'entry' || gm.phase === 'descent')
  const L = BOOSTER.touchdown
  return {
    phase: gm.phase,
    burn: b.burn,
    engines: b.burn ? b.engines : 0,
    engineCount: st.engineCount,
    legs: b.legs,
    landed: b.landed,
    vz,
    vh: len3(reject3(vr, up)),
    tiltDeg: angle3(sim.axis(), up) / DEG,
    g: b.g,
    peakG: b.peakG,
    peakQ: b.peakQ,
    toPad: Math.acos(Math.min(1, dot3(up, normalize3(sim.padPosition(s.t))))) * R_EARTH,
    predictedMiss: predicting ? missToPad(sim, gm.prediction!).miss : null,
    padRadius: goal.padRadiusM,
    fuel: s.stages.s1.fuel,
    stopHeight: vz < 0 && aNet > 0 ? (vz * vz) / (2 * aNet) : null,
    floorTwr: (BOOSTER.minThrottle * T) / (m * gHere),
    minThrottle: BOOSTER.minThrottle,
    landingAltPlan: session.autopilot.booster.landingAlt,
    landingAlt: b.landingAlt,
    stoppedAlt: b.stoppedAlt,
    burns: {
      boostback: sim.boosterBurnSoFar('boostback'),
      entry: sim.boosterBurnSoFar('entry'),
      landing: sim.boosterBurnSoFar('landing'),
    },
    touchdown: b.touchdown,
    limits: { vertical: L.vertical, horizontal: L.horizontal, tiltDeg: L.tilt / DEG },
  }
}

function predictHud(session: FlightSession, goal: LevelGoal): PredictHud | null {
  const d = session.debris
  if (!d || goal.type !== 'predict') return null
  const p = session.prediction
  const c = p.workingShown || session.result ? d.crossingTime(session.crossRadius) : null
  return {
    name: d.name,
    a: d.a,
    e: d.e,
    rp: d.rp,
    ra: d.ra,
    nu0Deg: d.nu0 / DEG,
    n: d.n,
    period: d.period,
    crossAltitude: goal.crossAltitudeKm * 1000,
    tolerance: goal.toleranceS,
    good: goal.goodS,
    lockedMet: p.lockedMet,
    workingShown: p.workingShown,
    crossingMet: p.crossingMet,
    working: c ? { nuDeg: c.nu / DEG, outbound: c.outbound, E: c.E, M: c.M, M0: d.M0, t: c.t } : null,
  }
}

export function buildHud(session: FlightSession): FlightHud {
  const sim = session.sim
  const s = sim.state
  const el = sim.elements()
  const goal = session.level.goal

  const apsides = goalApsides(session.level)
  const dvLeft = sim.remainingDeltaV().total
  const dvToGoal = session.deltaVToGoal()
  // Spare Δv as a share of the level's Need, the same definition as the Design view (equal on the
  // pad). Dividing by Δv-to-goal instead would blow up near orbit, where little is left to do.
  const margin = Number.isFinite(dvToGoal) && session.needTotal > 0 ? (dvLeft - dvToGoal) / session.needTotal : null

  const stageRow = (id: StageId): StageRow => {
    const spec = sim.stageSpec(id)
    const st = s.stages[id]
    const cap = spec?.fuelMass || 1
    return {
      id,
      present: Boolean(spec),
      status: sim.stageStatus(id),
      fuel: spec ? st.fuel / cap : 0,
      fuelKg: st.fuel,
    }
  }

  // Mission time of each rail stop: the n-th event of its type.
  const metOf = new Map<string, number>()
  const count = new Map<SimEventType, number>()
  for (const ev of s.events) {
    const n = (count.get(ev.type) ?? 0) + 1
    count.set(ev.type, n)
    metOf.set(railKey(ev.type, n), ev.met)
  }

  const history = {} as Record<HistoryKey, number[]>
  for (const k of HISTORY_KEYS) history[k] = session.historySeries(k)

  const ap = session.autopilot
  const maxWarp = session.maxWarp()

  const breakpoints: BreakpointState[] = session.rail.map((b) => ({
    type: b.type,
    label: b.label,
    met: metOf.get(railKey(b.type, b.n)) ?? null,
    na: b.type === 'booster-sep' && !session.spec.boosters,
    skipped: session.skipped.has(railKey(b.type, b.n)),
  }))

  return {
    phase: session.phase(),
    over: session.over,
    paused: session.paused,
    warp: session.warp,
    maxWarp,
    warpNote: warpNote(session, maxWarp),
    met: sim.met,
    t: s.t,

    alt: sim.altitude,
    speed: len3(s.v),
    apAlt: el.apAlt,
    peAlt: el.peAlt,
    e: el.e,
    inclinationDeg: el.inc / DEG,
    argpDeg: el.argp / DEG,
    argLatDeg: el.argLat / DEG,
    raanDeg: el.raan / DEG,
    timeToAp: el.timeToAp,
    q: sim.dynamicPressure(),
    pitchDeg: s.attitude.pitch / DEG,
    yawDeg: noseVertical(s.attitude.pitch) ? null : s.attitude.yaw / DEG,
    rollDeg: s.attitude.roll / DEG,
    headingDeg: noseVertical(s.attitude.pitch) ? null : noseHeadingDeg(sim),
    alphaDeg: s.attitude.alpha / DEG,
    qAlpha: sim.qAlpha() / DEG,
    qAlphaLimit: Q_ALPHA_LIMIT / DEG,
    ullage: s.ullage,
    tanks: tankHud(sim),
    throttle: s.throttle,
    sas: s.sas,
    mass: sim.mass(),
    twr: thrustToWeight(sim, session.level.start !== undefined || session.level.voyage !== undefined || session.field !== null),

    dvLeft,
    dvToGoal,
    margin,
    secondStarLabel: session.level.secondStar?.label ?? null,
    startsInOrbit: session.level.start !== undefined || session.level.voyage !== undefined || session.field !== null,

    losses: { ...s.losses },
    lossTotal: totalLosses(s.losses),
    lossLimit: goal.type === 'orbit' && goal.lossMaxKmS !== undefined ? goal.lossMaxKmS * 1000 : null,
    lossAllowance: session.level.lossAllowanceKmS * 1000,

    target: {
      type: goal.type,
      altitude: session.targetAltitude,
      apoapsis: apsides.ap,
      periapsis: apsides.pe,
      tolerance: goal.type === 'orbit' ? goal.altitudeToleranceKm * 1000 : 0,
      inclinationDeg: goal.type === 'orbit' && goal.inclinationDeg !== undefined ? goal.inclinationDeg : null,
      inclinationTolerance: (goal.type === 'orbit' && goal.inclinationToleranceDeg) || DEFAULT_INCLINATION_TOLERANCE,
      eMax: goal.type === 'orbit' ? (goal.eccentricityMax ?? null) : goal.type === 'slot' ? goal.eMax : null,
      maxBurns: goal.type === 'orbit' || goal.type === 'slot' ? (goal.maxBurns ?? null) : null,
      argpDeg: goal.type === 'orbit' ? (goal.argPeriapsisDeg ?? null) : null,
      argpTolerance: (goal.type === 'orbit' && goal.argPeriapsisToleranceDeg) || 5,
    },
    plan: planHud(session),
    pass: passHud(session, goal),
    slot: slotHud(session, goal),
    predict: predictHud(session, goal),
    entry: entryHud(session, goal),
    landing: landingHud(session, goal),
    rendezvous: session.rv ? session.rv.hud() : null,
    voyage: voyageHud(session),
    ext: extHud(session),
    lander: session.lander ? landerHud(session.lander) : null,
    // A lander's thrust-to-weight is against the local gravity of its body.
    ...(session.lander && { twr: session.lander.hoverThrottle() > 0 ? 1 / session.lander.hoverThrottle() : 0 }),
    field: session.field ? session.field.hud() : null,
    burns: session.burns,
    goal: s.landed ? null : session.checkGoal(),
    ...subPoint(s.r, sim.env.rotationRate * s.t),
    site: session.site,
    need: session.needTotal,
    dvSpent: s.dvSpent,

    payload: {
      name: session.spec.payloadName,
      status: s.payloadDeployed ? 'deployed' : s.fairingAttached ? 'stowed' : 'exposed',
    },
    stages: { boosters: stageRow('boosters'), s1: stageRow('s1'), s2: stageRow('s2'), kick: stageRow('kick'), sat: stageRow('sat') },
    burning: session.burning,
    ignited: session.anyIgnited,
    nextStage: session.nextStage(),

    autopilot: {
      profile: ap.profile,
      gravityTurn: ap.gravityTurn,
      autoStage: ap.autoStage,
      circularize: ap.circularize,
      flying: session.autopilotFlying,
      anyOn: ap.gravityTurn || ap.autoStage || ap.circularize,
    },
    manualTakeovers: session.manualTakeovers,

    breakpoints,
    railProgress: railProgress(session, breakpoints),
    breakpointsOn: session.breakpointsOn,
    breakpoint: session.breakpoint,
    explainOpen: session.explainOpen,
    result: session.result,
    debriefDue: session.debriefDue(),
    history,
    qMax: s.qMax,
  }
}
