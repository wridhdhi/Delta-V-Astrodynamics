/**
 * One flight: the sim, its fixed-step clock, time warp, the autopilot and the
 * logs the HUD draws (sparkline history, flown path). Pure TypeScript: the
 * React layer drives tick() once per rendered frame and reads state out.
 */
import {
  autopilotFlying,
  autopilotStep,
  createAutopilotMemory,
  DEFAULT_AUTOPILOT,
  engageGravityTurn,
  releaseAutopilot,
  type AutopilotMemory,
  type AutopilotSettings,
  type PlannedBurn,
} from '@/sim/autopilot'
import { FixedStepClock } from '@/sim/clock'
import { ATMOSPHERE_TOP, DEG, G0, MAX_WARP_VACUUM, R_EARTH } from '@/sim/constants'
import { biElliptic, circularSpeed, elementsFromState, hohmann, propagateKepler, visViva, type OrbitElements } from '@/sim/orbit'
import { NO_INPUT, Simulation, type PilotInput, type SimEvent, type SimEventType } from '@/sim/simulation'
import { dot3, len3, vec3, type Vec3 } from '@/sim/vec3'
import { buildVehicle, STAGE_IDS, type VehicleConfig, type VehicleSpec } from '@/sim/vehicle'
import { Debris as DebrisOrbit } from './debris'
import { deltaVToGoal, hopDeltaVToGoal, transferToCircularDv, transferToEllipseDv } from './flightMath'
import { DAY, driftDegPerDay, geostationaryRadius, longitudeDeg, lonDiffDeg, phasingPlan } from './slot'
import { closestPass, groundDistance, signedMiss, type GroundPoint, type Pass } from './groundTrack'
import { keplerCard, type KeplerCard, type KeplerContext } from './kepler'
import { padMissM, stagingSnapshot } from './landingPlan'
import { RendezvousFlight, rendezvousStart, type RendezvousFlown } from './rendezvous'
import { bodyState, type BodyId } from '@/sim/bodies'
import { extFlightsFor, extGoalCheck } from './extFlight'
import { heavyInclinationDeg, type HeavyFlight, type HeavyFlown } from './heavy'
import { strangeFlightFor, strangeSimOptions, type StrangeFlight, type StrangeFlown } from './strange'
import type { RealFlown, RealOrbitFlight } from './realOrbits'
import { isLanderGoal, LanderFlight, type LanderFlown } from './lander'
import { fieldSetup, type FieldFlight, type FieldFlown } from './fieldFlight'
import { checkVoyageGoal, createVoyageWatch, isVoyageGoal, voyageSetup, voyageVerdict, watchVoyage, type VoyageGoal, type VoyageNumbers, type VoyageSetup, type VoyageWatch } from './voyage'
import {
  flyableInclinationDeg,
  goalAltitude,
  goalApsides,
  goalInclinationDeg,
  groundTrackPlan,
  landingAltOf,
  levelConfig,
  levelNeed,
  PHASING_BURN_AT,
  planeChangeDeg,
  resolveSite,
  retroAtOf,
  siteGround,
  slotPhasing,
  startState,
  transferRoute,
  type FlightPlanChoice,
  type LaunchSite,
  type LevelMeta,
} from './levels'
import {
  angleDiffDeg,
  checkGoal,
  checkPrecision,
  DEFAULT_INCLINATION_TOLERANCE,
  ORBIT_MIN_PE,
  planeChangeDv,
  starsFor,
  type FailReason,
  type GoalCheck,
  type PrecisionResult,
  type StarResult,
} from './mission'

export { ORBIT_MIN_PE }

export type FlightPhase = 'prelaunch' | 'burning' | 'coasting' | 'orbit' | 'aborted' | 'crashed'

/**
 * Time-warp settings offered in the dock. The sim caps them: 2× in the air,
 * 20× in vacuum, and up to 10,000× coasting with the engines off on an orbit
 * clear of the air. Above 100× the vehicle moves on rails (Kepler's equation
 * per frame).
 */
/** Act VIII adds 10M× (J₂ rails) and 315,576,000× (10 years a second, the decades warp of a drag decay). */
export const WARP_STEPS = [1, 2, 10, 20, 100, 1000, 10_000, 100_000, 1_000_000, 10_000_000, 315_576_000] as const
/** Above this warp the session coasts on rails instead of stepping the integrator. */
const RAILS_ABOVE = 100
/** Warp is brought down this long before a planned burn or a watched event, sim s. */
const STOP_LEAD = 60

/** Mission time of the first burn of a planned Hohmann transfer, s. */
export const HOHMANN_BURN_AT = 180
/** Slot levels: the first phasing burn is centred here (mission s): room for a quarter-hour burn on 88 N. */
export const SLOT_BURN_AT = 900

/** The debrief waits this long (sim s) after the result, so the player sees what happened. */
export const DEBRIEF_DELAY = 3
/** After an abort the debrief waits for the impact, but not longer than this (sim s). */
const ABORT_DEBRIEF_MAX = 40
/** Δv below this counts as none left, m/s. */
const DV_EMPTY = 1
/** Entry: below this the capsule is in the air for good (back above the air after it: a skip-out), m. */
const SKIP_DIP = 100_000
/** Entry: a retro burn that leaves perigee above this never brings the capsule down, m. */
const NO_ENTRY_PE = 100_000

/** A stop on the breakpoint rail: the n-th event of its type (1-based). */
export interface RailStop {
  type: SimEventType
  label: string
  n: number
}

/** Key of a rail stop in the seen / skipped sets: the type itself for the first occurrence. */
export function railKey(type: SimEventType, n: number): string {
  return n === 1 ? type : `${type}#${n}`
}

/** A breakpoint the flight is paused at. */
export interface ActiveBreakpoint {
  type: SimEventType
  /** Which occurrence of the type (1-based). */
  n: number
  /** 1-based position on the rail, and the rail length. */
  index: number
  total: number
  card: KeplerCard
}

export interface FlightResult {
  outcome: 'success' | 'fail'
  reason: FailReason | null
  /** Sim time of the result. */
  t: number
  met: number
  goal: GoalCheck | null
  /** Final numbers. */
  apAlt: number
  peAlt: number
  e: number
  inclinationDeg: number
  dvLeft: number
  /** (Δv left − Δv to goal) / Need. */
  margin: number
  losses: { gravity: number; drag: number; steering: number }
  breakpointsSeen: number
  breakpointsSkipped: number
  /** Engine burns started in the flight. */
  burns: number
  /** Argument of periapsis at the end, deg. */
  argpDeg: number
  /** Ground track: the closest pass in the window, m, and when (sim s); null when none. */
  passMiss: number | null
  passT: number | null
  /** Prediction: locked time and the crossing seen, mission s; error = crossing − prediction. */
  prediction: { lockedMet: number; crossingMet: number; error: number; workingShown: boolean } | null
  /** The level's ★★★ precision bonus on the final numbers. */
  precision: PrecisionResult
  /** The level's own ★★ test, when it replaces the Δv margin. */
  second: PrecisionResult | null
  /** Transfer levels: the route flown (turn-around radius, m), its ideal Δv and the Δv spent, m/s. */
  route: { rb: number; ideal: number; dvSpent: number; hohmann: number } | null
  /** Slot levels: the final longitude (deg E), its error (signed, deg) and drift (deg/day); the revolutions planned and the ideal pair against Δv spent, m/s. */
  slot: { lonDeg: number; lonErrorDeg: number; driftDegPerDay: number; revs: number; ideal: number; dvSpent: number } | null
  /** Entry levels: the capsule's numbers (see EntryFlown). */
  entry: EntryFlown | null
  /** Landing levels: the booster's way home (see LandingFlown). */
  landing: LandingFlown | null
  /** Rendezvous levels (Act V): the meeting as flown (see RendezvousFlown). */
  rendezvous: RendezvousFlown | null
  /** Voyage levels: the flight between bodies as flown (see VoyageFlown). */
  voyage: VoyageFlown | null
  /** Act VIII: the real orbit as flown, measured on mean elements (see RealFlown). */
  real?: RealFlown | null
  /** 10.1: the climb out of Gravis (see HeavyFlown). */
  heavy?: HeavyFlown | null
  /** Act XI: the flight on a strange world (see StrangeFlown). */
  strange?: StrangeFlown | null
  /** Lander levels (Act VII): the descent, entry or ascent as flown (see LanderFlown). */
  lander: LanderFlown | null
  /** Acts IX–X: a flight in a three-body or n-body field (see fieldFlight.ts). */
  field?: FieldFlown | null
  stars: StarResult
}

/** A voyage as flown (Act VI). SI; mission times in s. */
export interface VoyageFlown {
  /** Each burn of the departure stage and the probe's engine, as it ended: Δv by the rocket equation on its masses. */
  burns: { stage: string; met: number; dv: number }[]
  dvSpent: number
  /** C3 after the departure burn, m²/s² (null: none from Earth), and the porkchop's least. */
  departureC3: number | null
  c3Min: number | null
  /** Into the target's SOI, and the excess speed then. */
  soiMet: number | null
  vInfIn: number | null
  /** Lowest altitude above the target and when. */
  periapsisAlt: number | null
  periapsisMet: number | null
  /** Out of the target's SOI: the orbit about the Sun, AU. */
  after: { perihelionAu: number; aphelionAu: number } | null
  /** What the planner quoted. */
  planned: VoyageNumbers
}

/** Stage 1's way home as flown: its burns, the landing burn, and the touchdown. */
export interface LandingFlown {
  /** Δv (m/s) and propellant (kg) of each burn. */
  boostback: { dv: number; fuel: number }
  entry: { dv: number; fuel: number }
  landing: { dv: number; fuel: number }
  /** Altitude the landing burn lit at, m (null: never lit); where it stopped short above the ground, m. */
  landingAlt: number | null
  stoppedAlt: number | null
  /** At the ground: vertical and sideways speed, m/s, tilt, deg (null: not down). */
  touchdown: { vertical: number; horizontal: number; tiltDeg: number } | null
  /** Standing on its legs. */
  landed: boolean
  /** Touchdown point to the pad's centre, m (null: not down). */
  miss: number | null
  /** Propellant left, kg; peak sensed g; peak dynamic pressure, Pa. */
  fuelLeft: number
  peakG: number
  peakQ: number
}

/** The capsule's entry as flown: loads, heating and where it came down. */
export interface EntryFlown {
  /** Retro Δv delivered, m/s (0 if never fired). */
  retroDv: number
  /** At 120 km going down: flight-path angle, deg, and speed, m/s. */
  entryGammaDeg: number | null
  entrySpeed: number | null
  /** Peak sensed deceleration before the canopies and under them, g. */
  peakG: number
  canopyG: number
  /** Peak stagnation heat flux, W/m²; heat load, J/m², and as a share of the shield budget, %. */
  peakHeatFlux: number
  heatLoad: number
  heatLoadPct: number
  /** Speed at splashdown, m/s (null: not down, or lost). */
  splashMs: number | null
  /** Splash point to the target, m (null: no target, or not down). */
  miss: number | null
  /** Canopies torn. */
  torn: ('drogue' | 'mains')[]
}

/** A level's entry target as a ground point (null: none). */
export function entryTargetOf(level: LevelMeta): GroundPoint | null {
  const g = level.goal
  return g.type === 'entry' && g.target ? { latitudeDeg: g.target.latDeg, longitudeDeg: g.target.lonDeg } : null
}

/** Ground-track watch: the closest approach to the site seen inside the window. */
export interface PassWatch {
  site: GroundPoint
  /** Window, sim s. */
  t1: number
  t2: number
  best: number | null
  bestT: number | null
  /** The closest approach is behind (the distance has opened up again, or the window closed). */
  done: boolean
}

/** Prediction level: the locked answer (mission s) and whether the worked steps were opened. */
export interface PredictionState {
  lockedMet: number | null
  workingShown: boolean
  /** Mission time the debris crossed the altitude, once seen. */
  crossingMet: number | null
}

/** The breakpoint rail, in flight order. */
export const BREAKPOINTS: RailStop[] = [
  { type: 'liftoff', label: 'Liftoff', n: 1 },
  { type: 'maxq', label: 'Max-Q', n: 1 },
  { type: 'booster-sep', label: 'Booster sep', n: 1 },
  { type: 'meco', label: 'MECO', n: 1 },
  { type: 'stage-sep', label: 'Stage sep', n: 1 },
  { type: 'fairing-sep', label: 'Fairing', n: 1 },
  { type: 'seco', label: 'SECO', n: 1 },
  { type: 'payload-sep', label: 'Payload sep', n: 1 },
]

/** Labels for every event a level's rail may use. */
export const RAIL_LABELS: Partial<Record<SimEventType, string>> = {
  ignition: 'Ignition',
  ...Object.fromEntries(BREAKPOINTS.map((b) => [b.type, b.label])),
  relight: 'Relight',
  'kick-ignition': 'Kick motor',
  'kick-burnout': 'Burnout',
  'retro-fire': 'Retro fire',
  'retro-burnout': 'Retro out',
  'retro-sep': 'Pack sep',
  'entry-interface': 'Entry 120 km',
  'peak-heating': 'Peak heat',
  drogue: 'Drogues',
  mains: 'Mains',
  splashdown: 'Splashdown',
  boostback: 'Boostback',
  'entry-burn': 'Entry burn',
  'landing-burn': 'Landing burn',
  touchdown: 'Touchdown',
  'rcs-on': 'RCS burn',
  'rcs-off': 'RCS cut',
  'first-fix': 'First fix',
  arrival: 'Arrival',
  approach: 'Approach',
  contact: 'Contact',
  'soi-enter': 'SOI in',
  'soi-exit': 'SOI out',
  periapsis: 'Periapsis',
  'departure-ignition': 'Burn',
  'departure-cutoff': 'Cut-off',
  'thrusters-on': 'Thrust on',
  'thrusters-off': 'Thrust off',
  parachute: 'Parachute',
  'shield-sep': 'Shield off',
  'backshell-sep': 'Backshell sep',
  'descent-engine': 'Engine on',
  insertion: 'Insertion',
  ullage: 'Ullage',
  starve: 'Starved',
}

/** A level's rail from its event list: a repeated type becomes its 2nd, 3rd … occurrence ("SECO 2"). */
export function railFor(types: readonly SimEventType[]): RailStop[] {
  const count = new Map<SimEventType, number>()
  return types.map((type) => {
    const n = (count.get(type) ?? 0) + 1
    count.set(type, n)
    const base = RAIL_LABELS[type] ?? type
    const repeats = types.filter((t) => t === type).length > 1
    return { type, n, label: repeats ? `${base} ${n}` : base }
  })
}

/** Sparkline channels. */
export const HISTORY_KEYS = ['alt', 'speed', 'ap', 'pe', 'q', 'pitch', 'e', 'inc', 'qa'] as const
export type HistoryKey = (typeof HISTORY_KEYS)[number]

const HISTORY_PERIOD = 0.5 // s of sim time between samples
const HISTORY_LEN = 120 // 60 s

/** Flown-path sampling: add a point after this much turn, climb or time. */
const PATH_ANGLE = 0.2 * DEG
const PATH_DR = 500 // m
const PATH_DT = 5 // s
const PATH_CAP = 8192

/** Ring buffer of the last 60 s of a few read-outs, for the sparklines. */
class History {
  private readonly data = new Map<HistoryKey, Float64Array>()
  private head = 0
  private count = 0

  constructor() {
    for (const k of HISTORY_KEYS) this.data.set(k, new Float64Array(HISTORY_LEN))
  }

  push(values: Record<HistoryKey, number>) {
    for (const k of HISTORY_KEYS) this.data.get(k)![this.head] = values[k]
    this.head = (this.head + 1) % HISTORY_LEN
    this.count = Math.min(HISTORY_LEN, this.count + 1)
  }

  /** Oldest first. */
  series(key: HistoryKey): number[] {
    const arr = this.data.get(key)!
    const out: number[] = new Array(this.count)
    const start = (this.head - this.count + HISTORY_LEN) % HISTORY_LEN
    for (let i = 0; i < this.count; i++) out[i] = arr[(start + i) % HISTORY_LEN]!
    return out
  }
}

/**
 * Inertial points of the flown path (x, y, z triples) and their sim times,
 * thinned when full. The times let the view draw the path relative to the
 * turning Earth (so it rises from the pad).
 */
export class FlownPath {
  points = new Float64Array(PATH_CAP * 3)
  times = new Float64Array(PATH_CAP)
  count = 0
  private lastT = -Infinity

  add(r: Readonly<Vec3>, t: number, force = false) {
    const [x, y, z] = r
    if (this.count > 0 && !force) {
      const o = 3 * this.count - 3
      const px = this.points[o]!, py = this.points[o + 1]!, pz = this.points[o + 2]!
      const cx = py * z - pz * y, cy = pz * x - px * z, cz = px * y - py * x
      const turn = Math.abs(Math.atan2(Math.hypot(cx, cy, cz), px * x + py * y + pz * z))
      const dr = Math.abs(Math.hypot(x, y, z) - Math.hypot(px, py, pz))
      if (turn < PATH_ANGLE && dr < PATH_DR && t - this.lastT < PATH_DT) return
    }
    if (this.count >= PATH_CAP) this.thin()
    const o = 3 * this.count
    this.points[o] = x
    this.points[o + 1] = y
    this.points[o + 2] = z
    this.times[this.count] = t
    this.count++
    this.lastT = t
  }

  /**
   * Patched conics: re-express the points recorded before a switch of
   * central body (time < t) about the new body, each at its own time.
   */
  reframe(from: BodyId, to: BodyId, epoch: number, t: number) {
    for (let i = 0; i < this.count; i++) {
      const ti = this.times[i]!
      if (ti >= t) continue
      const s = bodyState(from, to, epoch + ti).r
      this.points[3 * i] = this.points[3 * i]! + s[0]
      this.points[3 * i + 1] = this.points[3 * i + 1]! + s[1]
      this.points[3 * i + 2] = this.points[3 * i + 2]! + s[2]
    }
  }

  /** Drop every other point (keeps the first and the last). */
  private thin() {
    let j = 0
    for (let i = 0; i < this.count; i += 2) {
      this.points[3 * j] = this.points[3 * i]!
      this.points[3 * j + 1] = this.points[3 * i + 1]!
      this.points[3 * j + 2] = this.points[3 * i + 2]!
      this.times[j] = this.times[i]!
      j++
    }
    this.count = j
  }
}

export interface FlightSessionOptions {
  /** Autopilot switches at the start. Mockup default: gravity turn and auto-stage on. */
  autopilot?: Partial<AutopilotSettings>
  /** Pause at breakpoints (K). Default on. */
  breakpoints?: boolean
  /** Launch site id; ignored unless the level offers it (default: the level's first site). */
  siteId?: string | null
  /** Flight-plan choices from the Design view (bi-elliptic turn-around). */
  plan?: FlightPlanChoice
}

let nextSessionId = 1

/** Gravity + drag + steering, m/s. */
export function totalLosses(l: { gravity: number; drag: number; steering: number }): number {
  return l.gravity + l.drag + l.steering
}

export class FlightSession {
  /** Unique per flight (React keys, cache resets). */
  readonly id = nextSessionId++
  readonly config: VehicleConfig
  readonly spec: VehicleSpec
  readonly level: LevelMeta
  readonly site: LaunchSite
  readonly sim: Simulation
  /** Level goal altitude, m. */
  readonly targetAltitude: number
  /** Inclination the goal asks for, deg, or null when any will do. */
  readonly goalInclination: number | null
  /** Level Need from this site, m/s. */
  readonly needTotal: number
  /** This level's breakpoint rail, in flight order. */
  readonly rail: RailStop[]
  /** The player's flight-plan choices. */
  readonly planChoice: FlightPlanChoice
  /** Largest apoapsis radius seen, m (the turn-around radius actually flown). */
  maxRa = 0
  readonly autopilot: AutopilotSettings
  readonly mem: AutopilotMemory = createAutopilotMemory()
  readonly clock = new FixedStepClock()
  readonly path = new FlownPath()
  private readonly history = new History()
  private nextSample = 0

  warp: number = 1
  paused = false
  /** Bumped when the autopilot hands control back after manual input. */
  manualTakeovers = 0

  /** Breakpoints (K): pause at each rail event and show its KEPLER card. */
  breakpointsOn: boolean
  breakpoint: ActiveBreakpoint | null = null
  /** Rail stops (railKey) that happened while breakpoints were off, and those shown. */
  readonly skipped = new Set<string>()
  readonly seen = new Set<string>()
  /** H on the card. */
  explainOpen = false
  private eventsDone = 0

  result: FlightResult | null = null
  /** Engine burns started (a cut and a relight count as two). */
  burns = 0
  private wasBurning = false
  /** Liftoff position (inertial), for the camera's orbit framing. */
  readonly liftoffR: Vec3 = vec3()
  /** Ground-track level: the pass watch. */
  readonly passWatch: PassWatch | null = null
  /** Prediction level: the debris, the altitude it crosses (radius, m) and the answer. */
  readonly debris: DebrisOrbit | null = null
  readonly crossRadius: number = 0
  readonly prediction: PredictionState = { lockedMet: null, workingShown: false, crossingMet: null }
  /** Rendezvous level (Act V): the target and the guidance that meets it. */
  readonly rv: RendezvousFlight | null = null
  /** Act VI: the voyage as planned for the player's choices, and what the flight has done so far. */
  readonly voyage: VoyageSetup | null = null
  readonly voyageWatch: VoyageWatch | null = null
  /** Act VIII: J₂ / drag flight (burns, watch, verdict); 10.1: the heavy-world ascent. */
  readonly real: RealOrbitFlight | null = null
  readonly heavy: HeavyFlight | null = null
  /** Act XI: the flight computer of a strange world (strange.ts). */
  readonly strange: StrangeFlight | null = null
  /** Act VII: the lander's flight computer and what it has flown. */
  readonly lander: LanderFlight | null = null
  /** Acts IX–X: the flight's own guidance in a three-body or n-body field. */
  readonly field: FieldFlight | null = null

  constructor(config: VehicleConfig, level: LevelMeta, opts: FlightSessionOptions = {}) {
    // The level decides what flies: Stage 2's residual load, the hardware on top.
    this.config = levelConfig(config, level)
    this.level = level
    this.site = resolveSite(level, opts.siteId)
    this.spec = buildVehicle(this.config)
    this.targetAltitude = goalAltitude(level)
    this.goalInclination = level.goal.type === 'orbit' ? goalInclinationDeg(level, this.site) : null
    // Aim for what a direct ascent from this site can reach (a pad above the goal inclination flies due east).
    // 45: a launch to the west aims at 180° (the sim's reference heading points west from the pad).
    const inclination = heavyInclinationDeg(level, opts.plan) ?? flyableInclinationDeg(level, this.site)
    const lap = level.autopilot ?? {}
    const aimAltitude = lap.targetAltitudeKm !== undefined ? lap.targetAltitudeKm * 1000 : this.targetAltitude
    // Act VI: a voyage starts about its own body, on patched conics from its epoch.
    const voyage = level.voyage ? voyageSetup(level.id, level.voyage, opts.plan) : null
    this.voyage = voyage
    this.voyageWatch = voyage ? createVoyageWatch() : null
    // Acts IX–X: a three-body or n-body field level starts from its own planned state.
    const field = fieldSetup(level, opts.plan, this.config)
    this.sim = new Simulation(this.spec, {
      inclinationDeg: inclination,
      padLatitudeDeg: this.site.latitudeDeg,
      targetAltitude: aimAltitude,
      ...(voyage && { body: voyage.body, patched: voyage.patched }),
      ...(level.body && { body: level.body }),
      ...(level.lander && { body: level.lander.body, padLatitudeDeg: 0 }),
      ...field?.sim,
      ...(level.fluid && { fluid: level.fluid }),
      ...strangeSimOptions(level),
    })
    this.planChoice = { ...opts.plan }
    this.needTotal = levelNeed(level, this.site, this.planChoice).total
    this.rail = level.breakpoints ? railFor(level.breakpoints) : BREAKPOINTS
    this.autopilot = {
      ...DEFAULT_AUTOPILOT,
      circularize: false,
      profile: lap.profile ?? 'gravity-turn',
      ...(lap.gravityTurn !== undefined && { gravityTurn: lap.gravityTurn }),
      ...(lap.autoStage !== undefined && { autoStage: lap.autoStage }),
      ...(lap.circularize !== undefined && { circularize: lap.circularize }),
      targetAltitude: aimAltitude,
      targetInclination: inclination * DEG,
      entry: { mode: lap.entry ?? 'lift-up', target: entryTargetOf(level) },
      booster: { landingAlt: landingAltOf(level, opts.plan) ?? DEFAULT_AUTOPILOT.booster.landingAlt },
      ...opts.autopilot,
    }
    this.breakpointsOn = opts.breakpoints ?? true
    if (field) {
      this.sim.startInOrbit(field.r, field.v, field.keep)
      this.liftoffR[0] = field.r[0]
      this.liftoffR[1] = field.r[1]
      this.liftoffR[2] = field.r[2]
    } else if (voyage) {
      // In a parking orbit on the departure stage, or a probe already on its way.
      this.sim.startInOrbit(voyage.r, voyage.v, voyage.keep)
      this.liftoffR[0] = voyage.r[0]
      this.liftoffR[1] = voyage.r[1]
      this.liftoffR[2] = voyage.r[2]
    } else if (level.start) {
      // Parking orbit: circular, the vehicle at its ascending node.
      const { r, v } = level.rendezvous ? rendezvousStart(level, this.sim.env.mu).chaser : startState(level.start, this.sim.env.mu)
      this.sim.startInOrbit(r, v, level.start.satelliteOnly === true ? 'none' : level.hardware?.includes('capsule') ? 'kick' : 'stage2')
      this.liftoffR[0] = r[0]
      this.liftoffR[1] = r[1]
      this.liftoffR[2] = r[2]
    } else if (level.staging) {
      // Stage 1 separation after an ascent flown from the pad: the booster's way home starts here.
      const snap = stagingSnapshot(level, this.site)
      this.sim.restore(snap.state)
      for (const p of snap.path) this.path.add(p.r, p.t)
      this.sim.padPosition(this.sim.state.liftoffT ?? 0, this.liftoffR)
    } else {
      this.sim.padPosition(0, this.liftoffR)
    }
    if (level.rendezvous && level.start) this.rv = new RendezvousFlight(level, this.sim, this.planChoice)
    const ext = extFlightsFor(level, this.sim, this.planChoice, this.config)
    this.real = ext.real
    this.heavy = ext.heavy
    if (this.real) for (let i = 0; i < 3; i++) this.liftoffR[i] = this.sim.state.r[i]!
    this.strange = strangeFlightFor(level, this.sim, this.planChoice, this.config)
    if (this.strange?.startsInOrbit) for (let i = 0; i < 3; i++) this.liftoffR[i] = this.sim.state.r[i]!
    if (level.lander && isLanderGoal(level.goal)) {
      // Act VII: in orbit, at the top of the air or on the surface (the lander sets its own start).
      this.lander = new LanderFlight(level.lander, level.goal, this.sim, this.planChoice)
      this.liftoffR[0] = this.sim.state.r[0]
      this.liftoffR[1] = this.sim.state.r[1]
      this.liftoffR[2] = this.sim.state.r[2]
    }
    if (field) this.field = field.create(this.sim)
    if (this.autopilot.profile === 'plan' && !opts.autopilot?.plan) {
      this.autopilot.plan = voyage ? structuredClone(voyage.plan) : field ? [] : planFor(level, this.sim.env.mu, this.planChoice)
    }
    const g = level.goal
    if (g.type === 'groundtrack') {
      this.passWatch = { site: siteGround(g.site), t1: g.windowStartMin * 60, t2: g.windowEndMin * 60, best: null, bestT: null, done: false }
    }
    if (g.type === 'predict') {
      this.debris = new DebrisOrbit(g.debris, this.sim.env.mu)
      this.crossRadius = R_EARTH + g.crossAltitudeKm * 1000
    }
  }

  // -------------------------------------------------------------------------
  // Loop
  // -------------------------------------------------------------------------

  /** Advance by one rendered frame. Returns the number of fixed steps run. */
  tick(frameSeconds: number, input: PilotInput = NO_INPUT): number {
    if (this.paused || this.breakpoint || this.awaitingPrediction) return 0
    this.warp = Math.min(this.warp, this.maxWarp())
    // On the capsule in the air the roll keys bank the lift: the pilot takes the bank from the autopilot.
    const banking = input.roll !== 0 && this.sim.capsuleMode() && this.sim.altitude < ATMOSPHERE_TOP
    if (input.pitch !== 0 || input.yaw !== 0 || banking) this.takeControl()
    // On rails nothing can push the vehicle: an RCS input drops warp back to stepped flight.
    const tr = input.translate
    const rcs = input.pitch !== 0 || input.yaw !== 0 || input.roll !== 0 || (this.rv !== null && tr !== undefined && (tr[0] !== 0 || tr[1] !== 0 || tr[2] !== 0))
    if (rcs && this.warp > RAILS_ABOVE) this.warp = MAX_WARP_VACUUM
    if (this.warp > RAILS_ABOVE) return this.coastFrame(Math.min(Math.max(frameSeconds, 0), this.clock.maxFrame) * this.warp)
    return this.clock.advance(frameSeconds, this.warp, (dt) => {
      autopilotStep(this.sim, this.autopilot, this.mem)
      this.rv?.beforeStep(dt, input)
      this.ext?.beforeStep()
      this.lander?.beforeStep(dt)
      this.field?.beforeStep(dt, input)
      this.sim.step(dt, input)
      this.rv?.afterStep()
      this.ext?.afterStep()
      this.lander?.afterStep()
      this.field?.afterStep()
      this.record()
      this.scanEvents()
      this.judge()
      return this.breakpoint === null
    })
  }

  /**
   * Warp allowed now: the sim's limit; at most 100× (stepped, finely watched)
   * inside a pass window; and 10× once the next event is under a minute away.
   */
  maxWarp(): number {
    let w = this.sim.maxWarp()
    // Rendezvous: stepped (guidance and sensor every step) close in, during burns too.
    if (this.rv) w = this.rv.maxWarp(w)
    if (this.ext) w = this.ext.maxWarp(w)
    if (this.lander) w = this.lander.maxWarp(w)
    if (this.field) w = this.field.maxWarp(w)
    const t = this.sim.state.t
    const pw = this.passWatch
    if (pw && !pw.done && t >= pw.t1 - 1 && t <= pw.t2) w = Math.min(w, RAILS_ABOVE)
    if (this.nextEvent() - t <= STOP_LEAD + 0.5) w = Math.min(w, MAX_WARP_VACUUM)
    return w
  }

  /** The clock waits until a prediction level has its answer locked. */
  get awaitingPrediction(): boolean {
    return this.debris !== null && this.prediction.lockedMet === null && !this.result
  }

  /**
   * Sim time of the next event warp must come down for: the next planned
   * burn, the opening of a pass window, the debris crossing. Infinity when
   * nothing is due.
   */
  nextEvent(): number {
    const t = this.sim.state.t
    let at = Infinity
    if (this.autopilotFlying && this.mem.phase === 'wait') at = Math.min(at, this.mem.nextBurnAt)
    if (this.rv) at = Math.min(at, this.rv.nextEvent())
    if (this.ext) at = Math.min(at, this.ext.nextEvent())
    if (this.lander) at = Math.min(at, this.lander.nextEvent())
    if (this.field) at = Math.min(at, this.field.nextEvent())
    const pw = this.passWatch
    if (pw && t < pw.t1) at = Math.min(at, pw.t1)
    if (this.debris && this.prediction.crossingMet === null) {
      const lift = this.sim.state.liftoffT ?? 0
      at = Math.min(at, lift + this.debris.crossingTime(this.crossRadius).t)
    }
    // A capsule coming down: the top of the air.
    if (this.sim.capsuleMode()) {
      const air = this.sim.timeToAir()
      if (air > 0 && Number.isFinite(air)) at = Math.min(at, t + air)
    }
    return at
  }

  /** Where a rails coast stops: a minute before the next event (warp then drops to 10×). */
  nextStop(): number {
    const stop = this.nextEvent() - STOP_LEAD
    return stop > this.sim.state.t ? stop : Infinity
  }

  /**
   * One frame at high warp, on rails: move the whole span along the orbit by
   * Kepler's equation, stopping short at the next planned stop (warp then
   * drops to 10× so the burn or the pass plays out step by step).
   */
  private coastFrame(span: number): number {
    // The autopilot looks once per frame: it schedules the next planned burn (or lights it, which ends the coast).
    autopilotStep(this.sim, this.autopilot, this.mem)
    const t = this.sim.state.t
    // A voyage burn fell due on this look (a correction on entering a sphere of influence): stepped flight takes it.
    if (this.voyage && this.nextEvent() - t <= STOP_LEAD + 0.5) {
      this.warp = MAX_WARP_VACUUM
      this.clock.reset()
      return 0
    }
    const stop = this.nextStop()
    let dt = span
    let stopped = false
    if (stop - t < dt) {
      dt = stop - t
      stopped = true
    }
    if (dt > 0 && !this.sim.coastOnRails(dt)) {
      this.warp = MAX_WARP_VACUUM
      return 0
    }
    // A three-body coast may stop short on its step budget (sim/threeBodyCoast.ts): not at the stop yet.
    if (stopped && this.sim.state.t < t + dt - 1e-6) stopped = false
    this.rv?.afterCoast()
    this.ext?.afterCoast()
    if (this.real?.pathTooCoarse(dt)) this.path.count = 0
    this.lander?.afterCoast()
    this.field?.afterCoast()
    this.record()
    this.scanEvents()
    this.judge()
    if (stopped) {
      this.warp = MAX_WARP_VACUUM
      this.clock.reset()
    }
    return 1
  }

  /** Prediction level: lock the answer (mission s). The clock starts. */
  lockPrediction(met: number) {
    if (!this.debris || this.prediction.lockedMet !== null || !(met > 0)) return
    this.prediction.lockedMet = met
    this.clock.reset()
  }

  /** Prediction level: open the worked steps (★★★ needs them closed). */
  showWorking() {
    if (this.debris) this.prediction.workingShown = true
  }

  /** Ground-track level: where the coming pass will fall on the current orbit (null outside / after the window). */
  predictedPass(): Pass | null {
    const pw = this.passWatch
    const s = this.sim.state
    if (!pw || pw.done || s.t > pw.t2) return null
    return closestPass(s.r, s.v, s.t, Math.max(s.t, pw.t1), pw.t2, pw.site, this.sim.env.mu, this.sim.env.rotationRate)
  }

  private record() {
    const s = this.sim.state
    const burning = this.burning
    if (burning && !this.wasBurning) this.burns++
    this.wasBurning = burning
    this.watch()
    if (this.voyageWatch && this.voyage) watchVoyage(this.voyageWatch, this.sim, this.level.voyage!.target, this.voyage.body)
    if (!s.landed && !s.crashed) this.path.add(s.r, s.t)
    if (s.t < this.nextSample) return
    this.nextSample = s.t + HISTORY_PERIOD
    const el = this.sim.elements()
    if (el.e < 1 && Number.isFinite(el.ra) && el.ra > this.maxRa) this.maxRa = el.ra
    this.history.push({
      alt: this.sim.altitude / 1000,
      speed: len3(s.v) / 1000,
      ap: Number.isFinite(el.apAlt) ? el.apAlt / 1000 : NaN,
      pe: el.peAlt / 1000,
      q: this.sim.dynamicPressure() / 1000,
      pitch: s.attitude.pitch / DEG,
      e: el.e,
      inc: el.inc / DEG,
      qa: this.sim.qAlpha() / DEG / 1000,
    })
  }

  /** Level watches: the closest pass inside the window; the debris crossing its altitude. */
  private watch() {
    const s = this.sim.state
    const pw = this.passWatch
    if (pw && !pw.done && s.t >= pw.t1) {
      if (s.t > pw.t2) {
        pw.done = true
      } else {
        const d = groundDistance(s.r, s.t, pw.site, this.sim.env.rotationRate)
        if (pw.best === null || d < pw.best) {
          pw.best = d
          pw.bestT = s.t
        } else if (d > pw.best + 150_000) {
          // The track has passed its closest point and is moving away.
          pw.done = true
        }
      }
    }
    if (this.debris && this.prediction.crossingMet === null && this.prediction.lockedMet !== null) {
      const cross = this.debris.crossingTime(this.crossRadius).t
      if (this.sim.met >= cross) this.prediction.crossingMet = cross
    }
  }

  /** How many events of each type the scan has passed. */
  private readonly occurrences = new Map<SimEventType, number>()

  /** New sim events: rail events pause at a KEPLER card, or count as skipped with breakpoints off. */
  private scanEvents() {
    const events = this.sim.state.events
    for (; this.eventsDone < events.length; this.eventsDone++) {
      const ev = events[this.eventsDone]!
      if (ev.type === 'liftoff') this.sim.padPosition(ev.t, this.liftoffR)
      // A switch of central body: the path so far, re-expressed about the new one.
      if ((ev.type === 'soi-enter' || ev.type === 'soi-exit') && this.lastBody !== this.sim.state.body) this.reframePath(ev.t)
      const n = (this.occurrences.get(ev.type) ?? 0) + 1
      this.occurrences.set(ev.type, n)
      const index = this.rail.findIndex((b) => b.type === ev.type && b.n === n)
      const key = railKey(ev.type, n)
      if (index < 0 || this.seen.has(key) || this.skipped.has(key)) continue
      if (this.over || this.result) continue
      if (!this.breakpointsOn) {
        this.skipped.add(key)
        continue
      }
      const card = keplerCard(ev.type, this.sim, ev, { ...this.keplerContext(), occurrence: n })
      this.seen.add(key)
      if (!card) continue
      this.breakpoint = { type: ev.type, n, index: index + 1, total: this.rail.length, card }
      this.explainOpen = false
      // One card at a time: later events of this step wait for the next scan.
      this.eventsDone++
      return
    }
  }

  /** What the KEPLER cards need to know about this level's goal. */
  private keplerContext(): KeplerContext {
    if (this.voyage && this.level.voyage) return { voyage: { spec: this.level.voyage, numbers: this.voyage.numbers } }
    if (this.lander) return { lander: this.lander }
    if (this.field) return { field: this.field }
    const g = this.level.goal
    const start = this.level.start
    if (g.type === 'entry') return { entry: { gMax: g.gMax, heatBudgetMJ: g.heatLoadMaxMJ } }
    if (g.type === 'landing') return { landing: { padRadiusM: g.padRadiusM } }
    if (this.rv) return { rendezvous: this.rv }
    if (!start) return {}
    if (g.type === 'groundtrack' && this.passWatch) {
      const r0 = R_EARTH + start.altitudeKm * 1000
      return {
        phasing: {
          period0: 2 * Math.PI * Math.sqrt(r0 ** 3 / this.sim.env.mu),
          passT: (this.passWatch.t1 + this.passWatch.t2) / 2,
          latitudeDeg: this.passWatch.site.latitudeDeg,
        },
      }
    }
    const route = transferRoute(this.level, this.planChoice)
    if (route && route.rb !== null) return { biElliptic: { r1: route.r1, rb: route.rb, r2: route.r2 } }
    const sp = slotPhasing(this.level, this.planChoice)
    const now = this.slotNow()
    if (g.type === 'slot' && sp && now) return { slot: { lonGoal: g.lonDeg, revs: sp.revs, lonNow: now.lonDeg } }
    const di = planeChangeDeg(this.level)
    if (di > 0 && this.goalInclination !== null) {
      const planeChange = { di: di * DEG, goalInc: this.goalInclination * DEG, r1: R_EARTH + start.altitudeKm * 1000, apTarget: this.targetAltitude }
      return { transferApoapsis: this.targetAltitude, planeChange }
    }
    return { transferApoapsis: this.targetAltitude, argPeriapsis: g.type === 'orbit' && g.argPeriapsisDeg !== undefined }
  }

  /** KEPLER: Continue (Enter). */
  continueBreakpoint() {
    if (!this.breakpoint) return
    this.breakpoint = null
    this.explainOpen = false
    this.clock.reset()
    this.scanEvents()
  }

  toggleExplain() {
    if (this.breakpoint) this.explainOpen = !this.explainOpen
  }

  /** K: breakpoints on / off. Turning them off while a card shows continues the flight. */
  toggleBreakpoints() {
    this.breakpointsOn = !this.breakpointsOn
    if (!this.breakpointsOn) this.continueBreakpoint()
  }

  // -------------------------------------------------------------------------
  // Win / fail
  // -------------------------------------------------------------------------

  /** Goal criteria now. */
  checkGoal(): GoalCheck {
    const vg = this.level.goal
    if (isVoyageGoal(vg) && this.voyageWatch) return checkVoyageGoal(vg, this.sim, this.voyageWatch, this.burning)
    if (this.ext) return extGoalCheck(this)
    if (this.lander) return this.lander.check()
    if (this.field) return this.field.checkGoal()
    const s = this.sim.state
    const p = this.prediction
    const el = this.sim.elements()
    const slot = this.slotNow(el)
    return checkGoal(el, this.level.goal, {
      altitude: this.sim.altitude,
      losses: totalLosses(s.losses),
      burns: this.burns,
      passMiss: this.passWatch?.best ?? null,
      passDone: this.passWatch?.done ?? false,
      predictError: p.crossingMet !== null && p.lockedMet !== null ? p.crossingMet - p.lockedMet : null,
      ...(slot && { lonErrorDeg: Math.abs(slot.lonErrorDeg), driftDegPerDay: slot.driftDegPerDay }),
      ...(this.level.goal.type === 'entry' && {
        entry: { peakG: s.capsule.peakG, heatLoad: s.capsule.heatLoad, splashSpeed: s.capsule.splashSpeed, miss: this.splashMiss() },
      }),
      ...(this.level.goal.type === 'landing' && { landing: { landed: s.booster.landed, miss: this.padMiss() } }),
      ...(this.rv && { rendezvous: { ...this.rv.toHold(), docked: this.rv.mode === 'dock' ? this.rv.contact?.captured === true : null } }),
    })
  }

  /** Entry levels with a target: the splash point to the target, m (null before splashdown or without a target). */
  splashMiss(): number | null {
    const target = entryTargetOf(this.level)
    const s = this.sim.state
    if (!target || !s.capsule.splashed) return null
    return groundDistance(s.r, s.t, target, this.sim.env.rotationRate)
  }

  /** Entry levels with a target: ground distance from the point under the capsule to it, m (null without one). */
  rangeToTarget(): number | null {
    const target = entryTargetOf(this.level)
    if (!target) return null
    const s = this.sim.state
    return groundDistance(s.r, s.t, target, this.sim.env.rotationRate)
  }

  /** Landing levels: the touchdown point to the pad's centre, m (null until standing on its legs, or on other levels). */
  padMiss(): number | null {
    if (this.level.goal.type !== 'landing' || !this.sim.state.booster.landed) return null
    return padMissM(this.sim)
  }

  /** Landing levels: the booster's numbers so far. Null on other levels. */
  landingFlown(): LandingFlown | null {
    if (this.level.goal.type !== 'landing') return null
    const sim = this.sim
    const b = sim.state.booster
    return {
      boostback: sim.boosterBurnSoFar('boostback'),
      entry: sim.boosterBurnSoFar('entry'),
      landing: sim.boosterBurnSoFar('landing'),
      landingAlt: b.landingAlt,
      stoppedAlt: b.stoppedAlt,
      touchdown: b.touchdown,
      landed: b.landed,
      miss: b.landed || b.touchdown ? padMissM(sim) : null,
      fuelLeft: sim.state.stages.s1.fuel,
      peakG: b.peakG,
      peakQ: b.peakQ,
    }
  }

  /** Act VIII / 10.1: the level's own flight (null on other levels). */
  private get ext(): RealOrbitFlight | HeavyFlight | StrangeFlight | null {
    return this.real ?? this.heavy ?? this.strange
  }

  /** Central body the flown path is stored about. */
  private lastBody: BodyId | null = null

  /** The flown path so far, re-expressed about the sim's central body after a switch at time t. */
  private reframePath(t: number) {
    const from = this.lastBody ?? this.voyage?.body ?? 'earth'
    const to = this.sim.state.body
    this.path.reframe(from, to, this.sim.epoch, t)
    this.lastBody = to
  }

  /** Voyage levels: the win or the way it can no longer be won, once decided. */
  private judgeVoyage(goal: VoyageGoal) {
    const w = this.voyageWatch
    const n = this.voyage?.numbers
    if (!w) return
    const planDone = this.mem.phase === 'done' || this.mem.burnIndex >= this.autopilot.plan.length
    // An encounter or a flyby has a date: the arrival on the plan, with slack for the corrections.
    const deadlineMet = n && n.periapsisMet !== null && goal.type !== 'capture' ? n.periapsisMet * 1.1 + 5 * 86_400 : null
    const v = voyageVerdict(goal, this.sim, w, { burning: this.burning, planDone, deadlineMet, plannedC3: n?.c3 })
    if (!v) return
    this.finish(v.success ? 'success' : 'fail', v.reason)
  }

  /** Voyage levels: the numbers flown so far. Null on other levels. */
  voyageFlown(): VoyageFlown | null {
    const w = this.voyageWatch
    const n = this.voyage?.numbers
    if (!w || !n) return null
    const s = this.sim.state
    const burns: { stage: string; met: number; dv: number }[] = []
    for (const e of s.events) {
      if ((e.type !== 'departure-cutoff' && e.type !== 'thrusters-off') || !e.m0 || !e.mf || !e.stage) continue
      const spec = this.sim.stageSpec(e.stage)
      if (spec) burns.push({ stage: e.stage, met: e.met, dv: spec.engine.ispVac * G0 * Math.log(e.m0 / e.mf) })
    }
    return {
      burns,
      dvSpent: s.dvSpent,
      departureC3: w.departureC3,
      c3Min: n.c3Min,
      soiMet: w.soiMet,
      vInfIn: w.vInfIn,
      periapsisAlt: w.periapsisAlt,
      periapsisMet: w.periapsisMet,
      after: w.after,
      planned: n,
    }
  }

  /** The voyage numbers the ★★★ bonus reads (null on other levels). */
  private voyagePrecision() {
    const w = this.voyageWatch
    const n = this.voyage?.numbers
    if (!w || !n) return null
    const c3 = w.departureC3
    return {
      dvSpent: this.sim.state.dvSpent,
      c3OverMinPct: c3 !== null && n.c3Min !== null && n.c3Min > 0 ? ((c3 - n.c3Min) / n.c3Min) * 100 : null,
      perihelionAu: w.after?.perihelionAu ?? null,
    }
  }

  /** Entry levels: the capsule's numbers so far. Null on other levels. */
  entryFlown(): EntryFlown | null {
    const g = this.level.goal
    if (g.type !== 'entry') return null
    const s = this.sim.state
    const c = s.capsule
    const retro = s.events.find((e) => e.type === 'retro-burnout')
    const retroDv = retro?.m0 && retro.mf && this.spec.kick ? this.spec.kick.engine.ispVac * G0 * Math.log(retro.m0 / retro.mf) : 0
    return {
      retroDv,
      entryGammaDeg: c.entryGammaDeg,
      entrySpeed: c.entrySpeed,
      peakG: c.peakG,
      canopyG: c.canopyG,
      peakHeatFlux: c.peakHeatFlux,
      heatLoad: c.heatLoad,
      heatLoadPct: (c.heatLoad / (g.heatLoadMaxMJ * 1e6)) * 100,
      splashMs: c.splashSpeed,
      miss: this.splashMiss(),
      torn: (['drogue', 'mains'] as const).filter((id) => c.chutes[id].phase === 'torn'),
    }
  }

  /**
   * Slot levels: the sub-satellite longitude (deg E), how far it is from the
   * slot (signed, east positive: still to go) and the drift over the ground
   * (deg/day). Null on other levels.
   */
  slotNow(el: OrbitElements = this.sim.elements()): { lonDeg: number; lonErrorDeg: number; driftDegPerDay: number } | null {
    const g = this.level.goal
    if (g.type !== 'slot') return null
    const s = this.sim.state
    const lonDeg = longitudeDeg(s.r, s.t, this.sim.env.rotationRate)
    return { lonDeg, lonErrorDeg: lonDiffDeg(g.lonDeg, lonDeg), driftDegPerDay: driftDegPerDay(el, this.sim.env.mu, this.sim.env.rotationRate) }
  }

  /**
   * Slot: the cheapest phasing pair from here that reaches the slot in the
   * whole revolutions the time limit still allows: into a drift orbit now
   * (from the velocity as it is), and back to circular when it arrives. On
   * the slot already: what stopping the drift costs. m/s.
   */
  private slotDvToGoal(): number {
    const g = this.level.goal
    const now = this.slotNow()
    if (g.type !== 'slot' || !now) return NaN
    const s = this.sim.state
    const mu = this.sim.env.mu, w = this.sim.env.rotationRate
    const r = len3(s.r), v = len3(s.v)
    const el = this.sim.elements()
    const rGeo = geostationaryRadius(mu, w)
    if (Math.abs(now.lonErrorDeg) <= g.lonTolDeg) return transferToCircularDv(el, rGeo, mu)
    const daysLeft = Math.max(0, g.withinDays * DAY - this.sim.met) / DAY
    const revs = Math.max(1, Math.floor(daysLeft))
    const a1 = phasingPlan(now.lonErrorDeg, revs, r, mu, w).a
    const v1 = visViva(r, a1, mu)
    return Math.abs(v1 - v) + Math.abs(circularSpeed(r, mu) - v1)
  }

  /** Δv still needed to meet the goal, m/s (NaN when no estimate applies, e.g. escaping). */
  deltaVToGoal(): number {
    // A voyage: the corrections ahead are measured as they are flown, not estimated.
    if (isVoyageGoal(this.level.goal)) return NaN
    // A lander: its tanks are the level's; nothing to estimate beyond flying the plan.
    if (this.lander) return 0
    if (this.field) return this.field.dvToGoal()
    const type = this.level.goal.type
    if (type === 'predict') return 0
    // Entry: the retro pack's load is the deorbit; nothing to add once it has burned.
    if (type === 'entry') return 0
    // Landing: the plan is the landing burn's altitude; the Δv is whatever the way home takes.
    if (type === 'landing') return 0
    if (this.rv) return this.rv.dvToGoal()
    if (this.ext) return this.ext.dvToGoal()
    if (type === 'groundtrack') return this.phasingDvToGoal()
    if (type === 'slot') return this.slotDvToGoal()
    if (type === 'altitude') return hopDeltaVToGoal(this.sim, this.targetAltitude, this.needTotal)
    const { ap, pe } = goalApsides(this.level)
    if (ap !== pe) return transferToEllipseDv(this.sim.elements(), R_EARTH + pe, R_EARTH + ap, this.sim.env.mu)
    // A level that starts off the goal plane turns it on the way (on the circularising burn).
    const plane = planeChangeDeg(this.level) > 0 && this.goalInclination !== null ? this.goalInclination * DEG : null
    return deltaVToGoal(this.sim, this.targetAltitude, this.needTotal, plane)
  }

  /**
   * Ground track: the along-track burn now that would put the pass over the
   * site, m/s, from the slope of the predicted miss (two Kepler predictions).
   * NaN once the window has opened.
   */
  private phasingDvToGoal(): number {
    const pw = this.passWatch
    const s = this.sim.state
    const g = this.level.goal
    if (!pw || g.type !== 'groundtrack') return NaN
    if (s.t >= pw.t1) {
      // Inside the window it is too late to phase: nothing to do if the pass is (or was) close enough.
      const miss = this.predictedPass()?.distance ?? pw.best
      return miss !== null && miss <= g.missKm * 1000 ? 0 : NaN
    }
    const mu = this.sim.env.mu, w = this.sim.env.rotationRate
    const at = (dv: number) => {
      const k = 1 + dv / len3(s.v)
      const pass = closestPass(s.r, [s.v[0] * k, s.v[1] * k, s.v[2] * k], s.t, pw.t1, pw.t2, pw.site, mu, w)
      return pass ? signedMiss(pass) : NaN
    }
    const m0 = at(0), m1 = at(1)
    const slope = m1 - m0
    return Number.isFinite(slope) && Math.abs(slope) > 1e-6 ? Math.abs(m0 / slope) : NaN
  }

  private judge() {
    if (this.result) return
    if (this.lander) {
      const v = this.lander.verdict()
      if (v) this.finish(v.outcome, v.reason)
      return
    }
    const sim = this.sim
    const s = sim.state
    const goal = this.level.goal
    if (goal.type === 'landing') {
      const b = s.booster
      if (s.crashed) {
        // Lit too high it stopped in mid-air and fell; lit too low (or not at all, or dry) it hit.
        if (s.failure === 'breakup') return this.finish('fail', 'breakup')
        if (b.stoppedAlt !== null) return this.finish('fail', 'stopped-high')
        if (s.stages.s1.fuel <= sim.residual('s1')) return this.finish('fail', 'fuel')
        return this.finish('fail', b.landingAlt === null ? 'impact' : 'crash-landing')
      }
      if (s.aborted) return this.finish('fail', 'abort')
      if (!b.landed) return
      const check = this.checkGoal()
      return this.finish(check.met ? 'success' : 'fail', check.met ? null : 'off-pad')
    }
    // A capsule that hits the water too fast to float is a hard landing (its speed is in the debrief).
    if (s.crashed) return this.finish('fail', s.failure === 'breakup' ? 'breakup' : goal.type === 'entry' ? 'hard-landing' : 'impact')
    if (s.aborted) return this.finish('fail', 'abort')
    // Act VIII, 10.1: the level's own flight decides (no liftoff is decided on the pad).
    if (this.ext) {
      const v = this.ext.verdict()
      if (v) this.finish(v.outcome, v.reason)
      return
    }
    if (s.landed) return
    if (this.rv) {
      const v = this.rv.verdict()
      if (v) this.finish(v.outcome, v.reason)
      return
    }
    if (this.field) {
      const v = this.field.verdict()
      if (v) this.finish(v.outcome, v.reason)
      return
    }
    if (isVoyageGoal(goal)) return this.judgeVoyage(goal)
    const check = this.checkGoal()
    if (goal.type === 'entry') {
      const c = s.capsule
      // Limits break the moment they are passed: loads and heat only add up.
      if (check.g === false) return this.finish('fail', 'g-load')
      if (check.heat === false) return this.finish('fail', 'burn-through')
      if (c.splashed) {
        if (check.met) return this.finish('success', null)
        return this.finish('fail', check.splash === false ? 'hard-landing' : 'missed-target')
      }
      // Down into the air and back out above it: skipped off the top of the atmosphere.
      if (c.minAltitude < SKIP_DIP && sim.altitude > ATMOSPHERE_TOP) return this.finish('fail', 'skip-out')
      // The retro pack spent and perigee still above the thick air: it will not come down.
      const k = s.stages.kick
      if (k.ignited && !this.burning && (k.fuel <= 0 || !k.attached) && c.minAltitude > SKIP_DIP && sim.elements().peAlt > NO_ENTRY_PE) {
        return this.finish('fail', 'no-entry')
      }
      return
    }
    if (goal.type === 'predict') {
      if (this.prediction.crossingMet === null) return
      return this.finish(check.met ? 'success' : 'fail', check.met ? null : 'prediction')
    }
    if (goal.type === 'groundtrack') {
      const el = sim.elements()
      if (el.peAlt < ORBIT_MIN_PE && !this.burning) return this.finish('fail', 'low-pe')
      if (!this.passWatch?.done || this.burning) return
      return this.finish(check.met ? 'success' : 'fail', check.met ? null : 'missed-pass')
    }
    // A loss limit is broken the moment it is passed: losses only grow.
    if (check.losses === false) return this.finish('fail', 'losses')
    if (check.burns === false) return this.finish('fail', 'burns')
    if (goal.type === 'slot') {
      // On station with the thrusters off wins; the clock running out, or the hydrazine, loses.
      if (this.burning) return
      if (check.met) return this.finish('success', null)
      if (sim.met > goal.withinDays * DAY) return this.finish('fail', 'slot-time')
      if (goal.maxBurns !== undefined && this.burns >= goal.maxBurns) return this.finish('fail', 'burns')
      if (sim.remainingDeltaV().total < DV_EMPTY) return this.finish('fail', 'fuel')
      return
    }
    const el = sim.elements()
    if (goal.type === 'orbit' && s.payloadDeployed) {
      if (check.met) return this.finish('success', null)
      return this.finish('fail', el.peAlt < ORBIT_MIN_PE ? 'low-pe' : 'wrong-orbit')
    }
    if (this.burning || s.ullage) return
    if (check.met) return this.finish('success', null)
    // The kick motor has burned out off the goal: its load set a Δv nothing can now change.
    const kick = s.stages.kick
    if (goal.type === 'orbit' && kick.ignited && kick.fuel <= 0 && !s.stages.s2.attached) {
      // The size of the orbit is the load's doing; a plane left tilted is the burn's aim.
      return this.finish('fail', check.ap !== false && check.pe !== false && check.inc === false ? 'inclination' : 'kick-dv')
    }
    // Every allowed burn is spent and the orbit is not the goal: no way left to fix it.
    if (goal.type === 'orbit' && goal.maxBurns !== undefined && this.burns >= goal.maxBurns) {
      return this.finish('fail', 'burns')
    }
    const dvLeft = sim.remainingDeltaV().total
    // In orbit on the wrong plane, with too little Δv to turn it: nothing left to try.
    if (goal.type === 'orbit' && goal.inclinationDeg !== undefined && check.inc === false && el.e < 1 && el.peAlt >= ORBIT_MIN_PE) {
      const tol = goal.inclinationToleranceDeg ?? DEFAULT_INCLINATION_TOLERANCE
      // The cheapest turn: here, or (a level that starts off the plane) folded into the transfer's last burn.
      const turn = planeChangeDeg(this.level) > 0 ? Math.min(planeChangeDv(el, goal.inclinationDeg, tol), this.deltaVToGoal()) : planeChangeDv(el, goal.inclinationDeg, tol)
      if (turn > dvLeft) return this.finish('fail', 'inclination')
    }
    if (dvLeft >= DV_EMPTY) return
    if (goal.type === 'altitude') {
      // Out of Δv: the coast either still carries it over the line, or it never will.
      if (!check.ap) return this.finish('fail', 'fuel')
      return
    }
    return this.finish('fail', el.peAlt < ORBIT_MIN_PE ? 'low-pe' : 'fuel')
  }

  private finish(outcome: FlightResult['outcome'], reason: FailReason | null) {
    const sim = this.sim
    const s = sim.state
    const el = sim.elements()
    const check = this.checkGoal()
    const dvLeft = sim.remainingDeltaV().total
    const toGoal = outcome === 'success' ? 0 : this.deltaVToGoal()
    const margin = this.needTotal > 0 ? (dvLeft - (Number.isFinite(toGoal) ? toGoal : 0)) / this.needTotal : 0
    const success = outcome === 'success'
    const g = this.level.goal
    const p = this.prediction
    const prediction =
      p.lockedMet !== null && p.crossingMet !== null
        ? { lockedMet: p.lockedMet, crossingMet: p.crossingMet, error: p.crossingMet - p.lockedMet, workingShown: p.workingShown }
        : null
    const route = this.routeFlown()
    const slot = this.slotFlown()
    const entry = this.entryFlown()
    const landing = this.landingFlown()
    const rendezvous = this.rv ? this.rv.flown() : null
    const flown = route ?? slot ?? (rendezvous && { dvSpent: rendezvous.dvSpent, ideal: rendezvous.idealDv })
    const precisionInput = {
      dvOverIdealPct: flown ? ((flown.dvSpent - flown.ideal) / flown.ideal) * 100 : null,
      lonErrorDeg: slot ? Math.abs(slot.lonErrorDeg) : null,
      e: el.e,
      apAlt: el.apAlt,
      losses: totalLosses(s.losses),
      inclinationDeg: el.inc / DEG,
      goalInclinationDeg: this.goalInclination,
      goalApoapsis: this.targetAltitude,
      argpErrorDeg: g.type === 'orbit' && g.argPeriapsisDeg !== undefined ? angleDiffDeg(el.argp / DEG, g.argPeriapsisDeg) : null,
      passMiss: this.passWatch?.best ?? null,
      // Opening the worked steps gives the answer away: no ★★★.
      predictError: prediction && !prediction.workingShown ? prediction.error : null,
      entry: entry && {
        peakG: entry.peakG,
        heatLoadPct: entry.heatLoadPct,
        canopyG: entry.canopyG,
        splashMs: entry.splashMs,
        missKm: entry.miss === null ? null : entry.miss / 1000,
      },
      voyage: this.voyagePrecision(),
      real: this.real?.precision() ?? null,
      heavy: this.heavy ? { s2ShortKg: this.heavy.s2ShortKg() } : this.strange ? { s2ShortKg: this.strange.s2ShortKg() } : null,
      strange: this.strange?.precision() ?? null,
      field: this.field ? this.field.precision() : null,
      landing: landing && {
        missM: landing.landed ? landing.miss : null,
        landingFuelKg: landing.landed ? landing.landing.fuel : null,
        touchdownMs: landing.touchdown && landing.landed ? landing.touchdown.vertical : null,
      },
      rendezvous: rendezvous && { rangeM: rendezvous.rangeM, fuelKg: rendezvous.rcsFuelKg, lateralM: rendezvous.contact ? rendezvous.contact.lateral : null },
      ...(this.lander && this.lander.precisionInput()),
    }
    const precision = checkPrecision(this.level.precision, precisionInput)
    // A level may set its own ★★ test in place of the Δv margin (a kick motor burns everything it carries).
    const second = this.level.secondStar ? checkPrecision(this.level.secondStar, precisionInput) : null
    const secondMet = g.type === 'predict' ? prediction !== null && Math.abs(prediction.error) <= g.goodS : second ? second.met : undefined
    this.result = {
      outcome,
      reason,
      t: s.t,
      met: sim.met,
      goal: check,
      apAlt: el.apAlt,
      peAlt: el.peAlt,
      e: el.e,
      inclinationDeg: el.inc / DEG,
      dvLeft,
      margin,
      losses: { ...s.losses },
      breakpointsSeen: this.seen.size,
      breakpointsSkipped: this.skipped.size,
      burns: this.burns,
      argpDeg: el.argp / DEG,
      passMiss: this.passWatch?.best ?? null,
      passT: this.passWatch?.bestT ?? null,
      prediction,
      precision,
      second,
      route,
      slot,
      entry,
      landing,
      rendezvous,
      voyage: this.voyageFlown(),
      real: this.real?.flown() ?? null,
      heavy: this.heavy?.flown() ?? null,
      strange: this.strange?.flown() ?? null,
      lander: this.lander ? this.lander.flown() : null,
      field: this.field ? this.field.flown() : null,
      stars: starsFor({ goalMet: success, margin, skipped: this.skipped.size, precisionMet: precision.met, secondMet }),
    }
    // Engines off on a win: the goal holds with them shut down.
    if (success) {
      if (autopilotFlying(this.mem)) this.mem.phase = 'done'
      sim.setThrottle(0)
    }
  }

  /**
   * Transfer levels: the route actually flown. The turn-around radius is the
   * highest apoapsis seen; the ideal is the impulsive Δv of that route
   * (Hohmann when it never went past the goal).
   */
  routeFlown(): FlightResult['route'] {
    const route = transferRoute(this.level, this.planChoice)
    if (!route) return null
    const mu = this.sim.env.mu
    const rb = Math.max(this.maxRa, route.r2)
    const hoh = hohmann(route.r1, route.r2, mu).total
    const ideal = rb > route.r2 * 1.0005 ? biElliptic(route.r1, rb, route.r2, mu).total : hoh
    return { rb, ideal, dvSpent: this.sim.state.dvSpent, hohmann: hoh }
  }

  /**
   * Slot levels: where the satellite ended, and the Δv spent against the
   * ideal phasing pair for the revolutions the player chose.
   */
  slotFlown(): FlightResult['slot'] {
    const now = this.slotNow()
    const sp = slotPhasing(this.level, this.planChoice)
    if (!now || !sp) return null
    return { ...now, revs: sp.revs, ideal: 2 * sp.dv, dvSpent: this.sim.state.dvSpent }
  }

  /** Show the debrief now? It waits a moment so the end of the flight is seen. */
  debriefDue(): boolean {
    const r = this.result
    if (!r) return false
    const s = this.sim.state
    if (r.reason !== 'abort') return s.t - r.t >= DEBRIEF_DELAY
    // Abort: wait for the vehicle to come down (or a while, in vacuum).
    const end = s.events.find((e) => e.type === 'crash' || e.type === 'breakup')
    if (end) return s.t - end.t >= DEBRIEF_DELAY
    return s.t - r.t >= ABORT_DEBRIEF_MAX
  }

  historySeries(key: HistoryKey): number[] {
    return this.history.series(key)
  }

  // -------------------------------------------------------------------------
  // State
  // -------------------------------------------------------------------------

  get anyIgnited(): boolean {
    return STAGE_IDS.some((id) => this.sim.state.stages[id].ignited)
  }

  get burning(): boolean {
    return STAGE_IDS.some((id) => this.sim.isBurning(id))
  }

  phase(): FlightPhase {
    const s = this.sim.state
    if (s.crashed) return 'crashed'
    if (s.aborted) return 'aborted'
    if (s.landed && !this.anyIgnited) return 'prelaunch'
    if (this.burning) return 'burning'
    const el = this.sim.elements()
    if (!s.landed && el.e < 1 && el.peAlt >= ORBIT_MIN_PE) return 'orbit'
    return 'coasting'
  }

  /** True once the flight cannot go on (crash or abort). */
  get over(): boolean {
    return this.sim.state.crashed || this.sim.state.aborted
  }

  /** Is the autopilot commanding pitch and throttle right now? */
  get autopilotFlying(): boolean {
    return autopilotFlying(this.mem) && !this.over && !this.sim.state.payloadDeployed
  }

  /** What Space would do next, for the dock. */
  nextStage(): { label: string; enabled: boolean } {
    const s = this.sim.state
    if (this.over) return { label: 'Flight over', enabled: false }
    if (this.lander) return this.lander.nextStage()
    const strange = this.strange?.nextStage()
    if (strange) return strange
    if (this.sim.capsuleMode()) return this.capsuleStage()
    if (this.sim.boosterMode()) return this.boosterStage()
    // Act VI: the departure stage under the probe: light it, then drop it.
    if (this.sim.departure && s.stages.kick.attached && !s.stages.s2.attached && !s.stages.s1.attached) {
      if (!s.stages.kick.ignited) return { label: 'ignite departure stage', enabled: true }
      return { label: 'drop departure stage', enabled: !this.sim.isBurning('kick') }
    }
    if (!this.anyIgnited) {
      // A level that starts in orbit has no Stage 1 (and a satellite on station not even Stage 2).
      if (s.stages.s1.attached) return { label: s.stages.boosters.attached ? 'ignite S1 + boosters' : 'ignite S1', enabled: true }
      if (s.stages.s2.attached) return { label: 'ignite S2', enabled: true }
      if (s.stages.kick.attached) return { label: 'ignite kick motor', enabled: true }
      if (s.stages.sat.attached) return { label: 'arm thrusters', enabled: true }
    }
    // The satellite alone: the throttle fires its thrusters; nothing is left to drop.
    if (s.stages.sat.attached && !s.stages.s2.attached && !s.stages.kick.attached && s.stages.sat.ignited) {
      return { label: 'thrusters armed', enabled: false }
    }
    if (s.stages.boosters.attached) return { label: 'drop boosters', enabled: true }
    if (s.stages.s1.attached) return { label: 'S1 sep, S2 ignite', enabled: true }
    if (s.stages.s2.attached && !s.stages.s2.ignited) return { label: 'ignite S2', enabled: true }
    if (s.stages.s2.attached && s.stages.kick.attached) return { label: 'drop S2', enabled: true }
    if (s.stages.kick.attached && !s.stages.kick.ignited) return { label: 'ignite kick motor', enabled: true }
    if (!s.payloadDeployed && !s.landed) return { label: `deploy ${this.spec.payloadName}`, enabled: true }
    return { label: 'nothing left', enabled: false }
  }

  /** What Space does on the booster coming home: light the landing burn on the way down, or cut a burn. */
  private boosterStage(): { label: string; enabled: boolean } {
    const s = this.sim.state
    const b = s.booster
    if (b.landed) return { label: 'on the pad', enabled: false }
    if (b.burn) return { label: 'cut engines', enabled: true }
    const falling = dot3(this.sim.relativeVelocity(), s.r) < 0
    return { label: 'light landing burn', enabled: falling && s.stages.s1.fuel > this.sim.residual('s1') }
  }

  /** What Space does on the capsule: fire the retro pack, drop it, then the canopies. */
  private capsuleStage(): { label: string; enabled: boolean } {
    const s = this.sim.state
    const c = s.capsule
    if (c.splashed) return { label: 'on the water', enabled: false }
    const k = s.stages.kick
    if (k.attached && !k.ignited && k.fuel > 0) return { label: 'fire retro pack', enabled: true }
    if (k.attached) return { label: 'drop retro pack', enabled: !this.sim.isBurning('kick') }
    const inAir = this.sim.altitude < ATMOSPHERE_TOP
    if (c.chutes.drogue.phase === 'stowed' && c.chutes.mains.phase === 'stowed') return { label: 'deploy drogues', enabled: inAir }
    if (c.chutes.mains.phase === 'stowed') return { label: 'deploy mains', enabled: inAir }
    return { label: 'canopies out', enabled: false }
  }

  // -------------------------------------------------------------------------
  // Commands (keyboard and dock)
  // -------------------------------------------------------------------------

  ignite() {
    // Act XI: Pebble's RCS flight lifts on the quads; Tether's burns are on the flight computer's plan.
    if (this.strange?.ignite()) return true
    return this.sim.ignite()
  }

  stage() {
    return this.sim.stage()
  }

  separateBoosters() {
    return this.sim.separateBoosters()
  }

  jettisonFairing() {
    return this.sim.jettisonFairing()
  }

  /** J: release the payload; on the capsule (Act IV), drop the retro pack (a burning one stays: a solid cannot be stopped). */
  deployPayload() {
    if (this.sim.capsuleMode()) return this.sim.state.stages.kick.attached && !this.sim.isBurning('kick') ? this.sim.jettisonRetro() : false
    // Act VI: J drops the departure stage; the probe stays on its own.
    if (this.voyage) return this.sim.dropDeparture()
    // Act XIII: the flight's own release (a smallsat off the dispenser).
    if (this.field?.release) return this.field.release()
    return this.sim.deployPayload()
  }

  abort() {
    this.sim.abort()
  }

  /** Manual throttle: takes control from the autopilot first. */
  setThrottle(x: number) {
    if (this.over) return
    this.takeControl()
    this.sim.setThrottle(x)
  }

  nudgeThrottle(delta: number) {
    // Snap to the 5% grid so repeated nudges land on round numbers.
    const next = Math.round((this.sim.state.throttle + delta) * 20) / 20
    this.setThrottle(next)
  }

  /** Manual pitch or throttle input: the autopilot lets go. */
  takeControl() {
    if (releaseAutopilot(this.autopilot, this.mem)) this.manualTakeovers++
    if (this.rv?.release()) this.manualTakeovers++
  }

  setSas(on: boolean) {
    this.sim.setSas(on)
  }

  setGravityTurn(on: boolean) {
    if (on) {
      engageGravityTurn(this.sim, this.autopilot, this.mem)
      return
    }
    this.autopilot.gravityTurn = false
    const ph = this.mem.phase
    if (ph === 'vertical' || ph === 'turn' || ph === 'prograde' || (ph === 'coast' && !this.autopilot.circularize)) this.mem.phase = 'idle'
  }

  setAutoStage(on: boolean) {
    this.autopilot.autoStage = on
  }

  setCircularize(on: boolean) {
    this.autopilot.circularize = on
    if (on) return
    if (this.mem.phase === 'circularize') {
      this.sim.setThrottle(0)
      this.mem.phase = 'idle'
    } else if (this.mem.phase === 'coast' && !this.autopilot.gravityTurn) {
      this.mem.phase = 'idle'
    }
  }

  setWarp(w: number) {
    const allowed = WARP_STEPS.filter((x) => x <= this.sim.maxWarp())
    this.warp = allowed.includes(w as (typeof WARP_STEPS)[number]) ? w : allowed[allowed.length - 1]!
  }

  warpUp() {
    const next = WARP_STEPS.find((x) => x > this.warp)
    if (next !== undefined) this.setWarp(next)
  }

  warpDown() {
    const lower = WARP_STEPS.filter((x) => x < this.warp)
    if (lower.length) this.setWarp(lower[lower.length - 1]!)
  }

  togglePause() {
    this.paused = !this.paused
    if (!this.paused) this.clock.reset()
  }

  /** Current pad position, inertial (the pad turns with the Earth). */
  padPosition(out: Vec3 = vec3()): Vec3 {
    return this.sim.padPosition(this.sim.state.t, out)
  }

  /** The event that ended the flight early, for the HUD. */
  lastEvent(type: SimEventType): SimEvent | undefined {
    const ev = this.sim.state.events
    for (let i = ev.length - 1; i >= 0; i--) if (ev[i]!.type === type) return ev[i]
    return undefined
  }
}

/**
 * The burns the 'plan' autopilot flies for a level, from its goal:
 * - an orbit goal with ω: burn where the near apsis must sit (u = ω for
 *   periapsis) to put the far apsis at its target, then at that far apsis
 *   to set the near one;
 * - a ground track: one along-track burn at PHASING_BURN_AT, cut on the
 *   period that puts the pass over the site (from Kepler propagation).
 */
export function planFor(level: LevelMeta, mu: number, plan: FlightPlanChoice = {}): PlannedBurn[] {
  const g = level.goal
  const retroAt = retroAtOf(level, plan)
  if (retroAt !== null) {
    // Deorbit: the retro pack against the velocity (its cut is never reached: a solid burns out), centred on the chosen time.
    return [{ at: { kind: 'time', t: retroAt }, cut: { kind: 'peAlt', value: -R_EARTH / 2 }, stage: 'kick' }]
  }
  const slot = slotPhasing(level, plan)
  if (slot) {
    // GEO phasing: into the drift orbit (cut on its period), then N revolutions later, back at
    // the burn point (now its apoapsis if it drifts east, periapsis if west), round it off.
    const back = SLOT_BURN_AT + (slot.revs - 0.5) * slot.period
    return [
      { at: { kind: 'time', t: SLOT_BURN_AT }, cut: { kind: 'period', value: slot.period } },
      { at: { kind: slot.dLonDeg > 0 ? 'apoapsis' : 'periapsis', after: back }, cut: { kind: 'circular', value: 0 } },
    ]
  }
  const route = transferRoute(level, plan)
  if (route) {
    // Bi-elliptic: out past the goal to r_b, lift periapsis to the goal there, then brake to a circle
    // at periapsis. With r_b at the goal it is a plain Hohmann.
    const { ap } = goalApsides(level)
    if (route.rb === null) {
      return [
        { at: { kind: 'time', t: HOHMANN_BURN_AT }, cut: { kind: 'apAlt', value: ap } },
        { at: { kind: 'apoapsis' }, cut: { kind: 'peAlt', value: ap } },
      ]
    }
    return [
      { at: { kind: 'time', t: HOHMANN_BURN_AT }, cut: { kind: 'apAlt', value: route.rb - R_EARTH } },
      { at: { kind: 'apoapsis' }, cut: { kind: 'peAlt', value: ap } },
      { at: { kind: 'periapsis' }, cut: { kind: 'circular', value: 0 } },
    ]
  }
  if (g.type === 'groundtrack' && level.start) {
    const plan = groundTrackPlan(level)
    const { r, v } = startState(level.start, mu)
    const rb: Vec3 = vec3(), vb: Vec3 = vec3()
    propagateKepler(r, v, PHASING_BURN_AT, mu, rb, vb)
    const k = 1 + plan.dv / len3(vb)
    const el: OrbitElements = elementsFromState(rb, [vb[0] * k, vb[1] * k, vb[2] * k], mu)
    return [{ at: { kind: 'time', t: PHASING_BURN_AT }, cut: { kind: 'period', value: el.period } }]
  }
  if (g.type === 'orbit' && level.start && level.hardware?.includes('kick') && g.argPeriapsisDeg === undefined) {
    // Hohmann: Stage 2 stretches the far side to the goal, the kick motor rounds it off there.
    const { ap, pe } = goalApsides(level)
    if (planeChangeDeg(level) > 0) {
      // And turns the plane there: burn 1 at the descending node puts apoapsis on the ascending
      // node (the vehicle starts on it), where the kick motor flies along v_go into the goal plane.
      // Burn 2 is centred on the node itself: the climb out of the old plane while it turns
      // (v_z falls from v·sin Δi to 0) then starts as far below the equator as it ends above.
      return [
        { at: { kind: 'argLat', u: Math.PI }, cut: { kind: 'apAlt', value: ap } },
        { at: { kind: 'argLat', u: 0 }, cut: { kind: 'vgo', value: (g.inclinationDeg ?? 0) * DEG }, stage: 'kick' },
      ]
    }
    return [
      { at: { kind: 'time', t: HOHMANN_BURN_AT }, cut: { kind: 'apAlt', value: ap } },
      { at: { kind: 'apoapsis' }, cut: { kind: 'peAlt', value: pe }, stage: 'kick' },
    ]
  }
  if (g.type === 'orbit' && g.argPeriapsisDeg !== undefined && level.start) {
    const { ap, pe } = goalApsides(level)
    const hs = level.start.altitudeKm * 1000
    const w = g.argPeriapsisDeg * DEG
    // From an orbit nearer the goal periapsis: the first burn point becomes periapsis.
    if (Math.abs(hs - pe) <= Math.abs(hs - ap)) {
      return [
        { at: { kind: 'argLat', u: w }, cut: { kind: 'apAlt', value: ap } },
        { at: { kind: 'apoapsis' }, cut: { kind: 'peAlt', value: pe } },
      ]
    }
  }
  return []
}