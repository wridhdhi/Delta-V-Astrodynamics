import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { toDisplay, withEarthRotation } from '@/game/flightMath'
import type { Explosion } from '@/sim/simulation'
import { normalize3, vec3, type Vec3 } from '@/sim/vec3'
import { useFlight } from '@/store/flight'
import { commitPuffs, createPuffMesh, setPuff } from './puffs'
import { behindPlanet, view } from './view'

const FIRE_PER = 22
const SMOKE_PER = 18
const CAPACITY_FIRE = 12 * FIRE_PER
const CAPACITY_SMOKE = 12 * SMOKE_PER
/** Visual lifetimes, sim s. */
const FIRE_LIFE = 3.2
const SMOKE_LIFE = 14

/**
 * Fireball radius for a propellant explosion, m: R ≈ 1.45·M^(1/3) (M in kg,
 * propellant plus a share of the structure). 200 t of kerolox → ~85 m.
 */
function fireballRadius(e: Explosion): number {
  return 1.45 * Math.cbrt(Math.max(200, e.fuel + 0.2 * e.mass))
}

/** Small deterministic random numbers per explosion, so particles keep their paths frame to frame. */
function rng(seed: number) {
  let x = (seed * 2654435761) >>> 0
  return () => {
    x ^= x << 13
    x >>>= 0
    x ^= x >>> 17
    x ^= x << 5
    x >>>= 0
    return x / 4294967296
  }
}

interface Particle {
  dir: Vec3
  speed: number
  size: number
  delay: number
  spin: number
}

function particles(e: Explosion, n: number, salt: number, up: Readonly<Vec3>, hemisphere: boolean): Particle[] {
  const r = rng(e.id * 31 + salt)
  const out: Particle[] = []
  for (let i = 0; i < n; i++) {
    const u = r() * 2 - 1
    const a = r() * 2 * Math.PI
    const s = Math.sqrt(1 - u * u)
    const dir: Vec3 = [s * Math.cos(a), s * Math.sin(a), u]
    // On the ground the blast goes up and out, not into the ground.
    const along = dir[0] * up[0] + dir[1] * up[1] + dir[2] * up[2]
    if (hemisphere && along < 0) for (let j = 0; j < 3; j++) dir[j] = dir[j]! - 2 * along * up[j]!
    out.push({ dir, speed: 0.35 + 0.65 * r(), size: 0.35 + 0.5 * r(), delay: 0.25 * r(), spin: r() * 2 * Math.PI })
  }
  return out
}

/** Fireballs (fire, then a rising column of dark smoke) where the sim recorded explosions. */
export function Explosions() {
  const cache = useRef(new Map<number, { fire: Particle[]; smoke: Particle[]; up: Vec3 }>())
  const sessionSeen = useRef<unknown>(null)
  const tmp = useMemo(
    () => ({
      base: vec3(),
      d: vec3(),
      c: new THREE.Color(),
    }),
    [],
  )

  const fire = useMemo(() => createPuffMesh(CAPACITY_FIRE, { emissive: true, renderOrder: 6 }), [])
  const smoke = useMemo(() => createPuffMesh(CAPACITY_SMOKE, { shade: 0.55, renderOrder: 5 }), [])
  useEffect(
    () => () => {
      fire.dispose()
      smoke.dispose()
    },
    [fire, smoke],
  )

  useFrame(() => {
    const sess = useFlight.getState().session
    if (!sess || !view.ready) return
    if (sessionSeen.current !== sess) {
      sessionSeen.current = sess
      cache.current.clear()
    }
    const sim = sess.sim
    const now = sim.state.t
    const mag = view.magnify
    const [ax, ay, az] = view.anchor
    let nf = 0, ns = 0

    for (const e of sim.state.explosions) {
      const age = now - e.t
      if (age < 0 || age > SMOKE_LIFE) continue
      let parts = cache.current.get(e.id)
      if (!parts) {
        const up = normalize3(e.r)
        parts = { up, fire: particles(e, FIRE_PER, 1, up, !e.airborne), smoke: particles(e, SMOKE_PER, 2, up, !e.airborne) }
        cache.current.set(e.id, parts)
      }
      // Ground blasts stay with the turning ground; airborne ones coast on and slow down.
      const base = tmp.base
      if (e.airborne) {
        const tau = 2
        const k = tau * (1 - Math.exp(-age / tau))
        for (let j = 0; j < 3; j++) base[j] = e.r[j]! + e.v[j]! * k
      } else {
        withEarthRotation(e.r, sim.env.rotationRate, age, base)
      }
      toDisplay(base, view.k, base)
      if (behindPlanet(base, 20)) continue
      const R = fireballRadius(e) * mag
      const upRot: Vec3 = [...parts.up]
      if (!e.airborne) withEarthRotation(parts.up, sim.env.rotationRate, age, upRot)

      // Fire: expands fast, white-hot → orange → dark red, then gone.
      for (const p of parts.fire) {
        if (nf >= CAPACITY_FIRE) break
        const a = Math.max(0, age - p.delay)
        const u = a / FIRE_LIFE
        if (u >= 1) continue
        const grow = 1 - Math.exp(-a * 3.2)
        const rise = R * 0.35 * a
        for (let j = 0; j < 3; j++) tmp.d[j] = base[j]! + p.dir[j]! * R * p.speed * grow + upRot[j]! * rise
        fireColour(u, tmp.c)
        const alpha = Math.min(1, a / 0.08) * (1 - u * u) * 0.95
        setPuff(fire, nf, tmp.d[0] - ax, tmp.d[1] - ay, tmp.d[2] - az, R * p.size * (0.5 + 0.7 * grow), tmp.c, alpha, p.spin + a * 0.4)
        nf++
      }

      // Smoke: a dark column that rises and spreads.
      for (const p of parts.smoke) {
        if (ns >= CAPACITY_SMOKE) break
        const a = age - 0.4 - p.delay * 2
        if (a <= 0) continue
        const u = a / (SMOKE_LIFE - 1)
        if (u >= 1) continue
        const spread = R * (0.5 + 0.9 * p.speed) * (1 - Math.exp(-a * 0.8))
        const rise = R * (0.25 + 0.5 * p.speed) * Math.sqrt(a) * (e.airborne ? 0.3 : 1)
        for (let j = 0; j < 3; j++) tmp.d[j] = base[j]! + p.dir[j]! * spread + upRot[j]! * rise
        tmp.c.copy(SOOT).lerp(ASH, Math.min(1, u * 1.5))
        const alpha = Math.min(1, a / 0.6) * Math.pow(1 - u, 1.3) * 0.85
        setPuff(smoke, ns, tmp.d[0] - ax, tmp.d[1] - ay, tmp.d[2] - az, R * p.size * (0.8 + 1.1 * Math.min(1, a / 4)), tmp.c, alpha, p.spin + a * 0.05)
        ns++
      }
    }

    commitPuffs(fire, nf)
    commitPuffs(smoke, ns)
  }, 0)

  return (
    <>
      <primitive object={smoke.mesh} />
      <primitive object={fire.mesh} />
    </>
  )
}

const WHITE_HOT = new THREE.Color(1.0, 0.93, 0.7)
const ORANGE = new THREE.Color(1.0, 0.5, 0.1)
const EMBER = new THREE.Color(0.62, 0.17, 0.05)
const SOOT = new THREE.Color(0.3, 0.31, 0.34)
const ASH = new THREE.Color(0.66, 0.68, 0.71)

function fireColour(u: number, out: THREE.Color) {
  if (u < 0.2) return out.copy(WHITE_HOT).lerp(ORANGE, u / 0.2)
  return out.copy(ORANGE).lerp(EMBER, (u - 0.2) / 0.8)
}
