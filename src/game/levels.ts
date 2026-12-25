/**
 * Level data. A level is pure data (levels/act*.json): goal, Need budget,
 * start (pad or parking orbit), launch sites, autopilot defaults, breakpoint
 * rail and the ★★★ precision bonus. Every level runs through the same flight
 * code; only this data differs. The JSON is checked on load, so a bad level
 * fails loudly. Planned levels (shown on the map, not yet playable) carry
 * only id, name and brief.
 */
import act1 from './levels/act1.json'
import act2 from './levels/act2.json'
import act3 from './levels/act3.json'
import act4 from './levels/act4.json'
import act5 from './levels/act5.json'
import type { SensorSpec } from '@/sim/kalman'
import act6 from './levels/act6.json'
import act8 from './levels/act8.json'
import act9 from './levels/act9.json'
import act10 from './levels/act10.json'
import act11 from './levels/act11.json'
import act12 from './levels/act12.json'
import act13 from './levels/act13.json'
import { DEG, MU, OMEGA_EARTH, R_EARTH } from '@/sim/constants'
import { biElliptic, circularSpeed, hohmannPlaneChange, needDeltaV, stateFromElements, visViva } from '@/sim/orbit'
import type { SimEventType } from '@/sim/simulation'
import type { Vec3 } from '@/sim/vec3'
import { DEFAULT_VEHICLE, type VehicleConfig } from '@/sim/vehicle'
import { solvePhasingDv, type GroundPoint } from './groundTrack'
import { rendezvousIdealDv } from './rendezvous'
import { geostationaryRadius, lonDiffDeg, phasingPlan, type PhasingPlan } from './slot'
import { isVoyageGoal, validateVoyage, voyageSetup, type VoyageChoice, type VoyageGoal, type VoyageSpec } from './voyage'
import { isRealOrbitGoal, realOrbitConfig, realOrbitPlan, validateRealOrbit, type RealOrbitChoice, type RealOrbitGoal, type RealOrbitSpec } from './realOrbits'
import { heavyConfig, heavyNeed, heavyOpts, isHeavyGoal, validateHeavy, type HeavyChoice, type HeavyGoal } from './heavy'
import { isStrangeGoal, strangeApsides, strangeNeed, validateStrange, type StrangeChoice, type StrangeGoal } from './strange'
import type { BodyId } from '@/sim/bodies'
import act7 from './levels/act7.json'
import { isLanderGoal, validateLander, type LanderChoice, type LanderGoal, type LanderSpecData } from './lander'
import { fieldNeed, isFieldGoal, validateField, type FieldChoice, type FieldGoal } from './fieldFlight'
import type { BinaryHopSpec } from './binaryHop'
import type { NBodySpec } from './nbodyLevel'
import type { TourSpec } from './grandTour'
import type { ThreeBodySpec } from './threeBody'
import { buildConfig, validateBuild, type BuildSpec } from './buildSpec'

/**
 * Orbit goal: apoapsis and periapsis each within altitudeToleranceKm of their
 * targets (both altitudeKm for a circular orbit; apoapsisKm / periapsisKm for
 * an ellipse).
 */
export interface OrbitGoal {
  type: 'orbit'
  altitudeKm: number
  apoapsisKm?: number
  periapsisKm?: number
  altitudeToleranceKm: number
  /** Required inclination, deg; absent: any inclination (the autopilot flies due east). */
  inclinationDeg?: number
  /** |i − inclinationDeg| must be within this, deg. */
  inclinationToleranceDeg?: number
  /** Absent: any eccentricity (an ellipse goal sets it through Ap and Pe). */
  eccentricityMax?: number
  /** Ascent losses (gravity + drag + steering) must stay below this, km/s. Passing it fails the flight. */
  lossMaxKmS?: number
  /** Most engine burns allowed; starting another fails the flight. */
  maxBurns?: number
  /** Required argument of periapsis ω, deg (where the orbit's low point sits, from the ascending node). */
  argPeriapsisDeg?: number
  argPeriapsisToleranceDeg?: number
  /** Required node Ω, deg. */
  raanDeg?: number
  raanToleranceDeg?: number
}

/** Sub-orbital hop: get above altitudeKm with the engines off. */
export interface AltitudeGoal {
  type: 'altitude'
  altitudeKm: number
}

/**
 * Ground-track goal: from the start orbit, pass within missKm of a site
 * during a time window (mission minutes). The Sun's right ascension sets
 * the site's local time (an equinox Sun, fixed over the flight).
 */
export interface GroundTrackGoal {
  type: 'groundtrack'
  site: string
  windowStartMin: number
  windowEndMin: number
  missKm: number
  sunRaDeg: number
}

/** The debris of a prediction level, as classical elements at mission start. */
export interface DebrisSpec {
  name: string
  periapsisKm: number
  apoapsisKm: number
  inclinationDeg: number
  raanDeg: number
  argPeriapsisDeg: number
  trueAnomalyDeg: number
}

/**
 * Prediction goal: say when the debris next crosses an altitude (Kepler's
 * equation), lock the answer, then watch. The error decides the stars.
 */
export interface PredictGoal {
  type: 'predict'
  crossAltitudeKm: number
  /** |error| for ★, ★★, and ★★★ (with no working shown), s. */
  toleranceS: number
  goodS: number
  preciseS: number
  debris: DebrisSpec
}

/**
 * Slot goal (GEO phasing): stand still over a longitude. The satellite must
 * be within lonTolDeg of lonDeg (east), drifting at most driftMaxDegDay, with
 * e and i under their limits, all with the thrusters off, inside withinDays.
 */
export interface SlotGoal {
  type: 'slot'
  lonDeg: number
  lonTolDeg: number
  driftMaxDegDay: number
  eMax: number
  incMaxDeg: number
  withinDays: number
  maxBurns?: number
}

/**
 * Entry goal (Act IV): bring the capsule home. Splash down no faster than
 * splashMaxMs, with the entry's peak sensed deceleration (before the
 * canopies) under gMax and the heat load under the shield's budget; with a
 * target, inside its radius.
 */
export interface EntryGoal {
  type: 'entry'
  gMax: number
  /** Heat shield budget: stagnation heat load, MJ/m². */
  heatLoadMaxMJ: number
  splashMaxMs: number
  target?: { name: string; latDeg: number; lonDeg: number; radiusKm: number }
}

/**
 * Landing goal (Act IV · 4.4): bring Stage 1 back and stand it on its legs
 * (the legs take the touchdown or the booster is lost) within padRadiusM of
 * the pad's centre.
 */
export interface LandingGoal {
  type: 'landing'
  padRadiusM: number
}

/**
 * Rendezvous goal (Act V): bring Relay-1 to the target. Within rangeMaxM of
 * the aim point (the level's hold point in the target's frame) moving at
 * under speedMaxMs relative to it, the RCS quiet, inside withinS. A docking
 * level ends at contact instead, judged on the port's limits.
 */
export interface RendezvousGoal {
  type: 'rendezvous'
  rangeMaxM: number
  speedMaxMs: number
  withinS: number
}

export type LevelGoal = OrbitGoal | AltitudeGoal | GroundTrackGoal | PredictGoal | SlotGoal | EntryGoal | LandingGoal | RendezvousGoal | VoyageGoal | RealOrbitGoal | HeavyGoal | LanderGoal | FieldGoal
  // Act XI (strange.ts).
  | StrangeGoal

/**
 * The second vehicle and how the two meet (Act V). The target flies a
 * circle in the start orbit's plane; the chaser starts on the level's start
 * orbit (phasing, Lambert: the target `leadDeg` ahead), or at `startRel` in
 * the target's Hill frame (navigation, docking: x up, y ahead, z normal, m and m/s).
 */
export interface RendezvousSpec {
  mode: 'phasing' | 'lambert' | 'nav' | 'dock'
  target: { name: string; altitudeKm: number; leadDeg?: number }
  startRel?: { r: [number, number, number]; v?: [number, number, number] }
  /** Aim point in the target's Hill frame, m (default: the target). */
  holdM?: [number, number, number]
  /** Phasing: the player picks the revolutions; the first burn is centred on burnAtS. */
  phasing?: { minRevs: number; maxRevs: number; defaultRevs: number; burnAtS: number }
  /** Lambert: the player picks the departure (mission s) and the time of flight (s). */
  lambert?: { departMinS: number; departMaxS: number; defaultDepartS: number; tofMinS: number; tofMaxS: number; defaultTofS: number }
  /** Navigation: noise seed, the sensor, the hand-off σ (Hill axes) and the burn window; arrival at arriveS. */
  nav?: { seed: number; sensor: SensorSpec; sigmaPos: [number, number, number]; sigmaVel: [number, number, number]; burnMinS: number; burnMaxS: number; defaultBurnS: number; arriveS: number }
  /** Docking: the player picks the approach speed, m/s. */
  dock?: { minMs: number; maxMs: number; defaultMs: number }
}

/** Where the flight begins: on the pad (default) or in a circular parking orbit with only the upper stage. */
export interface OrbitStart {
  type: 'orbit'
  altitudeKm: number
  inclinationDeg: number
  /** Node of the orbit, deg east of the sites' meridian at mission start (default 0). The vehicle starts at the node. */
  raanDeg?: number
  /** Stage 2 fill the ascent left, 0..1: fixes the Stage 2 load (absent: the player's slider). */
  upperFuelFraction?: number
  /** The satellite is already on its own (Stage 2 and any kick motor long gone): it flies on its own thrusters. */
  satelliteOnly?: boolean
}

/** Hardware a level flies on top of the base stack: the apogee kick motor, the satellite's own thrusters. */
export type HardwareId = 'kick' | 'sat' | 'capsule' | 'retro' | 'legs' | 'rcs' | 'dock' | 'departure' | 'ion' | 'sail' | 'heavy'
const HARDWARE: HardwareId[] = ['kick', 'sat', 'capsule', 'retro', 'legs', 'rcs', 'dock', 'departure', 'ion', 'sail', 'heavy']

/**
 * A flight that begins at Stage 1 separation (Act IV · 4.4): the ascent is
 * flown from the pad (the turn ending at turnEndKm, lofted for the return) and
 * Stage 1 separates with s1FuelKg of propellant still aboard for the way home.
 */
export interface StagingSpec {
  s1FuelKg: number
  turnEndKm: number
}

/** The booster's landing burn: lit at altitude atM, m; with minM / maxM the player picks it (Design view). */
export interface LandingSpec {
  atM: number
  minM: number
  maxM: number
}

/**
 * The capsule's deorbit burn (Act IV): centred on mission time atS; with
 * minS / maxS the player picks the time (Design view); `fill` fixes the
 * retro pack's load (absent: the player's).
 */
export interface RetroSpec {
  atS: number
  minS?: number
  maxS?: number
  fill?: number
}

/** A level that lets the player pick how many days (drift-orbit revolutions) a GEO phasing move takes. */
export interface PhasingSpec {
  minDays: number
  maxDays: number
  defaultDays: number
}

/**
 * A level that lets the player fly a bi-elliptic transfer: the turn-around
 * radius r_b, as a multiple of the start radius r₁, is the player's choice
 * (Design view). r_b at the goal radius is a plain Hohmann transfer.
 */
export interface BiEllipticSpec {
  minRatio: number
  maxRatio: number
  defaultRatio: number
}

/** Flight-plan choices the player makes before launch. */
export interface FlightPlanChoice extends VoyageChoice, RealOrbitChoice, LanderChoice, FieldChoice, HeavyChoice, StrangeChoice {
  /** Bi-elliptic turn-around radius r_b / r₁. */
  turnRatio?: number
  /** GEO phasing: revolutions of the drift orbit (≈ days). */
  phasingDays?: number
  /** Deorbit: mission time the retro burn is centred on, s. */
  retroAtS?: number
  /** Booster: altitude the landing burn lights at, m. */
  landingAltM?: number
  /** Catch-up (Act V): revolutions of the phasing orbit. */
  catchUpRevs?: number
  /** Lambert (Act V): departure, mission s, and time of flight, s. */
  lambertDepartS?: number
  lambertTofS?: number
  /** Navigation (Act V): mission time of the transfer burn, s. */
  navBurnS?: number
  /** Docking (Act V): approach speed on V-bar, m/s. */
  approachMs?: number
}

/** What the ★★★ precision bonus measures on the final numbers. */
export type PrecisionMetric =
  | 'e'
  | 'apAltKm'
  | 'lossesKmS'
  | 'incErrorDeg'
  | 'apErrorKm'
  | 'argpErrorDeg'
  | 'passMissKm'
  | 'predictErrorS'
  /** Δv spent over the ideal (impulsive) transfer for the route flown, %. */
  | 'dvOverIdealPct'
  /** Slot: |longitude − slot| at the end, deg. */
  | 'lonErrorDeg'
  /** Entry: peak sensed deceleration before the canopies, g. */
  | 'peakG'
  /** Entry: heat load as a share of the shield budget, %. */
  | 'heatLoadPct'
  /** Entry: peak deceleration under the canopies (opening shocks), g. */
  | 'canopyG'
  /** Entry: speed at splashdown, m/s. */
  | 'splashMs'
  /** Entry: splash point to the target, km. */
  | 'missKm'
  /** Landing: touchdown point to the pad's centre, m. */
  | 'missM'
  /** Landing: propellant the landing burn used, kg. */
  | 'landingFuelKg'
  /** Landing: vertical speed at touchdown, m/s. */
  | 'touchdownMs'
  /** Rendezvous: distance to the aim point at the end, m. */
  | 'rangeM'
  /** Rendezvous: hydrazine the RCS used, kg. */
  | 'rcsFuelKg'
  /** Docking: lateral offset of the ports at contact, m. */
  | 'lateralM'
  /** Voyage: Δv spent over the flight, km/s. */
  | 'dvSpentKmS'
  /** Voyage: the departure C3 over the porkchop's least, %. */
  | 'c3OverMinPct'
  /** Voyage: perihelion after a flyby, AU. */
  | 'perihelionAu'
  /** Sun-sync: |mean i − the sun-synchronous i| at the end, deg. */
  | 'ssoIncErrorDeg'
  /** Sun-sync: the same, counted only when the burn's Δv is within 5% of the ideal. */
  | 'ssoStar3'
  /** Molniya: |perigee drift| over the watch, deg/yr. */
  | 'argpDriftDegYr'
  /** Decay: the lifetime from the other phase of the solar cycle, years. */
  | 'otherPhaseYears'
  /** Decay: |ceiling answered − the 25-year ceiling|, km. */
  | 'ceilingErrorKm'
  /** Heavy World: Stage 2 propellant short of 2 t, kg. */
  | 's2ShortKg'
  /** Lander (Act VII): battery used by touchdown, % of its life. */
  | 'batteryPct'
  /** Lander (Act VII): propellant the descent or ascent stage burned, kg (landed or holding at the orbiter). */
  | 'propellantKg'
  /** Acts IX–X: Δv spent over the planner's best, %. */
  | 'dvOverBestPct'
  /** Halo: station-keeping trims, m/s. */
  | 'trimDvMs'
  /** Ballistic capture: 0 when the low-energy route flew, 1 for Hohmann. */
  | 'lowEnergy'
  /** Two suns: how far inside the critical radius the orbit is, % (negative: outside). */
  | 'insideCriticalPct'
  /** Two suns: how far outside the critical radius, % of it. */
  | 'radiusOverCriticalPct'
  /** Open galaxy: days from departure to arrival. */
  | 'transferDays'
  /** Act XI · 39: the payload short of the level's mass, kg. */
  | 'payloadShortKg'
  /** Act XI · 40: Stage 2 propellant short of the level's mark (goal.s2MinKg), kg. */
  | 's2MarkShortKg'
  /** Delivery Run: the worst smallsat's distance from its slot, deg. */
  | 'slotErrorDeg'
  /** Fetch: closing speed at docking, m/s. */
  | 'dockMs'
  /** Aerocapture: apoapsis after the pass off the aim, % of it. */
  | 'apoErrorPct'
  /** Grand Tour: Δv spent on the corrections and the capture, m/s. */
  | 'tourDvMs'

export interface Precision {
  metric: PrecisionMetric
  /** The value must be below this. */
  max: number
  /** Short text for the debrief, e.g. "e < 0.002". */
  label: string
}

export interface LaunchSite {
  id: string
  name: string
  latitudeDeg: number
}

export interface LevelAutopilot {
  profile?: 'gravity-turn' | 'vertical' | 'orbit-burn' | 'plan'
  /** Altitude the autopilot aims Ap at, km (default: the goal's apoapsis). */
  targetAltitudeKm?: number
  gravityTurn?: boolean
  autoStage?: boolean
  circularize?: boolean
  /** Capsule entry: hold the lift up, or steer the bank onto the goal's target. */
  entry?: 'lift-up' | 'target'
}

export type ActId = 'I' | 'II' | 'III' | 'IV' | 'V' | 'VI' | 'VII' | 'VIII' | 'IX' | 'X'
  | 'XI'
  | 'XII'
  | 'XIII'
export const ACT_ORDER: ActId[] = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII']

export interface LevelMeta {
  id: string
  act: ActId
  name: string
  /** One line, as on the level map. */
  brief: string
  /** A short paragraph for the Mission card. */
  text: string
  goal: LevelGoal
  start?: OrbitStart
  /** Loss allowance used in the Need budget, km/s. */
  lossAllowanceKmS: number
  /** Launch sites the player may pick from (ids); the first is the default. Absent: Kestrel Point only. */
  sites?: string[]
  autopilot?: LevelAutopilot
  /** Breakpoint rail (event types, in flight order); absent: the full rail. */
  breakpoints?: SimEventType[]
  precision: Precision
  /** ★★ test in place of the Δv margin (e.g. a kick-motor level, where every burn spends all it carries). */
  secondStar?: Precision
  /** New hardware on top of the base stack (Act III on); absent: the base stack only. */
  hardware?: HardwareId[]
  /** The player picks the turn-around radius of a bi-elliptic transfer. */
  biElliptic?: BiEllipticSpec
  /** The player picks the days a GEO phasing move takes. */
  phasing?: PhasingSpec
  /** The capsule's deorbit burn. */
  retro?: RetroSpec
  /** The flight starts at Stage 1 separation, after an ascent flown from the pad. */
  staging?: StagingSpec
  /** The booster's landing burn. */
  landing?: LandingSpec
  /** Act V: the target and how the two craft meet. */
  rendezvous?: RendezvousSpec
  /** Act VI: a flight between bodies (see voyage.ts). */
  voyage?: VoyageSpec
  /** Act VIII: J₂ and drag levels (see realOrbits.ts). */
  realOrbit?: RealOrbitSpec
  /** The body the level flies about (default Earth; 10.1: Gravis). */
  body?: BodyId
  /** Act VII: a lander or entry probe on another world (see lander.ts). */
  lander?: LanderSpecData
  /** Act IX: a flight in the Earth–Moon three-body field (see threeBody.ts). */
  threeBody?: ThreeBodySpec
  /** Act X: a flight under n-body gravity (see nbodyLevel.ts). */
  nbody?: NBodySpec
  /** Act XIII: a mid-mission flight of its own (see grandTour.ts). */
  tour?: TourSpec
  /** Act XII · 12.4: planet to planet about one star of a binary (binaryHop.ts). */
  binaryHop?: BinaryHopSpec
  /** The guided builder: the payloads, deliveries, strap-ons and engines the player picks from (see builder.ts). */
  build?: BuildSpec
  /** The full propellant feed model (sim/fluid.ts): starvation, residuals, baffles. Absent: classic. */
  fluid?: 'full'
}

/** A level on the map that is not playable yet. */
export interface PlannedLevel {
  id: string
  name: string
  brief: string
  planned: true
}

export interface Act {
  id: ActId
  title: string
  chapter: string
  levels: LevelMeta[]
  planned: PlannedLevel[]
}

export const DEFAULT_SITE_ID = 'kestrel'

const METRICS: PrecisionMetric[] = [
  'e',
  'apAltKm',
  'lossesKmS',
  'incErrorDeg',
  'apErrorKm',
  'argpErrorDeg',
  'passMissKm',
  'predictErrorS',
  'dvOverIdealPct',
  'lonErrorDeg',
  'peakG',
  'heatLoadPct',
  'canopyG',
  'splashMs',
  'missKm',
  'missM',
  'landingFuelKg',
  'touchdownMs',
  'rangeM',
  'rcsFuelKg',
  'lateralM',
  'dvSpentKmS',
  'c3OverMinPct',
  'perihelionAu',
  'ssoIncErrorDeg',
  'ssoStar3',
  'argpDriftDegYr',
  'otherPhaseYears',
  'ceilingErrorKm',
  's2ShortKg',
  'batteryPct',
  'propellantKg',
  'dvOverBestPct',
  'trimDvMs',
  'lowEnergy',
  'insideCriticalPct',
  'radiusOverCriticalPct',
  'transferDays',
  'payloadShortKg',
  's2MarkShortKg',
  'slotErrorDeg',
  'dockMs',
  'apoErrorPct',
  'tourDvMs',
]
/** Events a level's breakpoint rail may stop at; a type may repeat (its 2nd, 3rd … occurrence). */
const RAIL_EVENTS: SimEventType[] = [
  'ignition',
  'liftoff',
  'maxq',
  'booster-sep',
  'meco',
  'stage-sep',
  'fairing-sep',
  'seco',
  'relight',
  'payload-sep',
  'kick-ignition',
  'kick-burnout',
  'thrusters-on',
  'thrusters-off',
  'retro-fire',
  'retro-burnout',
  'retro-sep',
  'entry-interface',
  'peak-heating',
  'drogue',
  'mains',
  'splashdown',
  'boostback',
  'entry-burn',
  'landing-burn',
  'touchdown',
  'rcs-on',
  'rcs-off',
  'first-fix',
  'arrival',
  'approach',
  'contact',
  'soi-enter',
  'soi-exit',
  'periapsis',
  'departure-ignition',
  'departure-cutoff',
  'parachute',
  'shield-sep',
  'backshell-sep',
  'descent-engine',
  'insertion',
  'ullage',
  'starve',
]

const num = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)

/** Check one level of an act file; throws with the level id and the problem. */
export function validateLevel(raw: unknown, siteIds: ReadonlySet<string>, act: ActId = 'I'): LevelMeta {
  const l = { act, ...(raw as object) } as LevelMeta
  const fail = (why: string): never => {
    throw new Error(`Level ${String(l?.id)}: ${why}`)
  }
  if (!raw || typeof raw !== 'object') fail('not an object')
  if (typeof l.id !== 'string' || !/^\d{1,2}\.\d{1,2}$/.test(l.id)) fail('bad id')
  if (!l.name || !l.brief || !l.text) fail('name, brief and text are required')
  const g = l.goal
  if (!g) fail('goal')
  if (g.type === 'groundtrack') {
    if (!siteIds.has(g.site)) fail('goal.site')
    if (!(num(g.windowStartMin) && num(g.windowEndMin) && g.windowEndMin > g.windowStartMin && g.windowStartMin > 0)) fail('goal window')
    if (!(num(g.missKm) && g.missKm > 0) || !num(g.sunRaDeg)) fail('goal.missKm / sunRaDeg')
    if (!l.start) fail('a ground-track level starts in orbit')
  } else if (g.type === 'predict') {
    const d = g.debris
    if (!(num(g.crossAltitudeKm) && num(g.toleranceS) && num(g.goodS) && num(g.preciseS))) fail('predict goal numbers')
    if (!d || !d.name || ![d.periapsisKm, d.apoapsisKm, d.inclinationDeg, d.raanDeg, d.argPeriapsisDeg, d.trueAnomalyDeg].every(num)) fail('goal.debris')
    if (!(d.apoapsisKm > g.crossAltitudeKm && d.periapsisKm < g.crossAltitudeKm)) fail('the debris orbit must cross the altitude')
    if (!l.start) fail('a prediction level starts in orbit')
  } else if (g.type === 'slot') {
    if (![g.lonDeg, g.lonTolDeg, g.driftMaxDegDay, g.eMax, g.incMaxDeg, g.withinDays].every(num)) fail('slot goal numbers')
    if (!(g.lonTolDeg > 0 && g.driftMaxDegDay > 0 && g.eMax > 0 && g.incMaxDeg > 0 && g.withinDays > 0)) fail('slot goal limits')
    if (g.maxBurns !== undefined && !(num(g.maxBurns) && g.maxBurns > 0)) fail('goal.maxBurns')
    if (!l.start) fail('a slot level starts in orbit')
  } else if (g.type === 'entry') {
    if (!([g.gMax, g.heatLoadMaxMJ, g.splashMaxMs].every(num) && g.gMax > 0 && g.heatLoadMaxMJ > 0 && g.splashMaxMs > 0)) fail('entry goal limits')
    const t = g.target
    if (t && !(t.name && num(t.latDeg) && Math.abs(t.latDeg) <= 90 && num(t.lonDeg) && num(t.radiusKm) && t.radiusKm > 0)) fail('goal.target')
    if (!l.start) fail('an entry level starts in orbit')
    if (!l.hardware?.includes('capsule')) fail('an entry level flies the capsule (hardware "capsule")')
  } else if (g.type === 'landing') {
    if (!(num(g.padRadiusM) && g.padRadiusM > 0)) fail('goal.padRadiusM')
    if (l.start) fail('a landing level starts on the pad (and flies to staging)')
    const st = l.staging
    if (!st || !(num(st.s1FuelKg) && st.s1FuelKg > 0 && num(st.turnEndKm) && st.turnEndKm > 0)) fail('staging')
    if (!l.hardware?.includes('legs')) fail('a landing level flies Stage 1 home on its legs (hardware "legs")')
    const ld = l.landing
    if (!ld || !([ld.atM, ld.minM, ld.maxM].every(num) && ld.minM > 0 && ld.minM <= ld.atM && ld.atM <= ld.maxM)) fail('landing.atM / minM / maxM')
  } else if (g.type === 'rendezvous') {
    validateRendezvous(l, fail)
  } else if (isVoyageGoal(g)) {
    if (l.start) fail('a voyage sets its own start (voyage data)')
    if (g.type === 'capture' && !([g.periapsisMinKm, g.periapsisMaxKm, g.apoapsisMaxKm].every(num) && g.periapsisMinKm <= g.periapsisMaxKm)) fail('capture goal limits')
    if (g.type === 'encounter' && !([g.periapsisMinKm, g.periapsisMaxKm].every(num) && g.periapsisMinKm < g.periapsisMaxKm)) fail('encounter goal limits')
    if (g.type === 'flyby' && !([g.periapsisMinKm, g.perihelionMaxAu].every(num) && g.perihelionMaxAu > 0)) fail('flyby goal limits')
  } else if (isRealOrbitGoal(g) || isHeavyGoal(g)) {
    if (isHeavyGoal(g)) validateHeavy(l, fail)
  } else if (isLanderGoal(g)) {
    // Checked with its lander data (validateLander, below).
  } else if (isFieldGoal(g)) {
    validateField(l, fail)
  } else if (isStrangeGoal(g)) {
    validateStrange(l, fail)
  } else if (!num(g.altitudeKm) || g.altitudeKm <= 0) fail('goal.altitudeKm')
  validateVoyage(l.voyage, g, fail)
  validateRealOrbit(l, fail)
  validateLander(l, fail)
  validateBuild(l, fail)
  if (isLanderGoal(g) && l.start) fail('a lander level sets its own start (lander data)')
  if (g.type === 'orbit') {
    if (!num(g.altitudeToleranceKm)) fail('orbit goal needs altitudeToleranceKm')
    if (g.eccentricityMax !== undefined && !num(g.eccentricityMax)) fail('goal.eccentricityMax')
    for (const k of ['apoapsisKm', 'periapsisKm', 'lossMaxKmS', 'maxBurns'] as const) {
      if (g[k] !== undefined && !(num(g[k]) && g[k]! > 0)) fail(`goal.${k}`)
    }
    if (g.inclinationDeg !== undefined && !(num(g.inclinationDeg) && g.inclinationDeg >= 0 && g.inclinationDeg <= 180)) fail('goal.inclinationDeg')
    for (const k of ['argPeriapsisDeg', 'raanDeg'] as const) if (g[k] !== undefined && !(num(g[k]) && g[k]! >= 0 && g[k]! < 360)) fail(`goal.${k}`)
  } else if (g.type !== 'altitude' && g.type !== 'groundtrack' && g.type !== 'predict' && g.type !== 'slot' && g.type !== 'entry' && g.type !== 'landing' && g.type !== 'rendezvous' && !isVoyageGoal(g) && !isRealOrbitGoal(g) && !isHeavyGoal(g) && !isLanderGoal(g) && !isFieldGoal(g) && !isStrangeGoal(g)) {
    fail(`unknown goal type ${String((g as { type?: unknown }).type)}`)
  }
  if (l.start && !(l.start.type === 'orbit' && num(l.start.altitudeKm) && l.start.altitudeKm >= 150 && num(l.start.inclinationDeg))) fail('start')
  if (l.start?.raanDeg !== undefined && !num(l.start.raanDeg)) fail('start.raanDeg')
  const uf = l.start?.upperFuelFraction
  if (uf !== undefined && !(num(uf) && uf > 0 && uf <= 1)) fail('start.upperFuelFraction')
  if (l.hardware && (!Array.isArray(l.hardware) || l.hardware.some((h) => !HARDWARE.includes(h)))) fail('unknown hardware')
  if (!num(l.lossAllowanceKmS) || l.lossAllowanceKmS < 0) fail('lossAllowanceKmS')
  if (l.sites && (!l.sites.length || l.sites.some((s) => !siteIds.has(s)))) fail('unknown site')
  if (l.breakpoints && l.breakpoints.some((b) => !RAIL_EVENTS.includes(b))) fail('unknown breakpoint')
  if (!l.precision || !METRICS.includes(l.precision.metric) || !num(l.precision.max) || !l.precision.label) fail('precision')
  const ss = l.secondStar
  if (ss && (!METRICS.includes(ss.metric) || !num(ss.max) || !ss.label)) fail('secondStar')
  const be = l.biElliptic
  if (be) {
    if (!l.start || g.type !== 'orbit') fail('a bi-elliptic level starts in orbit and has an orbit goal')
    if (!([be.minRatio, be.maxRatio, be.defaultRatio].every(num) && be.minRatio >= 1 && be.minRatio <= be.defaultRatio && be.defaultRatio <= be.maxRatio)) {
      fail('biElliptic ratios')
    }
  }
  const ph = l.phasing
  if (ph) {
    if (g.type !== 'slot') fail('a phasing choice needs a slot goal')
    if (!([ph.minDays, ph.maxDays, ph.defaultDays].every(Number.isInteger) && ph.minDays >= 1 && ph.minDays <= ph.defaultDays && ph.defaultDays <= ph.maxDays)) {
      fail('phasing days')
    }
  }
  if (l.start?.satelliteOnly !== undefined && typeof l.start.satelliteOnly !== 'boolean') fail('start.satelliteOnly')
  if (l.start?.satelliteOnly && !l.hardware?.includes('sat')) fail('a satellite on its own needs its thrusters (hardware "sat")')
  const rs = l.retro
  if (rs) {
    if (!l.hardware?.includes('retro')) fail('a retro burn needs the retro pack (hardware "retro")')
    if (!(num(rs.atS) && rs.atS > 0)) fail('retro.atS')
    if ((rs.minS !== undefined || rs.maxS !== undefined) && !(num(rs.minS) && num(rs.maxS) && rs.minS > 0 && rs.minS <= rs.atS && rs.atS <= rs.maxS)) fail('retro.minS / maxS')
    if (rs.fill !== undefined && !(num(rs.fill) && rs.fill > 0 && rs.fill <= 1)) fail('retro.fill')
  }
  if (l.hardware?.includes('retro') && (!l.hardware.includes('capsule') || l.hardware.includes('kick'))) fail('the retro pack sits on the capsule, in the kick motor\'s place')
  if (l.fluid !== undefined && l.fluid !== 'full') fail('fluid')
  return l
}

/** Act V: a rendezvous level's goal, target and the player's choice. */
function validateRendezvous(l: LevelMeta, fail: (why: string) => never) {
  const g = l.goal
  if (g.type !== 'rendezvous') return
  if (!([g.rangeMaxM, g.speedMaxMs, g.withinS].every(num) && g.rangeMaxM > 0 && g.speedMaxMs > 0 && g.withinS > 0)) fail('rendezvous goal limits')
  if (!l.start?.satelliteOnly) fail('a rendezvous level starts with the satellite on its own')
  if (!l.hardware?.includes('rcs') || !l.hardware.includes('sat')) fail('a rendezvous flies on the RCS quads and the satellite tank (hardware "rcs", "sat")')
  const rv = l.rendezvous
  if (!rv || !['phasing', 'lambert', 'nav', 'dock'].includes(rv.mode)) fail('rendezvous.mode')
  if (!rv.target?.name || !(num(rv.target.altitudeKm) && rv.target.altitudeKm >= 150)) fail('rendezvous.target')
  if (rv.target.leadDeg !== undefined && !num(rv.target.leadDeg)) fail('rendezvous.target.leadDeg')
  const v3 = (x: unknown) => Array.isArray(x) && x.length === 3 && x.every(num)
  if (rv.holdM !== undefined && !v3(rv.holdM)) fail('rendezvous.holdM')
  if ((rv.mode === 'nav' || rv.mode === 'dock') && !(rv.startRel && v3(rv.startRel.r) && (rv.startRel.v === undefined || v3(rv.startRel.v)))) fail('rendezvous.startRel')
  const range = (lo: number, d: number, hi: number) => [lo, d, hi].every(num) && lo <= d && d <= hi
  if (rv.mode === 'phasing') {
    const p = rv.phasing
    if (!p || !(range(p.minRevs, p.defaultRevs, p.maxRevs) && p.minRevs >= 1 && num(p.burnAtS) && p.burnAtS > 0)) fail('rendezvous.phasing')
  }
  if (rv.mode === 'lambert') {
    const p = rv.lambert
    if (!p || !(range(p.departMinS, p.defaultDepartS, p.departMaxS) && range(p.tofMinS, p.defaultTofS, p.tofMaxS) && p.departMinS >= 0 && p.tofMinS > 0)) fail('rendezvous.lambert')
  }
  if (rv.mode === 'nav') {
    const p = rv.nav
    if (!p || !(range(p.burnMinS, p.defaultBurnS, p.burnMaxS) && num(p.arriveS) && p.arriveS > p.burnMaxS && num(p.seed))) fail('rendezvous.nav')
    if (!(v3(p.sigmaPos) && v3(p.sigmaVel) && num(p.sensor?.period) && p.sensor.period > 0 && num(p.sensor.angleSigma) && num(p.sensor.rangeSigma) && num(p.sensor.rangeFrac) && num(p.sensor.maxRange))) fail('rendezvous.nav sensor')
  }
  if (rv.mode === 'dock') {
    const p = rv.dock
    if (!p || !(range(p.minMs, p.defaultMs, p.maxMs) && p.minMs > 0)) fail('rendezvous.dock')
    if (!l.hardware?.includes('dock')) fail('a docking level needs the docking port (hardware "dock")')
  }
}

interface ActFile {
  act: ActId
  title: string
  chapter: string
  sites?: LaunchSite[]
  levels: unknown[]
}

function loadActs(files: ActFile[]) {
  const sites = files.flatMap((f) => f.sites ?? [])
  for (const s of sites) if (!s.id || !num(s.latitudeDeg) || Math.abs(s.latitudeDeg) > 90) throw new Error(`Site ${s.id}: bad latitude`)
  const ids = new Set(sites.map((s) => s.id))
  if (!ids.has(DEFAULT_SITE_ID)) throw new Error(`Acts need the ${DEFAULT_SITE_ID} site`)
  const acts: Act[] = files.map((f) => {
    const levels: LevelMeta[] = []
    const planned: PlannedLevel[] = []
    for (const raw of f.levels) {
      const p = raw as PlannedLevel
      if (p && p.planned === true) {
        if (!/^\d{1,2}\.\d{1,2}$/.test(p.id) || !p.name || !p.brief) throw new Error(`Planned level ${String(p.id)}: id, name and brief`)
        planned.push(p)
      } else {
        levels.push(validateLevel(raw, ids, f.act))
      }
    }
    return { id: f.act, title: f.title, chapter: f.chapter, levels, planned }
  })
  const all = acts.flatMap((a) => [...a.levels.map((l) => l.id), ...a.planned.map((l) => l.id)])
  if (new Set(all).size !== all.length) throw new Error('Duplicate level id')
  return { sites, acts }
}

const DATA = loadActs([act1 as ActFile, act2 as ActFile, act3 as ActFile, act4 as ActFile, act5 as ActFile, act6 as ActFile, act7 as ActFile, act8 as ActFile, act9 as ActFile, act10 as ActFile, act11 as ActFile, act12 as ActFile, act13 as ActFile])

export const ACTS: readonly Act[] = DATA.acts
/** Every playable level, in campaign order. */
export const LEVELS: readonly LevelMeta[] = DATA.acts.flatMap((a) => a.levels)
export const ACT1_LEVELS: readonly LevelMeta[] = DATA.acts[0]!.levels
export const SITES: readonly LaunchSite[] = DATA.sites

export function getLevel(id: string): LevelMeta {
  const level = LEVELS.find((l) => l.id === id)
  if (!level) throw new Error(`Unknown level ${id}`)
  return level
}

export function hasLevel(id: string): boolean {
  return LEVELS.some((l) => l.id === id)
}

/** The next playable level in the campaign, if any. */
export function nextLevel(id: string): LevelMeta | undefined {
  const i = LEVELS.findIndex((l) => l.id === id)
  return i >= 0 ? LEVELS[i + 1] : undefined
}

/** Kept for the MVP level (tests and fallbacks). */
export const DEFAULT_LEVEL_ID = '1.4'

export function getSite(id: string): LaunchSite {
  const site = SITES.find((s) => s.id === id)
  if (!site) throw new Error(`Unknown site ${id}`)
  return site
}

/** Sites this level offers, the default first. */
export function levelSites(level: LevelMeta): LaunchSite[] {
  return (level.sites ?? [DEFAULT_SITE_ID]).map(getSite)
}

/** The site to fly from: the chosen one if this level offers it, else its default. */
export function resolveSite(level: LevelMeta, siteId?: string | null): LaunchSite {
  const offered = levelSites(level)
  return offered.find((s) => s.id === siteId) ?? offered[0]!
}

/** Inclination the level asks for, deg; with no requirement, the start orbit's or due east from the site. */
export function goalInclinationDeg(level: LevelMeta, site: LaunchSite): number {
  const g = level.goal
  if (g.type === 'orbit' && g.inclinationDeg !== undefined) return g.inclinationDeg
  return level.start ? level.start.inclinationDeg : Math.abs(site.latitudeDeg)
}

/**
 * Inclination the flight actually aims for, deg: the goal's, or the lowest a
 * direct ascent from this latitude can reach (cos i = cos φ · sin β ≤ cos φ).
 */
export function flyableInclinationDeg(level: LevelMeta, site: LaunchSite): number {
  if (level.start) return goalInclinationDeg(level, site)
  return Math.max(goalInclinationDeg(level, site), Math.abs(site.latitudeDeg))
}

/** Can a direct ascent from this site meet the level's inclination? */
export function siteReachesGoal(level: LevelMeta, site: LaunchSite): boolean {
  return goalInclinationDeg(level, site) >= Math.abs(site.latitudeDeg) - 1e-9
}

/** Target altitudes of the goal, m: apoapsis and periapsis (equal for a circular orbit or a hop; the start orbit when the goal is not an orbit). */
export function goalApsides(level: LevelMeta): { ap: number; pe: number } {
  const g = level.goal
  if (g.type === 'altitude') return { ap: g.altitudeKm * 1000, pe: g.altitudeKm * 1000 }
  // A booster coming home has no orbit to aim at; a voyage aims at another body (voyage.ts).
  if (g.type === 'landing' || isVoyageGoal(g) || isLanderGoal(g) || isFieldGoal(g)) return { ap: 0, pe: 0 }
  if (g.type === 'rendezvous') {
    // The target's circle.
    const h = (level.rendezvous?.target.altitudeKm ?? level.start?.altitudeKm ?? 0) * 1000
    return { ap: h, pe: h }
  }
  if (g.type === 'groundtrack' || g.type === 'predict' || g.type === 'entry') {
    const h = (level.start?.altitudeKm ?? 0) * 1000
    return { ap: h, pe: h }
  }
  if (g.type === 'slot') {
    const h = geostationaryRadius(MU, OMEGA_EARTH) - R_EARTH
    return { ap: h, pe: h }
  }
  // Act VIII: the start orbit (its goals are on mean elements, realOrbits.ts); 10.1: the periapsis floor about Gravis.
  if (isRealOrbitGoal(g)) {
    const h = (level.start?.altitudeKm ?? 0) * 1000
    return { ap: h, pe: h }
  }
  if (isHeavyGoal(g)) return { ap: g.periapsisMinKm * 1000, pe: g.periapsisMinKm * 1000 }
  if (isStrangeGoal(g)) return strangeApsides(g)
  return { ap: (g.apoapsisKm ?? g.altitudeKm) * 1000, pe: (g.periapsisKm ?? g.altitudeKm) * 1000 }
}

/** Target altitude of the goal, m (the apoapsis target for an ellipse). */
export function goalAltitude(level: LevelMeta): number {
  return goalApsides(level).ap
}

export interface Need {
  kind: 'orbit' | 'hop' | 'transfer' | 'phasing' | 'deorbit' | 'landing' | 'rendezvous' | 'voyage' | 'lander' | 'none'
  /**
   * All m/s. `ideal`: circular speed at the goal altitude (orbit), the
   * vertical launch speed that coasts up to it (hop), the vis-viva burns
   * from the parking orbit (transfer), or the phasing burn (ground track).
   */
  ideal: number
  losses: number
  spin: number
  total: number
  /** Transfer: the impulsive burns in order, m/s (they sum to ideal). */
  burns?: number[]
}

/** Ideal vertical launch speed that coasts from the surface to altitude h: √(2μ (1/R − 1/(R + h))). */
export function hopSpeed(h: number, mu = MU): number {
  return Math.sqrt(2 * mu * (1 / R_EARTH - 1 / (R_EARTH + h)))
}

/**
 * Impulsive Δv from a circular orbit of radius rs to the ellipse (rp, ra):
 * a burn at rs puts the far apsis where it belongs, a second burn there sets
 * the other one (zero when rs is already an apsis of the target). m/s.
 */
export function ellipseFromCircularDv(rs: number, rp: number, ra: number, mu = MU): number {
  const [dv1, dv2] = ellipseFromCircularBurns(rs, rp, ra, mu)
  return dv1 + dv2
}

/** The two burns of ellipseFromCircularDv, in order, m/s. */
export function ellipseFromCircularBurns(rs: number, rp: number, ra: number, mu = MU): [number, number] {
  const near = Math.abs(rs - rp) <= Math.abs(rs - ra) ? rp : ra
  const far = near === rp ? ra : rp
  const a1 = (rs + far) / 2
  const dv1 = Math.abs(visViva(rs, a1, mu) - circularSpeed(rs, mu))
  const dv2 = Math.abs(visViva(far, (rp + ra) / 2, mu) - visViva(far, a1, mu))
  return [dv1, dv2]
}

/**
 * Δv the level needs.
 * Orbit:    v_circ + loss allowance − Earth spin along the orbit (0.465·cos i km/s).
 * Hop:      the vertical launch speed + loss allowance (the spin is sideways: no help).
 * Transfer: from the parking orbit, the vis-viva burns + a small finite-burn allowance.
 * Phasing:  the along-track burn that lines the ground track up + allowance.
 * None:     a prediction level flies no burn (the allowance only).
 */
/** The level begins in orbit (Act III's `start`, or an Act XI goal's parking orbit, 42): only the upper stages fly. */
export function startsInOrbit(level: LevelMeta): boolean {
  return Boolean(level.start) || (isStrangeGoal(level.goal) && level.goal.startAltKm !== undefined)
}

export function levelNeed(level: LevelMeta, site: LaunchSite = getSite(DEFAULT_SITE_ID), plan: FlightPlanChoice = {}): Need {
  const loss = level.lossAllowanceKmS * 1000
  const { ap, pe } = goalApsides(level)
  const route = transferRoute(level, plan)
  if (route && route.rb !== null) {
    const b = biElliptic(route.r1, route.rb, route.r2)
    return { kind: 'transfer', ideal: b.total, losses: loss, spin: 0, total: b.total + loss, burns: b.burns }
  }
  if (level.goal.type === 'predict') return { kind: 'none', ideal: 0, losses: loss, spin: 0, total: loss }
  // Act VIII: the planner's impulsive burns (a drag decay flies none); 10.1: orbit about Gravis.
  if (level.goal.type === 'decay') return { kind: 'none', ideal: 0, losses: loss, spin: 0, total: loss }
  if (isRealOrbitGoal(level.goal)) {
    const n = realOrbitPlan(level, plan)
    const ideal = n ? n.ideal : 0
    return { kind: 'transfer', ideal, losses: loss, spin: 0, total: ideal + loss, burns: n ? n.dv.map(Math.abs) : [] }
  }
  if (isHeavyGoal(level.goal)) return heavyNeed(level.goal, loss, heavyOpts(level, plan))
  if (isStrangeGoal(level.goal)) return strangeNeed({ body: level.body, goal: level.goal }, loss, plan)
  if (level.goal.type === 'rendezvous') {
    // The impulsive Δv of the plan the player chose (Act V planners), plus the allowance.
    const ideal = rendezvousIdealDv(level, plan, MU)
    return { kind: 'rendezvous', ideal, losses: loss, spin: 0, total: ideal + loss }
  }
  // Acts IX–X: the planner's burns for the player's choices (threeBody.ts, nbodyLevel.ts).
  const field = fieldNeed(level, plan)
  if (field) return field
  if (level.voyage) {
    // The planner's impulsive burns for the player's choices (corrections it cannot foresee count 0).
    const n = voyageSetup(level.id, level.voyage, plan).numbers
    return { kind: 'voyage', ideal: n.ideal, losses: loss, spin: 0, total: n.ideal + loss, burns: n.burns.map((b) => b.dv) }
  }
  // Act VII: the lander's tanks are loaded by the level; its stars read the propellant it burns.
  if (level.lander) return { kind: 'lander', ideal: 0, losses: 0, spin: 0, total: 0 }
  // The way home is flown and measured (see the landing planner): no closed form to quote here.
  if (level.goal.type === 'landing') return { kind: 'landing', ideal: 0, losses: 0, spin: 0, total: 0 }
  if (level.goal.type === 'entry' && level.start) {
    // The least a deorbit can be: one retrograde burn that brings perigee down to the surface.
    const ideal = deorbitDv(R_EARTH + level.start.altitudeKm * 1000, 0)
    return { kind: 'deorbit', ideal, losses: loss, spin: 0, total: ideal + loss, burns: [ideal] }
  }
  const slot = slotPhasing(level, plan)
  if (slot) return { kind: 'phasing', ideal: 2 * slot.dv, losses: loss, spin: 0, total: 2 * slot.dv + loss, burns: [slot.dv, slot.dv] }
  if (level.goal.type === 'groundtrack') {
    const ideal = Math.abs(groundTrackPlan(level).dv)
    return { kind: 'phasing', ideal, losses: loss, spin: 0, total: ideal + loss }
  }
  if (level.goal.type === 'altitude') {
    const ideal = hopSpeed(ap)
    return { kind: 'hop', ideal, losses: loss, spin: 0, total: ideal + loss }
  }
  if (level.start) {
    const di = planeChangeDeg(level) * DEG
    const rs = R_EARTH + level.start.altitudeKm * 1000
    // A plane change rides on the second burn, at the far apsis, where the vehicle is slowest.
    const turn = di > 0 && ap === pe ? hohmannPlaneChange(rs, R_EARTH + ap, di) : null
    const burns: [number, number] = turn ? [Math.abs(turn.dv1), turn.dv2] : ellipseFromCircularBurns(rs, R_EARTH + pe, R_EARTH + ap)
    const ideal = burns[0] + burns[1]
    return { kind: 'transfer', ideal, losses: loss, spin: 0, total: ideal + loss, burns }
  }
  const n = needDeltaV(ap, goalInclinationDeg(level, site) * DEG, loss)
  return { kind: 'orbit', ideal: n.orbit, losses: n.losses, spin: n.spin, total: n.total }
}

/**
 * Retrograde Δv from a circular orbit of radius r to an ellipse with its
 * perigee at altitude hp, m/s (vis-viva at r: circular minus apogee speed).
 */
export function deorbitDv(r: number, hp: number, mu = MU): number {
  return circularSpeed(r, mu) - visViva(r, (r + R_EARTH + hp) / 2, mu)
}

/** Plane change between the start orbit and the goal, deg (0 when the goal leaves the plane free or starts on the pad). */
export function planeChangeDeg(level: LevelMeta): number {
  const g = level.goal
  if (!level.start || g.type !== 'orbit' || g.inclinationDeg === undefined) return 0
  return Math.abs(g.inclinationDeg - level.start.inclinationDeg)
}

/** Drift-orbit revolutions (≈ days) of a GEO phasing level: the player's, kept inside the level's range. */
export function phasingDaysOf(level: LevelMeta, plan: FlightPlanChoice = {}): number | null {
  const ph = level.phasing
  if (!ph) return null
  const n = plan.phasingDays ?? ph.defaultDays
  return Math.min(ph.maxDays, Math.max(ph.minDays, Number.isFinite(n) ? Math.round(n) : ph.defaultDays))
}

/**
 * The phasing move of a slot level from its start longitude: east (or west)
 * by the shorter way, in the chosen number of revolutions, from the start
 * radius. Null for any other level.
 */
export function slotPhasing(level: LevelMeta, plan: FlightPlanChoice = {}): (PhasingPlan & { dLonDeg: number; revs: number; r0: number }) | null {
  const g = level.goal
  if (g.type !== 'slot' || !level.start) return null
  const revs = phasingDaysOf(level, plan) ?? 1
  const r0 = R_EARTH + level.start.altitudeKm * 1000
  const dLonDeg = lonDiffDeg(g.lonDeg, level.start.raanDeg ?? 0)
  return { ...phasingPlan(dLonDeg, revs, r0, MU, OMEGA_EARTH), dLonDeg, revs, r0 }
}

/** The turn-around ratio r_b / r₁ the flight uses: the player's, kept inside the level's range. */
export function turnRatioOf(level: LevelMeta, plan: FlightPlanChoice = {}): number | null {
  const be = level.biElliptic
  if (!be) return null
  const k = plan.turnRatio ?? be.defaultRatio
  return Math.min(be.maxRatio, Math.max(be.minRatio, Number.isFinite(k) ? k : be.defaultRatio))
}

/**
 * The transfer route of a bi-elliptic level, radii in m: start r₁, goal r₂
 * and the turn-around r_b (null when r_b is at the goal: then it is a plain
 * Hohmann). Null for any other level.
 */
export function transferRoute(level: LevelMeta, plan: FlightPlanChoice = {}): { r1: number; r2: number; rb: number | null } | null {
  const k = turnRatioOf(level, plan)
  if (k === null || !level.start) return null
  const r1 = R_EARTH + level.start.altitudeKm * 1000
  const r2 = R_EARTH + goalApsides(level).ap
  const rb = k * r1
  return { r1, r2, rb: rb > r2 * 1.0005 ? rb : null }
}

/** A kick motor comes loaded full until the player off-loads it. */
export const DEFAULT_KICK_FILL = 1

/**
 * The vehicle a level flies, from the player's build: Stage 2 holds what the
 * ascent left when the level fixes it, and the kick motor is fitted only on
 * levels that list it (earlier levels keep their exact vehicle).
 */
export function levelConfig(config: VehicleConfig, level: LevelMeta): VehicleConfig {
  // Act VII: the lander alone (descent stage in the kick slot, ascent stage in the satellite's).
  const ld = level.lander
  if (ld) return { ...DEFAULT_VEHICLE, payloadId: ld.kind, lander: { kind: ld.kind, descentFill: ld.descentFill, ascentFill: ld.ascentFill } }
  // Stage 1 coming home: the standard stack flies the ascent, with legs and grid fins on Stage 1.
  if (level.hardware?.includes('legs')) return { ...DEFAULT_VEHICLE, legs: true }
  const out: VehicleConfig = { ...config }
  delete out.legs
  const uf = level.start?.upperFuelFraction
  if (uf !== undefined) out.s2 = { ...config.s2, fuelFraction: uf }
  if (level.hardware?.includes('kick')) out.kick = { fuelFraction: config.kick?.fuelFraction ?? DEFAULT_KICK_FILL }
  else delete out.kick
  // The satellite's thrusters fly full: their hydrazine is the satellite's lifetime budget.
  if (level.hardware?.includes('sat')) out.sat = { fuelFraction: 1 }
  // Act VI: the probe's Hall thruster on a full xenon tank.
  else if (level.hardware?.includes('ion')) out.sat = { fuelFraction: 1, engineId: 'ion' }
  else delete out.sat
  // Act VI: the departure stage as the level loads it.
  const dep = level.voyage?.departure ?? level.threeBody?.departure ?? level.nbody?.departure
  if (level.hardware?.includes('departure') && dep) out.departure = { engineId: dep.engineId, fuelFraction: dep.fill }
  else delete out.departure
  // Act IV: the capsule in Relay-1's place, its retro pack loaded as the level fixes it or as the player chose.
  // Act VI: the Pathfinder probe.
  // Acts IX–X: Pathfinder again on a departure stage (Relay-1 keeps station on a halo).
  out.payloadId = level.hardware?.includes('capsule') ? 'capsule' : level.voyage || (dep && level.hardware?.includes('departure')) ? 'probe' : 'relay1'
  if (level.hardware?.includes('retro')) out.retro = { fuelFraction: level.retro?.fill ?? config.retro?.fuelFraction ?? DEFAULT_RETRO_FILL }
  else delete out.retro
  // Act V: translation RCS quads and a docking port on Relay-1, only where a level lists them.
  if (level.hardware?.includes('rcs')) out.rcs = true
  else delete out.rcs
  if (level.hardware?.includes('dock')) out.dock = true
  else delete out.dock
  // Act VIII (the drag sail, Kite-7) and 10.1 (heavy boosters): only where a level offers them.
  realOrbitConfig(out, level, config)
  heavyConfig(out, level, config)
  // The guided builder's parts, only where a level offers them (buildSpec.ts).
  buildConfig(out, level, config)
  return out
}

/** A retro pack comes loaded full until the player off-loads it. */
export const DEFAULT_RETRO_FILL = 1

/** The retro burn time a level flies (mission s): the player's, kept inside the level's range. */
export function retroAtOf(level: LevelMeta, plan: FlightPlanChoice = {}): number | null {
  const rs = level.retro
  if (!rs) return null
  if (rs.minS === undefined || rs.maxS === undefined) return rs.atS
  const t = plan.retroAtS ?? rs.atS
  return Math.min(rs.maxS, Math.max(rs.minS, Number.isFinite(t) ? t : rs.atS))
}

/** The altitude the booster's landing burn lights at (m): the player's, kept inside the level's range. */
export function landingAltOf(level: LevelMeta, plan: FlightPlanChoice = {}): number | null {
  const ld = level.landing
  if (!ld) return null
  const h = plan.landingAltM ?? ld.atM
  return Math.min(ld.maxM, Math.max(ld.minM, Number.isFinite(h) ? h : ld.atM))
}

/** The start orbit's state at mission start: circular, the vehicle at the ascending node. Inertial, SI. */
export function startState(start: OrbitStart, mu = MU): { r: Vec3; v: Vec3 } {
  const a = R_EARTH + start.altitudeKm * 1000
  return stateFromElements(a, 0, start.inclinationDeg * DEG, (start.raanDeg ?? 0) * DEG, 0, 0, mu)
}

/** A ground point for a site (the sites sit on the prime meridian). */
export function siteGround(siteId: string): GroundPoint {
  return { latitudeDeg: getSite(siteId).latitudeDeg, longitudeDeg: 0 }
}

/** Mission time of the planned phasing burn in a ground-track level, s: early, so the change builds over many orbits. */
export const PHASING_BURN_AT = 300

export interface GroundTrackPlan {
  /** Along-track Δv at PHASING_BURN_AT that puts the pass over the site, m/s (+ prograde). */
  dv: number
  /** The window, mission s. */
  t1: number
  t2: number
}

const plans = new Map<string, GroundTrackPlan>()

/** The ideal phasing burn of a ground-track level (impulsive), from Kepler propagation. */
export function groundTrackPlan(level: LevelMeta): GroundTrackPlan {
  const g = level.goal
  if (g.type !== 'groundtrack' || !level.start) throw new Error(`Level ${level.id} is not a ground-track level`)
  const cached = plans.get(level.id)
  if (cached) return cached
  const { r, v } = startState(level.start)
  const t1 = g.windowStartMin * 60, t2 = g.windowEndMin * 60
  const dv = solvePhasingDv(r, v, 0, PHASING_BURN_AT, t1, t2, siteGround(g.site), MU, OMEGA_EARTH)
  if (dv === null) throw new Error(`Level ${level.id}: no phasing burn reaches the site in the window`)
  const plan = { dv, t1, t2 }
  plans.set(level.id, plan)
  return plan
}
