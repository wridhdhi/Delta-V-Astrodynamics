/**
 * The guided builder (Design view): the steps a build level walks, the
 * options of each step with their mass and the stack Δv they give, and the
 * live checks (Δv against the Need, liftoff T/W at the level world's gravity,
 * Stage 2 T/W, the fairing fit, nothing missing). Every number comes from
 * the vehicle model and the level's world; every check names the step that
 * fixes it. Pure: the UI (ui/design/builder) only renders this.
 */
import { ispAt } from '@/sim/atmosphere'
import { BODIES, type BodyId } from '@/sim/bodies'
import { G0 } from '@/sim/constants'
import { SLOSH_ZETA } from '@/sim/fluid'
import { dispenserHeight, DISPENSER_LAYOUT, LAYOUT, TUG_LAYOUT } from '@/sim/layout'
import { RCS_AXIS_FORCE } from '@/sim/rcs'
import { BOOSTERS, ENGINE_ORDER, ENGINES, FAIRING_ENVELOPE, PAYLOADS, SLOTS, STOWED, type BoosterKind, type EngineId, type PayloadId } from '@/sim/parts'
import { buildVehicle, stackFromSpec, stackMass, type DeltaVBudget, type StageSpec, type VehicleConfig } from '@/sim/vehicle'
import { evaluateBuild } from './autosize'
import { deliveryOf, DELIVERY_LANDER, DISPENSER_COUNTS, type DeliveryKind } from './buildSpec'
import { isFieldLevel } from './fieldFlight'
import { levelConfig, levelNeed, resolveSite, startsInOrbit, type FlightPlanChoice, type LaunchSite, type LevelMeta, type Need } from './levels'
import { isEngineUnlocked } from './unlocks'
import { voyageBuild } from './voyage'

export type { BuildSpec, DeliveryKind } from './buildSpec'

export type BuilderStepId = 'mission' | 'payload' | 'delivery' | 's2' | 's1' | 'boosters' | 'review'

const PAD_STEPS: BuilderStepId[] = ['mission', 'payload', 'delivery', 's2', 's1', 'boosters', 'review']
/** A build that starts mid-mission: the launcher is long gone. */
const MID_STEPS: BuilderStepId[] = ['mission', 'payload', 'delivery', 'review']

export const STEP_LABELS: Record<BuilderStepId, string> = {
  mission: 'Mission',
  payload: 'Payload',
  delivery: 'Delivery',
  s2: 'Stage 2',
  s1: 'Stage 1',
  boosters: 'Boosters',
  review: 'Review',
}

/** What each step decides, one line. */
export const STEP_TITLES: Record<BuilderStepId, string> = {
  mission: 'what to reach, and the world you launch from',
  payload: 'what you are carrying',
  delivery: 'how the payload gets to its orbit',
  s2: 'the upper stage: engine and load',
  s1: 'the core stage: engine and load',
  boosters: 'strap-ons for liftoff thrust',
  review: 'the stack against every check',
}

/** Liftoff thrust-to-weight below this climbs too slowly: gravity takes the Δv (the autopilot's turn assumes ≥ 1.2). */
export const LIFTOFF_TWR_MIN = 1.2
/** Stage 2 thrust-to-weight at ignition below this loses its Δv to gravity before orbit. */
export const STAGE_TWR_MIN = 0.5

export function isBuildLevel(level: LevelMeta): boolean {
  return Boolean(level.build)
}

/**
 * A level that starts away from the pad: in orbit (`start`, or an Act XI
 * parking orbit: startsInOrbit), on a voyage, in a field level's own start,
 * or with a lander already there. The launcher is long gone, so its steps
 * and checks do not apply.
 */
export function startsAway(level: LevelMeta): boolean {
  return startsInOrbit(level) || Boolean(level.voyage || level.lander || isFieldLevel(level))
}

/** Where a mid-mission build starts (the Mission step's World box), as rows of label and value; null for a pad build. */
export function startRows(level: LevelMeta): { label: string; value: string }[] | null {
  if (!startsAway(level)) return null
  const v = level.voyage
  if (v) {
    const b = BODIES[v.from ?? 'earth']
    const star = b.parent ? BODIES[b.parent] : null
    const r = b.radius + (v.parkingKm ?? 0) * 1000
    const rows = [
      { label: 'Start', value: v.parkingKm !== undefined ? `${b.name} · ${v.parkingKm} km parking orbit` : `on the way to ${BODIES[v.target].name}` },
      { label: 'Gravity', value: `${(b.mu / b.radius ** 2).toFixed(2)} m/s² (${(b.mu / b.radius ** 2 / G0).toFixed(2)} g)` },
    ]
    if (v.parkingKm !== undefined) rows.push({ label: 'Orbit speed', value: `√(μ/r) = ${(Math.sqrt(b.mu / r) / 1000).toFixed(2)} km/s` })
    if (star) rows.push({ label: 'Star', value: star.id === 'sun' ? 'the Sun' : `${star.name} · ${(star.mu / BODIES.sun.mu).toFixed(2)} Sun masses` })
    return rows
  }
  if (level.nbody) return [{ label: 'Start', value: `about ${level.nbody.system.name} (the level's own orbit)` }]
  if (level.binaryHop) {
    const h = level.binaryHop
    const s = h.planets.find((p) => p.id === h.start.planet)!
    return [
      { label: 'Start', value: `${h.start.trailDeg}° behind ${s.name}, about ${BODIES.tandem.name}` },
      { label: 'Stars', value: `${h.system.name} A and B, ${h.system.aAu} AU apart (e ${h.system.e})` },
    ]
  }
  if (level.threeBody) return [{ label: 'Start', value: 'Earth–Moon space (the level\'s own orbit)' }]
  if (level.lander) return [{ label: 'Start', value: `at ${BODIES[level.lander.body].name}, on the lander` }]
  const s = level.start
  return [{ label: 'Start', value: s ? `${BODIES[level.body ?? 'earth'].name} · ${s.altitudeKm} km orbit, i ${s.inclinationDeg}°` : 'in flight' }]
}

export function builderSteps(level: LevelMeta): BuilderStepId[] {
  if (!level.build) return []
  return startsAway(level) ? MID_STEPS : PAD_STEPS
}

/** Surface gravity of a world, μ/R², m/s². */
export function surfaceGravity(bodyId: BodyId): number {
  const b = BODIES[bodyId]
  return b.mu / (b.radius * b.radius)
}

/** The world a level launches from, as the builder reads it. */
export interface World {
  name: string
  /** μ/R², and less the spin's ω²R cos²φ at the site, m/s². */
  g: number
  gEff: number
  /** Ground speed of the pad from the spin, m/s, and the sidereal day, h (Infinity: no spin). */
  spinMs: number
  dayH: number
  /** Surface air (null: vacuum to the ground): density kg/m³, pressure Pa; pr: pressure over Earth's sea level, ≤ 1 (engine Isp). */
  air: { rho0: number; p0: number } | null
  pr: number
  latitudeDeg: number
}

export function levelWorld(level: LevelMeta, site: LaunchSite = resolveSite(level)): World {
  const b = BODIES[level.body ?? 'earth']
  const g = b.mu / (b.radius * b.radius)
  const c = Math.cos((site.latitudeDeg * Math.PI) / 180)
  const w = b.rotationRate
  const atm = b.atmosphere
  return {
    name: b.name,
    g,
    gEff: g - w * w * b.radius * c * c,
    spinMs: Math.abs(w) * b.radius * c,
    dayH: w !== 0 ? (2 * Math.PI) / Math.abs(w) / 3600 : Infinity,
    air: atm ? { rho0: atm.rho0, p0: atm.p0 } : null,
    // Air read against its own surface (p/p₀ = 1 there) caps at Earth's sea level; Soup's reads against Earth's (2.96 at 3 bar, bodies.ts).
    pr: atm ? Math.min(Math.max(1, atm.pressureRatio(0)), atm.p0 / 101_325) : 0,
    latitudeDeg: site.latitudeDeg,
  }
}

// ---------------------------------------------------------------------------
// Numbers of a stack
// ---------------------------------------------------------------------------

const kms = (ms: number) => (ms / 1000).toFixed(2)
/** A Δv with its unit: km/s, or cm/s under 1 m/s (Act XI · 38: a whole orbit of Pebble is 15 cm/s). */
export const dvText = (ms: number) => (Math.abs(ms) < 1 ? `${(ms * 100).toFixed(1)} cm/s` : `${kms(ms)} km/s`)
const tonnes = (kg: number) => (kg / 1000).toFixed(1)
const kN = (n: number) => Math.round(n / 1000).toLocaleString('en-US')
/** Thrust with its unit: kN, or N under a kilonewton (an ion engine). */
const thrustText = (n: number) => (n >= 1000 ? `${kN(n)} kN` : `${Math.round(n)} N`)

/** The vacuum Δv budget of what flies on this level (the whole stack from the pad; from orbit, only what is left). */
export function stackBudget(level: LevelMeta, flown: VehicleConfig): DeltaVBudget {
  // Act XIII · 13.1: a field level that starts on Stage 2's residual counts Stage 2.
  if (level.voyage || (isFieldLevel(level) && level.start?.upperFuelFraction === undefined) || level.lander) return voyageBuild(flown, 1).budget
  return evaluateBuild(flown, 1, startsInOrbit(level), level.start?.satelliteOnly === true, Boolean(level.hardware?.includes('capsule')), level.fluid).budget
}

/** Liftoff thrust (at the surface's pressure), mass and T/W against the site's effective gravity. */
export function liftoffNumbers(level: LevelMeta, flown: VehicleConfig, site: LaunchSite = resolveSite(level)) {
  const w = levelWorld(level, site)
  const spec = buildVehicle(flown)
  const sl = (st: StageSpec | null) => (st && st.fuelMass > 0 ? st.mdot * G0 * ispAt(st.engine.ispSl, st.engine.ispVac, w.pr) : 0)
  const thrust = sl(spec.boosters) + sl(spec.s1)
  const mass = stackMass(stackFromSpec(spec))
  return { thrust, mass, g: w.gEff, twr: thrust / (mass * w.gEff), world: w }
}

/** Stage 2 at ignition: its vacuum thrust over the weight of what it lifts. */
function stage2Numbers(level: LevelMeta, flown: VehicleConfig, site: LaunchSite) {
  const w = levelWorld(level, site)
  const spec = buildVehicle(flown)
  const mass = stackMass({ ...stackFromSpec(spec), boosters: null, s1: null })
  return { thrust: spec.s2.thrustVac, mass, g: w.gEff, twr: spec.s2.thrustVac / (mass * w.gEff) }
}

/** Stowed size of what rides in the fairing, m, and the height under it (kick motor or tug). */
function stowed(flown: VehicleConfig): { name: string; diameter: number; length: number; below: number; belowName: string | null } | null {
  const below = flown.tug ? TUG_LAYOUT.payloadShift : flown.kick ? LAYOUT.kick.payloadShift : 0
  const belowName = flown.tug ? 'tug' : flown.kick ? 'kick motor' : null
  if (flown.dispenser) {
    return { name: `dispenser of ${flown.dispenser.count}`, diameter: 2 * (DISPENSER_LAYOUT.satOffset + (PAYLOADS.smallsat.diameter ?? 1) / 2), length: dispenserHeight(flown.dispenser.count), below, belowName }
  }
  const p = PAYLOADS[flown.payloadId]
  const d = p.diameter !== undefined && p.length !== undefined ? { diameter: p.diameter, length: p.length } : STOWED[flown.payloadId]
  return d ? { name: p.name, ...d, below, belowName } : null
}

/** Engines a level offers on Stage 1 and Stage 2. */
export function levelEngines(level: LevelMeta): EngineId[] {
  return level.build?.engines ?? ENGINE_ORDER.filter((id) => !ENGINES[id].solid && isEngineUnlocked(ENGINES[id], level.act))
}

// ---------------------------------------------------------------------------
// Options per step
// ---------------------------------------------------------------------------

export interface PartOption {
  id: string
  label: string
  /** The part's own mass as loaded, kg (0: adds nothing). */
  massKg: number
  /** Vacuum Δv of the whole stack with this option fitted, m/s (null: no Δv to speak of). */
  dvMs: number | null
  /** What it is and what it changes, one line, units on every number. */
  note: string
  selected: boolean
  apply: (c: VehicleConfig) => VehicleConfig
}

const withoutDelivery = (c: VehicleConfig): VehicleConfig => {
  const o = { ...c }
  delete o.kick
  delete o.tug
  delete o.dispenser
  delete o.lander
  delete o.rcs
  delete o.sat
  return o
}

const stageMass = (st: StageSpec | null) => (st ? st.dryMass + st.fuelMass : 0)

export function stepOptions(step: BuilderStepId, level: LevelMeta, config: VehicleConfig, site: LaunchSite = resolveSite(level)): PartOption[] {
  const b = level.build
  if (!b) return []
  const flown = levelConfig(config, level)
  const option = (id: string, label: string, apply: (c: VehicleConfig) => VehicleConfig, selected: boolean, mass: (next: VehicleConfig) => number, note: (next: VehicleConfig, dv: DeltaVBudget) => string): PartOption => {
    const next = levelConfig(apply(config), level)
    const budget = stackBudget(level, next)
    return { id, label, massKg: mass(next), dvMs: budget.total, note: note(next, budget), selected, apply }
  }
  switch (step) {
    case 'payload':
      return b.payloads.map((id) =>
        option(
          id,
          PAYLOADS[id].name,
          (c) => {
            // Anything but a smallsat leaves the dispenser behind (it holds only smallsats).
            const o = { ...c, payloadId: id }
            if (id !== 'smallsat') delete o.dispenser
            return o
          },
          flown.payloadId === id,
          (next) => buildVehicle(next).payloadMass,
          () => payloadNote(id),
        ),
      )
    case 'delivery':
      return b.deliveries.flatMap((kind) => deliveryOptions(kind, flown, option))
    case 's1':
    case 's2':
      return levelEngines(level).map((id) =>
        option(
          id,
          `${ENGINES[id].name}${step === 's1' ? ` ×${SLOTS.s1.engineCount}` : ''}`,
          (c) => ({ ...c, [step]: { ...c[step], engineId: id } }),
          flown[step].engineId === id,
          (next) => stageMass(buildVehicle(next)[step]),
          (next, dv) => {
            const e = ENGINES[id]
            const n = step === 's1' ? SLOTS.s1.engineCount : SLOTS.s2.engineCount
            return `Isp ${e.ispSl}–${e.ispVac} s · ${thrustText(e.thrustVac * n)} vac · stage Δv ${kms(dv.byStage[step].dv)} km/s${step === 's1' ? ` · liftoff T/W ${liftoffNumbers(level, next, site).twr.toFixed(2)}` : ''}`
          },
        ),
      )
    case 'boosters':
      return boosterOptions(level, flown, site, option)
    default:
      return []
  }
}

type MakeOption = (id: string, label: string, apply: (c: VehicleConfig) => VehicleConfig, selected: boolean, mass: (next: VehicleConfig) => number, note: (next: VehicleConfig, dv: DeltaVBudget) => string) => PartOption

function payloadNote(id: PayloadId): string {
  const p = PAYLOADS[id]
  const d = p.diameter !== undefined ? { diameter: p.diameter, length: p.length ?? 0 } : STOWED[id]
  return [p.note, d ? `${d.diameter.toFixed(1)} × ${d.length.toFixed(1)} m stowed` : null].filter(Boolean).join(' · ')
}

function deliveryOptions(kind: DeliveryKind, flown: VehicleConfig, option: MakeOption): PartOption[] {
  const now = deliveryOf(flown)
  const stageDv = (dv: DeltaVBudget) => `stage Δv ${kms(dv.byStage.kick.dv)} km/s`
  switch (kind) {
    case 'direct':
      return [option('direct', 'Direct · Stage 2 inserts', withoutDelivery, now === 'direct', () => 0, () => 'Stage 2 flies the whole way: nothing added')]
    case 'kick':
      return [
        option(
          'kick',
          'Kick stage · solid',
          (c) => ({ ...withoutDelivery(c), kick: { fuelFraction: c.kick?.fuelFraction ?? 1 } }),
          now === 'kick',
          (next) => stageMass(buildVehicle(next).kick),
          (_n, dv) => `Isp ${ENGINES.akm.ispVac} s · fires once, all of it · ${stageDv(dv)}`,
        ),
      ]
    case 'tug':
      return [
        option(
          'tug',
          'Tug · biprop, restartable',
          (c) => ({ ...withoutDelivery(c), tug: { fuelFraction: c.tug?.fuelFraction ?? 1 } }),
          now === 'tug',
          (next) => stageMass(buildVehicle(next).kick),
          (_n, dv) => `Isp ${ENGINES.biprop.ispVac} s · ${kN(ENGINES.biprop.thrustVac)} kN · relights · ${stageDv(dv)}`,
        ),
      ]
    case 'dispenser':
      return DISPENSER_COUNTS.map((n) =>
        option(
          `dispenser-${n}`,
          `Dispenser · ${n} smallsats`,
          (c) => ({ ...withoutDelivery(c), dispenser: { count: n }, payloadId: 'smallsat' }),
          now === 'dispenser' && flown.dispenser?.count === n,
          (next) => buildVehicle(next).payloadMass,
          () => `${n} × ${PAYLOADS.smallsat.mass} kg + ${SLOTS.dispenser.frameDry} kg frame · releases them one by one (J)`,
        ),
      )
    case 'rcs':
      return [
        option(
          'rcs',
          'RCS quads · translation only',
          (c) => ({ ...withoutDelivery(c), rcs: true, sat: { fuelFraction: 1 } }),
          now === 'rcs',
          (next) => stageMass(buildVehicle(next).sat),
          () => `16 × 440 N hydrazine thrusters on the payload · ${(RCS_AXIS_FORCE[1] / 1000).toFixed(2)} kN along the axis, ${(RCS_AXIS_FORCE[0] / 1000).toFixed(2)} kN across · no main engine lit`,
        ),
      ]
    case 'lander':
    case 'aeroshell':
      return [
        option(
          kind,
          kind === 'lander' ? 'Lander · descent and ascent stages' : 'Aeroshell · heat shield, parachute, small engine',
          (c) => ({ ...withoutDelivery(c), lander: { kind: DELIVERY_LANDER[kind], descentFill: 1, ascentFill: 1 } }),
          now === kind,
          (next) => stageMass(buildVehicle(next).kick) + stageMass(buildVehicle(next).sat),
          (_n, dv) => (kind === 'lander' ? `Heron: lands on its legs, the ascent stage flies home · ${stageDv(dv)}` : `Kite: brakes in air, no ascent stage · ${stageDv(dv)}`),
        ),
      ]
  }
}

function boosterOptions(level: LevelMeta, flown: VehicleConfig, site: LaunchSite, option: MakeOption): PartOption[] {
  const b = level.build!
  const heavyNow = (flown.heavyBoosters ?? 0) > 0
  const twr = (next: VehicleConfig) => `liftoff T/W ${liftoffNumbers(level, next, site).twr.toFixed(2)}`
  const out: PartOption[] = [
    option(
      'none',
      'None',
      (c) => {
        const o = { ...c, boosterCount: 0 as const }
        delete o.heavyBoosters
        delete o.boosterKind
        return o
      },
      !heavyNow && flown.boosterCount === 0,
      () => 0,
      (next) => `Stage 1 lifts alone · ${twr(next)}`,
    ),
  ]
  for (const kind of b.boosters) {
    if (kind === 'heavy') {
      for (const n of [2, 4, 6]) {
        out.push(
          option(
            `heavy-${n}`,
            `Heavy solid ×${n}`,
            (c) => ({ ...c, heavyBoosters: n }),
            (flown.heavyBoosters ?? 0) === n,
            () => n * (SLOTS.heavyBooster.casingDry + SLOTS.heavyBooster.fuel),
            (next, dv) => `${kN(SLOTS.heavyBooster.thrustVac)} kN each · in place of the standard pair · ${twr(next)} · Δv ${kms(dv.byStage.boosters.dv)} km/s`,
          ),
        )
      }
      continue
    }
    const k = BOOSTERS[kind as BoosterKind]
    for (const n of [2, 4] as const) {
      out.push(
        option(
          `${kind}-${n}`,
          `${k.name} ×${n}`,
          (c) => {
            const o: VehicleConfig = { ...c, boosterCount: n, boosterKind: kind }
            delete o.heavyBoosters
            if (kind === 'standard') delete o.boosterKind
            return o
          },
          !heavyNow && flown.boosterCount === n && (flown.boosterKind ?? 'standard') === kind,
          () => n * (k.casingDry + k.fuel + k.engine.mass),
          (next, dv) => `${kN(k.engine.thrustVac)} kN each${k.throttle ? ' · throttles' : ''} · ${twr(next)} · Δv ${kms(dv.byStage.boosters.dv)} km/s`,
        ),
      )
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

export type BuildCheckId = 'dv' | 'liftoffTwr' | 'stageTwr' | 'fit' | 'missing'

export interface BuildCheck {
  id: BuildCheckId
  ok: boolean
  /** The verdict with its numbers, short. */
  text: string
  /** One line: the equation with the numbers in it. */
  why: string
  /** The step that fixes it (null only when it passes). */
  fixStep: BuilderStepId | null
}

export const CHECK_NAMES: Record<BuildCheckId, string> = {
  dv: 'the Δv check',
  liftoffTwr: 'liftoff T/W',
  stageTwr: 'Stage 2 T/W',
  fit: 'the fairing fit',
  missing: 'the stage check',
}

/** The Need as an equation with its numbers, one line. */
export function needWhy(n: Need): string {
  switch (n.kind) {
    case 'orbit':
      if (Math.abs(n.ideal) < 1) return `need = v_orbit + losses − spin = ${dvText(n.ideal)} + ${dvText(n.losses)} − ${dvText(n.spin)} = ${dvText(n.total)}`
      return n.spin < 0
        ? `need = v_orbit + losses + the spin against you = ${kms(n.ideal)} + ${kms(n.losses)} + ${kms(-n.spin)} = ${kms(n.total)} km/s`
        : `need = v_orbit + losses − spin = ${kms(n.ideal)} + ${kms(n.losses)} − ${kms(n.spin)} = ${kms(n.total)} km/s`
    case 'hop':
      return `need = climb + losses = ${kms(n.ideal)} + ${kms(n.losses)} = ${kms(n.total)} km/s`
    default:
      return n.burns?.length
        ? `need = ${n.burns.map(kms).join(' + ')} burns + ${kms(n.losses)} allowance = ${kms(n.total)} km/s`
        : `need = ${kms(n.ideal)} + ${kms(n.losses)} allowance = ${kms(n.total)} km/s`
  }
}

/** The live checks of a build on its level, in order. */
export function buildChecks(level: LevelMeta, config: VehicleConfig, site: LaunchSite = resolveSite(level), plan: FlightPlanChoice = {}): BuildCheck[] {
  const flown = levelConfig(config, level)
  const steps = builderSteps(level)
  const pad = !startsAway(level)
  const out: BuildCheck[] = []

  // Δv against the Need.
  const need = levelNeed(level, site, plan)
  const budget = stackBudget(level, flown)
  const parts = (['boosters', 's1', 's2', 'kick', 'sat'] as const).map((id) => budget.byStage[id].dv).filter((x) => x > 0)
  const dvOk = need.total <= 0 || budget.total >= need.total
  // 45: launched against the spin (negative spin in the Need): the heading, on the Mission step's planner, is the fix.
  const against = !dvOk && need.spin < 0 && steps.includes('mission')
  out.push({
    id: 'dv',
    ok: dvOk,
    text: need.total <= 0 ? `Δv ${kms(budget.total)} km/s · no burn needed here` : `Δv ${kms(budget.total)} km/s · needs ${dvText(need.total)}${dvOk ? '' : ` · short ${kms(need.total - budget.total)}`}${against ? ' · launched against the spin' : ''}`,
    why: `Δv = Σ Isp·g₀·ln(m₀/m_f) = ${parts.length ? parts.map(kms).join(' + ') : '0'} = ${kms(budget.total)} km/s; ${needWhy(need)}`,
    fixStep: dvOk ? null : against ? 'mission' : dvFix(level, flown, steps),
  })

  if (pad) {
    // Liftoff thrust-to-weight on this world.
    const l = liftoffNumbers(level, flown, site)
    const twrOk = l.twr >= LIFTOFF_TWR_MIN
    const w = l.world
    out.push({
      id: 'liftoffTwr',
      ok: twrOk,
      text: `Liftoff T/W ${l.twr.toFixed(2)} on ${w.name} · needs ≥ ${LIFTOFF_TWR_MIN.toFixed(2)}`,
      why: `T/W = T / (m g) = ${kN(l.thrust)} kN / (${tonnes(l.mass)} t × ${l.g.toFixed(2)} m/s²) = ${l.twr.toFixed(2)}; g = μ/R² − ω²R cos²φ = ${w.g.toFixed(2)} − ${(w.g - w.gEff).toFixed(3)} = ${w.gEff.toFixed(2)} m/s²`,
      fixStep: twrOk ? null : twrFix(level, steps),
    })
    // Stage 2 at ignition.
    const s2 = stage2Numbers(level, flown, site)
    const s2Ok = s2.twr >= STAGE_TWR_MIN || flown.s2.fuelFraction <= 0
    out.push({
      id: 'stageTwr',
      ok: s2Ok,
      text: `Stage 2 T/W ${s2.twr.toFixed(2)} at ignition · needs ≥ ${STAGE_TWR_MIN.toFixed(2)}`,
      why: `T/W = T_vac / (m g) = ${kN(s2.thrust)} kN / (${tonnes(s2.mass)} t × ${s2.g.toFixed(2)} m/s²) = ${s2.twr.toFixed(2)}; an upper stage flies near level, so under 1 is fine, but below ${STAGE_TWR_MIN.toFixed(2)} gravity takes its Δv`,
      fixStep: s2Ok ? null : steps.includes('s2') ? 's2' : 'payload',
    })
    // Fairing fit.
    const st = stowed(flown)
    const E = FAIRING_ENVELOPE
    if (st) {
      const h = st.below + st.length
      const wide = st.diameter > E.diameter
      const tall = h > E.length
      const ok = !wide && !tall
      const alone = st.length <= E.length && !wide
      out.push({
        id: 'fit',
        ok,
        text: ok
          ? `Fits the fairing · ${h.toFixed(1)} of ${E.length.toFixed(1)} m tall, ${st.diameter.toFixed(1)} of ${E.diameter.toFixed(1)} m across`
          : wide
            ? `Too wide for the fairing · ${st.diameter.toFixed(1)} m > ${E.diameter.toFixed(1)} m`
            : `Too tall for the fairing · ${h.toFixed(1)} m > ${E.length.toFixed(1)} m`,
        why: `h = ${st.belowName ? `${st.below.toFixed(1)} (${st.belowName}) + ` : ''}${st.length.toFixed(1)} (${st.name}) = ${h.toFixed(1)} m against ${E.length.toFixed(1)} m usable, ${E.diameter.toFixed(1)} m across`,
        fixStep: ok ? null : alone && st.below > 0 && steps.includes('delivery') ? 'delivery' : 'payload',
      })
    }
  }

  // Nothing missing.
  const missing = missingParts(level, flown, steps)
  out.push({
    id: 'missing',
    ok: missing === null,
    text: missing ? missing.text : 'Every stage it needs is fitted',
    why: `stack = ${stackWords(flown).join(' + ')}`,
    fixStep: missing ? missing.fixStep : null,
  })
  return out
}

/** The stack in words, bottom to top. */
export function stackWords(c: VehicleConfig): string[] {
  const spec = buildVehicle(c)
  const w: string[] = []
  if (spec.boosters) w.push(`${spec.boosters.engineCount} × ${(c.heavyBoosters ?? 0) > 0 ? 'heavy solid' : BOOSTERS[c.boosterKind ?? 'standard'].name}`)
  w.push(`Stage 1 (${ENGINES[c.s1.engineId].name}, ${Math.round(c.s1.fuelFraction * 100)}%)`)
  w.push(`Stage 2 (${ENGINES[c.s2.engineId].name}, ${Math.round(c.s2.fuelFraction * 100)}%)`)
  if (c.baffles) w.push('ring baffles in both tanks')
  if (c.tug) w.push('tug')
  else if (c.kick) w.push('kick motor')
  w.push(spec.payloadName)
  return w
}

function missingParts(level: LevelMeta, flown: VehicleConfig, steps: BuilderStepId[]): { text: string; fixStep: BuilderStepId } | null {
  const b = level.build
  if (b && !b.deliveries.includes('direct') && deliveryOf(flown) === 'direct') return { text: 'No delivery stage: this payload cannot reach its orbit on Stage 2', fixStep: 'delivery' }
  if (startsAway(level)) return null
  const lift = flown.s1.fuelFraction > 0 || flown.boosterCount > 0 || (flown.heavyBoosters ?? 0) > 0
  if (!lift) return { text: 'Nothing lifts it: Stage 1 is empty and there are no boosters', fixStep: steps.includes('s1') ? 's1' : 'boosters' }
  const orbit = level.goal.type !== 'altitude'
  if (orbit && flown.s2.fuelFraction <= 0 && !flown.kick && !flown.tug) return { text: 'Stage 2 is empty: nothing to finish the climb to orbit', fixStep: 's2' }
  return null
}

/** The step most likely to close a Δv gap: fill the tanks, a better upper engine, a delivery stage, more boosters, a lighter payload. */
function dvFix(level: LevelMeta, flown: VehicleConfig, steps: BuilderStepId[]): BuilderStepId {
  const b = level.build
  const has = (s: BuilderStepId) => steps.includes(s)
  if (has('s2') && flown.s2.fuelFraction < 0.995) return 's2'
  if (has('s1') && flown.s1.fuelFraction < 0.995) return 's1'
  if (has('s2') && levelEngines(level).some((e) => ENGINES[e].ispVac > ENGINES[flown.s2.engineId].ispVac && ENGINES[e].thrustVac >= 100_000)) return 's2'
  if (has('delivery') && deliveryOf(flown) === 'direct' && b?.deliveries.some((d) => d === 'kick' || d === 'tug')) return 'delivery'
  if (has('boosters') && b && b.boosters.length > 0) return 'boosters'
  return 'payload'
}

function twrFix(level: LevelMeta, steps: BuilderStepId[]): BuilderStepId {
  if (steps.includes('boosters') && (level.build?.boosters.length ?? 0) > 0) return 'boosters'
  return steps.includes('s1') ? 's1' : 'payload'
}

/** Other steps that can fix a check, in the order to try them. */
const ALTERNATIVES: Record<BuildCheckId, BuilderStepId[]> = {
  dv: ['s2', 's1', 'delivery', 'boosters', 'payload'],
  liftoffTwr: ['s1', 'payload'],
  stageTwr: ['s2', 'payload'],
  fit: ['delivery', 'payload'],
  missing: ['s1', 's2', 'delivery'],
}

const HINTS: Partial<Record<`${BuildCheckId}:${BuilderStepId}`, string>> = {
  'liftoffTwr:s1': 'lighten Stage 1 (less propellant) or fit engines with more thrust at the surface, and watch the Δv',
  'liftoffTwr:payload': 'a lighter payload',
  'dv:s2': 'a fuller Stage 2 or an engine with a higher Isp',
  'dv:s1': 'a fuller Stage 1',
  'dv:delivery': 'a kick stage or a tug for the last burn',
  'dv:boosters': 'more or bigger boosters',
  'dv:payload': 'a lighter payload',
  'stageTwr:s2': 'an engine with more thrust',
  'stageTwr:payload': 'a lighter payload',
  'fit:delivery': 'direct insertion (nothing under the payload)',
  'fit:payload': 'a smaller payload',
}

export interface StepAdvice {
  check: BuildCheckId
  text: string
  fixStep: BuilderStepId
}

/**
 * When no option of this step passes a check that points here (Gravis with
 * only standard solids: no count lifts it), say so and name the step that
 * can: the player is never left with nothing to try. Null when an option of
 * this step passes, or nothing fails here.
 */
export function stepAdvice(step: BuilderStepId, level: LevelMeta, config: VehicleConfig, site: LaunchSite = resolveSite(level), plan: FlightPlanChoice = {}): StepAdvice | null {
  const steps = builderSteps(level)
  // The Mission step has no parts to try (45's heading lives on its planner).
  if (step === 'mission') return null
  const failing = buildChecks(level, config, site, plan).filter((c) => !c.ok && c.fixStep === step)
  if (!failing.length) return null
  const opts = stepOptions(step, level, config, site)
  for (const f of failing) {
    const anyPass = opts.some((o) => buildChecks(level, o.apply(config), site, plan).find((x) => x.id === f.id)?.ok)
    if (anyPass) continue
    const alt = ALTERNATIVES[f.id].find((s) => s !== step && steps.includes(s)) ?? 'review'
    const hint = HINTS[`${f.id}:${alt}`]
    return {
      check: f.id,
      fixStep: alt,
      text: `No ${STEP_LABELS[step].toLowerCase()} option here passes ${CHECK_NAMES[f.id]}. Try ${STEP_LABELS[alt]}${hint ? `: ${hint}` : ''}.`,
    }
  }
  return null
}

/** How each step stands: done, the current one, failing a check it fixes, or not reached yet. */
export type StepState = 'done' | 'current' | 'fail' | 'todo'

export function stepStates(level: LevelMeta, checks: BuildCheck[], current: BuilderStepId): Record<BuilderStepId, StepState> {
  const steps = builderSteps(level)
  const at = steps.indexOf(current)
  const out = {} as Record<BuilderStepId, StepState>
  for (const [i, s] of steps.entries()) {
    const fails = checks.some((c) => !c.ok && c.fixStep === s)
    out[s] = s === current ? 'current' : fails ? 'fail' : i < at || s === 'mission' ? 'done' : 'todo'
  }
  return out
}

/** The baffles toggle of the Stage 1 and Stage 2 steps (full-fluid levels only). */
export interface BaffleOption {
  on: boolean
  /** Both tanks' baffles, kg. */
  massKg: number
  /** Stack Δv with the toggle flipped minus as now, m/s. */
  dvChangeMs: number
  text: string
  /** What they do, with the numbers. */
  why: string
  /** The config with the toggle flipped. */
  apply: (c: VehicleConfig) => VehicleConfig
}

/**
 * Ring baffles: offered on levels with the full fluid model (`fluid: 'full'`),
 * where they raise the slosh damping ratio from SLOSH_ZETA.bare to
 * SLOSH_ZETA.baffled for SLOTS.baffles of mass in the two liquid tanks.
 * Elsewhere: null (levelConfig strips them).
 */
export function baffleOption(level: LevelMeta, config: VehicleConfig): BaffleOption | null {
  if (level.fluid !== 'full') return null
  const flown = levelConfig(config, level)
  const on = flown.baffles === true
  const flip = (c: VehicleConfig): VehicleConfig => {
    const next = { ...c }
    if (on) delete next.baffles
    else next.baffles = true
    return next
  }
  const massKg = SLOTS.baffles.s1Dry + SLOTS.baffles.s2Dry
  const dvChangeMs = stackBudget(level, levelConfig(flip(config), level)).total - stackBudget(level, flown).total
  const { bare, baffled } = SLOSH_ZETA
  return {
    on,
    massKg,
    dvChangeMs,
    text: `Ring baffles in both tanks · ${massKg} kg (${SLOTS.baffles.s1Dry} + ${SLOTS.baffles.s2Dry})`,
    why: `Slosh damping ratio ζ = ${bare} bare vs ${baffled} baffled: a swing dies out ${Math.round(baffled / bare)}× faster, so the outlet stays covered after a turn or a shutdown`,
    apply: flip,
  }
}
