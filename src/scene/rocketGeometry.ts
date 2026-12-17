import * as THREE from 'three'

/**
 * Rocket dimensions in scene units (1 unit = 100 px of the Design mockup).
 * y = 0 is the engine exit plane, standing on the turntable.
 */
export const DIM = {
  s1: { y0: 0.22, y1: 2.18, r: 0.39, fuelR: 0.3, fuelY0: 0.32, fuelH: 1.76 },
  inter: { y0: 2.18, y1: 2.62, r0: 0.39, r1: 0.35 },
  s2: { y0: 2.62, y1: 3.76, r: 0.35, fuelR: 0.26, fuelY0: 2.72, fuelH: 0.94, bellY0: 2.34 },
  adapter: { y0: 3.76, y1: 3.84, r0: 0.3, r1: 0.2 },
  nose: { y0: 3.8, y1: 4.78, r: 0.35 },
  sat: { y0: 3.92, w: 0.32, h: 0.38, panelW: 0.07, panelH: 0.3 },
  /**
   * Apogee kick motor (Act III on): nozzle exit at y0, a near-spherical case
   * between caseY0 and caseY1, a payload fitting up to y1. The satellite then
   * rides `shift` higher (LAYOUT.kick.payloadShift, in units).
   */
  kick: { y0: 3.83, caseY0: 3.9, caseY1: 4.04, r: 0.062, y1: 4.12, shift: 0.2 },
  booster: { x: 0.64, y0: 0.22, y1: 1.52, r: 0.14, noseTop: 1.86, fuelR: 0.08, fuelY0: 0.3, fuelH: 1.14 },
  height: 4.78,
} as const

/** Engine bell: narrow throat at the top, flared exit at y = 0. */
export function bellGeometry(height: number, exitR: number, throatR: number): THREE.LatheGeometry {
  const pts: THREE.Vector2[] = []
  const n = 12
  for (let i = 0; i <= n; i++) {
    const t = i / n // 0 at exit, 1 at throat
    const r = throatR + (exitR - throatR) * Math.pow(1 - t, 1.6)
    pts.push(new THREE.Vector2(r, t * height))
  }
  pts.push(new THREE.Vector2(throatR * 0.7, height * 1.08))
  return new THREE.LatheGeometry(pts, 32)
}

/** Ogive nose: base radius r at y = 0, point at y = h. */
export function noseGeometry(r: number, h: number): THREE.LatheGeometry {
  const pts: THREE.Vector2[] = [new THREE.Vector2(0, 0)]
  const n = 24
  for (let i = 0; i <= n; i++) {
    const t = i / n
    const rr = r * Math.pow(1 - t, 0.7) * (1 + 0.7 * t)
    pts.push(new THREE.Vector2(Math.max(rr, 0.0001), t * h))
  }
  return new THREE.LatheGeometry(pts, 48)
}

const cache = new Map<string, THREE.BufferGeometry>()

/** Shared geometries, built once. */
export function geo<T extends THREE.BufferGeometry>(key: string, make: () => T): T {
  let g = cache.get(key)
  if (!g) {
    g = make()
    cache.set(key, g)
  }
  return g as T
}
