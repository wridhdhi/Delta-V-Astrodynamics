import { useRef } from 'react'
import { OrthographicCamera } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { directionToDisplay, toDisplay } from '@/game/flightMath'
import { keyboard } from '@/input/controller'
import { DEG } from '@/sim/constants'
import { DOCK } from '@/sim/rcs'
import type { PilotInput } from '@/sim/simulation'
import { cross3, dot3, normalize3, quatMul, reject3, rotateAxis3, vec3, type Quat, type Vec3 } from '@/sim/vec3'
import { ALTITUDE_EXAGGERATION, useFlight } from '@/store/flight'
import { DIM } from '../rocketGeometry'
import { stackExtent } from './rocketParts'
import { cameras, lightFromCamera, targetPlaneNormal } from './frames'
import { exaggerationWeight, minRocketPx, PRIORITY_CAMERA, PRIORITY_SIM, resetViewBody, S_TRUE, smoothstep, USER_EL_MAX, view, zoomToHalfHeight } from './view'

/** The focus sits this far above the screen centre: the dock covers the bottom. */
const FOCUS_LIFT_PX = 64
/** Orbit view: the pad (at liftoff) appears this far left of the top. */
const ORBIT_VIEW_PAD_OFFSET = 25 * DEG
/** Arrow-key camera rotation rate, rad/s. */
const KEY_ROTATE_RATE = 60 * DEG
/** The capsule on its own, close in: display magnification before its canopies. */
const CAPSULE_MAGNIFY = 3
/** Close in, the camera looks down this much by default, so the ground reads as a plane. */
const CLOSE_LOOK_DOWN = 14 * DEG
/** When the vehicle is lost close in, the view backs out to at least this zoom to frame the blast. */
const CRASH_ZOOM = 0.22

function pilotInput(): PilotInput {
  const axis = (pos: Parameters<typeof keyboard.isHeld>[0], neg: Parameters<typeof keyboard.isHeld>[0]) =>
    (keyboard.isHeld(pos) ? 1 : 0) - (keyboard.isHeld(neg) ? 1 : 0)
  return {
    pitch: axis('pitch.up', 'pitch.down'),
    yaw: axis('yaw.right', 'yaw.left'),
    roll: axis('roll.right', 'roll.left'),
    // Act V: translation RCS, [fore, up, right].
    translate: [axis('translate.fore', 'translate.aft'), axis('translate.up', 'translate.down'), axis('translate.right', 'translate.left')],
  }
}

/** Steps the flight once per rendered frame (fixed steps × warp inside). */
export function FlightDriver() {
  useFrame((_, delta) => {
    const st = useFlight.getState()
    if (!st.session) return
    st.session.tick(delta, pilotInput())
    st.framePublish(delta)
  }, PRIORITY_SIM)
  return null
}

const m4 = new THREE.Matrix4()
const qClose = new THREE.Quaternion()
const qFar = new THREE.Quaternion()
const qCam = new THREE.Quaternion()
const tv = new THREE.Vector3()
const tr = new THREE.Vector3()
const tu = new THREE.Vector3()
const tb = new THREE.Vector3()

/** Orthonormal camera basis → quaternion (columns right, up, back). */
function basisQuat(right: Vec3, up: Vec3, back: Vec3, out: THREE.Quaternion) {
  tr.set(right[0], right[1], right[2])
  tu.set(up[0], up[1], up[2])
  tb.set(back[0], back[1], back[2])
  return out.setFromRotationMatrix(m4.makeBasis(tr, tu, tb))
}

/** Tilt a camera basis about its right axis: positive elevation looks down from above. */
function elevate(up: Vec3, back: Vec3, el: number) {
  const c = Math.cos(el), s = Math.sin(el)
  for (let i = 0; i < 3; i++) {
    const u = up[i]!, b = back[i]!
    up[i] = u * c - b * s
    back[i] = b * c + u * s
  }
}

/** Shortest rotation taking unit a to unit b, [w, x, y, z]. */
function rotationBetween(a: Readonly<Vec3>, b: Readonly<Vec3>, out: Quat): Quat {
  const c = cross3(a, b)
  const w = 1 + dot3(a, b)
  if (w < 1e-9) {
    out[0] = 1; out[1] = 0; out[2] = 0; out[3] = 0
    return out
  }
  const l = Math.hypot(w, c[0], c[1], c[2])
  out[0] = w / l; out[1] = c[0] / l; out[2] = c[1] / l; out[3] = c[2] / l
  return out
}

/**
 * Orthographic camera. Close zooms (Pad, Ascent) follow the rocket from the
 * side, local vertical up and downrange to the right; far zooms (Orbit,
 * System) look down on the target orbit plane with the planet centred.
 * The player turns the view by dragging (about the local vertical close in,
 * about the spin axis far out). Writes the shared `view` state.
 */
export function CameraRig() {
  const cam = useRef<THREE.OrthographicCamera>(null)
  const light = useRef<THREE.DirectionalLight>(null)
  const framedCrash = useRef<unknown>(null)
  const scratch = useRef({
    axisI: vec3(),
    corr: [1, 0, 0, 0] as Quat,
    h: vec3(),
    n: vec3(),
    lo: vec3(),
    tg: vec3(),
    cr: vec3(),
    cu: vec3(),
    cb: vec3(),
    fr: vec3(),
    fu: vec3(),
    fb: vec3(),
  })

  useFrame((state, delta) => {
    const st = useFlight.getState()
    const sess = st.session
    const c = cam.current
    if (!sess || !c) return
    const v = scratch.current
    const { width, height } = state.size

    // A fireball is far bigger than the rocket: back out once to frame it.
    if (sess.sim.state.crashed && framedCrash.current !== sess) {
      framedCrash.current = sess
      if (st.zoomTarget < CRASH_ZOOM) st.setZoom(CRASH_ZOOM)
    }

    view.z +=(st.zoomTarget - view.z) * (1 - Math.exp(-delta * 7))
    if (Math.abs(st.zoomTarget - view.z) < 1e-4) view.z = st.zoomTarget
    const z = view.z
    const kMax = st.exaggerate ? ALTITUDE_EXAGGERATION : 1
    view.k = 1 + (kMax - 1) * exaggerationWeight(z)
    view.H = zoomToHalfHeight(z)
    view.widthPx = width
    view.heightPx = height
    view.mPerPx = (2 * view.H) / height
    const far = smoothstep(1, 2, z)

    // Arrow keys turn the camera.
    const kx = (keyboard.isHeld('camera.right') ? 1 : 0) - (keyboard.isHeld('camera.left') ? 1 : 0)
    const ky = (keyboard.isHeld('camera.up') ? 1 : 0) - (keyboard.isHeld('camera.down') ? 1 : 0)
    view.userAz += kx * KEY_ROTATE_RATE * delta
    view.userEl += ky * KEY_ROTATE_RATE * delta
    // Close in, stay above the ground plane (at most level with it); far out, look from any side.
    const lookDown = CLOSE_LOOK_DOWN * (1 - far)
    const elMin = -USER_EL_MAX * far - lookDown
    view.userEl = Math.min(USER_EL_MAX - lookDown, Math.max(elMin, view.userEl))

    // Rocket: station 0, axis and attitude in the display frame.
    const sim = sess.sim
    const s = sim.state
    toDisplay(s.r, view.k, view.nozzle)
    sim.axis(v.axisI)
    directionToDisplay(s.r, v.axisI, view.k, view.axis)
    rotationBetween(v.axisI, view.axis, v.corr)
    quatMul(v.corr, s.q, view.rocketQuat)
    // The capsule alone (Act IV) is a tenth of the rocket: shown 3× until its drogues open, then at true size under the canopies.
    let near = S_TRUE
    if (sim.capsuleMode()) {
      const d = s.capsule.chutes.drogue
      const m = s.capsule.chutes.mains
      const out = m.phase !== 'stowed' ? 1 : d.phase !== 'stowed' ? Math.min(1, (s.t - d.t0) / 2) : 0
      near = S_TRUE * (CAPSULE_MAGNIFY + (1 - CAPSULE_MAGNIFY) * out)
    }
    view.sDisp = Math.max(near, (minRocketPx(z) * view.mPerPx) / DIM.height)
    view.magnify = view.sDisp / S_TRUE
    const { bottom, top } = stackExtent(s, sess.spec.kick !== null)
    view.stackLength = top - bottom
    // Act V: the magnified chaser grows about its docking port, so the port sits where it truly is (the station grows about its own).
    if (sess.rv) for (let i = 0; i < 3; i++) view.nozzle[i] = view.nozzle[i]! + view.axis[i]! * (DOCK.portStation / S_TRUE) * (S_TRUE - view.sDisp)
    const mid = ((top + bottom) / 2) * view.sDisp
    for (let i = 0; i < 3; i++) view.centre[i] = view.nozzle[i]! + view.axis[i]! * mid

    // Close frame: local vertical up, downrange right, seen from the side.
    normalize3(view.centre, v.cu)
    sim.referenceHeading(v.h)
    reject3(v.h, v.cu, v.h)
    normalize3(v.h, v.cr)
    rotateAxis3(v.cr, v.cu, -view.userAz, v.cr)
    cross3(v.cr, v.cu, v.cb)
    elevate(v.cu, v.cb, view.userEl + lookDown)
    basisQuat(v.cr, v.cu, v.cb, qClose)

    // Far frame: look down the target plane, motion left to right over the top.
    targetPlaneNormal(v.n)
    for (let i = 0; i < 3; i++) v.fb[i] = -v.n[i]!
    const lo = s.liftoffT === null ? sess.padPosition(v.lo) : sess.liftoffR
    reject3(lo, v.n, v.fu)
    normalize3(v.fu, v.fu)
    rotateAxis3(v.fu, v.n, ORBIT_VIEW_PAD_OFFSET, v.fu)
    // User azimuth turns the whole frame about the spin axis.
    rotateAxis3(v.fu, [0, 0, 1], view.userAz, v.fu)
    rotateAxis3(v.fb, [0, 0, 1], view.userAz, v.fb)
    cross3(v.fu, v.fb, v.fr)
    normalize3(v.fr, v.fr)
    elevate(v.fu, v.fb, view.userEl)
    basisQuat(v.fr, v.fu, v.fb, qFar)

    qCam.copy(qClose).slerp(qFar, far)
    tv.set(1, 0, 0).applyQuaternion(qCam)
    view.right[0] = tv.x; view.right[1] = tv.y; view.right[2] = tv.z
    tv.set(0, 1, 0).applyQuaternion(qCam)
    view.up[0] = tv.x; view.up[1] = tv.y; view.up[2] = tv.z
    tv.set(0, 0, 1).applyQuaternion(qCam)
    view.back[0] = tv.x; view.back[1] = tv.y; view.back[2] = tv.z

    // Focus: rocket centre → planet centre; lifted above the dock.
    const lift = FOCUS_LIFT_PX * view.mPerPx
    for (let i = 0; i < 3; i++) view.anchor[i] = view.centre[i]! * (1 - far) - view.up[i]! * lift
    // Act V: while the target is within a few view heights, the focus moves half way to it, so both craft are framed.
    if (sess.rv && s.target) {
      toDisplay(s.target.r, view.k, v.tg)
      const d = Math.hypot(v.tg[0] - view.centre[0]!, v.tg[1] - view.centre[1]!, v.tg[2] - view.centre[2]!)
      const w = 0.5 * (1 - smoothstep(1.5, 4, d / view.H)) * (1 - far)
      for (let i = 0; i < 3; i++) view.anchor[i] = view.anchor[i]! + (v.tg[i]! - view.centre[i]!) * w
    }
    resetViewBody()
    view.ready = true

    const aspect = width / height
    const D = 10 * view.H
    c.left = -view.H * aspect
    c.right = view.H * aspect
    c.top = view.H
    c.bottom = -view.H
    c.near = 0
    c.far = 2 * D
    c.position.set(view.back[0] * D, view.back[1] * D, view.back[2] * D)
    c.quaternion.copy(qCam)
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
