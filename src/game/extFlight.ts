/**
 * Acts VIII and X (10.1): the flights that bring their own guidance, goal and
 * verdict to the session (realOrbits.ts, heavy.ts), behind one small face
 * the session calls beside its own loop, as it calls the rendezvous flight.
 */
import type { Simulation } from '@/sim/simulation'
import type { VehicleConfig } from '@/sim/vehicle'
import type { BodyId } from '@/sim/bodies'
import { HeavyFlight, heavyOpts, isHeavyGoal, type HeavyChoice, type HeavyFail } from './heavy'
import type { GoalCheck } from './mission'
import { isRealOrbitGoal, RealOrbitFlight, type RealFail, type RealOrbitChoice, type RealOrbitGoal, type RealOrbitSpec } from './realOrbits'
import type { StrangeFlight } from './strange'

export type ExtFail = RealFail | HeavyFail

export interface ExtFlights {
  real: RealOrbitFlight | null
  heavy: HeavyFlight | null
  /** Act XI (strange.ts; built by the session beside these). */
  strange?: StrangeFlight | null
}

interface LevelLike {
  id: string
  goal: { type: string }
  start?: { altitudeKm: number; inclinationDeg: number; raanDeg?: number }
  realOrbit?: RealOrbitSpec
  hardware?: string[]
  body?: BodyId
}

/** The level's own flight, if it has one (built after the sim is placed at its start). */
export function extFlightsFor(level: LevelLike, sim: Simulation, plan: RealOrbitChoice & HeavyChoice, config: VehicleConfig): ExtFlights {
  const g = level.goal
  if (isRealOrbitGoal(g) && level.realOrbit) {
    return { real: new RealOrbitFlight({ ...level, goal: g as RealOrbitGoal, realOrbit: level.realOrbit }, sim, plan, config.sail === true), heavy: null }
  }
  if (isHeavyGoal(g)) return { real: null, heavy: new HeavyFlight(g, sim, config, heavyOpts(level, plan)) }
  return { real: null, heavy: null }
}

/** The goal criteria now, in the session's GoalCheck. */
export function extGoalCheck(f: ExtFlights): GoalCheck {
  if (f.real) {
    const c = f.real.check()
    const g = f.real.goal
    if (g.type === 'decay') return { alt: c.met, met: c.met }
    return { ap: c.size, pe: c.shape, inc: c.rate, ...(g.type === 'frozen' && { argp: c.argp }), met: c.met && f.real.verdict()?.outcome === 'success' }
  }
  if (f.heavy) {
    const el = f.heavy.sim.elements()
    const pe = el.e < 1 && el.peAlt >= f.heavy.goal.periapsisMinKm * 1000
    return { pe, met: f.heavy.verdict()?.outcome === 'success' }
  }
  if (f.strange) {
    const el = f.strange.sim.elements()
    const g = f.strange.goal
    const pe = el.e < 1 && el.peAlt >= g.periapsisMinKm * 1000
    const ap = el.e < 1 && (g.apoapsisMaxKm === undefined || el.apAlt <= g.apoapsisMaxKm * 1000)
    return { pe, ap, met: f.strange.verdict()?.outcome === 'success' }
  }
  return { met: false }
}
