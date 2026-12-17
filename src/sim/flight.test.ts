import { describe, expect, it } from 'vitest'
import { DEG } from './constants'
import { flyToOrbit } from './headless'

describe('headless autopilot flight, default stack, level 1.4 (3D)', () => {
  const { sim, outcome } = flyToOrbit()
  const el = sim.elements()
  const L = sim.state.losses

  it('reaches a 200 km circular orbit with e < 0.01', () => {
    expect(outcome).toBe('orbit')
    expect(el.e).toBeLessThan(0.01)
    expect(Math.abs(el.apAlt - 200_000)).toBeLessThan(5_000)
    expect(Math.abs(el.peAlt - 200_000)).toBeLessThan(5_000)
  })

  it('steers from the 28.5° pad into the 51.6° plane', () => {
    expect(Math.abs(el.inc / DEG - 51.6)).toBeLessThan(0.1)
  })

  it('keeps ascent losses under the 1.80 km/s allowance and leaves margin', () => {
    expect(L.gravity + L.drag + L.steering).toBeLessThan(1_800)
    expect(sim.remainingDeltaV().total).toBeGreaterThan(0)
  })

  it('keeps the bending load inside the structural limit (load relief through Max-Q)', () => {
    expect(sim.state.failure).toBeNull()
    expect(sim.state.qAlphaMax / DEG).toBeLessThan(100_000)
  })

  it('logs the breakpoint events in flight order', () => {
    const order = ['liftoff', 'maxq', 'booster-sep', 'meco', 'stage-sep', 'fairing-sep', 'seco']
    const firsts = order.map((t) => sim.state.events.findIndex((e) => e.type === t))
    expect(firsts.every((i) => i >= 0)).toBe(true)
    expect([...firsts].sort((a, b) => a - b)).toEqual(firsts)
  })

  it('drops the boosters and Stage 1 back to the ground', () => {
    const spent = sim.state.debris.filter((d) => d.kind === 'booster' || d.kind === 's1')
    expect(spent.length).toBe(3)
    for (const d of spent) expect(d.landed).toBe(true)
  })
})

describe('due-east launch', () => {
  it('a 28.5° target from a 28.5° pad flies east and keeps i ≈ 28.5°', () => {
    const { sim, outcome } = flyToOrbit({ sim: { inclinationDeg: 28.5 } })
    expect(outcome).toBe('orbit')
    expect(Math.abs(sim.elements().inc / DEG - 28.5)).toBeLessThan(0.15)
  })
})
