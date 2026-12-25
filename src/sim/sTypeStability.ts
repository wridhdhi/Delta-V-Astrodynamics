/**
 * Act XII · 46 Binary Hop: the S-type stability experiment of Holman &
 * Wiegert (1999, AJ 117, 621), for orbits about one star of a binary (the
 * circumbinary P-type scan is nbody.ts circumbinaryStability).
 *
 * Test particles start on circular, coplanar, prograde orbits about the host
 * star (star 1, mass fraction 1 − q) at several longitudes, the binary
 * starting at periapsis. The binary is propagated analytically (Kepler), each
 * particle on its own Dopri5 in the barycentric inertial frame under both
 * stars. A particle is lost when it is no longer bound to its host (energy
 * about the host ≥ 0), when its osculating eccentricity about the host passes
 * `eLost` (if given), or when it nears the companion. HW's fit for the same
 * experiment over 10⁴ periods is holmanWiegertS (nbody.ts).
 * Units: binary a = 1, μ_total = 1 (binary period 2π).
 */
import { Dopri5 } from './dopri'
import { binaryPositions, type Binary } from './nbody'
import { solveKepler } from './orbit'

export interface STypeOptions {
  /** Orbit radii about the host to try, in binary semi-major axes. */
  aRatios: number[]
  /** Starting longitudes per radius (default 8, as Holman & Wiegert). */
  phases?: number
  /** Binary periods to integrate (default 300; HW used 10⁴). */
  periods?: number
  /** Lost once the osculating eccentricity about the host passes this (default: lost only when unbound). */
  eLost?: number
  /** Close-approach radius to the companion, binary semi-major axes (default 0.05). */
  closeApproach?: number
  rtol?: number
}

export interface STypeResult {
  /** Fraction of phases kept, per radius. */
  survival: number[]
  /** Largest radius below which every smaller tested radius kept every phase (NaN if the smallest lost one). */
  critical: number
  /** Earliest loss per radius, binary periods (Infinity: none lost). */
  firstLoss: number[]
}

/** Velocity of the host (star 1) about the barycentre at time t, units of the scan (a = 1, μ = 1). */
function hostVelocity(b: Binary, t: number, out: Float64Array): Float64Array {
  const E = solveKepler(t, b.e)
  const d = 1 - b.e * Math.cos(E)
  // Relative orbit (star 2 about star 1): ṙ = n a (−sin E, √(1−e²) cos E) / (1 − e cos E), n = a = 1.
  const vx = -Math.sin(E) / d
  const vy = (Math.sqrt(1 - b.e * b.e) * Math.cos(E)) / d
  out[0] = -b.q * vx
  out[1] = -b.q * vy
  return out
}

export function sTypeStability(q: number, e: number, opts: STypeOptions): STypeResult {
  const b: Binary = { muTotal: 1, a: 1, e, q }
  const phases = opts.phases ?? 8
  const tEnd = 2 * Math.PI * (opts.periods ?? 300)
  const close2 = (opts.closeApproach ?? 0.05) ** 2
  const eLost = opts.eLost ?? Infinity
  const pos = new Float64Array(4)
  const hv = new Float64Array(2)
  const m1 = 1 - q, m2 = q
  const f = (t: number, y: Float64Array, d: Float64Array) => {
    binaryPositions(b, t, pos)
    const dx1 = pos[0]! - y[0]!, dy1 = pos[1]! - y[1]!, dz = -y[2]!
    const dx2 = pos[2]! - y[0]!, dy2 = pos[3]! - y[1]!
    const r1 = dx1 * dx1 + dy1 * dy1 + dz * dz, r2 = dx2 * dx2 + dy2 * dy2 + dz * dz
    const k1 = m1 / (r1 * Math.sqrt(r1)), k2 = m2 / (r2 * Math.sqrt(r2))
    d[0] = y[3]!; d[1] = y[4]!; d[2] = y[5]!
    d[3] = k1 * dx1 + k2 * dx2
    d[4] = k1 * dy1 + k2 * dy2
    d[5] = (k1 + k2) * dz
  }
  const ode = new Dopri5(6, { rtol: opts.rtol ?? 1e-10, atol: 1e-13 })
  const y = new Float64Array(6)
  const survival: number[] = []
  const firstLoss: number[] = []
  binaryPositions(b, 0, pos)
  hostVelocity(b, 0, hv)
  for (const a of opts.aRatios) {
    let alive = 0
    let first = Infinity
    for (let k = 0; k < phases; k++) {
      const phi = (2 * Math.PI * k) / phases
      const v = Math.sqrt(m1 / a)
      binaryPositions(b, 0, pos)
      hostVelocity(b, 0, hv)
      y.set([pos[0]! + a * Math.cos(phi), pos[1]! + a * Math.sin(phi), 0, hv[0]! - v * Math.sin(phi), hv[1]! + v * Math.cos(phi), 0])
      ode.reset()
      ode.h = 0.001
      let t = 0
      let lost = false
      while (t < tEnd) {
        t = ode.step(f, t, y, tEnd)
        binaryPositions(b, t, pos)
        hostVelocity(b, t, hv)
        const rx = y[0]! - pos[0]!, ry = y[1]! - pos[1]!, rz = y[2]!
        const vx = y[3]! - hv[0]!, vy = y[4]! - hv[1]!, vz = y[5]!
        const r = Math.sqrt(rx * rx + ry * ry + rz * rz)
        const eps = 0.5 * (vx * vx + vy * vy + vz * vz) - m1 / r
        const d2 = (y[0]! - pos[2]!) ** 2 + (y[1]! - pos[3]!) ** 2
        let gone = eps >= 0 || d2 < close2
        if (!gone && eLost < Infinity) {
          const hz = rx * vy - ry * vx, hx = ry * vz - rz * vy, hy = rz * vx - rx * vz
          const h2 = hx * hx + hy * hy + hz * hz
          gone = Math.sqrt(Math.max(0, 1 + (2 * eps * h2) / (m1 * m1))) > eLost
        }
        if (gone) {
          lost = true
          first = Math.min(first, t / (2 * Math.PI))
          break
        }
      }
      if (!lost) alive++
    }
    survival.push(alive / phases)
    firstLoss.push(first)
  }
  let critical = NaN
  for (let i = 0; i < opts.aRatios.length; i++) {
    if (survival[i]! < 1) break
    critical = opts.aRatios[i]!
  }
  return { survival, critical, firstLoss }
}
