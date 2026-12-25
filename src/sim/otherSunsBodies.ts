/**
 * Act XII · Other Suns: the stars and worlds of levels 43–45, as numbers
 * (bodies.ts turns them into catalog bodies, as it does Gravis).
 *
 * Cinder is a red dwarf of the class of Proxima Centauri (M5.5V): 0.12 M☉,
 * 0.15 R☉, Teff 3,050 K, so L = (R/R☉)² (T/T☉)⁴ = 0.00175 L☉ (Stefan–
 * Boltzmann). Its two rocky planets sit in a 5:3 mean-motion resonance, as
 * TRAPPIST-1 c and d do: Flint at 5 days, Ember at 3. Each orbit radius
 * follows from Kepler's third law on μ★ + μp; each spin is locked to the
 * orbit (tides at a few hundredths of an AU lock a planet in well under a
 * billion years). Flares strip their air: both are bare rock.
 *
 * Both are Mars-sized, and that is load-bearing. Patched conics drop the
 * planet's pull at its sphere of influence, so the craft crosses it faster
 * than v∞ by the factor √(1 + X), X = 2μ/(r_SOI v∞²) = 2 q^0.6 / f²
 * (q = m/M★, f = v∞/v_orbit; the orbit size cancels). Earth → Mars has
 * X ≈ 0.1; an Earth-mass Flint about a 0.12 M☉ star would have X ≈ 0.43, and
 * no porkchop of centre-to-centre arcs would describe its flights. At
 * 0.10 M⊕ X = 0.11, as for Earth → Mars.
 *
 * Widdershins (45) spins backwards: its spin axis points along the south of
 * its orbit (obliquity 180°, a giant impact's doing), so its sun rises in the
 * west and a pad on its equator moves west at ωR. It is far from its star
 * (no tidal despinning) and flies alone in the sim, as Gravis does.
 *
 * Planet sizes: Zeng, Sasselov & Jacobsen (2016), R/R⊕ = (1.07 − 0.21 CMF)
 * (M/M⊕)^(1/3.7). Flint and Ember sit below the fit's 1 M⊕; the relation
 * gives Mars (0.107 M⊕) within 5 %, so the extrapolation is kept and flagged.
 */
import { G0, R_EARTH } from './constants'
import { G_NEWTON, M_EARTH, rockyWorld, zengRadius, type WorldBody } from './heavyWorld'

/** The Sun: GM (DE440), radius (IAU 2015 nominal), effective temperature, luminosity. */
export const GM_SUN = 1.32712440018e20
export const R_SUN = 695_700_000
export const TEFF_SUN = 5_772
export const L_SUN = 3.828e26

export interface StarData {
  id: string
  name: string
  spectral: string
  massSuns: number
  radiusSuns: number
  teffK: number
  /** GM, m³/s², and radius, m. */
  mu: number
  radius: number
  /** L/L☉ from Stefan–Boltzmann: (R/R☉)² (T/T☉)⁴. */
  luminositySuns: number
}

export function starData(o: { id: string; name: string; spectral: string; massSuns: number; radiusSuns: number; teffK: number }): StarData {
  return {
    ...o,
    mu: o.massSuns * GM_SUN,
    radius: o.radiusSuns * R_SUN,
    luminositySuns: o.radiusSuns ** 2 * (o.teffK / TEFF_SUN) ** 4,
  }
}

export const CINDER: StarData = starData({ id: 'cinder', name: 'Cinder', spectral: 'M5.5V', massSuns: 0.12, radiusSuns: 0.15, teffK: 3_050 })

/** A planet on a circular orbit of period P about a star: a from Kepler's third law on μ★ + μp. */
export interface PlanetOrbitData {
  periodS: number
  /** Orbit radius, m. */
  a: number
  /** Mean anomaly at J2000, rad (sets where the planet is on any date). */
  meanAnomaly: number
}

export function orbitFor(star: StarData, planetMu: number, periodDays: number, meanAnomalyDeg: number): PlanetOrbitData {
  const periodS = periodDays * 86_400
  const a = Math.cbrt(((star.mu + planetMu) * periodS * periodS) / (4 * Math.PI * Math.PI))
  return { periodS, a, meanAnomaly: (meanAnomalyDeg * Math.PI) / 180 }
}

/**
 * A bare rock of a given mass and core mass fraction (Zeng's radius), its
 * spin locked to an orbit of the period given: one turn per orbit.
 */
export function lockedRock(o: { id: string; name: string; massEarths: number; cmf: number; periodDays: number }): WorldBody {
  const radiusEarths = zengRadius(o.massEarths, o.cmf)
  const radius = radiusEarths * R_EARTH
  const mu = o.massEarths * M_EARTH * G_NEWTON
  const surfaceGravity = mu / (radius * radius)
  return {
    id: o.id, name: o.name, mu, radius, rotationRate: (2 * Math.PI) / (o.periodDays * 86_400), surfaceGravity, atmosphere: null, j2: 0,
    massEarths: o.massEarths, radiusEarths, densityKgM3: (o.massEarths * M_EARTH) / ((4 / 3) * Math.PI * radius ** 3), coreMassFraction: o.cmf,
    inFitRange: o.cmf >= 0 && o.cmf <= 0.4 && o.massEarths >= 1 && o.massEarths <= 8,
  }
}

export const FLINT_PERIOD_DAYS = 5
/** 5:3 with Flint: Ember laps five times while Flint laps three times. */
export const EMBER_PERIOD_DAYS = (3 * FLINT_PERIOD_DAYS) / 5

/** Flint: 0.10 M⊕, CMF 0.30 → 0.54 R⊕, g = 3.4 m/s² (Mars-sized). */
export const FLINT_WORLD: WorldBody = lockedRock({ id: 'flint', name: 'Flint', massEarths: 0.1, cmf: 0.3, periodDays: FLINT_PERIOD_DAYS })
/** Ember: 0.08 M⊕, CMF 0.40 (iron-rich, hot) → 0.50 R⊕, g = 3.2 m/s². */
export const EMBER_WORLD: WorldBody = lockedRock({ id: 'ember', name: 'Ember', massEarths: 0.08, cmf: 0.4, periodDays: EMBER_PERIOD_DAYS })
/** 5:3 outside Flint: Ash laps three times while Flint laps five times. */
export const ASH_PERIOD_DAYS = (5 * FLINT_PERIOD_DAYS) / 3
/** Ash: 0.20 M⊕, CMF 0.25 → 0.66 R⊕, g = 4.5 m/s², at about Earth's insolation. */
export const ASH_WORLD: WorldBody = lockedRock({ id: 'ash', name: 'Ash', massEarths: 0.2, cmf: 0.25, periodDays: ASH_PERIOD_DAYS })

// Mean anomalies at J2000 (both 0): the dates of the windows follow from them (act12.json).
export const FLINT_ORBIT = orbitFor(CINDER, FLINT_WORLD.mu, FLINT_PERIOD_DAYS, 0)
export const EMBER_ORBIT = orbitFor(CINDER, EMBER_WORLD.mu, EMBER_PERIOD_DAYS, 0)
export const ASH_ORBIT = orbitFor(CINDER, ASH_WORLD.mu, ASH_PERIOD_DAYS, 0)

/** g in Earth gravities, for the doc. */
export const gEarthsOf = (w: WorldBody) => w.surfaceGravity / G0

/** Planet mass in Earth masses (for the doc and the HUD). */
export const massEarthsOf = (w: WorldBody) => w.mu / G_NEWTON / M_EARTH

/**
 * 45 Backwards World: 1.0 g of Earth's make-up, a 6 h day turning backwards.
 * Its equator moves west at ωR = 1.86 km/s: a launch to the west starts with
 * that much of orbital speed, one to the east starts that much behind.
 */
export const WIDDERSHINS_DAY_HOURS = 6
export const WIDDERSHINS: WorldBody = (() => {
  const w = rockyWorld(1.0, 0.325, { id: 'widdershins', name: 'Widdershins', dayHours: WIDDERSHINS_DAY_HOURS })
  return { ...w, rotationRate: -w.rotationRate }
})()

/**
 * 46 Binary Hop: Tandem, a K dwarf with an M dwarf companion 10 AU out
 * (e = 0.2), the class of γ Cephei and HD 41004, whose planets orbit one star
 * of the pair (S-type). A is a K1V of the class of ε Eridani, B an M2V of the
 * class of Lalande 21185; luminosities from Stefan–Boltzmann. The mass ratio
 * q = 0.40 / 1.20 = 1/3 sets the stability limit about A: Holman & Wiegert's
 * fit gives 0.254 a_b, the 300-period scan stored with 12.4 0.24.
 */
export const TANDEM_A: StarData = starData({ id: 'tandem', name: 'Tandem A', spectral: 'K1V', massSuns: 0.8, radiusSuns: 0.76, teffK: 5_100 })
export const TANDEM_B: StarData = starData({ id: 'tandemB', name: 'Tandem B', spectral: 'M2V', massSuns: 0.4, radiusSuns: 0.4, teffK: 3_550 })
