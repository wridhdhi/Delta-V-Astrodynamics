/**
 * Auto-size: the lightest stack (booster count and fuel per stage, in whole
 * percent) that reaches the target Δv margin over the level's Need, with
 * engines unchanged and liftoff TWR above a floor.
 */
import { G0 } from '@/sim/constants'
import {
  buildVehicle,
  deltaVBudget,
  liftoffTWR,
  stackFromSpec,
  type DeltaVBudget,
  type VehicleConfig,
} from '@/sim/vehicle'
import { withResiduals } from './residuals'

export interface BuildStats {
  budget: DeltaVBudget
  twr: number
  /** total / need − 1 */
  margin: number
}

/**
 * Budget of a build against a Need. With upperOnly (a level that starts in
 * orbit) only Stage 2 and the payload fly: no boosters, Stage 1 or fairing,
 * and TWR is Stage 2's vacuum thrust over its weight. With satelliteOnly the
 * payload flies alone on its own thrusters. With capsuleOnly the capsule flies
 * on its retro pack (in the kick motor's slot). With fluid 'full' the liquid
 * tanks' unusable residuals ride as dead mass (residuals.ts).
 */
export function evaluateBuild(config: VehicleConfig, need: number, upperOnly = false, satelliteOnly = false, capsuleOnly = false, fluid?: 'full'): BuildStats {
  const spec = buildVehicle(config)
  const full = withResiduals(stackFromSpec(spec), spec, fluid)
  if (capsuleOnly) {
    const budget = deltaVBudget({ ...full, boosters: null, s1: null, s2: null, sat: null, fairingMass: 0 })
    return { budget, twr: (spec.kick?.thrustVac ?? 0) / (budget.mass * G0), margin: budget.total / need - 1 }
  }
  if (satelliteOnly) {
    const budget = deltaVBudget({ ...full, boosters: null, s1: null, s2: null, kick: null, fairingMass: 0 })
    return { budget, twr: (spec.sat?.thrustVac ?? 0) / (budget.mass * G0), margin: budget.total / need - 1 }
  }
  if (!upperOnly) {
    const budget = deltaVBudget(full)
    return { budget, twr: liftoffTWR(spec), margin: budget.total / need - 1 }
  }
  const upper = { ...full, boosters: null, s1: null, fairingMass: 0 }
  const budget = deltaVBudget(upper)
  // In orbit: the first engine to burn is Stage 2's (or the kick motor's, if Stage 2 is empty).
  const thrust = spec.s2.fuelMass > 0 || !spec.kick ? spec.s2.thrustVac : spec.kick.thrustVac
  return { budget, twr: thrust / (budget.mass * G0), margin: budget.total / need - 1 }
}

export interface AutosizeOptions {
  /** Liftoff TWR floor. */
  minTWR: number
  /** Required margin, e.g. 0.10 for ★★. */
  targetMargin: number
  /** Size Stage 2 alone for a level that starts in orbit (TWR floor ignored). */
  upperOnly?: boolean
  /** With a kick motor fitted: the Δv of the burn it flies (the last), m/s. */
  kickBurn?: number
  /** The level's fluid model: 'full' counts the tanks' unusable residuals as dead mass. */
  fluid?: 'full'
}

export interface AutosizeResult {
  ok: boolean
  config: VehicleConfig
  stats: BuildStats
}

const BOOSTER_OPTIONS: VehicleConfig['boosterCount'][] = [0, 2, 4]

export function autoSize(base: VehicleConfig, need: number, opts: AutosizeOptions): AutosizeResult {
  if (opts.upperOnly) return autoSizeUpper(base, need, opts.targetMargin, opts.kickBurn, opts.fluid)
  const make = (boosters: VehicleConfig['boosterCount'], s1: number, s2: number): VehicleConfig => ({
    ...base,
    boosterCount: boosters,
    s1: { ...base.s1, fuelFraction: s1 / 100 },
    s2: { ...base.s2, fuelFraction: s2 / 100 },
  })
  const meets = (st: BuildStats) => st.margin >= opts.targetMargin && st.twr >= opts.minTWR

  let best: AutosizeResult | null = null
  for (const boosters of BOOSTER_OPTIONS) {
    for (let s2 = 0; s2 <= 100; s2++) {
      // Margin grows with S1 fuel, TWR falls: find the least S1 fuel that meets the margin.
      if (evaluateBuild(make(boosters, 100, s2), need, false, false, false, opts.fluid).margin < opts.targetMargin) continue
      let lo = 0
      let hi = 100
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        if (evaluateBuild(make(boosters, mid, s2), need, false, false, false, opts.fluid).margin >= opts.targetMargin) hi = mid
        else lo = mid + 1
      }
      const config = make(boosters, lo, s2)
      const stats = evaluateBuild(config, need, false, false, false, opts.fluid)
      if (!meets(stats)) continue
      if (!best || stats.budget.mass < best.stats.budget.mass) best = { ok: true, config, stats }
    }
  }
  return best ?? { ok: false, config: base, stats: evaluateBuild(base, need, false, false, false, opts.fluid) }
}

/** Steps of the kick motor load, as a fraction of a full motor (0.1% ≈ 2.4 kg). */
export const KICK_STEP = 0.001

/**
 * Kick motor load (fraction of a full motor, unrounded) whose burn gives Δv,
 * m/s, pushing only the payload (Stage 2 is gone by then):
 * m_prop = m_f (e^(Δv/vₑ) − 1), m_f = payload + case.
 */
export function kickFillFor(config: VehicleConfig, dv: number): number {
  const spec = buildVehicle({ ...config, kick: { fuelFraction: 0 } })
  const kick = spec.kick!
  const mf = spec.payloadMass + kick.dryMass
  return (mf * Math.expm1(dv / (kick.engine.ispVac * G0))) / kick.fuelCapacity
}

/** Δv of the kick motor's burn, m/s (Stage 2 gone, the payload on top). */
export function kickDeltaV(config: VehicleConfig): number {
  const spec = buildVehicle(config)
  const kick = spec.kick
  if (!kick || kick.fuelMass <= 0) return 0
  const mf = spec.payloadMass + kick.dryMass
  return kick.engine.ispVac * G0 * Math.log((mf + kick.fuelMass) / mf)
}

/**
 * From orbit. With a kick motor (a level that fixes Stage 2's load): load the
 * kick motor for the last burn, to the nearest step. Otherwise: the least
 * Stage 2 fill (whole percent) that meets the margin. The rest of the stack
 * is left as built.
 */
function autoSizeUpper(base: VehicleConfig, need: number, targetMargin: number, lastBurn?: number, fluid?: 'full'): AutosizeResult {
  if (base.kick && lastBurn !== undefined) {
    const fill = Math.min(1, Math.max(0, Math.round(kickFillFor(base, lastBurn) / KICK_STEP) * KICK_STEP))
    const config = { ...base, kick: { fuelFraction: fill } }
    const stats = evaluateBuild(config, need, true, false, false, fluid)
    return { ok: kickFillFor(base, lastBurn) <= 1, config, stats }
  }
  const make = (s2: number): VehicleConfig => ({ ...base, s2: { ...base.s2, fuelFraction: s2 / 100 } })
  for (let s2 = 1; s2 <= 100; s2++) {
    const config = make(s2)
    const stats = evaluateBuild(config, need, true, false, false, fluid)
    if (stats.margin >= targetMargin) return { ok: true, config, stats }
  }
  return { ok: false, config: base, stats: evaluateBuild(base, need, true, false, false, fluid) }
}