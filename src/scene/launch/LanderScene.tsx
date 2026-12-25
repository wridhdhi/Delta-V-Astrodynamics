/**
 * Act VII: the Launch view of a lander level. Every lander level flies in
 * its body's equatorial plane, so the view looks along the spin axis with
 * the local vertical at the craft pointing up the screen: the ground is the
 * body's limb under the craft, the air's top a dashed arc, the path flown in
 * orange and (in vacuum) the coast ahead in blue.
 *
 * The limb is a triangle fan from the body's centre to an arc recomputed
 * every frame around the point under the craft (its chords stay well under
 * a pixel at any zoom, where a sphere mesh would sag by hundreds of metres).
 * The ground is shaded as ground (landerGround): the body's colour lit by
 * the Sun, darker with depth, with the dotted local grid of the Earth view.
 * Positions are relative to the view centre in float64 before they reach
 * the GPU. The craft is drawn to scale, magnified so it is never smaller
 * than CRAFT_MIN_PX; its parts follow the sim (shell, canopies, legs,
 * plume). About 20 draw calls.
 */
import { useEffect, useMemo, useRef } from 'react'
import { OrthographicCamera } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { siteAt } from '@/game/landerGuidance'
import { siteStart } from '@/game/lander'
import { keyboard } from '@/input/controller'
import { BODIES } from '@/sim/bodies'
import { propagateConic } from '@/sim/conics'
import { DEG } from '@/sim/constants'
import { LANDERS, type LanderKind } from '@/sim/lander'
import { normalize3, vec3, type Vec3 } from '@/sim/vec3'
import { useFlight, ZOOM_MAX } from '@/store/flight'
import { accent, text } from '@/styles/tokens'
import { craftGeometry, LANDER_MAT as MAT } from '../landerGeometry'
import { DynamicLine } from './DynamicLine'
import { cameras, lightFromCamera } from './frames'
import { FlightDriver } from './LaunchRig'
import { Sky } from './Sky'
import { CraftOverlay } from './CraftOverlay'
import { groundSun, makeGroundMaterial, updateGround } from './landerGround'
import { PRIORITY_CAMERA, setStretchBody, view } from './view'

const ARC_POINTS = 160
const CIRCLE_POINTS = 256
const CONIC_POINTS = 256
const TRAIL_POINTS = 8192
/** The craft is drawn at least this tall on screen, px. */
const CRAFT_MIN_PX = 44
/** Closest framing (half view height), m; each zoom stop widens it by ZOOM_FACTOR. */
const H_MIN = 30
const ZOOM_FACTOR = 3
const KEY_ROTATE_RATE = 60 * DEG

/** Half view height: framed on the radar altitude (the ground in view), widened by the player's zoom. */
function landerHalfHeight(alt: number, radius: number, z: number): number {
  const auto = Math.max(H_MIN, 1.6 * Math.max(0, alt) + H_MIN)
  const f = Math.min(1, Math.max(0, z / ZOOM_MAX))
  return Math.min(4 * radius, auto * Math.pow(ZOOM_FACTOR, f * ZOOM_MAX))
}

export function LanderScene() {
  return (
    <>
      <Sky />
      <FlightDriver />
      <LanderRig />
      <GroundLayer />
      <PathLayer />
      <TargetLayer />
      <Craft />
      <CraftOverlay model={false} pill={false} />
    </>
  )
}

/** Camera: down the spin axis, local vertical at the craft up the screen, the craft a little above centre. */
function LanderRig() {
  const cam = useRef<THREE.OrthographicCamera>(null)
  const light = useRef<THREE.DirectionalLight>(null)
  const q = useMemo(() => new THREE.Quaternion(), [])
  const m4 = useMemo(() => new THREE.Matrix4(), [])

  useFrame((state, delta) => {
    const st = useFlight.getState()
    const sess = st.session
    const c = cam.current
    if (!sess || !c) return
    const { width, height } = state.size
    view.z += (st.zoomTarget - view.z) * (1 - Math.exp(-delta * 7))
    if (Math.abs(st.zoomTarget - view.z) < 1e-4) view.z = st.zoomTarget
    const sim = sess.sim
    const r = sim.state.r
    view.k = 1
    view.H = landerHalfHeight(sim.altitude, sim.radius, view.z)
    view.widthPx = width
    view.heightPx = height
    view.mPerPx = (2 * view.H) / height
    const kx = (keyboard.isHeld('camera.right') ? 1 : 0) - (keyboard.isHeld('camera.left') ? 1 : 0)
    view.userAz += kx * KEY_ROTATE_RATE * delta

    // Up: the local vertical at the craft (turned by the player's ←/→); back: −z, so eastward motion runs to the right.
    const up = normalize3(r)
    const ca = Math.cos(view.userAz), sa = Math.sin(view.userAz)
    const u: Vec3 = [up[0] * ca - up[1] * sa, up[0] * sa + up[1] * ca, 0]
    const b: Vec3 = [0, 0, -1]
    const rt: Vec3 = [u[1] * b[2] - u[2] * b[1], u[2] * b[0] - u[0] * b[2], u[0] * b[1] - u[1] * b[0]]
    for (let i = 0; i < 3; i++) {
      view.right[i] = rt[i]!
      view.up[i] = u[i]!
      view.back[i] = b[i]!
      // The craft sits a quarter of the half height above the centre.
      view.anchor[i] = r[i]! - u[i]! * 0.25 * view.H
    }
    // The body under the craft hides it; the frame is the sim's own.
    view.body.c[0] = 0
    view.body.c[1] = 0
    view.body.c[2] = 0
    view.body.R = sim.radius
    view.spin = 0
    view.spinRate = 0
    setStretchBody(view.body.c, sim.radius)
    for (let i = 0; i < 3; i++) view.craftTrue[i] = r[i]!
    view.ready = true
    m4.makeBasis(new THREE.Vector3(...rt), new THREE.Vector3(...u), new THREE.Vector3(...b))
    q.setFromRotationMatrix(m4)
    const D = 10 * view.H + 4 * sim.radius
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

/** The body's limb (a fan to an arc around the point under the craft, shaded as ground), the top of the air, the site. */
function GroundLayer() {
  const sess = useFlight((st) => st.session)
  const body = sess?.sim.state.body ?? 'moon'
  const B = BODIES[body]
  const geom = useMemo(() => {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array((ARC_POINTS + 2) * 3), 3).setUsage(THREE.DynamicDrawUsage))
    const idx: number[] = []
    for (let i = 0; i < ARC_POINTS; i++) idx.push(0, i + 1, i + 2)
    g.setIndex(idx)
    return g
  }, [])
  const mat = useMemo(() => makeGroundMaterial(B.color), [B.color])
  // The Sun: up and to the west of the site (+x at the start), fixed while the ground turns under it.
  const sun = useMemo(() => groundSun([1, 0, 0], vec3()), [])
  const air = useMemo(() => new DynamicLine(ARC_POINTS + 1, { color: text.muted, width: 1, opacity: 0.5, dash: [5, 5] }), [])
  const flag = useRef<THREE.Group>(null)
  const buf = useMemo(() => ({ arc: new Float64Array((ARC_POINTS + 1) * 3), site: vec3() }), [])
  useEffect(() => () => {
    geom.dispose()
    mat.dispose()
    air.dispose()
  }, [geom, mat, air])

  useFrame((state) => {
    if (!sess || !view.ready) return
    const sim = sess.sim
    const s = sim.state
    const R = sim.radius
    updateGround(mat, state.gl, s.r, R, sim.env.rotationRate, s.t, sun)
    const a0 = Math.atan2(s.r[1], s.r[0])
    // Wide enough for the view at any turn of the camera; the whole body once it would cover half of it.
    const half = Math.min(Math.PI, (2.2 * view.H * Math.max(1, view.widthPx / view.heightPx)) / R)
    const pos = geom.attributes.position as THREE.BufferAttribute
    const p = pos.array as Float32Array
    p[0] = -view.anchor[0]!
    p[1] = -view.anchor[1]!
    p[2] = -view.anchor[2]!
    const top = sim.airTop
    for (let i = 0; i <= ARC_POINTS; i++) {
      const a = a0 - half + (2 * half * i) / ARC_POINTS
      const c = Math.cos(a), sn = Math.sin(a)
      p[3 * (i + 1)] = R * c - view.anchor[0]!
      p[3 * (i + 1) + 1] = R * sn - view.anchor[1]!
      p[3 * (i + 1) + 2] = -view.anchor[2]!
      buf.arc[3 * i] = (R + top) * c - view.anchor[0]!
      buf.arc[3 * i + 1] = (R + top) * sn - view.anchor[1]!
      buf.arc[3 * i + 2] = -view.anchor[2]!
    }
    pos.needsUpdate = true
    if (B.atmosphere && top > 0) air.set(buf.arc, ARC_POINTS + 1, view.mPerPx, view.widthPx, view.heightPx)
    else air.hide()
    const f = flag.current
    const lander = sess.lander
    if (f && lander && (lander.spec.start.type !== 'entry')) {
      siteAt(siteStart(lander.spec.body), sim.env.rotationRate, s.t, buf.site)
      f.visible = true
      f.position.set(buf.site[0] - view.anchor[0]!, buf.site[1] - view.anchor[1]!, buf.site[2] - view.anchor[2]!)
      f.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...normalize3(buf.site)))
      f.scale.setScalar(Math.max(1, (18 * view.mPerPx) / 6))
    } else if (f) f.visible = false
  })

  return (
    <>
      <mesh geometry={geom} material={mat} frustumCulled={false} />
      <primitive object={air.line} />
      <group ref={flag}>
        <mesh position={[0, 3, 0]}>
          <boxGeometry args={[0.15, 6, 0.15]} />
          <meshBasicMaterial color={text.ink} />
        </mesh>
        <mesh position={[1, 5.2, 0]}>
          <boxGeometry args={[2, 1.4, 0.05]} />
          <meshBasicMaterial color={accent.blue} />
        </mesh>
      </group>
    </>
  )
}

/** The path flown (orange) and, in vacuum, the coast ahead to the ground or one revolution (blue, dashed). */
function PathLayer() {
  const sess = useFlight((st) => st.session)
  const trail = useMemo(() => new DynamicLine(TRAIL_POINTS, { color: accent.orange, width: 2 }), [])
  const conic = useMemo(() => new DynamicLine(CONIC_POINTS + 1, { color: accent.blue, width: 1.5, dash: [6, 4] }), [])
  const buf = useMemo(() => ({ t: new Float64Array(TRAIL_POINTS * 3), c: new Float64Array((CONIC_POINTS + 1) * 3), p: vec3(), v: vec3() }), [])
  useEffect(() => () => {
    trail.dispose()
    conic.dispose()
  }, [trail, conic])

  useFrame(() => {
    if (!sess || !view.ready) return
    const sim = sess.sim
    const s = sim.state
    const path = sess.path
    const n = Math.min(path.count, TRAIL_POINTS - 1)
    const off = path.count - n
    for (let i = 0; i < n; i++) for (let j = 0; j < 3; j++) buf.t[3 * i + j] = path.points[3 * (off + i) + j]! - view.anchor[j]!
    for (let j = 0; j < 3; j++) buf.t[3 * n + j] = s.r[j]! - view.anchor[j]!
    trail.set(buf.t, n + 1, view.mPerPx, view.widthPx, view.heightPx)
    const landed = s.lander?.landed || s.landed || s.crashed
    if (!landed && !sim.env.atmosphere) {
      const el = sim.elements()
      const span = el.e < 1 ? 2 * Math.PI * Math.sqrt(Math.pow(el.a, 3) / sim.env.mu) : 3600
      let k = 0
      for (let i = 0; i <= CONIC_POINTS; i++) {
        if (!propagateConic(s.r, s.v, (span * i) / CONIC_POINTS, sim.env.mu, buf.p, buf.v)) break
        if (Math.hypot(buf.p[0], buf.p[1], buf.p[2]) < sim.radius) break
        for (let j = 0; j < 3; j++) buf.c[3 * k + j] = buf.p[j]! - view.anchor[j]!
        k++
      }
      if (k > 1) conic.set(buf.c, k, view.mPerPx, view.widthPx, view.heightPx)
      else conic.hide()
    } else conic.hide()
  })

  return (
    <>
      <primitive object={trail.line} />
      <primitive object={conic.line} />
    </>
  )
}

/** 7.4: the orbiter, its circle, and the descent stage left at the site. */
function TargetLayer() {
  const sess = useFlight((st) => st.session)
  const ring = useMemo(() => new DynamicLine(CIRCLE_POINTS + 1, { color: text.muted, width: 1, opacity: 0.6 }), [])
  const marker = useRef<THREE.Group>(null)
  const pad = useRef<THREE.Group>(null)
  const buf = useMemo(() => ({ c: new Float64Array((CIRCLE_POINTS + 1) * 3), p: vec3() }), [])
  const parts = useMemo(() => craftGeometry('heron'), [])
  useEffect(() => () => {
    ring.dispose()
  }, [ring])

  useFrame(() => {
    const t = sess?.sim.state.target
    const g = marker.current
    const pd = pad.current
    if (!sess || !view.ready || !t) {
      ring.hide()
      if (g) g.visible = false
      if (pd) pd.visible = false
      return
    }
    const sim = sess.sim
    const rr = Math.hypot(t.r[0], t.r[1])
    for (let i = 0; i <= CIRCLE_POINTS; i++) {
      const a = (2 * Math.PI * i) / CIRCLE_POINTS
      buf.c[3 * i] = rr * Math.cos(a) - view.anchor[0]!
      buf.c[3 * i + 1] = rr * Math.sin(a) - view.anchor[1]!
      buf.c[3 * i + 2] = -view.anchor[2]!
    }
    ring.set(buf.c, CIRCLE_POINTS + 1, view.mPerPx, view.widthPx, view.heightPx)
    if (g) {
      g.visible = true
      g.position.set(t.r[0] - view.anchor[0]!, t.r[1] - view.anchor[1]!, t.r[2] - view.anchor[2]!)
      g.scale.setScalar(Math.max(1, (24 * view.mPerPx) / 10))
    }
    if (pd) {
      sim.padPosition(sim.state.t, buf.p)
      pd.visible = true
      pd.position.set(buf.p[0] - view.anchor[0]!, buf.p[1] - view.anchor[1]!, buf.p[2] - view.anchor[2]!)
      pd.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...normalize3(buf.p)))
      pd.scale.setScalar(Math.max(1, (CRAFT_MIN_PX * 0.5 * view.mPerPx) / 2.6))
    }
  })

  return (
    <>
      <primitive object={ring.line} />
      <group ref={marker}>
        <mesh>
          <boxGeometry args={[10, 4, 4]} />
          <meshLambertMaterial color={accent.blue} />
        </mesh>
      </group>
      <group ref={pad}>
        <mesh geometry={parts.descent} material={MAT.gold} />
        <mesh geometry={parts.legs} material={MAT.dark} />
      </group>
    </>
  )
}

const LINE_MAT = new THREE.LineBasicMaterial({ color: text.muted })

/** Canopy (unit diameter, rim at y = 0) and its risers (from the craft at the origin to a unit-diameter rim at y = 1). */
function canopyGeometry() {
  const dome = new THREE.SphereGeometry(0.5, 20, 6, 0, 2 * Math.PI, 0, Math.PI / 2)
  const pts: number[] = []
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4
    pts.push(0, 0, 0, 0.5 * Math.cos(a), 1, 0.5 * Math.sin(a))
  }
  const lines = new THREE.BufferGeometry()
  lines.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3))
  return { dome, lines }
}

/** The craft: to scale (magnified when small), its axis along the sim's, shell and canopies as flown. */
function Craft() {
  const sess = useFlight((st) => st.session)
  const kind: LanderKind = sess?.sim.state.lander?.kind ?? 'heron'
  const g = useMemo(() => craftGeometry(kind), [kind])
  const cg = useMemo(() => canopyGeometry(), [])
  const root = useRef<THREE.Group>(null)
  const refs = {
    descent: useRef<THREE.Mesh>(null),
    legs: useRef<THREE.Mesh>(null),
    upper: useRef<THREE.Mesh>(null),
    shield: useRef<THREE.Mesh>(null),
    backshell: useRef<THREE.Mesh>(null),
    canopy: useRef<THREE.Group>(null),
    dome: useRef<THREE.Mesh>(null),
    risers: useRef<THREE.LineSegments>(null),
    plume: useRef<THREE.Mesh>(null),
  }
  const tmp = useMemo(() => ({ y: new THREE.Vector3(0, 1, 0), a: new THREE.Vector3(), ax: vec3() }), [])
  useEffect(() => () => {
    for (const x of [g.descent, g.legs, g.upper, g.shield, g.backshell]) x?.dispose()
  }, [g])

  useFrame(() => {
    const o = root.current
    if (!sess || !o || !view.ready) return
    const sim = sess.sim
    const s = sim.state
    const l = s.lander
    if (!l) return
    o.visible = !s.crashed
    o.position.set(s.r[0] - view.anchor[0]!, s.r[1] - view.anchor[1]!, s.r[2] - view.anchor[2]!)
    sim.axis(tmp.ax)
    tmp.a.set(tmp.ax[0], tmp.ax[1], tmp.ax[2])
    o.quaternion.setFromUnitVectors(tmp.y, tmp.a)
    const k = Math.max(1, (CRAFT_MIN_PX * view.mPerPx) / g.height)
    o.scale.setScalar(k)
    // The attitude rings (CraftOverlay) wrap the craft as drawn: its centre, axis and attitude.
    view.stackLength = g.height
    view.sDisp = k
    view.magnify = k
    for (let i = 0; i < 3; i++) {
      view.nozzle[i] = s.r[i]!
      view.axis[i] = tmp.ax[i]!
      view.centre[i] = s.r[i]! + tmp.ax[i]! * 0.5 * g.height * k
    }
    for (let i = 0; i < 4; i++) view.rocketQuat[i] = s.q[i]!
    const ascentOnly = !s.stages.kick.attached && kind === 'heron'
    const shellOn = l.shield || l.backshell
    if (refs.descent.current) {
      refs.descent.current.visible = !ascentOnly && !(kind !== 'heron' && l.shield)
      refs.descent.current.position.y = 0
    }
    if (refs.legs.current) refs.legs.current.visible = !ascentOnly && l.legs && !l.shield
    if (refs.upper.current) {
      refs.upper.current.visible = !(kind !== 'heron' && l.shield)
      refs.upper.current.position.y = ascentOnly ? -g.ascentBase : 0
    }
    if (refs.shield.current) refs.shield.current.visible = l.shield
    if (refs.backshell.current) refs.backshell.current.visible = l.backshell && shellOn
    const open = l.canopies.findIndex((c) => c.phase === 'open')
    const cn = refs.canopy.current
    if (cn) {
      // An open canopy rides above the craft on its risers (a cut or torn one has gone).
      cn.visible = open >= 0
      cn.position.y = g.height
      if (open >= 0) {
        const D = l.canopyD[open] ?? 1
        const age = s.t - l.canopies[open]!.t0
        const fill = Math.min(1, Math.max(0.15, age / Math.max(0.1, LANDERS[l.kind].canopies[open]!.inflateS)))
        const L = 2.2 * D
        refs.risers.current?.scale.set(D * fill, L, D * fill)
        refs.dome.current?.position.set(0, L, 0)
        refs.dome.current?.scale.set(D * fill, D * fill, D * fill)
      }
    }
    const pl = refs.plume.current
    if (pl) {
      const burning = sess.burning
      pl.visible = burning
      const len = 1 + 3 * s.throttle
      pl.scale.set(1, len, 1)
      pl.position.y = (ascentOnly ? 0 : kind === 'heron' ? 0.3 : 0.5) - len / 2
    }
  })

  return (
    <group ref={root}>
      <mesh ref={refs.descent} geometry={g.descent} material={kind === 'heron' ? MAT.gold : MAT.light} />
      <mesh ref={refs.legs} geometry={g.legs} material={MAT.dark} />
      <mesh ref={refs.upper} geometry={g.upper} material={kind === 'heron' ? MAT.light : MAT.dark} />
      {g.shield && <mesh ref={refs.shield} geometry={g.shield} material={MAT.shield} />}
      {g.backshell && <mesh ref={refs.backshell} geometry={g.backshell} material={MAT.light} />}
      <group ref={refs.canopy}>
        <mesh ref={refs.dome} geometry={cg.dome} material={MAT.canopy} />
        <lineSegments ref={refs.risers} geometry={cg.lines} material={LINE_MAT} />
      </group>
      <mesh ref={refs.plume} material={MAT.plume} rotation={[Math.PI, 0, 0]}>
        <coneGeometry args={[0.45, 1, 12]} />
      </mesh>
    </group>
  )
}
