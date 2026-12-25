import { RESIDUAL_FRACTION } from '@/sim/fluid'
import type { Stack, StackStage, VehicleSpec } from '@/sim/vehicle'

/**
 * On full-fluid levels each liquid tank (Stage 1, Stage 2) keeps an unusable
 * residual, RESIDUAL_FRACTION of its capacity: it rides along as dead mass and
 * gives no Δv, as in the sim (Simulation.stack). Other levels: the stack as is.
 */
export function withResiduals(stack: Stack, spec: VehicleSpec, fluid?: 'full'): Stack {
  if (fluid !== 'full') return stack
  const dead = (st: StackStage | null, capacity: number): StackStage | null => {
    if (!st) return st
    const r = Math.min(st.fuel, RESIDUAL_FRACTION * capacity)
    return { ...st, fuel: st.fuel - r, dryMass: st.dryMass + r }
  }
  return { ...stack, s1: dead(stack.s1, spec.s1.fuelCapacity), s2: dead(stack.s2, spec.s2.fuelCapacity) }
}
