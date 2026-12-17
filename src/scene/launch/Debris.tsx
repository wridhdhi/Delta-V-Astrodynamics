import { useRef, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { toDisplay } from '@/game/flightMath'
import { debrisAttitude, type DebrisKind } from '@/sim/simulation'
import { normalize3, quatRotate, sub3, vec3, type Quat, type Vec3 } from '@/sim/vec3'
import { useFlight } from '@/store/flight'
import { clayMaterial } from '../materials'
import { bellGeometry, DIM, geo, noseGeometry } from '../rocketGeometry'
import { debrisMaterial, kickMotorGeometry, retroPackGeometry, S1_ENGINE_XZ } from './rocketParts'
import { behindPlanet, view } from './view'

/** Debris hides this long after separation (it is far away by then). */
const MAX_AGE = 900
/**
 * Magnified views: the pieces are drawn much larger than they are, so their
 * true separation (metres) would leave them overlapping the rocket. They are
 * eased apart by this many model units along their separation velocity.
 */
const VISUAL_DRIFT = 4

const t = (g: THREE.BufferGeometry, x: number, y: number, z: number) => g.translate(x, y, z)

/** Half-ogive (one fairing shell, the +x half), base radius r at y = 0. */
function halfNose(r: number, h: number) {
  const pts: THREE.Vector2[] = [new THREE.Vector2(0.0001, 0)]
  for (let i = 0; i <= 16; i++) {
    const f = i / 16
    pts.push(new THREE.Vector2(Math.max(r * Math.pow(1 - f, 0.7) * (1 + 0.7 * f), 0.0001), f * h))
  }
  return new THREE.LatheGeometry(pts, 16, 0, Math.PI)
}

/** Each piece is one merged clay mesh, centred on its own middle (it tumbles about it). */
const pieceGeometry: Record<DebrisKind | 'retro', () => THREE.BufferGeometry> = {
  booster: () =>
    geo('deb-booster', () => {
      const b = DIM.booster
      const cy = b.noseTop / 2
      return mergeGeometries([
        t(new THREE.CylinderGeometry(b.r, b.r, b.y1 - b.y0, 20), 0, (b.y0 + b.y1) / 2 - cy, 0),
        t(noseGeometry(b.r, b.noseTop - b.y1), 0, b.y1 - cy, 0),
        t(bellGeometry(0.22, 0.12, 0.06), 0, -cy, 0),
      ])!
    }),
  s1: () =>
    geo('deb-s1', () => {
      const cy = DIM.inter.y1 / 2
      return mergeGeometries([
        t(new THREE.CylinderGeometry(DIM.s1.r, DIM.s1.r, DIM.s1.y1 - DIM.s1.y0, 24), 0, (DIM.s1.y0 + DIM.s1.y1) / 2 - cy, 0),
        t(new THREE.CylinderGeometry(DIM.inter.r1, DIM.inter.r0, DIM.inter.y1 - DIM.inter.y0, 24, 1, true), 0, (DIM.inter.y0 + DIM.inter.y1) / 2 - cy, 0),
        ...S1_ENGINE_XZ.map(([x, z]) => t(bellGeometry(0.22, 0.1, 0.045), x, -cy, z)),
      ])!
    }),
  s2: () =>
    geo('deb-s2', () => {
      const y0 = DIM.s2.bellY0, y1 = DIM.adapter.y1
      const cy = (y0 + y1) / 2
      return mergeGeometries([
        t(new THREE.CylinderGeometry(DIM.s2.r, DIM.s2.r, DIM.s2.y1 - DIM.s2.y0, 24), 0, (DIM.s2.y0 + DIM.s2.y1) / 2 - cy, 0),
        t(bellGeometry(0.26, 0.17, 0.06), 0, y0 - cy, 0),
        t(new THREE.CylinderGeometry(DIM.adapter.r1, DIM.adapter.r0, DIM.adapter.y1 - DIM.adapter.y0, 16), 0, (DIM.adapter.y0 + DIM.adapter.y1) / 2 - cy, 0),
      ])!
    }),
  kick: () => geo('deb-kick', () => kickMotorGeometry((DIM.kick.y0 + DIM.kick.y1) / 2)),
  retro: () => geo('deb-retro', () => retroPackGeometry((DIM.kick.y0 + DIM.kick.y1) / 2)),
  fairing: () =>
    geo('deb-fairing', () => {
      const h = DIM.nose.y1 - DIM.nose.y0
      return t(halfNose(DIM.nose.r, h), 0, -h / 2, 0)
    }),
  payload: () =>
    geo('deb-payload', () => {
      const s = DIM.sat
      return mergeGeometries([
        new THREE.BoxGeometry(s.w, s.h, s.w),
        ...[-1, 1].map((side) => t(new THREE.BoxGeometry(s.panelW, s.panelH, 0.015), side * (s.w / 2 + s.panelW / 2 + 0.015), 0, 0)),
      ])!
    }),
}

/** Centre of a piece in the stack's model frame at separation (units). */
function pieceCentre(kind: DebrisKind, slot: number): Vec3 {
  switch (kind) {
    case 'booster':
      return [Math.cos(slot) * DIM.booster.x, DIM.booster.noseTop / 2, Math.sin(slot) * DIM.booster.x]
    case 's1':
      return [0, DIM.inter.y1 / 2, 0]
    case 's2':
      return [0, (DIM.s2.bellY0 + DIM.adapter.y1) / 2, 0]
    case 'kick':
      return [0, (DIM.kick.y0 + DIM.kick.y1) / 2, 0]
    case 'fairing':
      return [0, (DIM.nose.y0 + DIM.nose.y1) / 2, 0]
    case 'payload':
      return [0, DIM.sat.y0 + DIM.sat.h / 2, 0]
  }
}

/** Separated parts and wreckage: their own trajectories and tumble, from the sim. */
export function DebrisField() {
  const [items, setItems] = useState<{ id: number; kind: DebrisKind; slot: number }[]>([])
  const session = useFlight((s) => s.session)
  const seen = useRef<{ session: unknown; count: number }>({ session: null, count: 0 })

  useFrame(() => {
    const sess = useFlight.getState().session
    if (!sess) return
    const list = sess.sim.state.debris
    if (seen.current.session !== sess || seen.current.count !== list.length) {
      seen.current = { session: sess, count: list.length }
      setItems(list.map((d) => ({ id: d.id, kind: d.kind, slot: d.slot })))
    }
  })

  return (
    <>
      {items.map((it) => (
        <DebrisPiece key={`${session?.id ?? 0}-${it.id}`} id={it.id} kind={it.kind} slot={it.slot} />
      ))}
    </>
  )
}

const qFlip = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI)

function DebrisPiece({ id, kind, slot }: { id: number; kind: DebrisKind; slot: number }) {
  const mesh = useRef<THREE.Mesh>(null)
  const memo = useRef<{ drift: Vec3; offset: Vec3 } | null>(null)
  const tmp = useRef({ d: vec3(), q: [1, 0, 0, 0] as Quat })

  useFrame(() => {
    const m = mesh.current
    const sess = useFlight.getState().session
    if (!m || !sess || !view.ready) return
    const s = sess.sim.state
    const deb = s.debris.find((x) => x.id === id)
    const age = deb ? s.t - deb.t0 : Infinity
    if (!deb || deb.landed || age > MAX_AGE) {
      m.visible = false
      return
    }
    // Where the piece sat in the stack, and which way it left (first frame seen).
    if (!memo.current) {
      const offset = quatRotate(deb.q0, pieceCentre(kind, slot))
      const rel = sub3(deb.v, s.v)
      const drift = normalize3(rel, vec3(), [-view.axis[0], -view.axis[1], -view.axis[2]])
      memo.current = { drift, offset }
    }
    const { drift, offset } = memo.current
    const sd = view.sDisp
    const ease = VISUAL_DRIFT * (1 - Math.exp(-age / 2.5)) * (1 - 1 / view.magnify)
    const d = toDisplay(deb.r, view.k, tmp.current.d)
    for (let i = 0; i < 3; i++) d[i] = d[i]! + sd * (offset[i]! + drift[i]! * ease)
    if (behindPlanet(d)) {
      m.visible = false
      return
    }
    m.visible = true
    m.position.set(d[0] - view.anchor[0], d[1] - view.anchor[1], d[2] - view.anchor[2])
    const q = debrisAttitude(deb, s.t, tmp.current.q)
    m.quaternion.set(q[1], q[2], q[3], q[0])
    if (kind === 'fairing' && slot < 0) m.quaternion.multiply(qFlip)
    m.scale.setScalar(sd)
  })

  const material = kind === 'payload' ? clayMaterial : debrisMaterial
  return (
    <mesh ref={mesh} geometry={kind === 'kick' && useFlight.getState().session?.sim.hasRetro ? pieceGeometry.retro() : pieceGeometry[kind]()} material={material} visible={false} />
  )
}
