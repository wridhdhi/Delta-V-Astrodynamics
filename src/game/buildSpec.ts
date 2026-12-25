/**
 * What a level lets the player build (the guided builder, builder.ts): the
 * payloads, the ways to deliver them, the strap-ons and the engines it
 * offers. Pure data and checks, kept apart from builder.ts so levels.ts can
 * validate and apply it without an import cycle.
 */
import { LANDERS } from '@/sim/lander'
import { BOOSTER_KINDS, ENGINES, PAYLOADS, type BoosterKind, type EngineId, type PayloadId } from '@/sim/parts'
import type { VehicleConfig } from '@/sim/vehicle'

/**
 * How the payload reaches its orbit: Stage 2 inserts it (direct), a solid
 * kick motor, a restartable biprop tug, a dispenser that releases several
 * smallsats, (on another world) a lander or an aeroshell, or (Act XI · 38,
 * where a second of Stage 1 is too much) the payload's RCS quads alone.
 */
export type DeliveryKind = 'direct' | 'kick' | 'tug' | 'dispenser' | 'lander' | 'aeroshell' | 'rcs'
export const DELIVERY_KINDS: readonly DeliveryKind[] = ['direct', 'kick', 'tug', 'dispenser', 'lander', 'aeroshell', 'rcs']

/** The parts a build level offers. The first of each list is the level's default. */
export interface BuildSpec {
  payloads: PayloadId[]
  deliveries: DeliveryKind[]
  /** Strap-on kinds (0, 2 or 4 of a kind; 'heavy': 2, 4 or 6 of Act X's heavy solids). Empty: none offered. */
  boosters: (BoosterKind | 'heavy')[]
  /** Engines offered on Stage 1 and Stage 2 (absent: every liquid engine unlocked by the level's act). */
  engines?: EngineId[]
}

/** The level fields this file reads. */
interface BuildLevel {
  build?: BuildSpec
  fluid?: 'full'
  hardware?: string[]
}

/**
 * The lander a 'lander' or an 'aeroshell' delivery flies on a build level (Act XIII): the
 * two-stage Heron, or the Kite in its aeroshell (Act VII's own levels load theirs).
 */
export const DELIVERY_LANDER = { lander: 'heron', aeroshell: 'kite' } as const

/** Dispenser sizes a level may offer. */
export const DISPENSER_COUNTS = [2, 3, 4] as const

/** The delivery a configuration flies. */
export function deliveryOf(c: VehicleConfig): DeliveryKind {
  if (c.dispenser) return 'dispenser'
  if (c.tug) return 'tug'
  if (c.kick) return 'kick'
  if (c.lander) return LANDERS[c.lander.kind].aeroshell ? 'aeroshell' : 'lander'
  if (c.rcs && c.sat) return 'rcs'
  return 'direct'
}

/** Check a level's build block (and its fluid flag); throws through `fail`. */
export function validateBuild(l: BuildLevel, fail: (why: string) => never): void {
  if (l.fluid !== undefined && l.fluid !== 'full') fail('fluid must be "full" when set')
  const b = l.build
  if (b === undefined) return
  if (!b || typeof b !== 'object') fail('build')
  const list = (x: unknown) => Array.isArray(x)
  if (!list(b.payloads) || !b.payloads.length || b.payloads.some((p) => !(p in PAYLOADS))) fail('build.payloads: unknown or empty')
  if (!list(b.deliveries) || !b.deliveries.length || b.deliveries.some((d) => !DELIVERY_KINDS.includes(d))) fail('build.deliveries: unknown or empty')
  if (!list(b.boosters) || b.boosters.some((k) => k !== 'heavy' && !BOOSTER_KINDS.includes(k))) fail('build.boosters: unknown kind')
  if (b.engines !== undefined && (!list(b.engines) || !b.engines.length || b.engines.some((e) => !(e in ENGINES) || ENGINES[e].solid))) fail('build.engines: unknown or solid')
  if (b.deliveries.includes('dispenser') && !b.payloads.includes('smallsat')) fail('build: a dispenser carries smallsats (payload "smallsat")')
  if (b.boosters.includes('heavy') && !l.hardware?.includes('heavy')) fail('build: heavy boosters need hardware "heavy"')
}

/**
 * The builder's parts on the vehicle a level flies (levelConfig calls this
 * last). A level without a build block flies none of them, so levels that
 * fix their vehicle keep it exactly. A build level keeps the player's pick
 * where it offers it, else its own default (the first of each list): a part
 * from another level never reaches the pad. Baffles fly only on full-fluid
 * levels (their damping is the fluid model's).
 */
export function buildConfig(out: VehicleConfig, level: BuildLevel, chosen: VehicleConfig): VehicleConfig {
  if (level.fluid === 'full' && chosen.baffles) out.baffles = true
  else delete out.baffles
  const b = level.build
  delete out.tug
  delete out.dispenser
  delete out.lander
  if (!b) {
    delete out.boosterKind
    return out
  }
  out.payloadId = b.payloads.includes(chosen.payloadId) ? chosen.payloadId : b.payloads[0]!
  // Strap-ons: the player's kind if offered, else the first offered; none offered: none fitted.
  const kinds = b.boosters.filter((k): k is BoosterKind => k !== 'heavy')
  const kind = chosen.boosterKind ?? 'standard'
  const flyKind = kinds.includes(kind) ? kind : kinds[0]
  if (!flyKind) out.boosterCount = 0
  if (flyKind && flyKind !== 'standard') out.boosterKind = flyKind
  else delete out.boosterKind
  if (!b.boosters.includes('heavy')) delete out.heavyBoosters
  // Delivery: the player's if offered, else the level's first.
  const want = deliveryOf(chosen)
  const fly = b.deliveries.includes(want) ? want : b.deliveries[0]!
  if (fly === 'kick') out.kick = { fuelFraction: chosen.kick?.fuelFraction ?? 1 }
  else if (!level.hardware?.includes('kick')) delete out.kick
  if (fly === 'tug') out.tug = { fuelFraction: chosen.tug?.fuelFraction ?? 1 }
  if (fly === 'dispenser') {
    out.dispenser = { count: chosen.dispenser?.count ?? 3 }
    out.payloadId = 'smallsat'
  }
  if (fly === 'lander' || fly === 'aeroshell') out.lander = { kind: DELIVERY_LANDER[fly], descentFill: 1, ascentFill: 1 }
  // The RCS quads on the payload, on a full tank of hydrazine (the satellite's own).
  if (fly === 'rcs') {
    out.rcs = true
    out.sat = { fuelFraction: 1 }
  }
  return out
}
