/**
 * Act VII · Touchdown: landers and entry probes on other worlds. Pure data
 * and force functions (SI, rad); the Simulation flies them in its lander
 * mode (sim/simulation.ts), the game's guidance commands them
 * (game/lander.ts).
 *
 * Three craft:
 * - Heron (the Moon): a two-stage lander. The descent stage (in the kick
 *   motor's slot) carries a hypergolic engine that throttles from 10% to
 *   100% (Isp 311 s), the legs and a radar altimeter; the ascent stage (the
 *   satellite slot: its engine, the crew cabin as payload) flies home on its
 *   own fixed-thrust engine. Apollo LM numbers, rounded.
 * - Kite (Mars): a lander inside a 70° sphere-cone aeroshell. Heat shield
 *   in front, backshell behind with a disk-gap-band parachute that opens
 *   below Mach 2.2. The shield drops under the canopy, the legs come out,
 *   and at the planned height the lander falls free of the backshell and
 *   lands on its own throttled engine. Phoenix-class.
 * - Lantern (Titan): a probe in a blunt aeroshell. The main canopy opens at
 *   Mach 1.5 and pulls the back cover off; the front shield drops; later
 *   the main is cut away for a smaller descent canopy, which rides the
 *   probe to the ground. Huygens-class.
 *
 * Model: the craft is a point mass with drag along the air-relative
 * velocity (no lift; an aeroshell flies trimmed at α = 0 here). The
 * aeroshell's Cd follows Mach; canopies add Cd·A as they fill. In the air
 * a shell or a canopy turns the craft into the airflow; out of them the
 * flight computer turns its axis toward the commanded thrust direction at
 * its slew rate (no rotational dynamics, as for the booster in Act IV).
 * Heating: Sutton–Graves q̇ = k √(ρ/rₙ) v³ with k for the body's gas.
 */
import type { AtmosphereModel, BodyId } from './bodies'
import { DEG } from './constants'

export type LanderKind = 'heron' | 'kite' | 'lantern'
export type CanopyPhase = 'stowed' | 'open' | 'torn' | 'cut'

export interface CanopySpec {
  name: string
  /** Canopy diameter, m (the Titan descent canopy's is the player's: see VehicleConfig.lander.chuteM), and Cd on its area. */
  diameter: number
  cd: number
  /** Seconds from deploy to full. */
  inflateS: number
  /** Opened (or flown) above these it tears: Mach, dynamic pressure, Pa. */
  machMax: number
  qMax: number
  /** Opening it pulls the backshell (back cover) away with it. */
  releasesBackshell: boolean
}

export interface AeroshellSpec {
  /** Diameter, m; nose radius of the heat shield (stagnation point), m. */
  diameter: number
  noseRadius: number
  /** Heat shield (front) and backshell masses, kg (the canopies ride in the backshell's mass). */
  shieldMass: number
  backshellMass: number
  /** Drag coefficient of the backshell on its own (lander hanging under the canopy, shield gone), on the shell's area. */
  backshellCd: number
}

export interface LanderSpec {
  kind: LanderKind
  name: string
  aeroshell: AeroshellSpec | null
  /** Canopies in the order they open. */
  canopies: CanopySpec[]
  /** Drag area of the craft out of its shell, m². */
  bodyCdA: number
  /** Touchdown limits: vertical and horizontal speed, m/s; tilt from vertical, rad. */
  touchdown: { vertical: number; horizontal: number; tilt: number }
  /** Flight computer slew rate, rad/s. */
  slewRate: number
  /** Legs out from the start (Kite opens them under its canopy). */
  legsAtStart: boolean
  /** Descent stage in the kick slot: structure (tank, legs, radar), the most propellant it holds, its engine. */
  descent: { tankDry: number; capacity: number; engine: 'descent' | 'descentSmall' } | null
  /** Ascent stage on the satellite slot: the most propellant it holds (its engine is 'ascent'). */
  ascent: { capacity: number } | null
}

/** Deepest throttle of the descent engines: they run from 10% to full. */
export const LANDER_MIN_THROTTLE = 0.1

/** Time warp while a craft floats steadily under a full canopy (it moves by coarse RK4 steps, see floatStep). */
export const FLOAT_WARP = 1_000
/** Floating on coarse steps stops this high above the ground: the last part is flown stepped, m. */
export const FLOAT_FLOOR = 300
/** Largest coarse step under a canopy, s. */
export const FLOAT_STEP = 0.5

export const LANDERS: Record<LanderKind, LanderSpec> = {
  heron: {
    kind: 'heron',
    name: 'Heron',
    aeroshell: null,
    canopies: [],
    bodyCdA: 0,
    touchdown: { vertical: 2, horizontal: 1, tilt: 8 * DEG },
    slewRate: 10 * DEG,
    legsAtStart: true,
    descent: { tankDry: 1_850, capacity: 8_200, engine: 'descent' },
    ascent: { capacity: 2_350 },
  },
  kite: {
    kind: 'kite',
    name: 'Kite',
    aeroshell: { diameter: 3.0, noseRadius: 0.75, shieldMass: 140, backshellMass: 160, backshellCd: 0.9 },
    canopies: [{ name: 'DGB parachute', diameter: 13, cd: 0.62, inflateS: 1.5, machMax: 2.2, qMax: 900, releasesBackshell: false }],
    bodyCdA: 2.0,
    touchdown: { vertical: 2.5, horizontal: 1, tilt: 10 * DEG },
    slewRate: 20 * DEG,
    legsAtStart: false,
    descent: { tankDry: 70, capacity: 250, engine: 'descentSmall' },
    ascent: null,
  },
  lantern: {
    kind: 'lantern',
    name: 'Lantern',
    aeroshell: { diameter: 2.7, noseRadius: 1.25, shieldMass: 80, backshellMass: 40, backshellCd: 0.9 },
    canopies: [
      { name: 'Main canopy', diameter: 8.3, cd: 0.55, inflateS: 2, machMax: 1.5, qMax: 400, releasesBackshell: true },
      { name: 'Descent canopy', diameter: 3, cd: 0.55, inflateS: 2, machMax: 0.6, qMax: 400, releasesBackshell: false },
    ],
    bodyCdA: 1.1,
    touchdown: { vertical: 6, horizontal: 2, tilt: 30 * DEG },
    slewRate: 20 * DEG,
    legsAtStart: true,
    descent: null,
    ascent: null,
  },
}

/** Sutton–Graves constant by gas, kg^½/m: CO₂ (Mars, Venus), N₂ (Titan), air. */
export function suttonGraves(body: BodyId): number {
  return body === 'mars' || body === 'venus' ? 1.898e-4 : body === 'titan' ? 1.7407e-4 : 1.7415e-4
}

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

/** Drag coefficient of a 70° sphere-cone against Mach (Viking / Pathfinder class, α = 0). */
const SHELL_CD = [
  [0, 0.95],
  [0.8, 1.05],
  [1.2, 1.35],
  [2, 1.5],
  [3, 1.58],
  [5, 1.64],
  [10, 1.68],
] as const

export function aeroshellCd(mach: number): number {
  return lerpTable(SHELL_CD, mach)
}

export interface CanopyState {
  phase: CanopyPhase
  /** Sim time it was opened. */
  t0: number
}

/** The lander's state in flight (SimState.lander): its shell, canopies, legs, the commanded axis and the read-outs. */
export interface LanderState {
  kind: LanderKind
  /** Heat shield and backshell still on. */
  shield: boolean
  backshell: boolean
  canopies: CanopyState[]
  /** Diameter of each canopy, m (the descent canopy's is the player's). */
  canopyD: number[]
  legs: boolean
  /** Axis the flight computer turns toward (inertial unit vector), or null: the attitude targets. */
  aim: [number, number, number] | null
  /** Standing on the surface. */
  landed: boolean
  /** At contact: vertical and horizontal speed, m/s, tilt, deg (null until then). */
  touchdown: { vertical: number; horizontal: number; tiltDeg: number } | null
  /** Read-outs at the end of the step: Mach, dynamic pressure (Pa), sensed g, heat flux (W/m²), heat load (J/m²). */
  mach: number
  q: number
  g: number
  peakG: number
  heatFlux: number
  peakHeatFlux: number
  heatLoad: number
  /** Sim times: shield off, backshell off (null: not yet). */
  shieldT: number | null
  backshellT: number | null
}

export function createLanderState(kind: LanderKind, canopyD: number[]): LanderState {
  const spec = LANDERS[kind]
  return {
    kind,
    shield: spec.aeroshell !== null,
    backshell: spec.aeroshell !== null,
    canopies: spec.canopies.map(() => ({ phase: 'stowed', t0: 0 })),
    canopyD: spec.canopies.map((c, i) => canopyD[i] ?? c.diameter),
    legs: spec.legsAtStart,
    aim: null,
    landed: false,
    touchdown: null,
    mach: 0,
    q: 0,
    g: 0,
    peakG: 0,
    heatFlux: 0,
    peakHeatFlux: 0,
    heatLoad: 0,
    shieldT: null,
    backshellT: null,
  }
}

/** Mass still in the shell (heat shield, backshell with its canopies), kg. */
export function shellMass(l: LanderState): number {
  const a = LANDERS[l.kind].aeroshell
  if (!a) return 0
  return (l.shield ? a.shieldMass : 0) + (l.backshell ? a.backshellMass : 0)
}

/** Fraction of a canopy's drag area at age s after it opened (it fills like a bag). */
export function canopyInflation(spec: CanopySpec, age: number): number {
  const f = Math.max(0, Math.min(1, age / spec.inflateS))
  return f * f
}

/** Full drag area of canopy i, m². */
export function canopyFullCdA(l: LanderState, i: number): number {
  const c = LANDERS[l.kind].canopies[i]!
  const d = l.canopyD[i] ?? c.diameter
  return (c.cd * Math.PI * d * d) / 4
}

/** Canopy drag area open at time t, m² (only those still attached: they ride on the backshell or the craft). */
export function canopyCdA(l: LanderState, t: number): number {
  const spec = LANDERS[l.kind]
  let cdA = 0
  spec.canopies.forEach((c, i) => {
    const st = l.canopies[i]!
    if (st.phase === 'open') cdA += canopyFullCdA(l, i) * canopyInflation(c, t - st.t0)
  })
  return cdA
}

/** A canopy open and full (it no longer jerks the craft). */
export function canopyFull(l: LanderState, t: number): boolean {
  const spec = LANDERS[l.kind]
  return spec.canopies.some((c, i) => l.canopies[i]!.phase === 'open' && t - l.canopies[i]!.t0 >= c.inflateS)
}

/** Drag area of the whole craft at this Mach and time, m². */
export function landerCdA(l: LanderState, mach: number, t: number): number {
  const spec = LANDERS[l.kind]
  const a = spec.aeroshell
  const area = a ? (Math.PI * a.diameter * a.diameter) / 4 : 0
  const body = a && l.shield ? aeroshellCd(mach) * area : a && l.backshell ? a.backshellCd * area : spec.bodyCdA
  return body + canopyCdA(l, t)
}

export interface LanderAero {
  rho: number
  speed: number
  q: number
  mach: number
}

/**
 * Drag on the craft, N (inertial, into `out`): against the velocity relative
 * to the air (vr, inertial m/s), at altitude alt (m) in this air.
 */
export function landerDrag(air: AtmosphereModel | null, alt: number, vr: Readonly<[number, number, number]>, l: LanderState, t: number, out: [number, number, number]): LanderAero {
  out[0] = out[1] = out[2] = 0
  const speed = Math.hypot(vr[0], vr[1], vr[2])
  if (!air || alt >= air.top || speed < 1e-9) return { rho: 0, speed, q: 0, mach: 0 }
  const rho = air.density(alt)
  const q = 0.5 * rho * speed * speed
  const mach = speed / air.speedOfSound(alt)
  const D = q * landerCdA(l, mach, t)
  out[0] = (-D * vr[0]) / speed
  out[1] = (-D * vr[1]) / speed
  out[2] = (-D * vr[2]) / speed
  return { rho, speed, q, mach }
}

/** Stagnation heat flux on the shield, W/m² (zero once the shield is off). */
export function landerHeatFlux(l: LanderState, body: BodyId, rho: number, speed: number): number {
  const a = LANDERS[l.kind].aeroshell
  if (!a || !l.shield) return 0
  return suttonGraves(body) * Math.sqrt(rho / a.noseRadius) * speed * speed * speed
}

/** Terminal speed under a drag area, m/s: v = √(2mg / ρ C_dA). */
export function terminalSpeed(mass: number, g: number, rho: number, cdA: number): number {
  return Math.sqrt((2 * mass * g) / (rho * cdA))
}
