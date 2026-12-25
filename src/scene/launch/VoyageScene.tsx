/**
 * Act VI: the Launch view of a voyage. The flight is on patched conics about
 * whichever body holds it (Earth, the Moon, the Sun, Mars, Venus, Jupiter),
 * so the scene is drawn about that body at true scale: the body itself, the
 * other bodies of the voyage on their ephemerides with their spheres of
 * influence, the conic the vehicle is on now (propagated, cut at the SOI
 * edge), the path flown since the last SOI switch, and the vehicle marker.
 * The Earth launch view (Planet, Trajectories, the pad) stays as it is for
 * every other level.
 *
 * Zoom runs on the same stops as the Earth view (0..ZOOM_MAX), mapped on a
 * log scale from a few radii of the central body out to its whole SOI (or
 * 1.8 AU about the Sun). The view centres on the central body while the
 * vehicle is well inside it, else on the vehicle. Positions are taken relative to that centre in
 * float64 before they reach the GPU. About 12 draw calls.
 */
import { useEffect, useMemo, useRef } from 'react'
import { OrthographicCamera } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { AU } from '@/game/voyage'
import { keyboard } from '@/input/controller'
import { BODIES, bodyState, ECLIPTIC_NORMAL, type BodyId } from '@/sim/bodies'
import { propagateConic } from '@/sim/conics'
import { DEG } from '@/sim/constants'
import { cross3, normalize3, rotateAxis3, vec3, type Vec3 } from '@/sim/vec3'
import { useFlight, ZOOM_MAX } from '@/store/flight'
import { accent, text } from '@/styles/tokens'
import { DynamicLine } from './DynamicLine'
import { cameras, lightFromCamera } from './frames'
import { FlightDriver } from './LaunchRig'
import { Sky } from './Sky'
import { PRIORITY_CAMERA, smoothstep, USER_EL_MAX, view } from './view'

/** Points on the vehicle's predicted conic, on each body's orbit, on an SOI circle. */
const CONIC_POINTS = 384
const ORBIT_POINTS = 192
const RING_POINTS = 128
/** Smallest drawn radius of a body and of the vehicle marker, px. */
const BODY_MIN_PX = 4
const MARKER_PX = 5
const KEY_ROTATE_RATE = 60 * DEG

/** Half view height at zoom z for a central body: 3 radii close in, the whole SOI (or 1.8 AU) far out. */
function voyageHalfHeight(body: BodyId, z: number): number {
  const b = BODIES[body]
  const lo = 3 * b.radius
  const hi = Number.isFinite(b.soi) ? 1.2 * b.soi : 1.8 * AU
  const f = Math.min(1, Math.max(0, z / ZOOM_MAX))
  return Math.exp(Math.log(lo) + (Math.log(hi) - Math.log(lo)) * f)
}

/** The voyage Launch view. */
export function VoyageScene() {
  return (
    <>
      <Sky />
      <FlightDriver />
      <VoyageRig />
      <BodiesLayer />
      <VehicleLayer />
    </>
  )
}

/** Where the view is centred this frame, about the central body (float64, m). */
const centre: Vec3 = [0, 0, 0]

/** Camera: looks down the ecliptic pole (turned by the user's drag), centred between vehicle and body. */
export function VoyageRig() {
  const cam = useRef<THREE.OrthographicCamera>(null)
  const light = useRef<THREE.DirectionalLight>(null)
  const q = useMemo(() => new THREE.Quaternion(), [])
  const m4 = useMemo(() => new THREE.Matrix4(), [])
  const s = useMemo(() => ({ r: vec3(), u: vec3(), b: vec3(), x: vec3() }), [])

  useFrame((state, delta) => {
    const st = useFlight.getState()
    const sess = st.session
    const c = cam.current
    if (!sess || !c) return
    const { width, height } = state.size
    view.z += (st.zoomTarget - view.z) * (1 - Math.exp(-delta * 7))
    if (Math.abs(st.zoomTarget - view.z) < 1e-4) view.z = st.zoomTarget
    const body = sess.sim.state.body
    view.k = 1
    view.H = voyageHalfHeight(body, view.z)
    view.widthPx = width
    view.heightPx = height
    view.mPerPx = (2 * view.H) / height

    const kx = (keyboard.isHeld('camera.right') ? 1 : 0) - (keyboard.isHeld('camera.left') ? 1 : 0)
    const ky = (keyboard.isHeld('camera.up') ? 1 : 0) - (keyboard.isHeld('camera.down') ? 1 : 0)
    view.userAz += kx * KEY_ROTATE_RATE * delta
    view.userEl = Math.min(USER_EL_MAX, Math.max(-USER_EL_MAX, view.userEl + ky * KEY_ROTATE_RATE * delta))

    // Back along the ecliptic pole, tipped by the user's elevation; up toward the vernal equinox turned by the azimuth.
    normalize3(ECLIPTIC_NORMAL, s.b)
    s.x[0] = 1; s.x[1] = 0; s.x[2] = 0
    cross3(s.b, s.x, s.u)
    normalize3(s.u, s.u)
    rotateAxis3(s.u, s.b, view.userAz, s.u)
    cross3(s.u, s.b, s.r)
    normalize3(s.r, s.r)
    // Elevation tips back and up together about the right axis.
    rotateAxis3(s.b, s.r, -view.userEl, s.b)
    rotateAxis3(s.u, s.r, -view.userEl, s.u)
    for (let i = 0; i < 3; i++) {
      view.right[i] = s.r[i]!
      view.up[i] = s.u[i]!
      view.back[i] = s.b[i]!
    }
    // Centred on the central body while the vehicle is well inside the view; on the vehicle once it would leave it.
    const r = sess.sim.state.r
    const near = smoothstep(0.35 * view.H, 0.75 * view.H, Math.hypot(r[0], r[1], r[2]))
    for (let i = 0; i < 3; i++) {
      centre[i] = r[i]! * near
      view.anchor[i] = centre[i]!
    }
    view.ready = true

    m4.makeBasis(new THREE.Vector3(...s.r), new THREE.Vector3(...s.u), new THREE.Vector3(...s.b))
    q.setFromRotationMatrix(m4)
    const D = 10 * view.H
    const aspect = width / height
    c.left = -view.H * aspect
    c.right = view.H * aspect
    c.top = view.H
    c.bottom = -view.H
    c.near = 0
    c.far = 2 * D
    c.position.set(s.b[0] * D, s.b[1] * D, s.b[2] * D)
    c.quaternion.copy(q)
    c.updateProjectionMatrix()
    c.updateMatrixWorld()
    cameras.main = c
    if (light.current) lightFromCamera(light.current)
  }, PRIORITY_CAMERA)

  return (
    <>
      <OrthographicCamera ref={cam} makeDefault manual />
      <hemisphereLight args={['#FFFFFF', '#D9DCE1', 1.1]} />
      <directionalLight ref={light} intensity={1.7} />
    </>
  )
}

/** The central body, the voyage's other bodies (ephemerides), their SOI circles and orbits about the central body. */
export function BodiesLayer() {
  const sess = useFlight((st) => st.session)
  // 10.1 (no voyage): the body the level flies about, alone.
  const ids = useMemo<BodyId[]>(() => sess?.level.voyage?.bodies ?? (sess?.level.body ? [sess.level.body] : []), [sess])
  const target = sess?.level.voyage?.target
  const meshes = useRef<(THREE.Mesh | null)[]>([])
  const sphere = useMemo(() => new THREE.SphereGeometry(1, 48, 24), [])
  const mats = useMemo(() => ids.map((id) => new THREE.MeshLambertMaterial({ color: BODIES[id].color })), [ids])
  const rings = useMemo(() => ids.map((id) => new DynamicLine(RING_POINTS + 1, { color: id === target ? accent.blue : text.muted, width: 1, opacity: 0.6, dash: [4, 4] })), [ids, target])
  const orbits = useMemo(() => ids.map(() => new DynamicLine(ORBIT_POINTS + 1, { color: text.muted, width: 1, opacity: 0.45 })), [ids])
  const buf = useMemo(() => ({ ring: new Float64Array((RING_POINTS + 1) * 3), orbit: new Float64Array((ORBIT_POINTS + 1) * 3), f32: new Float32Array((ORBIT_POINTS + 1) * 3), p: vec3() }), [])
  useEffect(() => () => {
    sphere.dispose()
    mats.forEach((m) => m.dispose())
    rings.forEach((l) => l.dispose())
    orbits.forEach((l) => l.dispose())
  }, [sphere, mats, rings, orbits])

  useFrame(() => {
    if (!sess || !view.ready) return
    const s = sess.sim.state
    const central = s.body
    const t = (sess.voyage?.epoch ?? 0) + s.t
    ids.forEach((id, k) => {
      const b = BODIES[id]
      const at = id === central ? [0, 0, 0] : bodyState(id, central, t).r
      const mesh = meshes.current[k]
      if (mesh) {
        mesh.position.set(at[0]! - view.anchor[0]!, at[1]! - view.anchor[1]!, at[2]! - view.anchor[2]!)
        mesh.scale.setScalar(Math.max(b.radius, BODY_MIN_PX * view.mPerPx))
      }
      // SOI circle in the view plane, about the body (not the Sun's: it has none).
      if (Number.isFinite(b.soi) && b.soi > 30 * view.mPerPx) {
        for (let i = 0; i <= RING_POINTS; i++) {
          const a = (2 * Math.PI * i) / RING_POINTS
          const ca = Math.cos(a) * b.soi, sa = Math.sin(a) * b.soi
          for (let j = 0; j < 3; j++) buf.ring[3 * i + j] = at[j]! + ca * view.right[j]! + sa * view.up[j]! - view.anchor[j]!
        }
        rings[k]!.set(buf.ring, RING_POINTS + 1, view.mPerPx, view.widthPx, view.heightPx)
      } else rings[k]!.hide()
      // The orbit of a body about the central one (the Moon about the Earth, Venus about the Sun).
      if (id !== central && b.parent === central && b.orbit) {
        const st = bodyState(id, central, t)
        const n = ORBIT_POINTS
        const T = 2 * Math.PI * Math.sqrt(Math.pow(b.orbit.a, 3) / BODIES[central].mu)
        for (let i = 0; i <= n; i++) {
          const ok = propagateConic(st.r, st.v, (T * i) / n, BODIES[central].mu, buf.p, [0, 0, 0])
          for (let j = 0; j < 3; j++) buf.orbit[3 * i + j] = (ok ? buf.p[j]! : at[j]!) - view.anchor[j]!
        }
        orbits[k]!.set(buf.orbit, n + 1, view.mPerPx, view.widthPx, view.heightPx)
      } else orbits[k]!.hide()
    })
  })

  return (
    <>
      {ids.map((id, k) => (
        <mesh
          key={id}
          ref={(m) => {
            meshes.current[k] = m
          }}
          geometry={sphere}
          material={mats[k]}
        />
      ))}
      {rings.map((l, k) => (
        <primitive key={`ring-${ids[k]}`} object={l.line} />
      ))}
      {orbits.map((l, k) => (
        <primitive key={`orbit-${ids[k]}`} object={l.line} />
      ))}
    </>
  )
}

/** The vehicle: the conic it is on now (to the SOI edge or one revolution), the path flown, and a marker. */
export function VehicleLayer() {
  const sess = useFlight((st) => st.session)
  const conic = useMemo(() => new DynamicLine(CONIC_POINTS + 1, { color: accent.blue, width: 1.5, dash: [6, 4] }), [])
  const trail = useMemo(() => new DynamicLine(8192, { color: accent.orange, width: 2 }), [])
  const marker = useRef<THREE.Mesh>(null)
  const buf = useMemo(() => ({ c: new Float64Array((CONIC_POINTS + 1) * 3), t: new Float64Array(8192 * 3), p: vec3(), v: vec3() }), [])
  useEffect(() => () => {
    conic.dispose()
    trail.dispose()
  }, [conic, trail])

  useFrame(() => {
    if (!sess || !view.ready) return
    const sim = sess.sim
    const s = sim.state
    const mu = sim.env.mu
    const B = BODIES[s.body]
    const el = sim.elements()
    // Span to draw: one revolution of an ellipse that stays inside the SOI; else out to the SOI edge (or 3 years about the Sun).
    const limit = Number.isFinite(B.soi) ? B.soi : 40 * AU
    let span: number
    if (el.e < 1 && el.ra < limit) span = 2 * Math.PI * Math.sqrt(Math.pow(el.a, 3) / mu)
    else span = Number.isFinite(B.soi) ? Math.max(3600, 4 * (B.soi / Math.max(1, Math.hypot(...s.v)))) : 3 * 365.25 * 86_400
    let n = 0
    for (let i = 0; i <= CONIC_POINTS; i++) {
      if (!propagateConic(s.r, s.v, (span * i) / CONIC_POINTS, mu, buf.p, buf.v)) break
      const rr = Math.hypot(buf.p[0], buf.p[1], buf.p[2])
      if (rr > limit || rr < B.radius) break
      for (let j = 0; j < 3; j++) buf.c[3 * n + j] = buf.p[j]! - view.anchor[j]!
      n++
    }
    if (n > 1) conic.set(buf.c, n, view.mPerPx, view.widthPx, view.heightPx)
    else conic.hide()
    // The path flown (in the current central body's frame since the last switch).
    const path = sess.path
    const m = Math.min(path.count, 8191)
    for (let i = 0; i < m; i++) for (let j = 0; j < 3; j++) buf.t[3 * i + j] = path.points[3 * i + j]! - view.anchor[j]!
    for (let j = 0; j < 3; j++) buf.t[3 * m + j] = s.r[j]! - view.anchor[j]!
    trail.set(buf.t, m + 1, view.mPerPx, view.widthPx, view.heightPx)
    const g = marker.current
    if (g) {
      g.position.set(s.r[0] - view.anchor[0]!, s.r[1] - view.anchor[1]!, s.r[2] - view.anchor[2]!)
      g.scale.setScalar(MARKER_PX * view.mPerPx)
    }
  })

  return (
    <>
      <primitive object={conic.line} />
      <primitive object={trail.line} />
      <mesh ref={marker}>
        <sphereGeometry args={[1, 16, 8]} />
        <meshBasicMaterial color={accent.orange} />
      </mesh>
    </>
  )
}
