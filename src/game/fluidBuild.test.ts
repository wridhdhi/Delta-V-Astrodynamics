import { describe, expect, it } from 'vitest'
import { RESIDUAL_FRACTION, SLOSH_ZETA } from '@/sim/fluid'
import { G0 } from '@/sim/constants'
import { SLOTS } from '@/sim/parts'
import { Simulation } from '@/sim/simulation'
import { buildVehicle, deltaVBudget, DEFAULT_VEHICLE, stackFromSpec } from '@/sim/vehicle'
import { evaluateBuild } from './autosize'
import { baffleOption, stackBudget } from './builder'
import { getLevel, levelConfig, type LevelMeta } from './levels'
import { withResiduals } from './residuals'

const full = (id: string): LevelMeta => ({ ...getLevel(id), fluid: 'full' })

describe('residuals in the Design-view Δv (full-fluid levels)', () => {
  it('leave levels without the flag unchanged', () => {
    const spec = buildVehicle(DEFAULT_VEHICLE)
    const stack = stackFromSpec(spec)
    expect(withResiduals(stack, spec)).toBe(stack)
    expect(evaluateBuild(DEFAULT_VEHICLE, 9300).budget).toEqual(deltaVBudget(stack))
    expect(stackBudget(getLevel('1.4'), DEFAULT_VEHICLE).total).toBeCloseTo(deltaVBudget(stack).total, 9)
  })

  it('count 0.4% of each liquid tank as dead mass, as the sim does', () => {
    const spec = buildVehicle(DEFAULT_VEHICLE)
    const ours = evaluateBuild(DEFAULT_VEHICLE, 1, false, false, false, 'full').budget
    const sim = deltaVBudget(new Simulation(spec, { fluid: 'full' }).stack())
    for (const id of ['boosters', 's1', 's2'] as const) expect(ours.byStage[id].dv).toBeCloseTo(sim.byStage[id].dv, 6)
    expect(ours.total).toBeCloseTo(sim.total, 6)
    // Stage 2 by hand (the budget carries the fairing to orbit): the same m0, a heavier burnout mass.
    const s2 = spec.s2
    const top = spec.payloadMass + spec.fairingMass + (spec.kick ? spec.kick.dryMass + spec.kick.fuelMass : 0)
    const r = RESIDUAL_FRACTION * s2.fuelCapacity
    const ve = s2.thrustVac / s2.mdot
    const hand = ve * Math.log((top + s2.dryMass + s2.fuelMass) / (top + s2.dryMass + r))
    expect(ours.byStage.s2.dv).toBeCloseTo(hand, 3)
    expect(ve / G0).toBeGreaterThan(300)
  })

  it('cost tens of m/s on a full stack, and nothing to the boosters', () => {
    const classic = stackBudget(getLevel('1.4'), DEFAULT_VEHICLE)
    const fluid = stackBudget(full('1.4'), DEFAULT_VEHICLE)
    const loss = classic.total - fluid.total
    expect(loss).toBeGreaterThan(10)
    expect(loss).toBeLessThan(150)
    expect(fluid.byStage.boosters.dv).toBeCloseTo(classic.byStage.boosters.dv, 0)
    expect(fluid.byStage.s2.dv).toBeLessThan(classic.byStage.s2.dv)
  })
})

describe('ring baffles in the builder', () => {
  it('are offered only on full-fluid levels', () => {
    expect(baffleOption(getLevel('1.4'), DEFAULT_VEHICLE)).toBeNull()
    expect(levelConfig({ ...DEFAULT_VEHICLE, baffles: true }, getLevel('1.4')).baffles).toBeUndefined()
    expect(levelConfig({ ...DEFAULT_VEHICLE, baffles: true }, full('1.4')).baffles).toBe(true)
  })

  it('weigh about 1% of the tanks and say what they do', () => {
    const b = baffleOption(full('1.4'), DEFAULT_VEHICLE)!
    expect(b.on).toBe(false)
    expect(b.massKg).toBe(SLOTS.baffles.s1Dry + SLOTS.baffles.s2Dry)
    expect(SLOTS.baffles.s1Dry / SLOTS.s1.tankDry).toBeCloseTo(0.01, 2)
    expect(SLOTS.baffles.s2Dry / SLOTS.s2.tankDry).toBeCloseTo(0.01, 2)
    expect(b.why).toContain(String(SLOSH_ZETA.bare))
    expect(b.why).toContain(String(SLOSH_ZETA.baffled))
    expect(b.dvChangeMs).toBeLessThan(0)
    expect(b.dvChangeMs).toBeGreaterThan(-30)
    const on = b.apply(DEFAULT_VEHICLE)
    expect(on.baffles).toBe(true)
    const b2 = baffleOption(full('1.4'), on)!
    expect(b2.on).toBe(true)
    expect(b2.apply(on).baffles).toBeUndefined()
    expect(b2.dvChangeMs).toBeCloseTo(-b.dvChangeMs, 6)
  })
})
