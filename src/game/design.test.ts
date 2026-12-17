import { describe, expect, it } from 'vitest'
import { flyToOrbit } from '@/sim/headless'
import { DEFAULT_VEHICLE } from '@/sim/vehicle'
import { autoSize, evaluateBuild } from './autosize'
import { getLevel, levelNeed } from './levels'
import { loadBuild, parseBuild, saveBuild } from './save'

const need = levelNeed(getLevel('1.4'))!.total

describe('level 1.4 Need', () => {
  it('is 9.30 km/s from level data', () => {
    expect(need / 1000).toBeCloseTo(9.3, 2)
  })

  it('leaves the default stack at ★ (margin ≈ 7.5%, like the mockup)', () => {
    const { margin } = evaluateBuild(DEFAULT_VEHICLE, need)
    expect(margin).toBeGreaterThan(0)
    expect(margin).toBeLessThan(0.1)
    expect(margin * 100).toBeCloseTo(7.5, 0)
  })
})

describe('autoSize', () => {
  const res = autoSize(DEFAULT_VEHICLE, need, { minTWR: 1.2, targetMargin: 0.1 })

  it('finds a build with ≥ 10% margin and TWR ≥ 1.2, engines unchanged', () => {
    expect(res.ok).toBe(true)
    expect(res.stats.margin).toBeGreaterThanOrEqual(0.1)
    expect(res.stats.twr).toBeGreaterThanOrEqual(1.2)
    expect(res.config.s1.engineId).toBe(DEFAULT_VEHICLE.s1.engineId)
    expect(res.config.s2.engineId).toBe(DEFAULT_VEHICLE.s2.engineId)
  })

  it('is locally minimal: one percent less fuel in either stage misses the margin', () => {
    for (const stage of ['s1', 's2'] as const) {
      const f = res.config[stage].fuelFraction
      if (f === 0) continue
      const less = { ...res.config, [stage]: { ...res.config[stage], fuelFraction: f - 0.01 } }
      const st = evaluateBuild(less, need)
      expect(st.margin >= 0.1 && st.twr >= 1.2 && st.budget.mass < res.stats.budget.mass).toBe(false)
    }
  })

  it('produces a build the autopilot flies to orbit', () => {
    const { sim, outcome } = flyToOrbit({ vehicle: res.config })
    expect(outcome).toBe('orbit')
    expect(sim.elements().e).toBeLessThan(0.01)
    expect(sim.remainingDeltaV().total).toBeGreaterThan(0)
  })

  it('reports failure when no build can reach the margin', () => {
    const r = autoSize(DEFAULT_VEHICLE, need * 2, { minTWR: 1.2, targetMargin: 0.1 })
    expect(r.ok).toBe(false)
    expect(r.config).toBe(DEFAULT_VEHICLE)
  })
})

describe('build save', () => {
  it('round-trips through storage and rejects bad data', () => {
    const store = new Map<string, string>()
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) }
    const cfg = { ...DEFAULT_VEHICLE, boosterCount: 4 as const, s1: { engineId: 'kerolox' as const, fuelFraction: 0.5 } }
    expect(saveBuild(cfg, storage)).toBe(true)
    expect(loadBuild(storage)).toEqual(cfg)
    expect(parseBuild({ ...cfg, boosterCount: 3 })).toBeNull()
    expect(parseBuild({ ...cfg, s1: { engineId: 'solid', fuelFraction: 1 } })).toBeNull()
    expect(parseBuild({ ...cfg, s2: { engineId: 'warp', fuelFraction: 1 } })).toBeNull()
    expect(parseBuild('nope')).toBeNull()
  })

  it('keeps a kick motor load, and drops a bad one without losing the build', () => {
    const cfg = { ...DEFAULT_VEHICLE, kick: { fuelFraction: 0.549 } }
    expect(parseBuild(JSON.parse(JSON.stringify(cfg)))).toEqual(cfg)
    expect(parseBuild({ ...cfg, kick: { fuelFraction: 2 } })).toEqual(DEFAULT_VEHICLE)
  })
})
