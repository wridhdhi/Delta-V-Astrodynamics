/**
 * Part catalog: pure data. Masses are tuned so the default stack gives
 * liftoff 246 t, TWR 1.38 and ≈ 10.0 km/s (see vehicle.test.ts).
 */

export type EngineId = 'solid' | 'akm' | 'retro' | 'hydrazine' | 'kerolox' | 'keroloxVac' | 'hydrolox' | 'nuclear' | 'ion' | 'fusion' | 'descent' | 'descentSmall' | 'ascent' | 'biprop'

export interface EngineSpec {
  id: EngineId
  name: string
  /** Sea-level and vacuum specific impulse, s. */
  ispSl: number
  ispVac: number
  /** Vacuum thrust per engine, N. Mass flow is fixed: ṁ = T_vac / (Isp_vac g₀). */
  thrustVac: number
  /** Mass per engine, kg (solid casing mass lives in the booster). */
  mass: number
  solid: boolean
  /** Act in which the engine unlocks. Act I engines start unlocked. */
  unlockAct: 'I' | 'II' | 'III' | 'IV' | 'V' | 'VI' | 'VII' | 'X'
  note?: string
}

export const ENGINES: Record<EngineId, EngineSpec> = {
  solid: {
    id: 'solid', name: 'Solid booster', ispSl: 250, ispVac: 270, thrustVac: 648_000, mass: 0, solid: true, unlockAct: 'I',
    note: 'Fixed fuel. Cannot throttle or shut down.',
  },
  akm: {
    // A Star-48-class apogee kick motor: one solid grain, off-loadable before flight.
    id: 'akm', name: 'Kick motor', ispSl: 0, ispVac: 292, thrustVac: 68_000, mass: 0, solid: true, unlockAct: 'III',
    note: 'Solid upper stage. Burns all its propellant once: load only what the burn needs.',
  },
  retro: {
    // Three small solids strapped to the capsule's heat shield: the deorbit burn. Off-loadable like the kick motor.
    id: 'retro', name: 'Retro pack', ispSl: 210, ispVac: 230, thrustVac: 6_000, mass: 0, solid: true, unlockAct: 'IV',
    note: 'Three 6 kN solids on the heat shield. Fire once against the velocity, then drop the pack.',
  },
  hydrazine: {
    // Relay-1's own thrusters: monopropellant hydrazine over a catalyst bed, pressure-fed (no ullage).
    id: 'hydrazine', name: 'Hydrazine thrusters', ispSl: 0, ispVac: 220, thrustVac: 22, mass: 0, solid: false, unlockAct: 'III',
    note: 'On the satellite: four 22 N monoprop thrusters for drift and station keeping.',
  },
  kerolox: {
    id: 'kerolox', name: 'Kerolox', ispSl: 311, ispVac: 340, thrustVac: 258_700, mass: 470, solid: false, unlockAct: 'I',
  },
  keroloxVac: {
    id: 'keroloxVac', name: 'Kerolox vac', ispSl: 220, ispVac: 348, thrustVac: 420_000, mass: 550, solid: false, unlockAct: 'I',
    note: 'Vacuum nozzle. Flow separates at sea level.',
  },
  hydrolox: {
    id: 'hydrolox', name: 'Hydrolox', ispSl: 366, ispVac: 450, thrustVac: 300_000, mass: 650, solid: false, unlockAct: 'II',
  },
  nuclear: {
    id: 'nuclear', name: 'Nuclear thermal', ispSl: 380, ispVac: 900, thrustVac: 110_000, mass: 2_500, solid: false, unlockAct: 'VI',
  },
  ion: {
    id: 'ion', name: 'Ion (Hall)', ispSl: 0, ispVac: 1_800, thrustVac: 2, mass: 150, solid: false, unlockAct: 'VI',
    note: 'Vacuum only. Newtons of thrust.',
  },
  fusion: {
    id: 'fusion', name: 'Fusion (fiction)', ispSl: 0, ispVac: 20_000, thrustVac: 500_000, mass: 8_000, solid: false, unlockAct: 'X',
    note: 'Fiction. Endgame drive.',
  },
  // Act VII landers (sim/lander.ts): hypergolic, pressure-fed, no ullage. Isp is the vacuum figure: they fly
  // only in vacuum or in thin air (Mars, 6 mbar), never at an Earth-like sea level.
  descent: {
    id: 'descent', name: 'Descent engine', ispSl: 311, ispVac: 311, thrustVac: 45_000, mass: 180, solid: false, unlockAct: 'VII',
    note: 'Heron descent stage. Hypergolic, throttles from 10% to full.',
  },
  descentSmall: {
    id: 'descentSmall', name: 'Lander engine', ispSl: 311, ispVac: 311, thrustVac: 6_800, mass: 30, solid: false, unlockAct: 'VII',
    note: 'Kite Mars lander. Hypergolic, throttles from 10% to full.',
  },
  ascent: {
    id: 'ascent', name: 'Ascent engine', ispSl: 311, ispVac: 311, thrustVac: 16_000, mass: 100, solid: false, unlockAct: 'VII',
    note: 'Heron ascent stage. Hypergolic, fixed thrust: on or off.',
  },
  biprop: {
    // The tug's engine: storable MMH/NTO, pressure-fed, restartable (a Fregat/AJ10-class upper-stage engine). Vacuum only.
    id: 'biprop', name: 'Biprop (storable)', ispSl: 0, ispVac: 320, thrustVac: 25_000, mass: 90, solid: false, unlockAct: 'III',
    note: 'Tug engine. Storable propellants: relights many times, holds for days.',
  },
}

/** Order for the Parts list (by vacuum Isp). */
export const ENGINE_ORDER: EngineId[] = ['solid', 'akm', 'kerolox', 'keroloxVac', 'hydrolox', 'nuclear', 'ion', 'fusion']

export type PayloadId = 'relay1' | 'capsule' | 'probe' | 'heron' | 'kite' | 'lantern' | 'kite7' | 'cubesats' | 'comsat' | 'rover' | 'telescope' | 'smallsat'

export interface PayloadSpec {
  id: PayloadId
  name: string
  mass: number
  /** Stowed size for the fairing fit (builder): diameter and length, m. Absent: not checked. */
  diameter?: number
  length?: number
  /** One line on what it is (builder). */
  note?: string
}

export const PAYLOADS: Record<PayloadId, PayloadSpec> = {
  relay1: { id: 'relay1', name: 'Relay-1', mass: 1_800 },
  /** The Wren crew capsule (Act IV): blunt body, ablative heat shield, drogue and main parachutes. */
  capsule: { id: 'capsule', name: 'Wren', mass: 3_500 },
  /** The Pathfinder deep-space probe (Act VI): its own solar arrays, xenon tank and Hall thruster mount. */
  probe: { id: 'probe', name: 'Pathfinder', mass: 1_500 },
  /** Act VII: the Heron lander's ascent stage cabin (crew, avionics, structure; its engine and tanks are the 'sat' stage). */
  heron: { id: 'heron', name: 'Heron', mass: 2_150 },
  /** Act VII: the Kite Mars lander out of its aeroshell (instruments, legs, radar; its descent stage is the 'kick' stage). */
  kite: { id: 'kite', name: 'Kite', mass: 380 },
  /** Act VII: the Lantern Titan probe out of its aeroshell. */
  lantern: { id: 'lantern', name: 'Lantern', mass: 200 },
  /** A small satellite at the end of its life (Act VIII · 8.3): 150 kg, 1 m² of drag area, no propellant. */
  kite7: { id: 'kite7', name: 'Kite-7', mass: 150 },
  // Builder payloads: real-class masses and stowed sizes, no brand names.
  /** Eight 6U cubesats in four spring deployers: 8 × 5 kg plus 22 kg of deployers. */
  cubesats: { id: 'cubesats', name: 'Cubesat cluster', mass: 62, diameter: 0.8, length: 0.9, note: 'Eight 6U cubesats in spring deployers' },
  /** A geostationary communications satellite, stowed (3–4 t class). */
  comsat: { id: 'comsat', name: 'Comsat', mass: 3_600, diameter: 3.0, length: 5.5, note: 'Geostationary comsat, arrays and dishes folded' },
  /** A six-wheeled science rover (≈ 1 t class), folded for its lander. */
  rover: { id: 'rover', name: 'Rover', mass: 1_000, diameter: 2.7, length: 2.2, note: 'Six-wheeled rover, folded on its lander' },
  /** A space telescope with a 2.4 m mirror (5–7 t class): long, and nearly as wide as the fairing. */
  telescope: { id: 'telescope', name: 'Telescope', mass: 6_200, diameter: 3.1, length: 7.6, note: '2.4 m mirror, sunshade stowed' },
  /** One small satellite (150–300 kg class): a dispenser carries two to four. */
  smallsat: { id: 'smallsat', name: 'Smallsat', mass: 220, diameter: 1.0, length: 1.2, note: 'Constellation smallsat, flies on a dispenser' },
}

/** Relay-1's and the probe's stowed sizes for the builder's fit check, m (the Act I–VI masses are unchanged). */
export const STOWED: Partial<Record<PayloadId, { diameter: number; length: number }>> = {
  relay1: { diameter: 1.6, length: 4.0 },
  probe: { diameter: 2.0, length: 3.0 },
}

/** Fixed hardware per stage slot. Tank capacity is fixed; the slider sets the fill. */
export const SLOTS = {
  s1: { engineCount: 9, tankCapacity: 141_000, tankDry: 9_770, diameter: 3.7 },
  s2: { engineCount: 1, tankCapacity: 28_400, tankDry: 4_650, diameter: 3.7 },
  booster: { casingDry: 4_100, fuel: 23_100, diameter: 1.8 },
  /**
   * Heavy strap-on solid (Act X, heavyWorld.ts HEAVY_BOOSTER): twice the standard grain in a
   * casing scaled with it, a fast grain with four times the thrust (2.59 MN vacuum, 47 s).
   */
  heavyBooster: { casingDry: 8_200, fuel: 46_200, diameter: 2.6, thrustVac: 2_592_000 },
  /** Apogee kick motor between Stage 2 and the payload: case, the most propellant it holds, diameter. */
  kick: { caseDry: 150, capacity: 2_400, diameter: 1.24 },
  /** The satellite's own propulsion: four thrusters and a hydrazine tank (part of the payload's dry mass), propellant capacity. */
  sat: { thrusters: 4, capacity: 150 },
  /** Retro pack on the capsule's heat shield (in the kick motor's place): motors, case, the most propellant it holds. */
  retro: { motors: 3, caseDry: 60, capacity: 500 },
  /** Departure stage under the probe (Act VI): one liquid engine (hydrolox or nuclear thermal) that relights; tank structure, the most propellant it holds. */
  departure: { tankDry: 1_400, capacity: 9_000, diameter: 3.7 },
  /** The probe's Hall thruster on its xenon tank (part of the probe's dry mass): one thruster, the most xenon it holds. */
  ion: { thrusters: 1, capacity: 300 },
  fairing: { mass: 1_200 },
  /** Biprop tug in the kick motor's place (builder): tank structure (engine apart), the most MMH/NTO it holds, diameter; ≈ 2.6 m tall. */
  tug: { tankDry: 450, capacity: 3_000, diameter: 2.4 },
  /** Multi-satellite dispenser (builder): the frame that holds two to four smallsats and releases them one by one. */
  dispenser: { frameDry: 180 },
  /**
   * Anti-slosh ring baffles in the liquid tanks, kg per tank (builder): about 1% of each tank's dry
   * mass (9,770 and 4,650 kg). They raise the slosh damping ratio from 0.008 to 0.05 (fluid.ts SLOSH_ZETA).
   */
  baffles: { s1Dry: 98, s2Dry: 47 },
} as const

/**
 * The fairing's usable envelope (builder fit check): a cylinder this wide and
 * this tall above the Stage 2 adapter, m (the ogive's taper takes the rest).
 */
export const FAIRING_ENVELOPE = { diameter: 3.4, length: 9.0 } as const

/** Drag coefficient for all bodies (no Mach dependence in the MVP). */
export const CD = 0.5

/**
 * The heavy strap-on's grain (Act X): the standard solid's propellant (Isp 250 / 270 s) burning
 * four times as fast. Not in ENGINES: it is not an engine the player picks for a stage.
 */
export const HEAVY_SOLID: EngineSpec = { ...ENGINES.solid, name: 'Heavy solid', thrustVac: SLOTS.heavyBooster.thrustVac }

// ---------------------------------------------------------------------------
// Strap-on boosters (builder)
// ---------------------------------------------------------------------------

export type BoosterKind = 'standard' | 'small' | 'large' | 'liquid'

export interface BoosterSpec {
  id: BoosterKind
  name: string
  /** Per booster: structure (casing or tank, engines apart), propellant, kg; diameter, m. */
  casingDry: number
  fuel: number
  diameter: number
  /** One booster's engine (thrust and mass per booster). */
  engine: EngineSpec
  /** Throttles with the core (a liquid strap-on); a solid burns flat out until its grain is gone. */
  throttle: boolean
  /** Could fly home and land (shown in the builder; the return is not flown). */
  recoverable: boolean
  /** Act in which it unlocks (an act id; the sim keeps no app types). */
  unlockAct: EngineSpec['unlockAct']
  /** One line for the builder. */
  note: string
}

/**
 * Strap-on boosters by kind. `standard` is exactly the Kestrel's solid
 * (SLOTS.booster, ENGINES.solid). The other solids share its grain (Isp
 * 250/270 s) and burn about as long; the liquid strap-on is a small kerolox
 * core with two Stage 1 engines that throttles with the core and runs out
 * just before it. The heavy solids of Act X stay on `heavyBoosters`.
 */
export const BOOSTERS: Record<BoosterKind, BoosterSpec> = {
  standard: {
    id: 'standard', name: 'Standard solid', casingDry: SLOTS.booster.casingDry, fuel: SLOTS.booster.fuel, diameter: SLOTS.booster.diameter,
    engine: ENGINES.solid, throttle: false, recoverable: false, unlockAct: 'I', note: 'Fixed fuel. Cannot throttle or shut down.',
  },
  small: {
    // A GEM-40-class motor: half the grain in a 1.2 m case.
    id: 'small', name: 'Small solid', casingDry: 2_100, fuel: 11_500, diameter: 1.2,
    engine: { ...ENGINES.solid, name: 'Small solid', thrustVac: 330_000 }, throttle: false, recoverable: false, unlockAct: 'I',
    note: 'Half the grain: a nudge off the pad for a light stack.',
  },
  large: {
    // A GEM-63XL-class motor: 38 t of the same grain in a 2.2 m case.
    id: 'large', name: 'Large solid', casingDry: 6_400, fuel: 38_000, diameter: 2.2,
    engine: { ...ENGINES.solid, name: 'Large solid', thrustVac: 1_050_000 }, throttle: false, recoverable: false, unlockAct: 'II',
    note: 'More grain and thrust in a wider case. Still cannot throttle.',
  },
  liquid: {
    // Three Stage 1 kerolox engines on a 2.4 m tank: Isp 311/340 s; it throttles with the core.
    id: 'liquid', name: 'Liquid strap-on', casingDry: 3_200, fuel: 30_000, diameter: 2.4,
    engine: { ...ENGINES.kerolox, name: 'Kerolox ×3 (strap-on)', thrustVac: 3 * ENGINES.kerolox.thrustVac, mass: 3 * ENGINES.kerolox.mass },
    throttle: true, recoverable: true, unlockAct: 'IV',
    note: 'Kerolox: better Isp than a solid, throttles, could fly home.',
  },
}

export const BOOSTER_KINDS: readonly BoosterKind[] = ['standard', 'small', 'large', 'liquid']
