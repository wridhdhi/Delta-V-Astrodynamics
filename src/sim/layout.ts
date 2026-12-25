/**
 * Physical layout of the Kestrel stack along its axis, for mass properties,
 * aerodynamics and the propellant model. Stations are metres above the
 * Stage 1 engine exit plane. They follow the Design-view model scaled to
 * the 50 m vehicle; diameters are the physical ones (3.7 m core, 1.8 m boosters).
 */
import { BOOSTERS, SLOTS, type BoosterKind } from './parts'

export const LAYOUT = {
  height: 50,
  core: { r: SLOTS.s1.diameter / 2 },
  s1: {
    /** Engines (bells), centre and gimbal point (throat). */
    engineX: 1.1,
    gimbalX: 2.3,
    /** Structure: tank + interstage. */
    shell: [2.3, 27.41] as const,
    /** Propellant tank interior. */
    tank: [3.35, 21.76] as const,
  },
  s2: {
    engineX: 25.8,
    gimbalX: 27.2,
    bottom: 24.48,
    shell: [27.41, 39.33] as const,
    tank: [28.45, 38.28] as const,
  },
  payload: { x: 43.0, bottom: 41.0, top: 45.0, len: 4, r: 0.8 },
  /**
   * Apogee kick motor on the Stage 2 adapter (nozzle exit at the bottom),
   * when fitted; the payload then rides `payloadShift` higher.
   */
  kick: { x: 41.5, bottom: 40.1, top: 43.1, len: 1.5, r: SLOTS.kick.diameter / 2, payloadShift: 2.1 },
  fairing: { x: 43.5, bottom: 39.75, top: 50, len: 10.25 },
  booster: {
    /** Radial offset of each booster axis from the core axis. */
    offset: SLOTS.s1.diameter / 2 + SLOTS.booster.diameter / 2 + 0.1,
    r: SLOTS.booster.diameter / 2,
    shell: [0, 19.46] as const,
    grain: [3.14, 15.06] as const,
  },
} as const

export type TankId = 's1' | 's2'
export const TANK_IDS: readonly TankId[] = ['s1', 's2']

export function tankLength(id: TankId): number {
  const [a, b] = LAYOUT[id].tank
  return b - a
}

/** Height of the liquid column for a fill fraction of the tank (0..1). */
export function liquidHeight(id: TankId, fill: number): number {
  return Math.max(0, Math.min(1, fill)) * tankLength(id)
}

/** Range of the liquid centroid: it rests on the bottom … presses against the top. */
export function liquidRange(id: TankId, fill: number): [number, number] {
  const [a, b] = LAYOUT[id].tank
  const h = liquidHeight(id, fill)
  return [a + h / 2, b - h / 2]
}

/**
 * The heavy strap-ons of Act X: 2.6 m across (twice the standard grain), the
 * same length, further out round the core. Six fit (15.6 m of 20.4 m round).
 */
export const HEAVY_BOOSTER_LAYOUT = {
  offset: SLOTS.s1.diameter / 2 + SLOTS.heavyBooster.diameter / 2 + 0.1,
  r: SLOTS.heavyBooster.diameter / 2,
  shell: LAYOUT.booster.shell,
  grain: LAYOUT.booster.grain,
} as const

export interface BoosterLayout {
  offset: number
  r: number
  shell: readonly [number, number]
  /** The propellant: a solid's grain, a liquid strap-on's tank. */
  grain: readonly [number, number]
}

/**
 * Builder strap-ons (parts.ts BOOSTERS): each sized from its diameter, set
 * 0.1 m off the core like the standard one. The small solid is shorter, the
 * large one and the liquid strap-on (a tank of kerolox, its engines at the
 * bottom) taller.
 */
const kindLayout = (d: number, shell: readonly [number, number], grain: readonly [number, number]): BoosterLayout => ({
  offset: SLOTS.s1.diameter / 2 + d / 2 + 0.1,
  r: d / 2,
  shell,
  grain,
})
export const BOOSTER_KIND_LAYOUT: Record<BoosterKind, BoosterLayout> = {
  standard: LAYOUT.booster,
  small: kindLayout(BOOSTERS.small.diameter, [0, 14.0], [2.6, 11.2]),
  large: kindLayout(BOOSTERS.large.diameter, [0, 22.6], [3.4, 18.6]),
  liquid: kindLayout(BOOSTERS.liquid.diameter, [0, 24.0], [3.2, 21.4]),
}

/** The booster geometry a vehicle flies: the heavy strap-ons when fitted (Act X), else the builder's kind (default the standard ones). */
export function boosterLayoutFor(config: { heavyBoosters?: number; boosterKind?: BoosterKind }): BoosterLayout {
  return (config.heavyBoosters ?? 0) > 0 ? HEAVY_BOOSTER_LAYOUT : BOOSTER_KIND_LAYOUT[config.boosterKind ?? 'standard']
}

/**
 * The biprop tug (builder) flies in the kick motor's stations (nozzle exit
 * at 40.1 m, the payload riding 2.1 m higher), as wide as its tank.
 */
export const TUG_LAYOUT = { ...LAYOUT.kick, r: SLOTS.tug.diameter / 2 } as const

/** The kick slot's geometry: the tug's when fitted, else the kick motor's. */
export function kickLayoutFor(config: { tug?: unknown }): typeof LAYOUT.kick | typeof TUG_LAYOUT {
  return config.tug ? TUG_LAYOUT : LAYOUT.kick
}

/**
 * The dispenser (builder): a central column on the Stage 2 adapter with the
 * smallsats in tiers of two round it, m from the payload's bottom station.
 */
export const DISPENSER_LAYOUT = { columnR: 0.35, tierH: 1.3, base: 0.4, satOffset: 0.85 } as const

/** Height of a dispenser stack with `count` smallsats, m. */
export function dispenserHeight(count: number): number {
  return DISPENSER_LAYOUT.base + Math.ceil(count / 2) * DISPENSER_LAYOUT.tierH
}

/** Booster positions around the core (angle in the body x–z plane), by count. */
export function boosterAnglesFor(n: number): number[] {
  // Act X: six heavy boosters, 60° apart.
  if (n === 6) return [0, Math.PI / 3, (2 * Math.PI) / 3, Math.PI, (4 * Math.PI) / 3, (5 * Math.PI) / 3]
  if (n === 4) return [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2]
  if (n === 2) return [0, Math.PI]
  return []
}
