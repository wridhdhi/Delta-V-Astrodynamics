import { useEffect, useMemo } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { apsisPosition, displayRadius, predictedPath, toDisplay, withEarthRotation } from '@/game/flightMath'
import { planeChangeDeg } from '@/game/levels'
import { DEG, R_EARTH } from '@/sim/constants'
import { perifocalBasis, propagateKepler } from '@/sim/orbit'
import { cross3, normalize3, reject3, vec3, type Vec3 } from '@/sim/vec3'
import { useFlight } from '@/store/flight'
import { accent, text } from '@/styles/tokens'
import { DynamicLine } from './DynamicLine'
import { labelWidth, placeLabel, placeReadout } from './labels'
import { sky } from './skyState'
import { targetPlaneNormal } from './frames'
import { behindPlanet, displayToScreen, HUD_FRAME, PIP, ringRadius, smoothstep, view } from './view'

/** The predicted conic and apsis markers appear once apoapsis is this high (m). */
const PREDICT_FROM_AP = 2_000

const TARGET_PTS = 361
const PREDICT_PTS = 257
const FLOWN_CAP = 8192 + 2
const EXTRA_PTS = 241
/** Line of nodes: points, reach past the larger of the goal and the orbit (× radius), and the tilt below which it goes (rad). */
const NODES_PTS = 81
const NODES_REACH = 1.15
const NODES_HIDE_BELOW = 0.05 * DEG
/** An apsis this close to the planned burn marker (px) shows only its marker. */
const BURN_CLEARANCE_PX = 90
/** The line-of-nodes label keeps this far (px) from the burn marker (its text runs ~250 px right). */
const NODES_LABEL_BURN_PX = 160
/** Ground track drawn this far above the ground (m), clear of the planet surface. */
const TRACK_LIFT = 3_000

/** On a dark sky the ink and blue lines switch to light tints (display only). */
const ON_DARK = { predicted: new THREE.Color('#CBD5E1'), target: new THREE.Color('#7DA7F7') }
const ON_LIGHT = { predicted: new THREE.Color(text.ink), target: new THREE.Color(accent.blue) }

/** Target-orbit label sits where the orbit crosses this fraction of the screen width. */
const TARGET_LABEL_X = 0.62

/**
 * Target orbit (dashed blue, in the target-inclination plane through the
 * vehicle), the predicted Keplerian path (dashed grey) and the flown path
 * (orange). Lines are depth-tested against the planet. Also places the
 * screen labels that hang off them.
 */
export function Trajectories() {
  const lines = useMemo(
    () => ({
      target: new DynamicLine(TARGET_PTS, { color: accent.blue, width: 1, dash: [6, 6] }),
      predicted: new DynamicLine(PREDICT_PTS, { color: text.ink, width: 1, opacity: 0.55, dash: [4, 5] }),
      flown: new DynamicLine(FLOWN_CAP, { color: accent.orange, width: 1.5, opacity: 0.85 }),
      // Level extras: the ground track over the pass window (2.3), the debris orbit (2.4).
      extra: new DynamicLine(EXTRA_PTS, { color: accent.red, width: 1.25, opacity: 0.9, dash: [5, 4] }),
    }),
    [],
  )
  useEffect(
    () => () => {
      lines.target.dispose()
      lines.predicted.dispose()
      lines.flown.dispose()
      lines.extra.dispose()
    },
    [lines],
  )

  const buf = useMemo(
    () => ({
      world: new Float64Array(FLOWN_CAP * 3),
      sim: new Float64Array(PREDICT_PTS * 3),
      p: vec3(),
      d: vec3(),
      n: vec3(),
      e1: vec3(),
      e2: vec3(),
      s: [0, 0] as [number, number],
      r: [0, 0] as [number, number],
      ro: [0, 0] as [number, number],
      q: vec3(),
      v: vec3(),
    }),
    [],
  )

  useFrame((state) => {
    const sess = useFlight.getState().session
    if (!sess || !view.ready) {
      for (const id of ['rocket', 'ring', 'attitude', 'target', 'ap', 'pe', 'pad', 'burn', 'debris', 'nodes', 'slot', 'ship'] as const) placeLabel(id, false)
      lines.extra.hide()
      return
    }
    const { width, height } = state.size
    // Line tints follow the sky.
    const dk = sky.dark
    lines.predicted.material.color.copy(ON_LIGHT.predicted).lerp(ON_DARK.predicted, dk)
    lines.predicted.material.opacity = 0.55 + 0.25 * dk
    lines.target.material.color.copy(ON_LIGHT.target).lerp(ON_DARK.target, dk)
    const { k, mPerPx, anchor } = view
    const sim = sess.sim
    const s = sim.state
    const { p, d } = buf
    const w = buf.world
    const put = (i: number, q: Readonly<Vec3>) => {
      w[3 * i] = q[0] - anchor[0]
      w[3 * i + 1] = q[1] - anchor[1]
      w[3 * i + 2] = q[2] - anchor[2]
    }
    const onScreen = (q: [number, number], m = 0) => q[0] >= -m && q[0] <= width + m && q[1] >= -m && q[1] <= height + m

    // Target orbit: a circle in the target-inclination plane through the vehicle; with a goal ω,
    // the goal ellipse itself (Ω, i, ω fixed). None on the pass and prediction levels.
    const goal = sess.level.goal
    const ellipse = goal.type === 'orbit' && goal.argPeriapsisDeg !== undefined ? goal : null
    const rpT = ellipse ? R_EARTH + (ellipse.periapsisKm ?? ellipse.altitudeKm) * 1000 : 0
    const raT = ellipse ? R_EARTH + (ellipse.apoapsisKm ?? ellipse.altitudeKm) * 1000 : 0
    const eT = ellipse ? (raT - rpT) / (raT + rpT) : 0
    // A plane-change level: the goal plane is fixed (the equator for GEO), not the one through the vehicle.
    const turn = planeChangeDeg(sess.level) > 0 && goal.type === 'orbit' && sess.level.start ? sess.level.start : null
    if (ellipse) {
      const b = perifocalBasis((ellipse.inclinationDeg ?? 0) * DEG, (ellipse.raanDeg ?? 0) * DEG, ellipse.argPeriapsisDeg! * DEG)
      buf.e1.splice(0, 3, ...b.p)
      buf.e2.splice(0, 3, ...b.q)
    } else if (turn && goal.type === 'orbit') {
      const b = perifocalBasis((goal.inclinationDeg ?? 0) * DEG, (turn.raanDeg ?? 0) * DEG, 0)
      buf.e1.splice(0, 3, ...b.p)
      buf.e2.splice(0, 3, ...b.q)
    } else {
      targetPlaneNormal(buf.n)
      normalize3(reject3(s.r, buf.n, buf.e1), buf.e1)
      cross3(buf.n, buf.e1, buf.e2)
    }
    const rt = displayRadius(R_EARTH + sess.targetAltitude, k)
    // A slot level: the GEO ring is the target, with the slot itself marked on it (below).
    const showTarget = goal.type === 'orbit' || goal.type === 'altitude' || goal.type === 'slot'
    let labelBest = Infinity
    let labelX = 0, labelY = 0
    for (let i = 0; i < TARGET_PTS && showTarget; i++) {
      const a = (i / (TARGET_PTS - 1)) * 2 * Math.PI
      const rr = ellipse ? displayRadius((rpT * (1 + eT)) / (1 + eT * Math.cos(a)), k) : rt
      const c = Math.cos(a) * rr, sn = Math.sin(a) * rr
      for (let j = 0; j < 3; j++) p[j] = buf.e1[j]! * c + buf.e2[j]! * sn
      put(i, p)
      // Label: the visible point nearest the label column, in the clear band of the screen.
      displayToScreen(p, buf.s)
      const dx = Math.abs(buf.s[0] - TARGET_LABEL_X * width)
      if (dx < labelBest && buf.s[1] > HUD_FRAME.top + 8 && buf.s[1] < height - HUD_FRAME.bottom - 10 && !behindPlanet(p)) {
        labelBest = dx
        labelX = buf.s[0]
        labelY = buf.s[1]
      }
    }
    if (showTarget) lines.target.set(w, TARGET_PTS, mPerPx, width, height)
    else lines.target.hide()
    placeLabel('target', showTarget && labelBest < 40, labelX + 8, labelY - 22)

    // Slot: the point on the GEO ring over the slot's longitude, turning with the Earth.
    if (goal.type === 'slot') {
      const u = goal.lonDeg * DEG + sim.env.rotationRate * s.t
      const r = R_EARTH + sess.targetAltitude
      p[0] = r * Math.cos(u)
      p[1] = r * Math.sin(u)
      p[2] = 0
      toDisplay(p, k, d)
      displayToScreen(d, buf.s)
      placeLabel('slot', onScreen(buf.s) && !behindPlanet(d), buf.s[0], buf.s[1])
    } else placeLabel('slot', false)

    // Entry target (Act IV): the recovery ship on the turning ground.
    if (goal.type === 'entry' && goal.target) {
      const la = goal.target.latDeg * DEG
      const lo = goal.target.lonDeg * DEG + sim.env.rotationRate * s.t
      p[0] = R_EARTH * Math.cos(la) * Math.cos(lo)
      p[1] = R_EARTH * Math.cos(la) * Math.sin(lo)
      p[2] = R_EARTH * Math.sin(la)
      toDisplay(p, k, d)
      displayToScreen(d, buf.s)
      placeLabel('ship', onScreen(buf.s) && !behindPlanet(d, 50), buf.s[0], buf.s[1])
    } else placeLabel('ship', false)

    // Predicted path and apsis markers (in flight only).
    const el = sim.elements()
    const flying = !s.landed && !s.crashed && !(el.apAlt < PREDICT_FROM_AP)
    if (flying) {
      const n = predictedPath(el, buf.sim, PREDICT_PTS)
      for (let i = 0; i < n; i++) {
        p[0] = buf.sim[3 * i]!
        p[1] = buf.sim[3 * i + 1]!
        p[2] = buf.sim[3 * i + 2]!
        put(i, toDisplay(p, k, p))
      }
      lines.predicted.set(w, n, mPerPx, width, height)
    } else {
      lines.predicted.hide()
    }

    // Rocket pill and attitude readout (first: the apsis labels give way to them). The 3D
    // attitude rings surround the rocket at every zoom (at least RING_MIN_PX across far out).
    const rocket = displayToScreen(view.centre, buf.r)
    const ring = (2 * ringRadius()) / mPerPx
    const visible = !s.crashed && onScreen(rocket, 40) && !behindPlanet(view.centre)
    placeLabel('ring', false)
    placeLabel('rocket', visible, rocket[0] + ring * 0.5 + 14, rocket[1] + ring * 0.2)
    // The Orbit-zoom inset covers its corner: a marker under it hides, a label that would run into it drops its text.
    const pipOn = view.z >= PIP.fromZoom && !s.crashed
    // Centred under the rings (the cards are either side); above them, or beside the inset, when the inset would cover it.
    const ro = placeReadout(rocket[0], rocket[1] + ring * 0.5 + 10, rocket[1] - ring * 0.5 - 30, visible && pipOn ? labelWidth('attitude') : 0, pipOn, buf.ro)
    placeLabel('attitude', visible, ro[0], ro[1])
    const crowded = (q: [number, number]) => visible && Math.hypot(q[0] - rocket[0], q[1] - rocket[1]) < ring / 2 + 150
    const underPip = (q: [number, number]) => pipOn && Math.hypot(q[0] - PIP.x, q[1] - PIP.y) < PIP.size / 2 + 6
    const nearPip = (q: [number, number]) =>
      pipOn && q[0] + 240 > PIP.x - PIP.size / 2 && q[0] + 12 < PIP.x + PIP.size / 2 && q[1] - 24 < PIP.y + PIP.size / 2 && q[1] - 4 > PIP.y - PIP.size / 2

    const elliptic = el.e < 1 && Number.isFinite(el.ra)

    // Planned burn at an argument of latitude (Six Numbers, a node): where on the orbit it lights.
    const ap = sess.autopilot
    const next = ap.profile === 'plan' ? ap.plan[sess.mem.burnIndex] : undefined
    let burnAt: [number, number] | null = null
    if (next && next.at.kind === 'argLat' && flying && elliptic) {
      const b = perifocalBasis(el.inc, el.raan, 0)
      const u = next.at.u
      const rr = (el.a * (1 - el.e * el.e)) / (1 + el.e * Math.cos(u - el.argp))
      for (let j = 0; j < 3; j++) d[j] = rr * (b.p[j]! * Math.cos(u) + b.q[j]! * Math.sin(u))
      toDisplay(d, k, d)
      displayToScreen(d, buf.s)
      const show = onScreen(buf.s) && !behindPlanet(d)
      placeLabel('burn', show, buf.s[0], buf.s[1], undefined, crowded(buf.s))
      if (show) burnAt = [buf.s[0], buf.s[1]]
    } else {
      placeLabel('burn', false)
    }

    for (const which of ['ap', 'pe'] as const) {
      const show = flying && elliptic && (which === 'ap' || el.rp > R_EARTH)
      if (!show) {
        placeLabel(which, false)
        continue
      }
      toDisplay(apsisPosition(el, which, d), k, d)
      displayToScreen(d, buf.s)
      // A burn planned on the apsis (a node at apoapsis) keeps its label; the apsis keeps its marker.
      const onBurn = burnAt !== null && Math.hypot(buf.s[0] - burnAt[0], buf.s[1] - burnAt[1]) < BURN_CLEARANCE_PX
      placeLabel(which, onScreen(buf.s) && !behindPlanet(d) && !underPip(buf.s), buf.s[0], buf.s[1], undefined, crowded(buf.s) || onBurn || nearPip(buf.s))
    }

    // Flown path, ending at the vehicle now. Close in, it is drawn relative to
    // the turning ground (it rises from the pad); zoomed out, in inertial
    // space (it lies on the orbit).
    const path = sess.path
    const n = Math.min(path.count, FLOWN_CAP - 1)
    const first = path.count - n
    const omega = sim.env.rotationRate * (1 - smoothstep(1, 2, view.z))
    for (let i = 0; i < n; i++) {
      const j = first + i
      p[0] = path.points[3 * j]!
      p[1] = path.points[3 * j + 1]!
      p[2] = path.points[3 * j + 2]!
      withEarthRotation(p, omega, s.t - path.times[j]!, p)
      put(i, toDisplay(p, k, p))
    }
    let count = n
    if (n > 0 && !s.crashed) put(count++, view.nozzle)
    lines.flown.set(w, count, mPerPx, width, height)

    // Pad label (dropped at System zoom, where it only crowds the planet; kept on the
    // ground-track level, where the site is the target).
    toDisplay(sess.padPosition(d), k, d)
    displayToScreen(d, buf.s)
    placeLabel('pad', (view.z < 2.5 || sess.passWatch !== null) && onScreen(buf.s) && !behindPlanet(d, 50), buf.s[0], buf.s[1])

    // Level extras.
    const pw = sess.passWatch
    const debris = sess.debris
    const goalInc = goal.type === 'orbit' ? (goal.inclinationDeg ?? 0) * DEG : 0
    const nodes = turn !== null && flying && elliptic && Math.abs(el.inc - goalInc) > NODES_HIDE_BELOW
    if (nodes) {
      // Line of nodes: where the orbit plane meets the goal plane (the equator), through the
      // centre of the Earth. A plane change happens on it. Behind the planet it is hidden.
      const L = NODES_REACH * Math.max(rt, displayRadius(el.ra, k))
      const cx = Math.cos(el.raan), cy = Math.sin(el.raan)
      for (let i = 0; i < NODES_PTS; i++) {
        const f = -1 + (2 * i) / (NODES_PTS - 1)
        p[0] = cx * L * f
        p[1] = cy * L * f
        p[2] = 0
        put(i, p)
      }
      lines.extra.material.color.copy(lines.predicted.material.color)
      lines.extra.set(w, NODES_PTS, mPerPx, width, height)
      // Label near an end of the line, in the clear band of the screen (off the HUD cards), past the orbit.
      let shown = false
      for (let f = 0.97; f > 0.6 && !shown; f -= 0.03) {
        for (const sgn of [1, -1]) {
          d[0] = sgn * cx * L * f
          d[1] = sgn * cy * L * f
          d[2] = 0
          displayToScreen(d, buf.s)
          const clear = buf.s[1] > HUD_FRAME.top + 24 && buf.s[1] < height - HUD_FRAME.bottom - 10 && buf.s[0] > 20 && buf.s[0] < width - 140
          // The burns sit on the nodes: keep the label off the burn marker's text.
          const offBurn = !burnAt || Math.hypot(buf.s[0] - burnAt[0], buf.s[1] - burnAt[1]) > NODES_LABEL_BURN_PX
          if (clear && offBurn && !behindPlanet(d)) {
            placeLabel('nodes', true, buf.s[0] + 8, buf.s[1] - 18)
            shown = true
            break
          }
        }
      }
      if (!shown) placeLabel('nodes', false)
      placeLabel('debris', false)
    } else if (pw && !pw.done && s.t <= pw.t2 && elliptic) {
      // Ground track over the pass window: the sub-vehicle point at each time, on the ground as it turns.
      const t0 = Math.max(s.t, pw.t1)
      const mu = sim.env.mu
      const om = sim.env.rotationRate
      let m = 0
      for (let i = 0; i < EXTRA_PTS; i++) {
        const tt = t0 + ((pw.t2 - t0) * i) / (EXTRA_PTS - 1)
        if (!propagateKepler(s.r, s.v, tt - s.t, mu, buf.q, buf.v)) break
        const scale = (R_EARTH + TRACK_LIFT) / Math.hypot(buf.q[0], buf.q[1], buf.q[2])
        for (let j = 0; j < 3; j++) p[j] = buf.q[j]! * scale
        withEarthRotation(p, om, s.t - tt, p)
        put(m++, toDisplay(p, k, p))
      }
      lines.extra.material.color.set(accent.blue)
      if (m > 1) lines.extra.set(w, m, mPerPx, width, height)
      else lines.extra.hide()
      placeLabel('debris', false)
    } else if (debris) {
      // The debris: its whole orbit and where it is now.
      for (let i = 0; i < EXTRA_PTS; i++) {
        debris.stateAt((i / (EXTRA_PTS - 1)) * debris.period, buf.q, buf.v)
        put(i, toDisplay(buf.q, k, p))
      }
      lines.extra.material.color.set(accent.red)
      lines.extra.set(w, EXTRA_PTS, mPerPx, width, height)
      debris.stateAt(sim.met, buf.q, buf.v)
      toDisplay(buf.q, k, d)
      displayToScreen(d, buf.s)
      placeLabel('debris', onScreen(buf.s) && !behindPlanet(d), buf.s[0], buf.s[1])
    } else {
      lines.extra.hide()
      placeLabel('debris', false)
    }
    if (!nodes) placeLabel('nodes', false)
  }, 0)

  return (
    <>
      <primitive object={lines.target.line} />
      <primitive object={lines.predicted.line} />
      <primitive object={lines.flown.line} />
      <primitive object={lines.extra.line} />
    </>
  )
}
