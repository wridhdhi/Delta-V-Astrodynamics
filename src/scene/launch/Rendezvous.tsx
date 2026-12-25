/**
 * Act V in the Launch scene: the target station, its orbit, its LVLH axes
 * and the chaser's path as seen from it. The orbit, the path and the axes
 * are lines in the main pass (depth tested against the planet); the station
 * is drawn in the overlay pass with the chaser, at the same magnification
 * close in, so the two craft sit where they are relative to each other.
 */
import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { toDisplay } from '@/game/flightMath'
import { TARGET_PORT } from '@/game/rendezvous'
import { hillFrame } from '@/sim/cw'
import { propagateKepler } from '@/sim/orbit'
import { len3, vec3 } from '@/sim/vec3'
import { useFlight } from '@/store/flight'
import { accent } from '@/styles/tokens'
import { hardwareMaterial, panelMaterial, shellMaterial } from '../materials'
import { geo } from '../rocketGeometry'
import { DynamicLine } from './DynamicLine'
import { placeLabel } from './labels'
import { behindPlanet, displayToScreen, smoothstep, view } from './view'

const ORBIT_PTS = 181
const TRACK_PTS = 722
/** The station is drawn at least this many pixels long. */
const STATION_MIN_PX = 14
/** Its module length, m (the port sits TARGET_PORT behind the centre). */
const MODULE_LEN = 2 * TARGET_PORT
/** LVLH axes: length on screen, px; shown below this zoom. */
const AXIS_PX = 56
const AXES_ZOOM = 1.3
/** The station's name gives way to the chaser's pill inside this box about the chaser, px. */
const LABEL_CLEAR_X = 230
const LABEL_CLEAR_Y = 44

/** Target orbit (dashed), the chaser's path in the target's frame, and the target's LVLH axes. */
export function RendezvousLines() {
  const lines = useMemo(
    () => ({
      orbit: new DynamicLine(ORBIT_PTS, { color: accent.emerald, width: 1, opacity: 0.8, dash: [3, 5] }),
      track: new DynamicLine(TRACK_PTS, { color: accent.blue, width: 1.5, opacity: 0.9 }),
      ax: new DynamicLine(2, { color: accent.red, width: 2 }),
      ay: new DynamicLine(2, { color: accent.blue, width: 2 }),
      az: new DynamicLine(2, { color: accent.emerald, width: 2 }),
    }),
    [],
  )
  useEffect(() => () => Object.values(lines).forEach((l) => l.dispose()), [lines])
  const buf = useMemo(() => ({ w: new Float64Array(TRACK_PTS * 3), p: vec3(), q: vec3(), v: vec3(), d: vec3(), s: [0, 0] as [number, number], c: [0, 0] as [number, number] }), [])

  useFrame((state) => {
    const sess = useFlight.getState().session
    const rv = sess?.rv
    const tg = sess?.sim.state.target
    if (!sess || !rv || !tg || !view.ready) {
      Object.values(lines).forEach((l) => l.hide())
      placeLabel('station', false)
      return
    }
    const { width, height } = state.size
    const { k, mPerPx, anchor } = view
    const { w, p, q, v, d } = buf
    const put = (i: number, x: Readonly<number[]>) => {
      w[3 * i] = x[0]! - anchor[0]
      w[3 * i + 1] = x[1]! - anchor[1]
      w[3 * i + 2] = x[2]! - anchor[2]
    }
    // The target's orbit, one period ahead from where it is.
    const mu = sess.sim.env.mu
    const a = 1 / (2 / len3(tg.r) - (tg.v[0] ** 2 + tg.v[1] ** 2 + tg.v[2] ** 2) / mu)
    const T = 2 * Math.PI * Math.sqrt(Math.max(1, a) ** 3 / mu)
    for (let i = 0; i < ORBIT_PTS; i++) {
      if (!propagateKepler(tg.r, tg.v, (T * i) / (ORBIT_PTS - 1), mu, q, v)) break
      put(i, toDisplay(q, k, p))
    }
    lines.orbit.set(w, ORBIT_PTS, mPerPx, width, height)

    // The chaser's path, fixed in the target's frame (Hill: x up, y along track, z normal).
    const f = hillFrame(tg.r, tg.v)
    const tr = rv.track
    let n = 0
    for (let i = 0; i < tr.length && n < TRACK_PTS - 1; i++, n++) {
      const h = tr[i]!
      for (let j = 0; j < 3; j++) q[j] = tg.r[j]! + f.x[j]! * h[0] + f.y[j]! * h[1] + f.z[j]! * h[2]
      put(n, toDisplay(q, k, p))
    }
    const rel = rv.relative()
    for (let j = 0; j < 3; j++) q[j] = tg.r[j]! + f.x[j]! * rel.r[0] + f.y[j]! * rel.r[1] + f.z[j]! * rel.r[2]
    put(n++, toDisplay(q, k, p))
    if (n > 1) lines.track.set(w, n, mPerPx, width, height)
    else lines.track.hide()

    // LVLH axes at the target, close in.
    toDisplay(tg.r, k, d)
    const show = view.z < AXES_ZOOM && !behindPlanet(d)
    const L = AXIS_PX * mPerPx * (1 - smoothstep(AXES_ZOOM - 0.3, AXES_ZOOM, view.z))
    const axis = (line: DynamicLine, u: Readonly<number[]>) => {
      if (!show) return line.hide()
      put(0, d)
      put(1, [d[0] + u[0]! * L, d[1] + u[1]! * L, d[2] + u[2]! * L])
      line.set(w, 2, mPerPx, width, height)
    }
    axis(lines.ax, f.x)
    axis(lines.ay, f.y)
    axis(lines.az, f.z)

    // Its label, beside the marker.
    displayToScreen(d, buf.s)
    const on = buf.s[0] > -20 && buf.s[0] < width + 20 && buf.s[1] > -20 && buf.s[1] < height + 20
    // Close in, the chaser's pill (right of the chaser) would sit on the station's name: keep only
    // the marker then (the range is on the Mission card).
    displayToScreen(view.centre, buf.c)
    const dx = buf.s[0] - buf.c[0]
    const crowded = Math.abs(buf.s[1] - buf.c[1]) < LABEL_CLEAR_Y && dx > -LABEL_CLEAR_X && dx < LABEL_CLEAR_X
    placeLabel('station', on && !behindPlanet(d), buf.s[0], buf.s[1], undefined, crowded)
  })

  return (
    <>
      <primitive object={lines.orbit.line} />
      <primitive object={lines.track.line} />
      <primitive object={lines.ax.line} />
      <primitive object={lines.ay.line} />
      <primitive object={lines.az.line} />
    </>
  )
}

const m4 = new THREE.Matrix4()
const bx = new THREE.Vector3()
const by = new THREE.Vector3()
const bz = new THREE.Vector3()

/**
 * The target station (overlay pass): one module along V-bar with its docking
 * port at the back, a truss across the orbit and two solar wings. Built in
 * metres; drawn at the chaser's magnification, and never under a few pixels.
 */
export function TargetStation() {
  const ref = useRef<THREE.Group>(null)
  const tmp = useRef(vec3())
  useFrame(() => {
    const g = ref.current
    const sess = useFlight.getState().session
    const tg = sess?.rv ? sess.sim.state.target : undefined
    if (!g) return
    if (!tg || !view.ready) {
      g.visible = false
      return
    }
    const d = toDisplay(tg.r, view.k, tmp.current)
    g.visible = !behindPlanet(d)
    const f = hillFrame(tg.r, tg.v)
    // The group's origin is the docking port (TARGET_PORT behind the centre), so both craft grow about their ports.
    g.position.set(d[0] - f.y[0]! * TARGET_PORT - view.anchor[0], d[1] - f.y[1]! * TARGET_PORT - view.anchor[1], d[2] - f.y[2]! * TARGET_PORT - view.anchor[2])
    // Model x up (R-bar), y along the orbit (V-bar), z across it (H-bar).
    bx.set(f.x[0], f.x[1], f.x[2])
    by.set(f.y[0], f.y[1], f.y[2])
    bz.set(f.z[0], f.z[1], f.z[2])
    g.quaternion.setFromRotationMatrix(m4.makeBasis(bx, by, bz))
    g.scale.setScalar(Math.max(view.magnify, (STATION_MIN_PX * view.mPerPx) / MODULE_LEN))
  })
  return (
    <group ref={ref} visible={false}>
      <group position={[0, TARGET_PORT, 0]}>
      {/* Pressurised module, its centre at the station's centre of mass. */}
      <mesh material={shellMaterial} geometry={geo('st-module', () => new THREE.CylinderGeometry(2.1, 2.1, MODULE_LEN - 1.2, 24))} />
      {/* Docking port: a short ring at the back (−V-bar), facing the chaser. */}
      <mesh material={hardwareMaterial} position={[0, -TARGET_PORT + 0.3, 0]} geometry={geo('st-port', () => new THREE.CylinderGeometry(0.8, 1.1, 0.6, 20))} />
      {/* Truss across the orbit, and two wings. */}
      <mesh material={hardwareMaterial} geometry={geo('st-truss', () => new THREE.BoxGeometry(0.5, 0.5, 26))} />
      <mesh material={panelMaterial} position={[0, 0, 9]} geometry={geo('st-wing', () => new THREE.BoxGeometry(0.08, 4, 12))} />
      <mesh material={panelMaterial} position={[0, 0, -9]} geometry={geo('st-wing', () => new THREE.BoxGeometry(0.08, 4, 12))} />
      </group>
    </group>
  )
}
