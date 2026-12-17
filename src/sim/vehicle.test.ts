import { describe, expect, it } from 'vitest'
import { G0 } from './constants'
import { Simulation } from './simulation'
import { buildVehicle, deltaVBudget, DEFAULT_VEHICLE, liftoffTWR, stackFromSpec } from './vehicle'

const freeSpace = { env: { mu: 0, rotationRate: 0, atmosphere: false } }

describe('default stack', () => {
  const spec = buildVehicle(DEFAULT_VEHICLE)
  const budget = deltaVBudget(stackFromSpec(spec))

  it('hits the design targets: 246 t, TWR 1.38, ≈ 10.0 km/s', () => {
    expect(budget.mass / 1000).toBeCloseTo(246, 0)
    expect(liftoffTWR(spec)).toBeCloseTo(1.38, 2)
    expect(Math.abs(budget.total - 10_000)).toBeLessThan(50)
  })

  it('carries the specified fuel loads', () => {
    expect(spec.s1.fuelMass).toBe(141_000)
    expect(spec.s2.fuelMass).toBe(28_400)
    expect(spec.payloadMass).toBe(1_800)
  })

  it('drops Δv to zero for an empty stage and changes with booster count', () => {
    const noBoosters = deltaVBudget(stackFromSpec(buildVehicle({ ...DEFAULT_VEHICLE, boosterCount: 0 })))
    const four = deltaVBudget(stackFromSpec(buildVehicle({ ...DEFAULT_VEHICLE, boosterCount: 4 })))
    expect(noBoosters.byStage.boosters.dv).toBe(0)
    expect(four.byStage.boosters.dv).toBeGreaterThan(budget.byStage.boosters.dv)
    const dryS2 = deltaVBudget(stackFromSpec(buildVehicle({ ...DEFAULT_VEHICLE, s2: { engineId: 'keroloxVac', fuelFraction: 0 } })))
    expect(dryS2.byStage.s2.dv).toBe(0)
  })
})

describe('rocket equation', () => {
  it('a single-stage burn in free space matches Isp·g₀·ln(m₀/m_f) within 0.1%', () => {
    const sim = new Simulation(buildVehicle({ ...DEFAULT_VEHICLE, boosterCount: 0 }), freeSpace)
    sim.setOrbitState([1e7, 0, 0], [0, 0, 0])
    sim.state.stages.s1.attached = false // fly Stage 2 alone
    const m0 = sim.mass()
    expect(sim.ignite()).toBe(true)
    while (sim.isBurning('s2')) sim.step()
    const mf = sim.mass()
    const achieved = Math.hypot(...sim.state.v)
    const expected = 348 * G0 * Math.log(m0 / mf)
    expect(Math.abs(achieved - expected) / expected).toBeLessThan(0.001)
  })

  it('the whole stack, staged in free space, matches the Δv budget within 0.1%', () => {
    const spec = buildVehicle(DEFAULT_VEHICLE)
    const sim = new Simulation(spec, { ...freeSpace, idealBoosters: true })
    sim.setOrbitState([1e7, 0, 0], [0, 0, 0])
    // SAS holds pitch against the local horizon, which turns as the vehicle moves;
    // with it off and true boosters nothing torques the vehicle and the burn is a straight line.
    sim.setSas(false)
    sim.ignite()
    for (let i = 0; i < 100_000; i++) {
      const st = sim.state.stages
      if (st.boosters.attached && st.boosters.fuel <= 0) sim.separateBoosters()
      if (!st.boosters.attached && st.s1.attached && st.s1.fuel <= 0) sim.stage()
      if (!st.s1.attached && st.s2.fuel <= 0) break
      sim.step()
    }
    const achieved = Math.hypot(...sim.state.v)
    const expected = deltaVBudget(stackFromSpec(spec)).total
    expect(Math.abs(achieved - expected) / expected).toBeLessThan(0.001)
    // The ideal-Δv integral agrees with the velocity change.
    expect(Math.abs(sim.state.dvSpent - achieved) / achieved).toBeLessThan(0.001)
  })
})

describe('staging and events', () => {
  it('Space walks the sequence: ignite, boosters, stage, payload', () => {
    const sim = new Simulation(buildVehicle(DEFAULT_VEHICLE), freeSpace)
    sim.setOrbitState([1e7, 0, 0], [0, 0, 0])
    expect(sim.stage()).toBe('ignite')
    expect(sim.stageStatus('s1')).toBe('burning')
    expect(sim.stageStatus('s2')).toBe('ready')
    expect(sim.stage()).toBe('boosters')
    expect(sim.stageStatus('boosters')).toBe('separated')
    expect(sim.stage()).toBe('stage')
    expect(sim.stageStatus('s2')).toBe('burning')
    sim.jettisonFairing()
    expect(sim.stage()).toBe('payload')
    expect(sim.mass()).toBe(1_800)
    const types = sim.state.events.map((e) => e.type)
    expect(types).toEqual(['ignition', 'booster-sep', 'stage-sep', 'ignition', 'fairing-sep', 'payload-sep'])
    expect(sim.state.debris.map((d) => d.kind)).toEqual(['booster', 'booster', 's1', 'fairing', 'fairing', 's2'])
  })

  it('with a kick motor, Space goes on: drop S2, light the kick motor, deploy; the solid cannot be cut', () => {
    const spec = buildVehicle({ ...DEFAULT_VEHICLE, kick: { fuelFraction: 0.5 } })
    const sim = new Simulation(spec, freeSpace)
    sim.setOrbitState([1e7, 0, 0], [0, 0, 0])
    sim.startInOrbit([1e7, 0, 0], [0, 0, 0])
    expect(sim.stage()).toBe('ignite')
    sim.step()
    expect(sim.stageStatus('s2')).toBe('burning')
    // The kick motor never lights under Stage 2.
    expect(sim.ignite()).toBe(false)
    expect(sim.stage()).toBe('stage')
    expect(sim.stageStatus('s2')).toBe('separated')
    expect(sim.stageStatus('kick')).toBe('ready')
    expect(sim.stage()).toBe('ignite')
    sim.step()
    sim.setThrottle(0)
    sim.step()
    expect(sim.stageStatus('kick')).toBe('burning')
    while (sim.isBurning('kick')) sim.step()
    expect(sim.state.stages.kick.fuel).toBe(0)
    expect(sim.stage()).toBe('payload')
    const types = sim.state.events.map((e) => e.type)
    expect(types).toEqual(['ignition', 'seco', 'stage-sep', 'kick-ignition', 'kick-burnout', 'payload-sep'])
    expect(sim.state.debris.map((d) => d.kind)).toEqual(['s2', 'kick'])
  })

  it('the kick burn matches the rocket equation, and the budget drops Stage 2 before it', () => {
    const spec = buildVehicle({ ...DEFAULT_VEHICLE, s2: { engineId: 'hydrolox', fuelFraction: 0.28 }, kick: { fuelFraction: 0.55 } })
    const kick = spec.kick!
    expect(kick.fuelMass).toBeCloseTo(1_320, 6)
    expect(kick.dryMass).toBe(150)
    const budget = deltaVBudget({ ...stackFromSpec(spec), boosters: null, s1: null, fairingMass: 0 })
    const ve = 292 * G0
    expect(budget.byStage.kick.dv).toBeCloseTo(ve * Math.log((1_800 + 150 + 1_320) / (1_800 + 150)), 6)
    const above = 1_800 + 150 + 1_320
    expect(budget.byStage.s2.dv).toBeCloseTo(450 * G0 * Math.log((above + 5_300 + 7_952) / (above + 5_300)), 6)

    const sim = new Simulation(spec, { ...freeSpace, idealBoosters: true })
    sim.startInOrbit([1e7, 0, 0], [0, 0, 0])
    sim.setSas(false)
    sim.separateStage2()
    const v0 = Math.hypot(...sim.state.v)
    sim.ignite()
    while (sim.isBurning('kick')) sim.step()
    const dv = Math.hypot(...sim.state.v) - v0
    expect(Math.abs(dv - budget.byStage.kick.dv) / budget.byStage.kick.dv).toBeLessThan(0.001)
  })

  it('cutting the throttle shuts liquids down but not solids', () => {
    const sim = new Simulation(buildVehicle(DEFAULT_VEHICLE), freeSpace)
    sim.setOrbitState([1e7, 0, 0], [0, 0, 0])
    sim.ignite()
    sim.step()
    sim.setThrottle(0)
    sim.step()
    expect(sim.stageStatus('s1')).toBe('shutdown')
    expect(sim.stageStatus('boosters')).toBe('burning')
    expect(sim.state.events.some((e) => e.type === 'meco')).toBe(true)
  })
})
