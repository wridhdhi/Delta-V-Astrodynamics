import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { SimState } from '@/sim/simulation'
import { accent, neutral, text } from '@/styles/tokens'
import { bellGeometry, DIM, geo, noseGeometry } from '../rocketGeometry'

/**
 * Low-draw-call rocket parts for the Launch view (and its debris).
 * Model frame as in the Design view: y up the rocket axis, y = 0 at the S1
 * engine exit plane, 1 unit = 100 mockup px.
 */

/** Booster positions around the core, by count. */
export function boosterAngles(n: number): number[] {
  if (n === 4) return [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2]
  if (n === 2) return [0, Math.PI]
  // 10.1: six heavy boosters, 60° apart.
  if (n === 6) return Array.from({ length: 6 }, (_, i) => (i * Math.PI) / 3)
  return []
}

/** 10.1: heavy boosters (2.6 m against 1.3 m): wider, set a little further out. */
export const HEAVY_BOOSTER_SCALE = { r: 1.35, dx: 0.06 }
const boosterR = (heavy: boolean) => DIM.booster.r * (heavy ? HEAVY_BOOSTER_SCALE.r : 1)
export const boosterX = (heavy = false) => DIM.booster.x + (heavy ? HEAVY_BOOSTER_SCALE.dx : 0)

export const S1_ENGINE_XZ: [number, number][] = [
  [0, 0],
  ...Array.from({ length: 8 }, (_, i): [number, number] => {
    const a = (i / 8) * Math.PI * 2
    return [Math.cos(a) * 0.25, Math.sin(a) * 0.25]
  }),
]

const translated = (g: THREE.BufferGeometry, x: number, y: number, z: number) => g.translate(x, y, z)

/** A height-1 cylinder standing on y = 0 (scale y to fill). */
export const fuelColumn = (r: number) =>
  geo(`fuelcol-${r}`, () => translated(new THREE.CylinderGeometry(r, r, 1, 24), 0, 0.5, 0))

/** A height-1 cylinder centred on y = 0 (placed at the liquid centroid, tilts about it). */
export const fuelColumnCentred = (r: number) => geo(`fuelcol-c-${r}`, () => new THREE.CylinderGeometry(r, r, 1, 24))

export const geoms = {
  s1Shell: () => geo('fl-s1-shell', () => translated(new THREE.CylinderGeometry(DIM.s1.r, DIM.s1.r, DIM.s1.y1 - DIM.s1.y0, 32), 0, (DIM.s1.y0 + DIM.s1.y1) / 2, 0)),
  s1Engines: () =>
    geo('fl-s1-engines', () =>
      mergeGeometries(S1_ENGINE_XZ.map(([x, z]) => translated(bellGeometry(0.22, 0.1, 0.045), x, 0, z)))!,
    ),
  inter: () => geo('fl-inter', () => translated(new THREE.CylinderGeometry(DIM.inter.r1, DIM.inter.r0, DIM.inter.y1 - DIM.inter.y0, 32, 1, true), 0, (DIM.inter.y0 + DIM.inter.y1) / 2, 0)),
  s2Shell: () => geo('fl-s2-shell', () => translated(new THREE.CylinderGeometry(DIM.s2.r, DIM.s2.r, DIM.s2.y1 - DIM.s2.y0, 32), 0, (DIM.s2.y0 + DIM.s2.y1) / 2, 0)),
  s2Bell: () => geo('fl-s2-bell', () => translated(bellGeometry(0.26, 0.17, 0.06), 0, DIM.s2.bellY0, 0)),
  adapter: () => geo('fl-adapter', () => translated(new THREE.CylinderGeometry(DIM.adapter.r1, DIM.adapter.r0, DIM.adapter.y1 - DIM.adapter.y0, 24), 0, (DIM.adapter.y0 + DIM.adapter.y1) / 2, 0)),
  satBody: () =>
    geo('fl-sat-body', () => {
      const s = DIM.sat
      const cy = s.y0 + s.h / 2
      return mergeGeometries([
        translated(new THREE.BoxGeometry(s.w, s.h, s.w), 0, cy, 0),
        translated(new THREE.CylinderGeometry(0.09, 0.03, 0.04, 16), 0, cy + s.h / 2 + 0.03, 0),
      ])!
    }),
  satPanels: () =>
    geo('fl-sat-panels', () => {
      const s = DIM.sat
      const cy = s.y0 + s.h / 2
      return mergeGeometries(
        [-1, 1].map((side) => translated(new THREE.BoxGeometry(s.panelW, s.panelH, 0.015), side * (s.w / 2 + s.panelW / 2 + 0.015), cy, 0)),
      )!
    }),
  kick: () => geo('fl-kick', () => kickMotorGeometry(0)),
  nose: () => geo('fl-nose', () => translated(noseGeometry(DIM.nose.r, DIM.nose.y1 - DIM.nose.y0), 0, DIM.nose.y0, 0)),
  /** `grow` widens each booster about its own axis (for the outline hull). */
  boosterShells: (n: number, grow = 1, heavy = false) =>
    geo(`fl-b-shells-${n}-${grow}${heavy ? '-h' : ''}`, () => {
      const b = DIM.booster
      const r = boosterR(heavy) * grow
      const bx = boosterX(heavy)
      return mergeGeometries(
        boosterAngles(n).flatMap((a) => {
          const x = Math.cos(a) * bx, z = Math.sin(a) * bx
          return [
            translated(new THREE.CylinderGeometry(r, r, b.y1 - b.y0, 24), x, (b.y0 + b.y1) / 2, z),
            translated(noseGeometry(r, b.noseTop - b.y1), x, b.y1, z),
          ]
        }),
      )!
    }),
  boosterFuel: (n: number, heavy = false) =>
    geo(`fl-b-fuel-${n}${heavy ? '-h' : ''}`, () => {
      const b = DIM.booster
      const fr = b.fuelR * (heavy ? HEAVY_BOOSTER_SCALE.r : 1)
      const bx = boosterX(heavy)
      return mergeGeometries(
        boosterAngles(n).map((a) => translated(new THREE.CylinderGeometry(fr, fr, 1, 16), Math.cos(a) * bx, 0.5, Math.sin(a) * bx)),
      )!
    }),
  boosterBells: (n: number, heavy = false) =>
    geo(`fl-b-bells-${n}${heavy ? '-h' : ''}`, () =>
      mergeGeometries(boosterAngles(n).map((a) => translated(bellGeometry(0.22, 0.12, 0.06), Math.cos(a) * boosterX(heavy), 0, Math.sin(a) * boosterX(heavy))))!,
    ),
  /**
   * 8.3: Kite-7's drag sail, a thin square on four booms just above the
   * satellite. Drawn smaller than to scale (a 3.2 m square on a small bus):
   * the inset frames the stack's extent, and a wider sail would spill out.
   */
  sail: () =>
    geo('fl-sail', () => {
      const s = DIM.sat
      const top = s.y0 + s.h + 0.03
      const boom = (a: number) => translated(new THREE.BoxGeometry(0.4, 0.008, 0.008).rotateY(a), 0, top, 0)
      return mergeGeometries([translated(new THREE.BoxGeometry(0.3, 0.004, 0.3).rotateY(Math.PI / 4), 0, top + 0.004, 0), boom(0), boom(Math.PI / 2)])!
    }),
  /** Open cone: base (r = 1) at y = 0, tip at y = −1. */
  flame: () => geo('fl-flame', () => translated(new THREE.ConeGeometry(1, 1, 20, 1, true).rotateX(Math.PI), 0, -0.5, 0)),
}

/**
 * Kick motor: bell, near-spherical case and the payload fitting, as one
 * mesh in the model frame, moved down by `cy` (0: in place on the stack).
 */
export function kickMotorGeometry(cy: number): THREE.BufferGeometry {
  const k = DIM.kick
  const caseH = k.caseY1 - k.caseY0
  const body = new THREE.SphereGeometry(k.r, 24, 16).scale(1, caseH / (2 * k.r), 1)
  return mergeGeometries([
    translated(bellGeometry(k.caseY0 - k.y0 + 0.01, 0.034, 0.014), 0, k.y0 - cy, 0),
    translated(body, 0, (k.caseY0 + k.caseY1) / 2 - cy, 0),
    translated(new THREE.CylinderGeometry(0.11, 0.045, k.y1 - k.caseY1 + 0.01, 20), 0, (k.caseY1 + k.y1) / 2 - cy, 0),
  ])!
}

/**
 * Act IV retro pack: three small solid motors round the axis on a ring that
 * clamps to the heat shield, in the kick motor's place (same span, y0 to y1),
 * moved down by `cy`.
 */
export function retroPackGeometry(cy: number): THREE.BufferGeometry {
  const k = DIM.kick
  const parts: THREE.BufferGeometry[] = []
  const caseH = k.caseY1 - k.caseY0
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + Math.PI / 6
    const x = Math.cos(a) * 0.075, z = Math.sin(a) * 0.075
    parts.push(translated(new THREE.SphereGeometry(0.042, 16, 10).scale(1, caseH / 0.084, 1), x, (k.caseY0 + k.caseY1) / 2 - cy, z))
    parts.push(translated(bellGeometry(k.caseY0 - k.y0 + 0.01, 0.024, 0.01), x, k.y0 - cy, z))
  }
  // The clamp ring and struts up to the shield.
  parts.push(translated(new THREE.CylinderGeometry(CAPSULE_R * 0.75, 0.11, k.y1 - k.caseY1 + 0.01, 24, 1, true), 0, (k.caseY1 + k.y1) / 2 - cy, 0))
  return mergeGeometries(parts)!
}

/** Capsule (Act IV), model units: shield radius (3.9 m across) and height (about 3.3 m, apex included). */
export const CAPSULE_R = 0.186
export const CAPSULE_H = 0.31

/** The capsule's shell: a shallow convex shield at y = 0, a 32° cone to a small apex and its tunnel. */
export function capsuleGeometry(): THREE.BufferGeometry {
  const r = CAPSULE_R
  const pts = [
    new THREE.Vector2(0.0001, -0.018),
    new THREE.Vector2(r * 0.6, -0.012),
    new THREE.Vector2(r * 0.97, -0.002),
    new THREE.Vector2(r, 0.006),
    new THREE.Vector2(r * 0.98, 0.016),
    new THREE.Vector2(r * 0.36, CAPSULE_H * 0.82),
    new THREE.Vector2(r * 0.3, CAPSULE_H * 0.86),
    new THREE.Vector2(r * 0.22, CAPSULE_H * 0.86),
    new THREE.Vector2(r * 0.22, CAPSULE_H),
    new THREE.Vector2(0.0001, CAPSULE_H),
  ]
  return new THREE.LatheGeometry(pts, 40)
}

/** The plasma sheath in front of the shield: a cap below y = 0, opened downward. */
export function plasmaGeometry(): THREE.BufferGeometry {
  return new THREE.SphereGeometry(CAPSULE_R * 1.25, 32, 10, 0, Math.PI * 2, Math.PI * 0.62, Math.PI * 0.38).translate(0, CAPSULE_R * 0.92, 0)
}

/** Metres per model unit (the 50 m rocket is DIM.height tall). */
const S_UNIT_M = 50 / DIM.height

/** Canopies, model units: drogues 7 m and mains 25 m across, on risers of about 2 and 1.6 diameters. */
export const CANOPY = {
  drogue: { count: 2, r: 3.5 / S_UNIT_M, riser: 14 / S_UNIT_M, splay: 0.22 },
  mains: { count: 3, r: 12.5 / S_UNIT_M, riser: 40 / S_UNIT_M, splay: 0.3 },
} as const

/** Canopy domes of one kind, the apex of the capsule at y = 0, risers up +y; unit inflation. */
export function canopyGeometry(id: keyof typeof CANOPY): THREE.BufferGeometry {
  const c = CANOPY[id]
  const parts: THREE.BufferGeometry[] = []
  for (let i = 0; i < c.count; i++) {
    const a = (i / c.count) * Math.PI * 2
    const tilt = c.count > 1 ? c.splay : 0
    const dome = new THREE.SphereGeometry(c.r, 28, 8, 0, Math.PI * 2, 0, Math.PI * 0.42)
      .translate(0, c.riser - c.r * Math.cos(Math.PI * 0.42), 0)
      .rotateZ(tilt * Math.cos(a))
      .rotateX(tilt * Math.sin(a))
    parts.push(dome)
  }
  return mergeGeometries(parts)!
}

/** Suspension lines of one kind: from the apex (y = 0) to points round each canopy's rim. */
export function canopyLines(id: keyof typeof CANOPY): THREE.BufferGeometry {
  const c = CANOPY[id]
  const pos: number[] = []
  const rimY = c.riser - c.r * Math.cos(Math.PI * 0.42)
  const rimR = c.r * Math.sin(Math.PI * 0.42)
  const v = new THREE.Vector3()
  const X = new THREE.Vector3(1, 0, 0), Z = new THREE.Vector3(0, 0, 1)
  for (let i = 0; i < c.count; i++) {
    const a = (i / c.count) * Math.PI * 2
    const tilt = c.count > 1 ? c.splay : 0
    for (let j = 0; j < 8; j++) {
      const b = (j / 8) * Math.PI * 2
      // As the domes: about z, then about x.
      v.set(Math.cos(b) * rimR, rimY, Math.sin(b) * rimR).applyAxisAngle(Z, tilt * Math.cos(a)).applyAxisAngle(X, tilt * Math.sin(a))
      pos.push(0, 0, 0, v.x, v.y, v.z)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  return g
}

/** How far the satellite rides above its usual seat, units: a fitted kick motor lifts it. */
export function satLift(kickFitted: boolean): number {
  return kickFitted ? DIM.kick.shift : 0
}

/** Bottom and top of what is still attached, model units. */
export function stackExtent(s: SimState, kickFitted = false): { bottom: number; top: number } {
  const lift = satLift(kickFitted)
  const bottom = s.stages.s1.attached ? 0 : s.stages.s2.attached ? DIM.s2.bellY0 : s.stages.kick.attached ? DIM.kick.y0 : DIM.sat.y0 + lift
  const top = s.fairingAttached ? DIM.nose.y1 : DIM.sat.y0 + lift + DIM.sat.h + 0.06
  return { bottom, top }
}

// ---------------------------------------------------------------------------
// Materials (Launch view: no transmission pass; a plain see-through shell)
// ---------------------------------------------------------------------------

export const flightShell = new THREE.MeshStandardMaterial({
  color: '#FFFFFF',
  roughness: 0.35,
  metalness: 0,
  transparent: true,
  opacity: 0.55,
  // Writes depth so the outline hull only shows around the silhouette.
  depthWrite: true,
})

/** Inverted hull: back faces of a slightly larger copy read as an ink outline. */
export const outlineMaterial = new THREE.MeshBasicMaterial({
  color: text.ink,
  side: THREE.BackSide,
  transparent: true,
  opacity: 0.5,
  depthWrite: false,
})

/** Spent stages: plain clay. */
export const debrisMaterial = new THREE.MeshStandardMaterial({ color: '#FFFFFF', roughness: 0.85, metalness: 0 })

export const padMaterial = new THREE.MeshStandardMaterial({ color: neutral.stroke, roughness: 0.85, metalness: 0 })

/** Exhaust: white-hot at the nozzle, orange, fading out (mockup flame gradient). */
export const flameMaterial = new THREE.ShaderMaterial({
  transparent: true,
  depthWrite: false,
  side: THREE.DoubleSide,
  vertexShader: /* glsl */ `
    varying float vT;
    void main() {
      vT = -position.y;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`,
  fragmentShader: /* glsl */ `
    varying float vT;
    void main() {
      vec3 c0 = vec3(1.0, 0.957, 0.878);
      vec3 c1 = vec3(1.0, 0.604, 0.239);
      vec3 c2 = vec3(${hexToGlsl(accent.orange)});
      vec3 col = vT < 0.35 ? mix(c0, c1, vT / 0.35) : mix(c1, c2, (vT - 0.35) / 0.65);
      float a = 1.0 - smoothstep(0.45, 1.0, vT);
      gl_FragColor = vec4(col, a);
    }`,
})

export function hexToGlsl(hex: string): string {
  // Raw sRGB values: the shaders write straight to the sRGB canvas.
  const rgb = { r: 0, g: 0, b: 0 }
  new THREE.Color(hex).getRGB(rgb, THREE.SRGBColorSpace)
  return [rgb.r, rgb.g, rgb.b].map((v) => v.toFixed(4)).join(', ')
}
