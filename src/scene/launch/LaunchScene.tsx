import { useEffect, useRef } from 'react'
import { Hud, OrthographicCamera } from '@react-three/drei'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { toDisplay } from '@/game/flightMath'
import { cross3, vec3 } from '@/sim/vec3'
import { useFlight } from '@/store/flight'
import { hardwareMaterial } from '../materials'
import { geo } from '../rocketGeometry'
import { AttitudeRings } from './AttitudeRings'
import { DebrisField } from './Debris'
import { GroundCues } from './GroundCues'
import { Explosions } from './Explosions'
import { placeLabel } from './labels'
import { copyMainCamera, lightFromCamera } from './frames'
import { CameraRig, FlightDriver } from './LaunchRig'
import { Planet } from './Planet'
import { RendezvousLines, TargetStation } from './Rendezvous'
import { RocketModel } from './RocketModel'
import { padMaterial, stackExtent } from './rocketParts'
import { Sky } from './Sky'
import { Smoke } from './Smoke'
import { GridLabels } from './GridLabels'
import { Trajectories } from './Trajectories'
import { VoyageScene } from './VoyageScene'
import { HeavyScene } from './HeavyScene'
import { RealOrbitCues } from './RealOrbitCues'
import { LanderScene } from './LanderScene'
import { FieldScene } from './FieldScene'
import { behindPlanet, PIP, RENDER_OVERLAY, RENDER_PIP, resetCameraRotation, USER_EL_MAX, view } from './view'

/** Scroll-to-zoom sensitivity (zoom stops per wheel pixel). */
const WHEEL_ZOOM = 0.0011
/** Drag-to-rotate sensitivity, rad per pixel. */
const DRAG_ROTATE = 0.006

/**
 * Launch view. The main pass draws the planet and the orbit lines (depth
 * tested against the planet). The overlay pass draws everything shown
 * magnified (rocket, pad, smoke, debris, explosions) on top, so the planet
 * never cuts through an enlarged rocket; each hides when it is behind the
 * planet. The PiP inset comes last.
 */
export function LaunchScene() {
  useWheelZoom()
  useDragRotate()
  // Act VI: a voyage is drawn about whichever body holds it (VoyageScene); every other level keeps the Earth view.
  const voyage = useFlight((s) => Boolean(s.session?.level.voyage))
  // 10.1: a launch from another body (Gravis) is drawn about it, the stack in an inset.
  const otherBody = useFlight((s) => Boolean(s.session?.level.body && s.session.level.body !== 'earth'))
  const lander = useFlight((s) => Boolean(s.session?.level.lander))
  // Acts IX–X: a three-body or n-body flight is drawn in its own frame (FieldScene).
  const field = useFlight((s) => Boolean(s.session?.field))
  if (voyage) return <VoyageScene />
  if (field) return <FieldScene />
  // Act VII: a lander is drawn about its own body, the ground under it (LanderScene).
  if (lander) return <LanderScene />
  if (otherBody) return <HeavyScene />
  return (
    <>
      <Sky />
      <FlightDriver />
      <CameraRig />
      <Planet />
      <Trajectories />
      <RendezvousLines />
      <RealOrbitCues />
      <GridLabels />
      <Hud renderPriority={RENDER_OVERLAY}>
        <OverlayLights />
        <GroundCues />
        <Pad />
        <FlyingRocket />
        <TargetStation />
        <AttitudeRings />
        <Smoke />
        <DebrisField />
        <Explosions />
      </Hud>
      <PipInset />
    </>
  )
}

function useWheelZoom() {
  const el = useThree((s) => s.gl.domElement)
  useEffect(() => {
    const onWheel = (e: WheelEvent) => {
      const px = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY
      useFlight.getState().zoomBy(px * WHEEL_ZOOM)
    }
    el.addEventListener('wheel', onWheel, { passive: true })
    return () => el.removeEventListener('wheel', onWheel)
  }, [el])
}

/** Drag turns the view (about the local vertical close in, the spin axis far out); double-click resets. */
function useDragRotate() {
  const el = useThree((s) => s.gl.domElement)
  useEffect(() => {
    let last: { x: number; y: number; id: number } | null = null
    const down = (e: PointerEvent) => {
      if (e.button !== 0) return
      last = { x: e.clientX, y: e.clientY, id: e.pointerId }
      el.setPointerCapture(e.pointerId)
      el.style.cursor = 'grabbing'
    }
    const move = (e: PointerEvent) => {
      if (!last || e.pointerId !== last.id) return
      view.userAz -= (e.clientX - last.x) * DRAG_ROTATE
      view.userEl = Math.min(USER_EL_MAX, Math.max(-USER_EL_MAX, view.userEl + (e.clientY - last.y) * DRAG_ROTATE))
      last = { x: e.clientX, y: e.clientY, id: e.pointerId }
    }
    const up = (e: PointerEvent) => {
      if (!last || e.pointerId !== last.id) return
      last = null
      el.style.cursor = 'grab'
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId)
    }
    el.style.cursor = 'grab'
    el.addEventListener('pointerdown', down)
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
    el.addEventListener('dblclick', resetCameraRotation)
    return () => {
      el.style.cursor = ''
      el.removeEventListener('pointerdown', down)
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
      el.removeEventListener('dblclick', resetCameraRotation)
    }
  }, [el])
}

/** The overlay pass draws from the main camera's viewpoint, with the same camera-relative light. */
function OverlayLights() {
  const light = useRef<THREE.DirectionalLight>(null)
  const cam = useRef<THREE.OrthographicCamera>(null)
  useFrame(() => {
    if (cam.current) copyMainCamera(cam.current)
    if (light.current && view.ready) lightFromCamera(light.current)
  })
  return (
    <>
      <OrthographicCamera ref={cam} makeDefault manual />
      <hemisphereLight args={['#FFFFFF', '#D9DCE1', 1.1]} />
      <directionalLight ref={light} intensity={1.7} />
    </>
  )
}

function FlyingRocket() {
  const ref = useRef<THREE.Group>(null)
  useFrame(() => {
    const g = ref.current
    if (!g || !view.ready) return
    g.visible = !behindPlanet(view.centre)
    g.position.set(view.nozzle[0] - view.anchor[0], view.nozzle[1] - view.anchor[1], view.nozzle[2] - view.anchor[2])
    g.scale.setScalar(view.sDisp)
    const q = view.rocketQuat
    g.quaternion.set(q[1], q[2], q[3], q[0])
  })
  return <RocketModel ref={ref} />
}

const m4 = new THREE.Matrix4()
const bx = new THREE.Vector3()
const by = new THREE.Vector3()
const bz = new THREE.Vector3()

/** Launch tower and plate at Kestrel Point, standing on the local vertical. The pad turns with the Earth. */
function Pad() {
  const ref = useRef<THREE.Group>(null)
  const tmp = useRef({ d: vec3(), up: vec3(), east: vec3(), north: vec3() })
  useFrame(() => {
    const g = ref.current
    const sess = useFlight.getState().session
    if (!g || !sess || !view.ready) return
    const t = tmp.current
    sess.padPosition(t.d)
    sess.sim.localFrame(t.d, t.up, t.east, t.north)
    toDisplay(t.d, view.k, t.d)
    g.visible = !behindPlanet(t.d, 50)
    g.position.set(t.d[0] - view.anchor[0], t.d[1] - view.anchor[1], t.d[2] - view.anchor[2])
    // Model y = up; the tower stands west of the rocket (x = east).
    const z = cross3(t.east, t.up)
    bx.set(t.east[0], t.east[1], t.east[2])
    by.set(t.up[0], t.up[1], t.up[2])
    bz.set(z[0], z[1], z[2])
    g.quaternion.setFromRotationMatrix(m4.makeBasis(bx, by, bz))
    g.scale.setScalar(view.sDisp)
  })
  return (
    <group ref={ref}>
      <mesh material={padMaterial} position={[-1.15, 2.5, 0]} geometry={geo('pad-tower', () => new THREE.BoxGeometry(0.14, 5, 0.14))} />
      <mesh material={hardwareMaterial} position={[-0.2, -0.06, 0]} geometry={geo('pad-plate', () => new THREE.BoxGeometry(2.2, 0.12, 1))} />
    </group>
  )
}

const qCamInv = new THREE.Quaternion()
const qRocket = new THREE.Quaternion()
const tv = new THREE.Vector3()

/** Orbit zoom: the rocket is a dot, so a round inset shows it up close, seen from the main camera's side. */
function PipInset() {
  const size = useThree((s) => s.size)
  const camera = useThree((s) => s.camera)
  const root = useRef<THREE.Group>(null)
  const rocket = useRef<THREE.Group>(null)

  useFrame(() => {
    const sess = useFlight.getState().session
    const show = Boolean(sess && view.ready && view.z >= PIP.fromZoom && !sess.sim.state.crashed)
    if (root.current) root.current.visible = show
    placeLabel('pip', show, PIP.x, PIP.y)
    const g = rocket.current
    if (!show || !g || !sess) return
    const { bottom, top } = stackExtent(sess.sim.state, sess.spec.kick !== null)
    const scale = PIP.rocketPx / (top - bottom)
    // Attitude relative to the main camera.
    const q = view.rocketQuat
    qRocket.set(q[1], q[2], q[3], q[0])
    qCamInv.copy(camera.quaternion).invert()
    g.quaternion.copy(qCamInv).multiply(qRocket)
    tv.set(0, ((top + bottom) / 2) * scale, 0).applyQuaternion(g.quaternion)
    g.position.set(PIP.x - size.width / 2 - tv.x, size.height / 2 - PIP.y - tv.y, -tv.z)
    g.scale.setScalar(scale)
  })

  return (
    <Hud renderPriority={RENDER_PIP}>
      <OrthographicCamera makeDefault position={[0, 0, 200]} near={0.1} far={1000} />
      <hemisphereLight args={['#FFFFFF', '#D9DCE1', 1.1]} />
      <directionalLight position={[-0.6, 0.9, 1.2]} intensity={1.7} />
      <group ref={root} visible={false}>
        <mesh position={[PIP.x - size.width / 2, size.height / 2 - PIP.y, -150]}>
          <circleGeometry args={[PIP.size / 2 - 1, 64]} />
          <meshBasicMaterial color="#FFFFFF" transparent opacity={0.88} />
        </mesh>
        <RocketModel ref={rocket} />
      </group>
    </Hud>
  )
}
