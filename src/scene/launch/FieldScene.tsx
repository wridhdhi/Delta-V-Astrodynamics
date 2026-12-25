/**
 * Acts IX–X: the Launch view of a three-body or n-body flight.
 *
 * Act IX is drawn in the Earth–Moon rotating frame (Earth–Moon line along
 * +x, units of the Earth–Moon distance): the Earth, the Moon, the five
 * Lagrange points, the zero-velocity curves at the craft's current Jacobi
 * constant, the reference halo, the path flown and an arrow to the Sun. The
 * rotating frame is display only: the sim integrates the inertial state.
 * Act X is drawn in the barycentric inertial frame (units of the binary's
 * semi-major axis a_b): the stars (and the planet), the critical-radius
 * ring, the chosen orbit and the path.
 *
 * Bodies are ray-cast globes at true scale (Globe), never smaller than a few
 * pixels: the Earth in its Acts I–V look, the Moon and planets in their
 * colours, stars as glowing discs. The craft is the vehicle model with its
 * attitude rings (CraftOverlay). Zoom runs on five stops per level: Pad the
 * craft close up, Ascent and Orbit framed on the Earth as the Earth view
 * frames it (Act X: the binary), System the whole system, Deep beyond. A
 * level that starts in a low orbit opens at Orbit, one on a halo framed on
 * the halo, the rest at System.
 *
 * In the rotating frame "Altitude ×5" stretches heights above the body
 * nearest the craft as the Earth view does (eased with zoom, and off once the
 * craft is a view height or two from that body, so nothing jumps when the
 * nearest body changes): a low orbit, its path and the craft stand clear of
 * the limb. Everything drawn goes through the same stretch; the HUD keeps
 * the sim's numbers.
 *
 * Every shape comes from FieldFlight.scene() (game/threeBody.ts,
 * game/nbodyLevel.ts). About 15 draw calls plus the vehicle model.
 */
import { useEffect, useMemo, useRef } from 'react'
import { Html, OrthographicCamera } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import type { FieldScene as FieldSceneData } from '@/game/fieldFlight'
import type { FlightSession } from '@/game/session'
import { keyboard } from '@/input/controller'
import { DEG } from '@/sim/constants'
import { propagateConic } from '@/sim/conics'
import { EARTH_MOON } from '@/sim/cr3bp'
import type { Vec3 } from '@/sim/vec3'
import { useFlight } from '@/store/flight'
import { accent, text } from '@/styles/tokens'
import { placeBodyName } from './bodyLabels'
import { CraftOverlay } from './CraftOverlay'
import { setCraftView, stretchFactor } from './craftView'
import { DynamicLine } from './DynamicLine'
import { cameras, lightFromCamera } from './frames'
import { Globe, type GlobeKind } from './Globe'
import { FlightDriver } from './LaunchRig'
import { Sky } from './Sky'
import { BodyName } from './VoyageScene'
import { PRIORITY_CAMERA, putStretched, putStretchedPath, setStretchBody, smoothstep, spinToDisplay, STOP_HALF_HEIGHT, stretchPoint, USER_EL_MAX, view } from './view'
import { stopHalfHeight, stopZoom, type Stops } from './zoomStops'

const TRAIL_CAP = 8192
const GUIDE_CAP = 1024
const CONIC_POINTS = 256
/** The conic about the Earth is drawn while its apoapsis is within this share of the Earth–Moon distance. */
const CONIC_REACH = 0.6
const POINT_PX = 3
const KEY_ROTATE_RATE = 60 * DEG
/** The focus sits this far above the screen centre: the dock covers the bottom. */
const FOCUS_LIFT_PX = 48
/** A body bigger than this (m) is drawn as a star. */
const STAR_RADIUS_M = 1.2e8
/** The Earth–Moon rotating frame turns at the Moon's mean motion, rad/s. */
const ROTATING_RATE = 1 / EARTH_MOON.timeS

/** The scene of the frame: one snapshot per frame, shared by the layers. */
const frame: { data: FieldSceneData | null; centre: [number, number, number] } = { data: null, centre: [0, 0, 0] }
/** The point the view centres on before it moves toward the craft. */
const base: Vec3 = [0, 0, 0]
/** The craft's drawn place (after the altitude stretch). */
const drawn: Vec3 = [0, 0, 0]

/** A level's zoom stops (scene units), from its opening scene. */
function fieldStops(d: FieldSceneData): Stops {
  // Act XIII: the level frames its own body and orbits.
  if (d.stops) return d.stops
  const pad = Math.max(2000 / d.unitM, 1e-6)
  if (d.frame === 'rotating') {
    // Orbit frames the Earth as the Earth view does (2.04 radii); System holds L1–L5.
    const re = d.bodies[0]?.radius ?? 0.0166
    const orbit = (STOP_HALF_HEIGHT[2] / 6_378_137) * re
    return [pad, (STOP_HALF_HEIGHT[1] / STOP_HALF_HEIGHT[2]) * orbit, orbit, 1.35, 5]
  }
  // Act X: System holds the craft, the guides and every body; Orbit the binary itself.
  let ext = Math.hypot(d.craft[0], d.craft[1], d.craft[2])
  for (const b of d.bodies) ext = Math.max(ext, Math.hypot(b.p[0], b.p[1], b.p[2]) + b.radius)
  for (const g of d.guides) for (let i = 0; i + 2 < g.points.length; i += 3) ext = Math.max(ext, Math.hypot(g.points[i]!, g.points[i + 1]!, g.points[i + 2]!))
  const system = 1.25 * ext
  const orbit = Math.min(0.8, system / 3)
  return [pad, Math.sqrt(pad * orbit), orbit, system, 4 * system]
}

/** The opening zoom: Orbit from a low orbit, the halo framed on a halo, else System. */
function fieldStartZoom(d: FieldSceneData, stops: Stops): number {
  if (d.startStop !== undefined) return d.startStop
  const e = d.bodies[0]
  if (d.frame === 'rotating' && e) {
    const r = Math.hypot(d.craft[0] - e.p[0], d.craft[1] - e.p[1], d.craft[2] - e.p[2])
    if (r < 3 * e.radius) return 2
    const halo = d.guides.find((g) => g.closed)
    if (halo) {
      let far = 0
      for (let i = 0; i + 2 < halo.points.length; i += 3)
        far = Math.max(far, Math.hypot(halo.points[i]! - d.craft[0], halo.points[i + 1]! - d.craft[1], halo.points[i + 2]! - d.craft[2]))
      // The craft sits on the halo's edge and the cards and dock cover part of the screen: twice its reach.
      if (far > 0) return stopZoom(stops, 2 * far)
    }
  }
  return 3
}

/** How a body is drawn. */
function kindOf(d: FieldSceneData, k: number): GlobeKind {
  const b = d.bodies[k]!
  if (b.look) return b.look
  if (d.frame === 'rotating') return b.name === 'Earth' ? 'earth' : 'body'
  return b.radius * d.unitM > STAR_RADIUS_M ? 'star' : 'body'
}

export function FieldScene() {
  return (
    <>
      <Sky />
      <FlightDriver />
      <FieldRig />
      <BodiesLayer />
      <LinesLayer />
      <CraftLayer />
      <CraftOverlay />
    </>
  )
}

/** The craft's frame turn: rotating display = Rz(spin) · inertial (Earth-centred) / unit + the Earth's place. */
function frameSpin(sess: FlightSession, d: FieldSceneData): number {
  if (d.frame !== 'rotating') return 0
  const e = d.bodies[0]
  const r = sess.sim.state.r
  if (!e || Math.hypot(r[0], r[1]) < 1) return view.spin
  return Math.atan2(d.craft[1] - e.p[1], d.craft[0] - e.p[0]) - Math.atan2(r[1], r[0])
}

/** Camera: looks down the frame's z axis (turned by the user's drag), centred on the system or the craft. */
function FieldRig() {
  const cam = useRef<THREE.OrthographicCamera>(null)
  const light = useRef<THREE.DirectionalLight>(null)
  const q = useMemo(() => new THREE.Quaternion(), [])
  const m4 = useMemo(() => new THREE.Matrix4(), [])
  const sess = useFlight((st) => st.session)
  const stops = useMemo<Stops | null>(() => (sess?.field ? fieldStops(sess.field.scene()) : null), [sess])

  // Open framed on the action: the low orbit, the halo, or the whole system.
  useEffect(() => {
    if (!sess?.field || !stops) return
    const z = fieldStartZoom(sess.field.scene(), stops)
    view.z = z
    useFlight.setState({ zoomTarget: z })
  }, [sess, stops])

  useFrame((state, delta) => {
    const st = useFlight.getState()
    const sess = st.session
    const c = cam.current
    if (!sess?.field || !c || !stops) return
    const d = sess.field.scene()
    frame.data = d
    const { width, height } = state.size
    view.z += (st.zoomTarget - view.z) * (1 - Math.exp(-delta * 7))
    if (Math.abs(st.zoomTarget - view.z) < 1e-4) view.z = st.zoomTarget
    view.H = stopHalfHeight(stops, view.z)
    view.widthPx = width
    view.heightPx = height
    view.mPerPx = (2 * view.H) / height

    const kx = (keyboard.isHeld('camera.right') ? 1 : 0) - (keyboard.isHeld('camera.left') ? 1 : 0)
    const ky = (keyboard.isHeld('camera.up') ? 1 : 0) - (keyboard.isHeld('camera.down') ? 1 : 0)
    view.userAz += kx * KEY_ROTATE_RATE * delta
    view.userEl = Math.min(USER_EL_MAX, Math.max(-USER_EL_MAX, view.userEl + ky * KEY_ROTATE_RATE * delta))

    // Down the z axis: right = x, up = y, turned by the azimuth about z, tipped by the elevation about right.
    const ca = Math.cos(view.userAz), sa = Math.sin(view.userAz)
    const r: [number, number, number] = [ca, sa, 0]
    let u: [number, number, number] = [-sa, ca, 0]
    let b: [number, number, number] = [0, 0, 1]
    const ce = Math.cos(view.userEl), se = Math.sin(view.userEl)
    const u2: [number, number, number] = [u[0] * ce + b[0] * se, u[1] * ce + b[1] * se, u[2] * ce + b[2] * se]
    const b2: [number, number, number] = [b[0] * ce - u[0] * se, b[1] * ce - u[1] * se, b[2] * ce - u[2] * se]
    u = u2
    b = b2
    for (let i = 0; i < 3; i++) {
      view.right[i] = r[i]!
      view.up[i] = u[i]!
      view.back[i] = b[i]!
    }
    // The body nearest the craft can hide it; the rotating frame turns the sim's directions.
    const p = d.craft
    let best = Infinity
    for (const body of d.bodies) {
      const dist = Math.hypot(p[0] - body.p[0], p[1] - body.p[1], p[2] - body.p[2]) - body.radius
      if (dist < best) {
        best = dist
        view.body.c[0] = body.p[0]
        view.body.c[1] = body.p[1]
        view.body.c[2] = body.p[2]
        view.body.R = body.radius
      }
    }
    // Heights above that body drawn taller (rotating frame), eased with zoom and off a view height or two out.
    setStretchBody(view.body.c, view.body.R)
    view.k = d.frame === 'rotating' ? stretchFactor(1 - smoothstep(view.H, 2 * view.H, best)) : 1
    stretchPoint(p, drawn)
    // Centred on the barycentre, or on the body under the craft once that body is big in the view (a low
    // orbit); half way to the craft a little farther out, on the craft once it is far away. Lifted above the dock.
    const onBody = smoothstep(0.03 * view.H, 0.08 * view.H, view.body.R)
    let dist = 0
    for (let i = 0; i < 3; i++) {
      base[i] = view.body.c[i]! * onBody
      dist += (drawn[i]! - base[i]!) ** 2
    }
    dist = Math.sqrt(dist)
    const w = 0.5 * smoothstep(0.6 * view.H, 1.0 * view.H, dist) + 0.5 * smoothstep(1.6 * view.H, 2.6 * view.H, dist)
    const lift = FOCUS_LIFT_PX * view.mPerPx
    for (let i = 0; i < 3; i++) {
      frame.centre[i] = base[i]! + (drawn[i]! - base[i]!) * w - u[i]! * lift
      view.anchor[i] = frame.centre[i]!
    }
    view.spin = frameSpin(sess, d)
    view.spinRate = d.frame === 'rotating' ? ROTATING_RATE : 0
    setCraftView(sess, p, d.unitM)
    view.ready = true

    m4.makeBasis(new THREE.Vector3(...r), new THREE.Vector3(...u), new THREE.Vector3(...b))
    q.setFromRotationMatrix(m4)
    const D = 10 * view.H
    const aspect = width / height
    c.left = -view.H * aspect
    c.right = view.H * aspect
    c.top = view.H
    c.bottom = -view.H
    c.near = 0
    c.far = 2 * D
    c.position.set(b[0] * D, b[1] * D, b[2] * D)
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

/** The bodies (globes at least a few pixels across, with their names) and the labelled points. */
function BodiesLayer() {
  const sess = useFlight((st) => st.session)
  const { data, points } = useMemo(() => {
    const d = sess?.field ? sess.field.scene() : null
    return { data: d, points: d?.points ?? [] }
  }, [sess])
  const globes = useMemo(() => (data ? data.bodies.map((b, k) => new Globe({ kind: kindOf(data, k), color: b.color })) : []), [data])
  const labels = useRef<(THREE.Group | null)[]>([])
  const names = useRef<(HTMLSpanElement | null)[]>([])
  const pts = useRef<(THREE.Group | null)[]>([])
  const cross = useMemo(() => new THREE.OctahedronGeometry(1, 0), [])
  const ptMat = useMemo(() => new THREE.MeshBasicMaterial({ color: text.muted }), [])
  const buf = useMemo(() => ({ c: [0, 0, 0] as Vec3, L: [0, 0, 0] as Vec3 }), [])
  useEffect(
    () => () => {
      cross.dispose()
      ptMat.dispose()
      globes.forEach((g) => g.dispose())
    },
    [cross, ptMat, globes],
  )

  useFrame((state) => {
    const d = frame.data
    if (!d || !view.ready) return
    const c = frame.centre
    // The light: the Sun's direction where the level has it (9.3), the brightest star (Act X), else the screen's upper left.
    let star = -1
    if (d.frame === 'inertial') d.bodies.forEach((b, k) => (star < 0 || b.radius > d.bodies[star]!.radius ? (star = k) : 0))
    d.bodies.forEach((b, k) => {
      const g = globes[k]
      if (!g) return
      stretchPoint(b.p, buf.c)
      for (let j = 0; j < 3; j++) buf.c[j] = buf.c[j]! - c[j]!
      let light: Vec3 | null = null
      if (d.arrow) {
        for (let j = 0; j < 3; j++) buf.L[j] = d.arrow[j]! + 0.5 * view.back[j]!
        light = buf.L
      } else if (star >= 0 && star !== k && g.look.kind !== 'star') {
        const s = d.bodies[star]!
        for (let j = 0; j < 3; j++) buf.L[j] = s.p[j]! - b.p[j]!
        const n = Math.hypot(buf.L[0], buf.L[1], buf.L[2]) || 1
        for (let j = 0; j < 3; j++) buf.L[j] = buf.L[j]! / n + 0.5 * view.back[j]!
        light = buf.L
      }
      g.update({ c: buf.c, R: b.radius, unitM: d.unitM, light, spin: 0 }, state.camera, state.size.width, state.size.height)
      const lbl = labels.current[k]
      if (lbl) {
        // Above and to the right of the limb (clear of a neighbour beside it: the binary), or the first
        // other corner clear of the craft's rings and labels; no text when none is.
        lbl.position.set(buf.c[0], buf.c[1], buf.c[2])
        placeBodyName(names.current[k] ?? null, buf.c, g.drawnR)
      }
    })
    d.points.forEach((p, k) => {
      const g = pts.current[k]
      if (!g) return
      stretchPoint(p.p, buf.c)
      g.position.set(buf.c[0] - c[0], buf.c[1] - c[1], buf.c[2] - c[2])
      g.scale.setScalar(POINT_PX * view.mPerPx)
    })
  })

  return (
    <>
      {globes.map((g, k) => (
        <primitive key={`globe-${k}`} object={g.mesh} />
      ))}
      {(data?.bodies ?? []).map((b, k) => (
        <group
          key={`label-${b.name}`}
          ref={(gr) => {
            labels.current[k] = gr
          }}
        >
          <BodyName
            name={b.name}
            nameRef={(el) => {
              names.current[k] = el
            }}
          />
        </group>
      ))}
      {points.map((p, k) => (
        <group
          key={p.name}
          ref={(g) => {
            pts.current[k] = g
          }}
        >
          <mesh geometry={cross} material={ptMat} />
          <Html zIndexRange={[4, 0]} style={{ pointerEvents: 'none' }}>
            <span className="select-none whitespace-nowrap pl-1.5 font-sans text-[10px] text-muted">{p.name}</span>
          </Html>
        </group>
      ))}
    </>
  )
}

/** Zero-velocity curves (one segment batch), guide polylines (halo, rings) and the Sun arrow. */
function LinesLayer() {
  const zvcGeo = useMemo(() => new THREE.BufferGeometry(), [])
  const zvcMat = useMemo(() => new THREE.LineBasicMaterial({ color: '#94A3B8', transparent: true, opacity: 0.8 }), [])
  const zvc = useMemo(() => new THREE.LineSegments(zvcGeo, zvcMat), [zvcGeo, zvcMat])
  const guides = useMemo(() => [0, 1, 2].map((i) => new DynamicLine(GUIDE_CAP + 1, { color: i === 0 ? '#38BDF8' : text.muted, width: 1.25, opacity: 0.8, dash: i === 0 ? undefined : [4, 4] })), [])
  const arrow = useMemo(() => new DynamicLine(2, { color: '#F59E0B', width: 2 }), [])
  const sunLabel = useRef<THREE.Group>(null)
  const sess = useFlight((st) => st.session)
  const hasSun = useMemo(() => Boolean(sess?.field?.scene().arrow), [sess])
  const state = useMemo(() => ({ version: -1, raw: null as Float32Array | null, stretched: false, buf: new Float64Array((GUIDE_CAP + 1) * 3), a: new Float64Array(6), p: [0, 0, 0] as Vec3 }), [])
  useEffect(
    () => () => {
      zvcGeo.dispose()
      zvcMat.dispose()
      guides.forEach((g) => g.dispose())
      arrow.dispose()
    },
    [zvcGeo, zvcMat, guides, arrow],
  )

  useFrame(() => {
    const d = frame.data
    if (!d || !view.ready) return
    const c = frame.centre
    // The curves are static in the frame: rebuild them only when they change, move them with the centre.
    if (d.version !== state.version) {
      state.version = d.version
      if (d.zvc && d.zvc.length >= 4) {
        const n = d.zvc.length / 4
        const pos = new Float32Array(n * 6)
        for (let i = 0; i < n; i++) {
          pos[6 * i] = d.zvc[4 * i]!
          pos[6 * i + 1] = d.zvc[4 * i + 1]!
          pos[6 * i + 3] = d.zvc[4 * i + 2]!
          pos[6 * i + 4] = d.zvc[4 * i + 3]!
        }
        state.raw = pos.slice()
        state.stretched = false
        zvcGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
        zvcGeo.computeBoundingSphere()
        zvc.visible = true
      } else {
        state.raw = null
        zvc.visible = false
      }
    }
    // While heights are stretched the curves go through the stretch too (a few thousand points, CPU).
    const raw = state.raw
    if (raw && zvc.visible && (view.k !== 1 || state.stretched)) {
      const attr = zvcGeo.getAttribute('position') as THREE.BufferAttribute
      const out = attr.array as Float32Array
      for (let i = 0; i + 2 < raw.length; i += 3) {
        state.p[0] = raw[i]!
        state.p[1] = raw[i + 1]!
        state.p[2] = raw[i + 2]!
        stretchPoint(state.p, state.p)
        out[i] = state.p[0]
        out[i + 1] = state.p[1]
        out[i + 2] = state.p[2]
      }
      attr.needsUpdate = true
      zvcGeo.computeBoundingSphere()
      state.stretched = view.k !== 1
    }
    zvc.position.set(-c[0], -c[1], -c[2])
    guides.forEach((g, k) => {
      const gd = d.guides[k]
      if (!gd) return g.hide()
      const n = Math.min(GUIDE_CAP, gd.points.length / 3)
      const gp = gd.points
      for (let i = 0; i < n; i++) putStretched(state.buf, i, gp[3 * i]!, gp[3 * i + 1]!, gp[3 * i + 2]!)
      let m = n
      if (gd.closed && n > 1) {
        for (let j = 0; j < 3; j++) state.buf[3 * n + j] = state.buf[j]!
        m = n + 1
      }
      g.set(state.buf, m, view.mPerPx, view.widthPx, view.heightPx)
    })
    // The Sun's direction: an arrow from the craft, a fifth of the view long.
    const lbl = sunLabel.current
    if (d.arrow) {
      const L = 0.2 * view.H
      const p = view.centre
      for (let j = 0; j < 3; j++) {
        state.a[j] = p[j]! - c[j]!
        state.a[3 + j] = p[j]! - c[j]! + d.arrow[j]! * L
      }
      arrow.set(state.a, 2, view.mPerPx, view.widthPx, view.heightPx)
      if (lbl) {
        lbl.visible = true
        lbl.position.set(state.a[3]!, state.a[4]!, state.a[5]!)
      }
    } else {
      arrow.hide()
      if (lbl) lbl.visible = false
    }
  })

  return (
    <>
      <primitive object={zvc} />
      {guides.map((g, k) => (
        <primitive key={k} object={g.line} />
      ))}
      <primitive object={arrow.line} />
      {hasSun && (
        <group ref={sunLabel} visible={false}>
          <Html zIndexRange={[4, 0]} style={{ pointerEvents: 'none' }}>
            <span className="select-none whitespace-nowrap pl-1 font-sans text-[10px] text-amber-600">Sun</span>
          </Html>
        </group>
      )}
    </>
  )
}

/**
 * The path flown, ending at the craft, and (Act IX, on an orbit about the
 * Earth) the conic it is on now, drawn in the rotating frame as it stands
 * this moment. The craft itself is drawn in the overlay pass.
 */
function CraftLayer() {
  const trail = useMemo(() => new DynamicLine(TRAIL_CAP, { color: accent.orange, width: 2 }), [])
  const conic = useMemo(() => new DynamicLine(CONIC_POINTS + 1, { color: accent.blue, width: 1.5, dash: [6, 4] }), [])
  const buf = useMemo(() => new Float64Array(TRAIL_CAP * 3), [])
  const cb = useMemo(() => ({ w: new Float64Array((CONIC_POINTS + 1) * 3), p: [0, 0, 0] as Vec3, v: [0, 0, 0] as Vec3 }), [])
  useEffect(
    () => () => {
      trail.dispose()
      conic.dispose()
    },
    [trail, conic],
  )

  useFrame(() => {
    const d = frame.data
    const sess = useFlight.getState().session
    if (!d || !view.ready || !sess) return
    // The osculating conic about the Earth (the sim's frame in Act IX), while it stays well inside the Moon's distance.
    const e = d.bodies[0]
    const sim = sess.sim
    const s = sim.state
    const el = d.frame === 'rotating' && e && !s.landed && !s.crashed ? sim.elements() : null
    if (el && e && el.e < 1 && el.ra < CONIC_REACH * d.unitM) {
      const T = 2 * Math.PI * Math.sqrt(Math.pow(el.a, 3) / sim.env.mu)
      let n = 0
      for (let i = 0; i <= CONIC_POINTS; i++) {
        if (!propagateConic(s.r, s.v, (T * i) / CONIC_POINTS, sim.env.mu, cb.p, cb.v)) break
        spinToDisplay(cb.p, cb.p)
        putStretched(cb.w, n, cb.p[0] / d.unitM + e.p[0], cb.p[1] / d.unitM + e.p[1], cb.p[2] / d.unitM + e.p[2])
        n++
      }
      if (n > 1) conic.set(cb.w, n, view.mPerPx, view.widthPx, view.heightPx)
      else conic.hide()
    } else conic.hide()
    const n = putStretchedPath(d.trail, 0, Math.floor(d.trail.length / 3), d.craft, buf)
    trail.set(buf, n, view.mPerPx, view.widthPx, view.heightPx)
  })

  return (
    <>
      <primitive object={conic.line} />
      <primitive object={trail.line} />
    </>
  )
}
