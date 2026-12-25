import { describe, expect, it } from 'vitest'
import { G0 } from './constants'
import { boosterLayoutFor, kickLayoutFor, LAYOUT } from './layout'
import { BOOSTERS, ENGINES, PAYLOADS, SLOTS } from './parts'
import { buildVehicle, deltaVBudget, DEFAULT_VEHICLE, liftoffTWR, stackFromSpec, stackMass, type VehicleSpec } from './vehicle'

/** A spec without its config echo (the config itself differs by the fields under test). */
const body = (s: VehicleSpec) => ({ ...s, config: null })

describe('booster kinds', () => {
  it('the standard booster is exactly today’s', () => {
    expect(body(buildVehicle(DEFAULT_VEHICLE))).toEqual(body(buildVehicle({ ...DEFAULT_VEHICLE, boosterKind: 'standard' })))
    expect(BOOSTERS.standard.engine).toBe(ENGINES.solid)
    expect(BOOSTERS.standard.casingDry).toBe(SLOTS.booster.casingDry)
    expect(BOOSTERS.standard.fuel).toBe(SLOTS.booster.fuel)
    expect(BOOSTERS.standard.diameter).toBe(SLOTS.booster.diameter)
    expect(boosterLayoutFor({ boosterKind: 'standard' })).toBe(LAYOUT.booster)
  })

  it('a liquid strap-on throttles and adds its tank to liftoff mass', () => {
    const a = buildVehicle(DEFAULT_VEHICLE), b = buildVehicle({ ...DEFAULT_VEHICLE, boosterKind: 'liquid' })
    expect(BOOSTERS.liquid.throttle).toBe(true)
    expect(BOOSTERS.liquid.engine.solid).toBe(false)
    expect(stackMass(stackFromSpec(b))).not.toBe(stackMass(stackFromSpec(a)))
    expect(stackMass(stackFromSpec(b)) - stackMass(stackFromSpec(a))).toBeCloseTo(
      2 * (BOOSTERS.liquid.casingDry + BOOSTERS.liquid.fuel + BOOSTERS.liquid.engine.mass - BOOSTERS.standard.casingDry - BOOSTERS.standard.fuel),
      6,
    )
  })

  it('each kind burns about as long as a real strap-on (80–200 s) and not longer than Stage 1', () => {
    const s1 = buildVehicle(DEFAULT_VEHICLE).s1
    for (const k of Object.values(BOOSTERS)) {
      const mdot = k.engine.thrustVac / (k.engine.ispVac * G0)
      expect(k.fuel / mdot).toBeGreaterThan(80)
      expect(k.fuel / mdot).toBeLessThan(Math.min(200, s1.fuelMass / s1.mdot))
    }
  })

  it('small and large solids scale the liftoff thrust; every kind lifts the default stack', () => {
    const twr = (kind: keyof typeof BOOSTERS) => liftoffTWR(buildVehicle({ ...DEFAULT_VEHICLE, boosterKind: kind }))
    expect(twr('small')).toBeLessThan(twr('standard'))
    expect(twr('large')).toBeGreaterThan(twr('standard'))
    for (const k of Object.keys(BOOSTERS) as (keyof typeof BOOSTERS)[]) expect(twr(k)).toBeGreaterThan(1.1)
  })

  it('a wider booster sits further out round the core', () => {
    expect(boosterLayoutFor({ boosterKind: 'large' }).offset).toBeGreaterThan(LAYOUT.booster.offset)
    expect(boosterLayoutFor({ boosterKind: 'small' }).r).toBeCloseTo(BOOSTERS.small.diameter / 2, 9)
    expect(boosterLayoutFor({ boosterKind: 'liquid', heavyBoosters: 4 }).r).toBeCloseTo(SLOTS.heavyBooster.diameter / 2, 9)
  })
})

describe('delivery: tug and dispenser', () => {
  it('a tug flies in the kick slot and relights', () => {
    const s = buildVehicle({ ...DEFAULT_VEHICLE, tug: { fuelFraction: 1 } })
    const kick = [s.kick].find((x) => x?.id === 'kick')
    expect(kick?.engine.id).toBe('biprop')
    expect(kick?.engine.solid).toBe(false)
    expect(kick?.fuelMass).toBe(SLOTS.tug.capacity)
    expect(kick?.dryMass).toBe(SLOTS.tug.tankDry + ENGINES.biprop.mass)
    expect(ENGINES.biprop.ispVac).toBeGreaterThanOrEqual(300)
    expect(ENGINES.biprop.unlockAct).toBe('III')
    expect(kickLayoutFor({ tug: { fuelFraction: 1 } }).r).toBeCloseTo(SLOTS.tug.diameter / 2, 9)
    expect(kickLayoutFor({}).r).toBe(LAYOUT.kick.r)
  })

  it('the tug gives a couple of km/s to Relay-1 on its own', () => {
    const s = buildVehicle({ ...DEFAULT_VEHICLE, tug: { fuelFraction: 1 } })
    // The fairing is long gone when the tug burns.
    const dv = deltaVBudget({ ...stackFromSpec(s), fairingMass: 0 }).byStage.kick.dv
    expect(dv).toBeGreaterThan(2000)
    expect(dv).toBeLessThan(3200)
  })

  it('a dispenser of 3 carries three smallsats plus its frame', () => {
    const s = buildVehicle({ ...DEFAULT_VEHICLE, payloadId: 'smallsat', dispenser: { count: 3 } })
    expect(s.payloadMass).toBe(3 * PAYLOADS.smallsat.mass + SLOTS.dispenser.frameDry)
    expect(s.payloadName).toMatch(/3/)
  })

  it('baffles add their mass to the liquid tanks only', () => {
    const a = buildVehicle(DEFAULT_VEHICLE), b = buildVehicle({ ...DEFAULT_VEHICLE, baffles: true })
    expect(b.s1.dryMass - a.s1.dryMass).toBe(SLOTS.baffles.s1Dry)
    expect(b.s2.dryMass - a.s2.dryMass).toBe(SLOTS.baffles.s2Dry)
    expect(b.boosters).toEqual(a.boosters)
  })
})

describe('payloads', () => {
  it('sit in real-class mass ranges', () => {
    expect(PAYLOADS.cubesats.mass).toBeGreaterThanOrEqual(10)
    expect(PAYLOADS.cubesats.mass).toBeLessThan(100)
    expect(PAYLOADS.comsat.mass).toBeGreaterThanOrEqual(3000)
    expect(PAYLOADS.comsat.mass).toBeLessThanOrEqual(4000)
    expect(PAYLOADS.rover.mass).toBeGreaterThanOrEqual(800)
    expect(PAYLOADS.rover.mass).toBeLessThanOrEqual(1200)
    expect(PAYLOADS.telescope.mass).toBeGreaterThanOrEqual(5000)
    expect(PAYLOADS.telescope.mass).toBeLessThanOrEqual(7000)
    expect(PAYLOADS.smallsat.mass).toBeGreaterThanOrEqual(150)
    expect(PAYLOADS.smallsat.mass).toBeLessThanOrEqual(300)
  })
})
