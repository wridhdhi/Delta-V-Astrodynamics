import { useEffect, useMemo } from 'react'
import { useFrame } from '@react-three/fiber'
import { displayRadius, toDisplay } from '@/game/flightMath'
import { pressureRatio } from '@/sim/atmosphere'
import { R_EARTH } from '@/sim/constants'
import { vec3, type Vec3 } from '@/sim/vec3'
import { STAGE_IDS } from '@/sim/vehicle'
import { useFlight } from '@/store/flight'
import { createDotMesh } from './dots'
import { curlNoise } from './flowField'
import { behindPlanet, view } from './view'

/*
 * Flow smoke: thousands of small particles carried by the exhaust jet and a
 * curl-noise flow field, so the plume reads as a stream of particles
 * winding into threads rather than as images. Each is drawn as a short
 * streak along its motion. Lengths are in units of the rocket's
 * magnification (view.sDisp, m per model unit; the rocket is ~4.8 units
 * tall), so the plume reads at every zoom. Display only.
 */

declare global {
  interface Window {
    /** Dev only: live Flow-smoke particles and the last frame's update time (ms). */
    __deltavSmoke?: { n: number; ms: number }
  }
}

const CAPACITY = 12000
/** Sim seconds between emissions at sea level (fewer as the air thins). */
const SPAWN_EVERY = 0.016
const PER_SPAWN = 12
/** Once fast, one emission per this many pixels of path flown. */
const SPACING_PX = 4
/** Most emissions per frame (time warp). */
const MAX_EMIT = 24
/** No smoke above this altitude (the plume stops condensing). */
const SMOKE_CEILING = 45_000
/** The jet meets the ground only on the pad, drawn at true scale. */
const GROUND_ALT = 300
const GROUND_MAX_MAGNIFY = 3
/** Exhaust jet speed (units/s), its spread at sea level, and the air's drag on it (1/s). */
const JET = 15
const CONE = 0.07
const DRAG = 2.3
/** Curl-noise strength (units/s) once a particle has slowed; it eases off with age. And the rise (units/s²). */
const SWIRL = 2.4
const BUOYANCY = 0.32
/** Lifetimes, s. */
const LIFE = 8
const LIFE_JITTER = 4
/** Longest integration step, s. */
const MAX_STEP = 1 / 30

const WARM: Vec3 = [1.0, 0.84, 0.62]
const LIT: Vec3 = [0.98, 0.98, 0.99]
const SHADOW: Vec3 = [0.5, 0.53, 0.59]
/** Light direction on screen (up-left), as the scene light falls. */
const LX = -0.4, LY = 0.92

export function FlowSmoke() {
  const dots = useMemo(() => createDotMesh(CAPACITY, 4), [])
  useEffect(() => () => dots.dispose(), [dots])
  const st = useMemo(
    () => ({
      n: 0,
      frame: 0,
      /** Emission point, Earth-fixed (inertial at t = 0), m; and its radius. */
      e: new Float64Array(CAPACITY * 3),
      er: new Float64Array(CAPACITY),
      /** Field coordinates of the emission point (display / sDisp). */
      q: new Float64Array(CAPACITY * 3),
      /** Offset from the emission point (display frame, units), jet velocity, field velocity, last total velocity. */
      o: new Float64Array(CAPACITY * 3),
      v: new Float64Array(CAPACITY * 3),
      f: new Float32Array(CAPACITY * 3),
      w: new Float32Array(CAPACITY * 3),
      up: new Float32Array(CAPACITY * 3),
      t0: new Float64Array(CAPACITY),
      life: new Float32Array(CAPACITY),
      size: new Float32Array(CAPACITY),
      /** Height of the emission point above the ground, units (huge = no ground). */
      gh: new Float32Array(CAPACITY),
      tone: new Float32Array(CAPACITY),
      lastSpawn: -Infinity,
      lastT: 0,
      prevR: vec3(),
      session: null as unknown,
      d: vec3(),
      up3: vec3(),
      east: vec3(),
      north: vec3(),
      c: new Float64Array(3),
    }),
    [],
  )

  useFrame(() => {
    const sess = useFlight.getState().session
    if (!sess || !view.ready) return
    const tStart = performance.now()
    const sim = sess.sim
    const s = sim.state
    const now = s.t
    const omega = sim.env.rotationRate
    const sd = view.sDisp
    st.frame++

    if (st.session !== sess) {
      st.session = sess
      st.n = 0
      st.lastSpawn = -Infinity
      st.lastT = now
      st.prevR = [s.r[0], s.r[1], s.r[2]]
    }

    // --- Emit along the path flown since the last frame --------------------
    const alt = sim.altitude
    const burning = STAGE_IDS.some((id) => sim.isBurning(id))
    if (burning && alt < SMOKE_CEILING && !s.crashed) {
      const density = Math.max(0.1, pressureRatio(alt))
      // Emit by time, or by path flown once the rocket is fast, so the trail
      // stays dense on screen; fewer per emission then, and shorter-lived, to
      // stay in budget. Speed relative to the air, altitude drawn ×k.
      const vax = s.v[0] + omega * s.r[1], vay = s.v[1] - omega * s.r[0], vaz = s.v[2]
      sim.localFrame(s.r, st.up3, st.east, st.north)
      const vr = vax * st.up3[0] + vay * st.up3[1] + vaz * st.up3[2]
      const vh = Math.sqrt(Math.max(0, vax * vax + vay * vay + vaz * vaz - vr * vr))
      const speedPx = Math.hypot(vh, view.k * vr) / view.mPerPx
      const timeRate = density / SPAWN_EVERY
      const rate = Math.max(timeRate, speedPx / SPACING_PX)
      const every = 1 / rate
      const per = Math.max(4, Math.round(PER_SPAWN * Math.min(1, (2 * timeRate) / rate)))
      const lifeScale = Math.min(1, (0.85 * CAPACITY) / (rate * per * (LIFE + LIFE_JITTER / 2)))
      const ground = alt < GROUND_ALT && view.magnify < GROUND_MAX_MAGNIFY
      if (st.lastSpawn === -Infinity) st.lastSpawn = now - every
      const due = Math.floor((now - st.lastSpawn) / every)
      const emit = Math.min(due, MAX_EMIT)
      if (emit > 0) {
        const d = st.d
        // The nozzle, as an offset from the vehicle's point (units).
        toDisplay(s.r, view.k, d)
        const nx = (view.nozzle[0] - d[0]) / sd, ny = (view.nozzle[1] - d[1]) / sd, nz = (view.nozzle[2] - d[2]) / sd
        const ax = -view.axis[0], ay = -view.axis[1], az = -view.axis[2]
        // In thin air the plume opens out wide.
        const cone = CONE + 0.45 * (1 - Math.min(1, density / 0.6))
        const [ux, uy, uz] = st.up3
        for (let k = 1; k <= emit; k++) {
          const f = k / emit
          const rx = st.prevR[0] + (s.r[0] - st.prevR[0]) * f
          const ry = st.prevR[1] + (s.r[1] - st.prevR[1]) * f
          const rz = st.prevR[2] + (s.r[2] - st.prevR[2]) * f
          const t0 = now - (emit - k) * every
          const rm = Math.hypot(rx, ry, rz)
          const dr = displayRadius(rm, view.k) / rm
          const gh = ground ? (displayRadius(rm, view.k) - R_EARTH) / sd : 1e9
          // Earth-fixed: undo the turn since t = 0.
          const ca = Math.cos(-omega * t0), sa = Math.sin(-omega * t0)
          const ex = rx * ca - ry * sa, ey = rx * sa + ry * ca
          for (let p = 0; p < per && st.n < CAPACITY; p++) {
            const i = st.n++
            const i3 = i * 3
            st.e[i3] = ex
            st.e[i3 + 1] = ey
            st.e[i3 + 2] = rz
            st.er[i] = rm
            st.q[i3] = (rx * dr) / sd
            st.q[i3 + 1] = (ry * dr) / sd
            st.q[i3 + 2] = (rz * dr) / sd
            const jx = Math.random() * 2 - 1, jy = Math.random() * 2 - 1, jz = Math.random() * 2 - 1
            st.o[i3] = nx + jx * 0.1
            st.o[i3 + 1] = ny + jy * 0.1
            st.o[i3 + 2] = nz + jz * 0.1
            const speed = JET * (0.55 + 0.9 * Math.random())
            st.v[i3] = st.w[i3] = (ax + jx * cone) * speed
            st.v[i3 + 1] = st.w[i3 + 1] = (ay + jy * cone) * speed
            st.v[i3 + 2] = st.w[i3 + 2] = (az + jz * cone) * speed
            st.f[i3] = st.f[i3 + 1] = st.f[i3 + 2] = 0
            st.up[i3] = ux
            st.up[i3 + 1] = uy
            st.up[i3 + 2] = uz
            st.t0[i] = t0
            st.gh[i] = gh
            // The cloud round the pad lingers.
            st.life[i] = (LIFE + LIFE_JITTER * Math.random()) * (ground ? 1.4 : lifeScale)
            st.size[i] = 0.6 + 0.8 * Math.random() * Math.random()
            st.tone[i] = 0.9 + 0.16 * Math.random()
          }
        }
      }
      st.lastSpawn = due > emit ? now : st.lastSpawn + every * due
    } else {
      st.lastSpawn = -Infinity
    }
    st.prevR[0] = s.r[0]
    st.prevR[1] = s.r[1]
    st.prevR[2] = s.r[2]

    // --- Age out (swap the last one in) -------------------------------------
    for (let i = st.n - 1; i >= 0; i--) {
      if (now - st.t0[i]! <= st.life[i]!) continue
      const last = --st.n
      if (i !== last) copyParticle(st, last, i)
    }

    // --- Advect: jet momentum with drag, rise, and the curl field ---------------
    const dt = Math.min(now - st.lastT, 2)
    st.lastT = now
    if (dt > 0) {
      const steps = Math.min(8, Math.ceil(dt / MAX_STEP))
      const h = dt / steps
      const decay = Math.exp(-DRAG * h)
      const c = st.c
      const parity = st.frame & 1
      for (let step = 0; step < steps; step++) {
        const t = now - dt + (step + 1) * h
        for (let i = 0; i < st.n; i++) {
          const i3 = i * 3
          const ox = st.o[i3]!, oy = st.o[i3 + 1]!, oz = st.o[i3 + 2]!
          // The field, for half the particles each frame (it changes slowly).
          if (step === 0 && (i & 1) === parity) {
            const age = Math.max(0, t - st.t0[i]!)
            curlNoise(st.q[i3]! + ox, st.q[i3 + 1]! + oy, st.q[i3 + 2]! + oz, t, c)
            const sw = SWIRL * (1 - 0.8 * Math.exp(-age * 1.4)) * (0.35 + 0.65 * Math.exp(-age / 3))
            st.f[i3] = c[0]! * sw
            st.f[i3 + 1] = c[1]! * sw
            st.f[i3 + 2] = c[2]! * sw
          }
          const ux = st.up[i3]!, uy = st.up[i3 + 1]!, uz = st.up[i3 + 2]!
          let vx = st.v[i3]! * decay + ux * BUOYANCY * h
          let vy = st.v[i3 + 1]! * decay + uy * BUOYANCY * h
          let vz = st.v[i3 + 2]! * decay + uz * BUOYANCY * h
          const wx = vx + st.f[i3]!, wy = vy + st.f[i3 + 1]!, wz = vz + st.f[i3 + 2]!
          let px = ox + wx * h
          let py = oy + wy * h
          let pz = oz + wz * h
          // The ground: the jet turns and runs out along it.
          const height = st.gh[i]! + px * ux + py * uy + pz * uz
          if (height < 0) {
            px -= ux * height
            py -= uy * height
            pz -= uz * height
            const vu = vx * ux + vy * uy + vz * uz
            if (vu < 0) {
              vx -= vu * ux
              vy -= vu * uy
              vz -= vu * uz
              let hx = vx, hy = vy, hz = vz
              let hl = Math.hypot(hx, hy, hz)
              if (hl < 0.25 * -vu) {
                // Straight down: pick a way out at random.
                const a = Math.random() * 2 * Math.PI
                const ca = Math.cos(a), sa = Math.sin(a)
                hx = ca * st.east[0] + sa * st.north[0]
                hy = ca * st.east[1] + sa * st.north[1]
                hz = ca * st.east[2] + sa * st.north[2]
                hl = 1
              }
              const k = (0.6 * -vu) / hl
              vx += hx * k + ux * 0.08 * -vu
              vy += hy * k + uy * 0.08 * -vu
              vz += hz * k + uz * 0.08 * -vu
            }
          }
          st.o[i3] = px
          st.o[i3 + 1] = py
          st.o[i3 + 2] = pz
          st.v[i3] = vx
          st.v[i3 + 1] = vy
          st.v[i3 + 2] = vz
          st.w[i3] = wx
          st.w[i3 + 1] = wy
          st.w[i3 + 2] = wz
        }
      }
    }

    // --- Draw -------------------------------------------------------------------
    // The smoke hangs in the air, which turns with the Earth: one turn for all.
    const cr = Math.cos(omega * now), sr = Math.sin(omega * now)
    const [ax0, ay0, az0] = view.anchor
    const [rx, ry, rz] = view.right
    const [cux, cuy, cuz] = view.up
    const pxPerUnit = sd / view.mPerPx
    const m = dots.matrices
    const col = dots.colors
    const alp = dots.alphas
    const d = st.d
    let n = 0
    for (let i = 0; i < st.n; i++) {
      const i3 = i * 3
      const age = Math.max(0, now - st.t0[i]!)
      const u = age / st.life[i]!
      const ex = st.e[i3]!, ey = st.e[i3 + 1]!
      const rm = st.er[i]!
      const k = displayRadius(rm, view.k) / rm
      const ox = st.o[i3]!, oy = st.o[i3 + 1]!, oz = st.o[i3 + 2]!
      d[0] = (ex * cr - ey * sr) * k + ox * sd
      d[1] = (ex * sr + ey * cr) * k + oy * sd
      d[2] = st.e[i3 + 2]! * k + oz * sd
      if (behindPlanet(d)) continue
      const grow = 1 - Math.exp(-age * 0.6)
      const rPx = Math.min(3.2, Math.max(0.8, st.size[i]! * (0.035 + 0.07 * grow) * pxPerUnit))
      const j = n * 16
      m[j] = rPx * view.mPerPx
      // Streak along the motion on screen: about 1/40 s of travel, at most 5 dots long.
      const wx = st.w[i3]!, wy = st.w[i3 + 1]!, wz = st.w[i3 + 2]!
      const vsx = (wx * rx + wy * ry + wz * rz) * pxPerUnit
      const vsy = (wx * cux + wy * cuy + wz * cuz) * pxPerUnit
      const vs = Math.hypot(vsx, vsy)
      m[j + 1] = vs > 1e-6 ? vsx / vs : 1
      m[j + 2] = vs > 1e-6 ? vsy / vs : 0
      m[j + 4] = Math.min(5, Math.max(1, (vs * 0.025) / rPx))
      m[j + 12] = d[0] - ax0
      m[j + 13] = d[1] - ay0
      m[j + 14] = d[2] - az0
      // Lit on the side toward the light, shadowed away from it.
      const sx = ox * rx + oy * ry + oz * rz
      const sy = ox * cux + oy * cuy + oz * cuz
      const lit = 0.5 + 0.5 * Math.max(-1, Math.min(1, (sx * LX + sy * LY) / 2.2))
      const wl = 0.3 + 0.7 * lit
      const fresh = Math.max(0, 1 - age / 0.15)
      const tone = st.tone[i]! * (1 - 0.1 * u)
      for (let c = 0; c < 3; c++) {
        const base = (SHADOW[c]! + (LIT[c]! - SHADOW[c]!) * wl) * tone
        col[n * 3 + c] = base + (WARM[c]! - base) * fresh
      }
      const fadeIn = Math.min(1, age / 0.12)
      alp[n] = 0.6 * fadeIn * Math.pow(1 - u, 1.4)
      n++
    }
    dots.commit(n)
    if (import.meta.env.DEV) window.__deltavSmoke = { n: st.n, ms: performance.now() - tStart }
  }, 0)

  return <primitive object={dots.mesh} />
}

type Store = {
  e: Float64Array
  er: Float64Array
  q: Float64Array
  o: Float64Array
  v: Float64Array
  f: Float32Array
  w: Float32Array
  up: Float32Array
  t0: Float64Array
  life: Float32Array
  size: Float32Array
  gh: Float32Array
  tone: Float32Array
}

function copyParticle(st: Store, from: number, to: number) {
  for (const a of [st.e, st.q, st.o, st.v, st.f, st.w, st.up]) {
    a[to * 3] = a[from * 3]!
    a[to * 3 + 1] = a[from * 3 + 1]!
    a[to * 3 + 2] = a[from * 3 + 2]!
  }
  for (const a of [st.er, st.t0, st.life, st.size, st.gh, st.tone]) a[to] = a[from]!
}
