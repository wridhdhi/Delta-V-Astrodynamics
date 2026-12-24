/**
 * Physical constants. The sim works in SI (m, s, kg); km versions are for
 * display and for tests stated in km.
 */

/** Earth gravitational parameter, m³/s². */
export const MU = 3.986004418e14
/** Earth equatorial radius, m. */
export const R_EARTH = 6_378_137
/** Standard gravity, m/s². */
export const G0 = 9.80665
/** Earth sidereal rotation rate, rad/s. */
export const OMEGA_EARTH = 7.2921159e-5

export const MU_KM = 398_600.4418
export const R_EARTH_KM = 6_378.137

/** Sea-level air density, kg/m³. */
export const RHO0 = 1.225
/** Atmosphere scale height, m. */
export const SCALE_HEIGHT = 7_200
/** No atmosphere above this altitude, m. */
export const ATMOSPHERE_TOP = 140_000

/** Fixed sim step, s. */
export const DT = 0.02

/** Kestrel Point pad latitude, degrees. */
export const PAD_LATITUDE_DEG = 28.5

/** Time warp limits. */
export const MAX_WARP_ATMOSPHERE = 2
/** In vacuum, stepped (burns, or Pe still in the air): 20 s of sim a second, ~17 RK4 steps a frame. */
export const MAX_WARP_VACUUM = 20
/**
 * Coasting above the air with every engine off: the orbit is fixed, so time
 * can run much faster (on rails, Kepler's equation per frame; a transfer of
 * days crosses in a minute or two).
 */
export const MAX_WARP_COAST = 10_000
/**
 * Coasting between bodies (patched conics, Act VI): a transfer of months on
 * rails. 1,000,000×: a day passes in under a tenth of a second.
 */
export const MAX_WARP_VOYAGE = 1_000_000
/** A low-thrust burn (an ion engine, mN of push per tonne) integrated under warp with a step sized to the orbit. */
export const MAX_WARP_LOW_THRUST = 10_000

export const DEG = Math.PI / 180
