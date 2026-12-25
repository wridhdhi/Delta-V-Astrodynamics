/** The craft's view state in the scenes away from the Earth Launch view (see CraftOverlay). */
import type { FlightSession } from '@/game/session'
import { quatMul, type Quat, type Vec3 } from '@/sim/vec3'
import { DIM } from '../rocketGeometry'
import { stackExtent } from './rocketParts'
import { minRocketPx, S_TRUE, spinToDisplay, view } from './view'

/** The stack still flying is drawn at least this long on screen, px. */
const CRAFT_MIN_PX = 18

const qSpin: Quat = [1, 0, 0, 0]
const axisI: Vec3 = [0, 1, 0]

/**
 * The craft's view state from the sim: `pos` is where it is (display frame,
 * display units), `unitM` metres per display unit. The model grows about its
 * centre, so the rings and the path's end stay on the true position.
 */
export function setCraftView(sess: FlightSession, pos: Readonly<Vec3>, unitM: number) {
  const sim = sess.sim
  const s = sim.state
  sim.axis(axisI)
  spinToDisplay(axisI, view.axis)
  const h = view.spin / 2
  qSpin[0] = Math.cos(h)
  qSpin[3] = Math.sin(h)
  quatMul(qSpin, s.q, view.rocketQuat)
  const { bottom, top } = stackExtent(s, sess.spec.kick !== null)
  view.stackLength = top - bottom
  const sTrue = S_TRUE / unitM
  view.sDisp = Math.max(sTrue, (minRocketPx(view.z) * view.mPerPx) / DIM.height, (CRAFT_MIN_PX * view.mPerPx) / view.stackLength)
  view.magnify = view.sDisp / sTrue
  const mid = ((top + bottom) / 2) * view.sDisp
  for (let i = 0; i < 3; i++) {
    view.centre[i] = pos[i]!
    view.nozzle[i] = pos[i]! - view.axis[i]! * mid
  }
}
