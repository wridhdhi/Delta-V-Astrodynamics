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
import { cross3, dot3, type Quat, type Vec3 } from '@/sim/vec3'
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
  /**
   * "Altitude ×k": the body whose heights are stretched (display-frame centre
   * and radius; the Earth at the origin in the Earth Launch view), and the
   * craft's true place in the display frame, before the stretch.
   */
  stretch: { c: Vec3; R: number }
  craftTrue: Vec3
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
  stretch: { c: [0, 0, 0], R: R_EARTH },
  craftTrue: [0, 0, 0],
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

/** The Earth Launch view: the Earth at the display origin, no frame turn; heights stretched about the Earth. */
export function resetViewBody() {
  view.body.c[0] = 0
  view.body.c[1] = 0
  view.body.c[2] = 0
  view.body.R = R_EARTH
  view.spin = 0
  view.spinRate = 0
  setStretchBody(view.body.c, R_EARTH)
}

/** The body the heights are stretched about this frame (display frame). */
export function setStretchBody(c: Readonly<Vec3>, R: number) {
  view.stretch.c[0] = c[0]
  view.stretch.c[1] = c[1]
  view.stretch.c[2] = c[2]
  view.stretch.R = R
}

/**
 * "Altitude ×k" about `view.stretch` (display only): a display point with its
 * height above that body drawn `view.k` times taller (in place allowed). The
 * same mapping as game/flightMath toDisplay, about any body.
 */
export function stretchPoint(p: Readonly<Vec3>, out: Vec3): Vec3 {
  const c = view.stretch.c
  const x = p[0] - c[0], y = p[1] - c[1], z = p[2] - c[2]
  const r = Math.hypot(x, y, z)
  const h = r - view.stretch.R
  const f = view.k !== 1 && h > 0 ? (view.stretch.R + view.k * h) / r : 1
  out[0] = c[0] + x * f
  out[1] = c[1] + y * f
  out[2] = c[2] + z * f
  return out
}

/** stretchPoint on (x, y, z), written relative to the anchor (world) into `out` at point `i`. */
export function putStretched(out: Float64Array, i: number, x: number, y: number, z: number) {
  const c = view.stretch.c
  const dx = x - c[0], dy = y - c[1], dz = z - c[2]
  const r = Math.hypot(dx, dy, dz)
  const h = r - view.stretch.R
  const f = view.k !== 1 && h > 0 ? (view.stretch.R + view.k * h) / r : 1
  out[3 * i] = c[0] + dx * f - view.anchor[0]
  out[3 * i + 1] = c[1] + dy * f - view.anchor[1]
  out[3 * i + 2] = c[2] + dz * f - view.anchor[2]
}

/** While heights are stretched, a drawn path steps at most this far about the stretch body, rad. */
const PATH_STEP = 0.04
/** At most this many points are added between two samples of a path. */
const PATH_SPLIT_MAX = 48
const pa: Vec3 = [0, 0, 0]
const pb: Vec3 = [0, 0, 0]

/**
 * A path written stretched (putStretched) into `out`, relative to the anchor:
 * points `first`..`first + n - 1` of `src` (xyz, display frame), then `tail`
 * (the craft) when given. While heights are stretched, neighbours far apart
 * about the stretch body are joined by points interpolated in angle and
 * height about it, so a path sampled sparsely on a low orbit draws as an arc
 * above the limb rather than a chord through the body. Keeps the newest
 * points when `out` fills. Returns the number of points written.
 */
export function putStretchedPath(src: ArrayLike<number>, first: number, n: number, tail: Readonly<Vec3> | null, out: Float64Array): number {
  const cap = Math.floor(out.length / 3)
  const total = n + (tail ? 1 : 0)
  if (total === 0 || cap === 0) return 0
  const c = view.stretch.c
  const split = view.k !== 1
  const load = (i: number, o: Vec3) => {
    if (i < n) {
      const k = 3 * (first + i)
      o[0] = src[k]! - c[0]
      o[1] = src[k + 1]! - c[1]
      o[2] = src[k + 2]! - c[2]
    } else if (tail) {
      o[0] = tail[0] - c[0]
      o[1] = tail[1] - c[1]
      o[2] = tail[2] - c[2]
    }
  }
  let w = cap
  let prev = pb
  let cur = pa
  load(total - 1, prev)
  putStretched(out, --w, prev[0] + c[0], prev[1] + c[1], prev[2] + c[2])
  for (let i = total - 2; i >= 0 && w > 0; i--) {
    load(i, cur)
    if (split) {
      const ra = Math.hypot(cur[0], cur[1], cur[2])
      const rb = Math.hypot(prev[0], prev[1], prev[2])
      const cos = ra > 0 && rb > 0 ? (cur[0] * prev[0] + cur[1] * prev[1] + cur[2] * prev[2]) / (ra * rb) : 1
      const th = Math.acos(Math.min(1, Math.max(-1, cos)))
      if (th > PATH_STEP && th < 3) {
        const m = Math.min(PATH_SPLIT_MAX, Math.ceil(th / PATH_STEP))
        const sn = Math.sin(th)
        // From the newer sample back toward the older one: direction slerped, radius linear.
        for (let j = m - 1; j >= 1 && w > 0; j--) {
          const t = j / m
          const fa = Math.sin((1 - t) * th) / sn / ra
          const fb = Math.sin(t * th) / sn / rb
          const r = ra + (rb - ra) * t
          putStretched(out, --w, c[0] + (cur[0] * fa + prev[0] * fb) * r, c[1] + (cur[1] * fa + prev[1] * fb) * r, c[2] + (cur[2] * fa + prev[2] * fb) * r)
        }
      }
    }
    if (w > 0) putStretched(out, --w, cur[0] + c[0], cur[1] + c[1], cur[2] + c[2])
    const t = prev
    prev = cur
    cur = t
  }
  if (w > 0) out.copyWithin(0, 3 * w, 3 * cap)
  return cap - w
}

/**
 * A display-frame direction at the craft carried through stretchPoint (its
 * Jacobian at `view.craftTrue`): the radial part is stretched k times more
 * than the horizontal part. Unit (in place allowed). About the Earth this is
 * game/flightMath directionToDisplay.
 */
export function stretchDirection(d: Readonly<Vec3>, out: Vec3): Vec3 {
  const c = view.stretch.c, R = view.stretch.R, k = view.k
  const px = view.craftTrue[0] - c[0], py = view.craftTrue[1] - c[1], pz = view.craftTrue[2] - c[2]
  const r = Math.hypot(px, py, pz) || 1
  const ux = px / r, uy = py / r, uz = pz / r
  const radial = d[0] * ux + d[1] * uy + d[2] * uz
  const kr = r > R ? k : 1
  const kt = r > R ? (R + k * (r - R)) / r : 1
  const ox = (d[0] - radial * ux) * kt + radial * ux * kr
  const oy = (d[1] - radial * uy) * kt + radial * uy * kr
  const oz = (d[2] - radial * uz) * kt + radial * uz * kr
  const len = Math.hypot(ox, oy, oz) || 1
  out[0] = ox / len
  out[1] = oy / len
  out[2] = oz / len
  return out
}

/** The shortest rotation taking unit vector a onto unit vector b, [w, x, y, z]. */
export function rotationBetween(a: Readonly<Vec3>, b: Readonly<Vec3>, out: Quat): Quat {
  const c = cross3(a, b)
  const w = 1 + dot3(a, b)
  if (w < 1e-9) {
    out[0] = 1; out[1] = 0; out[2] = 0; out[3] = 0
    return out
  }
  const l = Math.hypot(w, c[0], c[1], c[2])
  out[0] = w / l; out[1] = c[0] / l; out[2] = c[1] / l; out[3] = c[2] / l
  return out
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
