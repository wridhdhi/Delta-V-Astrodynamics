import type { EngineSpec } from '@/sim/parts'
import { ACT_ORDER, type ActId } from './levels'

/** Engines of the act being played and earlier acts are available (Hydrolox from Act II). */
export function isEngineUnlocked(engine: EngineSpec, act: ActId = 'I'): boolean {
  return ACT_ORDER.indexOf(engine.unlockAct) <= ACT_ORDER.indexOf(act)
}

/** Position on the Parts list Isp chart: log scale, 200 s → 0, 20,000 s → 1. */
export function ispChartPosition(isp: number): number {
  return Math.min(1, Math.max(0, Math.log10(isp / 200) / 2))
}
