import { describe, expect, it } from 'vitest'
import { BUILD_KEY, BUILDER_KEY, loadBuilderUi, parseBuild, saveBuilderUi } from '@/game/save'
import { DEFAULT_VEHICLE, type VehicleConfig } from '@/sim/vehicle'
import { rehydrateDesignForTest } from './design'

const memory = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init))
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m }
}

describe('design store rehydration (Review Focus 1)', () => {
  it('loads a pre-builder saved design with defaults', () => {
    // A save from before the builder: a plain build, no builder key, none of the new fields.
    const old = { payloadId: 'relay1', s2: { engineId: 'hydrolox', fuelFraction: 0.8 }, s1: { engineId: 'kerolox', fuelFraction: 1 }, boosterCount: 4 }
    const s = rehydrateDesignForTest(memory({ [BUILD_KEY]: JSON.stringify(old) }))
    expect(s.builderStep).toBe('mission')
    expect(s.freeBuild).toBe(false)
    expect(s.config.boosterKind ?? 'standard').toBe('standard')
    expect(s.config.tug).toBeUndefined()
    expect(s.config.dispenser).toBeUndefined()
    expect(s.config.s2).toEqual({ engineId: 'hydrolox', fuelFraction: 0.8 })
    expect(s.config.boosterCount).toBe(4)
  })

  it('an empty browser starts on the default stack at the first step', () => {
    const s = rehydrateDesignForTest(memory())
    expect(s.config).toEqual(DEFAULT_VEHICLE)
    expect(s.savedConfig).toBeNull()
    expect(s.builderStep).toBe('mission')
    expect(s.freeBuild).toBe(false)
  })

  it('a builder save missing keys or carrying bad ones merges the defaults', () => {
    expect(rehydrateDesignForTest(memory({ [BUILDER_KEY]: JSON.stringify({ freeBuild: true }) }))).toMatchObject({ builderStep: 'mission', freeBuild: true })
    expect(rehydrateDesignForTest(memory({ [BUILDER_KEY]: JSON.stringify({ builderStep: 'warp', freeBuild: 'yes' }) }))).toMatchObject({ builderStep: 'mission', freeBuild: false })
    expect(rehydrateDesignForTest(memory({ [BUILDER_KEY]: '{not json' }))).toMatchObject({ builderStep: 'mission', freeBuild: false })
    expect(rehydrateDesignForTest(undefined)).toMatchObject({ builderStep: 'mission', freeBuild: false, config: DEFAULT_VEHICLE })
  })

  it('keeps the builder step and the new parts across a reload', () => {
    const st = memory()
    saveBuilderUi({ builderStep: 'boosters', freeBuild: true }, st)
    expect(loadBuilderUi(st)).toEqual({ builderStep: 'boosters', freeBuild: true })
    const cfg: VehicleConfig = { ...DEFAULT_VEHICLE, payloadId: 'comsat', boosterKind: 'liquid', tug: { fuelFraction: 0.6 }, baffles: true, heavyBoosters: 4 }
    st.setItem(BUILD_KEY, JSON.stringify(cfg))
    expect(rehydrateDesignForTest(st).config).toEqual(cfg)
  })

  it('drops bad builder parts from a save without losing the build', () => {
    const bad = { ...DEFAULT_VEHICLE, payloadId: 'warp', boosterKind: 'antimatter', tug: { fuelFraction: 3 }, dispenser: { count: 9 }, heavyBoosters: 5 }
    expect(parseBuild(bad)).toEqual(DEFAULT_VEHICLE)
  })
})
