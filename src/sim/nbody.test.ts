import { describe, expect, it } from 'vitest'
import {
  angularMomentum, binaryPositions, binaryState, circumbinaryStability, holmanWiegertP, holmanWiegertS,
  linearMomentum, NBody, toBarycentre, totalEnergy, type NBodySystem,
} from './nbody'
import { propagateKepler } from './orbit'
import type { Vec3 } from './vec3'

describe('n-body integrator', () => {
  it('two bodies: energy to 1e-9 over 100 orbits, and the relative orbit matches Kepler', () => {
    const sys: NBodySystem = { mu: new Float64Array([1, 0.001]), particles: 0 }
    // Relative orbit a = 1, e = 0.5, starting at periapsis.
    const e = 0.5, rp = 1 - e, vp = Math.sqrt((1.001 * (1 + e)) / rp)
    const y0 = new Float64Array([0, 0, 0, 0, 0, 0, rp, 0, 0, 0, vp, 0])
    toBarycentre(sys, y0)
    const nb = new NBody(sys, y0, { rtol: 1e-12, atol: 1e-14 })
    const E0 = totalEnergy(sys, nb.y)
    const T = 2 * Math.PI / Math.sqrt(1.001)
    nb.advance(10.3 * T)
    const rel: Vec3 = [nb.y[6]! - nb.y[0]!, nb.y[7]! - nb.y[1]!, nb.y[8]! - nb.y[2]!]
    const r: Vec3 = [0, 0, 0], v: Vec3 = [0, 0, 0]
    propagateKepler([rp, 0, 0], [0, vp, 0], 10.3 * T, 1.001, r, v)
    for (let i = 0; i < 3; i++) expect(rel[i]!).toBeCloseTo(r[i]!, 7)
    nb.advance(89.7 * T)
    expect(Math.abs((totalEnergy(sys, nb.y) - E0) / E0)).toBeLessThan(1e-9)
  })

  it('the figure-eight three-body choreography returns after one period (Chenciner & Montgomery 2000)', () => {
    // Equal masses, G = 1; initial conditions from Simó (2002), period 6.32591398.
    const x1 = 0.97000436, y1 = -0.24308753, vx3 = -0.93240737, vy3 = -0.86473146
    const sys: NBodySystem = { mu: new Float64Array([1, 1, 1]), particles: 0 }
    const y0 = new Float64Array([
      x1, y1, 0, -vx3 / 2, -vy3 / 2, 0,
      -x1, -y1, 0, -vx3 / 2, -vy3 / 2, 0,
      0, 0, 0, vx3, vy3, 0,
    ])
    const nb = new NBody(sys, y0, { rtol: 1e-12, atol: 1e-14 })
    const E0 = totalEnergy(sys, y0)
    nb.advance(6.32591398)
    for (let i = 0; i < 18; i++) expect(Math.abs(nb.y[i]! - y0[i]!)).toBeLessThan(2e-6)
    expect(Math.abs(totalEnergy(sys, nb.y) - E0)).toBeLessThan(1e-11)
    // Momentum and angular momentum stay zero.
    for (const c of linearMomentum(sys, nb.y)) expect(Math.abs(c)).toBeLessThan(1e-12)
    for (const c of angularMomentum(sys, nb.y)) expect(Math.abs(c)).toBeLessThan(1e-12)
  })

  it('test particles feel the bodies but do not pull back', () => {
    const sys: NBodySystem = { mu: new Float64Array([1]), particles: 1 }
    const nb = new NBody(sys, [0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0], { rtol: 1e-12, atol: 1e-14 })
    nb.advance(Math.PI) // half a circular orbit
    expect(nb.y[6]!).toBeCloseTo(-1, 8)
    expect(nb.y[0]!).toBe(0)
  })

  it('a binary from binaryState follows the Kepler positions', () => {
    const b = { muTotal: 1, a: 1, e: 0.3, q: 0.3 }
    const sys: NBodySystem = { mu: new Float64Array([0.7, 0.3]), particles: 0 }
    const nb = new NBody(sys, binaryState(b), { rtol: 1e-12, atol: 1e-14 })
    nb.advance(2.2)
    const p = binaryPositions(b, 2.2, new Float64Array(4))
    expect(nb.y[0]!).toBeCloseTo(p[0]!, 8)
    expect(nb.y[1]!).toBeCloseTo(p[1]!, 8)
    expect(nb.y[6]!).toBeCloseTo(p[2]!, 8)
    expect(nb.y[7]!).toBeCloseTo(p[3]!, 8)
  })
})

describe('circumbinary stability (Holman & Wiegert 1999)', () => {
  it('the P-type fit: 2.39 a_b for equal stars on a circle, 3.18 at e = 0.3', () => {
    expect(holmanWiegertP(0.5, 0)).toBeCloseTo(2.3875, 4)
    expect(holmanWiegertP(0.5, 0.3)).toBeCloseTo(3.181, 3)
    expect(holmanWiegertS(0.5, 0)).toBeCloseTo(0.274, 3)
  })

  it('Kepler-16b orbits 9% beyond the critical radius (Doyle et al. 2011)', () => {
    // M_A 0.6897, M_B 0.20255 M☉; a_bin 0.22431 AU, e_bin 0.15944; planet a 0.7048 AU.
    const q = 0.20255 / (0.6897 + 0.20255)
    const ac = holmanWiegertP(q, 0.15944) * 0.22431
    expect(ac).toBeCloseTo(0.645, 2)
    expect(0.7048 / ac).toBeCloseTo(1.09, 2)
  })

  it('a direct scan reproduces the fit for μ = 0.5, e = 0 within 5% (300 binary periods, 8 phases)', () => {
    const r = circumbinaryStability(0.5, 0, { aRatios: [2.0, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6] })
    expect(Math.abs(r.critical / holmanWiegertP(0.5, 0) - 1)).toBeLessThan(0.05)
    expect(r.survival[0]).toBeLessThan(1)
  }, 60_000)

  it('…and for μ = 0.5, e = 0.3 within 5%', () => {
    const r = circumbinaryStability(0.5, 0.3, { aRatios: [2.8, 2.9, 3.0, 3.1, 3.2, 3.3, 3.4] })
    expect(Math.abs(r.critical / holmanWiegertP(0.5, 0.3) - 1)).toBeLessThan(0.05)
  }, 60_000)

  it('Kepler-16b survives at 3.14 a_b; a planet at 2.4 a_b does not', () => {
    const q = 0.20255 / (0.6897 + 0.20255)
    const r = circumbinaryStability(q, 0.15944, { aRatios: [2.4, 0.7048 / 0.22431] })
    expect(r.survival[0]).toBeLessThan(1)
    expect(r.survival[1]).toBe(1)
  }, 60_000)
})
