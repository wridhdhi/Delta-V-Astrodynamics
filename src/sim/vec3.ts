/**
 * Small allocation-light 3-vector and quaternion helpers for the sim.
 * Vectors are [x, y, z]; quaternions are [w, x, y, z] and rotate body
 * vectors into the inertial frame:  v_eci = q ⊗ v_body ⊗ q*.
 * Every function takes an optional `out` and returns it.
 */
export type Vec3 = [number, number, number]
export type Quat = [number, number, number, number]

export const vec3 = (x = 0, y = 0, z = 0): Vec3 => [x, y, z]

export function set3(out: Vec3, x: number, y: number, z: number): Vec3 {
  out[0] = x
  out[1] = y
  out[2] = z
  return out
}

export function copy3(a: Readonly<Vec3>, out: Vec3 = vec3()): Vec3 {
  out[0] = a[0]
  out[1] = a[1]
  out[2] = a[2]
  return out
}

export const dot3 = (a: Readonly<Vec3>, b: Readonly<Vec3>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const len3 = (a: Readonly<Vec3>) => Math.hypot(a[0], a[1], a[2])

export function add3(a: Readonly<Vec3>, b: Readonly<Vec3>, out: Vec3 = vec3()): Vec3 {
  return set3(out, a[0] + b[0], a[1] + b[1], a[2] + b[2])
}

export function sub3(a: Readonly<Vec3>, b: Readonly<Vec3>, out: Vec3 = vec3()): Vec3 {
  return set3(out, a[0] - b[0], a[1] - b[1], a[2] - b[2])
}

export function scale3(a: Readonly<Vec3>, s: number, out: Vec3 = vec3()): Vec3 {
  return set3(out, a[0] * s, a[1] * s, a[2] * s)
}

/** a + b·s */
export function addScaled3(a: Readonly<Vec3>, b: Readonly<Vec3>, s: number, out: Vec3 = vec3()): Vec3 {
  return set3(out, a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s)
}

export function cross3(a: Readonly<Vec3>, b: Readonly<Vec3>, out: Vec3 = vec3()): Vec3 {
  return set3(out, a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])
}

/** Unit vector along a (or `fallback` when a is ~0). */
export function normalize3(a: Readonly<Vec3>, out: Vec3 = vec3(), fallback: Readonly<Vec3> = [0, 0, 1]): Vec3 {
  const l = len3(a)
  if (l < 1e-300) return copy3(fallback, out)
  return set3(out, a[0] / l, a[1] / l, a[2] / l)
}

/** Component of a perpendicular to the unit vector n. */
export function reject3(a: Readonly<Vec3>, n: Readonly<Vec3>, out: Vec3 = vec3()): Vec3 {
  const d = dot3(a, n)
  return set3(out, a[0] - n[0] * d, a[1] - n[1] * d, a[2] - n[2] * d)
}

/** Angle between two vectors, rad (0..π). Stable at small angles. */
export function angle3(a: Readonly<Vec3>, b: Readonly<Vec3>): number {
  const c = cross3(a, b)
  return Math.atan2(len3(c), dot3(a, b))
}

/** Rotate v about the unit axis k by angle θ (Rodrigues). */
export function rotateAxis3(v: Readonly<Vec3>, k: Readonly<Vec3>, theta: number, out: Vec3 = vec3()): Vec3 {
  const c = Math.cos(theta), s = Math.sin(theta)
  const kd = dot3(k, v) * (1 - c)
  const x = v[0] * c + (k[1] * v[2] - k[2] * v[1]) * s + k[0] * kd
  const y = v[1] * c + (k[2] * v[0] - k[0] * v[2]) * s + k[1] * kd
  const z = v[2] * c + (k[0] * v[1] - k[1] * v[0]) * s + k[2] * kd
  return set3(out, x, y, z)
}

/** Rotate about the z axis (the planet's spin axis) by θ. */
export function rotateZ3(v: Readonly<Vec3>, theta: number, out: Vec3 = vec3()): Vec3 {
  const c = Math.cos(theta), s = Math.sin(theta)
  return set3(out, v[0] * c - v[1] * s, v[0] * s + v[1] * c, v[2])
}

// ---------------------------------------------------------------------------
// Quaternions
// ---------------------------------------------------------------------------

export const quatIdentity = (): Quat => [1, 0, 0, 0]

export function quatMul(a: Readonly<Quat>, b: Readonly<Quat>, out: Quat = [1, 0, 0, 0]): Quat {
  const [aw, ax, ay, az] = a
  const [bw, bx, by, bz] = b
  out[0] = aw * bw - ax * bx - ay * by - az * bz
  out[1] = aw * bx + ax * bw + ay * bz - az * by
  out[2] = aw * by - ax * bz + ay * bw + az * bx
  out[3] = aw * bz + ax * by - ay * bx + az * bw
  return out
}

export function quatConj(q: Readonly<Quat>, out: Quat = [1, 0, 0, 0]): Quat {
  out[0] = q[0]
  out[1] = -q[1]
  out[2] = -q[2]
  out[3] = -q[3]
  return out
}

export function quatNormalize(q: Quat): Quat {
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1
  q[0] /= l
  q[1] /= l
  q[2] /= l
  q[3] /= l
  return q
}

/** Body → inertial: q ⊗ v ⊗ q*. */
export function quatRotate(q: Readonly<Quat>, v: Readonly<Vec3>, out: Vec3 = vec3()): Vec3 {
  const [w, x, y, z] = q
  // t = 2 (q.xyz × v)
  const tx = 2 * (y * v[2] - z * v[1])
  const ty = 2 * (z * v[0] - x * v[2])
  const tz = 2 * (x * v[1] - y * v[0])
  return set3(out, v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx))
}

/** Inertial → body: q* ⊗ v ⊗ q. */
export function quatRotateInv(q: Readonly<Quat>, v: Readonly<Vec3>, out: Vec3 = vec3()): Vec3 {
  return quatRotate([q[0], -q[1], -q[2], -q[3]], v, out)
}

export function quatFromAxisAngle(axis: Readonly<Vec3>, angle: number, out: Quat = [1, 0, 0, 0]): Quat {
  const h = angle / 2
  const s = Math.sin(h)
  out[0] = Math.cos(h)
  out[1] = axis[0] * s
  out[2] = axis[1] * s
  out[3] = axis[2] * s
  return out
}

/**
 * Quaternion from an orthonormal body basis given in the inertial frame:
 * the body x, y and z axes (columns of the rotation matrix).
 */
export function quatFromBasis(bx: Readonly<Vec3>, by: Readonly<Vec3>, bz: Readonly<Vec3>, out: Quat = [1, 0, 0, 0]): Quat {
  const m00 = bx[0], m01 = by[0], m02 = bz[0]
  const m10 = bx[1], m11 = by[1], m12 = bz[1]
  const m20 = bx[2], m21 = by[2], m22 = bz[2]
  const tr = m00 + m11 + m22
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2
    out[0] = 0.25 * s
    out[1] = (m21 - m12) / s
    out[2] = (m02 - m20) / s
    out[3] = (m10 - m01) / s
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2
    out[0] = (m21 - m12) / s
    out[1] = 0.25 * s
    out[2] = (m01 + m10) / s
    out[3] = (m02 + m20) / s
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2
    out[0] = (m02 - m20) / s
    out[1] = (m01 + m10) / s
    out[2] = 0.25 * s
    out[3] = (m12 + m21) / s
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2
    out[0] = (m10 - m01) / s
    out[1] = (m02 + m20) / s
    out[2] = (m12 + m21) / s
    out[3] = 0.25 * s
  }
  return quatNormalize(out)
}

/**
 * Rotation vector (axis · angle, body frame of `from`) that takes `from` to `to`,
 * along the shortest way.
 */
export function quatErrorVector(from: Readonly<Quat>, to: Readonly<Quat>, out: Vec3 = vec3()): Vec3 {
  const e = quatMul(quatConj(from), to)
  if (e[0] < 0) {
    e[0] = -e[0]
    e[1] = -e[1]
    e[2] = -e[2]
    e[3] = -e[3]
  }
  const s = Math.hypot(e[1], e[2], e[3])
  if (s < 1e-12) return set3(out, 2 * e[1], 2 * e[2], 2 * e[3])
  const angle = 2 * Math.atan2(s, e[0])
  return set3(out, (e[1] / s) * angle, (e[2] / s) * angle, (e[3] / s) * angle)
}
