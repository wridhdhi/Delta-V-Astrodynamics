import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { BOOSTERS, PAYLOADS, type BoosterKind, type PayloadId } from '@/sim/parts'
import { BOOSTER_KIND_LAYOUT, DISPENSER_LAYOUT, dispenserHeight, LAYOUT, TUG_LAYOUT } from '@/sim/layout'
import type { VehicleConfig } from '@/sim/vehicle'
import { bellGeometry, DIM, geo, noseGeometry } from './rocketGeometry'
import { boosterX, HEAVY_BOOSTER_SCALE } from './launch/rocketParts'

/**
 * Models of the builder's parts (booster kinds, tug, dispenser, new payloads)
 * for the Design and Launch views. Model frame as rocketGeometry: y up the
 * axis, y = 0 at the Stage 1 engine exit, the 50 m stack DIM.height tall.
 * Each part is a few merged geometries (one draw call per material).
 */

/** Model units per metre along the stack. */
export const UNIT_PER_M = DIM.height / 50
const U = UNIT_PER_M

const at = (g: THREE.BufferGeometry, x: number, y: number, z: number) => g.translate(x, y, z)
const merge = (parts: THREE.BufferGeometry[]) => mergeGeometries(parts)!

// ---------------------------------------------------------------------------
// Boosters: the builder's kinds and the heavy strap-ons, one per angle
// ---------------------------------------------------------------------------

/** A booster variant the models draw: a builder kind or the Act X heavy one. */
export type BoosterVariant = BoosterKind | 'heavy'

/** The variant a vehicle flies (heavy wins, as in the sim's layout). */
export function boosterVariantOf(config: Pick<VehicleConfig, 'heavyBoosters' | 'boosterKind'>): BoosterVariant {
  return (config.heavyBoosters ?? 0) > 0 ? 'heavy' : (config.boosterKind ?? 'standard')
}

/** How many strap-ons a vehicle carries (heavy ones in place of the standard pair). */
export function boosterCountOf(config: Pick<VehicleConfig, 'heavyBoosters' | 'boosterCount'>): number {
  return (config.heavyBoosters ?? 0) > 0 ? config.heavyBoosters! : config.boosterCount
}

export interface BoosterShape {
  /** Axis offset from the core axis, units. */
  x: number
  r: number
  /** Cylinder bottom (over the bell) and top, nose tip, units. */
  y0: number
  y1: number
  noseTop: number
  /** Grain (solids) or tank (liquid) column, units. */
  fuelR: number
  fuelY0: number
  fuelH: number
  bellH: number
  bellExit: number
  /** Liquid strap-on: three engines, kerolox in the tank. */
  liquid: boolean
}

/**
 * The drawn size of a booster variant. The standard one is DIM.booster; the
 * kinds scale its width with their diameter and take their length and grain
 * from BOOSTER_KIND_LAYOUT (metres to units), set off the core by the same gap.
 * Heavy uses the Launch view's scale (HEAVY_BOOSTER_SCALE).
 */
export function boosterShape(v: BoosterVariant): BoosterShape {
  const b = DIM.booster
  if (v === 'heavy') {
    const k = HEAVY_BOOSTER_SCALE.r
    return { x: boosterX(true), r: b.r * k, y0: b.y0, y1: b.y1, noseTop: b.noseTop, fuelR: b.fuelR * k, fuelY0: b.fuelY0, fuelH: b.fuelH, bellH: 0.22, bellExit: 0.12 * k, liquid: false }
  }
  if (v === 'standard') return { x: b.x, r: b.r, y0: b.y0, y1: b.y1, noseTop: b.noseTop, fuelR: b.fuelR, fuelY0: b.fuelY0, fuelH: b.fuelH, bellH: 0.22, bellExit: 0.12, liquid: false }
  const L = BOOSTER_KIND_LAYOUT[v]
  const k = BOOSTERS[v].diameter / BOOSTERS.standard.diameter
  const r = b.r * k
  const noseTop = (L.shell[1] - LAYOUT.booster.shell[0]) * U
  const liquid = BOOSTERS[v].throttle
  return {
    x: b.x + (r - b.r),
    r,
    y0: liquid ? 0.16 : b.y0,
    y1: noseTop - (b.noseTop - b.y1) * k,
    noseTop,
    fuelR: b.fuelR * k * (liquid ? 1.35 : 1),
    fuelY0: L.grain[0] * U,
    fuelH: (L.grain[1] - L.grain[0]) * U,
    bellH: liquid ? 0.15 : 0.22 * Math.max(0.8, k),
    bellExit: liquid ? 0.055 * k : 0.12 * k,
    liquid,
  }
}

/** Shell of one booster on its own axis (cylinder and nose), widened by `grow`. */
function boosterShellAt(s: BoosterShape, x: number, z: number, grow: number): THREE.BufferGeometry[] {
  const r = s.r * grow
  return [at(new THREE.CylinderGeometry(r, r, s.y1 - s.y0, 24), x, (s.y0 + s.y1) / 2, z), at(noseGeometry(r, s.noseTop - s.y1), x, s.y1, z)]
}

/** Engine bells of one booster: one nozzle, or three round the axis on the liquid one. */
function boosterBellsAt(s: BoosterShape, x: number, z: number): THREE.BufferGeometry[] {
  if (!s.liquid) return [at(bellGeometry(s.bellH, s.bellExit, s.bellExit * 0.5), x, 0, z)]
  return [0, 1, 2].map((i) => {
    const a = (i / 3) * Math.PI * 2 + Math.PI / 2
    return at(bellGeometry(s.bellH, s.bellExit, s.bellExit * 0.45), x + Math.cos(a) * s.r * 0.5, 0, z + Math.sin(a) * s.r * 0.5)
  })
}

/** One booster on its own axis (Design view, which moves each one apart when exploded). */
export const boosterGeoms = {
  shell: (v: BoosterVariant) => geo(`pm-b-shell-${v}`, () => merge(boosterShellAt(boosterShape(v), 0, 0, 1))),
  bells: (v: BoosterVariant) => geo(`pm-b-bells-${v}`, () => merge(boosterBellsAt(boosterShape(v), 0, 0))),
  fuel: (v: BoosterVariant) =>
    geo(`pm-b-fuel-${v}`, () => {
      const s = boosterShape(v)
      return at(new THREE.CylinderGeometry(s.fuelR, s.fuelR, s.fuelH, 20), 0, s.fuelY0 + s.fuelH / 2, 0)
    }),
}

/** Every booster of a ring at once (Launch view): angles round the core. */
export const boosterRingGeoms = {
  shells: (v: BoosterVariant, angles: number[], grow = 1) =>
    geo(`pm-br-shells-${v}-${angles.length}-${grow}`, () => {
      const s = boosterShape(v)
      return merge(angles.flatMap((a) => boosterShellAt(s, Math.cos(a) * s.x, Math.sin(a) * s.x, grow)))
    }),
  bells: (v: BoosterVariant, angles: number[]) =>
    geo(`pm-br-bells-${v}-${angles.length}`, () => {
      const s = boosterShape(v)
      return merge(angles.flatMap((a) => boosterBellsAt(s, Math.cos(a) * s.x, Math.sin(a) * s.x)))
    }),
  /** Height-1 columns standing on y = 0 (scale y to the load, place at fuelY0). */
  fuel: (v: BoosterVariant, angles: number[]) =>
    geo(`pm-br-fuel-${v}-${angles.length}`, () => {
      const s = boosterShape(v)
      return merge(angles.map((a) => at(new THREE.CylinderGeometry(s.fuelR, s.fuelR, 1, 16), Math.cos(a) * s.x, 0.5, Math.sin(a) * s.x)))
    }),
}

// ---------------------------------------------------------------------------
// Tug: a biprop stage in the kick motor's span (DIM.kick y0 to y1)
// ---------------------------------------------------------------------------

/** The tug's drawn radius, units (TUG_LAYOUT.r, metres to units). */
export const TUG_R = TUG_LAYOUT.r * U

/**
 * Biprop tug: engine bell at the kick nozzle station, a squat tank (fuel and
 * oxidiser in one shell), four thruster pods and the payload fitting, moved
 * down by `cy` (0: in place on the stack).
 */
export function tugGeometry(cy = 0): THREE.BufferGeometry {
  const k = DIM.kick
  const r = TUG_R
  const t0 = k.caseY0 - 0.012
  const t1 = k.caseY1 + 0.02
  const tank = new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.0001, t0),
      new THREE.Vector2(r * 0.72, t0),
      new THREE.Vector2(r, t0 + 0.035),
      new THREE.Vector2(r, t1 - 0.03),
      new THREE.Vector2(r * 0.78, t1),
      new THREE.Vector2(0.0001, t1),
    ],
    32,
  )
  const pods = [0, 1, 2, 3].map((i) => {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4
    return at(new THREE.BoxGeometry(0.022, 0.034, 0.022), Math.cos(a) * (r + 0.01), (t0 + t1) / 2, Math.sin(a) * (r + 0.01))
  })
  return merge([
    at(bellGeometry(t0 - k.y0 + 0.01, 0.042, 0.016), 0, k.y0 - cy, 0),
    tank.translate(0, -cy, 0),
    ...pods.map((p) => p.translate(0, -cy, 0)),
    at(new THREE.CylinderGeometry(0.11, 0.085, k.y1 - t1 + 0.01, 24), 0, (t1 + k.y1) / 2 - cy, 0),
  ])
}

// ---------------------------------------------------------------------------
// Payloads: drawn to scale on the payload seat (DIM.sat.y0)
// ---------------------------------------------------------------------------

/** A payload drawn by the models here: body (clay), panels (blue) and hardware (dark). */
export interface PayloadGeoms {
  body: THREE.BufferGeometry
  panels: THREE.BufferGeometry | null
  hardware: THREE.BufferGeometry | null
  /** Height over the seat, units (for callouts). */
  h: number
  /** Half-width, units. */
  r: number
}

/** Payloads with a model of their own here (Relay-1, the probe and the capsule have theirs). */
export type ModelledPayload = 'cubesats' | 'comsat' | 'rover' | 'telescope' | 'dispenser'

/** Which model a vehicle's payload uses here, if any. */
export function payloadModelOf(config: Pick<VehicleConfig, 'payloadId' | 'dispenser'>): ModelledPayload | null {
  if (config.dispenser) return 'dispenser'
  const id: PayloadId | undefined = config.payloadId
  return id === 'cubesats' || id === 'comsat' || id === 'rover' || id === 'telescope' ? id : null
}

const box = (w: number, h: number, d: number, x: number, y: number, z: number) => at(new THREE.BoxGeometry(w, h, d), x, y, z)

/** Eight 6U cubesats in a 2 × 2 × 2 deployer frame (0.8 m × 0.9 m). */
function cubesats(y0: number): PayloadGeoms {
  const p = PAYLOADS.cubesats
  const w = p.diameter! * U
  const h = p.length! * U
  const c = w * 0.42
  const sats: THREE.BufferGeometry[] = []
  for (const x of [-1, 1]) for (const z of [-1, 1]) for (const k of [0, 1]) sats.push(box(c * 0.9, h * 0.42, c * 0.9, (x * c) / 2, y0 + h * (0.27 + k * 0.46), (z * c) / 2))
  const frame = merge([box(w, h * 0.06, w, 0, y0 + h * 0.03, 0), ...[-1, 1].flatMap((x) => [-1, 1].map((z) => box(w * 0.06, h, w * 0.06, (x * w) / 2, y0 + h / 2, (z * w) / 2)))])
  return { body: merge(sats), panels: null, hardware: frame, h, r: w / 2 }
}

/** Comsat (3.0 m × 5.5 m): a bus with its two arrays folded on the sides and two dishes folded on the others. */
function comsat(y0: number): PayloadGeoms {
  const p = PAYLOADS.comsat
  const h = p.length! * U
  const R = (p.diameter! * U) / 2
  const bus = R * 0.68
  const body = merge([box(bus * 2, h * 0.78, bus * 2, 0, y0 + h * 0.39, 0), at(new THREE.CylinderGeometry(0.018, bus * 0.55, h * 0.14, 16), 0, y0 + h * 0.85, 0)])
  const panels = merge([-1, 1].map((x) => box(0.012, h * 0.7, bus * 1.7, x * (bus + 0.012), y0 + h * 0.42, 0)))
  const dish = (z: number) => at(new THREE.CylinderGeometry(R * 0.62, R * 0.5, 0.012, 24).rotateX(Math.PI / 2), 0, y0 + h * 0.5, z)
  const hardware = merge([dish(bus + 0.02), dish(-(bus + 0.02)), box(0.02, 0.02, 0.02, 0, y0 + h * 0.99, 0)])
  return { body, panels, hardware, h, r: R }
}

/** Rover (2.7 m across, 2.2 m tall): folded on its deck, six wheels, a mast and its camera head. */
function rover(y0: number): PayloadGeoms {
  const p = PAYLOADS.rover
  const h = p.length! * U
  const R = (p.diameter! * U) / 2
  const deck = at(new THREE.CylinderGeometry(R, R, h * 0.08, 32), 0, y0 + h * 0.04, 0)
  const bodyY = y0 + h * 0.42
  const body = merge([box(R * 1.15, h * 0.28, R * 0.9, 0, bodyY, 0), box(R * 0.5, h * 0.06, R * 0.5, 0, bodyY + h * 0.17, -R * 0.1)])
  const wheels: THREE.BufferGeometry[] = []
  for (const x of [-1, 1]) for (const z of [-1, 0, 1]) wheels.push(at(new THREE.CylinderGeometry(R * 0.2, R * 0.2, R * 0.16, 16).rotateZ(Math.PI / 2), x * R * 0.7, y0 + h * 0.08 + R * 0.2, z * R * 0.55))
  const mast = [box(0.01, h * 0.42, 0.01, R * 0.35, bodyY + h * 0.35, R * 0.3), box(R * 0.22, h * 0.08, R * 0.12, R * 0.35, bodyY + h * 0.56, R * 0.3)]
  const panels = box(R * 0.9, 0.008, R * 0.7, 0, bodyY + h * 0.145, R * 0.05)
  return { body, panels, hardware: merge([deck, ...wheels, ...mast]), h, r: R }
}

/** Telescope (3.1 m × 7.6 m): spacecraft bus, the tube with its aperture door, two arrays folded on the tube. */
function telescope(y0: number): PayloadGeoms {
  const p = PAYLOADS.telescope
  const h = p.length! * U
  const R = (p.diameter! * U) / 2
  const busH = h * 0.16
  // The tube narrows a little so its top clears the fairing's ogive.
  const tubeR = R * 0.84
  const tubeH = h * 0.815
  const body = merge([
    at(new THREE.CylinderGeometry(R, R, busH, 6), 0, y0 + busH / 2, 0),
    at(new THREE.CylinderGeometry(tubeR, tubeR, tubeH, 32), 0, y0 + busH + tubeH / 2, 0),
  ])
  const doorY = y0 + busH + tubeH
  const hardware = merge([
    at(new THREE.CylinderGeometry(tubeR * 0.98, tubeR * 0.98, h - busH - tubeH, 32), 0, doorY + (h - busH - tubeH) / 2, 0),
    at(new THREE.TorusGeometry(tubeR, 0.006, 6, 40).rotateX(Math.PI / 2), 0, y0 + busH + tubeH * 0.5, 0),
  ])
  const panels = merge([-1, 1].map((x) => box(0.008, tubeH * 0.5, R * 0.7, x * (tubeR + 0.006), y0 + busH + tubeH * 0.3, 0)))
  return { body, panels, hardware, h, r: R }
}

/** Dispenser: a column on the adapter, smallsats two to a tier on opposite sides (DISPENSER_LAYOUT). */
function dispenser(y0: number, count: number): PayloadGeoms {
  const D = DISPENSER_LAYOUT
  const s = PAYLOADS.smallsat
  const h = dispenserHeight(count) * U
  const colR = D.columnR * U
  const w = s.diameter! * U
  const sh = s.length! * U
  const off = D.satOffset * U
  const sats: THREE.BufferGeometry[] = []
  const panels: THREE.BufferGeometry[] = []
  for (let i = 0; i < count; i++) {
    const tier = Math.floor(i / 2)
    const a = (i % 2) * Math.PI + (tier % 2) * (Math.PI / 2)
    const y = y0 + (D.base + tier * D.tierH + D.tierH / 2) * U
    const g = new THREE.BoxGeometry(w * 0.9, sh * 0.92, w * 0.9).rotateY(-a)
    sats.push(at(g, Math.cos(a) * off, y, Math.sin(a) * off))
    panels.push(at(new THREE.BoxGeometry(0.006, sh * 0.8, w * 0.75).rotateY(-a), Math.cos(a) * (off + w * 0.46), y, Math.sin(a) * (off + w * 0.46)))
  }
  const hardware = merge([
    at(new THREE.CylinderGeometry(colR * 1.6, colR * 2.2, D.base * U, 20), 0, y0 + (D.base * U) / 2, 0),
    at(new THREE.CylinderGeometry(colR, colR, h - D.base * U, 16), 0, y0 + D.base * U + (h - D.base * U) / 2, 0),
  ])
  return { body: merge(sats), panels: merge(panels), hardware, h, r: off + w / 2 }
}

const cache = new Map<string, PayloadGeoms>()

/** A modelled payload's geometries on the seat at `y0` (cached per payload and count). */
export function payloadGeoms(model: ModelledPayload, y0: number = DIM.sat.y0, count = 4): PayloadGeoms {
  const key = `pm-pl-${model}-${y0}-${model === 'dispenser' ? count : ''}`
  const make = () =>
    model === 'cubesats' ? cubesats(y0) : model === 'comsat' ? comsat(y0) : model === 'rover' ? rover(y0) : model === 'telescope' ? telescope(y0) : dispenser(y0, count)
  const cached = cache.get(key)
  if (cached) return cached
  const g = make()
  cache.set(key, g)
  return g
}
