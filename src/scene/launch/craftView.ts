/** The craft's view state in the scenes away from the Earth Launch view (see CraftOverlay). */
import type { FlightSession } from '@/game/session'
import { quatMul, type Quat, type Vec3 } from '@/sim/vec3'
import { ALTITUDE_EXAGGERATION, useFlight } from '@/store/flight'
import { DIM } from '../rocketGeometry'
import { stackExtent } from './rocketParts'
import { exaggerationWeight, minRocketPx, rotationBetween, S_TRUE, smoothstep, spinToDisplay, stretchDirection, stretchPoint, view } from './view'

/** The stack still flying is drawn at least this long on screen, px. */
const CRAFT_MIN_PX = 18

const qSpin: Quat = [1, 0, 0, 0]
const qCorr: Quat = [1, 0, 0, 0]
const qTmp: Quat = [1, 0, 0, 0]
const axisI: Vec3 = [0, 1, 0]
const axisS: Vec3 = [0, 1, 0]

/**
 * "Altitude ×k" for this frame, as the Earth view eases it with zoom
 * (exaggerationWeight), times `near` (0..1, how far the scene lets it apply).
 */
export function stretchFactor(near = 1): number {
  const kMax = useFlight.getState().exaggerate ? ALTITUDE_EXAGGERATION : 1
  return 1 + (kMax - 1) * exaggerationWeight(view.z) * near
}

/**
 * The craft's view state from the sim: `pos` is where it is (display frame,
 * display units, before the altitude stretch), `unitM` metres per display
 * unit. Its drawn place and axis go through the stretch about `view.stretch`
 * (view.k). Away from the ground the model grows about its centre, so the
 * rings and the path's end stay on the drawn position; within a drawn stack
 * length or so of the surface it stands on its nozzle instead (as in the
 * Earth view), so a craft on the pad stands on the ground, not half in it.
 */
export function setCraftView(sess: FlightSession, pos: Readonly<Vec3>, unitM: number) {
  const sim = sess.sim
  const s = sim.state
  for (let i = 0; i < 3; i++) view.craftTrue[i] = pos[i]!
  sim.axis(axisI)
  spinToDisplay(axisI, axisS)
  stretchDirection(axisS, view.axis)
  const h = view.spin / 2
  qSpin[0] = Math.cos(h)
  qSpin[3] = Math.sin(h)
  quatMul(qSpin, s.q, qTmp)
  // The stretch tips the axis toward the vertical: turn the model with it.
  rotationBetween(axisS, view.axis, qCorr)
  quatMul(qCorr, qTmp, view.rocketQuat)
  const { bottom, top } = stackExtent(s, sess.spec.kick !== null)
  view.stackLength = top - bottom
  const sTrue = S_TRUE / unitM
  view.sDisp = Math.max(sTrue, (minRocketPx(view.z) * view.mPerPx) / DIM.height, (CRAFT_MIN_PX * view.mPerPx) / view.stackLength)
  view.magnify = view.sDisp / sTrue
  const mid = ((top + bottom) / 2) * view.sDisp
  stretchPoint(pos, view.centre)
  const c = view.stretch.c
  const alt = Math.hypot(view.centre[0] - c[0], view.centre[1] - c[1], view.centre[2] - c[2]) - view.stretch.R
  const len = view.stackLength * view.sDisp
  const lift = mid * (1 - smoothstep(0.5 * len, 2 * len, alt))
  for (let i = 0; i < 3; i++) {
    view.centre[i] = view.centre[i]! + view.axis[i]! * lift
    view.nozzle[i] = view.centre[i]! - view.axis[i]! * mid
  }
}
