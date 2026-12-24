import { describe, expect, it } from 'vitest'
import { MU, R_EARTH } from './constants'
import { absoluteState, cwPhi, cwPropagate, cwTwoImpulse, hillFrame, relativeState } from './cw'
import { propagateKepler, stateFromElements } from './orbit'
import { len3, vec3, type Vec3 } from './vec3'

const a = R_EARTH + 420e3
const n = Math.sqrt(MU / a ** 3)

function target(): { r: Vec3; v: Vec3 } {
  const r = vec3(), v = vec3()
  stateFromElements(a, 0, 0.9, 0.4, 0, 0.3, MU, r, v)
  return { r, v }
}

describe('Clohessy–Wiltshire relative motion', () => {
  it('Hill frame round trip: relative → absolute → relative', () => {
    const t = target()
    const rel = { r: [120, -340, 25] as Vec3, v: [0.1, -0.2, 0.05] as Vec3 }
    const abs = absoluteState(rel, t.r, t.v)
    const back = relativeState(abs.r, abs.v, t.r, t.v)
    for (let i = 0; i < 3; i++) {
      expect(back.r[i]).toBeCloseTo(rel.r[i]!, 6)
      expect(back.v[i]).toBeCloseTo(rel.v[i]!, 9)
    }
    expect(hillFrame(t.r, t.v).omega).toBeCloseTo(n, 12)
  })

  it('a point behind on the same circle stays put; one 1 km lower drifts ahead at 1.5·n·Δr', () => {
    const still = cwPropagate({ r: [0, -200, 0], v: [0, 0, 0] }, n, 3000)
    expect(still.r[1]).toBeCloseTo(-200, 9)
    // Lower circular orbit: ẏ = −(3/2) n x.
    const low = cwPropagate({ r: [-1000, 0, 0], v: [0, 1.5 * n * 1000, 0] }, n, 600)
    expect(low.r[0]).toBeCloseTo(-1000, 6)
    expect(low.r[1]).toBeCloseTo(1.5 * n * 1000 * 600, 6)
  })

  it('agrees with two-body motion to a few cm over 10 min at 200 m, to under 0.5% at 3 km', () => {
    const t = target()
    for (const [rel, tol] of [
      [{ r: [0, -200, 0] as Vec3, v: [0.02, 0.15, -0.01] as Vec3 }, 0.05],
      [{ r: [-500, -3000, 100] as Vec3, v: [0, 1.0, 0] as Vec3 }, 0.005 * 3000],
    ] as const) {
      const abs = absoluteState(rel, t.r, t.v)
      const rc = vec3(), vc = vec3(), rt = vec3(), vt = vec3()
      propagateKepler(abs.r, abs.v, 600, MU, rc, vc)
      propagateKepler(t.r, t.v, 600, MU, rt, vt)
      const truth = relativeState(rc, vc, rt, vt)
      const lin = cwPropagate(rel, n, 600)
      expect(len3([truth.r[0] - lin.r[0], truth.r[1] - lin.r[1], truth.r[2] - lin.r[2]])).toBeLessThan(tol)
    }
  })

  it('Φ(0) is the identity and the two-impulse transfer lands on its aim point', () => {
    const p = cwPhi(n, 0)
    expect(p.rr).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1])
    const rel = { r: [-400, -3000, 50] as Vec3, v: [0, 0.9, 0] as Vec3 }
    const tr = cwTwoImpulse(rel, [0, -200, 0], n, 1500)!
    const end = cwPropagate({ r: rel.r, v: tr.v0 }, n, 1500)
    expect(len3([end.r[0], end.r[1] + 200, end.r[2]])).toBeLessThan(1e-6)
    expect(len3([end.v[0] + tr.dv2[0], end.v[1] + tr.dv2[1], end.v[2] + tr.dv2[2]])).toBeLessThan(1e-9)
  })
})
