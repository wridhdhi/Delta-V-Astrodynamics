/**
 * A smooth, divergence-free "curl noise" velocity field for the Flow smoke.
 *
 * Each octave is the analytic curl of a sine vector potential
 *   A = (sin(fy+φy)·cos(fz+φz), sin(fz+φz)·cos(fx+φx), sin(fx+φx)·cos(fy+φy))
 * evaluated in its own rotated frame (so no octave lines up with the axes).
 * A curl has no divergence, so particles carried by it neither bunch up nor
 * thin out: they wind into threads and swirls. Display only; it does not
 * touch the simulation.
 */

interface Octave {
  f: number
  w: number
  /** Phase drift, rad/s: the field slowly changes. */
  drift: number
  /** Rotation, row-major 3×3. */
  m: Float64Array
}

function rotation(ax: number, ay: number, az: number, angle: number): Float64Array {
  const n = Math.hypot(ax, ay, az)
  const x = ax / n, y = ay / n, z = az / n
  const c = Math.cos(angle), s = Math.sin(angle), t = 1 - c
  return new Float64Array([
    t * x * x + c, t * x * y - s * z, t * x * z + s * y,
    t * x * y + s * z, t * y * y + c, t * y * z - s * x,
    t * x * z - s * y, t * y * z + s * x, t * z * z + c,
  ])
}

/** Spatial frequency (rad per unit), weight and drift of each octave. */
const OCTAVES: Octave[] = [
  { f: 0.55, w: 1, drift: 0.13, m: rotation(0.3, 0.8, 0.5, 0.7) },
  { f: 1.3, w: 0.55, drift: 0.29, m: rotation(-0.7, 0.2, 0.6, 1.9) },
  { f: 2.9, w: 0.3, drift: 0.53, m: rotation(0.5, -0.4, 0.75, 2.6) },
]

/**
 * Velocity of the field at point (x, y, z) and time t, written to out.
 * Each octave's speed is at most 2·w, so the whole field stays below ~3.7.
 */
export function curlNoise(x: number, y: number, z: number, t: number, out: Float64Array | number[]): void {
  let vx = 0, vy = 0, vz = 0
  for (const o of OCTAVES) {
    const m = o.m
    const f = o.f
    const ph = t * o.drift
    // Into the octave's frame.
    const px = m[0]! * x + m[1]! * y + m[2]! * z
    const py = m[3]! * x + m[4]! * y + m[5]! * z
    const pz = m[6]! * x + m[7]! * y + m[8]! * z
    const ax = f * px + ph, ay = f * py + 1.7 - ph, az = f * pz + 3.1 + 0.6 * ph
    const sx = Math.sin(ax), cx = Math.cos(ax)
    const sy = Math.sin(ay), cy = Math.cos(ay)
    const sz = Math.sin(az), cz = Math.cos(az)
    // curl A / f (the 1/f keeps every octave the same strength before its weight).
    const qx = -(sx * sy + cz * cx)
    const qy = -(sy * sz + cx * cy)
    const qz = -(sz * sx + cy * cz)
    // Back out: Mᵀ q.
    vx += o.w * (m[0]! * qx + m[3]! * qy + m[6]! * qz)
    vy += o.w * (m[1]! * qx + m[4]! * qy + m[7]! * qz)
    vz += o.w * (m[2]! * qx + m[5]! * qy + m[8]! * qz)
  }
  out[0] = vx
  out[1] = vy
  out[2] = vz
}
