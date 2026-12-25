/**
 * The craft in the scenes away from the Earth Launch view (Acts VI, VII,
 * IX, X and 10.1), drawn the way the Earth view draws its rocket: the real
 * vehicle model at true scale close in, magnified to a minimum size farther
 * out, in the overlay pass (so a body never cuts through the enlarged
 * model; it hides when behind the body), with the attitude rings and
 * direction arrows round it at every zoom, the craft pill and the attitude
 * readout. Each scene sets the craft's view state (setCraftView in
 * craftView.ts, or its own for the lander) after its camera.
 */
import { useRef, type ReactNode } from 'react'
import { Hud, OrthographicCamera } from '@react-three/drei'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { useFlight } from '@/store/flight'
import { AttitudeRings } from './AttitudeRings'
import { copyMainCamera, lightFromCamera } from './frames'
import { craftMarks, labelWidth, placeLabel, placeReadout } from './labels'
import { RocketModel } from './RocketModel'
import { behindPlanet, displayToScreen, HUD_FRAME, RENDER_OVERLAY, ringRadius, view } from './view'

/** Overlay pass: the main camera's viewpoint and its camera-relative light. */
export function OverlayLights() {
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

/** The vehicle model at view.nozzle, magnified by view.sDisp. */
function FlyingCraft() {
  const ref = useRef<THREE.Group>(null)
  useFrame(() => {
    const g = ref.current
    const sess = useFlight.getState().session
    if (!g || !view.ready || !sess) return
    g.visible = !sess.sim.state.crashed && !behindPlanet(view.centre)
    g.position.set(view.nozzle[0] - view.anchor[0], view.nozzle[1] - view.anchor[1], view.nozzle[2] - view.anchor[2])
    g.scale.setScalar(view.sDisp)
    const q = view.rocketQuat
    g.quaternion.set(q[1], q[2], q[3], q[0])
  })
  return <RocketModel ref={ref} />
}

/** The craft pill beside the rings and the attitude readout under them. */
function CraftLabels({ pill, inset }: { pill: boolean; inset: boolean }) {
  const size = useThree((s) => s.size)
  const buf = useRef<[number, number]>([0, 0])
  const rbuf = useRef<[number, number]>([0, 0])
  useFrame(() => {
    const sess = useFlight.getState().session
    if (!sess || !view.ready) {
      placeLabel('rocket', false)
      placeLabel('attitude', false)
      craftMarks.on = false
      return
    }
    const p = displayToScreen(view.centre, buf.current)
    const ring = (2 * ringRadius()) / view.mPerPx
    const on = !sess.sim.state.crashed && !behindPlanet(view.centre) && p[0] > -40 && p[0] < size.width + 40 && p[1] > -40 && p[1] < size.height + 40
    // Right of the rings; left of them when it would run under the right-hand cards.
    let x = p[0] + ring * 0.5 + 14
    const w = pill && on ? labelWidth('rocket') : 0
    if (x + w > size.width - HUD_FRAME.side - 8 && p[0] - ring * 0.5 - 14 - w > HUD_FRAME.side) x = p[0] - ring * 0.5 - 14 - w
    placeLabel('rocket', pill && on, x, p[1] + ring * 0.2)
    // Under the rings; above them, or beside the inset, when the stack inset (10.1) would cover it.
    const rw = on ? labelWidth('attitude') : 0
    const ro = placeReadout(p[0], p[1] + ring * 0.5 + 10, p[1] - ring * 0.5 - 30, rw, inset, rbuf.current)
    placeLabel('attitude', on, ro[0], ro[1])
    // What these cover, for the body names to keep clear of (pill 22 px tall, readout about 20).
    craftMarks.on = on
    craftMarks.cx = p[0]
    craftMarks.cy = p[1]
    craftMarks.r = ring * 0.5 + 6
    const [pb, rb] = craftMarks.boxes as [[number, number, number, number], [number, number, number, number]]
    const y = p[1] + ring * 0.2
    pb[0] = x; pb[1] = y; pb[2] = x + w; pb[3] = y + 22
    rb[0] = ro[0] - rw / 2; rb[1] = ro[1]; rb[2] = ro[0] + rw / 2; rb[3] = ro[1] + 20
  })
  return null
}

/**
 * The overlay pass of a scene: the craft (when `model`), its rings and arrows,
 * and its labels. `children` join the same pass. Renders the main scene first
 * (the first Hud does): give any other inset a later priority.
 */
export function CraftOverlay({ model = true, pill = true, inset = false, children }: { model?: boolean; pill?: boolean; inset?: boolean; children?: ReactNode }) {
  return (
    <Hud renderPriority={RENDER_OVERLAY}>
      <OverlayLights />
      {model && <FlyingCraft />}
      <AttitudeRings />
      <CraftLabels pill={pill} inset={inset} />
      {children}
    </Hud>
  )
}
