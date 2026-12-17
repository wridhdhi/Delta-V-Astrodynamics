import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { directionToDisplay, toDisplay, withEarthRotation } from '@/game/flightMath'
import { R_EARTH } from '@/sim/constants'
import { cross3, normalize3, vec3, type Vec3 } from '@/sim/vec3'
import { useFlight } from '@/store/flight'
import { text } from '@/styles/tokens'
import { geo } from '../rocketGeometry'
import { DynamicLine } from './DynamicLine'
import { flameMaterial } from './rocketParts'
import { RocketModel } from './RocketModel'
import { localGridStrength, ringRadius, smoothstep, view } from './view'

/** Shadows fade out between these true altitudes, m. */
const SHADOW_FADE = [120, 1500] as const
const SHADOW_OPACITY = 0.2
/** Sun elevation for the shadows, rad (from the screen's upper left, in front, like the key light). */
const SUN_ELEVATION = (52 * Math.PI) / 180
const TRACK_CAP = 4096
/** Heading arrow: starts at the ring edge, this long on screen, px. */
const HEADING_PX = 90

function makeShadowMaterial() {
  return new THREE.MeshBasicMaterial({
    color: '#1F2430',
    transparent: true,
    opacity: SHADOW_OPACITY,
    // Depth tested: the rocket standing on its shadow hides the part behind it.
    depthWrite: false,
    // Each pixel darkens once, however many parts overlap.
    stencilWrite: true,
    stencilRef: 1,
    stencilFunc: THREE.NotEqualStencilFunc,
    stencilZPass: THREE.ReplaceStencilOp,
  })
}
const shadowMaterial = makeShadowMaterial()
const towerShadowMaterial = makeShadowMaterial()
const hiddenMaterial = new THREE.MeshBasicMaterial({ visible: false })

/** Projection onto the plane n·x = n·p0 along the direction L (toward the light). Row-major. */
function shadowMatrix(n: Readonly<Vec3>, p0: Readonly<Vec3>, L: Readonly<Vec3>, out: THREE.Matrix4) {
  const ln = n[0] * L[0] + n[1] * L[1] + n[2] * L[2]
  const d = n[0] * p0[0] + n[1] * p0[1] + n[2] * p0[2]
  const a = (i: number, j: number) => (i === j ? 1 : 0) - (L[i]! * n[j]!) / ln
  return out.set(
    a(0, 0), a(0, 1), a(0, 2), (L[0] * d) / ln,
    a(1, 0), a(1, 1), a(1, 2), (L[1] * d) / ln,
    a(2, 0), a(2, 1), a(2, 2), (L[2] * d) / ln,
    0, 0, 0, 1,
  )
}

const mS = new THREE.Matrix4()
const mObj = new THREE.Matrix4()
const vP = new THREE.Vector3()
const vS = new THREE.Vector3()
const qO = new THREE.Quaternion()
const bx = new THREE.Vector3()
const by = new THREE.Vector3()
const bz = new THREE.Vector3()

/**
 * What ties the rocket to the ground close in (overlay pass): its shadow and
 * the tower's on the ground, the ground track from the pad, a drop line to
 * the point below it, and an arrow along its motion over the ground.
 */
export function GroundCues() {
  const rocketShadow = useRef<THREE.Group>(null)
  const towerShadow = useRef<THREE.Mesh>(null)
  const lines = useMemo(
    () => ({
      track: new DynamicLine(TRACK_CAP, { color: text.ink, width: 1.25, opacity: 0.4, dash: [2, 4] }),
      drop: new DynamicLine(2, { color: text.ink, width: 1, opacity: 0.35, dash: [3, 3] }),
      heading: new DynamicLine(5, { color: text.ink, width: 1.5, opacity: 0.6 }),
    }),
    [],
  )
  useEffect(
    () => () => {
      lines.track.dispose()
      lines.drop.dispose()
      lines.heading.dispose()
    },
    [lines],
  )
  const buf = useMemo(
    () => ({
      w: new Float64Array(TRACK_CAP * 3),
      p: vec3(),
      n: vec3(),
      g: vec3(),
      L: vec3(),
      d: vec3(),
      vr: vec3(),
      up: vec3(),
      east: vec3(),
      north: vec3(),
    }),
    [],
  )
  // The stencil is shared by both passes: clear it just before the shadows draw.
  const stencilClear = useMemo(() => {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0], 3))
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, depthTest: false }))
    m.frustumCulled = false
    m.renderOrder = -100
    m.onBeforeRender = (renderer) => renderer.clearStencil()
    return m
  }, [])

  useFrame(() => {
    const sess = useFlight.getState().session
    const rs = rocketShadow.current
    const ts = towerShadow.current
    const hideAll = () => {
      if (rs) rs.visible = false
      if (ts) ts.visible = false
      lines.track.hide()
      lines.drop.hide()
      lines.heading.hide()
    }
    if (!sess || !view.ready || !rs || !ts) return hideAll()
    const strength = localGridStrength(view.z)
    if (strength <= 0) return hideAll()
    const sim = sess.sim
    const s = sim.state
    const [ax, ay, az] = view.anchor
    const { p, n, g, L } = buf

    // Sun: from the screen's upper left and in front, at a fixed elevation over the local ground.
    normalize3(view.nozzle, n)
    for (let i = 0; i < 3; i++) L[i] = -0.6 * view.right[i]! + 1.2 * view.back[i]!
    const ln = L[0] * n[0] + L[1] * n[1] + L[2] * n[2]
    for (let i = 0; i < 3; i++) L[i] = L[i]! - ln * n[i]!
    normalize3(L, L)
    for (let i = 0; i < 3; i++) L[i] = Math.cos(SUN_ELEVATION) * L[i]! + Math.sin(SUN_ELEVATION) * n[i]!

    // Rocket shadow: the model flattened onto the ground below it along the sun.
    const alt = Math.max(0, sim.altitude)
    const fade = strength * (1 - smoothstep(SHADOW_FADE[0], SHADOW_FADE[1], alt))
    rs.visible = fade > 0.01 && !s.crashed
    if (rs.visible) {
      for (let i = 0; i < 3; i++) g[i] = n[i]! * R_EARTH - view.anchor[i]!
      shadowMatrix(n, g, L, mS)
      vP.set(view.nozzle[0] - ax, view.nozzle[1] - ay, view.nozzle[2] - az)
      const q = view.rocketQuat
      qO.set(q[1], q[2], q[3], q[0])
      vS.setScalar(view.sDisp)
      mObj.compose(vP, qO, vS)
      rs.matrix.multiplyMatrices(mS, mObj)
      rs.matrixWorldNeedsUpdate = true
      // The model is a copy of the flying one: every part casts, flames do not.
      rs.traverse((o) => {
        const m = o as THREE.Mesh
        if (!m.isMesh) return
        if (m.material === flameMaterial || m.material === hiddenMaterial) m.material = hiddenMaterial
        else if (m.material !== shadowMaterial) m.material = shadowMaterial
      })
    }
    shadowMaterial.opacity = SHADOW_OPACITY * fade
    towerShadowMaterial.opacity = SHADOW_OPACITY * strength

    // Tower shadow (the pad turns with the Earth).
    sess.padPosition(p)
    sim.localFrame(p, buf.up, buf.east, buf.north)
    toDisplay(p, view.k, p)
    for (let i = 0; i < 3; i++) g[i] = p[i]! - view.anchor[i]!
    const zDir = cross3(buf.east, buf.up)
    bx.set(buf.east[0], buf.east[1], buf.east[2])
    by.set(buf.up[0], buf.up[1], buf.up[2])
    bz.set(zDir[0], zDir[1], zDir[2])
    qO.setFromRotationMatrix(mObj.makeBasis(bx, by, bz))
    vP.set(g[0]!, g[1]!, g[2]!)
    vS.setScalar(view.sDisp)
    mObj.compose(vP, qO, vS)
    shadowMatrix(buf.up, g, L, mS)
    ts.matrix.multiplyMatrices(mS, mObj)
    ts.matrixWorldNeedsUpdate = true
    ts.visible = true

    const { mPerPx, widthPx, heightPx } = view
    const flying = !s.landed && !s.crashed
    for (const l of [lines.track, lines.drop, lines.heading]) l.material.opacity = (l === lines.heading ? 0.6 : 0.4) * strength

    // Ground track: the flown path brought down to the ground, from the pad to below the rocket.
    const path = sess.path
    const w = buf.w
    const nPts = Math.min(path.count, TRACK_CAP - 1)
    const first = path.count - nPts
    for (let i = 0; i < nPts; i++) {
      const j = first + i
      p[0] = path.points[3 * j]!
      p[1] = path.points[3 * j + 1]!
      p[2] = path.points[3 * j + 2]!
      withEarthRotation(p, sim.env.rotationRate, s.t - path.times[j]!, p)
      const k = R_EARTH / Math.hypot(p[0], p[1], p[2])
      w[3 * i] = p[0] * k - ax
      w[3 * i + 1] = p[1] * k - ay
      w[3 * i + 2] = p[2] * k - az
    }
    let count = nPts
    const gx = n[0] * R_EARTH - ax, gy = n[1] * R_EARTH - ay, gz = n[2] * R_EARTH - az
    if (flying && count > 0) {
      w[3 * count] = gx
      w[3 * count + 1] = gy
      w[3 * count + 2] = gz
      count++
    }
    if (flying) lines.track.set(w, count, mPerPx, widthPx, heightPx)
    else lines.track.hide()

    // Drop line: from station 0 straight down to the ground.
    if (flying && alt > 5) {
      w[0] = view.nozzle[0] - ax
      w[1] = view.nozzle[1] - ay
      w[2] = view.nozzle[2] - az
      w[3] = gx
      w[4] = gy
      w[5] = gz
      lines.drop.set(w, 2, mPerPx, widthPx, heightPx)
    } else {
      lines.drop.hide()
    }

    // Heading: an arrow along the motion through the air (the air turns with the Earth).
    const om = sim.env.rotationRate
    const vr = buf.vr
    vr[0] = s.v[0] + om * s.r[1]
    vr[1] = s.v[1] - om * s.r[0]
    vr[2] = s.v[2]
    const speed = Math.hypot(vr[0], vr[1], vr[2])
    if (flying && speed > 3) {
      normalize3(vr, vr)
      directionToDisplay(s.r, vr, view.k, buf.d)
      const d = buf.d
      const ringR = ringRadius()
      const a0 = ringR * 1.05
      const a1 = a0 + HEADING_PX * mPerPx
      const c = view.centre
      const tip: Vec3 = [c[0] + d[0] * a1 - ax, c[1] + d[1] * a1 - ay, c[2] + d[2] * a1 - az]
      // Chevron wings in the screen plane.
      const side = normalize3(cross3(d, view.back), vec3(), view.right)
      const hw = 7 * mPerPx
      const wing = (sgn: number, i: number) => {
        for (let j = 0; j < 3; j++) w[3 * i + j] = tip[j]! - d[j]! * hw * 1.4 + side[j]! * hw * sgn
      }
      for (let j = 0; j < 3; j++) w[j] = c[j]! + d[j]! * a0 - view.anchor[j]!
      w.set(tip, 3)
      wing(1, 2)
      w.set(tip, 9)
      wing(-1, 4)
      lines.heading.set(w, 5, mPerPx, widthPx, heightPx)
    } else {
      lines.heading.hide()
    }
  })

  return (
    <>
      <primitive object={stencilClear} />
      <group ref={rocketShadow} matrixAutoUpdate={false} renderOrder={-2}>
        <RocketModel />
      </group>
      <mesh
        ref={towerShadow}
        matrixAutoUpdate={false}
        material={towerShadowMaterial}
        renderOrder={-2}
        geometry={geo('pad-tower-shadow', () => new THREE.BoxGeometry(0.14, 5, 0.14).translate(-1.15, 2.5, 0))}
      />
      <primitive object={lines.track.line} />
      <primitive object={lines.drop.line} />
      <primitive object={lines.heading.line} />
    </>
  )
}
