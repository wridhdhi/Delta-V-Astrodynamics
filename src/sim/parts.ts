/**
 * Part catalog: pure data. Masses are tuned so the default stack gives
 * liftoff 246 t, TWR 1.38 and ≈ 10.0 km/s (see vehicle.test.ts).
 */

export type EngineId = 'solid' | 'akm' | 'retro' | 'hydrazine' | 'kerolox' | 'keroloxVac' | 'hydrolox' | 'nuclear' | 'ion' | 'fusion' | 'descent' | 'descentSmall' | 'ascent'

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
}

/** Order for the Parts list (by vacuum Isp). */
export const ENGINE_ORDER: EngineId[] = ['solid', 'akm', 'kerolox', 'keroloxVac', 'hydrolox', 'nuclear', 'ion', 'fusion']

export type PayloadId = 'relay1' | 'capsule' | 'probe' | 'heron' | 'kite' | 'lantern' | 'kite7'

export interface PayloadSpec {
  id: PayloadId
  name: string
  mass: number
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
} as const

/** Drag coefficient for all bodies (no Mach dependence in the MVP). */
export const CD = 0.5

/**
 * The heavy strap-on's grain (Act X): the standard solid's propellant (Isp 250 / 270 s) burning
 * four times as fast. Not in ENGINES: it is not an engine the player picks for a stage.
 */
export const HEAVY_SOLID: EngineSpec = { ...ENGINES.solid, name: 'Heavy solid', thrustVac: SLOTS.heavyBooster.thrustVac }
