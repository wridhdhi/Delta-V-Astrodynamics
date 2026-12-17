/**
 * Fast entry prediction for the capsule: point-mass (3-DOF) flight under
 * gravity and the capsule's own force model (capsule.ts), RK4 with coarse
 * steps (10 s above the air, 0.5 s in it). The same forces as the flight sim,
 * so its numbers are the sim's numbers to within the step size: the Design
 * view's corridor planner, the HUD's predicted splash point and the bank
 * guidance all come from here.
 */
import {
  CAPSULE,
  CHUTES,
  capsuleForce,
  chuteCdA,
  chuteInflation,
  chuteWindowOpen,
  heatFlux,
  type ChuteId,
} from './capsule'
import { ATMOSPHERE_TOP, G0, R_EARTH } from './constants'
import type { Vec3 } from './vec3'

/** Entry interface: the conventional altitude where entry begins, m. */
export const ENTRY_INTERFACE = 120_000

/**
 * When the autopilot (and the prediction) opens each canopy: the drogues
 * at 8 km (as Apollo and Orion), subsonic by then, q well inside their limit;
 * the mains at 3 km, q well inside theirs. Margins leave room for gusts of
 * the real step-to-step numbers.
 */
export const CHUTE_PLAN: Record<ChuteId, { machMax: number; qMax: number; altitudeMax: number }> = {
  drogue: { machMax: 1.2, qMax: 0.5 * CHUTES.drogue.qMax, altitudeMax: 8_000 },
  mains: { machMax: 0.4, qMax: 0.6 * CHUTES.mains.qMax, altitudeMax: 3_000 },
}

/** Step while a canopy fills, s. */
const FILL_DT = 0.05

/** Is the planned moment to open this canopy here? */
export function chuteDue(id: ChuteId, altitude: number, mach: number, q: number, falling: boolean): boolean {
  const p = CHUTE_PLAN[id]
  return falling && altitude <= p.altitudeMax && mach <= p.machMax && q <= p.qMax && chuteWindowOpen(id, mach, q)
}

export interface EntryOptions {
  /** Bank angle, rad: constant, or a function of time and state. */
  bank: number | ((t: number, r: Readonly<Vec3>, v: Readonly<Vec3>) => number)
  /** Open the parachutes on CHUTE_PLAN (otherwise the capsule falls on its own). */
  chutes: boolean
  /** End at the ground, or once subsonic below 15 km (the parachute window). */
  stopAt: 'ground' | 'subsonic'
  mass?: number
  /** Step in the air, s (default 0.5). */
  dt?: number
  /** Give up after this long, s (default 3 h). */
  maxTime?: number
  /** false: lift only in the vertical plane (bank cos φ, no sideways part), as guidance predicts downrange. */
  sideLift?: boolean
  /** Canopies already out: their deploy times (sim s). */
  chuteTimes?: Partial<Record<ChuteId, number>>
}

export interface EntryPrediction {
  end: 'ground' | 'subsonic' | 'skip' | 'timeout'
  /** Sim time and inertial position, velocity at the end. */
  t: number
  r: Vec3
  v: Vec3
  /** At the entry interface (120 km, going down): inertial flight-path angle, deg (negative: descending), and speed, m/s; null if not crossed. */
  entryGammaDeg: number | null
  entrySpeed: number | null
  /** Peak sensed deceleration, g: before any canopy opens (the entry), and under the canopies. */
  peakG: number
  canopyG: number
  /** Peak stagnation heat flux, W/m²; heat load, J/m². */
  peakHeatFlux: number
  heatLoad: number
  /** Air-relative speed at the end, m/s. */
  speed: number
}

/** Predict the capsule's entry from (r, v) at sim time t. */
export function predictEntry(r0: Readonly<Vec3>, v0: Readonly<Vec3>, t0: number, mu: number, omega: number, opts: EntryOptions): EntryPrediction {
  const mass = opts.mass ?? CAPSULE.mass
  const dtAir = opts.dt ?? 0.5
  const maxTime = opts.maxTime ?? 3 * 3600
  const y = [r0[0], r0[1], r0[2], v0[0], v0[1], v0[2]]
  const k1 = new Array<number>(6), k2 = new Array<number>(6), k3 = new Array<number>(6), k4 = new Array<number>(6), tmp = new Array<number>(6)
  const F: [number, number, number] = [0, 0, 0]
  let t = t0
  let bank = 0
  let extraCdA = 0
  let liftOn = true
  const chute: Record<ChuteId, number | null> = { drogue: opts.chuteTimes?.drogue ?? null, mains: opts.chuteTimes?.mains ?? null }
  const side = opts.sideLift === false ? 0 : 1

  const deriv = (s: number[], out: number[]) => {
    const x = s[0]!, yy = s[1]!, z = s[2]!
    const r2 = x * x + yy * yy + z * z
    const r = Math.sqrt(r2)
    const g = mu / r2
    capsuleForce(x, yy, z, s[3]!, s[4]!, s[5]!, bank, extraCdA, liftOn, omega, F, side)
    out[0] = s[3]!
    out[1] = s[4]!
    out[2] = s[5]!
    out[3] = (-g * x) / r + F[0] / mass
    out[4] = (-g * yy) / r + F[1] / mass
    out[5] = (-g * z) / r + F[2] / mass
  }
  const step = (h: number) => {
    deriv(y, k1)
    for (let i = 0; i < 6; i++) tmp[i] = y[i]! + 0.5 * h * k1[i]!
    deriv(tmp, k2)
    for (let i = 0; i < 6; i++) tmp[i] = y[i]! + 0.5 * h * k2[i]!
    deriv(tmp, k3)
    for (let i = 0; i < 6; i++) tmp[i] = y[i]! + h * k3[i]!
    deriv(tmp, k4)
    for (let i = 0; i < 6; i++) y[i] = y[i]! + (h / 6) * (k1[i]! + 2 * k2[i]! + 2 * k3[i]! + k4[i]!)
  }

  let entryGammaDeg: number | null = null
  let entrySpeed: number | null = null
  let peakG = 0, canopyG = 0, peakHeatFlux = 0, heatLoad = 0
  let wasDeep = false
  let end: EntryPrediction['end'] = 'timeout'
  let prevAlt = Math.hypot(y[0]!, y[1]!, y[2]!) - R_EARTH
  let speed = 0

  while (t - t0 < maxTime) {
    const alt = Math.hypot(y[0]!, y[1]!, y[2]!) - R_EARTH
    const inAir = alt < ATMOSPHERE_TOP + 2_000
    // A canopy filling out jolts the capsule in a second or two: fine steps there catch the peak.
    const filling = (['drogue', 'mains'] as const).some((id) => chute[id] !== null && t - chute[id]! < CHUTES[id].inflateS + 1.5)
    const h = inAir ? (filling ? Math.min(dtAir, FILL_DT) : dtAir) : Math.min(10, Math.max(dtAir, (alt - ATMOSPHERE_TOP) / 8_000))
    // Controls held over the step (as the sim holds them).
    bank = typeof opts.bank === 'number' ? opts.bank : opts.bank(t, [y[0]!, y[1]!, y[2]!], [y[3]!, y[4]!, y[5]!])
    extraCdA = 0
    for (const id of ['drogue', 'mains'] as const) {
      const t1 = chute[id]
      if (t1 !== null && !(id === 'drogue' && chute.mains !== null && t - chute.mains > CHUTES.mains.inflateS)) extraCdA += chuteCdA(id) * chuteInflation(id, t - t1)
    }
    liftOn = chute.drogue === null && chute.mains === null
    step(h)
    t += h
    const x = y[0]!, yy = y[1]!, z = y[2]!
    const r = Math.hypot(x, yy, z)
    const altNow = r - R_EARTH
    // Entry interface, going down.
    if (entryGammaDeg === null && prevAlt >= ENTRY_INTERFACE && altNow < ENTRY_INTERFACE) {
      const vr = (y[3]! * x + y[4]! * yy + y[5]! * z) / r
      const vI = Math.hypot(y[3]!, y[4]!, y[5]!)
      entryGammaDeg = (Math.asin(Math.max(-1, Math.min(1, vr / vI))) * 180) / Math.PI
      entrySpeed = vI
    }
    prevAlt = altNow
    if (altNow < ATMOSPHERE_TOP) {
      const a = capsuleForce(x, yy, z, y[3]!, y[4]!, y[5]!, bank, extraCdA, liftOn, omega, F, side)
      speed = a.speed
      const gNow = Math.hypot(F[0], F[1], F[2]) / mass / G0
      if (chute.drogue === null && chute.mains === null) peakG = Math.max(peakG, gNow)
      else canopyG = Math.max(canopyG, gNow)
      const qd = heatFlux(a.rho, a.speed)
      if (qd > peakHeatFlux) peakHeatFlux = qd
      heatLoad += qd * h
      if (altNow < 100_000) wasDeep = true
      const falling = y[3]! * x + y[4]! * yy + y[5]! * z < 0
      if (opts.chutes) {
        if (chute.drogue === null && chuteDue('drogue', altNow, a.mach, a.q, falling)) chute.drogue = t
        if (chute.drogue !== null && chute.mains === null && chuteDue('mains', altNow, a.mach, a.q, falling)) chute.mains = t
      }
      if (opts.stopAt === 'subsonic' && altNow < 15_000 && a.mach < 1) {
        end = 'subsonic'
        break
      }
    } else if (wasDeep) {
      // Back above the air after dipping into it: skipped out.
      end = 'skip'
      break
    }
    if (altNow <= 0) {
      end = 'ground'
      // Back to the surface along the last step (small: the last step moves metres).
      const s = R_EARTH / r
      y[0] = x * s
      y[1] = yy * s
      y[2] = z * s
      break
    }
  }
  return {
    end,
    t,
    r: [y[0]!, y[1]!, y[2]!],
    v: [y[3]!, y[4]!, y[5]!],
    entryGammaDeg,
    entrySpeed,
    peakG,
    canopyG,
    peakHeatFlux,
    heatLoad,
    speed,
  }
}
