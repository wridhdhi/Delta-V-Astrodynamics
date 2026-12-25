/**
 * Acts IX–X: the Launch view of a three-body or n-body flight.
 *
 * Act IX is drawn in the Earth–Moon rotating frame (Earth–Moon line along
 * +x, units of the Earth–Moon distance): the Earth, the Moon, the five
 * Lagrange points, the zero-velocity curves at the craft's current Jacobi
 * constant, the reference halo, the path flown and an arrow to the Sun. The
 * rotating frame is display only: the sim integrates the inertial state.
 * Act X is drawn in the barycentric inertial frame (units of the binary's
 * semi-major axis a_b): the stars
 * (and the planet), the critical-radius ring, the chosen orbit and the path.
 *
 * Every shape comes from FieldFlight.scene() (game/threeBody.ts,
 * game/nbodyLevel.ts). About 15 draw calls.
 */
import { useEffect, useMemo, useRef } from 'react'
import { Html, OrthographicCamera } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import type { FieldScene as FieldSceneData } from '@/game/fieldFlight'
import { keyboard } from '@/input/controller'
import { DEG } from '@/sim/constants'
import { useFlight, ZOOM_MAX } from '@/store/flight'
import { accent, text } from '@/styles/tokens'
import { DynamicLine } from './DynamicLine'
import { cameras, lightFromCamera } from './frames'
import { FlightDriver } from './LaunchRig'
import { Sky } from './Sky'
import { PRIORITY_CAMERA, smoothstep, USER_EL_MAX, view } from './view'

const TRAIL_CAP = 8192
const GUIDE_CAP = 1024
const BODY_MIN_PX = 4
const MARKER_PX = 5
const POINT_PX = 3
const KEY_ROTATE_RATE = 60 * DEG

/** The scene of the frame: one snapshot per frame, shared by the layers. */
const frame: { data: FieldSceneData | null; centre: [number, number, number] } = { data: null, centre: [0, 0, 0] }

/** Half view height (scene units) at zoom z: a close look to the whole system. */
function halfHeight(d: FieldSceneData, z: number): number {
  const rotating = d.frame === 'rotating'
  const lo = rotating ? 0.02 : 0.05
  const hi = rotating ? 5 : 40
  const f = Math.min(1, Math.max(0, z / ZOOM_MAX))
  return Math.exp(Math.log(lo) + (Math.log(hi) - Math.log(lo)) * f)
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
    </>
  )
}

/** Camera: looks down the frame's z axis (turned by the user's drag), centred on the system or the craft. */
function FieldRig() {
  const cam = useRef<THREE.OrthographicCamera>(null)
  const light = useRef<THREE.DirectionalLight>(null)
  const q = useMemo(() => new THREE.Quaternion(), [])
  const m4 = useMemo(() => new THREE.Matrix4(), [])

  useFrame((state, delta) => {
    const st = useFlight.getState()
    const sess = st.session
    const c = cam.current
    if (!sess?.field || !c) return
    const d = sess.field.scene()
    frame.data = d
    const { width, height } = state.size
    view.z += (st.zoomTarget - view.z) * (1 - Math.exp(-delta * 7))
    if (Math.abs(st.zoomTarget - view.z) < 1e-4) view.z = st.zoomTarget
    view.k = 1
    view.H = halfHeight(d, view.z)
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
    // Centred on the barycentre while the craft is well inside the view; on the craft once it would leave it
    // (Act X: the stars stay in view as long as the craft does).
    const p = d.craft
    const [c0, c1] = d.frame === 'rotating' ? [0.35, 0.75] : [0.7, 0.95]
    const near = smoothstep(c0 * view.H, c1 * view.H, Math.hypot(p[0], p[1], p[2]))
    for (let i = 0; i < 3; i++) {
      frame.centre[i] = p[i]! * near
      view.anchor[i] = frame.centre[i]!
    }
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

/** The bodies (spheres at least a few pixels across) and the labelled points. */
function BodiesLayer() {
  const sess = useFlight((st) => st.session)
  const { bodies, points } = useMemo(() => {
    const d = sess?.field ? sess.field.scene() : null
    return { bodies: d?.bodies ?? [], points: d?.points ?? [] }
  }, [sess])
  const meshes = useRef<(THREE.Mesh | null)[]>([])
  const pts = useRef<(THREE.Group | null)[]>([])
  const sphere = useMemo(() => new THREE.SphereGeometry(1, 40, 20), [])
  const cross = useMemo(() => new THREE.OctahedronGeometry(1, 0), [])
  const mats = useMemo(() => bodies.map((b) => new THREE.MeshLambertMaterial({ color: b.color })), [bodies])
  const ptMat = useMemo(() => new THREE.MeshBasicMaterial({ color: text.muted }), [])
  useEffect(() => () => {
    sphere.dispose()
    cross.dispose()
    ptMat.dispose()
    mats.forEach((m) => m.dispose())
  }, [sphere, cross, ptMat, mats])

  useFrame(() => {
    const d = frame.data
    if (!d || !view.ready) return
    const c = frame.centre
    d.bodies.forEach((b, k) => {
      const m = meshes.current[k]
      if (!m) return
      m.position.set(b.p[0] - c[0], b.p[1] - c[1], b.p[2] - c[2])
      m.scale.setScalar(Math.max(b.radius, BODY_MIN_PX * view.mPerPx))
    })
    d.points.forEach((p, k) => {
      const g = pts.current[k]
      if (!g) return
      g.position.set(p.p[0] - c[0], p.p[1] - c[1], p.p[2] - c[2])
      g.scale.setScalar(POINT_PX * view.mPerPx)
    })
  })

  return (
    <>
      {bodies.map((b, k) => (
        <mesh
          key={b.name}
          ref={(m) => {
            meshes.current[k] = m
          }}
          geometry={sphere}
          material={mats[k]}
        >
          <Html zIndexRange={[4, 0]} style={{ pointerEvents: 'none' }} center={false}>
            <span className="select-none whitespace-nowrap pl-2 font-sans text-[11px] text-muted">{b.name}</span>
          </Html>
        </mesh>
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
  const state = useMemo(() => ({ version: -1, buf: new Float64Array((GUIDE_CAP + 1) * 3), a: new Float64Array(6) }), [])
  useEffect(() => () => {
    zvcGeo.dispose()
    zvcMat.dispose()
    guides.forEach((g) => g.dispose())
    arrow.dispose()
  }, [zvcGeo, zvcMat, guides, arrow])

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
        zvcGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
        zvcGeo.computeBoundingSphere()
        zvc.visible = true
      } else zvc.visible = false
    }
    zvc.position.set(-c[0], -c[1], -c[2])
    guides.forEach((g, k) => {
      const gd = d.guides[k]
      if (!gd) return g.hide()
      const n = Math.min(GUIDE_CAP, gd.points.length / 3)
      for (let i = 0; i < n; i++) for (let j = 0; j < 3; j++) state.buf[3 * i + j] = gd.points[3 * i + j]! - c[j]!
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
      const p = d.craft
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

/** The path flown, the craft marker and (on the fusion levels) the drive: a cheap cone-and-ring glyph with its plume. */
function CraftLayer() {
  const sess = useFlight((st) => st.session)
  const fusion = sess?.spec.kick?.engine.id === 'fusion'
  const trail = useMemo(() => new DynamicLine(TRAIL_CAP, { color: accent.orange, width: 2 }), [])
  const marker = useRef<THREE.Group>(null)
  const plume = useRef<THREE.Mesh>(null)
  const buf = useMemo(() => new Float64Array(TRAIL_CAP * 3), [])
  useEffect(() => () => trail.dispose(), [trail])

  useFrame(() => {
    const d = frame.data
    if (!d || !view.ready || !sess) return
    const c = frame.centre
    const t = d.trail
    const n = Math.min(TRAIL_CAP - 1, t.length / 3)
    const off = t.length / 3 - n
    for (let i = 0; i < n; i++) for (let j = 0; j < 3; j++) buf[3 * i + j] = t[3 * (off + i) + j]! - c[j]!
    for (let j = 0; j < 3; j++) buf[3 * n + j] = d.craft[j]! - c[j]!
    trail.set(buf, n + 1, view.mPerPx, view.widthPx, view.heightPx)
    const g = marker.current
    if (g) {
      g.position.set(d.craft[0] - c[0], d.craft[1] - c[1], d.craft[2] - c[2])
      g.scale.setScalar(MARKER_PX * view.mPerPx)
      // The drive points along the velocity in the frame: the last trail segment.
      if (n >= 2) {
        const dx = d.craft[0] - t[3 * (off + n - 2)]!, dy = d.craft[1] - t[3 * (off + n - 2) + 1]!
        if (dx !== 0 || dy !== 0) g.rotation.set(0, 0, Math.atan2(dy, dx) - Math.PI / 2)
      }
    }
    const p = plume.current
    if (p) p.visible = sess.sim.isBurning('kick')
  })

  return (
    <>
      <primitive object={trail.line} />
      <group ref={marker}>
        {fusion ? (
          <>
            {/* Fusion drive (fiction): a cone for the ship, a ring for the magnetic nozzle, a plume when lit. */}
            <mesh>
              <coneGeometry args={[0.7, 2.2, 12]} />
              <meshBasicMaterial color={accent.orange} />
            </mesh>
            <mesh position={[0, -1.2, 0]} rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[0.8, 0.18, 6, 16]} />
              <meshBasicMaterial color={accent.blue} />
            </mesh>
            <mesh ref={plume} position={[0, -2.6, 0]} visible={false}>
              <coneGeometry args={[0.55, 2.4, 10, 1, true]} />
              <meshBasicMaterial color="#A855F7" transparent opacity={0.6} />
            </mesh>
          </>
        ) : (
          <mesh>
            <sphereGeometry args={[1, 16, 8]} />
            <meshBasicMaterial color={accent.orange} />
          </mesh>
        )}
      </group>
    </>
  )
}
