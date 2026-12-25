/**
 * Celestial bodies: gravity, size, spin, air, J₂, sphere of influence and a
 * Kepler ephemeris for each. Pure data and pure functions (SI, rad).
 *
 * Frame: the game's inertial frame is the Earth's equatorial frame of J2000
 * (z along the Earth's spin axis, x toward the vernal equinox), the frame the
 * sim has always flown in. The sim's position is always relative to its
 * current central body (patched conics): Earth-centred on the pad, Moon-
 * centred inside the Moon's sphere of influence, Sun-centred between planets.
 * Ephemerides are given in the ecliptic of J2000 and turned into this frame
 * by the obliquity. Time is seconds past J2000 (2000-01-01 12:00 TT); the sim
 * adds its own clock to a level's epoch (see sim/patched.ts).
 *
 * Every spin axis is taken along the frame's z axis (a simplification: only
 * the Earth's really is). Moon orbits are given in the ecliptic too.
 *
 * Sources: μ from the JPL DE430/DE440 constants (JPL SSD "Astrodynamic
 * Parameters"); radii from the IAU WGCCRE 2015 report; J₂ from the JPL
 * gravity fields; planet elements from Standish, "Keplerian Elements for
 * Approximate Positions of the Major Planets" (JPL SSD, Table 1, 1800–2050
 * AD); Moon, Europa and Titan mean elements from the JPL SSD "Planetary
 * Satellite Mean Elements"; spheres of influence from Laplace's
 * r = a (m/M)^(2/5). Atmospheres: Earth keeps the sim's own model; Mars
 * ρ₀ 0.020 kg/m³, H 11.1 km; Titan ρ₀ 5.4 kg/m³ (Huygens); Venus ρ₀ 65 kg/m³,
 * H 15.9 km (NASA planetary fact sheets).
 */
import { ATMOSPHERE_TOP, DEG, MU, OMEGA_EARTH, R_EARTH } from './constants'
import { density as earthDensity, pressureRatio as earthPressureRatio, speedOfSound as earthSpeedOfSound, temperature as earthTemperature } from './atmosphere'
import { HEAVY_WORLD, type WorldBody } from './heavyWorld'
import { ASH_ORBIT, ASH_WORLD, CINDER, EMBER_ORBIT, EMBER_WORLD, FLINT_ORBIT, FLINT_WORLD, TANDEM_A, WIDDERSHINS, type PlanetOrbitData } from './otherSunsBodies'
import { hillRadius, MU_JUPITER, STRANGE_WORLDS, tetherOrbit, type StrangeBodyId } from './strangeWorlds'
import type { Vec3 } from './vec3'

export type BodyId = 'sun' | 'mercury' | 'venus' | 'earth' | 'moon' | 'mars' | 'jupiter' | 'europa' | 'saturn' | 'titan' | 'gravis'
  // Act XI: the strange worlds (sim/strangeWorlds.ts).
  | StrangeBodyId
  // Act XII: other suns (sim/otherSunsBodies.ts).
  | 'cinder' | 'flint' | 'ember' | 'ash' | 'widdershins' | 'tandem'
  // Act XIII · 13.4: two more Galilean moons for the tour.
  | 'ganymede'
  | 'callisto'

/**
 * An atmosphere by altitude above the body's radius (m). Pressure ratio is
 * p/p₀ (it scales engine Isp between sea level and vacuum); temperature in K;
 * speed of sound in m/s. No air at or above `top`.
 */
export interface AtmosphereModel {
  top: number
  /** Surface density, kg/m³, and pressure, Pa. */
  rho0: number
  p0: number
  density(alt: number): number
  pressureRatio(alt: number): number
  temperature(alt: number): number
  speedOfSound(alt: number): number
}

/**
 * Classical elements of a body's orbit about its parent at J2000, ecliptic
 * of J2000: a (m), e, inclination, node, argument of periapsis and mean
 * anomaly (rad). `rates` are per Julian century (a in m, angles in rad);
 * `n` (rad/s) overrides the two-body mean motion √(μ/a³) (planets use the
 * fitted mean longitude rate).
 */
export interface KeplerEphemeris {
  a: number
  e: number
  inc: number
  raan: number
  argp: number
  meanAnomaly: number
  n?: number
  rates?: { a?: number; e?: number; inc?: number; raan?: number; argp?: number }
}

export interface Body {
  id: BodyId
  name: string
  /** Gravitational parameter μ = GM, m³/s². */
  mu: number
  /** Mean equatorial radius, m: altitudes are measured from it. */
  radius: number
  /** Sidereal spin rate about +z, rad/s (negative: retrograde). */
  rotationRate: number
  /** Air, or null (vacuum to the surface). */
  atmosphere: AtmosphereModel | null
  /** Second zonal harmonic (oblateness), dimensionless. */
  j2: number
  /** Sphere-of-influence radius about the body, m (Infinity: the Sun). */
  soi: number
  /** The body it orbits (null: the Sun). */
  parent: BodyId | null
  orbit: KeplerEphemeris | null
  /** Display tint (scene). */
  color: string
  /** A star: drawn glowing, and it lights the bodies about it (absent: a planet or moon). */
  star?: true
}

// ---------------------------------------------------------------------------
// Atmospheres
// ---------------------------------------------------------------------------

/** The Earth's: the sim's own model (exponential density, US-76 temperature), unchanged. */
export const EARTH_ATMOSPHERE: AtmosphereModel = {
  top: ATMOSPHERE_TOP,
  rho0: 1.225,
  p0: 101_325,
  density: earthDensity,
  pressureRatio: earthPressureRatio,
  temperature: earthTemperature,
  speedOfSound: earthSpeedOfSound,
}

/**
 * Isothermal exponential atmosphere: ρ = ρ₀ e^(−h/H), p/p₀ the same profile,
 * speed of sound √(γ R T) at the one temperature.
 */
export function exponentialAtmosphere(o: { rho0: number; p0: number; scaleHeight: number; top: number; temperature: number; gamma: number; gasConstant: number }): AtmosphereModel {
  const a = Math.sqrt(o.gamma * o.gasConstant * o.temperature)
  const ratio = (alt: number) => (alt >= o.top ? 0 : Math.exp(-Math.max(alt, 0) / o.scaleHeight))
  return {
    top: o.top,
    rho0: o.rho0,
    p0: o.p0,
    density: (alt) => o.rho0 * ratio(alt),
    pressureRatio: ratio,
    temperature: () => o.temperature,
    speedOfSound: () => a,
  }
}

const R_CO2 = 188.92
const R_N2 = 296.8

// ---------------------------------------------------------------------------
// Catalog
// ---------------------------------------------------------------------------

const AU = 1.495978707e11
const KM = 1000
/** Julian century, s. */
export const CENTURY = 36_525 * 86_400

/** Standish Table 1 row: a (au), e, I, L, ϖ, Ω (deg) and their rates per century → ephemeris. */
function standish(el: [number, number, number, number, number, number], rate: [number, number, number, number, number, number]): KeplerEphemeris {
  const [a, e, I, L, w, O] = el
  const [da, de, dI, dL, dw, dO] = rate
  return {
    a: a * AU,
    e,
    inc: I * DEG,
    raan: O * DEG,
    argp: (w - O) * DEG,
    meanAnomaly: (L - w) * DEG,
    // Mean longitude rate, less the periapsis drift: the mean anomaly's own rate.
    n: ((dL - dw) * DEG) / CENTURY,
    rates: { a: da * AU, e: de, inc: dI * DEG, raan: dO * DEG, argp: (dw - dO) * DEG },
  }
}

export const BODIES: Record<BodyId, Body> = {
  sun: {
    id: 'sun', name: 'Sun', mu: 1.32712440018e20, radius: 695_700 * KM, rotationRate: 2.865e-6,
    atmosphere: null, j2: 2.2e-7, soi: Infinity, parent: null, orbit: null, color: '#F5B841', star: true,
  },
  mercury: {
    id: 'mercury', name: 'Mercury', mu: 2.2031868e13, radius: 2_440_500, rotationRate: 1.2400e-6,
    atmosphere: null, j2: 5.03e-5, soi: 1.12e8, parent: 'sun', color: '#A8A29E',
    orbit: standish([0.38709927, 0.20563593, 7.00497902, 252.2503235, 77.45779628, 48.33076593], [0.00000037, 0.00001906, -0.00594749, 149472.67411175, 0.16047689, -0.12534081]),
  },
  venus: {
    id: 'venus', name: 'Venus', mu: 3.24858592e14, radius: 6_051_800, rotationRate: -2.9924e-7,
    atmosphere: exponentialAtmosphere({ rho0: 65, p0: 9.2e6, scaleHeight: 15_900, top: 250_000, temperature: 737, gamma: 1.29, gasConstant: R_CO2 }),
    j2: 4.458e-6, soi: 6.16e8, parent: 'sun', color: '#E8C97A',
    orbit: standish([0.72333566, 0.00677672, 3.39467605, 181.9790995, 131.60246718, 76.67984255], [0.0000039, -0.00004107, -0.0007889, 58517.81538729, 0.00268329, -0.27769418]),
  },
  earth: {
    // μ, radius and spin are the sim's own constants (every Act I–IV number rests on them).
    // The ephemeris is the Earth–Moon barycentre's (the Earth sits 4,670 km from it).
    id: 'earth', name: 'Earth', mu: MU, radius: R_EARTH, rotationRate: OMEGA_EARTH,
    atmosphere: EARTH_ATMOSPHERE, j2: 1.08262668e-3, soi: 9.24e8, parent: 'sun', color: '#3B82F6',
    orbit: standish([1.00000261, 0.01671123, -0.00001531, 100.46457166, 102.93768193, 0], [0.00000562, -0.00004392, -0.01294668, 35999.37244981, 0.32327364, 0]),
  },
  moon: {
    // Mean elements (JPL SSD), with the node's 18.6-year regression and the apsides' 8.85-year advance.
    id: 'moon', name: 'Moon', mu: 4.9028e12, radius: 1_737_400, rotationRate: 2.6617e-6,
    atmosphere: null, j2: 2.0323e-4, soi: 6.61e7, parent: 'earth', color: '#B8B8B8',
    orbit: {
      a: 384_400 * KM, e: 0.0554, inc: 5.16 * DEG, raan: 125.08 * DEG, argp: 318.15 * DEG, meanAnomaly: 135.27 * DEG,
      // The mean anomaly runs at the anomalistic month (the sidereal month less the apsides' advance).
      n: (2 * Math.PI) / (27.55455 * 86_400),
      rates: { raan: (-360 / 18.5996) * 100 * DEG, argp: (360 / 8.85 + 360 / 18.5996) * 100 * DEG },
    },
  },
  mars: {
    id: 'mars', name: 'Mars', mu: 4.282837e13, radius: 3_396_200, rotationRate: 7.088218e-5,
    atmosphere: exponentialAtmosphere({ rho0: 0.02, p0: 610, scaleHeight: 11_100, top: 125_000, temperature: 210, gamma: 1.29, gasConstant: R_CO2 }),
    j2: 1.96045e-3, soi: 5.77e8, parent: 'sun', color: '#D9683C',
    orbit: standish([1.52371034, 0.0933941, 1.84969142, -4.55343205, -23.94362959, 49.55953891], [0.00001847, 0.00007882, -0.00813131, 19140.30268499, 0.44441088, -0.29257343]),
  },
  jupiter: {
    // No surface: altitudes are from the 1-bar cloud tops (no air model: a pass below them is lost).
    id: 'jupiter', name: 'Jupiter', mu: 1.26686534e17, radius: 71_492 * KM, rotationRate: 1.7585e-4,
    atmosphere: null, j2: 1.4736e-2, soi: 4.82e10, parent: 'sun', color: '#D8B48A',
    orbit: standish([5.202887, 0.04838624, 1.30439695, 34.39644051, 14.72847983, 100.47390909], [-0.00011607, -0.00013253, -0.00183714, 3034.74612775, 0.21252668, 0.20469106]),
  },
  europa: {
    // In Jupiter's orbital plane (its own 0.47° to Jupiter's equator, and the equator's 3°, dropped).
    id: 'europa', name: 'Europa', mu: 3.2027e12, radius: 1_560_800, rotationRate: 2.0479e-5,
    atmosphere: null, j2: 4.355e-4, soi: 9.7e6, parent: 'jupiter', color: '#CDBFA8',
    orbit: { a: 671_100 * KM, e: 0.009, inc: 1.79 * DEG, raan: 100.47 * DEG, argp: 88.97 * DEG, meanAnomaly: 171.02 * DEG, n: (2 * Math.PI) / (3.551181 * 86_400) },
  },
  ganymede: {
    // Act XIII · 13.4: in Jupiter's orbital plane with Europa (its own 0.2° to the equator dropped). Turns once per orbit.
    id: 'ganymede', name: 'Ganymede', mu: 9.8878e12, radius: 2_631_200, rotationRate: 1.0164e-5,
    atmosphere: null, j2: 1.27e-4, soi: laplaceSoi(1_070_400 * KM, 9.8878e12, 1.26686534e17), parent: 'jupiter', color: '#A89F91',
    orbit: { a: 1_070_400 * KM, e: 0.0013, inc: 1.79 * DEG, raan: 100.47 * DEG, argp: 192.4 * DEG, meanAnomaly: 317.5 * DEG, n: (2 * Math.PI) / (7.154553 * 86_400) },
  },
  callisto: {
    // Act XIII · 13.4: the outermost Galilean moon, in the same plane. Turns once per orbit.
    id: 'callisto', name: 'Callisto', mu: 7.1793e12, radius: 2_410_300, rotationRate: 4.3574e-6,
    atmosphere: null, j2: 3.27e-5, soi: laplaceSoi(1_882_700 * KM, 7.1793e12, 1.26686534e17), parent: 'jupiter', color: '#6E6258',
    orbit: { a: 1_882_700 * KM, e: 0.0074, inc: 1.79 * DEG, raan: 100.47 * DEG, argp: 52.6 * DEG, meanAnomaly: 181.4 * DEG, n: (2 * Math.PI) / (16.689018 * 86_400) },
  },
  saturn: {
    id: 'saturn', name: 'Saturn', mu: 3.7931187e16, radius: 60_268 * KM, rotationRate: 1.6378e-4,
    atmosphere: null, j2: 1.6298e-2, soi: 5.48e10, parent: 'sun', color: '#E3C98F',
    orbit: standish([9.53667594, 0.05386179, 2.48599187, 49.95424423, 92.59887831, 113.66242448], [-0.0012506, -0.00050991, 0.00193609, 1222.49362201, -0.41897216, -0.28867794]),
  },
  titan: {
    // Saturn's equator lies 28° to the ecliptic (node 169.5°); Titan orbits in it (0.35° off). Air: an
    // exponential fit near the surface (T 94 K, H 20 km); the real upper air is far more extended.
    id: 'titan', name: 'Titan', mu: 8.9781e12, radius: 2_574_730, rotationRate: 4.5608e-6,
    atmosphere: exponentialAtmosphere({ rho0: 5.4, p0: 146_700, scaleHeight: 20_000, top: 600_000, temperature: 94, gamma: 1.4, gasConstant: R_N2 }),
    j2: 3.15e-5, soi: 4.33e7, parent: 'saturn', color: '#D9A55B',
    orbit: { a: 1_221_870 * KM, e: 0.0288, inc: 27.7 * DEG, raan: 169.5 * DEG, argp: 180.5 * DEG, meanAnomaly: 163.3 * DEG, n: (2 * Math.PI) / (15.945421 * 86_400) },
  },
  gravis: {
    // Act X · 10.1: a 1.4 g world of Earth's make-up (heavyWorld.ts HEAVY_WORLD, Zeng et al. 2016):
    // 2.10 M⊕, 1.224 R⊕, a 24 h day. Earth's surface air, its scale height shrunk as 1/g
    // (7.2 km / 1.4), the top of the air at 100 km. Alone: no parent, no ephemeris.
    id: 'gravis', name: 'Gravis', mu: HEAVY_WORLD.mu, radius: HEAVY_WORLD.radius, rotationRate: HEAVY_WORLD.rotationRate,
    atmosphere: exponentialAtmosphere({
      rho0: HEAVY_WORLD.atmosphere!.rho0, p0: 101_325, scaleHeight: HEAVY_WORLD.atmosphere!.scaleHeight, top: HEAVY_WORLD.atmosphere!.top,
      temperature: 288.15, gamma: 1.4, gasConstant: 287.05,
    }),
    j2: HEAVY_WORLD.j2, soi: Infinity, parent: null, orbit: null, color: '#8FA37A',
  },
  ...strangeBodies(),
  // Act XII · Other Suns (otherSunsBodies.ts): Cinder, a red dwarf, and its 5:3 chain; Widdershins, alone.
  cinder: {
    id: 'cinder', name: CINDER.name, mu: CINDER.mu, radius: CINDER.radius, rotationRate: (2 * Math.PI) / (83 * 86_400),
    atmosphere: null, j2: 0, soi: Infinity, parent: null, orbit: null, color: '#F0643C', star: true,
  },
  flint: rockBody('flint', FLINT_WORLD, FLINT_ORBIT, '#9C8F80'),
  ember: rockBody('ember', EMBER_WORLD, EMBER_ORBIT, '#C2703D'),
  ash: rockBody('ash', ASH_WORLD, ASH_ORBIT, '#8E9AA6'),
  widdershins: {
    id: 'widdershins', name: WIDDERSHINS.name, mu: WIDDERSHINS.mu, radius: WIDDERSHINS.radius, rotationRate: WIDDERSHINS.rotationRate,
    atmosphere: exponentialAtmosphere({
      rho0: WIDDERSHINS.atmosphere!.rho0, p0: 101_325, scaleHeight: WIDDERSHINS.atmosphere!.scaleHeight, top: WIDDERSHINS.atmosphere!.top,
      temperature: 288.15, gamma: 1.4, gasConstant: 287.05,
    }),
    j2: 0, soi: Infinity, parent: null, orbit: null, color: '#7FA6B8',
  },
  // 46 Binary Hop (binaryHop.ts): star A of Tandem, the centre the flight works about (its companion B is in the n-body field).
  tandem: {
    id: 'tandem', name: TANDEM_A.name, mu: TANDEM_A.mu, radius: TANDEM_A.radius, rotationRate: (2 * Math.PI) / (30 * 86_400),
    atmosphere: null, j2: 0, soi: Infinity, parent: null, orbit: null, color: '#F5A524', star: true,
  },
}

/** A bare, tidally locked rock on a circular orbit about Cinder, in its star's plane (Act XII). */
function rockBody(id: BodyId, w: WorldBody, o: PlanetOrbitData, color: string): Body {
  return {
    id, name: w.name, mu: w.mu, radius: w.radius, rotationRate: w.rotationRate, atmosphere: null, j2: 0,
    soi: laplaceSoi(o.a, w.mu, CINDER.mu), parent: 'cinder', color,
    orbit: { a: o.a, e: 0, inc: 0, raan: 0, argp: 0, meanAnomaly: o.meanAnomaly, n: (2 * Math.PI) / o.periodS },
  }
}

export const EARTH = BODIES.earth

/**
 * Act XI's bodies from their data (sim/strangeWorlds.ts). Soup's air reads its
 * pressure against Earth's sea level (3 bar: 2.96), not its own surface, so an
 * engine's Isp falls below its sea-level value there, as it would; other air
 * keeps p/p₀. No J₂ (Spinner's flattening is dropped, see there). Spheres of
 * influence: alone, Infinity; Tether, its Hill radius (4,912 km: the level is
 * about it; Laplace's a (m/M)^⅖ would be 3,340 km). Tether is never patched.
 */
function strangeBodies(): Record<StrangeBodyId, Body> {
  const out = {} as Record<StrangeBodyId, Body>
  for (const w of Object.values(STRANGE_WORLDS)) {
    const air = w.air ? exponentialAtmosphere(w.air) : null
    const p0 = w.air?.p0 ?? 0
    const atmosphere = air && p0 > 101_325 ? { ...air, pressureRatio: (alt: number) => (p0 / 101_325) * air.pressureRatio(alt) } : air
    const parent = w.parent
    out[w.id] = {
      id: w.id, name: w.name, mu: w.mu, radius: w.radius, rotationRate: w.rotationRate, atmosphere, j2: 0,
      soi: parent ? hillRadius(w.orbitA, w.mu, MU_JUPITER) : Infinity, parent, orbit: parent ? tetherOrbit() : null, color: w.color,
    }
  }
  return out
}

export function getBody(id: BodyId): Body {
  return BODIES[id]
}

/** Surface gravity μ/R², m/s². */
export function surfaceGravity(b: Body): number {
  return b.mu / (b.radius * b.radius)
}

/** Top of the body's air, m (0 when it has none). */
export function airTop(b: Body): number {
  return b.atmosphere ? b.atmosphere.top : 0
}

/** Laplace's sphere of influence r = a (μ/μ_parent)^(2/5), m. */
export function laplaceSoi(a: number, mu: number, muParent: number): number {
  return a * Math.pow(mu / muParent, 0.4)
}

/** Seconds past J2000 (2000-01-01 12:00) of a UTC date-time (TT − UTC, about a minute, dropped). */
export function epochSeconds(iso: string): number {
  return (Date.parse(iso) - Date.UTC(2000, 0, 1, 12, 0, 0)) / 1000
}

/** The UTC date of an epoch (s past J2000), YYYY-MM-DD. */
export function epochDate(t: number): string {
  return new Date(Date.UTC(2000, 0, 1, 12, 0, 0) + t * 1000).toISOString().slice(0, 10)
}

// ---------------------------------------------------------------------------
// Ephemerides
// ---------------------------------------------------------------------------

/** Obliquity of the ecliptic at J2000, rad. */
export const OBLIQUITY = 23.43928 * DEG
const COS_EPS = Math.cos(OBLIQUITY)
const SIN_EPS = Math.sin(OBLIQUITY)

/** Ecliptic J2000 → the game frame (equatorial J2000): a turn about x by the obliquity. */
export function eclipticToGame(v: Readonly<Vec3>, out: Vec3): Vec3 {
  const y = v[1], z = v[2]
  out[0] = v[0]
  out[1] = COS_EPS * y - SIN_EPS * z
  out[2] = SIN_EPS * y + COS_EPS * z
  return out
}

/** The game frame → ecliptic J2000. */
export function gameToEcliptic(v: Readonly<Vec3>, out: Vec3): Vec3 {
  const y = v[1], z = v[2]
  out[0] = v[0]
  out[1] = COS_EPS * y + SIN_EPS * z
  out[2] = -SIN_EPS * y + COS_EPS * z
  return out
}

/** Unit normal of the ecliptic in the game frame (the plane the planets roughly share). */
export const ECLIPTIC_NORMAL: Vec3 = [0, -SIN_EPS, COS_EPS]

function solveKeplerE(M: number, e: number): number {
  let E = e < 0.8 ? M : Math.PI
  for (let i = 0; i < 50; i++) {
    const d = (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E))
    E -= d
    if (Math.abs(d) < 1e-14) break
  }
  return E
}

const tmpR: Vec3 = [0, 0, 0]
const tmpV: Vec3 = [0, 0, 0]

/**
 * State of a body relative to its parent at time t (s past J2000), game
 * frame, m and m/s. The Sun (no parent) is at the origin.
 */
export function bodyStateRelParent(id: BodyId, t: number, rOut: Vec3, vOut: Vec3): void {
  const b = BODIES[id]
  const o = b.orbit
  if (!o || !b.parent) {
    rOut[0] = rOut[1] = rOut[2] = 0
    vOut[0] = vOut[1] = vOut[2] = 0
    return
  }
  const T = t / CENTURY
  const r8 = o.rates
  const a = o.a + (r8?.a ?? 0) * T
  const e = o.e + (r8?.e ?? 0) * T
  const inc = o.inc + (r8?.inc ?? 0) * T
  const raan = o.raan + (r8?.raan ?? 0) * T
  const argp = o.argp + (r8?.argp ?? 0) * T
  const mu = BODIES[b.parent].mu + b.mu
  const n = o.n ?? Math.sqrt(mu / (a * a * a))
  const M = (((o.meanAnomaly + n * t) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
  const E = solveKeplerE(M, e)
  const cE = Math.cos(E), sE = Math.sin(E)
  const sq = Math.sqrt(1 - e * e)
  // Perifocal position and velocity.
  const x = a * (cE - e), y = a * sq * sE
  const rr = a * (1 - e * cE)
  const k = Math.sqrt(mu * a) / rr
  const vx = -k * sE, vy = k * sq * cE
  const cO = Math.cos(raan), sO = Math.sin(raan), cw = Math.cos(argp), sw = Math.sin(argp), ci = Math.cos(inc), si = Math.sin(inc)
  const P: Vec3 = [cO * cw - sO * sw * ci, sO * cw + cO * sw * ci, sw * si]
  const Q: Vec3 = [-cO * sw - sO * cw * ci, -sO * sw + cO * cw * ci, cw * si]
  for (let i = 0; i < 3; i++) {
    tmpR[i] = x * P[i]! + y * Q[i]!
    tmpV[i] = vx * P[i]! + vy * Q[i]!
  }
  eclipticToGame(tmpR, rOut)
  eclipticToGame(tmpV, vOut)
}

/** The chain from the Sun down to a body, Sun first. */
function chain(id: BodyId): BodyId[] {
  const out: BodyId[] = []
  for (let b: BodyId | null = id; b; b = BODIES[b].parent) out.unshift(b)
  return out
}

/** Heliocentric state of a body at time t, game frame. */
export function heliocentricState(id: BodyId, t: number, rOut: Vec3, vOut: Vec3): void {
  rOut[0] = rOut[1] = rOut[2] = 0
  vOut[0] = vOut[1] = vOut[2] = 0
  const r: Vec3 = [0, 0, 0], v: Vec3 = [0, 0, 0]
  for (const b of chain(id)) {
    bodyStateRelParent(b, t, r, v)
    for (let i = 0; i < 3; i++) {
      rOut[i] = rOut[i]! + r[i]!
      vOut[i] = vOut[i]! + v[i]!
    }
  }
}

/**
 * State of body `id` relative to body `frame` at time t (s past J2000), game
 * frame: where `id` is as seen from the centre of `frame`.
 */
export function bodyState(id: BodyId, frame: BodyId, t: number, rOut: Vec3 = [0, 0, 0], vOut: Vec3 = [0, 0, 0]): { r: Vec3; v: Vec3 } {
  if (id === frame) {
    rOut[0] = rOut[1] = rOut[2] = 0
    vOut[0] = vOut[1] = vOut[2] = 0
    return { r: rOut, v: vOut }
  }
  // Parent and child (the common cases): one ephemeris.
  if (BODIES[id].parent === frame) {
    bodyStateRelParent(id, t, rOut, vOut)
    return { r: rOut, v: vOut }
  }
  if (BODIES[frame].parent === id) {
    bodyStateRelParent(frame, t, rOut, vOut)
    for (let i = 0; i < 3; i++) {
      rOut[i] = -rOut[i]!
      vOut[i] = -vOut[i]!
    }
    return { r: rOut, v: vOut }
  }
  const ra: Vec3 = [0, 0, 0], va: Vec3 = [0, 0, 0], rb: Vec3 = [0, 0, 0], vb: Vec3 = [0, 0, 0]
  heliocentricState(id, t, ra, va)
  heliocentricState(frame, t, rb, vb)
  for (let i = 0; i < 3; i++) {
    rOut[i] = ra[i]! - rb[i]!
    vOut[i] = va[i]! - vb[i]!
  }
  return { r: rOut, v: vOut }
}

/** The star at the root of a body's chain (null: the chain ends at a body that is no star, as Gravis's does). */
export function systemStar(id: BodyId): BodyId | null {
  let b: BodyId = id
  while (BODIES[b].parent) b = BODIES[b].parent!
  return BODIES[b].star ? b : null
}

/** Bodies that orbit `id` directly. */
export function childrenOf(id: BodyId): BodyId[] {
  return (Object.keys(BODIES) as BodyId[]).filter((k) => BODIES[k].parent === id)
}

/** Orbital period of a body about its parent, s (Infinity for the Sun). */
export function orbitalPeriod(id: BodyId): number {
  const b = BODIES[id]
  if (!b.orbit || !b.parent) return Infinity
  const mu = BODIES[b.parent].mu + b.mu
  return (2 * Math.PI) / (b.orbit.n ?? Math.sqrt(mu / b.orbit.a ** 3))
}
