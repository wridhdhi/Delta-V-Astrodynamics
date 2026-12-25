/**
 * Vehicle model: build a spec from a player configuration, and compute the
 * Δv budget of any stack (full at the pad, or part-burned in flight).
 *
 * Staging is parallel: boosters and Stage 1 ignite together at liftoff.
 * Δv uses vacuum Isp; atmospheric losses belong to the "Need" side.
 */
import { BOOSTER } from './booster'
import { G0 } from './constants'
import { LANDERS, type LanderKind } from './lander'
import { BOOSTERS, CD, ENGINES, HEAVY_SOLID, PAYLOADS, SLOTS, type BoosterKind, type EngineId, type EngineSpec, type PayloadId } from './parts'
import { DOCK, RCS } from './rcs'

export type StageId = 'boosters' | 's1' | 's2' | 'kick' | 'sat'
export const STAGE_IDS: readonly StageId[] = ['boosters', 's1', 's2', 'kick', 'sat']

export interface StageConfig {
  engineId: EngineId
  /** Fill of the fixed tank, 0..1. */
  fuelFraction: number
}

export interface VehicleConfig {
  payloadId: PayloadId
  s2: StageConfig
  s1: StageConfig
  boosterCount: 0 | 2 | 4
  /** Apogee kick motor on top of Stage 2 (Act III on), with its propellant load 0..1; absent: none. */
  kick?: { fuelFraction: number }
  /** The satellite's own hydrazine thrusters (Act III on), with their propellant load 0..1; absent: none. */
  sat?: { fuelFraction: number; engineId?: 'hydrazine' | 'ion' }
  /**
   * Retro pack on the capsule's heat shield (Act IV), with its propellant load 0..1. It flies in the
   * kick motor's place (stage id 'kick'): a level fits one or the other.
   */
  retro?: { fuelFraction: number }
  /** Landing legs and grid fins on Stage 1 (Act IV · 4.4): it flies home and lands. Their mass rides on Stage 1. */
  legs?: boolean
  /** Translation RCS quads on the satellite (Act V): 4 × 4 × 440 N, fed from its hydrazine tank. Their mass rides on the payload. */
  rcs?: boolean
  /** A docking port on the satellite's top face (Act V). */
  dock?: boolean
  /**
   * Departure stage under the probe (Act VI): one liquid engine that relights, with its propellant
   * load 0..1. It flies in the kick motor's place (stage id 'kick'); a level fits one or the other.
   */
  departure?: { engineId: 'hydrolox' | 'nuclear' | 'fusion'; fuelFraction: number }
  /**
   * Heavy strap-on solids (Act X · 10.1), 2, 4 or 6 of them, in place of the standard boosters:
   * while any are fitted they are the boosters stage and `boosterCount` (the standard ones) is
   * ignored (levelConfig sets it to 0). Absent or 0: none.
   */
  heavyBoosters?: number
  /** The drag sail on the payload (Act VIII · 8.3): 10 m², 20 kg, stowed until deployed. Its mass rides on the payload. */
  sail?: boolean
  /**
   * Act VII: a lander or entry probe (sim/lander.ts). Its descent stage flies in the kick motor's place
   * (stage id 'kick'), its ascent stage on the satellite slot ('sat'); loads 0..1. chuteM: the
   * diameter of the probe's descent canopy, m (Titan).
   */
  lander?: { kind: LanderKind; descentFill: number; ascentFill: number; chuteM?: number }
  /** Builder: the kind of strap-on `boosterCount` counts (absent: 'standard', the Kestrel's solid). */
  boosterKind?: BoosterKind
  /**
   * Builder: a restartable biprop tug under the payload, with its propellant load 0..1. It flies in
   * the kick motor's place (stage id 'kick'), like the departure stage; a level fits one or the other.
   */
  tug?: { fuelFraction: number }
  /** Builder: a dispenser carrying `count` smallsats (the payload is count × PAYLOADS.smallsat plus its frame). */
  dispenser?: { count: 2 | 3 | 4 }
  /**
   * Anti-slosh ring baffles in the Stage 1 and Stage 2 tanks: more slosh damping on full-fluid
   * levels (sim/fluid.ts SLOSH_ZETA); their mass (SLOTS.baffles) rides on the tanks.
   */
  baffles?: boolean
}

export const DEFAULT_VEHICLE: VehicleConfig = {
  payloadId: 'relay1',
  s2: { engineId: 'keroloxVac', fuelFraction: 1 },
  s1: { engineId: 'kerolox', fuelFraction: 1 },
  boosterCount: 2,
}

export interface StageSpec {
  id: StageId
  engine: EngineSpec
  engineCount: number
  /** Structure plus engines, kg. */
  dryMass: number
  /** Loaded fuel, kg. */
  fuelMass: number
  fuelCapacity: number
  /** Total vacuum thrust, N, and mass flow at full throttle, kg/s. */
  thrustVac: number
  mdot: number
  /** Drag area Cd·A contributed while attached, m². */
  cdA: number
}

export interface VehicleSpec {
  config: VehicleConfig
  payloadName: string
  payloadMass: number
  fairingMass: number
  /** Cd·A of the core (payload, fairing, S2, S1 share one diameter). */
  coreCdA: number
  boosters: StageSpec | null
  s1: StageSpec
  s2: StageSpec
  kick: StageSpec | null
  /** Satellite thrusters: their tank is part of the payload, so dry mass 0; they stay with it. */
  sat: StageSpec | null
}

const discArea = (d: number) => (Math.PI * d * d) / 4

function makeStage(
  id: StageId,
  engine: EngineSpec,
  engineCount: number,
  structureDry: number,
  fuelMass: number,
  fuelCapacity: number,
  cdA: number,
): StageSpec {
  const thrustVac = engine.thrustVac * engineCount
  return {
    id,
    engine,
    engineCount,
    dryMass: structureDry + engine.mass * engineCount,
    fuelMass,
    fuelCapacity,
    thrustVac,
    mdot: thrustVac / (engine.ispVac * G0),
    cdA,
  }
}

export function buildVehicle(config: VehicleConfig): VehicleSpec {
  const clamp01 = (x: number) => Math.min(1, Math.max(0, x))
  const s1Eng = ENGINES[config.s1.engineId]
  const s2Eng = ENGINES[config.s2.engineId]
  const n = config.boosterCount
  const heavy = config.heavyBoosters ?? 0
  // Builder: the strap-on kind ('standard' is SLOTS.booster with ENGINES.solid, exactly as before).
  const bk = BOOSTERS[config.boosterKind ?? 'standard']
  const disp = config.dispenser
  const baffles = config.baffles === true
  return {
    config,
    payloadName: disp ? `${disp.count} × ${PAYLOADS.smallsat.name}` : PAYLOADS[config.payloadId].name,
    payloadMass:
      (disp ? disp.count * PAYLOADS.smallsat.mass + SLOTS.dispenser.frameDry : PAYLOADS[config.payloadId].mass) +
      // A lander carrying another payload (Act XIII: a rover on the Heron) still flies its own body.
      (config.lander && config.payloadId !== config.lander.kind ? PAYLOADS[config.lander.kind].mass : 0) +
      (config.rcs ? RCS.dryMass : 0) + (config.dock ? DOCK.mass : 0) + (config.sail ? SAIL_MASS : 0),
    fairingMass: SLOTS.fairing.mass,
    coreCdA: CD * discArea(SLOTS.s1.diameter),
    s1: makeStage('s1', s1Eng, SLOTS.s1.engineCount, SLOTS.s1.tankDry + (config.legs ? BOOSTER.legsMass : 0) + (baffles ? SLOTS.baffles.s1Dry : 0),
      SLOTS.s1.tankCapacity * clamp01(config.s1.fuelFraction), SLOTS.s1.tankCapacity, 0),
    s2: makeStage('s2', s2Eng, SLOTS.s2.engineCount, SLOTS.s2.tankDry + (baffles ? SLOTS.baffles.s2Dry : 0),
      SLOTS.s2.tankCapacity * clamp01(config.s2.fuelFraction), SLOTS.s2.tankCapacity, 0),
    boosters:
      heavy > 0
        ? makeStage('boosters', HEAVY_SOLID, heavy, SLOTS.heavyBooster.casingDry * heavy,
            SLOTS.heavyBooster.fuel * heavy, SLOTS.heavyBooster.fuel * heavy, heavy * CD * discArea(SLOTS.heavyBooster.diameter))
        : n > 0
        ? makeStage('boosters', bk.engine, n, bk.casingDry * n,
            bk.fuel * n, bk.fuel * n, n * CD * discArea(bk.diameter))
        : null,
    kick: config.lander
      ? landerDescent(config.lander)
      : config.departure
      ? makeStage('kick', ENGINES[config.departure.engineId], 1, SLOTS.departure.tankDry,
          SLOTS.departure.capacity * clamp01(config.departure.fuelFraction), SLOTS.departure.capacity, 0)
      : config.tug
      ? makeStage('kick', ENGINES.biprop, 1, SLOTS.tug.tankDry,
          SLOTS.tug.capacity * clamp01(config.tug.fuelFraction), SLOTS.tug.capacity, 0)
      : config.retro
      ? makeStage('kick', ENGINES.retro, SLOTS.retro.motors, SLOTS.retro.caseDry,
          SLOTS.retro.capacity * clamp01(config.retro.fuelFraction), SLOTS.retro.capacity, 0)
      : config.kick
      ? makeStage('kick', ENGINES.akm, 1, SLOTS.kick.caseDry,
          SLOTS.kick.capacity * clamp01(config.kick.fuelFraction), SLOTS.kick.capacity, 0)
      : null,
    sat: config.lander
      ? landerAscent(config.lander)
      : config.sat
      ? config.sat.engineId === 'ion'
        ? makeStage('sat', ENGINES.ion, SLOTS.ion.thrusters, 0, SLOTS.ion.capacity * clamp01(config.sat.fuelFraction), SLOTS.ion.capacity, 0)
        : makeStage('sat', ENGINES.hydrazine, SLOTS.sat.thrusters, 0, SLOTS.sat.capacity * clamp01(config.sat.fuelFraction), SLOTS.sat.capacity, 0)
      : null,
  }
}

/** Act VII: a lander's descent stage (kick slot), or null when it has none. */
function landerDescent(l: NonNullable<VehicleConfig['lander']>): StageSpec | null {
  const d = LANDERS[l.kind].descent
  if (!d) return null
  return makeStage('kick', ENGINES[d.engine], 1, d.tankDry, d.capacity * Math.min(1, Math.max(0, l.descentFill)), d.capacity, 0)
}

/** Act VII: a lander's ascent stage engine and tanks (satellite slot), or null when it has none. */
function landerAscent(l: NonNullable<VehicleConfig['lander']>): StageSpec | null {
  const a = LANDERS[l.kind].ascent
  if (!a) return null
  return makeStage('sat', ENGINES.ascent, 1, 0, a.capacity * Math.min(1, Math.max(0, l.ascentFill)), a.capacity, 0)
}

// ---------------------------------------------------------------------------
// Stack snapshots and the Δv budget
// ---------------------------------------------------------------------------

export interface StackStage {
  id: StageId
  fuel: number
  dryMass: number
  mdot: number
  thrustVac: number
}

/** What is still attached, with current fuel. Ordered bottom to top. */
export interface Stack {
  payloadMass: number
  fairingMass: number
  boosters: StackStage | null
  s1: StackStage | null
  s2: StackStage | null
  kick: StackStage | null
  sat: StackStage | null
}

export function stackFromSpec(spec: VehicleSpec): Stack {
  const s = (st: StageSpec): StackStage => ({
    id: st.id, fuel: st.fuelMass, dryMass: st.dryMass, mdot: st.mdot, thrustVac: st.thrustVac,
  })
  return {
    payloadMass: spec.payloadMass,
    fairingMass: spec.fairingMass,
    boosters: spec.boosters ? s(spec.boosters) : null,
    s1: s(spec.s1),
    s2: s(spec.s2),
    kick: spec.kick ? s(spec.kick) : null,
    sat: spec.sat ? s(spec.sat) : null,
  }
}

export function stackMass(stack: Stack): number {
  let m = stack.payloadMass + stack.fairingMass
  for (const st of [stack.boosters, stack.s1, stack.s2, stack.kick, stack.sat]) if (st) m += st.dryMass + st.fuel
  return m
}

export interface StageBudget {
  dv: number
  burnTime: number
}

export interface DeltaVBudget {
  byStage: Record<StageId, StageBudget>
  total: number
  burnTime: number
  mass: number
}

/** Ideal (vacuum) Δv of a stack, burning stages in order with parallel boosters. */
export function deltaVBudget(stack: Stack): DeltaVBudget {
  const byStage: Record<StageId, StageBudget> = {
    boosters: { dv: 0, burnTime: 0 },
    s1: { dv: 0, burnTime: 0 },
    s2: { dv: 0, burnTime: 0 },
    kick: { dv: 0, burnTime: 0 },
    sat: { dv: 0, burnTime: 0 },
  }
  let m = stackMass(stack)
  const mass = m
  let burnTime = 0

  const burn = (id: StageId, mdot: number, thrust: number, t: number) => {
    if (t <= 0 || mdot <= 0) return
    const burned = mdot * t
    const isp = thrust / (mdot * G0)
    const dv = isp * G0 * Math.log(m / (m - burned))
    m -= burned
    byStage[id].dv += dv
    byStage[id].burnTime += t
    burnTime += t
  }

  const b = stack.boosters ? { ...stack.boosters } : null
  const s1 = stack.s1 ? { ...stack.s1 } : null
  const s2 = stack.s2 ? { ...stack.s2 } : null

  // Phase 1: boosters and Stage 1 together.
  if (b && s1 && b.fuel > 0 && s1.fuel > 0) {
    const t = Math.min(b.fuel / b.mdot, s1.fuel / s1.mdot)
    burn('boosters', b.mdot + s1.mdot, b.thrustVac + s1.thrustVac, t)
    b.fuel -= b.mdot * t
    s1.fuel -= s1.mdot * t
  }
  // Boosters alone (Stage 1 empty or absent), then drop them.
  if (b) {
    if (b.fuel > 1e-9) burn('boosters', b.mdot, b.thrustVac, b.fuel / b.mdot)
    m -= b.dryMass
  }
  if (s1) {
    if (s1.fuel > 1e-9 && s1.mdot > 0) burn('s1', s1.mdot, s1.thrustVac, s1.fuel / s1.mdot)
    m -= s1.dryMass
  }
  const kick = stack.kick
  if (s2) {
    if (s2.fuel > 1e-9 && s2.mdot > 0) burn('s2', s2.mdot, s2.thrustVac, s2.fuel / s2.mdot)
    // The kick motor fires after Stage 2 has separated.
    if (kick) m -= s2.dryMass
  }
  if (kick && kick.fuel > 1e-9 && kick.mdot > 0) burn('kick', kick.mdot, kick.thrustVac, kick.fuel / kick.mdot)
  // The satellite's thrusters fly once it is on its own: whatever was under it has gone.
  const sat = stack.sat
  if (sat && sat.fuel > 1e-9 && sat.mdot > 0) {
    if (kick) m -= kick.dryMass
    else if (s2) m -= s2.dryMass
    burn('sat', sat.mdot, sat.thrustVac, sat.fuel / sat.mdot)
  }

  const total = byStage.boosters.dv + byStage.s1.dv + byStage.s2.dv + byStage.kick.dv + byStage.sat.dv
  return { byStage, total, burnTime, mass }
}

/** Sea-level thrust-to-weight at liftoff (boosters + Stage 1). */
export function liftoffTWR(spec: VehicleSpec): number {
  const slThrust = (st: StageSpec | null) =>
    st && st.fuelMass > 0 ? st.mdot * st.engine.ispSl * G0 : 0
  const thrust = slThrust(spec.boosters) + slThrust(spec.s1)
  return thrust / (stackMass(stackFromSpec(spec)) * G0)
}

/** The drag sail's mass, kg (Act VIII; perturbations.ts DRAG_SAIL). */
export const SAIL_MASS = 20
