/**
 * Classic fourth-order Runge–Kutta over a flat Float64Array state.
 * Buffers are allocated once so stepping does not allocate.
 */
export type Derivative = (t: number, y: Float64Array, out: Float64Array) => void

export class RK4 {
  private readonly k1: Float64Array
  private readonly k2: Float64Array
  private readonly k3: Float64Array
  private readonly k4: Float64Array
  private readonly tmp: Float64Array

  constructor(readonly size: number) {
    this.k1 = new Float64Array(size)
    this.k2 = new Float64Array(size)
    this.k3 = new Float64Array(size)
    this.k4 = new Float64Array(size)
    this.tmp = new Float64Array(size)
  }

  /** Advance y in place from t to t + dt. */
  step(f: Derivative, t: number, y: Float64Array, dt: number): void {
    const { k1, k2, k3, k4, tmp, size } = this
    const h2 = dt / 2
    f(t, y, k1)
    for (let i = 0; i < size; i++) tmp[i] = y[i]! + h2 * k1[i]!
    f(t + h2, tmp, k2)
    for (let i = 0; i < size; i++) tmp[i] = y[i]! + h2 * k2[i]!
    f(t + h2, tmp, k3)
    for (let i = 0; i < size; i++) tmp[i] = y[i]! + dt * k3[i]!
    f(t + dt, tmp, k4)
    const h6 = dt / 6
    for (let i = 0; i < size; i++) {
      y[i] = y[i]! + h6 * (k1[i]! + 2 * k2[i]! + 2 * k3[i]! + k4[i]!)
    }
  }
}
