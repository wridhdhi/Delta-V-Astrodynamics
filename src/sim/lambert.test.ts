import { describe, expect, it } from 'vitest'
import { MU, R_EARTH } from './constants'
import { solveLambert, stumpff } from './lambert'
import { hohmann, propagateKepler, stateFromElements } from './orbit'
import { len3, vec3, type Vec3 } from './vec3'

const MU_KM = 398_600
const km = (v: Vec3): Vec3 => [v[0] * 1000, v[1] * 1000, v[2] * 1000]

describe('Lambert solver (universal variables)', () => {
  it('Stumpff functions meet their series at ψ = 0 and their closed forms either side', () => {
    expect(stumpff(0).c2).toBeCloseTo(0.5, 12)
    expect(stumpff(0).c3).toBeCloseTo(1 / 6, 12)
    expect(stumpff(1).c2).toBeCloseTo(1 - Math.cos(1), 12)
    expect(stumpff(-1).c3).toBeCloseTo(Math.sinh(1) - 1, 12)
    // Continuous across the series switch.
    expect(stumpff(1.0001e-3).c2).toBeCloseTo(stumpff(0.9999e-3).c2 - 0.0002e-3 / 24, 11)
  })

  it('Curtis example 5.2: r1 = (5000, 10000, 2100) km to r2 = (−14600, 2500, 7000) km in one hour', () => {
    const s = solveLambert(km([5000, 10000, 2100]), km([-14600, 2500, 7000]), 3600, MU_KM * 1e9)!
    expect(s).not.toBeNull()
    const v1 = s.v1.map((x) => x / 1000), v2 = s.v2.map((x) => x / 1000)
    expect(v1[0]).toBeCloseTo(-5.9925, 3)
    expect(v1[1]).toBeCloseTo(1.9254, 3)
    expect(v1[2]).toBeCloseTo(3.2456, 3)
    expect(v2[0]).toBeCloseTo(-3.3125, 3)
    expect(v2[1]).toBeCloseTo(-4.1966, 3)
    expect(v2[2]).toBeCloseTo(-0.38529, 3)
    // Curtis: a = 20,002.9 km, e = 0.4335.
    expect(s.a / 1000).toBeCloseTo(20_002.9, -1)
  })

  it('Vallado example 7-5: short way, r1 = (15945.34, 0, 0) km, r2 = (12214.83899, 10249.46731, 0) km, 76 min', () => {
    const s = solveLambert(km([15945.34, 0, 0]), km([12214.83899, 10249.46731, 0]), 76 * 60, 398_600.4418e9)!
    expect(s.v1[0] / 1000).toBeCloseTo(2.058913, 4)
    expect(s.v1[1] / 1000).toBeCloseTo(2.915965, 4)
    expect(s.v2[0] / 1000).toBeCloseTo(-3.451565, 4)
    expect(s.v2[1] / 1000).toBeCloseTo(0.910315, 4)
  })

  it('round trip: the velocity it returns flies from r1 to r2 in the time asked, short and long way', () => {
    const r1 = vec3(), v0 = vec3()
    stateFromElements(R_EARTH + 400e3, 0.01, 0.9, 0.3, 0.2, 0.4, MU, r1, v0)
    for (const [tof, nuDeg] of [
      [1200, 70],
      [3000, 160],
      [4200, 250],
      [5000, 330],
    ] as const) {
      const r2 = vec3(), v2 = vec3()
      stateFromElements(R_EARTH + 450e3, 0.002, 0.9, 0.3, 0.2, 0.4 + (nuDeg * Math.PI) / 180, MU, r2, v2)
      const h: Vec3 = [Math.sin(0.9) * Math.sin(0.3), -Math.sin(0.9) * Math.cos(0.3), Math.cos(0.9)]
      const s = solveLambert(r1, r2, tof, MU, h)!
      expect(s).not.toBeNull()
      const r = vec3(), v = vec3()
      propagateKepler(r1, s.v1, tof, MU, r, v)
      expect(len3([r[0] - r2[0], r[1] - r2[1], r[2] - r2[2]])).toBeLessThan(1e-3)
      expect(len3([v[0] - s.v2[0], v[1] - s.v2[1], v[2] - s.v2[2]])).toBeLessThan(1e-6)
    }
  })

  it('half an ellipse between two circles nearly 180° apart is the Hohmann transfer', () => {
    const r1 = R_EARTH + 350e3, r2 = R_EARTH + 400e3
    const h = hohmann(r1, r2, MU)
    const ang = Math.PI - 1e-4
    const a = (r1 + r2) / 2
    const tof = Math.PI * Math.sqrt(a ** 3 / MU)
    const s = solveLambert([r1, 0, 0], [r2 * Math.cos(ang), r2 * Math.sin(ang), 0], tof, MU)!
    const vc1 = Math.sqrt(MU / r1), vc2 = Math.sqrt(MU / r2)
    const dv1 = len3([s.v1[0], s.v1[1] - vc1, s.v1[2]])
    const dv2 = len3([s.v2[0] + vc2 * Math.sin(ang), s.v2[1] - vc2 * Math.cos(ang), s.v2[2]])
    expect(dv1 + dv2).toBeCloseTo(h.total, 0)
  })

  it('no transfer for a zero time or exactly opposite points', () => {
    expect(solveLambert([7e6, 0, 0], [0, 7e6, 0], 0, MU)).toBeNull()
    expect(solveLambert([7e6, 0, 0], [-7e6, 0, 0], 3000, MU)).toBeNull()
  })
})
