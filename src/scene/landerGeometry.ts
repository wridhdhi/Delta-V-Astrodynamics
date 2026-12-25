/**
 * Act VII: cheap lander geometry shared by the Launch view (LanderScene) and
 * the Design view (LanderModel). Metres, feet at the origin, axis +y.
 */
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { LanderKind } from '@/sim/lander'
import { accent } from '@/styles/tokens'

export const LANDER_MAT = {
  gold: new THREE.MeshLambertMaterial({ color: '#D9A441' }),
  light: new THREE.MeshLambertMaterial({ color: '#E5E7EB' }),
  dark: new THREE.MeshLambertMaterial({ color: '#4B5563' }),
  shield: new THREE.MeshLambertMaterial({ color: '#7C4A2D' }),
  canopy: new THREE.MeshLambertMaterial({ color: '#F97316', side: THREE.DoubleSide }),
  plume: new THREE.MeshBasicMaterial({ color: accent.orange, transparent: true, opacity: 0.8 }),
}

export interface CraftGeometry {
  /** Model height without the canopy, m (feet at y = 0, the axis +y). */
  height: number
  descent: THREE.BufferGeometry
  legs: THREE.BufferGeometry
  upper: THREE.BufferGeometry
  shield: THREE.BufferGeometry | null
  backshell: THREE.BufferGeometry | null
  /** Ascent stage alone (7.4): drawn from its own base. */
  ascentBase: number
}

/** Cheap geometry for each craft (metres, feet at the origin). */
export function craftGeometry(kind: LanderKind): CraftGeometry {
  const leg = (x: number, z: number, top: number, spread: number) => {
    const len = Math.hypot(spread, top)
    const g = new THREE.CylinderGeometry(0.06, 0.06, len, 5)
    g.rotateZ(-Math.atan2(spread, top))
    g.translate(spread / 2, top / 2, 0)
    g.rotateY(Math.atan2(-z, x))
    const pad = new THREE.CylinderGeometry(0.3, 0.3, 0.06, 8)
    pad.translate(spread, 0.03, 0)
    pad.rotateY(Math.atan2(-z, x))
    return [g, pad]
  }
  if (kind === 'heron') {
    const descent = new THREE.CylinderGeometry(2.1, 2.1, 1.7, 8)
    descent.translate(0, 1.75, 0)
    const bell = new THREE.CylinderGeometry(0.35, 0.65, 0.6, 12)
    bell.translate(0, 0.6, 0)
    const legs = mergeGeometries([0, 1, 2, 3].flatMap((i) => leg(Math.cos((i * Math.PI) / 2 + Math.PI / 4), Math.sin((i * Math.PI) / 2 + Math.PI / 4), 1.9, 3.4)))
    const cabin = new THREE.CylinderGeometry(1.3, 1.5, 2.2, 10)
    cabin.translate(0, 3.7, 0)
    return { height: 4.8, descent: mergeGeometries([descent, bell]), legs, upper: cabin, shield: null, backshell: null, ascentBase: 2.6 }
  }
  if (kind === 'kite') {
    const body = new THREE.BoxGeometry(1.5, 0.7, 1.5)
    body.translate(0, 0.85, 0)
    const legs = mergeGeometries([0, 1, 2].flatMap((i) => leg(Math.cos((i * 2 * Math.PI) / 3), Math.sin((i * 2 * Math.PI) / 3), 0.6, 1.2)))
    const deck = new THREE.CylinderGeometry(0.5, 0.5, 0.15, 10)
    deck.translate(0, 1.3, 0)
    const shield = new THREE.ConeGeometry(1.5, 0.55, 24)
    shield.rotateX(Math.PI)
    shield.translate(0, 0.2, 0)
    const back = new THREE.CylinderGeometry(0.55, 1.5, 1.5, 24, 1, true)
    back.translate(0, 1.25, 0)
    return { height: 2.4, descent: body, legs, upper: deck, shield, backshell: back, ascentBase: 0 }
  }
  const probe = new THREE.CylinderGeometry(0.65, 0.65, 0.5, 16)
  probe.translate(0, 0.45, 0)
  const legs = new THREE.CylinderGeometry(0.4, 0.5, 0.2, 10)
  legs.translate(0, 0.1, 0)
  const top = new THREE.SphereGeometry(0.3, 10, 6)
  top.translate(0, 0.75, 0)
  const shield = new THREE.ConeGeometry(1.35, 0.4, 24)
  shield.rotateX(Math.PI)
  shield.translate(0, 0.1, 0)
  const back = new THREE.CylinderGeometry(0.45, 1.35, 0.8, 24, 1, true)
  back.translate(0, 0.7, 0)
  return { height: 1.3, descent: probe, legs, upper: top, shield, backshell: back, ascentBase: 0 }
}

