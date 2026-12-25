/**
 * Flight simulation in 3D, Earth-centred inertial frame (ECI): z along the
 * spin axis, the pad on the x–z plane at t = 0. Pure TypeScript, fixed-step RK4.
 *
 * One RK4 state carries:
 *  - translation: position, velocity, mass, loss integrals;
 *  - rotation: attitude quaternion and body angular velocity (rigid body,
 *    inertia from the live mass distribution);
 *  - liquid propellant in each tank: where the liquid sits along the tank
 *    (it settles toward the apparent gravity, and floats in free fall) and a
 *    lateral slosh pendulum (Abramson's first mode).
 *
 * Forces and torques: point-mass gravity; thrust with a gimballed liquid
 * engine; aerodynamics by strip theory (axial drag, slender-body normal force
 * at the nose, cross-flow drag along the body, so a tumbling body feels its
 * own rotation); slosh reaction; RCS. Uniform gravity exerts no torque about
 * the centre of mass: an uncontrolled rocket tumbles because the air pushes
 * on its nose, ahead of the CG, not because of the weight of its fuel.
 *
 * Body frame = the rocket model frame: +y up the axis (nose), +x and +z across.
 * Losses are integrated against the velocity relative to the rotating air, so
 * ideal Δv ≈ v_orbit − spin + gravity + drag + steering.
 */
import { ispAt } from './atmosphere'
import { airTop, BODIES, EARTH_ATMOSPHERE, type AtmosphereModel, type Body, type BodyId } from './bodies'
import { propagateConic, timeToRadius } from './conics'
import { shiftFrame, soiSafeStep, soiTransition, type PatchedOptions } from './patched'
import type { RailsPropagator } from './meanElements'
import type { Perturbation } from './perturbations'
import type { CoastModel } from './threeBodyCoast'
import { extendedAcceleration, gravityGradientTorque } from './extendedGravity'
import {
  CAPSULE,
  CHUTES,
  capsuleForce,
  chuteCdA,
  chuteInflation,
  chuteWindowOpen,
  heatFlux,
  type ChuteId,
  type ChuteState,
} from './capsule'
import { BOOSTER, BOOSTER_CDA, type BoosterBurn } from './booster'
import {
  canopyFull,
  createLanderState,
  FLOAT_FLOOR,
  FLOAT_STEP,
  FLOAT_WARP,
  LANDER_MIN_THROTTLE,
  LANDERS,
  landerDrag,
  landerHeatFlux,
  shellMass,
  type LanderState,
} from './lander'
import { ENTRY_INTERFACE } from './entry'
import {
  DEG,
  DT,
  G0,
  MAX_WARP_ATMOSPHERE,
  MAX_WARP_COAST,
  MAX_WARP_LOW_THRUST,
  MAX_WARP_VACUUM,
  MAX_WARP_VOYAGE,
  PAD_LATITUDE_DEG,
} from './constants'
import { RK4 } from './integrator'
import { LOW_THRUST_ACCEL, lowThrustStep, stepPointMass } from './lowThrust'
import { boosterAnglesFor, boosterLayoutFor, LAYOUT, liquidHeight, liquidRange, TANK_IDS, tankLength, type TankId } from './layout'
import { criticalSubmergence, feedCoverage, MAX_SURFACE_SLOPE, pendulumLength, RESIDUAL_FRACTION, SLOSH_ZETA as FLUID_ZETA, starveFactor, surfaceRise } from './fluid'
import { circularSpeed, elementsFromState, launchAzimuth, propagateKepler, timeOfFlight, type OrbitElements } from './orbit'
import { CD } from './parts'
import { RCS, RCS_AXIS_FORCE } from './rcs'
import {
  addScaled3,
  angle3,
  cross3,
  dot3,
  len3,
  normalize3,
  quatErrorVector,
  quatFromAxisAngle,
  quatFromBasis,
  quatMul,
  quatNormalize,
  quatRotate,
  quatRotateInv,
  reject3,
  rotateAxis3,
  rotateZ3,
  vec3,
  type Quat,
  type Vec3,
} from './vec3'
import {
  deltaVBudget,
  STAGE_IDS,
  type DeltaVBudget,
  type Stack,
  type StageId,
  type StageSpec,
  type VehicleSpec,
} from './vehicle'

export interface Environment {
  mu: number
  /** Planet (and atmosphere) rotation rate about +z, rad/s. */
  rotationRate: number
  atmosphere: boolean
}

export interface SimOptions {
  /** Target inclination: orients the pad and the autopilot's launch azimuth. */
  inclinationDeg?: number
  padLatitudeDeg?: number
  /** Orbit altitude the launch azimuth is planned for, m. */
  targetAltitude?: number
  env?: Partial<Environment>
  /** Perfectly true, evenly burning strap-on boosters (textbook checks only). */
  idealBoosters?: boolean
  /** Central body at the start (default the Earth): μ, radius, spin and air come from it (sim/bodies.ts). */
  body?: BodyId
  /** Patched conics (Act VI): the epoch and the bodies whose spheres of influence the flight may cross. */
  patched?: PatchedOptions
  /**
   * Propellant feed model (sim/fluid.ts). 'classic' (default): a liquid engine burns while its
   * propellant sits on the tank bottom. 'full': the outlet must also be covered (slosh tilts the
   * surface; an uncovered outlet starves the engine), an unusable residual stays in each tank, and
   * the slosh damping is the vehicle's: bare walls or baffles.
   */
  fluid?: 'classic' | 'full'
  /**
   * Act XI · 38: the vehicle as an extended body (sim/extendedGravity.ts): gravity at its centre
   * of mass plus the quadrupole pull, and the gravity-gradient torque. For a stack not small next
   * to its distance from the body's centre (50 m tall on a 500 m rock). Default off: a point at the reference.
   */
  extendedGravity?: boolean
}

export interface StageState {
  attached: boolean
  ignited: boolean
  fuel: number
}

export type StageStatus = 'ready' | 'burning' | 'shutdown' | 'separated'

export type SimEventType =
  | 'ignition'
  | 'liftoff'
  | 'maxq'
  | 'booster-burnout'
  | 'booster-sep'
  | 'meco'
  | 'stage-sep'
  | 'fairing-sep'
  | 'seco'
  /** A liquid stage that has cut off burns again (a planned burn from orbit). */
  | 'relight'
  | 'payload-sep'
  | 'kick-ignition'
  | 'kick-burnout'
  /** The satellite's own thrusters start and stop a burn (each burn: they pulse on and off at will). */
  | 'thrusters-on'
  | 'thrusters-off'
  /** The capsule's retro pack: fire, burnout, dropped from the heat shield. */
  | 'retro-fire'
  | 'retro-burnout'
  | 'retro-sep'
  /** The capsule passes 120 km going down (γ and speed there). */
  | 'entry-interface'
  /** Stagnation heat flux has peaked. */
  | 'peak-heating'
  | 'drogue'
  | 'mains'
  /** A canopy opened (or flew) outside its Mach / q window and tore. */
  | 'chute-torn'
  /** The capsule is down on the water, slowly enough to survive. */
  | 'splashdown'
  /** Stage 1 on its way home (Act IV · 4.4): its three burns, and down on its legs. */
  | 'boostback'
  | 'entry-burn'
  | 'landing-burn'
  | 'touchdown'
  /** Act V: a translation burn on the RCS quads starts and stops. */
  | 'rcs-on'
  | 'rcs-off'
  /** Act V · 5.3: the first range/angle fix on the target. */
  | 'first-fix'
  /** Act V: the chaser reaches its hold point near the target. */
  | 'arrival'
  /** Act V · 5.4: final approach begins, and the docking ports touch. */
  | 'approach'
  | 'contact'
  | 'crash'
  | 'breakup'
  | 'abort'
  | 'ullage'
  /** Patched conics (Act VI): into a body's sphere of influence, out of one (`body` says which), closest approach in one. */
  | 'soi-enter'
  | 'soi-exit'
  | 'periapsis'
  /** A departure stage (liquid, in the kick slot) starts and ends a burn; it can relight. */
  | 'departure-ignition'
  | 'departure-cutoff'
  /** Act VII landers: a canopy opens, the heat shield drops, the lander falls free of its backshell (or the back cover goes), the descent engine first lights, the ascent stage is in orbit. */
  | 'parachute'
  | 'shield-sep'
  | 'backshell-sep'
  | 'descent-engine'
  | 'insertion'
  /** Full-fluid levels: gas reaches a liquid engine's pumps (its outlet uncovered) and thrust drops; then the feed is covered again. */
  | 'starve'
  | 'feed-restored'

export interface SimEvent {
  type: SimEventType
  /** Sim time and mission elapsed time, s. */
  t: number
  met: number
  alt: number
  speed: number
  mass: number
  /** Dynamic pressure, Pa (Max-Q carries the peak). */
  q: number
  /** Mass before and after the burn that just ended (for Δv cards). */
  m0?: number
  mf?: number
  stage?: StageId
  /** Impact or breakup details. */
  impactSpeed?: number
  qAlpha?: number
  /** Capsule: the canopy concerned, stagnation heat flux (W/m²), flight-path angle (deg), Mach. */
  chute?: ChuteId
  heatFlux?: number
  gammaDeg?: number
  mach?: number
  /** Patched conics: the body whose sphere of influence was entered or left, or passed closest to. */
  body?: BodyId
}

export type DebrisKind = 'booster' | 's1' | 's2' | 'kick' | 'fairing' | 'payload'

export interface Debris {
  id: number
  kind: DebrisKind
  /** Booster angle around the core / fairing side (±1), for the visuals. */
  slot: number
  r: Vec3
  v: Vec3
  mass: number
  /** Propellant still aboard, kg (sizes the explosion on impact). */
  fuel: number
  cdA: number
  landed: boolean
  /** Sim time of separation. */
  t0: number
  /** Attitude at separation and the tumble rate (body frame, rad/s). */
  q0: Quat
  w: Vec3
  /** The piece left the stack as part of a breakup, not a planned separation. */
  wreck: boolean
}

export interface Explosion {
  id: number
  t: number
  /** Inertial position at time t (on or above the ground). */
  r: Vec3
  /** Propellant involved, kg. */
  fuel: number
  /** Dry mass involved, kg. */
  mass: number
  kind: 'impact' | 'breakup'
  /** Exploded in the air (breakup), so it does not stick to the ground. */
  airborne: boolean
  v: Vec3
}

export interface Attitude {
  /** Axis elevation above local horizontal, rad (π/2 = vertical). Measured. */
  pitch: number
  /** Axis heading relative to the flight reference heading, rad, + right. Measured. */
  yaw: number
  /** Roll about the axis from the zero-roll attitude (body +z to the right of the heading), rad. Measured. */
  roll: number
  /** Angle of attack: axis vs air-relative velocity, rad. Measured. */
  alpha: number
  /** Commanded (SAS / autopilot hold). */
  pitchTarget: number
  yawTarget: number
  rollTarget: number
}

export interface Losses {
  gravity: number
  drag: number
  steering: number
}

/** Liquid propellant in one tank. */
export interface LiquidState {
  /** Centroid of the liquid along the vehicle axis, m (station), and its speed relative to the tank. */
  u: number
  du: number
  /** Lateral slosh displacement (body x, z), m, and rate. */
  dx: number
  dz: number
  ddx: number
  ddz: number
  /** Liquid covers the engine feed (sits on the tank bottom). */
  settled: boolean
}

export interface SimState {
  t: number
  /** The central body: r and v are relative to its centre (patched conics switch it at sphere-of-influence crossings). */
  body: BodyId
  liftoffT: number | null
  r: Vec3
  v: Vec3
  /** Body → inertial attitude, and body angular velocity, rad/s. */
  q: Quat
  w: Vec3
  /** Held on the pad until thrust beats weight. */
  landed: boolean
  crashed: boolean
  /** Why the flight ended badly. */
  failure: null | 'impact' | 'breakup'
  aborted: boolean
  stages: Record<StageId, StageState>
  liquid: Record<TankId, LiquidState>
  /** Liquid stage waiting on an ullage burn before it can light. */
  ullage: StageId | null
  fairingAttached: boolean
  payloadDeployed: boolean
  /** Act XIII: payload mass already released or set down (smallsats off the dispenser, a rover on the ground), kg. */
  payloadReleased?: number
  /** Liquid throttle, 0..1. Solids ignore it. */
  throttle: number
  attitude: Attitude
  sas: boolean
  /** Set by the autopilot each step while it is flying (it needs attitude hold). */
  guided: boolean
  losses: Losses
  /** ∫ T/m dt: Δv the engines have delivered, m/s. */
  dvSpent: number
  qMax: number
  qMaxT: number
  maxQPassed: boolean
  /** Highest q·α so far (Pa·rad), for the structural margin read-out. */
  qAlphaMax: number
  /** Burning flags at the end of the last step, for event edges. */
  wasBurning: Record<StageId, boolean>
  /** Mass when each stage's current burn began. */
  burnStartMass: Record<StageId, number>
  events: SimEvent[]
  debris: Debris[]
  explosions: Explosion[]
  nextId: number
  /** Centre of mass station, m (for the views). */
  cg: number
  capsule: CapsuleState
  booster: BoosterState
  /** Act V: the second vehicle (the target), coasting on its own two-body orbit. Absent on every other level. */
  target?: TargetState
  /** Act V: translation RCS command, body x, y (the axis), z, each −1..1 (a pulse duty cycle). Absent: off. */
  translate?: Vec3
  /** Act VII: a lander or entry probe on its own (sim/lander.ts). Absent on every other level. */
  lander?: LanderState
  /** Full-fluid levels: each tank's engine is losing thrust to an uncovered outlet. Absent in the classic model. */
  starved?: Record<TankId, boolean>
}

/** The target of a rendezvous (Act V): a passive vehicle on its own orbit, inertial m and m/s. */
export interface TargetState {
  r: Vec3
  v: Vec3
}

/**
 * Stage 1 flying home on its own (Act IV · 4.4): its burns, the grid-fin
 * command, the legs and the touchdown.
 */
export interface BoosterState {
  active: boolean
  /** Engines lit for the burn now (of nine). */
  engines: number
  burn: BoosterBurn | null
  /** Δv each burn has delivered, m/s (∫T/m), and the propellant it used, kg (the burn under way not yet added). */
  burnDv: Record<BoosterBurn, number>
  burnFuel: Record<BoosterBurn, number>
  burnStartDv: number
  burnStartFuel: number
  /** Legs out (they open with the landing burn). */
  legs: boolean
  /** Lift asked of the grid fins: inertial, as a fraction of the drag (at most BOOSTER.finLD), turned across the airflow. */
  fins: Vec3
  /** Standing on its legs. */
  landed: boolean
  /** At touchdown: vertical and sideways speed, m/s, and tilt from vertical, deg. */
  touchdown: { vertical: number; horizontal: number; tiltDeg: number } | null
  /** Sensed acceleration now and its peak, g; peak dynamic pressure, Pa. */
  g: number
  peakG: number
  peakQ: number
  /** Altitude the landing burn lit at, m; where the speed reached zero above the ground with the engines at their floor, m (null: did not). */
  landingAlt: number | null
  stoppedAlt: number | null
}

/**
 * The capsule's entry (Act IV): lift pointing, heating, loads, parachutes.
 * Read-outs are measured at the end of each step from the same force model
 * the integrator used.
 */
export interface CapsuleState {
  /** Bank angle φ of the lift vector, rad (0: lift up, + to the right), and where it is rolling to. */
  bank: number
  bankTarget: number
  chutes: Record<ChuteId, ChuteState>
  /** Stagnation heat flux now and its peak, W/m²; heat load so far, J/m². */
  heatFlux: number
  peakHeatFlux: number
  heatLoad: number
  /** Sensed deceleration now, g; its peak before any canopy (entry) and under the canopies. */
  g: number
  peakG: number
  canopyG: number
  /** Mach and dynamic pressure now (Pa). */
  mach: number
  q: number
  /** At 120 km going down: inertial flight-path angle, deg, and speed, m/s (null until then). */
  entryGammaDeg: number | null
  entrySpeed: number | null
  /** Lowest altitude so far, m (a skip-out climbs back out of the air after it). */
  minAltitude: number
  peakHeatingPassed: boolean
  /** Sim time the retro pack burned out (it drops a few seconds later). */
  retroBurnoutT: number | null
  /** Down on the water: speed at contact, m/s. */
  splashed: boolean
  splashSpeed: number | null
}

/** Player attitude input, each in −1..1 (pitch + = up toward vertical, yaw + = right, roll + = right). */
export interface PilotInput {
  pitch: number
  yaw: number
  roll: number
  /** Act V: translation RCS keys, each −1/0/+1: [fore, up, right]. */
  translate?: Vec3
}

export const NO_INPUT: PilotInput = { pitch: 0, yaw: 0, roll: 0 }

// ---------------------------------------------------------------------------
// Physical constants of the model
// ---------------------------------------------------------------------------

/** Structural limit on q·α (aerodynamic bending), Pa·rad: 150 kPa·deg. */
export const Q_ALPHA_LIMIT = 150_000 * DEG
/** Gimbal range of the liquid engines, rad. */
const GIMBAL_MAX = 6 * DEG
/** RCS torque per axis, N·m. */
const RCS_TORQUE = 25_000
/** Ullage thrusters push the stack forward at ≈ 0.1 g while propellant settles, m/s². */
export const ULLAGE_ACCEL = 1.0
/** Cross-flow drag coefficient of a cylinder. */
const CD_CROSS = 1.2
/**
 * Strap-on solids are never perfectly true: each nozzle is canted a little
 * (same body direction for all, from the attach fittings) and the pair burn
 * a little unevenly (the total stays the same). Guidance cancels the torque
 * with the liquid gimbal; after an abort nothing does.
 */
const SOLID_MISALIGN = 0.3 * DEG
const SOLID_MISALIGN_DIR = 0.6
const SOLID_IMBALANCE = 0.02
/** Booster thrust acts at its nozzle throat, m above station 0. */
const BOOSTER_THROAT_X = 0.8
/** Slosh: first-mode root, damping ratio (baffles), floor damping 1/s. */
const XI1 = 1.841
const SLOSH_ZETA = 0.06
const SLOSH_C0 = 0.15
/** Axial liquid motion damping, 1/s. */
const LIQUID_C = 0.4
/** Liquid this close to the tank bottom still feeds the engine, m. */
const FEED_GAP = 0.25
/** Below this axial specific force nothing holds the propellant on a tank bottom (free fall), m/s². */
const FLOAT_ACCEL = 1e-3

/** Attitude control: attitude → rate gain (1/s), rate → acceleration gain (1/s), rate limits. */
const K_ANGLE = 0.7
const K_RATE = 2.6
const MAX_RATE = 8 * DEG
const MAX_ROLL_RATE = 12 * DEG
/** Pilot input rates. */
const PILOT_RATE = 5 * DEG
const PILOT_ROLL_RATE = 15 * DEG
/** Within 1° of straight up, SAS yaw input is ignored (no heading to turn). */
const VERTICAL_NO_YAW = 89 * DEG
const SAS_YAW_TAU = 3
/** Capsule: the pilot's bank command moves this fast (the capsule itself rolls at CAPSULE.bankRate). */
const PILOT_BANK_RATE = 30 * DEG
/** The spent retro pack drops from the heat shield this long after burnout, s. */
const RETRO_SEP_DELAY = 3
/** The air turns the capsule to its trim attitude within ~2 s once q passes this, Pa. */
const TRIM_FULL_Q = 300
const TRIM_TAU = 2
/** Act VII: warp while a lander stands on the surface waiting for its launch window (stepped). */
const LANDER_SURFACE_WARP = 100
/** Act VII: the air turns a craft in its shell (or under a canopy) into the airflow this fast once q is up, rad/s. */
const AIR_TURN_RATE = 90 * DEG
/** Rails coasting stays this far above the top of the air, m. */
const RAILS_AIR_MARGIN = 1_000

// RK4 state layout
const RX = 0, VX = 3, M = 6, LG = 7, LD = 8, LS = 9, DVI = 10, QW = 11, WX = 15
const TANK0 = 18 // per tank: U, DU, DX, DZ, DDX, DDZ
const N_STATE = TANK0 + 12

interface TankProps {
  present: boolean
  mass: number
  fill: number
  h: number
  /** Slosh mass, pendulum length, station of the slosh mass. */
  ms: number
  L: number
}

interface Strip {
  x: number
  /** Projected width (diameter × count), m, and strip length, m. */
  w: number
  len: number
}

interface MassProps {
  m: number
  cg: number
  I: Vec3
  bottom: number
  top: number
  /** Axial Cd·A, m², reference area of the core, m², nose centre of pressure station, m. */
  cdA: number
  sRef: number
  /** Base area facing the air in tail-first flight (core plus boosters), m². */
  sBase: number
  noseCp: number
  strips: Strip[]
  tanks: Record<TankId, TankProps>
}

const STRIPS_CORE = 6
const STRIPS_BOOSTER = 3

export class Simulation {
  readonly spec: VehicleSpec
  readonly env: Environment
  /** Target inclination and the pad latitude, rad. */
  readonly inclination: number
  readonly padLatitude: number
  /** Launch azimuth (from north, clockwise) of the pad's planned ascent, rad. */
  readonly launchHeading: number
  state: SimState

  private readonly rk = new RK4(N_STATE)
  private readonly y = new Float64Array(N_STATE)
  private readonly debrisRk = new RK4(6)
  private readonly dy = new Float64Array(6)

  // Per-step values held through the RK4 stages (zero-order hold, like flight software).
  private burnMdot: Record<StageId, number> = { boosters: 0, s1: 0, s2: 0, kick: 0, sat: 0 }
  private mdotTotal = 0
  private mp: MassProps
  /** Gimbal: lateral thrust fraction (body x, z) of the liquid engine. */
  private gimbalX = 0
  private gimbalZ = 0
  private rcs = vec3()
  private ullageF = 0
  private lastWdot = vec3()
  private debrisCdA = 0
  private debrisMass = 1
  /** Capsule, held over a step: canopy drag area (m²) and whether the body still makes lift. */
  private chuteDrag = 0
  private liftOn = true
  /** Stage 1 alone on its way home, held over a step. */
  private boosterOn = false
  /** Act VII: a lander flying on its own, held over a step; coarse steps under a canopy. */
  private landerOn = false
  private readonly floatRk = new RK4(6)
  private readonly fy = new Float64Array(6)
  /** Translation RCS this step: body-frame force, N, its size, and the hydrazine it burns, kg/s. */
  private readonly rcsF = vec3()
  private rcsMag = 0
  private rcsMdot = 0
  private readonly opts: SimOptions
  /** Full-fluid model (sim/fluid.ts), the slosh damping ratio flown, and each tank's thrust share held over a step. */
  private readonly full: boolean
  private readonly zeta: number
  private readonly feed: Record<TankId, number> = { s1: 1, s2: 1 }

  // Scratch.
  private readonly t1 = vec3()
  private readonly t2 = vec3()
  private readonly aeroF = vec3()
  private readonly aeroT = vec3()
  private readonly a1 = vec3()
  private readonly a2 = vec3()
  private readonly a3 = vec3()
  private readonly h1 = vec3()
  private readonly h2 = vec3()
  private readonly h3 = vec3()

  /**
   * Extra accelerations added in the equations of motion (J₂, third bodies,
   * sails …), each evaluated at every RK4 stage. While any is active and not
   * railsSafe, the sim stays off rails (see sim/perturbations.ts).
   */
  perturbations: Perturbation[] = []
  /**
   * Acts IX–X: coasting integrates the full equations (central gravity plus the
   * perturbations) on an adaptive integrator in place of Kepler rails (null: rails).
   */
  coaster: CoastModel | null = null
  /** Patched conics: the epoch and the bodies in play (null: one body, the start one, for the whole flight). */
  readonly patched: PatchedOptions | null
  private readonly pertAcc = vec3()
  private readonly pertR = vec3()
  private readonly pertV = vec3()
  /** Act XI · 38: extended-body gravity and its torque (opts.extendedGravity). */
  private readonly extended: boolean
  private readonly ggR = vec3()
  private readonly ggT = vec3()

  constructor(spec: VehicleSpec, opts: SimOptions = {}) {
    this.spec = spec
    this.opts = opts
    this.full = opts.fluid === 'full'
    this.zeta = this.full ? (spec.config.baffles ? FLUID_ZETA.baffled : FLUID_ZETA.bare) : SLOSH_ZETA
    this.inclination = (opts.inclinationDeg ?? 51.6) * DEG
    this.padLatitude = (opts.padLatitudeDeg ?? PAD_LATITUDE_DEG) * DEG
    const b = BODIES[opts.body ?? 'earth']
    this.env = { mu: b.mu, rotationRate: b.rotationRate, atmosphere: b.atmosphere !== null, ...opts.env }
    this.patched = opts.patched ?? null
    this.idealBoosters = opts.idealBoosters ?? false
    this.extended = opts.extendedGravity === true
    if (this.extended) {
      // On rails the stack coasts as a point (two-body): the gradient terms are a few per cent of the pull there.
      this.perturbations.push({
        id: 'extended-gravity',
        railsSafe: true,
        accel: (r, _v, _t, out) => extendedAcceleration(this.env.mu, r, this.state.q, this.mp.I, this.mp.m, out),
      })
    }
    this.launchHeading = plannedLaunchHeading(
      this.inclination,
      this.padLatitude,
      b.radius + (opts.targetAltitude ?? 200_000),
      this.env,
      b.radius,
    )
    this.state = this.initialState()
    this.mp = this.massProps()
    this.state.cg = this.mp.cg
  }

  private initialState(): SimState {
    const stage = (st: StageSpec | null): StageState => ({ attached: Boolean(st), ignited: false, fuel: st ? st.fuelMass : 0 })
    const liquid = (id: TankId): LiquidState => {
      const spec = this.spec[id]
      const [lo] = liquidRange(id, spec.fuelMass / spec.fuelCapacity)
      return { u: lo, du: 0, dx: 0, dz: 0, ddx: 0, ddz: 0, settled: true }
    }
    const s: SimState = {
      t: 0,
      body: this.opts.body ?? 'earth',
      liftoffT: null,
      r: vec3(),
      v: vec3(),
      q: [1, 0, 0, 0],
      w: vec3(),
      landed: true,
      crashed: false,
      failure: null,
      aborted: false,
      stages: { boosters: stage(this.spec.boosters), s1: stage(this.spec.s1), s2: stage(this.spec.s2), kick: stage(this.spec.kick), sat: stage(this.spec.sat) },
      liquid: { s1: liquid('s1'), s2: liquid('s2') },
      ullage: null,
      ...(this.full && { starved: { s1: false, s2: false } }),
      fairingAttached: true,
      payloadDeployed: false,
      throttle: 1,
      attitude: { pitch: Math.PI / 2, yaw: 0, roll: 0, alpha: 0, pitchTarget: Math.PI / 2, yawTarget: 0, rollTarget: 0 },
      sas: true,
      guided: false,
      losses: { gravity: 0, drag: 0, steering: 0 },
      dvSpent: 0,
      qMax: 0,
      qMaxT: 0,
      maxQPassed: false,
      qAlphaMax: 0,
      wasBurning: { boosters: false, s1: false, s2: false, kick: false, sat: false },
      burnStartMass: { boosters: 0, s1: 0, s2: 0, kick: 0, sat: 0 },
      events: [],
      debris: [],
      explosions: [],
      nextId: 1,
      cg: 0,
      capsule: {
        bank: 0,
        bankTarget: 0,
        chutes: { drogue: { phase: 'stowed', t0: 0 }, mains: { phase: 'stowed', t0: 0 } },
        heatFlux: 0,
        peakHeatFlux: 0,
        heatLoad: 0,
        g: 0,
        peakG: 0,
        canopyG: 0,
        mach: 0,
        q: 0,
        entryGammaDeg: null,
        entrySpeed: null,
        minAltitude: Infinity,
        peakHeatingPassed: false,
        retroBurnoutT: null,
        splashed: false,
        splashSpeed: null,
      },
      booster: {
        active: false,
        engines: this.spec.s1.engineCount,
        burn: null,
        burnDv: { boostback: 0, entry: 0, landing: 0 },
        burnFuel: { boostback: 0, entry: 0, landing: 0 },
        burnStartDv: 0,
        burnStartFuel: 0,
        legs: false,
        fins: vec3(),
        landed: false,
        touchdown: null,
        g: 0,
        peakG: 0,
        peakQ: 0,
        landingAlt: null,
        stoppedAlt: null,
      },
    }
    this.state = s
    this.holdOnPad()
    return s
  }

  /** Put the sim into a given inertial state, attitude along the velocity (tests, scenarios). */
  setOrbitState(r: Readonly<Vec3>, v: Readonly<Vec3>) {
    const s = this.state
    s.r = [r[0], r[1], r[2]]
    s.v = [v[0], v[1], v[2]]
    s.landed = false
    s.liftoffT ??= s.t
    s.attitude.pitchTarget = 0
    s.attitude.yawTarget = 0
    this.targetQuat(s.q)
    s.w = vec3()
  }

  /**
   * Begin in orbit with only the upper stage: boosters, Stage 1 and the
   * fairing are already gone (no debris, no events), engines off, nose along
   * the velocity. Mission time starts here. `keep`: what is left under the
   * payload: Stage 2 (and anything on it), only the kick-slot stage (a capsule
   * on its retro pack), or nothing (a satellite on its own thrusters).
   */
  startInOrbit(r: Readonly<Vec3>, v: Readonly<Vec3>, keep: 'stage2' | 'kick' | 'none' = 'stage2') {
    const s = this.state
    s.stages.boosters.attached = false
    s.stages.s1.attached = false
    // A satellite already on station, a capsule on its own: Stage 2 is long gone.
    if (keep !== 'stage2') s.stages.s2.attached = false
    if (keep === 'none') s.stages.kick.attached = false
    s.fairingAttached = false
    s.throttle = 1
    this.setOrbitState(r, v)
    if (this.capsuleMode()) {
      // Heat shield forward (the axis, apex to shield reversed, against the velocity): the retro
      // pack on the shield then fires its exhaust ahead and brakes the capsule.
      s.attitude.yawTarget = Math.PI
      this.targetQuat(s.q)
    }
    s.liftoffT = s.t
    this.mp = this.massProps()
    s.cg = this.mp.cg
  }

  /**
   * Stage 1 separates and turns for home (Act IV · 4.4): engines off, Stage 2
   * and everything above it fly on (as a piece that falls on its own, far
   * downrange), and from here the sim follows the booster alone.
   */
  startBoosterReturn(): boolean {
    const s = this.state
    if (!s.stages.s1.attached || s.stages.boosters.attached || s.crashed || s.landed) return false
    s.throttle = 0
    let rest = this.spec.payloadMass + (s.fairingAttached ? this.spec.fairingMass : 0)
    let fuel = 0
    for (const id of ['s2', 'kick', 'sat'] as const) {
      const st = s.stages[id]
      const spec = this.stageSpec(id)
      if (st.attached && spec) {
        rest += spec.dryMass + st.fuel
        fuel += st.fuel
      }
      st.attached = false
    }
    s.fairingAttached = false
    this.spawnDebris('s2', 0, rest, fuel, this.spec.coreCdA, this.axis(), 3, [0.01, 0.0, 0.015])
    s.booster.active = true
    this.mp = this.massProps()
    s.cg = this.mp.cg
    this.emit('stage-sep')
    return true
  }

  // -------------------------------------------------------------------------
  // Act VII: landers and entry probes (sim/lander.ts)
  // -------------------------------------------------------------------------

  /**
   * Begin a lander level in flight: in orbit or on the way into the air,
   * with only the craft itself (its descent stage in the kick slot, its
   * ascent stage on the satellite slot). In a shell it starts trimmed into
   * the airflow; otherwise nose along the velocity.
   */
  startLander(r: Readonly<Vec3>, v: Readonly<Vec3>) {
    const kind = this.spec.config.lander?.kind
    if (!kind) return
    this.startInOrbit(r, v, this.spec.kick ? 'kick' : 'none')
    const s = this.state
    s.lander = createLanderState(kind, LANDERS[kind].canopies.map((c, i) => (i === LANDERS[kind].canopies.length - 1 && this.spec.config.lander?.chuteM ? this.spec.config.lander.chuteM : c.diameter)))
    if (s.lander.shield) {
      const vr = this.relativeVelocity(vec3())
      s.q = turnAxisToward(s.q, normalize3([-vr[0], -vr[1], -vr[2]]), Math.PI)
    }
    this.mp = this.massProps()
    s.cg = this.mp.cg
  }

  /**
   * Begin a lander level on the surface (the ascent stage on its own, the
   * descent stage left below as its launch platform): standing at the pad
   * latitude, turning with the body, until the engine lifts it.
   */
  startLanderOnSurface() {
    const kind = this.spec.config.lander?.kind
    if (!kind) return
    const s = this.state
    for (const id of ['boosters', 's1', 's2', 'kick'] as const) s.stages[id].attached = false
    s.fairingAttached = false
    s.throttle = 1
    s.lander = createLanderState(kind, [])
    this.holdOnPad()
    this.mp = this.massProps()
    s.cg = this.mp.cg
  }

  /** A lander or entry probe is flying (Act VII). */
  landerMode(): boolean {
    return this.state.lander !== undefined
  }

  /** Lander: the axis the flight computer turns toward (inertial unit vector), or null to fly the attitude targets. */
  setLanderAim(d: Readonly<Vec3> | null) {
    const l = this.state.lander
    if (!l) return
    if (!d) {
      l.aim = null
      return
    }
    const n = len3(d)
    l.aim = n > 1e-9 ? [d[0] / n, d[1] / n, d[2] / n] : null
  }

  /** Lander: coarse steps under a canopy stop this high above the ground (the guidance's next action is below it), m. */
  setLanderFloatFloor(h: number) {
    if (this.state.lander) this.landerFloor = Math.max(FLOAT_FLOOR, h)
  }

  private landerFloor = FLOAT_FLOOR

  /**
   * Open the next canopy (in the air only). Opened outside its Mach / q
   * window it tears at once. A later canopy cuts the one before it away; the
   * first may pull the backshell off with it (Titan's back cover).
   */
  deployCanopy(): number | null {
    const s = this.state
    const l = s.lander
    if (!l || l.landed || s.crashed || !this.env.atmosphere || this.altitude >= this.airTop) return null
    const i = l.canopies.findIndex((c) => c.phase === 'stowed')
    if (i < 0) return null
    const spec = LANDERS[l.kind].canopies[i]!
    // A canopy rides on the backshell: once that is gone, so are the canopies still in it.
    if (i === 0 && !l.backshell && !spec.releasesBackshell) return null
    for (let j = 0; j < i; j++) if (l.canopies[j]!.phase === 'open') l.canopies[j]!.phase = 'cut'
    l.canopies[i] = { phase: 'open', t0: s.t }
    if (spec.releasesBackshell && l.backshell) this.dropBackshell(false)
    this.emit('parachute', { mach: l.mach })
    if (l.mach > spec.machMax || l.q > spec.qMax) this.tearCanopy(i)
    return i
  }

  private tearCanopy(i: number) {
    const l = this.state.lander!
    l.canopies[i]!.phase = 'torn'
    this.emit('chute-torn', { mach: l.mach })
  }

  /** Drop the heat shield (under a canopy, or whenever the pilot asks): it falls away below. */
  jettisonShield(): boolean {
    const s = this.state
    const l = s.lander
    const a = l ? LANDERS[l.kind].aeroshell : null
    if (!l || !a || !l.shield || l.landed || s.crashed) return false
    l.shield = false
    l.shieldT = s.t
    const area = (Math.PI * a.diameter * a.diameter) / 4
    this.spawnDebris('kick', 0, a.shieldMass, 0, 1.2 * area, this.axis(), -2, [0.2, 0.05, 0.3])
    this.emit('shield-sep')
    // Out of the shell's front the legs can open (Kite).
    if (l.kind === 'kite') l.legs = true
    return true
  }

  /**
   * The lander falls free of its backshell, which flies on under its canopy
   * (Mars); or the back cover goes with the first canopy (Titan).
   */
  separateBackshell(): boolean {
    const l = this.state.lander
    if (!l || !l.backshell || l.shield || l.landed || this.state.crashed) return false
    this.dropBackshell(true)
    return true
  }

  private dropBackshell(withCanopies: boolean) {
    const s = this.state
    const l = s.lander!
    const a = LANDERS[l.kind].aeroshell!
    l.backshell = false
    l.backshellT = s.t
    let cdA = a.backshellCd * ((Math.PI * a.diameter * a.diameter) / 4)
    if (withCanopies) {
      // The canopy stays with the backshell (and slows it): the lander drops away from both.
      l.canopies.forEach((c, i) => {
        if (c.phase === 'open') {
          cdA += (LANDERS[l.kind].canopies[i]!.cd * Math.PI * (l.canopyD[i] ?? 0) ** 2) / 4
          c.phase = 'cut'
        }
      })
    }
    this.spawnDebris('fairing', 1, a.backshellMass, 0, cdA, this.axis(), withCanopies ? 1 : 3, [0.05, 0.02, 0.04])
    this.emit('backshell-sep')
  }

  /**
   * Space on a lander: the canopies, the heat shield and the backshell in
   * their order, then the lander's own engine.
   */
  private landerStage(): string {
    const s = this.state
    const l = s.lander!
    if (l.landed) return 'none'
    if (LANDERS[l.kind].aeroshell) {
      const i = l.canopies.findIndex((c) => c.phase === 'stowed')
      if (i === 0) return this.deployCanopy() !== null ? 'parachute' : 'none'
      if (l.shield) return this.jettisonShield() ? 'shield' : 'none'
      if (i > 0) return this.deployCanopy() !== null ? 'parachute' : 'none'
      if (l.backshell) return this.separateBackshell() ? 'backshell' : 'none'
    }
    const k = s.stages.kick
    if (k.attached) return !k.ignited && k.fuel > 0 && this.ignite() ? 'ignite' : 'none'
    const sat = s.stages.sat
    if (sat.attached && !sat.ignited && sat.fuel > 0) return this.ignite() ? 'ignite' : 'none'
    return 'none'
  }

  /** Highest warp for a lander: on the surface waiting, floating under a canopy, in the air, on rails in orbit. */
  private landerMaxWarp(): number {
    const s = this.state
    if (s.lander!.landed || s.crashed) return MAX_WARP_VACUUM
    // Standing on the surface for the launch window: nothing moves but the clock.
    if (s.landed) return LANDER_SURFACE_WARP
    if (this.landerFloating()) return FLOAT_WARP
    if (this.altitude < this.airTop) return MAX_WARP_VACUUM
    return this.canCoastOnRails() ? MAX_WARP_COAST : MAX_WARP_VACUUM
  }

  /**
   * Hanging steady under a full canopy, engines off, well above the floor:
   * slow, smooth motion that coarse steps carry exactly enough.
   */
  landerFloating(): boolean {
    const s = this.state
    const l = s.lander
    if (!l || l.landed || s.landed || s.crashed || s.aborted || !this.env.atmosphere) return false
    if (this.altitude >= this.airTop || this.altitude <= this.landerFloor) return false
    if (STAGE_IDS.some((id) => this.isBurning(id)) || l.mach > 0.9 || l.shield) return false
    return canopyFull(l, s.t)
  }

  /**
   * Float under the canopy for dt seconds: point-mass RK4 (gravity and the
   * same drag as stepped flight) in steps of at most FLOAT_STEP s, stopping
   * at the floor. Debris falls on with it.
   */
  private floatOnRails(dt: number): boolean {
    const s = this.state
    const y = this.fy
    let left = dt
    for (let guard = 0; left > 1e-9 && guard < 100_000; guard++) {
      const h = Math.min(FLOAT_STEP, left)
      this.floatMass = this.mass()
      y[0] = s.r[0]; y[1] = s.r[1]; y[2] = s.r[2]; y[3] = s.v[0]; y[4] = s.v[1]; y[5] = s.v[2]
      this.floatRk.step(this.floatDeriv, s.t, y, h)
      s.r = [y[0]!, y[1]!, y[2]!]
      s.v = [y[3]!, y[4]!, y[5]!]
      s.t += h
      left -= h
      this.stepDebris(h)
      this.stepTarget(h)
      if (this.altitude <= this.landerFloor || len3(s.r) < this.radius) break
    }
    this.landerAfterStep(0)
    this.measureAttitude()
    return true
  }

  private floatMass = 1

  private readonly floatDeriv = (t: number, y: Float64Array, out: Float64Array): void => {
    const x = y[0]!, yy = y[1]!, z = y[2]!, vx = y[3]!, vy = y[4]!, vz = y[5]!
    const r = Math.hypot(x, yy, z)
    const g = this.env.mu / (r * r)
    const w = this.env.rotationRate
    const vr = this.a2
    vr[0] = vx + w * yy
    vr[1] = vy - w * x
    vr[2] = vz
    const F = this.a3
    landerDrag(this.air, r - this.radius, vr, this.state.lander!, t, F)
    out[0] = vx; out[1] = vy; out[2] = vz
    out[3] = (-g * x) / r + F[0] / this.floatMass
    out[4] = (-g * yy) / r + F[1] / this.floatMass
    out[5] = (-g * z) / r + F[2] / this.floatMass
  }

  /**
   * After the step: the attitude (the air turns a craft in its shell or
   * under a canopy into the airflow; otherwise the flight computer turns it
   * at its slew rate), then the read-outs from the same force model (Mach,
   * q, sensed g, heating) and canopies torn outside their windows.
   */
  private landerAfterStep(dt: number) {
    const s = this.state
    const l = s.lander!
    const spec = LANDERS[l.kind]
    const alt = this.altitude
    const vr = this.relativeVelocity(this.t1)
    const F = this.aeroF
    const a = this.env.atmosphere ? landerDrag(this.air, alt, vr, l, s.t, F) : { rho: 0, speed: len3(vr), q: 0, mach: 0 }
    if (!this.env.atmosphere) F[0] = F[1] = F[2] = 0
    if (!s.landed) {
      const hanging = a.q > 0.05 && a.speed > 1 && (l.shield || l.backshell || l.canopies.some((c) => c.phase === 'open'))
      if (hanging) {
        // Shield first, or hanging below the canopy: the axis (the engine end down) against the airflow.
        const d = normalize3([-vr[0], -vr[1], -vr[2]], this.h3)
        s.q = dt > 0 ? turnAxisToward(s.q, d, Math.max(spec.slewRate, AIR_TURN_RATE * Math.min(1, a.q / 20)) * dt) : turnAxisToward(s.q, d, Math.PI)
      } else if (l.aim) {
        s.q = turnAxisToward(s.q, l.aim, spec.slewRate * dt)
      } else if (s.sas || s.guided) {
        const att = s.attitude
        s.q = turnAxisToward(s.q, this.directionFor(att.pitchTarget, att.yawTarget, this.t2), spec.slewRate * dt)
      }
      s.w = vec3()
    }
    const T = this.thrust()
    const ax = this.axis(this.t2)
    const m = this.mass()
    l.g = s.landed ? 0 : Math.hypot(F[0] + T * ax[0], F[1] + T * ax[1], F[2] + T * ax[2]) / m / G0
    if (l.g > l.peakG) l.peakG = l.g
    l.mach = a.mach
    l.q = a.q
    l.heatFlux = landerHeatFlux(l, s.body, a.rho, a.speed)
    l.heatLoad += l.heatFlux * dt
    if (l.heatFlux > l.peakHeatFlux) l.peakHeatFlux = l.heatFlux
    spec.canopies.forEach((c, i) => {
      if (l.canopies[i]!.phase === 'open' && (a.mach > c.machMax || a.q > c.qMax)) this.tearCanopy(i)
    })
  }

  /**
   * The lander meets the ground. On its legs, upright and slow enough it
   * stands (true); otherwise false (the caller destroys it). The contact
   * speeds and tilt are kept either way.
   */
  private landerTouchdown(): boolean {
    const s = this.state
    const l = s.lander!
    const vr = this.relativeVelocity(vec3())
    const up = normalize3(s.r)
    const vz = dot3(vr, up)
    const vh = len3(reject3(vr, up))
    const tilt = angle3(this.axis(), up)
    l.touchdown = { vertical: Math.max(0, -vz), horizontal: vh, tiltDeg: tilt / DEG }
    const lim = LANDERS[l.kind].touchdown
    if (!l.legs || -vz > lim.vertical || vh > lim.horizontal || tilt > lim.tilt) return false
    s.r = [up[0] * this.radius, up[1] * this.radius, up[2] * this.radius]
    l.landed = true
    l.aim = null
    l.g = 0
    s.throttle = 0
    const w = this.env.rotationRate
    s.v = [-w * s.r[1], w * s.r[0], 0]
    s.w = vec3()
    this.emit('touchdown', { impactSpeed: -vz })
    return true
  }

  /** Act V: put a second vehicle (the target) on its own orbit. It coasts by Kepler's equation alongside the flight. */
  startTarget(r: Readonly<Vec3>, v: Readonly<Vec3>) {
    this.state.target = { r: [r[0], r[1], r[2]], v: [v[0], v[1], v[2]] }
  }

  /**
   * Act V: command the translation RCS, body x, y (along the axis), z, each
   * −1..1 (the share of each pulse period the thrusters fire). Needs the
   * quads (config.rcs) and hydrazine; zero stops them.
   */
  setTranslation(cmd: Readonly<Vec3>) {
    const s = this.state
    if (!this.spec.config.rcs) return
    const c = (x: number) => (Number.isFinite(x) ? Math.max(-1, Math.min(1, x)) : 0)
    s.translate = [c(cmd[0]), c(cmd[1]), c(cmd[2])]
  }

  /** The translation RCS is firing (a non-zero command, hydrazine aboard, the flight going on). */
  translating(): boolean {
    const s = this.state
    const c = s.translate
    if (!c || !this.spec.config.rcs || s.crashed || s.aborted || !s.stages.sat.attached || s.stages.sat.fuel <= 0) return false
    return c[0] !== 0 || c[1] !== 0 || c[2] !== 0
  }

  /**
   * Act XIII: part of the payload leaves the stack (a smallsat off the dispenser, a rover set down):
   * the rest flies on, lighter. Returns the mass released, kg.
   */
  releasePayloadMass(kg: number): number {
    const s = this.state
    const left = this.spec.payloadMass - (s.payloadReleased ?? 0)
    const m = Math.min(Math.max(0, kg), left)
    if (!(m > 0) || s.crashed) return 0
    s.payloadReleased = (s.payloadReleased ?? 0) + m
    this.mp = this.massProps()
    s.cg = this.mp.cg
    return m
  }

  /** Record a flight event from outside the sim (Act V guidance: its burns, the first fix, contact). */
  mark(type: SimEventType, extra: Partial<SimEvent> = {}) {
    this.emit(type, extra)
  }

  /** The target coasts on its orbit. */
  private stepTarget(dt: number) {
    const tg = this.state.target
    if (!tg) return
    const r = vec3(), v = vec3()
    if (propagateKepler(tg.r, tg.v, dt, this.env.mu, r, v)) {
      tg.r = r
      tg.v = v
    }
  }

  /** A deep copy of the state (planning runs restore it into a fresh sim). */
  snapshot(): SimState {
    return structuredClone(this.state)
  }

  /** Continue from a snapshot (of a sim built with the same vehicle and options). */
  restore(state: SimState) {
    this.state = structuredClone(state)
    // A snapshot taken about another body (patched conics): its gravity, spin and air come with it.
    if (this.patched) this.applyBody()
    this.mp = this.massProps()
    this.state.cg = this.mp.cg
    if (this.full) this.computeFeed()
  }

  /** A fresh sim with the same vehicle and options, at this one's state. */
  clone(): Simulation {
    const c = new Simulation(this.spec, this.opts)
    c.restore(this.state)
    return c
  }

  // -------------------------------------------------------------------------
  // Derived values
  // -------------------------------------------------------------------------

  stageSpec(id: StageId): StageSpec | null {
    return id === 'boosters' ? this.spec.boosters : id === 'kick' ? this.spec.kick : this.spec[id]
  }

  /** Liquid tank feeding a stage, or null for solids. */
  private tankOf(id: StageId): TankId | null {
    // Solids and the satellite's pressure-fed hydrazine (a bladder tank) have no slosh and need no ullage.
    return id === 'boosters' || id === 'kick' || id === 'sat' ? null : id
  }

  isBurning(id: StageId): boolean {
    const s = this.state
    const st = s.stages[id]
    const spec = this.stageSpec(id)
    if (!spec || !st.attached || !st.ignited || st.fuel <= this.unusable(id) || s.crashed) return false
    if (spec.engine.solid) return true
    if (s.aborted || s.throttle <= 0) return false
    const tank = this.tankOf(id)
    return tank ? s.liquid[tank].settled : true
  }

  stageStatus(id: StageId): StageStatus {
    const st = this.state.stages[id]
    if (!st.attached) return 'separated'
    if (this.isBurning(id)) return 'burning'
    return st.ignited ? 'shutdown' : 'ready'
  }

  // -------------------------------------------------------------------------
  // Propellant feed (full-fluid levels, sim/fluid.ts)
  // -------------------------------------------------------------------------

  /** The propellant feed model this sim flies. */
  get fluidMode(): 'classic' | 'full' {
    return this.full ? 'full' : 'classic'
  }

  /** Unusable residual of a stage's tank, kg: a share of a liquid tank's capacity on full-fluid levels, else 0. */
  residual(id: StageId): number {
    return this.unusable(id)
  }

  private unusable(id: StageId): number {
    if (!this.full || (id !== 's1' && id !== 's2')) return 0
    return RESIDUAL_FRACTION * this.spec[id].fuelCapacity
  }

  /**
   * How much of the outlet's critical submergence the liquid covers, 0..1 (1 in the classic
   * model, and for a tank that is not on the vehicle). Propellant floating off the bottom covers
   * nothing; settled propellant covers it unless slosh tilts the surface down to the outlet.
   */
  feedCoverage(id: TankId): number {
    if (!this.full) return 1
    const s = this.state
    const st = s.stages[id]
    if (!st.attached) return 1
    const L = s.liquid[id]
    if (!L.settled) return 0
    const h = liquidHeight(id, st.fuel / this.spec[id].fuelCapacity)
    const eta = surfaceRise(Math.hypot(L.dx, L.dz), h, LAYOUT.core.r)
    return feedCoverage(h, eta, criticalSubmergence(tankLength(id)))
  }

  /** Share of a liquid engine's thrust its feed allows, held over the current step (1 in the classic model). */
  feedFactor(id: TankId): number {
    return this.full ? this.feed[id] : 1
  }

  /**
   * Does the outlet stay covered through the whole slosh swing? The swing's amplitude comes from
   * the pendulum's displacement and rate at the axial acceleration the liquid felt last step. Flight
   * software waits for this (an ullage burn settles the liquid) before it lights a liquid engine.
   */
  private swingCovered(id: TankId): boolean {
    const s = this.state
    const L = s.liquid[id]
    if (!L.settled) return false
    const h = liquidHeight(id, s.stages[id].fuel / this.spec[id].fuelCapacity)
    const a = LAYOUT.core.r
    const w2 = Math.max(0, this.lastSpecificAxial) / pendulumLength(h, a)
    const d2 = L.dx * L.dx + L.dz * L.dz
    const v2 = L.ddx * L.ddx + L.ddz * L.ddz
    // In free fall a moving liquid has no swing to speak of: nothing will bring it back.
    const amp = w2 > 0 ? Math.sqrt(d2 + v2 / w2) : v2 > 0 ? Infinity : Math.sqrt(d2)
    return feedCoverage(h, surfaceRise(amp, h, a), criticalSubmergence(tankLength(id))) >= 1
  }

  /**
   * The feed share of one liquid engine this step. A running engine gets what its coverage allows
   * now (it sputters as the surface tilts toward the outlet). One that is lighting, or has starved
   * out, lights only once the swing keeps the outlet covered: until then the ullage push works.
   */
  private feedShare(id: TankId): number {
    if (!this.isBurning(id)) return 1
    const running = this.state.wasBurning[id] && this.feed[id] > 0
    if (!running && !this.swingCovered(id)) return 0
    return starveFactor(this.feedCoverage(id))
  }

  /** Hold each liquid engine's feed share (after a restore: as if it was running). */
  private computeFeed() {
    this.feed.s1 = this.feed.s2 = 1
    for (const id of TANK_IDS) this.feed[id] = this.feedShare(id)
  }

  /**
   * Hold each liquid engine's feed share for the step, and mark a running engine starting to
   * starve and its feed coming back. Waiting to light for a settled swing is the ullage burn's
   * part (it marks 'ullage'), not a starve.
   */
  private updateFeed() {
    const s = this.state
    const flags = (s.starved ??= { s1: false, s2: false })
    for (const id of TANK_IDS) {
      const lit = this.isBurning(id)
      const running = lit && s.wasBurning[id] && this.feed[id] > 0
      const f = this.feedShare(id)
      this.feed[id] = f
      const starving = lit && f < 1 && (running || flags[id])
      if (starving && !flags[id]) this.emit('starve', { stage: id })
      else if (!starving && flags[id] && lit) this.emit('feed-restored', { stage: id })
      flags[id] = starving
    }
  }

  /**
   * Specific force along the vehicle axis now, m/s² (+ toward the nose): the engines, an ullage
   * push, the RCS and the air. It is what holds the propellant on the tank bottoms; at or below
   * zero nothing does. Standing on the ground (or the water), the ground's push.
   */
  axialSpecificForce(): number {
    const s = this.state
    if (s.crashed) return 0
    if (s.landed || s.booster.landed || s.lander?.landed || s.capsule.splashed) return this.env.mu / dot3(s.r, s.r)
    const m = this.mass()
    let f = this.thrust() + (s.ullage ? ULLAGE_ACCEL * m : 0) + this.rcsF[1]
    if (this.env.atmosphere && this.altitude < this.airTop) {
      this.packState(this.y, m)
      this.aero(this.y, this.aeroF, this.aeroT)
      f += dot3(this.aeroF, this.axis(this.t1))
    }
    return f / m
  }

  /** Nothing holds the propellant on the tank bottoms now (free fall, or the air braking a coast). */
  propellantFloating(): boolean {
    return this.axialSpecificForce() <= FLOAT_ACCEL
  }

  get altitude(): number {
    return len3(this.state.r) - this.radius
  }

  /** The central body now (r and v are relative to its centre). */
  get body(): Body {
    return BODIES[this.state.body]
  }

  /** Radius of the central body, m (altitudes are measured from it). */
  get radius(): number {
    return BODIES[this.state.body].radius
  }

  /** Top of the central body's air, m (0 without air). */
  get airTop(): number {
    return airTop(BODIES[this.state.body])
  }

  /** The central body's air model (read only where env.atmosphere is on). */
  private get air(): AtmosphereModel {
    return BODIES[this.state.body].atmosphere ?? EARTH_ATMOSPHERE
  }

  /** Epoch of sim time 0, s past J2000 (0 without patched conics). */
  get epoch(): number {
    return this.patched?.epoch ?? 0
  }

  /** The central body's gravity, spin and air into env (after a sphere-of-influence switch). */
  private applyBody() {
    const b = this.body
    this.env.mu = b.mu
    this.env.rotationRate = b.rotationRate
    this.env.atmosphere = b.atmosphere !== null
  }

  get met(): number {
    return this.state.liftoffT === null ? 0 : this.state.t - this.state.liftoffT
  }

  get speed(): number {
    return len3(this.state.v)
  }

  /** Velocity relative to the rotating atmosphere: v − ω × r. */
  relativeVelocity(out: Vec3 = vec3()): Vec3 {
    const { r, v } = this.state
    const w = this.env.rotationRate
    out[0] = v[0] + w * r[1]
    out[1] = v[1] - w * r[0]
    out[2] = v[2]
    return out
  }

  dynamicPressure(): number {
    if (!this.env.atmosphere) return 0
    const v = len3(this.relativeVelocity(this.t1))
    return 0.5 * this.air.density(this.altitude) * v * v
  }

  /**
   * q·α, Pa·rad: the bending load the structure carries. α is measured from
   * the axis line either way, so flying straight backwards carries none.
   */
  qAlpha(): number {
    const a = this.state.attitude.alpha
    return this.dynamicPressure() * Math.min(a, Math.PI - a)
  }

  elements(): OrbitElements {
    return elementsFromState(this.state.r, this.state.v, this.env.mu, this.radius)
  }

  /** Rocket axis (body +y) in the inertial frame. */
  axis(out: Vec3 = vec3()): Vec3 {
    return quatRotate(this.state.q, [0, 1, 0], out)
  }

  /** Current vehicle mass, kg. Allocation-free (called every step). */
  mass(): number {
    const s = this.state
    if (s.booster.active) return this.spec.s1.dryMass + s.stages.s1.fuel
    const payload = this.spec.payloadMass - (s.payloadReleased ?? 0)
    if (s.payloadDeployed) return payload + (s.stages.sat.attached ? s.stages.sat.fuel : 0)
    let m = payload + (s.fairingAttached ? this.spec.fairingMass : 0)
    for (const id of STAGE_IDS) {
      const st = s.stages[id]
      const spec = this.stageSpec(id)
      if (spec && st.attached) m += spec.dryMass + st.fuel
    }
    // A lander still in its aeroshell carries the heat shield and the backshell (with its canopies).
    if (s.lander) m += shellMass(s.lander)
    return m
  }

  /** The attached stack with current fuel. */
  stack(): Stack {
    const s = this.state
    const part = (id: StageId) => {
      const spec = this.stageSpec(id)
      const st = s.stages[id]
      if (!spec || !st.attached) return null
      // Full-fluid levels: the unusable residual rides along as dead mass, never as Δv.
      const r = Math.min(st.fuel, this.unusable(id))
      return { id, fuel: st.fuel - r, dryMass: spec.dryMass + r, mdot: spec.mdot, thrustVac: spec.thrustVac }
    }
    return {
      payloadMass: s.booster.active ? 0 : this.spec.payloadMass - (s.payloadReleased ?? 0),
      fairingMass: s.fairingAttached ? this.spec.fairingMass : 0,
      boosters: part('boosters'),
      s1: part('s1'),
      s2: part('s2'),
      kick: part('kick'),
      sat: part('sat'),
    }
  }

  /** Vacuum Δv left in the attached stack. */
  remainingDeltaV(): DeltaVBudget {
    return deltaVBudget(this.stack())
  }

  /** Current thrust, N, at the current altitude and throttle. */
  thrust(): number {
    const pr = this.env.atmosphere ? this.air.pressureRatio(this.altitude) : 0
    let T = 0
    for (const id of STAGE_IDS) {
      if (!this.isBurning(id)) continue
      const spec = this.stageSpec(id)!
      let k = spec.engine.solid ? 1 : this.state.throttle * this.engineShare(id)
      if (this.full && (id === 's1' || id === 's2')) k *= this.feed[id]
      T += spec.mdot * k * G0 * ispAt(spec.engine.ispSl, spec.engine.ispVac, pr)
    }
    return T
  }

  /** Share of a stage's engines that light: the booster coming home relights three of its nine. */
  engineShare(id: StageId): number {
    const b = this.state.booster
    return b.active && id === 's1' ? b.engines / this.spec.s1.engineCount : 1
  }

  /** Stage 1 alone on its way home (Act IV · 4.4). */
  boosterMode(): boolean {
    return this.state.booster.active
  }

  /** Highest time warp allowed here: low in the air, higher in vacuum, highest coasting on a fixed orbit. */
  maxWarp(): number {
    if (this.landerMode()) return this.landerMaxWarp()
    // A capsule is one blunt body flying trimmed: no slender-rocket dynamics to resolve in the air.
    // So is the booster coming home, held tail first by its grid fins.
    // An airless world has no air to be in (its airTop is 0, and a pad reads −0 m).
    if (this.airTop > 0 && this.altitude < this.airTop) return this.capsuleMode() || this.boosterMode() ? MAX_WARP_VACUUM : MAX_WARP_ATMOSPHERE
    // Three bodies or n bodies (Acts IX–X): months of coasting on the adaptive integrator.
    if (this.coaster) return this.canCoastOnRails() ? MAX_WARP_VOYAGE : MAX_WARP_VACUUM
    // Between bodies: months of coasting on rails; a low-thrust burn integrated under warp.
    if (this.patched) return this.canBurnOnRails() ? MAX_WARP_LOW_THRUST : this.canCoastOnRails() ? MAX_WARP_VOYAGE : MAX_WARP_VACUUM
    if (!this.canCoastOnRails()) return MAX_WARP_VACUUM
    // Act VIII: rails that carry a perturbation (J₂, drag decay) set their own limit.
    return this.railsPropagator()?.maxWarp ?? MAX_WARP_COAST
  }

  /** Strap-on boosters on the core: the standard ones' count, or the heavy ones' (Act X). */
  private get boosterCount(): number {
    return this.spec.boosters?.engineCount ?? 0
  }

  /** Where the boosters sit and how big they are (the heavy ones are wider, Act X). */
  private get boosterLayout() {
    return boosterLayoutFor(this.spec.config)
  }

  /** Act VIII: the rails of an active perturbation that brings its own (null: Kepler rails). */
  railsPropagator(): RailsPropagator | null {
    for (const p of this.perturbations) if (p.rails) return p.rails
    return null
  }

  /** The capsule flies on its own (Act IV): no Stage 1 or 2 under it (its retro pack may still be on). */
  capsuleMode(): boolean {
    const s = this.state
    return this.spec.config.payloadId === 'capsule' && !s.stages.s1.attached && !s.stages.s2.attached && !s.payloadDeployed
  }

  /** The kick-motor slot holds the capsule's retro pack. */
  get hasRetro(): boolean {
    return this.spec.kick?.engine.id === 'retro'
  }

  /**
   * Seconds until the orbit as it is brings the vehicle down to the top of
   * the air (Kepler); 0 when already in it, Infinity when it never gets there.
   */
  timeToAir(): number {
    const rA = this.radius + this.airTop
    if (len3(this.state.r) <= rA) return 0
    // Patched conics: on any conic, an approach included.
    if (this.patched) return timeToRadius(this.state.r, this.state.v, this.env.mu, rA, true)
    const el = this.elements()
    if (!(el.e < 1) || el.rp >= rA || el.e < 1e-9) return Infinity
    const p = el.a * (1 - el.e * el.e)
    const cosNu = Math.max(-1, Math.min(1, (p / rA - 1) / el.e))
    // The crossing on the way down (true anomaly past apoapsis).
    return timeOfFlight(el.a, el.e, el.nu, 2 * Math.PI - Math.acos(cosNu), this.env.mu)
  }

  /**
   * Can the vehicle coast on rails now? Every engine off, no ullage burn, the
   * whole orbit above the air (no drag anywhere on it), elliptic, and no
   * debris still falling (pieces on orbits clear of the air ride the rails
   * too). Then two-body motion is exact.
   */
  canCoastOnRails(): boolean {
    const s = this.state
    if (s.landed || s.crashed || s.aborted || s.ullage) return false
    if (s.lander?.landed) return false
    if (STAGE_IDS.some((id) => this.isBurning(id))) return false
    if (this.translating()) return false
    // Acts IX–X: the coast model integrates every pull there is (sim/threeBodyCoast.ts).
    if (this.coaster) return true
    // The rails know only the central body's pull: a perturbation that matters keeps the sim stepped
    // (unless it brings rails of its own, Act VIII).
    if (this.perturbations.some((p) => !p.railsSafe && !p.rails)) return false
    // Patched conics: any conic (an escape, an approach) rides the rails, stopping short of the air or the ground.
    if (this.patched) return this.elements().peAlt > this.airTop || this.timeToAir() > 1
    // A capsule coming down rides the rails as far as the top of the air (coastOnRails stops there),
    // and so do pieces still above the air with it (its spent retro pack).
    const capsule = this.capsuleMode() && !s.capsule.splashed
    const above = (r: Readonly<Vec3>) => len3(r) - this.radius > this.airTop + RAILS_AIR_MARGIN
    if (s.debris.some((d) => !d.landed && !this.debrisOnOrbit(d) && !(capsule && above(d.r)))) return false
    const el = this.elements()
    if (!(el.e < 1)) return false
    return el.peAlt > this.airTop || (capsule && above(s.r) && this.timeToAir() > 1)
  }

  /**
   * Coast on rails: move dt seconds along the orbit in one go by Kepler's
   * equation (high time warp), instead of stepping the integrator. The
   * attitude holds its SAS / guidance target. Returns false and changes
   * nothing when it may not (see canCoastOnRails).
   */
  coastOnRails(dt: number): boolean {
    // Act VII: a craft hanging steady under a full canopy moves by coarse steps.
    if (dt > 0 && this.landerFloating()) return this.floatOnRails(dt)
    if (this.patched && dt > 0 && this.canBurnOnRails()) return this.burnOnRails(dt)
    if (!(dt > 0) || !this.canCoastOnRails()) return false
    if (this.coaster) return this.coastIntegrated(dt)
    if (this.patched) return this.coastPatched(dt)
    const s = this.state
    // Never into the air on rails: stop just above it (stepped flight takes over).
    dt = Math.min(dt, this.timeToAir() - 1)
    if (!(dt > 0)) return false
    const r = vec3(), v = vec3()
    const pr = this.railsPropagator()
    if (pr) {
      // Act VIII: along the averaged motion (J₂ mean elements, drag decay), stopping above the air.
      r[0] = s.r[0]; r[1] = s.r[1]; r[2] = s.r[2]
      v[0] = s.v[0]; v[1] = s.v[1]; v[2] = s.v[2]
      dt = pr.propagate(r, v, s.t, dt, this.radius + this.airTop + RAILS_AIR_MARGIN)
      if (!(dt > 0)) return false
    } else if (!propagateKepler(s.r, s.v, dt, this.env.mu, r, v)) return false
    s.r = r
    s.v = v
    for (const d of s.debris) {
      if (d.landed) continue
      const dr = vec3(), dv = vec3()
      if (propagateKepler(d.r, d.v, dt, this.env.mu, dr, dv)) {
        d.r = dr
        d.v = dv
      }
    }
    this.stepTarget(dt)
    s.t += dt
    if (s.sas || s.guided) {
      this.targetQuat(s.q)
      s.w = vec3()
    }
    this.measureAttitude()
    return true
  }

  /**
   * Acts IX–X: coast on the coast model (three-body or n-body, adaptive
   * steps, a step budget per call: it may stop short of dt). Debris rides
   * two-body conics about the origin. The attitude holds its target.
   */
  private coastIntegrated(dt: number): boolean {
    const s = this.state
    const r: Vec3 = [s.r[0], s.r[1], s.r[2]]
    const v: Vec3 = [s.v[0], s.v[1], s.v[2]]
    const done = this.coaster!.advance(s.t, r, v, dt)
    if (!(done > 0)) return false
    s.r = r
    s.v = v
    for (const d of s.debris) {
      if (d.landed) continue
      const dr = vec3(), dv = vec3()
      if (propagateKepler(d.r, d.v, done, this.env.mu, dr, dv)) {
        d.r = dr
        d.v = dv
      }
    }
    s.t += done
    if (s.sas || s.guided) {
      this.targetQuat(s.q)
      s.w = vec3()
    }
    this.measureAttitude()
    return true
  }

  // -------------------------------------------------------------------------
  // Patched conics (Act VI)
  // -------------------------------------------------------------------------

  /**
   * Rails with patched conics: along the conic about the central body in
   * sub-steps short enough not to jump a sphere-of-influence boundary; a
   * crossing is found to half a second and the frame switches there (the
   * coast stops at it). A hyperbolic pass stops at its periapsis (the
   * 'periapsis' event). Debris rides its own conic.
   */
  private coastPatched(dt: number): boolean {
    const s = this.state
    const cfg = this.patched!
    dt = Math.min(dt, this.timeToAir() - 1)
    if (!(dt > 0)) return false
    // An engine just shut down (a low-thrust burn cut between frames): its cut-off is marked here.
    this.trackBurnEdges()
    const r = vec3(), v = vec3()
    const moveDebris = (h: number) => {
      for (const d of s.debris) {
        if (d.landed) continue
        const dr = vec3(), dv = vec3()
        if (propagateConic(d.r, d.v, h, this.env.mu, dr, dv)) {
          d.r = dr
          d.v = dv
        }
      }
    }
    let left = dt
    for (let guard = 0; left > 1e-6 && guard < 10_000; guard++) {
      let h = Math.min(left, soiSafeStep(s.body, s.r, s.v, this.epoch + s.t, cfg.bodies))
      // A hyperbolic pass: stop just past periapsis (moving out again, so it is not met twice).
      const tp = this.hyperbolicTimeToPeriapsis()
      const atPe = tp >= 0 && tp + 0.01 <= h
      if (atPe) h = tp + 0.01
      if (!propagateConic(s.r, s.v, h, this.env.mu, r, v)) return guard > 0
      const to = soiTransition(s.body, r, this.epoch + s.t + h, cfg.bodies)
      if (to) {
        let lo = 0, hi = h
        while (hi - lo > 0.5) {
          const mid = 0.5 * (lo + hi)
          propagateConic(s.r, s.v, mid, this.env.mu, r, v)
          if (soiTransition(s.body, r, this.epoch + s.t + mid, cfg.bodies)) hi = mid
          else lo = mid
        }
        propagateConic(s.r, s.v, hi, this.env.mu, r, v)
        moveDebris(hi)
        s.r = [r[0], r[1], r[2]]
        s.v = [v[0], v[1], v[2]]
        s.t += hi
        this.switchBody(to)
        break
      }
      moveDebris(h)
      s.r = [r[0], r[1], r[2]]
      s.v = [v[0], v[1], v[2]]
      s.t += h
      left -= h
      if (atPe) {
        this.emit('periapsis', { body: s.body })
        break
      }
    }
    if (s.sas || s.guided) {
      this.targetQuat(s.q)
      s.w = vec3()
    }
    this.measureAttitude()
    return true
  }

  /** Seconds to periapsis on a hyperbolic approach (−1 when not on one). */
  private hyperbolicTimeToPeriapsis(): number {
    const s = this.state
    if (dot3(s.r, s.v) >= 0) return -1
    const el = this.elements()
    return el.e > 1 && Number.isFinite(el.timeToPe) ? el.timeToPe : -1
  }

  /** Into the sphere of influence the vehicle is now in, if it has crossed one (each step). */
  private checkSoi() {
    const s = this.state
    const to = soiTransition(s.body, s.r, this.epoch + s.t, this.patched!.bodies)
    if (to) this.switchBody(to)
  }

  /**
   * Change the central body: the state re-expressed about the new one (its
   * gravity, spin and air from here on). Pieces left behind are no longer
   * tracked.
   */
  private switchBody(to: BodyId) {
    const s = this.state
    const from = s.body
    const r: Vec3 = [s.r[0], s.r[1], s.r[2]]
    const v: Vec3 = [s.v[0], s.v[1], s.v[2]]
    shiftFrame(from, to, this.epoch + s.t, r, v)
    s.r = r
    s.v = v
    s.body = to
    this.applyBody()
    s.debris = []
    const exit = BODIES[from].parent === to
    this.emit(exit ? 'soi-exit' : 'soi-enter', { body: exit ? from : to })
  }

  /**
   * Can a burn run under warp? Only the satellite's own engine burning, with
   * a thrust of millinewtons per kilogram (an ion engine), above any air.
   */
  canBurnOnRails(): boolean {
    if (!this.patched) return false
    const s = this.state
    if (s.landed || s.crashed || s.aborted || s.ullage) return false
    if (!this.isBurning('sat') || STAGE_IDS.some((id) => id !== 'sat' && this.isBurning(id))) return false
    if (this.altitude < this.airTop + RAILS_AIR_MARGIN) return false
    if (this.perturbations.some((p) => !p.railsSafe)) return false
    return this.thrust() / this.mass() < LOW_THRUST_ACCEL
  }

  /**
   * A low-thrust burn under warp: the point mass under gravity and the
   * thrust along the held attitude, stepped by RK4 with steps sized to the
   * orbit (sim/lowThrust.ts). Propellant, the engines' Δv and the loss
   * integrals are kept as in stepped flight.
   */
  private burnOnRails(dt: number): boolean {
    const s = this.state
    const spec = this.spec.sat
    if (!spec) return false
    this.trackBurnEdges()
    if (s.sas || s.guided) {
      this.targetQuat(s.q)
      s.w = vec3()
    }
    const dir = this.axis(vec3())
    const st = s.stages.sat
    const mdot = spec.mdot * s.throttle
    const F = mdot * G0 * spec.engine.ispVac
    const cfg = this.patched!
    const r: Vec3 = [s.r[0], s.r[1], s.r[2]]
    const v: Vec3 = [s.v[0], s.v[1], s.v[2]]
    let left = dt
    for (let guard = 0; left > 1e-6 && st.fuel > 0 && guard < 100_000; guard++) {
      let h = lowThrustStep(len3(r), len3(v), left)
      h = Math.min(h, soiSafeStep(s.body, r, v, this.epoch + s.t, cfg.bodies))
      if (mdot * h > st.fuel) h = st.fuel / mdot
      const m0 = this.mass()
      const up = normalize3(r, this.h1)
      const vl = len3(v)
      const sinG = vl > 1 ? dot3(v, up) / vl : 0
      const g = this.env.mu / dot3(r, r)
      const m1 = stepPointMass(r, v, m0, h, this.env.mu, F, dir, mdot)
      st.fuel = Math.max(0, st.fuel - mdot * h)
      s.dvSpent += spec.engine.ispVac * G0 * Math.log(m0 / m1)
      s.losses.gravity += g * sinG * h
      s.t += h
      left -= h
      s.r = [r[0], r[1], r[2]]
      s.v = [v[0], v[1], v[2]]
      const to = soiTransition(s.body, s.r, this.epoch + s.t, cfg.bodies)
      if (to) {
        this.switchBody(to)
        break
      }
    }
    this.trackBurnEdges()
    this.measureAttitude()
    return true
  }

  /**
   * Drop the departure stage (Act VI): the spacecraft flies on alone, on its
   * own thrusters if it has them.
   */
  dropDeparture(): boolean {
    const s = this.state
    const k = s.stages.kick
    const spec = this.spec.kick
    if (!this.departure || !spec || !k.attached || s.stages.s2.attached || this.isBurning('kick') || s.crashed) return false
    k.attached = false
    this.spawnDebris('kick', 0, spec.dryMass + k.fuel, k.fuel, this.spec.coreCdA * 0.4, this.axis(), -0.5, [0.02, 0.01, 0.03])
    this.emit('stage-sep', { stage: 'kick' })
    this.mp = this.massProps()
    s.cg = this.mp.cg
    return true
  }

  /** The kick slot holds a liquid departure stage (Act VI): it throttles, cuts off and relights. */
  get departure(): boolean {
    const k = this.spec.kick
    return k !== null && !k.engine.solid
  }

  /** A separated piece on an orbit that never touches the air: it coasts for ever. */
  private debrisOnOrbit(d: Debris): boolean {
    const el = elementsFromState(d.r, d.v, this.env.mu)
    return el.e < 1 && el.peAlt > this.airTop
  }

  /** Principal moments of inertia (body x, y = roll, z), kg·m². */
  inertia(): Vec3 {
    const I = this.massProps().I
    return [I[0], I[1], I[2]]
  }

  /** Stations of the attached stack: bottom, top and centre of mass, m. */
  stackStations(): { bottom: number; top: number; cg: number } {
    return { bottom: this.mp.bottom, top: this.mp.top, cg: this.mp.cg }
  }

  /** Inertial pad position at time t (the pad turns with the Earth). */
  padPosition(t: number, out: Vec3 = vec3()): Vec3 {
    const a = this.env.rotationRate * t
    const c = Math.cos(this.padLatitude)
    out[0] = this.radius * c * Math.cos(a)
    out[1] = this.radius * c * Math.sin(a)
    out[2] = this.radius * Math.sin(this.padLatitude)
    return out
  }

  /**
   * Local frame at a position: up, east, north (unit, inertial).
   */
  localFrame(r: Readonly<Vec3>, up: Vec3, east: Vec3, north: Vec3) {
    normalize3(r, up)
    normalize3(cross3([0, 0, 1], up, east), east, [0, 1, 0])
    cross3(up, east, north)
  }

  /**
   * Reference heading for attitude commands (unit, horizontal): the direction
   * of travel over the ground low down, the inertial one above the air, and
   * the planned launch azimuth before the vehicle is moving.
   */
  referenceHeading(out: Vec3 = vec3()): Vec3 {
    const s = this.state
    const up = this.h1, east = this.h2, north = this.h3
    this.localFrame(s.r, up, east, north)
    const alt = this.altitude
    const wAir = 1 - smooth(20_000, 80_000, alt)
    const w = this.env.rotationRate * wAir
    const vr: Vec3 = [s.v[0] + w * s.r[1], s.v[1] - w * s.r[0], s.v[2]]
    reject3(vr, up, vr)
    const b = this.launchHeading
    const k = 20
    out[0] = vr[0] + k * (east[0] * Math.sin(b) + north[0] * Math.cos(b))
    out[1] = vr[1] + k * (east[1] * Math.sin(b) + north[1] * Math.cos(b))
    out[2] = vr[2] + k * (east[2] * Math.sin(b) + north[2] * Math.cos(b))
    reject3(out, up, out)
    return normalize3(out, out, east)
  }

  /** Direction for a pitch (above horizon) and yaw (right of the reference heading). */
  directionFor(pitch: number, yaw: number, out: Vec3 = vec3()): Vec3 {
    const up = normalize3(this.state.r, vec3())
    const h = this.referenceHeading(vec3())
    const right = cross3(h, up)
    const cp = Math.cos(pitch), sp = Math.sin(pitch), cy = Math.cos(yaw), sy = Math.sin(yaw)
    out[0] = cp * (cy * h[0] + sy * right[0]) + sp * up[0]
    out[1] = cp * (cy * h[1] + sy * right[1]) + sp * up[1]
    out[2] = cp * (cy * h[2] + sy * right[2]) + sp * up[2]
    return out
  }

  /** Pitch and yaw (relative to the reference heading) of a direction. */
  anglesOf(d: Readonly<Vec3>): { pitch: number; yaw: number } {
    const up = normalize3(this.state.r, vec3())
    const h = this.referenceHeading(vec3())
    const right = cross3(h, up)
    const pitch = Math.asin(Math.max(-1, Math.min(1, dot3(d, up))))
    const yaw = Math.atan2(dot3(d, right), dot3(d, h))
    return { pitch, yaw }
  }

  /** Attitude the controller is asked to hold, from the pitch/yaw/roll targets. */
  targetQuat(out: Quat = [1, 0, 0, 0]): Quat {
    const att = this.state.attitude
    const up = normalize3(this.state.r, vec3())
    const d = this.directionFor(att.pitchTarget, att.yawTarget, vec3())
    const { bx, bz } = this.zeroRollBasis(d, up, 1e-6)
    if (att.rollTarget !== 0) {
      rotateAxis3(bx, d, att.rollTarget, bx)
      rotateAxis3(bz, d, att.rollTarget, bz)
    }
    return quatFromBasis(bx, d, bz, out)
  }

  /**
   * Body x and z for zero roll about axis d: z to the right of the axis's
   * heading (the reference heading when the axis is vertical within `vertical`).
   */
  private zeroRollBasis(d: Readonly<Vec3>, up: Readonly<Vec3>, vertical: number): { bx: Vec3; bz: Vec3 } {
    const hd = reject3(d, up, vec3())
    if (len3(hd) < vertical) this.referenceHeading(hd)
    normalize3(hd, hd)
    const right = cross3(hd, up)
    const bz = normalize3(reject3(right, d, vec3()))
    const bx = cross3(d, bz)
    return { bx, bz }
  }

  /** Measured roll (rad, −π..π) of the body about its axis, from the zero-roll attitude. */
  rollAngle(): number {
    const d = this.axis(vec3())
    const up = normalize3(this.state.r, vec3())
    const { bx: bx0, bz: bz0 } = this.zeroRollBasis(d, up, 0.02)
    const bx = quatRotate(this.state.q, [1, 0, 0])
    // bx = cos·bx0 + sin·(d × bx0) and d × bx0 = −bz0.
    return Math.atan2(-dot3(bx, bz0), dot3(bx, bx0))
  }

  // -------------------------------------------------------------------------
  // Commands
  // -------------------------------------------------------------------------

  /** Ignite the lowest attached stage(s): boosters + S1 together, else S2, else the kick motor (once S2 has gone). */
  ignite(): boolean {
    const s = this.state
    if (s.crashed || s.aborted) return false
    const lit: StageId[] = []
    const tryLight = (id: StageId) => {
      const st = s.stages[id]
      if (st.attached && !st.ignited && st.fuel > 0) {
        st.ignited = true
        lit.push(id)
      }
    }
    if (s.stages.s1.attached) {
      tryLight('boosters')
      tryLight('s1')
    } else if (s.stages.s2.attached) {
      tryLight('s2')
    } else if (s.stages.kick.attached && !s.stages.kick.ignited) {
      tryLight('kick')
    } else if (s.stages.sat.attached) {
      // The satellite's thrusters (their burns emit thrusters-on / -off).
      tryLight('sat')
      return lit.length > 0
    }
    const last = lit[lit.length - 1]
    // A departure stage's burns are marked as they start and stop (trackBurnEdges): it relights.
    if (last === 'kick' && this.departure) return true
    // A lander's descent engine is marked as it first burns ('descent-engine', trackBurnEdges).
    if (last === 'kick' && s.lander) return true
    if (last) this.emit(last === 'kick' ? (this.hasRetro ? 'retro-fire' : 'kick-ignition') : 'ignition', { stage: last })
    return lit.length > 0
  }

  /**
   * Space: ignite if nothing is lit, else drop the lowest stage (and light the
   * next). On the capsule: fire the retro pack, drop it, then the drogues,
   * then the mains.
   */
  stage(): string {
    const s = this.state
    if (s.crashed || s.aborted) return 'none'
    // Act VII: canopies, shield and backshell in order, then the lander's own engine.
    if (s.lander) return this.landerStage()
    // The booster coming home: Space lights the landing burn, or cuts the burn under way.
    if (this.boosterMode()) {
      if (s.booster.landed) return 'none'
      if (s.booster.burn) {
        this.endBoosterBurn()
        return 'cut'
      }
      return this.startBoosterBurn('landing') ? 'landing' : 'none'
    }
    if (this.capsuleMode()) {
      const k = s.stages.kick
      if (k.attached && !k.ignited && k.fuel > 0) return this.ignite() ? 'ignite' : 'none'
      if (k.attached) return this.jettisonRetro() ? 'retro' : 'none'
      return this.deployChute() ?? 'none'
    }
    // A departure stage alone under the spacecraft (Act VI): light it, then drop it.
    if (this.departure && s.stages.kick.attached && !s.stages.s2.attached && !s.stages.s1.attached) {
      if (!s.stages.kick.ignited) return this.ignite() ? 'ignite' : 'none'
      return this.dropDeparture() ? 'stage' : 'none'
    }
    const anyIgnited = STAGE_IDS.some((id) => s.stages[id].ignited)
    if (!anyIgnited) return this.ignite() ? 'ignite' : 'none'
    if (s.stages.boosters.attached) return this.separateBoosters() ? 'boosters' : 'none'
    if (s.stages.s1.attached) {
      this.separateStage1()
      this.ignite()
      return 'stage'
    }
    if (!s.stages.s2.ignited && s.stages.s2.attached) return this.ignite() ? 'ignite' : 'none'
    if (s.stages.s2.attached && s.stages.kick.attached) return this.separateStage2() ? 'stage' : 'none'
    if (s.stages.kick.attached && !s.stages.kick.ignited) return this.ignite() ? 'ignite' : 'none'
    return this.deployPayload() ? 'payload' : 'none'
  }

  separateBoosters(): boolean {
    const s = this.state
    const st = s.stages.boosters
    const spec = this.spec.boosters
    if (!st.attached || !spec || s.crashed) return false
    const n = this.boosterCount
    const each = (spec.dryMass + st.fuel) / n
    const fuelEach = st.fuel / n
    for (const a of boosterAnglesFor(n)) {
      const out = this.bodyToInertial([Math.cos(a), 0, Math.sin(a)])
      this.spawnDebris('booster', a, each, fuelEach, CD * Math.PI * this.boosterLayout.r ** 2, out, 3, [0.05 * Math.sin(a), 0, -0.35 * Math.cos(a)])
    }
    st.attached = false
    this.emit('booster-sep')
    return true
  }

  private separateStage1(): boolean {
    const s = this.state
    const st = s.stages.s1
    if (!st.attached) return false
    if (s.stages.boosters.attached) this.separateBoosters()
    st.attached = false
    this.spawnDebris('s1', 0, this.spec.s1.dryMass + st.fuel, st.fuel, this.spec.coreCdA, this.axis(), -1.5, [0.03, 0.01, 0.05])
    this.emit('stage-sep')
    return true
  }

  /** Drop Stage 2 from under the kick motor (in orbit, before the kick burn). */
  separateStage2(): boolean {
    const s = this.state
    const st = s.stages.s2
    if (!st.attached || !s.stages.kick.attached || s.stages.s1.attached || s.crashed) return false
    // Dropped while still burning: its cut-off is now.
    if (s.wasBurning.s2) {
      this.emit('seco', { stage: 's2', m0: s.burnStartMass.s2, mf: this.mass() })
      s.wasBurning.s2 = false
    }
    st.attached = false
    this.spawnDebris('s2', 0, this.spec.s2.dryMass + st.fuel, st.fuel, this.spec.coreCdA, this.axis(), -0.5, [0.02, 0.01, 0.03])
    this.emit('stage-sep', { stage: 's2' })
    return true
  }

  jettisonFairing(): boolean {
    const s = this.state
    if (!s.fairingAttached || s.payloadDeployed || s.crashed) return false
    s.fairingAttached = false
    for (const side of [-1, 1]) {
      const out = this.bodyToInertial([side, 0, 0])
      this.spawnDebris('fairing', side, this.spec.fairingMass / 2, 0, this.spec.coreCdA * 0.6, out, 4, [0, 0.1 * side, -0.9 * side])
    }
    this.emit('fairing-sep')
    return true
  }

  /** Release the payload. From here the sim follows the payload alone. */
  deployPayload(): boolean {
    const s = this.state
    if (s.payloadDeployed || s.landed || s.crashed) return false
    // The booster flying home left the payload with Stage 2.
    if (s.booster.active) return false
    // A lander is the payload: it stays whole (its stages come off with Space).
    if (s.lander) return false
    // The capsule keeps its crew aboard: it comes home whole.
    if (this.spec.config.payloadId === 'capsule') return false
    // A satellite already on its own has nothing under it to leave.
    if (!STAGE_IDS.some((id) => id !== 'sat' && s.stages[id].attached)) return false
    // What stays behind: Stage 2 (with anything under it), or the spent kick motor alone.
    const kind: DebrisKind = s.stages.s2.attached || !s.stages.kick.attached ? 's2' : 'kick'
    let rest = 0
    let fuel = 0
    for (const id of STAGE_IDS) {
      // The satellite's thrusters go with it.
      if (id === 'sat') continue
      const st = s.stages[id]
      const spec = this.stageSpec(id)
      if (st.attached && spec) {
        rest += spec.dryMass + st.fuel
        fuel += st.fuel
      }
      st.attached = false
    }
    if (s.fairingAttached) rest += this.spec.fairingMass
    s.fairingAttached = false
    s.payloadDeployed = true
    if (rest > 0) this.spawnDebris(kind, 0, rest, fuel, this.spec.coreCdA, this.axis(), -0.5, [0.02, 0.04, 0.03])
    this.emit('payload-sep')
    return true
  }

  /** Drop the capsule's retro pack (spent, or unburnt) from the heat shield. */
  jettisonRetro(): boolean {
    const s = this.state
    const k = s.stages.kick
    const spec = this.spec.kick
    if (!this.hasRetro || !spec || !k.attached || this.isBurning('kick') || s.crashed) return false
    k.attached = false
    // It falls away ahead, off the shield (the axis points against the velocity).
    this.spawnDebris('kick', 0, spec.dryMass + k.fuel, k.fuel, this.spec.coreCdA * 0.12, this.axis(), -1, [0.05, 0.02, 0.04])
    this.emit('retro-sep')
    return true
  }

  /**
   * Capsule: the next canopy out (the drogues, then the mains), in the air
   * only. Opened outside its Mach / q window it tears at once. A retro pack
   * still on the shield is dropped first. Returns which, or null.
   */
  deployChute(): ChuteId | null {
    const s = this.state
    const c = s.capsule
    if (!this.capsuleMode() || s.crashed || c.splashed || this.altitude >= this.airTop) return null
    if (s.stages.kick.attached && !this.jettisonRetro()) return null
    const ch = c.chutes
    const id: ChuteId | null = ch.drogue.phase === 'stowed' && ch.mains.phase === 'stowed' ? 'drogue' : ch.mains.phase === 'stowed' ? 'mains' : null
    if (!id) return null
    ch[id] = { phase: 'open', t0: s.t }
    this.emit(id, { chute: id, mach: c.mach })
    if (!chuteWindowOpen(id, c.mach, c.q)) this.tearChute(id)
    return id
  }

  private tearChute(id: ChuteId) {
    const c = this.state.capsule
    c.chutes[id].phase = 'torn'
    this.emit('chute-torn', { chute: id, mach: c.mach })
  }

  /** Capsule: roll the lift vector to bank φ, rad (0: lift up, + right). The capsule rolls at its own rate. */
  setBankTarget(bank: number) {
    this.state.capsule.bankTarget = wrapPi(bank)
  }

  setThrottle(x: number) {
    const t = Math.min(1, Math.max(0, x))
    // A lander: the descent engine throttles from 10% to full; the ascent engine is on or off.
    if (this.state.lander && t > 0) {
      this.state.throttle = this.state.stages.kick.attached ? Math.max(LANDER_MIN_THROTTLE, t) : 1
      return
    }
    // The booster's engines run between their floor and full, or not at all.
    this.state.throttle = this.state.booster.active && t > 0 ? Math.max(BOOSTER.minThrottle, t) : t
  }

  /**
   * Booster: light three engines for one of its burns (the propellant is
   * settled first if it floats). The landing burn opens the legs.
   */
  startBoosterBurn(kind: BoosterBurn): boolean {
    const s = this.state
    const b = s.booster
    if (!b.active || b.landed || s.crashed || s.aborted || s.stages.s1.fuel <= this.unusable('s1')) return false
    // The landing burn is lit on the way down (it ends the moment the booster stops).
    if (kind === 'landing' && dot3(this.relativeVelocity(this.t1), normalize3(s.r, this.h1)) >= 0) return false
    if (b.burn) this.endBoosterBurn()
    b.burn = kind
    b.engines = BOOSTER.engines[kind]
    b.burnStartDv = s.dvSpent
    b.burnStartFuel = s.stages.s1.fuel
    s.stages.s1.ignited = true
    s.throttle = 1
    if (kind === 'landing') {
      b.legs = true
      b.landingAlt = this.altitude
    }
    this.emit(kind === 'boostback' ? 'boostback' : kind === 'entry' ? 'entry-burn' : 'landing-burn', { stage: 's1' })
    return true
  }

  /** Booster: the engines shut down; the burn's Δv and propellant are booked. */
  endBoosterBurn() {
    const s = this.state
    const b = s.booster
    if (!b.burn) return
    b.burnDv[b.burn] += s.dvSpent - b.burnStartDv
    b.burnFuel[b.burn] += b.burnStartFuel - s.stages.s1.fuel
    b.burn = null
    s.throttle = 0
  }

  /** Booster: Δv (m/s) and propellant (kg) a burn has used so far, the one under way included. */
  boosterBurnSoFar(kind: BoosterBurn): { dv: number; fuel: number } {
    const s = this.state
    const b = s.booster
    const live = b.burn === kind
    return {
      dv: b.burnDv[kind] + (live ? s.dvSpent - b.burnStartDv : 0),
      fuel: b.burnFuel[kind] + (live ? b.burnStartFuel - s.stages.s1.fuel : 0),
    }
  }

  /** Booster: ask the grid fins for lift, inertial, as a fraction of the drag (clipped to what they can give). */
  setFins(f: Readonly<Vec3>) {
    const k = len3(f)
    const c = k > BOOSTER.finLD ? BOOSTER.finLD / k : 1
    const fins = this.state.booster.fins
    fins[0] = f[0] * c
    fins[1] = f[1] * c
    fins[2] = f[2] * c
  }

  setSas(on: boolean) {
    this.state.sas = on
  }

  /** Command a pitch (rad above horizontal). The controller turns the vehicle toward it. */
  setPitchTarget(pitch: number) {
    this.state.attitude.pitchTarget = Math.min(Math.PI / 2, Math.max(-Math.PI / 2, pitch))
  }

  /** Command a yaw (rad right of the reference heading). */
  setYawTarget(yaw: number) {
    this.state.attitude.yawTarget = Math.max(-Math.PI, Math.min(Math.PI, yaw))
  }

  /** Point the axis along a direction (inertial unit vector). */
  setTargetDirection(d: Readonly<Vec3>) {
    const { pitch, yaw } = this.anglesOf(d)
    this.setPitchTarget(pitch)
    this.setYawTarget(yaw)
  }

  /** Engines off, guidance off: the vehicle flies on ballistically. */
  abort() {
    const s = this.state
    if (s.aborted || s.crashed) return
    s.aborted = true
    s.throttle = 0
    s.ullage = null
    this.emit('abort')
  }

  // -------------------------------------------------------------------------
  // Step
  // -------------------------------------------------------------------------

  step(dt: number = DT, input: PilotInput = NO_INPUT): void {
    const s = this.state
    if (s.crashed || s.capsule.splashed || s.booster.landed || s.lander?.landed) {
      s.t += dt
      // The wreck (or the capsule on the water, the booster on its legs) lies on the turning ground (an airborne breakup leaves nothing here to follow).
      if (s.failure === 'impact' || s.capsule.splashed || s.booster.landed || s.lander?.landed) {
        const w = this.env.rotationRate
        rotateZ3(s.r, w * dt, s.r)
        s.v = [-w * s.r[1], w * s.r[0], 0]
        // Standing (or floating) it turns with the ground too: it stays upright.
        if (!s.crashed) s.q = quatNormalize(quatMul(quatFromAxisAngle([0, 0, 1], w * dt), s.q))
      }
      this.stepDebris(dt)
      this.stepTarget(dt)
      return
    }

    this.mp = this.massProps()
    s.cg = this.mp.cg
    const capsule = this.capsuleMode()
    const capsuleInAir = capsule && this.altitude < this.airTop
    const booster = this.boosterMode()
    this.boosterOn = booster
    const lander = this.landerMode()
    this.landerOn = lander
    if (capsule) this.updateCapsuleControls(dt, input, capsuleInAir)
    this.updateTargets(dt, input, capsuleInAir)

    // Full-fluid levels: the share of each liquid engine's thrust its feed allows this step.
    if (this.full) this.updateFeed()

    // Per-stage mass flow this step, capped by the fuel left.
    this.mdotTotal = 0
    for (const id of STAGE_IDS) {
      let mdot = 0
      if (this.isBurning(id)) {
        const spec = this.stageSpec(id)!
        mdot = spec.mdot * (spec.engine.solid ? 1 : s.throttle * this.engineShare(id))
        if (this.full && (id === 's1' || id === 's2')) mdot = Math.min(mdot * this.feed[id], (s.stages[id].fuel - this.unusable(id)) / dt)
        else mdot = Math.min(mdot, s.stages[id].fuel / dt)
      }
      this.burnMdot[id] = mdot
      this.mdotTotal += mdot
    }
    this.updateRcs(dt)
    this.mdotTotal += this.rcsMdot
    this.updateUllage()

    const m0 = this.mass()
    const rv0 = this.patched ? dot3(s.r, s.v) : 0
    if (s.landed && !this.canLiftOff(m0)) {
      this.holdOnPad()
    } else {
      if (s.landed) {
        s.landed = false
        s.liftoffT = s.t
        this.emit('liftoff')
      }
      this.control(input)
      this.integrate(dt, m0)
    }

    for (const id of STAGE_IDS) {
      s.stages[id].fuel = Math.max(0, s.stages[id].fuel - this.burnMdot[id] * dt)
    }
    if (this.rcsMdot > 0) s.stages.sat.fuel = Math.max(0, s.stages.sat.fuel - this.rcsMdot * dt)
    this.stepTarget(dt)
    s.t += dt
    if (capsule) this.capsuleAfterStep(dt)
    if (booster) this.boosterAfterStep(dt)
    if (lander) this.landerAfterStep(dt)
    this.measureAttitude()

    // Ground contact after liftoff: destroyed (a capsule slow enough splashes down, a booster
    // upright and slow enough on its legs stands).
    if (!s.landed && len3(s.r) < this.radius) {
      if (capsule && len3(this.relativeVelocity(this.t1)) <= CAPSULE.crashSpeed) this.splashdown()
      else if (!(booster && this.touchdown()) && !(lander && this.landerTouchdown())) this.impact()
      this.trackBurnEdges()
      this.stepDebris(dt)
      return
    }

    // Aerodynamic loads: a body turned across the airflow at speed breaks up (a blunt capsule flies
    // trimmed at its angle of attack by design; the booster's grid fins hold it into the airflow).
    const qa = capsule || booster || lander ? 0 : this.qAlpha()
    if (!s.landed && qa > s.qAlphaMax) s.qAlphaMax = qa
    if (!s.landed && !s.payloadDeployed && qa > Q_ALPHA_LIMIT) this.breakup(qa)

    this.trackMaxQ()
    this.trackBurnEdges()
    this.stepDebris(dt)
    if (this.patched) {
      // Closest approach on a hyperbolic pass, then into whichever sphere of influence it is now in.
      if (rv0 < 0 && dot3(s.r, s.v) >= 0 && this.elements().e > 1) this.emit('periapsis', { body: s.body })
      this.checkSoi()
    }
  }

  /** Move the SAS targets with the keys; without SAS the keys torque the vehicle directly. */
  private updateTargets(dt: number, input: PilotInput, rollIsBank = false) {
    const s = this.state
    const att = s.attitude
    // A capsule in the air flies trimmed: the air sets its attitude, the roll keys bank its lift.
    if (rollIsBank) return
    if (!(s.sas || s.guided)) return
    if (input.pitch) this.setPitchTarget(att.pitchTarget + input.pitch * PILOT_RATE * dt)
    // Yaw is a turn of the heading: with the nose (and its target) straight up there is no
    // heading to turn, so the input would only pile up unseen and jump out on pitch-over.
    const vertical = Math.abs(att.pitchTarget) > VERTICAL_NO_YAW && Math.abs(att.pitch) > VERTICAL_NO_YAW
    if (input.yaw && !vertical) this.setYawTarget(att.yawTarget + input.yaw * PILOT_RATE * dt)
    else if (!s.guided) att.yawTarget -= att.yawTarget * Math.min(1, dt / SAS_YAW_TAU)
    if (input.roll) att.rollTarget += input.roll * PILOT_ROLL_RATE * dt
  }

  private measureAttitude() {
    const s = this.state
    const a = this.axis(vec3())
    const { pitch, yaw } = this.anglesOf(a)
    s.attitude.pitch = pitch
    s.attitude.yaw = yaw
    s.attitude.roll = this.rollAngle()
    const vr = this.relativeVelocity(vec3())
    s.attitude.alpha = len3(vr) > 1 ? angle3(a, vr) : 0
  }

  /** Body → inertial direction. */
  private bodyToInertial(b: Readonly<Vec3>): Vec3 {
    return quatRotate(this.state.q, b)
  }

  private canLiftOff(m: number): boolean {
    const s = this.state
    // The engines, and the translation RCS along the axis (Act XI · 38: on a rock where the stack weighs 34 N, the quads lift it).
    const T = this.thrust() + this.rcsF[1]
    const up = normalize3(s.r, this.t1)
    const vertical = T * dot3(this.axis(this.t2), up)
    const w = this.env.rotationRate
    const rc = this.radius * Math.cos(this.padLatitude)
    const weight = m * (this.env.mu / (this.radius * this.radius) - w * w * rc * Math.cos(this.padLatitude))
    return vertical > weight
  }

  /** On the pad: stand upright, facing the launch azimuth, turning with the Earth. */
  private holdOnPad() {
    const s = this.state
    this.padPosition(s.t, s.r)
    const w = this.env.rotationRate
    s.v = [-w * s.r[1], w * s.r[0], 0]
    s.attitude.pitchTarget = Math.PI / 2
    s.attitude.yawTarget = 0
    this.targetQuat(s.q)
    s.w = quatRotateInv(s.q, [0, 0, w])
    for (const id of TANK_IDS) {
      const L = s.liquid[id]
      const spec = this.spec[id]
      L.u = liquidRange(id, s.stages[id].fuel / spec.fuelCapacity)[0]
      L.du = 0
      L.settled = true
    }
  }

  /**
   * Attitude control, once per step (held through the RK4 stages):
   * attitude error → rate command → angular acceleration, with the aerodynamic
   * and slosh torques fed forward; gimbal first, RCS for the rest.
   */
  private control(input: PilotInput) {
    const s = this.state
    this.gimbalX = 0
    this.gimbalZ = 0
    this.rcs[0] = this.rcs[1] = this.rcs[2] = 0
    if (s.aborted || s.payloadDeployed) return
    // The capsule in the air: its offset centre of mass holds the trim, nothing to steer but the bank.
    if (this.capsuleMode() && this.altitude < this.airTop) return
    // The booster turns at its flight computer's rate (after the step); thrust stays on the axis.
    if (this.boosterOn) return
    // So does a lander (or the air turns it, in its shell or under a canopy).
    if (this.landerOn) return

    const mp = this.mp
    const T = this.liquidThrust()
    const gimbal = this.gimbalStation()
    const arm = mp.cg - gimbal
    const gimbalTorque = T > 0 && arm > 0.5 ? T * Math.sin(GIMBAL_MAX) * arm : 0
    const I = mp.I

    let tx = 0, ty = 0, tz = 0
    if (s.sas || s.guided) {
      const qt = this.targetQuat()
      const e = quatErrorVector(s.q, qt, vec3())
      // Rate command: proportional near the target, never faster than the
      // vehicle can stop from (√(2·a·θ) with half the available torque).
      const rate = (err: number, accel: number, max: number) => {
        const m = Math.min(K_ANGLE * Math.abs(err), Math.sqrt(accel * Math.abs(err)), max)
        return Math.sign(err) * m
      }
      const tPY = gimbalTorque + RCS_TORQUE
      let rx = rate(e[0], tPY / I[0], MAX_RATE)
      let rz = rate(e[2], tPY / I[2], MAX_RATE)
      const rl = Math.hypot(rx, rz)
      if (rl > MAX_RATE) {
        rx *= MAX_RATE / rl
        rz *= MAX_RATE / rl
      }
      const ry = rate(e[1], RCS_TORQUE / I[1], MAX_ROLL_RATE)
      const w = s.w
      const ax = K_RATE * (rx - w[0])
      const ay = K_RATE * (ry - w[1])
      const az = K_RATE * (rz - w[2])
      // τ = I α + ω × Iω − τ_aero − τ_slosh
      const Iw: Vec3 = [I[0] * w[0], I[1] * w[1], I[2] * w[2]]
      const gyro = cross3(w, Iw)
      const ext = this.externalTorqueBody()
      tx = I[0] * ax + gyro[0] - ext[0]
      ty = I[1] * ay + gyro[1] - ext[1]
      tz = I[2] * az + gyro[2] - ext[2]
    } else {
      // No SAS: the keys apply torque, nothing holds the attitude.
      const avail = Math.max(gimbalTorque, RCS_TORQUE)
      tz = input.pitch * avail * 0.5
      tx = input.yaw * avail * 0.5
      ty = input.roll * RCS_TORQUE
    }

    // Gimbal: lateral force F at the gimbal (below the CG) gives τx = −arm·Fz, τz = arm·Fx.
    if (gimbalTorque > 0) {
      let fx = tz / arm
      let fz = -tx / arm
      const fmax = T * Math.sin(GIMBAL_MAX)
      const fl = Math.hypot(fx, fz)
      if (fl > fmax) {
        fx *= fmax / fl
        fz *= fmax / fl
      }
      this.gimbalX = fx / T
      this.gimbalZ = fz / T
      tx += arm * fz
      tz -= arm * fx
    }
    const clamp = (v: number) => Math.max(-RCS_TORQUE, Math.min(RCS_TORQUE, v))
    this.rcs[0] = clamp(tx)
    this.rcs[1] = clamp(ty)
    this.rcs[2] = clamp(tz)
  }

  /** Thrust of the burning liquid engine(s) at this altitude, N. */
  private liquidThrust(): number {
    const pr = this.env.atmosphere ? this.air.pressureRatio(this.altitude) : 0
    let T = 0
    for (const id of ['s1', 's2'] as const) {
      const mdot = this.burnMdot[id]
      if (mdot <= 0) continue
      const e = this.spec[id].engine
      T += mdot * G0 * ispAt(e.ispSl, e.ispVac, pr)
    }
    return T
  }

  private gimbalStation(): number {
    return this.burnMdot.s1 > 0 ? LAYOUT.s1.gimbalX : LAYOUT.s2.gimbalX
  }

  /** Aerodynamic + slosh torque on the body now (body frame), for the controller's feed-forward. */
  private externalTorqueBody(): Vec3 {
    const s = this.state
    const y = this.y
    this.packState(y, this.mass())
    this.aero(y, this.aeroF, this.aeroT)
    const tb = quatRotateInv(s.q, this.aeroT)
    const sl = this.sloshTorque(y)
    tb[0] += sl[0]
    tb[1] += sl[1]
    tb[2] += sl[2]
    const bs = this.spec.boosters
    if (this.burnMdot.boosters > 0 && bs) {
      const pr = this.env.atmosphere ? this.air.pressureRatio(this.altitude) : 0
      const T = this.burnMdot.boosters * G0 * ispAt(bs.engine.ispSl, bs.engine.ispVac, pr)
      this.boosterLoads(T, this.mp.cg, this.boosterF, this.boosterT)
      tb[0] += this.boosterT[0]
      tb[1] += this.boosterT[1]
      tb[2] += this.boosterT[2]
    }
    return tb
  }

  /** An ullage burn (RCS, along the axis) settles the propellant of a liquid stage that wants to light. */
  private updateUllage() {
    const s = this.state
    s.ullage = null
    this.ullageF = 0
    if (s.aborted || s.crashed || s.payloadDeployed || s.landed || s.throttle <= 0) return
    for (const id of ['s1', 's2'] as const) {
      const st = s.stages[id]
      if (!st.attached || !st.ignited || st.fuel <= this.unusable(id)) continue
      // Full-fluid levels: an engine starved out by a tilted surface needs the same push to resettle it.
      if (s.liquid[id].settled && !(this.full && this.isBurning(id) && this.feed[id] <= 0)) continue
      if (id === 's2' && s.stages.s1.attached) continue
      s.ullage = id
      this.ullageF = ULLAGE_ACCEL * this.mass()
      if (!s.events.some((e) => e.type === 'ullage' && s.t - e.t < 30)) this.emit('ullage', { stage: id })
      return
    }
  }

  /**
   * Translation RCS for this step (Act V): each body axis pushes with its
   * share of its quads' force (held through the RK4 stages, like the gimbal),
   * burning hydrazine at F / (Isp g₀), capped by what the tank holds.
   */
  private updateRcs(dt: number) {
    const F = this.rcsF
    F[0] = F[1] = F[2] = 0
    this.rcsMag = 0
    this.rcsMdot = 0
    if (!this.translating()) return
    const c = this.state.translate!
    let sum = 0
    for (let i = 0; i < 3; i++) {
      F[i] = c[i]! * RCS_AXIS_FORCE[i]!
      sum += Math.abs(F[i]!)
    }
    let mdot = sum / (RCS.isp * G0)
    const fuel = this.state.stages.sat.fuel - this.burnMdot.sat * dt
    const k = mdot > 0 && mdot * dt > fuel ? Math.max(0, fuel / (mdot * dt)) : 1
    mdot *= k
    for (let i = 0; i < 3; i++) F[i]! *= k
    this.rcsMdot = mdot
    this.rcsMag = len3(F)
  }

  // -------------------------------------------------------------------------
  // Mass properties
  // -------------------------------------------------------------------------

  private massProps(): MassProps {
    const s = this.state
    const L = LAYOUT
    const items: { m: number; x: number; len: number; r: number; ox: number; oz: number }[] = []
    const add = (m: number, x: number, len: number, r: number, ox = 0, oz = 0) => {
      if (m > 0) items.push({ m, x, len, r, ox, oz })
    }
    const tanks: Record<TankId, TankProps> = {
      s1: { present: false, mass: 0, fill: 0, h: 0, ms: 0, L: 1 },
      s2: { present: false, mass: 0, fill: 0, h: 0, ms: 0, L: 1 },
    }
    // A fitted kick motor lifts the payload by its own height (whether or not it is still attached).
    const shift = this.spec.kick ? L.kick.payloadShift : 0
    // The booster coming home is Stage 1 alone: nothing above its interstage.
    const booster = s.booster.active
    let bottom: number = L.payload.bottom + shift
    let top: number = booster ? L.s1.shell[1] : L.payload.top + shift
    let cdA = this.spec.coreCdA * 0.4
    const strips: Strip[] = []
    const kick = s.stages.kick
    // The payload with only a kick motor under it, or with nothing (a satellite on its own thrusters).
    const kickOnly = !s.payloadDeployed && !s.stages.s2.attached && !s.stages.s1.attached

    if (!booster) add(this.spec.payloadMass - (s.payloadReleased ?? 0), L.payload.x + shift, L.payload.len, L.payload.r)
    // Hydrazine sits in the satellite's own tank, near its middle.
    if (s.stages.sat.attached) add(s.stages.sat.fuel, L.payload.x + shift, L.payload.len * 0.3, L.payload.r * 0.5)
    if (!s.payloadDeployed && kick.attached && this.spec.kick) {
      add(this.spec.kick.dryMass, L.kick.x, L.kick.len, L.kick.r)
      add(kick.fuel, L.kick.x, L.kick.len * Math.cbrt(Math.max(0, kick.fuel) / this.spec.kick.fuelCapacity), L.kick.r)
      bottom = L.kick.bottom
    }
    if (!s.payloadDeployed) {
      if (s.fairingAttached) {
        add(this.spec.fairingMass, L.fairing.x, L.fairing.len, L.core.r)
        top = L.fairing.top
      }
      cdA = kickOnly ? this.spec.coreCdA * 0.4 : this.spec.coreCdA
      for (const id of TANK_IDS) {
        const st = s.stages[id]
        if (!st.attached) continue
        const spec = this.spec[id]
        const sh = L[id].shell
        add(spec.dryMass - spec.engine.mass * spec.engineCount, (sh[0] + sh[1]) / 2, sh[1] - sh[0], L.core.r)
        add(spec.engine.mass * spec.engineCount, L[id].engineX, 2, 1)
        const fill = st.fuel / spec.fuelCapacity
        const h = liquidHeight(id, fill)
        add(st.fuel, s.liquid[id].u, h, L.core.r)
        const a = L.core.r
        const th = Math.tanh((XI1 * Math.max(h, 0.05)) / a)
        const msFrac = h > 0.05 ? Math.min(0.8, (2 * a * th) / (XI1 * (XI1 * XI1 - 1) * h)) : 0
        tanks[id] = { present: st.fuel > 1, mass: st.fuel, fill, h, ms: st.fuel * msFrac, L: a / (XI1 * th) }
        bottom = id === 's1' ? 0 : Math.min(bottom, L.s2.bottom)
      }
      const b = s.stages.boosters
      const bs = this.spec.boosters
      if (b.attached && bs) {
        const LB = this.boosterLayout
        const n = this.boosterCount
        const sh = LB.shell
        const gr = LB.grain
        for (const ang of boosterAnglesFor(n)) {
          const ox = Math.cos(ang) * LB.offset, oz = Math.sin(ang) * LB.offset
          add(bs.dryMass / n, (sh[0] + sh[1]) / 2, sh[1] - sh[0], LB.r, ox, oz)
          add(b.fuel / n, (gr[0] + gr[1]) / 2, gr[1] - gr[0], LB.r, ox, oz)
        }
        cdA += bs.cdA
        for (let i = 0; i < STRIPS_BOOSTER; i++) {
          const len = (sh[1] - sh[0]) / STRIPS_BOOSTER
          strips.push({ x: sh[0] + len * (i + 0.5), w: 2 * LB.r * n, len })
        }
      }
    }
    // Without the core under it, the stack is no wider than the payload.
    const narrow = s.payloadDeployed || kickOnly
    for (let i = 0; i < STRIPS_CORE; i++) {
      const len = (top - bottom) / STRIPS_CORE
      strips.push({ x: bottom + len * (i + 0.5), w: 2 * (narrow ? L.payload.r : L.core.r), len })
    }

    let m = 0, mx = 0
    for (const it of items) {
      m += it.m
      mx += it.m * it.x
    }
    const cg = mx / m
    let Ixx = 0, Iyy = 0, Izz = 0
    for (const it of items) {
      const dy = it.x - cg
      const own = it.m * (it.len * it.len / 12 + it.r * it.r / 4)
      Ixx += it.m * (dy * dy + it.oz * it.oz) + own
      Izz += it.m * (dy * dy + it.ox * it.ox) + own
      Iyy += it.m * (it.ox * it.ox + it.oz * it.oz) + (it.m * it.r * it.r) / 2
    }
    const noseLen = !s.payloadDeployed && s.fairingAttached ? L.fairing.len : 1
    return {
      m,
      cg,
      I: [Ixx, Iyy, Izz],
      bottom,
      top,
      cdA,
      sRef: Math.PI * (narrow ? L.payload.r : L.core.r) ** 2,
      sBase:
        Math.PI * (narrow ? L.payload.r : L.core.r) ** 2 +
        (!s.payloadDeployed && s.stages.boosters.attached && this.spec.boosters
          ? this.boosterCount * Math.PI * this.boosterLayout.r ** 2
          : 0),
      noseCp: top - 0.466 * noseLen,
      strips,
      tanks,
    }
  }

  // -------------------------------------------------------------------------
  // Integration
  // -------------------------------------------------------------------------

  private packState(y: Float64Array, m: number) {
    const s = this.state
    y[RX] = s.r[0]; y[RX + 1] = s.r[1]; y[RX + 2] = s.r[2]
    y[VX] = s.v[0]; y[VX + 1] = s.v[1]; y[VX + 2] = s.v[2]
    y[M] = m
    y[LG] = s.losses.gravity; y[LD] = s.losses.drag; y[LS] = s.losses.steering; y[DVI] = s.dvSpent
    y[QW] = s.q[0]; y[QW + 1] = s.q[1]; y[QW + 2] = s.q[2]; y[QW + 3] = s.q[3]
    y[WX] = s.w[0]; y[WX + 1] = s.w[1]; y[WX + 2] = s.w[2]
    TANK_IDS.forEach((id, k) => {
      const L = s.liquid[id]
      const o = TANK0 + 6 * k
      y[o] = L.u; y[o + 1] = L.du; y[o + 2] = L.dx; y[o + 3] = L.dz; y[o + 4] = L.ddx; y[o + 5] = L.ddz
    })
  }

  private integrate(dt: number, m0: number) {
    const s = this.state
    const y = this.y
    this.packState(y, m0)
    this.rk.step(this.deriv, s.t, y, dt)
    s.r = [y[RX]!, y[RX + 1]!, y[RX + 2]!]
    s.v = [y[VX]!, y[VX + 1]!, y[VX + 2]!]
    s.losses.gravity = y[LG]!
    s.losses.drag = y[LD]!
    s.losses.steering = y[LS]!
    s.dvSpent = y[DVI]!
    s.q = quatNormalize([y[QW]!, y[QW + 1]!, y[QW + 2]!, y[QW + 3]!])
    s.w = [y[WX]!, y[WX + 1]!, y[WX + 2]!]

    // Liquids: walls stop the liquid; the slosh mass stays inside the tank.
    TANK_IDS.forEach((id, k) => {
      const L = s.liquid[id]
      const o = TANK0 + 6 * k
      const tp = this.mp.tanks[id]
      if (!s.stages[id].attached || !tp.present) {
        L.settled = s.stages[id].attached
        return
      }
      const [lo, hi] = liquidRange(id, tp.fill)
      L.u = y[o]!
      L.du = y[o + 1]!
      if (L.u <= lo) {
        L.u = lo
        if (L.du < 0) L.du = 0
      } else if (L.u >= hi) {
        L.u = hi
        if (L.du > 0) L.du = 0
      }
      const lim = this.full ? Math.max(0.8 * LAYOUT.core.r, MAX_SURFACE_SLOPE * tp.L) : 0.8 * LAYOUT.core.r
      L.dx = Math.max(-lim, Math.min(lim, y[o + 2]!))
      L.dz = Math.max(-lim, Math.min(lim, y[o + 3]!))
      L.ddx = y[o + 4]!
      L.ddz = y[o + 5]!
      L.settled = L.u - tp.h / 2 <= LAYOUT[id].tank[0] + FEED_GAP || tankLength(id) - tp.h < FEED_GAP
    })
  }

  /** Aerodynamic force (inertial, N) and torque about the CG (inertial, N·m) for state y. */
  private aero(y: Float64Array, F: Vec3, Tq: Vec3) {
    F[0] = F[1] = F[2] = 0
    Tq[0] = Tq[1] = Tq[2] = 0
    if (!this.env.atmosphere) return
    const x = y[RX]!, yy = y[RX + 1]!, z = y[RX + 2]!
    const alt = Math.hypot(x, yy, z) - this.radius
    if (alt >= this.airTop) return
    if (this.landerOn) {
      // Act VII: drag along the air-relative velocity, from the shell, the canopies or the craft itself.
      const w = this.env.rotationRate
      const vr = this.a1
      vr[0] = y[VX]! + w * yy
      vr[1] = y[VX + 1]! - w * x
      vr[2] = y[VX + 2]!
      landerDrag(this.air, alt, vr, this.state.lander!, this.state.t, F)
      return
    }
    if (this.capsuleMode()) {
      // Blunt body trimmed by its offset CG: drag and banked lift through the CG (no torque), plus the canopies.
      capsuleForce(x, yy, z, y[VX]!, y[VX + 1]!, y[VX + 2]!, this.state.capsule.bank, this.chuteDrag, this.liftOn, this.env.rotationRate, F)
      return
    }
    const rho = this.air.density(alt)
    const w = this.env.rotationRate
    const vrx = y[VX]! + w * yy, vry = y[VX + 1]! - w * x, vrz = y[VX + 2]!
    if (this.boosterOn) {
      // Tail first, held into the airflow by the grid fins: drag along the air-relative
      // velocity, and the lift the fins are asked for, across it (both through the CG).
      const vr = Math.hypot(vrx, vry, vrz)
      if (vr < 1e-6) return
      const D = 0.5 * rho * BOOSTER_CDA * vr * vr
      const ux = vrx / vr, uy = vry / vr, uz = vrz / vr
      const f = this.state.booster.fins
      const fa = f[0] * ux + f[1] * uy + f[2] * uz
      F[0] = D * (f[0] - fa * ux - ux)
      F[1] = D * (f[1] - fa * uy - uy)
      F[2] = D * (f[2] - fa * uz - uz)
      return
    }
    const q: Quat = [y[QW]!, y[QW + 1]!, y[QW + 2]!, y[QW + 3]!]
    const a = quatRotate(q, [0, 1, 0], this.a1)
    const wi = quatRotate(q, [y[WX]!, y[WX + 1]!, y[WX + 2]!], this.a2)
    const mp = this.mp

    // Axial drag (along the axis, against the axial airflow).
    const vax = vrx * a[0] + vry * a[1] + vrz * a[2]
    const fAx = -0.5 * rho * mp.cdA * Math.abs(vax) * vax
    F[0] += fAx * a[0]; F[1] += fAx * a[1]; F[2] += fAx * a[2]

    const local = this.a3
    const addAt = (station: number, fx: number, fy: number, fz: number) => {
      F[0] += fx; F[1] += fy; F[2] += fz
      const d = station - mp.cg
      // τ = (d·a) × f
      Tq[0] += d * (a[1] * fz - a[2] * fy)
      Tq[1] += d * (a[2] * fx - a[0] * fz)
      Tq[2] += d * (a[0] * fy - a[1] * fx)
    }
    const crossflowAt = (station: number) => {
      const d = station - mp.cg
      // Local air velocity: v_rel + ω × (d·a); keep the part across the axis.
      local[0] = vrx + d * (wi[1] * a[2] - wi[2] * a[1])
      local[1] = vry + d * (wi[2] * a[0] - wi[0] * a[2])
      local[2] = vrz + d * (wi[0] * a[1] - wi[1] * a[0])
      const ax = local[0] * a[0] + local[1] * a[1] + local[2] * a[2]
      local[0] -= ax * a[0]
      local[1] -= ax * a[1]
      local[2] -= ax * a[2]
      return ax
    }

    // Slender-body normal force (2·q·S·α) where the body first meets the air:
    // the nose when flying nose-first, the blunt base when falling tail-first.
    // Without fins it sits ahead of the CG either way, so it destabilizes.
    if (vax > 0) {
      crossflowAt(mp.noseCp)
      const k = -rho * mp.sRef * vax
      addAt(mp.noseCp, k * local[0], k * local[1], k * local[2])
    } else if (vax < 0) {
      crossflowAt(mp.bottom)
      const k = rho * mp.sBase * vax
      addAt(mp.bottom, k * local[0], k * local[1], k * local[2])
    }
    // Cross-flow drag strip by strip: −½ρ Cd w Δx |v⊥| v⊥.
    for (const st of mp.strips) {
      crossflowAt(st.x)
      const vp = Math.hypot(local[0], local[1], local[2])
      if (vp < 1e-9) continue
      const k = -0.5 * rho * CD_CROSS * st.w * st.len * vp
      addAt(st.x, k * local[0], k * local[1], k * local[2])
    }
  }

  /** Slosh reaction torque on the body (body frame), from the pendulum spring and damper. */
  private sloshTorque(y: Float64Array, fAxial?: number): Vec3 {
    const out = vec3()
    const s = this.state
    const fy = fAxial ?? this.lastSpecificAxial
    TANK_IDS.forEach((id, k) => {
      const tp = this.mp.tanks[id]
      if (!tp.present || !s.stages[id].attached || tp.ms <= 0) return
      const o = TANK0 + 6 * k
      const w2 = Math.abs(fy) / tp.L
      const c = 2 * this.zeta * Math.sqrt(w2) + SLOSH_C0
      const fx = tp.ms * (w2 * y[o + 2]! + c * y[o + 4]!)
      const fz = tp.ms * (w2 * y[o + 3]! + c * y[o + 5]!)
      const d = y[o]! - this.mp.cg
      // τ = (d ŷ) × (fx x̂ + fz ẑ) = d (fz x̂ − fx ẑ)
      out[0] += d * fz
      out[2] -= d * fx
    })
    return out
  }

  private lastSpecificAxial = G0
  private readonly boosterF = vec3()
  private readonly boosterT = vec3()
  private readonly idealBoosters: boolean

  /**
   * Strap-on boosters, each at its own throat off the core axis (body frame):
   * total force and torque about the CG for a total booster thrust T.
   */
  private boosterLoads(T: number, cg: number, F: Vec3, Tq: Vec3) {
    F[0] = F[1] = F[2] = 0
    Tq[0] = Tq[1] = Tq[2] = 0
    const n = this.boosterCount
    if (T <= 0 || n <= 0) return
    const cant = this.idealBoosters ? 0 : SOLID_MISALIGN
    const imbalance = this.idealBoosters ? 0 : SOLID_IMBALANCE
    const sd = Math.sin(cant), cd = Math.cos(cant)
    const dx = Math.cos(SOLID_MISALIGN_DIR), dz = Math.sin(SOLID_MISALIGN_DIR)
    const ry = BOOSTER_THROAT_X - cg
    for (const ang of boosterAnglesFor(n)) {
      // The cosine pattern sums to zero round a symmetric set: the total is unchanged.
      const Ti = (T / n) * (1 + imbalance * Math.cos(ang))
      const ox = Math.cos(ang) * this.boosterLayout.offset, oz = Math.sin(ang) * this.boosterLayout.offset
      const fx = Ti * sd * dx, fy = Ti * cd, fz = Ti * sd * dz
      F[0] += fx; F[1] += fy; F[2] += fz
      // τ = r × f, r = (ox, ry, oz)
      Tq[0] += ry * fz - oz * fy
      Tq[1] += oz * fx - ox * fz
      Tq[2] += ox * fy - ry * fx
    }
  }

  private readonly deriv = (t: number, y: Float64Array, out: Float64Array): void => {
    const s = this.state
    const mp = this.mp
    const x = y[RX]!, yy = y[RX + 1]!, z = y[RX + 2]!
    const vx = y[VX]!, vy = y[VX + 1]!, vz = y[VX + 2]!
    const m = y[M]!
    const r2 = x * x + yy * yy + z * z
    const r = Math.sqrt(r2)
    const ux = x / r, uy = yy / r, uz = z / r
    const g = this.env.mu / r2

    const q: Quat = [y[QW]!, y[QW + 1]!, y[QW + 2]!, y[QW + 3]!]
    const ql = Math.hypot(q[0], q[1], q[2], q[3])
    q[0] /= ql; q[1] /= ql; q[2] /= ql; q[3] /= ql
    const wb: Vec3 = [y[WX]!, y[WX + 1]!, y[WX + 2]!]

    // Thrust (body frame): solids along the axis, liquids through the gimbal; plus ullage RCS.
    const alt = r - this.radius
    const pr = this.env.atmosphere ? this.air.pressureRatio(alt) : 0
    let Tsolid = 0, Tliq = 0, Tbooster = 0
    for (const id of STAGE_IDS) {
      const mdot = this.burnMdot[id]
      if (mdot <= 0) continue
      const e = this.stageSpec(id)!.engine
      const T = mdot * G0 * ispAt(e.ispSl, e.ispVac, pr)
      if (id === 'boosters') Tbooster += T
      else if (e.solid) Tsolid += T
      else Tliq += T
    }
    const bF = this.boosterF, bT = this.boosterT
    this.boosterLoads(Tbooster, mp.cg, bF, bT)
    const gx = this.gimbalX, gz = this.gimbalZ
    const cosG = Math.sqrt(Math.max(0, 1 - gx * gx - gz * gz))
    const rF = this.rcsF
    const thrustB: Vec3 = [Tliq * gx + bF[0] + rF[0], Tsolid + bF[1] + Tliq * cosG + this.ullageF + rF[1], Tliq * gz + bF[2] + rF[2]]
    Tsolid += Tbooster
    const thrustI = quatRotate(q, thrustB, vec3())
    const Ttot = Tsolid + Tliq

    // Aerodynamics.
    const Fa = this.aeroF, Ta = this.aeroT
    this.aero(y, Fa, Ta)

    // Translation.
    const fx = (thrustI[0] + Fa[0]) / m
    const fy = (thrustI[1] + Fa[1]) / m
    const fz = (thrustI[2] + Fa[2]) / m
    out[RX] = vx; out[RX + 1] = vy; out[RX + 2] = vz
    out[VX] = -g * ux + fx
    out[VX + 1] = -g * uy + fy
    out[VX + 2] = -g * uz + fz
    // Perturbations (J₂, third bodies …): each adds its own acceleration.
    if (this.perturbations.length > 0) {
      const pR = this.pertR, pV = this.pertV, pA = this.pertAcc
      pR[0] = x; pR[1] = yy; pR[2] = z
      pV[0] = vx; pV[1] = vy; pV[2] = vz
      for (const p of this.perturbations) {
        pA[0] = pA[1] = pA[2] = 0
        p.accel(pR, pV, t, pA)
        out[VX] = out[VX]! + pA[0]
        out[VX + 1] = out[VX + 1]! + pA[1]
        out[VX + 2] = out[VX + 2]! + pA[2]
      }
    }
    out[M] = -this.mdotTotal

    // Specific force in the body frame (what the liquid and the crew feel).
    const fb = quatRotateInv(q, [fx, fy, fz], vec3())
    this.lastSpecificAxial = fb[1]

    // Rotation: torques in the body frame.
    const tq = quatRotateInv(q, Ta, vec3())
    // Gimbal: lateral force at the gimbal station.
    if (Tliq > 0) {
      const d = this.gimbalStation() - mp.cg
      tq[0] += d * (Tliq * gz)
      tq[2] -= d * (Tliq * gx)
    }
    tq[0] += this.rcs[0] + bT[0]
    tq[1] += this.rcs[1] + bT[1]
    tq[2] += this.rcs[2] + bT[2]
    const sl = this.sloshTorque(y, fb[1])
    tq[0] += sl[0]
    tq[2] += sl[2]
    if (this.extended) {
      this.ggR[0] = x
      this.ggR[1] = yy
      this.ggR[2] = z
      gravityGradientTorque(this.env.mu, this.ggR, q, mp.I, this.ggT)
      tq[0] += this.ggT[0]
      tq[1] += this.ggT[1]
      tq[2] += this.ggT[2]
    }
    const I = mp.I
    const gyx = wb[1] * (I[2] * wb[2]) - wb[2] * (I[1] * wb[1])
    const gyy = wb[2] * (I[0] * wb[0]) - wb[0] * (I[2] * wb[2])
    const gyz = wb[0] * (I[1] * wb[1]) - wb[1] * (I[0] * wb[0])
    // The booster's attitude is held by its flight computer (turned after the step at its rate).
    const hold = this.boosterOn || this.landerOn ? 0 : 1
    const ax = (hold * (tq[0] - gyx)) / I[0]
    const ay = (hold * (tq[1] - gyy)) / I[1]
    const az = (hold * (tq[2] - gyz)) / I[2]
    out[WX] = ax; out[WX + 1] = ay; out[WX + 2] = az
    this.lastWdot[0] = ax; this.lastWdot[1] = ay; this.lastWdot[2] = az
    // q̇ = ½ q ⊗ (0, ω)
    out[QW] = 0.5 * (-q[1] * wb[0] - q[2] * wb[1] - q[3] * wb[2])
    out[QW + 1] = 0.5 * (q[0] * wb[0] + q[2] * wb[2] - q[3] * wb[1])
    out[QW + 2] = 0.5 * (q[0] * wb[1] + q[3] * wb[0] - q[1] * wb[2])
    out[QW + 3] = 0.5 * (q[0] * wb[2] + q[1] * wb[1] - q[2] * wb[0])

    // Liquids.
    const wPerp2 = wb[0] * wb[0] + wb[2] * wb[2]
    TANK_IDS.forEach((id, k) => {
      const o = TANK0 + 6 * k
      const tp = mp.tanks[id]
      if (!tp.present || !s.stages[id].attached) {
        for (let i = 0; i < 6; i++) out[o + i] = 0
        return
      }
      // Along the axis the liquid moves at −f_axial relative to the tank, flung outward by tumbling.
      out[o] = y[o + 1]!
      out[o + 1] = -fb[1] + wPerp2 * (y[o]! - mp.cg) - LIQUID_C * y[o + 1]!
      // Lateral slosh pendulum, driven by the lateral specific force and the angular acceleration.
      const w2 = Math.abs(fb[1]) / tp.L
      const c = 2 * this.zeta * Math.sqrt(w2) + SLOSH_C0
      const d = y[o]! - mp.cg
      // (ω̇ × d ŷ) = d (−ω̇z x̂ + ω̇x ẑ)
      out[o + 2] = y[o + 4]!
      out[o + 3] = y[o + 5]!
      out[o + 4] = -w2 * y[o + 2]! - c * y[o + 4]! - fb[0] + d * this.lastWdot[2]
      out[o + 5] = -w2 * y[o + 3]! - c * y[o + 5]! - fb[2] - d * this.lastWdot[0]
    })

    // Loss integrals: air-relative in the air, inertial above it. (At GEO the
    // co-rotating frame moves at 3.07 km/s, faster than a transfer orbit's
    // apoapsis: air-relative, a prograde burn there would count as retrograde.)
    const w = alt < this.airTop ? this.env.rotationRate : 0
    const vrx = vx + w * yy, vry = vy - w * x, vrz = vz
    const vrel = Math.hypot(vrx, vry, vrz)
    if (Ttot > 0) {
      const sinG = vrel > 1 ? (vrx * ux + vry * uy + vrz * uz) / vrel : 1
      let tx = thrustI[0], ty = thrustI[1], tz = thrustI[2]
      if (alt >= this.airTop && vrel > 1) {
        // Above the air, thrust out of the orbit plane turns the plane: that is what such a
        // burn is for, not a loss. Only the in-plane part's angle to the velocity counts.
        let hx = uy * vz - uz * vy, hy = uz * vx - ux * vz, hz = ux * vy - uy * vx
        const hl = Math.hypot(hx, hy, hz)
        if (hl > 0) {
          hx /= hl
          hy /= hl
          hz /= hl
          const tn = tx * hx + ty * hy + tz * hz
          tx -= tn * hx
          ty -= tn * hy
          tz -= tn * hz
        }
      }
      const tI = Math.hypot(tx, ty, tz)
      const cosA = tI < 1e-9 ? 1 : vrel > 1 ? (vrx * tx + vry * ty + vrz * tz) / (vrel * tI) : (tx * ux + ty * uy + tz * uz) / tI
      out[LG] = g * sinG
      // Above the air a burn against the velocity is a brake by choice (a retro burn), not a
      // steering loss: only thrust off the velocity line, in the orbit plane, counts there.
      out[LS] = (Ttot / m) * (1 - (alt < this.airTop ? cosA : Math.abs(cosA)))
      out[DVI] = Ttot / m
    } else {
      out[LG] = 0
      out[LS] = 0
      out[DVI] = 0
    }
    out[LD] = vrel > 1e-6 ? Math.max(0, -(Fa[0] * vrx + Fa[1] * vry + Fa[2] * vrz) / (vrel * m)) : 0
    // Translation RCS: Δv delivered (not an ascent loss of any kind).
    if (this.rcsMag > 0) out[DVI] += this.rcsMag / m
  }

  // -------------------------------------------------------------------------
  // Endings
  // -------------------------------------------------------------------------

  // -------------------------------------------------------------------------
  // Capsule (Act IV)
  // -------------------------------------------------------------------------

  /**
   * Before the step: the bank rolls toward its command (the roll keys move
   * the command while the autopilot is not flying it), and the canopy drag
   * and lift are fixed for the step.
   */
  private updateCapsuleControls(dt: number, input: PilotInput, inAir: boolean) {
    const s = this.state
    const c = s.capsule
    if (inAir && input.roll && !s.guided) c.bankTarget = wrapPi(c.bankTarget + input.roll * PILOT_BANK_RATE * dt)
    const d = wrapPi(c.bankTarget - c.bank)
    const max = CAPSULE.bankRate * dt
    c.bank = wrapPi(c.bank + Math.max(-max, Math.min(max, d)))
    const ch = c.chutes
    // The drogues are cut away once the mains have filled.
    if (ch.drogue.phase === 'open' && ch.mains.phase === 'open' && s.t - ch.mains.t0 >= CHUTES.mains.inflateS) ch.drogue.phase = 'cut'
    let cdA = 0
    for (const id of ['drogue', 'mains'] as const) {
      if (ch[id].phase === 'open') cdA += chuteCdA(id) * chuteInflation(id, s.t - ch[id].t0)
    }
    this.chuteDrag = cdA
    // Out come the canopies, off goes the lift: the capsule hangs below them.
    this.liftOn = ch.drogue.phase === 'stowed' && ch.mains.phase === 'stowed'
  }

  /**
   * After the step: read-outs from the force model at the new state (heating,
   * sensed g, Mach, q), the entry-interface and peak-heating marks, canopies
   * tearing outside their windows, the spent retro pack dropping, and the
   * attitude the air gives the capsule.
   */
  private capsuleAfterStep(dt: number) {
    const s = this.state
    const c = s.capsule
    const alt = this.altitude
    if (alt < c.minAltitude) c.minAltitude = alt
    if (c.retroBurnoutT !== null && s.stages.kick.attached && s.t - c.retroBurnoutT >= RETRO_SEP_DELAY) this.jettisonRetro()

    const rl = len3(s.r)
    const vr = dot3(s.v, s.r) / rl
    if (c.entryGammaDeg === null && alt < ENTRY_INTERFACE && vr < 0) {
      const v = len3(s.v)
      c.entryGammaDeg = Math.asin(Math.max(-1, Math.min(1, vr / v))) / DEG
      c.entrySpeed = v
      this.emit('entry-interface', { gammaDeg: c.entryGammaDeg })
    }

    const F = this.aeroF
    const a = this.env.atmosphere
      ? capsuleForce(s.r[0], s.r[1], s.r[2], s.v[0], s.v[1], s.v[2], c.bank, this.chuteDrag, this.liftOn, this.env.rotationRate, F)
      : { rho: 0, speed: 0, q: 0, mach: 0 }
    if (!this.env.atmosphere) F[0] = F[1] = F[2] = 0
    const T = this.thrust()
    const ax = this.axis(this.t2)
    const m = this.mass()
    c.g = Math.hypot(F[0] + T * ax[0], F[1] + T * ax[1], F[2] + T * ax[2]) / m / G0
    c.mach = a.mach
    c.q = a.q
    c.heatFlux = heatFlux(a.rho, a.speed)
    c.heatLoad += c.heatFlux * dt
    if (c.heatFlux > c.peakHeatFlux) c.peakHeatFlux = c.heatFlux
    else if (!c.peakHeatingPassed && c.peakHeatFlux > 10_000 && c.heatFlux < 0.97 * c.peakHeatFlux) {
      c.peakHeatingPassed = true
      this.emit('peak-heating', { heatFlux: c.peakHeatFlux })
    }
    const ch = c.chutes
    const canopy = ch.drogue.phase !== 'stowed' || ch.mains.phase !== 'stowed'
    if (!canopy) c.peakG = Math.max(c.peakG, c.g)
    else c.canopyG = Math.max(c.canopyG, c.g)
    for (const id of ['drogue', 'mains'] as const) {
      if (ch[id].phase === 'open' && !chuteWindowOpen(id, a.mach, a.q)) this.tearChute(id)
    }
    if (alt < this.airTop && a.speed > 1) this.trimAttitude(dt, a.q, canopy)
  }

  /**
   * The air turns the capsule to its trim: heat shield forward, the axis
   * tilted by the trim angle toward the (banked) lift; under a canopy it
   * hangs below it, axis against the airflow. The turn is fast once the air
   * is thick (≈ 2 s), slow in the thin air near the top.
   */
  private trimAttitude(dt: number, q: number, canopy: boolean) {
    const s = this.state
    const c = s.capsule
    const vh = normalize3(this.relativeVelocity(this.h1), this.h1)
    const up = normalize3(s.r, this.h2)
    const k = dot3(up, vh)
    const l: Vec3 = [up[0] - k * vh[0], up[1] - k * vh[1], up[2] - k * vh[2]]
    if (len3(l) < 1e-6) return
    normalize3(l, l)
    const side = cross3(vh, l)
    const cb = Math.cos(c.bank), sb = Math.sin(c.bank)
    const lb: Vec3 = [cb * l[0] + sb * side[0], cb * l[1] + sb * side[1], cb * l[2] + sb * side[2]]
    const alpha = canopy ? 0 : CAPSULE.trimAlpha
    const ca = Math.cos(alpha), sa = Math.sin(alpha)
    const d: Vec3 = [-ca * vh[0] + sa * lb[0], -ca * vh[1] + sa * lb[1], -ca * vh[2] + sa * lb[2]]
    normalize3(d, d)
    // Body z across the lift plane, x completes the frame.
    const bz = normalize3(cross3(lb, d), vec3(), side)
    const bx = cross3(d, bz)
    const qt = quatFromBasis(bx, d, bz)
    const w = Math.min(1, (Math.min(1, q / TRIM_FULL_Q) * dt) / TRIM_TAU)
    if (w <= 0) return
    const q0 = s.q
    const sign = q0[0] * qt[0] + q0[1] * qt[1] + q0[2] * qt[2] + q0[3] * qt[3] < 0 ? -1 : 1
    s.q = quatNormalize([
      (1 - w) * q0[0] + w * sign * qt[0],
      (1 - w) * q0[1] + w * sign * qt[1],
      (1 - w) * q0[2] + w * sign * qt[2],
      (1 - w) * q0[3] + w * sign * qt[3],
    ])
    s.w = vec3()
  }

  // -------------------------------------------------------------------------
  // Booster coming home (Act IV · 4.4)
  // -------------------------------------------------------------------------

  /**
   * After the step: the flight computer turns the booster toward its
   * commanded attitude at its rate; sensed g and dynamic pressure are read
   * out; and a landing burn that has brought the booster to a stop above the
   * ground shuts down (three engines at their floor cannot hover: it would
   * climb away).
   */
  private boosterAfterStep(dt: number) {
    const s = this.state
    const b = s.booster
    if (s.sas || s.guided) {
      const att = s.attitude
      s.q = turnAxisToward(s.q, this.directionFor(att.pitchTarget, att.yawTarget, this.t2), BOOSTER.slewRate * dt)
    }
    s.w = vec3()
    const m = this.mass()
    const y = this.y
    this.packState(y, m)
    this.aero(y, this.aeroF, this.aeroT)
    const T = this.thrust()
    const ax = this.axis(this.t2)
    const F = this.aeroF
    b.g = Math.hypot(F[0] + T * ax[0], F[1] + T * ax[1], F[2] + T * ax[2]) / m / G0
    if (b.g > b.peakG) b.peakG = b.g
    const q = this.dynamicPressure()
    if (q > b.peakQ) b.peakQ = q
    if (b.burn === 'landing') {
      const alt = this.altitude
      const vz = dot3(this.relativeVelocity(this.t1), normalize3(s.r, this.h1))
      if (vz >= 0 && alt > 1) {
        b.stoppedAlt = alt
        this.endBoosterBurn()
      }
    }
  }

  /**
   * The booster meets the ground. On its legs, upright and slow enough it
   * stands: true. Otherwise false (the caller destroys it). Either way the
   * contact speeds and tilt are kept for the debrief.
   */
  private touchdown(): boolean {
    const s = this.state
    const b = s.booster
    const vr = this.relativeVelocity(vec3())
    const up = normalize3(s.r)
    const vz = dot3(vr, up)
    const vh = len3(reject3(vr, up))
    const tilt = angle3(this.axis(), up)
    b.touchdown = { vertical: Math.max(0, -vz), horizontal: vh, tiltDeg: tilt / DEG }
    const L = BOOSTER.touchdown
    if (!b.legs || -vz > L.vertical || vh > L.horizontal || tilt > L.tilt) return false
    s.r = [up[0] * this.radius, up[1] * this.radius, up[2] * this.radius]
    this.endBoosterBurn()
    b.landed = true
    // Standing on the ground it feels its weight, 1 g.
    b.g = 1
    s.throttle = 0
    const w = this.env.rotationRate
    s.v = [-w * s.r[1], w * s.r[0], 0]
    s.w = vec3()
    s.attitude.pitchTarget = Math.PI / 2
    this.targetQuat(s.q)
    this.emit('touchdown', { impactSpeed: -vz })
    return true
  }

  /** The capsule reaches the water slowly enough: it floats, turning with the Earth. */
  private splashdown() {
    const s = this.state
    const speed = len3(this.relativeVelocity(vec3()))
    const up = normalize3(s.r)
    s.r = [up[0] * this.radius, up[1] * this.radius, up[2] * this.radius]
    s.capsule.splashed = true
    s.capsule.splashSpeed = speed
    s.throttle = 0
    const w = this.env.rotationRate
    s.v = [-w * s.r[1], w * s.r[0], 0]
    s.w = vec3()
    this.emit('splashdown', { impactSpeed: speed })
  }

  /** Ground impact. */
  private impact() {
    const s = this.state
    const vr = this.relativeVelocity(vec3())
    const speed = len3(vr)
    const up = normalize3(s.r)
    const ground: Vec3 = [up[0] * this.radius, up[1] * this.radius, up[2] * this.radius]
    s.r = ground
    s.crashed = true
    s.failure = 'impact'
    s.throttle = 0
    let fuel = 0
    for (const id of STAGE_IDS) if (s.stages[id].attached) fuel += s.stages[id].fuel
    this.addExplosion(ground, fuel, this.mass(), 'impact', false, vec3())
    const w = this.env.rotationRate
    s.v = [-w * s.r[1], w * s.r[0], 0]
    s.w = vec3()
    this.emit('crash', { impactSpeed: speed })
  }

  /** Structural failure: the stack comes apart into its parts, which fall on their own. */
  private breakup(qa: number) {
    const s = this.state
    const ax = this.axis()
    let fuel = 0
    const tumble = (k: number): Vec3 => [(Math.random() - 0.5) * k, (Math.random() - 0.5) * k * 0.3, (Math.random() - 0.5) * k]
    const bs = this.spec.boosters
    if (s.stages.boosters.attached && bs) {
      const n = this.boosterCount
      for (const a of boosterAnglesFor(n)) {
        const outDir = this.bodyToInertial([Math.cos(a), 0, Math.sin(a)])
        const f = s.stages.boosters.fuel / n
        this.spawnDebris('booster', a, bs.dryMass / n + f, f, bs.cdA / n, outDir, 8, tumble(2), true)
      }
      s.stages.boosters.attached = false
    }
    for (const id of ['s1', 's2'] as const) {
      const st = s.stages[id]
      if (!st.attached) continue
      fuel += st.fuel
      this.spawnDebris(id, 0, this.spec[id].dryMass + st.fuel, st.fuel, this.spec.coreCdA, ax, id === 's1' ? -4 : 4, tumble(1.2), true)
      st.attached = false
    }
    const kick = s.stages.kick
    if (kick.attached && this.spec.kick) {
      this.spawnDebris('kick', 0, this.spec.kick.dryMass + kick.fuel, kick.fuel, this.spec.coreCdA * 0.12, ax, 5, tumble(2), true)
      kick.attached = false
    }
    if (s.fairingAttached) {
      for (const side of [-1, 1]) {
        this.spawnDebris('fairing', side, this.spec.fairingMass / 2, 0, this.spec.coreCdA * 0.6, this.bodyToInertial([side, 0, 0]), 10, tumble(3), true)
      }
      s.fairingAttached = false
    }
    this.spawnDebris('payload', 0, this.spec.payloadMass, 0, this.spec.coreCdA * 0.3, ax, 6, tumble(2), true)
    this.addExplosion(s.r, fuel * 0.15, 0, 'breakup', true, s.v)
    s.crashed = true
    s.failure = 'breakup'
    s.throttle = 0
    this.emit('breakup', { qAlpha: qa })
  }

  private addExplosion(r: Readonly<Vec3>, fuel: number, mass: number, kind: Explosion['kind'], airborne: boolean, v: Readonly<Vec3>) {
    const s = this.state
    s.explosions.push({ id: s.nextId++, t: s.t, r: [r[0], r[1], r[2]], fuel, mass, kind, airborne, v: [v[0], v[1], v[2]] })
  }

  private trackMaxQ() {
    const s = this.state
    if (s.landed || s.maxQPassed || !this.env.atmosphere || this.altitude > this.airTop) return
    const q = this.dynamicPressure()
    if (q > s.qMax) {
      s.qMax = q
      s.qMaxT = s.t
    } else if (s.qMax > 1_000 && q < 0.97 * s.qMax) {
      s.maxQPassed = true
      this.emit('maxq', { q: s.qMax })
    }
  }

  private trackBurnEdges() {
    const s = this.state
    for (const id of STAGE_IDS) {
      const now = this.isBurning(id)
      const was = s.wasBurning[id]
      if (now && !was) {
        s.burnStartMass[id] = this.mass()
        // A restart after a cut-off (not the first light, which emits 'ignition').
        if ((id === 's1' || id === 's2') && s.events.some((e) => (e.type === 'seco' || e.type === 'meco') && e.stage === id)) {
          this.emit('relight', { stage: id })
        }
        if (id === 'sat') this.emit('thrusters-on', { stage: id })
        if (id === 'kick' && this.departure && !s.lander) this.emit('departure-ignition', { stage: id })
        // Act VII: the descent engine's first light (powered descent begins); later throttle-ups are not marked.
        if (id === 'kick' && s.lander && !s.events.some((e) => e.type === 'descent-engine')) this.emit('descent-engine', { stage: id })
      }
      // An abort or a crash is not an engine cut-off milestone.
      if (was && !now && !s.crashed && !s.aborted) {
        const extra = { stage: id, m0: s.burnStartMass[id], mf: this.mass() }
        if (id === 'boosters') this.emit('booster-burnout', extra)
        else if (id === 's1') this.emit('meco', extra)
        else if (id === 'kick' && s.lander) {
          // A lander's descent engine shutting down (touchdown, or dry) is not a milestone of its own.
        } else if (id === 'kick' && this.departure) this.emit('departure-cutoff', extra)
        else if (id === 'kick' && this.hasRetro) {
          this.emit('retro-burnout', extra)
          s.capsule.retroBurnoutT = s.t
        } else if (id === 'kick') this.emit('kick-burnout', extra)
        else if (id === 'sat') this.emit('thrusters-off', extra)
        else this.emit('seco', extra)
      }
      s.wasBurning[id] = now
    }
  }

  private emit(type: SimEventType, extra: Partial<SimEvent> = {}) {
    const s = this.state
    s.events.push({
      type,
      t: s.t,
      met: this.met,
      alt: this.altitude,
      speed: len3(s.v),
      mass: this.mass(),
      q: this.dynamicPressure(),
      ...extra,
    })
  }

  // -------------------------------------------------------------------------
  // Debris: separated parts fall on their own (gravity + drag, no thrust)
  // -------------------------------------------------------------------------

  private spawnDebris(
    kind: DebrisKind,
    slot: number,
    mass: number,
    fuel: number,
    cdA: number,
    pushDir: Readonly<Vec3>,
    push: number,
    w: Vec3,
    wreck = false,
  ) {
    const s = this.state
    s.debris.push({
      id: s.nextId++,
      kind,
      slot,
      r: [s.r[0], s.r[1], s.r[2]],
      v: addScaled3(s.v, pushDir, push),
      mass,
      fuel,
      // Tumbling: between end-on and broadside drag.
      cdA: cdA + (wreck ? 0.3 : 0.15) * CD_CROSS * (kind === 'booster' ? 17 * 1.8 : kind === 's1' ? 25 * 3.7 : kind === 'kick' ? 2 * 1.24 : 12 * 3.7),
      landed: false,
      t0: s.t,
      q0: [s.q[0], s.q[1], s.q[2], s.q[3]],
      w,
      wreck,
    })
  }

  private readonly debrisDeriv = (_t: number, y: Float64Array, out: Float64Array): void => {
    const x = y[0]!, yy = y[1]!, z = y[2]!, vx = y[3]!, vy = y[4]!, vz = y[5]!
    const r2 = x * x + yy * yy + z * z
    const r = Math.sqrt(r2)
    const g = this.env.mu / r2
    let ax = (-g * x) / r
    let ay = (-g * yy) / r
    let az = (-g * z) / r
    const alt = r - this.radius
    if (this.env.atmosphere && alt < this.airTop) {
      const w = this.env.rotationRate
      const vrx = vx + w * yy, vry = vy - w * x, vrz = vz
      const vrel = Math.hypot(vrx, vry, vrz)
      if (vrel > 1e-6) {
        const aD = (0.5 * this.air.density(alt) * vrel * this.debrisCdA) / this.debrisMass
        ax -= aD * vrx
        ay -= aD * vry
        az -= aD * vrz
      }
    }
    out[0] = vx; out[1] = vy; out[2] = vz
    out[3] = ax; out[4] = ay; out[5] = az
  }

  private stepDebris(dt: number) {
    const s = this.state
    const y = this.dy
    for (const d of s.debris) {
      if (d.landed) continue
      this.debrisCdA = d.cdA
      this.debrisMass = d.mass
      y[0] = d.r[0]; y[1] = d.r[1]; y[2] = d.r[2]; y[3] = d.v[0]; y[4] = d.v[1]; y[5] = d.v[2]
      this.debrisRk.step(this.debrisDeriv, s.t, y, dt)
      d.r = [y[0]!, y[1]!, y[2]!]
      d.v = [y[3]!, y[4]!, y[5]!]
      if (len3(d.r) <= this.radius) {
        d.landed = true
        const up = normalize3(d.r)
        d.r = [up[0] * this.radius, up[1] * this.radius, up[2] * this.radius]
        const w = this.env.rotationRate
        const vr = len3([d.v[0] + w * d.r[1], d.v[1] - w * d.r[0], d.v[2]])
        if (vr > 25) this.addExplosion(d.r, d.fuel, d.mass, 'impact', false, vec3())
        d.v = [-w * d.r[1], w * d.r[0], 0]
      }
    }
  }
}

/** Tumble orientation of a piece of debris at time t: q0 ⊗ exp(w·age). */
export function debrisAttitude(d: Debris, t: number, out: Quat = [1, 0, 0, 0]): Quat {
  const age = Math.max(0, t - d.t0)
  const wl = len3(d.w)
  if (wl < 1e-9) {
    out[0] = d.q0[0]; out[1] = d.q0[1]; out[2] = d.q0[2]; out[3] = d.q0[3]
    return out
  }
  const spin = quatFromAxisAngle([d.w[0] / wl, d.w[1] / wl, d.w[2] / wl], wl * age)
  return quatMul(d.q0, spin, out)
}

/**
 * Turn attitude q so its axis (body +y) swings toward direction d by at most
 * maxAngle (rad), about the axis × d line: the shortest turn, roll left as it
 * falls (a symmetric booster has no use for it).
 */
function turnAxisToward(q: Readonly<Quat>, d: Readonly<Vec3>, maxAngle: number): Quat {
  const a = quatRotate(q, [0, 1, 0])
  const theta = angle3(a, d)
  if (theta < 1e-9) return [q[0], q[1], q[2], q[3]]
  let k = cross3(a, d)
  if (len3(k) < 1e-9) k = reject3([1, 0, 0], a)
  normalize3(k, k, [1, 0, 0])
  return quatNormalize(quatMul(quatFromAxisAngle(k, Math.min(theta, maxAngle)), q))
}

/** Angle into (−π, π]. */
function wrapPi(a: number): number {
  const t = (a + Math.PI) % (2 * Math.PI)
  return (t <= 0 ? t + 2 * Math.PI : t) - Math.PI
}

function smooth(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/**
 * Launch heading over the ground (from north), planned on the pad: the
 * direction of the velocity still to gain, v_orbit(β) − v_pad, where β is the
 * inertial azimuth for the target inclination. (Due east when the pad lies
 * farther from the equator than the inclination allows.)
 */
function plannedLaunchHeading(inclination: number, latitude: number, rTarget: number, env: Environment, radius: number): number {
  let beta = launchAzimuth(inclination, latitude)
  if (!Number.isFinite(beta)) beta = Math.PI / 2
  const v = circularSpeed(rTarget, env.mu)
  const vPad = env.rotationRate * radius * Math.cos(latitude)
  return Math.atan2(v * Math.sin(beta) - vPad, v * Math.cos(beta))
}
