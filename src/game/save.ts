/**
 * Build persistence (Milestone 3: the rocket only). M5 extends this into the
 * full progress save with the exportable save code.
 */
import { ENGINES, type EngineId } from '@/sim/parts'
import { DEFAULT_VEHICLE, type VehicleConfig } from '@/sim/vehicle'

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
