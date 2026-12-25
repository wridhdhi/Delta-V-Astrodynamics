import { describe, expect, it } from 'vitest'
import { BODIES } from '@/sim/bodies'
import { STOP_HALF_HEIGHT } from './view'
import { stopHalfHeight, stopZoom, voyageStops } from './zoomStops'

describe('zoom stops', () => {
  it('hits each stop and inverts between them', () => {
    const s = voyageStops('moon')
    for (let z = 0; z <= 4; z++) expect(stopHalfHeight(s, z)).toBeCloseTo(s[z]!, 6)
    for (const z of [0.3, 1.5, 2.25, 3.9]) expect(stopZoom(s, stopHalfHeight(s, z))).toBeCloseTo(z, 9)
  })

  it('frames the Earth at Orbit as the Earth Launch view does', () => {
    const s = voyageStops('earth')
    expect(s[2]).toBeCloseTo(STOP_HALF_HEIGHT[2], -3)
    expect(s[1]).toBeCloseTo(STOP_HALF_HEIGHT[1], -3)
  })

  it('opens out to the sphere of influence, and to the parent for a moon', () => {
    for (const id of ['earth', 'mars', 'jupiter', 'moon'] as const) {
      const s = voyageStops(id)
      for (let i = 1; i < 5; i++) expect(s[i]!).toBeGreaterThan(s[i - 1]!)
      expect(s[4]).toBeGreaterThanOrEqual(1.3 * BODIES[id].soi)
    }
    expect(voyageStops('moon')[4]).toBeGreaterThan(BODIES.moon.orbit!.a)
  })
})
