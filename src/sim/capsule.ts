/**
 * The Wren capsule (Act IV): a blunt body that flies heat shield first,
 * trimmed by an offset centre of mass so it makes a little lift (L/D ≈ 0.3
 * hypersonic). The pilot (or the autopilot) rolls the capsule to point that
 * lift: the bank angle φ. Lift up (φ = 0) stretches the entry, lift down
 * (φ = 180°) steepens it, sideways moves the splash point cross-range.
 *
 * One force model serves the flight sim, the entry predictor (planner, HUD,
 * guidance) and the tests: drag and lift from Mach tables, parachute drag,
 * and Sutton–Graves stagnation-point heating q̇ = k √(ρ / rₙ) v³.
 */
import { density, speedOfSound } from './atmosphere'
import { ATMOSPHERE_TOP, DEG, R_EARTH } from './constants'

export const CAPSULE = {
  /** Mass with crew, parachutes and the heat shield's ablator, kg. */
  mass: 3_500,
  /** Heat shield diameter, m, and its frontal area, m². */
  diameter: 3.9,
  area: Math.PI * 1.95 * 1.95,
  /** Heat shield radius of curvature (the stagnation point's nose radius), m. */
  noseRadius: 4.7,
  /** Trim angle of attack, rad (only the drawn attitude: the tables carry its effect). */
  trimAlpha: 20 * DEG,
  /** Fastest roll of the lift vector, rad/s (reaction thrusters). */
  bankRate: 15 * DEG,
  /** Splashdown above this speed breaks the capsule, m/s (a level sets its own, lower, goal). */
  crashSpeed: 25,
} as const

/** Sutton–Graves constant for air, kg^½/m (q̇ in W/m² with ρ in kg/m³, rₙ in m, v in m/s). */
export const SUTTON_GRAVES_K = 1.7415e-4

/** Piecewise-linear table lookup, clamped at the ends. */
function lerpTable(table: readonly (readonly [number, number])[], x: number): number {
  if (x <= table[0]![0]) return table[0]![1]
  for (let i = 1; i < table.length; i++) {
    const [x1, y1] = table[i]!
    if (x <= x1) {
      const [x0, y0] = table[i - 1]!
      return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0)
    }
  }
  return table[table.length - 1]![1]
}

/**
 * Drag coefficient of the blunt capsule against Mach: about 0.8 subsonic,
 * a transonic rise to ~1.3, then near-constant hypersonic (Apollo-like).
 */
const CD_TABLE = [
  [0, 0.8],
  [0.6, 0.85],
  [0.9, 1.05],
  [1.2, 1.32],
  [2, 1.3],
  [5, 1.27],
  [10, 1.25],
] as const
/** Lift-to-drag ratio at trim: the offset CG gives ~0.3 hypersonic, nothing subsonic. */
const LD_TABLE = [
  [0, 0],
  [0.8, 0],
  [1.2, 0.12],
  [2, 0.2],
  [4, 0.28],
  [6, 0.3],
] as const

export function capsuleCd(mach: number): number {
  return lerpTable(CD_TABLE, mach)
}

export function capsuleLiftToDrag(mach: number): number {
  return lerpTable(LD_TABLE, mach)
}

/** Stagnation-point convective heat flux, W/m² (Sutton–Graves). */
export function heatFlux(rho: number, speed: number): number {
  return SUTTON_GRAVES_K * Math.sqrt(rho / CAPSULE.noseRadius) * speed * speed * speed
}

// ---------------------------------------------------------------------------
// Parachutes
// ---------------------------------------------------------------------------

export type ChuteId = 'drogue' | 'mains'

export interface ChuteSpec {
  name: string
  count: number
  /** Canopy diameter, m, and drag coefficient (on the canopy's area). */
  diameter: number
  cd: number
  /** Seconds from deploy to fully open. */
  inflateS: number
  /** Deploying (or flying) above these tears the canopy: Mach and dynamic pressure, Pa. */
  machMax: number
  qMax: number
}

export const CHUTES: Record<ChuteId, ChuteSpec> = {
  drogue: { name: 'Drogues', count: 2, diameter: 7, cd: 0.55, inflateS: 2, machMax: 1.5, qMax: 8_000 },
  mains: { name: 'Mains', count: 3, diameter: 25, cd: 0.8, inflateS: 5, machMax: 0.5, qMax: 1_800 },
}

/** Full drag area of a chute set, Cd·A, m². */
export function chuteCdA(id: ChuteId): number {
  const c = CHUTES[id]
  return (c.count * c.cd * Math.PI * c.diameter * c.diameter) / 4
}

/** Fraction of the drag area a canopy has at age s after deploy (it fills like an inflating bag). */
export function chuteInflation(id: ChuteId, age: number): number {
  const f = Math.max(0, Math.min(1, age / CHUTES[id].inflateS))
  return f * f
}

export type ChutePhase = 'stowed' | 'open' | 'torn' | 'cut'

export interface ChuteState {
  phase: ChutePhase
  /** Sim time of deployment. */
  t0: number
}

/** Can a canopy be opened at this Mach and dynamic pressure? */
export function chuteWindowOpen(id: ChuteId, mach: number, q: number): boolean {
  const c = CHUTES[id]
  return mach <= c.machMax && q <= c.qMax
}

// ---------------------------------------------------------------------------
// Force
// ---------------------------------------------------------------------------

export interface CapsuleAero {
  /** Air density, kg/m³; air-relative speed, m/s; dynamic pressure, Pa; Mach. */
  rho: number
  speed: number
  q: number
  mach: number
}

/**
 * Aerodynamic force on the capsule, N (inertial, written to `out`): drag
 * against the air-relative velocity, plus (lift true) lift L/D·D rolled by
 * the bank angle about the velocity, plus parachute drag (Cd·A extra, m²).
 * Lift direction: perpendicular to the velocity in the vertical plane, rolled
 * by φ (+ to the right of the direction of travel).
 */
export function capsuleForce(
  x: number,
  y: number,
  z: number,
  vx: number,
  vy: number,
  vz: number,
  bank: number,
  extraCdA: number,
  lift: boolean,
  rotationRate: number,
  out: [number, number, number],
  /** Scale on the sideways part of the lift (0: only its in-plane part, as guidance predicts downrange). */
  sideScale = 1,
): CapsuleAero {
  out[0] = out[1] = out[2] = 0
  const r = Math.hypot(x, y, z)
  const alt = r - R_EARTH
  const vrx = vx + rotationRate * y, vry = vy - rotationRate * x, vrz = vz
  const speed = Math.hypot(vrx, vry, vrz)
  if (alt >= ATMOSPHERE_TOP || speed < 1e-6) return { rho: 0, speed, q: 0, mach: 0 }
  const rho = density(alt)
  const q = 0.5 * rho * speed * speed
  const mach = speed / speedOfSound(alt)
  const cd = capsuleCd(mach)
  const drag = q * (cd * CAPSULE.area + extraCdA)
  const ux = vrx / speed, uy = vry / speed, uz = vrz / speed
  out[0] = -drag * ux
  out[1] = -drag * uy
  out[2] = -drag * uz
  if (!lift) return { rho, speed, q, mach }
  const L = q * cd * CAPSULE.area * capsuleLiftToDrag(mach)
  if (L <= 0) return { rho, speed, q, mach }
  // Lift up: the local vertical with its part along the velocity removed.
  const upx = x / r, upy = y / r, upz = z / r
  const k = upx * ux + upy * uy + upz * uz
  let lx = upx - k * ux, ly = upy - k * uy, lz = upz - k * uz
  const ll = Math.hypot(lx, ly, lz)
  if (ll < 1e-6) return { rho, speed, q, mach }
  lx /= ll
  ly /= ll
  lz /= ll
  // Right of the direction of travel: v̂ × l̂.
  const sx = uy * lz - uz * ly, sy = uz * lx - ux * lz, sz = ux * ly - uy * lx
  const c = Math.cos(bank), s = Math.sin(bank) * sideScale
  out[0] += L * (c * lx + s * sx)
  out[1] += L * (c * ly + s * sy)
  out[2] += L * (c * lz + s * sz)
  return { rho, speed, q, mach }
}
