/**
 * Act XI · Strange Worlds: five made-up bodies, each built from a radius and
 * a bulk density (μ = G ρ (4/3) π R³) or from a surface gravity, so every
 * number below follows from two inputs. Pure data and small formulas; the
 * catalog entries in bodies.ts are made from these.
 *
 *  - Pebble (38): a rubble-pile asteroid 500 m across (ρ 2,000 kg/m³, like
 *    the S-type rubble piles Itokawa and Bennu, 1,900 and 1,190 kg/m³).
 *    Escape speed v_esc = R √(8πGρ/3) ≈ 26 cm/s: a brisk walk leaves it.
 *  - Spinner (39): a dense iron-rich world turning once in 1.71 h, so the
 *    spin's ω²R is half of g at the equator. Taken as a rigid sphere: a
 *    fluid world spinning this fast would be strongly flattened (it is past
 *    the Maclaurin limit Ω²/(πGρ) ≈ 0.45), and its J₂ is dropped.
 *  - Lead Moon (40): ρ 22,600 kg/m³ (osmium's density, twice lead's; no
 *    known moon is anything like this dense), sized for g = 1.3 g₀.
 *  - Soup (41): a cold world under 3 bar of nitrogen at 90 K (Titan's air,
 *    twice as thick), g 1.4 m/s².
 *  - Tether (42): a rocky moon (ρ 3,300) 4.26 Jupiter radii from Jupiter,
 *    inside Io's orbit, tidally locked. Its Hill sphere r_H = a (m/3M)^⅓ is
 *    only four of its own radii: orbits far out are pulled away by Jupiter.
 */
import { DEG } from './constants'
import { G_NEWTON } from './heavyWorld'

export type StrangeBodyId = 'pebble' | 'spinner' | 'leadmoon' | 'soup' | 'tether'

export interface StrangeWorld {
  id: StrangeBodyId
  name: string
  mu: number
  radius: number
  /** Bulk density, kg/m³. */
  density: number
  rotationRate: number
  /** Air (an isothermal exponential profile), or null. */
  air: { rho0: number; p0: number; scaleHeight: number; top: number; temperature: number; gamma: number; gasConstant: number } | null
  /** Parent body (Tether: Jupiter) and the orbit about it, in the game's equatorial plane; null: alone. */
  parent: 'jupiter' | null
  orbitA: number
  color: string
}

const KM = 1000
const R_N2 = 296.8
/** Jupiter's μ, m³/s² (bodies.ts; repeated here so this file needs no import cycle). */
export const MU_JUPITER = 1.26686534e17
const R_JUPITER = 71_492 * KM

/** μ of a uniform sphere of radius R and density ρ, m³/s². */
export const muFromDensity = (radius: number, density: number) => G_NEWTON * density * ((4 / 3) * Math.PI * radius ** 3)
/** Radius of a uniform sphere with surface gravity g and density ρ, m: g = (4/3) π G ρ R. */
export const radiusForGravity = (g: number, density: number) => g / ((4 / 3) * Math.PI * G_NEWTON * density)
/** Escape speed from radius r, m/s. */
export const escapeSpeed = (mu: number, r: number) => Math.sqrt((2 * mu) / r)
/** Hill radius r_H = a (μ / 3μ_parent)^⅓, m. */
export const hillRadius = (a: number, mu: number, muParent: number) => a * Math.cbrt(mu / (3 * muParent))
/**
 * Prograde orbits about a moon stay bound out to about 0.49 r_H (circular
 * planet orbit; Domingos, Winter and Yokoyama 2006, MNRAS 373, 1227: 0.4895 r_H).
 */
export const PROGRADE_STABLE_FRACTION = 0.4895

const PEBBLE_R = 250
const PEBBLE_RHO = 2_000
const SPINNER_R = 4_500 * KM
const SPINNER_RHO = 7_450
/** Spinner's spin: ω²R as a share of g at the equator. */
export const SPINNER_SPIN_SHARE = 0.5
const spinnerMu = muFromDensity(SPINNER_R, SPINNER_RHO)
const LEAD_RHO = 22_600
export const LEAD_G = 1.3 * 9.80665
const LEAD_R = radiusForGravity(LEAD_G, LEAD_RHO)
const SOUP_R = 2_000 * KM
const SOUP_G = 1.4
const TETHER_R = 1_200 * KM
const TETHER_RHO = 3_300
/** Tether's distance from Jupiter's centre, m (4.26 Jupiter radii). */
export const TETHER_A = 4.26 * R_JUPITER

export const STRANGE_WORLDS: Record<StrangeBodyId, StrangeWorld> = {
  pebble: {
    id: 'pebble', name: 'Pebble', radius: PEBBLE_R, density: PEBBLE_RHO, mu: muFromDensity(PEBBLE_R, PEBBLE_RHO),
    // A 6 h day: ω²R is 15% of its gravity (rubble piles rarely spin faster than about 2.2 h).
    rotationRate: (2 * Math.PI) / (6 * 3600), air: null, parent: null, orbitA: 0, color: '#8A7F72',
  },
  spinner: {
    id: 'spinner', name: 'Spinner', radius: SPINNER_R, density: SPINNER_RHO, mu: spinnerMu,
    rotationRate: Math.sqrt((SPINNER_SPIN_SHARE * spinnerMu) / SPINNER_R ** 3), air: null, parent: null, orbitA: 0, color: '#9C8D80',
  },
  leadmoon: {
    id: 'leadmoon', name: 'Lead Moon', radius: LEAD_R, density: LEAD_RHO, mu: muFromDensity(LEAD_R, LEAD_RHO),
    // A slow five-day spin: next to nothing off the pad's weight.
    rotationRate: (2 * Math.PI) / (5 * 86_400), air: null, parent: null, orbitA: 0, color: '#7D838C',
  },
  soup: {
    id: 'soup', name: 'Soup', radius: SOUP_R, density: SOUP_G / ((4 / 3) * Math.PI * G_NEWTON * SOUP_R), mu: SOUP_G * SOUP_R ** 2,
    rotationRate: (2 * Math.PI) / (30 * 3600),
    // ρ₀ = p₀ / (R_N₂ T) = 11.2 kg/m³; H = R_N₂ T / g = 19.1 km; the air is cut at 300 km (ρ 1.7e-6 kg/m³).
    air: { rho0: 3e5 / (R_N2 * 90), p0: 3e5, scaleHeight: (R_N2 * 90) / SOUP_G, top: 300 * KM, temperature: 90, gamma: 1.4, gasConstant: R_N2 },
    parent: null, orbitA: 0, color: '#B7925A',
  },
  tether: {
    id: 'tether', name: 'Tether', radius: TETHER_R, density: TETHER_RHO, mu: muFromDensity(TETHER_R, TETHER_RHO),
    // Tidally locked: one turn per orbit about Jupiter.
    rotationRate: Math.sqrt(MU_JUPITER / TETHER_A ** 3), air: null, parent: 'jupiter', orbitA: TETHER_A, color: '#A99682',
  },
}

/** The obliquity of J2000 (bodies.ts OBLIQUITY), rad. */
const EPS = 23.43928 * DEG

/**
 * Tether's orbit about Jupiter as a Kepler ephemeris (ecliptic of J2000):
 * circular, in the game's equatorial plane (i = ε, Ω = 180° there), so it
 * turns about +z as Tether spins and a launch from its equator flies in it.
 */
export function tetherOrbit() {
  return { a: TETHER_A, e: 0, inc: EPS, raan: 180 * DEG, argp: 0, meanAnomaly: 0, n: Math.sqrt(MU_JUPITER / TETHER_A ** 3) }
}
