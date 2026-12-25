/**
 * Propellant feed on full-fluid levels (`fluid: 'full'`): does the liquid
 * cover the tank outlet, and how much thrust is left when it does not?
 * Pure functions, allocation-free (the sim calls them once per step).
 *
 * The tank is an upright circular cylinder of radius R with its outlet at the
 * centre of a flat bottom. The sim carries the first lateral slosh mode as a
 * pendulum (Abramson, NASA SP-106): its length is L = R / (ξ₁ tanh(ξ₁ h / R)),
 * ξ₁ = 1.841, and in that model the free surface stays square to the
 * pendulum, so the surface slope is d / L for a pendulum displaced d sideways
 * (exact for a steady side load: d / L = a_side / a_axial).
 *
 * A level liquid of height h tilted about the tank axis keeps depth h over
 * the centre while the surface rise at the wall, η = R · slope, is below h.
 * Past that the surface meets the bottom on the low side and the liquid is a
 * cylindrical wedge (an ungula); its volume fixes where the dry patch ends and
 * so the depth left over the outlet.
 *
 * Gas reaches the pump once the depth over the outlet falls below the
 * outlet's critical submergence (vortex and drain dip). The liquid that a
 * level tank still holds at that point is unusable; this model sets the
 * unusable residual at twice that column, a few tenths of a percent of the
 * tank, and never burns it.
 */

/** First zero of J₁′: the first antisymmetric slosh mode of an upright circular cylinder. */
export const XI1 = 1.841

/** Unusable residual of each liquid tank (Stage 1, Stage 2), share of its capacity. */
export const RESIDUAL_FRACTION = 0.004

/** The outlet's critical submergence as a share of the residual column (sump, lines and margin hold the rest). */
export const CRITICAL_SHARE = 0.5

/**
 * Damping ratio of the first slosh mode. A smooth-walled tank damps only by
 * its wall boundary layer, ζ of a few thousandths; ring baffles raise it to
 * a few hundredths (Abramson, SP-106, ch. 4).
 */
export const SLOSH_ZETA = { bare: 0.008, baffled: 0.05 } as const

/** Below this coverage the pump has too much gas to hold its head: the engine gives nothing. */
export const STARVE_THRESHOLD = 0.3

/**
 * Steepest free-surface slope the pendulum may take on a full-fluid level (45°).
 * A shallow layer has a long pendulum, so a wall limit alone would cap its tilt
 * at a few degrees, far short of where the liquid would run under a side load.
 */
export const MAX_SURFACE_SLOPE = 1

/** Lowest column the pendulum formulas use, m (the sim's own floor). */
const H_FLOOR = 0.05

/** Length of the first-mode slosh pendulum, m, for liquid h deep in a tank of radius a. */
export function pendulumLength(h: number, a: number): number {
  const th = Math.tanh((XI1 * Math.max(h, H_FLOOR)) / a)
  return a / (XI1 * th)
}

/** First-mode slosh frequency, rad/s: ω² = (ξ₁ a_x / R) tanh(ξ₁ h / R) (0 in free fall). */
export function sloshOmega(axialAccel: number, h: number, a: number): number {
  return Math.sqrt(Math.max(0, axialAccel) / pendulumLength(h, a))
}

/** Rise of the free surface at the wall over its level, m, for a pendulum displaced dLat sideways. */
export function surfaceRise(dLat: number, h: number, a: number): number {
  const rise = (a * Math.abs(dLat)) / pendulumLength(h, a)
  return Number.isFinite(rise) ? rise : Infinity
}

/**
 * Ungula volume over η R²: the liquid under a plane of slope η / R that meets
 * the bottom at x = u R (liquid on the x > u R side). Falls from π at u = −1
 * (the plane just touches the far edge) to 0 at u = 1.
 */
function ungula(u: number): number {
  const s = Math.sqrt(Math.max(0, 1 - u * u))
  return (2 / 3) * s * s * s - u * Math.acos(u) + u * u * s
}

/** Depth of liquid over the outlet (bottom centre), m; negative: the outlet is that far inside the dry patch. */
export function outletDepth(h: number, eta: number): number {
  if (!(h > 0)) return 0
  const e = Math.abs(eta)
  if (!Number.isFinite(e)) return -Infinity
  if (e <= h) return h
  // The plane meets the bottom at x₀ = u R: π R² h = η R² ungula(u). Bisection (ungula falls with u).
  const target = (Math.PI * h) / e
  let lo = -1, hi = 1
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2
    if (ungula(mid) > target) lo = mid
    else hi = mid
  }
  return -((lo + hi) / 2) * e
}

/**
 * Share of the outlet's critical submergence that liquid covers, 0..1:
 * `fillHeight` the liquid column in the level tank (m), `sloshAmp` the rise of
 * the surface at the wall (m), `feedGap` the critical submergence (m).
 */
export function feedCoverage(fillHeight: number, sloshAmp: number, feedGap: number): number {
  const d = outletDepth(fillHeight, sloshAmp)
  if (!(feedGap > 0)) return d > 0 ? 1 : 0
  const c = d / feedGap
  return c >= 1 ? 1 : c > 0 ? c : 0
}

/** Thrust left at a coverage: 0 below STARVE_THRESHOLD, all of it when covered, smooth between. */
export function starveFactor(coverage: number): number {
  if (!(coverage > STARVE_THRESHOLD)) return 0
  if (coverage >= 1) return 1
  const x = (coverage - STARVE_THRESHOLD) / (1 - STARVE_THRESHOLD)
  return x * x * (3 - 2 * x)
}

/** Height of the unusable residual column, m, in a tank this long. */
export function residualHeight(tankLength: number): number {
  return RESIDUAL_FRACTION * tankLength
}

/** The outlet's critical submergence, m, in a tank this long. */
export function criticalSubmergence(tankLength: number): number {
  return CRITICAL_SHARE * residualHeight(tankLength)
}
