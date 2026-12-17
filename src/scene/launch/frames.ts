/**
 * Launch-view frames shared by the scene components (not components themselves).
 */
import type * as THREE from 'three'
import { planeNormalThrough } from '@/game/flightMath'
import { dot3, vec3, type Vec3 } from '@/sim/vec3'
import { useFlight } from '@/store/flight'
import { view } from './view'

/** The main Launch camera, for passes that must draw from the same viewpoint. */
export const cameras: { main: THREE.OrthographicCamera | null } = { main: null }

/** Copy the main camera into another orthographic camera (projection and pose). */
export function copyMainCamera(c: THREE.OrthographicCamera) {
  const m = cameras.main
  if (!m) return
  c.left = m.left
  c.right = m.right
  c.top = m.top
  c.bottom = m.bottom
  c.near = m.near
  c.far = m.far
  c.position.copy(m.position)
  c.quaternion.copy(m.quaternion)
  c.updateProjectionMatrix()
  c.updateMatrixWorld()
}

/** Normal of the target orbit plane through the vehicle (or the pad before liftoff). */
export function targetPlaneNormal(out: Vec3): Vec3 {
  const sess = useFlight.getState().session
  if (!sess) return out
  const sim = sess.sim
  const s = sim.state
  const up = vec3(), east = vec3(), north = vec3()
  sim.localFrame(s.r, up, east, north)
  const northbound = s.landed || dot3(s.v, north) >= 0
  return planeNormalThrough(s.r, sim.inclination, northbound, out)
}

/** Key light from the upper left of the screen, in front (camera-relative). */
export function lightFromCamera(l: THREE.DirectionalLight) {
  const { right, up, back } = view
  l.position.set(
    -0.6 * right[0] + 0.9 * up[0] + 1.2 * back[0],
    -0.6 * right[1] + 0.9 * up[1] + 1.2 * back[1],
    -0.6 * right[2] + 0.9 * up[2] + 1.2 * back[2],
  )
  l.target.position.set(0, 0, 0)
  l.target.updateMatrixWorld()
}
