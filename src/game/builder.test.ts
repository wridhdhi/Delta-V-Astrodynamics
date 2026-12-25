import { describe, expect, it } from 'vitest'
import { BODIES } from '@/sim/bodies'
import { DEFAULT_VEHICLE, type VehicleConfig } from '@/sim/vehicle'
import { buildChecks, builderSteps, isBuildLevel, stepAdvice, stepOptions, surfaceGravity, type BuilderStepId } from './builder'
import { getLevel, LEVELS, levelConfig, validateLevel, type LevelMeta } from './levels'

const allLevels = () => [...LEVELS]
const SITES = new Set(['kestrel', 'meridian', 'steppe', 'tundra', 'gravis-equator'])

describe('builder: which levels and which steps', () => {
  it('fixed-vehicle levels are not build levels', () => {
    expect(isBuildLevel(getLevel('2.1'))).toBe(false)
    expect(isBuildLevel(getLevel('6.1'))).toBe(false)
    expect(isBuildLevel(getLevel('1.1'))).toBe(true)
    expect(isBuildLevel(getLevel('10.1'))).toBe(true)
    // Acts I–X (the new worlds of Act XI on are all build levels: their own tests check them).
    expect(allLevels().filter((l) => Number(l.id.split('.')[0]) <= 10).filter(isBuildLevel).map((l) => l.id)).toEqual(['1.1', '1.2', '1.3', '1.4', '10.1'])
    // Act XIII (Grand Tour): all four are build levels, each starting mid-mission.
    expect(allLevels().filter((l) => l.act === 'XIII').filter(isBuildLevel).map((l) => l.id)).toEqual(['13.1', '13.2', '13.3', '13.4'])
  })

  it('a pad build walks every step; a mid-mission build only payload and delivery', () => {
    expect(builderSteps(getLevel('1.4'))).toEqual(['mission', 'payload', 'delivery', 's2', 's1', 'boosters', 'review'])
    const mid = validateLevel({ ...getLevel('2.1'), build: { payloads: ['relay1'], deliveries: ['direct', 'kick'], boosters: [] } }, SITES, 'II')
    expect(builderSteps(mid)).toEqual(['mission', 'payload', 'delivery', 'review'])
    expect(builderSteps(getLevel('2.1'))).toEqual([])
  })

  it('surface gravity is μ/R² of the level world', () => {
    expect(surfaceGravity('earth')).toBeCloseTo(BODIES.earth.mu / BODIES.earth.radius ** 2, 9)
    expect(surfaceGravity('gravis') / surfaceGravity('earth')).toBeGreaterThan(1.39)
  })
})

describe('builder checks', () => {
  it('1.4 with the default stack passes Δv and liftoff T/W', () => {
    const c = buildChecks(getLevel('1.4'), DEFAULT_VEHICLE)
    expect(c.find((x) => x.id === 'dv')!.ok).toBe(true)
    expect(c.find((x) => x.id === 'liftoffTwr')!.ok).toBe(true)
    expect(c.every((x) => x.ok)).toBe(true)
  })

  it('10.1 base stack fails liftoff T/W on Gravis and points at the boosters step', () => {
    const t = buildChecks(getLevel('10.1'), levelConfig(DEFAULT_VEHICLE, getLevel('10.1'))).find((x) => x.id === 'liftoffTwr')!
    expect(t.ok).toBe(false)
    expect(t.text).toMatch(/0\.99/) // the measured 10.1 number
    expect(t.fixStep).toBe('boosters')
    expect(t.why).toMatch(/T\/W = T \/ \(m g\)/)
  })

  it('10.1 with six heavy boosters and hydrolox lifts off', () => {
    const cfg: VehicleConfig = { ...DEFAULT_VEHICLE, heavyBoosters: 6, s2: { engineId: 'hydrolox', fuelFraction: 1 } }
    const c = buildChecks(getLevel('10.1'), cfg)
    expect(c.find((x) => x.id === 'liftoffTwr')!.ok).toBe(true)
  })

  it('a failing check always names a fix step (Review Focus 3)', () => {
    const c = buildChecks(getLevel('1.4'), { ...DEFAULT_VEHICLE, boosterCount: 0, s1: { engineId: 'kerolox', fuelFraction: 1 }, s2: { engineId: 'keroloxVac', fuelFraction: 0.05 } })
    expect(c.some((x) => !x.ok)).toBe(true)
    for (const x of c.filter((x) => !x.ok)) expect(x.fixStep).not.toBeNull()
  })

  it('fit: a telescope on a tug does not fit the fairing; direct it does', () => {
    const l = validateLevel({ ...getLevel('1.2'), build: { payloads: ['relay1', 'telescope'], deliveries: ['direct', 'tug'], boosters: ['standard'] } }, SITES, 'I')
    const onTug = buildChecks(l, { ...DEFAULT_VEHICLE, payloadId: 'telescope', tug: { fuelFraction: 1 } }).find((x) => x.id === 'fit')!
    expect(onTug.ok).toBe(false)
    expect(onTug.fixStep).toBe('delivery')
    expect(buildChecks(l, { ...DEFAULT_VEHICLE, payloadId: 'telescope' }).find((x) => x.id === 'fit')!.ok).toBe(true)
  })

  it('every check of every build level carries a one-line why with units', () => {
    for (const l of allLevels().filter(isBuildLevel)) {
      for (const x of buildChecks(l, levelConfig(DEFAULT_VEHICLE, l))) {
        expect(x.text.length).toBeGreaterThan(0)
        expect(x.why).not.toMatch(/\n/)
        expect(x.why).toMatch(/[=]/)
      }
    }
  })
})

describe('builder options', () => {
  it('levelConfig strips parts the level does not allow (Review Focus 2)', () => {
    const c = levelConfig({ ...DEFAULT_VEHICLE, boosterKind: 'liquid', tug: { fuelFraction: 1 }, payloadId: 'rover' }, getLevel('1.1'))
    expect(c.boosterKind ?? 'standard').toBe('standard')
    expect(c.tug).toBeUndefined()
    expect(c.payloadId).toBe('relay1')
    // A fixed-vehicle level keeps its exact vehicle.
    const f = levelConfig({ ...DEFAULT_VEHICLE, boosterKind: 'large', dispenser: { count: 3 }, baffles: true }, getLevel('2.1'))
    expect(f).toEqual(levelConfig(DEFAULT_VEHICLE, getLevel('2.1')))
  })

  it('every step of every build level offers at least one option (Review Focus 2, 3)', () => {
    for (const l of allLevels().filter(isBuildLevel)) {
      for (const s of builderSteps(l)) {
        if (s !== 'mission' && s !== 'review') expect(stepOptions(s, l, levelConfig(DEFAULT_VEHICLE, l)).length).toBeGreaterThan(0)
      }
    }
  })

  it('a config carrying parts the level does not allow still shows options, one of them selected', () => {
    const odd: VehicleConfig = { ...DEFAULT_VEHICLE, boosterKind: 'liquid', tug: { fuelFraction: 1 }, payloadId: 'rover', baffles: true }
    for (const l of allLevels().filter(isBuildLevel)) {
      for (const s of builderSteps(l)) {
        if (s === 'mission' || s === 'review' || s === 's1' || s === 's2') continue
        const o = stepOptions(s, l, odd)
        expect(o.length).toBeGreaterThan(0)
        expect(o.filter((x) => x.selected).length).toBe(1)
      }
    }
  })

  it('1.x offers standard boosters 0, 2 or 4, Relay-1 and direct insertion', () => {
    const l = getLevel('1.4')
    expect(stepOptions('boosters', l, DEFAULT_VEHICLE).map((o) => o.id)).toEqual(['none', 'standard-2', 'standard-4'])
    expect(stepOptions('payload', l, DEFAULT_VEHICLE).map((o) => o.id)).toEqual(['relay1'])
    expect(stepOptions('delivery', l, DEFAULT_VEHICLE).map((o) => o.id)).toEqual(['direct'])
    expect(stepOptions('s2', l, DEFAULT_VEHICLE).map((o) => o.id)).toEqual(['kerolox', 'keroloxVac'])
  })

  it('10.1 offers the heavy boosters; picking one replaces the standard pair', () => {
    const l = getLevel('10.1')
    const o = stepOptions('boosters', l, DEFAULT_VEHICLE)
    expect(o.map((x) => x.id)).toContain('heavy-6')
    const six = o.find((x) => x.id === 'heavy-6')!
    const c = levelConfig(six.apply(DEFAULT_VEHICLE), l)
    expect(c.heavyBoosters).toBe(6)
    expect(c.boosterCount).toBe(0)
    expect(stepOptions('boosters', l, six.apply(DEFAULT_VEHICLE)).find((x) => x.selected)!.id).toBe('heavy-6')
  })

  it('an option reports its mass and the stack Δv it gives, from the rocket equation', () => {
    const l = getLevel('1.4')
    const four = stepOptions('boosters', l, DEFAULT_VEHICLE).find((x) => x.id === 'standard-4')!
    const two = stepOptions('boosters', l, DEFAULT_VEHICLE).find((x) => x.id === 'standard-2')!
    expect(two.selected).toBe(true)
    expect(four.massKg).toBeCloseTo(2 * two.massKg, 6)
    expect(four.dvMs!).toBeGreaterThan(two.dvMs!)
  })

  it('a step whose every option fails says which other step fixes it (Review Focus 3)', () => {
    // Gravis with only the standard solids: no booster count lifts the stack.
    const l: LevelMeta = { ...getLevel('10.1'), build: { payloads: ['relay1'], deliveries: ['direct'], boosters: ['standard'] } }
    for (const o of stepOptions('boosters', l, DEFAULT_VEHICLE)) {
      expect(buildChecks(l, o.apply(DEFAULT_VEHICLE)).find((x) => x.id === 'liftoffTwr')!.ok).toBe(false)
    }
    const a = stepAdvice('boosters', l, DEFAULT_VEHICLE)
    expect(a).not.toBeNull()
    expect(a!.fixStep).not.toBe('boosters' satisfies BuilderStepId)
    expect(a!.text.length).toBeGreaterThan(10)
    // A step with a passing option needs no advice.
    expect(stepAdvice('boosters', getLevel('1.4'), DEFAULT_VEHICLE)).toBeNull()
  })
})

describe('build data', () => {
  it('the validator rejects unknown parts and a dispenser without smallsats', () => {
    const base = getLevel('1.2')
    expect(() => validateLevel({ ...base, build: { payloads: ['warp'], deliveries: ['direct'], boosters: [] } }, SITES, 'I')).toThrow(/build/)
    expect(() => validateLevel({ ...base, build: { payloads: ['relay1'], deliveries: ['dispenser'], boosters: [] } }, SITES, 'I')).toThrow(/smallsat/)
    expect(() => validateLevel({ ...base, build: { payloads: ['relay1'], deliveries: ['direct'], boosters: ['heavy'] } }, SITES, 'I')).toThrow(/heavy/)
    expect(() => validateLevel({ ...base, fluid: 'half' }, SITES, 'I')).toThrow(/fluid/)
    expect(validateLevel({ ...base, fluid: 'full' }, SITES, 'I').fluid).toBe('full')
  })
})
