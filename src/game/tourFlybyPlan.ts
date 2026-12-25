/**
 * Act XIII · 13.4 Grand Tour: the tour's model, the one the flight flies
 * (sim/patched.ts: inside a moon's sphere of influence only the moon pulls,
 * at the boundary the state changes frame). Pure functions:
 *
 * - `followTour` coasts a state through every sphere it meets and reports
 *   each encounter (the flyby's periapsis, its v∞, its turn) and the
 *   perijove after the last one;
 * - `approachState` builds the inbound Jupiter hyperbola in the moons'
 *   plane from its v∞, perijove and orientation;
 * - `designTour` finds the epoch and orientation that put the hyperbola
 *   through Callisto and then Ganymede at the chosen flyby heights
 *   (two nested 1-D root finds on the same coast);
 * - `aimEncounter` finds the correction burn that moves the next flyby to
 *   its target periapsis (secant on the burn along one direction).
 */
import { BODIES, bodyState, type BodyId } from '@/sim/bodies'
import { DEG } from '@/sim/constants'
import { conicOf, propagateConic, timeFromPeriapsis, timeToRadius, turnAngle } from '@/sim/conics'
import { coastToTransition } from '@/sim/patched'
import { add3, cross3, dot3, len3, normalize3, scale3, type Vec3 } from '@/sim/vec3'

export const TOUR_BODIES: BodyId[] = ['jupiter', 'callisto', 'ganymede']
export type Moon = 'callisto' | 'ganymede'

/** The moons' common plane (game frame): its normal and two axes in it (p toward the node). */
export function moonPlane(): { n: Vec3; p: Vec3; q: Vec3 } {
  const o = BODIES.callisto.orbit!
  // A unit vector through Callisto's own ephemeris: its position at two times spans the plane.
  const a = bodyState('callisto', 'jupiter', 0).r
  const b = bodyState('callisto', 'jupiter', (0.25 * 2 * Math.PI) / o.n!).r
  const n = normalize3(cross3(a, b))
  const p = normalize3(a)
  const q = normalize3(cross3(n, p))
  return { n, p, q }
}

/** In-plane angle of a vector, rad (from p toward q). */
export function planeAngle(v: Readonly<Vec3>, pl = moonPlane()): number {
  return Math.atan2(dot3(v, pl.q), dot3(v, pl.p))
}

/**
 * The inbound hyperbola about Jupiter, prograde in the moons' plane: excess
 * speed vInf, perijove radius rp, perijove direction at angle `alpha` in the
 * plane; the state at radius r0 before perijove.
 */
export function approachState(vInf: number, rp: number, alpha: number, r0: number): { r: Vec3; v: Vec3; tToPe: number } {
  const mu = BODIES.jupiter.mu
  const pl = moonPlane()
  const e = 1 + (rp * vInf * vInf) / mu
  const p = rp * (1 + e)
  const nu = -Math.acos(Math.max(-1, Math.min(1, (p / r0 - 1) / e)))
  const P = add3(scale3(pl.p, Math.cos(alpha)), scale3(pl.q, Math.sin(alpha)))
  const Q = cross3(pl.n, P)
  const rr = p / (1 + e * Math.cos(nu))
  const k = Math.sqrt(mu / p)
  const r = scale3(add3(scale3(P, Math.cos(nu)), scale3(Q, Math.sin(nu))), rr)
  const v = scale3(add3(scale3(P, -Math.sin(nu)), scale3(Q, e + Math.cos(nu))), k)
  return { r, v, tToPe: -timeFromPeriapsis(nu, -mu / (vInf * vInf), e, mu) }
}

export interface Encounter {
  body: Moon
  /** Absolute times (s past J2000): into the sphere, closest approach, out. */
  tIn: number
  tPe: number
  tOut: number
  /** Closest approach radius, m, signed: + when the craft passes with its angular momentum along the plane's normal. */
  rp: number
  vInf: number
  /** Turn of the v∞, rad. */
  turn: number
  /** Jupiter-centric orbital energy change across the flyby, J/kg. */
  dEnergy: number
  /** Closer than the surface: the conic hits the moon (the coast ends here). */
  impact: boolean
}

export interface TourTrack {
  encounters: Encounter[]
  /** The Jupiter-centric conic after the last sphere (or from the start, with none): perijove radius and time. */
  perijove: { r: number; t: number } | null
  /** The state about Jupiter after the last sphere, and its time. */
  r: Vec3
  v: Vec3
  t: number
  /** Coast ended in a body (crash) or did not converge. */
  lost: boolean
}

/** Coast from (r, v) about Jupiter at absolute time t, through every sphere met, until `until`. */
export function followTour(r0: Readonly<Vec3>, v0: Readonly<Vec3>, t0: number, until: number, maxEncounters = 4): TourTrack {
  const pl = moonPlane()
  const enc: Encounter[] = []
  let r: Vec3 = [r0[0], r0[1], r0[2]], v: Vec3 = [v0[0], v0[1], v0[2]]
  let t = t0
  let central: BodyId = 'jupiter'
  let lost = false
  for (let k = 0; k < 2 * maxEncounters + 1; k++) {
    const leg = coastToTransition(central, r, v, t, until, TOUR_BODIES)
    if (!leg) {
      lost = true
      break
    }
    if (leg.to === 'callisto' || leg.to === 'ganymede') {
      const moon = leg.to
      const mu = BODIES[moon].mu
      const c = conicOf(leg.r, leg.v, mu)
      const vInf = Math.sqrt(Math.max(0, 2 * c.energy))
      const rp = c.a * (1 - c.e)
      const sign = Math.sign(dot3(cross3(leg.r, leg.v), pl.n)) || 1
      const tPe = leg.t - timeFromPeriapsis(c.nu, c.a, c.e, mu)
      // Out the other side, back about Jupiter.
      const m = bodyState(moon, 'jupiter', leg.t)
      const eIn = energyJ(add3(leg.r, m.r), add3(leg.v, m.v))
      const impact = rp < BODIES[moon].radius
      const out = impact ? null : coastToTransition(moon, leg.r, leg.v, leg.t, until, TOUR_BODIES)
      enc.push({ body: moon, tIn: leg.t, tPe, tOut: out?.t ?? tPe, rp: sign * rp, vInf, turn: turnAngle(rp, vInf, mu), dEnergy: out?.to ? energyJ(out.r, out.v) - eIn : 0, impact })
      if (!out) {
        lost = true
        break
      }
      if (!out.to) {
        r = out.r; v = out.v; t = out.t
        central = moon
        break
      }
      r = out.r; v = out.v; t = out.t
      central = 'jupiter'
      if (enc.length >= maxEncounters) break
      continue
    }
    r = leg.r; v = leg.v; t = leg.t
    break
  }
  let perijove: TourTrack['perijove'] = null
  if (central === 'jupiter' && !lost) {
    const mu = BODIES.jupiter.mu
    const c = conicOf(r, v, mu)
    const rp = c.a * (1 - c.e)
    const tp = t - timeFromPeriapsis(c.nu, c.a, c.e, mu)
    perijove = { r: rp, t: c.rv < 0 ? tp : t }
  }
  return { encounters: enc, perijove, r, v, t, lost }
}

/** The design: the epoch (s past J2000) and the perijove direction that give the two flybys. */
export interface TourDesign {
  epoch: number
  alphaDeg: number
}

export interface TourGeometry {
  vInf: number
  /** The approach hyperbola's own perijove (no flybys), m. */
  rp0: number
  /** Start radius about Jupiter, m. */
  r0: number
  /** Signed flyby radii, m. */
  callistoRp: number
  ganymedeRp: number
}

/** Days to follow the tour after the start. */
export const TOUR_DAYS = 40


/** Secant (with a bisection guard) on f(x) = 0 from a bracket [a, b]. */
export function solve1D(f: (x: number) => number, a: number, b: number, tol: number, iters = 60): number | null {
  let fa = f(a), fb = f(b)
  if (!Number.isFinite(fa) || !Number.isFinite(fb) || fa * fb > 0) return null
  for (let i = 0; i < iters; i++) {
    const m = 0.5 * (a + b)
    let x = b - (fb * (b - a)) / (fb - fa)
    if (!(x > Math.min(a, b) && x < Math.max(a, b))) x = m
    const fx = f(x)
    if (!Number.isFinite(fx)) return null
    if (Math.abs(fx) < tol || Math.abs(b - a) < 1e-9) return x
    if (fa * fx < 0) {
      b = x
      fb = fx
    } else {
      a = x
      fa = fx
    }
    // Keep the bracket shrinking: a bisection step every third iteration.
    if (i % 3 === 2) {
      const fm = f(0.5 * (a + b))
      if (fa * fm < 0) {
        b = 0.5 * (a + b)
        fb = fm
      } else {
        a = 0.5 * (a + b)
        fa = fm
      }
    }
  }
  return null
}

const wrapPi = (x: number) => Math.atan2(Math.sin(x), Math.cos(x))

/** First sign change of f over the samples x0, x0 + h, … x1 (both ends finite and close): the bracket, or null. */
function bracket(f: (x: number) => number, x0: number, x1: number, h: number, jump = Infinity): [number, number] | null {
  let px = x0, pf = f(x0)
  for (let x = x0 + h; x <= x1 + 1e-9; x += h) {
    const fx = f(x)
    if (Number.isFinite(fx) && Number.isFinite(pf) && fx * pf <= 0 && Math.abs(fx - pf) < jump) return [px, x]
    px = x
    pf = fx
  }
  return null
}

/** The epoch that puts Callisto's flyby at `g.callistoRp` for this orientation (s past J2000), near `near`. */
export function epochFor(g: TourGeometry, alpha: number, near: number): number | null {
  const mu = BODIES.jupiter.mu
  const pl = moonPlane()
  const st = approachState(g.vInf, g.rp0, alpha, g.r0)
  const tC = timeToRadiusIn(st.r, st.v, mu, BODIES.callisto.orbit!.a)
  if (!Number.isFinite(tC)) return null
  const at = propagate(st.r, st.v, tC, mu)
  const nC = BODIES.callisto.orbit!.n!
  const lam = planeAngle(bodyState('callisto', 'jupiter', near + tC).r, pl)
  const E = near + wrapPi(planeAngle(at.r, pl) - lam) / nC
  const f = (x: number) => {
    const tr = followTour(st.r, st.v, x, x + TOUR_DAYS * 86_400, 1)
    const c = tr.encounters[0]
    return c && c.body === 'callisto' ? c.rp - g.callistoRp : NaN
  }
  const span = (1.2 * BODIES.callisto.soi!) / 7_000
  const b = bracket(f, E - span, E + span, span / 24, 0.5 * BODIES.callisto.soi!)
  return b ? solve1D(f, b[0], b[1], 1) : null
}

/** Ganymede's in-plane lead over where the post-Callisto leg crosses its orbit, rad (NaN: no Callisto flyby). */
export function ganymedeMismatch(g: TourGeometry, alpha: number, epoch: number): number {
  const mu = BODIES.jupiter.mu
  const st = approachState(g.vInf, g.rp0, alpha, g.r0)
  const tr = followTour(st.r, st.v, epoch, epoch + TOUR_DAYS * 86_400, 1)
  if (tr.encounters.length !== 1 || tr.lost) return NaN
  const tG = timeToRadiusIn(tr.r, tr.v, mu, BODIES.ganymede.orbit!.a)
  if (!Number.isFinite(tG)) return NaN
  const at = propagate(tr.r, tr.v, tG, mu)
  const pl = moonPlane()
  return wrapPi(planeAngle(bodyState('ganymede', 'jupiter', tr.t + tG).r, pl) - planeAngle(at.r, pl))
}

/**
 * The tour: the orientation (and its epoch) whose Callisto flyby sends the
 * craft past Ganymede at `g.ganymedeRp`. A scan on the orientation for
 * Ganymede near the crossing, then root finds on the encounter itself.
 */
export function designTour(g: TourGeometry, near: number): TourDesign | null {
  const step = 1 * DEG
  let prev = NaN, prevA = NaN
  const tryAt = (a: number) => {
    const E = epochFor(g, a, near)
    return E === null ? null : { E, m: ganymedeMismatch(g, a, E) }
  }
  for (let a = 0; a < 2 * Math.PI; a += step) {
    const s = tryAt(a)
    const m = s?.m ?? NaN
    if (Number.isFinite(m) && Number.isFinite(prev) && m * prev <= 0 && Math.abs(m - prev) < 0.5) {
      // Ganymede is near here: bracket the encounter's own periapsis target.
      const f = (x: number) => {
        const E = epochFor(g, x, near)
        if (E === null) return NaN
        const st = approachState(g.vInf, g.rp0, x, g.r0)
        const tr = followTour(st.r, st.v, E, E + TOUR_DAYS * 86_400, 2)
        const e = tr.encounters[1]
        return e && e.body === 'ganymede' ? e.rp - g.ganymedeRp : NaN
      }
      const b = bracket(f, prevA - step, a + step, step / 40, 0.5 * BODIES.ganymede.soi!)
      const x = b ? solve1D(f, b[0], b[1], 1) : null
      if (x !== null) {
        const E = epochFor(g, x, near)
        if (E !== null) return { epoch: E, alphaDeg: x / DEG }
      }
    }
    prev = m
    prevA = a
  }
  return null
}

function propagate(r: Readonly<Vec3>, v: Readonly<Vec3>, dt: number, mu: number): { r: Vec3; v: Vec3 } {
  const ro: Vec3 = [0, 0, 0], vo: Vec3 = [0, 0, 0]
  propagateConic(r, v, dt, mu, ro, vo)
  return { r: ro, v: vo }
}

function timeToRadiusIn(r: Readonly<Vec3>, v: Readonly<Vec3>, mu: number, rT: number): number {
  return timeToRadius(r, v, mu, rT, true)
}

/** The tour followed from the design's start. */
export function tourTrack(g: TourGeometry, d: TourDesign, maxEncounters = 4): TourTrack {
  const st = approachState(g.vInf, g.rp0, d.alphaDeg * DEG, g.r0)
  return followTour(st.r, st.v, d.epoch, d.epoch + TOUR_DAYS * 86_400, maxEncounters)
}

/** Jupiter-centric orbital energy of a state, J/kg. */
export function energyJ(r: Readonly<Vec3>, v: Readonly<Vec3>): number {
  return 0.5 * dot3(v, v) - BODIES.jupiter.mu / len3(r)
}

/** Burn at perijove rp from energy ε onto the orbit rp × ra (impulsive), m/s. */
export function joiDv(eps: number, rp: number, ra: number): number {
  const mu = BODIES.jupiter.mu
  const v0 = Math.sqrt(2 * (eps + mu / rp))
  const v1 = Math.sqrt(2 * mu * (1 / rp - 1 / (rp + ra)))
  return v0 - v1
}

/** What a correction burn aims at: the next flybys' signed closest approach radii, m. */
export interface TcmTargets {
  callisto?: number
  ganymede?: number
}

/**
 * The correction burn (impulsive, m/s, Jupiter frame) from (r, v) at absolute
 * time t that puts the coming flybys at their targets: Newton on the in-plane
 * burn (along the velocity and across it), the Jacobian by finite
 * differences on `followTour`. One target: the burn across the velocity
 * only. Null if it does not converge to within `tolM`.
 */
export function aimTcm(r: Readonly<Vec3>, v: Readonly<Vec3>, t: number, targets: TcmTargets, tolM = 500): Vec3 | null {
  const pl = moonPlane()
  const along = normalize3(v)
  const across = normalize3(cross3(pl.n, along))
  const ids = (['callisto', 'ganymede'] as const).filter((id) => targets[id] !== undefined)
  if (ids.length === 0) return [0, 0, 0]
  const misses = (x: number[]): number[] | null => {
    const dv = add3(scale3(across, x[0]!), scale3(along, x[1] ?? 0))
    const tr = followTour(r, add3(v, dv), t, t + TOUR_DAYS * 86_400, 2)
    const out: number[] = []
    for (const id of ids) {
      const e = tr.encounters.find((x) => x.body === id)
      if (!e) return null
      out.push(e.rp - targets[id]!)
    }
    return out
  }
  const n = ids.length
  let x = n === 2 ? [0, 0] : [0]
  for (let it = 0; it < 12; it++) {
    const f = misses(x)
    if (!f) {
      // Off the encounters entirely: nothing to linearise about.
      return null
    }
    if (f.every((d) => Math.abs(d) < tolM)) return add3(scale3(across, x[0]!), scale3(along, x[1] ?? 0))
    const h = 0.02
    const J: number[][] = []
    for (let j = 0; j < n; j++) {
      const xp = x.slice()
      xp[j] = xp[j]! + h
      const fp = misses(xp)
      if (!fp) return null
      J.push(fp.map((d, i) => (d - f[i]!) / h))
    }
    // J[j][i] = ∂f_i/∂x_j: solve Σ_j J[j][i] dx_j = −f_i.
    let dx: number[]
    if (n === 1) dx = [-f[0]! / J[0]![0]!]
    else {
      const a = J[0]![0]!, b = J[1]![0]!, c = J[0]![1]!, d = J[1]![1]!
      const det = a * d - b * c
      if (!(Math.abs(det) > 0)) return null
      dx = [(-f[0]! * d + f[1]! * b) / det, (-f[1]! * a + f[0]! * c) / det]
    }
    // Damp long steps (the misses are far from linear across a moon).
    const big = Math.max(...dx.map(Math.abs))
    const k = big > 5 ? 5 / big : 1
    x = x.map((xi, i) => xi + k * dx[i]!)
  }
  return null
}
