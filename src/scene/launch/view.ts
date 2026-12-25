/**
 * Launch-view camera state, shared by the scene components each frame.
 *
 * Frames:
 *  - inertial: Earth-centred, z along the spin axis, metres, float64 (sim/).
 *  - display: inertial with altitudes exaggerated ×k (game/flightMath
 *    toDisplay). Still metres, float64.
 *  - world: display minus `anchor` (a floating origin at the focus), so the
 *    float32 values on the GPU stay small near the camera.
 * The camera is orthographic; `right`, `up` and `back` are its axes in the
 * display frame (back points from the scene toward the viewer).
 */
import type { Vec3 } from '@/sim/vec3'
import { R_EARTH } from '@/sim/constants'
import { DIM } from '../rocketGeometry'

/** The rocket's true height in the Launch view, m. */
export const ROCKET_HEIGHT_M = 50
/** Metres per model unit at true scale. */
export const S_TRUE = ROCKET_HEIGHT_M / DIM.height

/** useFrame priorities: the sim steps first, then the camera, then everything that draws. */
export const PRIORITY_SIM = -20
export const PRIORITY_CAMERA = -10
/** Render passes: the main scene and the overlay (magnified objects), then the PiP. */
export const RENDER_OVERLAY = 1
export const RENDER_PIP = 2

/**
 * Where the HUD panels sit, CSS px (Launch view): the side panels' inner edge
 * from the screen edge, the panels' top, and the bottom panel's top from the
 * bottom. Keep in step with LaunchHud / TopNav.
 */
export const HUD_FRAME = { side: 12 + 320, top: 64, bottom: 12 + 44 + 1 + 164 }

/** Picture-in-picture inset (orbit zoom): centre and size, CSS px from the top left. */
export const PIP = { x: HUD_FRAME.side + 12 + 75, y: HUD_FRAME.top + 75, size: 150, rocketPx: 104, fromZoom: 1.5 }

/**
 * Half the view height at each zoom stop (Pad, Ascent, Orbit, System, Deep), m.
 * Deep holds a turn-around radius out near the Moon's distance (Act III).
 */
export const STOP_HALF_HEIGHT = [90, 1.9e6, 1.3e7, 6e7, 6e8] as const

/**
 * "Altitude ×k" eases in leaving the pad and back out past the Orbit stop:
 * stretching heights helps low orbits read against the planet, but far out it
 * would throw a GEO circle five times too wide.
 */
export function exaggerationWeight(z: number): number {
  return smoothstep(0.15, 0.9, z) * (1 - smoothstep(2, 2.8, z))
}

export function zoomToHalfHeight(z: number): number {
  const n = STOP_HALF_HEIGHT.length - 1
  const zc = Math.min(n, Math.max(0, z))
  const i = Math.min(n - 1, Math.floor(zc))
  const f = zc - i
  const a = Math.log(STOP_HALF_HEIGHT[i]!)
  const b = Math.log(STOP_HALF_HEIGHT[i + 1]!)
  return Math.exp(a + (b - a) * f)
}

/** Smallest on-screen rocket height, px: big in the ascent view, a marker in the orbit view. */
export function minRocketPx(z: number): number {
  if (z <= 1) return 96
  if (z >= 2) return 16
  return 96 + (16 - 96) * (z - 1)
}

/**
 * Ground grid round the pad: the dotted minor spacing (m) is the smallest
 * power of ten at least 12 px apart; major lines every 10, bold every 100.
 */
export function gridMinor(mPerPx: number): number {
  return Math.pow(10, Math.ceil(Math.log10(12 * mPerPx)))
}

/**
 * Smallest radius of the attitude rings on screen, px. Close in the rings wrap
 * the rocket at its drawn size; zoomed out they hold this size about the craft,
 * so pitch, yaw and roll still read when the craft itself is a dot.
 */
export const RING_MIN_PX = 46

/** Radius of the attitude rings round the rocket, display units: just clear of nose and tail, never under RING_MIN_PX. */
export function ringRadius(): number {
  return Math.max(RING_MIN_PX * view.mPerPx, 0.62 * view.stackLength * view.sDisp)
}

/**
 * How much the direction arrows (nose, prograde) show: none while the drawn
 * craft fills its rings, fully once it is small inside them.
 */
export function craftArrowStrength(): number {
  const craftPx = (view.stackLength * view.sDisp) / view.mPerPx
  const ringPx = ringRadius() / view.mPerPx
  return 1 - smoothstep(0.55, 0.9, craftPx / (2 * ringPx))
}

/** The ground grid shows close in and fades out before the Orbit view. */
export function localGridStrength(z: number): number {
  return 1 - smoothstep(0.55, 0.9, z)
}

export function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

export interface LaunchView {
  /** Animated zoom, 0..3. */
  z: number
  /** Effective altitude exaggeration this frame. */
  k: number
  /** Half view height, m. */
  H: number
  /** Metres per CSS pixel. */
  mPerPx: number
  widthPx: number
  heightPx: number
  /** Camera axes, display frame (unit). */
  right: Vec3
  up: Vec3
  back: Vec3
  /** Display-frame point at the world origin (floating origin). */
  anchor: Vec3
  /** Metres per model unit for the rocket and its debris (≥ true scale). */
  sDisp: number
  /** sDisp / S_TRUE: how much the magnified objects are enlarged. */
  magnify: number
  /** Length of the stack still flying, model units. */
  stackLength: number
  /** Rocket station 0 (display), its axis (display, unit) and its centre (display). */
  nozzle: Vec3
  axis: Vec3
  centre: Vec3
  /** Rocket model attitude in the display frame, [w, x, y, z]. */
  rocketQuat: [number, number, number, number]
  /** Camera user rotation (drag, arrow keys): azimuth and elevation, rad. */
  userAz: number
  userEl: number
  /**
   * The body that can hide the craft (display-frame centre and radius), and
   * the turn about display z from the sim's inertial frame to the display
   * frame (rad; non-zero only in the Earth–Moon rotating frame of Act IX).
   * The Earth Launch view keeps the Earth at the origin and no turn.
   */
  body: { c: Vec3; R: number }
  spin: number
  /** The rotating frame's rate about z, rad/s (0 when the display frame is inertial). */
  spinRate: number
  ready: boolean
}

export const view: LaunchView = {
  z: 0,
  k: 1,
  H: STOP_HALF_HEIGHT[0],
  mPerPx: 0.2,
  widthPx: 1440,
  heightPx: 900,
  right: [1, 0, 0],
  up: [0, 1, 0],
  back: [0, 0, 1],
  anchor: [0, 0, 0],
  sDisp: S_TRUE,
  magnify: 1,
  stackLength: DIM.height,
  nozzle: [0, 0, 0],
  axis: [0, 1, 0],
  centre: [0, 0, 0],
  rocketQuat: [1, 0, 0, 0],
  userAz: 0,
  userEl: 0,
  body: { c: [0, 0, 0], R: R_EARTH },
  spin: 0,
  spinRate: 0,
  ready: false,
}

declare global {
  interface Window {
    /** Dev hook: the live Launch-view camera state, for the browser drivers. */
    __deltavView?: LaunchView
  }
}
if (import.meta.env.DEV && typeof window !== 'undefined') window.__deltavView = view

/** Elevation limit of the user camera rotation, rad. */
export const USER_EL_MAX = (80 * Math.PI) / 180

export function resetCameraRotation() {
  view.userAz = 0
  view.userEl = 0
}

/** Display frame → CSS pixels (origin top-left). */
export function displayToScreen(p: Readonly<Vec3>, out: [number, number]): [number, number] {
  const wx = p[0] - view.anchor[0], wy = p[1] - view.anchor[1], wz = p[2] - view.anchor[2]
  const sx = wx * view.right[0] + wy * view.right[1] + wz * view.right[2]
  const sy = wx * view.up[0] + wy * view.up[1] + wz * view.up[2]
  out[0] = view.widthPx / 2 + sx / view.mPerPx
  out[1] = view.heightPx / 2 - sy / view.mPerPx
  return out
}

/** Angle (rad) of a display-frame direction measured on screen (0 = right, π/2 = up). */
export function screenAngle(d: Readonly<Vec3>): number {
  const sx = d[0] * view.right[0] + d[1] * view.right[1] + d[2] * view.right[2]
  const sy = d[0] * view.up[0] + d[1] * view.up[1] + d[2] * view.up[2]
  return Math.atan2(sy, sx)
}

/** The Earth Launch view: the Earth at the display origin, no frame turn. */
export function resetViewBody() {
  view.body.c[0] = 0
  view.body.c[1] = 0
  view.body.c[2] = 0
  view.body.R = R_EARTH
  view.spin = 0
  view.spinRate = 0
}

/** Turn an inertial direction into the display frame by `view.spin` about z (in place allowed). */
export function spinToDisplay(d: Readonly<Vec3>, out: Vec3): Vec3 {
  if (view.spin === 0) {
    out[0] = d[0]
    out[1] = d[1]
    out[2] = d[2]
    return out
  }
  const c = Math.cos(view.spin), s = Math.sin(view.spin)
  const x = d[0], y = d[1]
  out[0] = c * x - s * y
  out[1] = s * x + c * y
  out[2] = d[2]
  return out
}

/**
 * Is a display-frame point hidden behind the planet (`view.body`, or inside it)?
 * The ray from the point toward the orthographic camera runs along `back`.
 * `margin` (display units) lets points just under the horizon count as visible.
 */
export function behindPlanet(p: Readonly<Vec3>, margin = 0): boolean {
  const R = view.body.R - margin
  const o = view.body.c
  const x = p[0] - o[0], y = p[1] - o[1], z = p[2] - o[2]
  const c = x * x + y * y + z * z - R * R
  if (c < 0) return true
  const b = x * view.back[0] + y * view.back[1] + z * view.back[2]
  // |p + s·back|² = R² has a root s > 0 when b < 0 and b² ≥ c.
  return b < 0 && b * b >= c
}
