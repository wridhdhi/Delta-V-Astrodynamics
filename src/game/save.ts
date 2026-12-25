/**
 * Build persistence (Milestone 3: the rocket only). M5 extends this into the
 * full progress save with the exportable save code.
 */
import { BOOSTER_KINDS, ENGINES, PAYLOADS, type BoosterKind, type EngineId, type PayloadId } from '@/sim/parts'
import { DEFAULT_VEHICLE, type VehicleConfig } from '@/sim/vehicle'
import type { BuilderStepId } from './builder'

export const BUILD_KEY = 'deltav.build.v1'

const isEngine = (x: unknown): x is EngineId => typeof x === 'string' && x in ENGINES
const isFraction = (x: unknown): x is number => typeof x === 'number' && x >= 0 && x <= 1

/** Validate untrusted data into a VehicleConfig, or null. */
export function parseBuild(data: unknown): VehicleConfig | null {
  if (!data || typeof data !== 'object') return null
  const d = data as Record<string, unknown>
  const stage = (s: unknown) => {
    if (!s || typeof s !== 'object') return null
    const o = s as Record<string, unknown>
    if (!isEngine(o.engineId) || ENGINES[o.engineId].solid || !isFraction(o.fuelFraction)) return null
    return { engineId: o.engineId, fuelFraction: o.fuelFraction }
  }
  const s1 = stage(d.s1)
  const s2 = stage(d.s2)
  const boosters = d.boosterCount
  if (!s1 || !s2 || (boosters !== 0 && boosters !== 2 && boosters !== 4)) return null
  const out: VehicleConfig = { payloadId: DEFAULT_VEHICLE.payloadId, s1, s2, boosterCount: boosters }
  const kick = d.kick as Record<string, unknown> | undefined
  if (kick && typeof kick === 'object' && isFraction(kick.fuelFraction)) out.kick = { fuelFraction: kick.fuelFraction }
  // The guided builder's picks (absent in older saves: they load as the defaults).
  if (typeof d.payloadId === 'string' && d.payloadId in PAYLOADS) out.payloadId = d.payloadId as PayloadId
  if (typeof d.boosterKind === 'string' && BOOSTER_KINDS.includes(d.boosterKind as BoosterKind) && d.boosterKind !== 'standard') out.boosterKind = d.boosterKind as BoosterKind
  if (d.heavyBoosters === 2 || d.heavyBoosters === 4 || d.heavyBoosters === 6) out.heavyBoosters = d.heavyBoosters
  const tug = d.tug as Record<string, unknown> | undefined
  if (tug && typeof tug === 'object' && isFraction(tug.fuelFraction)) out.tug = { fuelFraction: tug.fuelFraction }
  const disp = d.dispenser as Record<string, unknown> | undefined
  if (disp && typeof disp === 'object' && (disp.count === 2 || disp.count === 3 || disp.count === 4)) out.dispenser = { count: disp.count }
  // Act XIII: the lander or aeroshell delivery the builder picked (the levelConfig of each level decides if it flies).
  const ld = d.lander as Record<string, unknown> | undefined
  if (ld && typeof ld === 'object' && (ld.kind === 'heron' || ld.kind === 'kite') && isFraction(ld.descentFill) && isFraction(ld.ascentFill)) out.lander = { kind: ld.kind, descentFill: ld.descentFill, ascentFill: ld.ascentFill }
  if (d.baffles === true) out.baffles = true
  return out
}

export function loadBuild(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): VehicleConfig | null {
  try {
    const raw = storage?.getItem(BUILD_KEY)
    return raw ? parseBuild(JSON.parse(raw)) : null
  } catch {
    return null
  }
}

export function saveBuild(config: VehicleConfig, storage: Pick<Storage, 'setItem'> | undefined = globalThis.localStorage): boolean {
  try {
    storage?.setItem(BUILD_KEY, JSON.stringify(config))
    return Boolean(storage)
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// Guided builder: where the player is in the step flow, and free build
// ---------------------------------------------------------------------------

export const BUILDER_KEY = 'deltav.builder.v1'

export interface BuilderUi {
  builderStep: BuilderStepId
  /** Free build: today's cards (every slot at once) in place of the step flow. */
  freeBuild: boolean
}

export const DEFAULT_BUILDER_UI: BuilderUi = { builderStep: 'mission', freeBuild: false }

const STEP_IDS: readonly BuilderStepId[] = ['mission', 'payload', 'delivery', 's2', 's1', 'boosters', 'review']

/** Untrusted data into the builder's UI state: each missing or bad key takes its default. */
export function parseBuilderUi(data: unknown): BuilderUi {
  const d = data && typeof data === 'object' ? (data as Record<string, unknown>) : {}
  return {
    builderStep: STEP_IDS.includes(d.builderStep as BuilderStepId) ? (d.builderStep as BuilderStepId) : DEFAULT_BUILDER_UI.builderStep,
    freeBuild: typeof d.freeBuild === 'boolean' ? d.freeBuild : DEFAULT_BUILDER_UI.freeBuild,
  }
}

export function loadBuilderUi(storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): BuilderUi {
  try {
    const raw = storage?.getItem(BUILDER_KEY)
    return parseBuilderUi(raw ? JSON.parse(raw) : null)
  } catch {
    return DEFAULT_BUILDER_UI
  }
}

export function saveBuilderUi(ui: BuilderUi, storage: Pick<Storage, 'setItem'> | undefined = globalThis.localStorage): boolean {
  try {
    storage?.setItem(BUILDER_KEY, JSON.stringify(ui))
    return Boolean(storage)
  } catch {
    return false
  }
}
