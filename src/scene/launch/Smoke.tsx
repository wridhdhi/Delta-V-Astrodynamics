import { useEffect, useMemo } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { toDisplay, withEarthRotation } from '@/game/flightMath'
import { pressureRatio } from '@/sim/atmosphere'
import { cross3, normalize3, vec3, type Vec3 } from '@/sim/vec3'
import { STAGE_IDS } from '@/sim/vehicle'
import { useFlight } from '@/store/flight'
import { useSettings } from '@/store/settings'
import { FlowSmoke } from './FlowSmoke'
import { commitPuffs, createPuffMesh, setPuff } from './puffs'
import { behindPlanet, view } from './view'

const CAPACITY = 2400
/** Seconds of sim time between billows at sea level. */
const SPAWN_EVERY = 0.045
/** Fine grains thrown round each billow: the cloud reads as particles, not blobs. */
const GRAINS = 3
/** A puff hangs this long aloft, and longer in the cloud round the pad. */
const LIFE_AIR = 18
const LIFE_GROUND = 26
/** No smoke above this altitude (the plume stops condensing). */
const SMOKE_CEILING = 45_000
/** Near the ground the cloud spreads out along the ground, all round the pad. */
const GROUND_SPREAD_ALT = 60

const WARM = new THREE.Color(1.0, 0.86, 0.66)
const WHITE = new THREE.Color(0.97, 0.97, 0.98)
const AGED = new THREE.Color(0.86, 0.87, 0.89)
const SOOT = new THREE.Color(0.78, 0.79, 0.81)

interface Puff {
  /** Emission point, inertial (m), at time t0. */
  r: Vec3
  /** Drift direction and a perpendicular for the wander (display frame, unit). */
  dir: Vec3
  side: Vec3
  t0: number
  life: number
  size: number
  /** −1..1, for the sideways wander. */
  wander: number
  spin: number
  ground: boolean
  /** A fine grain (small, quick, a shade darker) rather than a billow. */
  grain: boolean
  /** Offset from the trail, display frame (m per unit of the rocket's magnification). */
  off: Vec3
}

/** Exhaust smoke in the style chosen in Settings: the Flow particle stream (default) or the Billows. */
export function Smoke() {
  const style = useSettings((s) => s.smoke)
  return style === 'billows' ? <BillowSmoke /> : <FlowSmoke />
}

/**
 * Billows smoke: soft lit billboards that billow, drift and fade (one
 * instanced draw call). A puff stays in the air where it was emitted (the
 * air turns with the Earth), so the trail marks the path flown; drift and
 * size scale with the rocket's magnification, so it reads at every zoom.
 */
function BillowSmoke() {
  const puffs = useMemo(() => createPuffMesh(CAPACITY, { shade: 0.56, renderOrder: 4 }), [])
  useEffect(() => () => puffs.dispose(), [puffs])
  const state = useMemo(
    () => ({
      puffs: [] as Puff[],
      lastSpawn: -Infinity,
      prevR: vec3(),
      session: null as unknown,
      d: vec3(),
      up: vec3(),
      east: vec3(),
      north: vec3(),
      c: new THREE.Color(),
    }),
    [],
  )

  useFrame(() => {
    const sess = useFlight.getState().session
    if (!sess || !view.ready) return
    const sim = sess.sim
    const s = sim.state
    const now = s.t

    // A new flight clears the sky.
    if (state.session !== sess) {
      state.session = sess
      state.puffs.length = 0
      state.lastSpawn = -Infinity
      state.prevR = [s.r[0], s.r[1], s.r[2]]
    }

    // Spawn along the path travelled since the last frame.
    const alt = sim.altitude
    const burning = STAGE_IDS.some((id) => sim.isBurning(id))
    if (burning && alt < SMOKE_CEILING && !s.crashed) {
      const density = Math.max(0.12, pressureRatio(alt))
      const every = SPAWN_EVERY / density
      if (state.lastSpawn === -Infinity) state.lastSpawn = now - every
      let spawned = 0
      const due = Math.floor((now - state.lastSpawn) / every)
      sim.localFrame(s.r, state.up, state.east, state.north)
      for (let i = 1; i <= due && spawned < 12; i++) {
        const f = due > 0 ? i / due : 1
        const ground = alt < GROUND_SPREAD_ALT
        // Drift: back along the exhaust; on the pad, out along the ground in any direction.
        const dir: Vec3 = [-view.axis[0], -view.axis[1], -view.axis[2]]
        if (ground) {
          const a = Math.random() * 2 * Math.PI
          for (let j = 0; j < 3; j++) dir[j] = Math.cos(a) * state.east[j]! + Math.sin(a) * state.north[j]!
        }
        const side = normalize3(cross3(dir, state.up), vec3(), state.east)
        const r: Vec3 = [0, 0, 0]
        for (let j = 0; j < 3; j++) r[j] = state.prevR[j]! + (s.r[j]! - state.prevR[j]!) * f
        const t0 = state.lastSpawn + every * i
        const life = (ground ? LIFE_GROUND : LIFE_AIR) * (0.8 + 0.4 * Math.random())
        for (let g = 0; g <= GRAINS; g++) {
          const grain = g > 0
          const off: Vec3 = [0, 0, 0]
          if (grain) for (let j = 0; j < 3; j++) off[j] = (Math.random() * 2 - 1) * 0.7
          if (state.puffs.length >= CAPACITY) state.puffs.shift()
          state.puffs.push({
            r,
            dir,
            side,
            t0,
            life: grain ? life * (0.45 + 0.3 * Math.random()) : life,
            size: grain ? 0.16 + Math.random() * 0.2 : 0.75 + Math.random() * 0.6,
            wander: Math.random() * 2 - 1,
            spin: Math.random() * 2 * Math.PI,
            ground,
            grain,
            off,
          })
        }
        spawned++
      }
      state.lastSpawn += every * Math.max(due, 0)
      if (due > spawned) state.lastSpawn = now
    } else {
      state.lastSpawn = -Infinity
    }
    state.prevR[0] = s.r[0]
    state.prevR[1] = s.r[1]
    state.prevR[2] = s.r[2]

    // Age out and draw.
    for (let i = state.puffs.length - 1; i >= 0; i--) {
      const p = state.puffs[i]!
      if (now - p.t0 > p.life) state.puffs.splice(i, 1)
    }

    const sd = view.sDisp
    const [ax, ay, az] = view.anchor
    const d = state.d
    const c = state.c
    let n = 0
    for (const p of state.puffs) {
      const age = Math.max(0, now - p.t0)
      const u = age / p.life
      // Smoke hangs in the air, which turns with the Earth.
      withEarthRotation(p.r, sim.env.rotationRate, age, d)
      toDisplay(d, view.k, d)
      const reach = (p.ground ? 5.5 : 2.8) * (p.grain ? 1.35 : 1)
      const drift = sd * reach * (1 - Math.exp(-age * 0.9))
      const wander = sd * 0.6 * p.wander * Math.sqrt(age)
      const spread = sd * (0.25 + 0.75 * (1 - Math.exp(-age * 0.6)))
      for (let j = 0; j < 3; j++) d[j] = d[j]! + p.dir[j]! * drift + p.side[j]! * wander + p.off[j]! * spread
      // Ground cloud billows up a little as it spreads.
      if (p.ground) for (let j = 0; j < 3; j++) d[j] = d[j]! + state.up[j]! * sd * 0.5 * (1 - Math.exp(-age * 0.4))
      const grow = 1 - Math.exp(-age * 0.45)
      const radius = sd * p.size * (p.grain ? 0.6 + 0.9 * grow : 0.3 + (p.ground ? 2.2 : 1.5) * grow)
      // Lit by the flame when fresh, then white, greying as it thins.
      c.copy(WARM).lerp(WHITE, Math.min(1, age / 0.5)).lerp(p.grain ? SOOT : AGED, p.grain ? 0.35 + 0.65 * u : u)
      const fadeIn = Math.min(1, age / 0.2)
      const alpha = behindPlanet(d) ? 0 : (p.grain ? 0.9 : 0.95) * fadeIn * Math.pow(1 - u, p.grain ? 1.1 : 1.6)
      setPuff(puffs, n, d[0] - ax, d[1] - ay, d[2] - az, radius, c, alpha, p.spin + age * 0.05 * p.wander)
      n++
    }
    commitPuffs(puffs, n)
  }, 0)

  return <primitive object={puffs.mesh} />
}
