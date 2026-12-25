/**
 * 10.1: the Launch view of a launch from another body (Gravis). The flight is
 * drawn about that body at true scale with the Act VI layers (the body, the
 * conic the vehicle is on now, the path flown, the vehicle with its attitude
 * rings), and the stack itself in a round inset, tilted as it flies against
 * the local vertical: the six heavy boosters show there until they drop away.
 */
import { useRef } from 'react'
import { Hud, OrthographicCamera } from '@react-three/drei'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { cross3, dot3, normalize3, vec3 } from '@/sim/vec3'
import { useFlight } from '@/store/flight'
import { FlightDriver } from './LaunchRig'
import { placeLabel } from './labels'
import { RocketModel } from './RocketModel'
import { stackExtent } from './rocketParts'
import { Sky } from './Sky'
import { BodiesLayer, VehicleLayer, VoyageRig } from './VoyageScene'
import { CraftOverlay } from './CraftOverlay'
import { PIP, RENDER_PIP } from './view'

export function HeavyScene() {
  return (
    <>
      <Sky />
      <FlightDriver />
      <VoyageRig />
      <BodiesLayer />
      <VehicleLayer />
      <CraftOverlay inset />
      <StackInset />
    </>
  )
}

const axis = vec3()
const up = vec3()
const east = vec3()

/** The stack up close: tilt from the local vertical toward the east (the plane it flies in). */
function StackInset() {
  const size = useThree((s) => s.size)
  const root = useRef<THREE.Group>(null)
  const rocket = useRef<THREE.Group>(null)

  useFrame(() => {
    const sess = useFlight.getState().session
    const show = Boolean(sess && !sess.sim.state.crashed)
    if (root.current) root.current.visible = show
    placeLabel('pip', show, PIP.x, PIP.y)
    const g = rocket.current
    if (!show || !g || !sess) return
    const s = sess.sim.state
    sess.sim.axis(axis)
    normalize3(s.r, up)
    cross3([0, 0, 1], up, east)
    normalize3(east, east)
    const tilt = Math.atan2(dot3(axis, east), dot3(axis, up))
    const { bottom, top } = stackExtent(s, sess.spec.kick !== null)
    const scale = PIP.rocketPx / (top - bottom)
    g.rotation.set(0, 0, -tilt)
    const cy = ((top + bottom) / 2) * scale
    g.position.set(PIP.x - size.width / 2 - Math.sin(tilt) * cy, size.height / 2 - PIP.y - Math.cos(tilt) * cy, 0)
    g.scale.setScalar(scale)
  })

  return (
    // After the craft overlay (priority 1, which renders the main scene first).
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
