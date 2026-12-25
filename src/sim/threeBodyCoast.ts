/**
 * Coasting without Kepler rails (Acts IX–X).
 *
 * With the Moon (and the Sun) pulling, or two stars, there is no closed-form
 * conic to slide along. While the engines are off a level hands the sim a
 * coast model instead of the rails: it advances the same inertial equations
 * the stepped sim flies, on the adaptive Dormand–Prince 5(4) integrator
 * (dopri.ts), minutes to hours per step, with a step budget per call so a
 * frame never runs long. Burns stay on the sim's own RK4 at 0.02 s with the
 * same perturbation hooks, so the coast and the burns see one force model.
 *
 * - PerturbedCoast: central gravity −μ r/r³ plus every perturbation hook on
 *   the sim (cr3bp.ts moonPerturbation, sunPerturbation): the hybrid CR3BP
 *   mode of docs/act8-10-plan.md, option 3.
 * - NBodyField: massive bodies on an NBody integration (nbody.ts) about their
 *   barycentre. Its perturbation is the field minus the monopole μ_total/r²
 *   the sim already applies at the origin (so central + hook = the full
 *   n-body pull); its coast carries the craft as a test particle of the same
 *   n-body system.
 */
import { Dopri5 } from './dopri'
import { nbodyDerivs, type NBodySystem } from './nbody'
import type { Perturbation } from './perturbations'
import type { Vec3 } from './vec3'

export interface CoastModel {
  /**
   * Advance the craft (r, v in place, SI, about the sim's origin) from sim time
   * t by up to dt seconds. Returns the time actually advanced: less than dt
   * when the step budget ran out first (the caller carries on next frame).
   */
  advance(t: number, r: Vec3, v: Vec3, dt: number): number
  /** The craft's state changed outside the coast (a burn): forget the cached derivative. */
  reset(): void
  /** Accepted steps of the last advance (diagnostic). */
  readonly lastSteps: number
}

export interface CoastOptions {
  rtol?: number
  atol?: number
  /** Most accepted steps per advance call (default 4,000). */
  budget?: number
  /** Sees each accepted step (time, state r v): a path drawn at the integrator's own resolution. */
  onStep?: (t: number, y: Float64Array) => void
}

/** Central gravity plus the sim's perturbation hooks, on Dopri5. */
export class PerturbedCoast implements CoastModel {
  private readonly ode: Dopri5
  private readonly y = new Float64Array(6)
  private readonly budget: number
  private readonly onStep: ((t: number, y: Float64Array) => void) | null
  private readonly pR: Vec3 = [0, 0, 0]
  private readonly pV: Vec3 = [0, 0, 0]
  private readonly pA: Vec3 = [0, 0, 0]
  lastSteps = 0
  private readonly f: (t: number, y: Float64Array, d: Float64Array) => void

  constructor(mu: number, perturbations: () => readonly Perturbation[], opts: CoastOptions = {}) {
    this.ode = new Dopri5(6, { rtol: opts.rtol ?? 1e-11, atol: opts.atol ?? 1e-6, maxSteps: 1e7 })
    this.budget = opts.budget ?? 4_000
    this.onStep = opts.onStep ?? null
    const { pR, pV, pA } = this
    this.f = (t, y, d) => {
      const x = y[0]!, yy = y[1]!, z = y[2]!
      const r2 = x * x + yy * yy + z * z
      const k = -mu / (r2 * Math.sqrt(r2))
      d[0] = y[3]!; d[1] = y[4]!; d[2] = y[5]!
      d[3] = k * x; d[4] = k * yy; d[5] = k * z
      pR[0] = x; pR[1] = yy; pR[2] = z
      pV[0] = y[3]!; pV[1] = y[4]!; pV[2] = y[5]!
      for (const p of perturbations()) {
        pA[0] = pA[1] = pA[2] = 0
        p.accel(pR, pV, t, pA)
        d[3] += pA[0]; d[4] += pA[1]; d[5] += pA[2]
      }
    }
  }

  advance(t: number, r: Vec3, v: Vec3, dt: number): number {
    const y = this.y
    y[0] = r[0]; y[1] = r[1]; y[2] = r[2]; y[3] = v[0]; y[4] = v[1]; y[5] = v[2]
    // The state is the sim's: whatever moved it since the last call, start the derivative afresh.
    this.ode.reset()
    const t1 = t + dt
    let tt = t
    let n = 0
    while (tt < t1 && n < this.budget) {
      tt = this.ode.step(this.f, tt, y, t1)
      n++
      this.onStep?.(tt, y)
    }
    this.lastSteps = n
    r[0] = y[0]!; r[1] = y[1]!; r[2] = y[2]!; v[0] = y[3]!; v[1] = y[4]!; v[2] = y[5]!
    return tt - t
  }

  reset(): void {
    this.ode.reset()
  }
}

/**
 * Massive bodies (stars, planets) on an n-body integration about their
 * barycentre, SI. `positionAt(i, t)` and the field are kept in step with the
 * sim clock (the bodies advance lazily to the time asked for).
 */
export class NBodyField implements CoastModel {
  readonly sys: NBodySystem
  /** μ_total = Σ μᵢ: the monopole the sim applies at the origin. */
  readonly muTotal: number
  /** Massive bodies' state [x, y, z, vx, vy, vz] × n, at time tb. */
  readonly y: Float64Array
  tb = 0
  private readonly ode: Dopri5
  private readonly f: ReturnType<typeof nbodyDerivs>
  /** The coast: massive bodies plus the craft as a test particle. */
  private readonly coastSys: NBodySystem
  private readonly coastY: Float64Array
  private readonly coastOde: Dopri5
  private readonly coastF: ReturnType<typeof nbodyDerivs>
  private readonly budget: number
  private readonly onStep: ((t: number, y: Float64Array) => void) | null
  /** Radii of the bodies, m (contact checks). */
  readonly radii: Float64Array
  lastSteps = 0

  constructor(mu: ArrayLike<number>, y0: ArrayLike<number>, radii: ArrayLike<number>, opts: CoastOptions = {}) {
    this.sys = { mu: Float64Array.from(mu), particles: 0 }
    this.muTotal = this.sys.mu.reduce((a, b) => a + b, 0)
    this.y = Float64Array.from(y0)
    this.radii = Float64Array.from(radii)
    this.ode = new Dopri5(this.y.length, { rtol: 1e-12, atol: 1e-3, maxSteps: 1e7 })
    this.f = nbodyDerivs(this.sys)
    this.coastSys = { mu: this.sys.mu, particles: 1 }
    this.coastY = new Float64Array(this.y.length + 6)
    this.coastOde = new Dopri5(this.coastY.length, { rtol: opts.rtol ?? 1e-11, atol: opts.atol ?? 1e-3, maxSteps: 1e7 })
    this.coastF = nbodyDerivs(this.coastSys)
    this.budget = opts.budget ?? 4_000
    this.onStep = opts.onStep ?? null
  }

  get count(): number {
    return this.sys.mu.length
  }

  /** Move the massive bodies to time t (either way). */
  syncTo(t: number): void {
    if (t === this.tb) return
    let tt = this.tb
    let n = 0
    while (tt !== t) {
      tt = this.ode.step(this.f, tt, this.y, t)
      if (++n > 1_000_000) throw new Error('NBodyField: too many steps')
    }
    this.tb = t
  }

  /** Position of body i at time t, m (into out). */
  positionAt(i: number, t: number, out: Vec3): Vec3 {
    this.syncTo(t)
    out[0] = this.y[6 * i]!
    out[1] = this.y[6 * i + 1]!
    out[2] = this.y[6 * i + 2]!
    return out
  }

  /** Velocity of body i at time t, m/s (into out). */
  velocityAt(i: number, t: number, out: Vec3): Vec3 {
    this.syncTo(t)
    out[0] = this.y[6 * i + 3]!
    out[1] = this.y[6 * i + 4]!
    out[2] = this.y[6 * i + 5]!
    return out
  }

  /** Full n-body acceleration at r, time t, m/s² (into out, overwritten). */
  field(r: Readonly<Vec3>, t: number, out: Vec3): Vec3 {
    this.syncTo(t)
    out[0] = out[1] = out[2] = 0
    for (let j = 0; j < this.count; j++) {
      const o = 6 * j
      const dx = this.y[o]! - r[0], dy = this.y[o + 1]! - r[1], dz = this.y[o + 2]! - r[2]
      const d2 = dx * dx + dy * dy + dz * dz
      const k = this.sys.mu[j]! / (d2 * Math.sqrt(d2))
      out[0] += k * dx
      out[1] += k * dy
      out[2] += k * dz
    }
    return out
  }

  /** The sim hook: the field minus the monopole −μ_total r/|r|³ the sim already applies (adds to out). */
  perturbation(id = 'nbody'): Perturbation {
    const a: Vec3 = [0, 0, 0]
    const mu = this.muTotal
    return {
      id,
      accel: (r, _v, t, out) => {
        this.field(r, t, a)
        const r2 = r[0] * r[0] + r[1] * r[1] + r[2] * r[2]
        const k = mu / (r2 * Math.sqrt(r2))
        out[0] += a[0] + k * r[0]
        out[1] += a[1] + k * r[1]
        out[2] += a[2] + k * r[2]
      },
    }
  }

  /** Coast: the craft as a test particle of the n-body system, with the bodies. */
  advance(t: number, r: Vec3, v: Vec3, dt: number): number {
    this.syncTo(t)
    const n = this.y.length
    const y = this.coastY
    y.set(this.y)
    y[n] = r[0]; y[n + 1] = r[1]; y[n + 2] = r[2]; y[n + 3] = v[0]; y[n + 4] = v[1]; y[n + 5] = v[2]
    this.coastOde.reset()
    const t1 = t + dt
    let tt = t
    let k = 0
    while (tt < t1 && k < this.budget) {
      tt = this.coastOde.step(this.coastF, tt, y, t1)
      k++
      // The craft's own state (r, v) after each accepted step.
      if (this.onStep) this.onStep(tt, y.subarray(n, n + 6))
    }
    this.lastSteps = k
    this.y.set(y.subarray(0, n))
    this.tb = tt
    this.ode.reset()
    r[0] = y[n]!; r[1] = y[n + 1]!; r[2] = y[n + 2]!; v[0] = y[n + 3]!; v[1] = y[n + 4]!; v[2] = y[n + 5]!
    return tt - t
  }

  reset(): void {
    this.coastOde.reset()
    this.ode.reset()
  }
}
