/**
 * Dormand–Prince 5(4) adaptive Runge–Kutta integrator over a flat Float64Array
 * state, with step-size control and event location. Shared by the CR3BP
 * (cr3bp.ts) and n-body (nbody.ts) modules; the main flight sim keeps its fixed
 * RK4 (integrator.ts).
 *
 * Coefficients: J. R. Dormand and P. J. Prince, "A family of embedded
 * Runge–Kutta formulae", J. Comput. Appl. Math. 6 (1980) 19–26; the same table
 * as Hairer, Nørsett and Wanner, "Solving Ordinary Differential Equations I",
 * 2nd ed., Table 5.2 (DOPRI5). The 5th-order solution is propagated (local
 * extrapolation); the embedded 4th-order one only measures the error. FSAL: the
 * last stage is the first stage of the next step.
 *
 * Step control (Hairer I, II.4): err = RMS_i( e_i / (atol + rtol·max(|y_i|, |y_new,i|)) ),
 * accept when err ≤ 1, h_new = h · clamp(0.9 · err^(−1/5), 0.2, 5).
 *
 * Buffers are allocated once per integrator: stepping does not allocate.
 */

export type OdeFn = (t: number, y: Float64Array, dy: Float64Array) => void

export interface DopriOptions {
  /** Relative and absolute error tolerances per component (default 1e-10, 1e-12). */
  rtol?: number
  atol?: number
  /** First trial step (default: (t1 − t0)/100 or 1e-3). */
  hInit?: number
  /** Largest step allowed (default Infinity). */
  hMax?: number
  /** Abort after this many attempted steps (default 1e6). */
  maxSteps?: number
}

// Butcher table (Dormand & Prince 1980).
const C2 = 1 / 5, C3 = 3 / 10, C4 = 4 / 5, C5 = 8 / 9
const A21 = 1 / 5
const A31 = 3 / 40, A32 = 9 / 40
const A41 = 44 / 45, A42 = -56 / 15, A43 = 32 / 9
const A51 = 19372 / 6561, A52 = -25360 / 2187, A53 = 64448 / 6561, A54 = -212 / 729
const A61 = 9017 / 3168, A62 = -355 / 33, A63 = 46732 / 5247, A64 = 49 / 176, A65 = -5103 / 18656
const B1 = 35 / 384, B3 = 500 / 1113, B4 = 125 / 192, B5 = -2187 / 6784, B6 = 11 / 84
// Error coefficients: b(5th) − b*(4th).
const E1 = 71 / 57600, E3 = -71 / 16695, E4 = 71 / 1920, E5 = -17253 / 339200, E6 = 22 / 525, E7 = -1 / 40

export interface DopriStats {
  accepted: number
  rejected: number
  evaluations: number
}

export class Dopri5 {
  readonly size: number
  rtol: number
  atol: number
  hMax: number
  maxSteps: number
  readonly stats: DopriStats = { accepted: 0, rejected: 0, evaluations: 0 }

  private readonly k1: Float64Array
  private readonly k2: Float64Array
  private readonly k3: Float64Array
  private readonly k4: Float64Array
  private readonly k5: Float64Array
  private readonly k6: Float64Array
  private readonly k7: Float64Array
  private readonly tmp: Float64Array
  private readonly yNew: Float64Array
  private readonly ySave: Float64Array
  /** Is k1 the derivative at the current (t, y)? */
  private fsal = false
  /** Last step size tried, carried between calls. */
  h = 0

  constructor(size: number, opts: DopriOptions = {}) {
    this.size = size
    this.rtol = opts.rtol ?? 1e-10
    this.atol = opts.atol ?? 1e-12
    this.hMax = opts.hMax ?? Infinity
    this.maxSteps = opts.maxSteps ?? 1_000_000
    if (opts.hInit) this.h = opts.hInit
    const mk = () => new Float64Array(size)
    this.k1 = mk(); this.k2 = mk(); this.k3 = mk(); this.k4 = mk(); this.k5 = mk(); this.k6 = mk(); this.k7 = mk()
    this.tmp = mk(); this.yNew = mk(); this.ySave = mk()
  }

  /** Forget the cached derivative (call after changing y or f between calls). */
  reset(): void {
    this.fsal = false
  }

  /**
   * One trial step of size h from (t, y): writes the 5th-order result to yNew and
   * returns the scaled error norm. Assumes k1 = f(t, y).
   */
  private trial(f: OdeFn, t: number, y: Float64Array, h: number): number {
    const { k1, k2, k3, k4, k5, k6, k7, tmp, yNew, size } = this
    for (let i = 0; i < size; i++) tmp[i] = y[i]! + h * A21 * k1[i]!
    f(t + C2 * h, tmp, k2)
    for (let i = 0; i < size; i++) tmp[i] = y[i]! + h * (A31 * k1[i]! + A32 * k2[i]!)
    f(t + C3 * h, tmp, k3)
    for (let i = 0; i < size; i++) tmp[i] = y[i]! + h * (A41 * k1[i]! + A42 * k2[i]! + A43 * k3[i]!)
    f(t + C4 * h, tmp, k4)
    for (let i = 0; i < size; i++) tmp[i] = y[i]! + h * (A51 * k1[i]! + A52 * k2[i]! + A53 * k3[i]! + A54 * k4[i]!)
    f(t + C5 * h, tmp, k5)
    for (let i = 0; i < size; i++) tmp[i] = y[i]! + h * (A61 * k1[i]! + A62 * k2[i]! + A63 * k3[i]! + A64 * k4[i]! + A65 * k5[i]!)
    f(t + h, tmp, k6)
    for (let i = 0; i < size; i++) yNew[i] = y[i]! + h * (B1 * k1[i]! + B3 * k3[i]! + B4 * k4[i]! + B5 * k5[i]! + B6 * k6[i]!)
    f(t + h, yNew, k7)
    this.stats.evaluations += 6
    let sum = 0
    for (let i = 0; i < size; i++) {
      const err = h * (E1 * k1[i]! + E3 * k3[i]! + E4 * k4[i]! + E5 * k5[i]! + E6 * k6[i]! + E7 * k7[i]!)
      const sc = this.atol + this.rtol * Math.max(Math.abs(y[i]!), Math.abs(yNew[i]!))
      const q = err / sc
      sum += q * q
    }
    return Math.sqrt(sum / size)
  }

  private ensureK1(f: OdeFn, t: number, y: Float64Array): void {
    if (!this.fsal) {
      f(t, y, this.k1)
      this.stats.evaluations++
      this.fsal = true
    }
  }

  /**
   * Take one accepted adaptive step from (t, y) toward tEnd, never past it.
   * y is updated in place; returns the new t. Direction follows sign(tEnd − t).
   */
  step(f: OdeFn, t: number, y: Float64Array, tEnd: number): number {
    const dir = tEnd >= t ? 1 : -1
    const span = Math.abs(tEnd - t)
    if (span === 0) return t
    this.ensureK1(f, t, y)
    let h = Math.abs(this.h) || Math.min(span / 100, 1e-3)
    for (let tries = 0; tries < 100; tries++) {
      h = Math.min(h, this.hMax, span)
      const err = this.trial(f, t, y, dir * h)
      if (err <= 1 || h < 1e-14 * Math.max(1, Math.abs(t))) {
        y.set(this.yNew)
        this.k1.set(this.k7) // FSAL
        this.stats.accepted++
        const grow = err === 0 ? 5 : Math.min(5, Math.max(0.2, 0.9 * Math.pow(err, -0.2)))
        // Keep the step that reached tEnd from shrinking the next one.
        this.h = h === span && grow < 1 ? this.h : h * grow
        return h === span ? tEnd : t + dir * h
      }
      this.stats.rejected++
      h *= Math.max(0.2, 0.9 * Math.pow(err, -0.2))
    }
    throw new Error('Dopri5: step size underflow')
  }

  /** Integrate y in place from t0 to t1. onStep, if given, sees every accepted step. */
  integrate(f: OdeFn, t0: number, y: Float64Array, t1: number, onStep?: (t: number, y: Float64Array) => void): number {
    this.reset()
    let t = t0
    let n = 0
    while (t !== t1) {
      t = this.step(f, t, y, t1)
      onStep?.(t, y)
      if (++n > this.maxSteps) throw new Error('Dopri5: too many steps')
    }
    return t
  }

  /**
   * Integrate from t0 toward tMax until the event function g(t, y) crosses zero
   * (in `direction`: +1 rising, −1 falling, 0 either), after the first step.
   * The crossing is located to |Δt| < tTol by the Illinois (modified regula falsi)
   * method on single steps from the last accepted point, so the stop state
   * carries the integrator's own accuracy. Returns the event time, or null if
   * tMax came first (y then holds the state at tMax).
   */
  integrateToEvent(
    f: OdeFn,
    t0: number,
    y: Float64Array,
    tMax: number,
    g: (t: number, y: Float64Array) => number,
    direction: -1 | 0 | 1 = 0,
    tTol = 1e-12,
    stop?: (t: number, y: Float64Array) => boolean,
  ): number | null {
    this.reset()
    let t = t0
    let gPrev = g(t, y)
    let n = 0
    while (t !== tMax) {
      this.ySave.set(y)
      const tPrev = t
      t = this.step(f, t, y, tMax)
      if (++n > this.maxSteps) throw new Error('Dopri5: too many steps')
      const gNow = g(t, y)
      const crossed = (gPrev < 0 && gNow >= 0 && direction >= 0) || (gPrev > 0 && gNow <= 0 && direction <= 0)
      if (crossed) return this.locate(f, tPrev, gPrev, t, gNow, y, g, tTol)
      if (stop?.(t, y)) return null
      gPrev = gNow
    }
    return null
  }

  /** Root of g between (ta, ga) and (tb, gb) by single steps from the saved state at ta. */
  private locate(
    f: OdeFn, ta: number, ga: number, tb: number, gb: number, y: Float64Array,
    g: (t: number, y: Float64Array) => number, tTol: number,
  ): number {
    const y0 = new Float64Array(this.ySave) // once per event
    let a = ta, fa = ga, b = tb, fb = gb
    let side = 0
    let tc = b
    for (let it = 0; it < 100 && Math.abs(b - a) > tTol; it++) {
      tc = (a * fb - b * fa) / (fb - fa)
      if (!(tc > Math.min(a, b) && tc < Math.max(a, b))) tc = 0.5 * (a + b)
      this.singleStep(f, ta, y0, tc - ta, y)
      const fc = g(tc, y)
      if (fc === 0) { a = b = tc; break }
      if ((fc > 0) === (fb > 0)) {
        b = tc; fb = fc
        if (side === -1) fa /= 2
        side = -1
      } else {
        a = tc; fa = fc
        if (side === 1) fb /= 2
        side = 1
      }
    }
    this.singleStep(f, ta, y0, tc - ta, y)
    this.reset()
    return tc
  }

  /** One unchecked DOPRI5 step of size h from (t, y0) into out (h small enough by construction). */
  private singleStep(f: OdeFn, t: number, y0: Float64Array, h: number, out: Float64Array): void {
    f(t, y0, this.k1)
    this.stats.evaluations++
    this.trial(f, t, y0, h)
    out.set(this.yNew)
    this.fsal = false
  }
}
