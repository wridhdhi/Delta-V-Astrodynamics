import { describe, expect, it } from 'vitest'
import { DEFAULT_VEHICLE } from '@/sim/vehicle'
import {
  decodeSaveCode,
  EMPTY_PROGRESS,
  encodeSaveCode,
  loadProgress,
  parseProgress,
  recordFlight,
  saveProgress,
  totalStars,
} from './progress'

function memoryStorage() {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }
}

describe('progress', () => {
  it('keeps the best stars and margin, and counts attempts', () => {
    let p = recordFlight(EMPTY_PROGRESS, '1.4', 0, null)
    p = recordFlight(p, '1.4', 2, 0.12)
    p = recordFlight(p, '1.4', 1, 0.05)
    expect(p.levels['1.4']).toEqual({ stars: 2, completed: true, attempts: 3, bestMargin: 0.12 })
    expect(totalStars(p)).toBe(2)
  })

  it('round-trips through storage', () => {
    const st = memoryStorage()
    const p = recordFlight(EMPTY_PROGRESS, '1.4', 3, 0.2)
    expect(saveProgress(p, st)).toBe(true)
    expect(loadProgress(st)).toEqual(p)
  })

  it('falls back to empty progress on bad storage data', () => {
    const st = memoryStorage()
    st.setItem('deltav.progress.v1', '{not json')
    expect(loadProgress(st)).toEqual(EMPTY_PROGRESS)
  })

  it('drops invalid levels from untrusted data', () => {
    const p = parseProgress({
      v: 1,
      levels: { '1.4': { stars: 2, attempts: 4 }, '1.1': { stars: 9 }, '<script>': { stars: 1 } },
    })
    expect(Object.keys(p!.levels)).toEqual(['1.4'])
    expect(p!.levels['1.4']!.completed).toBe(true)
  })
})

describe('save code', () => {
  it('round-trips progress and build', () => {
    const p = recordFlight(EMPTY_PROGRESS, '1.4', 2, 0.11)
    const build = { ...DEFAULT_VEHICLE, boosterCount: 4 as const, s1: { engineId: 'kerolox' as const, fuelFraction: 0.83 } }
    const code = encodeSaveCode(p, build)
    expect(code.startsWith('DV1-')).toBe(true)
    const back = decodeSaveCode(`  ${code.slice(0, 20)}\n${code.slice(20)}  `)
    expect(back).toEqual({ ok: true, progress: p, build })
  })

  it('rejects junk with a reason', () => {
    expect(decodeSaveCode('hello').ok).toBe(false)
    expect(decodeSaveCode('DV1-@@@@').ok).toBe(false)
    const bad = 'DV1-' + btoa(JSON.stringify({ v: 1, progress: { v: 1, levels: {} }, build: { s1: 'x' } }))
    const r = decodeSaveCode(bad)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toMatch(/rocket/)
  })
})
