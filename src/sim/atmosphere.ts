import { ATMOSPHERE_TOP, RHO0, SCALE_HEIGHT } from './constants'

/**
 * Isothermal exponential atmosphere, cut off at ATMOSPHERE_TOP.
 * Pressure and density share the same profile, so p/p₀ = ρ/ρ₀.
 */
export function pressureRatio(altitude: number): number {
  if (altitude >= ATMOSPHERE_TOP) return 0
  return Math.exp(-Math.max(altitude, 0) / SCALE_HEIGHT)
}

/** Air density, kg/m³. */
export function density(altitude: number): number {
  return RHO0 * pressureRatio(altitude)
}

/** Dynamic pressure q = ½ ρ v², Pa. */
export function dynamicPressure(altitude: number, speedRelativeToAir: number): number {
  return 0.5 * density(altitude) * speedRelativeToAir * speedRelativeToAir
}

/**
 * Isp at a given pressure ratio: linear between sea-level and vacuum values
 * (thrust falls by p·A_e). Past sea-level pressure (Act XI · 41 Soup, 3 bar)
 * the line runs on down, and stops at zero: a nozzle that back pressure
 * overwhelms gives nothing.
 */
export function ispAt(ispSl: number, ispVac: number, pRatio: number): number {
  return Math.max(0, ispVac + (ispSl - ispVac) * pRatio)
}

/**
 * US Standard Atmosphere 1976 temperature profile, K: the lapse-rate layers
 * up to 84.85 km (geopotential), held at the mesopause value above. Used for
 * the speed of sound (Mach); density keeps the exponential model above, so
 * every earlier flight flies the same air.
 */
const US76: readonly [number, number, number][] = [
  // base geopotential altitude (m), base temperature (K), lapse rate (K/m)
  [0, 288.15, -0.0065],
  [11_000, 216.65, 0],
  [20_000, 216.65, 0.001],
  [32_000, 228.65, 0.0028],
  [47_000, 270.65, 0],
  [51_000, 270.65, -0.0028],
  [71_000, 214.65, -0.002],
  [84_852, 186.946, 0],
]
const R_GEOPOTENTIAL = 6_356_766
const GAMMA_AIR = 1.4
const R_AIR = 287.053

export function temperature(altitude: number): number {
  const z = Math.max(0, altitude)
  const h = (R_GEOPOTENTIAL * z) / (R_GEOPOTENTIAL + z)
  let i = US76.length - 1
  while (i > 0 && h < US76[i]![0]) i--
  const [h0, t0, lapse] = US76[i]!
  return t0 + lapse * (h - h0)
}

/** Speed of sound, m/s: √(γ R T). */
export function speedOfSound(altitude: number): number {
  return Math.sqrt(GAMMA_AIR * R_AIR * temperature(altitude))
}

/** Mach number of an air-relative speed at an altitude. */
export function machAt(altitude: number, speedRelativeToAir: number): number {
  return speedRelativeToAir / speedOfSound(altitude)
}
