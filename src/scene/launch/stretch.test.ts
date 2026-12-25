import { afterEach, describe, expect, it } from 'vitest'
import { directionToDisplay, toDisplay } from '@/game/flightMath'
import { R_EARTH } from '@/sim/constants'
import type { Vec3 } from '@/sim/vec3'
import { putStretchedPath, resetViewBody, setStretchBody, stretchDirection, stretchPoint, view } from './view'

afterEach(() => {
  view.k = 1
  view.anchor[0] = view.anchor[1] = view.anchor[2] = 0
  resetViewBody()
})

describe('Altitude stretch about any body', () => {
  it('matches the Earth view mapping about the Earth', () => {
    resetViewBody()
    view.k = 5
    const p: Vec3 = [R_EARTH + 400e3, 2e5, -1e5]
    const a = stretchPoint(p, [0, 0, 0])
    const b = toDisplay(p, 5, [0, 0, 0])
    for (let i = 0; i < 3; i++) expect(a[i]).toBeCloseTo(b[i]!, 3)
    view.craftTrue[0] = p[0]
    view.craftTrue[1] = p[1]
    view.craftTrue[2] = p[2]
    const d: Vec3 = [0.3, 0.9, 0.1]
    const da = stretchDirection(d, [0, 0, 0])
    const db = directionToDisplay(p, d, 5, [0, 0, 0])
    for (let i = 0; i < 3; i++) expect(da[i]).toBeCloseTo(db[i]!, 9)
  })

  it('lifts a low orbit about another body k times higher, and leaves the surface where it is', () => {
    const c: Vec3 = [3, -2, 0]
    setStretchBody(c, 0.5)
    view.k = 5
    const q = stretchPoint([3.6, -2, 0], [0, 0, 0])
    expect(q[0] - c[0]).toBeCloseTo(0.5 + 5 * 0.1, 12)
    const g = stretchPoint([3, -1.5, 0], [0, 0, 0])
    expect(g[1]).toBeCloseTo(-1.5, 12)
  })

  it('draws sparse samples on a low orbit as an arc above the limb, not a chord through the body', () => {
    setStretchBody([0, 0, 0], 1)
    view.k = 5
    const r = 1.05
    const src = new Float64Array([r, 0, 0, 0, r, 0])
    const out = new Float64Array(3 * 64)
    const n = putStretchedPath(src, 0, 2, [-r, 0, 0], out)
    expect(n).toBeGreaterThan(30)
    for (let i = 0; i < n; i++) expect(Math.hypot(out[3 * i]!, out[3 * i + 1]!)).toBeCloseTo(1 + 5 * 0.05, 9)
  })

  it('keeps the newest points when the buffer fills, and draws samples as they are when not stretched', () => {
    setStretchBody([0, 0, 0], 1)
    view.k = 1
    const src = new Float64Array([2, 0, 0, 0, 2, 0, -2, 0, 0])
    const out = new Float64Array(3 * 2)
    expect(putStretchedPath(src, 0, 3, null, out)).toBe(2)
    expect([...out]).toEqual([0, 2, 0, -2, 0, 0])
  })
})
