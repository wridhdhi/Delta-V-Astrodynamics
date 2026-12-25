import { describe, expect, it } from 'vitest'
import { gravityGradientTorque, quadrupoleForce, stationLoads, type Station } from './extendedGravity'
import { quatFromAxisAngle, type Vec3 } from './vec3'

const MU = 8.7366 // Pebble, m³/s²
const L = 50
const M = 100_000
const R = 300

/** A uniform rod of N point masses along unit vector d, centred on the centre of mass. */
function rod(d: Readonly<Vec3>, n = 4000): Station[] {
  const out: Station[] = []
  for (let i = 0; i < n; i++) {
    const s = -L / 2 + (L * (i + 0.5)) / n
    out.push({ m: M / n, p: [s * d[0], s * d[1], s * d[2]] })
  }
  return out
}

describe('extended-body gravity (Act XI · 38 Pebble)', () => {
  it('a 50 m rod at 45° to the vertical, 300 m out: the gradient torque matches (3μ/r³) I sinθ cosθ within 1%', () => {
    const th = Math.PI / 4
    const d: Vec3 = [Math.cos(th), Math.sin(th), 0]
    const F: Vec3 = [0, 0, 0], T: Vec3 = [0, 0, 0]
    stationLoads(MU, [R, 0, 0], rod(d), F, T)
    const I = (M * L * L) / 12
    const analytic = ((3 * MU) / R ** 3) * I * Math.sin(th) * Math.cos(th)
    expect(Math.abs(T[2])).toBeGreaterThan(0)
    expect(Math.abs(Math.abs(T[2]) - analytic) / analytic).toBeLessThan(0.01)
    // The formula the sim flies, with the rod as the body: body +y along the rod, turned 45° from +x about z.
    const q = quatFromAxisAngle([0, 0, 1], th - Math.PI / 2)
    const tb = gravityGradientTorque(MU, [R, 0, 0], q, [I, 0, I], [0, 0, 0])
    expect(Math.abs(Math.hypot(tb[0], tb[1], tb[2]) - analytic) / analytic).toBeLessThan(1e-9)
    // Restoring: both turn the rod back toward the radial line (torque about −z for a rod tilted toward +y).
    expect(Math.sign(T[2])).toBe(-1)
  })

  it('the quadrupole force on the rod matches the station sum (radial and tilted)', () => {
    for (const th of [0, Math.PI / 4, Math.PI / 2]) {
      const d: Vec3 = [Math.cos(th), Math.sin(th), 0]
      const F: Vec3 = [0, 0, 0], T: Vec3 = [0, 0, 0]
      stationLoads(MU, [R, 0, 0], rod(d), F, T)
      const point = (-MU * M) / (R * R)
      const I = (M * L * L) / 12
      const q = quatFromAxisAngle([0, 0, 1], th - Math.PI / 2)
      const fq = quadrupoleForce(MU, [R, 0, 0], q, [I, 0, I], [0, 0, 0])
      // The exact extra pull over the point mass, against the second-order term (third order: (L/2r)³ ≈ 6e-4 of it).
      const extra = F[0] - point
      expect(Math.abs(fq[0] - extra) / Math.abs(extra)).toBeLessThan(0.02)
      expect(Math.abs(fq[1] - F[1])).toBeLessThan(0.02 * Math.abs(extra) + 1e-12)
    }
  })
})
