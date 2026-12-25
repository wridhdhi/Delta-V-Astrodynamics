/**
 * Acts IX–X: levels flown in a gravity field with more than one body.
 *
 * Act IX (Three Bodies, threeBody.ts) flies the Earth–Moon CR3BP (and the Sun
 * for 9.3) through the sim's perturbation hooks; Act X (Other Stars,
 * nbodyLevel.ts) flies a binary star under full n-body gravity. Both coast on
 * the adaptive integrator (sim/threeBodyCoast.ts) in place of Kepler rails,
 * and both fly their own guidance, as the rendezvous flight of Act V does.
 * The session talks to either through the FieldFlight interface below.
 */
import type { PilotInput, SimEvent, SimEventType, SimOptions, Simulation } from '@/sim/simulation'
import type { Vec3 } from '@/sim/vec3'
import type { VehicleConfig } from '@/sim/vehicle'
import type { KeplerCard } from './kepler'
import type { FlightPlanChoice, LevelMeta, Need } from './levels'
import type { GoalCheck } from './mission'
import { tourNeed, tourPreview, tourSetup, validateTour, type TourGoal } from './grandTour'
import { binaryHopNeed, binaryHopPreview, binaryHopSetup, validateBinaryHop, type STypeGoal } from './binaryHop'
import { nbodyNeed, nbodyPreview, nbodySetup, validateNBody } from './nbodyLevel'
import { threeBodyNeed, threeBodyPreview, threeBodySetup, validateThreeBody } from './threeBody'

// ---------------------------------------------------------------------------
// Goals
// ---------------------------------------------------------------------------

/** 9.1: reach a Lagrange point, slow in the rotating frame. */
export interface LibrationGoal {
  type: 'libration'
  point: 'L1'
  rangeMaxKm: number
  speedMaxMs: number
  withinDays: number
}

/** 9.2: stay near the reference halo orbit for the whole span. */
export interface StationGoal {
  type: 'station'
  rangeMaxKm: number
  days: number
}

/** 9.3: a circular orbit about the Moon. */
export interface LunarOrbitGoal {
  type: 'lunar-orbit'
  altitudeKm: number
  toleranceKm: number
  eMax: number
  withinDays: number
}

/** 10.2: a circular orbit about the binary that the 300-period preview keeps, flown for some binary periods. */
export interface CircumbinaryGoal {
  type: 'circumbinary'
  /** Binary periods to fly after the capture. */
  periods: number
  /** Most osculating eccentricity about the barycentre after the capture. */
  eMax: number
}

/** 10.3: a circular orbit about the barycentre at the radius the player chose, in time. */
export interface GalaxyGoal {
  type: 'galaxy-orbit'
  /** Radius within this fraction of the chosen one; e under eMax. */
  radiusTol: number
  eMax: number
  /** Days of slack after the planned arrival. */
  slackDays: number
  /** Binary periods the orbit must then hold. */
  holdPeriods: number
}

export type FieldGoal = LibrationGoal | StationGoal | LunarOrbitGoal | CircumbinaryGoal | GalaxyGoal | STypeGoal | TourGoal

export function isFieldGoal(g: { type: string }): g is FieldGoal {
  return g.type === 'libration' || g.type === 'station' || g.type === 'lunar-orbit' || g.type === 'circumbinary' || g.type === 'galaxy-orbit' || g.type === 'stype-orbit' ||
    g.type === 'slots' || g.type === 'fetch' || g.type === 'aerocapture' || g.type === 'tour'
}

/** Player choices of the Act IX–X levels (Design view). */
export interface FieldChoice {
  /** 9.1: the TLI Δv, m/s. */
  tliMs?: number
  /** 9.2: days between station-keeping trims (0: none). */
  trimDays?: number
  /** 9.3: the route, and the launch day's low-energy arc (index into the table). */
  route?: 'hohmann' | 'wsb'
  arc?: number
  /** 10.2: capture radius, binary semi-major axes. */
  captureAb?: number
  /** 10.3: target radius, binary semi-major axes, and time of flight, days. */
  targetAb?: number
  tofDays?: number
  /** Act XIII: the level's one knob (revolutions per slot, PDI range, periapsis aim, the tour). */
  tour?: number
  /** 12.4: the planet to hop to (an id of level.binaryHop.planets). */
  hopTarget?: string
}

/** Numbers the ★★ / ★★★ tests of these levels read. */
export type FieldMetric = 'dvOverBestPct' | 'trimDvMs' | 'lowEnergy' | 'insideCriticalPct' | 'radiusOverCriticalPct' | 'transferDays' | 'slotErrorDeg' | 'dockMs' | 'apoErrorPct' | 'tourDvMs'

export type FieldFail =
  | 'gate-shut'
  | 'short-of-l1'
  | 'missed-l1'
  | 'left-halo'
  | 'missed-moon'
  | 'moon-impact'
  | 'no-lunar-orbit'
  | 'too-late'
  | 'unstable'
  | 'star-impact'
  | 'ejected'
  | 'off-orbit'
  | 'fuel'
  | 'slot'
  | 'no-ascent'
  | 'skip-out'
  | 'burn-up'
  | 'missed-flyby'
  | 'no-capture'
  | 'collision'
  | 'off-site'
  | 'stype-unstable'

// ---------------------------------------------------------------------------
// HUD and scene
// ---------------------------------------------------------------------------

/** One HUD row: every value formatted from sim state, units included. */
export interface FieldRow {
  label: string
  value: string
  /** Colour hint: on the goal (true), off it (false), neutral (null). */
  ok: boolean | null
}

export interface FieldHud {
  level: 'IX' | 'X' | 'XII' | 'XIII'
  kind: string
  /** Short status line (what happens next). */
  status: string
  rows: FieldRow[]
  /** Progress to the goal 0..1 (time on station, days of the span…), null: none. */
  progress: number | null
  /** Distance shown in the telemetry, m, and its label. */
  distance: { label: string; m: number }
  fiction: boolean
}

/** A body drawn in the field view (scene units are the view's own: see FieldScene). */
export interface FieldBody {
  name: string
  /** Position in view units. */
  p: Vec3
  /** Radius in view units (drawn at least a few pixels). */
  radius: number
  color: string
  /** How to draw it (absent: by size, see FieldScene). */
  look?: 'earth' | 'body' | 'star'
}

/** What the Launch view draws for these levels. */
export interface FieldScene {
  /** View length unit in metres (positions below are in these units). */
  unitM: number
  /** 'rotating' (Earth–Moon frame, Earth–Moon line along +x) or 'inertial' (barycentric). */
  frame: 'rotating' | 'inertial'
  bodies: FieldBody[]
  /** Labelled points (L1–L5). */
  points: { name: string; p: Vec3 }[]
  craft: Vec3
  /** Flown path, view units, xyz triples. */
  trail: Float32Array
  /** Line segments (x, y pairs per end, z = 0): zero-velocity curves at the current C. */
  zvc: Float32Array | null
  /** Polylines: the reference orbit, the critical ring, the planned path. */
  guides: { name: string; color: string; points: Float32Array; closed: boolean }[]
  /** Unit direction to draw an arrow (the Sun), or null. */
  arrow: Vec3 | null
  /** Changes whenever the static parts (zvc, guides) are rebuilt. */
  version: number
  /** Act XIII: the five zoom stops (half heights, view units) and the opening one (absent: from the extent). */
  stops?: [number, number, number, number, number]
  startStop?: number
}

/** What the Design-view planner shows for the player's choice (all solved on the flight's own model). */
export interface FieldPreview {
  title: string
  rows: FieldRow[]
  /** The plan reaches the goal on the planner's model. */
  ok: boolean
  /** Act XIII: the plan's Δv for the build at hand, m/s (the badge's Need; absent: the level's Need). */
  needMs?: number
  note: string
  plot: {
    /** Half width of the plot, in the plot's units (rotating: Earth–Moon distances; inertial: AU). */
    extent: number
    /** Centre of the plot, x. */
    cx: number
    bodies: { name: string; x: number; y: number; r: number; color: string }[]
    points: { name: string; x: number; y: number }[]
    /** Planned path, x y pairs. */
    path: Float32Array
    /** Zero-velocity curve segments (x y x y per segment), or null. */
    zvc: Float32Array | null
    /** Circles about the origin: the critical radius, the chosen orbit. */
    rings: { r: number; color: string; dash: boolean }[]
  }
}

/** The numbers of a field flight for the debrief. */
export interface FieldFlown {
  rows: FieldRow[]
  dvSpent: number
}

// ---------------------------------------------------------------------------
// The flight interface
// ---------------------------------------------------------------------------

export interface FieldFlight {
  readonly level: 'IX' | 'X' | 'XII' | 'XIII'
  /** J (Act XIII): release what the flight lets go (a smallsat, a rover); true when it did. Absent: the sim's own release. */
  release?(): boolean
  /** Before each stepped sim step: the guidance (burns, trims). */
  beforeStep(dt: number, input: PilotInput): void
  /** After each stepped sim step and after each coast. */
  afterStep(): void
  afterCoast(): void
  /** Sim time warp must come down for (the next burn), or Infinity. */
  nextEvent(): number
  /** The warp the session may use. */
  maxWarp(w: number): number
  checkGoal(): GoalCheck
  /** The win, or the way it can no longer be won, once decided. */
  verdict(): { outcome: 'success' | 'fail'; reason: FieldFail | null } | null
  dvToGoal(): number
  precision(): Partial<Record<FieldMetric, number>>
  flown(): FieldFlown
  hud(): FieldHud
  scene(): FieldScene
  card(type: SimEventType, ev: SimEvent, n: number): KeplerCard | null
}

/** What a field level starts with: extra sim options, the start state, and its flight. */
export interface FieldSetup {
  sim: Partial<SimOptions>
  r: Vec3
  v: Vec3
  keep: 'stage2' | 'kick' | 'none'
  create(sim: Simulation): FieldFlight
}

// ---------------------------------------------------------------------------
// Level hooks (levels.ts, session.ts)
// ---------------------------------------------------------------------------

export function isFieldLevel(level: Pick<LevelMeta, 'goal'>): boolean {
  return isFieldGoal(level.goal)
}

export function fieldSetup(level: LevelMeta, plan: FlightPlanChoice = {}, config?: VehicleConfig): FieldSetup | null {
  if (level.threeBody) return threeBodySetup(level, plan)
  if (level.nbody) return nbodySetup(level, plan)
  if (level.tour) return tourSetup(level, plan, config)
  if (level.binaryHop) return binaryHopSetup(level, plan)
  return null
}

export function fieldPreview(level: LevelMeta, plan: FlightPlanChoice = {}): FieldPreview | null {
  if (level.threeBody) return threeBodyPreview(level, plan)
  if (level.nbody) return nbodyPreview(level, plan)
  if (level.tour) return tourPreview(level, plan)
  if (level.binaryHop) return binaryHopPreview(level, plan)
  return null
}

export function fieldNeed(level: LevelMeta, plan: FlightPlanChoice = {}): Need | null {
  if (level.threeBody) return threeBodyNeed(level, plan)
  if (level.nbody) return nbodyNeed(level, plan)
  if (level.tour) return tourNeed(level, plan)
  if (level.binaryHop) return binaryHopNeed(level, plan)
  return null
}

export function validateField(level: LevelMeta, fail: (why: string) => never): void {
  if (!isFieldGoal(level.goal)) return
  // Act XIII: a mid-mission start (the start orbit is the level's own).
  if (level.tour) return validateTour(level, fail)
  if (level.start) fail('a three-body or n-body level sets its own start')
  if (level.threeBody) validateThreeBody(level, fail)
  else if (level.nbody) validateNBody(level, fail)
  else if (level.binaryHop) validateBinaryHop(level, fail)
  else fail('a three-body or n-body goal needs threeBody, nbody or binaryHop data')
}
