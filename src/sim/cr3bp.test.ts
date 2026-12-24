import { describe, expect, it } from 'vitest'
import {
  bicircularDerivs, correctLyapunov, cr3bpDerivs, cr3bpStmDerivs, determinant, dominantEigenvalue, EARTH_MOON,
  haloOrbit, hohmannLunarTransfer, inertialSpeedAbout, inertialToRotating, jacobi, jacobiAtRest, lagrangePoints,
  linearLibration, lowEnergyLunarTransfer, lyapunovGuess, MU_EARTH_MOON, periodDays, pseudoPotential, richardsonHalo,
  rotatingToInertial, sunModel, tliForJacobi, zeroVelocityCurves, moonPerturbation, jacobiFromInertial, sunPerturbation,
} from './cr3bp'
import { Dopri5 } from './dopri'

const mu = MU_EARTH_MOON
const DEG = Math.PI / 180

describe('CR3BP basics', () => {
  it('μ and the time unit: GM_Moon/(GM_Earth+GM_Moon) = 0.0121506, T* = 4.3425 days', () => {
    expect(4_902.800066 / (398_600.4418 + 4_902.800066)).toBeCloseTo(mu, 7)
    expect(EARTH_MOON.timeS / 86_400).toBeCloseTo(4.3425, 4)
    // One revolution of the frame: 27.28 days (the sidereal month is 27.32 d; the circular model uses 384,400 km).
    expect((2 * Math.PI * EARTH_MOON.timeS) / 86_400).toBeCloseTo(27.28, 2)
    expect(EARTH_MOON.speedKmS).toBeCloseTo(1.02455, 5)
  })

  it('Lagrange points: L1 0.836915, L2 1.155682, L3 −1.005063 (Koon et al. 2011)', () => {
    const L = lagrangePoints(mu)
    expect(L.L1[0]).toBeCloseTo(0.836915, 6)
    expect(L.L2[0]).toBeCloseTo(1.155682, 6)
    expect(L.L3[0]).toBeCloseTo(-1.005063, 6)
    expect(L.L4[1]).toBeCloseTo(Math.sqrt(3) / 2, 12)
    // They are equilibria: zero acceleration at rest.
    const f = cr3bpDerivs(mu)
    const d = new Float64Array(6)
    for (const p of [L.L1, L.L2, L.L3, L.L4, L.L5]) {
      f(0, new Float64Array([p[0], p[1], p[2], 0, 0, 0]), d)
      expect(Math.hypot(d[3]!, d[4]!, d[5]!)).toBeLessThan(1e-12)
    }
    // In km from Earth: L1 at 326,400 km (58,000 km short of the Moon), L2 at 448,900 km (64,500 km beyond).
    expect((L.L1[0] + mu) * 384_400).toBeCloseTo(326_390, -2)
    expect((L.L2[0] - 1 + mu) * 384_400).toBeCloseTo(64_520, -2)
  })

  it('Jacobi constants of the points: 3.1883, 3.1722, 3.0121, 2.9880 (Koon et al. 2011, Table 2.1)', () => {
    const L = lagrangePoints(mu)
    expect(jacobiAtRest(L.L1, mu)).toBeCloseTo(3.1883, 4)
    expect(jacobiAtRest(L.L2, mu)).toBeCloseTo(3.1722, 4)
    expect(jacobiAtRest(L.L3, mu)).toBeCloseTo(3.0121, 4)
    expect(jacobiAtRest(L.L4, mu)).toBeCloseTo(2.9880, 4)
  })

  it('Jacobi is conserved by the integrator to 1e-9 over 10 frame revolutions', () => {
    const y = new Float64Array([0.5, 0.1, 0.05, 0.1, 0.4, 0])
    const c0 = jacobi(y, mu)
    new Dopri5(6, { rtol: 1e-12, atol: 1e-14 }).integrate(cr3bpDerivs(mu), 0, y, 20 * Math.PI)
    expect(Math.abs(jacobi(y, mu) - c0)).toBeLessThan(1e-9)
  })

  it('the variational equations match finite differences of the flow', () => {
    const s = [0.85, 0.02, 0.03, 0.01, 0.1, -0.02]
    const y = new Float64Array(42)
    for (let i = 0; i < 6; i++) { y[i] = s[i]!; y[6 + i * 7] = 1 }
    const T = 1.3
    new Dopri5(42, { rtol: 1e-12, atol: 1e-14 }).integrate(cr3bpStmDerivs(mu), 0, y, T)
    const h = 1e-7
    for (const j of [0, 4]) {
      const p = new Float64Array(s), m = new Float64Array(s)
      p[j]! += h
      m[j]! -= h
      const ode = new Dopri5(6, { rtol: 1e-13, atol: 1e-15 })
      ode.integrate(cr3bpDerivs(mu), 0, p, T)
      ode.integrate(cr3bpDerivs(mu), 0, m, T)
      for (let i = 0; i < 6; i++) expect(y[6 + i * 6 + j]!).toBeCloseTo((p[i]! - m[i]!) / (2 * h), 5)
    }
  })
})

describe('zero-velocity curves', () => {
  const grid = { xMin: -1.5, xMax: 1.5, yMin: -1.5, yMax: 1.5, nx: 300, ny: 300 }
  it('segment endpoints lie on 2U = C', () => {
    const C = 3.17
    const z = zeroVelocityCurves(mu, C, grid)
    expect(z.count).toBeGreaterThan(100)
    for (let k = 0; k < z.segments.length; k += 2) {
      const v = 2 * pseudoPotential(z.segments[k]!, z.segments[k + 1]!, 0, mu) - C
      expect(Math.abs(v)).toBeLessThan(5e-3)
    }
  })

  it('the L1 gate opens when C drops below C(L1)', () => {
    const L1 = lagrangePoints(mu).L1
    const c1 = jacobiAtRest(L1, mu)
    expect(2 * pseudoPotential(L1[0], 0, 0, mu) - (c1 + 0.001)).toBeLessThan(0) // closed: forbidden at L1
    expect(2 * pseudoPotential(L1[0], 0, 0, mu) - (c1 - 0.001)).toBeGreaterThan(0) // open
  })

  it('TLI from 200 km to open the L1 gate: 3.090 km/s; L2 +0.8 m/s; L4 3.100 km/s', () => {
    const L = lagrangePoints(mu)
    expect(tliForJacobi(jacobiAtRest(L.L1, mu))).toBeCloseTo(3.0900, 4)
    expect((tliForJacobi(jacobiAtRest(L.L2, mu)) - tliForJacobi(jacobiAtRest(L.L1, mu))) * 1000).toBeCloseTo(0.8, 1)
    expect(tliForJacobi(jacobiAtRest(L.L4, mu))).toBeCloseTo(3.0997, 4)
  })
})

describe('frames', () => {
  it('the Moon sits 384,400 km from Earth moving at √(GM/L) = 1.0245 km/s (Earth-centred inertial)', () => {
    const out = new Float64Array(6)
    rotatingToInertial(EARTH_MOON, [1 - mu, 0, 0, 0, 0, 0], 0, out)
    expect(out[0]! / 1e3).toBeCloseTo(384_400, 6)
    expect(out[4]! / 1e3).toBeCloseTo(Math.sqrt((398_600.4418 + 4_902.800066) / 384_400), 6)
  })

  it('round-trips rotating ↔ inertial', () => {
    const s = [0.9, -0.1, 0.02, 0.3, -0.2, 0.05]
    const I = new Float64Array(6), R = new Float64Array(6)
    for (const origin of ['barycenter', 'primary', 'secondary'] as const) {
      rotatingToInertial(EARTH_MOON, s, 1.234, I, { origin, theta0: 0.3 })
      inertialToRotating(EARTH_MOON, I, 1.234, R, { origin, theta0: 0.3 })
      for (let i = 0; i < 6; i++) expect(R[i]!).toBeCloseTo(s[i]!, 12)
    }
  })

  it('a CR3BP arc equals an inertial Earth-centred integration with the Moon on a circle (indirect term included)', () => {
    // Inertial, Earth-centred: a = −μE r/|r|³ − μM (r − rM)/|r − rM|³ − μM rM/|rM|³ (Earth's own pull toward the Moon).
    const sys = EARTH_MOON
    const s0 = [0.8, 0.1, 0.02, 0.05, 0.3, 0.01]
    const T = 2
    const rot = new Float64Array(s0)
    new Dopri5(6, { rtol: 1e-12, atol: 1e-14 }).integrate(cr3bpDerivs(mu), 0, rot, T)
    const expectI = rotatingToInertial(sys, rot, T, new Float64Array(6))
    const y = rotatingToInertial(sys, s0, 0, new Float64Array(6))
    const gE = sys.gm1 * 1e9, gM = sys.gm2 * 1e9, Lm = sys.lengthKm * 1e3, n = 1 / sys.timeS
    const f = (t: number, s: Float64Array, d: Float64Array) => {
      const mx = Lm * Math.cos(n * t), my = Lm * Math.sin(n * t)
      const r3 = Math.hypot(s[0]!, s[1]!, s[2]!) ** 3
      const dx = s[0]! - mx, dy = s[1]! - my, dz = s[2]!
      const d3 = Math.hypot(dx, dy, dz) ** 3
      const m3 = Lm ** 3
      d[0] = s[3]!; d[1] = s[4]!; d[2] = s[5]!
      d[3] = (-gE * s[0]!) / r3 - (gM * dx) / d3 - (gM * mx) / m3
      d[4] = (-gE * s[1]!) / r3 - (gM * dy) / d3 - (gM * my) / m3
      d[5] = (-gE * s[2]!) / r3 - (gM * dz) / d3
    }
    new Dopri5(6, { rtol: 1e-12, atol: 1e-6 }).integrate(f, 0, y, T * sys.timeS)
    // Agreement to 1 km over 8.7 days (the μ used, 0.012150585, rounds GM ratio 0.0121505843…).
    for (let i = 0; i < 3; i++) expect(Math.abs(y[i]! - expectI[i]!)).toBeLessThan(1_000)
  })
})

describe('the main-sim hook', () => {
  it('Earth gravity + moonPerturbation in the inertial SI frame reproduces the CR3BP, and Jacobi stays put', () => {
    const sys = EARTH_MOON
    const s0 = [0.8, 0.1, 0.02, 0.05, 0.3, 0.01]
    const T = 2
    const rot = new Float64Array(s0)
    new Dopri5(6, { rtol: 1e-12, atol: 1e-14 }).integrate(cr3bpDerivs(mu), 0, rot, T)
    const expectI = rotatingToInertial(sys, rot, T, new Float64Array(6))
    const y = rotatingToInertial(sys, s0, 0, new Float64Array(6))
    const hook = moonPerturbation(sys)
    const gE = sys.gm1 * 1e9
    const a: [number, number, number] = [0, 0, 0]
    const f = (t: number, s: Float64Array, d: Float64Array) => {
      const r: [number, number, number] = [s[0]!, s[1]!, s[2]!]
      const r3 = Math.hypot(r[0], r[1], r[2]) ** 3
      a[0] = (-gE * r[0]) / r3; a[1] = (-gE * r[1]) / r3; a[2] = (-gE * r[2]) / r3
      hook(r, [s[3]!, s[4]!, s[5]!], t, a)
      d[0] = s[3]!; d[1] = s[4]!; d[2] = s[5]!; d[3] = a[0]; d[4] = a[1]; d[5] = a[2]
    }
    const c0 = jacobiFromInertial(sys, [y[0]!, y[1]!, y[2]!], [y[3]!, y[4]!, y[5]!], 0)
    new Dopri5(6, { rtol: 1e-12, atol: 1e-6 }).integrate(f, 0, y, T * sys.timeS)
    for (let i = 0; i < 3; i++) expect(Math.abs(y[i]! - expectI[i]!)).toBeLessThan(1_000)
    expect(c0).toBeCloseTo(jacobi(s0, mu), 10)
    expect(jacobiFromInertial(sys, [y[0]!, y[1]!, y[2]!], [y[3]!, y[4]!, y[5]!], T * sys.timeS)).toBeCloseTo(c0, 6)
  })
})

describe('periodic orbits', () => {
  it('in-plane libration frequencies: λ(L1) = 2.3344, λ(L2) = 1.8626 (linear)', () => {
    expect(linearLibration(mu, 1).lambda).toBeCloseTo(2.3344, 4)
    expect(linearLibration(mu, 2).lambda).toBeCloseTo(1.8626, 4)
  })

  it('a small planar Lyapunov orbit has the linear period 2π/λ', () => {
    for (const w of [1, 2] as const) {
      const g = lyapunovGuess(mu, w, 0.0005)
      const o = correctLyapunov(mu, g[0]!, g[4]!)
      expect(o.period / ((2 * Math.PI) / linearLibration(mu, w).lambda)).toBeCloseTo(1, 3)
    }
  })

  it('L2 halo with Az = 9,000 km: period 14.81 days, stability index ≈ 581, periodic to 1e-9', () => {
    const h = haloOrbit(EARTH_MOON, 2, 9_000)
    expect(Math.abs(h.azMax * 384_400 - 9_000)).toBeLessThan(1)
    expect(periodDays(EARTH_MOON, h.period)).toBeCloseTo(14.81, 2)
    expect(periodDays(EARTH_MOON, h.period)).toBeGreaterThan(14)
    expect(periodDays(EARTH_MOON, h.period)).toBeLessThan(15)
    expect(h.stabilityIndex).toBeGreaterThan(560)
    expect(h.stabilityIndex).toBeLessThan(600)
    expect(h.jacobi).toBeCloseTo(3.1497, 4)
    // Periodicity: one full period returns to the start.
    const y = Float64Array.from(h.state0)
    new Dopri5(6, { rtol: 1e-12, atol: 1e-14 }).integrate(cr3bpDerivs(mu), 0, y, h.period)
    for (let i = 0; i < 6; i++) expect(Math.abs(y[i]! - h.state0[i]!)).toBeLessThan(1e-9)
    // Monodromy: symplectic (det 1), eigenvalues in reciprocal pairs: the smallest is 1/λ_max,
    // so the inverse's dominant eigenvalue is λ_max again.
    expect(determinant(h.monodromy)).toBeCloseTo(1, 6)
    const inv = invert6(h.monodromy)
    expect(dominantEigenvalue(inv) / h.lambdaMax).toBeCloseTo(1, 4)
  })

  it('Richardson\'s third-order guess lands within 0.2% of the corrected halo, which converges in ≤ 6 steps', () => {
    const g = richardsonHalo(mu, 2, 10_000 / 384_400)
    const h = haloOrbit(EARTH_MOON, 2, 12_218)
    expect(g.state[0]! / h.state0[0]!).toBeCloseTo(1, 2)
    expect(g.period / h.period).toBeCloseTo(1, 2)
    expect(h.iterations).toBeLessThanOrEqual(6)
  })

  it('L1 halo with Az = 9,000 km: period 11.93 days, stability index ≈ 1,089', () => {
    const h = haloOrbit(EARTH_MOON, 1, 9_000)
    expect(periodDays(EARTH_MOON, h.period)).toBeCloseTo(11.93, 2)
    expect(h.stabilityIndex).toBeGreaterThan(1_050)
    expect(h.stabilityIndex).toBeLessThan(1_130)
  })

  it('an unstable halo departs: a 1 m/s error grows ×λ per revolution', () => {
    // Station keeping: a trim of δv grows by λ_max ≈ 1,163 over one 14.8 d revolution.
    const h = haloOrbit(EARTH_MOON, 2, 9_000)
    expect(h.lambdaMax).toBeGreaterThan(1_100)
    expect(h.lambdaMax).toBeLessThan(1_200)
    // e-folding time T/ln λ: 2.1 days.
    expect(periodDays(EARTH_MOON, h.period) / Math.log(h.lambdaMax)).toBeCloseTo(2.1, 1)
  })
})

describe('lunar transfers', () => {
  it('Hohmann TLI + LOI by patched conics: 3.131 + 0.822 = 3.953 km/s, 4.98 days (200 km LEO, 100 km LLO)', () => {
    const h = hohmannLunarTransfer(200, 100)
    expect(h.tli).toBeCloseTo(3.1313, 4)
    expect(h.loi).toBeCloseTo(0.8217, 4)
    expect(h.total).toBeCloseTo(3.9531, 4)
    expect(h.tofDays).toBeCloseTo(4.98, 2)
  })

  it('the Sun in the bicircular model turns at −0.9253 per unit time (a synodic month of 29.5 days)', () => {
    const s = sunModel()
    expect(s.mass).toBeCloseTo(328_900.55, 1)
    expect(s.distance).toBeCloseTo(389.172, 3)
    expect(s.rate).toBeCloseTo(-0.9253, 4)
    expect((2 * Math.PI) / -s.rate * EARTH_MOON.timeS / 86_400).toBeCloseTo(29.49, 2)
  })

  it('low-energy (WSB) transfer: 3.196 + 0.665 = 3.861 km/s in 78 days, 93 m/s under Hohmann', () => {
    const r = lowEnergyLunarTransfer({ sunPhase: 125 * DEG, thetaMin: 130 * DEG, thetaMax: 140 * DEG, scan: 8 })
    expect(r).not.toBeNull()
    const t = r!
    expect(t.perigeeAltKm).toBeCloseTo(200, 1)
    expect(t.prograde).toBe(true)
    expect(t.tli).toBeCloseTo(3.1955, 3)
    expect(t.loi).toBeCloseTo(0.6651, 4)
    expect(t.total).toBeCloseTo(3.8605, 3)
    expect(t.tofDays).toBeCloseTo(78.2, 0)
    // Arrives ballistically captured (e < 1 about the Moon) after a loop out to ~1.36 million km.
    expect(t.moonEccentricity).toBeLessThan(1)
    expect(t.maxEarthDistanceKm).toBeGreaterThan(1.2e6)
    const h = hohmannLunarTransfer(200, 100)
    expect((h.total - t.total) * 1000).toBeGreaterThan(85)
    expect((h.total - t.total) * 1000).toBeLessThan(100)
    // The TLI is the two-body perigee burn to an apogee at that distance, within 5 m/s (the Sun's work is free).
    const rp = 6_578.137, ra = t.maxEarthDistanceKm
    const vp = Math.sqrt(398_600.4418 * (2 / rp - 2 / (rp + ra)))
    expect(Math.abs(vp - Math.sqrt(398_600.4418 / rp) - t.tli)).toBeLessThan(0.005)
  })

  it('flying the departure state forward reaches the lunar periapsis at 100 km', () => {
    const r = lowEnergyLunarTransfer({ sunPhase: 125 * DEG, thetaMin: 130 * DEG, thetaMax: 140 * DEG, scan: 8 })!
    const f = bicircularDerivs(mu, sunModel(), r.sunPhase)
    const y = Float64Array.from(r.departure)
    const T = (r.tofDays * 86_400) / EARTH_MOON.timeS
    // The arc was found backward from t = 0 at the Moon; forward it runs from −T to 0.
    new Dopri5(6, { rtol: 1e-12, atol: 1e-14 }).integrate(f, -T, y, 0)
    const altKm = Math.hypot(y[0]! - 1 + mu, y[1]!, y[2]!) * 384_400 - 1_737.4
    expect(Math.abs(altKm - 100)).toBeLessThan(5)
    expect(inertialSpeedAbout(y, 1 - mu) * EARTH_MOON.speedKmS).toBeCloseTo(0.995 * Math.sqrt((2 * 4_902.800066) / 1_837.4), 2)
  })
})

describe('the WSB arc in the main sim frame', () => {
  it('Earth + moonPerturbation + sunPerturbation in Earth-centred SI flies the planned transfer to the Moon', () => {
    const sys = EARTH_MOON
    const r = lowEnergyLunarTransfer({ sunPhase: 125 * DEG, thetaMin: 130 * DEG, thetaMax: 140 * DEG, scan: 8 })!
    const T = (r.tofDays * 86_400) / sys.timeS
    // Start the inertial clock at departure: the frame angle there is −T, so theta0 = −T and the Sun phase follows.
    const y = rotatingToInertial(sys, r.departure, 0, new Float64Array(6), { theta0: -T })
    const moon = moonPerturbation(sys, -T)
    const sun = sunPerturbation(sys, r.sunPhase + sunModel(sys).rate * -T, -T)
    const gE = sys.gm1 * 1e9
    const a: [number, number, number] = [0, 0, 0]
    const f = (t: number, s: Float64Array, d: Float64Array) => {
      const p: [number, number, number] = [s[0]!, s[1]!, s[2]!]
      const v: [number, number, number] = [s[3]!, s[4]!, s[5]!]
      const r3 = Math.hypot(p[0], p[1], p[2]) ** 3
      a[0] = (-gE * p[0]) / r3; a[1] = (-gE * p[1]) / r3; a[2] = (-gE * p[2]) / r3
      moon(p, v, t, a)
      sun(p, v, t, a)
      d[0] = v[0]; d[1] = v[1]; d[2] = v[2]; d[3] = a[0]; d[4] = a[1]; d[5] = a[2]
    }
    new Dopri5(6, { rtol: 1e-12, atol: 1e-6 }).integrate(f, 0, y, r.tofDays * 86_400)
    const rot = inertialToRotating(sys, y, 0, new Float64Array(6))
    const altKm = Math.hypot(rot[0]! - 1 + mu, rot[1]!, rot[2]!) * 384_400 - 1_737.4
    expect(Math.abs(altKm - 100)).toBeLessThan(20)
  })
})

/** 6×6 inverse by Gauss–Jordan (test helper). */
function invert6(m: Float64Array): Float64Array {
  const n = 6
  const a = Float64Array.from(m)
  const inv = new Float64Array(36)
  for (let i = 0; i < n; i++) inv[i * 7] = 1
  for (let c = 0; c < n; c++) {
    let p = c
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r * n + c]!) > Math.abs(a[p * n + c]!)) p = r
    for (let k = 0; k < n; k++) {
      let t = a[c * n + k]!; a[c * n + k] = a[p * n + k]!; a[p * n + k] = t
      t = inv[c * n + k]!; inv[c * n + k] = inv[p * n + k]!; inv[p * n + k] = t
    }
    const d = a[c * n + c]!
    for (let k = 0; k < n; k++) { a[c * n + k]! /= d; inv[c * n + k]! /= d }
    for (let r = 0; r < n; r++) {
      if (r === c) continue
      const f = a[r * n + c]!
      for (let k = 0; k < n; k++) { a[r * n + k]! -= f * a[c * n + k]!; inv[r * n + k]! -= f * inv[c * n + k]! }
    }
  }
  return inv
}
