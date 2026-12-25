/**
 * Orbit perturbations for Act VIII (Real Orbits): the J₂ oblateness term and
 * its secular rates, sun-synchronous and critical inclinations, Molniya
 * design numbers, a solar-activity-dependent thermosphere, drag, and an
 * averaged-element orbit-lifetime model with a drag sail and the 25-year rule.
 *
 * Units: SI (m, s, kg, rad). Frames: inertial, z along the planet's spin axis
 * (the sim's ECI). Body parameters are arguments, so any body with (μ, R, J₂)
 * works; Earth values are the defaults.
 *
 * Acceleration callbacks follow the perturbation-hook convention of the body
 * abstraction: `(r, v, t, out) => void`, and they ADD into `out` (the caller
 * zeroes it once and sums every perturbation). The plain `…Acceleration`
 * functions SET `out` and return it.
 */
import { MU, OMEGA_EARTH, R_EARTH } from './constants'
import type { RailsPropagator } from './meanElements'
import type { Vec3 } from './vec3'

/** A perturbing acceleration: adds its m/s² into out. t in s (sim time). */
export type AccelFn = (r: Readonly<Vec3>, v: Readonly<Vec3>, t: number, out: Vec3) => void

// ---------------------------------------------------------------------------
// Constants (sources in comments)
// ---------------------------------------------------------------------------

/**
 * Earth J₂ (unnormalised), from EGM2008 C̄₂₀ = −4.84165143790815e-4:
 * J₂ = −√5·C̄₂₀ = 1.0826267e-3 (Vallado, Fundamentals of Astrodynamics, 4th ed., App. D: 0.0010826267).
 */
export const J2_EARTH = 1.0826267e-3
/** Tropical year, days (Astronomical Almanac: 365.242190 d). */
export const TROPICAL_YEAR_DAYS = 365.2421897
/** Mean sidereal day, s (IERS: 86,164.0905 s). */
export const SIDEREAL_DAY = 86_164.0905
/** Julian year, s: the unit for lifetimes. */
export const YEAR = 365.25 * 86_400
/**
 * Node rate that keeps a sun-synchronous orbit's plane fixed to the Sun:
 * 2π per tropical year = 1.99106e-7 rad/s = 0.985647°/day.
 */
export const SUN_SYNC_RATE = (2 * Math.PI) / (TROPICAL_YEAR_DAYS * 86_400)
/** Critical inclination where J₂ stops the apsides (ω̇ = 0): cos²i = 1/5, i = 63.4349°. */
export const CRITICAL_INCLINATION = Math.acos(Math.sqrt(1 / 5))
export const CRITICAL_INCLINATION_RETRO = Math.PI - CRITICAL_INCLINATION

// ---------------------------------------------------------------------------
// J₂
// ---------------------------------------------------------------------------

/**
 * J₂ acceleration (Vallado eq. 8-30):
 * a = −(3/2) J₂ μ R² / r⁵ · [x(1 − 5z²/r²), y(1 − 5z²/r²), z(3 − 5z²/r²)].
 * Sets out.
 */
export function j2Acceleration(r: Readonly<Vec3>, mu: number, R: number, J2: number, out: Vec3): Vec3 {
  const x = r[0], y = r[1], z = r[2]
  const r2 = x * x + y * y + z * z
  const rr = Math.sqrt(r2)
  const k = (-1.5 * J2 * mu * R * R) / (r2 * r2 * rr)
  const z2 = (5 * z * z) / r2
  out[0] = k * x * (1 - z2)
  out[1] = k * y * (1 - z2)
  out[2] = k * z * (3 - z2)
  return out
}

/** J₂ as a perturbation hook (adds into out). Earth defaults. */
export function j2Perturbation(mu = MU, R = R_EARTH, J2 = J2_EARTH): AccelFn {
  const a: Vec3 = [0, 0, 0]
  return (r, _v, _t, out) => {
    j2Acceleration(r, mu, R, J2, a)
    out[0] += a[0]
    out[1] += a[1]
    out[2] += a[2]
  }
}

/** J₂ potential energy per unit mass, J/kg: −(μ/r)(−J₂ (R/r)² P₂(z/r)) (for energy checks). */
export function j2Potential(r: Readonly<Vec3>, mu: number, R: number, J2: number): number {
  const rr = Math.hypot(r[0], r[1], r[2])
  const s = r[2] / rr
  return ((mu * J2 * R * R) / (rr * rr * rr)) * 0.5 * (3 * s * s - 1)
}

export interface SecularRates {
  /** dΩ/dt, dω/dt, dM/dt (mean motion included), rad/s. */
  raanDot: number
  argpDot: number
  meanAnomalyDot: number
  /** Unperturbed mean motion n = √(μ/a³), rad/s. */
  n: number
}

/**
 * First-order secular J₂ rates of the mean elements (Vallado eqs. 9-41):
 * Ω̇ = −(3/2) n J₂ (R/p)² cos i
 * ω̇ = (3/4) n J₂ (R/p)² (5cos²i − 1)
 * Ṁ = n + (3/4) n J₂ (R/p)² √(1−e²) (3cos²i − 1)
 * These are the rates to warp on rails with (propagate Ω, ω, M linearly).
 */
export function j2SecularRates(a: number, e: number, inc: number, mu = MU, R = R_EARTH, J2 = J2_EARTH): SecularRates {
  const n = Math.sqrt(mu / (a * a * a))
  const p = a * (1 - e * e)
  const k = n * J2 * (R / p) * (R / p)
  const c = Math.cos(inc)
  return {
    raanDot: -1.5 * k * c,
    argpDot: 0.75 * k * (5 * c * c - 1),
    meanAnomalyDot: n + 0.75 * k * Math.sqrt(1 - e * e) * (3 * c * c - 1),
    n,
  }
}

/**
 * Inclination (rad) whose J₂ node rate equals `rate` (default: sun-synchronous,
 * +0.9856°/day). NaN when |cos i| would exceed 1 (orbit too high: above about
 * 5,970 km altitude for Earth, circular).
 */
export function sunSyncInclination(a: number, e = 0, mu = MU, R = R_EARTH, J2 = J2_EARTH, rate = SUN_SYNC_RATE): number {
  const n = Math.sqrt(mu / (a * a * a))
  const p = a * (1 - e * e)
  const c = -rate / (1.5 * n * J2 * (R / p) * (R / p))
  return Math.abs(c) <= 1 ? Math.acos(c) : NaN
}

export interface MeanElements {
  a: number
  e: number
  inc: number
  raan: number
  argp: number
  /** Mean anomaly, rad. */
  M: number
}

/**
 * Rails warp under J₂: advance the mean elements by dt with the secular rates
 * (a, e, i fixed; Ω, ω, M linear in time; angles wrapped to [0, 2π)). Exact for
 * the averaged first-order J₂ problem; the short-period terms (≈ 10 km in LEO) are
 * left out, as rails warp already leaves out everything but the mean motion.
 */
export function advanceMeanElementsJ2(el: Readonly<MeanElements>, dt: number, mu = MU, R = R_EARTH, J2 = J2_EARTH, out: MeanElements = { ...el }): MeanElements {
  const r = j2SecularRates(el.a, el.e, el.inc, mu, R, J2)
  const TWO_PI = 2 * Math.PI
  const wrap = (x: number) => ((x % TWO_PI) + TWO_PI) % TWO_PI
  out.a = el.a
  out.e = el.e
  out.inc = el.inc
  out.raan = wrap(el.raan + r.raanDot * dt)
  out.argp = wrap(el.argp + r.argpDot * dt)
  out.M = wrap(el.M + r.meanAnomalyDot * dt)
  return out
}

export interface MolniyaDesign {
  /** Semi-major axis, m, from the period. */
  a: number
  e: number
  rp: number
  ra: number
  perigeeAlt: number
  apogeeAlt: number
  inc: number
  /** ω for apogee over the northern hemisphere's highest latitude: 270°. */
  argp: number
  period: number
  /** J₂ secular rates at this design, rad/s. */
  rates: SecularRates
}

/**
 * A Molniya orbit: period half a sidereal day (two revolutions per day, so the
 * ground track repeats daily), the given perigee altitude, the critical
 * inclination (ω frozen at 270°, apogee held over the north).
 */
export function molniyaDesign(perigeeAlt: number, inc = CRITICAL_INCLINATION, mu = MU, R = R_EARTH, J2 = J2_EARTH): MolniyaDesign {
  const period = SIDEREAL_DAY / 2
  const a = Math.cbrt((mu * period * period) / (4 * Math.PI * Math.PI))
  const rp = R + perigeeAlt
  const e = 1 - rp / a
  const ra = a * (1 + e)
  return {
    a, e, rp, ra, perigeeAlt, apogeeAlt: ra - R, inc, argp: (3 * Math.PI) / 2, period,
    rates: j2SecularRates(a, e, inc, mu, R, J2),
  }
}

// ---------------------------------------------------------------------------
// Thermosphere with solar activity
// ---------------------------------------------------------------------------

export interface SolarActivity {
  /** 10.7 cm solar radio flux (81-day mean), sfu (10⁻²² W m⁻² Hz⁻¹). */
  f107: number
  /** Daily planetary geomagnetic index Ap. */
  ap: number
}

/**
 * Representative activity levels. Smoothed F10.7 at the solar-cycle minima of
 * cycles 23–25 was ≈ 68–72 sfu; the smoothed maxima of cycles 23 and 25 were
 * ≈ 180–200 sfu (NOAA SWPC observed solar-cycle series). Ap: quiet ≈ 4, active ≈ 15.
 */
export const SOLAR_MIN: SolarActivity = { f107: 70, ap: 4 }
export const SOLAR_MEAN: SolarActivity = { f107: 135, ap: 9 }
export const SOLAR_MAX: SolarActivity = { f107: 200, ap: 15 }

/**
 * Exponential atmosphere table (Vallado, Fundamentals of Astrodynamics and
 * Applications, Table 8-4, after CIRA-72; reproduced e.g. in arXiv:1610.02156):
 * base altitude (km), nominal density (kg/m³), scale height (km). It is a
 * moderate-activity mean.
 */
const VALLADO: readonly (readonly [number, number, number])[] = [
  [0, 1.225, 7.249], [25, 3.899e-2, 6.349], [30, 1.774e-2, 6.682], [40, 3.972e-3, 7.554],
  [50, 1.057e-3, 8.382], [60, 3.206e-4, 7.714], [70, 8.770e-5, 6.549], [80, 1.905e-5, 5.799],
  [90, 3.396e-6, 5.382], [100, 5.297e-7, 5.877], [110, 9.661e-8, 7.263], [120, 2.438e-8, 9.473],
  [130, 8.484e-9, 12.636], [140, 3.845e-9, 16.149], [150, 2.070e-9, 22.523], [180, 5.464e-10, 29.740],
  [200, 2.789e-10, 37.105], [250, 7.248e-11, 45.546], [300, 2.418e-11, 53.628], [350, 9.518e-12, 53.298],
  [400, 3.725e-12, 58.515], [450, 1.585e-12, 60.828], [500, 6.967e-13, 63.822], [600, 1.454e-13, 71.835],
  [700, 3.614e-14, 88.667], [800, 1.170e-14, 124.64], [900, 5.245e-15, 181.05], [1000, 3.019e-15, 268.0],
]

/** Mean exponential-table density, kg/m³, at altitude h (m). */
export function exponentialDensity(h: number): number {
  const km = Math.max(0, h / 1000)
  let i = VALLADO.length - 1
  while (i > 0 && km < VALLADO[i]![0]) i--
  const [h0, rho0, H] = VALLADO[i]!
  return rho0 * Math.exp(-(km - h0) / H)
}

/**
 * Exospheric temperature, K, from the IPS Radio and Space Services model
 * ("Satellite Orbital Decay Calculations", Australian Bureau of Meteorology
 * SWS educational note): T = 900 + 2.5 (F10.7 − 70) + 1.5 Ap.
 */
export function exosphericTemperature(s: SolarActivity): number {
  return 900 + 2.5 * (s.f107 - 70) + 1.5 * s.ap
}

/**
 * The IPS model's own density, kg/m³ (valid 180–500 km): scale height
 * H = T/m km with effective mass m = 27 − 0.012 (h − 200), h in km, and
 * ρ = 6×10⁻¹⁰ exp(−(h − 175)/H). Kept as the independent reference.
 */
export function ipsDensity(h: number, s: SolarActivity): number {
  const km = h / 1000
  const m = 27 - 0.012 * (km - 200)
  const H = exosphericTemperature(s) / m
  return 6e-10 * Math.exp(-(km - 175) / H)
}

/** Anchor altitude of the solar scaling, m (the IPS model's 175 km reference). */
const ANCHOR = 175_000
/**
 * Exospheric temperature the mean table stands for, K: the least-squares fit of
 * ln ρ (this model against the IPS model) over 200–500 km, F10.7 70–250,
 * Ap 9 (perturbations.test.ts repeats the fit).
 */
export const T_REF_TABLE = 1_085

/**
 * Thermosphere density, kg/m³, at altitude h (m) for a solar activity.
 *
 * Below 175 km: the mean table (the lower thermosphere barely follows the Sun).
 * Above: the table's log-density drop from the 175 km anchor, stretched by the
 * exospheric temperature, since scale height H ∝ T (diffusive equilibrium):
 *   ln(ρ/ρ₁₇₅) = (T_ref / T∞) · ln(ρ_table/ρ₁₇₅).
 * That is exactly the structure of the IPS model (H = T/m) carried to 1,000 km
 * and beyond on the table's shape. Continuous in h and in F10.7.
 */
export function thermosphereDensity(h: number, s: SolarActivity = SOLAR_MEAN): number {
  const base = exponentialDensity(h)
  if (h <= ANCHOR) return base
  const anchor = exponentialDensity(ANCHOR)
  const k = T_REF_TABLE / exosphericTemperature(s)
  return anchor * Math.pow(base / anchor, k)
}

/** Ballistic coefficient B = C_d·A/m, m²/kg (the drag acceleration is ½ρv²B). */
export function ballisticCoefficient(mass: number, area: number, cd = CD_SATELLITE): number {
  return (cd * area) / mass
}

/** Free-molecular drag coefficient of a satellite or flat sail: 2.2 (the customary value; Vallado §8.6.2). */
export const CD_SATELLITE = 2.2

/** The Act VIII drag sail (campaign plan): 10 m², 20 kg. */
export const DRAG_SAIL = { area: 10, mass: 20 } as const

export interface DragOptions {
  /** C_d·A/m, m²/kg. */
  ballistic: number
  /** Solar activity (constant), or a function of sim time t (s). */
  solar?: SolarActivity | ((t: number) => SolarActivity)
  /** Atmosphere co-rotation rate about +z, rad/s (default Earth's). */
  omega?: number
  /** Body radius for altitude, m (spherical). */
  radius?: number
  /** Density model, kg/m³ (default thermosphereDensity). */
  density?: (h: number, s: SolarActivity) => number
}

/**
 * Drag acceleration a = −½ ρ B |v_rel| v_rel, v_rel = v − ω×r (the air turns
 * with the planet). Sets out.
 */
export function dragAcceleration(
  r: Readonly<Vec3>, v: Readonly<Vec3>, rho: number, ballistic: number, omega: number, out: Vec3,
): Vec3 {
  const vx = v[0] + omega * r[1]
  const vy = v[1] - omega * r[0]
  const vz = v[2]
  const vr = Math.sqrt(vx * vx + vy * vy + vz * vz)
  const k = -0.5 * rho * ballistic * vr
  out[0] = k * vx
  out[1] = k * vy
  out[2] = k * vz
  return out
}

/** Drag as a perturbation hook (adds into out). */
export function dragPerturbation(opts: DragOptions): AccelFn {
  const omega = opts.omega ?? OMEGA_EARTH
  const radius = opts.radius ?? R_EARTH
  const dens = opts.density ?? thermosphereDensity
  const solar = opts.solar ?? SOLAR_MEAN
  const a: Vec3 = [0, 0, 0]
  return (r, v, t, out) => {
    const h = Math.hypot(r[0], r[1], r[2]) - radius
    const s = typeof solar === 'function' ? solar(t) : solar
    dragAcceleration(r, v, dens(h, s), opts.ballistic, omega, a)
    out[0] += a[0]
    out[1] += a[1]
    out[2] += a[2]
  }
}

/** Sum of several hooks into one (still adds into out). */
export function combinePerturbations(...fns: AccelFn[]): AccelFn {
  return (r, v, t, out) => {
    for (const f of fns) f(r, v, t, out)
  }
}

// ---------------------------------------------------------------------------
// Solar cycle and orbit lifetime (averaged elements)
// ---------------------------------------------------------------------------

/** Mean length of the Schwabe solar cycle, years (≈ 11.0 yr over cycles 1–24). */
export const SOLAR_CYCLE_YEARS = 11

/**
 * A sinusoidal solar cycle between two activity levels. phase 0 starts at
 * solar minimum; 0.5 starts at maximum. Time in s.
 */
export function solarCycle(min: SolarActivity = SOLAR_MIN, max: SolarActivity = SOLAR_MAX, phase = 0): (t: number) => SolarActivity {
  const out: SolarActivity = { f107: min.f107, ap: min.ap }
  return (t) => {
    const x = 0.5 * (1 - Math.cos(2 * Math.PI * (t / (SOLAR_CYCLE_YEARS * YEAR) + phase)))
    out.f107 = min.f107 + (max.f107 - min.f107) * x
    out.ap = min.ap + (max.ap - min.ap) * x
    return out
  }
}

export interface DecayRates {
  /** ⟨da/dt⟩, m/s, and ⟨de/dt⟩, 1/s. */
  aDot: number
  eDot: number
}

/**
 * Orbit-averaged drag rates of a and e (Gauss's equations for a tangential
 * force −½ρBv², averaged over the mean anomaly by the trapezoidal rule in E,
 * which converges geometrically for periodic integrands):
 *   ⟨ȧ⟩ = −(1/2π)∮ (a²/μ) ρ B v³ dM,   ⟨ė⟩ = −(1/2π)∮ ρ B v (e + cos ν) dM,
 * dM = (1 − e cos E) dE. Atmospheric rotation enters through King-Hele's factor
 * F = (1 − r ω cos i / v)² on the drag at each point.
 */
export function decayRates(
  a: number, e: number, inc: number, ballistic: number, s: SolarActivity,
  opts: { mu?: number; radius?: number; omega?: number; density?: (h: number, s: SolarActivity) => number } = {},
): DecayRates {
  const mu = opts.mu ?? MU
  const R = opts.radius ?? R_EARTH
  const omega = opts.omega ?? OMEGA_EARTH
  const dens = opts.density ?? thermosphereDensity
  const ci = Math.cos(inc)
  // Enough points to resolve the perigee density peak (width in E ~ √(2H/(ae)), H ~ 50 km).
  const N = e < 1e-4 ? 8 : Math.min(720, Math.max(16, Math.ceil(24 * Math.sqrt((a * e) / 50_000))))
  let sa = 0, se = 0
  for (let k = 0; k < N; k++) {
    const E = (2 * Math.PI * k) / N
    const cE = Math.cos(E)
    const w = 1 - e * cE
    const r = a * w
    const v = Math.sqrt(mu * (2 / r - 1 / a))
    const rho = dens(r - R, s)
    if (rho === 0) continue
    const f = 1 - (r * omega * ci) / v
    const drag = rho * ballistic * f * f
    const cosNu = (cE - e) / w
    sa += drag * v * v * v * w
    se += drag * v * (e + cosNu) * w
  }
  return { aDot: -((a * a) / mu) * (sa / N), eDot: -(se / N) }
}

export interface LifetimeOptions {
  inc?: number
  mu?: number
  radius?: number
  omega?: number
  density?: (h: number, s: SolarActivity) => number
  /** Stop when perigee falls below this altitude, m (default 120 km: the last orbit). */
  reentryAlt?: number
  /** Give up after this many years (lifetime reported as Infinity). Default 300. */
  maxYears?: number
  /** Record (t, perigee alt, apogee alt) every this many years for plotting. */
  sampleYears?: number
}

export interface LifetimeResult {
  /** Years until perigee reaches reentryAlt; Infinity if beyond maxYears. */
  years: number
  steps: number
  /** Samples [tYears, perigeeAlt m, apogeeAlt m]. */
  samples: [number, number, number][]
}

/**
 * Orbit lifetime from averaged elements: Heun (RK2) on ⟨ȧ⟩, ⟨ė⟩ with a step that
 * lets perigee fall at most 1/10 of the local density scale height (capped at 30
 * days). A century runs in milliseconds. `solar` may be constant or a cycle.
 */
export function orbitLifetime(
  perigeeAlt: number, apogeeAlt: number, ballistic: number,
  solar: SolarActivity | ((t: number) => SolarActivity),
  opts: LifetimeOptions = {},
): LifetimeResult {
  const R = opts.radius ?? R_EARTH
  const inc = opts.inc ?? 0
  const reentry = opts.reentryAlt ?? 120_000
  const maxT = (opts.maxYears ?? 300) * YEAR
  const dens = opts.density ?? thermosphereDensity
  const sampleDt = (opts.sampleYears ?? 0) * YEAR
  const sOf = typeof solar === 'function' ? solar : () => solar
  const rates = (t: number, a: number, e: number) =>
    decayRates(a, e, inc, ballistic, sOf(t), { mu: opts.mu, radius: R, omega: opts.omega, density: dens })

  let rp = R + perigeeAlt, ra = R + apogeeAlt
  let a = (rp + ra) / 2
  let e = (ra - rp) / (ra + rp)
  let t = 0
  let steps = 0
  const samples: [number, number, number][] = []
  let nextSample = 0
  while (rp - R > reentry) {
    if (sampleDt > 0 && t >= nextSample) {
      samples.push([t / YEAR, rp - R, ra - R])
      nextSample += sampleDt
    }
    if (t >= maxT) return { years: Infinity, steps, samples }
    const s = sOf(t)
    const hp = rp - R
    const H = Math.max(1_000, -50 / Math.log(dens(hp + 50, s) / dens(hp, s))) // local scale height, m
    const k1 = rates(t, a, e)
    // Perigee rate: rp = a(1 − e) ⇒ ṙp = ȧ(1 − e) − a ė.
    const rpDot = k1.aDot * (1 - e) - a * k1.eDot
    let dt = Math.min(30 * 86_400, (0.1 * H) / Math.max(1e-30, -rpDot))
    dt = Math.max(dt, 10)
    const a1 = a + k1.aDot * dt
    const e1 = Math.max(0, e + k1.eDot * dt)
    if (a1 * (1 - e1) - R <= reentry) {
      // Last step: interpolate the crossing.
      const f = (rp - R - reentry) / Math.max(1e-9, rp - a1 * (1 - e1))
      return { years: (t + f * dt) / YEAR, steps: steps + 1, samples }
    }
    const k2 = rates(t + dt, a1, e1)
    a += 0.5 * (k1.aDot + k2.aDot) * dt
    e = Math.max(0, e + 0.5 * (k1.eDot + k2.eDot) * dt)
    t += dt
    rp = a * (1 - e)
    ra = a * (1 + e)
    steps++
  }
  return { years: t / YEAR, steps, samples }
}

/** The 25-year rule (IADC Space Debris Mitigation Guidelines §5.3.2): LEO objects must re-enter within 25 years. */
export const DEORBIT_RULE_YEARS = 25

/**
 * Highest circular altitude (m) from which a ballistic coefficient re-enters
 * within `years` under the given solar activity (bisection on altitude).
 */
export function maxAltitudeForLifetime(
  ballistic: number, solar: SolarActivity | ((t: number) => SolarActivity), years = DEORBIT_RULE_YEARS,
  opts: LifetimeOptions = {}, lo = 200_000, hi = 1_200_000,
): number {
  for (let i = 0; i < 40 && hi - lo > 100; i++) {
    const mid = 0.5 * (lo + hi)
    const life = orbitLifetime(mid, mid, ballistic, solar, { ...opts, maxYears: years * 1.01 }).years
    if (life <= years) lo = mid
    else hi = mid
  }
  return 0.5 * (lo + hi)
}

// ── Simulation hook (Act VI) ─────────────────────────────────────────────
// A later act pushes a Perturbation onto `sim.perturbations`; Simulation.deriv
// adds each one's acceleration at every RK4 stage. Rails rule: rails (high
// warp) run only while every active perturbation is `railsSafe` (negligible
// over a coast); any other keeps the sim stepped (20× warp at most). An act
// whose perturbation matters over long coasts (J₂ node drift over days) adds
// its own secular drift on rails (advanceMeanElementsJ2) rather than marking
// it railsSafe (see docs/bodies.md).

/** Same signature as AccelFn: r, v relative to the current central body, t sim time (s). */
export type PerturbationFn = AccelFn

export interface Perturbation {
  id: string
  accel: PerturbationFn
  /** Negligible on rails: high warp may run while it is active (and ignores it). Default false. */
  railsSafe?: boolean
  /**
   * Act VIII: rails that carry this perturbation (J₂ mean elements, averaged drag decay). With
   * them, rails run while it is active and move the state by them instead of Kepler's equation.
   */
  rails?: RailsPropagator
}

/** A constant acceleration (tests, a crude thrust model). */
export function constantAcceleration(id: string, a: Readonly<Vec3>, railsSafe = false): Perturbation {
  return {
    id,
    railsSafe,
    accel: (_r, _v, _t, out) => {
      out[0] = a[0]
      out[1] = a[1]
      out[2] = a[2]
    },
  }
}
